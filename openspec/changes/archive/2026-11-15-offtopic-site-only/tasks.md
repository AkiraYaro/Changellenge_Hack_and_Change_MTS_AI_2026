# Задачи

## 1. Код
- [x] 1.1 `core/consultant.py`: параметр `system_extra` у `Consultant`, дописывается к `ANSWER_SYSTEM`
- [x] 1.2 Правило `OFFTOPIC_RULE` — из `core/prompts.py` в `backend/engine.py`, консультант веб-сервиса создаётся с ним
- [x] 1.3 Удалить `offtopic_rule` из `core/variant.py` и вариант `no-offtopic-rule` из `tools/variants.py`; гипотеза `default` — без упоминания правила

## 2. Проверки
- [x] 2.1 `evaluation/offline_checks.py`: промпт по умолчанию — прежний; `system_extra` попадает в системную часть; консультант веб-сервиса получает правило
- [x] 2.2 Пересборка архивов на `a94c9dc-dirty`: `default` `f316e931e261`, `related-fact` `8afce8ca01d4`, `strict-numbers` `e53d17e81a9b`; в архивах нет правила; архив `no-offtopic-rule` и устаревшие строки журнала удалены

## 3. Документация
- [x] 3.1 `experiments.md`, `roadmap.md`, `score-improvement-review.md`: `default` снова равен конфигурации 0,635; результаты Qwen — `default` с правилом сайта против архива без правила
- [x] 3.2 Архив изменения (documentator)
