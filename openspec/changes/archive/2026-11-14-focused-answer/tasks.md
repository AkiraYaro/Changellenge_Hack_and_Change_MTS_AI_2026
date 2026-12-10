# Задачи

## 1. Вариант
- [x] 1.1 `tools/variants.py`: вариант `focused-answer` (правило 13 в `answer_system_extra`)
- [x] 1.2 `offline_checks.py` проходит; правило попадает в системный промпт собранного архива
- [x] 1.3 Локальный прогон (Codex) и судья против baseline: 0,792 (12/1/5) против 0,614 у `default` (10/7/1), один прогон

## 2. Сабмиты
- [x] 2.1 Сборка `focused-answer`, `with-hint`, `short-60`; проверка флагов в распакованных архивах
- [x] 2.2 Оценки платформы в `runs/experiments.csv`: `focused-answer` 0,500, `short-60` 0,595, `with-hint` 0,635

## 3. Завершение
- [x] 3.1 Документация (documentator): итоги в `experiments.md`, архив изменения; лучший вариант (`with-hint`, 0,635) переносится в значения по умолчанию отдельным изменением `hint-by-default`
