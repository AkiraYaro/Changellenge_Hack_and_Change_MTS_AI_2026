"""Методика LLM-судьи платформы и простой baseline; общий модуль стенда оценки и сервиса.

Регламент: судья сравнивает ответ команды с ответом baseline, ориентируясь на эталон, в два раунда
(раунд 1: A — baseline, B — команда; раунд 2: A — команда, B — baseline). Шкала раунда относительно baseline:
1 — значительно лучше, 0,75 — немного лучше, 0,5 — сопоставимо, 0,25 — немного хуже, 0 — значительно хуже.
Балл вопроса — среднее двух раундов. Match Rate — средний балл; Win Rate — победы / (победы + поражения),
ничьи не считаются (все ничьи — 0,5); Score = 0,7·Match Rate + 0,3·Win Rate.

Модуль без побочных эффектов при импорте: модель передаётся функцией chat(messages) -> текст.
"""

import json
import re
import time

VERDICTS = {"A_MUCH_BETTER": 0.0, "A_SLIGHTLY_BETTER": 0.25, "EQUAL": 0.5, "B_SLIGHTLY_BETTER": 0.75, "B_MUCH_BETTER": 1.0}

# Подписи балла хода (балл ответа команды относительно baseline).
LABELS = ((0.875, "значительно лучше baseline"), (0.625, "немного лучше baseline"), (0.375, "сопоставимо с baseline"),
          (0.125, "немного хуже baseline"), (-1.0, "значительно хуже baseline"))

GOLDEN, KNOWLEDGE = "golden", "knowledge"

SYSTEM = """Ты — строгий эксперт, оценивающий ответы ИИ-консультанта МТС EnergyTool клиентам.
Тебе даны вопрос клиента (или диалог), эталонный ответ и два ответа: A и B.
Сравни A и B по близости к эталону: фактическая точность и отсутствие выдумок, полнота по существу,
поведение консультанта (прямой ответ, уместный уточняющий вопрос, корректный отказ, если данных нет),
краткость и понятность. Длина сама по себе не достоинство.
Верни только JSON: {"verdict": "A_MUCH_BETTER | A_SLIGHTLY_BETTER | EQUAL | B_SLIGHTLY_BETTER | B_MUCH_BETTER", "reason": "одно-два предложения"}"""

USER = """Вопрос клиента:
{question}

Эталонный ответ:
{golden}

Ответ A:
{a}

Ответ B:
{b}"""

# Эталона нет (реплика вне демо-набора): судья сверяет ответы с материалами базы знаний.
SYSTEM_KNOWLEDGE = SYSTEM.replace(
    "Тебе даны вопрос клиента (или диалог), эталонный ответ и два ответа: A и B.\n"
    "Сравни A и B по близости к эталону:",
    "Тебе даны вопрос клиента (или диалог), фрагменты базы знаний EnergyTool и два ответа: A и B.\n"
    "Эталонного ответа нет: хороший ответ опирается только на эти фрагменты, а если ответа в них нет — прямо "
    "говорит об этом и предлагает специалиста.\nСравни A и B:",
)

USER_KNOWLEDGE = """Вопрос клиента:
{question}

Фрагменты базы знаний:
{golden}

Ответ A:
{a}

Ответ B:
{b}"""

BASELINE_SYSTEM = """Ты — консультант МТС EnergyTool. Ответь на последний вопрос клиента по материалам ниже.
Если в материалах нет ответа, скажи об этом и предложи связаться со специалистом. Ответ — один короткий абзац на русском."""

BASELINE_USER = """Материалы:
{fragments}

Диалог с клиентом:
{transcript}"""

BASELINE_TOP_N = 5


def _normalized(text):
    return " ".join(re.sub(r"[^\w\s]", " ", (text or "").lower().replace("ё", "е")).split())


def find_golden(user_turns, examples, parse):
    """Эталон демо-набора для диалога с теми же репликами клиента или None.

    examples — пары (текст вопроса, эталон); parse — разбор текста вопроса в Dialogue (core/dialogue.py).
    """
    wanted = [_normalized(turn) for turn in user_turns]
    for question, golden in examples:
        if [_normalized(turn) for turn in parse(question).user_turns] == wanted:
            return golden
    return None


