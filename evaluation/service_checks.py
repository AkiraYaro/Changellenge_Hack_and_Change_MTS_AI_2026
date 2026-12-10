"""Проверки диалогового сервиса без настоящей модели: вместо прокси — локальная заглушка.

Запуск: python evaluation/service_checks.py
Нужен data/knowledge-base.zip.
"""

import dataclasses
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

from fastapi.testclient import TestClient  # noqa: E402

import mock_proxy  # noqa: E402
from backend import card, export, leads, policy, privacy  # noqa: E402
from backend.app import create_app  # noqa: E402
from backend.config import ServiceConfig  # noqa: E402
from backend.engine import NO_KNOWLEDGE_BASE, READY, Engine  # noqa: E402
from backend.storage import Storage  # noqa: E402

from consultant import Consultant  # noqa: E402
from dialogue import Dialogue  # noqa: E402
from kb_loader import load_chunks  # noqa: E402
from llm_client import visible_part  # noqa: E402
from prompts import FALLBACK_ANSWER  # noqa: E402
from retrieval import Retriever  # noqa: E402
from settings import Settings  # noqa: E402

ADMIN: dict = {}  # кабинет открыт без токена
TEST_PHONE = "+7 900 123-45-67"
TEST_NAME = "Тестов Тест Тестович"


def settings_for(base_url, key="check", data_dir="data"):
    return dataclasses.replace(
        Settings.load(), base_url=base_url, llm_key=key, emb_key=key, rerank_key=key, data_dir=data_dir
    )


def make_app(folder, name, base_url, key="check", data_dir="data", rate=600, stand_auth_file="", eval_reports_dir=None):
    config = dataclasses.replace(
        ServiceConfig.load(),
        database_path=Path(folder) / f"{name}.db",
        lead_file=str(Path(folder) / f"{name}.jsonl"),
        lead_webhook_url="http://127.0.0.1:9/unreachable",  # недоступный вебхук не должен терять заявку
        rate_limit_per_minute=rate,
        static_dir=Path(folder) / "no-interface",
        stand_auth_file=stand_auth_file,
        eval_reports_dir=Path(eval_reports_dir or Path(folder) / "no-reports"),
    )
    engine = Engine(settings_for(base_url, key, data_dir))
    engine.warm()
    return create_app(config, engine, Storage(config.database_path)), engine


def send(client, session, text, debug=False, page=None, actions=True):
    """Отправляет реплику и возвращает список (событие, данные); page — путь витрины, actions — действия на странице."""
    body = {"text": text, "debug": debug}
    if page is not None:
        body["page"] = {"path": page, "actions": actions}
    response = client.post(f"/api/sessions/{session}/messages", json=body)
    assert response.status_code == 200, (response.status_code, response.text)
    events = []
    for block in response.text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n"))
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def only(events, name):
    return [data for event, data in events if event == name]


def offers(events):
    return [data for data in only(events, "ui_action") if data["type"] == "lead_offer"]


def quick(events):
    return [data for data in only(events, "ui_action") if data["type"] == "quick_replies"]


def card_values(view):
    return {item["key"]: item["value"] for item in view["fields"]}


def new_session(client):
    created = client.post("/api/sessions", json={}).json()
    assert len(created["id"]) == 32 and created["greeting"]
    return created["id"]


def proxy_text(proxy, since=0):
    return json.dumps(proxy.requests[since:], ensure_ascii=False)


def check_units():
    assert privacy.mask("звоните 8 (900) 123-45-67 или a.b@test.ru") == "звоните [телефон] или [почта]"
    assert privacy.mask("мощность 750 кВт, 1 000 000 рублей, 2024 год") == "мощность 750 кВт, 1 000 000 рублей, 2024 год"
    assert privacy.find_phone("мой номер 9001234567") == "+79001234567"
    assert privacy.normalize_phone("8 900 123 45 67") == "+79001234567"
    for bad in ("12345", "+1 900 123 45 67 8", "телефон"):
        try:
            privacy.normalize_phone(bad)
        except ValueError:
            continue
        raise AssertionError(bad)

    assert policy.wants_manager("Свяжите меня с менеджером, пожалуйста")
    assert policy.wants_manager("хочу оставить заявку")
    assert not policy.wants_manager("Какие счётчики вы подключаете?")
    assert policy.declines_contact("Я пока не готов оставлять телефон")
    assert not policy.declines_contact("У нас нет телефона на счётчике")

    assert visible_part("<think>рассуждаю</think>Да, можно") == "Да, можно"
    assert visible_part("<think>ещё думаю") == ""
    assert visible_part("Да, можно <thi") == "Да, можно "
    assert visible_part("Мощность < 750 кВт") == "Мощность < 750 кВт"

    fields, errors = leads.validate("  Тестов   Тест ", "8 900 123 45 67", "ООО Проверка")
    assert not errors and fields == {"full_name": "Тестов Тест", "phone": "+79001234567", "company": "ООО Проверка"}
    assert set(leads.validate("", "123", "")[1]) == {"full_name", "phone", "company"}


