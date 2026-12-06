# Continuous integration

Policy lives here. Mechanics live in code: read `.github/workflows/ci.yml` and
`scripts/ci_plan.py` for triggers, jobs, timeouts, caches and shard layout.

| Scope | Triggers | Platforms | Checks |
| --- | --- | --- | --- |
| Fast feedback | development-branch pushes; dispatch `mode=fast` | Linux x64 | What the diff can reach |
| Full gate | `main`, tags; dispatch `mode=full` | all four | Everything |

## Policy

- The selector fails closed. Unknown paths and empty diffs select the full
  matrix. A change to `.github/**`, `scripts/ci_*.py` or `tests/ci_*_test.py`
  also forces the full matrix, even from a development branch.
- Never narrow the `main` or tag gate. A Rust change listed beside
  documentation files must still select the Rust job
  (`tests/ci_plan_test.py` covers this).
- Pull requests and the merge queue are disabled: this repository accepts no
  contributions. The full matrix runs after a push to `main`, never before it.
  Do not claim the full gate blocks a direct push.
- The `gate` job is informational. It is not a branch-protection check.
- Every `main` push gets its own uncancelled run. Tags are never cancelled.
- The local pre-push hook is the only check before a push. `--no-verify`
  bypasses it. Run `scripts/install-hooks.sh` once per clone.
- A job that exceeds its timeout fails. Fix the cause; do not raise a budget to
  hide a retry or a slow test.
- The checkout is full-history on purpose: lifecycle fixtures archive frozen
  historical tags.
- CI is read-only for repository contents and releases. It never tags or
  publishes.
- If the policy changes, add `pull_request` and `merge_group` triggers back and
  require the `gate` check in the repository ruleset.

## Where each fact lives

| Fact | Owner |
| --- | --- |
| Triggers, jobs, timeouts, cache keys, toolchain pin | `.github/workflows/ci.yml` |
| Changed-path classification and force-full rules | `scripts/ci_plan.py`, `tests/ci_plan_test.py` |
| Test sharding and balance | `scripts/ci_shards.py`, `tests/ci_shard_test.py` |
| Parity split and skipped cases | `scripts/ci_parity.py`, `rust-backend/tests/parity_test.py` |
| Production and fixture asset builds | `scripts/ci_build_assets.sh` |
| Pre-push hook | `scripts/install-hooks.sh`, `scripts/doc-lint.py --pre-push-refs` |
| Local equivalents of CI stages | `python3 scripts/verify.py --release --list` |
| Release assets and tag-run artifacts | [RELEASING.md](../RELEASING.md) |

## Runners

The repository is public, so GitHub-hosted standard runners are free. Full-mode
macOS jobs can wait for runner capacity; that is GitHub capacity, not queue
configuration. Blacksmith was not adopted: it cannot host `macos-15-intel`, and
Linux-only savings add a bill for no gate-time benefit.
