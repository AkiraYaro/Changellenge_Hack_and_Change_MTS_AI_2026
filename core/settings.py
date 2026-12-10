"""Настройки из переменных окружения платформы."""

import os
from dataclasses import dataclass

from variant import VARIANT


def env(*names, default=""):
    """Первое непустое значение среди переменных с указанными именами."""
    for name in names:
        value = os.getenv(name, "").strip()
        # Незаполненный шаблон платформы может подставить имя переменной как значение.
        if value and value != name:
            return value
    return default


def load_env_file(path):
    """Локальный запуск: переменные из файла .env, не перекрывая уже заданные. На платформе файла нет."""
    try:
        lines = open(path, encoding="utf-8").read().splitlines()
    except OSError:
        return
    for line in lines:
        name, separator, value = line.strip().partition("=")
        if separator and name and not name.startswith("#"):
            os.environ.setdefault(name.strip(), value.strip().strip('"').strip("'"))


def number(names, default, lower, upper, kind=int):
    raw = env(*names) if isinstance(names, (tuple, list)) else env(names)
    try:
        return max(lower, min(upper, kind(raw)))
    except (TypeError, ValueError):
        return default


@dataclass(frozen=True)
class Settings:
    base_url: str
    llm_key: str
    emb_key: str
    rerank_key: str
    llm_model: str
    emb_model: str
    rerank_model: str
    rerank_inference_url: str
    data_dir: str
    temperature: float
    max_tokens: int
    max_workers: int
    top_k: int
    top_n: int
    request_timeout: float

    @classmethod
    def load(cls):
        llm_key = env("LLM_API_KEY", "OPENAI_API_KEY")
        return cls(
            base_url=env("LLM_BASE_URL", "OPENAI_BASE_URL", "BASE_URL").rstrip("/"),
            llm_key=llm_key,
            emb_key=env("EMBEDDER_API_KEY", default=llm_key),
            rerank_key=env("RERANKER_API_KEY", default=llm_key),
            llm_model=env("LLM_MODEL", "GEN_MODEL", "OPENAI_MODEL", default="qwen/qwen3.8-27b"),
            emb_model=env("EMB_MODEL", default="baai/bge-m3"),
            rerank_model=env("RERANKER_MODEL", default="qwen/qwen3-reranker-8b"),
            rerank_inference_url=env("RERANKER_INFERENCE_URL", default="").rstrip("/"),
            data_dir=env("DATA_DIR", default="data"),
            temperature=number("TEMPERATURE", 0.1, 0.0, 0.5, float),
            max_tokens=number("MAX_TOKENS", 2048, 256, 8192),
            max_workers=number("MAX_WORKERS", 4, 1, 16),
            # Значения платформы не опускают число кандидатов и фрагментов ниже границ варианта.
            top_k=max(VARIANT["min_top_k"], number("TOP_K", VARIANT["min_top_k"], 1, 60)),
            top_n=min(VARIANT.get("max_top_n") or 12, max(VARIANT["min_top_n"], number("RERANKER_TOP_N", VARIANT["min_top_n"], 1, 12))),
            request_timeout=number("REQUEST_TIMEOUT", 60.0, 5.0, 300.0, float),
        )