def check_card_units():
    def extracted(text, asked=None):
        return card.extract(text, asked)

    # Правила извлечения.
    values, _ = extracted("у нас завод в Татарстане, мощность около 2 МВт")
    assert values == {"segment": "business", "object": "производство", "region": "Республика Татарстан",
                      "power": "2 МВт"}, values
    assert "region" not in extracted("Как снизить платёж через оптовый рынок?")[0]
    assert extracted("Хочу солнечную станцию для своего частного дома")[0]["segment"] == "private"
    assert extracted("Мы управляющая компания многоквартирного дома")[0]["segment"] == "housing"
    assert extracted("СНТ на 200 участков, нужен учёт по абонентам")[0]["segment"] == "housing"
    assert extracted("Сетевая организация, ищем потери")[0] == {"segment": "utility", "task": "losses", "product": "losses"}
    assert extracted("Потребляем 150 000 кВт·ч в месяц, третья ценовая категория")[0] == {
        "consumption": "150 000 кВт·ч в месяц", "price_category": "третья"}
    assert extracted("Москва, 40 счётчиков, показания переписываем вручную")[0] == {
        "region": "Москва", "meters": "40 приборов учёта; показания собирают вручную"}
    assert extracted("Это дом культуры в Томске")[0] == {"region": "Томская область"}
    assert extracted("До 670 кВт")[0] == {"power": "до 670 кВт"}
    assert extracted("Не знаю", asked="power") == ({}, "power")
    # Телефон и почта в карточку не попадают.
    values, _ = extracted(f"Звоните {TEST_PHONE}, почта a@b.ru, у нас 3 счётчика")
    assert values == {"meters": "3 приборов учёта"}, values

    # Слияние: новое значение перекрывает старое, пустое не стирает.
    state = card.empty()
    card.observe(state, "Склад, мощность 500 кВт")
    card.observe(state, "Хотя нет, на самом деле 900 кВт")
    card.observe(state, "А что по срокам?")
    assert state["values"]["power"] == "900 кВт" and state["values"]["object"] == "склад"

    # Ключевые поля, полнота и выбор уточнения.
    state = card.observe(card.empty(), "Как снизить платёж через оптовый рынок?")
    assert card.next_question(state) == "power" and card.completeness(state) == (0, 4)
    card.observe(state, "Завод в Татарстане, 2 МВт")
    assert card.completeness(state) == (2, 4) and card.next_question(state) == "price_category"
    assert card.is_qualified(state)
    card.observe(state, "Не знаю")  # «не знаю» относится к заданному вопросу
    assert card.next_question(state) == "price_category", "без заданного вопроса «не знаю» ничего не меняет"
    state["asked"] = "price_category"
    card.observe(state, "Не знаю")
    assert card.next_question(state) == "consumption" and card.completeness(state) == (2, 4)
    card.observe(state, "Около 1 млн кВт·ч в месяц")
    assert card.next_question(state) is None and "не задавай" in card.guidance(state)
    assert card.quick_replies(state, "Подойдёт?") is None

    # Быстрые ответы — только к ответу с вопросом.
    state = card.observe(card.empty(), "Можно ли выйти на оптовый рынок?")
    assert card.quick_replies(state, "Можно, если мощность от 750 кВт.") is None
    replies = card.quick_replies(state, "Можно. Какая у вас мощность?")
    assert replies["field"] == "power" and replies["options"][-1] == "Не знаю"
    # Вопрос про выход на ОРЭМ: границы 750 кВт и 20 МВт, без 670 кВт из тарифов.
    orem = card.quick_replies(state, "Зависит от мощности: ниже 750 кВт выход невозможен, от 20 МВт — напрямую. Какая у вас мощность?")
    assert orem["options"] == ["До 750 кВт", "750 кВт – 20 МВт", "От 20 МВт", "Не знаю"]
    guidance = card.guidance(state)
    assert "присоединённая мощность" in guidance and "Выход на оптовый рынок" in guidance
    # Сравнение товаров: известные поля остаются, вопроса и быстрых ответов нет.
    quiet = card.guidance(state, ask=False)
    assert "Выход на оптовый рынок" in quiet and "присоединённая мощность" not in quiet and "не задавай" in quiet
    assert card.quick_replies(state, "Можно. Какая у вас мощность?", ask=False) is None

    # Частное лицо: без уточнений и быстрых ответов, указание про бизнес.
    state = card.observe(card.empty(), "Подойдёт ли солнечная станция для моего частного дома?")
    assert card.is_private(state) and card.next_question(state) is None
    assert "ориентировано на бизнес" in card.guidance(state) and not card.quick_replies(state, "Где дом?")

    # Ответ модели: только поля из перечня и допустимые значения, без контактов.
    accepted = card.accept({"segment": "Компания", "product": "космос", "price_category": "3", "power": "около 2 МВт",
                            "region": "Казань", "meters": "+79001234567", "task": "снизить платёж", "extra": "x"})
    assert accepted == {"segment": "business", "region": "Республика Татарстан", "power": "2 МВт",
                        "price_category": "третья", "task": "снизить платёж"}, accepted
    # Уточнение модели не перекрывает поле, которое клиент изменил, пока модель думала.
    snapshot = card.observe(card.empty(), "Склад на 500 кВт")
    current = card.load(card.dump(snapshot))
    card.observe(current, "Простите, 900 кВт")
    card.merge_refined(current, snapshot, {"power": "500 кВт", "region": "Москва"})
    assert current["values"]["power"] == "900 кВт" and current["values"]["region"] == "Москва"
    assert current["sources"] == {"object": "rules", "segment": "rules", "power": "rules", "region": "model"}
    assert card.load("не json") == card.empty() and card.load(None) == card.empty()

    # Правила заявки по карточке.
    general = card.empty()
    qualified = card.observe(card.observe(card.empty(), "Хотим на оптовый рынок"), "Завод в Казани, 2 МВт")
    private = card.observe(card.empty(), "Солнечная станция для частного дома")
    state = policy.LeadState()
    assert policy.decide(state, "Сколько это будет стоить для нас?", "Зависит от объекта.", False, None, 1,
                         general)["reason"] == "pricing"
    assert policy.decide(policy.LeadState(), "А окупаемость какая?", "Зависит.", False, None, 1, general)["reason"] == "pricing"
    state = policy.LeadState()
    assert policy.decide(state, "Что дальше?", "Расскажу.", False, None, 2, qualified)["reason"] == "qualified"
    assert state.qualified_offered
    assert policy.decide(state, "А ещё?", "Расскажу.", False, None, 6, qualified) is None, "квалификация — один раз"
    for user, answer, fallback in (("Сколько стоит?", "Зависит.", False), ("Курс доллара?", "В моих материалах этого нет.", False),
                                   ("Вопрос", "", True), ("Что дальше?", "Расскажу.", False)):
        assert policy.decide(policy.LeadState(), user, answer, fallback, None, 5, private) is None, user
    assert policy.decide(policy.LeadState(), "Свяжите меня с менеджером", "Хорошо.", False, None, 1,
                         private)["reason"] == "request"
    assert policy.decide(policy.LeadState(), "Какие приборы подключаются?", "Разные.", False, None, 3, general) is None
    assert not hasattr(policy, "ENGAGED_AFTER_TURNS")

    # Выгрузка: ячейки не становятся формулами, номер телефона остаётся как есть.
    assert export._cell("=HYPERLINK(1)") == "'=HYPERLINK(1)" and export._cell("+7 900 123-45-67") == "+7 900 123-45-67"
    assert export._cell("-1+cmd|x") == "'-1+cmd|x" and export._cell("@SUM") == "'@SUM"


class NumberClient:
    """Модель, которая в черновике приводит число не из базы, а при повторе исправляется."""
    thinking_seen = False

    def chat(self, messages, **_):
        if "standalone" in messages[0]["content"]:
            return "{}"
        return "Да, это возможно, детали уточнит специалист."

    def chat_stream(self, messages, **_):
        yield "Да, это стоит "
        yield "ровно 987654 рубля."

    def embed(self, *_, **__):
        raise RuntimeError("нет сервиса")

    def rerank(self, *_, **__):
        raise RuntimeError("нет сервиса")


def check_replace():
    chunks = load_chunks(ROOT / "data" / "knowledge-base.zip")
    consultant = Consultant(chunks, Retriever(chunks), NumberClient(), Settings.load())
    events = list(consultant.stream(Dialogue((), "Сколько стоит учёт?")))
    names = [name for name, _ in events]
    assert names[:3] == ["stage", "stage", "found"], names
    assert "replace" in names and names[-1] == "done"
    reply = events[-1][1]
    assert "987654" not in reply.answer and reply.trace.retried


def check_rag_metrics(client, session, debug, result, message_id):
    """Метрики RAG хода: лексические в трассе, по модели после оценки судьёй, итог сессии, оценка пользователем."""
    metrics = debug["metrics"]
    assert debug["hit_ids"] and set(debug["context_ids"]) <= set(debug["hit_ids"]), debug
    # Реплика не из демо-набора: метрики эталона недоступны с причиной, Faithfulness посчитана по контексту.
    assert metrics["mrr"]["lexical"] is None and metrics["mrr"]["reason"], metrics["mrr"]
    assert metrics["faithfulness"]["lexical"] is not None and metrics["latency_ms"]["lexical"] == debug["total_ms"]
    model = result["metrics"]
    assert result["metrics_error"] is None, result["metrics_error"]
    assert model["faithfulness"]["model"] == 0.5 and model["answer_relevance"]["model"] == 1.0, model
    assert model["judge_score"]["model"] == result["judge"]["score"]
    totals = result["session_metrics"]
    assert totals["turns"] == 1 and totals["metrics"]["faithfulness"]["model"] == 0.5, totals
    assert totals["latency_ms"]["count"] == 1 and totals["feedback"]["rate"] is None

    url = f"/api/sessions/{session}/messages/{message_id}/feedback"
    response = client.post(url, json={"value": "up"})
    assert response.status_code == 200 and response.json()["session_metrics"]["feedback"]["likes"] == 1, response.text
    assert client.post(url, json={"value": "bad"}).status_code == 422
    feedback = client.post(url, json={"value": None}).json()["session_metrics"]["feedback"]
    assert feedback["likes"] == 0 and feedback["rate"] is None, feedback
    assert client.post(f"/api/sessions/{session}/messages/{message_id - 1}/feedback", json={"value": "up"}).status_code == 404
    client.post(url, json={"value": "down"})


def check_eval_reports(folder):
    """Пакетные отчёты в кабинете: только rag-*.json из каталога, без выхода за его пределы."""
    reports = Path(folder) / "reports"
    app, _ = make_app(folder, "reports", "http://127.0.0.1:9", key="", eval_reports_dir=reports)
    with TestClient(app) as client:
        assert client.get("/api/admin/eval-reports", headers=ADMIN).json() == {"items": []}  # каталога нет
        reports.mkdir()
        (reports / "rag-first.json").write_text(json.dumps({"name": "first", "mode": "answers", "summary": {}}),
                                                encoding="utf-8")
        (reports / "other.json").write_text("{}", encoding="utf-8")
        (Path(folder) / "rag-outside.json").write_text("{}", encoding="utf-8")
        items = client.get("/api/admin/eval-reports", headers=ADMIN).json()["items"]
        assert [item["file"] for item in items] == ["rag-first.json"] and items[0]["mode"] == "answers", items
        assert client.get("/api/admin/eval-reports/rag-first.json", headers=ADMIN).json()["name"] == "first"
        for name in ("other.json", "rag-missing.json", "..%2Frag-outside.json", "rag-..json"):
            assert client.get(f"/api/admin/eval-reports/{name}", headers=ADMIN).status_code == 404, name


def page_events(events):
    return [data for data in only(events, "ui_action") if data["type"] == "page_blocks"]


