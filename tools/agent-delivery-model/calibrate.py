"""Select thresholds only from the calibration split, never from evaluation."""
import argparse
from itertools import product
from pathlib import Path
import re

from classifier import Classifier, ROOT, Vectorizer, clean_scope_text, load_tsv, qualifies

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--models", type=Path, required=True)
args = parser.parse_args()
classifier = Classifier(Vectorizer(args.models, 4))
rows = load_tsv(ROOT / "benchmark/calibration.tsv")
anchors = {row["text"] for row in load_tsv(ROOT / "examples.tsv")}
assert not ({row["body"] for row in rows} & {
    row["body"] for row in load_tsv(ROOT / "benchmark/evaluation.tsv")
})
recorded = []
for row in rows:
    text = clean_scope_text(re.split(r"[:：]", row["body"], maxsplit=1)[1])
    assert text not in anchors
    recorded.append((row, classifier.scores(row["role"], text)))

# First avoid false withholds, then maximize useful withholds. Among equally
# effective policies choose the higher similarity and then the higher margin.
ranked = []
for similarity, margin in product(range(35, 91, 2), range(2, 31, 2)):
    decisions = [
        (row, qualifies(scores, similarity / 100, margin / 100)) for row, scores in recorded
    ]
    false = sum(denied and row["expected"] == "keep" for row, denied in decisions)
    true = sum(denied and row["expected"] == "withhold" for row, denied in decisions)
    ranked.append((-false, true, similarity, margin))
negative_false, true, similarity, margin = max(ranked)
print(f"rows={len(rows)} false_withholds={-negative_false} useful_withholds={true} min_similarity={similarity / 100:.2f} min_margin={margin / 100:.2f}")
for row, scores in recorded:
    print(row["id"], row["expected"], None if scores is None else tuple(round(value, 4) for value in scores))
