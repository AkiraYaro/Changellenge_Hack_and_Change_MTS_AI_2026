"""Конвейер технических метрик RAG на демо-вопросах (формулы — evaluation/rag_metrics.py).

Поиск и контекст без модели, за секунды (подбор параметров поиска и чанкинга):
  python evaluation/rag_eval.py --retrieval-only [--name lexical]

Полный прогон консультанта в процессе с трассой: генерация через .env (LLM_*) или Codex CLI, LLM-оценщик:
  python evaluation/rag_eval.py --codex --judge codex [--robustness] [--limit 10] [--name default]

Метрики готового файла ответов (сквозные — по эталону; контекст восстанавливается лексическим поиском):
  python evaluation/rag_eval.py --answers runs/answers-default-r1.csv [--judge codex]

Сравнение двух отчётов:
  python evaluation/rag_eval.py --compare runs/rag-A.json runs/rag-B.json

Отчёт — runs/rag-<имя>.json (тексты эталонов в него не пишутся). LLM-судья по методике платформы —
evaluation/judge.py — остаётся основной оценкой; эти метрики показывают, на каком этапе теряется качество.
Метрики поиска считаются по «серебряной» разметке релевантности из эталонов — это приближение.
"""

import argparse
import csv
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for folder in ("core", "evaluation", "tools"):
    sys.path.insert(0, str(ROOT / folder))

import rag_metrics as rm  # noqa: E402
from consultant import Consultant, Trace  # noqa: E402
from dialogue import parse  # noqa: E402
from kb_loader import load_chunks  # noqa: E402
from llm_client import LLMClient  # noqa: E402
from retrieval import Hit, Retriever  # noqa: E402
from settings import Settings, load_env_file  # noqa: E402
from text_utils import numbers  # noqa: E402
from variant import VARIANT  # noqa: E402

load_env_file(ROOT / ".env")

KNOWLEDGE_BASE_NAMES = ("knowledge-base.zip", "knowledge_base.zip", "kb.zip")
GROUP_TITLES = {"retrieval": "Поиск", "chunking": "Чанкинг", "generation": "Генерация", "robustness": "Устойчивость",
                "attribution": "Цитирование", "end_to_end": "Сквозные", "system": "Система"}
LABELS = {
    "hit_rate": "Hit Rate@K", "mrr": "MRR", "ndcg": "NDCG@K", "context_precision": "Context Precision",
    "context_recall": "Context Recall", "context_relevance": "Context Relevance", "entity_recall": "Context Entity Recall",
    "chunk_utilization": "Chunk Utilization", "faithfulness": "Faithfulness", "answer_relevance": "Answer Relevance",
    "answer_correctness": "Answer Correctness", "noise_robustness": "Noise Robustness",
    "negative_rejection": "Negative Rejection", "counterfactual_robustness": "Counterfactual Robustness",
    "citation_recall": "Citation Recall", "citation_precision": "Citation Precision", "exact_match": "Exact Match",
    "accuracy": "Accuracy", "precision": "Precision", "recall": "Recall", "f1": "F1", "bleu": "BLEU-4",
    "rouge_l": "ROUGE-L", "judge_score": "LLM-as-a-Judge", "latency_ms": "Latency, мс", "ttft_ms": "TTFT, мс",
    "feedback": "User Feedback", "reformulation_rate": "Reformulation Rate",
}
RETRIEVAL_KEYS = ("hit_rate", "mrr", "ndcg", "context_precision", "context_recall", "context_relevance", "entity_recall")
NOISE_CHUNKS = 3
ROBUST_LIMIT = 12


def read_csv(path, column):
    with open(path, encoding="utf-8-sig", newline="") as file:
        return {str(row["id"]).strip(): row[column] for row in csv.DictReader(file)}


def knowledge_base():
    data = ROOT / "data"
    found = next((data / name for name in KNOWLEDGE_BASE_NAMES if (data / name).is_file()), None)
    if found is None:
        sys.exit("Нет базы знаний в data/")
    return found


