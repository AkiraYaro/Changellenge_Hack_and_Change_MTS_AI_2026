"""Проверки формул технических метрик RAG (evaluation/rag_metrics.py) на примерах с известным значением.

Запуск отдельно: python evaluation/metric_checks.py; вызывается и из evaluation/offline_checks.py.
Модель не нужна: метрики по модели проверяются на заданном разборе оценщика.
"""

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for folder in ("core", "evaluation"):
    if str(ROOT / folder) not in sys.path:
        sys.path.insert(0, str(ROOT / folder))

import rag_metrics as rm  # noqa: E402
from kb_loader import Chunk  # noqa: E402


def close(a, b, eps=1e-9):
    return a is not None and abs(a - b) < eps


def corpus():
    texts = [
        ("solar", "Солнечные панели", "Панели размещаются на скатных кровлях с ориентацией на восток и запад. Срок службы панелей — около 25 лет."),
        ("orem", "Оптовый рынок", "Выход на оптовый рынок ОРЭМ возможен от 750 кВт присоединённой мощности."),
        ("meter", "Распознавание", "Сервис распознаёт показания многотарифных счётчиков по фотографии."),
        ("noise", "Безопасность", "Данные хранятся в защищённом облаке на территории России."),
    ]
    chunks = [Chunk(i, doc, title, (), body) for i, (doc, title, body) in enumerate(texts)]
    return rm.Corpus(chunks), chunks


def check_retrieval_formulas():
    assert rm.hit_rate([0, 0, 1], k=3) == 1.0 and rm.hit_rate([0, 0, 1], k=2) == 0.0
    assert rm.reciprocal_rank([0, 2, 1]) == 0.5 and rm.reciprocal_rank([0, 0]) == 0.0
    assert close(rm.ndcg([3, 2, 0], [3, 2], k=3), 1.0)  # идеальный порядок
    # Обратный порядок: DCG = (2^1−1)/log2 2 + (2^3−1)/log2 3, IDCG = 7 + 1/log2 3.
    expected = (1 + 7 / math.log2(3)) / (7 + 1 / math.log2(3))
    assert close(rm.ndcg([1, 3], [3, 1], k=2), expected)
    assert rm.ndcg([0, 0], [], k=2) is None
    # Context Precision с рангом: релевантны 1-й и 3-й: (1/1 + 2/3) / 2.
    assert close(rm.context_precision([True, False, True]), (1 + 2 / 3) / 2)
    assert rm.context_precision([False, False]) == 0.0 and rm.context_precision([]) is None


def check_text_metrics():
    text = "Да, панели можно поставить на оба ската."
    assert rm.exact_match(text, "да панели можно поставить на оба ската") == 1.0
    assert rm.exact_match(text, "Нет.") == 0.0
    assert close(rm.bleu(text, text), 1.0) and close(rm.rouge_l(text, text), 1.0)
    assert rm.bleu("", text) == 0.0 and rm.rouge_l("совсем другое", text) == 0.0
    # ROUGE-L: общая подпоследовательность «a c» из 3 и 2 слов: P = 2/3, R = 1, F = 0,8.
    assert close(rm.rouge_l("а в с", "а с"), 0.8)
    # Краткость штрафуется: кандидат вдвое короче эталона при полном совпадении n-грамм.
    short, long = "панели на кровле стоят долго", "панели на кровле стоят долго и окупаются за восемь лет"
    assert rm.bleu(short, long) < rm.bleu(long, long)
    precision, recall, f1 = rm.token_prf("солнечные панели на крыше", "панели на крыше склада")
    assert close(precision, 2 / 3) and close(recall, 2 / 3) and close(f1, 2 / 3), (precision, recall, f1)
    assert rm.token_prf("", "панели") == (0.0, 0.0, 0.0)


def check_entities_and_claims():
    found = rm.entities("Порог ОРЭМ — 750 кВт, связь через SIM и 1 модем.")
    assert {"750", "орэм", "sim"} <= found and "1" not in found, found
    assert rm.claims("Да, можно поставить панели на оба ската. В каком регионе объект?") == [
        "Да, можно поставить панели на оба ската."]


def check_turn_metrics():
    c, _ = corpus()
    golden = "Да, панели размещаются на кровлях с ориентацией на восток и запад. В каком регионе объект?"
    answer = "Да, панели размещаются на скатных кровлях с ориентацией на восток и запад. Срок службы панелей — 40 лет."
    metrics = rm.turn_metrics(c, "Можно ли поставить панели на скаты восток и запад?", answer,
                              hit_ids=[3, 0, 1], context_ids=[3, 0, 1], golden=golden, latency_ms=1200, ttft_ms=300)
    lexical = {key: value[rm.LEXICAL] for key, value in metrics.items()}
    assert set(metrics) == set(rm.TURN_KEYS)
    assert lexical["hit_rate"] == 1.0 and lexical["mrr"] == 0.5, lexical  # релевантный фрагмент на 2-м месте
    assert close(lexical["context_precision"], 0.5)
    assert lexical["context_recall"] == 1.0 and close(lexical["answer_correctness"], 2 / 3), lexical  # F1: полнота 1, точность 1/2
    # Второе утверждение с выдуманным числом «40» не подтверждено: Faithfulness 1/2.
    assert lexical["faithfulness"] == 0.5, lexical
    assert close(lexical["chunk_utilization"], 1 / 3)
    assert close(lexical["citation_precision"], 1 / 3) and lexical["citation_recall"] == 0.5
    assert lexical["latency_ms"] == 1200 and lexical["ttft_ms"] == 300
    assert metrics["answer_relevance"].get("reason") == rm.NO_MODEL
    # Без эталона: метрики эталона недоступны с причиной, Faithfulness — по контексту.
    free = rm.turn_metrics(c, "Можно ли поставить панели?", answer, [0], [0])
    assert free["mrr"][rm.LEXICAL] is None and free["mrr"]["reason"] == rm.NO_GOLDEN
    assert free["faithfulness"][rm.LEXICAL] == 0.5
    # Ответ из одного вопроса: утверждений нет.
    only_question = rm.turn_metrics(c, "панели", "В каком регионе объект?", [0], [0])
    assert only_question["faithfulness"]["reason"] == rm.NO_CLAIMS
    # Релевантность: фрагмент про солнечные панели выше фрагмента про облако.
    assert rm.relevance_grade(c, golden, 0) > rm.relevance_grade(c, golden, 3) == 0


