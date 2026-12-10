"""Проверки без обращения к настоящей модели.

Запуск: python evaluation/offline_checks.py
Нужен data/knowledge-base.zip и data/demo_questions.csv.
"""

import csv
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))
sys.path.insert(0, str(ROOT / "evaluation"))

import dialogue  # noqa: E402
import metric_checks  # noqa: E402
import prompts  # noqa: E402
from consultant import Consultant, clean_answer  # noqa: E402
from judge import metrics  # noqa: E402
from kb_loader import load_chunks, pinned_chunks  # noqa: E402
from llm_client import strip_thinking  # noqa: E402
from prompts import FALLBACK_ANSWER  # noqa: E402
from retrieval import RERANK_DOC_CHARS, Retriever  # noqa: E402
from settings import Settings  # noqa: E402
from text_utils import drop_sentences_with_numbers, unsupported_numbers  # noqa: E402

KB = ROOT / "data" / "knowledge-base.zip"
QUESTIONS = ROOT / "data" / "demo_questions.csv"
# Отпечатки системных промптов генерации: пакетный сабмит отвечает с ними. Меняются только осознанно.
ANSWER_SYSTEM_LEGACY_DIGEST = "4e326303d74d"  # сабмиты 0,527 и 0,553
ANSWER_SYSTEM_GOLDEN_DIGEST = "da01e7ec2467"


class ScriptedClient:
    """Клиент с заранее заданными ответами генерации; эмбеддинги и реранжирование недоступны."""
    thinking_seen = False

    def __init__(self, replies):
        self.replies = list(replies)
        self.calls = 0

    def chat(self, messages, **_):
        self.calls += 1
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    def embed(self, texts, **_):
        raise RuntimeError("нет сервиса")

    def rerank(self, *_, **__):
        raise RuntimeError("нет сервиса")


def check_chunks(chunks):
    assert len(chunks) > 100, len(chunks)
    assert all("-----" not in chunk.body for chunk in chunks), "в фрагментах остались линии таблиц"
    assert max(len(chunk.body) for chunk in chunks) <= 2500
    table = next(c for c in chunks if "numbers" in c.doc and "750 кВт" in c.body)
    assert "Показатель: Порог доступа к оптовому рынку; Значение: 750 кВт присоединённой мощности" in table.body
    assert len(pinned_chunks(chunks)) >= 3


def check_lexical_search(chunks):
    retriever = Retriever(chunks, ScriptedClient([]))  # эмбеддинги недоступны -> лексический поиск
    assert retriever.embeddings is None
    cases = {
        "У соседей по сети воруют свет, как это найти?": "losses",
        "Можно ли присылать показания счётчика фотографией?": "meter-reading",
        "Хотим поставить панели на крышу склада": "solar",
        "Завод 2 МВт, хотим покупать электричество на оптовом рынке": "orem",
    }
    for query, marker in cases.items():
        result = retriever.search([query], top_n=8)
        assert result.hits and not result.used_dense and not result.used_rerank
        docs = [hit.chunk.doc for hit in result.hits[:5]]
        assert any(marker in doc for doc in docs), (query, docs)
    return retriever


def check_rerank_inference():
    """RERANKER_INFERENCE_URL: запрос на <адрес>/<модель> с queries + documents, порядок по scores."""
    import json
    from dataclasses import replace

    import httpx
    from llm_client import LLMClient, LLMError

    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"scores": [0.1, 0.9, 0.5]})

    settings = replace(
        Settings.load(), rerank_inference_url="https://example.test/v1/inference", rerank_model="org/reranker", rerank_key="k"
    )
    client = LLMClient(settings)
    client._http = httpx.Client(transport=httpx.MockTransport(handler))
    ranked = client.rerank("вопрос", ["a", "b", "c"], top_n=2)
    assert seen["url"] == "https://example.test/v1/inference/org/reranker", seen["url"]
    assert seen["body"] == {"queries": ["вопрос"] * 3, "documents": ["a", "b", "c"]}, seen["body"]
    assert [index for index, _ in ranked] == [1, 2], ranked
    client._http = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(404)))
    try:
        client.rerank("вопрос", ["a"], top_n=1)
    except LLMError:
        pass
    else:
        raise AssertionError("ошибка HTTP не превращена в LLMError")
    client.close()


def check_rerank_off(chunks):
    """RERANKER_MODEL=none: к /rerank не обращаемся, ошибки этапа нет."""
    from dataclasses import replace
    from llm_client import LLMClient

    class NoRerankClient(LLMClient):
        def rerank(self, *_, **__):
            raise AssertionError("реранкер вызван при RERANKER_MODEL=none")

    for value, enabled in (("none", False), ("OFF", False), ("qwen/qwen3-reranker-8b", True)):
        assert LLMClient(replace(Settings.load(), rerank_model=value)).rerank_enabled is enabled, value
    client = NoRerankClient(replace(Settings.load(), base_url="", rerank_model="none"))
    result = Retriever(chunks, client).search(["Хотим поставить панели на крышу склада"], top_n=8)
    assert result.hits and not result.used_rerank and not any(stage == "rerank" for stage, _ in result.errors)
    client.close()


def check_dialogue():
    with QUESTIONS.open(encoding="utf-8-sig", newline="") as file:
        rows = {row["id"]: row["question"] for row in csv.DictReader(file)}
    parsed = dialogue.parse(rows["16"])
    assert parsed.last_user == "Примерно за два года. Таких данных хватит, чтобы начать?", parsed.last_user
    assert len(parsed.history) == 4 and parsed.history[0][0] == dialogue.USER
    single = dialogue.parse(rows["1"])
    assert not single.history and single.last_user == rows["1"]


def check_text():
    assert not unsupported_numbers("Порог — 750 кВт, цена от 25 тысяч.", "750 кВт; 25 000 ₽ в год")
    assert unsupported_numbers("Окупаемость 7 лет, экономия 40%.", "экономия 5–15%") == {"40"}
    assert strip_thinking("<think>план</think>Да, можно.") == "Да, можно."
    assert strip_thinking("<think>оборванное рассуждение") == ""
    assert clean_answer("**Ответ:** Да,\n- можно.") == "Да, можно."
    assert drop_sentences_with_numbers("Да, от 750 кВт. Экономия 40%. Какая мощность?", {"40"}) == \
        "Да, от 750 кВт. Какая мощность?"
    check_strict_numbers_text()


