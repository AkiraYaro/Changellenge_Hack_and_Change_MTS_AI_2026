"""Карточка клиента: что известно о клиенте и объекте, что уточнить, какие быстрые ответы предложить.

Состояние карточки — словарь, который хранится в сессии как JSON:
  values  — поле -> значение (сегмент, продукт и задача — коды, остальное — короткий текст);
  sources — поле -> откуда значение: rules (правила по реплике) или model (уточнение моделью);
  unknown — поля, на которые клиент ответил «не знаю»: о них больше не спрашиваем;
  asked   — поле, о котором консультант спросил в последнем ответе.

Заполнение в два слоя: правила по последней реплике до генерации (сразу и без модели)
и уточнение моделью по обезличенному диалогу после ответа.
"""

import json
import re
import time

from . import privacy

FIELDS = ("segment", "object", "region", "power", "price_category", "consumption", "meters", "task", "product")

LABELS = {
    "segment": "Сегмент",
    "object": "Тип объекта",
    "region": "Регион",
    "power": "Присоединённая мощность",
    "price_category": "Ценовая категория",
    "consumption": "Объём потребления",
    "meters": "Приборы учёта и сбор показаний",
    "task": "Задача",
    "product": "Подходящий продукт",
}

SEGMENTS = {
    "business": "Компания",
    "utility": "Сетевая или энергосбытовая организация",
    "housing": "УК, ТСЖ или СНТ",
    "private": "Частное лицо",
}
PRODUCTS = {
    "orem": "Выход на оптовый рынок",
    "metering": "Платформа учёта",
    "solar": "Солнечная станция",
    "losses": "Поиск коммерческих потерь",
    "meter_reading": "Распознавание показаний по фото",
}
TASKS = {
    "cost": "Снижение платежа за электроэнергию",
    "metering": "Автоматизация учёта",
    "losses": "Поиск потерь",
    "reliability": "Надёжность электроснабжения",
}
PRICE_CATEGORIES = ("первая", "вторая", "третья", "четвёртая", "пятая", "шестая", "третья–шестая")

# Ключевые поля по продукту — из раздела базы знаний о сведениях для предварительной оценки.
# Порядок задаёт, о чём спросить первым. None — продукт не подобран: первичное понимание задачи.
KEY_FIELDS = {
    "orem": ("power", "price_category", "region", "consumption"),
    "metering": ("segment", "meters", "task"),
    "solar": ("region", "object", "power", "task"),
    "losses": ("segment", "meters"),
    "meter_reading": ("meters",),
    None: ("segment", "object", "region", "task"),
}
# Параметры объекта для правила «клиент квалифицирован»: всё, кроме сегмента, задачи и продукта.
OBJECT_PARAMETERS = ("object", "region", "power", "price_category", "consumption", "meters")

# Как спросить о поле — в указании консультанту.
QUESTIONS = {
    "segment": "кого представляет клиент: предприятие, сетевую или сбытовую компанию, управляющую компанию",
    "object": "какой у клиента объект",
    "region": "в каком регионе объект",
    "power": "какая у объекта присоединённая мощность",
    "price_category": "по какой ценовой категории объект сейчас рассчитывается",
    "consumption": "какой примерно месячный объём потребления",
    "meters": "какие приборы учёта стоят и как сейчас собирают показания",
    "task": "какую задачу клиент хочет решить",
}

UNKNOWN_OPTION = "Не знаю"
# Быстрые ответы: текст кнопки -> значение поля. Пороги мощности — из базы знаний: 670 кВт, 750 кВт, 20 МВт.
QUICK_REPLIES = {
    "power": (
        ("До 670 кВт", "до 670 кВт"),
        ("670–750 кВт", "670–750 кВт"),
        ("750 кВт – 20 МВт", "750 кВт – 20 МВт"),
        ("От 20 МВт", "от 20 МВт"),
    ),
    "price_category": (("Первая", "первая"), ("Вторая", "вторая"), ("Третья–шестая", "третья–шестая")),
    "segment": (
        ("Предприятие", "business"),
        ("Сетевая или сбытовая компания", "utility"),
        ("Управляющая компания", "housing"),
    ),
    "task": (
        ("Снизить платёж", "cost"),
        ("Автоматизировать учёт", "metering"),
        ("Найти потери", "losses"),
        ("Надёжность электроснабжения", "reliability"),
    ),
}

