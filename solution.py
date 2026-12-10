"""Точка входа сабмита МТС EnergyTool: questions.csv -> submission.csv.

Все параметры доступа берутся из переменных окружения платформы.
"""

import csv
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from concurrent.futures import TimeoutError as FutureTimeout
from dataclasses import replace
from pathlib import Path

STARTED = time.monotonic()
ROOT = Path(__file__).resolve().parent
# В репозитории модули лежат в core/, в ZIP-сабмите — в корне рядом со solution.py.
for location in (ROOT / "core", ROOT):
    if location.is_dir() and str(location) not in sys.path:
        sys.path.insert(0, str(location))

from consultant import Consultant  # noqa: E402
from examples import style_examples  # noqa: E402
from kb_loader import load_chunks  # noqa: E402
from llm_client import LLMClient  # noqa: E402
from prompts import FALLBACK_ANSWER  # noqa: E402
from retrieval import Retriever  # noqa: E402
from settings import Settings, env, load_env_file, number  # noqa: E402
from variant import VARIANT, VARIANT_NAME  # noqa: E402

load_env_file(ROOT / ".env")

# Лимит платформы — 20 минут; внутренний бюджет оставляет запас на запуск и запись файла.
BUDGET_SECONDS = number("SOLUTION_BUDGET_SECONDS", 16 * 60, 30, 19 * 60)
# Медленный API не должен ухудшать ответы: вопрос не обрывается по собственному тайм-ауту (только общий дедлайн),
# запрос ждёт ответа дольше и повторяется больше раз, индекс базы строится с запасом по времени.
INDEX_BUDGET_SECONDS = 240
REQUEST_TIMEOUT_SECONDS = number("REQUEST_TIMEOUT", 120.0, 5.0, 300.0, float)
REQUEST_RETRIES = 4  # перегрузка (429, 5xx) и сбои сети; зависший запрос повторяется один раз
SECOND_PASS_MIN_SECONDS = 20  # меньше остатка — второй проход не начинается
OUTPUT_PATH = Path(env("SUBMISSION_PATH", default="submission.csv"))


def log(message):
    print(message, flush=True)


def find_file(data_dir, names):
    for root in (Path(data_dir), ROOT / data_dir, Path.cwd()):
        for name in names:
            path = root / name
            if path.is_file():
                return path
    raise FileNotFoundError(f"Не найдены файлы: {', '.join(names)}")


def read_questions(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        return [(str(row["id"]).strip(), str(row.get("question") or "")) for row in csv.DictReader(file)]


def write_submission(questions, answers):
    temporary = OUTPUT_PATH.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, quoting=csv.QUOTE_ALL, lineterminator="\n")
        writer.writerow(["id", "answer"])
        for (question_id, _), answer in zip(questions, answers):
            writer.writerow([question_id, " ".join((answer or FALLBACK_ANSWER).split())])
    os.replace(temporary, OUTPUT_PATH)


def percentile(values, share):
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def weak(trace):
    """Ответ без модели или заглушка: кандидат на второй проход."""
    return trace is None or trace.extractive or trace.fallback


def run_report(answers, outcomes, elapsed, second_pass=(0, 0)):
    """Сводка прогона без текстов вопросов и ответов: куда ушло время и где ответы-заглушки."""
    traces = [trace for trace in outcomes.values() if trace is not None]
    unfinished = sum(1 for position in range(len(answers)) if position not in outcomes)
    skipped = sum(1 for trace in outcomes.values() if trace is None)
    errors = {}
    for trace in traces:
        for stage, kind in trace.errors:
            errors[f"{stage}: {kind}"] = errors.get(f"{stage}: {kind}", 0) + 1
    words = [len(answer.split()) for answer in answers if answer != FALLBACK_ANSWER]
    asked = sum(1 for answer in answers if answer != FALLBACK_ANSWER and "?" in answer)
    lines = [
        f"Вариант: {VARIANT_NAME}",
        f"Заглушек: {answers.count(FALLBACK_ANSWER)} из {len(answers)} (фрагментов не найдено)",
        f"Без модели, по найденным фрагментам: модель не ответила — {sum(1 for t in traces if t.extractive)}, "
        f"не успели начать — {skipped}, не завершены (срок или сбой) — {unfinished}",
        f"Второй проход: вопросов {second_pass[0]}, улучшено {second_pass[1]}",
        f"Повторных генераций: {sum(1 for t in traces if t.retried)}",
        "Ошибки по видам: " + ("; ".join(f"{name} — {count}" for name, count in sorted(errors.items())) or "нет"),
        f"Слов в ответе: медиана {percentile(words, 0.5)}, 90-й перцентиль {percentile(words, 0.9)}; "
        f"ответов с вопросом: {asked / len(words):.0%}" if words else "Слов в ответе: нет ответов модели",
        f"Плотный поиск: {sum(1 for t in traces if t.used_dense)}, реранжирование: {sum(1 for t in traces if t.used_rerank)} "
        f"из {len(traces)}",
    ]
    stages = (("анализ", ("analysis",)), ("поиск", ("search", "rerank")), ("генерация", ("generation",)))
    parts = []
    for title, keys in stages:
        values = [sum(t.timings.get(key, 0.0) for key in keys) for t in traces if any(key in t.timings for key in keys)]
        if values:
            parts.append(f"{title} {percentile(values, 0.5):.1f}/{percentile(values, 0.9):.1f}")
    lines.append("Время на вопрос, с (медиана/90-й перцентиль): " + (", ".join(parts) or "нет данных")
                 + f"; всего {elapsed:.0f} с")
    return "Отчёт о прогоне\n" + "\n".join("  " + line for line in lines)


