"""Разбор текста тест-кейса: одиночный вопрос или история диалога с метками ролей."""

import re
from dataclasses import dataclass

USER, ASSISTANT = "user", "assistant"

_ROLE = re.compile(
    r"^\s*(?P<user>пользователь|клиент|user|human)|^\s*(?P<assistant>ассистент|консультант|бот|assistant|bot)",
    re.IGNORECASE,
)
_TURN = re.compile(
    r"^\s*(пользователь|клиент|user|human|ассистент|консультант|бот|assistant|bot)\s*:\s*",
    re.IGNORECASE | re.MULTILINE,
)


@dataclass(frozen=True)
class Dialogue:
    history: tuple  # ((роль, текст), ...) без последней реплики пользователя
    last_user: str

    @property
    def user_turns(self):
        return [text for role, text in self.history if role == USER] + [self.last_user]

    def transcript(self, limit=None):
        turns = list(self.history) + [(USER, self.last_user)]
        if limit:
            turns = turns[-limit:]
        names = {USER: "Клиент", ASSISTANT: "Консультант"}
        return "\n".join(f"{names[role]}: {text}" for role, text in turns)


def parse(text):
    text = (text or "").strip()
    matches = list(_TURN.finditer(text))
    if not matches:
        return Dialogue((), text)
    turns = []
    for position, match in enumerate(matches):
        end = matches[position + 1].start() if position + 1 < len(matches) else len(text)
        body = " ".join(text[match.end():end].split())
        if not body:
            continue
        role = USER if _ROLE.match(match.group(1)).group("user") else ASSISTANT
        turns.append((role, body))
    if not turns:
        return Dialogue((), text)
    # Отвечаем на последнюю реплику пользователя; реплики ассистента после неё отбрасываются.
    last = max((i for i, (role, _) in enumerate(turns) if role == USER), default=None)
    if last is None:
        return Dialogue((), " ".join(body for _, body in turns))
    return Dialogue(tuple(turns[:last]), turns[last][1])
