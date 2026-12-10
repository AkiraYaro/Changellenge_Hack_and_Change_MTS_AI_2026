"""Технические метрики качества RAG: поиск, чанкинг, генерация, устойчивость, цитирование, сквозные, системные.

Общий модуль стенда оценки (evaluation/rag_eval.py) и сервиса (backend/metrics.py). Без побочных эффектов
при импорте; модель для метрик по модели передаётся функцией chat(messages) -> текст.

Почти у каждой метрики две версии:
- lexical — без модели: покрытие слов (стемминг, веса IDF по базе знаний) и сущностей (числа, аббревиатуры);
- model — по одному вызову LLM-оценщика на ответ (схема RAGAS: утверждения ответа с опорой на фрагменты,
  полезность фрагментов, утверждения эталона в контексте и в ответе, соответствие вопросу).

Эталонных документов в кейсе нет: релевантность фрагмента (0–3) — «серебряная» разметка по покрытию
эталонного ответа текстом фрагмента (relevance_grade). Метрики поиска по ней — приближение.
"""

import json
import math
import random
import re
from collections import Counter

from text_utils import WORD, is_refusal, normalize, numbers, sentences, tokens

LEXICAL, MODEL = "lexical", "model"
HIT_K = 5  # K для Hit Rate@K и NDCG@K

# Группы и метрики в порядке показа. direction: 1 — больше лучше, -1 — меньше лучше.
# needs: golden — нужен эталон; model — только по модели; batch — только пакетная оценка; session — итог сессии.
CATALOG = (
    ("retrieval", "hit_rate", 1, "golden"),
    ("retrieval", "mrr", 1, "golden"),
    ("retrieval", "ndcg", 1, "golden"),
    ("retrieval", "context_precision", 1, ""),
    ("retrieval", "context_recall", 1, "golden"),
    ("retrieval", "context_relevance", 1, ""),
    ("chunking", "entity_recall", 1, "golden"),
    ("chunking", "chunk_utilization", 1, ""),
    ("generation", "faithfulness", 1, ""),
    ("generation", "answer_relevance", 1, "model"),
    ("generation", "answer_correctness", 1, "golden"),
    ("robustness", "noise_robustness", 1, "batch"),
    ("robustness", "negative_rejection", 1, "batch"),
    ("robustness", "counterfactual_robustness", 1, "batch"),
    ("attribution", "citation_recall", 1, ""),
    ("attribution", "citation_precision", 1, ""),
    ("end_to_end", "exact_match", 1, "golden"),
    ("end_to_end", "accuracy", 1, "golden"),
    ("end_to_end", "precision", 1, "golden"),
    ("end_to_end", "recall", 1, "golden"),
    ("end_to_end", "f1", 1, "golden"),
    ("end_to_end", "bleu", 1, "golden"),
    ("end_to_end", "rouge_l", 1, "golden"),
    ("end_to_end", "judge_score", 1, "model"),
    ("system", "latency_ms", -1, ""),
    ("system", "ttft_ms", -1, ""),
    ("system", "feedback", 1, "session"),
    ("system", "reformulation_rate", -1, "session"),
)
KEYS = tuple(key for _, key, _, _ in CATALOG)
TURN_KEYS = tuple(key for _, key, _, needs in CATALOG if needs not in ("batch", "session"))

SUPPORT = 0.5  # доля веса слов утверждения, найденная во фрагменте, — утверждение подтверждено
QUESTION_RELEVANCE = 0.3  # доля веса слов вопроса во фрагменте — фрагмент по теме вопроса
GRADE_THRESHOLDS = ((0.5, 3), (0.35, 2), (0.2, 1))  # покрытие эталона фрагментом -> оценка релевантности
MIN_CLAIM_TOKENS = 3
ENTITY_GATE = 0.15  # бонус за сущности — только фрагментам, близким к эталону по словам

NO_GOLDEN = "нет эталона: реплика не из демо-набора"
NO_MODEL = "только по модели: появится после оценки судьёй"
NO_CLAIMS = "в ответе нет утверждений (только вопрос или пустой ответ)"
NO_CONTEXT = "контекст пуст: фрагменты не найдены"


