"""Клиент OpenAI-совместимого прокси: генерация, эмбеддинги, реранжирование."""

import json
import re
import threading
import time

import httpx

_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_THINK_OPEN = re.compile(r"<think>.*", re.DOTALL | re.IGNORECASE)
_RETRY_STATUSES = {408, 409, 425, 429, 500, 502, 503, 504}

# Варианты отключения рассуждений модели; при отказе прокси (400/422) пробуется следующий.
_THINKING_OFF_VARIANTS = (
    {"chat_template_kwargs": {"enable_thinking": False}},
    {"reasoning_effort": "none"},  # OpenAI-совместимый адрес Gemini
    {},
)

# Повтор, когда видимого ответа нет: рассуждения съели токены. /no_think — переключатель Qwen3.
NO_THINKING_NOTE = "Ответь сразу итоговым текстом, без рассуждений. /no_think"
# Включение рассуждений Qwen3 для запроса с thinking=True (вариант answer_thinking).
_THINKING_ON = {"chat_template_kwargs": {"enable_thinking": True}}


class LLMError(RuntimeError):
    pass


def error_kind(exc):
    """Вид сбоя для отчёта о прогоне: класс исключения и HTTP-статус или тайм-аут, без текстов запроса."""
    name = type(exc).__name__
    status = getattr(exc, "status", None)
    if status:
        return f"{name} HTTP {status}"
    text = str(exc)
    if "Timeout" in name or "Timeout" in text or "бюджет времени" in text:
        return f"{name} тайм-аут"
    # Сетевой сбой в LLMError записан как «/путь: ИмяИсключения» — берём только имя.
    network = re.fullmatch(r"/[\w/]+: (\w+)", text)
    return f"{name} {network.group(1)}" if network else name


def strip_thinking(text):
    text = _THINK_BLOCK.sub("", text)
    if "</think>" in text.lower():
        text = re.split(r"</think>", text, flags=re.IGNORECASE)[-1]
    return _THINK_OPEN.sub("", text).strip()


def visible_part(raw):
    """Показываемая часть незавершённого потока: без рассуждений и без начатого тега в конце."""
    text = _THINK_OPEN.sub("", _THINK_BLOCK.sub("", raw))
    cut = text.rfind("<")
    if cut != -1 and "<think>".startswith(text[cut:].lower()):
        text = text[:cut]
    return text.lstrip()


