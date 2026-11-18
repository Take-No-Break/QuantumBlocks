"""Method catalog of the compute service (docs/decisions/0007-compute-service.md, "Methods").

Each method carries an English label, its accuracy tier (docs/SPEC.md §5), citations and a
validation summary. The numbers in a validation summary are exactly the tolerances that
tests/test_reference.py enforces against NIST CCCBDB; no uncertainty is quoted from memory.

Every citation was checked against its Crossref record (authors, journal, volume, first page,
year and DOI) on 2026-11-18; the ``verification`` field says so and ``doi`` gives the DOI.
"""

from __future__ import annotations

import functools
import importlib.util
from dataclasses import dataclass, field

MAX_SUPPORTED_Z = 86
#: Tier C (all-electron scalar-relativistic X2C with Dyall basis sets) covers every element.
MAX_SUPPORTED_Z_TIER_C = 118
#: From this atomic number on, ground-state configurations are theoretical (SPEC §5) and every
#: result is labelled as a prediction.
PREDICTED_FROM_Z = 104
#: def2 basis sets use the def2 effective core potentials from this atomic number on.
ECP_FROM_Z = 37

CITATION_VERIFIED = "checked against Crossref, 2026-11-18"


@dataclass(frozen=True)
class Citation:
    key: str
    text: str
    doi: str | None = None
    verification: str = CITATION_VERIFIED

    def as_dict(self) -> dict:
        return {"key": self.key, "text": self.text, "doi": self.doi, "verification": self.verification}


PYSCF = Citation(
    "pyscf",
    "Q. Sun et al., Recent developments in the PySCF program package, "
    "J. Chem. Phys. 153, 024109 (2020).",
    doi="10.1063/5.0006074",
)
DEF2 = Citation(
    "def2",
    "F. Weigend, R. Ahlrichs, Balanced basis sets of split valence, triple zeta valence and "
    "quadruple zeta valence quality for H to Rn, Phys. Chem. Chem. Phys. 7, 3297 (2005).",
    doi="10.1039/b508541a",
)
BECKE_1993 = Citation(
    "b3lyp-becke",
    "A. D. Becke, Density-functional thermochemistry. III. The role of exact exchange, "
    "J. Chem. Phys. 98, 5648 (1993).",
    doi="10.1063/1.464913",
)
LYP_1988 = Citation(
    "b3lyp-lyp",
    "C. Lee, W. Yang, R. G. Parr, Development of the Colle-Salvetti correlation-energy formula "
    "into a functional of the electron density, Phys. Rev. B 37, 785 (1988).",
    doi="10.1103/PhysRevB.37.785",
)
X2C_1E = Citation(
    "x2c-1e",
    "W. Liu, D. Peng, Exact two-component Hamiltonians revisited, J. Chem. Phys. 131, 031104 "
    "(2009); scalar (spin-free) one-electron X2C as implemented in PySCF.",
    doi="10.1063/1.3159445",
)
DYALL = Citation(
    "dyall",
    "K. G. Dyall, relativistic double-zeta basis sets (dyall-v2z), Theor. Chem. Acc. (1998-2016) and "
    "Zenodo (2023), as distributed with PySCF 2.15; per-element references, generated with the Basis "
    "Set Exchange library, are in docs/references/dyall-v2z.txt.",
    doi="10.5281/zenodo.7574629",
    verification="generated with basis_set_exchange 0.12, 2026-11-18",
)
MURA_KNOWLES = Citation(
    "mura-knowles",
    "M. E. Mura, P. J. Knowles, Improved radial grids for quadrature in molecular density-functional "
    "calculations, J. Chem. Phys. 104, 9848 (1996).",
    doi="10.1063/1.471749",
)
GFN2 = Citation(
    "gfn2-xtb",
    "C. Bannwarth, S. Ehlert, S. Grimme, GFN2-xTB - An accurate and broadly parametrized "
    "self-consistent tight-binding quantum chemical method with multipole electrostatics and "
    "density-dependent dispersion contributions, J. Chem. Theory Comput. 15, 1652 (2019).",
    doi="10.1021/acs.jctc.8b01176",
)

