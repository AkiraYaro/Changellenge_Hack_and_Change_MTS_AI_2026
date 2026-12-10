## Why

Стенд работает на DeepInfra, а там нет OpenAI-подобного `/rerank` (ответ 404): реранжирование отключено, и порядок фрагментов на стенде отличается от платформы, где реранкер включён. У DeepInfra есть собственный эндпоинт `/v1/inference/<модель>` с другим телом запроса и ответом (`queries`, `documents` → `scores`).

## What Changes

- Необязательная переменная `RERANKER_INFERENCE_URL`: если задана, реранжирование идёт на `<адрес>/<RERANKER_MODEL>` в формате DeepInfra, иначе — прежний `POST {LLM_BASE_URL}/rerank`.
- Платформа и пакетный сабмит не затронуты: переменная пуста, поведение прежнее.

## Capabilities

### Modified Capabilities
- `service-deployment`: способ вызова реранкера у сервисов без `/rerank`.

## Impact

- `core/settings.py`, `core/llm_client.py`, `evaluation/offline_checks.py`, `.env.example`.
