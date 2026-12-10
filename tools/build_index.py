"""Файл готовых векторов фрагментов базы знаний и вопросов их разметки (embeddings-index.npz).

Считает только недостающие векторы, сохраняется после каждой пачки и при отказе 429
ждёт и продолжает — подходит для сервисов с жёсткими лимитами (бесплатный ключ).
Вопросы разметки берутся из CHUNK_ANNOTATIONS_FILE (по умолчанию data/chunk-annotations.json).

    python tools/build_index.py [--out PATH] [--batch 16] [--pause 2] [--wait 60]
    python tools/build_index.py --local [--out data/embeddings-index.npz]

Через API: адрес, ключ и модель — из окружения или .env (LLM_BASE_URL, LLM_API_KEY, EMB_MODEL).
--local: открытые веса BAAI/bge-m3 через sentence-transformers в отдельном окружении (в сабмит не входит;
около 2,3 ГБ на диске), векторы под ключом модели baai/bge-m3 — той же, что считает запросы на платформе.
"""

import argparse
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))

from annotations import DEFAULT_FILE, load_annotations, questions, text_digest  # noqa: E402
from kb_loader import load_chunks  # noqa: E402
from llm_client import LLMClient, LLMError  # noqa: E402
from retrieval import chunk_digest, index_path, load_index, save_index  # noqa: E402
from settings import Settings, load_env_file  # noqa: E402


def knowledge_base(data_dir):
    for root in (Path(data_dir), ROOT / data_dir):
        path = root / "knowledge-base.zip"
        if path.exists():
            return path
    raise SystemExit(f"Нет knowledge-base.zip в {data_dir}")


LOCAL_MODEL = "baai/bge-m3"


def build_local(out, vectors, pending, batch):
    from sentence_transformers import SentenceTransformer  # noqa: PLC0415  (только в окружении для векторов)

    encoder = SentenceTransformer("BAAI/bge-m3", device="cpu")
    for start in range(0, len(pending), batch):
        part = pending[start:start + batch]
        for text, vector in zip(part, encoder.encode(part, normalize_embeddings=True)):
            vectors[chunk_digest(LOCAL_MODEL, text)] = vector
        save_index(out, vectors)
        print(f"Сохранено, осталось {max(0, len(pending) - start - batch)}", flush=True)
    print(f"Готово: {out}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=None)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--pause", type=float, default=2.0)
    parser.add_argument("--wait", type=float, default=60.0)
    parser.add_argument("--local", action="store_true", help="считать открытыми весами bge-m3 локально")
    args = parser.parse_args()
    load_env_file(ROOT / ".env")
    os.environ.setdefault("CHUNK_ANNOTATIONS_FILE", str(ROOT / "data" / DEFAULT_FILE))
    settings = Settings.load()
    out = args.out or index_path()
    chunks = load_chunks(knowledge_base(settings.data_dir))
    annotations = load_annotations()
    extra = [q for c in chunks for q in questions(annotations.get(text_digest(c.text)))]
    model = LOCAL_MODEL if args.local else settings.emb_model
    vectors = load_index(out)
    texts = list(dict.fromkeys([c.text for c in chunks] + extra))
    pending = [text for text in texts if chunk_digest(model, text) not in vectors]
    print(f"Фрагментов {len(chunks)}, вопросов разметки {len(extra)}; в файле {len(texts) - len(pending)}, "
          f"посчитать {len(pending)}; модель {model}")
    if args.local:
        return build_local(out, vectors, pending, args.batch)
    client = LLMClient(settings, retries=0)
    while pending:
        batch = pending[:args.batch]
        try:
            fresh = client.embed(batch, batch_size=args.batch)
        except LLMError as exc:
            # Повторяем лимиты, сбои сервиса и сетевые ошибки (у них нет HTTP-статуса).
            if getattr(exc, "status", None) not in (None, 429, 500, 502, 503, 504):
                raise
            print(f"{exc}; жду {args.wait:.0f} с", flush=True)
            time.sleep(args.wait)
            continue
        for text, vector in zip(batch, fresh):
            vectors[chunk_digest(settings.emb_model, text)] = vector
        save_index(out, vectors)
        pending = pending[len(batch):]
        print(f"Сохранено, осталось {len(pending)}", flush=True)
        time.sleep(args.pause)
    client.close()
    print(f"Готово: {out}")


if __name__ == "__main__":
    main()
