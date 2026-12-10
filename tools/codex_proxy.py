"""OpenAI-совместимый адрес для локальных прогонов: /chat/completions выполняет Codex CLI (подписка ChatGPT).

Запуск: python tools/codex_proxy.py [порт] [--model gpt-6-luna] [--effort low]
Затем LLM_BASE_URL=http://127.0.0.1:<порт>/v1, любой непустой LLM_API_KEY, RERANKER_MODEL=none.

Модель по умолчанию — быстрая и недорогая, ближе по силе к модели платформы, чем флагман.
Эмбеддингов и реранжирования нет (404): ядро переходит на лексический поиск и порядок слияния.
"""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

CALL_TIMEOUT = 300
PREAMBLE = (
    "Ты работаешь как языковая модель за API, а не как агент: ничего не запускай, не читай и не меняй файлы. "
    "Ниже — сообщения чата (system, user, assistant). Выполни инструкции system и ответь на последнее сообщение user. "
    "Верни только текст ответа, без пояснений и без markdown-обёрток.\n\n"
)


def render(messages):
    parts = []
    for message in messages:
        content = message.get("content") or ""
        if isinstance(content, list):
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        parts.append(f"<{message.get('role', 'user')}>\n{content}\n</{message.get('role', 'user')}>")
    return PREAMBLE + "\n\n".join(parts)


def codex_answer(prompt, model, effort):
    codex = shutil.which("codex")
    if not codex:
        raise RuntimeError("Codex CLI не найден в PATH")
    with tempfile.TemporaryDirectory() as workdir:
        out = Path(workdir) / "answer.txt"
        command = [codex, "exec", "-s", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-rules",
                   "--color", "never", "-C", workdir, "-o", str(out), "-m", model,
                   "-c", f'model_reasoning_effort="{effort}"', "-"]
        subprocess.run(command, input=prompt.encode("utf-8"), stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                       timeout=CALL_TIMEOUT, check=True)
        return out.read_text(encoding="utf-8").strip()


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
        if not self.path.endswith("/chat/completions") or body.get("stream"):
            return self._json({"error": "not supported"}, 404)
        started = time.monotonic()
        try:
            text = codex_answer(render(body.get("messages") or []), self.server.model, self.server.effort)
        except Exception as exc:
            self.server.failures += 1
            print(f"Сбой Codex: {type(exc).__name__}", file=sys.stderr, flush=True)
            return self._json({"error": type(exc).__name__}, 503)
        self.server.calls += 1
        self.server.seconds += time.monotonic() - started
        return self._json({"choices": [{"message": {"role": "assistant", "content": text}}]})


def start(port=0, model="gpt-6-luna", effort="low", host="127.0.0.1"):
    """Запускает прокси в фоновом потоке; адрес — server.url, счётчики — calls, failures, seconds."""
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    server.handle_error = lambda *_: None  # клиент закрыл соединение при выходе — не ошибка прогона
    server.model, server.effort = model, effort
    server.calls, server.failures, server.seconds = 0, 0, 0.0
    server.url = f"http://{host}:{server.server_address[1]}/v1"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("port", nargs="?", type=int, default=8091)
    parser.add_argument("--model", default="gpt-6-luna")
    parser.add_argument("--effort", default="low")
    args = parser.parse_args()
    running = start(args.port, args.model, args.effort)
    print(f"Прокси Codex ({args.model}, {args.effort}): {running.url}", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass
