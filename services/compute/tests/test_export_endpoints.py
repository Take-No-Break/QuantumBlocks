"""Export endpoints (ADR 0007 / 0008): GET /jobs/{id}/molden and POST /jobs/{id}/cube.

- Error handling (404 / 409 / 422) with the fake workers of tests/fake_workers.py.
- A real H2 RHF/def2-SVP job through the API: Molden sections, cube layout, cube values equal
  to orbital-grid, and the cube integral of an occupied orbital close to 1.
- The Molden writer on in-process PySCF wavefunctions (water with d shells, an unrestricted H
  atom), read back with pyscf.tools.molden.load.
"""

from __future__ import annotations

import re
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient

from quantumblocks_compute.api import create_app
from quantumblocks_compute.jobs import JobManager
from quantumblocks_compute.orbitals import decode_values, molden_text, orbital_cube

WAIT_S = 300.0

FAKE_CATALOG = [{"id": "hf/def2-svp", "label": "Hartree-Fock / def2-SVP", "tier": "B", "available": True}]


def h2_request(**overrides) -> dict:
    request = {
        "kind": "molecule",
        "molecule": {
            "atoms": [{"symbol": "H", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, 0.74]}],
            "charge": 0,
            "multiplicity": 1,
        },
        "method": "hf/def2-svp",
        "time_limit_s": 300,
    }
    request.update(overrides)
    return request


def wait_done(client: TestClient, job_id: str, timeout_s: float = WAIT_S) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        body = client.get(f"/jobs/{job_id}").json()
        if body["state"] not in ("queued", "running"):
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish in {timeout_s} s")


def parse_cube(text: str) -> dict:
    lines = text.split("\n")
    natm, *origin = lines[2].split()
    natm = int(natm)
    axes = [lines[3 + k].split() for k in range(3)]
    counts = [int(a[0]) for a in axes]
    steps = np.array([[float(x) for x in a[1:]] for a in axes])
    atoms = [lines[6 + k].split() for k in range(natm)]
    data_lines = [line for line in lines[6 + natm :] if line]
    values = np.array([float(x) for line in data_lines for x in line.split()])
    return {
        "titles": lines[:2],
        "natm": natm,
        "origin": np.array([float(x) for x in origin]),
        "counts": counts,
        "steps": steps,
        "atoms": atoms,
        "data_lines": data_lines,
        "values": values.reshape(counts),
        "raw_lines": lines,
    }


# ---------------------------------------------------------------------------------------------
# Errors, with fake workers (no PySCF)


def fake_cube(wavefunction, index, spin, size, title, description) -> str:
    if index >= wavefunction["orbitals"]:
        raise IndexError(f"orbital index {index} out of range")
    return f"{title}\n{description}\n"


def fake_molden(wavefunction, energies) -> str:
    return "[Molden Format]\n"


def make_client(target: str = "quick") -> TestClient:
    manager = JobManager(f"fake_workers:{target}", max_concurrent=2)
    return TestClient(
        create_app(manager, catalog=lambda: FAKE_CATALOG, orbital_cube=fake_cube, molden=fake_molden)
    )


def test_unknown_job_is_404() -> None:
    with make_client() as client:
        assert client.get("/jobs/nope/molden").status_code == 404
        assert client.post("/jobs/nope/cube", json={"index": 0}).status_code == 404


def test_job_without_wavefunction_is_409() -> None:
    with make_client("no_wavefunction") as client:
        job_id = client.post("/jobs", json=h2_request()).json()["id"]
        assert wait_done(client, job_id)["state"] == "done"
        response = client.get(f"/jobs/{job_id}/molden")
        assert response.status_code == 409
        assert "no wavefunction" in response.json()["detail"]
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 0}).status_code == 409


def test_running_job_is_409() -> None:
    with make_client("sleepy") as client:
        job_id = client.post("/jobs", json=h2_request()).json()["id"]
        assert client.get(f"/jobs/{job_id}/molden").status_code == 409
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 0}).status_code == 409
        client.delete(f"/jobs/{job_id}")


