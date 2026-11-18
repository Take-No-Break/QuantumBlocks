# GPT reviews and the GPT acceptance test (2026-11-18)

GPT was unavailable when Phases 0–6 were merged (SPEC §13). Once the owner's Codex CLI (ChatGPT
sign-in) was available, every phase was reviewed through the `gpt-review` workflow: an isolated copy
of the reviewed commit, without network access, and Claude verifying each finding before fixing it.
The transcripts are kept outside the repository in `Documents/AI-Reviews/QuantumBlocks/`.

Fixes were made on the current code (PR #13). For the follow-up rounds of the earlier phases, the
same fix commit was also applied to the reviewed snapshot.

| Review | Rounds | Verdict | Findings (all reproduced, then fixed with regression tests) |
|---|---|---|---|
| Phases 0–2 | 2 | APPROVED | The SPDX license gate passed `(MIT OR Apache-2.0) AND GPL-3.0-only`. After a failed element load, the previous element stayed on screen. Suggestion adopted: `MIT WITH AND` is rejected. |
| Phase 3 | 2 | APPROVED | The ledger used the wrong ionization stage when stages were missing (real in the data: Mt, Ds, Rf–Hs). |
| Phase 4 | 2 | APPROVED | "Not computed" stability values were shown as negative results. Orbital surfaces were offered without a wavefunction (xTB). |
| Phase 5 | 3 | APPROVED | A job attached to a molecule with another charge or multiplicity. MathJSON Sum and Product could loop forever on bounds ≥ 2⁵³. A cancelled export still wrote files, including during a name-collision retry. Binomial differed between TypeScript and Python. |
| Phase 6 | 3 | APPROVED | A higher-order saddle was accepted as converged. A huge barrier gave an infinite half-life (error), and decade 308 overflowed. Suggestion adopted: the barrier job tells a return to the same minimum apart from mirror-image minima. |

Not adopted, recorded here:
- (Phases 0–2, Phase 4) Component-level UI tests for the failed-load retry, for the static MO levels and for the neutral "not computed" display. The project has no UI test tool yet; adding one needs a register entry.

## GPT half of the Phase 5 acceptance test (SPEC §10)

- **Setup.** Fresh bundles were exported with the CLI on 2026-11-18:
  - `O`;
  - `H2O`, with a B3LYP/def2-SVP job (optimize, frequencies, ledger).
- **Conditions.** GPT (Codex CLI, `codex exec`, workspace-write sandbox, no network) was given only the two bundle folders and `questions.json` with the expected answers removed.
- **Result.** Graded with `tests/ai-acceptance/grade.py`: **12/12 correct**.

Together with the earlier Claude runs (12/12 three times), the Phase 5 acceptance criterion "Claude and GPT, given only an exported bundle, answer the fixed question set correctly" is met.
