"""First-order saddle point search by partitioned rational-function optimization (ADR 0010).

P-RFO (eigenvector following): in the eigenbasis of the Hessian, the step maximizes the energy
along one followed mode and minimizes it along all others. J. Baker, J. Comput. Chem. 7, 385
(1986); the Hessian between exact evaluations is updated with the Bofill formula, J. M. Bofill,
J. Comput. Chem. 15, 1 (1994).

The search works on any coordinates for which the caller supplies

- ``energy_gradient(x) -> (E, g)``  (flat arrays),
- ``hessian(x) -> H``              (square matrix),
- ``basis(x) -> V`` (optional)     orthonormal columns spanning the coordinates that may change.

For molecules ``basis`` removes the translations and rotations (``vibrational_basis``), so the
search sees only the 3N-6 (3N-5 linear) internal motions; for model surfaces it is the identity.
The function never raises for a failed search: it returns an outcome with a stop reason.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

EnergyGradient = Callable[[np.ndarray], tuple[float, np.ndarray]]
HessianFn = Callable[[np.ndarray], np.ndarray]
BasisFn = Callable[[np.ndarray], np.ndarray]

MAX_STEPS = 100
#: Convergence on the projected gradient (Eh/bohr) and the step (bohr). These match the tight
#: criteria used before frequencies in optimize.py, so a saddle is as converged as a minimum.
GRADIENT_MAX = 1.5e-4
GRADIENT_RMS = 1.0e-4
STEP_MAX = 6.0e-4
STEP_RMS = 4.0e-4
TRUST_INITIAL = 0.2
#: Initial trust radius when a mode is followed uphill from a minimum: the uphill steps of P-RFO
#: in a region of positive curvature always fill the trust radius, so they start small.
TRUST_INITIAL_FOLLOW = 0.1
TRUST_MIN = 1e-3
TRUST_MAX = 0.3
#: An exact Hessian is computed at the start, then every this many steps, and at every step while
#: the Hessian does not have exactly one negative eigenvalue (the updated Hessian is unreliable
#: far from the saddle region).
EXACT_HESSIAN_EVERY = 5


@dataclass
class SaddleOutcome:
    x: np.ndarray
    energy: float
    converged: bool
    steps: int
    #: None when converged; "max-steps", "no-negative-mode", "higher-order-saddle",
    #: "energy-failure" or "error".
    stop_reason: str | None = None
    energies: list[float] = field(default_factory=list)
    #: Eigenvalues of the projected Hessian at the last exact or updated evaluation.
    hessian_eigenvalues: list[float] = field(default_factory=list)
    exact_hessians: int = 0
    messages: list[str] = field(default_factory=list)


def bofill_update(h: np.ndarray, dx: np.ndarray, dg: np.ndarray) -> np.ndarray:
    """Bofill update: a mix of the symmetric rank-one (Murtagh-Sargent) and the Powell symmetric
    Broyden updates, weighted by phi = (xi.dx)^2 / (|xi|^2 |dx|^2) with xi = dg - H dx."""
    xi = dg - h @ dx
    dxdx = float(dx @ dx)
    xidx = float(xi @ dx)
    xixi = float(xi @ xi)
    if dxdx < 1e-16 or xixi < 1e-24:
        return h
    psb = (np.outer(xi, dx) + np.outer(dx, xi)) / dxdx - xidx * np.outer(dx, dx) / dxdx**2
    phi = xidx**2 / (xixi * dxdx)
    if abs(xidx) < 1e-12:
        return h + psb
    ms = np.outer(xi, xi) / xidx
    return h + phi * ms + (1.0 - phi) * psb


def prfo_step(eigenvalues: np.ndarray, gradient_eig: np.ndarray, follow: int) -> np.ndarray:
    """P-RFO step in the Hessian eigenbasis.

    Mode ``follow`` is maximized: lambda_p = b/2 + sqrt(b^2 + 4F^2)/2. The other modes are
    minimized with the lowest eigenvalue lambda_n of the augmented (RFO) matrix built from them.
    Returns the step components in the same eigenbasis.
    """
    b = np.asarray(eigenvalues, dtype=float)
    f = np.asarray(gradient_eig, dtype=float)
    step = np.zeros_like(f)
    bk, fk = b[follow], f[follow]
    lam_p = 0.5 * bk + 0.5 * np.sqrt(bk * bk + 4.0 * fk * fk)
    denom = bk - lam_p
    step[follow] = -fk / denom if abs(denom) > 1e-12 else 0.0
    others = [i for i in range(len(b)) if i != follow]
    if others:
        bo, fo = b[others], f[others]
        n = len(others)
        aug = np.zeros((n + 1, n + 1))
        aug[:n, :n] = np.diag(bo)
        aug[:n, n] = fo
        aug[n, :n] = fo
        lam_n = float(np.linalg.eigvalsh(aug)[0])
        d = bo - lam_n
        d = np.where(np.abs(d) < 1e-12, 1e-12, d)
        step[others] = -fo / d
    return step


def vibrational_basis(positions_bohr: np.ndarray) -> np.ndarray:
    """Orthonormal basis (3N x k) of Cartesian displacements without translations and rotations.

    Translations and infinitesimal rotations about the centroid are removed (unweighted
    Cartesian coordinates, which the energy and gradient are given in). k = 3N-6, or 3N-5 for a
    linear structure; one atom has k = 0.
    """
    x = np.asarray(positions_bohr, dtype=float).reshape(-1, 3)
    n = x.shape[0]
    centred = x - x.mean(axis=0)
    tr = []
    for c in range(3):
        v = np.zeros((n, 3))
        v[:, c] = 1.0
        tr.append(v.reshape(-1))
    for c in range(3):
        axis = np.zeros(3)
        axis[c] = 1.0
        tr.append(np.cross(axis, centred).reshape(-1))
    t = np.array(tr).T  # 3N x 6
    u, s, _ = np.linalg.svd(t, full_matrices=True)
    rank = int(np.sum(s > 1e-6 * max(1.0, s.max())))
    return u[:, rank:]


def _pick_follow(vectors: np.ndarray, eigenvalues: np.ndarray, target: np.ndarray | None) -> int:
    """The mode with the largest overlap with ``target``; without a target, the lowest mode."""
    if target is None or not np.any(target):
        return 0
    overlaps = np.abs(vectors.T @ target)
    return int(np.argmax(overlaps))


def find_saddle(
    x0,
    energy_gradient: EnergyGradient,
    hessian: HessianFn,
    *,
    basis: BasisFn | None = None,
    follow: np.ndarray | None = None,
    maxsteps: int = MAX_STEPS,
    trust: float | None = None,
    exact_every: int = EXACT_HESSIAN_EVERY,
    progress: Callable[[int, float, float], None] | None = None,
) -> SaddleOutcome:
    """Search a first-order saddle point from ``x0``.

    ``follow`` is a vector in the full coordinates (for example a normal mode at a minimum):
    the search walks uphill along the Hessian mode that overlaps it most, and keeps following
    the mode that overlaps the previous followed mode most. Without it, the lowest mode is
    followed (the usual choice from a guess near the saddle).
    """
    x = np.asarray(x0, dtype=float).reshape(-1).copy()
    dim = x.size
    if trust is None:
        trust = TRUST_INITIAL if follow is None else TRUST_INITIAL_FOLLOW

    def basis_at(xx: np.ndarray) -> np.ndarray:
        return np.eye(dim) if basis is None else basis(xx)

    outcome = SaddleOutcome(x=x.copy(), energy=float("nan"), converged=False, steps=0)
    try:
        energy, g = energy_gradient(x)
    except Exception as exc:
        outcome.stop_reason = "energy-failure"
        outcome.messages.append(f"Energy and gradient failed at the start: {type(exc).__name__}: {exc}")
        return outcome
    g = np.asarray(g, dtype=float).reshape(-1)
    h = np.asarray(hessian(x), dtype=float).reshape(dim, dim)
    outcome.exact_hessians = 1
    outcome.energies.append(float(energy))
    followed = None if follow is None else np.asarray(follow, dtype=float).reshape(-1)
    since_exact = 0
    predicted = None
    previous_energy = None
    at_boundary = False
    negative_modes = 1

    for step_no in range(1, maxsteps + 1):
        v = basis_at(x)
        hv = v.T @ h @ v
        hv = 0.5 * (hv + hv.T)
        gv = v.T @ g
        b, u = np.linalg.eigh(hv)
        outcome.hessian_eigenvalues = [float(e) for e in b]
        negative_modes = int(np.sum(b < 0))
        full_vectors = v @ u
        k = _pick_follow(full_vectors, b, followed)
        followed = full_vectors[:, k] * (1.0 if followed is None or full_vectors[:, k] @ followed >= 0 else -1.0)

        gnorm_max = float(np.abs(v @ gv).max()) if gv.size else 0.0
        gnorm_rms = float(np.sqrt(np.mean((v @ gv) ** 2))) if gv.size else 0.0

        # Trust radius: compare the last predicted energy change with the actual one.
        if predicted is not None and previous_energy is not None:
            actual = energy - previous_energy
            if abs(predicted) > 1e-10:
                ratio = actual / predicted
                if 0.75 < ratio < 1.25 and at_boundary:
                    trust = min(TRUST_MAX, trust * 1.5)
                elif ratio < 0.25 or ratio > 1.75:
                    trust = max(TRUST_MIN, trust * 0.5)

        f = u.T @ gv
        s_eig = prfo_step(b, f, k)
        s_norm = float(np.linalg.norm(s_eig))
        at_boundary = s_norm >= trust
        if at_boundary:
            s_eig *= trust / s_norm
        dx = v @ (u @ s_eig)
        step_max = float(np.abs(dx).max()) if dx.size else 0.0
        step_rms = float(np.sqrt(np.mean(dx**2))) if dx.size else 0.0

        # Converged when gradient and next step are both small, or the gradient is negligible.
        small_gradient = gnorm_max < GRADIENT_MAX and gnorm_rms < GRADIENT_RMS
        if (small_gradient and step_max < STEP_MAX and step_rms < STEP_RMS) or gnorm_max < GRADIENT_MAX / 100:
            outcome.converged = True
            break

        predicted = float(f @ s_eig + 0.5 * s_eig @ (b * s_eig))
        previous_energy = energy
        x_new = x + dx
        try:
            energy_new, g_new = energy_gradient(x_new)
        except Exception as exc:
            outcome.stop_reason = "energy-failure"
            outcome.messages.append(f"Energy and gradient failed at step {step_no}: {type(exc).__name__}: {exc}")
            break
        g_new = np.asarray(g_new, dtype=float).reshape(-1)
        since_exact += 1
        if since_exact >= exact_every or negative_modes != 1:
            h = np.asarray(hessian(x_new), dtype=float).reshape(dim, dim)
            outcome.exact_hessians += 1
            since_exact = 0
        else:
            h = bofill_update(h, dx, g_new - g)
        x, energy, g = x_new, float(energy_new), g_new
        outcome.energies.append(energy)
        outcome.steps = step_no
        if progress is not None:
            progress(step_no, energy, gnorm_max)

    outcome.x = x
    outcome.energy = float(energy)
    if not outcome.converged and outcome.stop_reason is None:
        outcome.stop_reason = "max-steps"
        outcome.messages.append(f"The saddle point search did not converge in {maxsteps} steps.")
    if outcome.converged:
        # Final check with an exact Hessian: a first-order saddle has exactly one negative
        # eigenvalue in the searched coordinates.
        v = basis_at(x)
        hv = v.T @ np.asarray(hessian(x), dtype=float).reshape(dim, dim) @ v
        outcome.exact_hessians += 1
        b = np.linalg.eigvalsh(0.5 * (hv + hv.T))
        outcome.hessian_eigenvalues = [float(e) for e in b]
        negative = int(np.sum(b < 0))
        if negative == 0:
            outcome.converged = False
            outcome.stop_reason = "no-negative-mode"
            outcome.messages.append(
                "The search converged to a stationary point without a negative curvature (a minimum), "
                "not to a saddle point."
            )
        elif negative > 1:
            outcome.converged = False
            outcome.stop_reason = "higher-order-saddle"
            outcome.messages.append(
                f"The search converged to a stationary point with {negative} negative curvatures (a "
                "higher-order saddle point), not to a transition state."
            )
    return outcome
