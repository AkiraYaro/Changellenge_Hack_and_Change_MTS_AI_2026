"""Запуск сервиса: python -m backend"""

import uvicorn

from .app import create_app
from .config import ServiceConfig


def main():
    config = ServiceConfig.load()
    uvicorn.run(create_app(config), host=config.host, port=config.port, log_level="info")


if __name__ == "__main__":
    main()
