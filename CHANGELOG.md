# Changelog

## Unreleased

## 0.24.2 experimental — 2026-12-24

- Keep resizing the issue list while the pointer is outside Jira Peek, for
  example over the terminal. The drag ends when you release the button. Before,
  it stopped at the panel edge. This needs a recent herdr-app, such as 0.1.21;
  older versions keep the previous behavior.
- Open the row menu for the exact row that Herdr reports, instead of a row worked
  out from the scroll position. This also needs a recent herdr-app.
- Open the issue menu at the pointer. In a docked panel it opened at the right
  edge and too low. Near the bottom it now moves up to show every action.
- Move the menu with one right-click. While a menu was open, the next right-click
  only closed it, so every second right-click appeared to do nothing.
- Stop a right-click on the `...` menu from opening the menu of the issue behind it.

## 0.24.1 experimental — 2026-12-23

- Update the preview and light screenshots to show Jira Peek in Herdr’s sheet
  beside the terminal and Files.
- Keep Herdr’s rounded corners while Jira Peek is open, with pane gaps on or off.
  Like Files and Changes, the attached panel no longer has a focus border, which
  made Herdr square the corners. Run repair to upgrade an unedited 0.24.0 layout.
- Stop the accent ring that blinked around the list and reader during keyboard
  navigation in the attached panel. The selected row and footer hints remain.
- Remove the × from the panel attached in Herdr’s sheet, to match Files and
  Changes. Hide it with the **Jira Peek** toolbar button or the new
  **Hide Jira Peek** item in the `...` menu. Other placements keep ×.
- Close an open Jira Peek menu when you click another pane, such as Files or the
  terminal. It stayed open before.
- Update `serde_json` and `url` to versions that fix published advisories. Peek
  does not enable `serde_json`’s `raw_value` feature or use bool map keys, and
  calls `Url::origin()` only on the user’s configured Jira address.

## 0.24.0 experimental — 2026-12-13

- Keep issue rows visible while Peek rebuilds released controls. Size an
  initially empty list from its first batch of matches.
- Attach Jira Peek inside Herdr’s default sheet beside Files and Changes.
  Follow the host’s pane gaps and keep the Files/Changes selection when
  hiding Peek. Repair recognizes unedited copies of the older layout.
- Group setup and settings, simplify the keyboard guide, and show a **Preview**
  of field placement and label changes before you apply them.
- Use Herdr’s theme for search and selection. Show complete rows by default,
  count filtered matches, and identify retained results while editing a Jira search.
- Keep the source icons compact at every width and mark the input as
  Filter or Search so local and remote modes stay distinct.
- Increase line spacing in the reader and use smaller text for secondary
  labels, linked issues and attachment names.
- Follow Herdr’s scrollbar settings. If a list refresh fails, show **List may
  be stale** and **Retry** while keeping the issue’s own fetch time visible.
- Open issue actions from the reader identity or with Shift+F10. Show idle
  refresh pauses, field counts and guidance for permission failures.
- Keep nested lists, quoted paragraphs and code legible in plain text.
  Number repeated media placeholders without requesting the files.
- Keep **Select / copy text** under **More shortcuts** and remove the
  duplicate Help topic.
- Add and remove Linked Issues with the same button in Fields. Focus stays on
  the button. Adding the field back before Apply restores its position, label
  and placement.
- Keep a plain reader text selection quiet. Right-click inside the selected text for
  **Copy** or **Copy as quote**, a Markdown blockquote plus the issue key; either action
  adds one footer cue and no bottom alert.
  Escape or a click elsewhere closes the menu. **Cmd/Ctrl+C** is unchanged,
  and the old toast button is gone. On herdr-app 0.1.21 a press anywhere in
  the same selected block opens the menu, because the host exposes no
  highlight hit-testing.
- Keep routine success on its control or in the footer cue: Copy key and Copy link show an inline
  checkmark, other copies, history reads and cache clears use one compact footer cue, and a pin
  changes in place. The bottom alert stays for errors, warnings and the filter-clear **Undo**.
- Refine the bottom alert to one compact message in the foreground, a severity icon for errors and
  warnings, a lightweight **Undo**, and a trailing × that keeps **Dismiss message** as its tooltip and
  accessible name. The alert drops the separate info dot.

## 0.23.2 experimental — 2026-12-11

- The list and reader show their focus rings during keyboard navigation.
  Pointer clicks keep the footer hints visible without flashing a section ring.
- Attached Jira Peek blocks use the host focus border and inherit the sheet
  surface on herdr-app 0.1.19–0.1.21. Repair upgrades matching older layouts
  and preserves the stock hidden-tab popup on 0.1.21.

## 0.23.1 experimental — 2026-12-11

- Unicode and validation fixes:
  - Field labels stay one line: U+061C and other bidi and zero-width marks are
    removed, U+2028/U+2029 become a space, unpaired surrogates become U+FFFD,
    and a label is capped at 80 UTF-16 code units. Strict `fields.json`
    validation still rejects a stored label that cleaning would change. On
    load, only the older-build label classes (U+061C, U+2028/U+2029,
    trailing whitespace left by the old 80-unit cut, and malformed surrogates)
    are migrated in memory; leading whitespace and ordinary controls stay
    strict, and every other invalid entry still fails closed. An unchanged file
    is not rewritten by loading, though normal initialization can persist a
    missing connection entry or preferences through the existing
    compare-and-swap write; the next save or **Apply** writes the cleaned
    labels.
  - A configured Jira base must parse as a bare HTTPS origin. Both parsers now
    reject an unclosed IPv6 literal, userinfo, a path, query or fragment, and an
    empty or out-of-range port. Rust trims trailing slashes on `JIRA_BASE`; the
    stored `fields.json` base stays strict and rejects one.
  - Issue keys are capped at 512 characters. Scanned terminal and history keys
    over the cap are ignored, so one synthetic token cannot invalidate a
    metadata batch; direct lookups and host discovery keys share the cap.
  - The Done status check matches whole words with immediate negations, so
    Undone, Unresolved, Disclosed and Not done are not done, while
    "Won't do - closed" and "Done - on hold" remain done.
  - Copy branch name refuses a key longer than 60 characters instead of
    truncating it.
  - Comment author names use the single-line projection, folding U+2028/U+2029
    to a space.

## 0.23.0 experimental — 2026-12-10

- Stage a Rust-primary bundle with an executable bridge shim. Preserve the
  source paths that published updaters expect and run bridge, toolbar, and
  lifecycle verification against the Rust runtime.
- Reuse compiled regular expressions in Rust configuration, credential loading
  and setup. Validate fixed configuration choices directly.
