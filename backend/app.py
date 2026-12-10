"""HTTP-интерфейс сервиса: сессии, поток ответа, вложения, карточка клиента, заявка, кабинет менеджера, раздача интерфейса."""

import json
import sys
import threading
import time
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Literal
from urllib.parse import quote, urlencode

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from . import attachments as files
from . import card as client_card
from . import export, leads, page_blocks, policy, privacy, site_guide
from .auth import COOKIE, COOKIE_SECONDS, StandAuth
from .config import MAX_MESSAGE_CHARS, ServiceConfig
from .engine import READY, Engine
from . import judge as answer_judge  # после config: путь к evaluation/ и core/
from . import metrics as rag_metrics
from .storage import ASSISTANT, USER, Storage

from consultant import Reply, Trace  # noqa: E402  (модули ядра)
from prompts import FALLBACK_ANSWER  # noqa: E402

TURN_SECONDS = 90
GREETING = (
    "Здравствуйте! Я консультант МТС Energytool. Расскажите своими словами, какую задачу хотите решить: "
    "снизить расходы на электроэнергию, наладить учёт, найти потери или что-то другое."
)
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
        "frame-ancestors 'none'"
    ),
}


class PageContext(BaseModel):
    path: str = ""
    # «Действия на странице» выключены: консультант знает страницу, но блоков и действий нет.
    actions: bool = True


class MessageBody(BaseModel):
    text: str = ""
    debug: bool = False
    page: PageContext | None = None
    attachment_ids: list[str] = Field(default_factory=list, max_length=files.MAX_FILES_PER_MESSAGE)


class FeedbackBody(BaseModel):
    value: Literal["up", "down"] | None = None


class LoginBody(BaseModel):
    login: str = ""
    password: str = ""


# Без входа на стенд доступны только страница входа, её файлы и проверка готовности.
OPEN_PATHS = ("/login", "/health", "/api/auth/login", "/api/auth/me", "/favicon.ico")
# Демо-сайт и виджет консультанта открыты без входа; чат, история и админка — за входом.
OPEN_PREFIXES = ("/assets/", "/energytool/", "/api/sessions")


def is_public_path(path: str) -> bool:
    return path in OPEN_PATHS or path in ("/", "/site") or path.startswith("/site/") or path.startswith(OPEN_PREFIXES)


class LeadBody(BaseModel):
    full_name: str = ""
    phone: str = ""
    company: str = ""


class RateLimiter:
    """Не больше limit событий в минуту на ключ; состояние в памяти процесса."""

    def __init__(self, limit):
        self.limit = limit
        self._events = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key):
        now = time.monotonic()
        with self._lock:
            events = self._events[key]
            while events and now - events[0] > 60:
                events.popleft()
            if len(events) >= self.limit:
                return False
            events.append(now)
            if len(self._events) > 10_000:
                self._events.clear()
            return True


class SessionLocks:
    """Блокировка на сессию: карточку меняют и ход диалога, и её уточнение моделью после ответа."""

    def __init__(self):
        self._locks = {}
        self._guard = threading.Lock()

    def __call__(self, session_id):
        with self._guard:
            if len(self._locks) > 10_000:
                self._locks = {key: lock for key, lock in self._locks.items() if lock.locked()}
            return self._locks.setdefault(session_id, threading.Lock())


def csv_file(content, name):
    return Response(
        content.encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
    )


def json_file(data, name):
    """JSON-файл для скачивания: выгрузка сессии из кабинета (режим отладки и история по ТЗ)."""
    return Response(
        json.dumps(data, ensure_ascii=False, indent=1).encode("utf-8"),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
    )


def sse(name, data):
    return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def milliseconds(seconds):
    return round(seconds * 1000)


def debug_payload(trace, total, first_token):
    return {
        "total_ms": milliseconds(total),
        "first_token_ms": milliseconds(first_token) if first_token is not None else None,
        "timings": {
            name: milliseconds(trace.timings[name])
            for name in ("analysis", "search", "rerank", "generation")
            if name in trace.timings
        },
        "standalone": trace.standalone,
        "queries": list(dict.fromkeys(query for query in trace.queries if query)),
        "sources": [{"doc": doc, "section": section, "score": round(float(score), 4)} for doc, section, score in trace.sources],
        "used_dense": trace.used_dense,
        "used_rerank": trace.used_rerank,
        "retried": trace.retried,
        "fallback": trace.fallback,
        "hit_ids": list(trace.hit_ids),
        "context_ids": list(trace.context_ids),
    }


