# ADR 0009: Phase 6 scope, order and gates

| | |
|---|---|
| Status | Accepted (owner instruction "continue the next work", 2026-11-17) |
| Date | 2026-11-17 |
| Spec | SPEC §10, Phase 6 ("Defined at the start of the phase") |

## Context

SPEC §10 lists four Phase 6 deliverables and leaves the acceptance criteria open until the phase starts: barrier search with an Eyring lifetime class, Tier C relativistic calculations, an English UI, and collaborator onboarding. They do not depend on each other and differ a lot in size and risk, so one pull request for all four would be hard to review.

## Decision

Phase 6 is split into four sub-phases. Each has its own branch, pull request and gate (tests pass, independent review, owner merge), in this order:

| Sub-phase | Deliverable | Done when |
|---|---|---|
| **6a English UI and Credits** | Language switch in the toolbar (日本語 / English), remembered per browser; element names, `<html lang>` and all UI text follow the language. A Credits screen generated from `docs/THIRD_PARTY.md` (SPEC §12). | Every UI string exists in `ja` and `en` (test); every table row of the register appears in the Credits data (test); both languages checked in the browser; CI passes. |
| **6b Lifetime class** | Transition-state (barrier) search in the compute service; Eyring rate and half-life shown as an order-of-magnitude class with the uncertainty warning of SPEC §4.6. | The search method and its license are recorded in an ADR before use; barriers of reference reactions (for example NH₃ inversion, HCN ⇌ HNC) fall within a stated tolerance of cited reference values; the lifetime class and warning appear in the stability report, the export JSON and the MCP `compute` result. |
| **6c Tier C relativistic** | Scalar-relativistic X2C (spin-free X2C-1e in PySCF) with all-electron relativistic basis sets for heavy elements. | Basis-set terms and citations are in the register; first ionization energies of selected heavy atoms (for example Au, Hg, Pb) are within a stated tolerance of NIST ASD; superheavy results stay labelled `predicted`; every result carries the tier label C. |
| **6d Collaborator onboarding** | `CONTRIBUTING.md`, setup steps for web and compute on Windows and Linux, and the collaborator invitation. | A new contributor can set up both parts and run all tests from the written steps alone. **Needs the owner:** T-san's GitHub account and role (SPEC §14 #5). *Update 2026-11-17:* T-san is the owner's workspace application (Claude, Codex / GPT and GitHub CLIs in one place), not a person; role **write**. With the owner's own GitHub account no invitation is needed. CONTRIBUTING.md was verified from a fresh clone (PR #10), so 6d is complete unless the workspace uses a separate account. |

6a goes first: it is small, it is visible to every user, and it completes the localization requirement of SPEC §4.9 and the Credits requirement of SPEC §12. 6b and 6c each start with a research step (method, library and license), which is recorded in its own ADR before any code is written.

### 6a details

- **Language choice.** `ja` stays the default (SPEC §4.9). The choice is stored in `localStorage` under `quantumblocks.language`; if storage is unavailable, the app still works and starts in Japanese. `<html lang>` follows the language so that screen readers and fonts use the right language.
- **Element names.** The primary name follows the UI language; the other language is shown beside it where there is space (info panel, periodic-table hover card).
- **Scientific content.** Symbols, units, method labels and messages that come from the compute service stay in English and keep `lang="en"` (SPEC §4.9).
- **Credits.** `docs/THIRD_PARTY.md` is the single source. The web build imports it as text and parses its tables, so the screen cannot drift from the register. The screen shows every table under its section heading, in English (`lang="en"`), with only the screen's own headings translated. Markdown emphasis, code marks and links are reduced to plain text; URLs stay visible as text.

## Consequences

- Each sub-phase can be reviewed and merged on its own; Phase 6 is complete when all four have passed their gates.
- 6d cannot finish without the owner; the other three do not wait for it.
- The GPT review of Phase 6 was approved in round 3 on 2026-11-18 (`docs/reviews/gpt-reviews-2026-11-18.md`).