def check_strict_numbers_text():
    """Строгая проверка чисел (strict_numbers): множитель, диапазон, однозначные числа с единицей."""
    strict = lambda answer, sources: unsupported_numbers(answer, sources, strict=True)  # noqa: E731
    # Прежний режим не меняется: множитель не учитывается, однозначные числа не проверяются.
    assert not unsupported_numbers("Цена составляет 25 рублей.", "Цена составляет 25 тысяч рублей.")
    assert not unsupported_numbers("Окупаемость за 3 года.", "Срок окупаемости определяется индивидуально.")
    # Потерян множитель; однозначное число с единицей или множителем.
    assert strict("Цена составляет 25 рублей.", "Цена составляет 25 тысяч рублей.") == {"25"}
    assert strict("Цена 25 рублей.", "Цена 25 000 рублей.") == {"25"}
    assert strict("Окупаемость за 3 года.", "Срок окупаемости определяется индивидуально.") == {"3"}
    assert strict("Бюджет 5 млн рублей.", "Бюджет 5 рублей за кВт.") == {"5"}
    assert strict("Экономия 7%.", "экономия 5–15%") == {"7"}
    # Эквивалентные записи и общий множитель или единица диапазона.
    assert not strict("Цена 25 000 рублей, от 1 000 до 5 000 кВт.", "25 тысяч рублей; от 1 до 5 тыс. кВт")
    assert not strict("Цена 25 тысяч, порог 1,5 млн кВт·ч.", "25 000 ₽; 1 500 000 кВт·ч")
    assert not strict("Срок от 3 до 5 лет.", "срок — от 3 до 5 лет")
    assert strict("Срок от 2 до 5 лет.", "срок — от 3 до 5 лет") == {"2"}
    assert not strict("Окупаемость около 3 лет.", "окупаемость — около трёх лет")
    # Однозначное число без единицы не проверяется; прежние случаи — как в обычном режиме.
    assert not strict("Задам 2 вопроса и подберу решение.", "")
    assert not strict("Порог — 750 кВт, цена от 25 тысяч.", "750 кВт; 25 000 ₽ в год")
    assert strict("Окупаемость 7 лет, экономия 40%.", "экономия 5–15%") == {"7", "40"}


def check_rag_metrics_on_trace(chunks, question, reply):
    """Трасса несёт номера выдачи и контекста; метрики хода считаются по реальной базе."""
    import rag_metrics  # noqa: E402

    trace = reply.trace
    assert trace.hit_ids and trace.context_ids and set(trace.context_ids) <= set(trace.hit_ids), (
        trace.hit_ids, trace.context_ids)
    golden = "Выход на оптовый рынок возможен от 750 кВт присоединённой мощности."
    result = rag_metrics.turn_metrics(rag_metrics.Corpus(chunks), question, reply.answer,
                                      trace.hit_ids, trace.context_ids, golden=golden, latency_ms=10)
    assert result["hit_rate"]["lexical"] == 1.0, [chunks[i].title for i in trace.hit_ids]
    assert result["faithfulness"]["lexical"] == 1.0, reply.answer


def check_consultant(chunks, retriever, settings):
    """Повтор, сбои анализа и генерации; анализ включён и для первой реплики."""
    import variant  # noqa: E402

    saved = variant.VARIANT["analyze_first_turn"]
    variant.VARIANT["analyze_first_turn"] = True
    try:
        check_consultant_steps(chunks, retriever, settings)
    finally:
        variant.VARIANT["analyze_first_turn"] = saved


def check_consultant_steps(chunks, retriever, settings):
    question = "Какой порог мощности для выхода на оптовый рынок?"
    # Первый вариант содержит выдуманное число -> повторная генерация.
    client = ScriptedClient(['{"standalone": "порог мощности оптовый рынок", "queries": ["порог 750 кВт"]}',
                             "Порог — 999 кВт.", "Порог — 750 кВт присоединённой мощности."])
    consultant = Consultant(chunks, retriever, client, settings)
    reply = consultant.reply(question)
    assert reply.trace.retried and "750" in reply.answer and "999" not in reply.answer, reply.answer
    assert reply.trace.sources
    check_rag_metrics_on_trace(chunks, question, reply)

    # Сбой анализа не мешает ответу; сбой генерации даёт ответ по найденному фрагменту, а не заглушку.
    client = ScriptedClient([RuntimeError("сбой"), "Да, порог — 750 кВт."])
    assert Consultant(chunks, retriever, client, settings).reply(question).answer == "Да, порог — 750 кВт."
    client = ScriptedClient([RuntimeError("сбой"), RuntimeError("сбой")])
    reply = Consultant(chunks, retriever, client, settings).reply(question)
    assert reply.trace.extractive and not reply.trace.fallback and reply.answer != FALLBACK_ANSWER, reply.answer
    assert "750" in reply.answer and "?" not in reply.answer and len(reply.answer.split()) <= 60, reply.answer
    # Виды сбоев попадают в трассу для отчёта о прогоне.
    assert ("analysis", "RuntimeError") in reply.trace.errors and ("generation", "RuntimeError") in reply.trace.errors
    assert ("rerank", "RuntimeError") in reply.trace.errors, reply.trace.errors

    # Тайм-аут и пустой ответ модели — тоже ответ по фрагменту.
    for failure in (TimeoutError("ReadTimeout"), ""):
        client = ScriptedClient(['{"standalone": "порог", "queries": []}', failure])
        reply = Consultant(chunks, retriever, client, settings).reply(question)
        assert reply.trace.extractive and reply.answer != FALLBACK_ANSWER, (failure, reply.answer)

    # Повтор из-за числа упал или не исправил число: черновик без предложения с числом, а не заглушка.
    analysis = '{"standalone": "порог мощности оптовый рынок", "queries": []}'
    draft = "Да, выйти на оптовый рынок можно от 750 кВт. Экономия составит 4381 рубль."
    for second in (TimeoutError("ReadTimeout"), "Экономия составит 4381 рубль, порог 750 кВт."):
        client = ScriptedClient([analysis, draft, second])
        reply = Consultant(chunks, retriever, client, settings).reply(question)
        assert reply.trace.retried and reply.answer == "Да, выйти на оптовый рынок можно от 750 кВт.", reply.answer

    # Заглушка — только когда фрагментов нет.
    consultant = Consultant(chunks, retriever, ScriptedClient([]), settings)
    assert consultant.extractive_reply(question).answer != FALLBACK_ANSWER
    from consultant import extractive_answer, Trace  # noqa: E402
    assert extractive_answer(question, []) == ""
    trace = Trace()
    assert Consultant._without_model(dialogue.parse(question), [], trace) == FALLBACK_ANSWER and trace.fallback


def check_best_of(chunks, retriever, settings):
    """candidates > 1: выбор кандидата без модели — меньше замечаний, затем медоид; по умолчанию один кандидат."""
    import threading
    import consultant as consultant_module  # noqa: E402

    assert consultant_module.CANDIDATES == 1, "по умолчанию — один ответ, как в 0,635"
    close_a = "Да, выйти на оптовый рынок можно при мощности от 750 кВт. Какая у объекта мощность?"
    close_b = "Да, на оптовый рынок можно выйти, если мощность объекта от 750 кВт. Какая у вас мощность?"
    outlier = "Подтвердить не могу, уточнит специалист по тарифам и договорам энергоснабжения."
    with_number = "Да, выйти на оптовый рынок можно от 750 кВт, экономия составит 4381 рубль."
    assert Consultant.pick_candidate([outlier, close_a, close_b], [0, 0, 0]) in (1, 2)
    assert Consultant.pick_candidate([with_number, close_a], [1, 0]) == 1

    class ByTemperature(ScriptedClient):
        def __init__(self, first, others):
            super().__init__([])
            self.first, self.others, self.lock = first, list(others), threading.Lock()

        def chat(self, messages, temperature=None, **_):
            with self.lock:
                self.calls += 1
                if temperature is None:
                    return self.first
                reply = self.others.pop(0)
            if isinstance(reply, Exception):
                raise reply
            return reply

    question = "Можно ли выйти на оптовый рынок?"
    consultant_module.CANDIDATES = 3
    try:
        client = ByTemperature(outlier, [close_a, close_b])
        reply = Consultant(chunks, retriever, client, settings).reply(question)
        assert client.calls == 3 and reply.trace.candidates == 3 and reply.answer in (close_a, close_b), reply.answer
        client = ByTemperature(close_a, [TimeoutError("ReadTimeout"), ""])
        reply = Consultant(chunks, retriever, client, settings).reply(question)
        assert reply.answer == close_a and reply.trace.candidates == 1, reply.answer
        client = ByTemperature("", [TimeoutError("ReadTimeout"), ""])
        reply = Consultant(chunks, retriever, client, settings).reply(question)
        assert reply.trace.extractive or reply.trace.fallback, "без кандидатов — как при сбое генерации"
    finally:
        consultant_module.CANDIDATES = 1