- Visual polish across the dock, reader and auxiliary screens while preserving
  existing responsive geometry (JP-010, JP-045), frameless resting Stack list
  (JP-010), non-interactive `Following` / `Paused` readout (JP-004), flush
  reader disclosures (JP-011) and dense Linked Issues rows (JP-024):
  - Header and toolbar: grouped the three workspace source icons in a compact
    segmented track (preserving 32px targets, JP-043), added a rounded count
    badge on **Issues**, styled the clickable pinned-source chip (`JP-006`) on
    a surface fill, and widened the Stack resize grip into a pill handle.
  - Reader and popovers: added a 20px author-initial badge and subtle hairline
    dividers between flush comments, tightened field-label and key typography,
    gave boxed keycaps subtle raised elevation, and increased corner radius and
    shadow depth on the **More** menu, row context menu (with a key-header
    divider) and reader toast.
  - Setup, Options and Fields: added input background fills and a quiet callout
    for the Setup privacy note, rounded status pills for Options toggles, and
    bordered surface cards with monospace field IDs in the Fields editor.
  - Developer and QA tooling: parallelized `scripts/mutation-check.py` with
    `--jobs` and targeted test runs,
    added unit-test guards for JP-004/JP-010/JP-011 visual invariants in
    `tests/view.test.js`, expanded the painted-reader checklist and added a
    quick-reference visual invariants table to `docs/FEATURE-DICTIONARY.md`.

## 0.22.1 experimental — 2026-12-07

- Fix updating from 0.21.0 to 0.22.0. An installed updater only accepts a source
  whose `mods/jira-peek` files equal the list compiled into that updater, and
  0.22.0 added `icons/branch.svg` and `icons/peek.svg`. The 0.21.0 updater
  therefore stopped with `unsupported_source_inventory`. It failed safely: the
  install stayed on 0.21.0 with its settings untouched. The bundle now holds the
  0.21.0 file set again, so 0.21.0 can update. Copy branch name uses the host's
  stock `git-branch.svg` icon when Herdr ships it and the copy icon otherwise.
  The toolbar toggle's Peek icon is written beside the generated toolbar copy
  (`mods/<copy>/peek.svg`), and repair upgrades a 0.22.0 copy and adds the file.
  A fresh 0.22.0 install cannot update to this release with its own updater,
  which still expects the two icons (0.22.0 was public about an hour and no
  update to it succeeded, so only fresh installs exist). Update it once with the
  new release's executable, from the new release's folder:
  `".release-runtime/$asset" manage install --source-root "$PWD" --update --check`.
- **Breaking:** the update guarantee (`MIN_UPDATE_FROM`) is now 0.13.6, up from
  0.12.0. Installs from 0.12.0 to 0.13.5 already could not update since the
  release that added `eraser.svg`; reinstall them once with the same command
  from a newer release (with `--update`). This documents what already held.
- New offline guard in `tests/update_compat_test.py` and the
  `scripts/check-old-updater.py` check: a release must keep every supported
  updater's file set (RELEASING.md step 3).

## 0.22.0 experimental — 2026-12-07

- The generated toolbar toggle now matches the host's own panel buttons
  (Files, Changes): same size instead of the UI font size, and a Peek icon
  before the label (label hidden with a tooltip when the host hides panel
  labels). Repair and attach upgrade an unmodified toolbar copy generated by an
  earlier Jira Peek in place and print `Updated`. A copy with any other edit,
  or one made from a since-changed host toolbar, is still preserved as a
  conflict.
- Copy branch name: press **B**, or use the row right-click menu, the compact
  header **More** menu or the Command Palette, to copy a git branch name such as
  `ABC-123-fix-login-redirect` from the key and row summary (60 characters
  maximum, cut at a word; the key alone when the summary has no usable text).
  It is read-only, needs no loaded details and sends no terminal input. USAGE
  adds a short "Start work from an issue" guide. No setting changes.

## 0.21.0 experimental — 2026-12-07

- Optional Attachments field: add `attachment` in Fields to list each file's
  name and size in Details. Peek never downloads or previews files and drops
  attachment URLs, IDs and authors; Open in Jira shows a file.
- Quieter copy: no repeated counts, titles or button names. The list footer
  drops `N loaded`, open Details drops its second fetch time, Search says
  `Searching…` once, and empty states, Help rows, toasts and field notes
  shrink to one short line (`Shortened.`, `Partly shown.`, `Some links hidden.`,
  `Unavailable`, `Terminal only`). The action is now `Copy as Markdown`
  everywhere, rate limits say `Retry in N min.`, and screen-read messages
  drop "baseline". Errors keep their recovery action. No setting changes.
- Reader polish: status shows as a soft chip tinted from the host theme role,
  with a foreground label, so it reads at a glance with higher contrast.
  Projected Jira headings drop their rule line and blank gap and sit on their
  section. The reader title tightens its leading, and linked issues pair
  status with the shared role dot. Linked Issues copy is terse: `Linked Issues (2)`,
  `Show all 12` and "No linked issues", without "returned". No setting or
  geometry changes.
- Options shows a quiet `Update available: <version>` line when the last
  `manage update` or `update --check` found a newer numbered release. It reads a
  local cache in `data/jira-peek/latest-release.json`, makes no network call and
  adds no setting.
- In-place update is guaranteed from 0.12.0 and later. Python-era installs
  (0.11.0 and earlier) must reinstall from the complete source; the legacy
  Python files stay in the tree. `MIN_UPDATE_FROM` in `scripts/release.py` sets
  the floor, the update-compatibility test enforces it, and release notes state it.
- AGENTS.md now holds only the rules no check can enforce. RELEASING, CI,
  reliability, screenshot and runtime docs point to `verify.py --release
  --list`, `ci.yml` and `--help` output instead of restating them.
- The installed agent guide keeps what an end user's agent needs: settings,
  `config.sh` and `fields.json` rules, commands, verify steps and the read-only
  workspace rules (about 69 KB to 20 KB). The usage, maintenance, connection
  and panel docs each own one topic and drop repeated text.
- The feature dictionary keeps the product contract and drops what code and
  tests already own (about 109 KB to 61 KB). Each pinned rule names its test;
  every JP heading and anchor is unchanged.
- `scripts/doc-lint.py` runs in every `verify.py` tier. It checks Markdown links
  and anchors, current-version labels, herdr-app naming, feature dictionary IDs
  and private data in tracked and new files. The pre-push hook also refuses to
  delete or move a remote tag or to push a tag that is not numbered. The docs
  no longer pin the current version, so they cannot go stale.
- New tests pin behavior that the feature dictionary promised but no test
  checked: auto-refresh pauses only when the host reports the window as
  inactive or hidden, every palette action has a handler, a new key settles on a
  second sighting 250 ms later with one extra confirmation, passive scans keep
  the preview, and Retry-After is clamped to 1–86400 seconds (30 by default).