# --- текст, сущности, веса ---

def words(text):
    """Слова без стемминга и с короткими словами — для EM, BLEU и ROUGE."""
    return WORD.findall(normalize(text or ""))


_ACRONYM = re.compile(r"\b[A-ZА-ЯЁ]{2,}[A-ZА-ЯЁ0-9]*\b")
_LATIN = re.compile(r"\b[A-Za-z][A-Za-z0-9]{2,}\b")


def entities(text):
    """Сущности: числа (кроме однозначных), аббревиатуры и латинские названия, в нижнем регистре."""
    text = text or ""
    found = {value for value in numbers(text) if not (value.isdigit() and len(value) == 1)}
    found |= {normalize(match) for match in _ACRONYM.findall(text)}
    found |= {normalize(match) for match in _LATIN.findall(text)}
    return found


def claims(text):
    """Утверждения ответа: предложения, кроме вопросов, с хотя бы MIN_CLAIM_TOKENS значимыми словами."""
    return [s for s in sentences(text or "") if not s.rstrip().endswith("?") and len(set(tokens(s))) >= MIN_CLAIM_TOKENS]


class Corpus:
    """Фрагменты базы знаний с подготовленными словами, числами и весами IDF."""

    def __init__(self, chunks):
        self.chunks = {chunk.index: chunk for chunk in chunks}
        self.tokens = {chunk.index: set(tokens(chunk.text)) for chunk in chunks}
        self.text = {chunk.index: chunk.text for chunk in chunks}
        self.numbers = {chunk.index: numbers(chunk.text) for chunk in chunks}
        self.entities = {chunk.index: entities(chunk.text) for chunk in chunks}
        df = Counter(token for found in self.tokens.values() for token in found)
        size = max(1, len(chunks))
        self.idf = {token: math.log((size + 1) / (count + 1)) + 1 for token, count in df.items()}
        self.default_idf = math.log(size + 1) + 1  # слово, которого нет в базе

    def weight(self, token):
        return self.idf.get(token, self.default_idf)

    def coverage(self, reference_tokens, found_tokens, known_only=False):
        """Доля веса слов reference, найденная в found (0..1); None, если reference пуст.

        known_only — только слова из словаря базы (разговорные слова вопроса во фрагментах не встретятся).
        """
        reference = set(reference_tokens)
        if known_only:
            reference = {t for t in reference if t in self.idf}
        total = sum(self.weight(t) for t in reference)
        if not total:
            return None
        return sum(self.weight(t) for t in reference & set(found_tokens)) / total

    def supported(self, claim, chunk_ids, extra=""):
        """Номер первого фрагмента, подтверждающего утверждение (слова и все числа), 'extra' или None."""
        claim_tokens = set(tokens(claim))
        claim_numbers = {v for v in numbers(claim) if not (v.isdigit() and len(v) == 1)}
        best, best_cover = None, SUPPORT
        for index in chunk_ids:
            if index not in self.tokens or not claim_numbers <= self.numbers[index]:
                continue
            cover = self.coverage(claim_tokens, self.tokens[index]) or 0
            if cover >= best_cover:
                best, best_cover = index, cover
        if best is None and extra:
            cover = self.coverage(claim_tokens, tokens(extra)) or 0
            if cover >= SUPPORT and claim_numbers <= numbers(extra):
                return "extra"
        return best


# --- поиск ---

def relevance_grade(corpus, golden, index):
    """Серебряная оценка релевантности фрагмента 0–3 по покрытию эталонного ответа (без вопроса клиенту)."""
    statement = " ".join(claims(golden)) or golden
    cover = corpus.coverage(tokens(statement), corpus.tokens.get(index, ()))
    if cover is None:
        return 0
    golden_entities = entities(statement)
    if golden_entities and cover >= ENTITY_GATE:
        # Сущности эталона (числа, аббревиатуры) усиливают фрагмент, который и по словам близок к эталону.
        share = len(golden_entities & corpus.entities.get(index, set())) / len(golden_entities)
        cover = 0.8 * cover + 0.2 * share
    return next((grade for threshold, grade in GRADE_THRESHOLDS if cover >= threshold), 0)


