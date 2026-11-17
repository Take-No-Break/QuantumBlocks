"""HTTP API of the compute service (ADR 0007, "HTTP API").

Local only: ``python -m quantumblocks_compute serve`` binds 127.0.0.1:8765, there is no
authentication, and CORS allows exactly the four local web-app origins below.
"""

from __future__ import annotations

import dataclasses
import math
from collections.abc import Callable
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal

from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from quantumblocks_compute import __version__
from quantumblocks_compute.environment import package_versions, physical_cores
from quantumblocks_compute.jobs import DEFAULT_TIME_LIMIT_S, JobConflict, JobManager, JobNotFound

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
ALLOWED_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)
MAX_ATOMS = 200
MAX_GRID_SIZE = 72
MAX_TIME_LIMIT_S = 24 * 3600.0
COORDINATE_LIMIT_ANGSTROM = 1.0e4

# IUPAC element symbols, Z = 1..118 (index + 1 = atomic number).
ELEMENT_SYMBOLS = (
    "H", "He",
    "Li", "Be", "B", "C", "N", "O", "F", "Ne",
    "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar",
    "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ga", "Ge", "As", "Se", "Br", "Kr",
    "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn", "Sb", "Te", "I", "Xe",
    "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb", "Lu",
    "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb", "Bi", "Po", "At", "Rn",
    "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm", "Md", "No", "Lr",
    "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds", "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
)
ATOMIC_NUMBER = {symbol: index + 1 for index, symbol in enumerate(ELEMENT_SYMBOLS)}


def _check_symbol(symbol: str) -> str:
    if symbol not in ATOMIC_NUMBER:
        raise ValueError(f"unknown element symbol {symbol!r}")
    return symbol


# ---------------------------------------------------------------------------------------------
# Request models


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Atom(_Strict):
    symbol: str
    position: tuple[float, float, float] = Field(description="Cartesian position in Å")

    @field_validator("symbol")
    @classmethod
    def _known_symbol(cls, value: str) -> str:
        return _check_symbol(value)

    @field_validator("position")
    @classmethod
    def _finite(cls, value: tuple[float, float, float]) -> tuple[float, float, float]:
        if not all(math.isfinite(x) and abs(x) <= COORDINATE_LIMIT_ANGSTROM for x in value):
            raise ValueError(f"coordinates must be finite and within ±{COORDINATE_LIMIT_ANGSTROM:g} Å")
        return value


class Molecule(_Strict):
    atoms: list[Atom] = Field(min_length=1, max_length=MAX_ATOMS)
    charge: int = 0
    multiplicity: int = Field(default=1, ge=1)

    @model_validator(mode="after")
    def _electron_count(self) -> Molecule:
        electrons = sum(ATOMIC_NUMBER[atom.symbol] for atom in self.atoms) - self.charge
        if electrons < 0:
            raise ValueError(f"charge {self.charge} leaves a negative number of electrons")
        unpaired = self.multiplicity - 1
        if unpaired > electrons or (electrons - unpaired) % 2 != 0:
            raise ValueError(
                f"multiplicity {self.multiplicity} is impossible with {electrons} electrons "
                "(2S = multiplicity − 1 must have the parity of the electron count and not exceed it)"
            )
        return self


class Tasks(_Strict):
    optimize: bool = False
    frequencies: bool = False
    ledger: bool = False


class Saddle(_Strict):
    """Barrier search (ADR 0010). ``guess``: the molecule is the transition-state guess.
    ``mode``: optimize to a minimum, then follow vibrational mode ``mode`` (0 = lowest) uphill."""

    start: Literal["guess", "mode"] = "guess"
    mode: int = Field(default=0, ge=0)


class JobRequest(_Strict):
    kind: Literal["molecule", "atom"] = "molecule"
    molecule: Molecule
    method: str
    tasks: Tasks = Field(default_factory=Tasks)
    saddle: Saddle | None = Field(default=None, description="Barrier search and lifetime class (ADR 0010)")
    atom_multiplicities: dict[str, Annotated[int, Field(ge=1)]] = Field(default_factory=dict)
    time_limit_s: float = Field(default=DEFAULT_TIME_LIMIT_S, gt=0, le=MAX_TIME_LIMIT_S)

    @field_validator("atom_multiplicities")
    @classmethod
    def _known_keys(cls, value: dict[str, int]) -> dict[str, int]:
        for symbol in value:
            _check_symbol(symbol)
        return value

    @model_validator(mode="after")
    def _atom_kind(self) -> JobRequest:
        if self.kind == "atom" and len(self.molecule.atoms) != 1:
            raise ValueError('an "atom" request carries exactly one atom')
        if self.saddle is not None and (self.kind != "molecule" or len(self.molecule.atoms) < 2):
            raise ValueError("a barrier search (saddle) needs a molecule with at least two atoms")
        if self.tasks.ledger:
            missing = sorted({a.symbol for a in self.molecule.atoms} - set(self.atom_multiplicities))
            if missing:
                raise ValueError(f"the ledger needs atom_multiplicities for {', '.join(missing)}")
        return self