- The native screenshot rig now checks a real pointer Pin → Unpin → Pin, reads
  Copy as Markdown back from the clipboard, and checks the What’s new URL through
  a fixture-only `open_url` interception, so no browser opens. A run that loses
  window focus reports `isolated window lost focus; keep input idle and retry`
  with the failing step. Terminal link previews stay a documented gap.
- `python3 scripts/verify.py --release` runs the RELEASING.md step 2 local
  set plus lifecycle acceptance in one fail-closed command: cargo fmt, Clippy
  and tests, ShellCheck 0.11.0, the production and fixture builds, every
  `--full` stage, parity, lifecycle acceptance and the mutation check. It
  ignores inherited `JIRA_PEEK_*` variables and fails on unexpected skipped
  tests. It prints stage timings and what it does not cover, including the
  step 3 fresh app home checks. `--fast` and `--full` are unchanged.
- `verify-plan.py` now flags changes to config validation (RC-13) and to
  update-critical build and runtime files (RC-14), and points to the update
  compatibility test and the lifecycle suite.
- A new test fails when a release drops a file that installed updaters still
  read from the new source tree, such as the intentionally empty
  `rust-backend/build.rs`, the Cargo files, the legacy runtime scripts,
  `scripts/install-app.py` and `scripts/runtime-bundle.py`. The file lists are
  frozen from the 0.11.0 and 0.12.0+ release sources.
- `release.py --notes` writes draft GitHub release notes outside the
  repository from the CHANGELOG section and the shared release template. The
  maintainer edits the draft; the command never publishes.
- `jira-peek-bridge --build-info` reports the release version instead of the
  crate placeholder `0.1.0`. `release.py --version` keeps `Cargo.toml` and
  `Cargo.lock` in step, and `release.py --check` fails on a mismatch. The
  runtime manifest format is unchanged; only the `buildInfo.version` value
  differs.
- The Rust parity harness stops up front with one clear message when the
  bridge was not built with `--features fixture-http`, instead of about 17
  confusing failures.

## 0.20.0 experimental — 2026-12-06

- Options ends with a quiet footer that shows the installed Jira Peek version
  and a **What’s new** link to the release notes for that version.
- The `KEY_RE` setting is retired completely. An old `config.sh` that still sets
  it is accepted, but the value is ignored and no longer fails validation. The
  bridge no longer contains project-owned C code.

Compatibility: herdr-app 0.1.10 is still the minimum.

## 0.19.0 experimental — 2026-12-05

- Issue text reads as normal prose again on herdr-app 0.1.19+, which renders
  `<pre>` as a grey monospace code block. Paragraphs, line breaks, indentation
  and runs of spaces are kept; Copy quote turns copied non-breaking spaces back
  into normal spaces.
- The mouse back button now acts like Back, anywhere in the panel, when Back
  would close a screen or return from My work or Search.
- Auto-refresh also pauses while the window is not visible (minimized, hidden,
  covered or on another Space) and refreshes a stale issue when it returns.
- The pinned terminal chip shows how long the agent has been in its current
  state (for example `done · 4m`) on herdr-app 0.1.19 and newer.
- `--attach` and repair now accept the `sheet-tabs` toolbar of the herdr-app
  0.1.19+ default layout, and place a new Jira Peek block inside the sheet
  margins.
- Drop the redundant Toggle tooltip that herdr-app 0.1.20 logged as a warning;
  the wrapper already shows the help text.
- Correct the docs on scroll position: the host lets the mod read the offset but
  has no way to set it, so exact scroll restoration is still not possible.
- The native screenshot rig passes the isolated app home to its fictional
  terminal as an argument, so it works with herdr-core 0.1.23, which starts
  terminals with a clean environment.
- The native screenshot rig no longer stops with `StopIteration` on the
  herdr-app 0.1.20 stock layout, which nests `main` inside `sheet`.

Compatibility: herdr-app 0.1.10 is still the minimum. The age on the terminal
chip needs herdr-app 0.1.19 or newer; older hosts show the chip without it.

## 0.18.2 experimental — 2026-12-02

- Stop the issue list from jumping when you click another issue while a filter
  is active. The list's keyboard-focus ring now draws over the rows instead of
  taking layout space, so rows no longer shift, narrow or re-truncate their
  titles when the ring appears or fades.

## 0.18.1 experimental — 2026-12-02

- Fix the right-click row menu. In 0.18.0 most of it was cut off; it now shows
  completely.
- Line up the list, rail and reader edges: the list's resize handle sits just
  below the list, disclosure chevrons and reader actions line up with the header
  icons, the filter's `/` keycap sits a small gap inside the filter box,
  linked-issue buttons start at the reader's left edge, the Split rail and
  reader headers share the same top spacing, `Return to KEY` is left-aligned
  when it is alone in the footer, the second line between the list and the issue
  is gone when a selected Stack row already shows the actions, and a collapsed
  Body section keeps the full gap below it.
- Fit keycaps and menus to the text size: keycaps use the larger line height,
  but stay shorter in dense Split, the dense Card hint and short footers.
  Header and row menus widen with the UI font size and never run past the panel.
- Draw Done, closed and resolved statuses as a hollow 2-pixel ring in the status
  colour. Other statuses stay a filled dot.
- Show real problems in the blocked colour: a failed copy to the clipboard, a
  comments load error, and a Jira search or My work refresh that fails, is
  denied or is rate limited, which tints its empty-state title. Invalid,
  cancelled or unsupported requests stay neutral. The idle footer stays blank
  when the empty list already shows its title.
- Reorder and reword Help: More shortcuts moves up out of the Settings group,
  shortcut rows are vertically centred, plain key text lines up with keycaps,
  the shortcut note reads `Enter Peek: ⌘⌥→ on macOS.`, and Fields messages and
  help say `go back` instead of `Go Back`.
- Show a heading rule and the active source in the demo: the demo issue's
  Acceptance criteria heading gets a `────────` rule, and the active source icon
  stays highlighted while the demo disables the source icons.
- Update the screenshot rig: freeze loading text and refresh spin in the
  disposable fixture copy for five named frames only, read the header menu card
  width from `headerMenuWidth()` when present, blend its border over the popover
  or surface fill, require an open card before a close check passes, and let
  `--no-pointer` (with `--output-dir`) skip the pointer menu checks and record
  `complete: false` with `skippedChecks`. QA runs also open the row menu in
  code at fonts 13 and 20 and read its card from the frame, with no pointer.

## 0.18.0 experimental — 2026-11-27

- Polish header, theme and layout alignment: give the active workspace source
  (Terminal, My work, Search Jira) a tinted selection pill, use `solid` /
  `solid_foreground` theme tokens on primary actions and `popover` on the More
  card (with safe fallbacks), align trailing icon clusters, balance disclosure
  hover padding, remove the unfocused list border gap so the selected-row edge
  sits flush, and use a lighter inset hairline under the reader eyebrow.
