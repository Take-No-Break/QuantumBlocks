"""Command line: ``python -m quantumblocks_compute serve|run`` (ADR 0007, "CLI").

serve [--host 127.0.0.1] [--port 8765] [--allow-remote]
    Start the HTTP API. Only loopback hosts are accepted unless --allow-remote is given:
    the service has no authentication.

run request.json [--quiet]
    Run one JobRequest in a worker process without the server and print the ComputeResult
    as JSON on stdout (progress goes to stderr). Exit code 0 when a result was computed
    (any status other than failed / timeout / cancelled), 1 otherwise, 2 for invalid input.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import sys
from pathlib import Path

from pydantic import ValidationError

from quantumblocks_compute import __version__
from quantumblocks_compute.api import DEFAULT_HOST, DEFAULT_PORT
from quantumblocks_compute.jobs import DEFAULT_TARGET

FAILED_STATUSES = frozenset({"failed", "timeout", "cancelled"})


def is_loopback(host: str) -> bool:
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m quantumblocks_compute", description="QuantumBlocks compute service")
    parser.add_argument("--version", action="version", version=f"quantumblocks-compute {__version__}")
    commands = parser.add_subparsers(dest="command", required=True)

    serve = commands.add_parser("serve", help="start the local HTTP API")
    serve.add_argument("--host", default=DEFAULT_HOST, help=f"bind address (default {DEFAULT_HOST})")
    serve.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"port (default {DEFAULT_PORT})")
    serve.add_argument(
        "--allow-remote",
        action="store_true",
        help="allow a non-loopback bind address (the service has no authentication)",
    )

    run = commands.add_parser("run", help="run one JobRequest and print the ComputeResult")
    run.add_argument("request", type=Path, help="JobRequest JSON file")
    run.add_argument("--quiet", action="store_true", help="do not print progress events on stderr")
    return parser


def _serve(args: argparse.Namespace) -> int:
    if not is_loopback(args.host):
        if not args.allow_remote:
            print(
                f"error: refusing to bind to {args.host}: the compute service has no authentication. "
                "Use a loopback address, or pass --allow-remote if you really mean it.",
                file=sys.stderr,
            )
            return 2
        print(
            f"warning: binding to non-loopback address {args.host}; anyone who can reach this port "
            "can submit jobs.",
            file=sys.stderr,
        )
    if not 0 < args.port < 65536:
        print(f"error: invalid port {args.port}", file=sys.stderr)
        return 2

    from quantumblocks_compute.environment import set_thread_environment

    set_thread_environment()  # orbital grids are evaluated in the server process
    import uvicorn

    from quantumblocks_compute.api import create_app

    uvicorn.run(create_app(), host=args.host, port=args.port)
    return 0


def _run(args: argparse.Namespace, target: str, catalog) -> int:
    from quantumblocks_compute.api import default_catalog, validate_request
    from quantumblocks_compute.jobs import JobManager

    try:
        payload = json.loads(args.request.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        print(f"error: cannot read {args.request}: {error}", file=sys.stderr)
        return 2
    try:
        method_ids = {entry["id"] for entry in (catalog or default_catalog)()}
        request = validate_request(payload, method_ids)
    except (ValidationError, ValueError) as error:
        print(f"error: invalid request: {error}", file=sys.stderr)
        return 2

    manager = JobManager(target, max_concurrent=1)
    try:
        job_id = manager.submit(request.model_dump(mode="json"), time_limit_s=request.time_limit_s)
        seen = 0
        while True:
            status = manager.wait(job_id, timeout_s=0.5)
            total = status["dropped_events"] + len(status["events"])
            if not args.quiet and total > seen:
                for event in status["events"][-(total - seen):]:
                    print(json.dumps(event), file=sys.stderr)
            seen = total
            if status["state"] not in ("queued", "running"):
                break
    except KeyboardInterrupt:
        manager.cancel(job_id)
        status = manager.status(job_id)
    finally:
        manager.shutdown()

    result = status["result"] or {}
    print(json.dumps(result, indent=1, ensure_ascii=False))
    if status["error"] and not args.quiet:
        print(status["error"], file=sys.stderr)
    return 1 if result.get("status") in FAILED_STATUSES or not result else 0


def main(argv: list[str] | None = None, *, target: str = DEFAULT_TARGET, catalog=None) -> int:
    """CLI entry point. ``target`` and ``catalog`` are injectable for tests."""
    args = _parser().parse_args(argv)
    if args.command == "serve":
        return _serve(args)
    return _run(args, target, catalog)


if __name__ == "__main__":
    sys.exit(main())