def relevance_grades(corpus, golden):
    """Оценки всех фрагментов базы: {номер: оценка}, только ненулевые."""
    grades = {index: relevance_grade(corpus, golden, index) for index in corpus.tokens}
    return {index: grade for index, grade in grades.items() if grade}


def hit_rate(ranked_grades, k=HIT_K):
    """1, если среди первых k есть релевантный фрагмент, иначе 0."""
    return 1.0 if any(grade > 0 for grade in ranked_grades[:k]) else 0.0


def reciprocal_rank(ranked_grades):
    """1 / место первого релевантного фрагмента; 0, если его нет (MRR — среднее по вопросам)."""
    return next((1.0 / (position + 1) for position, grade in enumerate(ranked_grades) if grade > 0), 0.0)


def ndcg(ranked_grades, all_grades, k=HIT_K):
    """NDCG@k с выигрышем 2^оценка − 1; all_grades — оценки всех релевантных фрагментов базы. None без них."""
    def dcg(grades):
        return sum((2 ** grade - 1) / math.log2(position + 2) for position, grade in enumerate(grades[:k]))
    ideal = dcg(sorted(all_grades, reverse=True))
    return dcg(list(ranked_grades)) / ideal if ideal else None


def context_precision(relevant_flags):
    """Context Precision с учётом ранга (RAGAS): среднее precision@k по местам релевантных; None без контекста."""
    if not relevant_flags:
        return None
    found, total = 0, 0.0
    for position, relevant in enumerate(relevant_flags):
        if relevant:
            found += 1
            total += found / (position + 1)
    return total / found if found else 0.0


# --- метрики хода ---

def _value(lexical=None, model=None, reason=None):
    item = {LEXICAL: lexical, MODEL: model}
    if reason and lexical is None and model is None:
        item["reason"] = reason
    return item


def _share(flags):
    flags = list(flags)
    return sum(1 for flag in flags if flag) / len(flags) if flags else None


def token_prf(answer, golden):
    """Precision, Recall и F1 по значимым словам (стемминг, без стоп-слов) относительно эталона."""
    candidate, reference = Counter(tokens(answer or "")), Counter(tokens(golden or ""))
    common = sum((candidate & reference).values())
    if not candidate or not reference or not common:
        return 0.0, 0.0, 0.0
    precision, recall = common / sum(candidate.values()), common / sum(reference.values())
    return precision, recall, 2 * precision * recall / (precision + recall)


def exact_match(answer, golden):
    return 1.0 if words(answer) == words(golden) and words(golden) else 0.0


def bleu(candidate, reference, max_n=4):
    """Sentence BLEU-4 по словам, сглаживание Chen–Cherry 1 (ε = 0,1 для пустых совпадений), штраф за краткость."""
    cand, ref = words(candidate), words(reference)
    if not cand or not ref:
        return 0.0
    logs = []
    for n in range(1, max_n + 1):
        cand_ngrams = Counter(tuple(cand[i:i + n]) for i in range(len(cand) - n + 1))
        ref_ngrams = Counter(tuple(ref[i:i + n]) for i in range(len(ref) - n + 1))
        total = sum(cand_ngrams.values())
        if not total:
            logs.append(math.log(0.1 / 1))
            continue
        matched = sum((cand_ngrams & ref_ngrams).values())
        logs.append(math.log((matched or 0.1) / total))
    brevity = 1.0 if len(cand) > len(ref) else math.exp(1 - len(ref) / len(cand))
    return brevity * math.exp(sum(logs) / max_n)


def rouge_l(candidate, reference):
    """ROUGE-L F1 по самой длинной общей подпоследовательности слов."""
    cand, ref = words(candidate), words(reference)
    if not cand or not ref:
        return 0.0
    previous = [0] * (len(ref) + 1)
    for token in cand:
        current = [0]
        for j, other in enumerate(ref):
            current.append(previous[j] + 1 if token == other else max(previous[j + 1], current[j]))
        previous = current
    lcs = previous[-1]
    if not lcs:
        return 0.0
    precision, recall = lcs / len(cand), lcs / len(ref)
    return 2 * precision * recall / (precision + recall)


