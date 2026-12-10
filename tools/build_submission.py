"""Сборка ZIP-сабмита: solution.py, модули ядра и requirements.txt в корне архива.

Эталоны демо-набора кейса в репозитории не хранятся: сборка читает их из data/ и кладёт в архив модулем
case_examples.py. Так же, если файлы есть, — разметка фрагментов (data/chunk-annotations.json → kb_annotations.py)
и готовые векторы (data/embeddings-index.npz → kb_vectors.py): в архив можно класть только .py-файлы.

Запуск: python tools/build_submission.py [--variant имя] [--note "что проверяем"]
Архив: dist/submission-<вариант>-<коммит>.zip; строка о сборке дописывается в runs/experiments.csv.
"""

import argparse
import ast
import json
import csv
import datetime
import hashlib
import pprint
import runpy
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "core"))

from annotations import DEFAULT_FILE, FIELDS, clean, encode_vectors  # noqa: E402
from examples import read_case_examples  # noqa: E402
from retrieval import INDEX_FILE_NAME, load_index  # noqa: E402
from variants import VARIANTS  # noqa: E402

DIST = ROOT / "dist"
JOURNAL = ROOT / "runs" / "experiments.csv"
JOURNAL_FIELDS = ["date", "variant", "commit", "archive", "sha256", "overrides", "hypothesis", "score"]
ALLOWED_REQUIREMENTS = ROOT / "data" / "requirements.txt"
MAX_ZIP_BYTES = 128 * 1024 * 1024
ANNOTATIONS_FILE = ROOT / "data" / DEFAULT_FILE
VECTORS_FILE = ROOT / "data" / INDEX_FILE_NAME
GENERATED = ("variant.py", "case_examples.py", "kb_annotations.py", "kb_vectors.py")
# Имя пакета в requirements -> имя модуля при импорте.
IMPORT_NAMES = {"scikit-learn": "sklearn", "faiss-cpu": "faiss", "python-dotenv": "dotenv", "beautifulsoup4": "bs4",
                "rank-bm25": "rank_bm25", "python-docx": "docx", "pyyaml": "yaml", "python-multipart": "multipart"}


def read_requirements(path):
    lines = [line.strip() for line in path.read_text(encoding="utf-8").splitlines()]
    return [line for line in lines if line and not line.startswith("#")]


def imported_modules(path):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names.add(node.module.split(".")[0])
    return names


def variant_module(name):
    """Текст variant.py для архива и словарь отличий от значений по умолчанию."""
    if name not in VARIANTS:
        sys.exit(f"Неизвестный вариант «{name}». Есть: {', '.join(VARIANTS)}")
    source = ROOT / "core" / "variant.py"
    defaults = runpy.run_path(str(source))["VARIANT"]
    overrides = VARIANTS[name].get("overrides", {})
    for key, value in overrides.items():
        if key not in defaults:
            sys.exit(f"Вариант «{name}»: неизвестный параметр {key}")
        if type(value) is not type(defaults[key]):
            sys.exit(f"Вариант «{name}»: параметр {key} должен быть {type(defaults[key]).__name__}")
    if not overrides and name == "default":
        return source.read_text(encoding="utf-8"), overrides
    values = {**defaults, **overrides}
    text = (f'"""Вариант сабмита «{name}»; собран tools/build_submission.py из core/variant.py и tools/variants.py."""\n\n'
            f"VARIANT_NAME = {name!r}\n\nVARIANT = {pprint.pformat(values, sort_dicts=False, width=100)}\n")
    return text, overrides


def case_examples_module():
    """Текст case_examples.py для архива: эталоны демо-набора из data/."""
    examples = read_case_examples(ROOT / "data")
    if not examples:
        sys.exit("Нет эталонов демо-набора: нужны data/demo_questions.csv и data/demo_output.csv")
    return ('"""Эталоны демо-набора кейса; собран tools/build_submission.py из data/. В репозиторий не попадает."""\n\n'
            f"EXAMPLES = {pprint.pformat(examples, sort_dicts=False, width=110)}\n"), len(examples)


def annotations_module():
    """Текст kb_annotations.py: разметка фрагментов из data/ (только поля для поиска) или None, если файла нет."""
    if not ANNOTATIONS_FILE.is_file():
        return None, 0
    items = json.loads(ANNOTATIONS_FILE.read_text(encoding="utf-8")).get("items", {})
    cleaned = {digest: clean(raw) for digest, raw in sorted(items.items())}
    items = {digest: {key: item[key] for key in FIELDS} for digest, item in cleaned.items() if item}
    return ('"""Разметка фрагментов базы знаний для поиска; собран tools/build_submission.py из data/. '
            'В репозиторий не попадает."""\n\n'
            f"ANNOTATIONS = {json.dumps(items, ensure_ascii=False, indent=0)}\n"), len(items)


