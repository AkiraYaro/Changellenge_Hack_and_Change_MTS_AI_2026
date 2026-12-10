"""Блоки консультанта витрины: инфографика в окне консультанта и действия на странице.

Модель не присылает разметку: она выбирает заготовленный блок из закрытого набора и передаёт данные.
Всё, что пришло от модели, проходит проверку схемы; числа диаграмм и шкал должны встречаться в ответе,
в найденных фрагментах или в ценах каталога. Правила без модели работают и без доступа к ней.
"""

import json
import math
import re
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from . import privacy, site_pages
from .config import ROOT

CATALOG_PATH = ROOT / "frontend" / "src" / "site" / "data" / "catalog.json"
DESIGNER_SECONDS = 12
MAX_BLOCKS = 3
MAX_PRODUCTS = 12
SITE_PATH = re.compile(r"/site(?:/[\w\-./%]*)?")

CONTENT_KINDS = ("products", "hide_products", "bar_chart", "progress", "table", "checklist", "term", "links")
MAX_LINKS = 4
# Действия на странице: не занимают место в панели, на ответ — не больше одного каждого вида.
ACTION_KINDS = ("navigate", "highlight", "tour", "spotlight")
KINDS = CONTENT_KINDS + ACTION_KINDS + ("reset",)


# --- каталог ---

@dataclass(frozen=True)
class Product:
    key: str
    name: str
    category: str  # meters | communication | services
    kind: str  # «Модемы», «Счетчики учета электроэнергии»
    price: float | None
    monthly: bool
    tokens: tuple  # канонические слова названия
    connection: str = ""  # «GSM/GPRS», «NB-IoT»
    description: str = ""  # описание из карточки каталога


# Похожие кириллические и латинские буквы приводятся к одной записи: в каталоге встречаются «Mеркурий» и «PОBR».
_LOOKALIKE = str.maketrans("аеорсхкмтвнуё", "aeopcxkmtbhye")
_WORD = re.compile(r"[a-zа-яё0-9]+")
# Слова, по которым товар не отличить от других.
_GENERIC = {
    "модем", "mtc", "мтс", "rs232", "rs485", "bluetooth", "220b", "облаке", "счетчик", "учета", "sma", "магните",
    "ethernet", "интерфейса", "первичная", "поверка", "датчиков", "давления", "nb", "iot", "nbiot", "тепло", "газосчетчики",
}
_BRANDS = {"меркурий", "энергосфера", "антей", "аршин", "радиоконтакт", "водоканал", "расходомеры", "преобразователь",
           "антенна", "ркдди", "ркми", "ввт"}


def canon(word):
    return word.lower().replace("ё", "е").translate(_LOOKALIKE)


def words(text):
    return [canon(word) for word in _WORD.findall((text or "").lower())]


_GENERIC_C = {canon(word) for word in _GENERIC}
_BRANDS_C = {canon(word) for word in _BRANDS}


def _strong(token):
    """Слово, по которому товар узнаётся: модель с цифрами (atm21, 234) или марка."""
    return token in _BRANDS_C or (any(ch.isdigit() for ch in token) and len(token) >= 3)


def _price(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) and number > 0 else None


def _connection(value):
    text = " ".join(str(value or "").split())
    return "" if text.lower() in ("", "none", "null", "nan") else text[:60]


@lru_cache(maxsize=1)
def catalog(path=CATALOG_PATH):
    try:
        items = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ()
    counts = {}
    for item in items:
        counts[item["slug"]] = counts.get(item["slug"], 0) + 1
    products = []
    for item in items:
        # Ключ — как в frontend/src/site/catalog.ts: повтор адреса различается номером.
        key = f"{item['slug']}-{item['id']}" if counts[item["slug"]] > 1 else item["slug"]
        tokens = tuple(dict.fromkeys(t for t in words(item["name"]) if len(t) >= 3 and t not in _GENERIC_C))
        products.append(Product(key, item["name"], item.get("categoryId", ""), item.get("category", ""),
                                _price(item.get("price")), item.get("priceType") == "Ежемесячная", tokens,
                                _connection(item.get("connection")), " ".join((item.get("description") or "").split())))
    return tuple(products)


def product_keys():
    return {product.key for product in catalog()}


# --- правила без модели ---

