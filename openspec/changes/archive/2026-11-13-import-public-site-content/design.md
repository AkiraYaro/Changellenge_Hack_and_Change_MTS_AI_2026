## Источники и этика

Только публичное: карта сайта (`sitemap.xml`), страницы без входа и открытый ответ `GET /api/shop`,
который страница магазина запрашивает сама. Запросы разовые, по одному на страницу; `robots.txt`
запрещает только адреса с параметрами и оформление заказа. Содержимое — демонстрационная копия для
хакатона, не для публикации; на стенде оно за входом.

## Данные

- `pages.json`: `{slug, path, section, title, description, blocks[]}`; блок — `h1..h6`, `p`, `li`,
  `td/th`, `a`, `button`, `text`, `img`. Шапка сайта отрезана.
- `catalog.json`: `{id, slug, name, category, categoryId, connection, description, docs, image, price,
  priceType, promotions, tooltip, added}`; `price = null` — цена по запросу.
- Сырьё лежит в `tools/scrape-out/` (повторная сборка данных: `python tools/build_site_data.py`).

## Интерфейс

Страницы рисуются общим компонентом по блокам; маршруты `/site/<путь настоящего сайта>`. Карточка
товара `/site/shop/:slug`. Виджет консультанта остаётся на всех страницах.