- Improve short and narrow Stack browsing: show an 18 px partial next-row peek
  when more issues remain, keep the 2 px resize grip subtly visible at rest,
  and show concise truncated footer hints below 28u instead of an empty bar.
- Clean up Help and Setup screens: indent Help section bodies under their
  headings, add dividers before labeled groups, render `Host pane chord` as
  plain text rather than a boxed keycap, and promote Setup into the shared
  header row (`Cancel`, `Test & save`, `Help`).
- Make Follow state and filter recovery explicit: show a quiet `● Following` /
  `○ Paused` readout beside the Follow toggle (at 28u and wider), and offer a
  2.5 s `Filter cleared · Undo` toast when `F` clears a typed filter.
- Surface frequent actions: add `Copy as Markdown` to the header More menu and
  bind `M` in the list/reader, keep Copy/Link/Pin controls visible on the
  selected Stack row, add an inline `Scan screen` button to the empty Terminal
  state, retain a compact 24 px `+N new` Split rail footer when unread keys
  arrive, and show a context-aware `Esc` next-step hint.
- Add feature-detected `herdr-app` 0.1.16–0.1.18 upgrades while keeping the
  `herdr-app >= 0.1.10` floor: 12 Command Palette entries in `mod.json`,
  GPU-native zero-timer loading animations (`svg.spin` / `loop`), reader
  `ScrollHandle` disclosure auto-scroll on `C`/`D`/`L`, selection-aware
  `Copy quote (KEY)`, a clickable `program · branch` pinned-terminal chip via
  `herdr.agents()`/`panes()`, and a row right-click context menu.

## 0.17.0 experimental — 2026-11-24

- Opt in to opening terminal Jira browse links in a separate Peek reader with
  Cmd/Ctrl-click on herdr-app 0.1.17 or newer. The reader uses the explicitly
  bound local connection and preserves the issue already open in the dock.

## 0.16.0 experimental — 2026-11-23

- Fit Jira Peek to the dock it is given. The panel picks one of four layouts
  from its measured size: **Stack** (list above the reader), **Split** (rail
  beside a reading column), **Card** (one issue in a narrow, short box) and
  **Guard** (a count and a resize hint when the box is too small to read). The
  panel documentation adds recipes for right, left, bottom, top, compact, whole
  window, overlay and pane docks.
- Read in a stable order: key, status and actions, title, freshness, body,
  configured header fields, then Details. Header fields scroll with the body in
  Stack and Split, so arriving fields no longer shrink the list.
- Use Split from the keyboard: Enter focuses the reader, I returns to the rail
  and collapses it on the next press, and Escape collapses the rail before it
  leaves. Each column scrolls on its own, and the rail footer carries +new and
  the loaded count.
- Card shows one issue with Open, Copy key and Pin. Cycle with I and open with
  Enter. Open leads only when the issue can open; otherwise Copy key leads.
- Guard shows the count, the selected key and a resize hint, centred in a tall
  dock. It ignores ordinary shortcuts, so the session cannot change behind it.
- Show status as a small colour dot with a plain label (In progress, In review,
  To do, Done) instead of coloured text, and tighten the reader's type and
  spacing.
- Tighten the chrome: the filter leads with a search glyph and a boxed `/`
  keycap, and Details, Comments and Linked Issues carry boxed shortcut keycaps.
  Keyboard focus paints one accent ring around the list, and the grip shows on
  hover or drag instead of at rest.
- Add a third assignee · updated line to full rows; short rows omit it, and
  short Stack keeps breathing room above the footer.
- Polish Card and Guard: Card falls back to assignee · priority · updated when
  Header is empty, labels a configured date with its field name, and keeps its
  actions in one row. Pin, unpin and copy messages float as a short toast over
  the reader; Dismiss or the next selection clears it.
- × follows the surface: it closes an overlay, closes a Peek pane only when the
  tab keeps another pane, and hides a block only when a visible sibling survives
  outside a stack. Escape and the leave binding return to the remembered
  terminal or another live terminal in the tab.
- Fix the header **More** card at every Stack width. Its backdrop starts at the
  header's bottom edge, so it cannot cover the ellipsis that opens it, and the
  card stays under **More**. A press on the card stays on the card; a press
  below the header or Escape dismisses the menu and returns focus to **More**.
- Fix the Card shortcut hint at the minimum supported height, and keep the Split
  rail footer and its +new action available when they fit, even when the open
  rail has no complete issue row to show.
- Add native screenshot checks for Stack, Split, Card and Guard, including the
  **More** card at narrow widths, with regression tests and mutation checks for
  the new layout guards.

## 0.15.0 experimental — 2026-11-20

- Add **I** as the keyboard swap between the Issues list and the reader. It keeps
  the query and focuses the list instead of the filter, so the next letter acts
  on the selected issue. Update the shortcut guide, README, and agent docs to
  match the current Escape order and the optional source bindings. Add optional
  Cmd/Ctrl+Shift+M as a direct Copy issue as Markdown binding. **More shortcuts**
  now lists every `jira-peek.*` binding in `mod:jira-peek` from the live host key
  list, so added aliases stay discoverable. `jira-peek.toggle-issues` exposes the
  focus-aware `I` swap for an alternate chord (Cmd+Alt+I in the example
  bindings).

## 0.14.0 experimental — 2026-11-20

- Harden release checks: fail fast on stale local runtime assets, verify all
  twelve downloaded release assets offline, and add a manual-publication
  preflight that refuses an existing local or remote tag.
- Focus pane entry on the visible surface: the reader when Issues is collapsed,
  the selected row when the list is expanded, the filter when there is no
  selection or no rows on a pane copy, and the auxiliary Back control. A layout
  block keeps the custom list/reader; `/` reaches the filter. Never focus a
  collapsed list. Connection entry uses the header Back; ready Setup uses the
  first field.
- Use Herdr's layout focus border for a docked block. Add
  `"focus": {"border": {"width": 1, "color": "accent"}}` to the Peek block; the
  host paints it for the block, follows real focus and clears it on
  Cmd+Alt+Left or a terminal click. Peek suppresses its own block region ring
  when that border is present. Without it, a short 1.5 s focus pulse is the
  fallback. Handles blur on external leave; only a focused reader `TextView`
  has no handle, so an optional `mod:jira-peek` leave binding
  (`"cmd-alt-left": "jira-peek.leave"`) clears the soft text state and runs
  pane.go. Pane copies and overlays keep their persistent 1px inset ring; two
  copies follow the last focused pane.
