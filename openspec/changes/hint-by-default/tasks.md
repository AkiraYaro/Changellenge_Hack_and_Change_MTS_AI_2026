# Задачи

## 1. Значения по умолчанию
- [x] 1.1 `core/variant.py`: `parameter_hint` = True, комментарий с оценкой платформы
- [x] 1.2 `tools/variants.py`: `with-hint` заменён на `no-hint`; описание `default`
- [x] 1.3 `evaluation/offline_checks.py`: проверка по умолчанию и при выключении

## 2. Проверка
- [x] 2.1 `offline_checks.py` проходит; в собранном архиве `parameter_hint` = True

## 3. Следующие варианты поверх нового default
- [x] 3.1 `tools/variants.py`: `examples-5` (`examples_per_answer` 5); `no-revise` уже есть
- [x] 3.2 Сборка `default` (повтор with-hint), `examples-5`, `no-revise`
- [ ] 3.3 Оценки платформы в `runs/experiments.csv`

## 4. Завершение
- [ ] 4.1 Документация (documentator): `experiments.md`, перенос требования в спецификацию, архив
