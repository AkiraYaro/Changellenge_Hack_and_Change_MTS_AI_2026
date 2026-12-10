"""Указание консультанту на витрине: что за страница, что на ней есть и что интерфейс сделает по этому вопросу.

Передаётся через `guidance` к ответу (ядро и промпт сабмита не меняются) и только для вопросов с пути `/site…`.
Действия правил известны до генерации, поэтому ответ может прямо сказать «подсветил фильтры»; действия оформителя
на модели выбираются после ответа, их консультант не обещает.
"""

import re

from . import page_blocks, site_pages

MAX_ELEMENTS = 10
MAX_PRICES = 8
MAX_PAGE_TEXT = 1400
MAX_DESCRIPTION = 600

# Просьбы включить или выключить чтение ответов вслух: озвучку витрины включает интерфейс, а не модель.
_VOICE_OFF = re.compile(
    r"(?:выключи|отключи|убери|останови|не\s+надо)\w*\s+(?:звук|голос|озвучк)\w*|без\s+(?:звука|голоса|озвучки)"
    r"|не\s+(?:озвучива|читай\s+вслух|говори\s+вслух)\w*|хватит\s+(?:говорить|озвучивать|читать)",
    re.IGNORECASE,
)
_VOICE_ON = re.compile(
    r"озвуч\w*|вслух|голосом|(?:включи|вкл)\w*\s+(?:звук|голос|озвучк)\w*|говори\s+со\s+мной",
    re.IGNORECASE,
)


def voice_request(question):
    """True — просят читать ответы вслух, False — перестать, None — о голосе речи нет."""
    text = question or ""
    if _VOICE_OFF.search(text):
        return False
    if _VOICE_ON.search(text):
        return True
    return None


def voice_note(on):
    if on is None:
        return ""
    if on:
        return ("Клиент просит говорить голосом: интерфейс сайта сам включит озвучку и прочитает этот ответ вслух. "
                "Коротко скажи, что включил озвучку, и ответь на вопрос, если он есть. Не пиши, что не умеешь "
                "говорить или озвучивать.")
    return "Клиент просит не озвучивать ответы: интерфейс сайта выключит озвучку. Коротко подтверди это."


def _page_title(page_path):
    page = site_pages.by_path(page_path)
    if page:
        return page.title
    if site_pages.kind_of(page_path) == "product":
        key = page_path.rstrip("/").rsplit("/", 1)[-1]
        product = next((p for p in page_blocks.catalog() if p.key == key), None)
        if product:
            return product.name
    return "страница сайта"


def _product_of(page_path):
    if site_pages.kind_of(page_path) != "product":
        return None
    key = page_path.rstrip("/").rsplit("/", 1)[-1]
    return next((p for p in page_blocks.catalog() if p.key == key), None)


def page_text(page_path):
    """Текст открытой страницы для ответа: разделы и первые фразы страницы или карточка товара.

    Кнопки страниц задают вопросы о самой странице («Расскажите про страницу…», «Расскажите про «товар»…»);
    без её текста модель видит только фрагменты базы знаний и отвечает, что сведений нет.
    """
    product = _product_of(page_path)
    if product:
        lines = [f"Карточка товара на этой странице: «{product.name}» — {product.kind}"
                 + (f", связь {product.connection}" if product.connection else "")
                 + f", цена {page_blocks.price_text(product)}."]
        if product.description:
            lines.append("Описание: " + product.description[:MAX_DESCRIPTION])
        lines.append("Корзины на витрине нет: заказать товар можно через заявку менеджеру в этом чате "
                     "(«Связаться со специалистом»), менеджер свяжется и уточнит объект и количество.")
        return "\n".join(lines)
    page = site_pages.by_path(page_path)
    if page is None or not (page.headings or page.sentences):
        return ""
    lines = []
    if page.headings:
        lines.append("Разделы этой страницы: " + "; ".join(page.headings[:12]) + ".")
    size = sum(len(line) for line in lines)
    for quote, _ in page.sentences:
        if size + len(quote) > MAX_PAGE_TEXT:
            break
        lines.append("- " + quote)
        size += len(quote)
    return "Текст этой страницы сайта:\n" + "\n".join(lines)


def _describe(block):
    kind = block["kind"]
    if kind == "spotlight":
        where = "" if block.get("_here") else f" на странице «{block.get('_page')}»"
        return f"подсветит элемент «{block['title']}»{where}"
    if kind == "navigate":
        how = "откроет" if block.get("auto") else "предложит открыть"
        return f"{how} страницу «{block['title']}» (с кнопкой «Вернуться»)"
    if kind == "tour":
        return "запустит пошаговый гид по этой странице"
    if kind == "reset":
        return "уберёт подборки и вернёт страницу как было"
    return ""


