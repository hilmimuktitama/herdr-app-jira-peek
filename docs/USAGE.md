# Using Jira Peek

How the panel behaves, what each control does, and what remains unverified.
For setup, see the [README](../README.md). For credentials, see
[connection](CONNECTION.md). For the full field and state model, see the
[feature dictionary](FEATURE-DICTIONARY.md).

## Install details

The Rust runtime, in-app setup and lifecycle commands need no Python, `jq`, curl
executable or external SHA utility. Git is required for release updates. Existing
TWG connections instead require the official TWG CLI 1.2.6+ with OAuth. Release
binaries target macOS 15+ and glibc Linux (Ubuntu 22.04+) on arm64/x86_64; Linux
needs system libcurl with TLS support. Other Unix versions require a local build
and validation. Windows is unsupported. The setup form supports Jira Cloud on
`*.atlassian.net`, not Server/Data Center.

Keyboard entry through the host's pane navigation needs **herdr-app 0.1.12 or
newer**. Peek detects newer host features (**0.1.16–0.1.18**) at runtime; older
hosts keep their previous behavior. The installation floor remains 0.1.10.

`manage doctor` stays offline and does not check Jira credentials or fetch
binaries. Installation checks the matching assets' manifest, source identity,
checksum and startup behavior before replacing anything. Missing or incompatible
assets leave the previous installation intact. Download only trusted release
assets; they are not independently signed or notarized. No Rust toolchain is
needed for a release.

`--check` runs Herdr's native checker before installation; it executes trusted
mod code with your user-account access, so it is not a sandbox or security audit.
Install only source you trust.

