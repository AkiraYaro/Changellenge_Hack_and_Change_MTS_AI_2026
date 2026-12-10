"""Страницы демо-сайта для действий консультанта: переход по названию и фраза-источник ответа.

Тексты — из `frontend/src/site/data/pages.json` (открытые страницы energytool.mts.ru), тот же файл выводит витрина.
Модель не нужна: страница ищется по словам названия, фраза — по совпадению основ слов с ответом.
"""

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from .config import ROOT

PAGES_PATH = ROOT / "frontend" / "src" / "site" / "data" / "pages.json"

MIN_SENTENCE = 40
MAX_SENTENCE = 320
MAX_HEADING = 160
MIN_SHARED = 4
MIN_COVERAGE = 0.5
CURRENT_PAGE_BONUS = 1.25
REPEATED_ON = 3

_WORD = re.compile(r"[a-zа-яё0-9]+", re.IGNORECASE)
_SENTENCE_END = re.compile(r"(?<=[.!?…])\s+|\n+")
# Слова, по которым ответ не отличить от любого другого текста.
_STOP = {
    "который", "которая", "которые", "которых", "также", "более", "может", "можно", "если", "чтобы", "этого", "этом",
    "этой", "такие", "такой", "свой", "своих", "всех", "есть", "нужно", "будет", "было", "были", "только", "очень",
    "через", "после", "между", "каждый", "других", "этот", "эти", "того", "тоже", "либо", "даже", "здесь", "когда",
    "потому", "поэтому", "energytool", "компании", "вашей", "ваших", "вам", "нашей", "наши", "сайте", "помощью",
    "например", "всего", "любой", "время", "пока", "сразу", "лишь", "хотя", "чего", "чем", "при", "для",
    "про", "как", "что", "это", "или", "все", "вас", "нас", "без", "где", "мне", "его", "над", "под", "так", "уже",
}
_KEEP_UPPER = {"АСКУЭ", "ОРЭМ", "МТС", "ЖКХ", "СНТ", "ИИ", "ПУ", "УСПД", "АИИС", "КУЭ", "GSM", "NB-IOT", "IOT", "LTE", "ENERGYTOOL"}
# Ключевые слова разделов: страница раздела узнаётся и по ним, а не только по заголовку.
SECTION_WORDS = {
    "askue": "аскуэ облачная платформа учета",
    "orem": "орэм оптовый рынок электроэнергии",
    "solar-panels": "солнечные панели электростанция",
    "vodokanal": "водоканал вода цифровой",
    "termokontur": "термоконтур тепло",
    "metering-devices": "распознавание показаний приборов",
    "commercial_losses": "коммерческие потери",
    "mining": "майнинговые фермы майнинг",
    "condition-promotion": "условия акции акция",
}


def stems(text, size=6, shortest=4):
    """Основы слов не короче shortest букв: первые size букв, без стоп-слов."""
    result = set()
    for word in _WORD.findall(text or ""):
        word = word.lower().replace("ё", "е")
        if len(word) >= shortest and word not in _STOP:
            result.add(word[:size])
    return result


@dataclass(frozen=True)
class SitePage:
    path: str  # адрес витрины: /site/askue/price
    title: str
    section: str
    title_stems: frozenset  # короткие основы (4 буквы): «ценами» и «цена» совпадают
    sentences: tuple  # ((дословная фраза, основы), ...)
    headings: tuple = ()  # заголовки разделов (h2/h3) в том виде, как их выводит витрина


def _display(text):
    """Заголовок как headingText на витрине: набранный заглавными — в обычный регистр, аббревиатуры остаются."""
    text = " ".join((text or "").split())
    letters = re.sub(r"[^A-Za-zА-Яа-яЁё]", "", text)
    if len(letters) >= 6 and text == text.upper():
        # Как headingText на витрине: обычный регистр, аббревиатуры остаются заглавными.
        text = " ".join(word if word.strip(",.:;«»()") in _KEEP_UPPER else word.lower() for word in text.split())
        text = text[:1].upper() + text[1:]
    return text


def _title(page):
    h1 = next((b.get("text", "") for b in page.get("blocks", []) if b.get("t") == "h1"), "")
    text = " ".join((h1 or page.get("title", "")).split()) or page.get("title", "")
    return _display(text.split(" | ")[0].strip())[:120]


def _headings(page):
    found = []
    for block in page.get("blocks", []):
        if block.get("t") in ("h2", "h3"):
            text = _display(block.get("text"))
            if 3 <= len(text) <= MAX_HEADING and text not in found:
                found.append(text)
    return tuple(found)


def _sentences(page):
    found = {}
    for block in page.get("blocks", []):
        if block.get("t") not in ("p", "text", "li", "td"):
            continue
        for piece in _SENTENCE_END.split(block.get("text") or ""):
            quote = " ".join(piece.split())
            if MIN_SENTENCE <= len(quote) <= MAX_SENTENCE and quote not in found:
                found[quote] = frozenset(stems(quote))
    return tuple((quote, words) for quote, words in found.items() if len(words) >= MIN_SHARED)


