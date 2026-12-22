# Fictional screenshots and native checks

`capture.py` drives the native Herdr host with isolated, entirely fictional
fixtures. It writes the public gallery and QA evidence. The script and
`python3 docs/screenshots/capture.py --help` are the source of truth for flags,
frame names and thresholds. This page keeps what the code cannot say: the
privacy rule, the run rules, what each mode proves, the manual checklists and
the gaps.

## Privacy

Only entirely fictional issues, identities, tenant URLs, credentials and
terminal output may appear in public captures. Never substitute real records,
even renamed or blurred. Never capture a live session. Keep QA output outside
the published tree. Inspect every image and its PNG metadata before you commit.
The fixture setup values are `https://fictional-peek.atlassian.net`,
`reader@example.test`, project `ABC` and a made-up token. Never replace them.

## Native panel

```sh
python3 docs/screenshots/capture.py --app
```

It needs `herdr-app`, `hc`, `jq`, Python 3, OpenSSL and native GUI access. The
rig creates a separate app home, core session and XDG directories, disables
telemetry, uses an offline fictional backend and closes only what it created.
It reads no live Jira account or terminal.

The default command updates four public images: the root
[reader preview](../../preview.png), [light mode](app-light.png),
[keyboard guide](app-help.png) and [compact browsing](app-short.png). The first
two show the installer's real attachment on the stock host sheet, in Graphite
and Paper with pane gaps off, beside a fictional terminal and project. The run
fails on a host without that sheet. The other two show the panel alone beside a
drawn transcript. Keep the
gallery to distinct user-facing features. Regenerate and review it after UI
changes. Keep duplicate and QA-only views out of Git.

On macOS the rig prefers the installed `Herdr.app` over PATH. `--app-binary`
always wins and is required when several bundles exist. It records the
executable path, SHA-256 and bundle version in `verification.json`, and stops on
a staged update or identity change. Record the desktop version separately from
the CLI version.

Use `--output-dir /absolute/path` for the full QA set. It writes frames and
`verification.json` (results and component versions) there and leaves the
public images alone. The width and font matrix includes Graphite, Paper and a fictional slate theme with similar surface tones. `ok` means no executed check failed. `complete` is true
only for a clean full run with nothing skipped; read it before you call a run a
full pass. Fixture layouts, fonts and content differ from a personal layout on
purpose.

On hosts with the stock sheet, the QA run also writes `sheet-*.png` outside
the gallery. The `sheetFrames` list in `verification.json` names these frames.
A missing stack or embedded view on the stock sheet fails the check. A host
without a sheet or a manual review run records a skip and `complete: false`.
The two sheet images from the gallery run are illustrations, not sheet evidence.
Compare the attached toolbar and panel with Files and Changes,
focus entry, hide/show, a terminal background change and a personal stack
switch away and back. With gaps off, compare `sheet-graphite.png` with
`sheet-paper-off.png`. At 8 px, compare `sheet-graphite-8.png` with
`sheet-paper.png`. The custom slate theme uses 12 px.
Inspect alignment and contrast visually. A changed
frame alone does not prove either. The frames show disposable folder paths
and are for local review only.

### What each mode checks

| Mode | Checks |
| --- | --- |
| `--app` / `--output-dir` | Integration sequence (discovery, filters, Clear list, fields, request priority, cache clear, reconnect, focus recovery), render errors, presentation frames, font/width matrices, themes. |
| `--row-stress` | Over 10,000 cumulative row-action allocations and retirements; the seven-action viewport bound; three queued pin/unpin cycles and copy feedback through native timers. Proves scheduler fallback, not pointer dispatch. |
| `--menu-check` | Header More menu geometry from painted pixels (see below). |
| `--interaction-check` | Pointer Pin, Copy as Markdown, What's new URL. |
| `--selection-menu-check` | Real pointer reader selection menu: partial drag, Copy / Copy as quote payloads, dismissal, another block and edge clamps in a docked pane (macOS). |
| `--keyboard-entry` | `pane.go` entry and PID-targeted Escape. |
| `--no-pointer` | Skips pointer-driven evidence; the run is partial (`complete:false`). |
| `--diagnostic-without-focus-tests` | Skips two known focus checks; sets `nativeAcceptance:false`. Never an acceptance pass. |
| `--app-review` | Keeps the isolated window open until Enter. A failed run keeps `ok:false`. |

Partial runs list omitted checks in `skippedChecks` and are never a release
gate. Mock checks reject notification and native mutation during render/layout.
Render errors fail acceptance even when the host keeps the last frame. Frames
are visual evidence; read the painted result, not only the assertions. The
presentation modes (Split, Card, Guard, Stack and variants) record named
predicate checks beside each frame, not view-tree probes; Node view tests own
mount assertions. Animated loading frames are frozen only in the disposable
copy (`animationFrozen`) and are not evidence of the animation.

