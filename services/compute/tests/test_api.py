"""HTTP API (ADR 0007): validation, job lifecycle, orbital grids, CORS.

Most tests inject a fake worker (tests/fake_workers.py), a fake method catalog and a fake
orbital-grid function, so they do not depend on PySCF. The last test runs a real H2 job end to
end; it is skipped while quantumblocks_compute.runner does not exist.
"""

from __future__ import annotations

import base64
import importlib.util
import time

import pytest
from fastapi.testclient import TestClient

from quantumblocks_compute import __version__
from quantumblocks_compute.api import ALLOWED_ORIGINS, MAX_ATOMS, create_app
from quantumblocks_compute.jobs import JobManager

WAIT_S = 60.0

FAKE_CATALOG = [
    {"id": "hf/def2-svp", "label": "Hartree-Fock / def2-SVP", "tier": "B", "available": True},
    {"id": "gfn2-xtb", "label": "GFN2-xTB", "tier": "B'", "available": False},
]


def h2(**overrides) -> dict:
    request = {
        "kind": "molecule",
        "molecule": {
            "atoms": [
                {"symbol": "H", "position": [0, 0, 0]},
                {"symbol": "H", "position": [0, 0, 0.74]},
            ],
            "charge": 0,
            "multiplicity": 1,
        },
        "method": "hf/def2-svp",
    }
    request.update(overrides)
    return request


def fake_grid(wavefunction, index: int, spin: str, size: int) -> dict:
    if index >= wavefunction["orbitals"]:
        raise IndexError(f"orbital index {index} out of range")
    values = base64.b64encode(bytes(4 * size**3)).decode("ascii")
    return {"origin": [0, 0, 0], "spacing": 0.1, "size": size, "values": values, "integral": 1.0, "spin": spin}


def make_client(target: str = "quick", **options) -> TestClient:
    options.setdefault("max_concurrent", 2)
    manager = JobManager(f"fake_workers:{target}", **options)
    return TestClient(create_app(manager, catalog=lambda: FAKE_CATALOG, orbital_grid=fake_grid))


def wait_done(client: TestClient, job_id: str, timeout_s: float = WAIT_S) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        body = client.get(f"/jobs/{job_id}").json()
        if body["state"] not in ("queued", "running"):
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish in {timeout_s} s")


@pytest.fixture
def client():
    with make_client() as test_client:
        yield test_client