# Границы мощности зависят от темы вопроса: для выхода на ОРЭМ важны 750 кВт и 20 МВт (670 кВт там не фигурирует),
# для тарифов и профиля учёта — 670 кВт. Набор выбирается по порогам, названным в самом ответе.
POWER_OREM = (
    ("До 750 кВт", "до 750 кВт"),
    ("750 кВт – 20 МВт", "750 кВт – 20 МВт"),
    ("От 20 МВт", "от 20 МВт"),
)
_OREM_TOPIC = re.compile(r"орэм|оптов|750\s*квт|20\s*мвт", re.IGNORECASE)

REFINE_SECONDS = 15
REFINE_TURNS = 12
MAX_TEXT = 80

_FLAGS = re.IGNORECASE
_W = r"(?<![а-яa-z])"  # начало слова


def _rx(pattern):
    """Шаблон по тексту после _fold: там «ё» заменена на «е»."""
    return re.compile(pattern.replace("ё", "е"), _FLAGS)

  # начало слова: \b не годится перед кириллицей с дефисом и цифрами

# --- правила извлечения ---

_HOUSING = _rx(
    _W + r"(ук|тсж|тсн|жск|мкд|снт|днт|днп)(?![а-яa-z])|управляющ\w* компани|многоквартирн|садовод|товариществ"
    r"|коттеджн\w* посел")
_UTILITY = _rx(
    r"сетев\w* (организаци|компани)|" + _W + r"(тсо|рэс|пэс)(?![а-яa-z])|энергосбыт|сбытов\w* (организаци|компани)"
    r"|гарантирующ\w* поставщик|электросет")
_PRIVATE = (
    (_rx(r"частн\w* дом|мо(й|его|ем|им) дом|своего дома|сво(й|ем) дом|для дома(?![а-яa-z])|коттедж(?!н)"
                r"|загородн\w* дом"), "частный дом"),
    (_rx(_W + r"квартир"), "квартира"),
    (_rx(_W + r"дач(а|е|у|и|ный|ном|ного)(?![а-яa-z])"), "дача"),
)
_OBJECTS = (
    (r"завод|фабрик|производств|цех|комбинат|предприяти\w* (по|пищев)", "производство"),
    (r"склад|логистич", "склад"),
    (r"торгов\w* центр|" + _W + r"(тц|трц)(?![а-яa-z])", "торговый центр"),
    (r"бизнес-центр|офис|" + _W + r"бц(?![а-яa-z])", "офис или бизнес-центр"),
    (r"магазин|супермаркет|торгов\w* сет|ритейл", "магазин или розничная сеть"),
    (r"агро|ферм[аыеу]|теплиц|птицефабрик|сельхоз|животновод", "агрокомплекс"),
    (r"гостиниц|отел[ьяи]", "гостиница"),
    (r"ресторан|кафе|столов", "общепит"),
    (r"дата-центр|" + _W + r"цод(?![а-яa-z])", "дата-центр"),
    (r"больниц|поликлиник|школ[аыеу]|детск\w* сад", "социальный объект"),
)
_OBJECTS = tuple((_rx(pattern), label) for pattern, label in _OBJECTS)
_BUSINESS = _rx(
    r"(наш\w*|мо[яейю]\w*|у нас|мы)\s+(компани|предприяти|организаци|фирм|бизнес|производств)"
    r"|" + _W + r"(ооо|оао|зао|пао|ао|ип)(?![а-яa-z])|юрлиц|юридическ\w* лиц")