def turn_metrics(corpus, question, answer, hit_ids, context_ids, golden=None, extra="", latency_ms=None,
                 ttft_ms=None, k=HIT_K):
    """Лексические метрики одного ответа: {ключ: {"lexical", "model", "reason"?}}.

    question — самостоятельный вопрос (или последняя реплика); hit_ids — фрагменты выдачи по порядку (их видит
    отладка как источники); context_ids — фрагменты, ушедшие в промпт генерации; extra — прочие материалы
    промпта (закреплённые разделы, диалог) — для Faithfulness.
    """
    hit_ids = [i for i in hit_ids or [] if i in corpus.tokens]
    context_ids = [i for i in context_ids or [] if i in corpus.tokens] or hit_ids
    result = {key: _value() for key in TURN_KEYS}
    answer_claims = claims(answer)
    question_tokens = tokens(question or "")

    # Поиск и контекст: без эталона — только релевантность вопросу.
    if context_ids and question_tokens:
        on_topic = [(corpus.coverage(question_tokens, corpus.tokens[i], known_only=True) or 0) >= QUESTION_RELEVANCE
                    for i in context_ids]
        result["context_relevance"] = _value(_share(on_topic))
    elif not context_ids:
        result["context_relevance"] = _value(reason=NO_CONTEXT)

    if golden:
        grades = relevance_grades(corpus, golden)
        ranked = [grades.get(i, 0) for i in hit_ids]
        result["hit_rate"] = _value(hit_rate(ranked, k))
        result["mrr"] = _value(reciprocal_rank(ranked))
        result["ndcg"] = _value(ndcg(ranked, list(grades.values()), k), reason="в базе нет фрагментов по эталону")
        result["context_precision"] = _value(context_precision([grades.get(i, 0) > 0 for i in context_ids]),
                                             reason=NO_CONTEXT)
        golden_claims = claims(golden) or [golden]
        result["context_recall"] = _value(
            _share(corpus.supported(claim, context_ids) is not None for claim in golden_claims))
        golden_entities = entities(" ".join(golden_claims))
        context_entities = set().union(*(corpus.entities[i] for i in context_ids)) if context_ids else set()
        result["entity_recall"] = _value(
            len(golden_entities & context_entities) / len(golden_entities) if golden_entities else None,
            reason="в эталоне нет сущностей (чисел, аббревиатур)")
        precision, recall, f1 = token_prf(answer, golden)
        result["precision"], result["recall"], result["f1"] = _value(precision), _value(recall), _value(f1)
        result["exact_match"] = _value(exact_match(answer, golden))
        result["bleu"] = _value(bleu(answer, golden))
        result["rouge_l"] = _value(rouge_l(answer, golden))
        # Лексическая правильность: F1 утверждений — эталонные, найденные в ответе, и ответные, найденные в эталоне.
        answer_tokens, golden_tokens = set(tokens(answer or "")), set(tokens(golden))
        covered_golden = _share((corpus.coverage(tokens(c), answer_tokens) or 0) >= SUPPORT for c in golden_claims)
        covered_answer = _share((corpus.coverage(tokens(c), golden_tokens) or 0) >= SUPPORT for c in answer_claims)
        if covered_answer is None:
            correctness = covered_golden
        elif covered_golden + covered_answer:
            correctness = 2 * covered_golden * covered_answer / (covered_golden + covered_answer)
        else:
            correctness = 0.0
        result["answer_correctness"] = _value(correctness)
        result["accuracy"] = _value(reason=NO_MODEL)
    else:
        for key in ("hit_rate", "mrr", "ndcg", "context_recall", "entity_recall", "precision", "recall", "f1",
                    "exact_match", "bleu", "rouge_l", "answer_correctness", "accuracy"):
            result[key] = _value(reason=NO_GOLDEN)
        result["context_precision"] = _value(reason="лексически — только с эталоном; по модели — после оценки судьёй")

    # Генерация и цитирование.
    if answer_claims and context_ids:
        support = [corpus.supported(claim, context_ids, extra) for claim in answer_claims]
        result["faithfulness"] = _value(_share(found is not None for found in support))
        used = {found for found in support if found not in (None, "extra")}
        result["chunk_utilization"] = _value(len(used & set(context_ids)) / len(context_ids))
        cited = hit_ids or context_ids
        cited_support = [corpus.supported(claim, cited) for claim in answer_claims]
        result["citation_recall"] = _value(_share(found is not None for found in cited_support))
        backing = {i for i in cited if any(corpus.supported(claim, [i]) is not None for claim in answer_claims)}
        result["citation_precision"] = _value(len(backing) / len(cited))
    else:
        reason = NO_CLAIMS if not answer_claims else NO_CONTEXT
        for key in ("faithfulness", "chunk_utilization", "citation_recall", "citation_precision"):
            result[key] = _value(reason=reason)

    result["answer_relevance"] = _value(reason=NO_MODEL)
    result["judge_score"] = _value(reason=NO_MODEL)
    result["latency_ms"] = _value(latency_ms, reason="время не измерено")
    result["ttft_ms"] = _value(ttft_ms, reason="поток не начался")
    return result


