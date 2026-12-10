# Задачи

## 1. Методика судьи
- [x] 1.1 `evaluation/judging.py`: шкала, промпты судьи (с эталоном и по фрагментам базы), `judge_pair` (два раунда), `metrics`, промпт и `baseline_messages`, `verdict_label`
- [x] 1.2 `evaluation/judge.py` использует `judging.py` (поведение и вывод прежние)
- [x] 1.3 `tools/baseline_answers.py` → `runs/answers-baseline.csv` (`--codex` через `tools/codex_proxy.py`)

## 2. Сервис
- [x] 2.1 `backend/judge.py`: эталон демо-набора по реплике, ответ baseline, оценка хода, итог сессии
- [x] 2.2 `Storage.update_trace`; `POST /api/sessions/{id}/messages/{message_id}/judge`; `judge_summary` в истории кабинета
- [x] 2.3 Путь к `evaluation/` в `backend/config.py`, `COPY evaluation/judging.py` в Dockerfile
- [x] 2.4 Проверки в `evaluation/offline_checks.py` (метрики, разбор вердикта, сопоставление с демо-вопросом) и в `evaluation/service_checks.py` (эндпоинт на заглушке)

## 3. Интерфейс (frontend-designer)
- [x] 3.1 Типы и API-вызов оценки
- [x] 3.2 Полоса итога диалога вверху чата в режиме отладки
- [x] 3.3 Блок оценки хода первым в `DebugPanel`; итог в истории кабинета
- [x] 3.4 Сборка: `tsc -b` и `vite build` (npm run build ломается на `&` в пути)

## 4. Завершение
- [x] 4.1 Документация (documentator), архив изменения