_NUMBER = r"(\d+(?:[  ]\d{3})*(?:[.,]\d+)?)"
_POWER = _rx(_NUMBER + r"\s*(квт|мвт|kw|mw|киловатт\w*|мегаватт\w*)(?![\s·*.\-/]?ч)(?!ч)")
_CONSUMPTION = _rx(
    _NUMBER + r"\s*(тыс\.?|тысяч\w*|млн\.?|миллион\w*)?\s*(квт|мвт|kw|mw)[\s·*.\-/]?ч")
_MONTHLY = _rx(r"в месяц|ежемесячн|за месяц|/\s*мес")
_YEARLY = _rx(r"в год|за год|ежегодн|годово")

_CATEGORY_WORDS = {"перв": "первая", "втор": "вторая", "трет": "третья", "четв": "четвёртая", "пят": "пятая",
                   "шест": "шестая"}
_CATEGORY_DIGITS = dict(zip("123456", PRICE_CATEGORIES))
_CATEGORY = _rx(
    r"(?P<a>[1-6]|перв|втор|трет|четв|пят|шест)\w*[-\s]*(ю|я|ой)?\s*ценов\w* категори"
    r"|ценов\w* категори\w*\s*(—|-|:)?\s*(?P<b>[1-6]|перв|втор|трет|четв|пят|шест)"
    r"|" + _W + r"(цк|категори\w*)\s*(?P<c>[1-6])(?!\d)")

_METER_COUNT = _rx(r"(\d+)\s*(счетчик|счётчик|прибор|точ\w* (учета|учёта|поставки))")
_METER_WAYS = (
    (_rx(r"вручную|ручн\w*|переписыва|обход"), "показания собирают вручную"),
    (_rx(r"фото\w*"), "показания передают фото"),
    (_rx(r"аскуэ (уже )?(есть|стоит)|автоматическ\w* сбор|дистанционн\w* сбор|умн\w* сч[её]тчик"),
     "есть автоматический сбор"),
    (_rx(r"интервальн\w* (учет|учёт)|почасов\w* (учет|учёт)"), "есть почасовой учёт"),
)

_TASK_RULES = (
    ("losses", r"потер[ьия]|хищени|воруют|ворует|безучетн|безучётн|небаланс"),
    ("reliability", r"надежн|надёжн|отключени|резервн|бесперебойн|автономн"),
    ("metering", r"автоматизир\w* (учет|учёт)|автоматизаци\w* (учета|учёта)|наладить (учет|учёт)|сбор\w* показаний"
                 r"|аскуэ|(учет|учёт) по (цехам|объектам|арендатор|абонент)"),
    ("cost", r"сниз\w*|сократ\w* (расход|затрат|платеж|платёж)|дешевл|экономи|переплач|дорог\w* электр"
             r"|счет\w* (вырос|растут)|счёт\w* (вырос|растут)|выросл\w* сч|оптов\w* рын"),
)
_TASK_RULES = tuple((code, _rx(pattern)) for code, pattern in _TASK_RULES)

_PRODUCT_RULES = (
    ("meter_reading", r"фото\w* (показан|счетчик|счётчик|прибор)|распозна\w* показан|показани\w* (по|с) фото"),
    ("orem", r"оптов\w* рын|" + _W + r"орэм|оптом"),
    ("solar", r"солнечн|панел[ьиея]|" + _W + r"сэс(?![а-яa-z])|фотоэлектр"),
    ("losses", r"потер[ьия]|хищени|воруют|ворует|безучетн|безучётн|небаланс"),
    ("metering", r"аскуэ|платформ\w* (учета|учёта)|автоматическ\w* (учет|учёт)|автоматизир\w* (учет|учёт)"
                 r"|автоматизаци\w* (учета|учёта)|(учет|учёт) по (цехам|объектам|арендатор|абонент)|сбор\w* показаний"),
)
_PRODUCT_RULES = tuple((code, _rx(pattern)) for code, pattern in _PRODUCT_RULES)

_UNKNOWN = _rx(r"^(не знаю|не помню|без понятия|не уверен\w*|затрудняюсь\w*|понятия не имею)\b")

