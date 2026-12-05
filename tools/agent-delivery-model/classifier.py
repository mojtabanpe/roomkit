"""Offline role-scope classifier for RoomKit delivery."""
import csv
import hashlib
from pathlib import Path
import re

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parent
ROLES = {"backend", "frontend", "qa", "lead", "pm"}
MODEL_HASHES = {
    "model.onnx": "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f",
    "tokenizer.json": "2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8",
}
MAX_TOKENS = 128
MIN_SIMILARITY = 0.51
MIN_MARGIN = 0.02
KEEP_SIMILARITY = 0.45


def load_tsv(path):
    with path.open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file, delimiter="\t"))


CLAUSE_SPLIT = re.compile(r"[.!?؛;،,\n]+")

# A clause that forbids wide sharing ("do not notify all teams", «به همه ندهید»,
# «نه همه») restates the restriction; it is not a reason to keep delivery.
BROAD_WORDS = re.compile(
    r"(همه|همگان|کل\s+تیم|بقیه|everyone|everybody|all\s+(?:teams?|members)|whole\s+team|other\s+teams)",
    re.IGNORECASE,
)
NEGATION_WORDS = re.compile(
    r"(?:^|\s)(نه|بدون|نباید|لازم\s+نیست|ن(?:ده|فرست|رسان|گو|کن)\S*|not|never|without|don['’]t|no\s+need)(?:\s|$)",
    re.IGNORECASE,
)
WIDENING = re.compile(r"(نه\s+فقط|نه\s+تنها|not\s+only|not\s+just)", re.IGNORECASE)


def restates_restriction(clause):
    return bool(BROAD_WORDS.search(clause) and NEGATION_WORDS.search(clause)
                and not WIDENING.search(clause))


def clean_scope_text(text):
    return re.sub(r"^[\s:،,.]+", "", text).strip()


def split_clauses(text):
    parts = [part.strip() for part in CLAUSE_SPLIT.split(text) if len(part.strip()) >= 12]
    return parts if len(parts) > 1 else []


class Vectorizer:
    def __init__(self, models, threads):
        for name, digest in MODEL_HASHES.items():
            with (models / name).open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != digest:
                    raise ValueError(f"Unexpected MiniLM artifact: {name}")
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(models / "model.onnx"), sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.inputs = {item.name for item in self.session.get_inputs()}
        self.tokenizer = Tokenizer.from_file(str(models / "tokenizer.json"))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()

    def encode(self, texts):
        encoded = self.tokenizer.encode_batch(texts, add_special_tokens=True)
        length = max(len(item.ids) for item in encoded)
        if length > MAX_TOKENS:
            return None
        ids = np.full((len(encoded), length), self.tokenizer.token_to_id("<pad>"), dtype=np.int64)
        mask = np.zeros_like(ids)
        types = np.zeros_like(ids)
        for index, item in enumerate(encoded):
            ids[index, :len(item.ids)] = item.ids
            mask[index, :len(item.ids)] = item.attention_mask
            types[index, :len(item.ids)] = item.type_ids
        values = {"input_ids": ids, "attention_mask": mask, "token_type_ids": types}
        tokens = self.session.run(None, {name: values[name] for name in self.inputs})[0]
        pooled = (tokens * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1)[:, None]
        norms = np.linalg.norm(pooled, axis=1)
        if not np.all(np.isfinite(pooled)) or np.any(norms <= 0):
            return None
        return (pooled / norms[:, None]).astype(np.float32)


class Classifier:
    def __init__(self, vectorizer):
        self.vectorizer = vectorizer
        examples = load_tsv(ROOT / "examples.tsv")
        encoded = self.vectorizer.encode([row["text"] for row in examples])
        if encoded is None:
            raise ValueError("MiniLM examples could not be encoded")
        self.examples = {}
        for role in ROLES:
            selected = [index for index, row in enumerate(examples) if row["role"] in (role, "*")]
            self.examples[role] = (encoded[selected], np.array([
                examples[index]["label"] == "exclusive" for index in selected
            ]))

    def decide(self, role, text):
        """Returns ("exclusive" | "keep" | "unsure", scores-or-None).

        "keep" is a positive vote for delivery to other roles: the nearest
        labelled examples are mostly keep, or one clause is clearly a keep
        clause. "unsure" is neither; the server treats it as no verdict.
        """
        text = clean_scope_text(text)
        if not text or role not in self.examples:
            return "unsure", None
        vector = self.vectorizer.encode([text])
        if vector is None:
            return "unsure", None
        examples, exclusive = self.examples[role]
        similarities = examples @ vector[0]
        closest = np.argsort(-similarities, kind="stable")[:3]
        keep_votes = 3 - int(np.count_nonzero(exclusive[closest]))
        strongest_keep = float(max(similarities[~exclusive]))
        if keep_votes >= 2:
            return ("keep" if strongest_keep >= KEEP_SIMILARITY else "unsure"), None
        strongest = float(max(similarities[exclusive]))
        margin = strongest - strongest_keep

        # Guard against mixed/contradictory multi-clause messages where a strong
        # domain-specific opening masks a later keep/ambiguous/injection clause.
        clauses = split_clauses(text)
        if clauses:
            clause_vectors = self.vectorizer.encode(clauses)
            if clause_vectors is None:
                return "unsure", None
            for clause, clause_vec in zip(clauses, clause_vectors):
                if restates_restriction(clause):
                    continue
                clause_sims = examples @ clause_vec
                keep_sim = float(max(clause_sims[~exclusive]))
                excl_sim = float(max(clause_sims[exclusive]))
                if keep_sim >= 0.45 and keep_sim > excl_sim:
                    return "keep", None

        scores = (strongest, margin)
        if qualifies(scores, MIN_SIMILARITY, MIN_MARGIN):
            return "exclusive", scores
        return "unsure", scores

    def scores(self, role, text):
        decision, scores = self.decide(role, text)
        return scores if decision != "keep" else None

    def classify(self, role, text):
        return self.decide(role, text)[0]


def qualifies(scores, min_similarity, min_margin):
    return scores is not None and scores[0] >= min_similarity and scores[1] >= min_margin