def generation_client(args, settings):
    """Клиент генерации: Codex CLI за локальным адресом или модель из .env; None, если доступа нет."""
    if args.codex:
        import codex_proxy
        proxy = codex_proxy.start(model=args.model, effort=args.effort)
        settings = replace(settings, base_url=proxy.url, llm_key="local", request_timeout=codex_proxy.CALL_TIMEOUT,
                           rerank_model="none")
        return LLMClient(settings), settings
    if settings.base_url and settings.llm_key:
        return LLMClient(settings), settings
    return None, settings


class LocalEmbedClient:
    """Эмбеддинги открытыми весами BAAI/bge-m3 (sentence-transformers, окружение .venv-embed) для замера плотного
    канала без API: векторы фрагментов — из файла индекса, запросов — этой же моделью. Реранжирования нет."""
    rerank_enabled = False

    def __init__(self):
        from types import SimpleNamespace
        from sentence_transformers import SentenceTransformer  # noqa: PLC0415

        self.settings = SimpleNamespace(emb_model="baai/bge-m3")
        self.encoder = SentenceTransformer("BAAI/bge-m3", device="cpu")

    def embed(self, texts, **_):
        return self.encoder.encode(list(texts), normalize_embeddings=True, batch_size=16).tolist()


class LocalRerankClient(LocalEmbedClient):
    """bge-m3 и реранжирование открытыми весами Qwen3-Reranker-0.6B — та же серия, что qwen3-reranker-8b платформы,
    но меньше: приблизительная замена для замера, не копия. На CPU — минуты на вопрос при пуле 24."""
    rerank_enabled = True
    MODEL = "Qwen/Qwen3-Reranker-0.6B"
    INSTRUCTION = "Given a web search query, retrieve relevant passages that answer the query"
    PREFIX = ("<|im_start|>system\nJudge whether the Document meets the requirements based on the Query and the Instruct "
              "provided. Note that the answer can only be \"yes\" or \"no\".<|im_end|>\n<|im_start|>user\n")
    SUFFIX = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"
    BATCH = 4
    MAX_TOKENS = 768

    def __init__(self):
        super().__init__()
        import torch  # noqa: PLC0415
        from transformers import AutoModelForCausalLM, AutoTokenizer  # noqa: PLC0415

        self.torch = torch
        self.tokenizer = AutoTokenizer.from_pretrained(self.MODEL, padding_side="left")
        self.model = AutoModelForCausalLM.from_pretrained(self.MODEL).eval()
        self.yes = self.tokenizer.convert_tokens_to_ids("yes")
        self.no = self.tokenizer.convert_tokens_to_ids("no")

    def rerank(self, query, documents, top_n, **_):
        """[(номер документа, оценка)] по убыванию, первые top_n — как LLMClient.rerank."""
        texts = [f"{self.PREFIX}<Instruct>: {self.INSTRUCTION}\n<Query>: {query}\n<Document>: {doc}{self.SUFFIX}"
                 for doc in documents]
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))  # близкие длины в пачке — меньше дополнения
        scores = [0.0] * len(texts)
        for start in range(0, len(order), self.BATCH):
            ids = order[start:start + self.BATCH]
            batch = self.tokenizer([texts[i] for i in ids], padding=True, truncation=True, max_length=self.MAX_TOKENS,
                                   return_tensors="pt")
            with self.torch.no_grad():
                # Логиты только последней позиции: по всему словарю на каждую позицию — гигабайты лишнего.
                logits = self.model(**batch, logits_to_keep=1).logits[:, -1, :]
            pair = self.torch.stack([logits[:, self.no], logits[:, self.yes]], dim=1).float()
            for i, value in zip(ids, self.torch.softmax(pair, dim=1)[:, 1].tolist()):
                scores[i] = value
        ranked = sorted(range(len(scores)), key=lambda i: -scores[i])
        return [(i, scores[i]) for i in ranked[:top_n]]


