## ADDED Requirements

### Requirement: Порог сходства образцов
При `examples_min_similarity` больше нуля консультант SHALL включать в промпт ближайший образец всегда, а следующие (до `examples_per_answer`) — только если их сходство с вопросом не ниже порога. При `examples_min_similarity` = 0 набор образцов SHALL совпадать с прежним.

#### Scenario: Дальние образцы
- **WHEN** у второго и третьего ближайших образцов сходство ниже порога
- **THEN** в промпте остаётся только ближайший образец

#### Scenario: Порог выключен
- **WHEN** `examples_min_similarity` = 0
- **THEN** в промпте прежние `examples_per_answer` ближайших образцов