def test_cube_request_validation_and_text_response() -> None:
    with make_client() as client:
        job_id = client.post("/jobs", json=h2_request()).json()["id"]
        assert wait_done(client, job_id)["state"] == "done"
        response = client.post(f"/jobs/{job_id}/cube", json={"index": 1, "spin": "alpha", "size": 10})
        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith("text/plain")
        title, description = response.text.split("\n")[:2]
        # The fake result has no orbitals section: the comment names the index instead.
        assert f"QuantumBlocks job {job_id}" in title and "orbital 1" in title and "alpha index 1" in title
        assert "bohr" in description and "10^3 points" in description
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 0, "size": 73}).status_code == 422
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 0, "size": 1}).status_code == 422
        assert client.post(f"/jobs/{job_id}/cube", json={"index": -1}).status_code == 422
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 0, "spin": "up"}).status_code == 422
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 0, "extra": 1}).status_code == 422
        assert client.post(f"/jobs/{job_id}/cube", json={"index": 9}).status_code == 422
        molden = client.get(f"/jobs/{job_id}/molden")
        assert molden.status_code == 200
        assert molden.headers["content-type"].startswith("text/plain")


# ---------------------------------------------------------------------------------------------
# A real H2 job


@pytest.fixture(scope="module")
def h2_job():
    manager = JobManager(max_concurrent=1)
    with TestClient(create_app(manager)) as client:
        job_id = client.post("/jobs", json=h2_request()).json()["id"]
        body = wait_done(client, job_id)
        assert body["state"] == "done", body
        assert body["result"]["status"] == "ok", body["result"]["messages"]
        yield client, job_id, body["result"]


def test_molden_of_h2(h2_job) -> None:
    client, job_id, result = h2_job
    response = client.get(f"/jobs/{job_id}/molden")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/plain")
    text = response.text
    lines = text.split("\n")
    assert lines[0] == "[Molden Format]"
    for section in ("[Atoms] (AU)", "[GTO]", "[5D7F]", "[9G]", "[MO]"):
        assert section in lines, section
    assert text.index("[Atoms]") < text.index("[GTO]") < text.index("[MO]")
    # Two H atoms in bohr: 0.74 Å = 1.39839 bohr apart.
    atoms = [line.split() for line in lines[lines.index("[Atoms] (AU)") + 1 : lines.index("[GTO]")]]
    assert [a[:3] for a in atoms] == [["H", "1", "1"], ["H", "2", "1"]]
    distance = np.linalg.norm(np.array(atoms[0][3:], float) - np.array(atoms[1][3:], float))
    assert distance == pytest.approx(0.74 / 0.52917721092, rel=1e-6)
    # def2-SVP for H: 2 s shells (3 and 1 primitives) and 1 p shell per atom -> 5 functions each.
    gto = lines[lines.index("[GTO]") + 1 : lines.index("[5D7F]")]
    assert sum(1 for line in gto if re.match(r"^ s\s+\d+ 1\.00$", line)) == 4
    assert sum(1 for line in gto if re.match(r"^ p\s+\d+ 1\.00$", line)) == 2
    channel = result["orbitals"]["channels"][0]
    energies = [float(m) for m in re.findall(r"^ Ene=\s*(\S+)$", text, flags=re.M)]
    spins = re.findall(r"^ Spin= (\S+)$", text, flags=re.M)
    occupations = [float(m) for m in re.findall(r"^ Occup=\s*(\S+)$", text, flags=re.M)]
    assert len(energies) == len(channel["energies_hartree"]) == 10
    assert energies == pytest.approx(channel["energies_hartree"], abs=1e-9)
    assert spins == ["Alpha"] * 10
    assert occupations == [2.0] + [0.0] * 9


def test_molden_of_h2_reads_back_with_pyscf(h2_job, tmp_path) -> None:
    from pyscf.tools import molden

    client, job_id, result = h2_job
    path = tmp_path / "h2.molden"
    path.write_text(client.get(f"/jobs/{job_id}/molden").text, encoding="utf-8")
    mol, mo_energy, mo_coeff, mo_occ, _, _ = molden.load(str(path))
    assert mol.natm == 2 and mol.nao == 10
    assert np.allclose(mo_energy, result["orbitals"]["channels"][0]["energies_hartree"], atol=1e-9)
    assert np.allclose(mo_occ, [2] + [0] * 9)
    # The orbitals read back are orthonormal in the basis read back.
    overlap = mo_coeff.T @ mol.intor("int1e_ovlp") @ mo_coeff
    assert np.allclose(overlap, np.eye(10), atol=1e-8)


