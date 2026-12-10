## Why

Эксперты собирают веб-интерфейс с нуля командой `docker compose up --build`. Установка Python-зависимостей через `pip` на одном ядре занимает около 50 с и идёт параллельно со сборкой интерфейса (около 41 с), то есть задаёт длину всей сборки. `uv` ставит те же пакеты из того же `requirements.txt` за секунды — холодная сборка короче примерно на 10 с.

## What Changes

- `Dockerfile`: `uv` из официального образа `ghcr.io/astral-sh/uv` с закреплённой версией; зависимости — `uv pip install --system --no-cache -r backend/requirements.txt`.
- `README.md`: разработка без Docker — `uv venv` и `uv pip install`; вариант с `pip` остаётся для тех, у кого нет `uv`.
- `requirements.txt` и `backend/requirements.txt` не меняются: корневой файл по-прежнему читает платформа автопроверки, на сабмит изменение не влияет.

## Impact

- `Dockerfile`, `README.md`.
- Автопроверка: без изменений — платформа не использует наш Dockerfile и сама ставит `requirements.txt`.