def check_page_block_units():
    from backend import page_blocks as pb

    keys = pb.product_keys()
    assert len(keys) == 23 and "Energosfera-v-oblake-MTS-11" in keys, sorted(keys)[:5]
    # Товары по названию: модель модема, марка с номером; похожие латинские и кириллические буквы совпадают.
    named = {p.key for p in pb.named_products("Чем отличается ATM21 от антенны Антей?")}
    assert named == {"Modem-iRZ-ATM21B-RS232-RS485-Bluetooth-220V", "Antenna-GSM-Ante-915-SMA-5Db-na-magnite-3m"}, named
    mercury = pb.named_products("Сколько стоит Меркурий 204?")
    assert [p.key for p in mercury] == ["Merkuri-204-ARTMX2-02-DPOBHG5-spec"], mercury
    assert not pb.named_products("Как снизить расходы на электроэнергию?")
    # Правила: товары, категория, сброс.
    assert pb.by_rules("верни как было") == [{"kind": "reset"}]
    assert pb.by_rules("Покажи все") == [{"kind": "reset"}]
    modems = pb.by_rules("Какие у вас есть модемы?")
    assert modems and modems[0]["filter"] and set(modems[0]["keys"]) <= keys, modems
    assert len(modems[0]["keys"]) == 3, modems
    assert pb.by_rules("Что такое АСКУЭ?") == []
    # Схема: неизвестный вид, лишние элементы, значение больше предела, чужой ключ товара.
    for bad in ({"kind": "html"}, {"kind": "bar_chart", "title": "x", "items": [{"label": "a", "value": 1}] * 12},
                {"kind": "progress", "title": "x", "items": [{"label": "a", "value": 120, "max": 100}]},
                {"kind": "products", "keys": ["нет-такого"]}, {"kind": "term", "term": "x", "text": "y" * 500},
                {"kind": "table", "title": "t", "columns": ["a", "b"], "rows": [{"label": "r", "values": ["1"]}]},
                {"kind": "bar_chart", "title": "x", "items": [{"label": "a", "value": True}, {"label": "b", "value": 2}]}):
        try:
            pb.clean_block(bad, keys)
        except ValueError:
            continue
        raise AssertionError(f"блок должен быть отброшен: {bad}")
    clean = pb.clean_block({"kind": "checklist", "title": "  Шаги ", "items": ["a", "b"], "extra": "<b>"}, keys)
    assert clean == {"kind": "checklist", "title": "Шаги", "items": ["a", "b"]}, clean
    # Числа: из ответа (с пробелами в записи), из цен каталога; выдуманное число — отказ.
    chart = {"kind": "bar_chart", "title": "Цены", "unit": "₽",
             "items": [{"label": "ATM21", "value": 7628}, {"label": "Счётчик", "value": 12500}]}
    assert pb.accept([chart], "Счётчик стоит 12 500 рублей.", []) == [pb.clean_block(chart, keys)]
    assert pb.accept([chart], "Цен в ответе нет.", []) == []
    progress = {"kind": "progress", "title": "Экономия", "items": [{"label": "До", "value": 30, "max": 100, "unit": "%"}]}
    assert pb.accept([progress], "Экономия до 30 %.", []) and not pb.accept([progress], "Экономия заметная.", [])
    assert pb.numbers_in("2,5 и 7 628 и 1 000 000") >= {2.5, 7628.0, 1000000.0, 7.0, 628.0}
    # Объединение: сброс вытесняет всё; товары правил вытесняют товары модели; не больше трёх.
    term = {"kind": "term", "term": "АСКУЭ", "text": "Автоматизированный учёт."}
    assert pb.merge([{"kind": "reset"}], [term]) == [{"kind": "reset"}]
    rule = {"kind": "products", "title": "a", "keys": ["vodokanal"], "filter": True}
    model = {"kind": "products", "title": "b", "keys": ["fgis-arshin"], "filter": False}
    assert pb.merge([rule], [model, term]) == [rule, term]
    assert len(pb.merge([], [term, chart, progress, {"kind": "checklist"}])) == 3
    # Путь витрины: только /site…
    assert pb.clean_path("/site/shop") == "/site/shop" and pb.clean_path("/site") == "/site"
    assert pb.clean_path("/chat") is None and pb.clean_path("https://evil/site") is None and pb.clean_path(5) is None
    check_page_action_units(pb, keys)


def check_page_action_units(pb, keys):
    from backend import site_pages

    # Гид и переход по прямой просьбе — без модели.
    assert pb.by_rules("Проведи меня по странице") == [{"kind": "tour"}]
    assert pb.by_rules("Что есть на этой странице?") == [{"kind": "tour"}]
    shop = pb.by_rules("Открой магазин")
    assert shop == [{"kind": "navigate", "path": "/site/shop", "title": "Магазин оборудования", "auto": True}], shop
    assert pb.by_rules("Перейди на страницу про ОРЭМ")[0]["path"] == "/site/orem"
    assert pb.by_rules("Покажи страницу с ценами на АСКУЭ")[0]["path"] == "/site/askue/price"
    product = pb.by_rules("Открой модем ATM21")[0]
    assert product["path"] == "/site/shop/Modem-iRZ-ATM21B-RS232-RS485-Bluetooth-220V" and product["auto"], product
    assert not any(block["kind"] == "navigate" for block in pb.by_rules("Как работает АСКУЭ на ОРЭМ?"))
    # Схема действий: путь только известной страницы, цитата только дословная фраза этой страницы.
    page = site_pages.by_path("/site/askue/price")
    quote = page.sentences[0][0]
    for bad in ({"kind": "navigate", "path": "/history"}, {"kind": "navigate", "path": "https://example.com"},
                {"kind": "navigate", "path": "/site/shop/нет-такого"},
                {"kind": "highlight", "path": "/site/askue/price", "quote": "Выдуманная фраза про платформу учёта"},
                {"kind": "highlight", "path": "/site/нет", "quote": quote}):
        try:
            pb.clean_block(bad, keys)
        except ValueError:
            continue
        raise AssertionError(f"действие должно быть отброшено: {bad}")
    assert pb.clean_block({"kind": "highlight", "path": "/site/askue/price", "quote": quote}, keys)["quote"] == quote
    # Фраза-источник: ответ, пересказавший фразу страницы, её находит; общий ответ — нет.
    found = site_pages.source_phrase(f"Коротко: {quote} Остальное подскажет менеджер.", "/site/askue/price")
    assert found and found[1] == quote, found
    assert site_pages.source_phrase("Здравствуйте! Чем могу помочь?", "/site") is None
    # Действия не занимают место блоков: три содержательных и по одному действию; модель не переходит сама и не
    # запускает гид.
    term = {"kind": "term", "term": "АСКУЭ", "text": "Учёт."}
    go = {"kind": "navigate", "path": "/site/orem", "title": "ОРЭМ", "auto": True}
    merged = pb.merge([], [term, term | {"kind": "checklist"}, term | {"kind": "table"}, go, go, {"kind": "tour"}],
                      [{"kind": "highlight", "path": "/site/orem", "title": "t", "quote": "q"}])
    kinds = [block["kind"] for block in merged]
    assert kinds == ["term", "checklist", "table", "navigate", "highlight"], kinds
    assert merged[3]["auto"] is False
    check_spotlight_units(pb, keys)