def vectors_module():
    """Текст kb_vectors.py: готовые векторы (npz float16 в base64) или None, если файла нет."""
    vectors = load_index(str(VECTORS_FILE)) if VECTORS_FILE.is_file() else {}
    if not vectors:
        return None, 0
    return ('"""Готовые векторы фрагментов и вопросов разметки; собран tools/build_submission.py из data/."""\n\n'
            f"DATA = {encode_vectors(vectors)!r}\n"), len(vectors)


def git_commit():
    """Короткий хеш коммита; суффикс -dirty, если файлы сабмита изменены после коммита."""
    try:
        commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True,
                                text=True, check=True).stdout.strip()
        changed = subprocess.run(["git", "status", "--porcelain", "--", "solution.py", "core", "requirements.txt",
                                  "tools/variants.py"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return "nogit"
    return commit + ("-dirty" if changed.strip() else "")


def record(row):
    JOURNAL.parent.mkdir(exist_ok=True)
    new = not JOURNAL.is_file()
    with JOURNAL.open("a", encoding="utf-8-sig" if new else "utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=JOURNAL_FIELDS)
        if new:
            writer.writeheader()
        writer.writerow(row)


def main():
    parser = argparse.ArgumentParser(description="Сборка ZIP-сабмита")
    parser.add_argument("--variant", default="default", help="имя варианта из tools/variants.py")
    parser.add_argument("--note", default="", help="гипотеза сабмита, если отличается от описания варианта")
    args = parser.parse_args()
    variant_text, overrides = variant_module(args.variant)
    examples_text, examples_count = case_examples_module()
    annotations_text, annotations_count = annotations_module()
    vectors_text, vectors_count = vectors_module()

    modules = sorted(path for path in (ROOT / "core").glob("*.py") if path.name != "variant.py")
    files = [ROOT / "solution.py", *modules]
    names = [path.name for path in files]
    if len(set(names)) != len(names) or set(GENERATED) & set(names):
        sys.exit("Совпадающие имена файлов в корне архива")

    requirements = read_requirements(ROOT / "requirements.txt")
    if ALLOWED_REQUIREMENTS.is_file():
        allowed = set(read_requirements(ALLOWED_REQUIREMENTS))
        extra = [line for line in requirements if line not in allowed]
        if extra:
            sys.exit("Зависимости вне разрешённого списка или с другой версией: " + ", ".join(extra))

    # Каждый импорт — стандартная библиотека, свой модуль или пакет из requirements.txt.
    packages = {line.split("==")[0].lower() for line in requirements}
    available = {IMPORT_NAMES.get(name, name.replace("-", "_")) for name in packages}
    local = {path.stem for path in files} | {Path(name).stem for name in GENERATED}
    unknown = set()
    for path in files:
        for module in imported_modules(path):
            if module not in local and module not in available and module not in sys.stdlib_module_names:
                unknown.add(f"{path.name}: {module}")
    if unknown:
        sys.exit("Импорты без зависимости в requirements.txt: " + ", ".join(sorted(unknown)))

    commit = git_commit()
    output = DIST / f"submission-{args.variant}-{commit}.zip"
    DIST.mkdir(exist_ok=True)
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, path.name)
        archive.writestr("variant.py", variant_text)
        archive.writestr("case_examples.py", examples_text)
        generated = ["variant.py", "case_examples.py"]
        for name, text in (("kb_annotations.py", annotations_text), ("kb_vectors.py", vectors_text)):
            if text:
                archive.writestr(name, text)
                generated.append(name)
        archive.write(ROOT / "requirements.txt", "requirements.txt")
    size = output.stat().st_size
    if size > MAX_ZIP_BYTES:
        output.unlink()
        sys.exit(f"Архив больше 128 МБ: {size} байт")
    digest = hashlib.sha256(output.read_bytes()).hexdigest()[:12]
    record({
        "date": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "variant": args.variant,
        "commit": commit,
        "archive": output.name,
        "sha256": digest,
        "overrides": ", ".join(f"{key}={value!r}" for key, value in overrides.items()) or "—",
        "hypothesis": args.note or VARIANTS[args.variant].get("hypothesis", ""),
        "score": "",
    })
    print(f"{output} ({size} байт, sha256 {digest}): " + ", ".join(names + generated + ["requirements.txt"]))
    print(f"Эталонов демо-набора в архиве: {examples_count}")
    print(f"Разметка фрагментов: {annotations_count or f'нет ({ANNOTATIONS_FILE.relative_to(ROOT)})'}; "
          f"готовых векторов: {vectors_count or f'нет ({VECTORS_FILE.relative_to(ROOT)})'}")
    print(f"Вариант «{args.variant}»: {', '.join(f'{k}={v!r}' for k, v in overrides.items()) or 'значения по умолчанию'}")
    print(f"Строка добавлена в {JOURNAL.relative_to(ROOT)}; оценку платформы впишите в столбец score")


if __name__ == "__main__":
    main()