# Субъекты РФ: каноническое название и формы — названия субъекта и крупных городов.
_REGIONS = (
    ("Москва", r"москв(а|е|у|ы|ой)(?![а-я])"),
    ("Московская область", r"московск\w* област|подмосков|балаших|подольск|химк|мытищ|люберц|красногорск"),
    ("Санкт-Петербург", r"петербург|спб(?![а-я])|питер(?![а-я])"),
    ("Ленинградская область", r"ленинградск\w* област|ленобласт"),
    ("Севастополь", r"севастопол"),
    ("Республика Адыгея", r"адыге|майкоп"),
    ("Республика Алтай", r"республик\w* алтай|горно-алтайск"),
    ("Алтайский край", r"алтайск\w* кра|барнаул"),
    ("Республика Башкортостан", r"башкортостан|башкири|уф(а|е|у|ы|ой)(?![а-я])"),
    ("Республика Бурятия", r"бурят|улан-удэ"),
    ("Республика Дагестан", r"дагестан|махачкал"),
    ("Республика Ингушетия", r"ингушет|магас"),
    ("Кабардино-Балкарская Республика", r"кабардин|нальчик"),
    ("Республика Калмыкия", r"калмык|элист"),
    ("Карачаево-Черкесская Республика", r"карачаев|черкесск"),
    ("Республика Карелия", r"карели|петрозаводск"),
    ("Республика Коми", r"коми(?![а-я])|сыктывкар"),
    ("Республика Крым", r"крым|симферопол"),
    ("Республика Марий Эл", r"марий эл|йошкар"),
    ("Республика Мордовия", r"мордови|саранск"),
    ("Республика Саха (Якутия)", r"якути|якутск|республик\w* саха"),
    ("Республика Северная Осетия — Алания", r"осети|владикавказ"),
    ("Республика Татарстан", r"татарстан|казан(ь|и|е|ью|ск)|набережн\w* челн"),
    ("Республика Тыва", r"тыв(а|е|у|ы)(?![а-я])|тув(а|е|у|ы)(?![а-я])|кызыл(?![а-я])"),
    ("Удмуртская Республика", r"удмурт|ижевск"),
    ("Республика Хакасия", r"хакаси|абакан"),
    ("Чеченская Республика", r"чечн|чеченск|грозн(ый|ом|ого)(?![а-я])"),
    ("Чувашская Республика", r"чуваш|чебоксар"),
    ("Забайкальский край", r"забайкал|чит(а|е|у|ы)(?![а-я])"),
    ("Камчатский край", r"камчат"),
    ("Краснодарский край", r"краснодар|кубан|сочи(?![а-я])|новороссийск"),
    ("Красноярский край", r"красноярск|норильск"),
    ("Пермский край", r"пермск|перм(ь|и|е|ью)(?![а-я])"),
    ("Приморский край", r"приморск\w* кра|приморь|владивосток"),
    ("Ставропольский край", r"ставрополь|пятигорск"),
    ("Хабаровский край", r"хабаровск"),
    ("Амурская область", r"амурск|благовещенск"),
    ("Архангельская область", r"архангельск"),
    ("Астраханская область", r"астрахан"),
    ("Белгородская область", r"белгород"),
    ("Брянская область", r"брянск"),
    ("Владимирская область", r"владимирск"),
    ("Волгоградская область", r"волгоград"),
    ("Вологодская область", r"вологод|череповц|череповец"),
    ("Воронежская область", r"воронеж"),
    ("Ивановская область", r"ивановск\w* област|иваново(?![а-я])"),
    ("Иркутская область", r"иркутск|братск"),
    ("Калининградская область", r"калининград"),
    ("Калужская область", r"калуг|калужск"),
    ("Кемеровская область — Кузбасс", r"кемеров|кузбас|новокузнецк"),
    ("Кировская область", r"кировск\w* област|киров(а|е|у)?(?![а-я])"),
    ("Костромская область", r"костром"),
    ("Курганская область", r"курган"),
    ("Курская область", r"курск"),
    ("Липецкая область", r"липецк"),
    ("Магаданская область", r"магадан"),
    ("Мурманская область", r"мурманск"),
    ("Нижегородская область", r"нижегородск|нижн\w* новгород"),
    ("Новгородская область", r"новгородск\w* област|велик\w* новгород"),
    ("Новосибирская область", r"новосибирск"),
    ("Омская область", r"омск"),
    ("Оренбургская область", r"оренбург|орск(?![а-я])"),
    ("Орловская область", r"орловск|орл(а|е|у)(?![а-я])|орел(?![а-я])"),
    ("Пензенская область", r"пенз"),
    ("Псковская область", r"псков"),
    ("Ростовская область", r"ростов|таганрог"),
    ("Рязанская область", r"рязан"),
    ("Самарская область", r"самар|тольятт"),
    ("Саратовская область", r"саратов"),
    ("Сахалинская область", r"сахалин"),
    ("Свердловская область", r"свердловск|екатеринбург|нижн\w* тагил"),
    ("Смоленская область", r"смоленск"),
    ("Тамбовская область", r"тамбов"),
    ("Тверская область", r"твер(ь|и|ск)"),
    ("Томская область", r"томск"),
    ("Тульская область", r"тульск|тул(а|е|у|ы|ой)(?![а-я])"),
    ("Тюменская область", r"тюмен"),
    ("Ульяновская область", r"ульяновск"),
    ("Челябинская область", r"челябинск|магнитогорск"),
    ("Ярославская область", r"ярославл"),
    ("Еврейская автономная область", r"еврейск\w* автоном|биробиджан"),
    ("Ямало-Ненецкий автономный округ", r"ямал|салехард|нов\w* уренго|ноябрьск"),
    ("Ненецкий автономный округ", r"ненецк|нарьян-мар"),
    ("Ханты-Мансийский автономный округ — Югра", r"ханты|югр(а|е|у|ы)(?![а-я])|сургут|нижневартовск"),
    ("Чукотский автономный округ", r"чукот|анадыр"),
    ("Донецкая Народная Республика", r"донецк|днр(?![а-я])"),
    ("Луганская Народная Республика", r"луганск|лнр(?![а-я])"),
    ("Запорожская область", r"запорож"),
    ("Херсонская область", r"херсон"),
)
_REGIONS = tuple((name, _rx(_W + "(" + pattern + ")")) for name, pattern in _REGIONS)