class OrbitalGridRequest(_Strict):
    index: int = Field(ge=0)
    spin: Literal["alpha", "beta"] = "alpha"
    size: int = Field(default=48, ge=2, le=MAX_GRID_SIZE)


class OrbitalCubeRequest(OrbitalGridRequest):
    """Same fields and limits as OrbitalGridRequest; the cube uses the same grid."""


class SubmitResponse(BaseModel):
    id: str


# ---------------------------------------------------------------------------------------------
# Method catalog


def _plain(entry: Any) -> dict:
    if isinstance(entry, dict):
        return dict(entry)
    if hasattr(entry, "model_dump"):
        return entry.model_dump()
    if hasattr(entry, "to_dict"):
        return entry.to_dict()
    if dataclasses.is_dataclass(entry):
        return dataclasses.asdict(entry)
    raise TypeError(f"cannot serialize method catalog entry {entry!r}")


def default_catalog() -> list[dict]:
    """The method catalog from ``quantumblocks_compute.methods`` as plain dicts with an ``id``."""
    from quantumblocks_compute import methods

    return [_plain(entry) for entry in methods.catalog()]


# ---------------------------------------------------------------------------------------------
# Application


def validate_request(payload: Any, method_ids: set[str]) -> JobRequest:
    """Validate a raw JobRequest. Raises pydantic.ValidationError or ValueError (unknown method)."""
    request = JobRequest.model_validate(payload)
    if request.method not in method_ids:
        raise ValueError(f"unknown method {request.method!r}; known: {', '.join(sorted(method_ids))}")
    return request


def default_orbital_grid(wavefunction: Any, index: int, spin: str, size: int) -> dict:
    from quantumblocks_compute.orbitals import orbital_grid

    return orbital_grid(wavefunction, index, spin, size)


def default_orbital_cube(wavefunction: Any, index: int, spin: str, size: int, title: str, description: str) -> str:
    from quantumblocks_compute.orbitals import orbital_cube

    return orbital_cube(wavefunction, index, spin, size, title, description)


def default_molden(wavefunction: Any, energies: list[list[float]] | None) -> str:
    from quantumblocks_compute.orbitals import molden_text

    return molden_text(wavefunction, energies)


def _channel(result: dict | None, spin: str) -> dict | None:
    """The ``orbitals.channels`` entry of a ComputeResult for ``spin``, or None."""
    orbitals = (result or {}).get("orbitals") or {}
    for channel in orbitals.get("channels") or []:
        if channel.get("spin") == spin:
            return channel
    return None


def _method_text(result: dict | None) -> str:
    method = (result or {}).get("method") or {}
    label, method_id = method.get("label"), method.get("id")
    if label and method_id:
        return f"{label} ({method_id})"
    return label or method_id or "unknown method"


