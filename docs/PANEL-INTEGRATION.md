# Browse, hide and reopen Jira Peek

The header × hides an attached block, closes its overlay, or closes a Peek pane
when the tab keeps another one. The persistent toolbar toggle reopens a hidden
block. Selection, filter, Paused state and width survive. This integration uses
stock Herdr; no custom host or global shortcut is required.

On **herdr-app 0.1.12 or newer**, the mod's `"focusable": true` opt-in lets
pane navigation land on Peek and hand it the keyboard. Use `/` (or Cmd+F on
macOS), arrows and Enter once Peek owns the keyboard. In Split, Escape collapses
the rail before it leaves the reader. In Terminal, Escape returns to the
terminal you came from, or focuses another live terminal in the same tab when
that terminal is gone; in My work/Search it returns the reader to the results.
The host pane chord leaves any source. On older hosts, click Issues first.
Cmd+F only focuses the filter while Peek owns the keyboard, and `/` is the
cross-platform path. This uses stock Herdr; no custom host or global shortcut is
required, and no patched build is shipped. See the
[known limitations](https://github.com/hilmimuktitama/herdr-app-jira-peek/blob/main/README.md#known-limitations).

This guide ships as `mods/jira-peek/docs/PANEL-INTEGRATION.md` in fresh installs
and Python-updated bundles. A source checkout also keeps it at
`docs/PANEL-INTEGRATION.md`. When upgrade output or repair guidance names this
guide, use the installed copy or the
[online manual integration steps](https://github.com/hilmimuktitama/herdr-app-jira-peek/blob/main/docs/PANEL-INTEGRATION.md#manual-integration).
No source checkout is required. A Rust `manage update` run by a lifecycle that
predates this file may finish without adding it; use the online guide, and a
later source-based install adds the installed copy.

## Placement recipes

Placement belongs to the host layout. `"place": "right"` in
[`mod.json`](../mods/jira-peek/mod.json) only chooses the first dock; after that
the layout tree, `layout.show`/`hide`/`toggle` and the host's pane commands own
where Peek sits. Peek never renders a separate floating surface: it reacts to
the width and height the host gives it.

Every threshold is unit-relative. `u` is the host UI font size (13 by default).
Peek divides the measured box by the host zoom, so thresholds compare logical
pixels. At u = 13:

| Measured box | Presentation |
| --- | --- |
| width < 234 or height < 195 | Guard |
| width < 364 and height < 312 | Card |
| width ≥ 754, or width ≥ 598 with height ≤ 520 | Split |
| everything else | Stack |

Apply the rows in order: Guard wins first, and Card wins over Split. The
boundary pairs are one pixel apart: 233/234 wide and 194/195 high for Guard;
363/364 wide and 311/312 high for Card; 597/598 wide with 520 or less high,
753/754 wide, and 519/520 high for Split. The Stack panel title hides below 26u
(337/338 high). At u = 20 the same pairs are 359/360 and 299/300, 559/560 and
479/480, 919/920 with 800 or less high, 1159/1160, and 799/800.

These names change the surface, not the dock. Guard, Card, Split and Stack share
the same 7px status dot and unit-relative reader ramp, and the dot follows the
host roles: `info` for In progress, `working` for review and testing, `success`
for done, `blocked` for blocked, and muted otherwise. Card and Guard paint a
raised surface one step off the terminal background with the host `raised` role
(falling back to `surface` or chrome), a 1px border and a 12px radius inside the
host block. Card keeps a 16 px inset and one action row;
Guard keeps only the count, selected key/status and resize hint. Placement stays
with the host layout.

Frame note: 240 (the placement study's simplified host minimum), 268 (its
installed layout) and 400 (the `mod.json` default) are frames, not presentation
names. A tall 240- or 268-wide block is Stack. The installer's attached block is
360 px with min 300 and max 640
([attachment](../scripts/install-app.py)).

### Right

A block in the work row. This is Stack at the usual side width: a four-row list
budget, the hover grip on the six-pixel strip, and the full reader.

```json
{ "id": "jira-peek", "type": "block", "content": { "mod": "jira-peek" },
  "size": { "px": 360 }, "min": 300, "max": 640 }
```

### Left

The same block as the first child of the work row, before `main`. Left is not a
mirror: the host owns the divider and the header icons stay trailing.

### Bottom

A block in the work column after `main`, about 300 px tall. It becomes Split:
rail `clamp(240, 32%, 360)`, reader capped at 40em and centred, independent
scroll with no snap, no grip, a short-chrome two-row budget (up to six rows when
taller) and short chrome that drops the header-field grid before it crowds the
title and body. Short Split paints two complete 48 px rows plus one clipped
next row as a scroll cue when the rail has at least 16 px to spare; paging still
counts two complete rows. Under 26u height the shared footer is 28 px and the
rail footer is 24 px. The rail footer stays visible with the rail open
whenever its controls and footer fit, even with zero complete list rows.
At u = 13 the reader title is 20 px and the body 14 px, with 6 px reader
gaps and 16 px content-end padding;
the centered Issues band folds into the reader title row. The reader opens on
title, freshness and body, so the 300 px Split shows at least one body line. The
list, row and scroll containers hide horizontal overflow and set `min-width: 0`,
so no scrollbar paints inside the row budget. The reader ends 16 px after its
last section plus 12 px above the shared footer. Full rows are 64 px with a
key/status line, summary and assignee · updated; short rows are 48 px with two
lines and no meta. The resting list edge is transparent, and the selected fill
and 2 px accent edge hug the row at inset 0, so the rail border never clips it.

### Top

The same recipe before `main`. Same Split and short chrome; treat it as a glance
surface, because long reading belongs right or bottom.

### Compact

A 270 px wide block. Stack, not a new mode: below 26u only the panel title hides,
and the selected issue key takes the freed header slot. Below 28u the footer
drops the idle reader hint. When the loaded count and the pin return do not both
fit, the pin return replaces the count.

### Whole window

A work-area block sized to the window (`size {weight: 1}`), or a native tab.
Split at 58u (754 at u = 13). A native tab has no ×, so the tab bar closes it.

### Overlay

`mod.open` uses the `overlay` size in `mod.json` (440 × 760). The overlay closes
with × and keeps Peek's own focus; it never closes an attached copy.

### Pane

The host's pane split (`pane.split` with `direction` and `mod: "jira-peek"`)
puts Peek beside a terminal. Geometry picks Stack or Split. × closes that pane
only when the tab keeps another pane; a tab's only Peek pane keeps × off.

Hiding follows the surface, not a fixed command: an overlay closes as an
overlay, a pane closes as a pane, and a block hides only when a visible sibling
survives outside a stack. Escape and the leave binding return to the remembered
terminal, or to another live terminal in the same tab; neither guesses a
direction.

## Persistent toolbar toggle

For a source ZIP or checkout, `python3 scripts/install-app.py --check --attach`
creates the personal toolbar and a `main-jira-peek` layout together. Add
`--update` for an existing managed installation. Select the new layout with
the command printed by the installer. This preserves shipped files, existing
personal files and shortcuts. A toolbar button is not part of a bare mod-folder
copy. Ordinary updates now also prepare this integration from a compatible
`main` layout, so older installs receive it without an extra installer flag.
Preparation does not switch the active layout. Select `main-jira-peek` once
after updating; the installed version alone does not prove button visibility.
If personal files conflict or
the source layout is unsupported, the update preserves them and prints manual
setup guidance; use the steps below for that layout.

Inspect the layout you are actually using before repairing:

```sh
python3 scripts/update-app.py --diagnose-integration
# Explicit source, also usable when Herdr is closed:
python3 scripts/update-app.py --diagnose-integration workbench
```

The examples here use entirely fictional layout, toolbar and panel names.
The installed `mods/jira-peek/runtime/update-app.py` supports the same flags
without a checkout or Git/network access. It targets its own app home even
if the shell's `HERDR_APP_HOME` differs; `--app-home` overrides that choice.

Diagnostics use `herdr-app status` for the active layout, then inspect only
the relevant integration files. They report the toolbar referenced by that
layout, existing Peek panel ID, whether the source structure supports automatic
repair, any matching/partial/conflicting prepared copy and the next action.
They report configuration as managed, personal or missing. A generated personal
copy with preserved edits is reported as personal, not as a failure: its files
may differ without meaning the toggle is broken. A separate personal toolbar on
an original source layout is treated as that source and gets repair guidance.
When the toolbar's `cloned_from` metadata
is present, diagnostics also print the stock version it was derived from and the
current `herdr-app` version so a host update can prompt an intentional refresh.
They distinguish a validated installed bundle, prepared integration and the
active layout's configuration. File existence and active selection never prove
that the button visibly renders. Host errors leave active configuration
unverified. If Herdr is not running or status is unavailable, choose a source
explicitly; repair does not require a running window.

If an update installed the bundle but could not finish integration, run
`python3 scripts/update-app.py --repair-integration` from the source folder,
or `python3 "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/jira-peek/runtime/update-app.py" --repair-integration`
without a checkout. This works offline at the installed version and checks
the toolbar with Herdr. Pass the original source layout name after the flag
for a custom layout,
not its generated `-jira-peek` copy. The release updater changes no files
when already on the selected version; use explicit repair if needed.
Repair refuses missing, unmanaged or locally edited bundles. Matching complete
integration files are reused; conflicting files are preserved for manual review.
The Rust `manage integration repair` reports a personal integration as
`personal_integration_detected`, names every preserved conflicting file and
changes nothing instead of claiming an incomplete install. An existing partial file from an older installer is also
preserved because it cannot safely be distinguished from a personal edit.
Select the printed layout once repair succeeds; creating its files does not
activate it.

### Compatible personal toolbars

Explicit `--repair-integration workbench` or installer `--attach workbench`
can use the toolbar referenced by that source layout, including a personal
clone named `worktree-tabs`. The generated layout is `workbench-jira-peek`;
its separate toolbar is `workbench-tabs-jira-peek`. Stock `tabs` retains the
existing `tabs-jira-peek` name. The `sheet-tabs` toolbar of the herdr-app
**0.1.19 and newer** default `main` layout is also recognized: `--attach` on
`main` creates `main-jira-peek` with the toolbar `main-tabs-jira-peek`. The
exact selection command includes the app
home and generated layout name. Ordinary updates still prepare from `main`
and never switch the active layout; diagnose and repair your custom source
explicitly. No activation flag is included.

Automatic repair recognizes the tabs block by its ID or stock mod reference
(`tabs` or `sheet-tabs`); `cloned_from` metadata naming either can identify a
renamed block. Metadata alone cannot establish compatibility. The source must
retain the stock `find` helper, render bindings, imports and Changes control in
its returned toolbar chain. The `sheet-tabs` profile instead needs the single
`import { ..., findNode, ... } from "./sidebar.js"` line, `render(cx)`, the
`findNode(root, SIDEBAR.id)` binding line and the `panelIcons && ...` Changes
control inside the trailing `.child(h_flex()...)` group. The profile is chosen by
which anchors match exactly once; if neither matches, repair refuses and changes
nothing. Both profiles insert the same toggle (the `sheet-tabs` one calls
`findNode`).
Extra controls, handlers and additional imports are preserved. Relative import
modules and assets are copied with the toolbar, while generated editor files
are excluded. Source files, the rest of the layout, settings, credentials and
shortcuts are preserved. An existing Peek block is reused with its exact ID,
source-file props, width and initial visibility; repair never attaches a second
copy. If no block exists, adding one requires the stock `work-body` row. When that
row ends with `sheet-right-margin` (the 0.1.19+ default layout), the new block is
inserted before the margin so it sits inside the sheet margins; otherwise it is
appended.

The toggle is inserted immediately after Changes, before subsequent custom
controls. Its pressed state follows the target block's `hidden` flag, and its
action uses `layout.toggle` with that block's actual ID. Repeated repair reuses
identical generated files. Source changes during validation/publication stop
repair, including changes to supporting files or the source inventory. Conflicting
generated files and symlinks are preserved. The complete toolbar copy must pass
Herdr's native checker before explicit repair publishes it.

This is a conservative transformation of a known stock structure. Rewritten
helpers, ambiguous anchors, pre-existing Peek toggles and arbitrary JavaScript
require manual review. Diagnostics and repair explain the unsupported structure
and identify the personal toolbar and panel target for the steps below.
Shadowed stock bindings, mod-command handlers, and shortcuts or commands tied
to the source toolbar's name also require manual integration: a separately named
copy must not silently break those existing actions. Shortcut files are inspected
for this check and preserved.
Panels under hidden ancestors or stacks also require manual integration so the
existing container visibility controls are preserved. Deep or ambiguous source
syntax is refused before transformation. Toolbar metadata and status responses
are limited to 128 nested JSON containers across Python versions; an excessive
status response leaves active-layout detection unavailable.

### Refreshing a personal copy

A personal clone stays yours and is not updated with stock `tabs` or `sheet-tabs`. Its
`mod.json` may record `cloned_from: {"name": "tabs", "version": "..."}` at clone
time. Diagnose prints that origin beside the current `herdr-app` version. If the
host has moved on, diff the stock `mods/tabs/main.js` against your copy and carry
over changes you want deliberately; do not replace personal controls or point a
working layout at a generated copy without checking its panel ID. Repair
preserves the personal copy and reports the conflict instead of refreshing it.

### Manual integration

The steps below are the manual alternative for an unsupported layout. If you
used `--attach`, skip these steps. Keep block IDs unique and attach one Peek
copy per layout. The shared `tabs-jira-peek` toolbar targets one exact block ID;
layouts using different IDs need separate personal toolbar copies. The installer
refuses conflicting personal files instead of silently changing their targets.

If `tabs-jira-peek` conflicts, choose a new personal toolbar name (for example
`tabs-my-peek`) in every step below. Preserve the conflicting copy; do not
clone over it. A conflict blocks automatic repair and does not prove that
your toolbar is broken.

For the stock herdr-app **0.1.11** tabs mod, add a Jira Peek toggle beside
Files/Changes in a personal copy.

1. Clone the tabs mod using Herdr's command:

   ```sh
   herdr-app do mod.clone '{"name":"tabs","as":"tabs-jira-peek"}'
   ```

2. In `HERDR_APP_HOME/mods/tabs-jira-peek/main.js`, add `Toggle` to the
   existing `gpui-base` import. Insert this chain immediately after the
   Files/Changes buttons, before the window buttons. The stock mod already
   supplies `find`, `root`, `t`, `stop`, `settings` and `run`.

   ```js
      .when(!!find(root, "jira-peek"), el => {
        const peek = find(root, "jira-peek");
        return el.child(Toggle.new("panel-jira-peek")
          .accessibility_label("Jira Peek").pressed(!peek.hidden)
          .h(26).px(8).flex_none().rounded(6)
          .text_size(settings().ui_font_size)
          .bg(peek.hidden ? t.chrome : t.selected)
          .text_color(peek.hidden ? t.muted : t.foreground)
          .hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
          .on_mouse_down("left", stop)
          .on_change(() => run("layout.toggle", { id: peek.id }))
          .child("Jira Peek"));
      })
   ```

3. In your personal layout, change only the tabs block's `content.mod` from
   `tabs` to `tabs-jira-peek`, and keep one Jira Peek block beside the terminal:

   ```json
   {
     "id": "jira-peek",
     "type": "block",
     "content": { "mod": "jira-peek" },
     "size": { "px": 360 },
     "min": 300,
     "max": 640
   }
   ```

   If that block has a different ID, update both `find` calls above to match.

For the herdr-app **0.1.19 and newer** default layout, the toolbar is the
`sheet-tabs` mod, not `tabs`. Use the same steps with these differences. The
automated `--attach` (Python installer) was checked in an isolated, fictional
herdr-app 0.1.20 home: the toggle follows Changes, the block sits before
`sheet-right-margin`, and a repeat `--update --attach` leaves the layout
unchanged. These manual steps have not been run on a 0.1.20 host.

- Clone with `herdr-app do mod.clone '{"name":"sheet-tabs","as":"tabs-jira-peek"}'`
  and set the `content.mod` of the block with ID `tabs` to `tabs-jira-peek`.
- `sheet-tabs` has no local `find`. Replace both `find(root, "jira-peek")`
  calls in the chain with `findNode(root, "jira-peek")`; `findNode` is already
  imported from `./sidebar.js`.
- Insert the chain after the `Changes` line
  (`.when(panelIcons && enabled.includes("changes"), ...)`), inside the same
  `h_flex()` group and before the `.when(w?.buttons, ...)` window buttons.
- Add the Peek block to the `work-body` row before `sheet-right-margin`, so the
  block sits inside the margins.

Save the files. The toggle remains in the toolbar when Jira Peek is hidden,
and its pressed state reflects the layout. Try hiding with × and reopening with
the toggle. The selected issue,
filter, Paused state and width should remain in place. Files/Changes retain their own toggle.

Automatic toolbar preparation is best effort: a valid code update can finish
while toolbar setup is skipped. Explicit attachment validation fails before
code replacement. Publication afterward can leave a partial integration;
inspect before retrying. Matching partial files can be reused by repair. Code
rollback restores the bundle, not personal integration files; select your
original layout and review personal toolbar/layout copies separately. Older
helpers may lose the update acknowledgement; inspect state before retrying.

## Optional keys

The source
[keys.json](https://github.com/hilmimuktitama/herdr-app-jira-peek/blob/main/keys.json)
contains F2/Follow and F5/Refresh under `mod:jira-peek`, plus optional Alt+1/2/3
source shortcuts, a Cmd+Alt+I list/reader toggle, a Cmd/Ctrl+Shift+M direct Copy
issue as Markdown binding, and a
Cmd+Alt+Left leave binding. Merge individual entries into
your existing file; do not replace scopes or chords owned by other
mods. The installer never edits keys. Option+digit source chords can type symbols
in a focused text field on some hosts; Tab to the header icons is the always-safe
path. **? Keys → More shortcuts** reads the live binding list and shows every
`jira-peek.*` binding you add under `mod:jira-peek`, with its chord and action.
Hosts without the keys API omit that block.

For an optional visibility-only binding, stock `layout.show:<actual-block-id>`
can reveal that block in the current layout. It does not focus its filter or
reveal hidden ancestors. A hidden panel is not included in pane navigation.

The historical native input patch is retired and is not shipped or supported.
The stock focus contract from **herdr-app 0.1.12** replaces it: a focusable mod
takes keyboard focus after pane navigation and receives `focus`. The retired
`layout.focus` command is not required and stays absent from the release's key
example; Peek requires no patched host.

Do not edit shipped `tabs` or `main.json`: Herdr replaces shipped files on
startup. A personal tabs copy stays yours; review it when updating Herdr.
To remove the toolbar integration, point your personal layout back to `tabs`
before deleting `tabs-jira-peek`, and remove only the shortcut you added.

## References checked 19 November 2026

The installed **herdr-app 0.1.16** declarations add `checking()`,
`window().active`, `watchFolder().cancel()` and an `exec` timeout option. Peek
detects these at runtime; the **0.1.10** installation floor and older-host
behavior are unchanged.

- [herdr-app 0.1.13 tabs implementation](https://github.com/herdrdev/herdr-app/blob/v0.1.13/defaults/mods/tabs/main.js):
  the stock helper, render bindings and Changes control used for conservative
  integration; extra personal controls must retain that structure.
- [herdr-app 0.1.13 status implementation](https://github.com/herdrdev/herdr-app/blob/v0.1.13/src/window.rs#L3701):
  status reports the selected layout and host errors, rather than button rendering.
- [herdr-app 0.1.11 tabs implementation](https://github.com/herdrdev/herdr-app/blob/v0.1.11/defaults/mods/tabs/main.js#L79):
  visible toolbar controls toggle the native side panel.
- [herdr-app 0.1.11 mod and layout contracts](https://github.com/herdrdev/herdr-app/blob/v0.1.11/defaults/AGENTS.md):
  hidden instances stay alive, layout interaction state persists, mod commands
  reach visible copies, and shipped mods should be cloned for customization.
- [Herdr layout commands](https://github.com/herdrdev/herdr-app/blob/v0.1.11/docs/commands.md):
  `layout.hide`, `layout.show` and `layout.toggle` target layout node IDs.
- [Apple split views guidance](https://developer.apple.com/design/human-interface-guidelines/split-views):
  secondary panes can hide to free space, with toolbar and keyboard ways back.

These support a native hide/show interaction with a persistent reopening
control. No separate collapsed rail or custom visibility storage is needed.
