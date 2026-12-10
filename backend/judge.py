"""Оценка ответа консультанта по методике LLM-судьи платформы (режим отладки).

Ответ консультанта сравнивается с ответом простого baseline в два раунда со сменой мест. Эталон — ответ
демо-набора, если реплики клиента совпадают с демо-вопросом (файлы демо-набора читаются из каталога данных
при запуске), иначе — фрагменты базы знаний. Методика и расчёт метрик — evaluation/judging.py.
"""

import os
import time
from dataclasses import replace

from . import privacy
from .storage import ASSISTANT, USER

import judging  # noqa: E402  (путь к evaluation/ добавлен в config)
from dialogue import ASSISTANT as CORE_ASSISTANT
from dialogue import USER as CORE_USER
from dialogue import Dialogue, parse
from examples import EXAMPLES
from llm_client import LLMClient

REFERENCE_LABELS = {judging.GOLDEN: "эталон демо-набора", judging.KNOWLEDGE: "фрагменты базы знаний"}
JUDGE_MAX_TOKENS = 400


class JudgeUnavailable(Exception):
    """Оценка невозможна: нет доступа к модели, индекса или ответа консультанта."""


def _dialogue(messages):
    turns = [(CORE_USER if m["role"] == USER else CORE_ASSISTANT, privacy.mask(m["text"])) for m in messages]
    return Dialogue(tuple(turns[:-1]), turns[-1][1])


def _knowledge(engine, fragments, sources):
    """Материалы судьи без эталона: фрагменты baseline и фрагменты, на которые опирался консультант."""
    wanted = {(source.get("doc"), source.get("section")) for source in sources or []}
    used = [chunk for chunk in engine.retriever.chunks if (chunk.doc, chunk.breadcrumb) in wanted]
    extra = "\n\n".join(f"### {chunk.breadcrumb}\n{chunk.body}" for chunk in used if chunk.body not in fragments)
    return "\n\n".join(part for part in (fragments, extra) if part) or "Фрагментов не найдено."


_judge_clients = {}


def _judge_client(engine):
    """Клиент судьи: модель JUDGE_MODEL (адрес и ключ JUDGE_BASE_URL / JUDGE_API_KEY), по умолчанию — клиент генерации."""
    model = os.getenv("JUDGE_MODEL")
    if not model:
        return engine.client
    if model not in _judge_clients:
        settings = replace(
            engine.settings,
            base_url=(os.getenv("JUDGE_BASE_URL") or engine.settings.base_url).rstrip("/"),
            llm_key=os.getenv("JUDGE_API_KEY") or engine.settings.llm_key,
            llm_model=model,
        )
        _judge_clients[model] = LLMClient(settings, retries=1)
    return _judge_clients[model]


def _chat(client, max_tokens):
    def chat(messages):
        tokens = max(max_tokens, client.settings.max_tokens if client.thinking_seen else max_tokens)
        return client.chat(messages, max_tokens=tokens, temperature=0.0)

    return chat


def chat_for(engine, max_tokens):
    """Вызов модели судьи (для оценщика метрик RAG) с заданным запасом токенов."""
    return _chat(_judge_client(engine), max_tokens)


def evaluate(engine, messages, message_id):
    """Оценка ответа message_id по репликам сессии до него включительно; словарь для трассы хода."""
    if not engine.model_configured or engine.retriever is None:
        raise JudgeUnavailable("Оценка недоступна: нет доступа к модели или индекса базы знаний")
    position = next((i for i, m in enumerate(messages) if m["id"] == message_id), None)
    if position is None or messages[position]["role"] != ASSISTANT or position == 0:
        raise JudgeUnavailable("Ответ консультанта не найден")
    answer = messages[position]["text"]
    dialogue = _dialogue(messages[:position])
    started = time.monotonic()
    judge_client = _judge_client(engine)

    baseline, fragments = judging.baseline_answer(_chat(engine.client, 600), engine.retriever, dialogue)
    golden = judging.find_golden(dialogue.user_turns, EXAMPLES, parse)
    if golden is not None:
        kind, reference = judging.GOLDEN, golden
    else:
        sources = (messages[position].get("trace") or {}).get("sources", [])
        kind, reference = judging.KNOWLEDGE, _knowledge(engine, fragments, sources)
    result = judging.judge_pair(_chat(judge_client, JUDGE_MAX_TOKENS), dialogue.transcript(), reference,
                                baseline or "(baseline не ответил)", answer, kind)
    return {
        **result,
        "baseline": baseline,
        "reference": kind,
        "reference_label": REFERENCE_LABELS[kind],
        "golden": golden,
        "judge_model": judge_client.settings.llm_model,
        "duration_ms": round((time.monotonic() - started) * 1000),
    }


def session_summary(messages):
    """Match Rate, Win Rate и Score по оценённым ответам сессии; число оценённых и не оценённых ходов."""
    judged = [(m.get("trace") or {}).get("judge") for m in messages if m["role"] == ASSISTANT]
    judged = [item for item in judged if item]
    scores = [item["score"] for item in judged if item.get("score") is not None]
    return {**judging.metrics(scores), "judged": len(scores), "failed": len(judged) - len(scores)}
