"""Command line: python -m quantumblocks_data {build,check,fetch}."""

from __future__ import annotations

import argparse
import hashlib
import sys
import urllib.request
from pathlib import Path

from . import __version__
from .build import load_lock, render

PIPELINE_DIR = Path(__file__).resolve().parents[2]
SOURCES_DIR = PIPELINE_DIR / "sources"
DATA_DIR = PIPELINE_DIR.parents[1] / "data"


def build(data_dir: Path) -> int:
    files = render(SOURCES_DIR)
    for old in (data_dir / "elements").glob("*.json"):
        if f"elements/{old.name}" not in files:
            old.unlink()
    for name, content in files.items():
        path = data_dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode("utf-8"))
    print(f"wrote {len(files)} files to {data_dir}")
    return 0


def check(data_dir: Path) -> int:
    """Fail if data/ differs from what the pinned sources produce (data must not be hand-edited)."""
    files = render(SOURCES_DIR)
    problems = []
    for name, content in files.items():
        path = data_dir / name
        if not path.exists():
            problems.append(f"missing: {name}")
        elif path.read_bytes() != content.encode("utf-8"):
            problems.append(f"differs: {name}")
    extra = {f"elements/{p.name}" for p in (data_dir / "elements").glob("*.json")} - set(files)
    problems += [f"unexpected: {name}" for name in sorted(extra)]
    for line in problems:
        print(line)
    if problems:
        print("data/ is out of date: run `python -m quantumblocks_data build`")
        return 1
    print(f"data/ matches the pinned sources ({len(files)} files)")
    return 0


def fetch() -> int:
    """Download every pinned URL and report whether the upstream file still matches the lock."""
    changed = 0
    for entry in load_lock(SOURCES_DIR):
        if not entry["url"]:
            continue
        request = urllib.request.Request(entry["url"], headers={"User-Agent": f"quantumblocks-data/{__version__}"})
        with urllib.request.urlopen(request, timeout=60) as response:
            digest = hashlib.sha256(response.read()).hexdigest()
        same = digest == entry["sha256_actual"]
        changed += not same
        print(f"{'unchanged' if same else 'CHANGED  '} {entry['id']} {digest}")
    return 1 if changed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="quantumblocks_data")
    parser.add_argument("command", choices=["build", "check", "fetch"])
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    args = parser.parse_args(argv)
    if args.command == "build":
        return build(args.data_dir)
    if args.command == "check":
        return check(args.data_dir)
    return fetch()


if __name__ == "__main__":
    sys.exit(main())
