"""Заявка: проверка контактов, резюме диалога для менеджера, передача во внешние приёмники."""

import json
import re
import sys
import time

import httpx

from . import card as client_card
from . import privacy
from .storage import ASSISTANT, USER

SUMMARY_SECONDS = 25
SUMMARY_TURNS = 30

SECTION_TITLES = (
    ("client", "Клиент и объект"),
    ("task", "Задача"),
    ("parameters", "Известные параметры"),
    ("products", "Подходящие продукты"),
    ("explained", "Что уже объяснено"),
    ("open_questions", "Открытые вопросы"),
    ("next_step", "Следующий шаг"),
)

SUMMARY_SYSTEM = """Ты готовишь для менеджера МТС EnergyTool резюме диалога клиента с консультантом на сайте.
Пиши только то, что есть в диалоге; ничего не додумывай. Если сведений нет — пустая строка или пустой список.
Контактные данные в резюме не включай. Формулировки короткие, деловые, на русском языке.

Верни только JSON без пояснений:
{"client": "кто клиент и какой у него объект (сегмент, тип объекта, регион — если названы)",
 "task": "какую задачу клиент хочет решить, одним-двумя предложениями",
 "parameters": ["известные параметры объекта: мощность, число приборов, ценовая категория, способ сбора показаний и т. п."],
 "products": [{"name": "продукт или решение EnergyTool, которое обсуждалось и подходит", "reason": "почему подходит этому клиенту"}],
 "explained": ["что консультант уже объяснил клиенту"],
 "open_questions": ["вопросы клиента без ответа и параметры, которые осталось уточнить"],
 "next_step": "что менеджеру сделать первым"}"""

_JSON_OBJECT = re.compile(r"\{.*\}", re.DOTALL)
_LETTERS = re.compile(r"[A-Za-zА-Яа-яЁё]")


def log(message):
    print(message, file=sys.stderr, flush=True)


def validate(full_name, phone, company):
    """Очищенные поля заявки и словарь ошибок по полям."""
    errors = {}
    full_name = " ".join((full_name or "").split())
    company = " ".join((company or "").split())
    if len(_LETTERS.findall(full_name)) < 2:
        errors["full_name"] = "Укажите, как к вам обращаться"
    elif len(full_name) > 120:
        errors["full_name"] = "Слишком длинное значение: до 120 символов"
    if len(company) < 2:
        errors["company"] = "Укажите название компании или организации"
    elif len(company) > 200:
        errors["company"] = "Слишком длинное значение: до 200 символов"
    try:
        phone = privacy.normalize_phone(phone)
    except ValueError as exc:
        errors["phone"] = str(exc)
    return {"full_name": full_name, "phone": phone, "company": company}, errors


# --- резюме ---

def _transcript(messages):
    names = {USER: "Клиент", ASSISTANT: "Консультант"}
    return "\n".join(f"{names[m['role']]}: {privacy.mask(m['text'])}" for m in messages[-SUMMARY_TURNS:])


def _text(value, limit=600):
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def _items(value, limit=8):
    if not isinstance(value, list):
        return []
    return [text for text in (_text(item, 300) for item in value) if text][:limit]


def _normalized(data, source):
    products = []
    for item in data.get("products") if isinstance(data.get("products"), list) else []:
        if isinstance(item, dict) and _text(item.get("name"), 200):
            products.append({"name": _text(item.get("name"), 200), "reason": _text(item.get("reason"), 400)})
        elif isinstance(item, str) and _text(item, 200):
            products.append({"name": _text(item, 200), "reason": ""})
    return {
        "client": _text(data.get("client")),
        "task": _text(data.get("task")),
        "parameters": _items(data.get("parameters")),
        "products": products[:6],
        "explained": _items(data.get("explained")),
        "open_questions": _items(data.get("open_questions")),
        "next_step": _text(data.get("next_step")),
        "source": source,
    }


CLIENT_FIELDS = ("segment", "object", "region")
PARAMETER_FIELDS = ("power", "price_category", "consumption", "meters")


def _card_part(card, fields):
    values = (card or {}).get("values", {})
    return [(field, client_card.display(field, values[field])) for field in fields if values.get(field)]