_RESET = re.compile(
    r"(покаж\w*|верн\w*|показа\w*)\s+(мне\s+)?(вс[её]|весь каталог|как было)"
    r"|сброс\w*|убер\w*\s+(подборк\w*|фильтр\w*|блок\w*|вс[её])|очист\w+\s+(страниц\w*|подборк\w*)",
    re.IGNORECASE,
)
_SHOW = re.compile(
    r"покаж\w*|показа\w*|какие\s+(есть|у вас|бывают|продаете|продаёте)|что\s+(есть|у вас есть)|список|подбер\w*"
    r"|ассортимент|выбор\w*|каталог",
    re.IGNORECASE,
)
# Категория по слову вопроса: (шаблон, условие на товар, заголовок).
_CATEGORIES = (
    (re.compile(r"модем", re.I), lambda p: p.kind == "Модемы", "Модемы"),
    (re.compile(r"сч[её]тчик\w*\s+(холодной\s+)?вод|водосч", re.I), lambda p: "вод" in p.kind.lower(), "Счётчики воды"),
    (re.compile(r"сч[её]тчик|меркури", re.I), lambda p: p.kind == "Счетчики учета электроэнергии"
     or (p.category == "meters" and "вод" not in p.kind.lower()), "Счётчики электроэнергии"),
    (re.compile(r"датчик", re.I), lambda p: "датчик" in p.kind.lower(), "Датчики"),
    (re.compile(r"услуг|лиценз|подписк|тариф", re.I), lambda p: p.category == "services", "Услуги и лицензии"),
    (re.compile(r"оборудовани\w+ связ|сбор\w* данных|связ\w* и сбор", re.I),
     lambda p: p.category == "communication", "Связь и сбор данных"),
)


def named_products(text):
    """Товары, названные в тексте: совпадает хотя бы одно отличительное слово.

    Товар убирается, если его совпадения целиком входят в совпадения другого: «Меркурий 204» —
    это один счётчик, а не все «Меркурии»; «ATM21 и антенна Антей» — оба товара.
    """
    found = set(words(text))
    if not found:
        return []
    matched = []
    for product in catalog():
        # Окончания: «Меркурия», «Энергосферы» — совпадает начало слова без двух последних букв, не короче шести.
        hits = frozenset(token for token in product.tokens if token in found
                         or (len(token) >= 6 and any(word.startswith(token[:max(6, len(token) - 2)])
                                                     for word in found)))
        if any(_strong(token) for token in hits):
            matched.append((hits, product))
    return [product for hits, product in matched if not any(hits < other for other, _ in matched)]


_TOUR = re.compile(
    r"провед\w*\s+(меня\s+)?(по|через)|экскурси|(?<![а-яё])гид\w*|(?<![а-яё])тур\s+по"
    r"|что\s+(есть|можно\s+найти|находится|тут|здесь)\s+(есть\s+)?на\s+(этой\s+|этом\s+)?(страниц|сайт)"
    r"|как\s+(тут|здесь)\s+(вс[её]\s+)?устроен|как\s+пользоваться\s+(сайтом|страниц)"
    r"|познаком\w*\s+(меня\s+)?с\s+(сайтом|страниц)",
    re.IGNORECASE,
)
_GO = re.compile(
    r"(?<![а-яё])(откро\w*|открой\w*|открыть|перейд\w*|перейти|перекин\w*|отвед\w*|веди|ведите"
    r"|на\s+главную|где\s+на\s+сайте|(покаж\w*|дай)\s+страниц\w*)",
    re.IGNORECASE,
)


def navigate_rule(text):
    """Переход по прямой просьбе: «открой магазин», «перейди на страницу про ОРЭМ», «открой ATM21»."""
    if not _GO.search(text or ""):
        return None
    named = named_products(text)
    if len(named) == 1 and not re.search(r"магазин|каталог", text, re.IGNORECASE):
        return {"kind": "navigate", "path": f"/site/shop/{named[0].key}", "title": named[0].name[:120], "auto": True}
    page = site_pages.find_page(text)
    if page is None:
        return None
    return {"kind": "navigate", "path": page.path, "title": page.title, "auto": True}


