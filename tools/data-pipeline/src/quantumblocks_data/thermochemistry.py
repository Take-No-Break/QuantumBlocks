"""Energies at 0 K from the NASA Glenn data: atomization energies, average bond energies, electron affinities.

Convention (thermal-electron convention of the NASA Glenn and JANAF tables):

    DfH(0 K)[species] = DfH(298.15 K) - [H298-H0](species) + sum_el nu_el [H298-H0](reference state of el)

In an element-balanced difference (atomization, ionization, electron attachment) the reference-state
terms of the real elements cancel. The electron is different: its reference state is the electron
gas itself, so a species with nu_E electrons (nu_E = -1 for a cation, +1 for an anion) carries the
explicit term nu_E * [H298-H0](e-). `reduced_dfh0` is DfH(0 K) without the cancelling real-element
terms; differences of reduced values are exact differences of DfH(0 K).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .nasa_glenn import Species

# 1 eV per particle in kJ/mol: e * N_A, both exact in the SI since 2019
# (1.602176634e-19 C * 6.02214076e23 mol^-1 = 96485.3321233100184 J/mol).
EV_IN_KJ_PER_MOL = 96.485332123310

ORDER_SIGN = {1: "-", 2: "=", 3: "#"}


def element_symbol(nasa_symbol: str) -> str:
    """NASA writes element symbols in upper case ("CL"); return the IUPAC spelling ("Cl")."""
    return nasa_symbol[:1] + nasa_symbol[1:].lower()


def kj(value_joule: float) -> float:
    return round(value_joule / 1000, 6)


def reduced_dfh0(s: Species, h_electron_kJ: float) -> float:
    """DfH(0 K) in kJ/mol without the real-element reference terms (they cancel; see module docstring)."""
    return kj(s.dfh298_J) - kj(s.h298_minus_h0_J) + s.elements.get("E", 0.0) * h_electron_kJ


def hill_formula(elements: dict[str, int]) -> str:
    def part(symbol: str) -> str:
        n = elements[symbol]
        return symbol if n == 1 else f"{symbol}{n}"

    symbols = sorted(elements)
    if "C" in elements:
        symbols = ["C"] + (["H"] if "H" in elements else []) + [s for s in symbols if s not in ("C", "H")]
    return "".join(part(s) for s in symbols)


@dataclass(frozen=True)
class Molecule:
    id: str
    nasa_name: str
    bonds: tuple[tuple[str, str, int, int], ...]  # (a, b, order, count) of the Lewis structure
    new_bond: tuple[str, str, int]  # the one bond type this molecule contributes
    note: str | None = None


def _m(id_: str, nasa_name: str, bonds: str, new: str, note: str | None = None) -> Molecule:
    """Compact declaration: bonds "4 C-H, 1 C=C", new bond "C=C" ("-" single, "=" double, "#" triple)."""

    def bond(text: str) -> tuple[str, str, int]:
        for order, sign in ORDER_SIGN.items():
            if sign in text:
                a, b = text.split(sign)
                a, b = sorted((a.strip(), b.strip()))
                return a, b, order
        raise ValueError(text)

    parsed = []
    for item in bonds.split(","):
        count, text = item.strip().split(" ", 1)
        parsed.append((*bond(text), int(count)))
    return Molecule(id_, nasa_name, tuple(parsed), bond(new), note)


# Order matters: every molecule may use only bond types derived above it.
MOLECULES: tuple[Molecule, ...] = (
    _m("H2", "H2", "1 H-H", "H-H"),
    _m("O2", "O2", "1 O=O", "O=O", "Ground state is a triplet; the bond is counted as the Lewis double bond."),
    _m("N2", "N2", "1 N#N", "N#N"),
    _m("F2", "F2", "1 F-F", "F-F"),
    _m("Cl2", "CL2", "1 Cl-Cl", "Cl-Cl"),
    _m("Br2", "Br2", "1 Br-Br", "Br-Br"),
    _m("I2", "I2", "1 I-I", "I-I"),
    _m("HF", "HF", "1 H-F", "H-F"),
    _m("HCl", "HCL", "1 H-Cl", "H-Cl"),
    _m("HBr", "HBr", "1 H-Br", "H-Br"),
    _m("HI", "HI", "1 H-I", "H-I"),
    _m("H2O", "H2O", "2 H-O", "H-O"),
    _m("CH4", "CH4", "4 C-H", "C-H"),
    _m("NH3", "NH3", "3 H-N", "H-N"),
    _m("H2S", "H2S", "2 H-S", "H-S"),
    _m("PH3", "PH3", "3 H-P", "H-P"),
    _m("SiH4", "SiH4", "4 H-Si", "H-Si"),
    _m("BH3", "BH3", "3 B-H", "B-H"),
    _m("BeH2", "BeH2", "2 Be-H", "Be-H"),
    _m("AlH3", "ALH3", "3 Al-H", "Al-H"),
    _m("CO", "CO", "1 C#O", "C#O"),
    _m("CO2", "CO2", "2 C=O", "C=O"),
    _m("C2H6", "C2H6", "6 C-H, 1 C-C", "C-C"),
    _m("C2H4", "C2H4", "4 C-H, 1 C=C", "C=C"),
    _m("C2H2", "C2H2,acetylene", "2 C-H, 1 C#C", "C#C"),
    _m("CH3OH", "CH3OH", "3 C-H, 1 C-O, 1 H-O", "C-O"),
    _m("NO", "NO", "1 N=O", "N=O", "NO is a radical (bond order 2.5); its bond is counted as N=O."),
    _m("N2H4", "N2H4", "4 H-N, 1 N-N", "N-N"),
    _m("H2O2", "H2O2", "2 H-O, 1 O-O", "O-O"),
    _m("HOCl", "HOCL", "1 H-O, 1 Cl-O", "Cl-O"),
    _m("CF4", "CF4", "4 C-F", "C-F"),
    _m("CCl4", "CCL4", "4 C-Cl", "C-Cl"),
    _m("CH3Br", "CH3Br", "3 C-H, 1 C-Br", "C-Br"),
    _m("CH3I", "CH3I", "3 C-H, 1 C-I", "C-I"),
    _m("CH3NH2", "CH3NH2", "3 C-H, 2 H-N, 1 C-N", "C-N"),
    _m("HCN", "HCN", "1 C-H, 1 C#N", "C#N"),
    _m("CS2", "CS2", "2 C=S", "C=S"),
    _m("SiF4", "SiF4", "4 F-Si", "F-Si"),
    _m("SiCl4", "SiCL4", "4 Cl-Si", "Cl-Si"),
    _m("BF3", "BF3", "3 B-F", "B-F"),
    _m("BCl3", "BCL3", "3 B-Cl", "B-Cl"),
    _m("AlF3", "ALF3", "3 Al-F", "Al-F"),
    _m("AlCl3", "ALCL3", "3 Al-Cl", "Al-Cl"),
    _m("BeF2", "BeF2", "2 Be-F", "Be-F"),
    _m("MgF2", "MgF2", "2 F-Mg", "F-Mg", "Largely ionic; counted as two single bonds."),
    _m("NF3", "NF3", "3 F-N", "F-N"),
    _m("OF2", "F2O", "2 F-O", "F-O"),
    _m("ClF", "CLF", "1 Cl-F", "Cl-F"),
    _m("PF3", "PF3", "3 F-P", "F-P"),
    _m("PCl3", "PCL3", "3 Cl-P", "Cl-P"),
    _m("SF6", "SF6", "6 F-S", "F-S", "Hypervalent; the average over six S-F bonds."),
    _m("SCl2", "SCL2", "2 Cl-S", "Cl-S"),
    _m("SO2", "SO2", "2 O=S", "O=S", "Counted with two S=O double bonds (expanded-octet Lewis structure)."),
    _m("S2", "S2", "1 S=S", "S=S", "Ground state is a triplet, like O2; counted as a double bond."),
    _m("P2", "P2", "1 P#P", "P#P"),
    _m("GeCl4", "GeCL4", "4 Cl-Ge", "Cl-Ge"),
    _m("SnCl4", "SnCL4", "4 Cl-Sn", "Cl-Sn"),
    _m("LiH", "LiH", "1 H-Li", "H-Li", "Largely ionic; counted as a single bond."),
    _m("NaH", "NaH", "1 H-Na", "H-Na", "Largely ionic; counted as a single bond."),
    _m("KH", "KH", "1 H-K", "H-K", "Largely ionic; counted as a single bond."),
    _m("LiF", "LiF", "1 F-Li", "F-Li", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("LiCl", "LiCL", "1 Cl-Li", "Cl-Li", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("NaF", "NaF", "1 F-Na", "F-Na", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("NaCl", "NaCL", "1 Cl-Na", "Cl-Na", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("NaBr", "NaBr", "1 Br-Na", "Br-Na", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("NaI", "NaI", "1 I-Na", "I-Na", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("KF", "KF", "1 F-K", "F-K", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("KCl", "KCL", "1 Cl-K", "Cl-K", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("KBr", "KBr", "1 Br-K", "Br-K", "Gas-phase diatomic; largely ionic, counted as a single bond."),
    _m("KI", "KI", "1 I-K", "I-K", "Gas-phase diatomic; largely ionic, counted as a single bond."),
)


def bond_label(a: str, b: str, order: int) -> str:
    return f"{a}{ORDER_SIGN[order]}{b}"


@dataclass
class Result:
    atoms: list[dict[str, Any]]
    molecules: list[dict[str, Any]]
    bond_energies: list[dict[str, Any]]
    electron_affinities: list[dict[str, Any]]
    skipped: list[dict[str, str]]
    electron: Species


def _unique(gases: dict[str, Species], elements: dict[str, float]) -> Species | None:
    found = [s for s in gases.values() if s.elements == elements]
    if len(found) > 1:
        raise ValueError(f"several gas species with elements {elements}: {[s.name for s in found]}")
    return found[0] if found else None


def atom(gases: dict[str, Species], symbol: str) -> Species | None:
    return _unique(gases, {symbol.upper(): 1.0})


def anion(gases: dict[str, Species], symbol: str) -> Species | None:
    return _unique(gases, {symbol.upper(): 1.0, "E": 1.0})


def atomic_anion_symbol(s: Species) -> str | None:
    """NASA symbol X of an atomic anion X- (one atom plus one electron), or None for any other species."""
    if s.charge != -1:
        return None
    nuclei = {k: v for k, v in s.elements.items() if k != "E"}
    if len(nuclei) != 1:
        return None
    symbol, count = next(iter(nuclei.items()))
    return symbol if count == 1.0 else None


def cation(gases: dict[str, Species], symbol: str) -> Species | None:
    return _unique(gases, {symbol.upper(): 1.0, "E": -1.0})


def ionization_energy_kJ(gases: dict[str, Species], symbol: str) -> float:
    """First ionization energy at 0 K, X -> X+ + e- (used by the tests to check the convention)."""
    e = gases["e-"]
    he = kj(e.h298_minus_h0_J)
    return reduced_dfh0(cation(gases, symbol), he) + reduced_dfh0(e, he) - reduced_dfh0(atom(gases, symbol), he)


def derive(gases: dict[str, Species], symbol_to_z: dict[str, int]) -> Result:
    electron = gases["e-"]
    if electron.elements != {"E": 1.0} or electron.excluded:
        raise ValueError("unexpected e- record")
    he = kj(electron.h298_minus_h0_J)
    skipped: list[dict[str, str]] = []
    atoms_used: dict[str, Species] = {}

    def usable(s: Species | None) -> str | None:
        """Reason why a species cannot be used, or None."""
        if s is None:
            return "species not in the NASA Glenn file"
        if s.excluded:
            return f"record from an excluded compilation (reference code {s.reference_code!r})"
        if not s.h298_minus_h0_J:
            return "H298-H0 not given"
        return None

    molecules, energies = [], []
    known: dict[tuple[str, str, int], float] = {}
    for m in MOLECULES:
        label = bond_label(*m.new_bond)
        s = gases.get(m.nasa_name)
        reason = usable(s)
        elements = {element_symbol(k): round(v) for k, v in s.elements.items()} if s else {}
        if reason is None:
            for sym in elements:
                if usable(atom(gases, sym)) is not None:
                    reason = f"gas atom {sym}: {usable(atom(gases, sym))}"
        if reason is None:
            counted: dict[str, int] = {}
            for a, b, _, n in m.bonds:
                counted[a] = counted.get(a, 0) + n
                counted[b] = counted.get(b, 0) + n
            if set(counted) != set(elements):
                raise ValueError(f"{m.id}: bond list does not match the formula {elements}")
            types = [(a, b, o) for a, b, o, _ in m.bonds]
            if len(set(types)) != len(types) or m.new_bond not in types:
                raise ValueError(f"{m.id}: malformed bond list")
            if m.new_bond in known:
                raise ValueError(f"{m.id}: bond {label} is already derived")
            missing = [bond_label(*t) for t in types if t != m.new_bond and t not in known]
            if missing:
                reason = f"needs bond(s) {', '.join(missing)}, which could not be derived"
        if reason is not None:
            skipped.append({"molecule": m.id, "nasa_name": m.nasa_name, "bond": label, "reason": reason})
            continue

        for sym in elements:
            atoms_used[sym] = atom(gases, sym)
        d0 = sum(n * reduced_dfh0(atoms_used[sym], he) for sym, n in elements.items()) - reduced_dfh0(s, he)
        d0 = round(d0, 3)
        molecules.append(
            {
                "id": m.id,
                "nasa_name": s.name,
                "formula": hill_formula(elements),
                "elements": dict(sorted(elements.items())),
                "dfH298_kJ": kj(s.dfh298_J),
                "h298_minus_h0_kJ": kj(s.h298_minus_h0_J),
                "atomization_energy_0K_kJ": d0,
                "nasa_reference_code": s.reference_code,
                "nasa_comment": s.comment,
                "bonds": [{"a": a, "b": b, "order": o, "count": n} for a, b, o, n in m.bonds],
            }
        )
        rest = 0.0
        terms = []
        target_count = 0
        for a, b, o, n in m.bonds:
            if (a, b, o) == m.new_bond:
                target_count = n
                continue
            rest += n * known[(a, b, o)]
            terms.append(f"{n} E({bond_label(a, b, o)})" if n > 1 else f"E({bond_label(a, b, o)})")
        value = round((d0 - rest) / target_count, 1)
        known[m.new_bond] = value
        text = f"D0({m.id})" + "".join(f" - {t}" for t in terms)
        if target_count > 1:
            text = f"({text})/{target_count}" if terms else f"{text}/{target_count}"
        energies.append(
            {
                "a": m.new_bond[0],
                "b": m.new_bond[1],
                "order": m.new_bond[2],
                "value_kJ": value,
                "derived_from": m.id,
                "derivation": text,
                "note": m.note,
                "status": "derived",
            }
        )

    affinities = []
    for symbol, z in sorted(symbol_to_z.items(), key=lambda item: item[1]):
        x, x_minus = atom(gases, symbol), anion(gases, symbol)
        if x_minus is None:
            continue
        reason = usable(x) or usable(x_minus)
        if reason is not None:
            skipped.append({"anion": x_minus.name, "reason": reason})
            continue
        atoms_used[symbol] = x
        value = (reduced_dfh0(x, he) - reduced_dfh0(x_minus, he)) / EV_IN_KJ_PER_MOL
        affinities.append(
            {
                "symbol": symbol,
                "Z": z,
                "value_eV": round(value, 4),
                "atom_nasa_name": x.name,
                "anion_nasa_name": x_minus.name,
                "status": "derived",
            }
        )
    anions_without_element = sorted(
        s.name for s in gases.values()
        if (nucleus := atomic_anion_symbol(s)) is not None and element_symbol(nucleus) not in symbol_to_z
    )
    for name in anions_without_element:
        skipped.append({"anion": name, "reason": "not an element of the periodic table (isotope symbol)"})

    def species_entry(s: Species, symbol: str | None) -> dict[str, Any]:
        return {
            "nasa_name": s.name,
            "symbol": symbol,
            "Z": symbol_to_z.get(symbol) if symbol else None,
            "charge": s.charge,
            "dfH298_kJ": kj(s.dfh298_J),
            "h298_minus_h0_kJ": kj(s.h298_minus_h0_J),
            "nasa_reference_code": s.reference_code,
            "nasa_comment": s.comment,
        }

    species = [species_entry(electron, None)]
    for symbol in sorted(atoms_used, key=lambda sym: symbol_to_z[sym]):
        species.append(species_entry(atoms_used[symbol], symbol))
        if any(a["symbol"] == symbol for a in affinities):
            species.append(species_entry(anion(gases, symbol), symbol))
    return Result(species, molecules, energies, affinities, skipped, electron)
