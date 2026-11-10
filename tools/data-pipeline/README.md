# Data pipeline

Builds the element dataset and the 0 K thermochemistry in `data/` from pinned source files. It uses the Python standard library only (`sqlite3` reads the mendeleev database); pytest is needed for the tests.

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
| `nasa_glenn_thermo.inp` | NASA Glenn database (`data/thermo.inp` of NASA CEA v3.3.4) | Enthalpies of formation and H298−H0 → atomization energies, average bond energies, electron affinities (`data/thermochemistry.json`) |
| `nasa_cea_LICENSE.txt`, `nasa_cea_NOTICE.txt` | NASA CEA | Apache-2.0 license and NOTICE; must stay with `nasa_glenn_thermo.inp` |
| `mendeleev_elements.db` | mendeleev v1.3.0 (SQLite) | Pyykkö covalent radii only (three columns; nothing else is read) |
| `mendeleev_LICENSE.txt` | mendeleev | MIT license of the database |

`sources/.gitattributes` keeps Git from converting line endings in the CRLF and binary source files; a converted file would fail its sha256 check.

To update a source:
1. Run `fetch` to see which upstream files changed.
2. Download the new file into `sources/`.
3. Update its sha256 and date in `sources.json`.
4. Run `build` and review the diff in `data/`.
5. Record the change in the pull request.

## Thermochemistry

`nasa_glenn.py` parses the fixed-column 9-coefficient format; `thermochemistry.py` derives the 0 K values:

- Records from the TRC (`n`) and Barin (`bar`) compilations are excluded; the list is written to `data/manifest.json`.
- Atomization energies use DfH(298.15 K) − [H298−H0] of the gas atoms and of the molecule (the reference-state terms cancel). Ions use the thermal-electron convention: nu_E · [H298−H0](e⁻) is added explicitly.
- `MOLECULES` is the declarative list of reference molecules. Each contributes exactly one new bond type; its other bonds must already be derived. Molecules that are missing or excluded are written to `skipped` in `data/thermochemistry.json`.
- The tests reproduce the NIST ionization energies of Na and K (0.2 kJ/mol), the Andersen et al. (1999) electron affinities of H, O, F and Cl (0.01 eV), and D0(H2).

## Conventions

Status labels, spin assignment, layout, valence counting and half-life conversion are described in [ADR 0004](../../docs/decisions/0004-element-data-conventions.md) and in `data/manifest.json`.