def check_spotlight_units(pb, keys):
    from backend import site_guide, site_pages

    # Список элементов общий с гидом витрины: у каждого вида страницы есть свои элементы и общие.
    assert {item.kind for item in site_pages.elements()} == {"landing", "shop", "product", "content", "common"}
    assert site_pages.kind_of("/site/shop/x") == "product" and site_pages.kind_of("/site/orem") == "content"
    # «Где …» на текущей странице — подсветка её элемента; на другой — предложение перейти и подсветка там.
    here = pb.by_rules("Где выбрать тип связи?", "/site/shop")
    assert [(b["kind"], b["path"], b["target"]) for b in here] == [("spotlight", "/site/shop", "filters")], here
    there = pb.by_rules("Где фильтры по товарам?", "/site")
    assert [b["kind"] for b in there] == ["navigate", "spotlight"] and there[0]["auto"] is False, there
    assert there[1]["path"] == "/site/shop" and there[1]["target"] == "filters", there
    assert pb.by_rules("Где содержание страницы?", "/site/askue")[0]["target"] == "toc"
    # Без пути витрины подсветки нет; вопрос о деле, а не о странице, — тоже.
    assert pb.by_rules("Где выбрать тип связи?") == []
    assert pb.by_rules("Где установить счётчик?", "/site") == []
    # Один названный товар в магазине — подсветка его карточки.
    card = pb.by_rules("Расскажи про ATM21", "/site/shop")
    spot = [b for b in card if b["kind"] == "spotlight"]
    assert spot and spot[0]["target"] == "product:Modem-iRZ-ATM21B-RS232-RS485-Bluetooth-220V", card
    # Переход по прямой просьбе и подсветка на той же странице.
    both = pb.by_rules("Открой магазин и покажи, где фильтры", "/site")
    assert [(b["kind"], b["path"]) for b in both] == [("navigate", "/site/shop"), ("spotlight", "/site/shop")], both
    # Схема: метка только из списка элементов вида страницы; подпись — из списка, а не от модели.
    for bad in ({"kind": "spotlight", "path": "/site/askue", "target": "filters"},
                {"kind": "spotlight", "path": "/site/shop", "target": "#main"},
                {"kind": "spotlight", "path": "/site/askue", "target": "product:Modem-iRZ-ATM21B-RS232-RS485-Bluetooth-220V"},
                {"kind": "spotlight", "path": "/site/shop", "target": "product:нет-такого"},
                {"kind": "spotlight", "path": "/history", "target": "nav"}):
        try:
            pb.clean_block(bad, keys)
        except ValueError:
            continue
        raise AssertionError(f"подсветка должна быть отброшена: {bad}")
    clean = pb.clean_block({"kind": "spotlight", "path": "/site/askue", "target": "toc", "title": "Выдумка"}, keys)
    assert clean["title"] == "Содержание", clean
    check_links(pb, keys)
    # Указание консультанту на витрине: страница, элементы, действия этого ответа; без пути витрины — пусто.
    note = site_guide.guidance("Где выбрать тип связи?", "/site/shop")
    assert "Магазин оборудования" in note and "Фильтры:" in note and "подсветит элемент «Фильтры»" in note, note
    quiet = site_guide.guidance("Что такое АСКУЭ?", "/site/askue")
    assert "не пиши, что что-то показал" in quiet, quiet
    assert site_guide.guidance("Где фильтры?", None) == ""
    check_compare_units(pb)


def check_compare_units(pb):
    from backend import site_guide

    # Сравнение двух названных товаров — диаграмма цен и таблица из каталога, числа проходят проверку.
    pair = pb.accept(pb.by_rules("Сравни модем iRZ ATM21 и антенну Антей", "/site/shop"), "", [])
    chart = next(b for b in pair if b["kind"] == "bar_chart")
    assert [item["value"] for item in chart["items"]] == [7628, 1060] and chart["unit"] == "₽", chart
    table = next(b for b in pair if b["kind"] == "table")
    assert len(table["columns"]) == 2 and table["rows"][0]["values"] == ["7 628 ₽", "1 060 ₽"], table
    assert [b["kind"] for b in pair] == ["products", "bar_chart", "table"], pair
    # Модель из вопроса попадает в таблицу, даже если похожих моделей много; подписи обрезаются по слову.
    many = pb.compare_rule("Чем отличается Меркурий 204 от Меркурий 234")
    assert many[1]["columns"][0].startswith("Меркурий 204") and len(many[1]["columns"]) == 4, many
    assert "уточните модель" in many[0]["note"] and len(many[0]["items"]) == 6, many
    assert all(len(item["label"]) <= 40 for item in pb.compare_rule("какой модем дешевле?")[0]["items"])
    # Категория без названий; один товар или нет просьбы сравнить — сравнения нет.
    assert len(pb.compare_rule("Какой модем дешевле?")[0]["items"]) == 3
    assert pb.compare_rule("Сравни цены антенн") == [] and pb.compare_rule("Расскажи про ATM21 и Антей") == []
    # Консультант получает цены каталога и знает про диаграмму; без пути витрины — ничего.
    note = site_guide.guidance("Сравни модем iRZ ATM21 и антенну Антей", "/site/shop")
    assert "7 628 ₽" in note and "1 060 ₽" in note and "диаграмму цен и таблицу сравнения" in note, note
    assert "Цены каталога" not in site_guide.guidance("Что такое АСКУЭ?", "/site/askue")
    # «Действия на странице» выключены: страница и цены описаны, обещаний подсветки и диаграмм нет.
    off = site_guide.guidance("Сравни модем iRZ ATM21 и антенну Антей", "/site/shop", actions_on=False)
    assert "выключил «Действия на странице»" in off and "7 628 ₽" in off and "диаграмму" not in off, off
    off = site_guide.guidance("Где выбрать тип связи?", "/site/shop", actions_on=False)
    assert "Фильтры:" in off and "подсветит" not in off, off


def check_links(pb, keys):
    """Ссылки на страницы и места: чужой адрес — без ссылки, неизвестное место — ссылка на страницу."""
    from backend import site_pages

    heading = site_pages.by_path("/site/askue/price").headings[0]
    links = pb.clean_block({"kind": "links", "items": [
        {"path": "/site/askue/price/", "section": heading.upper()},
        {"path": "/site/shop", "target": "filters"},
        {"path": "/site/askue/price", "section": "Выдуманный раздел"},
        {"path": "/site/askue", "target": "filters"},
        {"path": "https://example.com"},
        {"path": "/history"},
    ]}, keys)
    assert links["items"] == [
        {"path": "/site/askue/price", "title": heading, "section": heading},
        {"path": "/site/shop", "title": "Фильтры", "target": "filters"},
        {"path": "/site/askue/price", "title": site_pages.by_path("/site/askue/price").title},
        {"path": "/site/askue", "title": site_pages.by_path("/site/askue").title},
    ], links
    quote = site_pages.by_path("/site/askue/price").sentences[0][0]
    assert pb.clean_block({"kind": "links", "items": [{"path": "/site/askue/price", "quote": quote}]},
                          keys)["items"][0]["quote"] == quote
    for bad in ({"kind": "links", "items": []}, {"kind": "links", "items": [{"path": "/history"}]},
                {"kind": "links", "items": [{"path": "/site/shop/нет-такого"}]}):
        try:
            pb.clean_block(bad, keys)
        except ValueError:
            continue
        raise AssertionError(f"ссылки должны быть отброшены: {bad}")
    prompt = pb.designer_prompt("вопрос", "ответ", [], "/site/askue/price")
    assert "Заголовки разделов текущей страницы:\n" + heading in prompt and '"kind":"links"' in pb.DESIGNER_SYSTEM


def check_fix_list_units():
    """Правки 15.11: текст страницы и карточка товара в указании, голос по просьбе, сегмент без частного дома."""
    from backend import card, page_blocks as pb, site_guide
    assert "Частный дом" not in [label for label, _ in card.QUICK_REPLIES["segment"]]
    note = site_guide.guidance("Расскажите про страницу «АСКУЭ на предприятии»", "/site/askue/askue-company")
    assert "Текст этой страницы сайта:" in note and "не пиши, что сведений нет" in note, note[-600:]
    product = next(item for item in pb.catalog() if item.description)
    note = site_guide.guidance(f"Расскажите про «{product.name}»", f"/site/shop/{product.key}")
    assert f"Карточка товара на этой странице: «{product.name}»" in note and product.description[:60] in note
    assert site_guide.page_text("/site") == "" or "Текст этой страницы" in site_guide.page_text("/site")
    cases = {"Озвучь ответ, пожалуйста": True, "Прочитай вслух": True, "Расскажи голосом про ОРЭМ": True,
             "Выключи звук": False, "не озвучивай больше": False, "Отключи озвучку": False,
             "Сколько стоит АСКУЭ?": None, "Какие счётчики поддерживаются?": None}
    for text, expected in cases.items():
        assert site_guide.voice_request(text) is expected, text
    assert "включит озвучку" in site_guide.voice_note(True) and site_guide.voice_note(None) == ""


def check_voice(client, proxy):
    """Просьба озвучить на витрине: событие voice до done и указание консультанту; в /chat — без события."""
    session = new_session(client)
    since = len(proxy.requests)
    events = send(client, session, "Озвучь, пожалуйста: что такое АСКУЭ?", page="/site/askue")
    voice = [data for data in only(events, "ui_action") if data["type"] == "voice"]
    assert voice == [{"type": "voice", "on": True}], events
    names = [event for event, _ in events]
    assert names.index("ui_action") < names.index("done"), names
    assert "включит озвучку" in proxy_text(proxy, since)
    events = send(client, session, "Выключи звук", page="/site/askue")
    assert [d for d in only(events, "ui_action") if d["type"] == "voice"] == [{"type": "voice", "on": False}]
    events = send(client, new_session(client), "Озвучь ответ про АСКУЭ")
    assert not [d for d in only(events, "ui_action") if d["type"] == "voice"], events


