"""Чтение архива базы знаний и разбиение документов на фрагменты по заголовкам."""

import re
import zipfile
from dataclasses import dataclass
from pathlib import PurePosixPath

MAX_CHUNK_CHARS = 1800
TARGET_CHUNK_CHARS = 1300

_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_RULE = re.compile(r"^\s*-{5,}\s*$")
_COLUMNS = re.compile(r"^\s*-+(?:\s+-+)+\s*$")
_LIST_ITEM = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+")
_LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")

# Разделы, которые подаются в каждый запрос генерации: подбор продукта и границы консультации.
_PINNED_DOC_MARKERS = ("product-map",)
_PINNED_HEADINGS = ("общие границы", "когда требуется специалист")


@dataclass(frozen=True)
class Chunk:
    index: int
    doc: str
    title: str
    path: tuple
    body: str

    @property
    def breadcrumb(self):
        return " > ".join((self.title,) + self.path)

    @property
    def text(self):
        return self.breadcrumb + "\n" + self.body


def _clean_inline(text):
    text = _LINK.sub(r"\1", text)
    text = text.replace("**", "").replace("__", "")
    text = re.sub(r"(?<=\d)--(?=\d)", "–", text)
    text = re.sub(r"\s-{2,3}\s", " — ", text)
    return text


def _cells(line, starts):
    line = line.expandtabs()
    bounds = starts + [None]
    return [line[bounds[i]:bounds[i + 1]].strip() for i in range(len(starts))]


def _table_rows(block_lines, starts):
    """Строки таблицы pandoc: записи разделены пустыми строками, ячейки многострочные."""
    rows, current = [], None
    for line in block_lines + [""]:
        if not line.strip():
            if current:
                rows.append([" ".join(parts) for parts in current])
            current = None
            continue
        if current is None:
            current = [[] for _ in starts]
        for column, cell in enumerate(_cells(line, starts)):
            if cell:
                current[column].append(cell)
    return rows


def _convert_tables(lines):
    """Заменяет таблицы pandoc строками «заголовок: значение» и убирает линии-разделители."""
    out, i, total = [], 0, len(lines)
    while i < total:
        line = lines[i]
        if _RULE.match(line):
            j = i + 1
            while j < total and j - i <= 6 and lines[j].strip() and not _COLUMNS.match(lines[j]):
                j += 1
            end = None
            if j < total and _COLUMNS.match(lines[j]):
                end = next((k for k in range(j + 1, total) if _RULE.match(lines[k])), None)
            if end is None:
                i += 1  # обычная горизонтальная линия
                continue
            starts = [m.start() for m in re.finditer(r"-+", lines[j].expandtabs())]
            header = _table_rows(lines[i + 1:j], starts)
            names = header[0] if header else [""] * len(starts)
            for row in _table_rows(lines[j + 1:end], starts):
                pairs = [f"{name}: {cell}" if name else cell for name, cell in zip(names, row) if cell]
                out.append("- " + "; ".join(pairs))
            out.append("")
            i = end + 1
            continue
        if _COLUMNS.match(line):
            # Таблица без заголовка: строки до следующей линии столбцов.
            end = next((k for k in range(i + 1, total) if _COLUMNS.match(lines[k]) or _RULE.match(lines[k])), None)
            if end is not None:
                starts = [m.start() for m in re.finditer(r"-+", line.expandtabs())]
                for row in _table_rows(lines[i + 1:end], starts):
                    out.append("- " + " — ".join(cell for cell in row if cell))
                out.append("")
                i = end + 1
                continue
            i += 1
            continue
        out.append(line)
        i += 1
    return out


def _unwrap(lines):
    """Склеивает строки, перенесённые по ширине; пункт списка и абзац — отдельная строка."""
    out, current = [], None
    for line in lines:
        stripped = line.strip()
        if not stripped:
            if current:
                out.append(current)
            current = None
        elif _LIST_ITEM.match(line):
            if current:
                out.append(current)
            current = "- " + _LIST_ITEM.sub("", line).strip()
        elif current is None:
            current = stripped
        else:
            current += " " + stripped
    if current:
        out.append(current)
    return [_clean_inline(item) for item in out]


def _split_long(paragraphs):
    """Делит длинный раздел на части по границам абзацев."""
    body = "\n".join(paragraphs)
    if len(body) <= MAX_CHUNK_CHARS:
        return [body] if body else []
    parts, current, size = [], [], 0
    for paragraph in paragraphs:
        if current and size + len(paragraph) > TARGET_CHUNK_CHARS:
            parts.append("\n".join(current))
            current, size = [], 0
        current.append(paragraph)
        size += len(paragraph) + 1
    if current:
        parts.append("\n".join(current))
    return parts


def split_document(name, text):
    """Возвращает список (title, path, body) для одного документа."""
    lines = _convert_tables(text.replace("\r\n", "\n").replace("\r", "\n").split("\n"))
    title = PurePosixPath(name).stem
    has_title = False
    stack, sections, buffer = [], [], []

    def flush():
        for body in _split_long(_unwrap(buffer)):
            sections.append((tuple(heading for _, heading in stack), body))
        buffer.clear()

    for line in lines:
        match = _HEADING.match(line)
        if not match:
            buffer.append(line)
            continue
        flush()
        level, heading = len(match.group(1)), _clean_inline(match.group(2))
        if level == 1 and not has_title:
            title, has_title = heading, True
            continue
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, heading))
    flush()
    return [(title, path, body) for path, body in sections]


def load_chunks(zip_path):
    chunks = []
    with zipfile.ZipFile(zip_path) as archive:
        for name in sorted(archive.namelist()):
            if name.startswith("__MACOSX/") or PurePosixPath(name).suffix.lower() not in (".md", ".txt"):
                continue
            text = archive.read(name).decode("utf-8-sig", errors="replace")
            for title, path, body in split_document(name, text):
                chunks.append(Chunk(len(chunks), name, title, path, body))
    if not chunks:
        raise ValueError("База знаний не содержит непустых файлов .md или .txt")
    return chunks


def pinned_chunks(chunks):
    """Фрагменты, которые всегда входят в контекст генерации."""
    result = []
    for chunk in chunks:
        doc = chunk.doc.lower()
        headings = " ".join(chunk.path).lower()
        if any(marker in doc for marker in _PINNED_DOC_MARKERS) or any(h in headings for h in _PINNED_HEADINGS):
            result.append(chunk)
    return result


def outline(chunks, limit=3500):
    """Оглавление базы: документ и его разделы верхнего уровня — словарь терминов для анализа запроса."""
    by_title = {}
    for chunk in chunks:
        headings = by_title.setdefault(chunk.title, [])
        if chunk.path and chunk.path[0] not in headings:
            headings.append(chunk.path[0])
    lines = [f"{title}: " + "; ".join(headings) for title, headings in by_title.items()]
    return "\n".join(lines)[:limit]
