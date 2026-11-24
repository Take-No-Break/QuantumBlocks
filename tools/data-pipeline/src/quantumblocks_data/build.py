"""Assemble the element dataset from the pinned sources.

Output (all deterministic: the same sources always give byte-identical files):
- data/elements/NNN-Sym.json  one file per element (schema quantumblocks/element/1)
- data/elements.json          compact index for the periodic table (schema quantumblocks/element-index/1)
- data/thermochemistry.json   0 K energies from NASA Glenn data (schema quantumblocks/thermochemistry/1)
- data/manifest.json          sources, hashes, conventions and known gaps
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict
from pathlib import Path
from typing import Any

from . import __version__, ame, ciaaw, nasa_glenn, nist, nubase, pyykko, slater, thermochemistry
from .configuration import (
    L_LETTERS,
    REAL_ORBITAL_LABELS,
    Subshell,
    assign_electrons,
    format_configuration,
    madelung,
    parse_shells,
    unpaired_electrons,
)
from .datasets import DATASETS, METHODS
from .layout import category, glyph_counts, position
from .terms import parse_level

ELEMENT_SCHEMA = "quantumblocks/element/1"
INDEX_SCHEMA = "quantumblocks/element-index/1"
THERMOCHEMISTRY_SCHEMA = "quantumblocks/thermochemistry/1"
MANIFEST_SCHEMA = "quantumblocks/manifest/1"

# NIST ASD lists configurations for Z <= 108. Its configurations for Z >= 104 come from calculations
# (no spectroscopic data exist); for Z = 109-118 the Madelung rule is used.
FIRST_THEORETICAL_CONFIGURATION = 104


def _clean(value: Any) -> Any:
    """Drop None values from nested dicts, so optional fields are simply absent. Empty lists are kept."""
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_clean(v) for v in value]
    return value


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_lock(sources_dir: Path) -> list[dict[str, Any]]:
    lock = json.loads((sources_dir / "sources.json").read_text(encoding="utf-8"))
    files = lock["files"]
    for entry in files:
        path = sources_dir / entry["file"]
        digest = _sha256(path)
        if entry["sha256"] is not None and digest != entry["sha256"]:
            raise RuntimeError(f"{entry['file']}: sha256 {digest} does not match sources.json")
        entry["sha256_actual"] = digest
    return files


def _read(sources_dir: Path, name: str) -> str:
    return (sources_dir / name).read_text(encoding="utf-8")


def _measured(m: nubase.Measured | None) -> dict[str, Any] | None:
    if m is None:
        return None
    return {"value": m.value, "uncertainty": m.uncertainty, "status": m.status}


def _half_life(h: nubase.HalfLife) -> dict[str, Any]:
    return {
        "kind": h.kind,
        "value": h.value,
        "unit": h.unit,
        "relation": None if h.relation == "=" else h.relation,
        "uncertainty": h.uncertainty,
        "uncertainty_text": h.uncertainty_text if h.uncertainty is None else None,
        "status": h.status,
        "seconds": h.seconds,
    }


def _decay_modes(modes: list[nubase.DecayMode]) -> list[dict[str, Any]]:
    return [
        {
            "mode": d.mode,
            "relation": d.relation,
            "intensity_percent": d.intensity_percent,
            "uncertainty_percent": d.uncertainty_percent,
            "questionable": d.questionable or None,
            "systematics": d.systematics or None,
            "note": d.note,
            "raw": d.raw,
        }
        for d in modes
    ]


def _isotopes(z: int, states: list[nubase.NuclearState], masses: dict[tuple[int, int], ame.AtomicMass]):
    by_a: dict[int, list[nubase.NuclearState]] = {}
    for s in states:
        if s.z == z and not s.reported_non_existent:
            by_a.setdefault(s.a, []).append(s)
    nuclides = []
    for a in sorted(by_a):
        group = sorted(by_a[a], key=lambda s: s.state_index)
        ground = group[0]
        if ground.kind != "ground":
            raise ValueError(f"Z={z} A={a}: first state is not the ground state")
        mass = masses.get((a, z))
        nuclides.append(
            {
                "A": a,
                "N": a - z,
                "mass_excess_keV": _measured(ground.mass_excess_keV),
                "atomic_mass_u": None
                if mass is None
                else {"value": mass.value_u, "uncertainty": mass.uncertainty_u, "status": mass.status},
                "binding_energy_per_nucleon_keV": None
                if mass is None or mass.binding_per_nucleon_keV is None
                else {
                    "value": mass.binding_per_nucleon_keV,
                    "uncertainty": mass.binding_per_nucleon_uncertainty_keV,
                    "status": mass.binding_status,
                },
                "half_life": _half_life(ground.half_life),
                "spin_parity": ground.spin_parity,
                "decay_modes": _decay_modes(ground.decay_modes),
                "natural_abundance_percent": None
                if ground.abundance_percent is None
                else {"value": ground.abundance_percent, "uncertainty": ground.abundance_uncertainty_percent},
                "discovery_year": ground.discovery_year,
                "excited_states": [
                    {
                        "label": s.state_label,
                        "kind": s.kind,
                        "excitation_energy_keV": _measured(s.excitation_keV),
                        "half_life": _half_life(s.half_life),
                        "spin_parity": s.spin_parity,
                        "decay_modes": _decay_modes(s.decay_modes),
                        "natural_abundance_percent": None
                        if s.abundance_percent is None
                        else {"value": s.abundance_percent, "uncertainty": s.abundance_uncertainty_percent},
                        "ordering_uncertain": s.ordering_uncertain or None,
                        "discovery_year": s.discovery_year,
                    }
                    for s in group[1:]
                ],
            }
        )
    return nuclides


def _term_dict(term) -> dict[str, Any] | None:
    if term is None:
        return None
    return {
        "symbol": term.symbol(),
        "raw": term.raw,
        "coupling": term.coupling,
        "multiplicity": term.multiplicity,
        "L": term.L,
        "S": None if term.two_s is None else term.two_s / 2,
        "J": None if term.J is None else str(term.J),
        "parity": term.parity,
    }


def build_elements(
    sources_dir: Path, electron_affinities: dict[str, float] | None = None
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    electron_affinities = electron_affinities or {}
    ie_rows, cores = nist.parse(_read(sources_dir, "nist_asd_ionization_energies.csv"))
    states = nubase.parse(_read(sources_dir, "nubase_4.mas20.txt"))
    masses = ame.parse(_read(sources_dir, "mass_1.mas20.txt"))
    radii = pyykko.parse(sources_dir / "mendeleev_elements.db")
    weights = ciaaw.parse(_read(sources_dir, "ciaaw_standard_atomic_weights.html"))
    abridged = ciaaw.parse(_read(sources_dir, "ciaaw_abridged_atomic_weights.html"))
    names_ja: dict[int, tuple[str, str]] = {}
    for line in _read(sources_dir, "element_names_ja.tsv").splitlines()[1:]:
        z_text, symbol, name = line.split("\t")
        names_ja[int(z_text)] = (symbol, name)

    neutral = {r.z: r for r in ie_rows if r.charge == 0}
    stats = {"configuration_status": {}, "spin_adjusted_to_term": [], "nuclides": 0, "excited_states": 0}
    elements = []
    for z in range(1, 119):
        weight, short = weights[z], abridged[z]
        symbol = weight.symbol
        if names_ja[z][0] != symbol or short.symbol != symbol:
            raise ValueError(f"symbol mismatch for Z={z}")
        pos = position(z)

        row = neutral.get(z)
        if row is not None:
            if row.symbol != symbol:
                raise ValueError(f"NIST symbol {row.symbol} differs from CIAAW {symbol}")
            subshells = parse_shells(row.ground_shells, cores)
            term = parse_level(row.ground_level)
            status = "theoretical" if z >= FIRST_THEORETICAL_CONFIGURATION else "evaluated"
            config_source = "nist-asd"
            source_text = {
                "ground_shells": row.ground_shells,
                "ground_configuration": row.ground_configuration,
                "ground_level": row.ground_level,
            }
        else:
            subshells = madelung(z)
            term = None
            status = "predicted"
            config_source = "madelung-rule"
            source_text = None
        if sum(s.occupancy for s in subshells) != z:
            raise ValueError(f"Z={z}: configuration has {sum(s.occupancy for s in subshells)} electrons")
        stats["configuration_status"][status] = stats["configuration_status"].get(status, 0) + 1

        target_two_s = term.two_s if term is not None and term.coupling == "LS" else None
        electrons, assignment = assign_electrons(subshells, target_two_s)
        if assignment != "hund":
            stats["spin_adjusted_to_term"].append(symbol)
        two_s = round(2 * sum(e.ms for e in electrons))
        zeff = slater.zeff(z, subshells)

        orbitals = []
        for sub in subshells:
            for ml in range(sub.l, -sub.l - 1, -1):
                spins = [e.ms for e in electrons if (e.n, e.l, e.ml) == (sub.n, sub.l, ml)]
                if spins:
                    orbitals.append(
                        {
                            "label": f"{sub.n}{REAL_ORBITAL_LABELS[sub.l][ml]}",
                            "subshell": sub.label,
                            "n": sub.n,
                            "l": sub.l,
                            "ml": ml,
                            "occupancy": len(spins),
                            "spins": spins,
                            "zeff": {"value": zeff[(sub.n, sub.l)], "method": "slater-1930"},
                            "formula_ref": "orbital.hydrogenic",
                            "tiers_available": ["A"],
                        }
                    )

        ionization = [
            {
                "stage": r.charge + 1,
                "ion_charge": r.charge,
                "value": r.energy_eV,
                "uncertainty": r.uncertainty_eV,
                "status": r.status,
                "nist_references": r.references or None,
            }
            for r in sorted((r for r in ie_rows if r.z == z), key=lambda r: r.charge)
            if r.energy_eV is not None
        ]

        nuclides = _isotopes(z, states, masses)
        stats["nuclides"] += len(nuclides)
        stats["excited_states"] += sum(len(n["excited_states"]) for n in nuclides)
        glyph = glyph_counts(z, pos, subshells)

        sources_used = ["ciaaw", "element-names-ja", config_source, "nubase2020", "ame2020"]
        if ionization and "nist-asd" not in sources_used:
            sources_used.append("nist-asd")
        if symbol in electron_affinities:
            sources_used.append("nasa-glenn-thermo")
        sources_used.append("pyykko-radii")
        radius = radii[z]
        if radius.symbol != symbol or radius.single is None:
            raise ValueError(f"Z={z}: no Pyykko single-bond radius for {symbol}")
        element = {
            "schema": ELEMENT_SCHEMA,
            "Z": z,
            "symbol": symbol,
            "name": {"en": weight.name[:1].upper() + weight.name[1:], "ja": names_ja[z][1]},
            "name_sources": {"en": "ciaaw", "ja": "element-names-ja"},
            "position": asdict(pos),
            "category": category(z, pos),
            "standard_atomic_weight": {
                "kind": weight.kind,
                "value": weight.value,
                "uncertainty": weight.uncertainty,
                "lower": weight.lower,
                "upper": weight.upper,
                "text": weight.text,
                "notes": weight.notes,
                "abridged": None
                if short.kind == "none"
                else {"value": short.value, "uncertainty": short.uncertainty, "text": short.text},
                "source": "ciaaw",
            },
            "ground_state": {
                "configuration": format_configuration(subshells, z),
                "subshells": [
                    {"n": s.n, "l": s.l, "label": s.label, "occupancy": s.occupancy} for s in subshells
                ],
                "status": status,
                "source": config_source,
                "source_text": source_text,
                "term": _term_dict(term),
                "unpaired_electrons": unpaired_electrons(subshells),
                "total_spin_S": two_s / 2,
                "multiplicity": two_s + 1,
                "spin_source": "term" if target_two_s is not None else "hund-rule",
                "electron_assignment": assignment,
                "electrons": [asdict(e) for e in electrons],
            },
            "orbitals": orbitals,
            "effective_nuclear_charge": [
                {"subshell": f"{n}{L_LETTERS[l]}", "n": n, "l": l, "value": v, "method": "slater-1930"}
                for (n, l), v in sorted(zeff.items())
            ],
            "energies": {
                "ionization_eV": ionization,
                "ionization_source": "nist-asd" if ionization else None,
                "electron_affinity_eV": None
                if symbol not in electron_affinities
                else {"value": electron_affinities[symbol], "status": "derived", "method": "nasa-glenn-thermo"},
            },
            "covalent_radius_pm": {
                "single": radius.single,
                "double": radius.double,
                "triple": radius.triple,
                "source": "pyykko-radii",
            },
            "isotopes": {
                "source": "nubase2020",
                "mass_source": "ame2020",
                "has_stable_isotope": any(n["half_life"]["kind"] == "stable" for n in nuclides),
                "nuclides": nuclides,
            },
            "glyph": {**asdict(glyph), "formula_ref": "glyph.polygon", "convention": "valence-by-block"},
            "provenance": {"generated_by": f"quantumblocks-data {__version__}", "sources": sources_used},
        }
        elements.append(_clean(element))
    return elements, stats


def representative_nuclide(element: dict[str, Any]) -> dict[str, Any] | None:
    """The nuclide that stands for an element in per-element nuclear properties.

    The most abundant natural isotope; for elements without one, the longest-lived nuclide among
    those with a measured half-life (all, if none is measured; stable counts as infinitely long, a
    half-life given only as a limit counts at the limit). None if that
    nuclide has no AME2020 binding energy, so no other nuclide is silently substituted.
    """
    nuclides = element["isotopes"]["nuclides"]
    natural = [n for n in nuclides if n.get("natural_abundance_percent")]
    if natural:
        chosen = max(natural, key=lambda n: n["natural_abundance_percent"]["value"])
        basis = "most-abundant"
    else:

        def lifetime(n: dict[str, Any]) -> float:
            h = n["half_life"]
            return float("inf") if h["kind"] == "stable" else (h.get("seconds") or 0.0)

        timed = [n for n in nuclides if lifetime(n) > 0]
        # Prefer half-lives that were measured over NUBASE estimates ("#").
        measured = [n for n in timed if n["half_life"].get("status") == "measured"]
        timed = measured or timed
        if not timed:
            return None
        chosen = max(timed, key=lifetime)
        basis = "longest-lived"
    binding = chosen.get("binding_energy_per_nucleon_keV")
    if binding is None:
        return None
    return {
        "A": chosen["A"],
        "nuclide": f"{chosen['A']}{element['symbol']}",
        "basis": basis,
        "binding_energy_per_nucleon_keV": binding,
        "source": "ame2020",
    }


def index_entry(element: dict[str, Any]) -> dict[str, Any]:
    weight = element["standard_atomic_weight"]
    return _clean(
        {
            "Z": element["Z"],
            "symbol": element["symbol"],
            "name": element["name"],
            "position": element["position"],
            "category": element["category"],
            "configuration": element["ground_state"]["configuration"],
            "configuration_status": element["ground_state"]["status"],
            "abridged_atomic_weight": weight.get("abridged"),
            "has_stable_isotope": element["isotopes"]["has_stable_isotope"],
            "representative_nuclide": representative_nuclide(element),
            "valence_electrons": element["glyph"]["valence_electrons"],
            "valence_capacity": element["glyph"]["valence_capacity"],
            "file": f"elements/{element['Z']:03d}-{element['symbol']}.json",
        }
    )


def _is_leaf(value: Any) -> bool:
    if isinstance(value, dict):
        return all(not isinstance(v, (dict, list)) for v in value.values())
    if isinstance(value, list):
        return all(not isinstance(v, (dict, list)) for v in value)
    return True


def _encode(value: Any, indent: int) -> str:
    """JSON with 2-space indentation, but objects and arrays without nested containers on one line."""
    if _is_leaf(value):
        return json.dumps(value, ensure_ascii=False, separators=(", ", ": "))
    pad, inner = "  " * indent, "  " * (indent + 1)
    if isinstance(value, dict):
        items = [f"{inner}{json.dumps(k, ensure_ascii=False)}: {_encode(v, indent + 1)}" for k, v in value.items()]
        return "{\n" + ",\n".join(items) + f"\n{pad}}}"
    items = [f"{inner}{_encode(v, indent + 1)}" for v in value]
    return "[\n" + ",\n".join(items) + f"\n{pad}]"


def _dump(data: Any) -> str:
    return _encode(data, 0) + "\n"


THERMOCHEMISTRY_CONVENTION = (
    "Energies at 0 K in kJ/mol, derived by this pipeline from the NASA Glenn enthalpies of formation at "
    "298.15 K and enthalpy increments H(298.15 K) - H(0 K): DfH(0 K) = DfH(298.15 K) - [H298-H0](species) "
    "+ sum over elements of nu_el [H298-H0](reference state of el). In element-balanced differences "
    "(atomization energies, electron affinities) the reference-state terms of the real elements cancel; the "
    "electron is treated in the thermal-electron convention, whose reference state is the electron gas "
    "itself, so a species with nu_E extra electrons carries nu_E [H298-H0](e-) explicitly. Atomization "
    "energy D0 = sum of DfH(0 K) of the gas atoms minus DfH(0 K) of the molecule. Bond energies are AVERAGE "
    "values: each molecule's D0 is shared among the bonds of its Lewis structure, using the bond values "
    "listed before it (as rounded here); they can differ from a specific bond by tens of kJ/mol. Electron "
    "affinity EA = DfH(0 K)(X) - DfH(0 K)(X-), converted with 1 eV = 96.485332123310 kJ/mol (e N_A, exact "
    "in the 2019 SI). Bond notation: '-' single, '=' double, '#' triple."
)


def build_thermochemistry(sources_dir: Path, symbol_to_z: dict[str, int]):
    """Return (thermochemistry.json content, derivation result, excluded NASA records)."""
    species = nasa_glenn.parse(_read(sources_dir, "nasa_glenn_thermo.inp"))
    result = thermochemistry.derive(nasa_glenn.gas_products(species), symbol_to_z)
    document = _clean(
        {
            "schema": THERMOCHEMISTRY_SCHEMA,
            "convention": THERMOCHEMISTRY_CONVENTION,
            "ev_in_kJ_per_mol": thermochemistry.EV_IN_KJ_PER_MOL,
            "species": result.atoms,
            "molecules": result.molecules,
            "bond_energies": result.bond_energies,
            "electron_affinities": result.electron_affinities,
            "skipped": result.skipped,
            "provenance": {
                "generated_by": f"quantumblocks-data {__version__}",
                "sources": ["nasa-glenn-thermo", "average-bond-energies"],
            },
        }
    )
    excluded = [f"{s.name} ({s.reference_code})" for s in species if s.excluded]
    return document, result, excluded


def render(sources_dir: Path) -> dict[str, str]:
    """Return {relative path: file content} for everything under data/."""
    lock = load_lock(sources_dir)
    weights = ciaaw.parse(_read(sources_dir, "ciaaw_standard_atomic_weights.html"))
    thermo, thermo_result, excluded = build_thermochemistry(sources_dir, {w.symbol: z for z, w in weights.items()})
    affinities = {a["symbol"]: a["value_eV"] for a in thermo_result.electron_affinities}
    elements, stats = build_elements(sources_dir, affinities)
    files = {f"elements/{e['Z']:03d}-{e['symbol']}.json": _dump(e) for e in elements}
    files["elements.json"] = _dump({"schema": INDEX_SCHEMA, "elements": [index_entry(e) for e in elements]})
    files["thermochemistry.json"] = _dump(thermo)
    skipped_bonds = [x for x in thermo_result.skipped if "bond" in x]
    manifest = {
        "schema": MANIFEST_SCHEMA,
        "generated_by": f"quantumblocks-data {__version__}",
        "datasets": DATASETS,
        "methods": METHODS,
        "source_files": [
            {k: v for k, v in entry.items() if k not in ("sha256", "sha256_actual")} | {"sha256": entry["sha256_actual"]}
            for entry in lock
        ],
        "status_values": {
            "measured": "Experimental value as evaluated by the source.",
            "evaluated": "Critically compiled by the source from experiment and theory (NIST ASD ground states).",
            "semi-empirical": "NIST ASD value in square brackets: interpolation, extrapolation or another "
            "semi-empirical procedure.",
            "theoretical": "From calculation (NIST ASD value in parentheses; NIST ground states for Z >= 104).",
            "systematics": "Estimated from systematic trends (marked # in NUBASE2020 / AME2020).",
            "predicted": "Rule-based prediction by this pipeline where no source value exists.",
            "derived": "Computed by this pipeline from source values, e.g. differences of enthalpies of formation.",
        },
        "conventions": {
            "periodic-table-layout": "18 columns; Lu and Lr in group 3; f-block rows La-Yb and Ac-No.",
            "categories": "IUPAC collective names where they exist (alkali metals, alkaline earth metals, "
            "lanthanoids, actinoids, halogens, noble gases); groups 3-12 outside the f series are "
            "transition metals; other groups 13-16 elements are p-block elements. Metalloids are not "
            "classified because no IUPAC definition exists.",
            "valence-by-block": "Valence electrons with n = period: s/p block ns+np (capacity 8, 2 for H and "
            "He); d block ns+np+(n-1)d (capacity 18); f block ns+np+(n-1)d+(n-2)f (capacity 32).",
            "real-orbital-ml": "ml labels the real orbital combination: p: -1 p_y, 0 p_z, +1 p_x; d: -2 d_xy, "
            "-1 d_yz, 0 d_z2, +1 d_xz, +2 d_x2-y2; f in the same cubic-harmonic order.",
            "electron-assignment": "Hund's first rule within each subshell (spin-up electrons fill ml = +l..-l "
            "first). When the source term symbol has a lower total spin, unpaired electrons in the open "
            "subshells listed last are flipped to spin-down.",
            "half-life-seconds": "`seconds` converts the source half-life with 1 y = 365.2422 d (tropical "
            "year), rounded to 6 significant digits. NUBASE2020 section 2.3 is reported to use the tropical "
            "year; the exact constant has not yet been read from the paper.",
            "non-existent-isomers": "States that NUBASE2020 marks as non-existent are left out.",
            "thermochemistry": THERMOCHEMISTRY_CONVENTION,
            "excluded-compilations": "NASA Glenn records whose reference code names the TRC Thermodynamic "
            "Tables (code n) or Barin, Thermochemical Data of Pure Substances (code bar) are parsed but never "
            "used (list in statistics.nasa_glenn_excluded_records). Records with other codes are used even when "
            "their comment cites TRC, including C2H4, C2H2, CH3OH and CF4, whose enthalpy of formation cites TRC "
            "(owner decision 2026-11-10: keep them; the file is Apache-2.0 as a whole). The comment is kept as "
            "nasa_comment in data/thermochemistry.json.",
            "covalent-radii": "Pyykko covalent radii in pm, rounded to 0.1 pm. Double- and triple-bond radii "
            "are absent where the source gives none.",
        },
        "known_gaps": [
            f"Electron affinities are derived only for the {len(affinities)} elements whose gas atom and "
            "singly charged anion are both in the NASA Glenn data. Some NASA anion records predate current "
            "photodetachment measurements.",
            "Electronegativities: no source with verified terms yet. The Pauling values in BODR mix sources, "
            "including WebElements, whose terms forbid database reuse.",
            *[f"No {x['bond']} bond energy: {x['reason']} ({x['molecule']})." for x in skipped_bonds],
            "Clementi-Raimondi effective nuclear charges: not yet added; Slater's rules are used for all elements.",
            "Japanese element names have not yet been checked against the Chemical Society of Japan list.",
            "NIST ASD has no ground states for Z = 109-118; their configurations are Madelung-rule predictions.",
        ],
        "statistics": {
            "elements": len(elements),
            "configuration_status": stats["configuration_status"],
            "spin_adjusted_to_term": stats["spin_adjusted_to_term"],
            "nuclides": stats["nuclides"],
            "excited_states": stats["excited_states"],
            "thermochemistry": {
                "molecules": len(thermo["molecules"]),
                "bond_energies": len(thermo["bond_energies"]),
                "electron_affinities": len(thermo["electron_affinities"]),
                "skipped": len(thermo["skipped"]),
            },
            "nasa_glenn_excluded_records": excluded,
        },
    }
    files["manifest.json"] = _dump(manifest)
    return files
