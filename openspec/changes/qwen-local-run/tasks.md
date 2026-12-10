# Задачи

## 1. Прогон
- [x] 1.1 `tools/local_run.py`: `--provider deepinfra` — окружение стенда, ключ из `.env`, без прокси Codex и без увеличенных лимитов

## 2. Оценка
- [x] 2.1 Прогоны на демо-вопросах: `default`, `no-offtopic-rule`, `related-fact`, `strict-numbers`, по 3 повтора (`runs/answers-qwen-*-rN.csv`), заглушек 0
- [ ] 2.2 Судья Codex против `runs/answers-baseline.csv`; итоги в `openspec/reference/experiments.md`. Отсужено 11 из 12; `strict-numbers` r3 — после сброса лимита Codex

## 3. Завершение
- [ ] 3.1 Документация (documentator): архив изменения, команда в `CLAUDE.md`