def empty():
    return {"values": {}, "sources": {}, "unknown": [], "asked": None}


def load(raw):
    """Состояние из JSON сессии; некорректное или старое — пустая карточка."""
    try:
        data = json.loads(raw) if isinstance(raw, str) else (raw or {})
    except ValueError:
        data = {}
    state = empty()
    if isinstance(data, dict):
        values = data.get("values") if isinstance(data.get("values"), dict) else {}
        state["values"] = {k: v for k, v in values.items() if k in FIELDS and isinstance(v, str) and v}
        sources = data.get("sources") if isinstance(data.get("sources"), dict) else {}
        state["sources"] = {k: v for k, v in sources.items() if k in state["values"]}
        state["unknown"] = [k for k in data.get("unknown") or [] if k in FIELDS]
        state["asked"] = data.get("asked") if data.get("asked") in FIELDS else None
    return state


def dump(state):
    return json.dumps(state, ensure_ascii=False)


def _fold(text):
    return " ".join((text or "").lower().replace("ё", "е").split())


def _number(raw):
    return raw.replace(" ", " ").replace(".", ",")


def find_region(text):
    folded = _fold(text)
    best = None
    for name, pattern in _REGIONS:
        match = pattern.search(folded)
        if match and (best is None or match.start() < best[0]):
            best = (match.start(), name)
    return best[1] if best else None


def _power(text):
    found = None
    for match in _POWER.finditer(text):
        unit = "МВт" if match.group(2).lower().startswith(("мвт", "mw", "мегаватт")) else "кВт"
        found = f"{_number(match.group(1))} {unit}"  # последнее упоминание — самое свежее уточнение
    return found


