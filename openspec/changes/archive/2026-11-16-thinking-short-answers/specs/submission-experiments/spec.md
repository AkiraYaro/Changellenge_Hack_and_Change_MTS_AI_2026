## ADDED Requirements

### Requirement: Варианты рассуждения с коротким ответом
Вариант `thinking-short` SHALL собирать архив с `answer_thinking` = True, `length_rule` = `"short"`, `max_answer_words` = 65 и `retry_target_words` = 50; вариант `thinking-plan` SHALL добавлять к нему план рассуждения в `answer_system_extra`.

#### Scenario: Сборка thinking-plan
- **WHEN** `python tools/build_submission.py --variant thinking-plan`
- **THEN** `variant.py` в архиве содержит эти значения и правило 13 с планом рассуждения