def check_model_values():
    raw = "Разбор: " + json.dumps({
        "answer_claims": [{"text": "a", "fragments": [2]}, {"text": "b", "fragments": []}, {"text": "c", "fragments": ["3"]}],
        "fragments": [{"id": 1, "relevant": False}, {"id": 2, "relevant": True}, {"id": 3, "relevant": True}],
        "answer_relevance": 2,
        "golden_claims": [{"text": "x", "in_fragments": True, "in_answer": "yes"},
                          {"text": "y", "in_fragments": False, "in_answer": "partial"},
                          {"text": "z", "in_fragments": True, "in_answer": "contradicted"}],
    })
    values = rm.model_values(rm.parse_evaluation(raw), fragment_count=3, cited_count=2, with_golden=True)
    assert close(values["faithfulness"], 2 / 3)
    assert close(values["citation_recall"], 1 / 3)  # показаны источники 1–2, утверждение «c» опирается на 3-й
    assert close(values["citation_precision"], 1 / 2)
    assert close(values["chunk_utilization"], 2 / 3)
    assert close(values["context_precision"], (1 / 2 + 2 / 3) / 2)
    assert close(values["context_relevance"], 2 / 3)
    assert close(values["answer_relevance"], 2 / 3)
    assert close(values["answer_correctness"], 0.5) and values["accuracy"] == 1.0
    assert close(values["context_recall"], 2 / 3) and values["contradictions"] == 1
    without_golden = rm.model_values(rm.parse_evaluation(raw), 3, with_golden=False)
    assert "answer_correctness" not in without_golden
    values, error = rm.evaluate_with_model(lambda _: "нет json", "q", ["f"], "a")
    assert values == {} and error.startswith("сбой оценщика")
    c, _ = corpus()
    metrics = rm.turn_metrics(c, "панели", "Панели размещаются на скатных кровлях с ориентацией на восток и запад.", [0], [0])
    rm.merge_model(metrics, {"answer_relevance": 1.0, "faithfulness": None}, judge_score=0.75)
    assert metrics["answer_relevance"][rm.MODEL] == 1.0 and "reason" not in metrics["answer_relevance"]
    assert metrics["faithfulness"][rm.MODEL] is None and metrics["judge_score"][rm.MODEL] == 0.75


def check_robustness_helpers():
    assert rm.is_rejection("В материалах нет сведений о ветрогенераторах.")
    assert rm.is_rejection("Мы не занимаемся ремонтом генераторов.")
    assert not rm.is_rejection("Да, панели можно поставить на оба ската.")
    text, original, fake = rm.counterfactual("Порог — 750 кВт, а прямое участие — от 20 МВт; ещё раз 750.")
    assert (original, fake) == ("750", "1507") and text.count("1507") == 2 and "750" not in text
    assert rm.counterfactual("Без чисел и 5 штук.") is None
    assert rm.counterfactual("Дробное 2,5 и 3.75 не трогаем, а 40.")[1] == "40"
    assert rm.robustness_ratio(0.8, 0.4) == 0.5 and rm.robustness_ratio(0.5, 0.9) == 1.0
    assert rm.robustness_ratio(0.0, 0.5) is None
    c, _ = corpus()
    assert set(rm.noise_ids(c, exclude=[0, 1], count=5)) == {2, 3}


def check_system_metrics():
    stats = rm.timing_stats([100, 200, 300, 400, None])
    assert stats["mean"] == 250 and stats["p50"] == 250 and close(stats["p95"], 385) and stats["count"] == 4
    assert rm.timing_stats([])["mean"] is None
    assert rm.feedback_summary(["up", "up", "down", None]) == {"likes": 2, "dislikes": 1, "rate": 2 / 3}
    assert rm.feedback_summary([])["rate"] is None
    turns = ["Сколько стоит учёт для склада?", "Я спрашивал про стоимость учёта", "А солнечные панели?"]
    assert close(rm.reformulation_rate(turns), 0.5)
    assert rm.reformulation_rate(["один вопрос"]) is None
    summary = rm.summarize([{"f1": {rm.LEXICAL: 0.2, rm.MODEL: None}}, {"f1": {rm.LEXICAL: 0.4, rm.MODEL: 1.0}}])
    assert close(summary["f1"][rm.LEXICAL], 0.3) and summary["f1"][rm.MODEL] == 1.0 and summary["f1"]["count"] == 2


def run():
    check_retrieval_formulas()
    check_text_metrics()
    check_entities_and_claims()
    check_turn_metrics()
    check_model_values()
    check_robustness_helpers()
    check_system_metrics()


if __name__ == "__main__":
    run()
    print("Проверки метрик RAG пройдены")