class LLMClient:
    def __init__(self, settings, retries=2, timeout_retries=None):
        """retries — повторы при сбое сети и статусах перегрузки; timeout_retries — сколько из них можно
        потратить на тайм-ауты (по умолчанию все): зависший запрос дорог, перегрузка проходит быстро."""
        self.settings = settings
        self.retries = retries
        self.timeout_retries = retries if timeout_retries is None else timeout_retries
        self._http = httpx.Client(
            timeout=httpx.Timeout(settings.request_timeout, connect=10.0),
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
        self._lock = threading.Lock()
        self._thinking_variant = 0
        self.thinking_seen = False

    @property
    def rerank_enabled(self):
        """Реранжирование отключается значением RERANKER_MODEL=none или off (у сервиса нет /rerank)."""
        return self.settings.rerank_model.strip().lower() not in ("none", "off")

    def close(self):
        self._http.close()

    def _post(self, endpoint, key, body, deadline=None):
        if not self.settings.base_url or not key:
            raise LLMError("Не заданы адрес API или ключ (LLM_BASE_URL, LLM_API_KEY)")
        last_error, timeouts = None, 0
        for attempt in range(self.retries + 1):
            if deadline is not None and time.monotonic() >= deadline:
                break
            try:
                response = self._http.post(
                    self.settings.base_url + endpoint,
                    headers={"Authorization": "Bearer " + key},
                    json=body,
                )
            except httpx.HTTPError as exc:
                last_error = LLMError(f"{endpoint}: {type(exc).__name__}")
                if isinstance(exc, httpx.TimeoutException):
                    timeouts += 1
                    if timeouts > self.timeout_retries:
                        break
            else:
                if response.status_code < 400:
                    return response.json()
                last_error = LLMError(f"{endpoint}: HTTP {response.status_code}")
                last_error.status = response.status_code
                if response.status_code not in _RETRY_STATUSES:
                    raise last_error
            if attempt < self.retries:
                time.sleep(1.5 * (attempt + 1))
        raise last_error or LLMError(f"{endpoint}: исчерпан бюджет времени")

    def chat(self, messages, max_tokens=None, temperature=None, deadline=None, thinking=False):
        """Текст ответа модели без блоков рассуждений. Пустая строка, если модель ничего не вернула.

        Если рассуждения съели ответ (видимая часть пуста), делается один повтор с полным запасом токенов
        и просьбой ответить без рассуждений. thinking=True — запрос с включёнными рассуждениями; если прокси
        его отклоняет (400/422), запрос повторяется обычным, с выключенными рассуждениями.
        """
        if thinking:
            try:
                text, _ = self._chat_once(messages, max_tokens, temperature, deadline, thinking=True)
                if text:
                    return text
            except LLMError as exc:
                if getattr(exc, "status", None) not in (400, 422):
                    raise
            max_tokens = None
        text, reasoned = self._chat_once(messages, max_tokens, temperature, deadline)
        if text or not reasoned or (deadline is not None and time.monotonic() >= deadline):
            return text
        retry = [*messages, {"role": "user", "content": NO_THINKING_NOTE}]
        tokens = max(max_tokens or 0, self.settings.max_tokens) or None
        text, _ = self._chat_once(retry, tokens, temperature, deadline)
        return text

    def _chat_once(self, messages, max_tokens, temperature, deadline, thinking=False):
        """(видимый текст, были ли рассуждения или обрыв по длине без видимого текста)."""
        body = {
            "model": self.settings.llm_model,
            "messages": messages,
            "temperature": self.settings.temperature if temperature is None else temperature,
            "max_tokens": max_tokens or self.settings.max_tokens,
        }
        if thinking:
            result = self._post("/chat/completions", self.settings.llm_key, {**body, **_THINKING_ON}, deadline)
            message = ((result.get("choices") or [{}])[0]).get("message") or {}
            content = message.get("content") or ""
            if isinstance(content, list):
                content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
            return strip_thinking(content), True
        while True:
            variant = self._thinking_variant
            try:
                result = self._post(
                    "/chat/completions",
                    self.settings.llm_key,
                    {**body, **_THINKING_OFF_VARIANTS[variant]},
                    deadline,
                )
                break
            except LLMError as exc:
                rejected = getattr(exc, "status", None) in (400, 422)
                if not rejected or variant >= len(_THINKING_OFF_VARIANTS) - 1:
                    raise
                with self._lock:
                    self._thinking_variant = max(self._thinking_variant, variant + 1)
        choice = (result.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        content = message.get("content") or ""
        if isinstance(content, list):  # содержимое частями
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        reasoned = bool(message.get("reasoning_content") or message.get("reasoning") or "<think>" in content.lower())
        if reasoned:
            self.thinking_seen = True
        return strip_thinking(content), reasoned or choice.get("finish_reason") == "length"

    def _stream_chunks(self, body, deadline):
        """Разобранные события потока /chat/completions."""
        if not self.settings.base_url or not self.settings.llm_key:
            raise LLMError("Не заданы адрес API или ключ (LLM_BASE_URL, LLM_API_KEY)")
        with self._http.stream(
            "POST",
            self.settings.base_url + "/chat/completions",
            headers={"Authorization": "Bearer " + self.settings.llm_key},
            json=body,
        ) as response:
            if response.status_code >= 400:
                error = LLMError(f"/chat/completions: HTTP {response.status_code}")
                error.status = response.status_code
                raise error
            for line in response.iter_lines():
                if deadline is not None and time.monotonic() >= deadline:
                    return
                if not line.startswith("data:"):
                    continue
                payload = line[5:].strip()
                if payload == "[DONE]":
                    return
                try:
                    yield json.loads(payload)
                except ValueError:
                    continue

    def chat_stream(self, messages, max_tokens=None, temperature=None, deadline=None):
        """Части текста ответа по мере генерации, без рассуждений.

        Если поток не удался до первой части текста, ответ запрашивается обычным вызовом
        и отдаётся одной частью.
        """
        body = {
            "model": self.settings.llm_model,
            "messages": messages,
            "temperature": self.settings.temperature if temperature is None else temperature,
            "max_tokens": max_tokens or self.settings.max_tokens,
            "stream": True,
        }
        raw, shown = "", ""
        try:
            for chunk in self._stream_chunks({**body, **_THINKING_OFF_VARIANTS[self._thinking_variant]}, deadline):
                delta = (chunk.get("choices") or [{}])[0].get("delta") or {}
                if delta.get("reasoning_content") or delta.get("reasoning"):
                    self.thinking_seen = True
                piece = delta.get("content") or ""
                if not isinstance(piece, str) or not piece:
                    continue
                raw += piece
                if "<think>" in raw.lower():
                    self.thinking_seen = True
                visible = visible_part(raw)
                if len(visible) > len(shown) and visible.startswith(shown):
                    yield visible[len(shown):]
                    shown = visible
        except (LLMError, httpx.HTTPError):
            if shown:
                return  # часть ответа уже показана; вызывающий решает, что делать с остатком
        if not shown:
            text = self.chat(messages, max_tokens=max_tokens, temperature=temperature, deadline=deadline)
            if text:
                yield text

    def embed(self, texts, batch_size=32, deadline=None):
        vectors = []
        for start in range(0, len(texts), batch_size):
            batch = texts[start:start + batch_size]
            result = self._post(
                "/embeddings",
                self.settings.emb_key,
                {"model": self.settings.emb_model, "input": batch},
                deadline,
            )
            items = sorted(result["data"], key=lambda item: int(item.get("index", 0)))
            if len(items) != len(batch):
                raise LLMError("/embeddings: получены не все векторы")
            vectors.extend(item["embedding"] for item in items)
        return vectors

    def rerank(self, query, documents, top_n, deadline=None):
        """Список (индекс документа, оценка) по убыванию релевантности."""
        if self.settings.rerank_inference_url:
            return self._rerank_inference(query, documents, top_n, deadline)
        result = self._post(
            "/rerank",
            self.settings.rerank_key,
            {
                "model": self.settings.rerank_model,
                "query": query,
                "documents": documents,
                "top_n": min(top_n, len(documents)),
            },
            deadline,
        )
        entries = result.get("results") or result.get("data") or []
        ranked = []
        for entry in entries:
            index = int(entry["index"])
            score = entry.get("relevance_score", entry.get("score", 0.0))
            if 0 <= index < len(documents):
                ranked.append((index, float(score)))
        if not ranked:
            raise LLMError("/rerank: пустой результат")
        return sorted(ranked, key=lambda pair: pair[1], reverse=True)

    def _rerank_inference(self, query, documents, top_n, deadline):
        """Эндпоинт провайдера (DeepInfra): POST <адрес>/<модель>, тело queries + documents, ответ scores."""
        url = f"{self.settings.rerank_inference_url}/{self.settings.rerank_model}"
        try:
            response = self._http.post(
                url,
                headers={"Authorization": "Bearer " + self.settings.rerank_key},
                json={"queries": [query] * len(documents), "documents": documents},
            )
        except httpx.HTTPError as exc:
            raise LLMError(f"/rerank: {type(exc).__name__}") from exc
        if response.status_code >= 400:
            raise LLMError(f"/rerank: HTTP {response.status_code}")
        scores = response.json().get("scores") or []
        ranked = [(index, float(score)) for index, score in enumerate(scores[: len(documents)])]
        if not ranked:
            raise LLMError("/rerank: пустой результат")
        return sorted(ranked, key=lambda pair: pair[1], reverse=True)[:top_n]
