## 1. Сервис

- [x] 1.1 `backend/page_blocks.py`: каталог из `catalog.json`, схема и проверка блоков, проверка чисел, правила без модели, оформитель на модели, объединение
- [x] 1.2 `backend/app.py`: `page.path` в теле сообщения; событие `page_blocks` после `done`
- [x] 1.3 `Dockerfile`: каталог витрины в образ
- [x] 1.4 `tools/mock_proxy.py`: ответ оформителя (диаграмма по числам ответа, одна выдуманная цифра для проверки отбрасывания)
- [x] 1.5 `evaluation/service_checks.py`: проверка схемы, чисел, правил, порядка событий

## 2. Витрина

- [x] 2.1 `types.ts`, `api.ts`: тип блока и разбор события; `useConsultant.ts`: снятие «отвечает» на `done`, передача блоков и пути страницы
- [x] 2.2 `site/pageBlocks.ts`: хранилище блоков и фильтра магазина, проверка на клиенте
- [x] 2.3 `site/blocks/*`: компоненты блоков (frontend-designer)
- [x] 2.4 Панель в `SiteLayout.tsx`, фильтр в `Shop.tsx`, стили (frontend-designer)

## 3. Проверка

- [x] 3.1 `offline_checks.py`, `service_checks.py`
- [x] 3.2 `tsc -b`, `vite build`, `checks/search.check.ts`
- [x] 3.3 Просмотр в браузере на заглушке: магазин с фильтром, диаграмма, сброс, 390 px