def rule_summary(messages, card=None):
    """Резюме без модели: карточка, реплики клиента и темы материалов, которые использовал консультант."""
    asked = [privacy.mask(m["text"]) for m in messages if m["role"] == USER]
    values = (card or {}).get("values", {})
    topics = []
    for message in messages:
        for source in (message.get("trace") or {}).get("sources", [])[:3]:
            topic = source.get("section", "").split(" > ")[0]
            if topic and topic not in topics:
                topics.append(topic)
    unanswered = [
        privacy.mask(messages[i - 1]["text"])
        for i, message in enumerate(messages)
        if i and message["role"] == ASSISTANT and (message.get("trace") or {}).get("fallback")
        and messages[i - 1]["role"] == USER
    ]
    products = []
    if values.get("product"):
        products.append({"name": client_card.display("product", values["product"]), "reason": "подобран по диалогу"})
    products += [{"name": topic, "reason": "тема затрагивалась в ответах консультанта"} for topic in topics[:4]]
    task = client_card.display("task", values["task"]) if values.get("task") else ""
    return _normalized(
        {
            "client": ", ".join(value for _, value in _card_part(card, CLIENT_FIELDS)),
            "task": "; ".join(part for part in (task, " ".join(asked[:2])) if part),
            "parameters": [f"{client_card.LABELS[field]}: {value}" for field, value in _card_part(card, PARAMETER_FIELDS)],
            "products": products,
            "explained": [],
            "open_questions": unanswered or asked[-1:],
            "next_step": "Связаться с клиентом, уточнить параметры объекта и задачу.",
        },
        "rules",
    )


def build_summary(client, messages, card=None):
    """Структурированное резюме по обезличенному диалогу и карточке; при сбое модели — резюме по правилам."""
    if not any(m["role"] == USER for m in messages):
        return rule_summary(messages, card)
    known = client_card.known_lines(card) if card else []
    prompt = "Диалог:\n" + _transcript(messages)
    if known:
        prompt += "\n\nИзвестно из карточки клиента (собрано по этому диалогу):\n" + "\n".join(known)
    try:
        raw = client.chat(
            [
                {"role": "system", "content": SUMMARY_SYSTEM},
                {"role": "user", "content": prompt},
            ],
            max_tokens=900,
            temperature=0.0,
            deadline=time.monotonic() + SUMMARY_SECONDS,
        )
        match = _JSON_OBJECT.search(raw)
        summary = _normalized(json.loads(match.group(0)), "model")
        if summary["task"] or summary["client"]:
            return summary
    except Exception as exc:
        log(f"Резюме по модели не получено ({type(exc).__name__}); резюме по правилам")
    return rule_summary(messages, card)


def summary_text(summary):
    """Резюме простым текстом для приёмников заявок."""
    lines = []
    for key, title in SECTION_TITLES:
        value = summary.get(key)
        if not value:
            continue
        if key == "products":
            value = "; ".join(f"{p['name']} — {p['reason']}" if p["reason"] else p["name"] for p in value)
        elif isinstance(value, list):
            value = "; ".join(value)
        lines.append(f"{title}: {value}")
    return "\n".join(lines)


# --- приёмники ---

class LeadSink:
    """Точка расширения: куда передаётся готовая заявка (CRM, почта, очередь)."""
    name = "sink"

    def send(self, lead):
        raise NotImplementedError


class FileSink(LeadSink):
    name = "file"

    def __init__(self, path):
        self.path = path

    def send(self, lead):
        from pathlib import Path
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with open(self.path, "a", encoding="utf-8") as file:
            file.write(json.dumps(lead, ensure_ascii=False) + "\n")


class WebhookSink(LeadSink):
    name = "webhook"

    def __init__(self, url):
        self.url = url

    def send(self, lead):
        httpx.post(self.url, json=lead, timeout=5.0).raise_for_status()


def configured_sinks(config):
    sinks = []
    if config.lead_file:
        sinks.append(FileSink(config.lead_file))
    if config.lead_webhook_url:
        sinks.append(WebhookSink(config.lead_webhook_url))
    return sinks


def deliver(sinks, lead):
    """Передаёт заявку во все приёмники; сбой приёмника не теряет заявку — она уже в базе."""
    payload = {**lead, "summary_text": summary_text(lead["summary"])}
    for sink in sinks:
        try:
            sink.send(payload)
        except Exception as exc:
            log(f"Заявка {lead['id']}: приёмник «{sink.name}» недоступен ({type(exc).__name__})")