def check_dialogue_report_and_export(client):
    """Отчёт «Диалоги с клиентами» в «Отчётах метрик» и выгрузка сессий в JSON."""
    items = client.get("/api/admin/eval-reports", headers=ADMIN).json()["items"]
    assert items and items[0]["file"] == "dialogues" and items[0]["mode"] == "dialogues", items[:1]
    report = client.get("/api/admin/eval-reports/dialogues", headers=ADMIN).json()
    assert report["questions"] == len(report["rows"]) > 0 and report["summary"], report.keys()
    assert report["settings"]["sessions"] >= 1 and all(row["question"] and row["metrics"] for row in report["rows"])
    assert TEST_PHONE not in json.dumps(report, ensure_ascii=False)  # вопросы в отчёте маскированы
    session = report["rows"][0]["session_id"]
    single = client.get(f"/api/admin/sessions/{session}/export", headers=ADMIN)
    assert single.status_code == 200 and "attachment" in single.headers["content-disposition"]
    data = json.loads(single.content)
    assert data["id"] == session and data["messages"] and "trace" in data["messages"][-1]
    everything = client.get("/api/admin/sessions.json", headers=ADMIN)
    assert everything.status_code == 200 and session in [item["id"] for item in everything.json()["sessions"]]
    assert client.get("/api/admin/sessions/" + "0" * 32 + "/export", headers=ADMIN).status_code == 404


def check_page_blocks(client, proxy):
    session = new_session(client)
    # Вопрос о модемах в магазине: товары по правилам, после done; блоки модели проверены, выдумки отброшены.
    events = send(client, session, "Какие у вас есть модемы?", page="/site/shop")
    names = [event for event, _ in events]
    pages = page_events(events)
    assert len(pages) == 1, pages
    blocks = pages[0]["blocks"]
    kinds = [block["kind"] for block in blocks]
    assert kinds[0] == "products" and blocks[0]["filter"] and len(blocks[0]["keys"]) == 3, blocks
    assert "html" not in kinds and all(
        item["value"] != mock_proxy.INVENTED_VALUE for block in blocks if block["kind"] == "bar_chart"
        for item in block["items"]), blocks
    content = [block for block in blocks if block["kind"] not in pb_actions()]
    assert len(content) <= 3, blocks
    # Переход от модели: только к известной странице и без автоматического перехода; гид модель не запускает.
    navigation = [block for block in blocks if block["kind"] == "navigate"]
    assert navigation == [{"kind": "navigate", "path": "/site/orem", "title": navigation[0]["title"], "auto": False}], blocks
    assert "tour" not in kinds, blocks
    # Ссылки от модели: чужой адрес отброшен, выдуманный раздел убран, ссылка на страницу осталась.
    links = next(block for block in blocks if block["kind"] == "links")
    assert [item["path"] for item in links["items"]] == ["/site/shop", "/site/askue/price", "/site/orem"], links
    assert links["items"][0]["target"] == "filters" and links["items"][1]["section"] == "Тарифы", links
    assert set(links["items"][2]) == {"path", "title"}, links
    position =next(i for i, (event, data) in enumerate(events) if event == "ui_action" and data["type"] == "page_blocks")
    assert position > names.index("done"), names
    assert any("оформитель страницы" in json.dumps(body, ensure_ascii=False) for _, body in proxy.requests)
    # Блоки сохраняются в трассе ответа: их видно в кабинете.
    done = only(events, "done")[0]
    traced = next(m for m in client.app.state.storage.messages(session, with_traces=True) if m["id"] == done["message_id"])
    assert traced["trace"]["page_blocks"] == blocks
    # Действия на странице выключены: блоков нет совсем, указание о странице в запросе к модели есть.
    assert page_events(send(client, session, "Какие у вас есть модемы?", page="/site/shop", actions=False)) == []
    assert any("выключил «Действия на странице»" in json.dumps(body, ensure_ascii=False) for _, body in proxy.requests)
    # Сравнение на витрине: в указании нет уточняющего вопроса по карточке, быстрых ответов нет.
    mark = len(proxy.requests)
    compared = send(client, new_session(client), "Сравни модем iRZ ATM21 и антенну Антей", page="/site/shop")
    sent = proxy_text(proxy, mark)
    assert "Клиент сравнивает товары" in sent and "закончи ответ одним коротким вопросом" not in sent
    assert quick(compared) == []
    # Сброс — только сброс.
    pages = page_events(send(client, session, "Верни как было", page="/site/shop"))
    assert pages and pages[0]["blocks"] == [{"kind": "reset"}], pages
    # Без пути витрины (чат) и с чужим путём блоков нет.
    assert not page_events(send(client, session, "Какие у вас есть модемы?"))
    assert not page_events(send(client, session, "Какие у вас есть модемы?", page="/chat"))
    # Гид и переход по просьбе клиента: только действие, без оформителя.
    pages = page_events(send(client, session, "Проведи меня по странице", page="/site/askue"))
    assert pages and pages[0]["blocks"] == [{"kind": "tour"}], pages
    pages = page_events(send(client, session, "Открой магазин", page="/site/askue"))
    shop = [block for block in pages[0]["blocks"] if block["kind"] == "navigate"] if pages else []
    assert shop and shop[0]["path"] == "/site/shop" and shop[0]["auto"] is True, pages
    # Подсветка элемента: правило по вопросу «где …», ответ знает о ней из указания о странице.
    events = send(client, session, "Где выбрать тип связи?", page="/site/shop")
    pages = page_events(events)
    spot = [block for block in pages[0]["blocks"] if block["kind"] == "spotlight"] if pages else []
    assert spot and spot[0]["target"] == "filters" and spot[0]["path"] == "/site/shop", pages
    assert "Подсветил на странице: «Фильтры»" in only(events, "done")[0]["text"]
    assert not any(block["kind"] == "highlight" for block in pages[0]["blocks"]), pages
    # Указание о странице уходит в промпт ответа только с витрины.
    sent = [json.dumps(body, ensure_ascii=False) for _, body in proxy.requests]
    assert any("Клиент сейчас на сайте МТС Energytool" in body for body in sent)
    before = len(proxy.requests)
    send(client, session, "Где выбрать тип связи?")
    assert not any("Клиент сейчас на сайте" in json.dumps(body, ensure_ascii=False)
                   for _, body in proxy.requests[before:])


def pb_actions():
    from backend import page_blocks as pb

    return pb.ACTION_KINDS


def check_dialogue(client, proxy):
    session = new_session(client)
    events = send(client, session, "Хочу поставить солнечную станцию на склад в Казани", debug=True)
    stages = only(events, "stage")
    assert [stage["name"] for stage in stages] == ["analysis", "search", "generation"], stages
    assert stages[-1]["found"] > 0
    assert len(only(events, "token")) > 3, "ответ должен идти частями"
    done = only(events, "done")[0]
    assert done["text"] and done["text"] != FALLBACK_ANSWER and done["message_id"]
    debug = only(events, "debug")[0]
    assert debug["total_ms"] >= 0 and debug["first_token_ms"] is not None
    assert debug["sources"] and {"doc", "section", "score"} <= set(debug["sources"][0])
    assert debug["used_dense"] and debug["used_rerank"] and not debug["fallback"]
    # Первая реплика без истории ищется без анализа запроса (analyze_first_turn = False): на один вызов модели меньше.
    assert {"search", "generation"} <= set(debug["timings"]) and "analysis" not in debug["timings"], debug["timings"]
    # Карточка в отладке: регион и объект из реплики, полнота и поле для уточнения.
    values = card_values(debug["card"])
    assert values["region"] == "Республика Татарстан" and values["object"] == "склад", values
    assert debug["card"]["known"] == 2 and debug["card"]["total"] == 4 and debug["card"]["ask"]["key"] == "power"
    # Ответ с вопросом о мощности сопровождается быстрыми ответами до завершающего события.
    names = [event for event, _ in events]
    replies = quick(events)
    assert replies and replies[0]["field"] == "power", replies
    assert replies[0]["options"] == ["До 670 кВт", "670–750 кВт", "750 кВт – 20 МВт", "От 20 МВт", "Не знаю"]
    assert names.index("ui_action") > max(i for i, name in enumerate(names) if name == "token")
    assert names.index("ui_action") < names.index("done")

    # Оценка ответа судьёй: два раунда против baseline, итог сессии по формуле регламента.
    response = client.post(f"/api/sessions/{session}/messages/{done['message_id']}/judge")
    assert response.status_code == 200, response.text
    result = response.json()
    verdict, summary = result["judge"], result["session"]
    assert verdict["score"] in (0.0, 0.25, 0.5, 0.75, 1.0) and len(verdict["rounds"]) == 2, verdict
    assert verdict["baseline"] and verdict["reference"] == "knowledge" and verdict["label"], verdict
    assert summary["judged"] == 1 and summary["failed"] == 0, summary
    expected = 0.7 * summary["match_rate"] + 0.3 * summary["win_rate"]
    assert abs(summary["score"] - expected) < 1e-9 and abs(summary["match_rate"] - verdict["score"]) < 1e-9
    assert client.post(f"/api/sessions/{session}/messages/999999/judge").status_code == 409
    check_rag_metrics(client, session, debug, result, done["message_id"])

    # Без признака отладки данные отладки не передаются.
    mark = len(proxy.requests)
    events = send(client, session, "А зимой она работает?")
    assert not only(events, "debug")
    assert "склад в Казани" in proxy_text(proxy, mark), "вторая реплика должна учитывать первую"

    # Новый диалог не видит прежние реплики.
    mark = len(proxy.requests)
    other = new_session(client)
    send(client, other, "Как найти потери в сети?")
    assert "Казани" not in proxy_text(proxy, mark)
    return session


