# Задачи

## 1. Разметка
- [x] 1.1 `tools/annotate_chunks.py`: промпт, Codex пачками, проверка JSON (нет новых чисел), продолжение с места остановки, `data/chunk-annotations.json`
- [x] 1.2 Разметить базу (232 из 232, 1068 вопросов), выборочно проверить качество

## 2. Ядро
- [x] 2.1 `core/annotations.py`: загрузка разметки (модуль `kb_annotations` или JSON по `CHUNK_ANNOTATIONS_FILE`), сопоставление по хешу текста
- [x] 2.2 `core/retrieval.py`: разметка в лексических каналах; плотный канал с несколькими векторами на фрагмент (максимум); векторы из модуля `kb_vectors`
- [x] 2.3 Переключатель варианта `chunk_annotations`; проверки в `offline_checks.py`

## 3. Векторы и сабмит
- [x] 3.1 `tools/build_index.py --local` (bge-m3 по открытым весам) и векторы вопросов разметки — код готов; локальный запуск не проверен: на диске нет места под веса (2,3 ГБ)
- [x] 3.2 `tools/build_submission.py`: `kb_annotations.py`, `kb_vectors.py` в корне ZIP; проверка размера
- [x] 3.3 Сервис и стенд: `CHUNK_ANNOTATIONS_FILE` (как `EMBEDDINGS_FILE`), `.env.example`

## 4. Замер
- [x] 4.1 `rag_eval.py --retrieval-only` до и после (`runs/rag-lexical-before.json`, `runs/rag-lexical-annotated.json`); итог в `experiments.md`

## 5. Завершение
- [x] 5.1 Документация (documentator), архив изменения