`--attach` creates a personal layout and toolbar with a **Jira Peek** toggle
beside Files/Changes. Select the printed layout (or use Herdr's Layout menu).
On the default sheet, Peek opens alongside Files or Changes. Switching between
them keeps your issue visible. The toolbar
toggle, or **Hide Jira Peek** in the header `...` menu, hides the entire Peek
column. Panels outside the sheet, previews and panes keep a header **×**. Use
**Settings → Look → Pane gaps** to space the panels together.
If a custom layout shows two Peek blocks at once, use the layout controls
to hide one before using **Hide Jira Peek**, **×** or a custom toolbar’s browse shortcut.
Details and conflict handling are in the [toolbar guide](PANEL-INTEGRATION.md).

Install from the complete source, rather than copying `mods/jira-peek` alone. The
default app home is `~/.config/herdr-app`. For a custom home or layout, use
`--app-home /absolute/path` and `--attach YOUR_LAYOUT` as described in the
[recipe](../RECIPE.md#built-from); launch Herdr with the same `HERDR_APP_HOME` and
select the printed layout.

For an unpublished checkout, build the package with
`python3 scripts/package-runtime.py`; developer requirements are in the
[runtime guide](../rust-backend/README.md).

**Installed 0.13.5 or earlier?** Updating from these versions is no longer
guaranteed. Reinstall from the complete source as described above. From 0.13.6 on, use the
installed Rust commands. See [maintenance](MAINTENANCE.md#older-installations).

## Connection settings

In **Options → Connection**, choose **Set up Jira** to enter site, access and project details.
Inline hints flag common mistakes before **Test & save** verifies the account. **Choose existing folder…**
uses an existing configuration. **Reconnect** reloads it. **Clear cache** removes local issue data, reconnects
and reports the result in Connection.

## See your first issue

Print a real issue key from a configured project in the focused terminal, for
example `echo ABC-123` with your own key. New terminal sources start **Paused**,
collecting keys without loading Jira details or metadata. Click **Issues** and
select the key, type it and press Enter, or resume Follow with **F** to load it.
If the key does not appear, check terminal focus and configured project keys, then
try **Options → Scan screen**. Short-lived keys can be missed.

**Already configured?** Choose **Choose configuration folder…**, or **Options →
Connection → Choose existing folder…**, and select the private folder containing
`config.sh`. No private configuration is copied. See
[existing TWG/REST configuration](CONNECTION.md#existing-configuration).

## Follow and browse

New sources start Paused. They collect unread keys until you select an issue, edit
the filter, or resume Follow. Returning to a terminal restores its session state.
Auto-refresh is a separate opt-in. See
[Follow and loading behavior](FEATURE-DICTIONARY.md#jp-004--following-and-deliberate-reading).

Follow selects the latest visible confirmed key, and the Terminal toolbar shows
a **Following** or **Paused** indicator beside the Follow button when the rail has room.
The Follow button stays accessible in narrow layouts. Reading, selecting, filtering, or scrolling pauses it while new
matches still collect. **F** resumes with the latest issue and clears the
filter; when resuming clears a non-empty filter, a `Filter cleared` alert offers
an inline **Undo** button to restore your filter, previous selection, unread set
and Paused state. **+new** reads one unread issue without resuming. **Keep this
terminal** in Options keeps discovery on that terminal while you work
elsewhere, showing an active program/branch chip with a status dot that clicks
to focus that pane when reported by the host (or **Keeping this terminal**
otherwise).

Auto-refresh is off by default. When enabled, it refreshes at most once a minute
and pauses the idle panel after five minutes. The reader flags the pause beside the fetch information. Resume through Options. Hiding Peek
does not end an active refresh lease. The timestamp is fetch time, including cache
hits, rather than proof of current Jira state. See
[refresh behavior](FEATURE-DICTIONARY.md#jp-029--auto-refresh-issue-and-local-idle-pause).

## Find and read

Open **Issues** in Terminal or My work and type to filter loaded metadata.
Press Enter to read the selection. An empty, unfocused **Filter** shows the
`/` shortcut. **Search** shows `↵` when empty or focused because Enter submits
a query to Jira.
You can also enter an allowlisted issue key of at most 512 characters, or a
same-site Jira browse URL. When Terminal has no detected keys yet, an inline
**Scan screen** button appears in the empty list when terminal scanning is
available.

Rows show a status dot and muted label. The reader highlights the same status, such as
**In progress**. A Done-group status — done, closed or resolved as whole words,
so Undone and Not done are not done — is a hollow ring.
Each full row adds a quiet assignee · updated line under the summary.
In Stack, the selected row keeps its Copy/Pin buttons visible while unselected
rows show them on hover; **right-click** a result or the reader’s key and status row in Stack or Split for a
context menu (**Copy key**, **Copy link**, **Copy branch name**, **Copy as Markdown**, **Pin/Unpin**,
**Open in Jira**, **Refresh**) without changing selection or Follow.

**Shift+F10** opens the same menu for the selected issue when the list or reader has focus.
After a permission error, **Check access** opens the issue in Jira. After a temporary failure, use **Retry**.

Click the issue key to open Jira; expand **Details (D)**, **Comments (C)**, or
**Linked Issues (L)** for more content. The Details count reflects visible fields. Comments show the author's initial beside
their name and a fine divider between entries. On capable hosts, opening a disclosure
scrolls the reader to reveal it and reader scroll position is preserved across
Options, Help and Fields for the same issue. Long prose scrolls inside the reader,
whose own scrollbar follows the host theme. Progress appears immediately left of
Refresh, replacing the timestamp while busy; the last fetch time remains in its
tooltip and returns afterward.

### Preview a Jira link from the terminal

On **herdr-app 0.1.17 or newer**, enable previews for one existing Jira Peek
connection, then select a personal Herdr layout. [Enable or disable previews](MAINTENANCE.md#terminal-link-previews).

**Cmd-click** on macOS or **Ctrl-click** on Linux opens a full Jira browse URL
from the bound site and an allowed project in a separate reader. Right-click the issue identity for copy, open and manual refresh actions. Pin is disabled in previews. Press **Escape**
to return to the terminal. Your docked issue, filter, pin, and Follow state stay
in place. Links printed by remote terminals use the same local connection.

Other links and unavailable preview routes keep Herdr's normal opener. For a
bare issue key, use the **Issues** field described above.

## List resize and presentation modes

**Stack only:** drag the strip just below the issue list up or down to resize it
smoothly, up to four rows. Its rounded grip rests at the border tone and
brightens on hover or drag. On recent Herdr versions, such as **herdr-app 0.1.21**,
the drag continues while the pointer is outside the panel and ends when you release
the button. Older versions end it when the pointer leaves the panel. Automatic sizing shows whole rows. When Issues opens empty, the first batch of matches sets
the list height. Later arrivals keep that height stable.
While filtering, the badge shows matches out of loaded issues, even with the list closed. The size stays for
this panel session. Fewer filtered matches shrink it temporarily; clearing the
filter restores your size.

Peek picks **Stack**, **Split**, **Card** or **Guard** from the width and height
the host gives it, not from where the panel is docked. Split has no grip. A short
Stack moves the selected key into the header when the title hides. Card is a
single-issue summary with one primary action, and Guard is a count with a resize
hint. The thresholds are in
[JP-045](FEATURE-DICTIONARY.md#jp-045--responsive-presentation-modes); placement
recipes are in the [toolbar guide](PANEL-INTEGRATION.md#placement-recipes).

## Copy or pin

**Y / Shift+Y** copies the key/link and the control briefly shows a checkmark. **B** (also **Copy branch name** in the row
menu, the header `...` **More** menu when the header is compact, and the Command
Palette) copies a git branch name such as `ABC-123-fix-login-redirect`: the key,
then the summary in lowercase letters and digits joined by hyphens, at most 60
characters, cut at a word. It needs only the row summary, so it works before
details load, and falls back to the key alone when the summary has no letters or
digits. A key longer than 60 characters yields no branch name rather than a
shortened key. Drag over reader text and press **Cmd+C / Ctrl+C** to copy the
selection; a plain selection and that chord stay quiet. Right-click inside the
selected text for **Copy** (the plain selection) or **Copy as quote** (a `> ...`
Markdown blockquote plus `(KEY)`). Either menu action shows one compact footer
cue and never a floating or bottom alert. Click
elsewhere or press **Escape** to dismiss without copying.
The host cannot hit-test the highlighted words, so a press
anywhere in the same selected text block opens the menu, while another block
does not. **M**, the header `...` **More** menu, and **Options →
Copy as Markdown** copy the loaded issue as Markdown without fetching
more data.

**P** toggles a pin; **K** returns to it without clearing your filter. The inline
pin targets the viewed issue; the pin, its accent row and **Return** change in
place. Unavailable actions show an alert instead. The footer height and reader
position never change. Click a pinned row's accent pin to unpin without selecting
it.

Copy key and Copy link briefly show a checkmark. Other copies use the footer.
When Partial results, a retained filter, a loading refresh or **Retry** already fill the footer status line, the copy still
confirms beside it as a compact check mark whose tooltip and accessible name give the full action, and the status and its
**Retry**, **Cancel** or **Load more** action stay.
If you copy a branch name or Markdown from a different row, the footer names
that issue, for example `ABC-42 · Branch copied`. The reader stays on your
current issue. Pinning updates the pin in place. History and cache actions
also use the footer.

Alerts above the footer are reserved for errors, warnings and actions you can
reverse, such as **Undo** after Follow clears a filter. An error or warning leads
with a small severity icon. A trailing × with the **Dismiss message** tooltip
closes the alert. An alert waits instead of expiring while **Undo**,
**Dismiss message** or its own scrolling message holds the keyboard. A message
that overflows scrolls, and only then does Tab reach it as `Message, scrollable
for the full text`. Closing or replacing the alert returns focus to the reader,
or to the panel when no reader is shown.

## Start work from an issue

Jira Peek stays read-only. It never starts agents, creates branches or worktrees,
or sends terminal input. It helps you carry an issue into the tools that do:

1. Select the issue. Press **B** to copy the branch name and **M** to copy the
   issue as Markdown (the agent brief).
2. Create the branch and worktree with one of these:
   - herdr's stock worktree mod: **New → worktree**, then paste the branch name.
   - The community
     [herdr-mission-control](https://github.com/CiprianSpiridon/herdr-mission-control)
     mod, for one-click ticket → worktree → agent.
3. Paste the Markdown brief into your agent yourself. Review it first; it holds
   issue text you did not write. Jira's **Open in coding tool** in the issue's
   Development panel also prepares a prompt, but it creates no branch.

Peek does not install or endorse these tools. Check each one before you use it.

## Arrange fields

**Options → Fields** lets you order, label, show, or hide fields in Header, Body,
or Details. **Preview** groups your unsaved layout by placement and updates as you edit.
Each section heading says where its fields appear: Header at the top, Body in the
main reader, Details in Details, Hidden not shown. Select **Placement:** on a field
to change it; a screen reader hears the visible placement first, then the field,
as in `Placement: Body for Summary`. Use Tab and Enter to choose a destination.
Escape closes the choices first. **Reset layout** restores the configured fields.
**Apply** saves a layout per connection. Back or Escape from the editor discards the draft. Labels are optional, one line, at most 80 UTF-16 code units, without
surrounding whitespace or control characters. When the file loads, only older
labels with U+061C, U+2028/U+2029, trailing whitespace left by the old 80-unit
cut, or malformed surrogates are cleaned in memory; leading whitespace and
ordinary control characters still fail. Loading an unchanged file does not
rewrite it, though initialization may save a missing entry or preferences;
**Apply** saves cleaned labels. It changes Peek's presentation, not Jira.

Choose **Add Linked Issues** to show related issues in the reader. The button
changes to **Remove Linked Issues** and keeps focus. Click again or press
Space to undo the addition. If you remove an existing field, adding it back
in the same draft restores its position, label and placement. Any text in
the custom field input stays intact.

Expand **Linked Issues** to see relationships, clickable keys, summaries and
statuses. Switch between five and all loaded links without another request.
See the [field configuration guide](AGENT-GUIDE.md#shared-reader-configuration)
for the equivalent `issuelinks` entry.

Type `attachment` in the Fields input and choose **Add** to list each file's name
and size in Details. Numbered attachment markers in text follow document order and do not identify files. Peek never downloads or previews files; use **Open in
Jira** to view one.

## Clear list

**Options → Clear list**, or **Clear list** in the header `...` menu, resets
collected keys, filter, unread state, and pin for this terminal while preserving
Follow/Paused and caches. Continuously visible keys stay suppressed after a fresh
screen baseline; deliberate lookup or scans can restore them. See
[Clear list details](FEATURE-DICTIONARY.md#jp-007--clear-list).

## Keyboard

Click **Issues** before typing on hosts older than **herdr-app 0.1.12**. On
0.1.12 or newer, the host's pane navigation can land on Peek and hand it the
keyboard (on macOS, **⌘⌥→**; use the host's own pane chord elsewhere). **Cmd+F
(macOS)** or **/** returns to the filter while Peek owns the keyboard; **Tab /
Shift+Tab** moves between controls. Letter shortcuts are ignored while typing, and
`/` is literal in the filter.

| Key | Action |
| --- | --- |
| **↑ / ↓**, **Enter** | Choose an issue, then read inside Peek; on Card, Enter opens the issue in Jira |
| **Shift+F10** | Show actions for the selected issue in the list or reader |
| **I** | Swap the Issues list and the reader without editing the query |
| **Escape** | Leave the current layer: close the reader selection menu, then in Terminal a disclosure, then the reader, then the terminal; in Split, the rail collapses before that reader-to-terminal step. In My work/Search: reader back to results. The host pane chord leaves any source; on 0.1.12+ Escape focuses a live terminal in the same tab when the Terminal origin is gone |
| `/` | Find another issue from the reader/list |
| **F**, **P**, **K** | Toggle Follow, toggle pin, return to pin |
| **Y / Shift+Y**, **B**, **M** | Copy key / copy link, copy branch name, copy issue as Markdown |
| **C / D / L** | Toggle Comments, Details, or Linked Issues |
| **Cmd+Enter / Ctrl+Enter** | Open Jira from the reader/list, outside text fields |
| **PgUp / PgDn**, **Home / End** | Page the issue list; first / last result |
| **Drag**, then **Cmd+C / Ctrl+C** | Select reader text; copy the selection |
| **Right-click** on selected reader text | Show **Copy** and **Copy as quote** beside the pointer; **Escape** or a click elsewhere dismisses |

**? Keys** shows the compact loop; **More shortcuts** has the rest of the guide
(including **Select / copy text**) and lists the `jira-peek.*` bindings you added. Peek also registers 13 actions
under **Jira Peek** in Herdr's Command Palette on hosts that support mod
palettes. Optional
[key bindings](../keys.json) include F2/F5, Alt+1/2/3 sources, Cmd+Alt+I
list/reader, Cmd/Ctrl+Shift+M for a direct Markdown copy, and the leave chord;
installation does not modify your shortcuts.

For the whole issue as Markdown, press **M** or choose **Copy as Markdown** from
the header `...` **More** menu or **Options (O)**. For text beyond the reader
viewport, **Cmd+Enter / Ctrl+Enter** opens
the issue in Jira, where normal browser keyboard scrolling applies.

## Read-only workspace

The source switcher uses three 32px icon buttons beside the title. Hover or
focus each icon to see **Terminal**, **My work** or **Search Jira**. The title
truncates first when space is tight. Guard omits the switcher.

Tab moves between controls. Enter or Space selects a source. The active icon
stays highlighted and exposes its pressed state. Selecting it again keeps the
current view and draft without refreshing. The offline demo disables switching.

All sources share Terminal's toolbar, input, list and reader positions. **Issues**
is the visible list/reader disclosure for every source. Its right-hand action is
Follow for Terminal, **Refresh My work** for My work, and **Search Jira** for
Search. In a Search reader, that action opens the query field without submitting
it. Terminal and My work show **Filter loaded issues**. Typing narrows the local list.
Search shows **Search Jira by words or key**. Press Enter or click the magnifier
to submit. Editing or clearing the draft keeps the previous results visible.
When the draft differs, the footer identifies the query behind those results.

Collection status, **Cancel**, **Retry** and **Load more** occupy the existing
bottom strip, so loading and pagination do not move the toolbar or reader. Hover
the status for connection/project scope, full status and collection fetch time.
The issue's own fetch time and Refresh remain beside the reader. Load more appears
only in the list while another page is available; it uses the submitted query, not
the draft.

Refreshing My work keeps an open reader while loading and after success if its
issue remains in the refreshed page. Failure or cancellation retains that reader;
if the issue is absent from the refreshed page, the list returns without selecting
another issue. Focus returns to the list only if the removed reader still owns it;
a deliberate focus move is preserved. Issue details keep their own fetch time. A
recoverable My work refresh failure shows **List may be stale** and **Retry** in the
list strip when results are retained. Retry requests a fresh collection page while
preserving the reader and local filter; it returns focus to the reader or list.
Failed pagination keeps **Load more**. The footer does not repeat the Issues count;
it shows partial results, the submitted query when the draft changes, or feedback the body lacks.

Empty states distinguish a new search, searching, no matches for the submitted
query, and an empty page with more pages available. Errors use short footer text;
the full reason, retry guidance and scope remain in its tooltip and accessible
name. The list strip says **List may be stale** after a failed refresh and never rewrites the issue fetch stamp.

Source switching keeps focus on the activated tab or icon and restores the source's
reader/list view, selection, loaded pages, local filter (Terminal/My work) and
unsubmitted Search draft. **Issues**, Cmd+F, `/` outside inputs and the `search`
command focus the visible field. Opening Issues selects its retained text; Search
Enter always submits, while Up/Down moves from its field to the results for
navigation and Enter to read. Escape in the Search field cancels pending
collection work and focuses results without changing source or draft. Escape in a
remote reader returns to results after closing its active disclosures. Auxiliary
screens keep their own Back/Escape behavior.

Terminal remains the initial source, with its collected keys, local filter,
Follow, unread state and terminal pins. **My work** deliberately loads unresolved
issues assigned to you in the configured projects. Reopening it retains the
session results; Refresh My work requests a new page. **Search** accepts a literal
text phrase or an allowlisted uppercase issue key. Use its Search button or press
Enter in the search field. Typing alone does not fetch, and raw JQL is not
accepted. My work filtering stays local; Enter there opens a loaded result.

Both remote sources show the connection and project scope. Pages contain at most
50 metadata rows; Load more appends unique keys in stable order, up to 200 retained
rows. "Loaded" and "partial" describe this bounded list, not a Jira total. Details
load through the existing reader. Returning to the list retains the selection and
query and focuses the results. Each source retains its native list scroll handle;
the host exposes a readable scroll offset but no offset setter, so exact scroll
restoration across unmounts is not guaranteed. Terminal-only actions remain unavailable in remote
sources. Existing `search` focuses the visible filter or Search field; `back`
additionally returns a remote reader to results.

Cancel and source/query changes retire pending results. Collection failures do not
revoke unrelated issue access. Refresh failures retain loaded results with a stale
message. Authentication loss clears connection state. Rate limiting reports a retry delay in minutes and blocks collection
submission until that time, including queued work after source switching or
Cancel. Late rate limits from an older connection are ignored. There is no
automatic collection retry or polling.

Discovery requires the REST backend. TWG and the legacy shell bridge retain their
existing issue-reading capability; they do not gain a search transport or silently
switch backends. Explicit search text and generated scoped queries go to Jira only
on deliberate submission/entry. Terminal content never becomes a remote query.
Collection pages are session memory only, with no persistent search cache.
A late issue denial retires that issue across retained sources within the same
connection; stale connection results are ignored. Source behavior is specified in
[JP-043](FEATURE-DICTIONARY.md#jp-043--my-work-and-explicit-jira-search) and
[JP-044](FEATURE-DICTIONARY.md#jp-044--source-reader-and-back).

Optional source shortcuts (**Alt+1** Terminal, **Alt+2** My work, **Alt+3** Search
Jira) are in the [bindings example](../keys.json), scoped to `mod:jira-peek`.
They select a source while Peek owns focus, keep drafts and views, and do not
open a hidden panel. Replace the chords to suit you; installation never changes
your shortcuts.

The bottom of **Options** shows the installed Jira Peek version and a **What’s
new** link that opens that version's release notes in your browser. When an
earlier `manage update --check` found a newer numbered release, a quiet line
below it reads `Update available: <version>`. Jira Peek never checks for
updates by itself; the line only shows the last result.

Options, Fields and Connection use a consistent header Back arrow with a named
destination on hover/focus. Fields keeps Apply in the header; Back/Escape discards
the draft. Connection returns to the screen that opened it.

## Known limitations (full list)

- On macOS arm64 with stock **herdr-app 0.1.20** and **herdr-core 0.1.23**, the
  isolated native fixture passed, including native pointer checks of the header
  More menu (open, outside press, reopen, Escape) and keyboard entry. On stock
  **herdr-app 0.1.18** and **herdr-core 0.1.22**, a separate isolated pointer
  check, also with fictional data, passed for: the row menu opening with a
  right-click, completely visible at fonts 13 and 20, and closing with Escape;
  hover, drag up/down and click of the list resize handle; selection of the
  partly visible row; and hover on the Details row. A manual check in the
  isolated fictional window also passed: repeated Pin → Unpin → Pin with the
  pointer on the selected row (also after scrolling and after selecting another
  issue), and Copy as Markdown from the row's right-click menu, pasted into a
  text editor, gave the correct fictional issue. Still unverified: Linux GUI,
  complete screen-reader use, live Jira access, live terminal link previews,
  physical keyboard walkthroughs, and the loading animation (frozen in five
  frames). Live pointer/keyboard interaction with the 0.1.16–0.1.18 UI/UX
  additions also remains unverified, separate from unit tests: Command Palette,
  reader `ScrollHandle` auto-scroll, GPU animations, the agent
  status chip, and choosing row menu items with a pointer or keyboard, except
  that only **Copy as Markdown** was chosen with the pointer. The reader
  selection menu is newer still: its pointer placement, both copy actions and
  the Escape/outside dismissal need their own isolated run.
- Linked Issues uses the same native Button disclosure pattern as
  Details/Comments. Its accessible name states expanded/collapsed. Stock
  herdr-app 0.1.15's script Accordion binding drops labels/focus, so no separate
  expanded-state attribute is exposed. Full screen-reader use remains unverified.
- Keyboard-only entry needs **herdr-app 0.1.12 or newer** and the host's pane
  navigation; on older hosts click Issues first. Pane entry and Escape return
  passed the isolated native fixture on herdr-app 0.1.16; the 0.1.16
  checker/window/watch refinements still need a live native check, and unit tests
  do not prove native keyboard behavior. Wheel/trackpad scrolling may still be
  needed for long content, and hiding Peek may reset reading position. Peek ships
  no patched host.
- Polling can miss transient keys or collect a stable fragment. Missing metadata
  does not prove an issue is absent. Rich content is bounded plain text; images,
  active body links, and some content are omitted. Open Jira for complete content
  and current permissions.
- Text selection is pointer-driven and **Cmd+A / Ctrl+A** selects one text block.
  Cross-field, keyboard caret, and screen-reader selection are not promised. The
  host trims outer whitespace on selection copy. Whole-block copying passed
  isolated native checks; partial-drag copying remains inconclusive. The
  right-click menu follows a 0.1.21 host limit: it opens for a press anywhere in
  the same selected block, because the host exposes no highlight hit-testing,
  and its clipboard payloads are not yet proven natively. Check the pasted
  content, or use **Copy as Markdown**. See
  [selection details](FEATURE-DICTIONARY.md#jp-042--selectable-reader-text).
- Clipboard copies can expose private issue content and persist in history or OS
  sync. Markdown copy includes configured Details even when collapsed and loaded
  comments; Hidden fields are excluded, with no additional redaction. Treat copied
  text as data, never shell commands, and review before pasting into a renderer or
  agent. See [clipboard limits](FEATURE-DICTIONARY.md#jp-041--copy-as-markdown)
  and [security and cleanup rules](../SECURITY.md).
- Hiding retains panel memory; removing it or quitting discards that memory.
  Credentials, disk caches, clipboard, and backups have separate lifetimes. Peek
  targets stock herdr-app and ships no patched host; historical source highlighting
  and native input patches are retired.