def check_strict_numbers_answer(chunks, retriever, settings):
    """strict_numbers: итоговый ответ без неподтверждённых чисел, исходный текст с ними не возвращается."""
    import variant  # noqa: E402

    question = "Какой порог мощности для выхода на оптовый рынок?"
    only_number = "Экономия составит 4381 рубль."
    long_draft = "Да, от 750 кВт. " + "Это важно для расчёта. " * 20 + "Экономия 4381 рубль."
    fixed_length = "Да, от 750 кВт. Экономия 4381 рубль."

    def answer(*replies):
        reply = Consultant(chunks, retriever, ScriptedClient(list(replies)), settings).reply(question)
        return reply

    # Строгий режим выключен: прежнее поведение (ответ с единственным предложением возвращается как есть).
    assert answer(only_number, only_number).answer == only_number
    assert answer(long_draft, fixed_length).answer == fixed_length
    saved = dict(variant.VARIANT)
    variant.VARIANT["strict_numbers"] = True
    try:
        # Число в единственном предложении: ответ по фрагментам, а не исходный текст.
        reply = answer(only_number, only_number)
        assert "4381" not in reply.answer and reply.trace.extractive, reply.answer
        assert ("numbers", "все предложения с неподтверждёнными числами") in reply.trace.errors
        # Повтор исправил длину, но не число: принятый повтор чистится.
        assert answer(long_draft, fixed_length).answer == "Да, от 750 кВт."
        # Без перегенерации чистка тоже действует.
        variant.VARIANT["revise"] = False
        assert answer("Да, от 750 кВт. Экономия 4381 рубль.").answer == "Да, от 750 кВт."
    finally:
        variant.VARIANT.clear()
        variant.VARIANT.update(saved)


def check_empty_after_thinking(settings):
    """Рассуждения съели ответ: один повтор с полным запасом токенов; повтор не помог — пустая строка."""
    from dataclasses import replace
    from llm_client import LLMClient, NO_THINKING_NOTE

    class Scripted(LLMClient):
        def __init__(self, contents):
            super().__init__(replace(settings, base_url="http://stub", llm_key="stub", max_tokens=4000))
            self.contents, self.bodies = list(contents), []

        def _post(self, endpoint, key, body, deadline=None):
            self.bodies.append(body)
            content, finish = self.contents.pop(0)
            return {"choices": [{"message": {"content": content}, "finish_reason": finish}]}

    messages = [{"role": "user", "content": "вопрос"}]
    client = Scripted([("<think>долго думаю", "length"), ("Да, можно.", "stop")])
    assert client.chat(messages, max_tokens=700) == "Да, можно." and client.thinking_seen
    assert client.bodies[1]["max_tokens"] == 4000 and client.bodies[1]["messages"][-1]["content"] == NO_THINKING_NOTE
    client = Scripted([("<think>думаю</think>", "stop"), ("<think>снова</think>", "stop")])
    assert client.chat(messages) == "" and len(client.bodies) == 2
    client = Scripted([("", "stop")])  # пусто без рассуждений и без обрыва — повтора нет
    assert client.chat(messages) == "" and len(client.bodies) == 1
    client.close()


def check_first_turn(chunks, retriever, settings):
    """Первая реплика без истории — без анализа запроса (analyze_first_turn); с историей — с анализом."""
    import variant  # noqa: E402

    question = "Какой порог мощности для выхода на оптовый рынок?"
    analysis = '{"standalone": "порог мощности оптовый рынок", "queries": ["порог 750 кВт"]}'
    saved = variant.VARIANT["analyze_first_turn"]
    try:
        variant.VARIANT["analyze_first_turn"] = False
        client = ScriptedClient(["Да, порог — 750 кВт."])
        reply = Consultant(chunks, retriever, client, settings).reply(question)
        assert client.calls == 1 and "analysis" not in reply.trace.timings and reply.answer == "Да, порог — 750 кВт."
        followup = "Клиент: Хотим на оптовый рынок.\nКонсультант: Какая у вас мощность?\nКлиент: 2 МВт."
        assert dialogue.parse(followup).history, "диалог не разобран"
        client = ScriptedClient([analysis, "Да, при 2 МВт выход возможен."])
        reply = Consultant(chunks, retriever, client, settings).reply(followup)
        assert client.calls == 2 and "analysis" in reply.trace.timings, client.calls
    finally:
        variant.VARIANT["analyze_first_turn"] = saved


def check_guidance(chunks, retriever, settings):
    """Без указания промпт генерации прежний; указание попадает только в системную часть."""
    consultant = Consultant(chunks, retriever, ScriptedClient([]), settings)
    parsed = dialogue.parse("Какой порог мощности для выхода на оптовый рынок?")
    hits = retriever.search([parsed.last_user], top_n=settings.top_n).hits
    plain, _ = consultant._generation_messages(parsed, hits)
    assert plain[0] == {"role": "system", "content": prompts.ANSWER_SYSTEM}, "промпт без указания изменился"
    assert consultant._generation_messages(parsed, hits, guidance="")[0] == plain
    assert prompts.ANSWER_SYSTEM == prompts.ANSWER_SYSTEM_LEGACY, "по умолчанию — промпт лучшего сабмита (0,635)"
    assert "Вопросы не по теме" not in prompts.ANSWER_SYSTEM, "правило чата на сайте не должно попадать в сабмит"
    # Добавка сервиса (правило чата на сайте) — только в системной части, сразу после промпта.
    extra = "\nПравило сервиса."
    served = Consultant(chunks, retriever, ScriptedClient([]), settings, system_extra=extra)
    with_extra, _ = served._generation_messages(parsed, hits)
    assert with_extra[0]["content"] == prompts.ANSWER_SYSTEM + extra and with_extra[1] == plain[1]
    guided_extra, _ = served._generation_messages(parsed, hits, guidance="указание")
    assert guided_extra[0]["content"].startswith(prompts.ANSWER_SYSTEM + extra)
    sys.path.insert(0, str(ROOT))
    from backend import engine as service_engine  # noqa: E402
    assert service_engine.OFFTOPIC_RULE.strip().startswith("Вопросы не по теме")
    assert "system_extra=" in Path(service_engine.__file__).read_text(encoding="utf-8"), \
        "консультант веб-сервиса создаётся с правилом о вопросах не по теме"
    assert consultant._parameter_hint(hits, None) != "", "по умолчанию подсказка есть"
    assert consultant._parameter_hint(hits, "указание") == "", "при указании карточки подсказки ядра нет"
    for name, expected in (("ANSWER_SYSTEM_LEGACY", ANSWER_SYSTEM_LEGACY_DIGEST),
                           ("ANSWER_SYSTEM_GOLDEN", ANSWER_SYSTEM_GOLDEN_DIGEST)):
        digest = hashlib.sha256(getattr(prompts, name).encode("utf-8")).hexdigest()[:12]
        assert digest == expected, f"{name} изменился ({digest}); обновите отпечаток осознанно"

    check_context_modes(consultant, hits)
    check_scope_context(consultant, hits)
    check_examples_threshold(consultant)
    check_rerank_gap()
    check_concise_rule()
    check_compact_thinking()

    # Подсказка параметра: продукт по фрагментам, только без указания сервиса; вариант no-hint её выключает.
    import variant  # noqa: E402
    check_parameter_hint(consultant, parsed, hits)
    variant.VARIANT["parameter_hint"] = False
    try:
        assert consultant._parameter_hint(hits, None) == "", "no-hint: подсказки нет"
    finally:
        variant.VARIANT["parameter_hint"] = True