def check_lead_policy(client, proxy):
    # Нет ответа в базе -> предложение специалиста.
    session = new_session(client)
    action = offers(send(client, session, "Какой сегодня курс доллара?"))
    assert action and action[0]["reason"] == "no_answer" and not action[0]["open"], action
    # Сразу после предложения оно не повторяется.
    assert not offers(send(client, session, "А курс доллара завтра?"))

    # Отказ от контактов: предложений нет, пока клиент сам не попросит.
    session = new_session(client)
    assert not offers(send(client, session, "Я не готов оставлять телефон. Какой курс доллара?"))
    assert not offers(send(client, session, "А всё-таки, какой курс доллара?"))
    for text in ("Расскажите про учёт", "А про солнечные станции?"):
        assert not offers(send(client, session, text))
    action = offers(send(client, session, "Ладно, свяжите меня с менеджером"))
    assert action and action[0]["reason"] == "request" and action[0]["open"]

    # Мало сведений: общие вопросы без подобранного продукта не ведут к предложению, сколько бы их ни было.
    session = new_session(client)
    shown = [bool(offers(send(client, session, text))) for text in (
        "Расскажите, чем вы занимаетесь", "Какие приборы подключаются?", "А для складов подходит?",
        "А для магазинов?",
    )]
    assert shown == [False, False, False, False], shown

    # Телефон в реплике: в модель не уходит, подставляется в форму.
    session = new_session(client)
    mark = len(proxy.requests)
    action = offers(send(client, session, f"Перезвоните мне, {TEST_PHONE}, почта test@example.ru"))
    assert action[0]["open"] and action[0]["prefill"] == {"phone": "+79001234567"}, action
    sent = proxy_text(proxy, mark)
    assert "123-45-67" not in sent and "test@example.ru" not in sent and "[телефон]" in sent
    return session


def check_lead(client, proxy, session, folder, name):
    url = f"/api/sessions/{session}/lead"
    bad = client.post(url, json={"full_name": TEST_NAME, "phone": "12-34", "company": "ООО Проверка"})
    assert bad.status_code == 422 and "phone" in bad.json()["errors"] and bad.json()["detail"]

    mark = len(proxy.requests)
    ok = client.post(url, json={"full_name": TEST_NAME, "phone": "8 (900) 123-45-67", "company": "ООО Проверка"})
    assert ok.status_code == 200, ok.text
    lead = ok.json()
    assert lead["phone"] == "+79001234567" and lead["summary"]["source"] == "model" and lead["summary"]["task"]
    sent = proxy_text(proxy, mark)
    assert "Тестов" not in sent and "9001234567" not in sent and "ООО Проверка" not in sent

    again = client.post(url, json={"full_name": TEST_NAME, "phone": TEST_PHONE, "company": "ООО Проверка 2"})
    assert again.json()["id"] == lead["id"], "повторная заявка обновляет прежнюю"

    lines = (Path(folder) / f"{name}.jsonl").read_text(encoding="utf-8").strip().split("\n")
    record = json.loads(lines[-1])
    assert len(lines) == 2 and record["company"] == "ООО Проверка 2" and "Задача:" in record["summary_text"]

    # После заявки предложение больше не показывается.
    assert not offers(send(client, session, "Какой сегодня курс доллара?"))


def check_qualification(client, proxy, folder, name):
    """Предприятие от вопроса до предложения заявки по квалификации; заявка с карточкой."""
    session = new_session(client)
    events = send(client, session, "Как снизить платёж через оптовый рынок?", debug=True)
    assert only(events, "debug")[0]["card"]["ask"]["key"] == "power"
    assert quick(events)[0]["field"] == "power" and not offers(events)

    # Быстрый ответ — обычная реплика клиента: поле заполняется, уточнение переходит дальше.
    events = send(client, session, "До 670 кВт", debug=True)
    view = only(events, "debug")[0]["card"]
    assert card_values(view)["power"] == "до 670 кВт" and view["ask"]["key"] == "price_category", view
    assert quick(events)[0]["options"] == ["Первая", "Вторая", "Третья–шестая", "Не знаю"]
    assert not offers(events), "одного параметра мало для квалификации"

    events = send(client, session, "У нас завод в Татарстане", debug=True)
    view = only(events, "debug")[0]["card"]
    assert view["qualified"] and view["known"] == 2 and view["total"] == 4, view
    assert offers(events)[0]["reason"] == "qualified" and not offers(events)[0]["open"]

    # «Не знаю» на заданный вопрос: о нём больше не спрашиваем.
    events = send(client, session, "Не знаю", debug=True)
    view = only(events, "debug")[0]["card"]
    assert view["ask"]["key"] == "consumption" and view["unknown"][0]["key"] == "price_category", view

    # Указание консультанту — в системной части промпта генерации.
    generation = [body for path, body in proxy.requests if path.endswith("/chat/completions") and body.get("stream")]
    assert "Уже известно о клиенте" in generation[-1]["messages"][0]["content"]

    mark = len(proxy.requests)
    lead = client.post(f"/api/sessions/{session}/lead",
                       json={"full_name": TEST_NAME, "phone": TEST_PHONE, "company": "ООО Проверка"}).json()
    assert "Известно из карточки клиента" in proxy_text(proxy, mark)
    record = json.loads((Path(folder) / f"{name}.jsonl").read_text(encoding="utf-8").strip().split("\n")[-1])
    assert record["id"] == lead["id"]
    values = card_values(record["card"])
    assert values["region"] == "Республика Татарстан" and values["power"] == "до 670 кВт"
    assert record["card"]["known"] == 2 and record["card"]["total"] == 4
    return session


def check_model_refinement(client):
    """Уточнение моделью после ответа дополняет карточку полем, которого правила не нашли."""
    session = new_session(client)
    events = send(client, session, "Хотим поставить панели на крышу", debug=True)
    assert "object" not in card_values(only(events, "debug")[0]["card"])
    events = send(client, session, "А в пасмурную погоду есть выработка?", debug=True)
    fields = {item["key"]: item for item in only(events, "debug")[0]["card"]["fields"]}
    assert fields["object"]["value"] == mock_proxy.MODEL_ONLY_OBJECT and fields["object"]["source"] == "model"
    assert fields["product"]["source"] == "rules"


def check_private(client, proxy):
    session = new_session(client)
    mark = len(proxy.requests)
    events = send(client, session, "Сколько стоит солнечная станция для моего частного дома?", debug=True)
    view = only(events, "debug")[0]["card"]
    assert view["private"] and card_values(view)["segment"] == "Частное лицо" and view["ask"] is None
    assert not offers(events) and not quick(events), "частному лицу заявку сами не предлагаем"
    assert "ориентировано на бизнес" in proxy_text(proxy, mark)
    assert not offers(send(client, session, "Какой сегодня курс доллара?"))
    action = offers(send(client, session, "Всё равно свяжите меня с менеджером"))
    assert action and action[0]["reason"] == "request" and action[0]["open"]


def check_gaps(client):
    session = new_session(client)
    send(client, session, f"Какой сегодня курс доллара? Мой номер {TEST_PHONE}")
    # Отдельная сессия: заглушка отвечает «нет в материалах», пока в диалоге есть вопрос о курсе.
    answered = new_session(client)
    send(client, answered, "Расскажите про солнечные станции")
    items = client.get("/api/admin/gaps", headers=ADMIN).json()["items"]
    assert not [item for item in items if item["session_id"] == answered], "обычный ответ в журнал не попадает"
    mine = [item for item in items if item["session_id"] == session]
    assert len(mine) == 1, mine
    gap = mine[0]
    assert gap["reason"] == "not_in_kb" and gap["reason_label"] == "нет в базе" and gap["found"] >= 0
    assert "[телефон]" in gap["question"] and "123-45-67" not in gap["question"]
    assert [item["id"] for item in items] == sorted((item["id"] for item in items), reverse=True)

    response = client.get("/api/admin/gaps.csv", headers=ADMIN)
    assert response.status_code == 200 and response.headers["content-type"].startswith("text/csv")
    assert response.content.startswith(b"\xef\xbb\xbf") and "attachment" in response.headers["content-disposition"]
    lines = response.content.decode("utf-8-sig").splitlines()
    assert lines[0] == "Дата;Вопрос;Переформулировка;Причина;Найдено фрагментов;Сессия"
    assert any("курс доллара" in line and "нет в базе" in line for line in lines[1:])


