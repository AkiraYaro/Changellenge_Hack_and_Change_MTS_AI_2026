"""Правила предложения заявки. Детерминированные: поведение предсказуемо и проверяется без модели.

Момент предложения решает карточка клиента, а не число ходов.
"""

import re
from dataclasses import dataclass

from . import card as client_card

# Пауза между предложениями: столько реплик клиента после показанного предложения оно не повторяется.
OFFER_COOLDOWN_TURNS = 3

_FLAGS = re.IGNORECASE | re.DOTALL

_REQUEST = re.compile(
    r"(свяж\w+|соедин\w+|переключ\w+|позов\w+).{0,30}(менеджер|специалист|оператор|человек|сотрудник)"
    r"|перезвон|позвоните мне|наберите мне"
    r"|(остав\w+|оформ\w+|отправ\w+|подать|хочу|нужн\w+).{0,15}заявк"
    r"|(нуж\w+|можно|хочу|хотим|хотел\w* бы).{0,25}(менеджер|консультаци\w+ специалист|коммерческ\w+ предложени)"
    r"|как (с вами|с менеджером) связаться"
    r"|(запиш\w+|вот|мой).{0,15}(номер|телефон)",
    _FLAGS,
)
_DECLINE = re.compile(
    r"не (готов\w*|хочу|хотим|буду|будем|планирую|стану).{0,30}(оставлять|давать|называть|указывать|телефон|номер|контакт|заявк)"
    r"|без (телефона|звонк\w+|контактов|заявк\w+)"
    r"|не (надо|нужно|стоит) (мне |нам )?звонить|не звоните"
    r"|(телефон|номер|контакт\w*) (пока |сейчас )?не (дам|оставлю|скажу)",
    _FLAGS,
)
_NO_ANSWER = re.compile(
    r"в (моих|наших) материалах.{0,60}(нет|не указан|не приведен|отсутств)"
    r"|нет (такой |этой |точной )?информации"
    r"|не могу (дать|назвать|подсказать|ответить|сообщить)"
    r"|вне (моей|нашей) компетенции"
    r"|(связаться|обратиться|уточнить).{0,20}специалист",
    _FLAGS,
)
_PRICING = re.compile(
    r"сколько.{0,25}(стои|стоит|обойд|будет|выйдет|заплат|сэконом)"
    r"|стоимост|цен(а|у|ы|е|ой)(?![а-яё])|во сколько"
    r"|расч[её]т|рассчита|посчита|окуп\w*|смет[аыуе]|бюджет",
    _FLAGS,
)


@dataclass
class LeadState:
    declined: bool = False
    last_offer_turn: int = 0  # номер реплики клиента, на которой предложение показано; 0 — ещё не показывали
    has_lead: bool = False
    qualified_offered: bool = False  # предложение по квалификации показывается один раз


def wants_manager(text):
    return bool(_REQUEST.search(text or ""))


def declines_contact(text):
    return bool(_DECLINE.search(text or ""))


def no_answer(answer, fallback):
    """Ответ — заглушка или сообщает, что в материалах ответа нет."""
    return bool(fallback or _NO_ANSWER.search(answer or ""))


def asks_pricing(text):
    return bool(_PRICING.search(text or ""))


def decide(state, user_text, answer, fallback, phone, turn, card=None):
    """Действие для интерфейса или None; меняет state.

    turn — порядковый номер реплики клиента в сессии, начиная с 1; card — состояние карточки клиента.
    """
    card = card or client_card.empty()
    if declines_contact(user_text) and not phone:
        state.declined = True
        return None
    if phone or wants_manager(user_text):
        state.declined = False
        state.last_offer_turn = turn
        return _offer("request", True, phone)
    if client_card.is_private(card):
        return None  # частному лицу заявку сами не предлагаем
    if state.has_lead or state.declined:
        return None
    if state.last_offer_turn and turn - state.last_offer_turn < OFFER_COOLDOWN_TURNS:
        return None
    if no_answer(answer, fallback):
        state.last_offer_turn = turn
        return _offer("no_answer", False, None)
    if asks_pricing(user_text):
        state.last_offer_turn = turn
        return _offer("pricing", False, None)
    if not state.qualified_offered and client_card.is_qualified(card):
        state.last_offer_turn = turn
        state.qualified_offered = True
        return _offer("qualified", False, None)
    return None


def _offer(reason, opened, phone):
    return {"type": "lead_offer", "reason": reason, "open": opened, "prefill": {"phone": phone} if phone else {}}