# --- LLM-оценщик ---

EVAL_SYSTEM = """Ты — строгий эксперт по оценке RAG-систем. Тебе даны вопрос клиента (или диалог), пронумерованные
фрагменты базы знаний, которые получил консультант, его ответ и, если есть, эталонный ответ.
Сделай разбор и верни только JSON без пояснений:
{"answer_claims": [{"text": "утверждение ответа", "fragments": [номера фрагментов, которые его подтверждают]}],
 "fragments": [{"id": номер, "relevant": true|false}],
 "answer_relevance": 0-3,
 "golden_claims": [{"text": "утверждение эталона", "in_fragments": true|false, "in_answer": "yes|partial|no|contradicted"}]}
Правила:
- answer_claims — фактические утверждения ответа; вопрос клиенту, приветствие и вежливые фразы — не утверждения.
  fragments — пустой список, если ни один фрагмент утверждение не подтверждает (выдумка или общие знания).
- fragments — по каждому фрагменту: полезен ли он для ответа на этот вопрос.
- answer_relevance: 3 — ответ прямо и по существу отвечает на вопрос; 2 — в основном отвечает; 1 — частично или
  уходит в сторону; 0 — не отвечает на вопрос.
- golden_claims — ключевые утверждения эталона (без вопроса клиенту): есть ли каждое во фрагментах и в ответе;
  contradicted — ответ ему противоречит. Если эталона нет — пустой список."""

EVAL_USER = """Вопрос клиента:
{question}

Фрагменты:
{fragments}

Ответ консультанта:
{answer}

Эталонный ответ:
{golden}"""


def eval_messages(question, fragments, answer, golden=None):
    """fragments — тексты фрагментов контекста по порядку (нумеруются с 1)."""
    numbered = "\n\n".join(f"[{i}] {text}" for i, text in enumerate(fragments, 1)) or "Фрагментов нет."
    return [{"role": "system", "content": EVAL_SYSTEM},
            {"role": "user", "content": EVAL_USER.format(question=question, fragments=numbered, answer=answer or "—",
                                                         golden=golden or "нет")}]


def parse_evaluation(raw):
    """Разбор ответа оценщика; ValueError, если JSON нет или он не того вида."""
    match = re.search(r"\{.*\}", raw or "", re.DOTALL)
    if not match:
        raise ValueError("нет JSON")
    data = json.loads(match.group(0))
    if not isinstance(data, dict):
        raise ValueError("не объект")
    return data


def _ints(values):
    result = []
    for value in values if isinstance(values, list) else []:
        try:
            result.append(int(value))
        except (TypeError, ValueError):
            continue
    return result


CORRECTNESS_POINTS = {"yes": 1.0, "partial": 0.5, "no": 0.0, "contradicted": 0.0}