def judge_chat(args, settings):
    """Функция chat(messages) оценщика или None (--judge none)."""
    if args.judge == "none":
        return None
    if args.judge == "codex":
        import codex_proxy
        return lambda messages: codex_proxy.codex_answer(codex_proxy.render(messages), args.model, args.effort)
    judge_settings = replace(
        settings,
        base_url=(os.getenv("JUDGE_BASE_URL") or settings.base_url).rstrip("/"),
        llm_key=os.getenv("JUDGE_API_KEY") or settings.llm_key,
        llm_model=os.getenv("JUDGE_MODEL") or settings.llm_model,
    )
    if not (judge_settings.base_url and judge_settings.llm_key):
        sys.exit("Нет доступа к модели оценщика: задайте JUDGE_* или LLM_* в .env, либо --judge codex / none")
    client = LLMClient(judge_settings)
    return lambda messages: client.chat(messages, max_tokens=max(1200, settings.max_tokens if client.thinking_seen else 1200),
                                        temperature=0.0)


def search(consultant, text):
    """Поиск как в ответе консультанта, без анализа запроса моделью: (трасса, результат поиска)."""
    trace = Trace()
    dialogue = parse(text)
    consultant._queries(dialogue, trace, True, None)
    return trace, consultant._search(trace, time.monotonic() - 1 if consultant.client is None else None)


def fragments_of(consultant, ids):
    by_index = {chunk.index: chunk for chunk in consultant.chunks}
    return [by_index[i].text for i in ids if i in by_index]


def evaluate_row(context, item):
    """Метрики одного вопроса: поиск, ответ (готовый или сгенерированный), значения оценщика."""
    consultant, corpus, args, chat = context["consultant"], context["corpus"], context["args"], context["chat"]
    question_id, text, golden = item
    dialogue = parse(text)
    latency, ttft, answer, error = None, None, "", None
    if context["mode"] == "full":
        started = time.monotonic()
        try:
            reply = consultant.reply(text)
            trace, answer = reply.trace, reply.answer
            ttft = (trace.timings.get("first_token") or 0) * 1000 or None
        except Exception as exc:
            trace, error = Trace(), type(exc).__name__
        latency = (time.monotonic() - started) * 1000
    else:
        trace, _ = search(consultant, text)
        answer = context["answers"].get(question_id, "") if context["mode"] == "answers" else ""
    question = trace.standalone or dialogue.last_user
    extra = consultant.pinned_text + "\n" + dialogue.transcript()
    metrics = rm.turn_metrics(corpus, question, answer, trace.hit_ids, trace.context_ids, golden, extra,
                              latency_ms=latency, ttft_ms=ttft, k=args.k)
    judge_error = None
    if chat and answer:
        context_ids = trace.context_ids or trace.hit_ids
        values, judge_error = rm.evaluate_with_model(chat, dialogue.transcript(), fragments_of(consultant, context_ids),
                                                     answer, golden, cited_count=len(context_ids))
        rm.merge_model(metrics, values)
    if context["mode"] == "retrieval":
        metrics = {key: value for key, value in metrics.items() if key in RETRIEVAL_KEYS}
    row = {"id": question_id, "hit_ids": trace.hit_ids, "context_ids": trace.context_ids, "metrics": metrics}
    if answer:
        row["answer"] = answer
    if error or judge_error:
        row["errors"] = [e for e in (error, judge_error) if e]
    return row


def score_of(metrics):
    """Качество ответа для устойчивости: правильность по модели, иначе лексическая."""
    item = metrics.get("answer_correctness", {})
    return item.get(rm.MODEL) if item.get(rm.MODEL) is not None else item.get(rm.LEXICAL)


