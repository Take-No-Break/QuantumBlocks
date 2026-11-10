"""Command line: serve (loopback only unless --allow-remote) and run (ADR 0007, "CLI")."""

from __future__ import annotations

import json

import pytest
import uvicorn

from quantumblocks_compute import environment
from quantumblocks_compute.__main__ import is_loopback, main

FAKE_CATALOG = [{"id": "hf/def2-svp", "available": True}]

H2 = {
    "kind": "molecule",
    "molecule": {"atoms": [{"symbol": "H", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, 0.74]}]},
    "method": "hf/def2-svp",
}


@pytest.fixture
def served(monkeypatch):
    calls: list[dict] = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **kwargs: calls.append({"app": app, **kwargs}))
    monkeypatch.setattr(environment, "set_thread_environment", lambda threads=None: 1)  # keep os.environ intact
    # create_app() builds a real JobManager; nothing is submitted, so no worker starts.
    return calls


def test_serve_defaults_to_loopback_8765(served) -> None:
    assert main(["serve"]) == 0
    assert served[0]["host"] == "127.0.0.1"
    assert served[0]["port"] == 8765


def test_serve_custom_loopback_port(served) -> None:
    assert main(["serve", "--host", "::1", "--port", "9000"]) == 0
    assert (served[0]["host"], served[0]["port"]) == ("::1", 9000)


@pytest.mark.parametrize("host", ["0.0.0.0", "192.168.1.10", "::", "example.com"])
def test_serve_refuses_remote_hosts(served, capsys, host) -> None:
    assert main(["serve", "--host", host]) == 2
    assert served == []
    assert "refusing to bind" in capsys.readouterr().err


def test_serve_remote_needs_explicit_flag_and_warns(served, capsys) -> None:
    assert main(["serve", "--host", "0.0.0.0", "--allow-remote"]) == 0
    assert served[0]["host"] == "0.0.0.0"
    assert "warning" in capsys.readouterr().err


def test_serve_rejects_invalid_port(served) -> None:
    assert main(["serve", "--port", "70000"]) == 2
    assert served == []


@pytest.mark.parametrize(("host", "loopback"), [("127.0.0.1", True), ("127.5.0.1", True), ("localhost", True), ("::1", True), ("[::1]", True), ("0.0.0.0", False), ("10.0.0.1", False)])
def test_is_loopback(host, loopback) -> None:
    assert is_loopback(host) is loopback


def test_run_prints_the_compute_result(tmp_path, capsys) -> None:
    path = tmp_path / "request.json"
    path.write_text(json.dumps(H2), encoding="utf-8")
    assert main(["run", str(path)], target="fake_workers:quick", catalog=lambda: FAKE_CATALOG) == 0
    captured = capsys.readouterr()
    result = json.loads(captured.out)
    assert result["schema"] == "quantumblocks/compute-result/1"
    assert result["status"] == "ok"
    assert result["input"]["method"] == "hf/def2-svp"
    progress = [json.loads(line) for line in captured.err.splitlines()]
    assert [event["stage"] for event in progress] == ["started", "scf", "scf"]


def test_run_quiet_and_failure_exit_code(tmp_path, capsys) -> None:
    path = tmp_path / "request.json"
    path.write_text(json.dumps(H2), encoding="utf-8")
    assert main(["run", str(path), "--quiet"], target="fake_workers:boom", catalog=lambda: FAKE_CATALOG) == 1
    captured = capsys.readouterr()
    assert json.loads(captured.out)["status"] == "failed"
    assert captured.err == ""


def test_run_time_limit(tmp_path, capsys) -> None:
    path = tmp_path / "request.json"
    path.write_text(json.dumps({**H2, "time_limit_s": 0.5}), encoding="utf-8")
    assert main(["run", str(path), "--quiet"], target="fake_workers:sleepy", catalog=lambda: FAKE_CATALOG) == 1
    assert json.loads(capsys.readouterr().out)["status"] == "timeout"


@pytest.mark.parametrize(
    ("content", "message"),
    [
        ("{not json", "cannot read"),
        (json.dumps({**H2, "method": "nope"}), "unknown method"),
        (json.dumps({**H2, "molecule": {"atoms": []}}), "invalid request"),
    ],
)
def test_run_rejects_bad_input(tmp_path, capsys, content, message) -> None:
    path = tmp_path / "request.json"
    path.write_text(content, encoding="utf-8")
    assert main(["run", str(path)], target="fake_workers:quick", catalog=lambda: FAKE_CATALOG) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert message in captured.err


def test_run_missing_file(tmp_path, capsys) -> None:
    assert main(["run", str(tmp_path / "absent.json")], catalog=lambda: FAKE_CATALOG) == 2
    assert "cannot read" in capsys.readouterr().err