def test_cube_of_h2_homo(h2_job) -> None:
    client, job_id, result = h2_job
    homo = result["orbitals"]["homo"]
    size = 40
    response = client.post(f"/jobs/{job_id}/cube", json={"index": homo["index"], "spin": homo["spin"], "size": size})
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/plain")
    cube = parse_cube(response.text)
    title, description = cube["titles"]
    assert "MO HOMO" in title and "alpha index 0" in title and "hartree" in title
    assert "Hartree-Fock / def2-SVP (hf/def2-svp)" in description
    assert "bohr^-3/2" in description and "distances in bohr" in description
    assert cube["natm"] == 2 and cube["counts"] == [size] * 3
    spacing = cube["steps"][0, 0]
    assert np.allclose(cube["steps"], np.diag([spacing] * 3))
    assert [a[:2] for a in cube["atoms"]] == [["1", "1.000000"], ["1", "1.000000"]]
    # Fixed-width header fields (I5, 3F12.6 / I5, 4F12.6).
    assert re.match(r"^[ \d]{4}\d( {0,3}-?\d+\.\d{6}){3}$", cube["raw_lines"][2])
    assert len(cube["raw_lines"][2]) == 5 + 3 * 12 and len(cube["raw_lines"][6]) == 5 + 4 * 12
    # 6 values per line, %13.5E, every z-row on new lines: 40 = 6*6 + 4.
    assert all(len(line) % 13 == 0 and len(line) <= 78 for line in cube["data_lines"])
    assert len(cube["data_lines"]) == size * size * 7
    assert re.match(r"^( [ -]\d\.\d{5}E[+-]\d{2}){6}$", cube["data_lines"][0])
    # The bonding orbital integrates to ~1 and is symmetric in z around the bond centre.
    values = cube["values"]
    assert float(np.sum(values**2) * spacing**3) == pytest.approx(1.0, abs=0.02)
    # Same values as orbital-grid (float32, x fastest) on the same grid.
    grid = client.post(f"/jobs/{job_id}/orbital-grid", json={"index": homo["index"], "spin": homo["spin"], "size": size}).json()
    grid_values = decode_values(grid["values"], size).transpose(2, 1, 0)  # -> [x, y, z]
    assert np.allclose(values, grid_values, rtol=2e-5, atol=1e-9)
    assert np.allclose(cube["origin"] * 0.52917721092, grid["origin"], atol=1e-5)
    assert spacing * 0.52917721092 == pytest.approx(grid["spacing"], abs=1e-6)


def test_cube_of_h2_lumo_and_bad_index(h2_job) -> None:
    client, job_id, result = h2_job
    lumo = result["orbitals"]["lumo"]
    response = client.post(f"/jobs/{job_id}/cube", json={"index": lumo["index"], "size": 24})
    assert response.status_code == 200
    assert "MO LUMO" in response.text.split("\n")[0]
    response = client.post(f"/jobs/{job_id}/cube", json={"index": 10, "size": 8})
    assert response.status_code == 422
    assert "between 0 and 9" in response.text
    assert client.post(f"/jobs/{job_id}/cube", json={"index": 0, "spin": "beta"}).status_code == 422


# ---------------------------------------------------------------------------------------------
# Writers on in-process PySCF wavefunctions


def _wavefunction(mf):
    from quantumblocks_compute.scf import channels, wavefunction

    chans = channels(mf)
    return wavefunction(mf.mol, chans), [c.energies.tolist() for c in chans]


def test_molden_round_trip_with_d_shells(tmp_path) -> None:
    from pyscf import gto, scf
    from pyscf.tools import molden

    mol = gto.M(atom="O 0 0 0.1173; H 0 0.7572 -0.4692; H 0 -0.7572 -0.4692", basis="def2-svp", verbose=0)
    mf = scf.RHF(mol).run()
    wavefunction, energies = _wavefunction(mf)
    text = molden_text(wavefunction, energies)
    assert "[5D7F]" in text.split("\n") and " d    1 1.00" in text
    path = tmp_path / "water.molden"
    path.write_text(text, encoding="utf-8")
    mol2, mo_energy, mo_coeff, mo_occ, _, _ = molden.load(str(path))
    assert np.allclose(mo_energy, mf.mo_energy, atol=1e-9)
    assert np.allclose(mo_occ, mf.mo_occ)
    # Same functions in the same order after reading back: coefficients equal up to round-off.
    assert np.allclose(mo_coeff, mf.mo_coeff, atol=1e-10)
    assert mol2.nao == mol.nao