def create_app(config=None, engine=None, storage=None):
    config = config or ServiceConfig.load()
    engine = engine or Engine()
    storage = storage or Storage(config.database_path)
    sinks = leads.configured_sinks(config)
    limiter = RateLimiter(config.rate_limit_per_minute)
    card_lock = SessionLocks()
    stand = StandAuth(config.stand_auth_file, config.stand_secret)
    login_limiter = RateLimiter(10)

    @asynccontextmanager
    async def lifespan(_):
        if engine.status != READY:
            engine.start()
        yield

    app = FastAPI(title="МТС Energytool: ИИ-консультант", lifespan=lifespan, docs_url=None, redoc_url=None,
                  openapi_url=None)
    app.state.engine, app.state.storage, app.state.config = engine, storage, config

    @app.middleware("http")
    async def security_headers(request, call_next):
        response = await call_next(request)
        for name, value in SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        return response

    @app.middleware("http")
    async def stand_login(request, call_next):
        path = request.url.path
        if not stand.enabled or is_public_path(path):
            return await call_next(request)
        if stand.login_of(request.cookies.get(COOKIE)):
            return await call_next(request)
        if path.startswith("/api/"):
            return JSONResponse({"detail": "Нужен вход на стенд"}, status_code=401)
        target = path + ("?" + request.url.query if request.url.query else "")
        return RedirectResponse("/login?" + urlencode({"next": target}), status_code=303)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_, __):
        return JSONResponse({"detail": "Некорректный запрос"}, status_code=422)

    def require_session(session_id):
        if len(session_id) != 32 or storage.get_session(session_id) is None:
            raise HTTPException(404, "Сессия не найдена. Начните новый диалог.")

    def require_rate(request):
        address = request.client.host if request.client else "unknown"
        if not limiter.allow(address):
            raise HTTPException(429, "Слишком много сообщений. Подождите минуту и повторите.")

    # --- состояние ---

    @app.get("/health")
    def health():
        return engine.health()

    # --- вход на стенд ---

    @app.get("/api/auth/me")
    def auth_me(request: Request):
        return {"enabled": stand.enabled, "login": stand.login_of(request.cookies.get(COOKIE))}

    @app.post("/api/auth/login")
    def auth_login(body: LoginBody, request: Request):
        login = body.login.strip()
        if not stand.enabled:
            return {"login": None}
        if not login_limiter.allow("login"):
            raise HTTPException(429, "Слишком много попыток входа. Подождите минуту.")
        if not stand.check(login, body.password):
            raise HTTPException(401, "Неверный логин или пароль")
        response = JSONResponse({"login": login})
        secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
        response.set_cookie(COOKIE, stand.issue(login), max_age=COOKIE_SECONDS, httponly=True, secure=secure,
                            samesite="lax", path="/")
        return response

    @app.post("/api/auth/logout")
    def auth_logout():
        response = JSONResponse({"login": None})
        response.delete_cookie(COOKIE, path="/")
        return response

    # --- диалог ---

    @app.post("/api/sessions")
    def new_session():
        return {**storage.create_session(), "greeting": GREETING}

    # --- вложения ---

    @app.post("/api/sessions/{session_id}/attachments")
    def upload_attachment(session_id: str, request: Request, file: UploadFile = File(...)):
        require_session(session_id)
        require_rate(request)
        pending, total = storage.attachment_counts(session_id)
        if pending >= files.MAX_PENDING_PER_SESSION or total >= files.MAX_PER_SESSION:
            raise HTTPException(429, "Слишком много файлов в этом диалоге. Начните новый диалог.")
        data = file.file.read(files.MAX_FILE_BYTES + 1)
        try:
            checked = files.check(file.filename, data)
        except files.AttachmentError as exc:
            raise HTTPException(exc.status, str(exc)) from None
        return storage.add_attachment(session_id, checked.name, checked.mime, checked.kind, checked.extension, data)

    @app.get("/api/sessions/{session_id}/attachments/{attachment_id}")
    def get_attachment(session_id: str, attachment_id: str):
        row = storage.attachment(session_id, attachment_id) if len(attachment_id) == 32 else None
        if row is None:
            raise HTTPException(404, "Файл не найден")
        # Картинки — в строку (превью), документы — скачиванием; браузер содержимое не исполняет.
        disposition = "inline" if row.kind == files.IMAGE else "attachment"
        return Response(row.data, media_type=row.mime, headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(row.name)}",
            "Cache-Control": "private, max-age=86400",
            "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; sandbox",
        })

    # --- реплика ---

    @app.post("/api/sessions/{session_id}/messages")
    def post_message(session_id: str, body: MessageBody, request: Request):
        require_session(session_id)
        text = body.text.strip()
        ids = list(dict.fromkeys(body.attachment_ids))
        if not text and not ids:
            raise HTTPException(422, "Напишите вопрос.")
        if len(text) > MAX_MESSAGE_CHARS:
            raise HTTPException(422, f"Сообщение слишком длинное: до {MAX_MESSAGE_CHARS} символов.")
        attached = storage.pending_attachments(session_id, ids) if ids else []
        if attached is None:
            raise HTTPException(404, "Файл не найден. Прикрепите его заново.")
        require_rate(request)
        if engine.status != READY:
            raise HTTPException(503, engine.detail or "Консультант запускается, повторите через несколько секунд.")

        started = time.monotonic()
        user_message_id = storage.add_message(session_id, USER, text)
        if ids:
            storage.bind_attachments(user_message_id, ids)
        history = storage.messages(session_id)
        vision = config.llm_vision and engine.accepts_images
        images = [files.data_url(row.mime, row.data) for row in attached if row.kind == files.IMAGE] if vision else []
        attachment_note = files.guidance([(row.name, row.extension, row.kind, row.data) for row in attached], vision)
        turn = sum(1 for message in history if message["role"] == USER)
        # Карточка по правилам — до генерации: указание консультанту без задержки первого слова.
        with card_lock(session_id):
            card = client_card.observe(storage.get_card(session_id), text)
            storage.save_card(session_id, card)
        page_path = page_blocks.clean_path(body.page.path) if body.page else None
        page_actions = body.page.actions if body.page else True
        # Сравнение товаров на витрине — без уточняющего вопроса по карточке: клиент выбирает между моделями.
        comparing = bool(page_path) and len(page_blocks.compare_candidates(text)) >= 2
        ask = None if comparing else client_card.next_question(card)
        # На витрине консультант знает страницу, её элементы и действия правил по этому вопросу.
        try:
            site_note = site_guide.guidance(text, page_path, actions_on=page_actions)
        except Exception as exc:
            print(f"Указание о странице не собрано ({type(exc).__name__})", file=sys.stderr, flush=True)
            site_note = ""
        # Озвучка — только в виджете витрины: просьба «озвучь» включает её интерфейсом, модель лишь подтверждает.
        voice = site_guide.voice_request(text) if page_path else None
        guidance = site_guide.combine(site_note, site_guide.voice_note(voice), attachment_note,
                                      client_card.guidance(card, ask=not comparing))

        def events():
            first_token, reply, found = None, None, 0
            try:
                stream = engine.stream(history, deadline=started + TURN_SECONDS, guidance=guidance, images=images)
                for name, data in stream:
                    if name == "found":
                        found = data
                    elif name == "stage":
                        payload = {"name": data}
                        if data == "generation":
                            payload["found"] = found
                        yield sse("stage", payload)
                    elif name == "token":
                        if first_token is None:
                            first_token = time.monotonic() - started
                        yield sse("token", {"text": data})
                    elif name == "replace":
                        yield sse("replace", {"text": data})
                    elif name == "done":
                        reply = data
            except Exception as exc:
                print(f"Ошибка обработки реплики: {type(exc).__name__}", file=sys.stderr, flush=True)
            if reply is None:
                reply = Reply(FALLBACK_ANSWER, Trace(fallback=True))

            debug = debug_payload(reply.trace, time.monotonic() - started, first_token)
            debug["card"] = client_card.view(card)
            debug["metrics"] = rag_metrics.turn_metrics(engine, history, reply.trace, reply.answer,
                                                        debug["total_ms"], debug["first_token_ms"])
            message_id = storage.add_message(session_id, ASSISTANT, reply.answer, trace=debug)

            # Поле, о котором консультант спросил: ответ «Не знаю» на следующем ходу относится к нему.
            with card_lock(session_id):
                current = storage.get_card(session_id)
                current["asked"] = ask if ask and "?" in reply.answer else None
                storage.save_card(session_id, current)
            quick = client_card.quick_replies(card, reply.answer, ask=not comparing)

            if policy.no_answer(reply.answer, reply.trace.fallback):
                storage.add_gap(
                    session_id, message_id, question=privacy.mask(text),
                    standalone=privacy.mask(reply.trace.standalone or ""), found=found,
                    reason="model_unavailable" if reply.trace.fallback else "not_in_kb",
                )

            session = storage.get_session(session_id)
            state = policy.LeadState(
                declined=session.lead_declined,
                last_offer_turn=session.last_offer_turn,
                has_lead=storage.lead_of(session_id) is not None,
                qualified_offered=session.qualified_offered,
            )
            action = policy.decide(
                state, text, reply.answer, reply.trace.fallback, privacy.find_phone(text), turn, card
            )
            storage.save_lead_state(session_id, state.declined, state.last_offer_turn, state.qualified_offered)
            if voice is not None:
                yield sse("ui_action", {"type": "voice", "on": voice})
            if quick:
                yield sse("ui_action", quick)
            if action:
                yield sse("ui_action", action)
            if body.debug:
                yield sse("debug", debug)
            yield sse("done", {"message_id": message_id, "text": reply.answer})

            # Блоки на странице — после ответа: оформитель не задерживает первый токен и сам ответ.
            blocks = page_blocks_for(text, reply, page_path if page_actions else None)
            if blocks:
                storage.update_trace(message_id, page_blocks=blocks)
                yield sse("ui_action", {"type": "page_blocks", "blocks": blocks})

            # Уточнение карточки моделью: клиент уже видит ответ, следующий ход получит уточнённую карточку.
            if engine.model_configured:
                refine_card(session_id)

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    def page_blocks_for(question, reply, page_path):
        """Блоки витрины для ответа; без пути витрины (чат /chat) — нет. Сбой — без блоков."""
        if page_path is None or reply.trace.fallback:
            return []
        try:
            by_index = {chunk.index: chunk for chunk in engine.retriever.chunks} if engine.retriever else {}
            fragments = [by_index[i].text for i in reply.trace.context_ids if i in by_index]
            client = engine.client if engine.model_configured else None
            tokens = engine.settings.max_tokens if engine.client.thinking_seen else 700
            return page_blocks.decide(question, reply.answer, fragments, page_path, client, max_tokens=tokens)
        except Exception as exc:
            print(f"Блоки страницы не выбраны ({type(exc).__name__})", file=sys.stderr, flush=True)
            return []

    def refine_card(session_id):
        with card_lock(session_id):
            snapshot = storage.get_card(session_id)
        try:
            tokens = engine.settings.max_tokens if engine.client.thinking_seen else 400
            values = client_card.refine(engine.client, storage.messages(session_id), max_tokens=tokens)
        except Exception as exc:
            print(f"Карточка по модели не уточнена ({type(exc).__name__}); остаётся по правилам",
                  file=sys.stderr, flush=True)
            return
        with card_lock(session_id):
            current = client_card.merge_refined(storage.get_card(session_id), snapshot, values)
            storage.save_card(session_id, current)

    # --- оценка ответа LLM-судьёй (режим отладки) ---

    @app.post("/api/sessions/{session_id}/messages/{message_id}/judge")
    def post_judge(session_id: str, message_id: int, request: Request):
        require_session(session_id)
        require_rate(request)
        if engine.status != READY:
            raise HTTPException(503, engine.detail or "Консультант запускается, повторите через несколько секунд.")
        messages = storage.messages(session_id, with_traces=True)
        # Парный судья и оценщик метрик RAG — параллельно: время оценки хода не растёт вдвое.
        evaluator = answer_judge.chat_for(engine, rag_metrics.EVALUATOR_MAX_TOKENS)
        with ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(rag_metrics.model_evaluation, engine, evaluator, messages, message_id)
            try:
                result = answer_judge.evaluate(engine, messages, message_id)
            except answer_judge.JudgeUnavailable as exc:
                pending.cancel()
                raise HTTPException(409, str(exc)) from None
            try:
                values, metrics_error = pending.result()
            except Exception as exc:
                values, metrics_error = {}, f"сбой оценщика: {type(exc).__name__}"
        trace = next((m.get("trace") for m in messages if m["id"] == message_id), None)
        metrics = rag_metrics.merged(trace, values, result.get("score"))
        storage.update_trace(message_id, judge=result, metrics=metrics, metrics_error=metrics_error)
        messages = storage.messages(session_id, with_traces=True)
        return {"message_id": message_id, "judge": result, "metrics": metrics, "metrics_error": metrics_error,
                "session": answer_judge.session_summary(messages),
                "session_metrics": rag_metrics.session_metrics(messages)}

    # --- оценка ответа пользователем ---

    @app.post("/api/sessions/{session_id}/messages/{message_id}/feedback")
    def post_feedback(session_id: str, message_id: int, body: FeedbackBody, request: Request):
        require_session(session_id)
        require_rate(request)
        messages = storage.messages(session_id, with_traces=True)
        target = next((m for m in messages if m["id"] == message_id), None)
        if target is None or target["role"] != ASSISTANT:
            raise HTTPException(404, "Ответ консультанта не найден")
        storage.update_trace(message_id, feedback=body.value)
        messages = storage.messages(session_id, with_traces=True)
        return {"message_id": message_id, "feedback": body.value,
                "session_metrics": rag_metrics.session_metrics(messages)}

    # --- заявка ---

    @app.post("/api/sessions/{session_id}/lead")
    def post_lead(session_id: str, body: LeadBody, request: Request):
        require_session(session_id)
        require_rate(request)
        fields, errors = leads.validate(body.full_name, body.phone, body.company)
        if errors:
            return JSONResponse({"detail": "Проверьте поля формы", "errors": errors}, status_code=422)
        card = storage.get_card(session_id)
        summary = leads.build_summary(engine.client, storage.messages(session_id, with_traces=True), card)
        lead = storage.save_lead(session_id, summary=summary, card=card, **fields)
        leads.deliver(sinks, lead)
        return {"id": lead["id"], "phone": lead["phone"], "summary": lead["summary"]}

    # --- кабинет менеджера ---

    @app.get("/api/admin/sessions")
    def admin_sessions(limit: int = 50, offset: int = 0):
        items, total = storage.sessions(max(1, min(limit, 200)), max(0, offset))
        return {"items": items, "total": total}

    @app.get("/api/admin/sessions.json")
    def admin_sessions_export():
        items, _ = storage.sessions(rag_metrics.MAX_REPORT_SESSIONS, 0)
        return json_file({"sessions": [session_view(item["id"]) for item in items]}, "sessions.json")

    @app.get("/api/admin/sessions/{session_id}/export")
    def admin_session_export(session_id: str):
        return json_file(session_view(session_id), f"session-{session_id[:8]}.json")

    @app.get("/api/admin/sessions/{session_id}")
    def admin_session(session_id: str):
        return session_view(session_id)

    def session_view(session_id):
        """Сессия целиком: реплики с трассами отладки, итоги судьи и метрик, заявка, карточка, файлы клиента."""
        session = storage.get_session(session_id)
        if session is None:
            raise HTTPException(404, "Сессия не найдена")
        messages = storage.messages(session_id, with_traces=True)
        return {
            "id": session.id,
            "created_at": session.created_at,
            "messages": messages,
            "judge_summary": answer_judge.session_summary(messages),
            "metrics_summary": rag_metrics.session_metrics(messages),
            "lead": storage.lead_of(session_id),
            "card": client_card.view(storage.get_card(session_id)),
            "attachments": storage.session_attachments(session_id),
        }

    def dialogues_report():
        items, _ = storage.sessions(rag_metrics.MAX_REPORT_SESSIONS, 0)
        return rag_metrics.dialogue_report(
            (item["id"], storage.messages(item["id"], with_traces=True)) for item in items
        )

    @app.get("/api/admin/eval-reports")
    def admin_eval_reports():
        live = dialogues_report()
        batch = rag_metrics.reports(config.eval_reports_dir)
        return {"items": ([rag_metrics.dialogue_item(live)] if live else []) + batch}

    @app.get("/api/admin/eval-reports/{name}")
    def admin_eval_report(name: str):
        if name == rag_metrics.DIALOGUES_REPORT:
            data = dialogues_report()
            if data is None:
                raise HTTPException(404, "Диалогов с метриками пока нет")
            return data
        data = rag_metrics.report(config.eval_reports_dir, name)
        if data is None:
            raise HTTPException(404, "Отчёт не найден")
        return data

    @app.get("/api/admin/leads")
    def admin_leads():
        return {"items": [{**lead, "attachments": storage.session_attachments(lead["session_id"])}
                          for lead in storage.leads()]}

    @app.get("/api/admin/gaps")
    def admin_gaps(limit: int = 200):
        return {"items": storage.gaps(max(1, min(limit, 1000)))}

    @app.get("/api/admin/leads.csv")
    def admin_leads_csv():
        return csv_file(export.leads_csv(storage.leads()), "leads.csv")

    @app.get("/api/admin/gaps.csv")
    def admin_gaps_csv():
        return csv_file(export.gaps_csv(storage.gaps()), "knowledge-gaps.csv")

    # --- интерфейс ---

    static = config.static_dir.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def interface(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Не найдено")
        index = static / "index.html"
        if not index.is_file():
            return JSONResponse(
                {"detail": "Интерфейс не собран: выполните npm run build в каталоге frontend"}, status_code=404
            )
        candidate = (static / path).resolve()
        if path and candidate.is_file() and static in candidate.parents:
            headers = {"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else None
            return FileResponse(candidate, headers=headers)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    return app