- Entering Peek no longer pauses Follow. The first browse key (Up/Down, Enter, a
  filter edit, or Space in the reader) pauses it.
- Fix the header More actions menu: its full-panel backdrop could win hit
  testing and swallow every press on **Clear list** and **Options**, so the
  menu looked open but did nothing. The backdrop is now the card's parent, and
  the card stops its own presses; clicks outside the card and the `...` trigger
  still dismiss it.
- Keep the menu card's trailing edge aligned with the ellipsis; the parent
  backdrop does not change its position.
- Opt into stock pane focus with `"focusable": true` and handle the host's
  `focus` command without toggling back to the terminal. On **herdr-app >=
  0.1.12**, pane navigation can enter Peek; Escape returns to the remembered
  terminal, or asks the host to move left when that terminal is gone. Older
  hosts keep the click-first hints.
- Render a neutral panel and skip connection work, timers, folder watches and
  preference writes while the host's native checker runs (`herdr.checking()`).
- Treat an inactive window as idle-free: keep the auto-refresh lease without
  advancing the live-attempt clock or pausing, then refresh once on return if
  stale. Hosts without `herdr.window()` keep the previous behavior.
- Cancel outstanding `watchFolder()` reads on reconnect, invalidation and close,
  and ignore empty cancellation batches so they cannot look like changes.
- Allow 45 seconds for read bridge calls and 120 seconds for setup prepare/save
  on hosts that support the `exec` timeout option.
- Keep pane entry on the visible screen: Help, Options, Fields, Connection and
  Setup keep their Back control, and Escape closes an overlay copy instead of
  moving focus behind it.

## 0.13.6 experimental — 2026-11-19

- Align reader disclosure labels and expanded content on one gutter, with the
  state chevron trailing.
- Reserve only the fetched-timestamp lines the chosen stamp needs, and use a
  compact date/UTC stamp where the full `Fetched …` form cannot fit. The full
  stamp stays in the tooltip, accessibility name and copied Markdown; Details
  repeats the visible stamp and keeps the full form in its accessible name.
- **Clear list:** Add **Clear list** to the header `...` menu, with an eraser
  icon, beside Options. The menu aligns to the ellipsis, lifts off the header
  with a 4px gap and shadow, and keeps its trigger visibly open. The filter and
  a large `+N new` badge keep their full width; the menu action reuses the
  existing one-click clear and remains Terminal-only. It clears only this
  terminal's collected list, filter, unread state and issue pin.

## 0.13.5 experimental — 2026-11-18

- Keep the chosen issue-list height when resizing while a filter shows fewer
  matches, and require a deliberate drag before the grip replaces it.

## 0.13.4 experimental — 2026-11-18

- Stop a passive terminal scan from repainting Options or temporarily disabling
  the Scan screen. An explicit scan now stays available and queues behind the
  in-flight read.
- Add a diff-triggered reliability checklist, a fast/full local verification
  loop, and a mutation sanity check. The loop builds runtime assets when the
  Python suites need them instead of failing on an unrelated missing artifact.
- Add HC-07, HC-08 and HC-09: queued row actions execute once and in order,
  late arrivals survive, queueing wakes the worker, and the worker drains it.
- Extend the mutation check to the Rust JQL scoping and clear-cache rejection
  guards with `mutation-check.py --rust`.

## 0.13.3 experimental — 2026-11-17

- Ship `docs/PANEL-INTEGRATION.md` in fresh installs and Python-updated bundles,
  and include an online fallback in repair guidance, so unsupported or
  conflicting integration can be resolved without a source checkout. A Rust
  update run by a pre-docs lifecycle keeps the online fallback until a later
  source-based install.
- Report a generated personal copy with preserved edits as personal instead of
  unconfigured, name the stock version it was derived from beside the current
  `herdr-app` version, and have Rust `manage integration repair` return
  `personal_integration_detected` with every preserved file when it cannot
  safely replace a personal copy.
- Add `manage`, command and action help; unrecognized or duplicate options use
  `invalid_management_arguments`.

## 0.13.2 experimental — 2026-11-17

- Balance spacing around the title, description, Comments, Details and Linked
  Issues, including custom header fields and disclosures nested inside Details.
  Remove extra trailing gaps from expanded comments and linked issues.
- Make the selected issue easier to find with a subtle accent fill and edge.
  Add a visible grip to the existing issue-list resize area.
- Offer Retry after a recoverable My work collection refresh failure while
  retaining the open reader, local filter and loaded content. Keep Load more for
  failed pagination, and name My work in the ready collection status.
- Return focus to the list when a refreshed collection removes the focused
  reader, while preserving any deliberate focus move to another control.

## 0.13.1 experimental — 2026-11-16

- Give Terminal, My work and Search the same toolbar, input and reader layout.
  My work refresh and Search use the shared toolbar action position; collection
  status, Cancel and Load more stay in the existing footer.
- Use the filter position as Search’s single **Search Jira…** field. Enter or
  the toolbar magnifier submits; typing and clearing only edit the draft. Keep
  local filtering for Terminal and My work, preserve source state and return
  through Issues with the visible field focused.
- Preserve the open My work reader through collection refresh when its issue
  remains available; keep it on failure/cancel and return to the list if omitted.
- Distinguish initial, loading, empty, partial and failed collection states.
  Keep footer errors concise with full details and retry guidance on hover.

## 0.13.0 experimental — 2026-11-16

- Prioritize filtered Terminal rows within the title preload limit so older
  matching keys can load. Explain idle rows with Select to load.
- Fix native render failures during automatic source adoption; defer source,
  toolbar focus and stale pin focus work to the existing native wake. Cover
  render-phase notifications and synchronous input callbacks in regression QA.
- Replace My work’s separate refresh icon with a clickable collection timestamp.
- Put an accessible Search magnifier beside its input and remove empty control
  rows, keeping loading, failure and pagination feedback.
- Use consistent arrow-only Back headers for Options, Fields and Connection;
  preserve Escape, form drafts, Apply and return focus behavior.
- Add configurable source-terminal, source-mine and source-search commands with
  optional mod-scoped Alt+1/2/3 bindings. Preserve source views and Search drafts;
  keep existing search bindings focused on the local filter.

## 0.12.1 experimental — 2026-11-16

- Keep Terminal, My work and Search icons beside the Jira Peek title at narrow
  widths; the title truncates when space is tight.
- Place compact My work refresh beside collection status, shorten the filter
  placeholder and remove repeated assignment text. Keep connection scope on one
  line with its full value in a tooltip.
- Return to the My work list through Issues or Escape, removing the duplicate
  Back control. Keep Search’s quiet Results action.

## 0.12.0 experimental — 2026-11-16

- Preserve generated credential bytes with older system libcurl, including the
  Ubuntu 22.04 baseline, without changing private files or credential scope.
