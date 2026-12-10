"""Локальная оценка по методике LLM-судьи: попарное сравнение с baseline в два раунда.

Запуск:
  python evaluation/judge.py --questions data/demo_questions.csv --golden data/demo_output.csv \
      --baseline runs/baseline.csv --candidate submission.csv --out runs/report.json

Сравнение двух вариантов между собой (Score варианта B относительно A, та же методика):
  python evaluation/judge.py --questions ... --golden ... --a runs/default.csv --b runs/short-answers.csv

Модель судьи: JUDGE_BASE_URL / JUDGE_API_KEY / JUDGE_MODEL, по умолчанию — те же, что LLM_*.
Подойдёт любая OpenAI-совместимая модель; абсолютные числа на другой модели не переносятся на платформу.

Судья через Codex CLI (подписка ChatGPT, без ключа API): --engine codex [--batch 6] [--codex-model ...].
Вопросы оцениваются пачками, один вызов `codex exec` на пачку и раунд.
"""

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))

from llm_client import LLMClient  # noqa: E402
from settings import Settings, load_env_file  # noqa: E402

sys.path.insert(0, str(ROOT / "evaluation"))
import judging  # noqa: E402  (общая методика судьи)
from judging import SYSTEM, USER, VERDICTS, metrics  # noqa: E402

load_env_file(ROOT / ".env")


CODEX_SYSTEM = SYSTEM.replace(
    "Тебе даны вопрос клиента (или диалог), эталонный ответ и два ответа: A и B.",
    "Тебе даны несколько случаев; в каждом — вопрос клиента (или диалог), эталонный ответ и два ответа: A и B. "
    "Оценивай каждый случай независимо.",
).split("Верни только JSON")[0] + """Ничего не запускай и не читай файлы: всё нужное — в этом сообщении.
Верни только JSON: {"verdicts": [{"id": "...", "verdict": "A_MUCH_BETTER | A_SLIGHTLY_BETTER | EQUAL | B_SLIGHTLY_BETTER | B_MUCH_BETTER", "reason": "одно предложение"}]} — по одному элементу на каждый случай."""

CODEX_TIMEOUT = 600


def codex_batch(items, model=None):
    """Вердикты Codex по пачке случаев (id, вопрос, эталон, A, B): {id: (балл B, пояснение)}; случая без вердикта в словаре нет."""
    codex = shutil.which("codex")
    if not codex:
        raise RuntimeError("Codex CLI не найден в PATH")
    cases = "\n\n".join(
        f"=== Случай {i} ===\n" + USER.format(question=q, golden=g, a=a, b=b) for i, q, g, a, b in items
    )
    prompt = CODEX_SYSTEM + "\n\n" + cases
    with tempfile.TemporaryDirectory() as workdir:
        out = Path(workdir) / "verdicts.txt"
        command = [codex, "exec", "-s", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-rules",
                   "--color", "never", "-C", workdir, "-o", str(out)]
        if model:
            command += ["-m", model]
        subprocess.run(command + ["-"], input=prompt.encode("utf-8"), stdout=subprocess.DEVNULL,
                       stderr=subprocess.PIPE, timeout=CODEX_TIMEOUT, check=True)
        raw = out.read_text(encoding="utf-8")
    data = json.loads(re.search(r"\{.*\}", raw, re.DOTALL).group(0))
    result = {}
    for entry in data.get("verdicts", []):
        verdict = str(entry.get("verdict", "")).strip().upper()
        if verdict in VERDICTS:
            result[str(entry.get("id", "")).strip()] = (VERDICTS[verdict], str(entry.get("reason", "")))
    return result


def codex_rounds(ids, questions, golden, baseline, candidate, batch, workers, model):
    """Оба раунда через Codex: {id: [(балл раунда 1, пояснение), (балл раунда 2, пояснение)]}."""
    jobs = []
    for start in range(0, len(ids), batch):
        part = ids[start:start + batch]
        jobs.append((0, [(i, questions[i], golden[i], baseline[i], candidate[i]) for i in part]))  # A — baseline
        jobs.append((1, [(i, questions[i], golden[i], candidate[i], baseline[i]) for i in part]))  # A — проверяемый

    def run(job):
        round_index, items = job
        try:
            return round_index, items, codex_batch(items, model), None
        except Exception as exc:
            return round_index, items, {}, f"сбой судьи: {type(exc).__name__}"

    found = {i: [(None, "сбой судьи: нет вердикта"), (None, "сбой судьи: нет вердикта")] for i in ids}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for round_index, items, verdicts, error in pool.map(run, jobs):
            for item in items:
                if item[0] in verdicts:
                    found[item[0]][round_index] = verdicts[item[0]]
                elif error:
                    found[item[0]][round_index] = (None, error)
    return found