def check_context_modes(consultant, hits):
    """Режимы контекста: по умолчанию — найденные фрагменты; разделы и ведущий документ — без повторов и закреплённых."""
    import consultant as consultant_module  # noqa: E402
    found = [hit.chunk for hit in hits if hit.chunk.index not in consultant.pinned_ids]
    assert consultant_module.CONTEXT_MODE == "fragments" and consultant.context_chunks(hits) == found
    try:
        for mode in ("sections", "leading-doc"):
            consultant_module.CONTEXT_MODE = mode
            context = consultant.context_chunks(hits)
            indexes = [chunk.index for chunk in context]
            assert len(indexes) == len(set(indexes)), f"{mode}: повтор фрагмента"
            assert not set(indexes) & consultant.pinned_ids, f"{mode}: закреплённый фрагмент продублирован"
            assert len(context) >= len(found) or mode == "sections", mode
        lead = [chunk for chunk in context if "21-orem" in chunk.doc]
        assert len(lead) == sum("21-orem" in chunk.doc for chunk in consultant.chunks), "ведущий документ не целиком"
        consultant_module.CONTEXT_MODE = "sections"
        assert all(c.index in {f.index for f in found} or
                   any(c.doc == f.doc and c.path[:1] == f.path[:1] for f in found) for c in consultant.context_chunks(hits))
    finally:
        consultant_module.CONTEXT_MODE = "fragments"


def check_scope_context(consultant, hits):
    """scope_context: раздел границ продукта первым, без повторов; без продукта и по умолчанию контекст прежний."""
    import variant  # noqa: E402
    before = consultant.context_chunks(hits)
    assert "orem" in consultant.scope_chunks, f"нет раздела границ ОРЭМ: {sorted(consultant.scope_chunks)}"
    scope = consultant.scope_chunks["orem"]
    general = [types.SimpleNamespace(chunk=c, rerank=None) for c in consultant.chunks if "26-general" in c.doc][:2]
    saved = variant.VARIANT["scope_context"]
    assert not saved, "по умолчанию scope_context выключен"
    variant.VARIANT["scope_context"] = True
    try:
        context = consultant.context_chunks(hits)
        assert context[0].index == scope.index, "раздел границ не первым"
        indexes = [chunk.index for chunk in context]
        assert len(indexes) == len(set(indexes)), "раздел границ повторён"
        assert [c.index for c in context[1:]] == [c.index for c in before if c.index != scope.index]
        doubled = hits + [types.SimpleNamespace(chunk=scope, rerank=None)]
        assert [c.index for c in consultant.context_chunks(doubled)].count(scope.index) == 1
        assert Consultant.product_of(general) is None
        assert consultant.context_chunks(general) == [h.chunk for h in general
                                                      if h.chunk.index not in consultant.pinned_ids]
    finally:
        variant.VARIANT["scope_context"] = saved
    assert consultant.context_chunks(hits) == before, "по умолчанию раздел не добавляется"


def check_examples_threshold(consultant):
    """examples_min_similarity: ближайший образец всегда, дальние отсекаются; при 0 — прежние образцы."""
    import variant  # noqa: E402
    import consultant as consultant_module  # noqa: E402
    assert variant.VARIANT["examples_min_similarity"] == 0, "по умолчанию порога нет"
    if len(consultant.examples) < consultant_module.EXAMPLES_PER_ANSWER:
        return
    text = consultant.examples[0][0]
    before = consultant._pick_examples(text)
    assert before.count("Вопрос:") == consultant_module.EXAMPLES_PER_ANSWER
    try:
        variant.VARIANT["examples_min_similarity"] = 2.0
        strict = consultant._pick_examples(text)
        assert strict.count("Вопрос:") == 1, "ближайший образец должен оставаться всегда"
        assert strict.split("Вопрос:")[1] == before.split("Вопрос:")[1], "ближайший — тот же"
        variant.VARIANT["examples_min_similarity"] = 1e-9
        assert consultant._pick_examples(text) == before, "низкий порог не отсекает"
    finally:
        variant.VARIANT["examples_min_similarity"] = 0.0
    assert consultant._pick_examples(text) == before


def check_concise_rule():
    """length_rule = "concise": правило без счёта слов заменяет правило 3; по умолчанию промпт прежний."""
    import importlib
    import prompts as prompts_module  # noqa: E402
    import variant  # noqa: E402
    assert variant.VARIANT["length_rule"] == "words"
    assert prompts_module.LENGTH_RULE_WORDS in prompts_module.ANSWER_SYSTEM
    try:
        variant.VARIANT["length_rule"] = "short"
        short = importlib.reload(prompts_module).ANSWER_SYSTEM
        assert prompts_module.LENGTH_RULE_SHORT in short and "40–90 слов" not in short
        variant.VARIANT["length_rule"] = "concise"
        concise = importlib.reload(prompts_module).ANSWER_SYSTEM
        assert prompts_module.LENGTH_RULE_CONCISE in concise and "40–90 слов" not in concise
        assert "Обращайся на «вы»" in concise, "остальная часть правила 3 сохраняется"
    finally:
        variant.VARIANT["length_rule"] = "words"
        importlib.reload(prompts_module)


def check_compact_thinking():
    """answer_style = "compact" — промпт из шести правил; answer_thinking — рассуждения только вдали от дедлайна."""
    import importlib
    import time as time_module
    import prompts as prompts_module  # noqa: E402
    import variant  # noqa: E402
    import consultant as consultant_module  # noqa: E402
    assert variant.VARIANT["answer_style"] == "legacy" and not variant.VARIANT["answer_thinking"]
    try:
        variant.VARIANT["answer_style"] = "compact"
        compact = importlib.reload(prompts_module).ANSWER_SYSTEM
        assert compact.startswith(prompts_module.ANSWER_SYSTEM_COMPACT) and "\n7." not in compact
        assert "Обычно заканчивай одним коротким вопросом" in compact
        variant.VARIANT["answer_style"] = "compact-facts"
        facts = importlib.reload(prompts_module).ANSWER_SYSTEM
        assert prompts_module.COMPACT_RULE_FACTS in facts and prompts_module.COMPACT_RULE_CONCISE not in facts
        assert facts.count("\n") == compact.count("\n"), "заменено только правило 3"
    finally:
        variant.VARIANT["answer_style"] = "legacy"
        importlib.reload(prompts_module)
    allowed = consultant_module.Consultant._thinking_allowed
    now = time_module.monotonic()
    assert not allowed(now + 600) and not allowed(None), "по умолчанию рассуждений нет"
    try:
        variant.VARIANT["answer_thinking"] = True
        assert allowed(now + 600) and allowed(None)
        assert not allowed(now + consultant_module.THINKING_MIN_SECONDS - 10), "у дедлайна — обычный вызов"
    finally:
        variant.VARIANT["answer_thinking"] = False
    import inspect
    stream_source = inspect.getsource(consultant_module.Consultant.stream)
    assert "thinking=False" in stream_source, "повтор в потоковом чате — без рассуждения"


