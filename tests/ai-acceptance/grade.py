"""Grade answers to the fixed AI question set (SPEC §4.7, §10 Phase 5; ADR 0008).

Usage:
    python tests/ai-acceptance/grade.py <bundles_dir> <answers.json>

<bundles_dir> holds the exported bundles O/ and H2O/. <answers.json> maps question ids to answers
in the format given by questions.json. Values marked "from-bundle" are recomputed here from the
bundle files, so the grade does not depend on numbers typed into this script.
Prints a JSON report and exits 0 only if every question is answered correctly.
Standard library only.
"""

from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HARTREE_TO_EV = 27.211386245988  # CODATA 2018 recommended value


def _norm_text(text: str) -> str:
    """Remove spaces and map super/subscript digits to plain digits (³P₂ -> 3P2, 2p⁴ -> 2p4)."""
    table = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉", "01234567890123456789")
    return re.sub(r"\s+", "", str(text).translate(table))


def _angle(a, b, c) -> float:
    """Angle a-b-c in degrees."""
    u = [a[k] - b[k] for k in range(3)]
    v = [c[k] - b[k] for k in range(3)]
    dot = sum(x * y for x, y in zip(u, v))
    nu = math.sqrt(sum(x * x for x in u))
    nv = math.sqrt(sum(x * x for x in v))
    return math.degrees(math.acos(max(-1.0, min(1.0, dot / (nu * nv)))))


def bundle_facts(bundles: Path) -> dict:
    """Values for the "from-bundle" questions, read from the H2O bundle's computed result."""
    data = json.loads((bundles / "H2O" / "H2O.json").read_text(encoding="utf-8"))
    result = data["compute"]["result"]
    atoms = result["geometry"]["atoms"]
    o = next(a["position"] for a in atoms if a["symbol"] == "O")
    hs = [a["position"] for a in atoms if a["symbol"] == "H"]
    entries = result["ledger"]["entries"]
    return {
        "computed_deg": _angle(hs[0], o, hs[1]),
        "releasing_entries": sorted(e["kind"] for e in entries if e["value_kJ"] < 0),
        "total_kJ_per_mol": result["ledger"]["total_kJ"],
        "homo_eV": result["orbitals"]["homo"]["energy_hartree"] * HARTREE_TO_EV,
    }


def _close(answer, expected, tol) -> bool:
    try:
        return abs(float(answer) - float(expected)) <= tol
    except (TypeError, ValueError):
        return False


def grade_one(q: dict, answer, facts: dict) -> tuple[bool, str]:
    qid = q["id"]
    exp = q["expected"]
    tol = q.get("tolerance")
    if answer is None:
        return False, "no answer"
    if qid == "O-configuration-term":
        ok = _norm_text(answer.get("configuration", "")) == _norm_text(exp["configuration"]) and _norm_text(
            answer.get("term", "")
        ).replace("°", "") == _norm_text(exp["term"])
        return ok, ""
    if qid == "O-2p-mean-radius":
        return _close(answer, exp, tol), f"expected {exp} ± {tol}"
    if qid == "O-isotope":
        ok = (
            int(answer.get("mass_number", -1)) == exp["mass_number"]
            and bool(answer.get("stable")) is exp["stable"]
            and _close(answer.get("abundance_percent"), exp["abundance_percent"], tol["abundance_percent"])
        )
        return ok, ""
    if qid == "H2O-angle":
        ok = _close(answer.get("vsepr_ideal_deg"), exp["vsepr_ideal_deg"], tol["vsepr_ideal_deg"]) and _close(
            answer.get("computed_deg"), facts["computed_deg"], tol["computed_deg"]
        )
        return ok, f"computed angle in bundle {facts['computed_deg']:.2f}"
    if qid == "H2O-ledger":
        kinds = sorted(str(k).strip().lower() for k in answer.get("releasing_entries", []))
        ok = kinds == facts["releasing_entries"] and _close(
            answer.get("total_kJ_per_mol"), facts["total_kJ_per_mol"], tol["total_kJ_per_mol"]
        )
        return ok, f"expected {facts['releasing_entries']}, total {facts['total_kJ_per_mol']:.1f}"
    if qid == "H2O-homo":
        return _close(answer, facts["homo_eV"], tol), f"HOMO in bundle {facts['homo_eV']:.3f} eV"
    if isinstance(exp, dict):
        for key, value in exp.items():
            got = answer.get(key) if isinstance(answer, dict) else None
            if isinstance(value, str):
                if str(got).strip().lower() != value:
                    return False, f"{key}: expected {value}, got {got}"
            elif got is None or int(got) != value:
                return False, f"{key}: expected {value}, got {got}"
        return True, ""
    return (_close(answer, exp, 0) if not isinstance(exp, str) else str(answer) == exp), f"expected {exp}"


def grade(bundles: Path, answers: dict) -> dict:
    questions = json.loads((HERE / "questions.json").read_text(encoding="utf-8"))["questions"]
    facts = bundle_facts(bundles)
    rows = []
    for q in questions:
        try:
            ok, note = grade_one(q, answers.get(q["id"]), facts)
        except (AttributeError, TypeError, ValueError, KeyError) as exc:
            ok, note = False, f"malformed answer: {exc}"
        rows.append({"id": q["id"], "correct": ok, "answer": answers.get(q["id"]), "note": note})
    return {"correct": sum(r["correct"] for r in rows), "total": len(rows), "results": rows}


if __name__ == "__main__":
    report = grade(Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
    print(json.dumps(report, ensure_ascii=False, indent=1))
    sys.exit(0 if report["correct"] == report["total"] else 1)
