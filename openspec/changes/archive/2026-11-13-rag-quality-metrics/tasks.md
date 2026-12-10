# Задачи

## 1. Модуль метрик
- [x] 1.1 `evaluation/rag_metrics.py`: формулы поиска (Hit Rate@K, MRR, NDCG@K, Context Precision с рангом), серебряная разметка релевантности по эталону
- [x] 1.2 Лексические метрики: Context Recall, Context Relevance, Context Entity Recall, Chunk Utilization, Faithfulness, Citation Recall/Precision
- [x] 1.3 Сквозные: EM, Precision/Recall/F1 по токенам, BLEU-4, ROUGE-L, Accuracy; системные: Latency/TTFT (среднее, p50, p95), Feedback, Reformulation Rate
- [x] 1.4 LLM-оценщик: промпт, разбор JSON, метрики по модели (Faithfulness, Answer Relevance, Answer Correctness, Context Precision/Recall/Relevance, Citation)
- [x] 1.5 Устойчивость: наборы Negative Rejection (свои вопросы вне базы), Noise Robustness, Counterfactual Robustness
- [x] 1.6 Проверки формул на известных значениях в `evaluation/metric_checks.py`, вызов из `offline_checks.py`

## 2. Ядро и конвейер
- [x] 2.1 `Trace.hit_ids`, `Trace.context_ids` в `core/consultant.py`
- [x] 2.2 `evaluation/rag_eval.py`: `--retrieval-only`, полный прогон, `--answers`, `--robustness`, `--judge`, `--compare`, отчёт `runs/rag-<вариант>.json`
- [x] 2.3 Первый замер `--retrieval-only` и по готовым ответам; итог в `experiments.md`

## 3. Сервис
- [x] 3.1 `backend/metrics.py`: лексические метрики хода при ответе, метрики по модели в оценке судьи, итог сессии
- [x] 3.2 Обратная связь `POST /api/sessions/{id}/messages/{message_id}/feedback`, хранение в трассе
- [x] 3.3 `GET /api/admin/eval-reports` и `GET /api/admin/eval-reports/{name}`
- [x] 3.4 Dockerfile: `COPY evaluation/rag_metrics.py`; проверки в `service_checks.py`

## 4. Интерфейс (frontend-designer)
- [x] 4.1 Типы и API
- [x] 4.2 Блок «Метрики RAG» в `DebugPanel`, итог диалога, лайк/дизлайк
- [x] 4.3 Вкладка пакетных отчётов в кабинете со сравнением
- [x] 4.4 Сборка `tsc -b` и `vite build`

## 5. Завершение
- [x] 5.1 Документация (documentator), архив изменения