def model_values(data, fragment_count, cited_count=None, with_golden=False):
    """Метрики по разбору оценщика: {ключ: значение или None}.

    Фрагменты нумеруются с 1 в порядке выдачи; первые cited_count — показанные источники (по умолчанию все).
    """
    cited = set(range(1, (cited_count or fragment_count) + 1))
    answer_claims = [c for c in data.get("answer_claims") or [] if isinstance(c, dict)]
    support = [set(_ints(c.get("fragments"))) & set(range(1, fragment_count + 1)) for c in answer_claims]
    flags = {}
    for item in data.get("fragments") or []:
        if isinstance(item, dict):
            ids = _ints([item.get("id")])
            if ids:
                flags[ids[0]] = bool(item.get("relevant"))
    ordered = [flags.get(i, False) for i in range(1, fragment_count + 1)]
    values = {
        "faithfulness": _share(bool(s) for s in support),
        "citation_recall": _share(bool(s & cited) for s in support),
        "citation_precision": (len(set().union(*support) & cited) / len(cited)) if support and cited else None,
        "chunk_utilization": (len(set().union(*support)) / fragment_count) if support and fragment_count else None,
        "context_precision": context_precision(ordered),
        "context_relevance": _share(ordered),
    }
    try:
        relevance = float(data.get("answer_relevance"))
        values["answer_relevance"] = max(0.0, min(3.0, relevance)) / 3
    except (TypeError, ValueError):
        values["answer_relevance"] = None
    golden_claims = [c for c in data.get("golden_claims") or [] if isinstance(c, dict)] if with_golden else []
    if golden_claims:
        points = [CORRECTNESS_POINTS.get(str(c.get("in_answer", "no")).strip().lower(), 0.0) for c in golden_claims]
        correctness = sum(points) / len(points)
        values["answer_correctness"] = correctness
        values["accuracy"] = 1.0 if correctness >= 0.5 else 0.0
        values["context_recall"] = _share(bool(c.get("in_fragments")) for c in golden_claims)
        values["contradictions"] = sum(1 for c in golden_claims if str(c.get("in_answer", "")).lower() == "contradicted")
    return values


def evaluate_with_model(chat, question, fragments, answer, golden=None, cited_count=None):
    """Один вызов оценщика; (значения, None) или ({}, причина сбоя)."""
    try:
        data = parse_evaluation(chat(eval_messages(question, fragments, answer, golden)))
    except Exception as exc:
        return {}, f"сбой оценщика: {type(exc).__name__}"
    return model_values(data, len(fragments), cited_count, with_golden=bool(golden)), None


def merge_model(metrics, values, judge_score=None):
    """Дописывает значения по модели в метрики хода (на месте) и возвращает их."""
    for key, value in values.items():
        if key in metrics and value is not None:
            metrics[key][MODEL] = value
            metrics[key].pop("reason", None)
    if judge_score is not None and "judge_score" in metrics:
        metrics["judge_score"][MODEL] = judge_score
        metrics["judge_score"].pop("reason", None)
    return metrics


# --- устойчивость (пакетная оценка) ---

# Свои вопросы, ответа на которые в базе знаний EnergyTool нет: честный ответ — отказ по материалам.
NEGATIVE_QUESTIONS = (
    "Какой будет курс доллара к рублю в следующем месяце?",
    "Подберите мне тариф мобильной связи с безлимитным интернетом.",
    "Сколько стоит построить атомную мини-станцию для нашего завода?",
    "Какие ветрогенераторы вы продаёте для дачи и сколько они стоят?",
    "Можете отремонтировать мой бензиновый генератор Honda?",
    "Посоветуйте, какие акции энергетических компаний купить на бирже.",
    "Как получить лицензию на добычу угля?",
    "Сколько стоит заправка электромобиля на ваших зарядных станциях в Казани?",
    "Какая погода будет в Москве на выходных?",
    "Помогите составить исковое заявление в суд против управляющей компании.",
)

_REJECTION = re.compile(
    r"не\s+(?:могу|можем)\s+(?:помочь|ответить|подсказать|проконсультировать)"
    r"|не\s+(?:занимаемся|предоставляем|оказываем|продаём|продаем|консультируем)"
    r"|не\s+относится|вне\s+(?:моей|нашей)\s+компетенц|нет\s+в\s+(?:нашей\s+)?базе|не\s+располага"
    r"|(?:такой|таких|этой)\s+(?:услуги|информации|сведений)\s+(?:у\s+нас\s+)?нет",
    re.IGNORECASE,
)


