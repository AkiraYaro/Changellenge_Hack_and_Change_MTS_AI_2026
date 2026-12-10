"""Токенизация, стемминг, синонимы и разбор чисел для русского текста."""

import re
from decimal import Decimal

WORD = re.compile(r"[0-9a-zа-я]+")

STOP_WORDS = frozenset(
    "и в во не на с со по к ко у о об от до за из для что как это так же ли бы а но или "
    "мы вы он она они оно я ты мне нам вам вас нас его ее их наш ваш мой свой "
    "то там тут вот уже еще ещё если при чем чём чтобы когда где да нет ну "
    "быть есть был была были будет можно нужно надо очень вообще".split()
)

# Окончания, отсортированные по длине: отрезается самое длинное подходящее.
_ENDINGS = sorted(
    "иями ями ами иях ией ого его ому ему ыми ими ешь ишь ете ите уют яют "
    "ая яя ое ее ые ие ый ий ой ей ом ем ам ям ах ях ов ев ую юю ия ья ию ью "
    "ть ет ют ут ит ят ат им ла ло ли ся сь "
    "а я о е ы и у ю ь й".split(),
    key=len,
    reverse=True,
)

# Разговорная лексика клиента -> термины базы знаний (для лексического поиска).
_SYNONYMS = (
    (r"\bсвет\w*|электричеств", "электроэнергия"),
    (r"счетчик", "прибор учёта"),
    (r"оптов|\bопт\b|орэм", "оптовый рынок ОРЭМ"),
    (r"солнц|солнечн|панел|\bсэс\b", "солнечная электростанция"),
    (r"вору|воровств|краж|крадут|хищен|левы\w+ подключ", "хищение коммерческие потери"),
    (r"фото|снимок|сфотограф", "распознавание показаний по фотографии"),
    (r"аскуэ|кабинет|дистанционн|удаленн", "платформа учёта автоматизированный сбор показаний"),
    (r"батаре|аккумулятор|накопител|резерв|отключени\w* (света|электр)", "гибридная станция накопители"),
    (r"тариф|ценов\w+ категори", "ценовая категория тариф"),
    (r"\bснт\b|садовод|дачн", "СНТ садоводческое товарищество"),
    (r"сколько стоит|\bцен[аыу]\b|стоимост|дорого|расценк", "стоимость цена"),
    (r"окуп|выгод", "окупаемость экономический эффект"),
)
_SYNONYMS = tuple((re.compile(pattern), extra) for pattern, extra in _SYNONYMS)

_NUMBER = re.compile(r"\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?")


def normalize(text):
    return text.lower().replace("ё", "е")


def stem(word):
    if len(word) <= 3 or word.isdigit():
        return word
    for ending in _ENDINGS:
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            return word[: -len(ending)]
    return word


def tokens(text):
    """Стеммированные токены без стоп-слов."""
    return [stem(word) for word in WORD.findall(normalize(text)) if word not in STOP_WORDS]


def expand_query(text):
    """Добавляет к запросу термины базы для разговорных слов клиента."""
    normalized = normalize(text)
    extras = [extra for pattern, extra in _SYNONYMS if pattern.search(normalized)]
    return text + " " + " ".join(extras) if extras else text


def numbers(text):
    """Множество чисел текста в каноническом виде: '25 000' -> '25000', '0,5' -> '0.5'."""
    found = set()
    for raw in _NUMBER.findall(text):
        value = re.sub(r"[   ]", "", raw).replace(",", ".")
        if "." in value:
            value = value.rstrip("0").rstrip(".")
        found.add(value)
    return found


# Множитель сразу после числа: «25 тыс.», «1,5 млн», «2 миллиарда».
_SCALE = re.compile(r"\s*(тыс|млн|млрд|миллион|миллиард)[а-яё]*\.?", re.IGNORECASE)
_SCALES = (("тыс", 1000), ("млн", 10 ** 6), ("миллион", 10 ** 6), ("млрд", 10 ** 9), ("миллиард", 10 ** 9))
# Связка чисел диапазона, у которых множитель и единица общие: «1–5 тыс.», «от 3 до 5 лет».
_RANGE_LINK = re.compile(r"\s*(?:[-–—]|до|или|и)\s*", re.IGNORECASE)
# Единица измерения сразу после числа: с ней однозначное число тоже проверяется.
_UNIT = re.compile(
    r"\s*(?:%|₽|процент|руб|[кмг]?вт|год|года|лет|месяц|мес\b|недел|дн[еяи]|день|час|ч\b|минут|мин\b|раз|кв\.?\s*м|м²)",
    re.IGNORECASE,
)
# Однозначные числа словами в источнике: «три года» подтверждает «3 года».
_NUMBER_WORDS = re.compile(
    r"\b(?:(один|одна|одно|одного|одной)|(два|две|двух)|(три|тр[её]х)|(четыре|четыр[её]х)|(пять|пяти)|"
    r"(шесть|шести)|(семь|семи)|(восемь|восьми)|(девять|девяти)|(десять|десяти))\b",
    re.IGNORECASE,
)