#: Tolerances against NIST CCCBDB that tests/test_reference.py enforces (ADR 0007,
#: "Validation"). The validation summaries below are generated from this table, so the text
#: shown to users cannot drift from the tests.
REFERENCE_TOLERANCES: dict[str, dict] = {
    "b3lyp/def2-tzvp": {
        "bond_angstrom": 0.015,
        "angle_deg": 1.5,
        "d0_kj_per_mol": 30.0,
        "harmonic_frequency_relative": 0.05,
        "geometry_molecules": ("H2O", "CH4", "CO2"),
        "d0_molecules": ("H2O", "CH4"),
        "frequency_molecules": ("H2O", "CO2"),
    },
    "b3lyp/def2-svp": {
        "bond_angstrom": 0.03,
        "angle_deg": 3.0,
        "d0_kj_per_mol": 60.0,
        "harmonic_frequency_relative": None,
        "geometry_molecules": ("H2", "N2", "CO", "HF", "H2O", "NH3", "CH4", "CO2"),
        "d0_molecules": ("H2", "N2", "CO", "HF", "H2O", "NH3", "CH4", "CO2"),
        "frequency_molecules": (),
    },
}


def _fmt(x: float) -> str:
    return f"{x:g}"


def _validation_text(method_id: str) -> str:
    t = REFERENCE_TOLERANCES[method_id]
    parts = [
        f"bond lengths within ±{_fmt(t['bond_angstrom'])} Å and bond angles within "
        f"±{_fmt(t['angle_deg'])}° ({', '.join(t['geometry_molecules'])})",
        f"atomization energies D0 within ±{_fmt(t['d0_kj_per_mol'])} kJ/mol "
        f"({', '.join(t['d0_molecules'])})",
    ]
    if t["harmonic_frequency_relative"] is not None:
        parts.append(
            f"harmonic vibrational frequencies within ±{_fmt(t['harmonic_frequency_relative'] * 100)} % "
            f"({', '.join(t['frequency_molecules'])})"
        )
    return (
        "Checked by tests/test_reference.py against NIST CCCBDB experimental data: "
        + ", ".join(parts[:-1])
        + ", "
        + parts[-1]
        + "."
    )


_VALIDATION_TZVP = _validation_text("b3lyp/def2-tzvp")
_VALIDATION_SVP = _validation_text("b3lyp/def2-svp")
_VALIDATION_HF = (
    "Not validated against reference data in this project: tests/test_reference.py covers "
    "B3LYP only. Hartree-Fock has no electron correlation; treat its energies as qualitative."
)
_VALIDATION_X2C = (
    "Checked by tests/test_tier_c.py: first ionization energies of Au and Hg within ±0.3 eV and "
    "of Pb within ±0.5 eV of NIST ASD (B3LYP), and for Au and Hg closer to NIST than the "
    "non-relativistic result with the same basis. Scalar relativity only: spin-orbit coupling is "
    "not included, which matters for open p shells (Pb, Bi, Tl) and the superheavy elements."
)
_VALIDATION_XTB = (
    "Not validated against reference data in this project. The Linux CI job runs smoke tests "
    "of the GFN2-xTB code path only."
)


@dataclass(frozen=True)
class MethodSpec:
    id: str
    label: str
    tier: str
    engine: str  # "pyscf" or "xtb"
    xc: str | None  # None means Hartree-Fock (PySCF) or not applicable (xTB)
    basis: str | None
    description: str
    validation: str
    citations: tuple[Citation, ...] = field(default_factory=tuple)
    #: None (non-relativistic, def2 ECPs from Z = 37) or "sfx2c1e" (all-electron, no ECP).
    relativistic: str | None = None
    max_z: int = MAX_SUPPORTED_Z

    @property
    def uses_ecp(self) -> bool:
        return self.engine == "pyscf" and self.relativistic is None

    @property
    def is_dft(self) -> bool:
        return self.xc is not None