# Вопрос о том, где что на странице: «где фильтры», «как отсортировать», «покажи, где документация».
_WHERE = re.compile(
    r"(?<![а-яё])(где|куда\s+(нажать|жать|смотреть)|как\s+(мне\s+)?(найти|отфильтр\w*|отсортир\w*|выбрать|поискать"
    r"|искать|сузить|вернуться|скачать|посмотреть|задать|спросить|запустить|пользоваться)"
    r"|покаж\w*\s+(мне\s+)?(где|как)|не\s+(могу|вижу)\s+найти|не\s+нахож\w*)",
    re.IGNORECASE,
)


def _spotlight(path, item):
    return {"kind": "spotlight", "path": path, "target": item.target, "title": item.title, "text": item.text}


def spotlight_rule(text, page_path, named=None):
    """Подсветка элемента по вопросу «где …»: [spotlight] на текущей странице или [navigate, spotlight] на другой."""
    if not page_path or not _WHERE.search(text or ""):
        return []
    current = site_pages.kind_of(page_path)
    named = named_products(text) if named is None else named
    here = page_path.rstrip("/") or "/site"
    # при равном числе совпадений — элемент текущей страницы
    hits = sorted(site_pages.element_hits(text),
                  key=lambda pair: (-pair[0], pair[1].kind not in (current, "common")))
    for _, item in hits:
        if item.kind in (current, "common"):
            return [_spotlight(here, item)]
        if item.kind in site_pages.KIND_PATHS:
            path = site_pages.KIND_PATHS[item.kind]
            title = site_pages.by_path(path).title
        elif item.kind == "product" and len(named) == 1:
            path, title = f"/site/shop/{named[0].key}", named[0].name[:120]
        elif item.kind == "content":
            page = site_pages.find_page(text)
            if page is None or site_pages.kind_of(page.path) != "content":
                continue
            path, title = page.path, page.title
        else:
            continue
        return [{"kind": "navigate", "path": path, "title": title, "auto": False}, _spotlight(path, item)]
    return []


def price_text(product):
    """Цена товара для подписи: «1 060 ₽», «60 ₽ в месяц», «по запросу»."""
    if product.price is None:
        return "по запросу"
    amount = f"{product.price:,.0f}" if float(product.price).is_integer() else f"{product.price:,.2f}"
    return amount.replace(",", " ").replace(".", ",") + " ₽" + (" в месяц" if product.monthly else "")


def _product_note(product):
    return f"{product.kind}. Цена: {price_text(product)}."[:200]


# Просьба сравнить: «сравни», «чем отличается», «что лучше», «разница», «что дешевле».
_COMPARE = re.compile(
    r"сравн\w*|чем\s+(они\s+)?отлича\w*|отлича\w*\s+ли|в\s+ч[её]м\s+разниц|разниц\w*|что\s+лучше|какой\s+лучше"
    r"|(?<![а-яё])vs(?![a-z])|дешевл\w*|дороже|выгодн\w*",
    re.IGNORECASE,
)
MAX_CHART = 6
MAX_TABLE = 4


