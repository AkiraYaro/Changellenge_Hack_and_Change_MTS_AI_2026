"""Оценки реранжирования лучшего фрагмента по вопросам — для подбора порога refusal_threshold.

Запуск: python tools/rerank_scores.py [файл вопросов] — нужен доступ к прокси (переменные окружения или .env).
Печатает id вопроса и оценку лучшего фрагмента, без текстов. Порог выбирается между оценками вопросов,
на которые в базе нет ответа, и остальных; значение — в core/variant.py или в варианте tools/variants.py.
"""

import csv
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))

import dialogue  # noqa: E402
from kb_loader import load_chunks  # noqa: E402
from llm_client import LLMClient  # noqa: E402
from retrieval import Retriever  # noqa: E402
from settings import Settings, load_env_file  # noqa: E402


def main():
    load_env_file(ROOT / ".env")
    settings = Settings.load()
    questions = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data" / "demo_questions.csv"
    client = LLMClient(settings)
    retriever = Retriever(load_chunks(ROOT / "data" / "knowledge-base.zip"), client)
    with questions.open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file))
    scored = []
    for row in rows:
        parsed = dialogue.parse(row["question"])
        query = " ".join(parsed.user_turns[-3:])
        result = retriever.search([query, parsed.last_user], rerank_query=query, top_n=settings.top_n, pool=settings.top_k)
        best = max((hit.rerank for hit in result.hits if hit.rerank is not None), default=None)
        scored.append((row["id"], best))
    for question_id, best in sorted(scored, key=lambda pair: (pair[1] is None, pair[1])):
        print(f"{question_id}\t{'нет оценки (реранкер недоступен)' if best is None else format(best, '.3f')}")


if __name__ == "__main__":
    main()