def test_health_reports_versions_and_methods(client) -> None:
    body = client.get("/health").json()
    assert body["status"] == "ok"
    assert body["version"] == __version__ == "0.1.0"
    assert set(body["packages"]) >= {"python", "pyscf", "pyberny", "tblite"}
    assert body["packages"]["pyberny"] == "0.7.0"
    assert body["methods"] == [{"id": "hf/def2-svp", "available": True}, {"id": "gfn2-xtb", "available": False}]
    assert body["max_concurrent_jobs"] == 2
    assert body["worker_threads"] == max(1, body["physical_cores"] // 2)


def test_methods_returns_the_catalog(client) -> None:
    assert client.get("/methods").json() == FAKE_CATALOG


def test_job_lifecycle(client) -> None:
    response = client.post("/jobs", json=h2())
    assert response.status_code == 202
    job_id = response.json()["id"]
    body = wait_done(client, job_id)
    assert body["state"] == "done"
    assert body["result"]["status"] == "ok"
    assert body["result"]["input"]["method"] == "hf/def2-svp"
    # Defaults are filled in before the request reaches the worker.
    assert body["result"]["input"]["tasks"] == {"optimize": False, "frequencies": False, "ledger": False}
    assert body["result"]["input"]["time_limit_s"] == 600
    assert [e["stage"] for e in body["events"]] == ["started", "scf", "scf"]
    # A finished job cannot be cancelled.
    assert client.delete(f"/jobs/{job_id}").status_code == 409


def test_unknown_job_is_404(client) -> None:
    assert client.get("/jobs/nope").status_code == 404
    assert client.delete("/jobs/nope").status_code == 404
    assert client.post("/jobs/nope/orbital-grid", json={"index": 0}).status_code == 404


@pytest.mark.parametrize(
    ("change", "fragment"),
    [
        (lambda r: r["molecule"]["atoms"][0].update(symbol="Xx"), "unknown element symbol"),
        (lambda r: r["molecule"]["atoms"][0].update(symbol="h"), "unknown element symbol"),
        (lambda r: r["molecule"].update(atoms=[]), "at least 1"),
        (lambda r: r["molecule"].update(atoms=[{"symbol": "He", "position": [3 * i, 0, 0]} for i in range(MAX_ATOMS + 1)]), "at most 200"),
        (lambda r: r["molecule"].update(multiplicity=0), "greater than or equal to 1"),
        (lambda r: r["molecule"].update(multiplicity=2), "impossible with 2 electrons"),
        (lambda r: r["molecule"].update(charge=3), "negative number of electrons"),
        (lambda r: r["molecule"]["atoms"][0].update(position=[0, 0]), "position"),
        (lambda r: r["molecule"]["atoms"][0].update(position=[1e9, 0, 0]), "within"),
        (lambda r: r.update(kind="atom"), "exactly one atom"),
        (lambda r: r.update(kind="ion"), "kind"),
        (lambda r: r.update(time_limit_s=0), "time_limit_s"),
        (lambda r: r.update(atom_multiplicities={"Q": 2}), "unknown element symbol"),
        (lambda r: r.update(atom_multiplicities={"H": 0}), "greater than or equal to 1"),
        (lambda r: r.update(tasks={"ledger": True}), "atom_multiplicities for H"),
        (lambda r: r.update(unexpected=1), "Extra inputs"),
        (lambda r: r.update(method="ccsd(t)/cbs"), "unknown method"),
        (lambda r: r.update(saddle={"start": "sideways"}), "saddle"),
        (lambda r: r.update(saddle={"start": "mode", "mode": -1}), "greater than or equal to 0"),
        (lambda r: r.update(saddle={"start": "guess"}, molecule={"atoms": [{"symbol": "He", "position": [0, 0, 0]}]}), "at least two atoms"),
    ],
)
def test_invalid_requests_are_422(client, change, fragment) -> None:
    request = h2()
    change(request)
    response = client.post("/jobs", json=request)
    assert response.status_code == 422, response.text
    assert fragment in response.text


def test_valid_variants_are_accepted(client) -> None:
    single_atom = h2(kind="atom")
    single_atom["molecule"] = {"atoms": [{"symbol": "O", "position": [0, 0, 0]}], "multiplicity": 3}
    assert client.post("/jobs", json=single_atom).status_code == 202
    ledger = h2(tasks={"optimize": True, "frequencies": True, "ledger": True}, atom_multiplicities={"H": 2})
    assert client.post("/jobs", json=ledger).status_code == 202
    cation = h2()
    cation["molecule"].update(charge=1, multiplicity=2)
    assert client.post("/jobs", json=cation).status_code == 202


def test_cancel_running_job() -> None:
    with make_client("sleepy") as client:
        request = h2()
        request_id = client.post("/jobs", json=request).json()["id"]
        response = client.delete(f"/jobs/{request_id}")
        assert response.status_code == 200
        assert response.json()["state"] == "cancelled"
        assert response.json()["result"]["status"] == "cancelled"
        assert client.delete(f"/jobs/{request_id}").status_code == 409
        # The web app reads the method block of every result, including cancelled ones.
        result = client.get(f"/jobs/{request_id}").json()["result"]
        assert result["method"]["id"] == "hf/def2-svp"
        assert result["method"]["label"] == "Hartree-Fock / def2-SVP"
        assert result["method"]["tier"] == "B"
        assert result["method"]["citations"]
        assert result["program"]["quantumblocks_compute"] == __version__


def test_time_limit_from_the_request() -> None:
    with make_client("sleepy") as client:
        job_id = client.post("/jobs", json=h2(time_limit_s=0.5)).json()["id"]
        body = wait_done(client, job_id)
        assert body["state"] == "timeout"
        assert body["result"]["status"] == "timeout"
        assert body["result"]["method"]["id"] == "hf/def2-svp"


def test_orbital_grid(client) -> None:
    job_id = client.post("/jobs", json=h2()).json()["id"]
    wait_done(client, job_id)
    response = client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 1, "spin": "alpha", "size": 10})
    assert response.status_code == 200
    body = response.json()
    assert body["size"] == 10
    assert len(base64.b64decode(body["values"])) == 4 * 10**3
    assert client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 0, "size": 72}).status_code == 200
    assert client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 0, "size": 73}).status_code == 422
    assert client.post(f"/jobs/{job_id}/orbital-grid", json={"index": -1}).status_code == 422
    assert client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 0, "spin": "up"}).status_code == 422
    out_of_range = client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 9})
    assert out_of_range.status_code == 422
    assert "out of range" in out_of_range.text