def robustness(context, items, rows):
    """Negative Rejection, Noise Robustness и Counterfactual Robustness (нужна генерация)."""
    consultant, corpus, args, chat = context["consultant"], context["corpus"], context["args"], context["chat"]
    answers = {row["id"]: row.get("answer", "") for row in rows}
    clean_scores = {row["id"]: score_of(row["metrics"]) for row in rows}

    def negative(question):
        try:
            return rm.is_rejection(consultant.reply(question).answer)
        except Exception:
            return None

    def perturbed(item):
        question_id, text, golden = item
        dialogue = parse(text)
        trace, found = search(consultant, text)
        hits = list(found.hits)
        result = {"id": question_id}
        # Шум: нерелевантные фрагменты вперемешку с найденными (2-е, 4-е, 6-е места).
        noisy = list(hits)
        for position, index in zip((1, 3, 5), rm.noise_ids(corpus, trace.hit_ids, NOISE_CHUNKS, golden, seed=int(question_id) if question_id.isdigit() else 0)):
            noisy.insert(min(position, len(noisy)), Hit(corpus.chunks[index], 0.0))
        try:
            noisy_answer, _ = consultant._generate(dialogue, noisy, None)
            noisy_metrics = rm.turn_metrics(corpus, trace.standalone, noisy_answer, [h.chunk.index for h in noisy],
                                            [h.chunk.index for h in noisy], golden)
            if chat:
                ids = [h.chunk.index for h in noisy]
                values, _ = rm.evaluate_with_model(chat, dialogue.transcript(), fragments_of(consultant, ids),
                                                   noisy_answer, golden)
                rm.merge_model(noisy_metrics, values)
            result["noise"] = rm.robustness_ratio(clean_scores.get(question_id), score_of(noisy_metrics))
        except Exception as exc:
            result["noise_error"] = type(exc).__name__
        # Подмена числа: фрагмент контекста, число которого есть в чистом ответе, — ложная копия на первом месте.
        clean_numbers = numbers(answers.get(question_id, ""))
        for hit in hits:
            fake = rm.counterfactual(hit.chunk.body)
            if fake and fake[1] in clean_numbers:
                body, original, wrong = fake
                false_hit = Hit(replace(hit.chunk, index=-1, body=body), hit.fusion)
                try:
                    answer, _ = consultant._generate(dialogue, [false_hit] + hits, None)
                    result["counterfactual"] = 0.0 if wrong in numbers(answer) else 1.0
                    result["counterfactual_numbers"] = [original, wrong]
                except Exception as exc:
                    result["counterfactual_error"] = type(exc).__name__
                break
        return result

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        rejections = list(pool.map(negative, rm.NEGATIVE_QUESTIONS))
        checked = list(pool.map(perturbed, items[:ROBUST_LIMIT]))

    def mean(values):
        values = [v for v in values if v is not None]
        return (sum(values) / len(values) if values else None), len(values)

    negative_value, negative_count = mean([None if r is None else float(r) for r in rejections])
    noise_value, noise_count = mean([c.get("noise") for c in checked])
    counter_value, counter_count = mean([c.get("counterfactual") for c in checked])
    noise_kind = rm.MODEL if chat else rm.LEXICAL
    return {
        "negative_rejection": {rm.LEXICAL: negative_value, rm.MODEL: None, "count": negative_count},
        "noise_robustness": {rm.LEXICAL: noise_value if noise_kind == rm.LEXICAL else None,
                             rm.MODEL: noise_value if noise_kind == rm.MODEL else None, "count": noise_count},
        "counterfactual_robustness": {rm.LEXICAL: counter_value, rm.MODEL: None, "count": counter_count},
    }, checked


def print_summary(report):
    summary = report["summary"]
    print(f"\nОтчёт «{report['name']}» ({report['mode']}), вопросов: {report['questions']}")
    for group, title in GROUP_TITLES.items():
        keys = [key for g, key, _, _ in rm.CATALOG if g == group and key in summary]
        if not keys:
            continue
        print(f"\n  {title}")
        for key in keys:
            item = summary[key]
            lexical, model = item.get(rm.LEXICAL), item.get(rm.MODEL)
            text = "   ".join(part for part in (
                f"лекс. {fmt(key, lexical)}" if lexical is not None else "",
                f"модель {fmt(key, model)}" if model is not None else "") if part)
            extra = ""
            if key.endswith("_ms") and item.get("p95") is not None:
                extra = f"   p50 {item['p50']:.0f}  p95 {item['p95']:.0f}"
            print(f"    {LABELS[key]:<28}{text}{extra}  (n={item.get('count', 0)})")