def _consumption(text):
    match = None
    for match in _CONSUMPTION.finditer(text):
        pass
    if not match:
        return None
    scale = (match.group(2) or "").lower()
    scale = " тыс." if scale.startswith("тыс") else " млн" if scale.startswith(("млн", "миллион")) else ""
    unit = "МВт·ч" if match.group(3).lower() in ("мвт", "mw") else "кВт·ч"
    period = " в месяц" if _MONTHLY.search(text) else " в год" if _YEARLY.search(text) else ""
    return f"{_number(match.group(1))}{scale} {unit}{period}"


def _price_category(text):
    match = _CATEGORY.search(text)
    if not match:
        return None
    key = (match.group("a") or match.group("b") or match.group("c")).lower()
    return _CATEGORY_DIGITS.get(key) or _CATEGORY_WORDS.get(key)


def _category_value(raw):
    """Ценовая категория из короткого значения модели: «3», «третья», «третья–шестая»."""
    folded = _fold(raw).replace("категория", "").replace("ценовая", "").strip(" .")
    if folded in _CATEGORY_DIGITS:
        return _CATEGORY_DIGITS[folded]
    if folded.startswith("трет") and "шест" in folded:
        return "третья–шестая"
    return next((value for stem, value in _CATEGORY_WORDS.items() if folded.startswith(stem)), None)


def _meters(text):
    parts = []
    count = _METER_COUNT.search(text)
    if count:
        parts.append(f"{count.group(1)} приборов учёта")
    parts += [label for pattern, label in _METER_WAYS if pattern.search(text)]
    return "; ".join(parts) or None


def _segment_and_object(text):
    if _HOUSING.search(text):
        obj = "СНТ или товарищество" if re.search(_W + r"(снт|днт|днп)|садовод|товариществ", text) else \
            "многоквартирный дом" if re.search(r"многоквартирн|мкд", text) else None
        return "housing", obj
    if _UTILITY.search(text):
        return "utility", None
    for pattern, label in _PRIVATE:
        if pattern.search(text):
            return "private", label
    for pattern, label in _OBJECTS:
        if pattern.search(text):
            return "business", label
    if _BUSINESS.search(text):
        return "business", None
    return None, None


def extract(text, asked=None):
    """Значения карточки из одной реплики клиента и признак «не знаю» для заданного вопроса.

    Возвращает (values, unknown_field).
    """
    clean = privacy.mask(text or "")
    folded = _fold(clean)
    stripped = folded.strip(" .!?")
    for field, options in QUICK_REPLIES.items():
        for title, value in options:
            if stripped == _fold(title):
                values = {field: value}
                if value == "private":
                    values["object"] = "частный дом"
                return values, None
    if asked and len(stripped) <= 40 and _UNKNOWN.search(stripped):
        return {}, asked

    values = {}
    segment, obj = _segment_and_object(folded)
    if segment:
        values["segment"] = segment
    if obj:
        values["object"] = obj
    region = find_region(folded)
    if region:
        values["region"] = region
    for field, rule in (("power", _power), ("consumption", _consumption), ("price_category", _price_category),
                        ("meters", _meters)):
        value = rule(folded)
        if value:
            values[field] = value
    for field, rules in (("task", _TASK_RULES), ("product", _PRODUCT_RULES)):
        code = next((code for code, pattern in rules if pattern.search(folded)), None)
        if code:
            values[field] = code
    return values, None


def merge(state, values, source, unknown=None):
    """Новое непустое значение перекрывает старое, пустое не стирает. Меняет и возвращает state."""
    for field, value in values.items():
        if field in FIELDS and isinstance(value, str) and value.strip():
            state["values"][field] = value.strip()
            state["sources"][field] = source
            if field in state["unknown"]:
                state["unknown"].remove(field)
    if unknown and unknown not in state["unknown"] and not state["values"].get(unknown):
        state["unknown"].append(unknown)
    return state


