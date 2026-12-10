## 1. Общий список элементов

- [x] 1.1 `frontend/src/site/data/page-elements.json`: элементы по видам страниц (метка, название, описание, слова); `tour.ts` берёт шаги из него

## 2. Сервис

- [x] 2.1 `backend/site_pages.py`: вид страницы по пути, элементы вида, поиск элемента по словам вопроса
- [x] 2.2 `backend/page_blocks.py`: действие `spotlight` (схема, правила «где …», карточка товара, предложение перехода), элементы страницы в промпте оформителя
- [x] 2.3 `backend/site_guide.py` и `backend/app.py`: инструкции консультанту на витрине через `guidance`, действия правил до генерации
- [x] 2.4 `Dockerfile`: `page-elements.json` в образ
- [x] 2.5 `evaluation/service_checks.py`, `tools/mock_proxy.py`: проверки правил, схемы, инструкций

## 3. Витрина

- [x] 3.1 `types.ts`, `pageBlocks.ts`, `pageActions.ts`: разбор и исполнение `spotlight`, отложенная подсветка после перехода
- [x] 3.2 (frontend-designer) подсветка элемента с подписью, карточка в ленте, `data-product-key` у карточек товаров

## 4. Проверка и деплой

- [x] 4.1 `service_checks.py`, `offline_checks.py`, `tsc -b`, `vite build`, `checks/search.check.ts`
- [x] 4.2 Браузер на заглушке: «где фильтры» в магазине и на главной, товар в магазине, режим на странице
- [x] 4.3 Деплой на стенд, проверка `/health` и витрины