@lru_cache(maxsize=1)
def pages(path=PAGES_PATH):
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = []
    result = [
        SitePage("/site", "Главная страница", "", frozenset(stems("главная страница energytool", 4)), ()),
        SitePage("/site/shop", "Магазин оборудования", "shop", frozenset(stems("магазин каталог оборудование", 4)), ()),
    ]
    for page in raw:
        real = (page.get("path") or "").rstrip("/")
        if not real or real == "/shop":
            continue
        section = real.strip("/").split("/")[0]
        title = _title(page)
        # Заголовок страницы и её title: «Стоимость внедрения АСКУЭ» и «АСКУЭ: цена от 60 рублей…».
        words = stems(title + " " + page.get("title", "").split(" | ")[0], 4, 3)
        if real.count("/") == 1:  # страница раздела
            words |= stems(SECTION_WORDS.get(section, ""), 4, 3)
        result.append(SitePage("/site" + real, title, section, frozenset(words), _sentences(page), _headings(page)))
    # Фразы, которые повторяются на многих страницах (подвал, «свяжитесь с нами»), источником не считаются.
    seen = {}
    for page in result:
        for quote, _ in page.sentences:
            seen[quote] = seen.get(quote, 0) + 1
    return tuple(
        SitePage(page.path, page.title, page.section, page.title_stems,
                 tuple(item for item in page.sentences if seen[item[0]] < REPEATED_ON), page.headings)
        for page in result
    )


def by_path(path):
    clean = (path or "").rstrip("/") or path
    return next((page for page in pages() if page.path == clean), None)


# Слова самой просьбы о переходе: в названии страницы их не ищем.
_REQUEST_WORDS = re.compile(
    r"(?<![а-яё])(откр\w*|перей\w*|перех\w*|страниц\w*|раздел\w*|стать\w*|покаж\w*|показ\w*|отвед\w*|вед\w*"
    r"|сайт\w*|почита\w*|прочита\w*|найти|найд\w*|можно|посмотр\w*|хочу|пожалуйста)(?![а-яё])",
    re.IGNORECASE,
)


def find_page(text):
    """Страница, названная в тексте: больше всего общих основ с заголовком; при равенстве — короче адрес."""
    asked = stems(_REQUEST_WORDS.sub(" ", text or ""), 4, 3)
    if re.search(r"магазин|каталог", text or "", re.IGNORECASE):
        return by_path("/site/shop")
    if re.search(r"главн\w*\s+(страниц|сайт)|на\s+главную", text or "", re.IGNORECASE):
        return by_path("/site")
    best, best_score = None, 0
    for page in pages():
        if page.path in ("/site", "/site/shop"):
            continue
        shared = len(asked & page.title_stems)
        score = shared - page.path.count("/") * 0.01
        if shared and score > best_score:
            best, best_score = page, score
    return best


def source_phrase(answer, current_path=None):
    """(страница, дословная фраза), на которую опирается ответ, или None.

    Фраза годится, если с ответом совпадает не меньше MIN_SHARED основ и не меньше MIN_COVERAGE её основ.
    """
    said = stems(answer)
    if len(said) < MIN_SHARED:
        return None
    current = (current_path or "").rstrip("/")
    best, best_score = None, 0.0
    for page in pages():
        bonus = CURRENT_PAGE_BONUS if page.path == current else 1.0
        for quote, words in page.sentences:
            shared = len(words & said)
            if shared < MIN_SHARED or shared / len(words) < MIN_COVERAGE:
                continue
            score = shared * shared / len(words) * bonus
            if score > best_score:
                best, best_score = (page, quote), score
    return best


def has_quote(path, quote):
    page = by_path(path)
    return bool(page) and any(quote == known for known, _ in page.sentences)


def heading(path, text):
    """Заголовок раздела страницы в виде витрины или None; регистр и «ё» не важны."""
    page = by_path(path)
    wanted = _fold(text)
    if not page or not wanted:
        return None
    return next((known for known in page.headings if _fold(known) == wanted), None)


# --- элементы страниц: общий с гидом витрины список ---

ELEMENTS_PATH = ROOT / "frontend" / "src" / "site" / "data" / "page-elements.json"
KIND_TITLES = {"landing": "главная", "shop": "магазин оборудования", "product": "страница товара",
               "content": "страница услуги или статья"}
# Путь страницы вида, на которую можно перейти, чтобы показать её элемент; у товара и статьи пути нет.
KIND_PATHS = {"landing": "/site", "shop": "/site/shop"}


@dataclass(frozen=True)
class PageElement:
    kind: str  # landing | shop | product | content | common
    target: str  # значение data-tour
    title: str
    text: str
    words: tuple


@lru_cache(maxsize=1)
def elements(path=ELEMENTS_PATH):
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ()
    result = []
    for kind in (*KIND_TITLES, "common"):
        for item in raw.get(kind, []):
            words = tuple(_fold(word) for word in item.get("words", []) if word)
            result.append(PageElement(kind, item["target"], item["title"], item["text"], words))
    return tuple(result)


def kind_of(path):
    """Вид страницы витрины по пути — как pageKindOf в tour.ts."""
    clean = (path or "").rstrip("/")
    if clean in ("", "/site"):
        return "landing"
    if clean == "/site/shop":
        return "shop"
    if clean.startswith("/site/shop/"):
        return "product"
    return "content"


def elements_of(kind):
    """Элементы страницы вида kind: свои и общие для всех страниц."""
    return [item for item in elements() if item.kind in (kind, "common")]


def element(kind, target):
    return next((item for item in elements_of(kind) if item.target == target), None)


def _fold(text):
    return " ".join((text or "").lower().replace("ё", "е").split())


def element_hits(text):
    """[(число совпавших слов, элемент)] по словам вопроса, лучшие первыми."""
    folded = _fold(text)
    found = []
    for item in elements():
        hits = sum(1 for word in item.words
                   if re.search(r"(?<![a-zа-я0-9])" + re.escape(word), folded))
        if hits:
            found.append((hits, item))
    found.sort(key=lambda pair: -pair[0])
    return found
