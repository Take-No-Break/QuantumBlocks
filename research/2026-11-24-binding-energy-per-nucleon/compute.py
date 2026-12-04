"""Binding energy per nucleon across all nuclides in QuantumBlocks data (AME2020).

Run from the repository root:  python research/2026-11-24-binding-energy-per-nucleon/compute.py
Reads data/elements/*.json and data/elements.json (the same JSON the MCP server serves) and the
pinned AME2020 source file only for the neutron mass excess, which data/ does not hold.
Writes results.json and nuclides.csv next to this script.
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent


# AME2020 converts with 1 u = 931 494.10242 keV (CODATA 2018), M. Wang et al., Chin. Phys. C 45, 030003 (2021).
KEV_PER_U_AME2020 = 931494.10242


def neutron_line() -> str:
    """The neutron line of the pinned AME2020 table (tools/data-pipeline/sources/mass_1.mas20.txt)."""
    for line in (ROOT / "tools/data-pipeline/sources/mass_1.mas20.txt").read_text(encoding="utf-8").splitlines():
        if line[9:19].split() == ["0", "1"] and line[20:23].strip() == "n":
            return line
    raise RuntimeError("neutron line not found")


def neutron_mass_excess_kev() -> float:
    return float(neutron_line()[28:42])


def neutron_mass_u() -> float:
    line = neutron_line()
    return (int(line[106:109]) * 1e6 + float(line[110:123])) / 1e6


elements = [json.loads(p.read_text(encoding="utf-8")) for p in sorted((ROOT / "data/elements").glob("*.json"))]
index = json.loads((ROOT / "data/elements.json").read_text(encoding="utf-8"))["elements"]
delta_n = neutron_mass_excess_kev()
m_n = neutron_mass_u()
h1 = next(n for n in elements[0]["isotopes"]["nuclides"] if n["A"] == 1)
delta_h = h1["mass_excess_keV"]["value"]
m_h = h1["atomic_mass_u"]["value"]

rows = []
for el in elements:
    z = el["Z"]
    for n in el["isotopes"]["nuclides"]:
        b = n.get("binding_energy_per_nucleon_keV")
        if b is None:
            continue
        a, delta = n["A"], n.get("mass_excess_keV")
        # B = Z delta(1H) + N delta(n) - delta(A, Z), from mass excesses (keV), the AME convention.
        ours = None if delta is None else (z * delta_h + (a - z) * delta_n - delta["value"]) / a
        # The same from AME's own atomic masses (u) and AME's conversion factor.
        mass = n.get("atomic_mass_u")
        ours_u = None if mass is None else (z * m_h + (a - z) * m_n - mass["value"]) * KEV_PER_U_AME2020 / a
        rows.append(
            {
                "Z": z,
                "symbol": el["symbol"],
                "A": a,
                "N": a - z,
                "B_per_A_keV": b["value"],
                "uncertainty_keV": b.get("uncertainty"),
                "status": b["status"],
                "recomputed_keV": ours,
                "recomputed_from_masses_keV": ours_u,
                "stable": n["half_life"]["kind"] == "stable",
                "abundance_percent": (n.get("natural_abundance_percent") or {}).get("value"),
            }
        )

measured = [r for r in rows if r["status"] == "measured"]
check = [abs(r["B_per_A_keV"] - r["recomputed_keV"]) for r in measured if r["recomputed_keV"] is not None and r["A"] > 1]
check_u = [abs(r["B_per_A_keV"] - r["recomputed_from_masses_keV"]) for r in measured if r["recomputed_from_masses_keV"] is not None and r["A"] > 1]
top = sorted(measured, key=lambda r: -r["B_per_A_keV"])[:8]
per_element = sorted(
    (
        {
            "symbol": e["symbol"],
            "nuclide": e["representative_nuclide"]["nuclide"],
            "basis": e["representative_nuclide"]["basis"],
            "B_per_A_MeV": e["representative_nuclide"]["binding_energy_per_nucleon_keV"]["value"] / 1000,
            "status": e["representative_nuclide"]["binding_energy_per_nucleon_keV"]["status"],
        }
        for e in index
    ),
    key=lambda r: -r["B_per_A_MeV"],
)
stable = [r for r in measured if r["stable"]]
lightest_peak = {a: max((r for r in stable if r["A"] == a), key=lambda r: r["B_per_A_keV"]) for a in (4, 12, 16, 20, 24)}

result = {
    "inputs": {
        "nuclides with B/A": len(rows),
        "measured": len(measured),
        "estimated (systematics)": len(rows) - len(measured),
        "neutron mass excess / keV (AME2020 source file)": delta_n,
        "1H mass excess / keV (data, ame2020/nubase2020)": delta_h,
    },
    "convention check": {
        "from AME atomic masses (u)": {
            "nuclides compared": len(check_u),
            "max |AME B/A - recomputed| / keV": max(check_u),
            "keV per u": KEV_PER_U_AME2020,
            "neutron mass / u (AME2020 source file)": m_n,
        },
        "from data mass excesses (NUBASE2020, keV)": {
            "nuclides compared": len(check),
            "max |AME B/A - recomputed| / keV": max(check),
            "median / keV": sorted(check)[len(check) // 2],
            "above 0.01 keV": sum(v > 0.01 for v in check),
            "note": "NUBASE2020 ground-state mass excesses differ from AME2020 for some, mostly unbound, light nuclides (e.g. 4Li)",
        },
    },
    "top 8 measured nuclides by B/A": [(f"{r['A']}{r['symbol']}", r["B_per_A_keV"] / 1000) for r in top],
    "top 5 elements (representative nuclide)": per_element[:5],
    "bottom 5 elements": per_element[-5:],
    "alpha-like light peaks (stable, MeV)": {f"{r['A']}{r['symbol']}": r["B_per_A_keV"] / 1000 for r in lightest_peak.values()},
    "neighbours of 4He (MeV)": {
        f"{r['A']}{r['symbol']}": r["B_per_A_keV"] / 1000 for r in stable if r["A"] in (3, 6, 7) and r["Z"] in (2, 3)
    },
    "heaviest stable-or-primordial": [(f"{r['A']}{r['symbol']}", r["B_per_A_keV"] / 1000) for r in rows if r["symbol"] in ("Pb", "Bi", "U") and r["abundance_percent"]],
}
(HERE / "results.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
with (HERE / "nuclides.csv").open("w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
    w.writeheader()
    w.writerows(rows)
print(json.dumps(result, indent=2, ensure_ascii=False))
