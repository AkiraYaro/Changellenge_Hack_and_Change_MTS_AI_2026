"""Технические метрики RAG в сервисе: метрики хода, значения LLM-оценщика в отладке, итог сессии, пакетные отчёты.

Формулы — evaluation/rag_metrics.py (общие с пакетной оценкой evaluation/rag_eval.py). Лексические метрики
считаются для каждого ответа без вызова модели; значения по модели — при оценке хода судьёй в режиме отладки.
"""

import json
import re
import threading
from pathlib import Path

from . import privacy
from .storage import ASSISTANT, USER

import judging  # noqa: E402  (путь к evaluation/ и core/ добавлен в config)
import rag_metrics as rm  # noqa: E402
from dialogue import ASSISTANT as CORE_ASSISTANT
from dialogue import USER as CORE_USER
from dialogue import Dialogue, parse
from examples import EXAMPLES

EVALUATOR_MAX_TOKENS = 1500
REPORT_NAME = re.compile(r"^rag-[\w.-]+\.json$")
# Отчёт по диалогам клиентов: строится из сохранённых сессий при открытии, файла нет.
DIALOGUES_REPORT = "dialogues"
DIALOGUES_MODE = "dialogues"
MAX_REPORT_SESSIONS = 500

_corpus_lock = threading.Lock()
_corpus = {}


def corpus_of(chunks):
    """Корпус для метрик строится один раз на набор фрагментов индекса."""
    with _corpus_lock:
        if _corpus.get("chunks") is not chunks:
            _corpus.update(chunks=chunks, corpus=rm.Corpus(chunks))
        return _corpus["corpus"]


def dialogue_of(messages):
    """Диалог из реплик сессии (последняя — вопрос клиента), обезличенный, как его видит консультант."""
    turns = [(CORE_USER if m["role"] == USER else CORE_ASSISTANT, privacy.mask(m["text"])) for m in messages]
    return Dialogue(tuple(turns[:-1]), turns[-1][1])


def turn_metrics(engine, history, trace, answer, latency_ms=None, ttft_ms=None):
    """Лексические метрики ответа на последнюю реплику history; None, если индекса нет или расчёт упал."""
    if engine.retriever is None or engine.consultant is None or not history:
        return None
    try:
        dialogue = dialogue_of(history)
        golden = judging.find_golden(dialogue.user_turns, EXAMPLES, parse)
        extra = engine.consultant.pinned_text + "\n" + dialogue.transcript()
        return rm.turn_metrics(corpus_of(engine.retriever.chunks), trace.standalone or dialogue.last_user, answer,
                               list(trace.hit_ids), list(trace.context_ids), golden, extra,
                               latency_ms=latency_ms, ttft_ms=ttft_ms)
    except Exception as exc:  # метрики не должны мешать ответу клиенту
        print(f"Метрики хода не посчитаны: {type(exc).__name__}", flush=True)
        return None


def model_evaluation(engine, chat, messages, message_id):
    """Значения LLM-оценщика для ответа message_id: (значения, причина сбоя или None)."""
    position = next((i for i, m in enumerate(messages) if m["id"] == message_id), None)
    if position is None or position == 0:
        return {}, "ответ не найден"
    trace = messages[position].get("trace") or {}
    ids = trace.get("context_ids") or trace.get("hit_ids") or []
    by_index = {chunk.index: chunk for chunk in engine.retriever.chunks}
    fragments = [by_index[i].text for i in ids if i in by_index]
    dialogue = dialogue_of(messages[:position])
    golden = judging.find_golden(dialogue.user_turns, EXAMPLES, parse)
    return rm.evaluate_with_model(chat, dialogue.transcript(), fragments, messages[position]["text"], golden,
                                  cited_count=len(ids))


def merged(trace, values, judge_score):
    """Метрики хода из трассы с дописанными значениями по модели; без лексических — только модельные."""
    metrics = (trace or {}).get("metrics") or {key: {rm.LEXICAL: None, rm.MODEL: None} for key in rm.TURN_KEYS}
    return rm.merge_model(metrics, values, judge_score)