### Stay idle during the run

Pointer steps activate the isolated window and post real mouse events. **Keep
keyboard, mouse and trackpad idle, and do not switch apps, until the run ends.**
When a step times out or cannot activate the window while another app is in
front, the rig reports `isolated window lost focus; keep input idle and retry`
with the step name. Retry the whole run. This message is not evidence of a
product failure. If the front app is unknown, the original timeout text stays.

### Header More menu

```sh
python3 docs/screenshots/capture.py --menu-check --output-dir /absolute/temporary/menu-evidence
```

The check opens the card with a real pointer press at three Stack widths and
reads the painted card border from the image. It verifies: right alignment
under the ellipsis, position below the header, card width, outside-press close,
a second open, and Escape close. The pointer part is macOS-only. It covers the
graphite theme at zoom 1.0 and three Stack widths. Split at 1120 px, the light
theme and zoom 0.9/1.25 stay pointer-review checks. A passing view test or
measured geometry does not prove the native card painted. View tests and
mutations M-23 and M-24 guard the backdrop and row alignment.

### Native interaction checks (pointer, clipboard, What's new)

```sh
python3 docs/screenshots/capture.py --interaction-check --output-dir /absolute/temporary/interaction-evidence
```

macOS only (CoreGraphics, `pbpaste`/`pbcopy`). The full `--output-dir` run also
includes it. The focused run is `complete:false` and never a release gate.
Set `JIRA_PEEK_FIXTURE_LATEST_RELEASE=<x.y.z>` (fictional, newer than the
installed version) to seed the isolated home's update-hint cache before Options
opens, then look for `Update available: <x.y.z>` in `interaction-options.png`
(JP-015). Unset, the run is the control case with no hint.

- **Pointer Pin, Unpin, Pin (JP-013).** Three presses on the reader's pin; each
  passes only when the pinned key changes as expected.
- **Copy as Markdown (JP-041).** Command-triggered, not a pointer press. Checks
  the heading, URL line and 262,144-character bound. It saves and restores only
  the text clipboard.
- **What's new (JP-015).** The fixture copy intercepts the opener and requires
  exactly one release-notes URL. The shipped mod has no test hook.
- **Terminal link previews (JP-046), gap.** Not exercised natively. A
  Cmd/Ctrl-click needs a modifier pointer event, the opt-in companion step and a
  host link route, and an unrouted click reaches the host's real URL opener,
  which the fixture cannot contain. Unit tests and manual review cover it; the
  report records `terminalLinkPreview.status` as `not run`.

### Reader selection menu (JP-012, JP-042)

```sh
python3 docs/screenshots/capture.py --selection-menu-check --output-dir /absolute/temporary/selection-evidence
```

macOS only, `complete:false`, never a release gate. The isolated app home loads
the shipped reader in a pane docked 240 pt from the window origin, so a pointer
conversion that ignores the origin would paint the card away from the press.
One real drag selects part of the fictional description; one right press opens
the menu; the check then presses the real **Copy** and **Copy as quote** rows.
Payloads are recorded at the fixture clipboard boundary, so the shared
pasteboard is never read or written. It also checks that Escape and an outside
press dismiss without a copy, that a right press in another block opens
nothing, and that the card stays inside the 360x660 pane at the right and
bottom edges.

Frames are `selection-*.png`. `selection-menu-verification.json` records
`selectionMenu.menuBox` (panel-local card), `panelOrigin`, `rows`, `sweep`,
`edgeMenu` and `occluded`. Each card is also matched to its recorded rectangle
in the frame, so a repaint elsewhere cannot stand in for the card.

Before a press, the rig reads the topmost window owner at that point. A point
under another app is recorded in `occluded` (the press point only, never a window
title or content) and that line is skipped. It cannot prove a menu under an
obscuring window: keep input idle and other windows clear. Shift+F10 is
advisory only, because the host gives that chord to the issue menu.

Not covered: the Cmd/Ctrl+C clipboard path (see `--interaction-check`), comment
and Details blocks, other themes or zoom levels, and live Jira.

### Native keyboard entry and Escape

```sh
python3 docs/screenshots/capture.py --keyboard-entry --output-dir /absolute/temporary/keyboard-evidence
```

macOS only. It splits a demo Peek pane beside a fictional terminal, runs the
host `pane.go` right action and posts Escape with `CGEventPostToPid` only to the
isolated PID (it checks the PID with `ps`; never use System Events, which can
target the everyday app). Entry passes when `herdr-app status` names the Peek
pane. Escape passes only when `focused_pane` returns to the terminal; a blocked
Escape fails the run. The instrumented mod log must stay under the isolated
`HERDR_APP_HOME`; the run checks the personal log is unchanged. Observed on
**herdr-app 0.1.16** with `hc 0.1.21`: entry and Escape both passed. This does
not automate the user's entry chord, pointer actions or clipboard.

