# Data pipeline

Builds the element dataset in `data/` from pinned source files. It uses the Python standard library only; pytest is needed for the tests.

```
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[dev]"      # Linux/macOS: .venv/bin/python
.venv/Scripts/python -m quantumblocks_data build     # write data/
.venv/Scripts/python -m quantumblocks_data check     # fail if data/ differs from the sources (CI)
.venv/Scripts/python -m quantumblocks_data fetch     # compare stored sources with upstream (network)
.venv/Scripts/python -m pytest
```

## Sources

`sources/sources.json` lists every file with its URL, retrieval date and sha256. Terms and citations are in [docs/THIRD_PARTY.md](../../docs/THIRD_PARTY.md) §5.

| File | Dataset | Used for |
|---|---|---|
| `nist_asd_ionization_energies.csv` | NIST ASD 5.12 | Ground states (Z = 1–108), ionization energies of all ion stages |
| `nubase_4.mas20.txt` | NUBASE2020 | Nuclides, half-lives, decay modes, spin/parity, isomers, abundances |
| `mass_1.mas20.txt` | AME2020 | Atomic masses |
| `ciaaw_*_atomic_weights.html` | CIAAW | Standard and abridged atomic weights, IUPAC names |
| `element_names_ja.tsv` | maintainers | Japanese names (not yet checked against the Chemical Society of Japan list) |

To update a source:
1. Run `fetch` to see which upstream files changed.
2. Download the new file into `sources/`.
3. Update its sha256 and date in `sources.json`.
4. Run `build` and review the diff in `data/`.
5. Record the change in the pull request.

## Conventions

Status labels, spin assignment, layout, valence counting and half-life conversion are described in [ADR 0004](../../docs/decisions/0004-element-data-conventions.md) and in `data/manifest.json`.