def read_column(path, column):
    with open(path, encoding="utf-8-sig", newline="") as file:
        return {str(row["id"]).strip(): row[column] for row in csv.DictReader(file)}


def judge_round(client, question, golden, a, b):
    """Оценка ответа B относительно A по шкале 0..1 и пояснение; (None, причина) при сбое судьи."""
    chat = lambda messages: client.chat(  # noqa: E731
        messages, max_tokens=max(400, client.settings.max_tokens if client.thinking_seen else 400), temperature=0.0)
    return judging.judge_round(chat, question, golden, a, b)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--questions", required=True)
    parser.add_argument("--golden", required=True)
    parser.add_argument("--baseline", "--a", dest="baseline", required=True, help="ответы A: baseline или вариант A")
    parser.add_argument("--candidate", "--b", dest="candidate", required=True, help="ответы B: проверяемый вариант")
    parser.add_argument("--out", default="runs/report.json")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--engine", choices=("api", "codex"), default="api",
                        help="api — OpenAI-совместимая модель (JUDGE_*/LLM_*); codex — Codex CLI")
    parser.add_argument("--batch", type=int, default=6, help="случаев в одном вызове Codex")
    parser.add_argument("--codex-model", default=None)
    args = parser.parse_args()

    questions = read_column(args.questions, "question")
    golden = read_column(args.golden, "answer")
    baseline = read_column(args.baseline, "answer")
    candidate = read_column(args.candidate, "answer")
    ids = [i for i in questions if i in golden and i in baseline and i in candidate]

    if args.engine == "codex":
        found = codex_rounds(ids, questions, golden, baseline, candidate, max(1, args.batch), args.workers,
                             args.codex_model)
        judge = lambda i: (found[i][0], found[i][1])  # noqa: E731
    else:
        settings = Settings.load()
        settings = replace(
            settings,
            base_url=(os.getenv("JUDGE_BASE_URL") or settings.base_url).rstrip("/"),
            llm_key=os.getenv("JUDGE_API_KEY") or settings.llm_key,
            llm_model=os.getenv("JUDGE_MODEL") or settings.llm_model,
        )
        client = LLMClient(settings)
        judge = lambda i: (judge_round(client, questions[i], golden[i], a=baseline[i], b=candidate[i]),  # noqa: E731
                           judge_round(client, questions[i], golden[i], a=candidate[i], b=baseline[i]))

    def evaluate(question_id):
        q, g, base, cand = questions[question_id], golden[question_id], baseline[question_id], candidate[question_id]
        (first, reason_first), (second, reason_second) = judge(question_id)  # раунд 1: A — baseline; 2: A — проверяемый
        if first is None or second is None:
            return {"id": question_id, "score": None, "reasons": [reason_first, reason_second]}
        second = 1.0 - second
        return {"id": question_id, "score": (first + second) / 2, "rounds": [first, second],
                "reasons": [reason_first, reason_second], "question": q, "golden": g,
                "baseline": base, "candidate": cand}

    workers = 1 if args.engine == "codex" else args.workers  # Codex уже отработал параллельно
    with ThreadPoolExecutor(max_workers=workers) as pool:
        rows = list(pool.map(evaluate, ids))
    scored = [row for row in rows if row["score"] is not None]
    summary = metrics([row["score"] for row in scored])
    summary["judged"] = len(scored)
    summary["judge_errors"] = [row["id"] for row in rows if row["score"] is None]

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"B = {args.candidate} относительно A = {args.baseline}")
    print(f"Score {summary['score']:.3f} | Match Rate {summary['match_rate']:.3f} | Win Rate {summary['win_rate']:.3f} "
          f"| побед {summary['wins']}, поражений {summary['losses']}, ничьих {summary['draws']} "
          f"| ошибок судьи {len(summary['judge_errors'])}")
    for row in sorted(scored, key=lambda r: r["score"]):
        if row["score"] < 0.5:
            print(f"\n[{row['id']}] B хуже, балл {row['score']}: {row['reasons'][0]}\n  вопрос: {row['question'][:200]}"
                  f"\n  ответ B: {row['candidate'][:400]}")
    print(f"\nПолный отчёт: {out}")


if __name__ == "__main__":
    main()