def _short_name(product, limit=40):
    """Подпись столбца: название до первой запятой, обрезка по слову."""
    name = " ".join(product.name.split(",")[0].split())
    if len(name) <= limit:
        return name
    return name[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,.-") + "…"


def _mention_order(text, products):
    """Сначала по товару на каждую модель из вопроса («204», «ATM21»), потом марки, потом остальные."""
    asked = list(dict.fromkeys(words(text)))
    order = [t for t in asked if any(ch.isdigit() for ch in t) and len(t) >= 3]
    order += [t for t in asked if t in _BRANDS_C]
    first = []
    for token in order:
        product = next((p for p in products if p not in first and token in p.tokens), None)
        if product is not None:
            first.append(product)
    return first + [p for p in products if p not in first]


def compare_candidates(text):
    """Товары для сравнения: названные в вопросе, иначе — категория вопроса; повторы названия схлопнуты."""
    if not _COMPARE.search(text or ""):
        return []
    found = _mention_order(text, named_products(text))
    if len(found) < 2:
        found = []
        for pattern, accept_product, _ in _CATEGORIES:
            if pattern.search(text):
                found = [p for p in catalog() if accept_product(p)]
                break
    seen, result = set(), []
    for product in found:
        name = canon(" ".join(product.name.split()))
        if name not in seen:
            seen.add(name)
            result.append(product)
    return result if len(result) >= 2 else []


def compare_rule(text, products=None):
    """Сравнение товаров каталога: диаграмма цен и таблица характеристик (данные — только из каталога)."""
    products = compare_candidates(text) if products is None else products
    if len(products) < 2:
        return []
    blocks = []
    priced = [p for p in products if p.price is not None]
    fixed = [p for p in priced if not p.monthly]
    monthly = [p for p in priced if p.monthly]
    group = fixed if len(fixed) >= max(2, len(monthly)) else monthly
    if len(group) >= 2:
        shown = group[:MAX_CHART]
        note = "Цены каталога витрины."
        if len(products) > len(shown):
            note += f" Показаны {len(shown)} из {len(products)} подходящих моделей — уточните модель."
        blocks.append({"kind": "bar_chart", "title": "Цены по каталогу", "unit": "₽/мес" if group is monthly else "₽",
                       "items": [{"label": _short_name(p), "value": p.price} for p in shown], "note": note[:160]})
    columns = products[:MAX_TABLE]
    rows = [{"label": "Цена", "values": [price_text(p)[:60] for p in columns]},
            {"label": "Раздел", "values": [(p.kind or "—")[:60] for p in columns]}]
    if any(p.connection for p in columns):
        rows.append({"label": "Связь", "values": [(p.connection or "—")[:60] for p in columns]})
    blocks.append({"kind": "table", "title": "Сравнение по каталогу",
                   "columns": [_short_name(p) for p in columns], "rows": rows})
    return blocks


def product_card_rule(page_path, named):
    """В магазине один названный товар — подсветка его карточки."""
    if not page_path or site_pages.kind_of(page_path) != "shop" or len(named) != 1:
        return None
    product = named[0]
    return {"kind": "spotlight", "path": "/site/shop", "target": f"product:{product.key}",
            "title": product.name[:120], "text": _product_note(product)}


def by_rules(text, page_path=None):
    """Блоки по вопросу клиента без модели; page_path — страница витрины, где задан вопрос."""
    if _RESET.search(text or ""):
        return [{"kind": "reset"}]
    named = named_products(text)
    spot = spotlight_rule(text, page_path, named)
    if _TOUR.search(text or "") and not spot:
        return [{"kind": "tour"}]
    blocks = []
    navigate = navigate_rule(text)
    if navigate:
        blocks.append(navigate)
        # переход по прямой просьбе главнее: подсветка остаётся, только если её элемент есть на той странице
        target_kind = site_pages.kind_of(navigate["path"])
        found = next((b for b in spot if b["kind"] == "spotlight"), None)
        if found and (found["path"] == navigate["path"]
                      or site_pages.element(target_kind, found["target"]) is not None):
            blocks.append({**found, "path": navigate["path"]})
    elif spot:
        blocks.extend(spot)
    else:
        card = product_card_rule(page_path, named)
        if card:
            blocks.append(card)
    compared = compare_candidates(text)
    if named:
        title = named[0].name if len(named) == 1 else "Товары из вопроса"
        blocks.append({"kind": "products", "title": title, "keys": [p.key for p in named[:MAX_PRODUCTS]],
                       "filter": True})
    elif compared:
        blocks.append({"kind": "products", "title": "Товары для сравнения",
                       "keys": [p.key for p in compared[:MAX_PRODUCTS]], "filter": True})
    elif _SHOW.search(text or ""):
        for pattern, accept, title in _CATEGORIES:
            if pattern.search(text):
                keys = [p.key for p in catalog() if accept(p)]
                if keys:
                    blocks.append({"kind": "products", "title": title, "keys": keys[:MAX_PRODUCTS], "filter": True})
                    break
    blocks.extend(compare_rule(text, compared))
    return blocks


# --- проверка блоков ---

def _text(value, limit, required=True):
    if not isinstance(value, str):
        if required:
            raise ValueError("ожидалась строка")
        return None
    value = " ".join(value.split())
    if not value:
        if required:
            raise ValueError("пустая строка")
        return None
    if len(value) > limit:
        raise ValueError("слишком длинная строка")
    return value


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("ожидалось число")
    if value < 0 or value > 1e10:
        raise ValueError("число вне диапазона")
    return int(value) if float(value).is_integer() else round(float(value), 4)


def _items(value, low, high):
    if not isinstance(value, list) or not low <= len(value) <= high:
        raise ValueError("неверное число элементов")
    return value


def _keys(value, known):
    keys = list(dict.fromkeys(k for k in _items(value, 1, MAX_PRODUCTS) if isinstance(k, str) and k in known))
    if not keys:
        raise ValueError("нет товаров каталога")
    return keys


def site_path_known(path, known):
    """Путь витрины, на который можно перейти: главная, магазин, товар каталога, страница сайта."""
    if not isinstance(path, str):
        return False
    if path.startswith("/site/shop/"):
        return path[len("/site/shop/"):] in known
    return site_pages.by_path(path) is not None


def clean_block(raw, known=None):
    """Блок в каноническом виде или ValueError. Лишние поля отбрасываются, нарушения схемы — отказ."""
    if not isinstance(raw, dict) or raw.get("kind") not in KINDS:
        raise ValueError("неизвестный вид блока")
    known = product_keys() if known is None else known
    kind = raw["kind"]
    if kind in ("reset", "tour"):
        return {"kind": kind}
    if kind == "spotlight":
        return _clean_spotlight(raw, known)
    if kind == "navigate":
        path = raw.get("path")
        if not site_path_known(path, known):
            raise ValueError("неизвестная страница")
        page = site_pages.by_path(path)
        title = _text(raw.get("title"), 120, required=False) or (page.title if page else "Страница товара")
        return {"kind": kind, "path": path, "title": title, "auto": raw.get("auto") is True}
    if kind == "highlight":
        path, quote = raw.get("path"), _text(raw.get("quote"), site_pages.MAX_SENTENCE)
        if not site_pages.has_quote(path, quote):
            raise ValueError("цитаты нет на странице")
        return {"kind": kind, "path": path, "title": site_pages.by_path(path).title, "quote": quote}
    if kind == "products":
        return {"kind": kind, "title": _text(raw.get("title"), 80, required=False) or "Подходящие товары",
                "keys": _keys(raw.get("keys"), known), "filter": raw.get("filter") is True}
    if kind == "hide_products":
        return {"kind": kind, "keys": _keys(raw.get("keys"), known)}
    if kind == "bar_chart":
        items = [{"label": _text(item.get("label"), 40), "value": _number(item.get("value"))}
                 for item in _items(raw.get("items"), 2, 6) if isinstance(item, dict)]
        if len(items) < 2:
            raise ValueError("мало столбцов")
        return {"kind": kind, "title": _text(raw.get("title"), 80), "unit": _text(raw.get("unit"), 12, False) or "",
                "items": items, "note": _text(raw.get("note"), 160, False)}
    if kind == "progress":
        items = []
        for item in _items(raw.get("items"), 1, 6):
            if not isinstance(item, dict):
                raise ValueError("элемент шкалы")
            value, top = _number(item.get("value")), _number(item.get("max", 100))
            if top <= 0 or value > top:
                raise ValueError("значение больше предела")
            items.append({"label": _text(item.get("label"), 40), "value": value, "max": top,
                          "unit": _text(item.get("unit"), 12, False) or ""})
        return {"kind": kind, "title": _text(raw.get("title"), 80), "items": items}
    if kind == "table":
        columns = [_text(column, 40) for column in _items(raw.get("columns"), 2, 4)]
        rows = []
        for row in _items(raw.get("rows"), 1, 8):
            if not isinstance(row, dict):
                raise ValueError("строка таблицы")
            values = [_text(value, 60) for value in _items(row.get("values"), len(columns), len(columns))]
            rows.append({"label": _text(row.get("label"), 40), "values": values})
        return {"kind": kind, "title": _text(raw.get("title"), 80), "columns": columns, "rows": rows}
    if kind == "checklist":
        return {"kind": kind, "title": _text(raw.get("title"), 80),
                "items": [_text(item, 140) for item in _items(raw.get("items"), 2, 7)]}
    if kind == "links":
        return _clean_links(raw, known)
    return {"kind": "term", "term": _text(raw.get("term"), 60), "text": _text(raw.get("text"), 400)}


def _page_title(path):
    if path.startswith("/site/shop/"):
        product = next((p for p in catalog() if p.key == path[len("/site/shop/"):]), None)
        return product.name[:120] if product else "Страница товара"
    page = site_pages.by_path(path)
    return page.title if page else "Страница сайта"


def _link_place(item, path, known):
    """Место на странице ссылки: {"target"|"quote"|"section": …} и его название; негодное место — ({}, None)."""
    target = item.get("target")
    if isinstance(target, str) and target.strip():
        try:
            spot = _clean_spotlight({"path": path, "target": target.strip()}, known)
            return {"target": spot["target"]}, spot["title"]
        except ValueError:
            return {}, None
    quote = item.get("quote")
    if isinstance(quote, str):
        quote = " ".join(quote.split())
        if quote and site_pages.has_quote(path, quote):
            return {"quote": quote}, None
        return {}, None
    section = item.get("section")
    if isinstance(section, str):
        found = site_pages.heading(path, section)
        if found:
            return {"section": found}, found[:120]
    return {}, None


def _clean_links(raw, known):
    """Ссылки на страницы витрины и места на них. Неизвестная страница — ссылки нет; неизвестное место — без места."""
    links, seen = [], set()
    for item in _items(raw.get("items"), 1, MAX_LINKS * 2):
        if not isinstance(item, dict):
            continue
        path = item.get("path")
        if not isinstance(path, str):
            continue
        path = path.strip().rstrip("/") or path
        if not site_path_known(path, known):
            continue
        place, place_title = _link_place(item, path, known)
        key = (path, tuple(place.items()))
        if key in seen:
            continue
        seen.add(key)
        title = _text(item.get("title"), 120, required=False) or place_title or _page_title(path)
        links.append({"path": path, "title": title, **place})
        if len(links) == MAX_LINKS:
            break
    if not links:
        raise ValueError("нет годных ссылок")
    return {"kind": "links", "title": _text(raw.get("title"), 80, required=False) or "Где посмотреть на сайте",
            "items": links}


def _clean_spotlight(raw, known):
    """Подсветка: элемент из списка элементов вида страницы или карточка товара в магазине.

    Название и описание берутся из списка элементов и каталога, а не из присланного: подпись не выдумывается.
    """
    path, target = raw.get("path"), _text(raw.get("target"), 80)
    if not site_path_known(path, known):
        raise ValueError("неизвестная страница")
    path = path.rstrip("/") or path
    if target.startswith("product:"):
        product = next((p for p in catalog() if p.key == target[len("product:"):]), None)
        if path != "/site/shop" or product is None or product.key not in known:
            raise ValueError("неизвестная карточка товара")
        return {"kind": "spotlight", "path": path, "target": target, "title": product.name[:120],
                "text": _product_note(product)}
    item = site_pages.element(site_pages.kind_of(path), target)
    if item is None:
        raise ValueError("неизвестный элемент страницы")
    return _spotlight(path, item)


def planned_actions(question, page_path):
    """Действия правил по вопросу — до генерации, чтобы консультант знал, что сделает страница."""
    if not page_path:
        return []
    return [block for block in accept(by_rules(question, page_path), "", [])
            if block["kind"] in ACTION_KINDS + ("reset",)]


# --- проверка чисел ---

_NUMBER = re.compile(r"\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?")


def numbers_in(text):
    """Числа текста: «7 628», «7628,0», «2,5»; запись с пробелами учитывается и целиком, и по частям."""
    found = set()
    for match in _NUMBER.finditer(text or ""):
        raw = match.group(0)
        for piece in {raw.replace(" ", " ").replace(" ", " ").replace(" ", "")} | set(raw.split()):
            try:
                found.add(float(piece.replace(",", ".")))
            except ValueError:
                pass
    return found


def grounded(block, evidence):
    """Все числа диаграммы и шкал встречаются в материалах (evidence — множество чисел)."""
    def known(value):
        return any(abs(value - other) < 1e-6 for other in evidence)

    if block["kind"] == "bar_chart":
        return all(known(item["value"]) for item in block["items"])
    if block["kind"] == "progress":
        return all(known(item["value"]) and (known(item["max"]) or (item["max"] == 100 and item["unit"] == "%"))
                   for item in block["items"])
    return True


def evidence_numbers(answer, fragments):
    prices = {float(p.price) for p in catalog() if p.price is not None}
    return numbers_in(answer) | numbers_in("\n".join(fragments)) | prices


# --- оформитель на модели ---

DESIGNER_SYSTEM = """Ты оформитель страницы сайта МТС EnergyTool. Консультант уже ответил клиенту в чате.
Реши, нужно ли добавить в окно консультанта рядом с ответом наглядный блок из заготовленного набора. По умолчанию блоки не нужны:
добавляй блок, только если он делает ответ нагляднее. Не больше трёх блоков. Блоки показывают только то,
что уже сказано в ответе консультанта или есть во фрагментах; ничего не придумывай.

Виды блоков и когда их выбирать:
- bar_chart — ответ сравнивает 2–6 вариантов по одной числовой величине (цена, мощность, срок).
  {"kind":"bar_chart","title":"…","unit":"₽","items":[{"label":"…","value":число}],"note":"…"}
- progress — ответ называет долю или характеристику с пределом (процент экономии, точность, заполнение).
  {"kind":"progress","title":"…","items":[{"label":"…","value":число,"max":число,"unit":"%"}]}
- table — сравнение 2–4 вариантов по нескольким параметрам.
  {"kind":"table","title":"…","columns":["Вариант 1","Вариант 2"],"rows":[{"label":"параметр","values":["…","…"]}]}
  columns — сравниваемые варианты (2–4); в каждой строке label — параметр, values — по значению на каждый вариант.
- checklist — ответ перечисляет шаги, условия или документы (3 и больше).
  {"kind":"checklist","title":"…","items":["…","…","…"]}
- term — ответ поясняет термин (АСКУЭ, NB-IoT, ОРЭМ и т. п.).
  {"kind":"term","term":"…","text":"короткое пояснение из ответа"}
- products — ответ рекомендует конкретные товары каталога; keys — только ключи из списка каталога.
  "filter": true, если в магазине стоит показать только эти товары.
  {"kind":"products","title":"…","keys":["ключ"],"filter":true}
- hide_products — ответ прямо говорит, что какие-то товары каталога не подходят.
  {"kind":"hide_products","keys":["ключ"]}
- links — ответ опирается на страницы сайта или называет место на странице, куда клиенту стоит заглянуть;
  1–4 ссылки, path — только из списка страниц или "/site/shop/ключ"; место (не больше одного на ссылку):
  "section" — заголовок раздела из списка заголовков текущей страницы, "target" — метка элемента страницы,
  "quote" — дословная фраза страницы. Без места ссылка ведёт на страницу.
  {"kind":"links","title":"…","items":[{"path":"/site/…","title":"…","section":"заголовок"}]}
- navigate — подробности ответа есть на другой странице сайта, и клиенту стоит её открыть; path — только из списка
  страниц, не текущая страница. Не больше одного.
  {"kind":"navigate","path":"/site/…"}
- spotlight — ответ говорит, где на текущей странице что-то находится или каким элементом страницы воспользоваться;
  target — только метка из списка элементов текущей страницы или "product:ключ" для карточки товара в магазине.
  Не больше одного.
  {"kind":"spotlight","path":"<путь текущей страницы>","target":"метка"}

Числа в bar_chart и progress бери только из ответа консультанта, фрагментов или цен каталога.
Подписи короткие, по-русски. Верни только JSON вида {"blocks":[...]}; если блоки не нужны — {"blocks":[]}."""

_JSON_OBJECT = re.compile(r"\{.*\}", re.DOTALL)


def _catalog_lines():
    lines = []
    for product in catalog():
        if product.price is None:
            price = "цена по запросу"
        else:
            price = f"{product.price:g} ₽" + ("/мес" if product.monthly else "")
        lines.append(f"{product.key} | {product.name} | {product.kind} | {price}")
    return "\n".join(lines)


def _page_lines():
    return "\n".join(f"{page.path} | {page.title}" for page in site_pages.pages())


def _element_lines(page_path):
    if not page_path:
        return "нет"
    return "\n".join(f"{item.target} | {item.title}" for item in site_pages.elements_of(site_pages.kind_of(page_path)))


def _heading_lines(page_path, limit=40):
    page = site_pages.by_path(page_path) if page_path else None
    if not page or not page.headings:
        return "нет"
    return "\n".join(page.headings[:limit])


def designer_prompt(question, answer, fragments, page_path):
    parts = [
        f"Страница клиента: {page_path or 'неизвестна'}",
        "Элементы текущей страницы (метка | название):\n" + _element_lines(page_path),
        "Заголовки разделов текущей страницы:\n" + _heading_lines(page_path),
        "Страницы сайта (путь | название):\n" + _page_lines(),
        "Каталог (ключ | название | раздел | цена):\n" + _catalog_lines(),
        "Фрагменты материалов:\n" + ("\n---\n".join(fragment[:700] for fragment in fragments[:4]) or "нет"),
        "Вопрос клиента: " + privacy.mask(question),
        "Ответ консультанта: " + answer,
    ]
    return "\n\n".join(parts)


def by_model(client, question, answer, fragments, page_path, max_tokens=700, seconds=DESIGNER_SECONDS):
    """Черновые блоки от модели (до проверки); при сбое — пустой список."""
    raw = client.chat(
        [{"role": "system", "content": DESIGNER_SYSTEM},
         {"role": "user", "content": designer_prompt(question, answer, fragments, page_path)}],
        max_tokens=max_tokens,
        temperature=0.0,
        deadline=time.monotonic() + seconds,
    )
    match = _JSON_OBJECT.search(raw or "")
    if not match:
        return []
    data = json.loads(match.group(0))
    blocks = data.get("blocks") if isinstance(data, dict) else None
    return blocks if isinstance(blocks, list) else []


def accept(raw_blocks, answer, fragments):
    """Проверенные блоки: схема и подтверждённые числа; негодные отбрасываются по одному."""
    evidence = evidence_numbers(answer, fragments)
    known = product_keys()
    result = []
    for raw in raw_blocks[: MAX_BLOCKS * 3]:
        try:
            block = clean_block(raw, known)
        except (ValueError, AttributeError, TypeError):
            continue
        if grounded(block, evidence):
            result.append(block)
    return result


def merge(rule_blocks, model_blocks, extra=()):
    """Правила главнее: сброс — только сброс; блок вида из правил вытесняет тот же вид от модели.

    Содержательных блоков не больше MAX_BLOCKS, действий — по одному каждого вида; действия идут последними.
    Модель не запускает гид и не переходит сама: её `navigate` всегда без `auto`.
    """
    if any(block["kind"] == "reset" for block in rule_blocks):
        return [{"kind": "reset"}]
    ordered = [("rules", b) for b in rule_blocks] + [("model", b) for b in model_blocks]
    ordered += [("rules", b) for b in extra]
    taken, content, actions = set(), [], []
    for source, block in ordered:
        kind = block["kind"]
        if kind == "reset" or kind in taken or (source == "model" and kind == "tour"):
            continue
        if source == "model" and kind == "navigate":
            block = {**block, "auto": False}
        taken.add(kind)
        if kind in ACTION_KINDS:
            actions.append(block)
        elif len(content) < MAX_BLOCKS:
            content.append(block)
    return content + actions


def highlight_for(answer, page_path, prefer_path=None):
    """Фраза-источник ответа на страницах сайта: блок `highlight` или None."""
    found = site_pages.source_phrase(answer, prefer_path or page_path)
    if not found:
        return None
    page, quote = found
    return {"kind": "highlight", "path": page.path, "title": page.title, "quote": quote}


def clean_path(value):
    """Путь витрины из запроса или None: только /site…, до 200 символов."""
    if not isinstance(value, str) or len(value) > 200:
        return None
    return value if SITE_PATH.fullmatch(value) else None


def decide(question, answer, fragments, page_path, client=None, max_tokens=700):
    """Блоки для ответа: правила без модели, оформитель (если модель доступна), выделение фразы-источника."""
    rules = accept(by_rules(question, page_path), answer, fragments)
    if any(block["kind"] in ("reset", "tour") for block in rules):
        return merge(rules, [])
    drafted = []
    if client is not None:
        try:
            drafted = accept(by_model(client, question, answer, fragments, page_path, max_tokens=max_tokens),
                             answer, fragments)
        except Exception:
            drafted = []
    # Переход из правил: фразу ищем сначала на странице, куда ведём.
    target = next((b["path"] for b in rules if b["kind"] == "navigate"), None)
    highlight = highlight_for(answer, page_path, target)
    blocks = merge(rules, drafted, [highlight] if highlight else [])
    # подсветка элемента и выделение фразы прокручивают страницу к разным местам: главнее элемент
    if any(block["kind"] == "spotlight" for block in blocks):
        blocks = [block for block in blocks if block["kind"] != "highlight"]
    return blocks
