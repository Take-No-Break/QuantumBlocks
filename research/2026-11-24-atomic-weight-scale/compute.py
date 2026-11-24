"""Reproduces the numbers of this study from QuantumBlocks element data (via the CLI).

Run from the repository root:  python research/2026-11-24-atomic-weight-scale/compute.py
Element data comes from `node services/mcp/src/cli.ts get-element <symbol>` (the same JSON as the
MCP tool get_element). The neutron mass is an outside constant, cited below.
"""
import json
import subprocess

# 2022 CODATA recommended value, 1.008 664 916 06(40) u, NIST page checked 2026-11-24
# (https://physics.nist.gov/cgi-bin/cuu/Value?mnu).
NEUTRON_MASS_U = 1.00866491606
# 2022 CODATA atomic mass constant energy equivalent, 931.494 103 72(29) MeV, NIST page checked
# 2026-11-24 (https://physics.nist.gov/cgi-bin/cuu/Value?muc2mev).
U_TO_MEV = 931.49410372


def element(symbol: str) -> dict:
    out = subprocess.run(["node", "services/mcp/src/cli.ts", "get-element", symbol], capture_output=True, text=True, check=True, encoding="utf-8")
    return json.loads(out.stdout)


def record(bundle: dict) -> dict:
    """The element record inside a bundle (key `element`), or the bundle itself."""
    return bundle.get("element", bundle)


def nuclide_mass(rec: dict, a: int) -> float:
    for n in rec["isotopes"]["nuclides"]:
        if n["A"] == a:
            return n["atomic_mass_u"]["value"]
    raise KeyError(a)


h, c, fe = (record(element(s)) for s in ("H", "C", "Fe"))
m_h1 = nuclide_mass(h, 1)
m_c12 = nuclide_mass(c, 12)
m_fe56 = nuclide_mass(fe, 56)
saw_h = h["standard_atomic_weight"]
saw_h_abridged = saw_h["abridged"]["value"]

result = {
    "inputs": {
        "m(1H) / u": m_h1,
        "m(12C) / u": m_c12,
        "m(56Fe) / u": m_fe56,
        "Ar(H) standard atomic weight": saw_h["text"],
        "Ar(H) abridged": saw_h_abridged,
        "sources": {"masses": h["isotopes"].get("mass_source"), "standard atomic weight": saw_h["source"]},
        "m(n) / u (2022 CODATA)": NEUTRON_MASS_U,
    },
    "scale change": {
        "factor 1/Ar(H) (natural hydrogen, abridged)": 1 / saw_h_abridged,
        "percent smaller on the H = 1 scale (natural H)": 100 * (1 - 1 / saw_h_abridged),
        "percent smaller on the 1H = 1 scale": 100 * (1 - 1 / m_h1),
        "12 x m(1H) / u": 12 * m_h1,
        "12C on the 1H = 1 scale": m_c12 / m_h1,
        "56Fe on the 1H = 1 scale": m_fe56 / m_h1,
    },
    "binding energy of 12C": {
        "parts 6 m(1H) + 6 m(n) / u": 6 * m_h1 + 6 * NEUTRON_MASS_U,
        "mass defect / u": 6 * m_h1 + 6 * NEUTRON_MASS_U - m_c12,
        "mass defect / percent of parts": 100 * (6 * m_h1 + 6 * NEUTRON_MASS_U - m_c12) / (6 * m_h1 + 6 * NEUTRON_MASS_U),
        "binding energy / MeV": (6 * m_h1 + 6 * NEUTRON_MASS_U - m_c12) * U_TO_MEV,
        "binding energy per nucleon / MeV": (6 * m_h1 + 6 * NEUTRON_MASS_U - m_c12) * U_TO_MEV / 12,
    },
}
def total_electron_binding_ev(rec: dict) -> float:
    """Sum of all successive ionization energies (eV): the energy that binds every electron."""
    stages = sorted(rec["energies"]["ionization_eV"], key=lambda e: e["stage"])
    if [e["stage"] for e in stages] != list(range(1, rec["Z"] + 1)):
        raise ValueError(f"incomplete ionization stages for {rec['symbol']}")
    return sum(e["value"] for e in stages)


# Neutral-atom masses include the electrons' binding energy: M(atom) = M(nucleus) + Z m_e - B_e/c^2.
# The atomic-mass defect therefore equals the nuclear binding energy plus B_e(C) - 6 B_e(H).
b_c = total_electron_binding_ev(c)
b_h = total_electron_binding_ev(h)
atomic = result["binding energy of 12C"]["binding energy / MeV"]
result["electron binding correction"] = {
    "B_e(C), sum of 6 ionization energies / eV": b_c,
    "B_e(H) / eV": b_h,
    "B_e(C) - 6 B_e(H) / eV": b_c - 6 * b_h,
    "nuclear binding energy of 12C / MeV": atomic - (b_c - 6 * b_h) * 1e-6,
    "source": c["energies"].get("ionization_source"),
}
print(json.dumps(result, indent=2))
