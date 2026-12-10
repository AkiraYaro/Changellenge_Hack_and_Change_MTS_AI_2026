## 1. Код

- [x] 1.1 `RERANKER_MODEL=none|off` отключает реранжирование
- [x] 1.2 Вариант `reasoning_effort: "none"` в списке отключения рассуждений
- [x] 1.3 `PUBLISH_HOST` в `compose.yaml`, `.env.example`, README
- [x] 1.5 Файл готовых векторов `embeddings-index.npz` (`core/retrieval.py`) и `tools/build_index.py` с паузами на 429
- [x] 1.4 `offline_checks.py` проходит; проверка отключённого реранкера

## 2. Стенд

- [x] 2.1 Код и `data/knowledge-base.zip` на сервере, `docker compose up --build` с `PUBLISH_HOST=127.0.0.1`
- [x] 2.2 nginx: поддомен, basic auth, поток без буферизации, сертификат Let's Encrypt
- [x] 2.3 Секреты — скрипт пользователя (ключ Google AI Studio, пароль стенда, `ADMIN_TOKEN`)
- [x] 2.4 Проверка: 401 без пароля, редирект с HTTP, порт закрыт снаружи, `/health` ready, ответ модели с отладкой в браузере (через туннель)

## 3. Вход на стенд

- [x] 3.1 `backend/auth.py`: проверка APR1 по файлу htpasswd, подписанная cookie; `/api/auth/login|logout|me`, перенаправление на `/login`
- [x] 3.2 Страница `/login` в стиле МТС (`frontend-designer`), переход на вход при 401 «Нужен вход на стенд»
- [x] 3.3 `service_checks.py`: вход, подделанная cookie, кириллический логин
- [x] 3.4 На стенде: файл паролей в томе, `STAND_SECRET`, basic auth в nginx снят

## 4. Документация

- [x] 4.1 README: раздел о стенде на Gemini; архивирование изменения
