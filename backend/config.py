"""Настройки сервиса из переменных окружения."""

import os
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "core"
# evaluation/ — методика LLM-судьи (judging.py) для оценки ответов в режиме отладки.
for folder in (ROOT / "evaluation", CORE):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

from settings import env, load_env_file, number  # noqa: E402

load_env_file(ROOT / ".env")

MAX_MESSAGE_CHARS = 2000


@dataclass(frozen=True)
class ServiceConfig:
    database_path: Path
    lead_file: str
    lead_webhook_url: str
    rate_limit_per_minute: int
    static_dir: Path
    host: str
    port: int
    stand_auth_file: str = ""
    stand_secret: str = ""
    eval_reports_dir: Path = ROOT / "runs"
    # Изображения клиента уходят модели (image_url); LLM_VISION=0 выключает.
    llm_vision: bool = True

    @classmethod
    def load(cls):
        return cls(
            database_path=Path(env("DATABASE_PATH", default=str(ROOT / "storage" / "consultant.db"))),
            lead_file=env("LEAD_FILE", default=str(ROOT / "storage" / "leads.jsonl")),
            lead_webhook_url=env("LEAD_WEBHOOK_URL"),
            rate_limit_per_minute=number("RATE_LIMIT_PER_MINUTE", 20, 1, 600),
            static_dir=Path(env("STATIC_DIR", default=str(ROOT / "frontend" / "dist"))),
            host=env("HOST", default="127.0.0.1"),
            port=number("PORT", 8000, 1, 65535),
            stand_auth_file=env("STAND_AUTH_FILE"),
            stand_secret=env("STAND_SECRET"),
            eval_reports_dir=Path(env("EVAL_REPORTS_DIR", default=str(ROOT / "runs"))),
            llm_vision=env("LLM_VISION", default="1").strip().lower() not in ("0", "false", "no", "off"),
        )


def knowledge_base_path(data_dir):
    """Путь к архиву базы знаний или None."""
    names = ("knowledge-base.zip", "knowledge_base.zip", "kb.zip")
    for root in (Path(data_dir), ROOT / data_dir, Path(os.getcwd())):
        for name in names:
            path = root / name
            if path.is_file():
                return path
    return None
