"""Разметка фрагментов базы знаний и готовые векторы из архива сабмита.

Разметка (краткое содержание, ключевые слова, формулировки клиента, вопросы, продукты) готовится офлайн
tools/annotate_chunks.py только по тексту фрагмента и нужна поиску: в промпт генерации она не попадает.
Сопоставление — по хешу текста фрагмента: изменившийся фрагмент разметку не получает.

Источники: модуль kb_annotations.py в корне сабмита (сборка кладёт его из data/chunk-annotations.json)
или JSON по пути CHUNK_ANNOTATIONS_FILE. Векторы — модуль kb_vectors.py (npz в base64) поверх файла индекса.
"""

import base64
import hashlib
import io
import json
import os
import sys

import numpy as np

FIELDS = ("summary", "keywords", "phrasings", "questions", "products")
DEFAULT_FILE = "chunk-annotations.json"


def log(message):
    print(message, file=sys.stderr, flush=True)


def text_digest(text):
    """Ключ разметки: хеш текста фрагмента (хлебные крошки и тело)."""
    return hashlib.sha1(text.encode("utf-8")).hexdigest()


def clean(item):
    """Запись разметки в единой форме: строка summary и списки строк; мусор отбрасывается."""
    if not isinstance(item, dict):
        return None
    result = {"summary": str(item.get("summary") or "").strip()}
    for key in FIELDS[1:]:
        values = item.get(key) or []
        values = [values] if isinstance(values, str) else values
        result[key] = [str(value).strip() for value in values if str(value).strip()]
    return result if any(result.values()) else None


def load_annotations():
    """Словарь хеш текста -> разметка; пустой, если источников нет."""
    raw = {}
    try:
        import kb_annotations  # noqa: PLC0415  (модуль есть только в архиве сабмита)
        raw = kb_annotations.ANNOTATIONS
    except ImportError:
        path = os.getenv("CHUNK_ANNOTATIONS_FILE", "").strip()
        if path:
            try:
                with open(path, encoding="utf-8") as file:
                    raw = json.load(file).get("items", {})
            except (OSError, ValueError, AttributeError) as exc:
                log(f"Разметка фрагментов не прочитана ({type(exc).__name__}); поиск без разметки")
    items = {digest: clean(item) for digest, item in (raw or {}).items()}
    return {digest: item for digest, item in items.items() if item}


def search_text(item):
    """Текст разметки для лексических каналов."""
    if not item:
        return ""
    parts = [item["summary"], ", ".join(item["keywords"]), "; ".join(item["phrasings"]),
             " ".join(item["questions"]), ", ".join(item["products"])]
    return "\n".join(part for part in parts if part)


RERANK_QUESTIONS_LABEL = "Отвечает на вопросы:"


def rerank_text(text, item, limit):
    """Документ реранкера: краткое содержание, текст фрагмента, вопросы разметки — не длиннее limit.

    Текст фрагмента сохраняется первым; на разметку идёт только оставшееся место, вопросы — целиком.
    Без разметки — текст фрагмента, как раньше.
    """
    body = text[:limit]
    if not item:
        return body
    room = limit - len(body)
    prefix = item["summary"] + "\n" if item["summary"] and len(item["summary"]) + 1 <= room else ""
    room -= len(prefix)
    suffix = ""
    for question in item["questions"]:
        piece = ("\n" + RERANK_QUESTIONS_LABEL if not suffix else "") + " " + question
        if len(piece) > room:
            break
        suffix += piece
        room -= len(piece)
    return prefix + body + suffix


def questions(item):
    """Вопросы клиента, на которые отвечает фрагмент: отдельные векторы плотного канала."""
    return list(item["questions"]) if item else []


def encode_vectors(vectors):
    """Словарь ключ -> вектор в строку base64 (npz, float16) для модуля kb_vectors.py."""
    digests = sorted(vectors)
    buffer = io.BytesIO()
    np.savez_compressed(buffer, digests=np.array(digests),
                        vectors=np.stack([np.asarray(vectors[d], dtype=np.float32) for d in digests]).astype(np.float16))
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def decode_vectors(data):
    """Обратное к encode_vectors; пустой словарь при повреждённых данных."""
    try:
        with np.load(io.BytesIO(base64.b64decode(data)), allow_pickle=False) as npz:
            return dict(zip(npz["digests"].tolist(), npz["vectors"].astype(np.float32)))
    except (ValueError, KeyError, OSError):
        return {}


def packaged_vectors():
    """Векторы из модуля kb_vectors.py (корень сабмита); пустой словарь, если модуля нет."""
    try:
        import kb_vectors  # noqa: PLC0415
    except ImportError:
        return {}
    return decode_vectors(kb_vectors.DATA)
