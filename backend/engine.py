"""Консультант для сервиса: прогрев индекса в фоне, состояние готовности, диалог из истории сессии."""

import inspect
import threading
import time

from . import privacy
from .config import knowledge_base_path
from .storage import USER

from consultant import Consultant  # noqa: E402  (модули ядра; путь добавлен в config)
from dialogue import ASSISTANT as CORE_ASSISTANT
from dialogue import USER as CORE_USER
from dialogue import Dialogue
from examples import style_examples
from kb_loader import load_chunks
from llm_client import LLMClient
from retrieval import Retriever
from settings import Settings
from variant import VARIANT

WARMING, READY, NO_KNOWLEDGE_BASE, ERROR = "warming", "ready", "no_knowledge_base", "error"
INDEX_SECONDS = 120
DENSE_RETRY_SECONDS = 60

# Реплика только с вложением: вопрос для поиска и ответа.
ATTACHMENT_QUESTION = "Посмотрите приложенный файл и подскажите по нему."

# Правило чата на сайте: в архиве сабмита его нет, ядро получает его через Consultant(system_extra=...).
OFFTOPIC_RULE = """
Вопросы не по теме. Тема консультации — электроэнергия и другие энергоресурсы, их учёт, счета и тарифы, энергозатраты бизнеса, солнечная генерация, оптовый рынок и продукты МТС EnergyTool. Если вопрос клиента никак с этим не связан (погода, курсы валют, рецепты, программирование, учёба, политика, связь и прочее), не отвечай на него по существу, даже если знаешь ответ: одним-двумя предложениями скажи, что помогаешь только по этим темам, и назови, с чем можешь помочь. Специалиста и сторонние сервисы не предлагай, вопрос об объекте не задавай. Вопрос по этим темам — по теме, даже если сформулирован бытово или ответа нет в материалах: на него действуют остальные правила. На приветствие или вопрос «чем поможете» коротко назови, с чем помогаешь."""


class Engine:
    def __init__(self, settings=None):
        self.settings = settings or Settings.load()
        self.client = LLMClient(self.settings, retries=1)
        self.consultant = None
        self.retriever = None
        self.status = WARMING
        self.detail = "Индекс базы знаний строится"
        self._dense_attempt = 0.0
        self._dense_lock = threading.Lock()

    @property
    def model_configured(self):
        return bool(self.settings.base_url and self.settings.llm_key)

    def start(self):
        threading.Thread(target=self.warm, name="index-warmup", daemon=True).start()

    def warm(self):
        path = knowledge_base_path(self.settings.data_dir)
        if path is None:
            self.status = NO_KNOWLEDGE_BASE
            self.detail = (
                f"База знаний не найдена: положите knowledge-base.zip в каталог «{self.settings.data_dir}» "
                "и перезапустите сервис"
            )
            return
        try:
            chunks = load_chunks(path)
            self._dense_attempt = time.monotonic()
            # Без доступа к модели поиск только лексический: без эмбеддингов и реранжирования.
            client = self.client if self.model_configured else None
            self.retriever = Retriever(chunks, client, deadline=time.monotonic() + INDEX_SECONDS)
            self.consultant = Consultant(chunks, self.retriever, self.client, self.settings, style_examples(VARIANT["own_examples"]),
                                         system_extra="\n" + OFFTOPIC_RULE)
        except Exception as exc:
            self.status, self.detail = ERROR, f"Не удалось построить индекс: {type(exc).__name__}"
            return
        self.status, self.detail = READY, ""

    def health(self):
        return {
            "status": self.status,
            "chunks": len(self.retriever.chunks) if self.retriever else 0,
            "dense": bool(self.retriever is not None and self.retriever.embeddings is not None),
            "model_configured": self.model_configured,
            "detail": self.detail,
        }

    def _retry_dense(self):
        """Плотный индекс не построился при старте: пробуем снова в фоне, не чаще раза в минуту."""
        if self.retriever.embeddings is not None or not self.model_configured:
            return
        with self._dense_lock:
            if time.monotonic() - self._dense_attempt < DENSE_RETRY_SECONDS:
                return
            self._dense_attempt = time.monotonic()
        threading.Thread(
            target=self.retriever.build_embeddings,
            kwargs={"deadline": time.monotonic() + INDEX_SECONDS},
            name="dense-retry",
            daemon=True,
        ).start()

    @property
    def accepts_images(self):
        """Ядро умеет передавать модели изображения (на стенде ядро может быть старше сервиса)."""
        return self.consultant is not None and "images" in inspect.signature(self.consultant.stream).parameters

    def stream(self, messages, deadline, guidance=None, images=None):
        """События консультанта по репликам сессии; последняя реплика — вопрос клиента.

        В модель реплики уходят обезличенными. guidance — указание по карточке клиента;
        images — data URL изображений клиента к последней реплике.
        """
        self._retry_dense()
        turns = [
            (CORE_USER if message["role"] == USER else CORE_ASSISTANT,
             privacy.mask(message["text"] or (ATTACHMENT_QUESTION if message.get("attachments") else "")))
            for message in messages
        ]
        dialogue = Dialogue(tuple(turns[:-1]), turns[-1][1])
        if images and self.accepts_images:
            return self.consultant.stream(dialogue, deadline=deadline, guidance=guidance, images=images)
        return self.consultant.stream(dialogue, deadline=deadline, guidance=guidance)
