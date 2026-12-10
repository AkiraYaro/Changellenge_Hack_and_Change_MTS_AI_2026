"""Гибридный поиск по фрагментам: BM25 + символьные n-граммы + эмбеддинги, слияние RRF, реранжирование.

Если есть готовая разметка фрагментов (core/annotations.py), она дополняет текст лексических каналов,
а вопросы разметки — отдельные векторы плотного канала: балл фрагмента — лучший из его векторов.
"""

import hashlib
import math
import os
import sys
import threading
import time
from collections import Counter
from dataclasses import dataclass, field

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer

from annotations import load_annotations, packaged_vectors, questions, rerank_text, search_text, text_digest
from llm_client import error_kind
from text_utils import expand_query, normalize, tokens
from variant import VARIANT

RRF_K = 60
CHANNEL_DEPTH = 30
RERANK_DOC_CHARS = 1800
WEIGHTS = {"bm25": 1.0, "ngram": 0.6, "dense": 1.0}


INDEX_FILE_NAME = "embeddings-index.npz"


def log(message):
    print(message, file=sys.stderr, flush=True)


def chunk_digest(model, text):
    """Ключ вектора в файле индекса: модель эмбеддингов и текст фрагмента."""
    return hashlib.sha1((model.strip().lower() + "\n" + text).encode("utf-8")).hexdigest()


def index_path():
    """Файл готовых векторов: EMBEDDINGS_FILE или embeddings-index.npz рядом с модулем (корень сабмита)."""
    return os.getenv("EMBEDDINGS_FILE", "").strip() or os.path.join(os.path.dirname(os.path.abspath(__file__)), INDEX_FILE_NAME)


def load_index(path):
    """Векторы из файла по ключам chunk_digest; пустой словарь, если файла нет или он повреждён."""
    try:
        with np.load(path, allow_pickle=False) as data:
            return dict(zip(data["digests"].tolist(), data["vectors"].astype(np.float32)))
    except (OSError, KeyError, ValueError):
        return {}


def save_index(path, vectors):
    """Атомарная запись словаря ключ -> вектор."""
    digests = sorted(vectors)
    temporary = path + ".tmp.npz"
    np.savez_compressed(temporary, digests=np.array(digests), vectors=np.stack([vectors[d] for d in digests]).astype(np.float32))
    os.replace(temporary, path)


class BM25:
    def __init__(self, documents, k1=1.5, b=0.75):
        self.k1, self.b = k1, b
        self.size = len(documents)
        lengths = np.array([len(doc) for doc in documents], dtype=np.float32)
        self.norm = k1 * (1 - b + b * lengths / max(float(lengths.mean()), 1.0))
        postings = {}
        for doc_id, doc in enumerate(documents):
            for term, count in Counter(doc).items():
                postings.setdefault(term, []).append((doc_id, count))
        self.postings = {}
        for term, entries in postings.items():
            ids = np.array([doc_id for doc_id, _ in entries], dtype=np.int32)
            counts = np.array([count for _, count in entries], dtype=np.float32)
            idf = math.log(1 + (self.size - len(entries) + 0.5) / (len(entries) + 0.5))
            self.postings[term] = (ids, counts, idf)

    def scores(self, query_tokens):
        scores = np.zeros(self.size, dtype=np.float32)
        for term in set(query_tokens):
            entry = self.postings.get(term)
            if entry is None:
                continue
            ids, counts, idf = entry
            scores[ids] += idf * counts * (self.k1 + 1) / (counts + self.norm[ids])
        return scores


@dataclass
class Hit:
    chunk: object
    fusion: float
    rerank: float = None


@dataclass
class SearchResult:
    hits: list
    used_dense: bool = False
    used_rerank: bool = False
    timings: dict = field(default_factory=dict)
    errors: list = field(default_factory=list)  # (этап, вид сбоя)


