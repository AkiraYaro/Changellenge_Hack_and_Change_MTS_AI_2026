## 1. Реализация

- [x] 1.1 `core/variant.py`: `analyze_first_turn` (True); `core/consultant.py`: пропуск анализа для реплики без истории в `reply` и `stream`
- [x] 1.2 `tools/variants.py`: вариант `golden-fast-first` (`golden-prompt` + `analyze_first_turn=False`)

## 2. Проверка

- [x] 2.1 Офлайн-проверка: без истории и с выключенным параметром анализа нет; с историей — есть
- [x] 2.2 Три прогона и оценка по эталону: 8,43 против `golden-prompt` 8,09; вызовов модели 23 вместо 36 на 18 вопросов

## 3. Решение и документация

- [x] 3.1 `False` по умолчанию; `evaluation/service_checks.py`: на первой реплике чата нет замера анализа
- [x] 3.2 Выводы в `openspec/reference/experiments.md`; архивирование изменения