def baseline_fragments(retriever, dialogue):
    """Фрагменты простого baseline: лексический поиск по реплике клиента, без плотного канала и реранжирования."""
    expired = time.monotonic() - 1  # истёкший срок: поиск без эмбеддингов и реранжирования
    hits = retriever.search([dialogue.last_user], top_n=BASELINE_TOP_N, deadline=expired).hits
    return "\n\n".join(f"### {hit.chunk.breadcrumb}\n{hit.chunk.body}" for hit in hits)


def baseline_answer(chat, retriever, dialogue):
    """Ответ простого baseline и его фрагменты (они же — материалы судьи, когда эталона нет)."""
    fragments = baseline_fragments(retriever, dialogue)
    answer = " ".join((chat(baseline_messages(fragments, dialogue.transcript())) or "").split())
    return answer, fragments


def verdict_label(score):
    if score is None:
        return "не оценено"
    return next(label for threshold, label in LABELS if score >= threshold)


def baseline_messages(fragments, transcript):
    """Сообщения простого baseline: найденные фрагменты и диалог, без анализа запроса, примеров и проверок."""
    return [
        {"role": "system", "content": BASELINE_SYSTEM},
        {"role": "user", "content": BASELINE_USER.format(fragments=fragments or "Материалов не найдено.",
                                                         transcript=transcript)},
    ]


def judge_messages(question, reference, a, b, kind=GOLDEN):
    system, user = (SYSTEM, USER) if kind == GOLDEN else (SYSTEM_KNOWLEDGE, USER_KNOWLEDGE)
    return [{"role": "system", "content": system},
            {"role": "user", "content": user.format(question=question, golden=reference, a=a, b=b)}]


def parse_verdict(raw):
    """Балл B относительно A по шкале 0..1 и пояснение из ответа судьи; ValueError, если вердикт не по шкале."""
    match = re.search(r"\{.*\}", raw or "", re.DOTALL)
    if not match:
        raise ValueError("нет JSON")
    data = json.loads(match.group(0))
    verdict = str(data.get("verdict", "")).strip().upper()
    if verdict not in VERDICTS:
        raise ValueError("вердикт не по шкале")
    return VERDICTS[verdict], str(data.get("reason", "")).strip()


def judge_round(chat, question, reference, a, b, kind=GOLDEN):
    """Один раунд: (балл B относительно A, пояснение) или (None, причина сбоя)."""
    try:
        return parse_verdict(chat(judge_messages(question, reference, a, b, kind)))
    except Exception as exc:
        return None, f"сбой судьи: {type(exc).__name__}"


def judge_pair(chat, question, reference, baseline, candidate, kind=GOLDEN):
    """Два раунда со сменой мест; балл ответа candidate относительно baseline по регламенту.

    Возвращает {"score", "rounds", "reasons", "label"}; score = None при сбое любого раунда.
    """
    first, reason_first = judge_round(chat, question, reference, a=baseline, b=candidate, kind=kind)
    second, reason_second = judge_round(chat, question, reference, a=candidate, b=baseline, kind=kind)
    if first is None or second is None:
        return {"score": None, "rounds": [first, None if second is None else 1.0 - second],
                "reasons": [reason_first, reason_second], "label": verdict_label(None)}
    second = 1.0 - second
    score = (first + second) / 2
    return {"score": score, "rounds": [first, second], "reasons": [reason_first, reason_second],
            "label": verdict_label(score)}


def metrics(scores):
    """Match Rate, Win Rate и Score по правилам регламента; scores — баллы успешно оценённых вопросов."""
    if not scores:
        return {"match_rate": 0.0, "win_rate": 0.5, "score": 0.0, "wins": 0, "losses": 0, "draws": 0}
    wins = sum(1 for s in scores if s > 0.5)
    losses = sum(1 for s in scores if s < 0.5)
    match_rate = sum(scores) / len(scores)
    win_rate = wins / (wins + losses) if wins + losses else 0.5
    return {
        "match_rate": match_rate,
        "win_rate": win_rate,
        "score": 0.7 * match_rate + 0.3 * win_rate,
        "wins": wins,
        "losses": losses,
        "draws": len(scores) - wins - losses,
    }
