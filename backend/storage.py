"""Хранилище SQLite: сессии с карточкой клиента, реплики, вложения, трассы ответов, заявки, журнал вопросов без ответа."""

import json
import uuid
from datetime import datetime, timezone

from sqlalchemy import (Boolean, ForeignKey, Integer, LargeBinary, String, Text, create_engine, func, literal_column,
                        select, text, update)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from . import card as client_card

USER, ASSISTANT = "user", "assistant"
GAP_REASONS = {"model_unavailable": "модель недоступна", "not_in_kb": "нет в базе"}

# Столбцы, появившиеся после первой версии базы: create_all их в существующие таблицы не добавляет.
ADDED_COLUMNS = (
    ("sessions", "card", "TEXT NOT NULL DEFAULT '{}'"),
    ("sessions", "qualified_offered", "BOOLEAN NOT NULL DEFAULT 0"),
    ("leads", "card", "TEXT NOT NULL DEFAULT '{}'"),
)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Base(DeclarativeBase):
    pass


class SessionRow(Base):
    __tablename__ = "sessions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    created_at: Mapped[str] = mapped_column(String(32))
    updated_at: Mapped[str] = mapped_column(String(32), index=True)
    lead_declined: Mapped[bool] = mapped_column(Boolean, default=False)
    last_offer_turn: Mapped[int] = mapped_column(Integer, default=0)
    qualified_offered: Mapped[bool] = mapped_column(Boolean, default=False)
    card: Mapped[str] = mapped_column(Text, default="{}")


class MessageRow(Base):
    __tablename__ = "messages"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id"), index=True)
    role: Mapped[str] = mapped_column(String(16))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[str] = mapped_column(String(32))


class AttachmentRow(Base):
    """Вложение клиента: загружается до реплики, привязывается к ней при отправке (message_id)."""
    __tablename__ = "attachments"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id"), index=True)
    message_id: Mapped[int | None] = mapped_column(ForeignKey("messages.id"), index=True, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(120))
    mime: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(16))
    extension: Mapped[str] = mapped_column(String(10))
    size: Mapped[int] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary)


def _attachment(row):
    return {"id": row.id, "name": row.name, "mime": row.mime, "size": row.size, "kind": row.kind}


class TraceRow(Base):
    __tablename__ = "traces"
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id"), primary_key=True)
    data: Mapped[str] = mapped_column(Text)


class LeadRow(Base):
    __tablename__ = "leads"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id"), unique=True)
    created_at: Mapped[str] = mapped_column(String(32))
    updated_at: Mapped[str] = mapped_column(String(32))
    full_name: Mapped[str] = mapped_column(String(200))
    phone: Mapped[str] = mapped_column(String(20))
    company: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(Text)
    card: Mapped[str] = mapped_column(Text, default="{}")


class GapRow(Base):
    __tablename__ = "knowledge_gaps"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id"), index=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id"))
    created_at: Mapped[str] = mapped_column(String(32), index=True)
    question: Mapped[str] = mapped_column(Text)
    standalone: Mapped[str] = mapped_column(Text)
    found: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(32))


def _gap(row):
    return {
        "id": row.id,
        "session_id": row.session_id,
        "message_id": row.message_id,
        "created_at": row.created_at,
        "question": row.question,
        "standalone": row.standalone,
        "found": row.found,
        "reason": row.reason,
        "reason_label": GAP_REASONS.get(row.reason, row.reason),
    }


def _lead(row):
    return {
        "id": row.id,
        "session_id": row.session_id,
        "created_at": row.created_at,
        "full_name": row.full_name,
        "phone": row.phone,
        "company": row.company,
        "summary": json.loads(row.summary),
        "card": client_card.view(client_card.load(row.card)),
    }