- Move in-app Jira setup into the Rust executable while preserving private
  submissions, account verification and existing connection settings.
- Add Rust doctor, install, update, rollback, toolbar diagnosis/repair and
  standalone connection-cache maintenance. New REST lifecycle commands remove
  Python, jq, curl CLI and external hash-tool requirements; Git remains needed
  for release updates. Retain historical helpers for compatibility.
- Preserve the supported JavaScript/GPUI panel, personal layouts, settings,
  backups and conflict handling. Add production TLS, dependency-denial and
  cross-version acceptance checks plus reproducible setup benchmarks.

## 0.11.0 experimental — 2026-11-15

- Add My work for unresolved assigned issues and explicit Jira Search, with
  project-scoped REST discovery, bounded pages and local result filtering.
- Add accessible Terminal, My work and Search header icons, responsive layout,
  and Back navigation that preserves each source's reader and list state.
- Keep collection titles and statuses fresh independently of cached reader bodies.
  Search accepts hyphenated words as literal text and validates issue keys.
- Preserve request bounds, stale-result cancellation, permission retirement and
  rate-limit cooldowns across source and query changes. Bound inactive workspace
  state and keep Terminal discovery, Follow, pins and sessions intact.
- Report unsupported discovery on TWG without switching backends; existing direct
  issue reading remains available.

## 0.10.0 experimental — 2026-11-13

- Avoid native notifications for unchanged passive scans while preserving key
  settling, visible state transitions and the native action/focus recovery timer.
- Add an isolated local idle CPU/panel-render benchmark and richer failure
  attribution for the native Clear list/rediscovery walkthrough.
- Install a Rust runtime behind the existing JSON contract, keeping the native
  JavaScript/GPUI panel, saved configuration, REST and TWG support. REST reads use
  in-process libcurl without child utilities; no daemon is introduced.
- Package checked production binaries and third-party notices for macOS/Linux
  arm64/x86_64. Preserve the legacy bridge entry point, managed update backups,
  and executable permissions on rollback. Source builds remain available.
- Add equivalent-fixture HTTPS benchmarks with asserted request counts.
- Preserve guarded legacy shell-state cleanup and POSIX regex validation, and
  test production proxy/TLS behavior.
- Revoke cached connection data after explicit authentication rejection even when
  TWG can no longer return an identity.

## 0.9.1 experimental — 2026-11-13

- Preserve selected Pin/Unpin intent while clicks wait for the row worker or
  native wake; repeated activation before repaint cannot reverse the request.
- Retire queued issue actions when opening Options, Help or connection/field
  forms, so returning cannot apply a stale action.
- Known limit: whole-block and Markdown clipboard checks passed, but partial-drag
  text copying remains inconclusive on the tested stock host.

## 0.9.0 experimental — 2026-11-12

- Add optional `issuelinks` (Linked Issues) through the named Fields action or
  shared agent configuration, with custom labels and Body/Details/Hidden placement.
- Group embedded relationships by type/direction with Jira key actions and
  selectable summaries. Use a native disclosure with the existing chevrons,
  same-issue state retention and a bounded five/all preview. No extra linked
  issue fetches; existing layouts stay unchanged.
- Recover focus safely when refreshed links remove a control, reject retired
  disclosure actions, and preserve current focus through deferred native recovery.
- Stock herdr-app 0.1.15 disclosure names announce expanded/collapsed state;
  a separate expanded-state accessibility attribute remains unavailable.

## 0.8.3 experimental — 2026-11-11

- Prefer the installed desktop host for native QA on macOS, record its executable
  hash and version, and reject staged updates or host drift during checks.
- Let the native row wake complete queued pin/copy actions when the Promise
  worker has not resumed, preserving target checks and single execution.
- Add worker-starvation regression checks and a reliability development guide
  with primary stack references and explicit unresolved gaps.
- Known limits: intermittent blank-panel behavior remains under investigation;
  Jira rate-limit responses still use a fixed cooldown rather than Retry-After.

## 0.8.2 experimental — 2026-11-11

- Use a pointing-hand cursor on available result titles and keys, retaining
  disabled Open controls for unavailable issues.
- Fit the key's hover and focus background to its text with balanced padding.
  Long keys truncate with their full identity in the Open tooltip; copy and
  Open continue to target the complete key.
- Size each result's key independently so one long key no longer pushes status
  text away from shorter keys. Keep each issue's spacing and clipping stable
  through selection, filtering and new arrivals.
- Keep selected and ordinary rows top-aligned to remove the slight vertical
  movement of key, status and title when changing selection. No positional
  animation or new settings are introduced.

## 0.8.1 experimental — 2026-11-11

- Let the issue list grow beyond the automatic short-panel budget by dragging
  its bottom border. Resizing follows the pointer smoothly, without snapping
  during drag or release, up to four rows. Keep the chosen height for the panel
  session across filtering and reopening; fewer matches temporarily shrink it.
- Keep the resize cursor active during a drag and prevent accidental row actions.
  Page Up/Down counts complete visible rows, excluding partial rows and borders.
  Preserve room for a fixed pin and keep short panels scrollable.

## 0.8.0 experimental — 2026-11-11

- Report reconnect failures after a successful cache clear in Connection,
  keeping recovery controls usable and ignoring superseded results.
- Retire source highlighting and the unmaintained optional host patches. Jira
  Peek now targets stock hosts only and makes no renderer highlight calls. An
  existing `highlightSource` value in `fields.json` still loads as inert data;
  layouts, auto-refresh and other connections are preserved, and a later
  preference save omits it.
- Simplify Options: remove the duplicate Refresh, Copy key and Copy link rows.
  Those actions and shortcuts stay on the reader and result rows. Clear cache
  moves to Connection with its own busy and disabled states. Help and keyboard
  guidance are shorter but keep every shortcut, clipboard-safety guidance and
  draft-retaining behavior.
- Request only fields the native reader projects: metadata uses Summary plus
  `PICKER_FIELDS`, and details use Summary plus `PICKER_FIELDS` and
  `READER_FIELDS`. `PREVIEW_FIELDS` is accepted from imported configurations but
  no longer adds requests. Retire the unreachable non-native REST comment
  pagination, the legacy request-cache acceptance path and unused preview/label
  helpers. Older cache entries are refetched once. The configuration template
  drops retired settings; older `config.sh` assignments still parse as inert,
  validated data.

## 0.7.2 experimental — 2026-11-11

- Resolve the inline issue pin against the currently viewed issue when clicked,
  so retained handlers survive selection and terminal changes. Show feedback for
  unavailable actions. Keep queued row actions valid across projection changes
  while preserving source/connection boundaries and filter eligibility.
  Report stale keyboard actions too, explain unsupported pins, and clear an
  action-rejection note after a successful retry only if it is still current.
