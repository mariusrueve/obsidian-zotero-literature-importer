# Zotero Literature Importer

The active task lives in [docs/STATE.md](docs/STATE.md). [docs/SPEC.md](docs/SPEC.md) owns product behavior, [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) owns the verification criteria, and [docs/DECISIONS.md](docs/DECISIONS.md) holds durable decisions with non-obvious rationale.

## Boot

1. Read `docs/STATE.md`. Run `git status --short --branch` and `git log -n 10 --stat`. Inspect relevant `git diff`, `git diff --cached`, and untracked files if needed. If HEAD is unborn, use the index and working tree. If Git has not been initialized, report that and use the working tree for boot.
2. Reconcile state with the actual tree. If the last session ended abruptly, reconstruct the gap from Git and any check output available. A commit or a file proves what exists, while a test result requires evidence of the run. Respect user edits.
3. List the filenames in `docs/`. Read only the files needed for the immediate step. Open task-specific vault notes only when the user has identified them and they are needed.
4. Reply in fewer than 10 lines with the objective, the exact 30-second starter action, any discrepancy or material unknown, and any missing input. Boot is read-only. Wait for the user to start implementation.

## Working scope

Use the current objective and the relevant acceptance checks. If the user introduces a genuine tangent, ask “pivot or park?” before acting. An agreed pivot replaces the objective. Parked items get one line each under Parking Lot, up to three. Resolve routine in-scope choices directly. Use a scratch vault for write tests. Keep real papers, private library responses, and vault data out of the repo.

## Handoff

1. Inspect Git again and overwrite `docs/STATE.md`. Keep the whole file at 45 lines or fewer, including blanks and headings. Record the branch, short HEAD (or `unborn` / `no Git`), and date.
2. Drop completed tasks and superseded details. Under Verified Working, name the check and result. Put assumptions, unrun checks, and exact failures under Open / Broken / Unverified. Record only constraints that affect the current objective.
3. Put an exact command, file, or line first under Immediate Next Step, something the next session can start in 30 seconds. When the objective is finished and no next task is agreed, clear it and record that the next objective is pending. Keep at most three one-line parking items.
4. Surface durable decision candidates in the handoff reply. Add accepted decisions to `docs/DECISIONS.md` as two-line entries. Keep session history in Git. Use a fresh session at the next task boundary.