def _canonical(raw):
    value = re.sub(r"[   ]", "", raw).replace(",", ".")
    if "." in value:
        value = value.rstrip("0").rstrip(".")
    return value


def _scaled(value, factor):
    return format((Decimal(value) * factor).normalize(), "f")


def number_items(text):
    """Числа текста по порядку: [значение как написано, значения с учётом множителя, есть ли единица или множитель].

    Множитель и единица после второго числа диапазона относятся и к первому: «от 1 до 5 тыс.» даёт 1000 и 5000
    (первое число сохраняет и значение как написано).
    """
    items = []
    previous_end = None
    for match in _NUMBER.finditer(text):
        raw = _canonical(match.group())
        rest = text[match.end():]
        scale = _SCALE.match(rest)
        unit = bool(scale or _UNIT.match(rest))
        values = {raw}
        linked = items and previous_end is not None and _RANGE_LINK.fullmatch(text[previous_end:match.start()])
        if scale:
            factor = next(factor for stem, factor in _SCALES if scale.group(1).lower().startswith(stem))
            values = {_scaled(raw, factor)}
            if linked and items[-1][1] == {items[-1][0]}:
                items[-1][1].add(_scaled(items[-1][0], factor))
        if linked and unit:
            items[-1][2] = True
        items.append([raw, values, unit])
        previous_end = match.end()
    return items


def _unsupported_strict(answer, sources):
    known = set()
    for _, values, _ in number_items(sources):
        known |= values
    for match in _NUMBER_WORDS.finditer(sources):
        known.add(str(next(i for i, group in enumerate(match.groups(), 1) if group)))
    missing = set()
    for raw, values, unit in number_items(answer):
        if values & known or (raw.isdigit() and len(raw) == 1 and not unit):
            continue
        missing.add(raw)
    return missing


def unsupported_numbers(answer, sources, strict=False):
    """Числа ответа, которых нет в источниках. Однозначные целые не проверяются.

    strict (параметр варианта strict_numbers): значения сравниваются с учётом множителя «тыс./млн/млрд»,
    однозначное число проверяется, если за ним единица измерения или множитель. Возвращаются значения
    как написано в ответе (как у numbers), чтобы drop_sentences_with_numbers нашёл их предложения.
    """
    if strict:
        return _unsupported_strict(answer, sources)
    known = numbers(sources)
    missing = set()
    for value in numbers(answer):
        if value in known or (value.isdigit() and len(value) == 1):
            continue
        # «25 тысяч» вместо «25 000», «1 млн» вместо «1 000 000».
        if value.isdigit() and (value + "000" in known or value + "000000" in known):
            continue
        missing.add(value)
    return missing


def word_count(text):
    return len(text.split())


# Отказ «по материалам»: модель пишет, что сведений нет или подтвердить не может.
_REFUSAL = re.compile(
    r"(?:в\s+(?:предоставленных\s+|наших\s+|моих\s+)?материалах\s+(?:нет|не\s+(?:указан|описан|сказано|упомина))"
    r"|не\s+мо(?:гу|жем)\s+(?:точно\s+)?подтвердить|подтвердить[^.!?]{0,60}?не\s+мо(?:гу|жем)"
    r"|нет\s+(?:подтвержд[её]нной\s+|точной\s+)?(?:информации|сведений)\b"
    r"|нет\s+(?:подтвержд[её]нных\s+|точных\s+)?данных\s+(?:о|об|про|по)\b)",
    re.IGNORECASE,
)


def is_refusal(text):
    return bool(_REFUSAL.search(text or ""))


# Граница предложения: знак конца и следующее слово с заглавной буквы, цифры или кавычки.
_SENTENCE_END = re.compile(r"(?<=[.!?…])\s+(?=[A-ZА-ЯЁ0-9«\"(])")


def sentences(text):
    return [part.strip() for part in _SENTENCE_END.split(text.strip()) if part.strip()]


def drop_sentences_with_numbers(text, values):
    """Текст без предложений, где есть одно из чисел values (в каноническом виде, как у numbers)."""
    return " ".join(sentence for sentence in sentences(text) if not numbers(sentence) & set(values))


def shorten(text, limit):
    """Обрезка по границам предложений до limit слов; последний вопрос ответа сохраняется.

    Первое предложение остаётся всегда, даже если оно одно длиннее порога.
    """
    if word_count(text) <= limit:
        return text
    parts = _SENTENCE_END.split(text.strip())
    question = parts[-1] if len(parts) > 1 and parts[-1].rstrip().endswith("?") else ""
    body = parts[:-1] if question else parts
    budget = limit - word_count(question)
    kept = []
    for sentence in body:
        if kept and word_count(" ".join(kept + [sentence])) > budget:
            break
        kept.append(sentence)
    return " ".join(kept + ([question] if question else []))