- Keep the pinned row's hover icon visible and make its persistent accent pin
  an explicit unpin control without selecting the row.
  Retain hover pin/unpin intent so an obsolete click cannot reverse the action.

## 0.7.1 experimental — 2026-11-10

- Start new terminal sources Paused. Collect unread issue keys without fetching
  issue details or metadata until selection, a deliberate filter edit, or Follow.
  Keep each source's Follow state and loading activation on return and Clear list;
  reconnect or source eviction starts fresh. Auto-refresh remains a separate opt-in.
- Put loading, queued, retry-wait and **Refreshing the issue…** feedback immediately
  left of Refresh. Remove duplicate progress below the actions, preserve the last
  fetch time in the busy tooltip, and keep failure feedback and Retry separate.
- Explain how to start reading from empty and Paused states, retaining distinct
  no-terminal, no-match, cleared-list and connection guidance.

## 0.7.0 experimental — 2026-11-10

- Fix a one-frame black flicker in the issue list. Virtual-list range work is
  now recorded during layout and processed by the panel's native timer, so
  retained row actions are not woken inside a paint frame.
- Make reader prose selectable: the title, Body field values, open Details
  values and comment bodies now support native pointer selection with
  Cmd+C/Ctrl+C copy and Cmd+A/Ctrl+A for one text block. Labels, header values,
  issue rows, Help/Options/forms and collapsed or Hidden content stay plain.
  Selection copy is silent and separate from Y, Shift+Y and Copy issue as
  Markdown. Issue text is HTML-escaped into a non-scrolling text view, so it
  cannot become Markdown, active links, images or markup. Reader shortcuts,
  Escape/back, Follow pausing and the reader focus ring are intended to remain
  active while text is selected; native interaction checks remain.

## 0.6.0 experimental — 2026-11-10

- Add **Copy issue as Markdown** to Options and the `copy-issue` command. It
  copies the viewed issue's already-loaded key, summary, URL, fetch time,
  Header fields, Body sections, Details and loaded comments as one bounded
  document. Hidden fields and empty non-comment values are excluded; comments
  are never fetched for a copy, and their loaded/loading/deferred/error states
  are named. The copied text is Peek's unescaped plain-text projection of
  untrusted Jira content. The whole payload is capped at 262,144 characters
  (Unicode code points), including one truncation marker. Clipboard feedback uses the
  accessible footer status strip, not a new reader icon or default key.

## 0.5.4 experimental — 2026-11-09

- Retain row-action views only for the native viewport instead of preallocating
  200 per panel. Release outgoing actions before replacements and avoid
  recreating dormant rows during passive refreshes, reducing pressure on the
  host's shared retained-object limit.
- Wake pending viewport actions through a panel-owned native timer, so cached
  list scrolling can populate copy/pin controls with scanning and auto-refresh
  disabled. Idle ticks do not redraw; closing cancels the timer.

## 0.5.3 experimental — 2026-11-08

- Prevent late issue failures from deleting newer cache entries or overwriting
  their diagnostics. Revalidate cached issue identity and field selection before
  projecting a response to a native panel.
- Retire denied issues consistently for REST and explicit TWG permission errors,
  including failed single-item envelopes with a zero process exit status.
- Verify scoped-token site URLs against their Cloud ID before activation and
  once per runtime connection epoch. Preserve the previous setup on mismatch.
- Reject unresolved shared state roots in the standalone cache-clear helper;
  the native Clear cache action remains scoped to its connection.

## 0.5.2 experimental — 2026-11-08

- Reject pending comments immediately when Refresh starts, including when the
  issue refresh fails. Preserve independent comment retries and connection
  revocation handling.
- Give metadata batches and issue details the same privacy filtering and
  4,096-character picker limits. Preserve the reader's 20,000-character metadata
  limit and reject oversized batches before returning them to the panel. Keep
  shared projection helpers compatible with jq 1.8.2.
- Recover abandoned empty cache locks and prevent older cache misses from
  overwriting later attempts, including when the newer attempt fails.
- Recover interrupted bundle replacement from its recorded, validated backup on
  the next mutating installer/updater invocation. Preserve edited backups and
  keep availability checks read-only.
- Validate custom field IDs consistently as `customfield_` followed by 1–12
  digits. Preserve upgrade compatibility with historical installation manifests.
- Remove unused terminal-viewer helpers and centralize issue failure, refresh
  and field-invalidation transitions in the model.

## 0.5.1 experimental — 2026-11-08

- Shorten control tooltips to actions, shortcuts and essential consequences;
  keep detailed instructions in Help and full values in data tooltips.
- Keep Follow icon-only and show the next action: pause while Following, play
  while Paused. Remove pressed styling and name the action in its tooltip.
- Remove the separate issue lookup prompt from filtering. Show No matches for
  empty results, including valid issue keys; keep direct lookup through Enter.

## 0.5.0 experimental — 2026-11-08

- Keep matching pinned issues visible once above the scrolling results. Save
  filtered-out pins for Return, and restore browsing order when unpinned.
- Reveal Copy key, Copy link and Pin only on the hovered result, with immediate
  first-click actions that preserve the preview, query and unread state. Keep
  pinned indicators and keyboard-focused controls visible; remove the selection
  checkmark. Clicking a title selects it; clicking the selected key opens Jira.
- Append new matching issues while Paused without changing existing result
  order, selection, filter, scroll or list height. Resume Follow for latest-first
  order. Explicit unread/pin/direct reading can act outside the saved filter;
  reopening Issues restores filter eligibility and rejects stale actions.
- Fix stale selected-row text on arrow/pointer navigation and recover released
  native rows after hide/reopen, Clear list and repeated pin transitions.
- Align row metadata and spacing, preserve full-width titles and 32px copy/pin
  targets, and scale rows/filter with host typography. End visible pages on whole
  rows and keep the complete title in the scrolling reader. Show the full fetched
  date and UTC time beside Refresh, wrapping at narrow widths.
- Show play while Following and pause while Paused, with explicit accessible
  state/action names. Bundle both icons in self-contained installations.
- Add the product dictionary, refresh fictional screenshots and native font/
  boundary fixtures, retain QA verification outside the gallery, and exercise the
  actual v0.4.0 installed updater against the new candidate.

## 0.4.0 experimental — 2026-11-07

- Add offline integration diagnostics for the active layout or an explicit
  source, separating bundle validation, prepared files and active configuration
  from unverified button rendering.
- Repair compatible personal tabs clones from their own source, preserving
  custom controls, imports, supporting files and the existing Peek panel ID.
  Insert the toggle immediately after Changes and keep activation explicit.
  Preserve conflicting files and reject unsupported structures with targeted
  manual guidance; retain source-drift checks and optional update integration.
