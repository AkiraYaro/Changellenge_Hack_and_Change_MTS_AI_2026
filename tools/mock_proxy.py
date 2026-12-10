"""Заглушка OpenAI-совместимого прокси для проверок и просмотра интерфейса без настоящей модели.

Запуск: python tools/mock_proxy.py [порт] [адрес]   (по умолчанию 8090 и 127.0.0.1)
Затем в .env: LLM_BASE_URL=http://127.0.0.1:8090/v1 и любой непустой LLM_API_KEY.
Для сервиса в Docker: адрес 0.0.0.0 и LLM_BASE_URL=http://host.docker.internal:8090/v1.

Ответы — не консультация: заглушка пересказывает начало первого найденного фрагмента,
чтобы были видны поток, этапы, отладка и сценарий заявки.
"""

import hashlib
import json
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend import card as client_card  # noqa: E402

EMBEDDING_SIZE = 64
_FRAGMENT = re.compile(r"\[Найденные фрагменты\]\s*###[^\n]*\n(.+?)(?:\n\n|\Z)", re.DOTALL)
_LAST_CLIENT = re.compile(r"Клиент: ([^\n]*)\n*\Z")
_SPOT = re.compile(r"интерфейс подсветит элемент «([^»]+)»")
_ASK = re.compile(r"закончи ответ одним коротким вопросом: ([^\n]+?)\.?$", re.MULTILINE)
# Поле, которое правила не находят, а «модель» находит: так проверки видят слияние с моделью.
_ROOF = re.compile(r"крыш|кровл", re.IGNORECASE)
MODEL_ONLY_OBJECT = "здание с кровлей под панели"


def card_for(user):
    """Карточка по диалогу: те же правила, что в сервисе, плюс одно поле, которого правила не находят."""
    state = client_card.empty()
    lines = re.findall(r"Клиент: ([^\n]*)", user)
    for line in lines:
        client_card.observe(state, line)
    values = dict(state["values"])
    if not values.get("object") and any(_ROOF.search(line) for line in lines):
        values["object"] = MODEL_ONLY_OBJECT
    return {field: values.get(field, "") for field in client_card.FIELDS}


def with_guidance(answer, system):
    """Учитывает указание сервиса: ветка частного лица, подсветка на витрине и уточняющий вопрос по карточке."""
    spot = _SPOT.search(system)
    if spot:
        answer = f"Подсветил на странице: «{spot.group(1)}». " + answer
    if "частное лицо" in system:
        return "Направление EnergyTool ориентировано на бизнес, с частными домами мы не работаем. " + answer
    ask = _ASK.search(system)
    if ask:
        return f"{answer} Подскажите, {ask.group(1)}?"
    return answer


INVENTED_VALUE = 987654321


def designer_blocks(user):
    """Оформитель страницы: диаграмма по первым числам ответа, шаги по предложениям ответа,
    а также блок неизвестного вида и диаграмма с выдуманной цифрой — сервис должен их отбросить."""
    answer = user.rsplit("Ответ консультанта: ", 1)[-1]
    numbers = [n for n in re.findall(r"\d+(?:[.,]\d+)?", answer)][:3]
    blocks = [{"kind": "html", "html": "<b>нельзя</b>"},
              {"kind": "bar_chart", "title": "Выдумка", "unit": "₽",
               "items": [{"label": "А", "value": INVENTED_VALUE}, {"label": "Б", "value": 1}]},
              # Переходы: чужой адрес отбрасывается, `auto` от модели снимается, гид модель не запускает.
              {"kind": "navigate", "path": "https://example.com"},
              {"kind": "navigate", "path": "/site/orem", "auto": True},
              {"kind": "tour"},
              # Подсветка: метка вне списка элементов страницы отбрасывается.
              {"kind": "spotlight", "path": "/site/shop", "target": "#main"},
              # Ссылки: чужой адрес отбрасывается, выдуманный раздел убирается, ссылка на страницу остаётся.
              {"kind": "links", "items": [{"path": "/site/shop", "target": "filters"},
                                          {"path": "/site/askue/price", "section": "Тарифы"},
                                          {"path": "/site/orem", "section": "Выдуманный раздел"},
                                          {"path": "https://example.com"}]}]
    if len(numbers) >= 2:
        blocks.append({"kind": "bar_chart", "title": "Числа из ответа", "unit": "",
                       "items": [{"label": f"Значение {i + 1}", "value": float(n.replace(",", "."))}
                                 for i, n in enumerate(numbers)]})
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", answer.replace("[Заглушка модели]", "")) if s.strip()]
    if len(sentences) >= 2:
        blocks.append({"kind": "checklist", "title": "Коротко из ответа", "items": [s[:140] for s in sentences[:4]]})
    return blocks


def embedding(text):
    """Детерминированный вектор по символьным триграммам: близкие тексты дают близкие векторы."""
    vector = [0.0] * EMBEDDING_SIZE
    text = text.lower()
    for i in range(len(text) - 2):
        digest = hashlib.md5(text[i:i + 3].encode("utf-8")).digest()
        vector[digest[0] % EMBEDDING_SIZE] += 1.0 if digest[1] % 2 else -1.0
    return vector