def main():
    settings = replace(Settings.load(), request_timeout=REQUEST_TIMEOUT_SECONDS)
    deadline = STARTED + BUDGET_SECONDS
    question_names = [env("QUESTIONS_FILE")] if env("QUESTIONS_FILE") else ["questions.csv", "train.csv"]
    questions = read_questions(find_file(settings.data_dir, question_names))
    answers = [FALLBACK_ANSWER] * len(questions)
    write_submission(questions, answers)  # файл существует с первой секунды

    client = LLMClient(settings, retries=REQUEST_RETRIES, timeout_retries=1)
    try:
        chunks = load_chunks(find_file(settings.data_dir, ["knowledge-base.zip", "knowledge_base.zip", "kb.zip"]))
        retriever = Retriever(chunks, client, deadline=STARTED + INDEX_BUDGET_SECONDS)
    except Exception as exc:
        log(f"Не удалось подготовить базу знаний: {type(exc).__name__}: {exc}")
        return
    consultant = Consultant(
        chunks, retriever, client, settings, style_examples(VARIANT["own_examples"]),
        exclude_exact_examples=env("EXCLUDE_EXACT_EXAMPLES") == "1",
    )
    log(f"Вариант: {VARIANT_NAME}; вопросов: {len(questions)}; фрагментов: {len(chunks)}; "
        f"плотный поиск: {retriever.embeddings is not None}; потоков: {settings.max_workers}")

    outcomes = {}  # позиция -> трасса или None, если вопрос не начат; заполняется по мере получения ответов

    def work(position, text):
        # Путь обработки один для всех вопросов и не зависит от скорости API: собственного тайм-аута у вопроса нет,
        # скорость влияет только на то, успеет ли вопрос начаться и завершиться до общего дедлайна.
        if time.monotonic() >= deadline - 5:
            return position, consultant.extractive_reply(text).answer, None
        reply = consultant.reply(text, deadline=deadline)
        return position, reply.answer, reply.trace

    def run_pass(positions, accept):
        """Обрабатывает вопросы в пуле до дедлайна; accept решает, заменяет ли ответ прежний. Возвращает число замен."""
        futures = {position: pool.submit(work, position, questions[position][1]) for position in positions}
        received, replaced = set(), 0

        def take(future):
            nonlocal replaced
            try:
                position, answer, trace = future.result()
            except Exception as exc:
                log(f"Ошибка обработки вопроса: {type(exc).__name__}: {exc}")
                return
            received.add(position)
            if accept(trace):
                answers[position], outcomes[position] = answer, trace
                replaced += 1
                if replaced % 20 == 0:
                    write_submission(questions, answers)
                    log(f"Готово {replaced}/{len(futures)} за {time.monotonic() - STARTED:.0f} с")

        try:
            for future in as_completed(futures.values(), timeout=max(1.0, deadline - time.monotonic())):
                take(future)
        except FutureTimeout:
            log("Бюджет времени исчерпан")
        # Ответ мог завершиться между срабатыванием тайм-аута и этой строкой.
        for position, future in futures.items():
            if position not in received and future.done():
                take(future)
        return replaced

    pool = ThreadPoolExecutor(max_workers=settings.max_workers)
    run_pass(range(len(questions)), accept=lambda trace: True)
    # Незавершённые и упавшие вопросы — ответ по фрагментам без модели (лексический поиск, доли секунды на вопрос).
    for position, (_, text) in enumerate(questions):
        if position not in outcomes:
            try:
                answers[position] = consultant.extractive_reply(text).answer
            except Exception as exc:
                log(f"Ответ без модели не собран: {type(exc).__name__}")
    write_submission(questions, answers)

    # Второй проход: вопросы с ответом без модели или заглушкой — ещё раз, пока остаётся бюджет.
    retry = [position for position in range(len(questions)) if weak(outcomes.get(position))]
    second_pass = (0, 0)
    if retry and deadline - time.monotonic() > SECOND_PASS_MIN_SECONDS:
        log(f"Второй проход: {len(retry)} вопросов, осталось {deadline - time.monotonic():.0f} с")
        second_pass = (len(retry), run_pass(retry, accept=lambda trace: not weak(trace)))
    write_submission(questions, answers)
    log(f"Готов {OUTPUT_PATH}: {len(questions)} ответов, заглушек: {answers.count(FALLBACK_ANSWER)}, "
        f"время: {time.monotonic() - STARTED:.0f} с")
    try:
        log(run_report(answers, outcomes, time.monotonic() - STARTED, second_pass))
    except Exception as exc:  # отчёт не должен ронять сабмит
        log(f"Отчёт о прогоне не собран: {type(exc).__name__}")
    pool.shutdown(wait=False, cancel_futures=True)
    sys.stdout.flush()
    # Зависшие сетевые потоки не должны удерживать процесс после записи результата.
    os._exit(0)


if __name__ == "__main__":
    main()
