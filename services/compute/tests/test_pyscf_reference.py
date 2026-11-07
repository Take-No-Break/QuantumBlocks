"""Check that PySCF reproduces a textbook reference value.

Reference: A. Szabo and N. S. Ostlund, Modern Quantum Chemistry (1989), §3.5.2 —
H2 at R = 1.4 bohr, minimal STO-3G basis, closed-shell Hartree-Fock total energy
E = -1.1167 Hartree (value quoted to four decimals in the book).
"""

from pyscf import gto, scf

from quantumblocks_compute.environment import tier_status

REFERENCE_ENERGY_HARTREE = -1.1167
TOLERANCE_HARTREE = 1e-4


def test_h2_sto3g_rhf_matches_szabo_ostlund() -> None:
    mol = gto.M(atom="H 0 0 0; H 0 0 1.4", unit="Bohr", basis="sto-3g", verbose=0)
    mf = scf.RHF(mol)
    energy = mf.kernel()
    assert mf.converged
    assert abs(energy - REFERENCE_ENERGY_HARTREE) < TOLERANCE_HARTREE


def test_tier_b_is_available() -> None:
    statuses = {s.tier: s for s in tier_status()}
    assert statuses["B"].available