def guidance(question, page_path, actions=None, actions_on=True):
    """Текст указания для вопроса на витрине или пустая строка без пути витрины.

    actions_on=False — клиент выключил «Действия на странице»: описание страницы остаётся, действий и блоков нет.
    """
    if not page_path:
        return ""
    if not actions_on:
        actions = []
    elif actions is None:
        actions = page_blocks.planned_actions(question, page_path)
    kind = site_pages.kind_of(page_path)
    here = page_path.rstrip("/") or "/site"
    lines = [
        f"Клиент сейчас на сайте МТС Energytool, на странице «{_page_title(page_path)}» "
        f"({site_pages.KIND_TITLES[kind]}). Ты встроен в эту страницу.",
        "Интерфейс умеет: показать в окне консультанта рядом с ответом подборку товаров, диаграмму, таблицу, "
        "чек-лист, пояснение термина или ссылки на страницы сайта и места на них; выделить на странице фразу, на которую опирается ответ; открыть другую страницу сайта с кнопкой "
        "«Вернуться»; подсветить элемент страницы с подписью; провести гид по странице (кнопка «Гид по странице» "
        "вверху или просьба «проведи по странице»); читать ответы вслух (кнопка озвучки в окне или просьба «озвучь»). Действия выбирает интерфейс, не ты."
        if actions_on else
        "Клиент выключил «Действия на странице»: интерфейс ничего не показывает, не подсвечивает и не открывает, "
        "отвечай только текстом. Где что находится, объясняй словами по описанию ниже.",
        "Элементы этой страницы:",
    ]
    for item in site_pages.elements_of(kind)[:MAX_ELEMENTS]:
        lines.append(f"- {item.title}: {item.text}")
    text = page_text(page_path)
    if text:
        lines.append(text)
        lines.append("Текст страницы и карточка товара выше — тоже твои материалы. На вопрос об этой странице "
                     "или товаре («расскажите про страницу», «подойдёт ли», «как заказать») отвечай по ним и по "
                     "фрагментам базы знаний; не пиши, что сведений нет, если ответ есть в тексте страницы. "
                     "Чего нет ни там, ни во фрагментах, не придумывай: предложи уточнить у менеджера.")
    described = []
    for block in actions:
        if block["kind"] == "spotlight":
            page = site_pages.by_path(block["path"])
            block = {**block, "_here": block["path"] == here, "_page": page.title if page else "товара"}
        text = _describe(block)
        if text:
            described.append(text)
    compared = page_blocks.compare_candidates(question)
    priced = compared or page_blocks.named_products(question)
    if priced:
        lines.append("Цены каталога витрины (клиент видит их в карточках магазина):")
        for product in priced[:MAX_PRICES]:
            lines.append(f"- {product.name}: {page_blocks.price_text(product)}")
        if len(priced) > MAX_PRICES:
            lines.append(f"- ещё похожих моделей: {len(priced) - MAX_PRICES}")
        lines.append("Не пиши, что цен этих товаров нет: называй цены из этого списка, а итоговую стоимость "
                     "проекта предложи уточнить у менеджера.")
    shown = {block["kind"] for block in page_blocks.compare_rule(question, compared)} if actions_on else set()
    if shown:
        what = " и ".join(name for kind, name in (("bar_chart", "диаграмму цен"), ("table", "таблицу сравнения"))
                          if kind in shown)
        described.append(f"покажет рядом с ответом {what} этих товаров")
    if described:
        lines.append("По этому вопросу интерфейс " + "; ".join(described) + ". Можешь коротко сослаться на это.")
    else:
        lines.append("По этому вопросу интерфейс сам ничего на странице не подсвечивает и не открывает: "
                     "не пиши, что что-то показал, подсветил или открыл.")
    lines.append(
        "Вопросы о самом сайте (где что находится, как пользоваться страницей, поиском, фильтрами, гидом) "
        "отвечай коротко по этому описанию, без уточняющих вопросов и без слов о том, что в материалах этого нет. "
        "Не обещай действий на странице, кроме перечисленных."
    )
    return "\n".join(lines)


def combine(*parts):
    """Склейка указаний: пустые части пропускаются."""
    return "\n".join(part for part in parts if part)