METHODS: dict[str, MethodSpec] = {
    m.id: m
    for m in (
        MethodSpec(
            id="hf/def2-svp",
            label="Hartree-Fock / def2-SVP",
            tier="B",
            engine="pyscf",
            xc=None,
            basis="def2-svp",
            description="Restricted or unrestricted Hartree-Fock with the def2-SVP basis set.",
            validation=_VALIDATION_HF,
            citations=(PYSCF, DEF2),
        ),
        MethodSpec(
            id="b3lyp/def2-svp",
            label="B3LYP / def2-SVP",
            tier="B",
            engine="pyscf",
            xc="b3lyp",
            basis="def2-svp",
            description="B3LYP density functional (libxc ID 402) with the def2-SVP basis set; "
            "the default, fast.",
            validation=_VALIDATION_SVP,
            citations=(PYSCF, DEF2, BECKE_1993, LYP_1988),
        ),
        MethodSpec(
            id="b3lyp/def2-tzvp",
            label="B3LYP / def2-TZVP",
            tier="B",
            engine="pyscf",
            xc="b3lyp",
            basis="def2-tzvp",
            description="B3LYP density functional (libxc ID 402) with the def2-TZVP basis set; "
            "more accurate, slower.",
            validation=_VALIDATION_TZVP,
            citations=(PYSCF, DEF2, BECKE_1993, LYP_1988),
        ),
        MethodSpec(
            id="b3lyp-x2c/dyall-v2z",
            label="B3LYP sfX2C-1e / Dyall v2z",
            tier="C",
            engine="pyscf",
            xc="b3lyp",
            basis="dyall-v2z",
            description="Scalar-relativistic (spin-free exact two-component, one-electron) B3LYP "
            "with the all-electron Dyall double-zeta basis and the Mura-Knowles radial grid; covers "
            "every element up to Z = 118. Spin-orbit coupling is not included. Results for Z >= 104 "
            "are predictions.",
            validation=_VALIDATION_X2C,
            citations=(PYSCF, X2C_1E, DYALL, BECKE_1993, LYP_1988, MURA_KNOWLES),
            relativistic="sfx2c1e",
            max_z=MAX_SUPPORTED_Z_TIER_C,
        ),
        MethodSpec(
            id="hf-x2c/dyall-v2z",
            label="Hartree-Fock sfX2C-1e / Dyall v2z",
            tier="C",
            engine="pyscf",
            xc=None,
            basis="dyall-v2z",
            description="Scalar-relativistic (spin-free X2C-1e) Hartree-Fock with the all-electron "
            "Dyall double-zeta basis; covers every element up to Z = 118. Results for Z >= 104 are "
            "predictions.",
            validation="Not validated against reference data in this project (the Tier C test covers B3LYP). "
            + _VALIDATION_HF.split(": ", 1)[-1].split(". ", 1)[-1],
            citations=(PYSCF, X2C_1E, DYALL),
            relativistic="sfx2c1e",
            max_z=MAX_SUPPORTED_Z_TIER_C,
        ),
        MethodSpec(
            id="gfn2-xtb",
            label="GFN2-xTB",
            tier="B'",
            engine="xtb",
            xc=None,
            basis=None,
            description="GFN2-xTB semi-empirical tight binding through tblite; only where "
            "tblite is installed (Linux or WSL2).",
            validation=_VALIDATION_XTB,
            citations=(GFN2,),
        ),
    )
}

DEFAULT_METHOD = "b3lyp/def2-svp"


def get_method(method_id: str) -> MethodSpec:
    """The method with this id; ValueError for an unknown id."""
    try:
        return METHODS[method_id]
    except KeyError:
        known = ", ".join(METHODS)
        raise ValueError(f"unknown method {method_id!r} (known: {known})") from None


