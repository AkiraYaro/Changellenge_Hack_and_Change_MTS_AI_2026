## 1. Без уточняющего вопроса при сравнении
- [x] 1.1 `card.guidance(state, ask=True)` и `card.quick_replies(..., ask=True)`: при `ask=False` вопроса и вариантов нет, известные поля передаются
- [x] 1.2 `app.py`: `ask=False`, если на витрине вопрос — сравнение 2+ товаров каталога (`page_blocks.compare_candidates`)
- [x] 1.3 Проверка в `service_checks.py`

## 2. Мини-чат (frontend-designer)
- [x] 2.1 Строка переключателей в одну строку на 1280 px и на 390 px
- [x] 2.2 Проверка мини-чата на 390 px, исправление найденного

## 3. Проверка и документация
- [x] 3.1 `service_checks`, `offline_checks`, `tsc -b`, `vite build`
- [x] 3.2 `roadmap.md`: строка P3; архив изменения (documentator)
