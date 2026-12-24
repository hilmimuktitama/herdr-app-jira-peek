# Jira Peek product and feature dictionary

This is the product contract for the current working source: what users can rely
on, and why. It does not copy values that code owns (pixel sizes, constants, key
chords, URLs). Where a test pins a rule, the entry names the test; where another
document owns a rule, the entry links there. **Optional host extension** and
**development only** are marked. A preservation rule is a requirement, not proof of
release or validation.

The [README](../README.md) explains daily use, [USAGE](USAGE.md) is the user
guide, and the [agent guide](AGENT-GUIDE.md) specifies configuration, commands and
presentation geometry. Feature IDs are stable: keep an ID when wording or
implementation changes, give a new capability a new ID, and retire an ID
explicitly instead of reusing it.

Start with the [vocabulary](#vocabulary), then use these groups:

- [Discovery and reading intent](#discovery-and-reading-intent): JP-001–013.
- [Navigation and host integration](#navigation-and-host-integration): JP-014–018; JP-019–020 retired.
- [Connection and configurable fields](#connection-and-configurable-fields): JP-021–025.
- [Data loading, freshness and privacy](#data-loading-freshness-and-privacy): JP-026–035.
- [Clipboard output](#clipboard-output): JP-041–042.
- [Feedback and alerts](#feedback-and-alerts): JP-047.
- [Installation, updates and evidence](#installation-updates-and-evidence): JP-036–040.
- [State lifetimes](#state-lifetime-reference) and [change preservation workflow](#change-preservation-workflow).

The installed [Rust runtime](../rust-backend/README.md) implements JP-022–035
behind the existing JSON contract. Rust bridge tests cover that contract directly.
Transport checks use fictional proxy, netrc and certificates and do not establish
compatibility with every libcurl/TLS version.

## Vocabulary

| Term | Meaning in Jira Peek |
| --- | --- |
| Jira Peek / Peek | The native GPUI Jira reader mod, ID `jira-peek`. The separate Herdr TUI edition has independent behavior and releases. |
| herdr-app | Desktop UI/mod host; requires **0.1.10 or newer**, never `1.10.0`. Keyboard pane entry needs 0.1.12+. Newer optional APIs are feature-detected with safe fallbacks; terminal link previews need 0.1.17+. |
| herdr-core / hc | Separate terminal backend and CLI. `hc` must be on PATH; no numeric core minimum is enforced. |
| Panel copy | One running instance of Peek. Copies share saved preferences and keep separate session state. |
| Attached panel / overlay | A block in a personal layout / a separately opened mod surface. Hiding one must target the correct surface. |
| Source | Terminal, My work or Search workspace view. Terminal sessions use exact live terminal addresses (with machine identity); collections have none. Manual lookup can exist without a terminal. |
| Connection | Selected private configuration folder and its validated Jira/backend context. Field entries match configuration directory and browse origin; disk namespaces use directory filesystem identity. |
| Project allowlist | Configured project keys eligible for requests. It grants no Jira permission and does not redact locally read terminal text. |
| Metadata / projection | Searchable key, summary, status and configured picker values, kept independently of full bodies. |
| Logical selection / actionable issue | The source's retained reading target / the issue currently eligible for visible actions. Filtering can exclude a logical selection. Unread navigation and pin return can deliberately read outside the retained query. |
| Text selection | A native pointer selection inside reader prose. It is silent and separate from logical selection; a right-click in the same selected text block offers local copy actions and grants no action on another issue. |
| Following / Paused | Whether discoveries may change selection. Paused still scans and collects unread keys. |
| Unread / +new | Collected arrivals not yet deliberately acknowledged. Reading one does not acknowledge all. |
| Issue pin | One temporary return-to issue key per terminal source and connection. P and K operate on it. |
| Keep this terminal / source pin | Keeps discovery on one terminal while focus moves elsewhere. The commands `pin`/`unpin` operate on it. |
| Fetch time | Timestamp of the fetched payload, including disk-cache hits. It is not proof of current Jira state or access. |
| Epoch / generation | Internal invalidation identity used to reject results from a previous connection or cache state. |
| Prepared / active / rendered integration | Personal files exist / host selects that layout / a native inspection confirms the button is visible. Separate claims. |

## Discovery and reading intent

Code: [model](../mods/jira-peek/model.js), [controller and UI](../mods/jira-peek/main.js).
Tests: `tests/model.test.js`, `tests/controller.test.js`, `tests/view.test.js`.

### JP-001 — Passive screen discovery

Read the focused live terminal through `hc read --lines 0`. Collect uppercase Jira keys from allowlisted projects only, at most 512
characters each; an overlong token is ignored before settling, retention or a metadata batch, so it cannot invalidate the batch.
The latest visible key is the Follow target. Keep exact machine-qualified identity. Never send terminal input, scroll or move
focus because of discovery. Unchanged scans never authenticate or refetch Jira, and the panel is notified only when a scan
changes its presentation.

Decision: herdr-app 0.1.19+ `terminalRows` (evaluated on 0.1.20) is not adopted: view-local rows lose soft-wrap continuity when the
pane view is narrower than the terminal, so Scan screen and Read history keep `hc read`.

Pinned by `tests/controller.test.js`: "JP-001: passive scans keep the preview, and an in-flight read does not repaint
Options or disable Scan".

### JP-002 — Screen-key settling

A new key needs two observations at least 250ms apart; one scan can schedule one extra confirmation, never a polling loop. History and
direct lookup bypass settling. Only a key within the 512-character bound becomes a candidate, so an overlong token never settles.
Polling can miss short-lived keys, and a stable fragment can still be collected.

Pinned by `tests/model.test.js`: "JP-002: a new key settles only on a second observation at least 250ms after the first".

### JP-003 — Scan screen and Read history

Options offers deliberate screen scanning and up to 200 history lines. History never scrolls or sends input and may be absent on
alternate screens. Both use the 512-character key bound (JP-001); an overlong token is ignored. Manual scans work when automatic
scanning is off; an explicit scan queues behind an in-flight read. Progress reads as a footer cue
(`Reading history…`, also while queued). A completed read says `History read.`, an absent or failed read says
`No history available.`, and none of them takes the bottom alert (JP-047).

Pinned by `tests/controller.test.js`: "queued History and screen reads serialize without losing the fresh screen".

### JP-004 — Following and deliberate reading

The text readout yields to counts and actions in a narrow rail. Stack needs 28u, or 32u with both unread keys and
a filter. Split needs 22u of rail width, or 26u when filtering. The Follow control remains available.

New sources start Paused and inactive. Unread keys are collected with no Jira issue or metadata request until Follow,
deliberate selection (including lookup and +new) or a filter edit activates loading. Query restoration, opening Issues and
passive previews never activate a source. Activation survives Clear list and source return, resets on connection reset or
source eviction, and is session-only and separate from Follow and saved auto-refresh.

The icon-only Follow button shows the next action (pause while Following, play while Paused). Following selects the latest
visible confirmed key. Selection, filtering, reader interaction, Tab traversal and keyboard reading pause Follow. While
Paused, matching arrivals append without growing the viewport or acknowledging unread issues. Resuming Follow chooses the
latest observation, clears the query and acknowledges unread. If that cleared a filter, a transient bottom
alert (`Filter cleared`) offers **Undo** (query, selection, unread set and Paused state) until dismissed, expired, edited or source-switched.
Expiry pauses while **Undo**, **Dismiss message** or the scrolling message holds the keyboard, and the alert retires once focus leaves (JP-047).
When keys exist but nothing is selected, guide the user to select an issue or resume Follow. Move focus out of a disclosure
before a selection change removes it.

Pinned by `tests/model.test.js`: "new sources start Paused with stable unread arrivals; activation and Follow restore
independently". `tests/view.test.js`: "resuming Follow over a non-empty filter offers Undo toast that restores query,
selection, unread set and Paused state".

### JP-005 — Unread navigation

While Paused, arrivals stay unread. **+new**, N or `unseen` reads and acknowledges one issue and keeps Paused and the query. The badge
sits beside Issues in Stack and at the leading edge of the Split rail footer. The separate Issues count describes loaded results. Passive previews never acknowledge arrivals.

Pinned by `tests/view.test.js`: "new arrivals open one unread issue despite a later known key and preserve Paused and the filter".

### JP-006 — Source sessions and Keep this terminal

Switching terminals restores separate keys, selection, query, unread state, Follow state and issue pin. Keep this terminal
retains the exact source while other tabs take focus. Remote sources use local Jira credentials and requests.

When `herdr.agents()` or `panes()` reports a matching program and branch or tab name, the chip shows
`<program> · <branch-or-tab>` with a live status dot and focuses that pane on click; otherwise it shows **Keeping this
terminal** and focuses nothing. A finite `since` on the agent entry (herdr-app 0.1.19+) adds a compact age such as
`done · 4m`.

Pinned by `tests/view.test.js`: "pinned terminal source chip derives agent/branch label with status dot, focuses pane on
click, and falls back safely". `tests/model.test.js`: "switching terminals retains each reading session and never mixes
keys".

### JP-007 — Clear list

Forget only this terminal's keys, query, unread state and issue pin. Keep Following/Paused, Keep this terminal, other
sources, settings and disk caches. A fresh post-clear complete screen sets the suppression baseline: visible keys stay
ignored until seen absent and then reappearing. Incomplete or over-200-key baselines wait for a smaller complete screen.
Explicit Scan screen, history and lookup can restore old keys. While the baseline reads, the empty list titles itself `Clearing list…`
with no second line; a busy or failed read says `Screen too busy. Use Read history or enter a key.` or `Couldn’t read the screen. Scan again.`
Pre-clear responses are rejected without freeing their
occupied request slots early. The header More menu offers the same **Clear list** with one shared handler and
availability; it is absent for My work, Search, manual lookup, demo and panels without a terminal source.

Pinned by `tests/controller.test.js`: "clear retires old screen/history and waits for a post-clear baseline in both Follow
states".

### JP-008 — Issues list and local filtering

My work filtering is local. Search uses the same input position for its submitted query (JP-043), with no local filter.
Expanding Issues focuses the filter. With a local query, the Issues badge reads matches/loaded even while collapsed.
The list uses its native scrollbar without adding a scroll indicator to the Issues header. The automatic viewport ends on whole rows. The first nonempty batch sets the initial page size.
If Herdr retires a row during layout, paint its issue text immediately and restore the controls on the next native wake.
The field carries a **Filter** or **Search** mode word, so local filtering and remote Jira search never share an unlabeled input.
Dragging the Stack grip still sets an exact height (JP-010 owns where a drag ends). All search words match loaded keys, titles, statuses and configured picker values. A
matching selection or the first result previews at once. A matching pin stays at the top while the list scrolls; a
nonmatching pin stays saved without bypassing the filter. Arrows and clicks preview with the list open; Enter collapses it.
Reopening keeps query and position. A filtered-out selection cannot own copy/open/refresh or hidden body requests. Unread,
pin-return and direct-lookup entry can read outside the saved query.

Show No matches for an empty result, even for a valid issue key, with no lookup prompt. Terminal empty states keep a title and at most
one short line that adds something the title does not (`Keys from this terminal appear here.`, `Enter a key or scan the screen.`,
`Focus a terminal or enter a key.`, `Try another filter or enter a key.`, `Scan screen or Read history to restore.`). Keep loading, failed and unavailable
titles distinct; missing metadata does not prove an issue is absent. Idle rows say Select to load and never imply a running
request. Row actions keep preview, query and unread state.

Pinned by `tests/view.test.js`: "excluded selections cannot be copied, opened or manually refreshed through any action
path".

### JP-009 — Direct issue lookup

This key/URL path belongs to Terminal; remote key discovery uses Search (JP-043). Look up an allowlisted key or HTTPS `/browse/KEY` URL
on the configured origin, also without a terminal. Reject foreign origins, URL credentials, keys longer than 512 characters and
disallowed projects before any request. The configured base must parse as a bare HTTPS origin: Rust and the JS link parser reject
userinfo, a path, query or fragment, an unclosed IPv6 literal, and an empty or out-of-range port. Rust `JIRA_BASE` trims trailing
slashes and accepts the normalized origin, while the stored `fields.json` base is strict and rejects a trailing slash.
Invalid input keeps the selection. Enter commits an explicitly previewed result; an unknown key needs explicit lookup with Enter.

Pinned by `tests/controller.test.js`: "invalid explicit lookups preserve selection and never request the rejected key".

### Visual and layout invariants (quick reference)

Non-negotiable visual rules enforced across `mods/jira-peek/main.js` and `tests/view.test.js`:

| Contract | Rule | Scope |
| --- | --- | --- |
| JP-004 | `Following` / `Paused` stays a quiet, non-interactive readout (no pill border or fill) | `jira-follow-state` |
| JP-006 | Pinned terminal source renders as a clickable chip with live status dot | `jira-pinned-source` |
| JP-010 | Resting Stack list is completely frameless (no border or tinted fill); focus ring is an overlay; type floor is `max(11, u - 2)` | `jira-compact-results`, `jira-list-resize` |
| JP-011 | Reader disclosures (`Comments`, `Details`, `Linked Issues`, header fields) share the flush reader gutter with no padded card insets | `comment-*`, `jira-details-fields`, `linked-row-*`, `jira-header-fields` |
| JP-024 | Linked Issues rows stay dense with the shared 7px role dot (no status chip, no boxed card); Fields editor drafts use bordered surface cards | `linked-row-*`, `edit-field-*` |
| JP-043 | Header sources use 32px icons beside the title with tooltips and accessible names at every width | `jira-workspace-sources`, `source-*` |
| JP-047 | Bottom alerts carry only errors, warnings and actionable Undo; routine success confirms on its own control or in the footer cue and is never floated; an occupied collection status keeps its Partial, filter, Loading or Retry text and action beside a compact check-mark cue; the alert is one compact message with a severity icon for warnings and errors, Undo for reversible actions and a trailing × **Dismiss message**; expiry pauses while its control holds focus, and only a really overflowing message joins the tab order | bottom alert, inline copy checkmark, `jira-peek-cue`, `jira-peek-alert-message` |
| JP-045 | Mode thresholds (`Guard`, `Card`, `Split`, `Stack`), row heights (64px / 48px) and footer heights (28px / 24px) remain unit-relative | `presentationMode` |

### JP-010 — Issue reader and responsive presentation

One geometry contract picks one of four presentations from the measured logical size in host units `u`. JP-045 owns the
thresholds. Row budgets, footers, insets and the type ramp live in the code and tests: `MAX_LIST_ROWS` and
`MAX_RESULT_ACTION_ROWS` in `mods/jira-peek/main.js`, `mods/jira-peek/model.js`, `tests/presentation.test.js` and
`tests/view.test.js`. Users and designers notice these promises, so change them only on purpose:

- Type never drops below an 11px floor (`max(11, u - 2)` for metadata).
- Long reader prose uses 1.6 leading, or 1.5 in a dense Split strip. Details labels and state notes use the meta step, and linked rows and attachment names use the reference step.
- Full Stack and Split rows are 64px; short Split rows are 48px. The identity/action row and its targets are 32px.
- Footer is 28px and rail footer 24px under 26u height; Stack shows 4 rows, Split 6, short Split chrome 2.
- Split rail is `clamp(240, 32% of width, 360)`; the reading column caps at 40u.
- Card keeps a 16px inset and fits 234 x 195 at u=13; its title measure caps at 18u.
- Guard keeps a 32px title header and a resize hint 12px from the bottom; it fits 220 x 180.
- Attached Stack and Split blocks with `props.bare` inherit the host sheet surface and use a 32px borderless header and a quiet footer. A 14px inset aligns the title, rows and reader with Files and Changes. The title uses medium weight at 12.5px with the default 13px UI font. Like Files and Changes they paint no focus ring; the selected row and footer hints mark keyboard use. Pointer interaction keeps the footer hints available. Hiding or leaving the panel clears its focus cues and blurs its native inputs.

- **Guard**: collection count, selected identity, resize hint, and one Set up Jira target when no connection exists.
- **Card**: one issue with key, status, title, freshness, at most three configured header values, and Open / Copy key / Pin.
- **Split**: fixed rail beside a capped reading column.
- **Stack**: list above reader.

Card and Guard replace the whole surface (no filter, list, reader or shared footer) on a raised surface, so the terminal fill
never shows around a bare title bar.

Reader. Show the selected issue's identity, title, complete bounded description and actions. A slow issue shows its known title
but never borrows another issue's description. The identity/status/actions row stays fixed; the reader scrolls title, freshness,
body, configured header fields, then Details, and restores its offset across Options/Help/Fields when the host has
`ScrollHandle`. The reader's own vertical scrollbar is a named overlay bar that follows the host theme's scrollbar
visibility, so a thumb never covers prose that fits; it adds no height and keeps the reader's id, focus and scroll handle. A Stack below 380px, or too short for its fixed chrome and a readable body, scrolls list and reader
together and shows no separate reader bar. Stack and Split results use a muted label and a 7px status dot. Herdr’s selected fill marks the active row independently of keyboard focus. Reader, Card and Guard status uses a soft chip with a 16% tint of the host theme role behind a dot and a foreground sentence-case label, never a
hardcoded brand colour; done-group dots are hollow rings so Done stays distinct from In progress where both are blue. Done matches
whole `done`, `closed` or `resolved` words with immediate negations: Undone, Unresolved, Disclosed and Not done are not done, while
Won't do - closed and Done - on hold stay done. A muted
note above the body says `Shortened.` or `Partly shown.` (unsupported content wins; one note, never both). A selection outside the
filter paints only `Outside filter` (or `No matches`) and **Clear filter**. With a list but no selection, a Paused reader says
`Paused` and `Select an issue or press F.`; collections and Following say `Select an issue`.

The header **More** card sits in a full-width row inside a backdrop that starts at the header's bottom edge, right-aligned under
the ellipsis. It stops its own presses; a press outside or Escape dismisses it. A press in another pane also dismisses the header, row and selection menus and keeps focus in that pane. The backdrop never covers the header, and the
card never uses an absolute trailing inset, because the host can collapse that inset to the leading edge
([evidence](screenshots/README.md#header-more-menu)).

List rows. A row sizes its key independently, so long-key arrivals and filtering never widen other rows, and a key keeps its width and status position when selected, hovered or pinned. Painted identity and action targets must agree after hide/reopen, Clear list, lookup and pin changes. Render never notifies, focuses, restores input or starts requests; it can only queue work for a native wake that re-reads live state first.

Stack. Dragging the resize grip below the list overrides the automatic row budget (one to four rows) for the panel session; the choice survives filtering, collapse/reopen and hide/reopen, and a click or wobble never replaces it. Short panels scroll list and reader together.
A drag ends on release. Where the host reports pointer events for the whole window (optional host extension), the drag also continues past the
panel edge, for example over a terminal. After a release outside the window, the next move without the left button ends the drag at the last dragged height,
not at the position where the pointer came back. Hiding the panel also ends the drag. Other hosts end the drag when the pointer leaves the panel. Window handlers belong on the root
element and exist only during a drag, because they run for every pointer move in the window.

Split. I returns to the rail and the next I collapses it, leaving an Issues control in the reader title; Escape also collapses the rail before leaving the reader (JP-014). Rail rows are a quiet key/status index: Copy, Open, Refresh and Pin live only in the reader title, and the rail footer never shows an invented total.

Card. One issue, falling back to the first current match without selecting it. Open/Copy key/Pin keep the rendered reader lease, so a stale Card action is rejected. There is deliberately no n/N position. Enter opens the issue in Jira only when Open is available; other plain keys never reach a hidden list. A configured date in the meta line keeps its field label, so the fetch stamp and updated stamp are never two unlabelled dates.

Guard. Consumes every plain key except Tab/Shift+Tab and Escape, paints no More menu, and changes no selection, filter, Follow or
list state. Escape closes its overlay. Its hint names the unit-relative minimum that leaves Guard; that size resolves to Card.

Pinned by `tests/presentation.test.js`: "statusColor separates progress, review and done roles with legacy fallbacks". `tests/view.test.js`: "Card is one issue with its own actions, meta line, hint and no shared footer", and for list resize "a window-tracked list resize continues past the panel edge and ends on a window release", "a release outside the window keeps the last dragged height on the next move" and "hosts without both window mouse events keep the panel-bound resize".

### JP-011 — Details and Comments disclosures

Reader disclosures use flush rows: label and expanded content share the reader gutter (no padded card insets around Details,
Comments, Linked Issues or the header-field grid). A shortcut hint is a subtly raised boxed keycap (`C`, `D`; `L` for Linked
Issues). Details shows the number of visible fields and explains when there are none. Details labels and its empty, loading and failure notes use the meta step, so body prose stays the loudest text. It is the reader's last section, after the body and header-field grid; it shows configured secondary fields only
(the fetch time lives once, under the title, and Details adds no second row or gap), and Comments shows discussion with a
20px author-initial badge and a bottom hairline between entries. Comment author display names use the single-line projection,
so U+2028/U+2029 collapse to a space.
A partial Comments list adds one muted line: `More in Jira.`, or `M comments in Jira.` when none loaded. Both pause Follow, survive a same-issue
refresh, and reset for another issue or source. C/D/L respect visibility and placement and reveal and focus the disclosure on
capable hosts. The description stays readable while comments load, are empty or fail. Linked Issues (JP-024) starts open and
closes first on Escape.

Pinned by `tests/view.test.js`: "flush disclosure rows have no w_full and other row buttons keep it, also in the disabled
focus wrapper".

### JP-012 — Copy, Open in Jira and feedback

Right-click a result or the reader identity to open the same issue menu. A right press on selected reader prose opens the selection menu instead (JP-042), and prose without a selection opens neither menu. Shift+F10 opens the issue menu for the actionable selection in the list or reader. A reader action must still match the current issue when invoked. Escape restores focus to the originating region. Inputs keep their own shortcuts.

Click the issue key to open it; Y copies it and Shift+Y copies its link. B (also Copy branch name in the row menu, the compact header More menu and the palette command `copy-branch`) copies `KEY-summary-slug` from the row summary alone, so it works before details load. `issueBranchName` in the model builds it: the allowlisted key as Jira returns it, then the summary folded with Unicode NFKD, combining marks dropped, lowercased and cut to `[a-z0-9]` words joined by hyphens, with the whole name at most 60 characters, cut at a word (a single longer first word is hard cut). A summary with no usable text yields the key alone, and the result always passes `git check-ref-format`.
The 60-character cap is a hard limit: a key that already exceeds it yields no branch name, never a truncated key. The row-menu and More entries show the host's stock `mods/workspace-chrome/git-branch.svg` when `readTextFile`/`appHome` can read it (probed once at init, never during render) and the copy icon otherwise; the bundle ships no branch icon, because an installed updater accepts only the `mods/jira-peek` file set compiled into it. It adds no hover glyph, never sends terminal input and follows the same lease, allowlist, filtered-out, stale-row and Card/Guard rules as Y. Open in Jira and Cmd/Ctrl+Enter open the
actionable viewed issue through a link validated against the configured origin. Actions target the viewed issue during a
pin detour. Held browser chords never open repeated tabs.

Queued selected-issue actions keep their lease: a change of selection, filter eligibility, source, connection or auxiliary screen rejects them with visible feedback, never a silent drop. Explicit row actions validate the clicked key against current rows and the allowlist.

Copy is confirmed near the action that ran it: Copy key and Copy link show an inline checkmark in the host's accent, and
those controls keep their pressed state while the copy runs. Other copies — branch name, Copy as Markdown, and the selection
menu's Copy and Copy as quote — confirm with one compact footer cue. None floats or takes the bottom alert (JP-047). A
rejected stale action still reports the changed issue in an alert.

Copy as Markdown is JP-041. A plain pointer selection and Cmd/Ctrl+C stay silent. A right-click in the same selected text block, on the current issue and outside Card or Guard, opens a small menu near the pointer with **Copy** (the plain selection) and **Copy as quote** (a `> ...` blockquote plus `(KEY)`). A press outside or Escape dismisses it without copying. Neither menu action raises a bottom alert; each adds a footer cue (JP-047). A row context menu acts on that row without changing selection, filter or Follow, under the same lease checks.

A right-click on a list row uses the stable row identity that the host reports (optional host extension). Other hosts derive the row from the press
position and the scroll offset. A press on an expired row, or one that arrives after the issue context changed, does nothing.

The issue menu opens at the pointer wherever the panel is docked and at any zoom. It moves up only as far as needed to show the whole
card; a panel too short for the card scrolls it. While a row, selection or `...` menu is open, a right-click outside its card
dismisses it and acts on what is below, so one right-click moves the menu to another row. A right-click on a card does nothing.
A left-click outside only dismisses.

Pinned by `tests/view.test.js`: "stale reader copy, open and refresh handlers report the changed issue without
retargeting".
`tests/view.test.js`: "JP-012: a right press on a virtual row opens the menu for the row the host names", "JP-012: a stale or unknown virtual row press does nothing and keeps propagating", "JP-012: the row menu opens at the pointer in a docked, zoomed panel", "JP-012: each right press moves the row menu without a dismissing press between", "JP-012: a right press moves on from the header and selection menus and stops on their cards", "JP-012: a low press keeps the whole row menu inside the panel" and "JP-012: without the row press API the viewport finds the row from the scroll offset".
`tests/view.test.js`: "JP-012: B, the palette command and the More menu copy KEY-summary-slug from the row summary" and the other "JP-012: Copy branch name" tests, including the host-icon present, absent and API-missing cases. `tests/model.test.js`: the `issueBranchName` tests.

### JP-013 — Issue pin and return

P or the inline pin toggles the viewed issue; pinning another moves the pin. The inline pin resolves the live actionable
issue at click time, and queued work keeps that click's lease. An unavailable target gets visible feedback: manual or
no-terminal sources explain that pins need a terminal, excluded selections ask for a current result, and an obsolete
unpin says the issue is no longer pinned with no blind-retry hint. A successful pin or unpin changes the inline pin, the
pinned row and Return in place, with no message; the filter-clear **Undo** (JP-004) remains the bottom alert reserved for a
reversible action (JP-047).

K or **Return to KEY** returns to the pinned reader, pauses Follow and keeps the query and unrelated unread issues. Card and Guard paint no shared footer and show neither. Store one key per terminal source and connection, with no extra retained body. A matching pin stays atop the scrolling results, with an accent pin visible at rest and one-click unpin without selecting. Hover and inline controls keep their rendered Pin/Unpin intent, so an obsolete click never reverses a pin. Keyboard P stays a deliberate toggle. Queued actions run at most once against their original target, also when the native row wake drains them ([RELIABILITY](RELIABILITY.md)). Manual sources cannot pin. Hiding keeps the pin; Clear list, reconnect, Clear cache, source eviction and panel destruction remove it. P/K stay text in inputs.

Pinned by `tests/view.test.js`: "P pins the viewed issue directly and K retains the query and unrelated unread
activity". `tests/model.test.js`: "issue pins are isolated by exact
source and discarded on eviction and connection reset".

## Navigation and host integration

Code: [native UI](../mods/jira-peek/main.js), [installer](../rust-backend/src/management/install.rs),
[keys example](../keys.json). Host procedures: [panel integration](PANEL-INTEGRATION.md).

### JP-014 — Keyboard ownership and Back

The three workspace source controls keep native Tab/Shift+Tab and Enter/Space activation. Source changes focus the activated tab or glyph. Remote
reader Back focuses results (JP-044). No header navigation is active behind auxiliary screens.

Entry. On stock hosts, click Issues to enter Peek; Cmd+F focuses search. On **herdr-app 0.1.12 or newer**, the mod's `"focusable": true` opt-in lets pane navigation land on Peek. On entry focus the topmost visible surface: the reader when Issues is collapsed, the selected row when the list is expanded, the filter when there is no selection or no rows, or the auxiliary screen's Back control. Never focus a collapsed list. Entering alone does not pause Follow; the first browse key does. The `focus` command must not call `browse(cx)` and toggle back to the terminal. A focused reader `TextView` has no handle, so a layout block needs a layout-level `focus.border`; Peek then suppresses its own block ring.

Keys. Letter shortcuts leave inputs and forms alone; modified host chords and native Tab traversal stay available. I swaps the
Issues list and the reader without editing the query; I, not Escape, is the keyboard path back to the list.

Escape. Escape closes the reader selection menu first, without copying (JP-042), then disclosures. In Stack it then collapses Issues (keeping the query), focuses the reader, then returns to the Terminal source's terminal; Split collapses the rail before that step; My work and Search return the reader to results. With no matches it clears the query first. Card and Guard have no list layer: Escape closes the overlay or returns to a terminal. Leaving remembers the origin first; if that terminal vanished, changed identity or changed tab, focus another live terminal in the same tab, never guessing a direction, and do nothing when the tab has none. The mouse `back` button, where reported, runs `back` only when Back would act and no link preview owns input.

Pinned by `tests/view.test.js`: "pane entry focuses the visible list, filter, or setup control".

### JP-015 — Options, Help and form navigation

Options and general Help are sibling screens; the **Back arrow** returns directly to the retained reader/filter.
Options groups rows under Issue actions, Terminal and Settings. The actions, in order, are Copy as Markdown, Keep this terminal, Scan screen, Read history,
Clear list, Auto-refresh issue, Fields, Connection and Help. Other actions stay in the reader and rows. The header More
menu closes only on presses outside its card, so Clear list and Options always receive their click. Outside Terminal, a muted
`Terminal only` note sits above the terminal rows.

Below Help, a quiet footer reads `Jira Peek <version>` with a **What’s new ↗** link (Options only, never sticky). The
version is read locally from the installed `mod.json`, and a missing or non-`x.y.z[-suffix]` value hides the whole footer. The link
uses the same `cx.open_url` path as Open in Jira and is disabled in demo mode.

Below the version row, a muted plain-text line `Update available: <latest>` shows when
`data/jira-peek/latest-release.json` names a newer strict `x.y.z` release than the installed one. `manage update` and
`update --check` write that file with the highest strict tag, even with `--version`. An installed prerelease counts as older
than the same `x.y.z`. The line is not a link, action or focus stop, and nothing checks for updates automatically. A missing,
malformed or non-strict file, or demo mode, hides it.

Help groups paging with Issues and combines pinning and returning in one topic. Fields Help names each placement and calls the live outline Preview. The keyboard guide lists each built-in shortcut once, and More shortcuts keeps one **Select / copy text** row with its drag, Cmd/Ctrl+C and right-click instruction; Help holds no separate copy topic. Pointer selection and Cmd/Ctrl+C are unchanged (JP-042). Each row is one short sentence that does not restate a visible label; the shortcut list has no footer note and the macOS pane chord lives in Keyboard browsing. **? Keys** leads with daily keys (including Y / Shift+Y and B) and puts the rest under More shortcuts, including copy-safety guidance; More shortcuts reads the live Herdr binding list, and hosts without the keys API omit it. Form Help keeps drafts. Delayed callbacks never focus covered or unmounted inputs, and reader shortcuts never act behind auxiliary screens.

Connection groups setup, folder selection and reconnect under Jira, and cache clearing under Local data. Entry focuses the header Back. Set up Jira promotes Cancel, **Test & save**, Retry and **Help** into the shared header
row. A busy form keeps root focus and cannot be dismissed.

Pinned by `tests/view.test.js`: "Options footer shows the installed version and opens that release's notes", "Options footer shows a quiet cached Update available line only for a newer strict release", "Update available line does not change Options focus order or actions". `tests/rust_management_test.py`: `test_update_check_records_highest_strict_release_for_the_options_hint`.

### JP-016 — Native commands and shortcuts

`herdr-app do jira-peek.<command>` shares native handlers with mod keybindings. The [command table](AGENT-GUIDE.md#native-actions)
is the contract, including idempotent `pause`/`resume` and source `pin`/`unpin`. `toggle-issues` mirrors the focus-aware `I`
swap so an alternate chord can invoke it. Dispatch reaches shown copies and needs normal prerequisites; OK is not proof of a
successful load. `source-terminal`, `source-mine` and `source-search` reuse source-tab navigation (retained views and drafts,
no implicit Search submission) and are blocked by auxiliary screens. The installer never installs shortcuts or captures global
Cmd+F.

Pinned by `tests/view.test.js`: "agent commands set Follow and source pinning idempotently and preserve an open field draft";
"every mod.json palette command has a handler and the handled set covers it exactly".

### JP-017 — Show, hide and toolbar toggle

The personal toolbar targets the attached block or its generated single-view column. The same target owns ×, **Hide Jira Peek** and browse requests. A `bare` block in Stack or Split follows Files and Changes: no ×, with **Hide Jira Peek** last in More. Without a connection, when More is off, × returns; it stays absent while the connection loads. Card, Guard, overlays, panes and other blocks keep ×. A resize that swaps the two controls closes More and focuses it. Hidden ancestors and inactive stack branches cannot receive them. A single visible block takes precedence over hidden copies. Multiple visible blocks disable close and browse targeting. Overlays cannot consume an attached toolbar request. **×** hides the panel, or closes an overlay without closing an
attached copy. The target is overlay, pane, block or none, in that order. × closes a pane only when the tab keeps another pane,
and a block only when a visible sibling survives outside a stack; a root-only block, stack child, ambiguous pane target, or a tab
with both a visible attached block and exactly one Peek pane keeps × off. A hidden block is not a target. Session state survives
hide/show; stock hosts may reset reader scroll. The generated button follows visibility, keeps custom controls and handlers, and matches the host panel buttons: size (tabs: height 26, text 12; sheet-tabs: height 28, text 12.5; not the UI font size)
and layout, a 14px icon before the label (gap 5 and 6). The icon is `mods/<generated-copy>/peek.svg`, written beside the generated `main.js` from the `PEEK_SVG` constant in `integration.rs`; it is not in the bundle. On sheet-tabs the label shows only while the
host's `panelLabels` holds, with a tooltip otherwise; a host without that flag keeps the label.
Never use `mod.open` to reopen an attached panel.

Pinned by `tests/toolbar.test.js`: "generated toggle follows visibility, toggles the actual panel and stops toolbar dragging" and "generated toggle matches the host panel button size, not the UI font size" and "generated toggle shows the 14px Peek icon before the label like the host panel buttons". `rust-backend/tests/integration_planner.rs`: `toolbar_icon_ships_beside_the_copy_and_not_in_the_bundle`, `sheet_tabs_default_and_clone_sit_inside_the_right_margin`. `tests/view.test.js`: "JP-017: the attached sheet panel hides from More instead of a header ×" and "two Peek panes close only the focused copy; otherwise the pane target is ambiguous".

### JP-018 — Personal layout attachment and repair

`--attach` prepares separately named layout/toolbar copies and preserves shipped layouts, keys and personal edits. It reuses an
existing Peek block's ID and width, and refuses duplicate IDs, conflicting files and unsupported structures; an anchor profile
is chosen only by exact single matches. On a stock sheet with the Files/Changes stack, a new `jira-peek` column follows `panel` inside `sheet`. Its single `jira-peek-view` block is bare. Only background, corners and padding follow the panel's pane-gap options. Like Files and Changes, neither node has a focus border, because the host squares a rounded container around one. The original stack remains independent. Diagnosis is read-only and separates
validated bundle, prepared files, active selection and visible rendering. A generated personal copy with preserved edits is not
broken. Offline repair changes personal integration files and prints a layout to select; it never switches the active layout.
A generated personal toolbar copy that is byte-identical to an earlier generator's output
(`LEGACY_TOGGLES` in `integration.rs`, built from the current stock toolbar; the first entry is the
0.21.0 `ui_font_size` toggle, the second the 0.22.0 toggle whose icon path was `mods/jira-peek/icons/peek.svg`) is ours: attach, update and repair replace it atomically (mode kept) and print `Updated`; diagnosis reports
"older generated integration files". The same exact-match upgrade applies to earlier generated layouts from before the focus border, from beside the sheet or from 0.24.0, whose sheet view had a focus border.
The generated copy also holds `peek.svg`: a missing one is created, an identical one is kept and a differing one is a preserved conflict like any other generated file; a stock toolbar that already has its own `peek.svg` is unsupported (manual integration). If the stock toolbar changed since the copy was made, or the copy has any other edit,
nothing matches and it stays a conflict. Rust `manage integration repair` preserves every such conflicting file, changes nothing and returns
`personal_integration_detected`. The manual guide ships at `mods/jira-peek/docs/PANEL-INTEGRATION.md` with an online fallback.

Pinned by `rust-backend/tests/integration_planner.rs`: `sheet_panel_inherits_gap_styles_and_repairs_only_exact_older_copies`. `tests/rust_management_test.py`: `test_personal_repair_names_preserved_files_and_changes_nothing`. `rust-backend/tests/integration_planner.rs`: `repair_replaces_an_unmodified_legacy_generated_toolbar_atomically`, `a_hand_modified_legacy_toolbar_is_still_a_preserved_conflict`, `a_0_22_0_generated_copy_is_upgraded_and_gains_its_icon`.

### JP-019 — Retired: source highlighting (optional host extension)

Retired. The mod no longer calls a renderer highlight API or exposes a Highlight option. A legacy running copy may still own
its local mark. An existing `highlightSource` value in `fields.json` stays accepted as inert data so a strict file keeps
loading; a later preference save omits it. Do not reintroduce terminal decoration or a patched-renderer requirement.

### JP-020 — Retired: native input extensions (optional host extension)

Retired. The historical input patch and custom-host guidance are not shipped or maintained, and stock installation never
depends on them. Stock hosts still need wheel or trackpad scrolling, and hide/reopen may reset reading position. Since
**herdr-app 0.1.12** the stock focus contract gives pane entry to a mod that declares `"focusable": true`; never reintroduce a
patched-host requirement.

## Connection and configurable fields

Code: [Rust setup](../rust-backend/src/setup.rs), [config parser](../rust-backend/src/config.rs),
[field model](../mods/jira-peek/model.js), [schema](../mods/jira-peek/fields.schema.json).

### JP-021 — Set up Jira and Test & save

Group site and email under Jira Cloud, token and scoped Cloud ID under Access, and project keys under Projects. Inline guidance reads only non-secret inputs. Test & save is authoritative. Testing, a failed check and any saved result share one bordered notice; an error reads as an alert and a saved step as a status. Project guidance names comma, pipe or space, and the footer says Test & save checks the account first, where a failure keeps the current connection. Accept Jira Cloud site, email, projects, masked token and optional scoped-token Cloud ID, and offer the fixed API-token guide. The
form intro stays `Your token is saved in a private local file.` The permission requirements show only in the error and Help; the
Cloud ID field appears with the Scoped token toggle, so no note repeats it.
Validate destinations and run a read-only account check before activating a private managed connection. Reject redirects and
unsupported destinations. Failed verification keeps the previous connection; tokens are never prefilled and must be re-entered
to retry. Cancel discards unsaved values; a busy transaction blocks duplicate saves and cancellation. An account check does not
prove issue access. For scoped tokens, first verify that the browse origin reports the supplied Cloud ID
through `/_edge/tenant_info`; the lookup sends no credentials, and a mismatch or failure keeps the previous connection.

The panel calls the bundled Rust setup protocol (no Python or curl executable); response and timeout bounds live in
`rust-backend/src/setup/http.rs`. Transport passes the exact generated credential-file format to libcurl only for the matching
host.

Pinned by `rust-backend/tests/setup_transport_test.py`: `test_failures_limits_and_prior_connection`;
`test_unverifiable_tenant_never_authenticates`.

### JP-022 — Existing connection and backend selection

Choose the folder holding a private declarative `config.sh`; remember its path without copying private configuration into the
mod. Support TWG OAuth or REST/netrc, including scoped gateway routing. Parse allowlisted assignments as data, never as shell.
REST never silently falls back to TWG. A cancelled folder picker keeps prior settings, and late results after navigation away
are ignored. Existing REST gateway configurations verify the origin/Cloud-ID association once per connection epoch before
returning data; an unverifiable association fails closed, including when its endpoint is down.

The connection scope line stays one truncated line with its full value in the tooltip. Saved and failed messages use the
shared notice shape, a success as a status and a failure as an alert.

Pinned by `tests/bridge_test.py`: `test_scoped_external_configuration_is_verified_once_per_epoch_before_reads`.

### JP-023 — Runtime configuration vocabulary

The installed `config.example.sh` and `rust-backend/src/config.rs` own the setting names, defaults and ranges. Keep validation, defaults and empty field lists; backend edits need reconnect. `PREVIEW_FIELDS` is accepted for
imported configurations but no longer adds requested fields or comment loading. Imported `KEY_RE`, `PICKER_LAYOUT`,
`SOURCE_HIGHLIGHT` and `TEXT_STYLE` do not control native matching or presentation (`KEY_RE` is ignored entirely); `COLOR_THEME`
is rejected. Custom IDs are `customfield_` plus 1–12 digits everywhere; overlong IDs fail validation rather than vanish.

Pinned by `tests/bridge_test.py`: `test_preview_fields_no_longer_add_requests_or_comments`.

### JP-024 — Fields editor

**Preview** reflects unsaved labels and placement. It groups fields by placement and says “reorder with ↑ ↓”. A section
heading pairs its name with where those fields appear: **Header · At the top**, **Body · In the main reader**, **Details ·
In Details**, **Hidden · Not shown**. A field’s **Placement:** trigger opens the four destinations with focus on its current
section. Its accessible name leads with the visible text and then names the field, as in `Placement: Body for Summary. Show
placement choices`, so speech and the painted label agree. Comments and Linked Issues cannot go in Header. Choosing a
destination or pressing Escape closes the choices and
restores trigger focus. The next Escape discards the draft. Unsaved, failed and saved feedback share one bordered notice;
a blocked save reads as an alert. Fields Help names each placement and calls the live outline Preview.

One connection-wide layout controls Header, Body, Details and Hidden placement, order, labels and Show empty fields (standard and
known custom IDs, up to 32 unique fields; comments cannot occupy Header; no site field catalog discovery). Apply saves; Back/Escape
discards; Reset restores configured defaults in the draft. Zero/false values, custom labels and explicit placement are preserved,
and layout changes never edit Jira screens. A label is one line of at most 80 UTF-16 code units: cleaning removes control and bidi
characters (including U+061C), collapses U+2028/U+2029 to a space, trims surrounding whitespace and keeps well-formed Unicode, so
cleaning an already clean label changes nothing. `issuelinks` (Linked Issues) is
optional. One control near the top of Fields reads **Add Linked Issues** or, while the draft holds the field, **Remove Linked
Issues**. The control keeps focus after either action. The first Add places Linked Issues at the end of Body.
Remove drops only that field. Adding it again in the same draft restores its position, label and placement.
The control leaves any partially typed custom field ID alone. A layout with 32 fields disables Add and explains the limit.
Apply saves the layout. Back or Escape discards the draft. Neither action changes Jira.
Linked Issues cannot appear in Header. An invalid placement keeps the last valid layout and shows an explanation.
The Linked Issues control appears first in Fields. Each field card shows its label, a bordered `Placement:` control
and the raw ID in monospace with a tooltip. At 300px the ID truncates to keep the 26px-high placement buttons visible.
Reset layout restores the configured fields.

Linked Issues groups relationships by type identity and direction, in Jira's label and first-seen order. Each row has an eligible key button, a status (the shared 7px role dot, hollow for Done under the JP-010 rule, beside a muted label; no chip, because link rows are dense) and a selectable summary at the reference step with 1.45 leading; out-of-project keys stay text with a meta-step explanation. Keys open Jira from the configured origin, never follow embedded URLs, and never change the parent's selection, filter, pin or unread state; parent, source, connection and relationship are revalidated first. Stock herdr-app 0.1.15 does not forward the script Accordion trigger label/focus handle, so use named keyboard-operable Buttons and do not claim a native expanded-state attribute. Expanding never fetches, and Escape closes the disclosure before Details.

Missing or null data is unavailable; an explicit empty array is empty. Counts are retained relationships, not Jira totals. Copy is terse: the header reads `Linked Issues (N)`, or `(N+)` when
shortened with a "More links in Jira." note; more than 5 rows show one `Show all N` button; empty data reads "No linked issues"; unavailable data shows a plain `Linked Issues` header (no count) and `Unavailable` (the bridge and Markdown copy use the same word); dropped records add `Some links hidden.`. Never
fetch more linked issues; remote and web links are excluded. Limits: [SECURITY.md](../SECURITY.md).

`attachment` (Attachments) is an optional standard field. A typed ID starts in Details. It lists one `name (size)` line per file,
at most 100 files with a "Showing 100 of N" line, and names are capped at 256 characters. A blank name reads "Unnamed file"; a missing, negative
or implausible size (above 2^53 bytes) shows the name alone. An issue without attachments hides the
field unless Show empty fields is on. Peek projects only file names and sizes: never file content, thumbnails, authors, IDs or
URLs. Names are plain selectable text with no link target; **Open in Jira** is the way to a file. The demo and the spacing
fixtures carry fictional attachments.

Pinned by `tests/bridge_test.py`: `test_attachment_names_and_sizes_are_bounded_and_drop_private_metadata`.
`tests/view.test.js`: "attachment is a names-only field that starts in Details and never links or loads files".

Pinned by `tests/field-layout.test.js`: "Linked Issues has shared placement validation and honest empty/unavailable states". `tests/view.test.js`: "linked key opens validated Jira URL without changing parent state and rejects stale memberships"; "linked rows pair status with the shared quiet dot, not the reader chip".

### JP-025 — Shared agent configuration and safe reload

UI and agents share the versioned `data/jira-peek/fields.json`. Field entries use exact connection identity; root preferences are
shared across panels. A stored connection `base` follows the parseable HTTPS origin rule in JP-009 and rejects a trailing slash;
`JIRA_BASE` normalization is separate. Strict validation of a new file rejects a label that is not already clean: at most 80 UTF-16
code units, well-formed Unicode, no surrounding whitespace or control characters, U+061C removed, and U+2028/U+2029 folded to a
space. The on-disk load path migrates only older-build label classes in memory: U+061C, U+2028/U+2029, trailing whitespace left by
the old 80-unit cut, and malformed surrogates. Leading whitespace and ordinary C0/C1 controls stay strict, and every other invalid
entry is still rejected. Loading an unchanged existing file does not rewrite it; normal initialization can persist a missing
connection entry or preferences through the existing compare-and-swap write, and the next save or Apply persists cleaned labels.
Validate complete edits, keep the last valid state, preserve other connections, and reject stale concurrent UI writes. Failed saves keep drafts. Migrate legacy preferences without losing layouts. A retired `highlightSource` boolean stays
accepted and inert; new saves omit it. Label and order edits reuse loaded data; requested-field changes invalidate affected
requests and reload. Updates preserve the file ([agent contract](AGENT-GUIDE.md)).

Pinned by `tests/view.test.js`: "invalid agent edits keep the last valid layout, block UI writes and recover after repair".

## Data loading, freshness and privacy

Code: [controller](../mods/jira-peek/main.js), [model](../mods/jira-peek/model.js),
[bridge](../rust-backend/src/main.rs), [REST adapter](../rust-backend/src/transport.rs). Data policy:
[SECURITY.md](../SECURITY.md).

### JP-026 — Selected-issue priority and request bounds

Load details on selection, and prioritize the latest choice over metadata work. At most two issue/metadata reads run, with no
duplicate same-key request; rapid choices coalesce. Stale completions release only their own markers and slots. Before source
activation, schedule neither passive issue requests nor metadata. Preload missing metadata only within configured candidate
bounds, and settle successful omissions without a retry loop. With a nonempty Terminal filter, matching rows beat recent keys
inside the same window; slice the window before excluding loaded or attempted rows, so completion never drains every collected
key.

Pinned by `tests/controller.test.js`: "rapid issue choices use at most two slots and the next free slot loads only the latest
choice".

### JP-027 — Deferred comments

REST loads comments separately, so slow discussion never blocks the description or another selection. Retry comments
independently without changing the issue fetch time. Output is one recent page, with partial or unsupported content explained
(bounds: `rust-backend/src/projection.rs`). Reject stale comment results as soon as refresh begins and after field changes,
clear, close or connection changes. Retired comment work stays counted until it settles. Do not claim identical deferred behavior
for TWG.

Pinned by `tests/controller.test.js`: "Refresh retires pending comments before body replacement, including a failed refresh".

### JP-028 — Manual refresh, failure and retry

The compact Refresh button follows the freshness label; loading, debounce, queued work and cooldown show once in that label (`Loading issue…`, `Refreshing…`, `Queued…`, `Waiting to retry…`). Keep
errors and Retry separate, keep known titles and loaded bodies, and never replace unavailable details with endless loading.
Refresh forces a request for the actionable issue; a failed refresh keeps its last good content and fetch time with Retry. Passive
failures use bounded cooldown, not repeated scans or authentication; deliberate selection and manual retry can recover. A
collection failure never rewrites the issue fetch stamp or spends the issue retry state; its separate list note says
`List may be stale` and keeps **Retry** in the collection strip, never as the reader alert (JP-047).

Pinned by `tests/controller.test.js`: "a deliberate choice bypasses the failed issue cooldown while passive retry remains
bounded".

### JP-029 — Auto-refresh issue and local idle pause

An idle-paused reader keeps the last successful fetch time and points to Resume in Options. The pause belongs to
this panel. The terminal link preview never runs auto-refresh.

Off for new users. When on, refresh the selected issue at most once per 60 seconds, skip busy work and respect retry cooldown.
Five minutes without real panel interaction pauses only that panel and keeps the shared saved opt-in; passive scans, reloads and
automatic work never renew activity. An inactive or hidden window (`window().visible` false) neither consumes idle time nor
refreshes: keep the lease, then refresh once on return if stale. A null window or missing `visible` never pauses, and hosts
without window activity keep the previous timer behavior. Resume from Options is local; turning auto-refresh Off changes the
shared preference. Another panel's On cannot resume a local pause.

Pinned by `tests/view.test.js`: "idle expiry is local across two panels; remote Off/On does not resume an expired lease";
"hidden windows (visible false) pause refresh like inactive ones; absent visible never pauses".

### JP-030 — Fetch time and date presentation

Show the payload's fetch time beside Refresh, including cache hits. Open Details never repeats it. Durable payloads keep their file modification time; TTL-zero
responses use in-memory receipt time. While progress replaces the visible time, keep the last successful time in the tooltip and
accessible label, then restore it. Never invent a time for an unloaded issue; keep it on refresh failure. Compact layouts keep the
complete date and UTC time visible (`Fetched {date} · {HH:mm} UTC`, dropping `Fetched` when narrow); the tooltip, accessible name
and copied Markdown keep the full string. Cache reads do not restart freshness. Neither a timestamp nor cached content proves live
permissions or current Jira state.

Pinned by `tests/presentation.test.js`: "displayDate formats valid dates and timestamps in UTC". `tests/bridge_test.py`: `test_fetched_at_is_payload_mtime_and_cache_reads_preserve_age`.

### JP-031 — Memory, disk cache and zero TTL

Memory is bounded (200 keys per source, 12 sources, 40 full details; `mods/jira-peek/model.js`). Searchable projections outlive
full bodies. The durable cache obeys TTL and connection/field-set identity. A later cache-miss attempt supersedes earlier in-flight
responses, even if it fails, and a cache file is revalidated under the connection lock before projection. Folder aliases share namespaces; distinct folders keep independent caches and epochs. TTL zero disables durable caching and retains only the current source's logical body, including
while filtered out, covered by a form or Help, or hidden. Selecting another key retires it; a pin does not extend retention.

Pinned by `tests/bridge_test.py`: `test_later_cache_miss_supersedes_slow_earlier_response`;
`test_configurations_keep_independent_caches_epochs_and_pending_reads`. `tests/model.test.js`: "TTL zero retires bodies on every
logical selection path while retaining rows, pins and unread state".

### JP-032 — Clear cache and reconnect invalidation

Clear cache is in Connection and is the `clear-cache` command. It clears the invoking panel's issue memory and its folder's disk
issue cache, advances invalidation state and reconnects. Credentials, config and saved UI choices stay; other folders and the
legacy shared cache are untouched. Reconnect resets issue/source sessions and pins. Report the reconnect result in Connection: a
failed reload replaces the success message with an actionable error. A completed clear adds a footer cue and Connection's own
result line, and no floating confirmation (JP-047). An older reconnect cannot overwrite a newer one or steal focus
after the user leaves Connection.

The standalone `jira-peek-bridge manage clear-cache --state-dir ABSOLUTE_DIRECTORY` command accepts an initialized connection
state directory, not the shared state root, and rejects unsafe paths. It advances the epoch even when the cache directory is
absent and removes only immediate regular cache files; a missing state directory is a read-only no-op.

Pinned by `tests/view.test.js`: "a failed reconnect after cache clearing replaces the success message". `rust-backend/tests/clear_cache_test.py`: `test_shared_root_is_rejected_and_missing_state_stays_absent`.

### JP-033 — Permission and connection errors

In the reader, **Check access** opens the selected issue on the configured Jira site after an issue denial.
Refresh remains available after access is restored. Transport failures keep **Retry**. Card distinguishes failed
initial loads, failed refreshes and denied access.

Issue permission denial retires that issue across retained workspace models, even if its request outlives source navigation, while
the epoch is current. In-flight collection pages cannot restore denied metadata. Collection denial never revokes unrelated issues.
Authentication loss or context mismatch invalidates the connection and rejects late success. Report fixed, actionable errors
without raw transport output, credentials or foreign payloads. Revocation is detected on later requests, not by polling. An
explicit authentication rejection advances the epoch and retires cached data, but never revokes a newer context. REST 403 and explicit
TWG permission failures share issue-local retirement; ordinary transport errors keep prior content, and permission words in issue text
are not an authorization signal.

Pinned by `tests/controller.test.js`: "issue permission denial retires only that issue and leaves the connection usable";
"collection permission denial never retires previously read issues". `tests/bridge_test.py`: `test_permission_denial_is_local_but_authentication_loss_still_revokes`.

### JP-034 — Plain-text rich content

Render bounded plain text from supported Jira rich text, keeping paragraph, list and container structure and table column labels.
Indent nested lists and continuation lines under their parent, respect ordered starts and keep blank lines in quotes
and code. For multiple embedded media nodes, numbered markers describe document order only. Never derive a
filename from position or expose media attributes. The optional attachment field lists names and available sizes.
Omit fetched images and active embedded links; mark unsupported or shortened content. Character caps live in
[SECURITY.md](../SECURITY.md) and `rust-backend/src/projection.rs`. The Rust projection strips U+061C and collapses
U+2028/U+2029 only in single-line values, so multi-line bodies keep their line structure. Batch metadata and issue details share one
picker projection (privacy filtering and bounds). Use Open in Jira for full content. Never replace the complete bounded description with a short
preview helper. The reader shows this text as proportional prose (JP-042).

Pinned by `tests/bridge_test.py`: `test_batch_and_detail_picker_projections_share_bounds_and_private_object_rules`.

### JP-035 — Read-only access and credential boundaries

Peek reads Jira. It does not change records, send terminal input, submit agent prompts or execute issue text. Tokens stay out of
arguments, environment, localStorage, repository and diagnostics. Setup uses a private temporary submission and mode-600
credentials in a private mode-700 managed directory; this is file protection, not keychain storage. From terminal content, only
validated allowlisted keys go to Jira. Deliberate My work entry and explicit Search also send generated project-scoped queries and
user-submitted search text; terminal content never becomes a search query. User-invoked copies write to the system clipboard; Copy
issue as Markdown can include display names, comments, URLs and unescaped issue text. Peek adds no redaction beyond the configured
layout (Hidden fields are a display choice) and never clears the clipboard automatically. Copied text is data,
not commands; do not paste it into a shell. [SECURITY.md](../SECURITY.md) owns the data policy.

Pinned by `rust-backend/tests/lifecycle_acceptance_test.py`: `test_installed_setup_tls_read_git_update_and_rollback`.

## Clipboard output

### JP-041 — Copy as Markdown

Options → **Copy as Markdown** and the `copy-issue` command copy the viewed issue from already-loaded data: validated key
and URL, fetch time when known, Header fields, Body sections, a Details block when configured and non-empty (even if closed), and
configured comments. Hidden fields and empty non-comment values are excluded. Loaded comments are included without opening the disclosure; other comment states get an honest note. Copy
never starts a Jira request or comment load. The output is an unescaped Markdown wrapper around the plain-text projection, so a
downstream renderer or agent can interpret Markdown, HTML or instructions; Peek never renders it. The payload has a hard cap counted
in Unicode code points, with one truncation marker, and truncation never splits a character. **M** and the More menu share the
action. Paste rendering and screen-reader behavior remain manual release checks.

Pinned by `tests/markdown.test.js`: "issueAsMarkdown follows the configured sections and produces stable Markdown".

### JP-042 — Selectable reader text

The promoted title, Body values, open Details values and comment bodies render as native selectable text. Labels, header-strip
values, freshness, issue rows, Help/Options/forms and collapsed or Hidden content stay plain. A pointer selection is independent of
the logical issue selection; starting it pauses Follow and never changes source or issue. Reader shortcuts, Escape/back, the footer
hint stay active during selection, and Tab adds no text-block stops. Outside the sheet, the reader ring appears on keyboard navigation.
Cmd/Ctrl+C copies the visible selection through the host. Selecting text alone shows no alert or bottom action. The explicit menu actions add no bottom alert; each adds one compact footer cue. A right-click in the same selected text block opens a small menu beside the pointer with **Copy** (the plain selection) and **Copy as quote** (a `> ...` Markdown blockquote followed by `(KEY)`); both use the text snapshotted when the menu opened, because the press clears the native selection. A press outside or Escape dismisses it without copying, and nothing reads the clipboard. Both actions target the current issue's text only, never Card or Guard, and a rejected action reports the changed issue rather than copying (JP-012). Selection copy stays separate from Y, Shift+Y and Copy as Markdown.

Reader text is escaped into a plain-text HTML document; issue content never becomes Markdown, links, images or markup. A projected heading (its text over the `────────` rule) draws as one plain line directly above its section, without the rule or blank line; a standalone divider stays literal. It lays out as proportional prose and never `<pre>`, because herdr-app 0.1.19+ draws `<pre>` as a grey monospace block. A native Cmd+C copies the `&nbsp;` used for indentation as U+00A0 and the host cannot normalize it, so `&nbsp;` is limited to indentation and multi-space runs. State identity is scoped to connection epoch, source, issue and field, so a new issue never reuses another issue's parsed text. Cross-field, keyboard-caret and screen-reader selection are not promised.

herdr-app 0.1.21 exposes no selection rectangles or precise highlight hit-testing and does not clear a highlight on a right press elsewhere in the block. The menu therefore opens for a press anywhere in the same selected text block; only a press in another block, a changed issue or no selection rules it out. Do not describe the menu as highlight-precise or promise a partial-range menu.

Native evidence on herdr-app 0.1.21: `capture.py --selection-menu-check` drives a real partial drag and right press in a fictional 360x660 pane docked 240 pt from the window origin, presses **Copy** and **Copy as quote**, and records the selected text and the `> ...` blockquote with `(KEY)` at the fixture clipboard boundary without reading or writing the pasteboard. It also proves the card opens at the press, Escape and an outside press dismiss without a copy, a right press in the title block opens nothing, and the card clamps inside the pane at the right and bottom edges. The rig records a press point covered by another app as `occluded` (the point only, no titles or content) and skips that line. Still manual: the Cmd/Ctrl+C paste path, comment and Details blocks, other themes or zoom, Shift+F10 (the issue menu owns that chord), focus/Tab and Cmd+A behavior, and live Jira. A partial-range drag and a whole-block copy use the same snapshot; a recorded payload is not clipboard evidence.

Pinned by `tests/view.test.js`: "reader prose is escaped into selectable HTML TextView blocks without markdown interpretation";
"readerTextHtml lays text out as proportional prose and keeps structure".

## Installation, updates and evidence

Code: [Rust lifecycle](../rust-backend/src/management/mod.rs), [installer](../rust-backend/src/management/install.rs),
[updater](../rust-backend/src/management/update.rs), [release helper](../scripts/release.py).

### JP-036 — Offline doctor and staged installation

Doctor checks tools and distinct component versions without validating Jira credentials. `--check` validates a staged mod before
replacement. Install a self-contained runtime that works outside the checkout; require the full source distribution. The native
checker executes trusted mod code and is not a sandbox. During `herdr.checking()`, render one neutral panel and start no bridge
calls, timers, folder watches or preference writes. Windows is unsupported.

Stage the production executable, third-party notices and manifest before replacement. Verify exact release/source identity, bounded sizes, SHA-256, protocol, architecture and `fixtureTransport:false`; reject missing, altered or incompatible artifacts without replacing the active bundle. Normal installation uses HTTPS release assets; a source-local `.release-runtime` supports offline installs. Doctor never downloads or builds. Git stays required for release updates, TWG for TWG connections, libcurl/TLS for REST.

Pinned by `tests/rust_management_test.py`: `test_doctor_offline_backend_requirements_and_argument_rejection`, `test_asset_size_hash_identity_and_executable_checks`, `test_production_install_contains_only_the_native_runtime`.

### JP-037 — Managed updates and conflict protection

The installed updater works without the checkout, chooses numbered release tags, and validates with Herdr. Settings and private
state are preserved and the previous full bundle is backed up. Refuse edited, unmanaged or unsafe managed paths; allow only the
specified regular generated Herdr files as extras. Availability checks are read-only. Explicit versions and downgrades need their
supported flags.

The Rust installer freezes exact source profiles for the 24 numbered tags from 0.1.0 through 0.10.0; other versions use the current contract, and missing files never select an older profile. Unrecognized mod files are rejected before replacement. Every release keeps each file an older updater reads, because installed updaters build the new release's source tree (`tests/update_compat_test.py` guards frozen per-tag lists; regenerate with `--regenerate`). `rust-backend/build.rs` is intentionally empty because `source_digest` requires it. In-place update is guaranteed from 0.13.6 and later (`MIN_UPDATE_FROM` in `scripts/release.py`); 0.13.5 and earlier reinstall from the complete source (0.12.0 to 0.13.5 already stopped updating when `eraser.svg` joined the file set), and the legacy Python files stay. `UPDATER_EXCEPTIONS` in `tests/update_compat_test.py` names the one release inside the range, 0.22.0, whose updater cannot install later releases. Raising the floor is a breaking change for the release notes.

Pinned by `tests/rust_management_test.py`: `test_frozen_profiles_match_all_locally_tagged_installer_inventories`. `tests/update_compat_test.py`: `test_source_digest_inputs_stay_required`, `test_policy_constant_matches_fixture`.

### JP-038 — Update integration, partial completion and rollback

Updates may prepare supported personal integration without switching layouts; conflicts get guidance. A valid code update can succeed while optional integration fails. After interruption, report confirmed or unknown state; never assume nothing changed. Local repair completes integration without redownloading. Named offline rollback restores a validated code backup and keeps current settings; it does not restore personal toolbar/layout files. Use the retained 0.10.0+ installer/updater to restore a Rust backup after a rollback to shell.

Rust `manage install --attach [LAYOUT]` and explicit integration repair use the same lifecycle lock as replacement. A failed explicit attachment plan/check prevents installation; a failed optional update integration keeps the valid bundle update and reports partial integration with repair guidance that never assumes an older bundle has the Rust lifecycle CLI. Diagnosis is read-only and never establishes rendering or selects a layout. Replacement records its exact backup before moving the active bundle; the next mutating run restores it if the active path is missing, a valid active bundle wins, and invalid journals or edited backups need inspection. Availability checks never recover.

Pinned by `tests/rust_management_test.py`: `test_interrupted_replacement_recovers_and_changed_backup_refuses`,
`test_update_rollback_preserve_personal_settings_and_executable`. `rust-backend/tests/lifecycle_acceptance_test.py`: `test_rust_update_to_older_supported_bundle_and_rollback`.

### JP-039 — Release identity and publication scope

Keep mod ID `jira-peek`, installation owner `herdr-jira-peek` and runtime paths. Package, mod and `jira-peek-bridge` crate versions
agree. `release.py --notes` drafts notes from the CHANGELOG and never publishes. Preparing or committing a release does not authorize
pushing, tagging, changing visibility, publishing or catalog submission. Keep existing tags and releases. Follow
[RELEASING.md](../RELEASING.md), experimental notices and the closed-intake [project policy](../CONTRIBUTING.md).

Pinned by `tests/release_test.py`: `test_repository_crate_version_matches_release_version`.

### JP-040 — Fictional demo, native QA and removal

Native QA prefers the installed macOS desktop bundle to a possibly stale PATH command. Record executable version/hash and bundle
metadata separately from the independent core version, and reject pending updates, metadata mismatch and executable drift rather
than blame the wrong host. Fixture themes, layouts and fonts stay isolated from personal settings.

**Development only:** offline demo/fixture data supports native screenshots and checks without a live account or terminal. Use the
isolated [capture rig](screenshots/README.md) and keep QA output outside the published tree. Pointer, keyboard and clipboard checks
need native interaction beyond unit tests. Use entirely invented examples, never renamed real records. Removal closes copies and
removes only intended mod and integration files; wider data deletion must account for saved credentials, external config, old
caches, clipboard and backups. Removal does not prove secure erasure.

## State lifetime reference

| State | Scope and lifetime | Preservation rule |
| --- | --- | --- |
| Keys, query, selection, Follow, activation, unread, issue pin | Per source within a panel session | Restore on source switch; Clear list resets only its source, keeping Follow and activation. |
| Keep this terminal | Panel session | Independent of issue pin; Clear list keeps it. |
| Full issue bodies / metadata | Panel memory plus separately scoped disk cache | Respect TTL, logical selection and eviction independently. |
| Disclosures, list viewport, reading focus/scroll | Native reading session | Keep same-issue reading where supported; reset disclosures on identity change. |
| Auto-refresh opt-in / local idle pause | Shared saved boolean / one panel's activity lease | Never persist idle pause over the opt-in or let another panel resume it. |
| Field layout / auto-refresh | Shared private `fields.json`, per-connection layout / root preference | Preserve concurrent edits and unrelated connections through save, migration and update. A retired `highlightSource` key is accepted; preference saves omit it. |
| Chosen config path | Panel configuration/localStorage | Remember path only; credentials stay outside managed source. |
| Setup/Fields drafts | Mounted form, including nested Help | Discard on cancel; keep on recoverable save failure. |
| Credentials / private config | Managed connection or external private folder | Clear list/cache and code updates never delete them. |
| Personal layout, toolbar, keys | Host-owned personal files | Preserve conflicting edits; bundle rollback does not roll them back. |

## Change preservation workflow

For every behavior change or refactor:

1. Identify affected JP IDs before editing. Read their rules and linked implementation/tests, including dependent features in the
   table below.
2. Record expected before/after behavior. Preserve existing contracts unless the user explicitly requests a change; explain
   migration and state loss when a contract intentionally changes, and update its entry in the same change.
3. Run the diff-triggered checks in [RELIABILITY.md](RELIABILITY.md#diff-triggered-reliability-checks), then the relevant suites.
   Add a regression case for the externally observable invariant, including stale or failed requests. Documentation-only edits need
   link and consistency checks. If a change narrows a guard in `scripts/mutation-check.py`, rerun it; a surviving mutation means no
   named test enforces that guard.
4. Use isolated fictional native QA for changed UI, focus, scroll or clipboard behavior. Record component versions and stock-host
   capabilities; distinguish dispatch, data loading and rendered interaction.
5. Before handoff, run the full gate (commands and tiers: [AGENTS.md](../AGENTS.md#how-to-work) and [RELIABILITY.md](RELIABILITY.md)) and list
   affected IDs, checks/results and unverified behavior. For a release, complete the
   [candidate checks](../RELEASING.md#candidate-checks). Passing unit tests alone does not establish native behavior or live Jira
   access.

| Change area | Review these coupled contracts | Verification starting point |
| --- | --- | --- |
| Discovery, source identity, clear/reset | JP-001–009, JP-013, JP-026, JP-031–033 | Model + controller; view for focus/selection; bridge for epoch/cache. |
| Search, reader, keyboard, pins | JP-004–017, JP-024–030 | Model + view + controller; isolated native typing, Escape, Tab, actions and unread arrivals. |
| Fields or shared preferences | JP-011, JP-021–029, JP-031–032 | Field-layout + view + bridge; concurrent edit, invalid file and request invalidation cases. |
| Backend, permissions, caching | JP-009, JP-021–023, JP-026–035 | Bridge + setup + controller/model; selected, stale, failed and revoked requests. |
| Copy and clipboard output | JP-012, JP-034–035, JP-041–042 | Model + view + controller; native selection-menu payloads (`--selection-menu-check`), clipboard/paste and focus with the fictional fixture. |
| Layout, toolbar or host API | JP-014–018, JP-036–038 | Toolbar + install + update + view; isolated stock host, retired extensions kept out. |
| Packaging, update, release | JP-018, JP-025, JP-031–040 | Install + update + release + bridge; settings preservation, conflicts and partial completion. |

Keep known gaps in the [README limitations](../README.md#known-limitations) visible; Linux GUI and full accessibility remain
unverified.

### JP-043 — My work and explicit Jira Search

The Search field shows **Search** in the input and hints at Enter. A **Filter** word marks local filtering, so the two modes never look alike. When a draft differs from the submitted query, the footer names the query behind
retained results. Request errors take precedence. The tooltip and accessible description include the submitted query.

The source switcher uses three 32px icon buttons beside the title. Hover or
focus each icon to see **Terminal**, **My work** or **Search Jira**. The title
truncates first when space is tight. Guard omits the switcher.

Tab moves between controls. Enter or Space selects a source. The active icon
stays highlighted and exposes its pressed state. Selecting it again keeps the
current view and draft without refreshing. The offline demo disables switching.

All sources share Terminal's toolbar, input, list and reader positions. **Issues** is the list/reader disclosure for every source;
its right-hand action is Follow for Terminal, **Refresh My work** for My work and **Search Jira** for Search. Terminal and My work
show **Filter loaded issues** for local matches. Search shows **Search Jira by words or key**.
Enter or the magnifier submits the query. Editing or clearing the draft keeps the submitted results visible.
Collection status, **Cancel**, **Retry** and **Load more** occupy the existing bottom strip (the Issues header owns the count, so the strip never repeats `N loaded`; it says `Partial` or `Partial · limit reached`, the retained query when a draft differs, or feedback the empty body is not already showing, and otherwise holds one blank line so its height matches every other state), so loading and
pagination never move the toolbar or reader. Load more uses the submitted query, not the draft.

Refreshing My work keeps an open reader through loading and success if its issue stays in the page. Failure or cancellation keeps the reader; if the issue left the page, the list returns without selecting another issue, and focus moves only if the removed reader owned it. A recoverable failure with retained results shows **List may be stale** and **Retry** in the collection strip; the failure title and access denial say `list may be stale`, never `results`, and never rewrite the issue fetch stamp. Empty states distinguish a new search (`Search by words or key`), searching (`Searching…` once), no matches and an empty page with more pages, with at most one short line each. A rate limit says `Retry in N min.` (rounded up; `Retry shortly.` when past or unparseable); unsupported discovery says it is not available for this connection. Source switching restores the source's view, selection, loaded pages, filter and Search draft.

My work and Search own separate collection models, with no terminal address and no terminal-session eviction slot. My work loads
unresolved assigned issues on first deliberate entry. Search keeps its draft apart from the submitted phrase or key. REST enhanced search uses generated JQL intersected with configured projects and validates every returned key (JP-022, JP-035).
TWG reports unsupported discovery and keeps direct reading. No raw JQL, boards or related navigation.

Collections keep at most 200 unique keys in stable arrival order (page size: `rust-backend/src/discovery.rs`). Host-returned keys
share the 512-character bound (JP-001) and are rejected, never truncated, before they enter a page. Load more uses bounded opaque tokens; the UI reports a partial limit at a ceiling and never a fabricated total. Empty, loading, canceled, failed/stale, permission-denied, rate-limited and unsupported states stay distinct, and a collection permission failure never revokes all issues. Older cached detail responses never overwrite newer collection metadata. Search has no disk cache and no automatic refresh/retry. A late rate limit survives source/query cancellation and blocks queued collections; it never revives canceled results, expiry needs an explicit retry, and old epochs cannot impose a cooldown (`rust-backend/src/transport.rs` clamps Retry-After).

Pinned by `tests/discovery.test.js`: "pagination deduplicates stable order and caps retention at 200". `tests/controller.test.js`: "late collection rate limits throttle queued work across sources and cancellation".

### JP-044 — Source reader and Back

All sources reuse the JP-010–017 and JP-041–042 reader controls. The mouse back button follows the same Back path (JP-014). Remote
Back keeps query, rows and selection, returns focus to results and reuses the retained native list scroll handle. Exact pixel
restoration is host-dependent: the offset is readable (`ScrollPosition.offset()`), but the stock `ScrollHandle` has no offset setter.
TTL zero drops the departing body on workspace switch and keeps its metadata. Terminal-only actions are disabled for collections.

Source/query changes, Cancel, Back, connection changes, clear-cache and disposal retire completion ownership. Retired requests keep
occupying the shared two slots until they settle. No collection completion opens a reader or steals focus.

Pinned by `tests/controller.test.js`: "Back retires a pending detail and keeps result selection and filter".

### JP-045 — Responsive presentation modes

One geometry contract selects the presentation from width, height and the host unit `u` (`DEFAULT_UNIT` 13). **Guard** wins when
`w < 18u` or `h < 15u`; otherwise **Card** when `w < 28u` and `h < 24u`; otherwise **Split** when `w >= 58u`, or `w >= 46u` and `h <=
40u`; otherwise **Stack**. At exactly 18u × 15u the resolver returns Card, so Guard's hint marks the exit from Guard, not a return
to Stack. Non-finite or non-positive geometry falls back to Stack and never throws. Every threshold is unit-relative; the u=13 pixel
values are test boundaries, not behavior constants.

JP-010 and JP-011 keep the behavior contract for each surface; geometry (row budgets, footers, insets, type ramp) is in the code and tests named in JP-010. A limited height keeps whole result rows: reader prose keeps 1.6 leading in Stack and the dense Split strip uses 1.5, and a Stack below 380px or too short for its chrome and a readable body scrolls the whole body rather than clipping a partial row. The footer `Esc` hint names the next Escape action, and the bottom alert floats over the reader without
changing footer height.

Pinned by `tests/presentation.test.js`: "presentationMode switches modes at the u=13 boundaries". The icon targets are covered by
`tests/view.test.js` in "workspace sources stay beside the title as 32px icons at every width".

### JP-046 — Opt-in terminal link preview

On **herdr-app 0.1.17 or newer**, `manage terminal-links enable --config-dir ABS` validates and binds one local connection and
installs a separate companion. The base bundle has no link rules. Herdr can enroll the companion in personal layouts only after the
explicit enable. `disable` removes the owned companion and keeps personal layouts. Upgrading keeps the binding. Older bundles lack the
route operation and fall through to Herdr.

The preview shares the reader action menu, including manual Refresh. Pin is disabled.

A Cmd/Ctrl-click accepts an HTTPS `/browse/KEY` URL on the configured origin and an allowlisted project. Routing validates the current
configuration offline before opening a separate, fixed-size reader, which checks the same configuration stamp before issue reads.
Requests use the bound local connection even for a remote terminal. The handler never logs the URL or forwards its query or fragment.
Missing, disallowed, failed or stale routes pass to Herdr's normal opener. The dock keeps its selection, filter, pin and Follow state,
and the preview runs no automatic discovery or refresh. Link previews stay unit-tested and manual, because the capture rig cannot click a native link without falling through to the host's
real URL opener.

Pinned by `tests/controller.test.js`: "terminal link handler validates locally and passes through binding, transport, and focus
failures".

## Feedback and alerts

### JP-047 — Feedback and local cues

Peek answers where the action ran and keeps routine feedback out of the bottom alert. Copy key and Copy link swap an inline checkmark into the
control in the host accent, and a copy in flight keeps its pressed state. Every other routine copy (branch name, Copy as
Markdown, selection Copy and Copy as quote) and routine progress or success (history, cache clear) use the footer's compact
cue slot. A cue temporarily replaces generic navigation hints without changing footer height. Explicit control labels,
text entry, pin return and collection actions keep priority. When Partial results, a retained filter, Loading or Retry
already fill the collection status line, the copy still confirms in the same band as a compact check mark whose tooltip
and accessible name carry the full action; the status text and its Retry, Cancel or Load more action stay. When a row menu copies a branch name or Markdown for
another issue, the cue names the copied key and leaves the reader selection unchanged. It expires when the selection
changes, the copied row leaves the results or the connection changes. A pin changes the
inline pin, the pinned row and Return in place with no message. Connection also keeps its own result line, so a completed
cache clear reads there and in the footer cue. No routine outcome takes the bottom alert (JP-003, JP-012, JP-013, JP-032).

The bottom alert covers three cases.

- errors, such as a clipboard failure
- warnings, such as an action rejected because the issue changed or titles that failed to load
- a reversible action whose alert carries its **Undo** control, as with the filter clear in JP-004.

The alert follows the host theme's surface, border and text roles and keeps one short foreground message. Errors and warnings
lead with a severity icon; there is no separate info dot. A reversible action adds a lightweight **Undo** beside the message. A
trailing × closes the alert and keeps **Dismiss message** as its tooltip and accessible name. The message remains the alert's accessible
name, long warnings wrap and then scroll rather than truncate, and the message and actions stay aligned at enlarged text. The alert floats over
the reader without changing footer height or the reader's position.

Expiry yields to the keyboard. While **Undo**, **Dismiss message** or a scrolling message owns focus, the alert does not expire;
once focus leaves, the due alert retires on the next wake instead of restarting its timer. Only a message that really overflows
its own scroll viewport joins the tab order, under the name `Message, scrollable for the full text`; the alert border carries
that focus, and **Undo** and **Dismiss message** keep their stops. A fitting or unmeasured message adds no stop. Removing the
focused control — a dismissal, an expiry, or a replacement message that drops it — hands focus back to the visible reader,
otherwise to the always-mounted root on Card, Guard or an auxiliary screen. Focus elsewhere is never touched.

The list's `List may be stale` note stays in the collection strip beside **Retry** (JP-028). A history read reports
`Reading history…`, `History read.` or `No history available.` as footer cues (JP-003). Neither takes the bottom alert.

A plain pointer selection and Cmd/Ctrl+C stay silent. The selection menu's **Copy** and **Copy as quote** add one compact footer
cue and never a bottom alert (JP-042).

Pinned by `tests/view.test.js`: "feedback routing keeps routine success in the footer and reserves the alert for action", "a
clipboard failure takes the alert in the error tone and a routine copy stays in the footer cue", "selection menu Copy writes
the exact snapshot once and Copy as quote reuses the Markdown format", "JP-047: a focused alert pauses expiry and hands focus
back when its control goes", "JP-047: only a warning that really overflows joins the tab order and paints focus", "JP-047: the
alert message's own scroll area decides when it needs a stop", and "a retained My work failure names the stale list and
leaves the issue fetch stamp alone". `tests/controller.test.js`: "History asks for up to 200 history lines explicitly and
ignores a source race". Native appearance, dismissal and screen-reader order remain manual checks in the
[QA walkthrough](screenshots/README.md#pin-interaction-walkthrough).
