# Browse, hide and reopen Jira Peek

The persistent toolbar toggle hides and reopens the attached panel. In Herdr's
sheet, the header `...` menu also has **Hide Jira Peek**; like Files and Changes,
the panel has no ×. Elsewhere, the header × hides an attached block, closes its
overlay, or closes a Peek pane when the tab keeps another one. Selection, filter, Paused state and width survive. This integration uses
stock Herdr; no custom host, patched build or global shortcut is required.

Keyboard entry needs **herdr-app 0.1.12 or newer**; on older hosts, click Issues
first. Keys, focus and Escape rules are in [USAGE](USAGE.md#keyboard). See the
[known limitations](https://github.com/hilmimuktitama/herdr-app-jira-peek/blob/main/README.md#known-limitations).

This guide ships as `mods/jira-peek/docs/PANEL-INTEGRATION.md` in fresh installs
and Python-updated bundles. A source checkout keeps it at
`docs/PANEL-INTEGRATION.md`. If a Rust `manage update` ran from a lifecycle that
predates this file, use the
[online manual integration steps](https://github.com/hilmimuktitama/herdr-app-jira-peek/blob/main/docs/PANEL-INTEGRATION.md#manual-integration);
a later source-based install adds the installed copy. No checkout is required.

## Placement recipes

Placement belongs to the host layout. `"place": "right"` in
[`mod.json`](../mods/jira-peek/mod.json) only chooses the first dock; after that
the layout tree, `layout.show`/`hide`/`toggle` and the host's pane commands own
where Peek sits. Peek never renders a floating surface. It reacts to the width
and height the host gives it and picks Guard, Card, Split or Stack. Thresholds and
boundary pairs are in
[JP-045](FEATURE-DICTIONARY.md#jp-045--responsive-presentation-modes) and
`tests/presentation.test.js`. The installer's attached block is 360 px with min
300 and max 640 ([attachment](../rust-backend/src/management/integration.rs)).

| Recipe | Layout | Result |
| --- | --- | --- |
| Right | Block in the work row | Stack at the usual side width |
| Left | Same block, first child of the work row, before `main` | Stack; the host owns the divider |
| Bottom | Block in the work column after `main`, about 300 px tall | Split with a rail and short chrome |
| Top | Same, before `main` | Split; a glance surface, so long reading belongs right or bottom |
| Compact | A 270 px wide block | Stack; below 26u the panel title hides and the key takes its slot |
| Whole window | Work-area block with `size {weight: 1}`, or a native tab | Split; a native tab has no ×, so the tab bar closes it |
| Overlay | `mod.open` with the `overlay` size in `mod.json` (440 × 760) | Closes with ×; never closes an attached copy |
| Pane | `pane.split` with `direction` and `mod: "jira-peek"` | Stack or Split; × closes the pane only when the tab keeps another |

A right block looks like this:

```json
{ "id": "jira-peek", "type": "block",
  "content": { "mod": "jira-peek" },
  "size": { "px": 360 }, "min": 300, "max": 640,
  "focus": { "border": { "width": 1, "color": "accent" } } }
```

Set `"props": { "bare": true }` inside `content` for a block inside the stock
sheet on herdr-app 0.1.19–0.1.21.

Hiding follows the surface: an overlay closes as an overlay, a pane as a pane,
and a block hides only when a visible sibling survives outside a stack. Escape
and the leave binding return to the remembered terminal, or to another live
terminal in the same tab.

## Persistent toolbar toggle

From a complete source checkout with matching [runtime assets](USAGE.md), run
`jira-peek-bridge manage install --source-root "$PWD" --check --attach` using
the platform executable in `.release-runtime`. This creates the personal
toolbar and a `main-jira-peek` layout together. Add
`--update` for an existing managed installation. Select the new layout with
the command printed by the installer. This keeps shipped files, personal files
and shortcuts. A bare mod-folder copy has no toolbar button. Ordinary updates
also prepare this integration from a compatible `main` layout but never switch
the active layout: select `main-jira-peek` once after updating. If personal
files conflict or the source layout is unsupported, the update preserves them
and prints manual guidance; use the steps below.

For 0.12.0 and newer, use `runtime/jira-peek-bridge manage integration diagnose`
and `repair` as described in
[MAINTENANCE](MAINTENANCE.md#repair-the-toolbar). Follow the [upgrade steps for
older installations](MAINTENANCE.md#older-installations) before repairing a
Python-era installation.

- Diagnostics use `herdr-app status` for the active layout, then report the
  toolbar, Peek panel ID, whether automatic repair is supported, any
  matching, partial or conflicting prepared copy, and the next action.
  Configuration is managed, personal or missing. A personal copy with
  preserved edits is not a failure. If the toolbar has `cloned_from` metadata,
  the stock version and the current `herdr-app` version are printed.
- File existence and active selection never prove that the button renders.
  If Herdr is not running, choose a source explicitly.
- Repair works offline at the installed version. It refuses missing,
  unmanaged or locally edited bundles, reuses matching files, and preserves
  conflicting or partial files for manual review. Pass the original source
  layout name after the flag, not its generated `-jira-peek` copy. Select the
  printed layout afterwards; creating its files does not activate it.
- The release updater changes no files when already on the selected version;
  use explicit repair instead.

### Compatible personal toolbars

`--repair-integration workbench` or `--attach workbench` can use the toolbar
referenced by that source layout, including a personal clone such as
`worktree-tabs`. The generated layout is `workbench-jira-peek` with toolbar
`workbench-tabs-jira-peek`. Stock `tabs` keeps the name `tabs-jira-peek`. The
`sheet-tabs` toolbar of the herdr-app **0.1.19 and newer** default `main`
layout is also recognized: `--attach` on `main` creates `main-jira-peek` with
the toolbar `main-tabs-jira-peek`. No activation flag is included.

Automatic repair identifies the tabs block by its ID or stock mod reference
(`tabs` or `sheet-tabs`), or by `cloned_from` metadata, but metadata alone does
not establish compatibility. The source must keep the stock `find` helper,
render bindings, imports and Changes control. The `sheet-tabs` profile instead
needs the single `import { ..., findNode, ... } from "./sidebar.js"` line,
`render(cx)`, the `findNode(root, SIDEBAR.id)` binding and the
`panelIcons && ...` Changes control inside the trailing `.child(h_flex()...)`
group. The profile is chosen by which anchors match exactly once; if neither
does, repair refuses and changes nothing.
On herdr-app 0.1.21, the hidden-tab count opens the stock `sheet-tabs` popup
from the generated toolbar.

Extra controls, handlers and imports, relative modules and assets, settings,
credentials and shortcuts are preserved. An existing Peek block is reused with
its exact ID, props, width and visibility; repair never attaches a second copy.
On the stock herdr-app 0.1.19–0.1.21 layout, a new attachment adds a
resizable column inside `sheet`, after the Files/Changes panel. The column
owns the public ID `jira-peek`, width and visibility. Its only child,
`jira-peek-view`, uses `props.bare` and, like Files and Changes, no focus border.
With gaps off, the three surfaces share the sheet. With gaps on, Peek uses
the same background, corner and padding settings as Files and Changes.
Herdr squares a rounded container while a block inside it has a visible focus
border, so do not add one. Peek paints no ring in the sheet either: the host
does not report when a side panel loses focus, so a ring would blink or stick.
The terminal's program color stays local to the terminal.
The stock stack keeps its active child when Peek closes.

Other supported layouts keep the single block in `work-body`, before
`sheet-right-margin` when present or at the end otherwise. Repair upgrades
an earlier generated layout only when its bytes match the old generator.
The toggle follows Changes and uses the target column or block's ID and hidden state.
The toolbar copy must pass Herdr's native checker before repair publishes it.

Rewritten helpers, ambiguous anchors, existing Peek toggles, arbitrary
JavaScript, shadowed stock bindings, mod-command handlers, shortcuts tied to
the source toolbar's name, and panels under hidden ancestors or stacks need
manual integration. A separately named copy must not silently break existing
actions. Status responses and toolbar metadata are limited to 128 nested JSON
containers.

### Refreshing a personal copy

A personal clone stays yours and is not updated with stock `tabs` or
`sheet-tabs`. Its `mod.json` may record `cloned_from: {"name": "tabs",
"version": "..."}`. Diagnose prints that origin beside the current `herdr-app`
version. If the host has moved on, diff the stock `mods/tabs/main.js` against
your copy and carry over changes deliberately. Repair preserves the personal
copy and reports the conflict instead of refreshing it. A generated
`tabs-jira-peek` (or `-tabs-jira-peek`) toolbar is eligible if its bytes match
what an earlier Jira Peek generated from the current stock toolbar. Repair
and attach replace it atomically and print `Updated`. An exact match for
the earlier generated layout is also eligible
for an atomic update to the new block styling. Any other difference, including
a stock toolbar that changed since the copy was generated, stays a preserved conflict.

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
   existing `gpui-base` import and `svg` to the `gpui-kit` import. Insert this chain immediately after the
   Files/Changes buttons, before the window buttons. The stock mod already
   supplies `find`, `root`, `t`, `stop`, `settings` and `run`.

   ```js
      .when(!!find(root, "jira-peek"), el => {
        const peek = find(root, "jira-peek");
        return el.child(Toggle.new("panel-jira-peek")
          .accessibility_label("Jira Peek").pressed(!peek.hidden)
          .h(26).px(8).flex_none().rounded(6)
          .text_size(12)
          .bg(peek.hidden ? t.chrome : t.selected)
          .text_color(peek.hidden ? t.muted : t.foreground)
          .hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
          .on_mouse_down("left", stop)
          .on_change(() => run("layout.toggle", { id: peek.id }))
          .child(h_flex().gap(5).items_center()
            .child(svg("mods/tabs-jira-peek/peek.svg").size(14)).child("Jira Peek")));
      })
   ```

   The icon is a file in your clone, not in the Jira Peek bundle. Save this as
   `HERDR_APP_HOME/mods/tabs-jira-peek/peek.svg`:

   ```svg
   <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4H5.5v16H8"/><path d="M16 4h2.5v16H16"/><path d="M8.4 10.6Q12 7.6 15.6 10.6"/><circle cx="12" cy="13.6" r="2.3" fill="currentColor" stroke="none"/></svg>
   ```

3. In your personal layout, change only the tabs block's `content.mod` from
   `tabs` to `tabs-jira-peek`, and keep one Jira Peek block beside the terminal:

   ```json
   {
     "id": "jira-peek",
     "type": "block",
     "content": { "mod": "jira-peek", "props": { "bare": true } },
     "size": { "px": 360 },
     "min": 300,
     "max": 640,
     "focus": { "border": { "width": 1, "color": "accent" } }
   }
   ```

   If that block has a different ID, update both `find` calls above to match.

For the herdr-app **0.1.19 and newer** default layout, the toolbar is the
`sheet-tabs` mod, not `tabs`. Prefer `--attach main` for the rounded panel and pane-gap options.
For a manual single-block variant, use these differences.

- Clone with `herdr-app do mod.clone '{"name":"sheet-tabs","as":"tabs-jira-peek"}'`
  and set the `content.mod` of the block with ID `tabs` to `tabs-jira-peek`.
- `sheet-tabs` has no local `find`. Replace both `find(root, "jira-peek")`
  calls in the chain with `findNode(root, "jira-peek")`; `findNode` is already
  imported from `./sidebar.js`.
- Insert the chain after the `Changes` line
  (`.when(panelIcons && enabled.includes("changes"), ...)`), inside the same
  `h_flex()` group and before the `.when(w?.buttons, ...)` window buttons.
- Add a bare Peek block inside the `sheet` row after `panel`. Keep the Files/Changes stack intact. A single block cannot take rounded corners from the pane-gap options.

Save the files. The toggle remains in the toolbar when Jira Peek is hidden,
and its pressed state reflects the layout. Try hiding with
**Hide Jira Peek** in the `...` menu (or ×) and reopening with the toggle. The selected issue,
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
holds optional `mod:jira-peek` bindings (see [USAGE](USAGE.md#keyboard)). Merge
individual entries into your existing file; do not replace scopes or chords
owned by other mods. The installer never edits keys. Option+digit source chords
can type symbols in a focused text field on some hosts; Tab to the header icons
is the always-safe path.

For a visibility-only binding, use `layout.show:<target-id>` with the
generated sheet column ID or the standalone block ID. Showing that node
leaves focus unchanged and hidden ancestors hidden. Pane navigation skips
a hidden panel. The historical native
input patch and the `layout.focus` command are retired; Peek needs no patched
host.

Do not edit shipped `tabs` or `main.json`: Herdr replaces shipped files on
startup. To remove the toolbar integration, point your personal layout back to
`tabs` before deleting `tabs-jira-peek`, and remove only the shortcut you added.

## References

- [herdr-app 0.1.13 tabs implementation](https://github.com/herdrdev/herdr-app/blob/v0.1.13/defaults/mods/tabs/main.js):
  the stock helper, render bindings and Changes control used for conservative
  integration.
- [herdr-app 0.1.13 status implementation](https://github.com/herdrdev/herdr-app/blob/v0.1.13/src/window.rs#L3701):
  status reports the selected layout and host errors, not button rendering.
- [herdr-app 0.1.11 mod and layout contracts](https://github.com/herdrdev/herdr-app/blob/v0.1.11/defaults/AGENTS.md):
  hidden instances stay alive, mod commands reach visible copies, and shipped
  mods should be cloned for customization.
- [Herdr layout commands](https://github.com/herdrdev/herdr-app/blob/v0.1.11/docs/commands.md):
  `layout.hide`, `layout.show` and `layout.toggle` target layout node IDs.
