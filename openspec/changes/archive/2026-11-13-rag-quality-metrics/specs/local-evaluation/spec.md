## ADDED Requirements

### Requirement: Технические метрики RAG в стенде оценки
Стенд оценки SHALL считать технические метрики качества RAG по группам: поиск (Hit Rate@K, MRR, NDCG@K, Context Precision, Context Recall, Context Relevance), чанкинг (Context Entity Recall, Chunk Utilization), генерация (Faithfulness, Answer Relevance, Answer Correctness), устойчивость (Noise Robustness, Negative Rejection, Counterfactual Robustness), цитирование (Citation Recall, Citation Precision), сквозные (Exact Match, Accuracy, Precision, Recall, F1, BLEU, ROUGE-L) и системные (Latency, TTFT). Формулы SHALL находиться в общем модуле `evaluation/rag_metrics.py`, который используют стенд и сервис. Метрики, которые можно посчитать без модели, SHALL иметь лексическую версию; метрики по модели SHALL считаться одним вызовом LLM-оценщика на ответ. LLM-судья по методике платформы SHALL оставаться в стенде без изменений.

#### Scenario: Поиск без модели
- **WHEN** команда запускает `evaluation/rag_eval.py --retrieval-only`
- **THEN** без обращения к модели стенд выводит Hit Rate@K, MRR, NDCG@K, Context Precision, Context Recall, Context Relevance и Context Entity Recall по демо-вопросам и пишет отчёт `runs/rag-<вариант>.json`

#### Scenario: Полный прогон с оценщиком
- **WHEN** команда запускает полный прогон с `--judge codex`
- **THEN** отчёт содержит для каждой метрики лексическое значение и значение по модели (где оно есть), а также средние, Latency и TTFT

#### Scenario: Готовые ответы
- **WHEN** команда передаёт `--answers runs/answers-<вариант>-r1.csv`
- **THEN** стенд считает сквозные метрики относительно эталонов без повторной генерации

#### Scenario: Сравнение отчётов
- **WHEN** команда запускает `--compare runs/rag-A.json runs/rag-B.json`
- **THEN** стенд выводит таблицу метрик A, B и разницу

### Requirement: Разметка релевантности по эталону
Без эталонных документов стенд SHALL оценивать релевантность фрагмента от 0 до 3 по покрытию эталонного ответа текстом фрагмента (слова эталона с весами IDF и сущности) и SHALL помечать метрики поиска в отчёте как посчитанные по этой разметке.

#### Scenario: Фрагмент с фактами эталона
- **WHEN** фрагмент содержит число и ключевые термины эталонного ответа
- **THEN** его оценка релевантности выше, чем у фрагмента без них

### Requirement: Проверки устойчивости
Стенд SHALL по флагу `--robustness` проверять: долю честных отказов на собственных вопросах вне базы знаний (Negative Rejection); сохранение качества ответа при подмешанных нерелевантных фрагментах (Noise Robustness); долю ответов, не повторивших подменённое число из ложного фрагмента (Counterfactual Robustness).

#### Scenario: Вопрос вне базы
- **WHEN** консультанту задан вопрос, ответа на который в базе нет
- **THEN** ответ засчитывается в Negative Rejection, только если это отказ по материалам

### Requirement: Проверки формул метрик
Формулы метрик SHALL проверяться без модели на примерах с известным значением в `evaluation/offline_checks.py`.

#### Scenario: Офлайн-проверки
- **WHEN** запускается `evaluation/offline_checks.py`
- **THEN** проверки метрик проходят: например, MRR выдачи с первым релевантным на втором месте равен 0,5, а BLEU и ROUGE-L совпадающих текстов равны 1
