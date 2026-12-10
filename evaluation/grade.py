"""Оценка близости ответов к эталону: балл 0–10 на каждый ответ через Codex CLI, без второго прогона для сравнения.

    python evaluation/grade.py runs/answers-short-80-r1.csv runs/answers-short-80-r2.csv runs/answers-golden-prompt-r1.csv
        [--questions data/demo_questions.csv] [--golden data/demo_output.csv] [--batch 6] [--workers 4]

Файлы `answers-<вариант>-rN.csv` одного варианта объединяются: выводится средний балл по прогонам и разброс.
Части балла: факты (0–4), поведение (0–3), форма (0–3). Полный отчёт — runs/grade-report.json.
"""

import argparse
import csv
import json
import re
import statistics
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from codex_proxy import codex_answer  # noqa: E402

PARTS = {"facts": 4, "behavior": 3, "form": 3}

INSTRUCTIONS = """Ты — строгий эксперт, проверяющий ответы ИИ-консультанта МТС EnergyTool клиентам.
Ничего не запускай и не читай файлы: всё нужное — в этом сообщении.
В каждом случае даны вопрос клиента (или диалог), эталонный ответ и проверяемый ответ.
Оцени, насколько проверяемый ответ близок к эталону, по трём частям:
- facts (0–4): есть ли ключевые факты эталона (то, что делает эталон полезным) и нет ли выдуманного, неверного
  или противоречащего эталону. 4 — все ключевые факты эталона и ничего лишнего неверного; 0 — факты эталона
  отсутствуют или ответ им противоречит. Факт, которого нет в эталоне, не штрафуй, если он не противоречит эталону
  и не выглядит выдумкой (конкретные цифры, сроки и обещания без опоры — выдумка).
- behavior (0–3): то же поведение консультанта, что в эталоне: тот же прямой ответ (да/нет, можно/нельзя);
  уточняющий вопрос есть, если он есть в эталоне, и спрашивает о том же параметре; нет вопроса, если эталон
  отвечает без него; отказ или предложение специалиста — только если так в эталоне.
- form (0–3): близость формы: длина того же порядка, прямой ответ в начале, голос компании, без списков,
  воды, лишних оговорок и перенаправлений.
Оценивай каждый случай независимо.
Верни только JSON: {"grades": [{"id": "...", "facts": 0-4, "behavior": 0-3, "form": 0-3, "note": "что отличается от эталона, одно предложение"}]} — по одному элементу на каждый случай."""

CASE = """=== Случай {id} ===
Вопрос клиента:
{question}

Эталонный ответ:
{golden}

Проверяемый ответ:
{answer}"""


def read_column(path, column):
    with open(path, encoding="utf-8-sig", newline="") as file:
        return {str(row["id"]).strip(): row[column] for row in csv.DictReader(file)}


def variant_of(path):
    return re.sub(r"-r\d+$", "", re.sub(r"^answers-", "", Path(path).stem))


def grade_batch(items, model, effort):
    """{id: (балл 0–10, части, пояснение)} по пачке (id, вопрос, эталон, ответ); случая без оценки в словаре нет."""
    prompt = INSTRUCTIONS + "\n\n" + "\n\n".join(
        CASE.format(id=i, question=q, golden=g, answer=a) for i, q, g, a in items
    )
    raw = codex_answer(prompt, model, effort)
    data = json.loads(re.search(r"\{.*\}", raw, re.DOTALL).group(0))
    result = {}
    for entry in data.get("grades", []):
        try:
            parts = {name: min(top, max(0, float(entry[name]))) for name, top in PARTS.items()}
        except (KeyError, TypeError, ValueError):
            continue
        result[str(entry.get("id", "")).strip()] = (sum(parts.values()), parts, str(entry.get("note", "")))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("answers", nargs="+")
    parser.add_argument("--questions", default=str(ROOT / "data" / "demo_questions.csv"))
    parser.add_argument("--golden", default=str(ROOT / "data" / "demo_output.csv"))
    parser.add_argument("--batch", type=int, default=6)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--model", default="gpt-6.1-sol")
    parser.add_argument("--effort", default="medium")
    parser.add_argument("--out", default=str(ROOT / "runs" / "grade-report.json"))
    args = parser.parse_args()

    questions = read_column(args.questions, "question")
    golden = read_column(args.golden, "answer")
    files = {path: read_column(path, "answer") for path in args.answers}
    for path, answers in list(files.items()):
        top = max(Counter(answers.values()).values(), default=0)
        if top > len(answers) / 2:
            print(f"Пропуск {path}: {top} из {len(answers)} ответов одинаковые — похоже на сбой генерации", file=sys.stderr)
            del files[path]
    jobs = []
    for path, answers in files.items():
        ids = [i for i in questions if i in golden and i in answers]
        for start in range(0, len(ids), args.batch):
            part = ids[start:start + args.batch]
            jobs.append((path, [(i, questions[i], golden[i], answers[i]) for i in part]))

    def run(job):
        path, items = job
        try:
            return path, grade_batch(items, args.model, args.effort)
        except Exception as exc:
            print(f"Сбой оценки {path}: {type(exc).__name__}", file=sys.stderr)
            return path, {}

    grades = {path: {} for path in files}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for path, result in pool.map(run, jobs):
            grades[path].update(result)

    report = {"files": {}, "variants": {}}
    for path, result in grades.items():
        scores = [score for score, _, _ in result.values()]
        report["files"][path] = {
            "variant": variant_of(path),
            "mean": statistics.mean(scores) if scores else None,
            "graded": len(scores),
            "parts": {name: statistics.mean(p[name] for _, p, _ in result.values()) for name in PARTS} if result else {},
            "rows": {i: {"score": s, "parts": p, "note": n, "answer": files[path][i]} for i, (s, p, n) in result.items()},
        }
    for variant in dict.fromkeys(info["variant"] for info in report["files"].values()):
        runs = [info for info in report["files"].values() if info["variant"] == variant and info["mean"] is not None]
        means = [info["mean"] for info in runs]
        per_question = {}
        for info in runs:
            for i, row in info["rows"].items():
                per_question.setdefault(i, []).append(row["score"])
        report["variants"][variant] = {
            "mean": statistics.mean(means) if means else None,
            "spread": (max(means) - min(means)) if len(means) > 1 else 0.0,
            "runs": len(means),
            "parts": {name: statistics.mean(info["parts"][name] for info in runs) for name in PARTS} if runs else {},
            "questions": {i: statistics.mean(v) for i, v in sorted(per_question.items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 0)},
        }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    for path, info in report["files"].items():
        mean = f"{info['mean']:.2f}" if info["mean"] is not None else "—"
        print(f"{Path(path).name}: {mean} из 10 (оценено {info['graded']})")
    print()
    for variant, info in report["variants"].items():
        if info["mean"] is None:
            continue
        parts = ", ".join(f"{name} {value:.2f}/{PARTS[name]}" for name, value in info["parts"].items())
        print(f"{variant}: {info['mean']:.2f} из 10 по {info['runs']} прогонам (разброс {info['spread']:.2f}); {parts}")
        weakest = sorted(info["questions"].items(), key=lambda kv: kv[1])[:5]
        print("  слабые вопросы: " + ", ".join(f"{i} ({score:.1f})" for i, score in weakest))
    print(f"\nПолный отчёт: {out}")


if __name__ == "__main__":
    main()