def check_rerank_gap():
    """rerank_keep_ratio: фрагменты до обрыва оценок, минимум rerank_keep_min; другая шкала и 0 — без обрезки."""
    import variant  # noqa: E402
    from retrieval import keep_by_rerank_gap  # noqa: E402

    def hits(*scores):
        return [types.SimpleNamespace(chunk=position, rerank=score) for position, score in enumerate(scores)]

    cliff, flat = hits(0.99, 0.30, 0.28, 0.20), hits(0.9, 0.8, 0.6, 0.5)
    assert variant.VARIANT["rerank_keep_ratio"] == 0, "по умолчанию обрезки нет"
    assert keep_by_rerank_gap(cliff) == cliff
    try:
        variant.VARIANT["rerank_keep_ratio"] = 0.5
        assert [h.chunk for h in keep_by_rerank_gap(cliff)] == [0, 1], "обрыв: два первых"
        assert keep_by_rerank_gap(flat) == flat, "ровные оценки: без изменений"
        assert keep_by_rerank_gap(hits(7.5, 1.0, -2.0)) == hits(7.5, 1.0, -2.0), "логиты: без обрезки"
        assert keep_by_rerank_gap(hits(None, None)) == hits(None, None), "без реранкера: без обрезки"
    finally:
        variant.VARIANT["rerank_keep_ratio"] = 0.0


def check_parameter_hint(consultant, parsed, hits):
    plain, _ = consultant._generation_messages(parsed, hits)
    hint = consultant._parameter_hint(hits, None)
    assert Consultant.product_of(hits) == "orem" and "присоединённая мощность" in hint, (Consultant.product_of(hits), hint)
    assert hint in plain[1]["content"]

    note = "Если уместно, закончи ответ одним коротким вопросом: какая у объекта присоединённая мощность."
    guided, _ = consultant._generation_messages(parsed, hits, guidance=note)
    assert guided[0]["content"].startswith(prompts.ANSWER_SYSTEM) and note in guided[0]["content"]
    assert hint not in guided[1]["content"], "при указании карточки подсказка ядра не нужна"
    assert guided[1]["content"] == plain[1]["content"].replace(hint, ""), "указание меняет только подсказку"
    check_hint_all(consultant, hits)


def check_hint_all(consultant, hits):
    """hint_scope: по умолчанию подсказка только по продукту; "all" — ещё энергетика и общие вопросы."""
    import consultant as consultant_module  # noqa: E402
    assert consultant_module.HINT_SCOPE == "products", "по умолчанию — подсказка как в 0,635"
    energy = [h for h in hits if "10-energy" in h.chunk.doc] or [
        types.SimpleNamespace(chunk=c, rerank=None) for c in consultant.chunks if "10-energy" in c.doc][:1]
    general = [types.SimpleNamespace(chunk=c, rerank=None) for c in consultant.chunks if "26-general" in c.doc][:1]
    assert consultant._parameter_hint(energy, None) == "" and consultant._parameter_hint(general, None) == ""
    assert set(consultant_module.HINT_ALL_PARAMETERS) == set(consultant_module.PRODUCT_PARAMETERS) | {"energy", "general"}
    assert all(name in consultant_module.HINT_ALL_TEXT for names in consultant_module.HINT_ALL_PARAMETERS.values()
               for name in names)
    consultant_module.HINT_SCOPE = "all"
    try:
        assert "ценовой категории" in consultant._parameter_hint(energy, None)
        assert "профиль потребления" in consultant._parameter_hint(energy, None)
        assert "какой у клиента объект" in consultant._parameter_hint(general, None)
        assert "профиль потребления" in consultant._parameter_hint(hits, None), "продукт — полный список"
        assert consultant._parameter_hint(general, "указание") == "" and consultant._parameter_hint([], None) == ""
    finally:
        consultant_module.HINT_SCOPE = "products"


def check_answer_style():
    """Обрезка длинного ответа, таблица параметров против карточки клиента, свои образцы."""
    sys.path.insert(0, str(ROOT))
    from backend import card  # noqa: E402
    import consultant as core_consultant  # noqa: E402
    from examples import EXAMPLES, OWN_EXAMPLES  # noqa: E402
    from text_utils import is_refusal, shorten, word_count  # noqa: E402
    from variant import VARIANT  # noqa: E402

    for text in ("В материалах нет информации о распознавании года выпуска.",
                 "Установку на фасаде я подтвердить не могу.", "По этому монтажу у нас нет подтверждённой информации."):
        assert is_refusal(text), text
    for text in ("Да, мы можем подтвердить заказ.", "В материалах описано, что сервис распознаёт показания.",
                 "Да, панели можно установить на фасаде. В каком регионе объект?"):
        assert not is_refusal(text), text
    refusal = "В материалах нет информации об этом."
    saved = VARIANT["retry_refusal"]
    try:
        VARIANT["retry_refusal"] = False
        assert core_consultant.Consultant._problems(None, refusal, refusal) == []
        VARIANT["retry_refusal"] = True
        assert core_consultant.Consultant._problems(None, refusal, refusal) == [prompts.REFUSAL_REASON]
    finally:
        VARIANT["retry_refusal"] = saved

    long =("Да, это возможно. " + "Наша платформа собирает данные с приборов и показывает расход по объектам. " * 8
            + "Какие приборы учёта у вас стоят?")
    short = shorten(long, 80)
    assert word_count(short) <= 80 and short.startswith("Да, это возможно.") and short.endswith("стоят?"), short
    assert shorten("Коротко. Какая мощность?", 80) == "Коротко. Какая мощность?"

    products = {key: set(fields) for key, fields in card.KEY_FIELDS.items() if key is not None}
    assert {k: set(v) for k, v in core_consultant.PRODUCT_PARAMETERS.items()} == products, "таблица параметров ≠ карточка"
    assert set(core_consultant.PARAMETER_TEXT) == set(card.QUESTIONS)
    assert 4 <= len(OWN_EXAMPLES) <= 6 and not set(OWN_EXAMPLES) & set(EXAMPLES)
    assert all(word_count(answer) <= 80 for _, answer in OWN_EXAMPLES)


def check_metrics():
    assert metrics([0.5, 0.5])["win_rate"] == 0.5
    result = metrics([1.0, 0.75, 0.5, 0.25])
    assert result["wins"] == 2 and result["losses"] == 1 and abs(result["win_rate"] - 2 / 3) < 1e-9
    assert abs(result["score"] - (0.7 * 0.625 + 0.3 * 2 / 3)) < 1e-9
    check_judging()


