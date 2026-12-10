"""Выгрузка заявок и журнала вопросов без ответа в CSV для табличного редактора.

Разделитель «;» и BOM (добавляется при отдаче): Excel открывает кириллицу без мастера импорта.
"""

import csv
import io
import re

from . import card as client_card
from .leads import summary_text

_SAFE_NUMBER = re.compile(r"^[+-][\d\s()\-]+$")


def _cell(value):
    """Текст, который табличный редактор не примет за формулу."""
    text = "" if value is None else str(value)
    if text[:1] in ("=", "@", "\t", "\r") or (text[:1] in ("+", "-") and not _SAFE_NUMBER.match(text)):
        return "'" + text
    return text


def _table(header, rows):
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", lineterminator="\r\n")
    writer.writerow(header)
    for row in rows:
        writer.writerow([_cell(value) for value in row])
    return buffer.getvalue()


def leads_csv(leads):
    fields = client_card.FIELDS
    header = ["Номер", "Дата", "ФИО", "Телефон", "Компания", "Полнота квалификации",
              *(client_card.LABELS[field] for field in fields), "Резюме", "Сессия"]
    rows = []
    for lead in leads:
        card = lead.get("card") or {}
        values = {item["key"]: item["value"] for item in card.get("fields", [])}
        completeness = f"{card.get('known', 0)} из {card.get('total', 0)}" if card.get("total") else ""
        rows.append([
            lead["id"], lead["created_at"], lead["full_name"], lead["phone"], lead["company"], completeness,
            *(values.get(field, "") for field in fields), summary_text(lead["summary"]), lead["session_id"],
        ])
    return _table(header, rows)


def gaps_csv(gaps):
    header = ["Дата", "Вопрос", "Переформулировка", "Причина", "Найдено фрагментов", "Сессия"]
    rows = [
        [gap["created_at"], gap["question"], gap["standalone"], gap["reason_label"], gap["found"], gap["session_id"]]
        for gap in gaps
    ]
    return _table(header, rows)
