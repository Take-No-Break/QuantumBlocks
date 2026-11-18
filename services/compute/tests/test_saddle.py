"""P-RFO saddle search on model surfaces (ADR 0010)."""

from __future__ import annotations

import numpy as np
import pytest

from quantumblocks_compute.saddle import bofill_update, find_saddle, prfo_step, vibrational_basis

# Müller-Brown potential: K. Müller, L. D. Brown, Theor. Chim. Acta 53, 75 (1979).
A = np.array([-200.0, -100.0, -170.0, 15.0])
a = np.array([-1.0, -1.0, -6.5, 0.7])
b = np.array([0.0, 0.0, 11.0, 0.6])
c = np.array([-10.0, -10.0, -6.5, 0.7])
X0 = np.array([1.0, 0.0, -0.5, -1.0])
Y0 = np.array([0.0, 0.5, 1.5, 1.0])


def mb_energy_gradient(p):
    x, y = p
    dx, dy = x - X0, y - Y0
    e = A * np.exp(a * dx**2 + b * dx * dy + c * dy**2)
    gx = np.sum(e * (2 * a * dx + b * dy))
    gy = np.sum(e * (b * dx + 2 * c * dy))
    return float(e.sum()), np.array([gx, gy])


def mb_hessian(p):
    x, y = p
    dx, dy = x - X0, y - Y0
    e = A * np.exp(a * dx**2 + b * dx * dy + c * dy**2)
    px = 2 * a * dx + b * dy
    py = b * dx + 2 * c * dy
    hxx = np.sum(e * (px * px + 2 * a))
    hyy = np.sum(e * (py * py + 2 * c))
    hxy = np.sum(e * (px * py + b))
    return np.array([[hxx, hxy], [hxy, hyy]])


def numeric_saddle_check(p):
    """Gradient ~0 and exactly one negative Hessian eigenvalue."""
    _, g = mb_energy_gradient(p)
    ev = np.linalg.eigvalsh(mb_hessian(p))
    return float(np.abs(g).max()), int(np.sum(ev < 0))


# The two saddle points of the Müller-Brown surface (well-known values, confirmed here by the
# gradient and Hessian checks below, independent of the optimizer).
SADDLES = [((-0.82200, 0.62431), -40.665), ((0.21249, 0.29299), -72.249)]
MINIMA = [(-0.55822, 1.44173), (0.62350, 0.02804), (-0.05001, 0.46669)]


def test_reference_saddles_are_saddles():
    for (x, y), e in SADDLES:
        gmax, nneg = numeric_saddle_check(np.array([x, y]))
        assert gmax < 0.05 and nneg == 1
        assert mb_energy_gradient(np.array([x, y]))[0] == pytest.approx(e, abs=2e-3)


@pytest.mark.parametrize("start,target", [((-0.7, 0.55), 0), ((0.3, 0.35), 1), ((-0.9, 0.7), 0), ((0.15, 0.25), 1)])
def test_converges_to_known_saddles_from_nearby_guesses(start, target):
    out = find_saddle(np.array(start), mb_energy_gradient, mb_hessian, trust=0.05)
    assert out.converged, out.messages
    (x, y), e = SADDLES[target]
    assert out.x == pytest.approx([x, y], abs=2e-3)
    assert out.energy == pytest.approx(e, abs=5e-3)
    assert sum(1 for v in out.hessian_eigenvalues if v < 0) == 1


def test_mode_following_from_a_minimum_reaches_a_saddle():
    # From minimum C (-0.050, 0.467) uphill along the lowest mode: the nearest saddle is (0.212, 0.293).
    xm = np.array(MINIMA[2])
    ev, vec = np.linalg.eigh(mb_hessian(xm))
    for sign in (1.0, -1.0):
        out = find_saddle(xm + sign * 1e-3 * vec[:, 0], mb_energy_gradient, mb_hessian, follow=sign * vec[:, 0], trust=0.05)
        assert out.converged, out.messages
        found = [i for i, ((x, y), _) in enumerate(SADDLES) if np.hypot(out.x[0] - x, out.x[1] - y) < 5e-3]
        assert found, out.x


def test_quadratic_saddle_in_one_step():
    h = np.diag([-1.0, 2.0, 3.0])

    def eg(x):
        return float(0.5 * x @ h @ x), h @ x

    out = find_saddle(np.array([0.05, -0.04, 0.03]), eg, lambda _x: h, trust=1.0)
    assert out.converged
    assert np.abs(out.x).max() < 1e-8
    assert out.steps <= 2


def test_reports_minimum_instead_of_saddle():
    h = np.diag([1.0, 2.0])

    def eg(x):
        return float(0.5 * x @ h @ x), h @ x

    out = find_saddle(np.array([1e-9, 0.0]), eg, lambda _x: h)
    assert not out.converged
    assert out.stop_reason == "no-negative-mode"


def test_energy_failure_is_reported_not_raised():
    def eg(_x):
        raise RuntimeError("SCF did not converge")

    out = find_saddle(np.array([0.0, 0.0]), eg, lambda _x: np.eye(2))
    assert out.stop_reason == "energy-failure"


def test_prfo_step_directions():
    # Followed mode with positive gradient component: the step goes uphill (positive), the other
    # mode downhill.
    s = prfo_step(np.array([1.0, 2.0]), np.array([0.1, 0.1]), 0)
    assert s[0] > 0 and s[1] < 0


def test_bofill_reproduces_a_quadratic_after_updates():
    rng = np.random.default_rng(1)
    q = rng.normal(size=(4, 4))
    true_h = q @ np.diag([-1.0, 0.5, 2.0, 3.0]) @ q.T
    h = np.eye(4)
    for _ in range(30):
        dx = rng.normal(size=4) * 0.1
        h = bofill_update(h, dx, true_h @ dx)
    assert np.abs(h - true_h).max() < 1e-6
    # Secant condition holds exactly for the last step.
    dx = rng.normal(size=4)
    h2 = bofill_update(h, dx, true_h @ dx)
    assert h2 @ dx == pytest.approx(true_h @ dx, abs=1e-8)


def test_vibrational_basis_dimensions_and_orthogonality():
    water = np.array([[0.0, 0.0, 0.0], [1.8, 0.0, 0.0], [-0.45, 1.75, 0.0]])
    v = vibrational_basis(water)
    assert v.shape == (9, 3)
    assert np.allclose(v.T @ v, np.eye(3), atol=1e-10)
    # Orthogonal to a pure translation and to a rotation.
    t = np.tile([1.0, 0.0, 0.0], 3)
    rot = np.cross([0.0, 0.0, 1.0], water - water.mean(axis=0)).reshape(-1)
    assert np.abs(v.T @ t).max() < 1e-10 and np.abs(v.T @ rot).max() < 1e-10
    linear = np.array([[0.0, 0.0, -2.2], [0.0, 0.0, 0.0], [0.0, 0.0, 2.2]])
    assert vibrational_basis(linear).shape == (9, 4)


def test_higher_order_saddle_is_not_reported_as_converged():
    # GPT review round 1: two negative curvatures must not count as a transition state.
    h = np.diag([-1.0, -2.0, 3.0])

    def eg(x):
        return float(0.5 * x @ h @ x), h @ x

    out = find_saddle(np.zeros(3), eg, lambda _x: h)
    assert not out.converged
    assert out.stop_reason == "higher-order-saddle"