def create_app(
    manager: JobManager | None = None,
    catalog: Callable[[], list[dict]] = default_catalog,
    orbital_grid: Callable[[Any, int, str, int], dict] = default_orbital_grid,
    orbital_cube: Callable[[Any, int, str, int, str, str], str] = default_orbital_cube,
    molden: Callable[[Any, list[list[float]] | None], str] = default_molden,
) -> FastAPI:
    """Build the FastAPI app. ``manager``, ``catalog``, ``orbital_grid``, ``orbital_cube`` and
    ``molden`` are injectable for tests."""
    jobs = manager if manager is not None else JobManager()
    cached: list[list[dict]] = []

    def methods_catalog() -> list[dict]:
        # Availability depends on installed packages only, so the catalog is built once.
        if not cached:
            cached.append(catalog())
        return cached[0]

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        jobs.shutdown()

    app = FastAPI(
        title="QuantumBlocks compute service",
        version=__version__,
        description="Local quantum-chemistry jobs (PySCF). See docs/decisions/0007-compute-service.md.",
        lifespan=lifespan,
    )
    app.state.jobs = jobs
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(ALLOWED_ORIGINS),
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Content-Type"],
    )

    def method_ids() -> set[str]:
        return {entry["id"] for entry in methods_catalog()}

    @app.get("/health")
    def health() -> dict:
        methods = methods_catalog()
        return {
            "status": "ok",
            "service": "quantumblocks-compute",
            "version": __version__,
            "packages": package_versions(),
            "physical_cores": physical_cores(),
            "max_concurrent_jobs": jobs.max_concurrent,
            "worker_threads": jobs.worker_threads,
            "jobs": jobs.counts(),
            "methods": [{"id": m["id"], "available": m.get("available", True)} for m in methods],
        }

    @app.get("/methods")
    def list_methods() -> list[dict]:
        return methods_catalog()

    @app.post("/jobs", status_code=202, response_model=SubmitResponse)
    def submit(request: JobRequest) -> SubmitResponse:
        known = method_ids()
        if request.method not in known:
            raise HTTPException(
                status_code=422,
                detail=[{
                    "type": "value_error",
                    "loc": ["body", "method"],
                    "msg": f"unknown method {request.method!r}; known: {', '.join(sorted(known))}",
                    "input": request.method,
                }],
            )
        job_id = jobs.submit(request.model_dump(mode="json"), time_limit_s=request.time_limit_s)
        return SubmitResponse(id=job_id)

    @app.get("/jobs/{job_id}")
    def job_status(job_id: str) -> dict:
        try:
            return jobs.status(job_id)
        except JobNotFound:
            raise HTTPException(status_code=404, detail=f"no job {job_id}") from None

    @app.delete("/jobs/{job_id}")
    def cancel(job_id: str) -> dict:
        try:
            return jobs.cancel(job_id)
        except JobNotFound:
            raise HTTPException(status_code=404, detail=f"no job {job_id}") from None
        except JobConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from None

    @app.post("/jobs/{job_id}/orbital-grid")
    def grid(job_id: str, body: OrbitalGridRequest) -> dict:
        try:
            wavefunction = jobs.wavefunction(job_id)
        except JobNotFound:
            raise HTTPException(status_code=404, detail=f"no job {job_id}") from None
        except JobConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from None
        try:
            return orbital_grid(wavefunction, body.index, body.spin, body.size)
        except (IndexError, ValueError) as error:
            raise HTTPException(
                status_code=422,
                detail=[{"type": "value_error", "loc": ["body"], "msg": str(error), "input": body.model_dump()}],
            ) from None

    def finished(job_id: str) -> tuple[Any, dict | None]:
        """Wavefunction and ComputeResult of a finished job; 404 / 409 like orbital-grid."""
        try:
            wavefunction = jobs.wavefunction(job_id)
            return wavefunction, jobs.status(job_id).get("result")
        except JobNotFound:
            raise HTTPException(status_code=404, detail=f"no job {job_id}") from None
        except JobConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from None

    @app.post("/jobs/{job_id}/cube")
    def cube(job_id: str, body: OrbitalCubeRequest) -> Response:
        """One orbital as Gaussian cube text (bohr; x outermost, z innermost; 6 values per line)."""
        wavefunction, result = finished(job_id)
        channel = _channel(result, body.spin)
        labels = (channel or {}).get("labels") or []
        energies = (channel or {}).get("energies_hartree") or []
        name = labels[body.index] if body.index < len(labels) else f"orbital {body.index}"
        energy = f", E = {energies[body.index]:.6f} hartree" if body.index < len(energies) else ""
        title = f"QuantumBlocks job {job_id}: MO {name}, {body.spin} index {body.index} (0-based){energy}"
        description = (
            f"{_method_text(result)}; psi in bohr^-3/2, distances in bohr; "
            f"{body.size}^3 points, x outermost, z innermost"
        )
        try:
            text = orbital_cube(wavefunction, body.index, body.spin, body.size, title, description)
        except (IndexError, ValueError) as error:
            raise HTTPException(
                status_code=422,
                detail=[{"type": "value_error", "loc": ["body"], "msg": str(error), "input": body.model_dump()}],
            ) from None
        return Response(content=text, media_type="text/plain")

    @app.get("/jobs/{job_id}/molden")
    def molden_file(job_id: str) -> Response:
        """The orbitals of a finished job in Molden format (PySCF writer; bohr)."""
        wavefunction, result = finished(job_id)
        spins = (wavefunction or {}).get("spins") or ["alpha"]
        channels = [_channel(result, spin) for spin in spins]
        energies = None
        if all(c is not None and c.get("energies_hartree") is not None for c in channels):
            energies = [c["energies_hartree"] for c in channels]
        try:
            text = molden(wavefunction, energies)
        except ValueError as error:
            raise HTTPException(status_code=409, detail=str(error)) from None
        return Response(content=text, media_type="text/plain")

    return app
