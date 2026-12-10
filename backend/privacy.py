"""Персональные данные: обезличивание текста перед моделью, разбор и проверка телефона."""

import re

PHONE_MARK = "[телефон]"
EMAIL_MARK = "[почта]"

# Российский номер: +7 / 7 / 8 и десять цифр с привычными разделителями, либо десять цифр мобильного с 9.
_PHONE = re.compile(
    r"(?<![\d+])(?:(?:\+7|7|8)[\s\-(]{0,3}\d{3}|\(?9\d{2})[\s\-)]{0,3}\d{3}[\s\-]{0,2}\d{2}[\s\-]{0,2}\d{2}(?!\d)"
)
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def mask(text):
    """Текст без телефонов и адресов почты: в таком виде реплики уходят в модель."""
    return _EMAIL.sub(EMAIL_MARK, _PHONE.sub(PHONE_MARK, text))


def normalize_phone(raw):
    """Номер в виде +7XXXXXXXXXX. ValueError с понятной причиной, если номер некорректен."""
    if re.search(r"[^\d\s()+\-.]", raw or ""):
        raise ValueError("В номере допустимы только цифры, пробелы, скобки, дефисы и знак «+»")
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 10:
        digits = "7" + digits
    if len(digits) != 11:
        raise ValueError("В номере должно быть 11 цифр, например +7 900 000-00-00")
    if digits[0] not in "78":
        raise ValueError("Номер должен начинаться с +7 или 8")
    return "+7" + digits[1:]


def find_phone(text):
    """Первый номер телефона в тексте в нормализованном виде или None."""
    match = _PHONE.search(text or "")
    if not match:
        return None
    try:
        return normalize_phone(match.group(0))
    except ValueError:
        return None
