## ADDED Requirements

### Requirement: Локальный baseline и Score по формуле платформы
Проект SHALL строить ответы собственного baseline на демо-вопросы (`tools/baseline_answers.py`: лексический поиск по вопросу, 5 фрагментов, простой промпт) в `runs/answers-baseline.csv`. Стенд `evaluation/judge.py` SHALL считать по ним Match Rate, Win Rate и Score варианта той же методикой и тем же модулем `evaluation/judging.py`, что и сервис.

#### Scenario: Score варианта относительно baseline
- **WHEN** команда построила `runs/answers-baseline.csv` и запускает `evaluation/judge.py --a runs/answers-baseline.csv --b runs/answers-<вариант>-r1.csv`
- **THEN** стенд выводит Score, Match Rate, Win Rate, число побед, ничьих и поражений и вопросы, где вариант хуже baseline

#### Scenario: Генерация через Codex
- **WHEN** ключа к модели платформы нет и запущен `tools/baseline_answers.py --codex`
- **THEN** baseline генерируется через Codex CLI тем же адресом, что и `tools/local_run.py`