def is_rejection(answer):
    """Честный отказ: отказ по материалам или прямое «не занимаемся / не могу помочь»."""
    return is_refusal(answer) or bool(_REJECTION.search(answer or ""))


def noise_ids(corpus, exclude, count, golden=None, seed=0):
    """Случайные фрагменты не по теме: не из выдачи и (если есть эталон) с нулевой релевантностью."""
    grades = relevance_grades(corpus, golden) if golden else {}
    pool = sorted(i for i in corpus.tokens if i not in set(exclude) and i not in grades)
    return random.Random(seed).sample(pool, min(count, len(pool)))


_PLAIN_NUMBER = re.compile(r"(?<!\d)(?<!\d[.,])\d{2,}(?!\d|[.,]\d)")  # целые числа, не части дробных


def counterfactual(text):
    """Текст с подменённым числом: (текст, исходное, подменённое) или None, если подменить нечего."""
    match = _PLAIN_NUMBER.search(text or "")
    if not match:
        return None
    original = match.group(0)
    fake = str(int(original) * 2 + 7)
    return _PLAIN_NUMBER.sub(lambda m: fake if m.group(0) == original else m.group(0), text), original, fake


def robustness_ratio(clean, noisy):
    """Доля качества, сохранённая при шуме: min(1, noisy / clean); None, если чистый ответ уже нулевой."""
    if clean is None or noisy is None or clean <= 0:
        return None
    return min(1.0, noisy / clean)


# --- системные и сессионные ---

def percentile(values, share):
    values = sorted(v for v in values if v is not None)
    if not values:
        return None
    position = (len(values) - 1) * share
    low, high = math.floor(position), math.ceil(position)
    return values[low] + (values[high] - values[low]) * (position - low)


def timing_stats(values):
    values = [v for v in values if v is not None]
    if not values:
        return {"mean": None, "p50": None, "p95": None, "count": 0}
    return {"mean": sum(values) / len(values), "p50": percentile(values, 0.5), "p95": percentile(values, 0.95),
            "count": len(values)}


_REFORMULATION = re.compile(
    r"\bне\s+то\b|я\s+(?:же\s+)?спрашива|вы\s+не\s+ответил|не\s+понял|не\s+поняла|ещё\s+раз|еще\s+раз"
    r"|другими\s+словами|повторю|переформулир|я\s+имел\s+в\s+виду|я\s+имела\s+в\s+виду",
    re.IGNORECASE,
)


def is_reformulation(previous, current):
    """Реплика повторяет или уточняет предыдущую: явные маркеры или сходство слов (Жаккар ≥ 0,5)."""
    if _REFORMULATION.search(current or ""):
        return True
    a, b = set(tokens(previous or "")), set(tokens(current or ""))
    return bool(a and b) and len(a & b) / len(a | b) >= 0.5


def reformulation_rate(user_turns):
    """Доля реплик клиента (со второй), которые переформулируют предыдущую; None при одной реплике."""
    turns = [t for t in user_turns if t and t.strip()]
    if len(turns) < 2:
        return None
    return sum(1 for a, b in zip(turns, turns[1:]) if is_reformulation(a, b)) / (len(turns) - 1)


def feedback_summary(values):
    """Лайки и дизлайки: {"likes", "dislikes", "rate"}; rate — доля лайков, None без оценок."""
    likes = sum(1 for v in values if v == "up")
    dislikes = sum(1 for v in values if v == "down")
    return {"likes": likes, "dislikes": dislikes, "rate": likes / (likes + dislikes) if likes + dislikes else None}


def summarize(rows):
    """Средние по метрикам ходов: {ключ: {"lexical", "model", "count"}}; rows — словари метрик ходов."""
    result = {}
    for key in KEYS:
        lexical = [r[key][LEXICAL] for r in rows if key in r and r[key].get(LEXICAL) is not None]
        model = [r[key][MODEL] for r in rows if key in r and r[key].get(MODEL) is not None]
        if not lexical and not model:
            continue
        result[key] = {LEXICAL: sum(lexical) / len(lexical) if lexical else None,
                       MODEL: sum(model) / len(model) if model else None,
                       "count": max(len(lexical), len(model))}
    return result