## Manual checklists

Use the isolated review window (`--app-review`), a distinct app identity and
fictional issues. Bring that window forward before you send input; never target an ambiguous window. An expired
control ID or off-screen control is not a failed action; re-read a fresh
screenshot. Record actual interactions apart from automated results, outside
the published tree, with the `herdr-app --version`.

### Pin interaction walkthrough

Covers JP-004 to JP-005, JP-007 to JP-014, JP-017, JP-028, JP-041 and JP-047.

1. Open **Long issue list** and expand Issues. Hover rows: only the hovered row
   shows Copy key, Copy link and Pin. A pinned row keeps its pin visible. Copy
   and pin an unselected row in one click; the preview and unread set stay
   unchanged, the copy turns into an inline checkmark, and no message floats at
   the bottom. Check narrow widths, dividers, key widths for unequal keys,
   complete last rows at fonts 13/16/20, and Page Down by the visible row count.
   On the selected row click Pin, Unpin, Pin at least three times; check icon,
   accessible state and Return action each time, with no confirmation message.
   Repeat in the collapsed reader with clicks and P.
2. Scroll several pages and back. The matching pin stays visible once above the
   scrolling rows. Move the pin to another issue; unpin and repin.
3. Filter to exclude the pin. Return still opens its reader without changing the
   query. Clear the filter to restore the pin. With Up/Down compare each key,
   title, status and action target.
4. While Paused, choose **Discover a new issue**. Selection, pin and order stay;
   the arrival is unread. Use +new and K. Copy key and link into the lab receiver
   during a detour; the clipboard names the viewed issue. Check Options, Copy
   issue as Markdown: URL, fetch time, notices for unloaded or failed comments,
   hidden fields absent, one truncation marker inside the bound. Peek never loads
   comments for a copy.
5. Choose **Failure** and refresh. The last issue, fetch time and pin remain.
   Choose **Success** and Retry; the error clears. Clear the cache in Connection
   and confirm the footer cue and Connection's own result line, with no floating
   confirmation. Resume
   Follow over a non-empty filter for the `Filter cleared` alert: check the
   short message, a lightweight **Undo** and a trailing × whose tooltip and
   accessible name read **Dismiss message**. Focus **Undo** and wait past the
   timeout: the alert stays while one of its controls holds the keyboard, then
   retires once focus leaves. Raise an error and a long warning to check the
   severity icon, the wrapped and scrolling message, and focus order across
   **Undo**, × and — only when the text overflows — the message itself. Dismiss
   or replace the alert while a control has focus: focus returns to the reader,
   never to a removed control. Repeat at normal and enlarged text in Stack and
   Split, including a 300px panel: the message and actions stay centered and
   aligned, in the host theme, with visible keyboard focus.
6. Visit Comments, Details, Options, Fields and Help, then return. With
   **Toolbar and hide/reopen**, pin, hide and reopen: selection and pin survive.
   **Clear list** (Options and header menu, separate cycles) removes the list and
   pin and keeps Paused and Keep this terminal.
7. Repeat scrolling in **Short, 400px high**. Distinguish the inner list scroll
   from the surrounding content scroll.
8. After hide/reopen and Clear list, look up two issues with distinct titles and
   navigate between them. Selected row, reader title and Copy/Open/Refresh name
   the same issue. Repeat Pin, Unpin, Pin; row disposal must not freeze text or
   handlers.

### Local install pointer smoke

Install into a disposable app home and never restart the person's everyday
window. Mods load only at startup.

```sh
python3 scripts/package-runtime.py
BRIDGE=/absolute/source/.release-runtime/jira-peek-bridge-macos-aarch64
BASE=/absolute/temporary/pointer-smoke
HERDR_APP_HOME=$BASE/app HC_SOCKET=$BASE/hc.sock HC_SESSION=jp \
  HERDR_TELEMETRY=0 HERDR_RELEASES_URL=http://127.0.0.1:9 \
  "$BRIDGE" manage install --source-root "$PWD" --app-home "$BASE/app"
HERDR_APP_HOME=$BASE/app HC_SOCKET=$BASE/hc.sock HC_SESSION=jp \
  HERDR_TELEMETRY=0 HERDR_RELEASES_URL=http://127.0.0.1:9 \
  herdr-app
```

