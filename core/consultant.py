"""Консультант: анализ запроса, поиск, генерация ответа и проверка достоверности."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from sklearn.feature_extraction.text import TfidfVectorizer

import dialogue as dialogue_parser
import prompts
from kb_loader import outline, pinned_chunks
from examples import OWN_EXAMPLES
from llm_client import error_kind
from text_utils import (drop_sentences_with_numbers, is_refusal, normalize, sentences, shorten, tokens,
                        unsupported_numbers, word_count)
from variant import VARIANT

MAX_ANSWER_CHARS = 10_000
MAX_ANSWER_WORDS = VARIANT["max_answer_words"]
RETRY_TARGET_WORDS = VARIANT["retry_target_words"]
EXAMPLES_PER_ANSWER = VARIANT["examples_per_answer"]
HISTORY_TURNS = VARIANT["history_turns"]
CANDIDATES = VARIANT.get("candidates", 1)
CANDIDATE_TEMPERATURE = VARIANT.get("candidate_temperature", 0.7)
# Рассуждения перед ответом (answer_thinking): запас токенов и минимальный остаток времени до дедлайна.
THINKING_TOKENS = 4096
THINKING_MIN_SECONDS = 150
CANDIDATES_MIN_SECONDS = 60  # ближе к дедлайну — один кандидат
ANSWER_MODE = VARIANT.get("answer_mode", "single")

# Продукт по документу найденного фрагмента и параметры для уточняющего вопроса в порядке важности.
# Поля — те же, что у карточки клиента (backend/card.KEY_FIELDS; совпадение множеств проверяет офлайн-проверка),
# порядок подобран под эталоны. core/ не может импортировать backend/: в ZIP его нет.
PRODUCT_DOCS = (("21-orem", "orem"), ("22-askue", "metering"), ("23-solar", "solar"),
                ("24-losses", "losses"), ("25-meter-reading", "meter_reading"))
PRODUCT_PARAMETERS = {
    "orem": ("power", "price_category", "consumption", "region"),
    "metering": ("meters", "task", "segment"),
    "solar": ("region", "object", "power", "task"),
    "losses": ("meters", "segment"),
    "meter_reading": ("meters",),
}
PARAMETER_TEXT = {
    "segment": "кого представляет клиент: предприятие, сетевую или сбытовую компанию, управляющую компанию",
    "object": "какой у клиента объект",
    "region": "в каком регионе объект",
    "power": "какая у объекта присоединённая мощность",
    "price_category": "по какой ценовой категории объект сейчас рассчитывается",
    "consumption": "какой примерно месячный объём потребления",
    "meters": "какие приборы учёта стоят и как сейчас собирают показания",
    "task": "какую задачу клиент хочет решить",
}
# Подсказка на все темы (вариант hint_scope = "all"): списки по разделу «Какие сведения могут понадобиться»
# материала 00-reference/03-calculation-and-requests.md. Отдельно от таблиц выше: те сверяются с карточкой клиента.
HINT_ALL_PARAMETERS = {
    "orem": ("power", "price_category", "profile", "region"),
    "metering": ("meters", "task", "segment"),
    "solar": ("region", "profile", "power", "roof"),
    "losses": ("meters", "segment"),
    "meter_reading": ("meters",),
    "energy": ("power", "price_category", "profile"),
    "general": ("object", "power", "region", "consumption", "task"),
}
HINT_ALL_TEXT = dict(
    PARAMETER_TEXT,
    profile="какой у объекта профиль потребления: сколько расходуется днём и ночью, в какие часы пики",
    roof="какая площадь и тип кровли или свободной площадки",
)
# Раздел материала о границах применения по продукту: признак документа и признак заголовка раздела.
SCOPE_DOC = "product-scope"
SCOPE_HEADINGS = (("оптов", "orem"), ("платформа уч", "metering"), ("солнечн", "solar"),
                  ("потер", "losses"), ("распознавани", "meter_reading"))
HINT_SCOPE = VARIANT.get("hint_scope", "products")
CONTEXT_MODE = VARIANT.get("context_mode", "fragments")
SECTION_CHARS = 2500  # предел раздела в режиме "sections"; длиннее — только найденные фрагменты раздела
HINT_DEPTH = 3  # продукт ищется среди первых фрагментов выдачи

EXTRACT_DEPTH = 3  # ответ без модели ищется в первых фрагментах выдачи
EXTRACT_WORDS = 60
_INLINE_ITEM = re.compile(r"([:;])\s+-\s+")  # «Расчёт: - не является …; - …»
# Служебные пометки базы для консультанта — не для клиента.
_META = re.compile(r"формулировк|неверн|недопустим|консультант|не утвержда|не обеща", re.IGNORECASE)

_JSON_OBJECT = re.compile(r"\{.*\}", re.DOTALL)
_MARKUP = re.compile(r"[*_#`]+|^\s*[-•]\s+", re.MULTILINE)
_PREFIX = re.compile(r"^(ответ консультанта|ответ|консультант)\s*:\s*", re.IGNORECASE)


@dataclass
class Trace:
    """Что происходило при ответе; используется для отладки и режима отладки в интерфейсе."""
    standalone: str = ""
    queries: list = field(default_factory=list)
    sources: list = field(default_factory=list)  # (документ, путь заголовков, оценка)
    hit_ids: list = field(default_factory=list)  # номера фрагментов выдачи по порядку
    context_ids: list = field(default_factory=list)  # номера фрагментов, ушедших в промпт генерации
    used_dense: bool = False
    used_rerank: bool = False
    retried: bool = False
    candidates: int = 1  # сколько кандидатов ответа сгенерировано (best-of-candidates)
    fallback: bool = False
    extractive: bool = False  # модель не ответила, ответ собран из найденного фрагмента
    timings: dict = field(default_factory=dict)
    errors: list = field(default_factory=list)  # (этап, вид сбоя) — без текстов вопроса и ответа


@dataclass
class Reply:
    answer: str
    trace: Trace


def clean_answer(text):
    text = _MARKUP.sub("", text or "")
    text = " ".join(text.split())
    text = _PREFIX.sub("", text).strip().strip('"«»').strip()
    return text[:MAX_ANSWER_CHARS]


def _units(body):
    """Предложения фрагмента: строки списка и таблицы — отдельные единицы, внутри строк — по предложениям."""
    result = []
    for line in body.splitlines():
        line = _INLINE_ITEM.sub(r"\1 ", clean_answer(line))
        if line:
            result.extend(sentences(line))
    return result


def _table_row(unit):
    """Строка таблицы: «Показатель: …; Значение: …» — читается хуже предложения."""
    return unit.count("; ") >= 1 and unit.count(": ") >= 2


def _usable(unit):
    return word_count(unit) >= 4 and not _META.search(unit) and not unit.endswith(("?", ":"))


def extractive_answer(question, hits):
    """Ответ без модели: предложение лучших фрагментов, ближе всего к вопросу, и следующее за ним.

    Сведения и числа берутся из фрагмента как есть; вопроса клиенту нет. Пустая строка, если брать нечего.
    """
    wanted = set(tokens(question))
    best = None  # (оценка, номер фрагмента, номер предложения, предложения фрагмента)
    for rank, hit in enumerate(hits[:EXTRACT_DEPTH]):
        units = _units(hit.chunk.body)
        for position, unit in enumerate(units):
            if not _usable(unit):
                continue
            overlap = len(wanted & set(tokens(unit)))
            # Совпадение со словами вопроса важнее места в выдаче; строка таблицы читается хуже предложения.
            score = (overlap - 0.5 * rank - (1.5 if _table_row(unit) else 0), -rank, -position)
            if best is None or score > best[0]:
                best = (score, rank, position, units)
    if best is None:
        return ""
    _, _, position, units = best
    kept = [units[position]]
    for unit in units[position + 1:]:
        if not _usable(unit) or _table_row(unit):
            continue
        if word_count(" ".join(kept + [unit])) <= EXTRACT_WORDS:
            kept.append(unit)
        break
    text = " ".join(part if part.endswith((".", "!", "…")) else part.rstrip(";,") + "." for part in kept)
    return shorten(text[0].upper() + text[1:], EXTRACT_WORDS)


class Consultant:
    def __init__(self, chunks, retriever, client, settings, examples=(), exclude_exact_examples=False, system_extra=""):
        self.exclude_exact_examples = exclude_exact_examples
        # Добавка сервиса к системному промпту ответа (правило чата на сайте); в сабмите пустая.
        self.system_extra = system_extra
        self.retriever = retriever
        self.client = client
        self.settings = settings
        self.chunks = list(chunks)
        self.outline = outline(chunks)
        pinned = pinned_chunks(chunks)
        self.pinned_ids = {chunk.index for chunk in pinned}
        self.pinned_text = "\n\n".join(chunk.text for chunk in pinned) or "—"
        # Раздел материала о границах применения по продукту (вариант scope_context).
        self.scope_chunks = {}
        for chunk in chunks:
            if SCOPE_DOC in chunk.doc.lower() and chunk.path:
                heading = chunk.path[-1].lower()
                for marker, product in SCOPE_HEADINGS:
                    if marker in heading:
                        self.scope_chunks.setdefault(product, chunk)
        self.examples = list(examples)
        # Вопросы образцов в виде расшифровки диалога: по ним эталон проверяемого вопроса исключается и для диалогов.
        self._example_transcripts = [
            normalize(dialogue_parser.parse(question).transcript(HISTORY_TURNS)) for question, _ in self.examples
        ]
        self._example_vectorizer = None
        if self.examples:
            self._example_vectorizer = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), sublinear_tf=True)
            self._example_matrix = self._example_vectorizer.fit_transform(
                [normalize(question) for question, _ in self.examples]
            )

    # --- анализ запроса ---

    def _analyze(self, dialogue, deadline):
        system = prompts.ANALYSIS_SYSTEM.format(outline=self.outline)
        raw = self.client.chat(
            [
                {"role": "system", "content": system},
                {"role": "user", "content": "Диалог:\n" + dialogue.transcript(HISTORY_TURNS)},
            ],
            max_tokens=self._budget(350),
            temperature=0.0,
            deadline=deadline,
        )
        match = _JSON_OBJECT.search(raw)
        data = json.loads(match.group(0)) if match else {}
        standalone = data.get("standalone") if isinstance(data.get("standalone"), str) else ""
        queries = [q for q in data.get("queries", []) if isinstance(q, str)][:3] if isinstance(data.get("queries"), list) else []
        return standalone.strip(), queries

    def _budget(self, tokens):
        # Если рассуждения модели отключить не удалось, им нужен запас токенов.
        return max(tokens, self.settings.max_tokens) if self.client.thinking_seen else tokens

    # --- генерация ---

    def _pick_examples(self, text):
        if not self._example_vectorizer:
            return ""
        scores = (self._example_matrix @ self._example_vectorizer.transform([normalize(text)]).T).toarray().ravel()
        order = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)
        if self.exclude_exact_examples:
            # Локальная оценка на демо-наборе: эталон проверяемого вопроса не должен попадать в промпт.
            # Свои образцы не из демо-набора и не исключаются.
            same = normalize(text)
            order = [i for i in order if self.examples[i] in OWN_EXAMPLES
                     or (scores[i] < 0.95 and self._example_transcripts[i] != same)]
        best = order[:EXAMPLES_PER_ANSWER]
        threshold = VARIANT.get("examples_min_similarity") or 0
        if threshold:
            best = best[:1] + [i for i in best[1:] if scores[i] >= threshold]
        items = "\n\n".join(f"Вопрос: {self.examples[i][0]}\nОтвет: {self.examples[i][1]}" for i in best)
        return prompts.EXAMPLES_BLOCK.format(items=items)

    @staticmethod
    def product_of(hits):
        """Продукт по документу первого подходящего фрагмента среди лучших; None, если не найден."""
        for hit in hits[:HINT_DEPTH]:
            doc = hit.chunk.doc.lower()
            for marker, product in PRODUCT_DOCS:
                if marker in doc:
                    return product
        return None

    def _parameter_hint(self, hits, guidance):
        """Что спросить, если уместно. Указание сервиса (карточка клиента) важнее — тогда подсказки нет."""
        if not VARIANT["parameter_hint"] or guidance:
            return ""
        product = self.product_of(hits)
        if HINT_SCOPE == "all":
            if product is None:
                if not hits:
                    return ""
                product = "energy" if "10-energy" in hits[0].chunk.doc.lower() else "general"
            parameters = "; ".join(HINT_ALL_TEXT[name] for name in HINT_ALL_PARAMETERS[product])
            return prompts.PARAMETER_HINT.format(parameters=parameters)
        if product is None:
            return ""
        parameters = "; ".join(PARAMETER_TEXT[name] for name in PRODUCT_PARAMETERS[product])
        return prompts.PARAMETER_HINT.format(parameters=parameters)

    @staticmethod
    def _relevance_note(hits):
        """Указание отказать или отвечать по оценке реранжирования лучшего фрагмента; без оценок — пусто."""
        threshold = VARIANT.get("refusal_threshold") or 0
        scores = [hit.rerank for hit in hits if hit.rerank is not None]
        if not threshold or not scores:
            return ""
        return prompts.RELEVANT_NOTE if max(scores) >= threshold else prompts.IRRELEVANT_NOTE

    def context_chunks(self, hits):
        """Фрагменты контекста генерации по режиму варианта, без закреплённых и без повторов."""
        found = [hit.chunk for hit in hits if hit.chunk.index not in self.pinned_ids]
        scope = self.scope_chunks.get(self.product_of(hits)) if VARIANT.get("scope_context") else None
        if scope is not None and scope.index not in self.pinned_ids:
            found = [scope] + [chunk for chunk in found if chunk.index != scope.index]
        if not found or CONTEXT_MODE == "fragments":
            return found
        free = [chunk for chunk in self.chunks if chunk.index not in self.pinned_ids]
        if CONTEXT_MODE == "leading-doc":
            # Ведущий — документ продукта среди первых фрагментов; обзорные документы — только если продукта нет.
            lead = next(
                (c.doc for c in found[:HINT_DEPTH] if any(m in c.doc.lower() for m, _ in PRODUCT_DOCS)), found[0].doc
            )
            return [chunk for chunk in found if chunk.doc != lead] + [chunk for chunk in free if chunk.doc == lead]
        if CONTEXT_MODE == "sections":
            result, seen = [], set()
            for chunk in found:
                section = [c for c in free if c.doc == chunk.doc and c.path[:1] == chunk.path[:1]]
                if sum(len(c.body) for c in section) > SECTION_CHARS:
                    section = [c for c in found if c.doc == chunk.doc and c.path[:1] == chunk.path[:1]]
                for c in section:
                    if c.index not in seen:
                        seen.add(c.index)
                        result.append(c)
            return result
        return found

    def _generation_messages(self, dialogue, hits, retry_note=None, guidance=None, images=None):
        fragments = "\n\n".join(
            f"### {chunk.breadcrumb}\n{chunk.body}" for chunk in self.context_chunks(hits)
        ) or "Подходящих фрагментов не найдено."
        transcript = dialogue.transcript(HISTORY_TURNS)
        user = prompts.ANSWER_USER.format(
            pinned=self.pinned_text,
            fragments=fragments,
            examples=self._pick_examples(transcript) + self._parameter_hint(hits, guidance) + self._relevance_note(hits),
            transcript=transcript,
        )
        system = prompts.ANSWER_SYSTEM + self.system_extra
        if guidance:
            # Указание сервиса (карточка клиента); без него промпт не меняется.
            system += prompts.GUIDANCE_BLOCK.format(guidance=guidance)
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ]
        if images:
            # Изображения клиента (только если сервис включил LLM_VISION): части content в формате OpenAI.
            messages[-1]["content"] = [{"type": "text", "text": user}] + [
                {"type": "image_url", "image_url": {"url": url}} for url in images
            ]
        if retry_note:
            messages.append({"role": "user", "content": retry_note})
        return messages, fragments

    def _generate(self, dialogue, hits, deadline, retry_note=None, guidance=None, temperature=None, images=None,
                  thinking=True):
        """thinking=False — без рассуждения при любом answer_thinking (повтор в потоковом чате сайта)."""
        messages, fragments = self._generation_messages(dialogue, hits, retry_note, guidance, images)
        if thinking and self._thinking_allowed(deadline):
            answer = self.client.chat(messages, max_tokens=THINKING_TOKENS, temperature=temperature,
                                      deadline=deadline, thinking=True)
        else:
            answer = self.client.chat(messages, max_tokens=self._budget(700), temperature=temperature, deadline=deadline)
        return clean_answer(answer), fragments

    @staticmethod
    def _thinking_allowed(deadline):
        """Рассуждения перед ответом (answer_thinking) — только пока до общего дедлайна далеко."""
        if not VARIANT.get("answer_thinking"):
            return False
        return deadline is None or deadline - time.monotonic() > THINKING_MIN_SECONDS

    def _generate_facts_first(self, dialogue, hits, deadline, trace):
        """Режимы "plain" и "facts-first": черновик коротким промптом; затем шаг формы без фрагментов базы."""
        fragments = "\n\n".join(
            f"### {chunk.breadcrumb}\n{chunk.body}" for chunk in self.context_chunks(hits)
        ) or "Подходящих фрагментов не найдено."
        transcript = dialogue.transcript(HISTORY_TURNS)
        draft = clean_answer(self.client.chat(
            [{"role": "system", "content": prompts.PLAIN_SYSTEM},
             {"role": "user", "content": prompts.PLAIN_USER.format(fragments=fragments, transcript=transcript)}],
            max_tokens=self._budget(600), deadline=deadline,
        ))
        if not draft or ANSWER_MODE == "plain":
            return draft, fragments
        user = prompts.FORM_USER.format(
            examples=self._pick_examples(transcript) + self._parameter_hint(hits, None),
            transcript=transcript, draft=draft,
        )
        try:
            final = clean_answer(self.client.chat(
                [{"role": "system", "content": prompts.FORM_SYSTEM}, {"role": "user", "content": user}],
                max_tokens=self._budget(600), deadline=deadline,
            ))
        except Exception as exc:
            trace.errors.append(("form", error_kind(exc)))  # остаётся черновик
            final = ""
        return final or draft, fragments

    @staticmethod
    def pick_candidate(candidates, problems):
        """Индекс кандидата: меньше замечаний проверки, затем наибольшее суммарное сходство слов с остальными."""
        bags = [set(tokens(text)) for text in candidates]

        def similarity(a, b):
            return len(a & b) / ((len(a) * len(b)) ** 0.5) if a and b else 0.0

        def key(i):
            agreement = sum(similarity(bags[i], bags[j]) for j in range(len(bags)) if j != i)
            return (problems[i], -agreement, i)

        return min(range(len(candidates)), key=key)

    def _generate_best(self, dialogue, hits, deadline, trace, guidance=None):
        """Несколько кандидатов параллельно и выбор без модели; при одном кандидате — обычная генерация."""
        count = CANDIDATES
        if deadline is not None and deadline - time.monotonic() < CANDIDATES_MIN_SECONDS:
            count = 1
        if count <= 1:
            return self._generate(dialogue, hits, deadline, guidance=guidance)
        temperatures = [None] + [CANDIDATE_TEMPERATURE] * (count - 1)
        with ThreadPoolExecutor(max_workers=count) as pool:
            futures = [pool.submit(self._generate, dialogue, hits, deadline, None, guidance, t) for t in temperatures]
        results, failure = [], None
        for future in futures:
            try:
                answer, fragments = future.result()
            except Exception as exc:
                failure = exc
                continue
            if answer:
                results.append((answer, fragments))
        if not results:
            if failure is not None:
                raise failure
            return "", ""
        fragments = results[0][1]
        evidence = "\n".join((self.pinned_text, fragments, dialogue.transcript()))
        answers = [answer for answer, _ in results]
        chosen = self.pick_candidate(answers, [len(self._problems(a, evidence)) for a in answers])
        trace.candidates = len(answers)
        return answers[chosen], fragments

    def _problems(self, answer, evidence):
        reasons = []
        missing = (unsupported_numbers(answer, evidence, strict=VARIANT["strict_numbers"])
                   if VARIANT["check_numbers"] else set())
        if missing:
            reasons.append("в ответе есть числа, которых нет в материалах и в диалоге (" + ", ".join(sorted(missing)) + "); убери их")
        if MAX_ANSWER_WORDS and word_count(answer) > MAX_ANSWER_WORDS:
            reasons.append(prompts.LENGTH_REASON.format(words=RETRY_TARGET_WORDS))
        if VARIANT["retry_refusal"] and is_refusal(answer):
            reasons.append(prompts.REFUSAL_REASON)
        return reasons

    @staticmethod
    def _finish(answer):
        """Ответ длиннее порога и после повтора — обрезка по предложениям с сохранением вопроса."""
        if answer and VARIANT["trim_long_answers"] and MAX_ANSWER_WORDS:
            return shorten(answer, MAX_ANSWER_WORDS)
        return answer

    # --- основной сценарий ---

    def _find(self, dialogue, trace, fast, deadline):
        """Анализ запроса и поиск; заполняет трассу и возвращает результат поиска."""
        self._queries(dialogue, trace, fast, deadline)
        return self._search(trace, deadline)

    def _queries(self, dialogue, trace, fast, deadline):
        context_query = " ".join(dialogue.user_turns[-3:])
        standalone, extra_queries = "", []
        # Первая реплика без истории уже самостоятельна; анализ только добавил бы запросы ценой вызова модели.
        if not dialogue.history and not VARIANT["analyze_first_turn"]:
            fast = True
        # Диалог с историей: без анализа поиск идёт по последним репликам клиента.
        if dialogue.history and not VARIANT.get("analyze_dialogues", True):
            fast = True
        if not fast:
            started = time.monotonic()
            try:
                standalone, extra_queries = self._analyze(dialogue, deadline)
            except Exception as exc:
                trace.errors.append(("analysis", error_kind(exc)))  # поиск по исходному тексту
            trace.timings["analysis"] = time.monotonic() - started
        trace.standalone = standalone or context_query
        trace.queries = [trace.standalone, dialogue.last_user, context_query, *extra_queries]

    def _search(self, trace, deadline):
        search = self.retriever.search(
            trace.queries,
            rerank_query=trace.standalone,
            top_n=self.settings.top_n,
            pool=self.settings.top_k,
            deadline=deadline,
        )
        trace.used_dense, trace.used_rerank = search.used_dense, search.used_rerank
        trace.timings.update(search.timings)
        trace.errors.extend(search.errors)
        trace.sources = [
            (hit.chunk.doc, hit.chunk.breadcrumb, hit.rerank if hit.rerank is not None else hit.fusion)
            for hit in search.hits
        ]
        trace.hit_ids = [hit.chunk.index for hit in search.hits]
        trace.context_ids = [chunk.index for chunk in self.context_chunks(search.hits)]
        return search

    def _revise(self, dialogue, hits, answer, fragments, trace, deadline, guidance=None, images=None, thinking=True):
        """Одна перегенерация, если черновик не прошёл проверку чисел и длины.

        Числа сверяются и с указанием сервиса (guidance): там данные клиента, например текст его файла.
        """
        evidence = "\n".join((self.pinned_text, fragments, dialogue.transcript(), guidance or ""))
        reasons = self._problems(answer, evidence)
        if not reasons:
            return answer
        if not VARIANT["revise"]:
            return self._supported_only(dialogue, hits, answer, evidence, trace) if VARIANT["strict_numbers"] else answer
        trace.retried = True
        note = prompts.RETRY_NOTE.format(reasons="; ".join(reasons), draft=answer)
        try:
            second, _ = self._generate(dialogue, hits, deadline, retry_note=note, guidance=guidance, images=images,
                                       thinking=thinking)
        except Exception as exc:
            # Сбой повтора не отменяет черновик.
            trace.errors.append(("revision", error_kind(exc)))
            second = ""
        # Принимаем исправление, только если оно не хуже по числу замечаний.
        accepted = bool(second) and len(self._problems(second, evidence)) < len(reasons)
        if VARIANT["strict_numbers"]:
            return self._supported_only(dialogue, hits, second if accepted else answer, evidence, trace)
        if accepted:
            return second
        return self._without_unsupported_numbers(answer, evidence)

    def _supported_only(self, dialogue, hits, answer, evidence, trace):
        """Строгий режим: ответ без предложений с неподтверждёнными числами.

        Если вырезать пришлось всё, исходный текст не возвращается: ответ по найденным фрагментам или отступление.
        """
        missing = unsupported_numbers(answer, evidence, strict=True) if VARIANT["check_numbers"] else set()
        if not missing:
            return answer
        kept = drop_sentences_with_numbers(answer, missing)
        if kept:
            return kept
        trace.errors.append(("numbers", "все предложения с неподтверждёнными числами"))
        return self._without_model(dialogue, hits, trace)

    @staticmethod
    def _without_unsupported_numbers(answer, evidence):
        """Черновик без предложений с числами, которых нет в материалах; если вырезать нечего или всё — как есть."""
        missing = unsupported_numbers(answer, evidence) if VARIANT["check_numbers"] else set()
        if not missing:
            return answer
        return drop_sentences_with_numbers(answer, missing) or answer

    def reply(self, question_text, fast=False, deadline=None, guidance=None):
        """Ответ на тест-кейс или реплику. fast — без анализа запроса и без повторной генерации.

        guidance — необязательное указание консультанту, добавляется в системную часть промпта генерации.
        Если модель не ответила, ответ собирается из найденного фрагмента; заглушка — только когда фрагментов нет.
        """
        trace = Trace()
        dialogue = dialogue_parser.parse(question_text)
        if not dialogue.last_user:
            trace.fallback = True
            return Reply(prompts.FALLBACK_ANSWER, trace)

        search = self._find(dialogue, trace, fast, deadline)

        started = time.monotonic()
        answer = ""
        try:
            if fast:
                answer, fragments = self._generate(dialogue, search.hits, deadline, guidance=guidance)
            elif ANSWER_MODE != "single" and not guidance:
                answer, fragments = self._generate_facts_first(dialogue, search.hits, deadline, trace)
                if answer:
                    evidence = "\n".join((self.pinned_text, fragments, dialogue.transcript()))
                    answer = self._without_unsupported_numbers(answer, evidence)
            else:
                answer, fragments = self._generate_best(dialogue, search.hits, deadline, trace, guidance)
            if answer and not fast and (ANSWER_MODE == "single" or guidance):
                answer = self._revise(dialogue, search.hits, answer, fragments, trace, deadline, guidance)
            answer = self._finish(answer)
        except Exception as exc:
            trace.errors.append(("generation", error_kind(exc)))
        trace.timings["generation"] = time.monotonic() - started
        if not answer:
            if not any(stage == "generation" for stage, _ in trace.errors):
                trace.errors.append(("generation", "пустой ответ"))
            answer = self._without_model(dialogue, search.hits, trace)
        return Reply(answer, trace)

    @staticmethod
    def _without_model(dialogue, hits, trace):
        answer = extractive_answer(dialogue.last_user, hits)
        if answer:
            trace.extractive = True
            return answer
        trace.fallback = True
        return prompts.FALLBACK_ANSWER

    def extractive_reply(self, question_text):
        """Ответ без обращения к модели и сервисам: лексический поиск и предложения найденного фрагмента.

        Для вопросов, до которых пакетный прогон не дошёл до дедлайна.
        """
        trace = Trace()
        dialogue = dialogue_parser.parse(question_text)
        if not dialogue.last_user:
            trace.fallback = True
            return Reply(prompts.FALLBACK_ANSWER, trace)
        self._queries(dialogue, trace, True, None)
        search = self.retriever.search(trace.queries, top_n=self.settings.top_n, pool=self.settings.top_k,
                                       deadline=time.monotonic() - 1)  # истёкший срок: без эмбеддингов и реранжирования
        return Reply(self._without_model(dialogue, search.hits, trace), trace)

    def stream(self, dialogue, deadline=None, guidance=None, images=None):
        """Потоковый ответ для диалогового сервиса; guidance — как в reply; images — data URL изображений клиента.

        Отдаёт пары (событие, данные): ("stage", название), ("found", число фрагментов),
        ("token", часть текста), ("replace", исправленный текст) и в конце ("done", Reply).
        """
        trace = Trace()
        if not dialogue.last_user:
            trace.fallback = True
            yield "done", Reply(prompts.FALLBACK_ANSWER, trace)
            return

        yield "stage", "analysis"
        self._queries(dialogue, trace, False, deadline)
        yield "stage", "search"
        search = self._search(trace, deadline)
        yield "found", len(search.hits)
        yield "stage", "generation"

        started = time.monotonic()
        answer, draft = "", ""
        try:
            messages, fragments = self._generation_messages(dialogue, search.hits, guidance=guidance, images=images)
            for piece in self.client.chat_stream(messages, max_tokens=self._budget(700), deadline=deadline):
                if not draft:
                    trace.timings["first_token"] = time.monotonic() - started
                draft += piece
                yield "token", piece
            answer = clean_answer(draft)
            if answer:
                revised = self._finish(self._revise(dialogue, search.hits, answer, fragments, trace, deadline, guidance,
                                                    images, thinking=False))
                if revised != answer:
                    answer = revised
                    yield "replace", answer
        except Exception:
            answer = clean_answer(draft)
        trace.timings["generation"] = time.monotonic() - started
        if not answer:
            trace.fallback = True
            answer = prompts.FALLBACK_ANSWER
        yield "done", Reply(answer, trace)
