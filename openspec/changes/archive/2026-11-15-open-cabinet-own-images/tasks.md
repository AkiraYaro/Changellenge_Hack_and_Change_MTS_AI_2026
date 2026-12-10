# Задачи

## 1. Кабинет без токена
- [x] 1.1 Убрать `admin_token` из `backend/config.py`, `require_admin` и печать токена из `backend/app.py`
- [x] 1.2 Убрать экран ввода токена и заголовок `X-Admin-Token` из `frontend/src/History.tsx` и `frontend/src/api.ts`
- [x] 1.3 Обновить `evaluation/service_checks.py`: кабинет открыт без токена, за входом на стенде — закрыт до входа
- [x] 1.4 Убрать `ADMIN_TOKEN` из `.env.example` и `README.md`

## 2. Свои картинки
- [x] 2.1 Не показывать картинки `/energytool/media/` на страницах содержимого (кроме фото товаров), убрать QR Telegram
- [x] 2.2 Свои значки карточек по теме карточки
- [x] 2.3 Удалить неиспользуемые файлы из `frontend/public/energytool/media/`

## 3. Шапка
- [x] 3.1 Активный пункт: красная полоса по всей ширине, скруглённая по форме пункта

## 4. Проверка
- [x] 4.1 Сборка фронтенда, `offline_checks.py`, `service_checks.py`
- [x] 4.2 Скриншоты `/site/metering-devices`, `/site/termokontur`, `/site/shop`
