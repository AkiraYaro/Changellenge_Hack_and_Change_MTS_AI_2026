"""Собирает данные демо-сайта из публичных материалов energytool.mts.ru.

Вход: tools/scrape-out/pages-structured.json (структура страниц) и shop.json (каталог магазина,
открытый ответ API сайта). Выход: frontend/src/site/data/pages.json и catalog.json.
Картинки лежат в frontend/public/energytool/ и в данных заменены на локальные пути.
"""
import json
import os
import re
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'frontend', 'src', 'site', 'data')
SRC = os.path.join(ROOT, 'tools', 'scrape-out')


def local_image(src: str) -> str:
    name = os.path.basename(urllib.parse.urlparse(src).path)
    return '/energytool/media/' + name


def build_pages():
    pages = json.load(open(os.path.join(SRC, 'pages-structured.json'), encoding='utf-8'))
    result = []
    for page in pages:
        blocks = page['blocks']
        # Шапка сайта заканчивается кнопкой «Войти»: всё до неё — навигация.
        for i, b in enumerate(blocks[:12]):
            if b['t'] == 'button' and b['text'].strip() == 'Войти':
                blocks = blocks[i + 1:]
                break
        clean = []
        for b in blocks:
            item = {'t': b['t']}
            if b['t'] == 'img':
                if b['src'].startswith('data:'):
                    continue
                item['src'] = local_image(b['src'])
                item['alt'] = b.get('alt', '')
            else:
                item['text'] = b['text']
                if b.get('href'):
                    item['href'] = b['href']
            clean.append(item)
        slug = page['url'].strip('/') or 'home'
        result.append({
            'slug': slug,
            'path': page['url'],
            'section': slug.split('/')[0] if slug != 'home' else 'home',
            'title': page['title'],
            'description': page['description'],
            'blocks': clean,
        })
    return result


CATEGORY_ID = {
    'Счетчики учета электроэнергии': 'meters',
    'Специальные предложения': 'meters',
    'Счетчики холодной воды': 'meters',
    'Модемы': 'communication',
    'Устройство сбора и преобразования данных ': 'communication',
    'Датчики избыточного давления жидкости в трубопроводе': 'communication',
    'Услуги и лицензии': 'services',
}


def shop_image(product_id: int):
    folder = os.path.join(ROOT, 'frontend', 'public', 'energytool', 'shop')
    for name in sorted(os.listdir(folder)):
        if name.startswith(f'{product_id}-'):
            return '/energytool/shop/' + name
    return None


def build_catalog():
    shop = json.load(open(os.path.join(SRC, 'shop.json'), encoding='utf-8'))
    items = []
    for x in shop:
        if x.get('hide_flag'):
            continue
        price = x['price'] if x['price'] and x['price'] > 0 else None
        image = x.get('image_url')
        items.append({
            'id': x['id'],
            'slug': x['id_name'],
            'name': x['name'].strip(),
            'category': x['category'].strip(),
            'categoryId': CATEGORY_ID.get(x['category'], 'communication'),
            'connection': x.get('conn_type') or None,
            'description': (x.get('desc') or '').strip(),
            'docs': x.get('docs') or {},
            'image': shop_image(x['id']) if image else None,
            'price': price,
            'priceType': x['price_type'],
            'promotions': x.get('promotions') or [],
            'tooltip': x.get('tooltip'),
            'added': x.get('date'),
        })
    return items


def main():
    os.makedirs(OUT, exist_ok=True)
    pages, catalog = build_pages(), build_catalog()
    json.dump(pages, open(os.path.join(OUT, 'pages.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    json.dump(catalog, open(os.path.join(OUT, 'catalog.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'страниц: {len(pages)}, товаров: {len(catalog)}')


if __name__ == '__main__':
    main()