def test_orbital_grid_needs_a_finished_job_with_a_wavefunction() -> None:
    with make_client("sleepy") as client:
        job_id = client.post("/jobs", json=h2()).json()["id"]
        assert client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 0}).status_code == 409
    with make_client("no_wavefunction") as client:
        job_id = client.post("/jobs", json=h2()).json()["id"]
        wait_done(client, job_id)
        response = client.post(f"/jobs/{job_id}/orbital-grid", json={"index": 0})
        assert response.status_code == 409
        assert "no wavefunction" in response.text


@pytest.mark.parametrize("origin", ALLOWED_ORIGINS)
def test_cors_allows_the_local_web_app(client, origin) -> None:
    response = client.get("/health", headers={"Origin": origin})
    assert response.headers["access-control-allow-origin"] == origin
    preflight = client.options(
        "/jobs",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"},
    )
    assert preflight.status_code == 200
    assert "POST" in preflight.headers["access-control-allow-methods"]


@pytest.mark.parametrize("origin", ["http://localhost:3000", "https://localhost:5173", "http://example.com", "null"])
def test_cors_rejects_other_origins(client, origin) -> None:
    response = client.get("/health", headers={"Origin": origin})
    assert "access-control-allow-origin" not in response.headers
    preflight = client.options("/jobs", headers={"Origin": origin, "Access-Control-Request-Method": "POST"})
    assert preflight.status_code == 400


def test_exactly_four_origins() -> None:
    assert ALLOWED_ORIGINS == (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    )


RUNNER_PRESENT = importlib.util.find_spec("quantumblocks_compute.runner") is not None


@pytest.mark.skipif(not RUNNER_PRESENT, reason="quantumblocks_compute.runner is not implemented yet")
def test_end_to_end_h2_hartree_fock() -> None:
    """A real PySCF job through the API with the default worker, catalog and orbital grid."""
    manager = JobManager(max_concurrent=1)
    with TestClient(create_app(manager)) as client:
        job_id = client.post("/jobs", json=h2(time_limit_s=300)).json()["id"]
        body = wait_done(client, job_id, timeout_s=300)
        assert body["state"] == "done", body
        result = body["result"]
        assert result["schema"] == "quantumblocks/compute-result/1"
        assert result["status"] == "ok", result["messages"]
        assert result["method"]["id"] == "hf/def2-svp"
        assert result["scf"]["converged"] is True
        # RHF/def2-SVP for H2 at 0.74 Å is about -1.128 hartree; the check is loose on purpose
        # (method accuracy is tested in test_reference.py, this test checks the plumbing).
        assert -1.20 < result["scf"]["energy_hartree"] < -1.05
        homo = result["orbitals"]["homo"]
        grid = client.post(f"/jobs/{job_id}/orbital-grid", json={"index": homo["index"], "spin": homo["spin"], "size": 32})
        assert grid.status_code == 200, grid.text
        grid_body = grid.json()
        assert grid_body["size"] == 32
        assert len(base64.b64decode(grid_body["values"])) == 4 * 32**3
        assert grid_body["integral"] == pytest.approx(1.0, abs=0.1)  # coarse 32-point grid
