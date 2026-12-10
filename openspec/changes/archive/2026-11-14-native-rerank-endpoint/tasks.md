## 1. Код
- [x] 1.1 `core/settings.py`: поле `rerank_inference_url` (`RERANKER_INFERENCE_URL`)
- [x] 1.2 `core/llm_client.py`: ветка вызова эндпоинта провайдера в `rerank()`
- [x] 1.3 `evaluation/offline_checks.py`: проверка формата запроса и разбора `scores` на подставном HTTP
- [x] 1.4 `.env.example`: `RERANKER_INFERENCE_URL=`

## 2. Стенд
- [x] 2.1 Включить реранкер на стенде (`RERANKER_MODEL=Qwen/Qwen3-Reranker-8B`, `RERANKER_INFERENCE_URL=https://api.deepinfra.com/v1/inference`), проверить ответ