def observe(state, text):
    """Правила по реплике клиента: обновлённая карточка (state меняется)."""
    values, unknown = extract(text, state.get("asked"))
    return merge(state, values, "rules", unknown)


# --- квалификация ---

def is_private(state):
    return state["values"].get("segment") == "private"


def key_fields(state):
    return KEY_FIELDS.get(state["values"].get("product"), KEY_FIELDS[None])


def completeness(state):
    keys = key_fields(state)
    return sum(1 for field in keys if state["values"].get(field)), len(keys)


def next_question(state):
    """Поле для уточнения: первое пустое ключевое поле, о котором клиент не сказал «не знаю»."""
    if is_private(state):
        return None
    for field in key_fields(state):
        if not state["values"].get(field) and field not in state["unknown"]:
            return field
    return None


def is_qualified(state):
    """Подобран продукт и известны хотя бы два параметра объекта."""
    values = state["values"]
    return bool(values.get("product")) and sum(1 for field in OBJECT_PARAMETERS if values.get(field)) >= 2


def display(field, value):
    if field == "segment":
        return SEGMENTS.get(value, value)
    if field == "product":
        return PRODUCTS.get(value, value)
    if field == "task":
        return TASKS.get(value, value)
    return value


def known_lines(state):
    return [f"{LABELS[field]}: {display(field, state['values'][field])}" for field in FIELDS if state["values"].get(field)]


def guidance(state, ask=True):
    """Указание консультанту к ответу по карточке; ask=False — без уточняющего вопроса (сравнение товаров)."""
    lines = []
    known = [f"{LABELS[f].lower()} — {display(f, state['values'][f])}" for f in FIELDS if state["values"].get(f)]
    if known:
        lines.append("Уже известно о клиенте: " + "; ".join(known) + ". Об этом не переспрашивай.")
    if is_private(state):
        lines.append(
            "Клиент — частное лицо. Вежливо объясни, что направление EnergyTool ориентировано на бизнес; "
            "на общий вопрос ответь по материалам. Не предлагай расчёт и заявку, не задавай вопросов об объекте."
        )
        return "\n".join(lines)
    field = next_question(state)
    if field and not ask:
        lines.append("Клиент сравнивает товары: уточняющих вопросов об объекте в этом ответе не задавай.")
    elif field:
        lines.append(f"Если уместно, закончи ответ одним коротким вопросом: {QUESTIONS[field]}.")
    else:
        lines.append("Ключевые сведения об объекте собраны: уточняющих вопросов о них не задавай.")
    return "\n".join(lines)


def quick_replies(state, answer, ask=True):
    """Событие быстрых ответов или None: только если ответ спрашивает и для поля есть варианты."""
    field = next_question(state) if ask else None
    if not field or field not in QUICK_REPLIES or "?" not in (answer or ""):
        return None
    variants = QUICK_REPLIES[field]
    if field == "power" and "670" not in answer and _OREM_TOPIC.search(answer):
        variants = POWER_OREM
    options = [title for title, _ in variants] + [UNKNOWN_OPTION]
    return {"type": "quick_replies", "field": field, "options": options}


def view(state):
    """Карточка для отладки, кабинета и заявки: поля с подписями, полнота, поле для уточнения."""
    known, total = completeness(state)
    ask = next_question(state)
    return {
        "fields": [
            {"key": field, "label": LABELS[field], "value": display(field, state["values"][field]),
             "source": state["sources"].get(field, "rules")}
            for field in FIELDS if state["values"].get(field)
        ],
        "known": known,
        "total": total,
        "key_fields": [{"key": field, "label": LABELS[field], "known": bool(state["values"].get(field))}
                       for field in key_fields(state)],
        "ask": {"key": ask, "label": LABELS[ask]} if ask else None,
        "unknown": [{"key": field, "label": LABELS[field]} for field in state["unknown"]],
        "private": is_private(state),
        "qualified": is_qualified(state),
    }


# --- уточнение моделью ---