def check_leads_csv(client):
    response = client.get("/api/admin/leads.csv", headers=ADMIN)
    assert response.status_code == 200 and response.content.startswith(b"\xef\xbb\xbf")
    lines = response.content.decode("utf-8-sig").splitlines()
    header = lines[0].split(";")
    assert header[:6] == ["Номер", "Дата", "ФИО", "Телефон", "Компания", "Полнота квалификации"]
    assert "Регион" in header and "Присоединённая мощность" in header
    assert any(TEST_NAME in line and "2 из 4" in line and "Республика Татарстан" in line for line in lines[1:])


P1_SCHEMA = """
CREATE TABLE sessions (id VARCHAR(32) PRIMARY KEY, created_at VARCHAR(32), updated_at VARCHAR(32),
    lead_declined BOOLEAN, last_offer_turn INTEGER);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id VARCHAR(32) REFERENCES sessions(id),
    role VARCHAR(16), text TEXT, created_at VARCHAR(32));
CREATE TABLE traces (message_id INTEGER PRIMARY KEY REFERENCES messages(id), data TEXT);
CREATE TABLE leads (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id VARCHAR(32) UNIQUE REFERENCES sessions(id),
    created_at VARCHAR(32), updated_at VARCHAR(32), full_name VARCHAR(200), phone VARCHAR(20), company VARCHAR(200),
    summary TEXT);
INSERT INTO sessions VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '2026-11-10T10:00:00+00:00',
    '2026-11-10T10:00:00+00:00', 0, 0);
INSERT INTO messages (session_id, role, text, created_at) VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'user',
    'Вопрос из базы P1', '2026-11-10T10:00:00+00:00');
INSERT INTO leads (session_id, created_at, updated_at, full_name, phone, company, summary) VALUES
    ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '2026-11-10T10:00:00+00:00', '2026-11-10T10:00:00+00:00',
     'Тестов Тест', '+79001234567', 'ООО Проверка', '{"task": "задача"}');
"""


def check_migration(folder, proxy):
    """База P1 без новых столбцов открывается, старые данные видны, новые сессии работают."""
    path = Path(folder) / "p1.db"
    with sqlite3.connect(path) as connection:
        connection.executescript(P1_SCHEMA)
    app, _ = make_app(folder, "p1", proxy.url)
    with TestClient(app) as client:
        old = "a" * 32
        detail = client.get(f"/api/admin/sessions/{old}", headers=ADMIN).json()
        assert detail["messages"][0]["text"] == "Вопрос из базы P1" and detail["card"]["fields"] == []
        assert detail["lead"]["full_name"] == "Тестов Тест" and detail["lead"]["card"]["fields"] == []
        assert client.get("/api/admin/leads.csv", headers=ADMIN).status_code == 200
        events = send(client, old, "Склад в Казани, 500 кВт", debug=True)
        assert card_values(only(events, "debug")[0]["card"])["region"] == "Республика Татарстан"
    with sqlite3.connect(path) as connection:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(sessions)")}
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"card", "qualified_offered"} <= columns and "knowledge_gaps" in tables
    Storage(path)  # повторный запуск на уже обновлённой базе не падает


def check_history(client, plain_session, lead_session):

    listing = client.get("/api/admin/sessions", headers=ADMIN).json()
    by_id = {item["id"]: item for item in listing["items"]}
    assert listing["total"] == len(listing["items"]) >= 2
    assert by_id[plain_session]["has_lead"] is False and by_id[plain_session]["message_count"] == 4
    assert by_id[plain_session]["first_message"].startswith("Хочу поставить")
    assert by_id[lead_session]["has_lead"] is True

    detail = client.get(f"/api/admin/sessions/{plain_session}", headers=ADMIN).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    assert detail["messages"][0]["trace"] is None and detail["messages"][1]["trace"]["sources"]
    if "judge" in detail["messages"][1]["trace"]:  # сессия из check_dialogue: первый ответ оценён судьёй
        assert detail["judge_summary"]["judged"] == 1 and detail["messages"][1]["trace"]["sources"]
    assert detail["lead"] is None
    assert card_values(detail["card"])["region"] == "Республика Татарстан"
    assert "card" in by_id[plain_session] and by_id[plain_session]["card"]["total"] == 4

    detail = client.get(f"/api/admin/sessions/{lead_session}", headers=ADMIN).json()
    assert detail["lead"]["full_name"] == TEST_NAME and TEST_PHONE in detail["messages"][0]["text"]
    found = client.get("/api/admin/leads", headers=ADMIN).json()["items"]
    assert len(found) == 1 and found[0]["session_id"] == lead_session
    assert client.get("/api/admin/sessions/" + "0" * 32, headers=ADMIN).status_code == 404


PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c63f8cfc0f01f0005000201a5d3f3a30000000049454e44ae426082"
)


def upload(client, session, name, data):
    return client.post(f"/api/sessions/{session}/attachments", files={"file": (name, data, "application/octet-stream")})


def check_attachment_units():
    from backend import attachments as files

    assert files.clean_name("../../etc/pass<wd>.TXT") == "pass wd.TXT"
    assert files.clean_name("") == "файл"
    assert files.check("фото.jpeg", b"\xff\xd8\xff\xe0rest").kind == files.IMAGE
    for name, data in (("счёт.pdf", b"MZ\x90\x00"), ("x.txt", b"MZ\x90\x00"), ("x.txt", b"<script>alert(1)</script>"),
                       ("x.png", b"%PDF-1.4"), ("x.exe", b"MZ"), ("x.txt", b"")):
        try:
            files.check(name, data)
        except files.AttachmentError as exc:
            assert exc.status in (400, 415), (name, exc.status)
            continue
        raise AssertionError(name)
    try:
        files.check("big.txt", b"a" * (files.MAX_FILE_BYTES + 1))
    except files.AttachmentError as exc:
        assert exc.status == 413
    else:
        raise AssertionError("большой файл принят")
    note = files.guidance([("показания.csv", "csv", files.DOCUMENT, "дата;кВт·ч\nмарт;1200\nзвонить 8 900 123-45-67".encode())],
                          vision=True)
    assert "1200" in note and "[телефон]" in note and "123-45-67" not in note and "не материалы базы" in note
    assert "недоступно" in files.guidance([("a.png", "png", files.IMAGE, PNG_1PX)], vision=False)


