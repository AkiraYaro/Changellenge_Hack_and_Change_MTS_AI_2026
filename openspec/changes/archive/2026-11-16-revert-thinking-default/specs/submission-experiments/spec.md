## MODIFIED Requirements

### Requirement: Варианты рассуждения с коротким ответом
Вариант `thinking-short` SHALL собирать архив с `answer_thinking` = True, `length_rule` = `"short"`, `max_answer_words` = 65 и `retry_target_words` = 50 (на платформе 0,543). Вариант `thinking-plan` SHALL собирать архив с `answer_thinking` = True и планом рассуждения в `answer_system_extra`; правило длины и порог SHALL оставаться как в `default`.

#### Scenario: Сборка thinking-plan
- **WHEN** `python tools/build_submission.py --variant thinking-plan`
- **THEN** `variant.py` в архиве содержит `answer_thinking` = True и правило 13 с планом рассуждения, `length_rule` = `"words"`, порог 80/60
