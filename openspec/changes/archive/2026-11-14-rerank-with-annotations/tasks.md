# Задачи

## 1. Замер
- [x] 1.1 (отменено: платформа ответила, 0,578 против 0,589/0,598) Пробный замер локальным Qwen3-Reranker-0.6B: документ «только текст» против «краткое содержание + текст + вопросы» на 18 демо-вопросах (ранг нужного фрагмента после реранжирования, MRR) (проверено на 1 вопросе 2026-11-14: работает, 711 с; полный прогон — в терминале пользователя)
- [x] 1.2 `evaluation/rag_eval.py`: флаги `--local-rerank` и `--rerank-annotations`; поля `rerank` и `rerank_annotations` в настройках отчёта

## 2. Ядро
- [x] 2.1 `core/variant.py`: параметр `rerank_annotations` (False); `chunk_annotations` → False
- [x] 2.2 `core/retrieval.py`: документ реранкера с разметкой при включённом параметре, обрезка с сохранением текста фрагмента
- [x] 2.3 `tools/variants.py`: вариант `rerank-annotations`; `no-annotations` совпадает с новым значением по умолчанию — заменить на `lexical-annotations` (`chunk_annotations` = True)
- [x] 2.4 `evaluation/offline_checks.py`: документ реранкера с разметкой и без неё на `MarkerEmbedClient` или заглушке реранкера

## 3. Проверка и сабмит
- [x] 3.1 `offline_checks.py`, `service_checks.py`
- [x] 3.2 Сборка `default` и `rerank-annotations`, распаковка, проверка разметки и векторов в архиве
- [x] 3.3 Оценки сабмитов 2026-11-13 в `runs/experiments.csv`

## 4. Завершение
- [x] 4.1 Документация (documentator): итоги в `experiments.md` (оценки, диагностика, оговорка о шуме `short-80`, замеры плотного канала), архив изменения