def check_judging():
    """Два раунда со сменой мест, разбор вердикта, эталон демо-набора по репликам клиента."""
    import judging
    from dialogue import parse

    # Судья, которому всегда больше нравится ответ «хороший»: в раунде 1 он B, в раунде 2 — A.
    def chat(messages):
        text = messages[-1]["content"]
        b_good = text.rstrip().endswith("хороший")
        return '{"verdict": "%s", "reason": "так"}' % ("B_MUCH_BETTER" if b_good else "A_MUCH_BETTER")

    result = judging.judge_pair(chat, "вопрос", "эталон", baseline="плохой", candidate="хороший")
    assert result["score"] == 1.0 and result["rounds"] == [1.0, 1.0], result
    assert result["label"] == "значительно лучше baseline"
    result = judging.judge_pair(lambda _: "без JSON", "вопрос", "эталон", "a", "b")
    assert result["score"] is None and result["label"] == "не оценено"
    assert judging.parse_verdict('ответ: {"verdict": "equal"}') == (0.5, "")
    assert [judging.verdict_label(s) for s in (0.0, 0.25, 0.5, 0.75, 1.0)] == [
        "значительно хуже baseline", "немного хуже baseline", "сопоставимо с baseline",
        "немного лучше baseline", "значительно лучше baseline"]
    examples = [("Клиент: Что такое ОРЭМ?\nКонсультант: Оптовый рынок.\nКлиент: А нам подходит?", "эталон 1"),
                ("Сколько стоит станция?", "эталон 2")]
    assert judging.find_golden(["сколько  стоит станция"], examples, parse) == "эталон 2"
    assert judging.find_golden(["Что такое ОРЭМ?", "а нам подходит"], examples, parse) == "эталон 1"
    assert judging.find_golden(["А нам подходит?"], examples, parse) is None
    assert "Эталонного ответа нет" in judging.judge_messages("q", "фрагменты", "a", "b", judging.KNOWLEDGE)[0]["content"]


class FakeProxy(BaseHTTPRequestHandler):
    """Имитация прокси платформы: отклоняет незнакомый параметр и возвращает блок рассуждений."""

    def log_message(self, *_):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        status, payload = 200, {}
        if self.path.endswith("/chat/completions"):
            if "chat_template_kwargs" in body:
                status, payload = 400, {"error": "unknown parameter"}
            elif "Верни только JSON" in body["messages"][0]["content"]:
                payload = {"choices": [{"message": {"content": '{"standalone": "вопрос", "queries": ["учёт"]}'}}]}
            else:
                payload = {"choices": [{"message": {"content": "<think>думаю</think>Да, это возможно.\nКакой у вас объект?"}}]}
        elif self.path.endswith("/embeddings"):
            data = []
            for index, text in enumerate(body["input"]):
                digest = hashlib.sha256(text.encode("utf-8")).digest()
                data.append({"index": index, "embedding": [byte / 255 for byte in digest[:16]]})
            payload = {"data": data}
        elif self.path.endswith("/rerank"):
            count = min(body["top_n"], len(body["documents"]))
            payload = {"results": [{"index": i, "relevance_score": 1 - i / 100} for i in range(count)]}
        else:
            status = 404
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class ThinkingOnlyProxy(FakeProxy):
    """Имитация модели, у которой рассуждения съедают весь ответ: видимой части нет."""
    generations = 0
    _lock = threading.Lock()

    def do_POST(self):
        if not self.path.endswith("/chat/completions"):
            return super().do_POST()
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if "chat_template_kwargs" in body:
            status, payload = 400, {"error": "unknown parameter"}
        else:
            with ThinkingOnlyProxy._lock:
                ThinkingOnlyProxy.generations += 1
            status, payload = 200, {"choices": [{"message": {"content": "<think>рассуждаю без конца"},
                                                 "finish_reason": "length"}]}
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class FlakyProxy(FakeProxy):
    """Имитация сбоя: первая генерация по каждому диалогу отклоняется, повторная — отвечает."""
    seen = set()
    _lock = threading.Lock()

    def do_POST(self):
        if not self.path.endswith("/chat/completions"):
            return super().do_POST()
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        body = json.loads(raw)
        text = body["messages"][-1]["content"]
        first = False
        if "chat_template_kwargs" not in body and "Диалог с клиентом:" in text:
            key = hashlib.sha256(text.split("Диалог с клиентом:")[-1].encode("utf-8")).hexdigest()
            with FlakyProxy._lock:
                first = key not in FlakyProxy.seen
                FlakyProxy.seen.add(key)
        if first:
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.rfile = io.BytesIO(raw)
        return super().do_POST()


def check_batch_helpers(chunks, retriever, settings):
    """Настройки пакетного прогона и указание по оценке реранжирования."""
    import importlib.util
    import variant  # noqa: E402
    from retrieval import Hit  # noqa: E402

    spec = importlib.util.spec_from_file_location("solution_module", ROOT / "solution.py")
    solution = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(solution)
    # Собственного тайм-аута у вопроса нет: медленный API не обрывает вопрос, действует только общий дедлайн.
    assert not hasattr(solution, "question_timeout") and "question_timeout" not in variant.VARIANT
    assert solution.REQUEST_RETRIES == 4 and solution.REQUEST_TIMEOUT_SECONDS == 120.0

    consultant = Consultant(chunks, retriever, ScriptedClient([]), settings)
    parsed = dialogue.parse("Какой порог мощности для выхода на оптовый рынок?")
    plain_hits = retriever.search([parsed.last_user], top_n=settings.top_n).hits
    scored = [Hit(hit.chunk, hit.fusion, rerank=0.9 - 0.1 * i) for i, hit in enumerate(plain_hits)]
    assert consultant._relevance_note(scored) == "", "по умолчанию порог выключен"
    variant.VARIANT["refusal_threshold"] = 0.5
    try:
        assert consultant._relevance_note(plain_hits) == "", "без оценок реранжирования указания нет"
        assert consultant._relevance_note(scored) == prompts.RELEVANT_NOTE
        low = [Hit(hit.chunk, hit.fusion, rerank=0.1) for hit in plain_hits]
        assert consultant._relevance_note(low) == prompts.IRRELEVANT_NOTE
        assert prompts.IRRELEVANT_NOTE in consultant._generation_messages(parsed, low)[0][1]["content"]
    finally:
        variant.VARIANT["refusal_threshold"] = 0.0


