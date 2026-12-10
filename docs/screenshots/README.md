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
[keyboard guide](app-help.png) and [compact browsing](app-short.png). Keep the
gallery to distinct user-facing features. Regenerate and review it after UI
changes. Keep duplicate and QA-only views out of Git.

On macOS the rig prefers the installed `Herdr.app` over PATH. `--app-binary`
always wins and is required when several bundles exist. It records the
executable path, SHA-256 and bundle version in `verification.json`, and stops on
a staged update or identity change. Record the desktop version separately from
the CLI version.

Use `--output-dir /absolute/path` for the full QA set. It writes frames and
`verification.json` (results and component versions) there and leaves the
public images alone. `ok` means no executed check failed. `complete` is true
only for a clean full run with nothing skipped; read it before you call a run a
full pass. Fixture layouts, fonts and content differ from a personal layout on
purpose.

### What each mode checks

| Mode | Checks |
| --- | --- |
| `--app` / `--output-dir` | Integration sequence (discovery, filters, Clear list, fields, request priority, cache clear, reconnect, focus recovery), render errors, presentation frames, font/width matrices, themes. |
| `--row-stress` | Over 10,000 cumulative row-action allocations and retirements; the seven-action viewport bound; three queued pin/unpin cycles and copy feedback through native timers. Proves scheduler fallback, not pointer dispatch. |
| `--menu-check` | Header More menu geometry from painted pixels (see below). |
| `--interaction-check` | Pointer Pin, Copy as Markdown, What's new URL. |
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

Covers JP-004 to JP-005, JP-007 to JP-014, JP-017, JP-028 and JP-041.

1. Open **Long issue list** and expand Issues. Hover rows: only the hovered row
   shows Copy key, Copy link and Pin. A pinned row keeps its pin visible. Copy
   and pin an unselected row in one click; the preview and unread set stay
   unchanged. Check narrow widths, dividers, key widths for unequal keys,
   complete last rows at fonts 13/16/20, and Page Down by the visible row count.
   On the selected row click Pin, Unpin, Pin at least three times; check icon,
   accessible state and Return action each time. Repeat in the collapsed reader
   with clicks and P.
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
   Choose **Success** and Retry; the error clears.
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
or back returns; no dead hit target); trigger a pin or copy confirmation and
press **Dismiss**; repeat More at panel widths 360, 480, 530 and host zoom 0.9,
1.0, 1.25. Afterwards tell the person to reopen their own Herdr app.

### Selectable reader text

Drag over the title, description, an open Details value and a comment body;
copy and paste into the lab receiver. Check spaces, tabs and line breaks; labels
and header values are excluded; links and images stay literal. After a drag, Y
copies the viewed key, Escape returns, Tab moves controls and the reader keeps
one ring. After switching issues, refresh, collapsing, filtering, Options/Help
and hide/reopen, no previous text stays copyable. Cmd/Ctrl+A selects one block.

### Collection and header review

- Icon header (JP-010, JP-014, JP-043 to JP-044): widths 300/360/420 at UI size
  13 and 360/420/562 at size 20 (300 is Guard at size 20). The three source
  targets stay beside the title without clipping or duplicates. Check Tab and
  Enter/Space, repeat activation, and reader, other source, reader, Back with the
  same draft, query, filter, pages and selection. Record visible scroll
  restoration apart from model retention.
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