With a real pointer: open **More** (card under the ellipsis, header visible,
dismiss by outside press and by Escape); open **Options** and **Help** (Escape
or back returns; no dead hit target); confirm a row copy answers on its control
and a pin changes in place, with no floating or bottom alert; then raise a `Filter cleared`
alert and press the trailing × (**Dismiss message**); repeat More at panel widths 360, 480, 530 and host zoom 0.9,
1.0, 1.25. Afterwards tell the person to reopen their own Herdr app.

### Selectable reader text

`--selection-menu-check` automates the pointer path below for the title and
description in one docked pane; use this list for the blocks and hosts it does
not cover. Drag over the title, description, an open Details value and a
comment body. A plain selection and Cmd/Ctrl+C stay silent: no floating
confirmation and no copy control at the bottom. Copy and
paste into the lab receiver with Cmd/Ctrl+C, then repeat with **Copy** from the
right-click menu inside the selected block. A menu action adds one compact footer
cue and no bottom alert.
Check that **Copy as quote** gives
`> ...` lines plus `(KEY)`, and that **Escape** and a press outside dismiss
without copying. On herdr-app 0.1.21 a press in the same block, even away from
the highlighted words, opens the menu; a press in another block does not. Check
spaces, tabs and line breaks; labels and header values are excluded; links and
images stay literal. After a drag, Y copies the viewed key, Escape returns, Tab
moves controls and the reader keeps one ring. After switching issues, refresh,
collapsing, filtering, Options/Help and hide/reopen, no previous text stays
copyable. Cmd/Ctrl+A selects one block.

### Collection and header review

- Icon header (JP-010, JP-014, JP-043 to JP-045). Check widths 300/360/420 at
  UI size 13 and 360/420/562 at size 20 (300 is Guard at size 20). Where shown,
  all three sources keep 32px icon targets, tooltips, focus captions and a clear
  active state. Check Tab and Enter/Space, repeat activation and switch sources
  with an unsent draft. Verify the saved filter, pages and selection on return.
  Record visible scroll restoration separately from model retention.
- List recovery (JP-008, JP-010). Open Issues before discovery, then load a
  fictional batch. Check that the page fits whole rows. Filter to one match,
  widen to two, clear, then close and reopen Issues. Check the actual rows,
  selected key and actions at each step. A count alone cannot prove a row
  painted. Check the isolated app log for virtual list errors.
- Help and Fields (JP-015, JP-024, JP-042). Check **Select / copy text** under
  **More shortcuts** and no duplicate topic, and that the row names the
  right-click copy actions. In a draft without Linked Issues,
  click **Add Linked Issues** twice at the same point. Check that the label
  changes to **Remove Linked Issues** and back, with no scroll jump. Repeat
  using Tab to reach the button and Space twice without moving focus. Remove
  and restore a custom entry in the middle of the list, checking position,
  label, placement and any unfinished custom ID. Verify Back discards changes
  and Apply saves them in the isolated fixture.
- Shared frame (JP-008, JP-010, JP-014 to JP-016, JP-043 to JP-044): compare
  Terminal, My work and Search at one size. One input, aligned rows and actions;
  no second filter or Results button. Check typing, Enter, arrows, Cmd+F,
  Cancel, Load more, failure text (concise footer, full detail in tooltip) and
  source switching with an unsent draft. My work refresh keeps the open reader;
  if the page omits it, return to the list without choosing another issue. Empty
  Search names the submitted query, and partial empty pages offer Load more.

## Idle redraw benchmark

`idle-benchmark.py` uses a separate app and core with a key-free fictional
terminal. It measures app CPU time and panel renders over a fixed interval and
keeps the raw host records (`hostFrames:null` if the host emits none). Window
render calls are not display presentations. Use the same app, duration and
machine conditions; alternate before/after order; keep the window visible. Run
`python3 docs/screenshots/idle-benchmark.py --help` for options. The
`--stop-polling` variant is diagnostic only. These samples do not replace the
native fixture.

To test an alternate bridge executable, build production assets with
`python3 scripts/package-runtime.py`, then add
`--bridge-binary /absolute/path --output-dir /absolute/temporary/dir` to
`capture.py` (see [runtime guide](../../rust-backend/README.md)). Only the
disposable launcher changes; the report records the executable hash.

## Documented gaps

- No live Jira, Linux GUI or full accessibility evidence. Offline fixtures
  cannot establish live Jira permission behavior.
- Terminal link previews have no native check (see above).
- Reader page keys are not verified; the host exposes no viewport scroll API.
- Pointer, clipboard and the user's entry chord need the interaction checks and
  the manual checklists; the keyboard check covers only `pane.go` and Escape.
- Split at 1120 px, the light theme and zoom 0.9/1.25 for the More menu are
  manual pointer reviews.
- Native acceptance on one host does not cover other host versions.
