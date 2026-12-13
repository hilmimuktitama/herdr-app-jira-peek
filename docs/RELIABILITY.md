# Reliability development

Treat intermittent pin failures, stale controls and unexplained blank readers as
bugs. Prioritize reproductions and recovery over new features. This guide maps
primary references to this project's actual runtime; it is not a claim that all
reported failures have been resolved.

## The stack and its contracts

Jira Peek runs JavaScript in Herdr's native GPUI shell, using `gpui-kit` and
`gpui-base`, with shell/Python/jq helpers and read-only Jira transports. Node is
the test runner, not the application runtime.

- [Herdr's mod guide](https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md)
  and [mod development instructions](https://github.com/herdrdev/herdr-app/blob/master/docs/mods.md)
  are the host references. Use the installed `AGENTS.md`, `herdr.d.ts` and
  `gpui-kit.d.ts` for the specific binary being tested. Online master can differ.
  The checker renders once; deferred rendering and repeated interaction need a
  running window. Inspect reported errors even when the previous screen survives.
- [GPUI Kit rendering](https://gpui-kit.com/docs/render/) explains the separation
  between persistent view state and each frame's element description. Keep
  network work, entity construction and action execution outside render/layout.
- [GPUI Kit entities](https://gpui-kit.com/docs/entity/) explains retained
  identity and ownership. Keep native child lifetimes bounded, invalidate the
  child that reads changed state, and recreate released handles outside layout.
- [GPUI Kit contexts](https://gpui-kit.com/docs/context/) explains notification
  and asynchronous access. Use the callback's context; do not retain an event
  context across an await. Rust examples explain the concepts; use Herdr's
  generated JavaScript signatures for implementation.
- [Atlassian's rate-limit implementation guide](https://developer.atlassian.com/cloud/jira/platform/build-an-app-that-respects-rate-limits/)
  specifies response-header-aware pacing, scoped cooldowns, and retry behavior.
  Capture `Retry-After` and respect it before retrying eligible read requests.
  Bound attempts and add jitter to fallback backoff. A fixed delay alone cannot
  represent a server-requested cooldown.

References checked 2026-11-19. Required host remains **herdr-app >= 0.1.10**;
herdr-core has an independent version and must provide `hc`. The installed
**0.1.16** declarations add the native checker flag, window activity,
cancellable folder watches and an `exec` timeout option. Peek feature-detects
them and keeps the previous path when they are absent; this does not change the
installation floor. Keyboard pane entry needs **0.1.12 or newer**.
The focused `--keyboard-entry` fixture verifies `pane.go` entry and a real
PID-targeted Escape on the isolated host; see
[the native keyboard check](screenshots/README.md#native-keyboard-entry-and-escape).
A blocked Escape is never a full pass.
Reader page keys are not claimed yet: the reader forwards Page Up/Down/Home/End/
Space to the host scroll container, but the stock host exposes no viewport
scroll API to mods. Before a release, run the isolated fictional long-description
check: load a three-screen description, focus the reader, take a screenshot,
post `PageDown` to the process, take a second screenshot, and require visible
content movement with no native error. Until it passes, the wheel and
Cmd/Ctrl+Enter → Jira path are the documented keyboard-only boundary.
Fixture layouts, font cases and fictional content are intentional differences
from a user's personal layout.

## Diff-triggered reliability checks

Read only the rows whose trigger matches the proposed diff. The
[feature dictionary](FEATURE-DICTIONARY.md#change-preservation-workflow) still
supplies coupled contracts and preservation rules; this table exists so past
failures are re-checked without rereading every finding.

```sh
python3 scripts/verify-plan.py --diff origin/main...HEAD   # matching rows
python3 scripts/verify-plan.py --check                     # table and case links
```

Trigger cells contain backticked file globs and `~symbol` tokens. A row matches
when one path matches the changed files and, if it has symbols, one symbol
appears in an added or removed line of a matching file. If more than half the
rows match, treat the change as cross-cutting and read all of them. A row
records what to verify, not proof that the current code does it.

| ID | Risk | Trigger (diff) | Verify | Evidence |
| --- | --- | --- | --- | --- |
| RC-01 | Row-action delivery | `mods/jira-peek/main.js` `~rowActions` `~drainRowActions` | Each queued action executes once, keeps the Pin/Unpin value painted at click time, and validates its original target; idle wakes never redraw or fetch. | HC-01, HC-02, HC-06, HC-07, HC-08, HC-09 |
| RC-02 | Action leases | `mods/jira-peek/main.js` `~auxiliary` `~lease` | Entering or leaving Options, Help, Fields, Connection or another source retires earlier selected and row-action leases; rejection feedback cannot revive them. | HC-02 |
| RC-03 | Painted identity and layout | `mods/jira-peek/main.js` `~selectedRow` `~render` `~jira-compact-results` `~jira-follow-state` `~jira-workspace-sources` `~jira-header-fields` `~jira-details-fields` `~jira-header-menu` `~jira-peek-toast` `~comment-` `~linked-row-` | After selection, Clear list, lookup, hide/reopen and pin moves, painted key, title, status and Copy/Open/Pin targets name the same issue and never borrow another body. Keep the frameless Stack list, quiet Follow readout, flush disclosures, dense linked rows, 32px source targets and unit-relative presentation thresholds. | HC-03, view tests, native capture and walkthrough steps 3 and 8 |
| RC-04 | Request priority | `mods/jira-peek/main.js` `~backgroundRequest` `~request` | At most two issue/metadata reads, no duplicate same-key request, selected details keep priority, and stale completions release only their own slots. | HC-04, controller tests, reliability scenarios |
| RC-05 | Cache identity | `rust-backend/src/storage.rs` `rust-backend/src/main.rs` `~epoch` `~generation` | Publication revalidates key, field signature and connection epoch under the same lock; an older completion cannot project or publish into a newer epoch or field set. | bridge cache tests |
| RC-06 | Clear-cache scope | `rust-backend/src/clear_cache.rs` `scripts/clear-cache.sh` | Remove only immediate regular cache files of an initialized state directory; refuse traversal, symlinked paths and unresolved roots; advance the epoch even without a cache directory. | `rust-backend/tests/clear_cache_test.py`, bridge tests |
| RC-07 | Rate limits | `rust-backend/src/transport.rs` `scripts/jira-rest.sh` `~retry_after` `~Retry-After` | Bound Retry-After to 1–86400 seconds, fall back to 30 on absent or malformed values, and block only eligible read submissions. Known gap: issue and comment refreshes still use a fixed 30-second cooldown. | transport tests; [current findings](#current-findings-and-remaining-work) |
| RC-08 | Credentials and destinations | `rust-backend/src/setup.rs` `rust-backend/src/credentials.rs` `~token` | Tokens never enter arguments, environment, logs or the repository; managed netrc applies only to its matching host; foreign origins, redirects and URL credentials are rejected before a request. | setup and transport tests, lifecycle acceptance |
| RC-09 | Field-layout concurrency | `mods/jira-peek/model.js` `~updateFieldFile` `~readFieldLayout` | A stale save is rejected, unrelated connections and retired keys survive, and an accepted edit round-trips through the shared file. | field-layout tests, setup-controller tests |
| RC-10 | Search scope | `rust-backend/src/discovery.rs` `~query` `~project in` | Generated JQL is always intersected with configured projects, user text cannot close its quoted literal, and non-allowlisted keys are rejected before dispatch. | discovery tests, Rust bridge tests |
| RC-11 | Lifecycle recovery | `rust-backend/src/management/install.rs` `rust-backend/src/management/update.rs` `~backup` | A validated backup is recorded before the active bundle moves; interruption recovery never selects an edited backup; availability checks stay read-only, except that `update --check` may write the `data/jira-peek/latest-release.json` hint cache; a refused update writes nothing. | lifecycle acceptance, management tests |
| RC-12 | Failed refresh retention | `mods/jira-peek/main.js` `~fetchedAt` `~stale` | A failed refresh keeps the last loaded body, fetch time and pin; Retry clears the error, and unrelated old failures cannot replace current feedback. | HC-05, view tests |
| RC-13 | Config validation | `rust-backend/src/config.rs` `scripts/common.sh` `config.example.sh` | Rust validates the documented keys in `config.example.sh` and reads configurations saved by supported releases; an invalid file fails closed before any request and never reaches logs. | `python3 -B scripts/prepare-lifecycle-fixtures.py --output "$history_dir"` then `PYTHONDONTWRITEBYTECODE=1 python3 rust-backend/tests/lifecycle_acceptance_test.py -v` (steps in [RELEASING.md](../RELEASING.md)); Rust bridge tests |
| RC-14 | Update compatibility of the source tree | `rust-backend/build.rs` `rust-backend/Cargo.toml` `rust-backend/Cargo.lock` `rust-backend/src/main.rs` `rust-backend/src/management/bundle.rs` `rust-backend/src/management/manifest.rs` `rust-backend/src/management/install.rs` `scripts/runtime-bundle.py` `scripts/install-app.py` `scripts/update-app.py` `scripts/app-bridge.sh` `scripts/app-setup.py` `scripts/app-issue.jq` `scripts/app-metadata.jq` `scripts/common.sh` `scripts/connection.sh` `scripts/preferences.sh` `scripts/field-plan.sh` `scripts/fields.jq` `scripts/jira-rest.sh` `scripts/clear-cache.sh` | Installed updaters at `MIN_UPDATE_FROM` (`scripts/release.py`, now 0.13.6) and later build this tree with their own embedded file list and source digest. Keep the source paths frozen in the update snapshot. Retired helpers at these paths are compatibility files and the current Rust installer excludes them from fresh bundles. Do not delete or rename build.rs (keep it empty), Cargo.toml, Cargo.lock, src/main.rs, install-app.py, runtime-bundle.py or any legacy RUNTIME script. The `mods/jira-peek` file set must also equal the list compiled into each such updater (`source.rs` `validate_current`, failure `unsupported_source_inventory`): add or remove no file there, and ship extra runtime files beside generated copies instead. Run an upgrade from a historical release. | `python3 -B tests/update_compat_test.py`; previous release's installed Rust updater stages this tree into a fresh app home (see [RELEASING.md](../RELEASING.md)); `python3 -B scripts/prepare-lifecycle-fixtures.py --output "$history_dir"` then `PYTHONDONTWRITEBYTECODE=1 python3 rust-backend/tests/lifecycle_acceptance_test.py -v` (steps in [RELEASING.md](../RELEASING.md)) |

## Development loop

1. Identify the affected [JP contracts](FEATURE-DICTIONARY.md) and run
   `python3 scripts/verify-plan.py --diff` to select reliability rows. Write the
   expected visible result and action target before changing code.
2. Make the failure deterministic with fictional data: delay the worker or
   transport, reorder responses, retire a native row, switch source, hide/reopen,
   or exclude the selection with a filter. Verify the regression fails first.
3. Fix the narrow owning layer. Keep source/connection generation checks,
   loaded content on transient failure, and explicit pin/unpin intent. Never
   recover by silently clearing user state or blindly replaying actions.
4. Run `python3 scripts/verify.py --fast` while iterating and `--full` before
   handoff (see [AGENTS.md](../AGENTS.md); `--help` lists what each runs).
5. Run the relevant model/controller/view/bridge tests, then the native fixture.
   Check painted content and action targets separately. A correct selected key
   in memory does not prove the retained reader displays it.
6. Record versions, results and remaining gaps outside the published tree.
   Before release, repeat pointer Pin → Unpin → Pin after scroll, selection,
   filtering and hide/reopen, and verify clipboard targets. Follow
   [the native walkthrough](screenshots/README.md#pin-interaction-walkthrough).

`--fast` and `--full` are not CI and not native acceptance. Run
`python3 docs/screenshots/capture.py --app --row-stress --output-dir
/absolute/temporary/qa-directory` on one shell line for the row-stress rig; it
proves scheduler fallback, not native pointer dispatch or a clipboard round-trip.

## Verifier checks

`python3 scripts/mutation-check.py` removes one guard at a time in a disposable
copy and requires a named test to fail; `--rust` adds slower Rust mutations.
The script lists the guards. A survivor is a verifier gap: add the regression
or record why the guard is untested. It is not a CI gate.

## Current findings and remaining work

Deterministic fictional cases live in `tests/reliability/`. A passing mock
row or request check still requires the separate native walkthrough.

**Populated list with no painted rows (JP-008, JP-010).** On herdr-app 0.1.21,
the isolated fixture showed a nonzero count and a readable issue, but every
visible row vanished. The host log reported `this Entity has been released and
can no longer be mounted`. A single retired selected row or action control
could abort the virtual list's entire visible range. The host status error
list could still be empty.

On that specific mount failure, keep the plain issue row visible and let the
next native timer update rebuild the controls. Keep native entity allocation
and notifications out of the layout callback. The regression in `tests/view.test.js` exercises
a cached range before and after the wake. Separately, an empty list now takes
its initial height from the first matching batch. Later arrivals keep the page
stable. See the [native walkthrough](screenshots/README.md#collection-and-header-review).

**Other blank states (JP-008, JP-010, JP-028, JP-031–033).** The cause of a
blank reader or whole panel remains unconfirmed. Check each symptom separately.

- A whole blank panel: inspect host render/deferred-row errors and released
  entity ownership in the isolated app.
- A visible key with missing content: inspect request state, response projection,
  field layout and cache identity; preserve known content during refresh failure.
- A legitimate empty result: verify filter, Paused startup, Clear list baseline,
  terminal availability and deliberate reader entry before changing selection.

For each failure, retain only fictional evidence: host versions, transition
sequence, request phase/generation, pending action count, and a fresh frame.
Do not log terminal output, Jira records, origins, tokens or raw transport errors.
An explicit recovery state must name its cause; a catch-all empty state would
hide the failure. Add a regression once a specific path is reproduced.

**Partial-drag clipboard — unresolved (JP-042).** Isolated native checks
confirmed whole-block copying after issue changes, but partial-drag attempts
could retain the preceding clipboard value despite a painted selection. The
cause is unconfirmed. Keep range selection, keyboard focus and actual paste
results separate when reproducing; a whole-block copy does not validate a range.

**Selection menu hit-testing — host limit (JP-042).** herdr-app 0.1.21 exposes
no selection rectangles and does not clear a highlight on a right press
elsewhere in the same text block. Peek therefore opens the reader selection
menu for a press anywhere in the same selected text block, snapshots the text
when the menu opens (the press clears the native selection), and dismisses on
Escape or an outside press. Do not call the menu highlight-precise. Native
checks must cover pointer placement, **Copy**, **Copy as quote** and both
dismissals; a scratch run that only logged payloads is not clipboard evidence.

**Transport cooldown — confirmed gap, follow-up (JP-028–029, JP-033).**
`scripts/jira-rest.sh` maps HTTP 429 to a failure code without propagating
response headers; the controller uses a fixed 30-second selected-issue cooldown.
REST collection discovery now propagates bounded numeric Retry-After and blocks
collection submissions until expiry (JP-043); it never retries automatically.
For existing issue/comment refreshes, design a bounded, validated retry-delay field across transport/bridge/controller,
shared appropriately across copies of a connection. Test 429/503, malformed or
missing headers, expiry and manual retry before shipping it. This gap is not
established as the cause of the reported blanks.

Release acceptance requires the automated suites, a passing native checker,
isolated integration/stress evidence and actual pointer/keyboard checks on the
chosen stock host. Live Jira, Linux GUI and full accessibility need their own
evidence; none follows from offline tests.
