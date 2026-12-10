# Задачи

- [x] 1. `site_guide.page_text`: разделы и фразы страницы, карточка товара с описанием из каталога; правило «текст страницы — тоже материалы».
- [x] 2. `card.py`: «Частный дом» убран из быстрых ответов сегмента.
- [x] 3. `site_guide.voice_request` и `voice_note`; `ui_action` `voice` в потоке ответа.
- [x] 3a. Виджет: по `voice` включает или выключает озвучку (`energytool.site.voice`) и читает ответ (через `frontend-designer`).
- [x] 4. Плавное появление блоков в окне консультанта (через `frontend-designer`).
- [x] 5. `compose.yaml`: `STAND_AUTH_FILE=` — стенд без пароля.
- [x] 6. `metrics.dialogue_report` и отчёт `dialogues` в `/api/admin/eval-reports`.
- [x] 6a. `ReportsTab.tsx`: подпись режима «Диалоги с клиентами», колонка вопроса в строках (через `frontend-designer`).
- [x] 7. Мини-чат витрины без судьи: без автозапуска и кнопки «Оценить» (через `frontend-designer`).
- [x] 8. Выгрузка сессии и всех сессий в JSON.
- [x] 8a. Кнопки «Скачать JSON» в кабинете (через `frontend-designer`).
- [x] 9. `evaluation/service_checks.py`: текст страницы в указании, сегмент без частного дома, `voice` в потоке, отчёт по диалогам, выгрузка JSON.
- [x] 10. `tsc -b`, `vite build`, проверки сервиса и без модели.
- [x] 11. Выкатка с `compose.yaml`; `/history` открывается без входа. Выкачено 2026-11-16: `/health`, `/history` (200 без входа), отчёт `dialogues`, `sessions.json`, озвучка по просьбе и ответ по карточке товара проверены на живой модели.