class Storage:
    def __init__(self, path):
        if str(path) != ":memory:":
            path.parent.mkdir(parents=True, exist_ok=True)
        self.engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self._add_columns()
        self._session = sessionmaker(self.engine, expire_on_commit=False)

    def _add_columns(self):
        """Добавляет в базу прежней версии новые столбцы; данные не трогает."""
        with self.engine.begin() as connection:
            for table, column, ddl in ADDED_COLUMNS:
                present = {row[1] for row in connection.execute(text(f"PRAGMA table_info({table})"))}
                if column not in present:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))

    # --- сессии ---

    def create_session(self):
        stamp = now()
        row = SessionRow(id=uuid.uuid4().hex, created_at=stamp, updated_at=stamp)
        with self._session.begin() as db:
            db.add(row)
        return {"id": row.id, "created_at": row.created_at}

    def get_session(self, session_id):
        with self._session() as db:
            return db.get(SessionRow, session_id)

    def save_lead_state(self, session_id, declined, last_offer_turn, qualified_offered=None):
        with self._session.begin() as db:
            row = db.get(SessionRow, session_id)
            row.lead_declined, row.last_offer_turn = declined, last_offer_turn
            if qualified_offered is not None:
                row.qualified_offered = qualified_offered

    def get_card(self, session_id):
        with self._session() as db:
            row = db.get(SessionRow, session_id)
            return client_card.load(row.card if row else None)

    def save_card(self, session_id, state):
        with self._session.begin() as db:
            db.get(SessionRow, session_id).card = client_card.dump(state)

    # --- реплики ---

    def add_message(self, session_id, role, text, trace=None):
        stamp = now()
        with self._session.begin() as db:
            message = MessageRow(session_id=session_id, role=role, text=text, created_at=stamp)
            db.add(message)
            db.flush()
            if trace is not None:
                db.add(TraceRow(message_id=message.id, data=json.dumps(trace, ensure_ascii=False)))
            db.get(SessionRow, session_id).updated_at = stamp
            return message.id

    def update_trace(self, message_id, **values):
        """Дописывает значения в трассу реплики; трассы нет — создаёт."""
        with self._session.begin() as db:
            row = db.scalar(select(TraceRow).where(TraceRow.message_id == message_id))
            if row is None:
                db.add(TraceRow(message_id=message_id, data=json.dumps(values, ensure_ascii=False)))
            else:
                row.data = json.dumps({**json.loads(row.data), **values}, ensure_ascii=False)

    def messages(self, session_id, with_traces=False):
        with self._session() as db:
            rows = db.scalars(
                select(MessageRow).where(MessageRow.session_id == session_id).order_by(MessageRow.id)
            ).all()
            traces = {}
            if with_traces and rows:
                found = db.scalars(select(TraceRow).where(TraceRow.message_id.in_([row.id for row in rows]))).all()
                traces = {trace.message_id: json.loads(trace.data) for trace in found}
            files = self._attachments_by_message(db, [row.id for row in rows if row.role == USER])
        return [
            {"id": row.id, "role": row.role, "text": row.text, "created_at": row.created_at,
             "trace": traces.get(row.id), "attachments": files.get(row.id, [])}
            for row in rows
        ]

    # --- вложения ---

    def add_attachment(self, session_id, name, mime, kind, extension, data):
        row = AttachmentRow(id=uuid.uuid4().hex, session_id=session_id, created_at=now(), name=name, mime=mime,
                            kind=kind, extension=extension, size=len(data), data=data)
        with self._session.begin() as db:
            db.add(row)
        return _attachment(row)

    def attachment_counts(self, session_id):
        """(непривязанных к реплике, всего) вложений сессии."""
        with self._session() as db:
            rows = db.execute(select(AttachmentRow.message_id).where(AttachmentRow.session_id == session_id)).all()
        return sum(1 for (message_id,) in rows if message_id is None), len(rows)

    def attachment(self, session_id, attachment_id):
        """Вложение сессии с содержимым или None; чужие сессии не видны."""
        with self._session() as db:
            row = db.get(AttachmentRow, attachment_id)
            return row if row is not None and row.session_id == session_id else None

    def pending_attachments(self, session_id, ids):
        """Непривязанные вложения сессии по списку id в его порядке; None, если какого-то нет."""
        with self._session() as db:
            rows = db.scalars(select(AttachmentRow).where(
                AttachmentRow.id.in_(ids), AttachmentRow.session_id == session_id, AttachmentRow.message_id.is_(None)
            )).all()
        by_id = {row.id: row for row in rows}
        return [by_id[i] for i in ids] if all(i in by_id for i in ids) else None

    def bind_attachments(self, message_id, ids):
        with self._session.begin() as db:
            db.execute(update(AttachmentRow).where(AttachmentRow.id.in_(ids)).values(message_id=message_id))

    def _attachments_by_message(self, db, message_ids):
        if not message_ids:
            return {}
        rows = db.scalars(select(AttachmentRow).where(AttachmentRow.message_id.in_(message_ids))
                          .order_by(literal_column("attachments.rowid"))).all()
        found = {}
        for row in rows:
            found.setdefault(row.message_id, []).append(_attachment(row))
        return found

    def session_attachments(self, session_id):
        """Привязанные к репликам вложения сессии (без содержимого)."""
        with self._session() as db:
            rows = db.scalars(select(AttachmentRow).where(
                AttachmentRow.session_id == session_id, AttachmentRow.message_id.is_not(None)
            ).order_by(AttachmentRow.message_id, literal_column("attachments.rowid"))).all()
        return [_attachment(row) for row in rows]

    # --- заявки ---

    def save_lead(self, session_id, full_name, phone, company, summary, card=None):
        """Создаёт заявку сессии или обновляет существующую."""
        stamp = now()
        with self._session.begin() as db:
            row = db.scalar(select(LeadRow).where(LeadRow.session_id == session_id))
            if row is None:
                row = LeadRow(session_id=session_id, created_at=stamp)
                db.add(row)
            row.updated_at = stamp
            row.full_name, row.phone, row.company = full_name, phone, company
            row.summary = json.dumps(summary, ensure_ascii=False)
            row.card = client_card.dump(card or client_card.empty())
            db.flush()
            return _lead(row)

    def lead_of(self, session_id):
        with self._session() as db:
            row = db.scalar(select(LeadRow).where(LeadRow.session_id == session_id))
            return _lead(row) if row else None

    def leads(self):
        with self._session() as db:
            rows = db.scalars(select(LeadRow).order_by(LeadRow.id.desc())).all()
            return [_lead(row) for row in rows]

    # --- журнал вопросов без ответа ---

    def add_gap(self, session_id, message_id, question, standalone, found, reason):
        with self._session.begin() as db:
            row = GapRow(session_id=session_id, message_id=message_id, created_at=now(), question=question,
                         standalone=standalone, found=found, reason=reason)
            db.add(row)
            db.flush()
            return _gap(row)

    def gaps(self, limit=None):
        with self._session() as db:
            query = select(GapRow).order_by(GapRow.id.desc())
            if limit:
                query = query.limit(limit)
            return [_gap(row) for row in db.scalars(query).all()]

    # --- история ---

    def sessions(self, limit, offset):
        with self._session() as db:
            total = db.scalar(select(func.count()).select_from(SessionRow))
            rows = db.scalars(
                select(SessionRow).order_by(SessionRow.updated_at.desc(), SessionRow.id).limit(limit).offset(offset)
            ).all()
            ids = [row.id for row in rows]
            counts = dict(db.execute(
                select(MessageRow.session_id, func.count()).where(MessageRow.session_id.in_(ids))
                .group_by(MessageRow.session_id)
            ).all()) if ids else {}
            first_ids = db.scalars(
                select(func.min(MessageRow.id)).where(MessageRow.session_id.in_(ids), MessageRow.role == USER)
                .group_by(MessageRow.session_id)
            ).all() if ids else []
            firsts = {
                message.session_id: message.text
                for message in db.scalars(select(MessageRow).where(MessageRow.id.in_(first_ids))).all()
            } if first_ids else {}
            with_lead = set(db.scalars(select(LeadRow.session_id).where(LeadRow.session_id.in_(ids))).all()) if ids else set()
        items = [
            {
                "id": row.id,
                "created_at": row.created_at,
                "updated_at": row.updated_at,
                "message_count": counts.get(row.id, 0),
                "has_lead": row.id in with_lead,
                "first_message": firsts.get(row.id, "")[:200],
                "card": client_card.view(client_card.load(row.card)),
            }
            for row in rows
        ]
        return items, total