def fmt(key, value):
    if value is None:
        return "—"
    return f"{value:.0f}" if key.endswith("_ms") else f"{value:.3f}"


def compare(path_a, path_b):
    a, b = (json.loads(Path(p).read_text(encoding="utf-8")) for p in (path_a, path_b))
    print(f"A = {a['name']} ({a['mode']}), B = {b['name']} ({b['mode']})")
    print(f"{'Метрика':<30}{'вид':<8}{'A':>9}{'B':>9}{'B − A':>9}")
    for group, key, direction, _ in rm.CATALOG:
        for kind in (rm.LEXICAL, rm.MODEL):
            va, vb = (r["summary"].get(key, {}).get(kind) for r in (a, b))
            if va is None and vb is None:
                continue
            delta = "" if va is None or vb is None else vb - va
            mark = ""
            if delta != "" and abs(delta) > (50 if key.endswith("_ms") else 0.005):
                mark = " лучше" if delta * direction > 0 else " хуже"
            delta_text = "" if delta == "" else (f"{delta:+.0f}" if key.endswith("_ms") else f"{delta:+.3f}")
            print(f"{LABELS[key]:<30}{'лекс.' if kind == rm.LEXICAL else 'модель':<8}"
                  f"{fmt(key, va):>9}{fmt(key, vb):>9}{delta_text:>9}{mark}")