class Retriever:
    def __init__(self, chunks, client=None, deadline=None):
        self.chunks = chunks
        self.client = client
        lexical = VARIANT.get("chunk_annotations", False)
        needed = lexical or VARIANT.get("rerank_annotations", False) or VARIANT.get("annotation_vectors", False)
        annotations = load_annotations() if needed else {}
        self.annotations = [annotations.get(text_digest(chunk.text)) for chunk in chunks]
        self._positions = {id(chunk): i for i, chunk in enumerate(chunks)}
        if annotations:
            log(f"Разметка фрагментов: {sum(1 for item in self.annotations if item)} из {len(chunks)}")
        texts = [chunk.text + "\n" + search_text(item if lexical else None) for chunk, item in zip(chunks, self.annotations)]
        self.bm25 = BM25([tokens(text) for text in texts])
        self.vectorizer = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), sublinear_tf=True)
        self.ngram_matrix = self.vectorizer.fit_transform([normalize(text) for text in texts])
        self.embeddings = None
        self.owners = None  # номер фрагмента для каждой строки self.embeddings
        self._query_cache = {}
        self._cache_lock = threading.Lock()
        if client is not None:
            self.build_embeddings(deadline)

    def build_embeddings(self, deadline=None):
        """Строит плотный индекс; при сбое поиск остаётся лексическим. Можно вызвать повторно."""
        try:
            model = getattr(getattr(self.client, "settings", None), "emb_model", "")
            cached = {**load_index(index_path()), **packaged_vectors()}
            vectors = self._vectors(model, [chunk.text for chunk in self.chunks], cached, deadline, "фрагментов")
            owners = list(range(len(self.chunks)))
        except Exception as exc:
            log(f"Эмбеддинги базы недоступны ({exc}); поиск без плотного канала")
            return self.embeddings is not None
        extra = [(i, question) for i, item in enumerate(self.annotations) for question in questions(item)]
        if extra and VARIANT.get("annotation_vectors", False):
            try:  # векторы вопросов разметки — дополнение: без них плотный канал работает по фрагментам
                vectors += self._vectors(model, [text for _, text in extra], cached, deadline, "вопросов разметки")
                owners += [i for i, _ in extra]
            except Exception as exc:
                log(f"Векторы вопросов разметки недоступны ({exc}); плотный канал по фрагментам")
        self.embeddings = self._normalized(vectors)
        self.owners = np.asarray(owners, dtype=np.int32)
        return True

    def _vectors(self, model, texts, cached, deadline, label):
        """Векторы текстов: готовые из индекса, недостающие — через API."""
        digests = [chunk_digest(model, text) for text in texts]
        missing = [i for i, digest in enumerate(digests) if digest not in cached]
        fresh = dict(zip(missing, self.client.embed([texts[i] for i in missing], deadline=deadline))) if missing else {}
        log(f"Векторы {label}: готовых {len(texts) - len(missing)}, посчитано {len(missing)}")
        return [fresh[i] if i in fresh else cached[digest] for i, digest in enumerate(digests)]

    def _dense_scores(self, vector):
        """Балл фрагмента в плотном канале — лучшее сходство среди его векторов."""
        similarities = self.embeddings @ vector
        if len(similarities) == len(self.chunks):
            return similarities
        scores = np.full(len(self.chunks), -np.inf, dtype=np.float32)
        np.maximum.at(scores, self.owners, similarities)
        return scores

    @staticmethod
    def _normalized(vectors):
        matrix = np.asarray(vectors, dtype=np.float32)
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        return matrix / np.where(norms == 0, 1.0, norms)

    def _embed_queries(self, queries, deadline):
        with self._cache_lock:
            missing = [query for query in queries if query not in self._query_cache]
        if missing:
            vectors = self._normalized(self.client.embed(missing, deadline=deadline))
            with self._cache_lock:
                if len(self._query_cache) > 5000:
                    self._query_cache.clear()
                self._query_cache.update(zip(missing, vectors))
        with self._cache_lock:
            return [self._query_cache[query] for query in queries]

    @staticmethod
    def _top(scores, depth):
        order = np.argsort(-scores)[:depth]
        return [int(i) for i in order if scores[i] > 0]

    def rerank_document(self, chunk):
        """Текст кандидата для реранкера: фрагмент, при rerank_annotations — с краткой сводкой и вопросами разметки."""
        item = None
        if VARIANT.get("rerank_annotations", False):
            position = self._positions.get(id(chunk))
            item = self.annotations[position] if position is not None else None
        return rerank_text(chunk.text, item, RERANK_DOC_CHARS)

    def search(self, queries, rerank_query=None, top_n=8, pool=24, deadline=None):
        """Лучшие фрагменты по списку формулировок одного вопроса."""
        queries = [query.strip() for query in dict.fromkeys(queries) if query and query.strip()]
        result = SearchResult(hits=[])
        if not queries:
            return result
        started = time.monotonic()
        rankings = []
        for query in queries:
            expanded = expand_query(query)
            rankings.append(("bm25", self._top(self.bm25.scores(tokens(expanded)), CHANNEL_DEPTH)))
            ngram_scores = (self.ngram_matrix @ self.vectorizer.transform([normalize(expanded)]).T).toarray().ravel()
            rankings.append(("ngram", self._top(ngram_scores, CHANNEL_DEPTH)))
        if self.embeddings is not None:
            try:
                for vector in self._embed_queries(queries, deadline):
                    rankings.append(("dense", self._top(self._dense_scores(vector), CHANNEL_DEPTH)))
                result.used_dense = True
            except Exception as exc:
                result.errors.append(("embedding", error_kind(exc)))
                log(f"Эмбеддинг запроса недоступен ({exc}); лексический поиск")
        fused = Counter()
        for channel, ranking in rankings:
            for rank, index in enumerate(ranking):
                fused[index] += WEIGHTS[channel] / (RRF_K + rank + 1)
        candidates = [Hit(self.chunks[index], score) for index, score in fused.most_common(pool)]
        result.timings["search"] = time.monotonic() - started

        if self.client is not None and getattr(self.client, "rerank_enabled", True) and len(candidates) > 1:
            started = time.monotonic()
            try:
                ranked = self.client.rerank(
                    rerank_query or queries[0],
                    [self.rerank_document(hit.chunk) for hit in candidates],
                    top_n,
                    deadline=deadline,
                )
                reranked = []
                for index, score in ranked[:top_n]:
                    candidates[index].rerank = score
                    reranked.append(candidates[index])
                candidates = reranked
                result.used_rerank = True
            except Exception as exc:
                result.errors.append(("rerank", error_kind(exc)))
                log(f"Реранжирование недоступно ({exc}); порядок слияния")
            result.timings["rerank"] = time.monotonic() - started
        result.hits = candidates[:top_n]
        if result.used_rerank:
            result.hits = keep_by_rerank_gap(result.hits)
        return result


def keep_by_rerank_gap(hits):
    """Фрагменты до обрыва оценок реранкера (параметры варианта rerank_keep_ratio, rerank_keep_min)."""
    ratio = VARIANT.get("rerank_keep_ratio") or 0
    scores = [hit.rerank for hit in hits]
    if not ratio or not hits or any(score is None or score < 0 for score in scores) or not 0 < scores[0] <= 1:
        return hits
    keep_min = VARIANT.get("rerank_keep_min", 2)
    return [hit for position, hit in enumerate(hits) if position < keep_min or hit.rerank >= ratio * scores[0]]
