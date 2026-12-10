## ADDED Requirements

### Requirement: Реранжирование через собственный эндпоинт провайдера
Система SHALL при заданной `RERANKER_INFERENCE_URL` отправлять кандидатов на `<RERANKER_INFERENCE_URL>/<RERANKER_MODEL>` телом `{"queries": [запрос, ...], "documents": [...]}` и брать порядок из массива `scores`. Без этой переменной система SHALL вызывать `/rerank` по `LLM_BASE_URL`.

#### Scenario: Задан адрес реранкера провайдера
- **WHEN** `RERANKER_INFERENCE_URL` задана, реранжирование включено и пользователь задаёт вопрос
- **THEN** запрос идёт на `<RERANKER_INFERENCE_URL>/<RERANKER_MODEL>`, фрагменты упорядочены по `scores`, в отладке «Реранжирование: да»

#### Scenario: Адрес не задан
- **WHEN** `RERANKER_INFERENCE_URL` пуста
- **THEN** используется `POST {LLM_BASE_URL}/rerank`, как на платформе