def check_attachments(client, proxy):
    session = new_session(client)
    image = upload(client, session, "щиток.png", PNG_1PX)
    assert image.status_code == 200, image.text
    image = image.json()
    assert image["kind"] == "image" and image["mime"] == "image/png" and image["size"] == len(PNG_1PX)
    readings = upload(client, session, "показания.csv", "месяц;кВт·ч\nмарт;4321\n".encode()).json()
    assert readings["kind"] == "document"

    fake = upload(client, session, "счёт.pdf", b"MZ\x90\x00 not a pdf")
    assert fake.status_code == 415 and isinstance(fake.json()["detail"], str)
    assert upload(client, session, "big.txt", b"a" * (5 * 1024 * 1024 + 1)).status_code == 413

    # Реплика с картинкой и файлом: модель получает image_url и текст файла как данные клиента.
    mark = len(proxy.requests)
    events = send_with(client, session, "Что скажете по моему щитку и показаниям?", [image["id"], readings["id"]])
    assert only(events, "done")[0]["text"]
    chats = [body for path, body in proxy.requests[mark:] if path.endswith("/chat/completions") and body.get("stream")]
    parts = chats[0]["messages"][-1]["content"] if chats else []
    assert isinstance(parts, list) and any(p.get("type") == "image_url" and p["image_url"]["url"].startswith(
        "data:image/png;base64,") for p in parts), "изображение должно уйти модели"
    assert "4321" in chats[0]["messages"][0]["content"] and "«показания.csv»" in chats[0]["messages"][0]["content"]

    # Повторно привязать уже отправленный файл нельзя; реплика только с файлом допустима.
    again = client.post(f"/api/sessions/{session}/messages", json={"text": "ещё", "attachment_ids": [image["id"]]})
    assert again.status_code == 404
    only_file = upload(client, session, "заметка.txt", "Счёт за март вырос вдвое".encode()).json()
    assert only(send_with(client, session, "", [only_file["id"]]), "done")[0]["text"]
    too_many = client.post(f"/api/sessions/{session}/messages", json={"text": "x", "attachment_ids": ["a" * 32] * 4})
    assert too_many.status_code == 422

    # Выдача: своя сессия — содержимое, чужая — «не найдено».
    got = client.get(f"/api/sessions/{session}/attachments/{image['id']}")
    assert got.status_code == 200 and got.content == PNG_1PX and got.headers["content-type"] == "image/png"
    assert got.headers["content-disposition"].startswith("inline")
    doc = client.get(f"/api/sessions/{session}/attachments/{readings['id']}")
    assert doc.headers["content-disposition"].startswith("attachment") and "sandbox" in doc.headers["content-security-policy"]
    other = new_session(client)
    assert client.get(f"/api/sessions/{other}/attachments/{image['id']}").status_code == 404
    assert client.post(f"/api/sessions/{other}/messages",
                       json={"text": "чужой", "attachment_ids": [readings["id"]]}).status_code == 404

    # Менеджер видит вложения в репликах сессии.
    detail = client.get(f"/api/admin/sessions/{session}", headers=ADMIN).json()
    first = detail["messages"][0]
    assert [a["name"] for a in first["attachments"]] == ["щиток.png", "показания.csv"], first
    assert len(detail["attachments"]) == 3 and detail["messages"][1]["attachments"] == []


def send_with(client, session, text, ids):
    response = client.post(f"/api/sessions/{session}/messages", json={"text": text, "attachment_ids": ids})
    assert response.status_code == 200, (response.status_code, response.text)
    events = []
    for block in response.text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n"))
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def check_rejections(client, folder, proxy):
    assert client.post("/api/sessions/" + "0" * 32 + "/messages", json={"text": "вопрос"}).status_code == 404
    session = new_session(client)
    for text in ("", "   ", "я" * 2001):
        response = client.post(f"/api/sessions/{session}/messages", json={"text": text})
        assert response.status_code == 422 and isinstance(response.json()["detail"], str)
    assert client.post(f"/api/sessions/{session}/messages", json={"text": 5}).status_code == 422
    assert client.get("/health").json()["status"] == READY
    assert client.get("/").status_code == 404  # интерфейс не собран — понятное сообщение, не ошибка сервера
    assert client.get("/health").headers["x-content-type-options"] == "nosniff"

    app, _ = make_app(folder, "limited", proxy.url, rate=2)
    with TestClient(app) as limited:
        session = new_session(limited)
        codes = [
            limited.post(f"/api/sessions/{session}/messages", json={"text": "вопрос"}).status_code for _ in range(3)
        ]
        assert codes == [200, 200, 429], codes


def check_degradation(folder):
    # Модель не настроена: ответ-заглушка, предложение специалиста, резюме по правилам.
    app, engine = make_app(folder, "no-model", "", key="")
    with TestClient(app) as client:
        health = client.get("/health").json()
        assert health["status"] == READY and not health["model_configured"] and not health["dense"]
        assert health["chunks"] > 100
        session = new_session(client)
        events = send(client, session, "Подойдёт ли нам солнечная станция?", debug=True)
        assert only(events, "done")[0]["text"] == FALLBACK_ANSWER
        debug = only(events, "debug")[0]
        assert debug["fallback"] and debug["sources"], "лексический поиск работает и без модели"
        assert card_values(debug["card"])["product"] == "Солнечная станция", "карточка по правилам и без модели"
        assert offers(events)[0]["reason"] == "no_answer"
        lead = client.post(
            f"/api/sessions/{session}/lead",
            json={"full_name": TEST_NAME, "phone": TEST_PHONE, "company": "ООО Проверка"},
        ).json()
        assert lead["summary"]["source"] == "rules" and "солнечная" in lead["summary"]["task"]
        assert lead["summary"]["products"][0]["name"] == "Солнечная станция"
        assert lead["summary"]["open_questions"]

    # Нет базы знаний: сервис запущен, реплики получают понятный отказ.
    app, engine = make_app(folder, "no-kb", "", key="", data_dir=str(Path(folder) / "missing"))
    with TestClient(app) as client:
        health = client.get("/health").json()
        assert health["status"] == NO_KNOWLEDGE_BASE and "knowledge-base.zip" in health["detail"]
        response = client.post(f"/api/sessions/{new_session(client)}/messages", json={"text": "вопрос"})
        assert response.status_code == 503 and "knowledge-base.zip" in response.json()["detail"]


def check_stand_login(folder):
    # Вход на стенд: без cookie API закрыт, страницы ведут на /login, после входа всё доступно.
    from backend.auth import apr1

    auth_file = Path(folder) / "stand.htpasswd"
    lines = ["expert:" + apr1("Секрет-123", "Salt1234"), "эксперт:" + apr1("Секрет-123", "Salt5678")]
    auth_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    app, _ = make_app(folder, "stand", "", key="", stand_auth_file=str(auth_file))
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
        assert client.get("/api/auth/me").json() == {"enabled": True, "login": None}
        # Виджет демо-сайта открыт без входа (/api/sessions), кабинет и прочее API — за входом.
        assert client.post("/api/sessions").status_code == 200
        assert client.get("/api/admin/leads").json() == {"detail": "Нужен вход на стенд"}
        page = client.get("/history?tab=leads", follow_redirects=False)
        assert page.status_code == 303 and page.headers["location"] == "/login?next=%2Fhistory%3Ftab%3Dleads"
        assert client.get("/login").status_code != 303
        wrong = client.post("/api/auth/login", json={"login": "expert", "password": "не тот"})
        assert wrong.status_code == 401 and "stand_session" not in wrong.cookies
        assert client.post("/api/auth/login", json={"login": "кто-то", "password": "Секрет-123"}).status_code == 401
        good = client.post("/api/auth/login", json={"login": "expert", "password": "Секрет-123"})
        assert good.status_code == 200 and "httponly" in good.headers["set-cookie"].lower()
        assert client.get("/api/auth/me").json() == {"enabled": True, "login": "expert"}
        assert client.get("/api/admin/leads").status_code == 200  # после входа кабинет открыт без токена
        client.cookies.set("stand_session", "ZXhwZXJ0|9999999999|forged")
        assert client.get("/api/admin/leads").json() == {"detail": "Нужен вход на стенд"}
        client.cookies.clear()  # вручную заданная cookie живёт в другом домене банки cookie
        cyrillic = client.post("/api/auth/login", json={"login": "эксперт", "password": "Секрет-123"})
        assert cyrillic.status_code == 200, (cyrillic.status_code, cyrillic.text)
        assert client.get("/api/auth/me").json()["login"] == "эксперт", (client.cookies, cyrillic.headers)


def main():
    check_units()
    check_card_units()
    check_replace()
    check_page_block_units()
    check_attachment_units()
    check_fix_list_units()
    proxy = mock_proxy.start()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        check_stand_login(folder)
        app, engine = make_app(folder, "main", proxy.url)
        assert engine.status == READY and engine.health()["dense"], engine.health()
        with TestClient(app) as client:
            plain_session = check_dialogue(client, proxy)
            lead_session = check_lead_policy(client, proxy)
            check_lead(client, proxy, lead_session, folder, "main")
            check_qualification(client, proxy, folder, "main")
            check_model_refinement(client)
            check_page_blocks(client, proxy)
            check_private(client, proxy)
            check_gaps(client)
            check_leads_csv(client)
            check_attachments(client, proxy)
        check_migration(folder, proxy)
        # История проверяется на отдельной базе, чтобы числа сессий были предсказуемы.
        app, _ = make_app(folder, "history", proxy.url)
        with TestClient(app) as client:
            plain_session = check_dialogue(client, proxy)
            lead_session = new_session(client)
            send(client, lead_session, f"Перезвоните мне, {TEST_PHONE}")
            client.post(
                f"/api/sessions/{lead_session}/lead",
                json={"full_name": TEST_NAME, "phone": TEST_PHONE, "company": "ООО Проверка"},
            )
            check_history(client, plain_session, lead_session)
            check_voice(client, proxy)
            check_dialogue_report_and_export(client)
            check_rejections(client, folder, proxy)
        check_degradation(folder)
        check_eval_reports(folder)
    proxy.shutdown()
    print("Все проверки сервиса пройдены")


if __name__ == "__main__":
    main()