def overlap(query, document):
    words = set(re.findall(r"[а-яёa-z0-9]{4,}", query.lower()))
    if not words:
        return 0.0
    text = document.lower()
    return sum(1 for word in words if word[:5] in text) / len(words)


def text_of(content):
    """Текст сообщения: строка или части content (text и image_url) в формате OpenAI."""
    if isinstance(content, list):
        return "\n".join(part.get("text", "") for part in content if part.get("type") == "text")
    return content or ""


def answer_for(messages):
    messages = [{**message, "content": text_of(message.get("content"))} for message in messages]
    system = messages[0]["content"] if messages else ""
    user = messages[-1]["content"] if messages else ""
    prompt = "\n".join(message["content"] for message in messages if message["role"] == "user")
    if "оформитель страницы" in system:
        return json.dumps({"blocks": designer_blocks(user)}, ensure_ascii=False)
    if "Верни только JSON" in system and "карточку клиента" in system:
        return json.dumps(card_for(user), ensure_ascii=False)
    if "Верни только JSON" in system and "standalone" in system:
        last = _LAST_CLIENT.search(user)
        question = last.group(1) if last else user[-200:]
        return json.dumps({"standalone": question, "queries": [question]}, ensure_ascii=False)
    if "answer_claims" in system:  # оценщик метрик RAG: из двух утверждений подтверждено одно, по делу первый фрагмент
        return json.dumps({"answer_claims": [{"text": "заглушка", "fragments": [1]}, {"text": "без опоры", "fragments": []}],
                           "fragments": [{"id": 1, "relevant": True}, {"id": 2, "relevant": False}],
                           "answer_relevance": 3, "golden_claims": []}, ensure_ascii=False)
    if "Верни только JSON" in system and "verdict" in system:  # LLM-судья: лучше более полный ответ
        a = re.search(r"Ответ A:\n(.*?)\n\nОтвет B:", user, re.DOTALL)
        b = re.search(r"Ответ B:\n(.*)\Z", user, re.DOTALL)
        a, b = len(a.group(1)) if a else 0, len(b.group(1)) if b else 0
        verdict = "EQUAL" if a == b else ("A_SLIGHTLY_BETTER" if a > b else "B_SLIGHTLY_BETTER")
        return json.dumps({"verdict": verdict, "reason": "Заглушка судьи: полнее тот ответ, что длиннее."},
                          ensure_ascii=False)
    if "Верни только JSON" in system:  # резюме заявки
        asked = re.findall(r"Клиент: ([^\n]*)", user)
        return json.dumps({
            "client": "Клиент из тестового диалога",
            "task": asked[0] if asked else "",
            "parameters": [],
            "products": [{"name": "Решение EnergyTool", "reason": "обсуждалось в диалоге"}],
            "explained": ["Общие сведения по теме вопроса"],
            "open_questions": asked[-1:],
            "next_step": "Связаться с клиентом и уточнить параметры объекта.",
        }, ensure_ascii=False)
    if "нет в базе" in prompt.lower() or "курс доллара" in prompt.lower():
        return "В моих материалах этого нет. Предлагаю связаться со специалистом МТС EnergyTool."
    fragment = _FRAGMENT.search(prompt)
    if not fragment:
        return "В моих материалах этого нет. Предлагаю связаться со специалистом МТС EnergyTool."
    sentence = " ".join(fragment.group(1).split())
    return with_guidance("[Заглушка модели] " + sentence[:320].rstrip(" ?.") + ".", system)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def _json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            return self._json({"error": "bad json"}, 400)
        self.server.requests.append((self.path, body))
        if self.path.endswith("/chat/completions"):
            text = answer_for(body.get("messages") or [])
            if body.get("stream"):
                return self._stream(text)
            return self._json({"choices": [{"message": {"role": "assistant", "content": text}}]})
        if self.path.endswith("/embeddings"):
            inputs = body.get("input") or []
            inputs = [inputs] if isinstance(inputs, str) else inputs
            return self._json({"data": [{"index": i, "embedding": embedding(t)} for i, t in enumerate(inputs)]})
        if self.path.endswith("/rerank"):
            documents = body.get("documents") or []
            scored = sorted(
                ((overlap(body.get("query", ""), doc), i) for i, doc in enumerate(documents)), reverse=True
            )[: body.get("top_n") or len(documents)]
            return self._json({"results": [{"index": i, "relevance_score": score} for score, i in scored]})
        return self._json({"error": "not found"}, 404)

    def _stream(self, text):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")
        self.end_headers()
        for piece in re.findall(r"\S+\s*", text):
            chunk = {"choices": [{"delta": {"content": piece}}]}
            self.wfile.write(f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n".encode("utf-8"))
            self.wfile.flush()
            time.sleep(self.server.delay)
        self.wfile.write(b"data: [DONE]\n\n")
        self.wfile.flush()
        self.close_connection = True


def start(port=0, delay=0.0, host="127.0.0.1"):
    """Запускает заглушку в фоновом потоке; возвращает сервер (адрес — server.url, запросы — server.requests)."""
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    server.requests = []
    server.delay = delay
    server.url = f"http://{host}:{server.server_address[1]}/v1"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    running = start(int(sys.argv[1]) if len(sys.argv) > 1 else 8090, delay=0.03,
                    host=sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1")
    print(f"Заглушка прокси: {running.url}", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass
