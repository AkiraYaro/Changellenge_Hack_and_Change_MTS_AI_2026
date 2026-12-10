"""Разметка фрагментов базы знаний моделью (Codex CLI) для поиска: data/chunk-annotations.json.

Модель видит только текст фрагмента и его место в документе — демо-вопросов и эталонов не видит.
Для каждого фрагмента: краткое содержание, ключевые слова и синонимы, разговорные формулировки клиента,
вопросы, на которые фрагмент отвечает, продукты. Строки с числами, которых нет во фрагменте, отбрасываются.
Ключ записи — хеш текста фрагмента; уже размеченные фрагменты пропускаются, файл сохраняется после каждой пачки.

    python tools/annotate_chunks.py [--model gpt-6.1-sol] [--effort medium] [--batch 4] [--workers 6] [--limit N]
"""

import argparse
import datetime
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))
sys.path.insert(0, str(ROOT / "tools"))

from annotations import DEFAULT_FILE, clean, text_digest  # noqa: E402
from build_index import knowledge_base  # noqa: E402
from codex_proxy import codex_answer  # noqa: E402
from kb_loader import load_chunks  # noqa: E402

OUT = ROOT / "data" / DEFAULT_FILE
NUMBER = re.compile(r"\d+(?:[.,]\d+)?")

PROMPT = """Ты размечаешь фрагменты базы знаний для поиска в чат-боте консультанта МТС EnergyTool (энергетика для бизнеса).
Клиенты пишут коротко и разговорно, часто другими словами, чем написано в базе. Разметка поможет найти нужный фрагмент.

Для каждого фрагмента ниже верни:
- summary — одно-два предложения: о чём фрагмент и на какой вопрос он отвечает;
- keywords — 8–15 ключевых слов и словосочетаний: термины фрагмента, их синонимы, сокращения и полные названия, разговорные варианты;
- phrasings — 3–6 коротких формулировок, как клиент назвал бы эту тему своими словами (без терминов базы);
- questions — 3–5 вопросов клиента, на которые этот фрагмент даёт ответ; разные по форме: короткий, разговорный, с контекстом бизнеса клиента;
- products — названия продуктов или услуг, к которым относится фрагмент (пустой список, если нет).

Правила:
- опирайся только на текст фрагмента; не добавляй фактов, которых в нём нет;
- не пиши чисел, которых нет во фрагменте (лучше вовсе без чисел);
- вопросы — те, на которые ответ действительно есть во фрагменте;
- всё по-русски.

Верни только JSON без пояснений: {"items": [{"id": <номер фрагмента>, "summary": "...", "keywords": [...], "phrasings": [...], "questions": [...], "products": [...]}]}

Фрагменты:
"""


def render(chunks):
    return PROMPT + "\n\n".join(f"<fragment id={chunk.index}>\n{chunk.text}\n</fragment>" for chunk in chunks)


def parse(answer):
    start, end = answer.find("{"), answer.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("в ответе нет JSON")
    return json.loads(answer[start:end + 1]).get("items") or []


def grounded(item, text):
    """Убирает строки с числами, которых нет в тексте фрагмента."""
    known = {number.replace(",", ".") for number in NUMBER.findall(text)}

    def ok(value):
        return all(number.replace(",", ".") in known for number in NUMBER.findall(value))

    item = dict(item)
    if not ok(item["summary"]):
        item["summary"] = ""
    for key in ("keywords", "phrasings", "questions", "products"):
        item[key] = [value for value in item[key] if ok(value)]
    return item


def annotate(batch, model, effort, attempts=2):
    by_id = {chunk.index: chunk for chunk in batch}
    for attempt in range(attempts):
        try:
            result = {}
            for raw in parse(codex_answer(render(batch), model, effort)):
                chunk = by_id.get(int(raw.get("id", -1)))
                item = clean(raw)
                if chunk is not None and item:
                    result[text_digest(chunk.text)] = {**grounded(item, chunk.text), "doc": chunk.doc,
                                                       "section": chunk.breadcrumb}
            return result
        except Exception as exc:  # повтор пачки, затем пропуск — её доразметит следующий запуск
            print(f"Пачка {list(by_id)}: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
            time.sleep(3 * (attempt + 1))
    return {}


def main():
    parser = argparse.ArgumentParser(description="Разметка фрагментов для поиска")
    parser.add_argument("--model", default="gpt-6.1-sol")
    parser.add_argument("--effort", default="medium")
    parser.add_argument("--batch", type=int, default=4)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--limit", type=int, default=0, help="разметить не больше N фрагментов (проба)")
    parser.add_argument("--data-dir", default="data")
    parser.add_argument("--out", default=str(OUT))
    args = parser.parse_args()

    out = Path(args.out)
    chunks = load_chunks(knowledge_base(args.data_dir))
    store = json.loads(out.read_text(encoding="utf-8")) if out.is_file() else {"items": {}}
    items = store.setdefault("items", {})
    pending = [chunk for chunk in chunks if text_digest(chunk.text) not in items]
    if args.limit:
        pending = pending[:args.limit]
    print(f"Фрагментов {len(chunks)}, размечено {len(chunks) - len(pending)}, к разметке {len(pending)}; "
          f"модель {args.model} ({args.effort})", flush=True)
    lock = threading.Lock()

    def save():
        store.update(model=args.model, updated=datetime.datetime.now().isoformat(timespec="seconds"))
        temporary = out.with_suffix(".tmp")
        temporary.write_text(json.dumps(store, ensure_ascii=False, indent=1), encoding="utf-8")
        temporary.replace(out)

    batches = [pending[i:i + args.batch] for i in range(0, len(pending), args.batch)]
    done = 0
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(annotate, batch, args.model, args.effort) for batch in batches]
        for future in as_completed(futures):
            result = future.result()
            with lock:
                items.update(result)
                done += len(result)
                save()
            print(f"Размечено {done} из {len(pending)}", flush=True)
    missing = sum(1 for chunk in chunks if text_digest(chunk.text) not in items)
    print(f"Готово: {out}; без разметки {missing}" + (" — запустите ещё раз" if missing else ""))


if __name__ == "__main__":
    main()
