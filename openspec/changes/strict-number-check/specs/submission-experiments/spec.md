## ADDED Requirements

### Requirement: Вариант строгой проверки чисел
Набор вариантов сабмита SHALL содержать вариант `strict-numbers`, который включает `strict_numbers`. Остальные параметры SHALL совпадать с `default`.

#### Scenario: Сборка варианта
- **WHEN** архив собирается с `--variant strict-numbers`
- **THEN** `variant.py` в архиве содержит `strict_numbers = True`, остальные параметры совпадают с `default`

#### Scenario: Сборка по умолчанию
- **WHEN** архив собирается без `--variant`
- **THEN** `strict_numbers` равен `False`