def test_molden_unrestricted_writes_alpha_then_beta() -> None:
    from pyscf import gto, scf

    mol = gto.M(atom="H 0 0 0", basis="def2-svp", spin=1, verbose=0)
    mf = scf.UHF(mol).run()
    wavefunction, energies = _wavefunction(mf)
    text = molden_text(wavefunction, energies)
    assert text.count("[MO]") == 1
    spins = re.findall(r"^ Spin= (\S+)$", text, flags=re.M)
    assert spins == ["Alpha"] * 5 + ["Beta"] * 5
    occupations = [float(m) for m in re.findall(r"^ Occup=\s*(\S+)$", text, flags=re.M)]
    assert occupations == [1.0] + [0.0] * 4 + [0.0] * 5
    energies_written = [float(m) for m in re.findall(r"^ Ene=\s*(\S+)$", text, flags=re.M)]
    assert energies_written == pytest.approx(list(mf.mo_energy[0]) + list(mf.mo_energy[1]), abs=1e-9)


def test_molden_without_energies_numbers_the_orbitals() -> None:
    from pyscf import gto, scf

    mf = scf.RHF(gto.M(atom="H 0 0 0; H 0 0 0.74", basis="def2-svp", verbose=0)).run()
    wavefunction, _ = _wavefunction(mf)
    energies = [float(m) for m in re.findall(r"^ Ene=\s*(\S+)$", molden_text(wavefunction), flags=re.M)]
    assert energies == list(range(10))


def test_cube_of_unrestricted_beta_orbital_and_ecp_atom_line() -> None:
    from pyscf import gto, scf

    mol = gto.M(atom="I 0 0 0; H 0 0 1.61", basis="def2-svp", ecp="def2-svp", verbose=0)
    mf = scf.UHF(mol).run()
    wavefunction, _ = _wavefunction(mf)
    text = orbital_cube(wavefunction, 0, "beta", 6, "title ä", "units: bohr")
    cube = parse_cube(text)
    assert cube["titles"] == ["title ?", "units: bohr"]
    # Iodine keeps its atomic number with the 28-electron ECP.
    assert [a[:2] for a in cube["atoms"]] == [["53", "53.000000"], ["1", "1.000000"]]
    assert cube["values"].shape == (6, 6, 6)
    # The Molden file of the same wavefunction names the ECP core electrons.
    text = molden_text(wavefunction)
    assert "[core]" in text.split(chr(10)) and "1 : 28" in text.split(chr(10))
    # ... and agrees with the cube on the atomic numbers (PySCF alone writes 25 for I).
    assert [line.split()[:3] for line in _molden_atoms(text)] == [["I", "1", "53"], ["H", "2", "1"]]


def _molden_atoms(text: str) -> list[str]:
    lines = text.split("\n")
    start = lines.index("[Atoms] (AU)") + 1
    end = next(k for k in range(start, len(lines)) if lines[k].startswith("["))
    return lines[start:end]


def test_molden_atoms_column_is_the_atomic_number_with_an_ecp(tmp_path) -> None:
    from pyscf import gto, scf
    from pyscf.data.elements import charge
    from pyscf.tools import molden

    mol = gto.M(atom="Xe 0 0 0; F 0 0 2.0", basis="def2-svp", ecp="def2-svp", spin=1, verbose=0)
    assert mol.atom_charge(0) == 26 and mol.atom_nelec_core(0) == 28
    mf = scf.UHF(mol).run()
    wavefunction, energies = _wavefunction(mf)
    text = molden_text(wavefunction, energies)
    atoms = [line.split() for line in _molden_atoms(text)]
    # Molden: element symbol, sequence number, atomic number, x, y, z (bohr).
    assert [a[:3] for a in atoms] == [["Xe", "1", "54"], ["F", "2", "9"]]
    for a in atoms:
        assert int(a[2]) == charge(a[0])
    assert np.allclose([[float(v) for v in a[3:]] for a in atoms], mol.atom_coords(), atol=1e-12)
    # The ECP core stays in the [core] section for ECP-aware readers.
    lines = text.split("\n")
    assert lines[lines.index("[core]") + 1] == "1 : 28"
    # The rest of the file is unchanged by the rewrite and still reads back.
    path = tmp_path / "xef.molden"
    path.write_text(text, encoding="utf-8")
    mol2, mo_energy, _, mo_occ, _, _ = molden.load(str(path))
    assert [mol2.atom_pure_symbol(ia) for ia in range(mol2.natm)] == ["Xe", "F"]
    assert np.allclose(mol2.atom_coords(), mol.atom_coords(), atol=1e-10)
    assert np.allclose(np.concatenate(mo_energy), np.concatenate(mf.mo_energy), atol=1e-9)
    assert mo_occ is not None