def session_metrics(messages):
    """Итог сессии: средние метрики ходов, Latency и TTFT, лайки и дизлайки, доля переформулировок клиента."""
    traces = [m.get("trace") or {} for m in messages if m["role"] == ASSISTANT]
    rows = [trace["metrics"] for trace in traces if trace.get("metrics")]
    return {
        "turns": len(rows),
        "metrics": rm.summarize(rows),
        "latency_ms": rm.timing_stats([trace.get("total_ms") for trace in traces]),
        "ttft_ms": rm.timing_stats([trace.get("first_token_ms") for trace in traces]),
        "feedback": rm.feedback_summary([trace.get("feedback") for trace in traces]),
        "reformulation_rate": rm.reformulation_rate([m["text"] for m in messages if m["role"] == USER]),
    }


# --- отчёт по диалогам клиентов ---

def dialogue_report(sessions):
    """Отчёт в формате пакетного (rag_eval.py) по ходам сохранённых диалогов.

    sessions — пары (id сессии, реплики с трассами). Строка отчёта — ответ консультанта с метриками хода;
    сводка — средние метрики, Latency и TTFT с перцентилями. None, если ни у одного ответа нет метрик.
    """
    rows, traces, questions, used = [], [], [], 0
    for session_id, messages in sessions:
        turn, last_question, counted = 0, "", False
        for message in messages:
            if message["role"] == USER:
                turn += 1
                last_question = message["text"]
                questions.append(message["text"])
                continue
            trace = message.get("trace") or {}
            traces.append(trace)
            if not trace.get("metrics"):
                continue
            counted = True
            rows.append({"id": f"{session_id[:8]} · {turn}", "session_id": session_id, "message_id": message["id"],
                         "question": privacy.mask(last_question)[:300], "created_at": message.get("created_at"),
                         "hit_ids": trace.get("hit_ids") or [], "context_ids": trace.get("context_ids") or [],
                         "metrics": trace["metrics"]})
        used += counted
    if not rows:
        return None
    summary = rm.summarize([row["metrics"] for row in rows])
    for key in ("latency_ms", "ttft_ms"):
        if key in summary:
            stats = rm.timing_stats([row["metrics"][key][rm.LEXICAL] for row in rows if key in row["metrics"]])
            summary[key].update({"p50": stats["p50"], "p95": stats["p95"]})
    feedback = rm.feedback_summary([trace.get("feedback") for trace in traces])
    created = max((row["created_at"] for row in rows if row.get("created_at")), default=None)
    return {
        "name": "Диалоги с клиентами",
        "mode": DIALOGUES_MODE,
        "created": created,
        "questions": len(rows),
        "settings": {"sessions": used, "likes": feedback["likes"], "dislikes": feedback["dislikes"],
                     "reformulation_rate": rm.reformulation_rate(questions),
                     "relevance": "эталон — только для реплик, совпавших с демо-вопросами"},
        "seconds": 0,
        "summary": summary,
        "rows": rows,
        "robustness_rows": [],
    }


def dialogue_item(report_data):
    """Строка списка отчётов для отчёта по диалогам."""
    return {"file": DIALOGUES_REPORT, "name": report_data["name"], "mode": DIALOGUES_MODE,
            "created": report_data["created"], "questions": report_data["questions"],
            "settings": report_data["settings"]}


# --- пакетные отчёты evaluation/rag_eval.py ---

def reports(directory):
    """Список отчётов rag-*.json каталога: имя, режим, дата, число вопросов; каталога нет — пустой список."""
    folder = Path(directory)
    if not folder.is_dir():
        return []
    items = []
    for path in sorted(folder.glob("rag-*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        if not REPORT_NAME.match(path.name):
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        items.append({"file": path.name, "name": data.get("name"), "mode": data.get("mode"),
                      "created": data.get("created"), "questions": data.get("questions"),
                      "settings": data.get("settings")})
    return items


def report(directory, name):
    """Содержимое отчёта по имени файла или None; имя проверяется, путь не выходит за каталог."""
    if not REPORT_NAME.match(name or ""):
        return None
    folder = Path(directory).resolve()
    path = (folder / name).resolve()
    if path.parent != folder or not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