REFINE_SYSTEM = """Ты заполняешь карточку клиента по диалогу с консультантом МТС EnergyTool.
Бери только то, что клиент сам сообщил в диалоге; ничего не угадывай. Неизвестное поле — пустая строка.
Контактные данные (телефон, почта, имена) в карточку не включай.

Верни только JSON без пояснений:
{"segment": "business (компания, предприятие), utility (сетевая или энергосбытовая организация), housing (управляющая компания, ТСЖ, СНТ, многоквартирный дом), private (частное лицо: частный дом, квартира, дача) или пустая строка",
 "object": "тип объекта коротко: производство, склад, торговый центр и т. п.",
 "region": "субъект РФ",
 "power": "присоединённая мощность с единицами, например 2 МВт",
 "price_category": "ценовая категория словом: первая, вторая, третья, четвёртая, пятая, шестая",
 "consumption": "месячный объём потребления с единицами",
 "meters": "приборы учёта и способ сбора показаний коротко",
 "task": "задача клиента коротко",
 "product": "orem (оптовый рынок), metering (платформа учёта), solar (солнечная станция), losses (поиск потерь), meter_reading (распознавание показаний по фото) или пустая строка"}"""

_JSON_OBJECT = re.compile(r"\{.*\}", re.DOTALL)
_CONTACTS = re.compile(r"\[(телефон|почта)\]|@|\d{6,}")


def _code(value, mapping):
    folded = _fold(value)
    for code, label in mapping.items():
        if folded == code or folded == _fold(label):
            return code
    return None


def accept(data):
    """Значения модели, прошедшие фильтр: только поля из перечня и допустимые значения."""
    if not isinstance(data, dict):
        return {}
    values = {}
    for field in FIELDS:
        raw = data.get(field)
        if not isinstance(raw, str):
            continue
        raw = " ".join(privacy.mask(raw).split())
        if not raw or len(raw) > MAX_TEXT or _CONTACTS.search(raw):
            continue
        if field == "segment":
            value = _code(raw, SEGMENTS)
        elif field == "product":
            value = _code(raw, PRODUCTS)
        elif field == "price_category":
            value = _category_value(raw)
        elif field == "power":
            # Диапазон из быстрых ответов — раньше числа: «до 670 кВт» не должно стать «670 кВт».
            value = next((v for _, v in QUICK_REPLIES["power"] + POWER_OREM if _fold(v) == _fold(raw)), None) or _power(_fold(raw))
        elif field == "consumption":
            value = raw if _CONSUMPTION.search(_fold(raw)) else None
        elif field == "region":
            value = find_region(raw) or raw
        elif field == "task":
            value = _code(raw, TASKS) or raw
        else:
            value = raw
        if value:
            values[field] = value
    return values


def transcript(messages):
    names = {"user": "Клиент", "assistant": "Консультант"}
    return "\n".join(
        f"{names.get(m['role'], 'Клиент')}: {privacy.mask(m['text'])}" for m in messages[-REFINE_TURNS:]
    )


def refine(client, messages, max_tokens=400, seconds=REFINE_SECONDS):
    """Значения карточки по обезличенному диалогу от модели; при сбое — пустой словарь."""
    raw = client.chat(
        [
            {"role": "system", "content": REFINE_SYSTEM},
            {"role": "user", "content": "Диалог:\n" + transcript(messages)},
        ],
        max_tokens=max_tokens,
        temperature=0.0,
        deadline=time.monotonic() + seconds,
    )
    match = _JSON_OBJECT.search(raw or "")
    return accept(json.loads(match.group(0))) if match else {}


def merge_refined(current, snapshot, values):
    """Значения модели поверх текущей карточки, кроме полей, изменившихся с момента снимка.

    Модель смотрела диалог на момент снимка; если клиент тем временем уточнил поле, оно новее.
    """
    fresh = {
        field: value for field, value in values.items()
        if current["values"].get(field) == snapshot["values"].get(field)
        and current["values"].get(field) != value
    }
    return merge(current, fresh, "model")
