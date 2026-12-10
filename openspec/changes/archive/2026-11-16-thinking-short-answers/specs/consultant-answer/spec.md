## ADDED Requirements

### Requirement: Короткое правило длины
При `length_rule` = `"short"` (промпт основы, не `golden` и не `compact`) правило 3 системного промпта SHALL заменяться на «обычно 2–3 предложения, 30–60 слов; не более 80 слов»; остальные правила SHALL оставаться прежними.

#### Scenario: Короткое правило
- **WHEN** `length_rule` = `"short"` и `answer_style` = `"legacy"`
- **THEN** в системном промпте есть `LENGTH_RULE_SHORT` и нет «40–90 слов», число строк промпта не меняется