def run_solution(extra_env, workdir):
    environment = {k: v for k, v in os.environ.items()
                   if not k.startswith(("LLM_", "OPENAI_", "GEN_", "EMB", "RERANK"))}
    environment.update({"DATA_DIR": str(ROOT / "data"), "QUESTIONS_FILE": "demo_questions.csv",
                        "PYTHONIOENCODING": "utf-8", **extra_env})
    done = subprocess.run([sys.executable, str(ROOT / "solution.py")], cwd=workdir, env=environment,
                          capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert done.returncode == 0, done.stdout + done.stderr
    with open(Path(workdir) / "submission.csv", encoding="utf-8", newline="") as file:
        reader = csv.DictReader(file)
        assert reader.fieldnames == ["id", "answer"], reader.fieldnames
        return list(reader), done.stdout + done.stderr


def check_private_output(output, questions, answers=()):
    """Вывод прогона содержит отчёт и не содержит ни вопросов, ни ответов."""
    for answer in answers:
        assert answer[:60] not in output, f"в выводе текст ответа: {answer[:60]}"
    assert "Отчёт о прогоне" in output and "Заглушек:" in output and "Вариант: default" in output, output[-800:]
    for question in questions:
        for line in question.splitlines():
            line = line.strip()
            if len(line) >= 25:
                assert line not in output, f"в выводе текст вопроса: {line[:60]}"
    assert "Да, это возможно" not in output and FALLBACK_ANSWER not in output, "в выводе текст ответа"


def check_solution():
    with QUESTIONS.open(encoding="utf-8-sig", newline="") as file:
        source = list(csv.DictReader(file))
    expected_ids = [row["id"] for row in source]
    questions = [row["question"] for row in source]

    # Без доступа к модели: файл корректен, заглушек нет — ответы собраны по найденным фрагментам.
    with tempfile.TemporaryDirectory() as workdir:
        rows, output = run_solution({}, workdir)
        assert [row["id"] for row in rows] == expected_ids
        assert all(row["answer"] and row["answer"] != FALLBACK_ANSWER for row in rows), rows[0]
        assert f"модель не ответила — {len(rows)}" in output and "Заглушек: 0 из" in output, output[-800:]

    # С имитацией прокси: полный путь, включая отказ от незнакомого параметра и блок рассуждений.
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeProxy)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as workdir:
            rows, output = run_solution({"OPENAI_BASE_URL": f"http://127.0.0.1:{server.server_port}/v1",
                                         "OPENAI_API_KEY": "stub"}, workdir)
            assert [row["id"] for row in rows] == expected_ids
            assert all(row["answer"] == "Да, это возможно. Какой у вас объект?" for row in rows), rows[0]
            check_private_output(output, questions)
            assert "ответов с вопросом: 100%" in output and "Заглушек: 0 из" in output, output[-800:]
    finally:
        server.shutdown()

    # Первая генерация по каждому вопросу падает: второй проход заменяет ответы по фрагментам ответами модели.
    server = ThreadingHTTPServer(("127.0.0.1", 0), FlakyProxy)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as workdir:
            rows, output = run_solution({"OPENAI_BASE_URL": f"http://127.0.0.1:{server.server_port}/v1",
                                         "OPENAI_API_KEY": "stub"}, workdir)
            assert all(row["answer"] == "Да, это возможно. Какой у вас объект?" for row in rows), rows[0]
            assert f"Второй проход: вопросов {len(rows)}, улучшено {len(rows)}" in output, output[-900:]
            assert "модель не ответила — 0" in output and "Заглушек: 0 из" in output, output[-900:]
    finally:
        server.shutdown()

    # Модель только рассуждает и не даёт видимого ответа: повтор, затем ответ по фрагментам, заглушек нет.
    server = ThreadingHTTPServer(("127.0.0.1", 0), ThinkingOnlyProxy)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as workdir:
            rows, output = run_solution({"OPENAI_BASE_URL": f"http://127.0.0.1:{server.server_port}/v1",
                                         "OPENAI_API_KEY": "stub"}, workdir)
            assert all(row["answer"] and row["answer"] != FALLBACK_ANSWER for row in rows), rows[0]
            assert "Заглушек: 0 из" in output and f"модель не ответила — {len(rows)}" in output, output[-800:]
            # Каждый вызов модели (генерация и анализ) — ровно один повтор.
            assert ThinkingOnlyProxy.generations >= 2 * len(rows) and ThinkingOnlyProxy.generations % 2 == 0
            check_private_output(output, questions, answers=[row["answer"] for row in rows])
    finally:
        server.shutdown()


def check_variants():
    """Без варианта в архив идёт core/variant.py как есть; вариант подставляет свои значения."""
    sys.path.insert(0, str(ROOT / "tools"))
    import build_submission  # noqa: E402
    import variant  # noqa: E402

    text, overrides = build_submission.variant_module("default")
    assert overrides == {} and text == (ROOT / "core" / "variant.py").read_text(encoding="utf-8")
    assert variant.VARIANT_NAME == "default"
    for name, spec in build_submission.VARIANTS.items():
        text, overrides = build_submission.variant_module(name)
        namespace = {}
        exec(compile(text, "variant.py", "exec"), namespace)
        assert namespace["VARIANT_NAME"] == name
        assert namespace["VARIANT"] == {**variant.VARIANT, **spec.get("overrides", {})}, name
    # Вариант golden-prompt собирает короткий промпт генерации, по умолчанию — прежний.
    for name, expected in (("golden-prompt", [ANSWER_SYSTEM_GOLDEN_DIGEST, "True"]),
                           ("default", [ANSWER_SYSTEM_LEGACY_DIGEST, "False"])):
        check_variant_prompt(build_submission, name, expected)
    try:
        build_submission.variant_module("нет-такого")
    except SystemExit:
        pass
    else:
        raise AssertionError("неизвестный вариант должен останавливать сборку")


def check_case_examples():
    """Эталоны демо-набора: из data/ при запуске, модулем case_examples.py в архиве, не в отслеживаемых файлах."""
    sys.path.insert(0, str(ROOT / "tools"))
    import build_submission  # noqa: E402
    import examples  # noqa: E402

    with (ROOT / "data" / "demo_questions.csv").open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file))
    assert len(examples.EXAMPLES) == len(rows) > 0, "эталоны не загружены из data/"
    assert [question for question, _ in examples.EXAMPLES] == [row["question"] for row in rows]
    text, count = build_submission.case_examples_module()
    namespace = {}
    exec(compile(text, "case_examples.py", "exec"), namespace)
    assert count == len(rows) and [tuple(pair) for pair in namespace["EXAMPLES"]] == examples.EXAMPLES
    with tempfile.TemporaryDirectory() as folder:
        # Модуль case_examples (как в архиве) важнее файлов демо-набора: в нём две пары — их и видно.
        Path(folder, "case_examples.py").write_text(f"EXAMPLES = {examples.EXAMPLES[:2]!r}\n", encoding="utf-8")
        code = "import sys; sys.path[:0] = [sys.argv[1], sys.argv[2]]; import examples; print(len(examples.EXAMPLES))"
        done = subprocess.run([sys.executable, "-c", code, folder, str(ROOT / "core")],
                              capture_output=True, text=True, encoding="utf-8")
        assert done.stdout.strip() == "2", done.stdout + done.stderr
    tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout
    answers = [" ".join(answer.split())[:80] for _, answer in examples.EXAMPLES]
    for name in filter(None, tracked.splitlines()):
        path = ROOT / name
        try:
            content = " ".join(path.read_text(encoding="utf-8").split())
        except (OSError, UnicodeDecodeError):
            continue
        leaked = [answer for answer in answers if answer in content]
        assert not leaked, f"эталон кейса в отслеживаемом файле {name}"


class MarkerEmbedClient(ScriptedClient):
    """Эмбеддинги без сервиса: текст со словом-меткой — одно направление, остальные — другое."""
    MARKER = "кракозяблик"

    def __init__(self):
        super().__init__([])
        self.embedded = []

    def embed(self, texts, **_):
        self.embedded.extend(texts)
        return [[1.0, 0.0] if self.MARKER in text.lower() else [0.0, 1.0] for text in texts]