def tblite_available() -> bool:
    return importlib.util.find_spec("tblite") is not None


def is_available(method_id: str) -> bool:
    """Whether the method can run on this machine."""
    method = get_method(method_id)
    if method.engine == "xtb":
        return tblite_available()
    return importlib.util.find_spec("pyscf") is not None


def unavailable_reason(method_id: str) -> str | None:
    """Why a method cannot run on this machine, or None when it can."""
    if is_available(method_id):
        return None
    if get_method(method_id).engine == "xtb":
        return "GFN2-xTB needs the tblite package, which is available on Linux or WSL2 only."
    return "PySCF is not installed."


def uses_ecp(symbol: str) -> bool:
    from .chemistry import atomic_number

    return atomic_number(symbol) >= ECP_FROM_Z


def ecp_for(symbols: list[str], basis: str, method: MethodSpec | None = None) -> dict[str, str]:
    """ECP assignment for PySCF: the def2 ECP of the same name for every element with Z > 36.
    All-electron relativistic methods (Tier C) use no ECP."""
    if method is not None and not method.uses_ecp:
        return {}
    return {s: basis for s in sorted(set(symbols)) if uses_ecp(s)}


@functools.lru_cache(maxsize=None)
def _basis_has_element(basis: str, symbol: str) -> bool:
    import warnings

    from pyscf import gto

    try:
        with warnings.catch_warnings():
            # PySCF suggests installing basis-set-exchange for missing elements; not wanted here.
            warnings.simplefilter("ignore")
            return bool(gto.basis.load(basis, symbol))
    except Exception:  # BasisNotFoundError and friends: the element is not covered
        return False


def element_supported(symbol: str, method_id: str) -> bool:
    """Whether the method covers this element (basis-set coverage for PySCF methods).

    PySCF 2.15 ships def2 basis sets for H-La and Hf-Rn; Ce-Lu are not covered, so they are
    reported as unsupported even though Z <= 86.
    """
    from .chemistry import atomic_number

    try:
        z = atomic_number(symbol)
    except ValueError:
        return False
    method = get_method(method_id)
    if not 1 <= z <= method.max_z:
        return False
    if method.engine == "xtb":
        return True
    return _basis_has_element(method.basis, symbol)


def unsupported_elements(symbols: list[str], method_id: str) -> list[str]:
    return sorted({s for s in symbols if not element_supported(s, method_id)})


def supported_atomic_numbers(method_id: str) -> list[int]:
    from .chemistry import element_symbol

    max_z = get_method(method_id).max_z
    return [z for z in range(1, max_z + 1) if element_supported(element_symbol(z), method_id)]


def method_reference(method_id: str) -> dict:
    """The ``method`` section of a ComputeResult."""
    m = get_method(method_id)
    return {
        "id": m.id,
        "label": m.label,
        "tier": m.tier,
        "citations": [c.as_dict() for c in m.citations],
    }


def catalog() -> list[dict]:
    """The method catalog for ``GET /methods``."""
    out = []
    for m in METHODS.values():
        out.append(
            {
                "id": m.id,
                "label": m.label,
                "tier": m.tier,
                "description": m.description,
                "basis": m.basis,
                "xc": m.xc,
                "citations": [c.as_dict() for c in m.citations],
                "validation": m.validation,
                "available": is_available(m.id),
                "reason": unavailable_reason(m.id),
                "elements": {
                    "max_z": m.max_z,
                    "supported_z": supported_atomic_numbers(m.id),
                    "ecp": (
                        f"def2 effective core potentials for Z >= {ECP_FROM_Z}"
                        if m.uses_ecp
                        else ("none (all-electron, scalar-relativistic X2C)" if m.relativistic else None)
                    ),
                    "predicted_from_z": PREDICTED_FROM_Z if m.max_z > PREDICTED_FROM_Z else None,
                },
            }
        )
    return out
