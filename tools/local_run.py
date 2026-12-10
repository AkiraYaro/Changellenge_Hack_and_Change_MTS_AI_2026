"""Локальный прогон собранного архива варианта на демо-вопросах; генерация — через Codex CLI
или (--provider deepinfra) моделью платформы Qwen со стенда, с плотным поиском и реранкером.

    python tools/local_run.py dist/submission-<вариант>.zip [--repeat 3] [--first 1] [--out файл.csv]
        [--provider codex|deepinfra] [--model gpt-6-luna] [--effort low] [--workers 6]

Без --out ответы пишутся в runs/answers-<вариант>-rN.csv (N — номер прогона), их понимает evaluation/grade.py.

Проверяется тот же solution.py и те же модули, что уйдут на платформу. Отличия от платформы:
другая модель генерации, нет плотного поиска и реранжирования, увеличены лимиты времени
(вызов Codex медленнее прокси платформы). Эталон проверяемого вопроса исключается из примеров.
Затем: python evaluation/judge.py --engine codex --questions data/demo_questions.csv
    --golden data/demo_output.csv --a runs/answers-A.csv --b runs/answers-B.csv
"""

import argparse
import os
import re
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import codex_proxy  # noqa: E402

LOCAL_BUDGET_SECONDS = 19 * 60

# Модель платформы через DeepInfra (как на стенде): генерация, эмбеддинги, реранкер. Ключ — LLM_API_KEY из .env.
DEEPINFRA_ENV = {
    "LLM_BASE_URL": "https://api.deepinfra.com/v1/openai",
    "LLM_MODEL": "Qwen/Qwen3.8-27B",
    "EMB_MODEL": "BAAI/bge-m3",
    "RERANKER_MODEL": "Qwen/Qwen3-Reranker-8B",
    "RERANKER_INFERENCE_URL": "https://api.deepinfra.com/v1/inference",
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("archive")
    parser.add_argument("--out", default=None)
    parser.add_argument("--questions", default="demo_questions.csv", help="файл вопросов в data/")
    parser.add_argument("--provider", choices=("codex", "deepinfra"), default="codex",
                        help="codex — генерация через Codex CLI; deepinfra — модель платформы (Qwen) со стенда")
    parser.add_argument("--model", default="gpt-6-luna")
    parser.add_argument("--effort", default="low")
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--repeat", type=int, default=1, help="число прогонов; ответы — answers-<вариант>-rN.csv")
    parser.add_argument("--first", type=int, default=1, help="номер первого прогона при --repeat")
    args = parser.parse_args()

    archive = Path(args.archive).resolve()
    name = re.sub(r"-[0-9a-f]{7}(-dirty)?$", "", re.sub(r"^submission-", "", archive.stem))  # без хеша коммита
    if args.provider == "deepinfra":
        sys.path.insert(0, str(ROOT / "core"))
        from settings import load_env_file  # noqa: E402

        load_env_file(ROOT / ".env")  # значение ключа не печатается
        if not os.environ.get("LLM_API_KEY", "").strip():
            sys.exit("Нет LLM_API_KEY в окружении или .env")
        proxy = None
    else:
        proxy = codex_proxy.start(model=args.model, effort=args.effort)
    if args.repeat > 1 or args.out is None:
        for number in range(args.first, args.first + args.repeat):
            run_once(archive, ROOT / "runs" / f"answers-{name}-r{number}.csv", proxy, args)
    else:
        run_once(archive, Path(args.out), proxy, args)


def run_once(archive, out, proxy, args):
    out = out.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    if proxy:
        calls, failures, seconds = proxy.calls, proxy.failures, proxy.seconds
    with tempfile.TemporaryDirectory() as workdir:
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(workdir)
        env = {
            **os.environ,
            "DATA_DIR": str(ROOT / "data"),
            "QUESTIONS_FILE": args.questions,
            "EXCLUDE_EXACT_EXAMPLES": "1",
            "SUBMISSION_PATH": str(out),
            "PYTHONIOENCODING": "utf-8",
        }
        if proxy:
            env.update({
                "LLM_BASE_URL": proxy.url,
                "LLM_API_KEY": "local",
                "RERANKER_MODEL": "none",
                "SOLUTION_BUDGET_SECONDS": str(LOCAL_BUDGET_SECONDS),
                "REQUEST_TIMEOUT": str(codex_proxy.CALL_TIMEOUT),
                "MAX_WORKERS": str(args.workers),
            })
        else:
            # Бюджет, тайм-ауты и число потоков — значения solution.py по умолчанию, как на платформе.
            env.update(DEEPINFRA_ENV)
            for name in ("SOLUTION_BUDGET_SECONDS", "REQUEST_TIMEOUT", "MAX_WORKERS", "EMBEDDINGS_FILE"):
                env.pop(name, None)
        started = time.monotonic()
        result = subprocess.run([sys.executable, str(Path(workdir) / "solution.py")], cwd=workdir, env=env,
                                capture_output=True, text=True, encoding="utf-8", errors="replace")
    print(result.stdout[-3000:])
    if result.returncode:
        print(result.stderr[-2000:], file=sys.stderr)
    if proxy:
        calls, failures, seconds = proxy.calls - calls, proxy.failures - failures, proxy.seconds - seconds
        average = seconds / calls if calls else 0
        print(f"Codex ({args.model}, {args.effort}): вызовов {calls}, сбоев {failures}, "
              f"в среднем {average:.0f} с; всего {time.monotonic() - started:.0f} с")
    else:
        print(f"DeepInfra ({DEEPINFRA_ENV['LLM_MODEL']}): всего {time.monotonic() - started:.0f} с")
    print(f"Ответы: {out}")


if __name__ == "__main__":
    main()