def check_annotations(chunks):
    """Разметка фрагментов: лексические каналы, вектора вопросов (лучший на фрагмент), сопоставление по тексту."""
    sys.path.insert(0, str(ROOT / "tools"))
    import annotate_chunks  # noqa: E402
    import annotations  # noqa: E402
    import build_submission  # noqa: E402

    marker = MarkerEmbedClient.MARKER
    target, changed = chunks[40], chunks[41]
    assert marker not in target.text.lower() and marker not in changed.text.lower()
    items = {
        annotations.text_digest(target.text): {"summary": "о сущности", "keywords": [marker],
                                               "questions": [f"Где {marker}?"], "phrasings": [], "products": []},
        # Запись по устаревшему тексту фрагмента: не используется.
        annotations.text_digest(changed.text + " старая редакция"): {"keywords": [marker + "ы"], "summary": ""},
    }
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder, "chunk-annotations.json")
        path.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
        previous = os.environ.get("CHUNK_ANNOTATIONS_FILE")
        os.environ["CHUNK_ANNOTATIONS_FILE"] = str(path)
        from variant import VARIANT
        try:
            plain = Retriever(chunks, ScriptedClient([]))  # по умолчанию разметка поиску не нужна и не загружается
            VARIANT["chunk_annotations"] = True
            lexical = Retriever(chunks, ScriptedClient([]))
            VARIANT["chunk_annotations"] = False
            client = MarkerEmbedClient()
            assert Retriever(chunks, client).embeddings.shape[0] == len(chunks)  # по умолчанию векторы вопросов выключены
            VARIANT["annotation_vectors"] = True
            dense = Retriever(chunks, client)
            VARIANT["annotation_vectors"] = False
            VARIANT["rerank_annotations"] = True
            reranked = Retriever(chunks, ScriptedClient([]))
            rerank_doc = reranked.rerank_document(target)
            other_doc = reranked.rerank_document(chunks[0])
            hits_without_lexical = reranked.search([marker], top_n=5).hits
        finally:
            VARIANT["annotation_vectors"] = False
            VARIANT["chunk_annotations"] = False
            VARIANT["rerank_annotations"] = False
            if previous is None:
                os.environ.pop("CHUNK_ANNOTATIONS_FILE")
            else:
                os.environ["CHUNK_ANNOTATIONS_FILE"] = previous
    assert sum(1 for item in lexical.annotations if item) == 1 and lexical.annotations[40]
    hits = lexical.search([marker], top_n=5).hits
    assert hits and hits[0].chunk is target and all(hit.chunk is not changed for hit in hits), [h.chunk.index for h in hits]
    # Плотный канал: векторов на один больше фрагментов (вопрос разметки), балл фрагмента — максимум.
    assert dense.embeddings.shape[0] == len(chunks) + 1 and dense.owners[-1] == 40
    assert f"Где {marker}?" in client.embedded
    scores = dense._dense_scores(np.array([1.0, 0.0], dtype=np.float32))
    assert int(np.argmax(scores)) == 40 and scores[40] == 1.0 and scores[0] == 0.0
    assert Retriever(chunks).annotations == [None] * len(chunks)  # без источников разметки — как раньше
    assert plain.annotations == [None] * len(chunks)
    assert plain.rerank_document(target) == target.text[:RERANK_DOC_CHARS]

    # Разметка в документе реранкера: сводка, текст, вопросы; лексические каналы при этом без разметки.
    assert rerank_doc == f"о сущности\n{target.text}\n{annotations.RERANK_QUESTIONS_LABEL} Где {marker}?", rerank_doc
    assert other_doc == chunks[0].text[:RERANK_DOC_CHARS]  # у фрагмента нет разметки
    assert all(hit.chunk is not target for hit in hits_without_lexical)
    item = {"summary": "сводка", "questions": ["первый вопрос?", "второй вопрос?"]}
    assert annotations.rerank_text("т" * 50, item, 40) == "т" * 40  # текст важнее разметки
    assert annotations.rerank_text("текст", item, 30) == "сводка\nтекст"  # вопросы не влезли целиком — без них
    assert annotations.rerank_text("текст", item, 200) == (f"сводка\nтекст\n{annotations.RERANK_QUESTIONS_LABEL} "
                                                          "первый вопрос? второй вопрос?")

    # Векторы для архива: float16 в base64 и обратно.
    vectors = {"a": np.array([0.25, -1.0, 3.0], dtype=np.float32), "b": np.zeros(3, dtype=np.float32)}
    decoded = annotations.decode_vectors(annotations.encode_vectors(vectors))
    assert set(decoded) == {"a", "b"} and np.allclose(decoded["a"], vectors["a"], atol=1e-3)
    assert annotations.decode_vectors("не base64") == {}

    # Числа, которых нет во фрагменте, в разметку не попадают.
    item = annotate_chunks.grounded(annotations.clean({"summary": "Порог 750 кВт", "keywords": ["оптовый рынок", "от 900 кВт"],
                                                        "questions": ["С какой мощности 750 кВт?"]}), "Порог — 750 кВт.")
    assert item["summary"] == "Порог 750 кВт" and item["keywords"] == ["оптовый рынок"] and len(item["questions"]) == 1

    # Модули архива: разметка и векторы читаются из корня сабмита (kb_annotations.py, kb_vectors.py).
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder, "chunk-annotations.json")
        source.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
        original = build_submission.ANNOTATIONS_FILE
        build_submission.ANNOTATIONS_FILE = source
        try:
            text, count = build_submission.annotations_module()
        finally:
            build_submission.ANNOTATIONS_FILE = original
        assert count == 2
        Path(folder, "kb_annotations.py").write_text(text, encoding="utf-8")
        Path(folder, "kb_vectors.py").write_text(f"DATA = {annotations.encode_vectors(vectors)!r}\n", encoding="utf-8")
        code = ("import sys; sys.path[:0] = [sys.argv[1], sys.argv[2]]; import annotations; "
                "print(len(annotations.load_annotations()), sorted(annotations.packaged_vectors()))")
        done = subprocess.run([sys.executable, "-c", code, folder, str(ROOT / "core")],
                              capture_output=True, text=True, encoding="utf-8", env={**os.environ, "CHUNK_ANNOTATIONS_FILE": ""})
        assert done.stdout.strip() == "2 ['a', 'b']", done.stdout + done.stderr


def check_variant_prompt(build_submission, name, expected):
    text, _ = build_submission.variant_module(name)
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "variant.py").write_text(text, encoding="utf-8")
        code = ("import sys, hashlib; sys.path[:0] = [sys.argv[1], sys.argv[2]]; import prompts; "
                "print(hashlib.sha256(prompts.ANSWER_SYSTEM.encode('utf-8')).hexdigest()[:12], prompts.GOLDEN_STYLE)")
        done = subprocess.run([sys.executable, "-c", code, folder, str(ROOT / "core")],
                              capture_output=True, text=True, encoding="utf-8")
        assert done.stdout.split() == expected, (name, done.stdout + done.stderr)


def main():
    chunks = load_chunks(KB)
    settings = Settings.load()
    check_chunks(chunks)
    retriever = check_lexical_search(chunks)
    check_rerank_off(chunks)
    check_rerank_inference()
    check_dialogue()
    check_text()
    check_consultant(chunks, retriever, settings)
    check_strict_numbers_answer(chunks, retriever, settings)
    check_best_of(chunks, retriever, settings)
    check_empty_after_thinking(settings)
    check_batch_helpers(chunks, retriever, settings)
    check_guidance(chunks, retriever, settings)
    check_first_turn(chunks, retriever, settings)
    check_metrics()
    metric_checks.run()
    check_answer_style()
    check_variants()
    check_case_examples()
    check_annotations(chunks)
    check_solution()
    print("Все проверки пройдены")


if __name__ == "__main__":
    main()