- Bound toolbar-metadata and status nesting consistently across Python versions.

## 0.3.4 experimental — 2026-11-07

- Refine the native reader with aligned gutters, clearer title and metadata
  hierarchy, quieter toolbars and Help, and distinct selected issue rows.
- Keep a compact fetch time beside the issue key in short panels, with the
  full timestamp available in its accessible label, tooltip and Details.
  Scale issue rows and panel chrome with Herdr's UI font size.
- Preserve compact layouts and scrolling at higher host zoom levels.
- Replace “Fixed terminal” with “Keeping this terminal” and clarify how terminal
  reading differs from automatic issue selection and issue pinning.

## 0.3.3 experimental — 2026-11-07

- Clarify that toolbar preparation creates a personal layout which must be
  selected explicitly. Keep same-version release updates unchanged and give
  original-source repair guidance without overwriting personal layouts.
- Let independently validated code updates finish when optional toolbar
  validation fails; preserve explicit attachment checks and partial-state
  recovery. Reject generated layouts as repair sources and identify conflicts.

## 0.3.2 experimental — 2026-11-07

- Prepare the personal Jira Peek toolbar and layout during ordinary updates,
  including updates launched by older helpers. Print the layout selection
  command; preserve conflicting personal edits and custom layouts. Select
  `main-jira-peek` once to use the button.
- Publish complete integration files without overwriting personal edits; detect
  source drift and report incomplete toolbar setup separately from an installed
  bundle. Add offline `--repair-integration` and read back interrupted updates.
- Retire TTL-zero full bodies on automatic and explicit selection changes while
  preserving searchable rows, pins and unread state.
- Keep Fields drafts and visible focus when a connection is invalidated.
- Preserve the shared auto-refresh opt-in when a panel becomes idle. Resume only
  that panel; late preference writes and reloads cannot renew an expired lease.

## 0.3.1 experimental — 2026-11-06

- Isolate native caches and connection epochs by configuration folder so
  separate Jira connections cannot invalidate each other or reuse overlapping
  issue keys. Use filesystem directory identity so case aliases share cache
  invalidation without merging distinct case-sensitive folders. Preserve the
  former shared cache without reusing it.
- Keep the default key example compatible with stock Herdr: only optional
  mod-scoped F2/F5 bindings. Move custom-host entry instructions out of the
  primary workflow and state the remaining keyboard-entry limitation. Match
  stock Help and its guide image to the available controls.
- Reject duplicate layout IDs before attaching Peek. Preserve existing
  toolbar targets, personal edits, credentials, settings and unrelated keys
  when installing, updating or refusing a conflicting integration.

## 0.3.0 experimental — 2026-11-06

- Replace Issues/Back navigation with one disclosure. Preview a matching issue
  while filtering, collapse results with Enter, and retain the query and list
  position on reopening. Keep previews available in short panels.
- Remove repeated default title/status content while browsing, preserving
  custom field labels, placement and visibility. Keep the Issues control clear
  of the boxed shortcut hint; shortcuts remain in the footer and Help.
- Confirm new screen keys before collecting them and distinguish pending,
  unavailable and failed list metadata. Protect newer titles and filter matches
  from older batches after detail bodies leave memory.
- Add source-local Clear list. Suppress the fresh screen baseline, preserve
  Follow/Paused and other terminals, and prevent pending reads from refilling
  cleared state. Keep Clear cache as a separate operation.
- Preserve deliberate filtered selections when reopening Issues, retain unread
  markers for passive matching arrivals, and move focus before asynchronous
  updates replace the preview.
- Keep Comments requests bounded through field-layout changes and stop
  closed panels from restarting requests after a pending response settles.

## 0.2.0 experimental — 2026-11-05

- Make the standalone cache-clear helper invalidate pending reads even when
  its cache directory is already missing, preserving unrelated state.
- Reduce bridge overhead when parsing configuration and checking connection
  identity, including cached reads. Preserve fingerprint checks and reject
  failed hash commands before publishing a connection identity.
- Refine reader spacing and text alignment, use straight disclosure separators,
  and keep unfocused reading surfaces quiet while retaining full focus outlines.
  Align Help and Options with the reader and use consistent native chevrons.
  Let Help use the empty footer without resizing the retained reader.
- Keep Enter inside Peek; use Cmd+Enter or Ctrl+Enter to open the viewed issue
  in Jira. Lead keyboard help with the daily flow and put other actions under
  More shortcuts. Show reading/search hints for the current context.
- Add direct issue pinning: P or the inline pin toggles the viewed issue, and K
  returns to it while preserving the filter and other unread issues. Pinning a
  different issue moves the pin immediately. Keep session and cache bounds intact;
  label the separate source option Keep this terminal.
- Add a directly accessible keyboard guide, visible action shortcuts, and local
  C/D/F/N keys for comments, details, Follow and unread issues. Keep text editing
  intact and reveal focused disclosures on capable hosts.
- Pause Follow during deliberate reader entry and keyboard paging; retain focus
  when closing disclosures. Add keyboard navigation between Help topics.
- Pause Follow during Tab navigation and preserve reader focus when resuming
  Follow from a disclosure that disappears as the selected issue changes.
- Give short panels a dedicated issue list, with Enter returning to the reader.

## 0.1.0 experimental — 2026-11-04

First public release of the native herdr-app edition. The separate
[TUI project](https://github.com/hilmimuktitama/herdr-jira-peek) has its own
release history.

- Discover allowlisted issue keys from the focused terminal and read Jira
  descriptions, fields and comments in an attached native panel.
- Follow new work or pause to browse without losing selection, filters or
  reading position. Pin a source and navigate unread issues independently.
- Set up Jira Cloud API-token access inside the panel, or use an existing
  private REST/TWG configuration. Keep credentials and caches outside the mod.
- Configure reader fields through the UI or the bundled agent guide and schema.
- Install with a personal layout and toolbar toggle; preserve existing layouts,
  settings and shortcuts. Ship explicit updates, validation, backups and rollback.
- Keep temporary update checkouts free of detached Git maintenance so cleanup
  cannot race background repacking.
- Include optional source patches for host input/reading behavior and source-key
  highlighting. No patched host binary is distributed.
- Disclose AI-assisted development and practical precautions. Collaboration,
  issue reports, pull requests, feature requests and support are closed for now;
  the private vulnerability-reporting route remains available.

Requires **herdr-app >= 0.1.10** and the separate **herdr-core** `hc` executable.
See [known limitations](README.md#known-limitations), [installation](README.md#install),
and [security](SECURITY.md) before use.

Earlier private previews also used 0.1.0. Use the source installer once to move
those installations to this release; version-only update checks cannot detect
that transition. See [updates](docs/MAINTENANCE.md#update).