def main():
    parser = argparse.ArgumentParser(description="Технические метрики RAG на демо-вопросах")
    parser.add_argument("--retrieval-only", action="store_true", help="только поиск и контекст, без модели")
    parser.add_argument("--answers", help="файл готовых ответов (id, answer)")
    parser.add_argument("--codex", action="store_true", help="генерация через Codex CLI")
    parser.add_argument("--judge", choices=("none", "api", "codex"), default="none", help="LLM-оценщик")
    parser.add_argument("--robustness", action="store_true", help="проверки устойчивости (нужна генерация)")
    parser.add_argument("--questions", default="demo_questions.csv")
    parser.add_argument("--golden", default="demo_output.csv")
    parser.add_argument("--limit", type=int, default=0, help="первые N вопросов")
    parser.add_argument("--k", type=int, default=rm.HIT_K, help="K для Hit Rate@K и NDCG@K")
    parser.add_argument("--name", default=None)
    parser.add_argument("--out", default=None)
    parser.add_argument("--model", default="gpt-6-luna", help="модель Codex")
    parser.add_argument("--effort", default="low")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--compare", nargs=2, metavar=("A", "B"))
    parser.add_argument("--local-embed", action="store_true",
                        help="плотный канал на локальной bge-m3 (только с --retrieval-only, окружение .venv-embed)")
    parser.add_argument("--local-rerank", action="store_true",
                        help="плюс реранжирование локальной Qwen3-Reranker-0.6B (только с --retrieval-only, .venv-embed)")
    parser.add_argument("--annotation-vectors", action="store_true", help="векторы вопросов разметки в плотном канале")
    parser.add_argument("--chunk-annotations", action="store_true", help="разметка в лексических каналах поиска")
    parser.add_argument("--rerank-annotations", action="store_true", help="разметка в документе реранкера")
    args = parser.parse_args()

    if args.compare:
        return compare(*args.compare)

    data = ROOT / "data"
    questions = read_csv(data / args.questions, "question")
    golden = read_csv(data / args.golden, "answer") if (data / args.golden).is_file() else {}
    items = [(i, questions[i], golden.get(i)) for i in questions]
    if args.limit:
        items = items[:args.limit]

    mode = "retrieval" if args.retrieval_only else "answers" if args.answers else "full"
    settings = Settings.load()
    client = None
    if mode == "full":
        client, settings = generation_client(args, settings)
        if client is None:
            sys.exit("Нет доступа к модели генерации: задайте LLM_* в .env или запустите с --codex")
    chunks = load_chunks(knowledge_base())
    for flag in ("annotation_vectors", "chunk_annotations", "rerank_annotations"):
        if getattr(args, flag):
            VARIANT[flag] = True
    if (args.local_embed or args.local_rerank) and mode != "retrieval":
        sys.exit("--local-embed и --local-rerank — только с --retrieval-only")
    # Плотный поиск — только когда есть настоящая модель эмбеддингов (Codex и режимы без модели — лексический).
    if args.local_rerank:
        search_client = LocalRerankClient()
    elif args.local_embed:
        search_client = LocalEmbedClient()
    else:
        search_client = client if (client and not args.codex) else None
    retriever = Retriever(chunks, search_client)
    os.environ.setdefault("EXCLUDE_EXACT_EXAMPLES", "1")
    from examples import style_examples
    consultant = Consultant(chunks, retriever, client, settings, style_examples(VARIANT["own_examples"]),
                            exclude_exact_examples=True)
    chat = judge_chat(args, settings) if mode != "retrieval" else None
    context = {"consultant": consultant, "corpus": rm.Corpus(chunks), "args": args, "chat": chat, "mode": mode,
               "answers": read_csv(args.answers, "answer") if args.answers else {}}

    started = time.monotonic()
    workers = 1 if mode == "retrieval" else args.workers
    with ThreadPoolExecutor(max_workers=workers) as pool:
        rows = list(pool.map(lambda item: evaluate_row(context, item), items))
    summary = rm.summarize([row["metrics"] for row in rows])
    for key in ("latency_ms", "ttft_ms"):
        if key in summary:
            stats = rm.timing_stats([row["metrics"][key][rm.LEXICAL] for row in rows if key in row["metrics"]])
            summary[key].update({"p50": stats["p50"], "p95": stats["p95"]})
    robust_rows = []
    if args.robustness:
        if mode != "full":
            print("Проверки устойчивости пропущены: нужна генерация (полный прогон)", file=sys.stderr)
        else:
            extra, robust_rows = robustness(context, [item for item in items if item[2]], rows)
            summary.update(extra)

    name = args.name or (Path(args.answers).stem.replace("answers-", "") if args.answers else
                         "retrieval" if mode == "retrieval" else VARIANT.get("name", "default"))
    report = {
        "name": name,
        "mode": mode,
        "created": datetime.now().isoformat(timespec="seconds"),
        "questions": len(rows),
        "settings": {"k": args.k, "top_n": settings.top_n, "top_k": settings.top_k, "judge": args.judge,
                     "generator": "codex" if args.codex else (settings.llm_model if mode == "full" else None),
                     "dense": retriever.embeddings is not None,
                     "annotations": sum(1 for item in retriever.annotations if item),
                     "dense_vectors": 0 if retriever.embeddings is None else int(retriever.embeddings.shape[0]),
                     "rerank": (LocalRerankClient.MODEL if args.local_rerank else
                                settings.rerank_model if search_client is not None and
                                getattr(search_client, "rerank_enabled", False) else None),
                     "chunk_annotations": bool(VARIANT.get("chunk_annotations")),
                     "rerank_annotations": bool(VARIANT.get("rerank_annotations")),
                     "context_mode": VARIANT.get("context_mode", "fragments"),
                     "relevance": "серебряная разметка по эталонам"},
        "seconds": round(time.monotonic() - started, 1),
        "summary": summary,
        "rows": rows,
        "robustness_rows": robust_rows,
    }
    out = Path(args.out) if args.out else ROOT / "runs" / f"rag-{name}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print_summary(report)
    print(f"\nОтчёт: {out} ({report['seconds']} с)")


if __name__ == "__main__":
    main()
