"""Ответы простого baseline на демо-вопросы — опора для локального Score по формуле платформы.

    python tools/baseline_answers.py [--codex] [--questions demo_questions.csv] [--out runs/answers-baseline.csv]

Baseline (evaluation/judging.py): лексический поиск по реплике клиента, 5 фрагментов, короткий промпт,
без анализа запроса, примеров и проверок. Ответы baseline платформы не раскрыты; это приближение.
Модель — LLM_BASE_URL / LLM_API_KEY / LLM_MODEL или Codex CLI (--codex, как tools/local_run.py).
Затем: python evaluation/judge.py --engine codex --questions data/demo_questions.csv
    --golden data/demo_output.csv --a runs/answers-baseline.csv --b runs/answers-<вариант>-r1.csv
"""

import argparse
import csv
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for folder in ("core", "evaluation", "tools"):
    sys.path.insert(0, str(ROOT / folder))

import judging  # noqa: E402
from dialogue import parse  # noqa: E402
from kb_loader import load_chunks  # noqa: E402
from llm_client import LLMClient  # noqa: E402
from retrieval import Retriever  # noqa: E402
from settings import Settings, load_env_file  # noqa: E402

load_env_file(ROOT / ".env")

KNOWLEDGE_BASE_NAMES = ("knowledge-base.zip", "knowledge_base.zip", "kb.zip")


def main():
    parser = argparse.ArgumentParser(description="Ответы простого baseline на демо-вопросы")
    parser.add_argument("--questions", default="demo_questions.csv", help="файл вопросов в data/")
    parser.add_argument("--out", default=str(ROOT / "runs" / "answers-baseline.csv"))
    parser.add_argument("--codex", action="store_true", help="генерация через Codex CLI")
    parser.add_argument("--model", default="gpt-6-luna", help="модель Codex")
    parser.add_argument("--effort", default="low")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()

    data = ROOT / "data"
    knowledge_base = next((data / name for name in KNOWLEDGE_BASE_NAMES if (data / name).is_file()), None)
    if knowledge_base is None:
        sys.exit("Нет базы знаний в data/")
    with (data / args.questions).open(encoding="utf-8-sig", newline="") as file:
        questions = [(str(row["id"]).strip(), str(row.get("question") or "")) for row in csv.DictReader(file)]

    settings = Settings.load()
    if args.codex:
        import codex_proxy
        proxy = codex_proxy.start(model=args.model, effort=args.effort)
        settings = replace(settings, base_url=proxy.url, llm_key="local", request_timeout=codex_proxy.CALL_TIMEOUT)
    elif not (settings.base_url and settings.llm_key):
        sys.exit("Нет доступа к модели: задайте LLM_BASE_URL и LLM_API_KEY в .env или запустите с --codex")
    client = LLMClient(settings)
    retriever = Retriever(load_chunks(knowledge_base))  # лексический индекс, без эмбеддингов

    def answer(item):
        question_id, text = item
        try:
            reply, _ = judging.baseline_answer(lambda messages: client.chat(messages, max_tokens=600), retriever,
                                               parse(text))
        except Exception as exc:
            print(f"[{question_id}] baseline не ответил: {type(exc).__name__}", file=sys.stderr)
            reply = ""
        return question_id, reply or "Не могу ответить, обратитесь к специалисту."

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        rows = list(pool.map(answer, questions))
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, quoting=csv.QUOTE_ALL, lineterminator="\n")
        writer.writerow(["id", "answer"])
        writer.writerows(rows)
    print(f"Ответы baseline: {out} ({len(rows)})")


if __name__ == "__main__":
    main()
