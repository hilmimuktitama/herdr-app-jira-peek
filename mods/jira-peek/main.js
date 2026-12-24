import { View, div, svg } from "gpui-kit";
import * as gpuiBase from "gpui-base";
import { h_flex, v_flex, Button, Toggle, Scrollbar, v_virtual_list, Input, InputState, VirtualListScrollHandle, TextView } from "gpui-base";
import * as herdr from "herdr";
import { appHome, exec, hc, focused, terminals, panes, theme, settings, props, layout, readTextFile, writeTextFile, watchFolder, pickFolder, nextCommand, run } from "herdr";
import { DiscoveryModel, PeekModel, focusedSource, extractKeys, issueLink, issueBranchName, parseIssueKey, statusColor, statusIsDone, uiPreferences, readerPreferences, displayDate, FIELD_NAMES, FIELD_SECTIONS, MAX_LAYOUT_FIELDS, validFieldId, cleanFieldLabel, defaultFieldLayout, readFieldLayout, parseFieldFile, connectionFieldLayout, updateFieldFile, requestedReaderFields, placedFields, issueAsMarkdown, linkedIssueData, presentationMode, stackTitleVisible, splitRailWidth, readerMaxWidth } from "./model.js";
import { seedDemo } from "./demo.js";

const ROOT = "mods/jira-peek";
// Stock host icons a button may use instead of a Jira Peek icon. The bundle must not
// gain files an older managed updater does not know, so the icon belongs to the host and
// is probed once at init; without it (or without the file API) the button keeps its fallback.
const HOST_ICONS = { branch: { asset: "mods/workspace-chrome/git-branch.svg", fallback: "copy" } };
// Release notes for the installed version. Only a strict semver-like string reaches the URL.
const RELEASE_RE = /^\d+\.\d+\.\d+$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;
const RELEASE_NOTES_URL = "https://github.com/hilmimuktitama/herdr-app-jira-peek/releases/tag/v";
// The list shows at most four rows; allow two more for native overdraw.
const MAX_RESULT_ACTION_ROWS = 6;
const MAX_LIST_ROWS = 4;
// The one clipboard failure message. The alert lane treats this exact text as
// the copy's own feedback, so a later copy retires it and no other alert.
const COPY_FAILED = "Could not copy to the clipboard.";
// Friendly labels for host bindings shown under More shortcuts. Unknown
// commands fall back to the command name so a new native action still appears.
const BINDING_LABELS = {
  follow: "Toggle Follow", refresh: "Refresh issue", "source-terminal": "Terminal source",
  "source-mine": "My work source", "source-search": "Search Jira source",
  "copy-issue": "Copy as Markdown", leave: "Leave Peek", pin: "Pin issue",
  unpin: "Unpin issue", "copy-key": "Copy issue key", "copy-link": "Copy issue link",
  "copy-branch": "Copy branch name",
  "toggle-issues": "Issues list / reader",
  open: "Open in Jira", comments: "Comments", details: "Details", options: "Options",
  help: "Keyboard shortcuts", search: "Focus the filter", peek: "Focus Peek",
  back: "Back", hide: "Hide Peek", reader: "Collapse to reader", issues: "Expand Issues",
  unseen: "Next unread", pause: "Pause Follow", resume: "Resume Follow",
  scan: "Scan screen", history: "Read history", "clear-list": "Clear list",
  "clear-cache": "Clear cache", reconnect: "Reconnect", fields: "Fields",
  connection: "Connection", setup: "Set up Jira", "comments-retry": "Retry comments",
  focus: "Take keyboard focus", browse: "Browse / filter",
};
const LINKED_KEY_IDS = Array.from({ length: 100 }, (_, i) => `linked-key-${i}`);
const KEY_BUTTON_INSET = 5; // Four pixels of padding plus the focus border.
// A click on the six-pixel grip can wobble; require a deliberate drag before
// replacing the chosen list height.
const RESIZE_DRAG_THRESHOLD = 6;
// Icon targets are 32px with a 16px glyph; the glyph keeps an 8px inset. A
// trailing icon cluster pulls in by 6px so its glyph edge shares the text
// gutter used by the header, navigation, reader actions and keycaps.
const TRAILING_ICON_INSET = 6;
const ICON_TARGET = 32;
const ICON_SIZE = 16;
const ROW_RADIUS = 7;
const JIRA_SITE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net\/?$/i;
const CLOUD_ID = /^[A-Za-z0-9-]{1,128}$/;
const READER_SECTION_GAP = 12;
// Ordinary reader children sit this far apart; a dense Split reader uses less.
const READER_GAP = 10;
// The scrolling reader keeps its last section clear of the fixed footer. A
// partially scrolled row must never sit flush against the footer border.
const READER_BOTTOM_GAP = 12;
// Short Stack shares one outer scroll. Its last reader line needs its own
// breathing room before the fixed footer border.
const SINGLE_SCROLL_BOTTOM_GAP = 12;
const DETAILS_FIELD_GAP = 10;
// Measured from the native fixture at UI font 20: the full stamp is ~15.3em
// for the fixture date and up to ~15.5em for the widest month; the compact
// stamp is ~11.4em. Keep a small margin over both so a host font change grows
// the row instead of clipping the zone.
const FRESHNESS_FULL_EM = 15.7;
const FRESHNESS_COMPACT_EM = 11.5;
const ISSUE_ACTIONS = new Set(["quick-copy-key", "quick-copy-link", "quick-refresh", "quick-pin", "open", "retry-refresh",
  "copy-key", "copy-link", "copy-branch", "copy-issue", "refresh", "comments-toggle", "comments-retry", "details-toggle", "linked-toggle", "linked-more",
  "menu-copy-key", "menu-copy-link", "menu-copy-branch", "menu-copy-issue", "menu-open", "menu-refresh", "card-open", "card-copy-key", "card-pin"]);
// The reader's selection menu has two actions. Copy writes the selected text
// unchanged; Copy as quote reuses the Markdown blockquote plus key format.
const SELECTION_MENU_ITEMS = ["selection-copy", "selection-quote"];
const MESSAGES = {
  configuration_missing: "Set up Jira or choose an existing configuration folder.",
  connection_changed: "Your connection changed. Reconnect to load its current issues.",
  connection_failed: "Check your private configuration and Jira authentication, then reconnect.",
  dependencies_missing: "Your configured Jira backend is unavailable. Restore it, then reconnect.",
  request_failed: "Could not load Jira data. Refresh to retry.",
  invalid_request: "This request is outside the configured project allowlist.",
  permission_denied: "Jira denied this request. Check issue access and token permissions.",
};

// The host exposes focusable pane landing from 0.1.12. Ignore any suffix so a
// prerelease of a supported version still enables the local keyboard hints.
// True when `latest` (strict x.y.z) is newer than `installed` (x.y.z with an optional
// suffix). A suffixed install counts as older than the same x.y.z. Never throws.
function isNewerRelease(latest, installed) {
  if (typeof latest !== "string" || typeof installed !== "string" || !RELEASE_RE.test(latest) || !VERSION_RE.test(installed)) return false;
  const a = latest.split(".").map(Number), b = installed.split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return installed.includes("-");
}

function hostVersionAtLeast(value, minimum) {
  const parse = text => {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ""));
    return match ? match.slice(1, 4).map(Number) : null;
  };
  const actual = parse(value), wanted = parse(minimum);
  if (!actual || !wanted) return false;
  for (let index = 0; index < actual.length; index++) {
    if (actual[index] !== wanted[index]) return actual[index] > wanted[index];
  }
  return true;
}

// Compact age of an agent state change ("<1m", "4m", "3h", "2d"). A clock that
// ran slightly ahead of the host counts as just now.
function agentAgeLabel(elapsedMs) {
  const minutes = Math.floor(Math.max(0, elapsedMs) / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// Reader prose is rendered through TextView so native drag-selection and
// Cmd+C/Ctrl+C work. HTML is the only TextView format that preserves plain
// text structure without reinterpreting it: escaping prevents issue text from
// becoming markup, and Markdown would reinterpret the issue as formatting.
// herdr-app 0.1.19+ renders <pre> as a grey monospace code block, so the text
// is laid out as proportional prose instead: blank-line-separated blocks are
// joined with <br><br> inside one <div> (a <p> adds half-line margins that
// do not match the old gallery; <div> and <br> were checked natively on
// herdr-app 0.1.20), single newlines become <br>, tabs expand to 4-column tab
// stops, and indentation or runs of 2+ spaces alternate &nbsp; with a normal space so
// they stay visible yet can still wrap. Single spaces stay normal.
// Trade-off: native Cmd+C copies a &nbsp; as U+00A0, which cannot be
// normalized, so &nbsp; is limited to indentation and multi-space runs. Copy
// quote normalizes U+00A0 back to a space. Copy issue and Copy as Markdown are
// built from model data, not this HTML. An empty value renders as <div></div>.
function escapeReaderText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function expandReaderTabs(line) {
  let out = "";
  for (const ch of line) {
    if (ch === "\t") out += " ".repeat(4 - (Array.from(out).length % 4));
    else out += ch;
  }
  return out;
}

// The bridge projects a Jira heading as its text over a "────────" rule and a
// blank line. The reader drops that rule and gap so a heading sits directly
// above what it introduces. It adds no markup: herdr-app 0.1.20's TextView
// paints <b>/<strong> at the regular weight. A standalone rule (Jira's
// divider) and every other line stay literal text.
const HEADING_RULE = "────────";
function readerTextHtml(value) {
  const blocks = [];
  let current = [], heading = false;
  const lines = String(value ?? "").replace(/\r\n?/g, "\n").split("\n");
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    if (raw.trim() && lines[index + 1] === HEADING_RULE && raw !== HEADING_RULE) {
      if (current.length) blocks.push(current);
      current = [escapeReaderText(expandReaderTabs(raw.trim()))];
      heading = true; index++;
      continue;
    }
    const line = escapeReaderText(expandReaderTabs(raw));
    if (!line.trim()) { if (current.length && !heading) { blocks.push(current); current = []; } continue; }
    heading = false;
    current.push(line.replace(/^ +| {2,}/g, run => Array.from(run, (_c, i) => (i % 2 === 0 ? "&nbsp;" : " ")).join("")));
  }
  if (current.length) blocks.push(current);
  return blocks.length ? `<div>${blocks.map(block => block.join("<br>")).join("<br><br>")}</div>` : "<div></div>";
}

// Comment bodies have no stable Jira ID in Peek's projection. Index plus a
// content digest keeps duplicate identical comments distinct while changing
// the identity when a refresh reorders or edits the discussion.
function fnv1a32(value) {
  let hash = 0x811c9dc5;
  const text = String(value ?? "");
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

class SelectedIssueRow extends View {
  init(p) { this.renderRow = p.renderRow; this.currentKey = p.currentKey; }
  render() {
    const key = this.currentKey();
    if (key !== this.renderedKey) { this.renderedKey = key; this.hovered = false; }
    return this.renderRow(this.hovered === true).on_hover((hovered, cx) => {
      if (this.hovered === hovered) return;
      this.hovered = hovered; cx.notify();
    });
  }
}

class ResultRowActions extends View {
  init(p) { this.renderActions = p.renderActions; }
  render() { return this.renderActions(); }
}

export default class JiraPeek extends View {
  init(_props, cx) {
    this.workspaceSource = "terminal"; this.remoteViews = {}; this.viewGeneration = 0;
    this.model = new PeekModel(); this.epoch = 0; this.revision = 0;
    // The native checker loads the mod for real. It still renders once, but
    // must not start helpers, watchers, timers or preference writes.
    const checking = this.checking = herdr.checking?.() === true;
    const options = checking ? null : props();
    this.linkPreview = options?.overlay ? options.linkPreview || null : null;
    // `closed` is the generic controller disposal and async-completion guard.
    this.closed = false;
    // A button reads this set at render time; a menu opens long after the probe settles.
    this.hostIcons = new Set();
    this.hostIconsReady = checking ? Promise.resolve() : this.loadHostIcons();
    // The pane id captured on the host's focus command. Null for a layout
    // block (no pane) and for an overlay.
    this.hostPane = null;
    // A layout mod block has no host focus signal; its region ring is a short
    // pulse after entry/interaction instead of a persistent focus ring.
    this.focusPulseUntil = 0; this.focusPulseActive = false; this.pointerFocus = false;
    this.hostOwnedFocus = false;
    this.width = 400; this.height = 800; this.watchers = []; this.folderWatches = new Set();
    // Two feedback lanes, routed explicitly by their producers. The bottom
    // alert (`note`) is only for something the person must act on: a failure,
    // a warning, or a step they can undo. Routine success and progress use the
    // compact footer cue (`cueText`) and never float over the reader.
    this.note = ""; this.noteKind = ""; this.copyAlert = false;
    // The zoom the layout sizes were last reported at. A zoom change can leave
    // the logical size unchanged, so it is tracked separately.
    this.layoutZoom = this.zoomScale();
    // Both lanes are transient: a revision stops a stale timer from clearing a
    // newer message. An alert whose controls own the keyboard pauses its own
    // expiry instead of taking Undo or Dismiss away from the user.
    this.noteTimer = null; this.noteRevision = 0; this.filterClearUndo = null;
    this.notePaused = false; this.alertMessageOverflow = null;
    this.cueText = ""; this.cueLabel = ""; this.cueTimer = null; this.cueRevision = 0;
    this.handle = cx.focus_handle(); this.readerHandle = cx.focus_handle(); this.rootFocus = cx.focus_handle();
    this.helpHandle = cx.focus_handle();
    // Measured panel origin in window pixels, and the right press that opened
    // a context menu and is still bubbling to the root for a placement
    // measured from that press.
    this.panelOrigin = null; this.menuOriginPending = null;
    // TextView owns its own focus handle; this flag lets reader shortcuts and
    // footer state treat a native text selection as reading. The context token
    // prevents a stale flag from surviving an issue or source change.
    this.readerTextFocus = false; this.readerTextFocusContext = null;
    // Escape/parse work is proportional to the rendered text. Cache the
    // current issue's HTML by stable element id and comment digests by object.
    this.readerTextCache = new Map(); this.commentHashCache = new WeakMap();
    // Herdr 0.1.12+ lets pane.go land on a focusable mod. Older hosts keep the
    // click-only hints; absent or unreadable host metadata disables entry too.
    let hostVersion = null;
    try { hostVersion = herdr.updates?.()?.app?.version ?? null; } catch { /* older host */ }
    this.focusableHost = hostVersionAtLeast(hostVersion, "0.1.12");
    this.listScroll = VirtualListScrollHandle.new();
    this.readerScroll = this.createScrollHandle();
    // Reads the alert message's own content and viewport, so only a real
    // overflow joins the tab order (the inner text height is the fallback).
    this.alertScroll = this.createScrollHandle();
    this.pendingReaderScroll = null;
    this.savedReaderScroll = null;
    this.restoreReaderScrollPending = false;
    this.readerSelection = null;
    this.rowContextMenu = null;
    this.forceMetadataKey = null;
    this.copyNote = ""; this.copyValue = null; this.copyScope = null; this.copyContext = null; this.copyCue = false; this.copyCueText = "";
    this.copyCueRow = null; this.copyCueSelection = null;
    this.copyNoteRevision = 0; this.moreOpen = false; this.headerMenuOpen = false; this.helpTopic = null;
    this.connectionParent = "options";
    this.fieldFileText = null; this.fieldFileDocument = parseFieldFile(null); this.fieldReadRevision = 0; this.fieldFileError = "";
    this.preferencesSaving = false; this.preferenceError = "";
    this.issuesExpanded = false; this.disclosureIdentity = null; this.commentsOpen = false; this.detailsOpen = false;
    this.linkedOpen = true; this.linkedAll = false; this.linkedSlots = [];
    this.actionFocus = Object.fromEntries([
      "source-terminal", "source-mine", "source-text", "discovery-submit", "discovery-cancel", "discovery-more", "discovery-retry", "clear-search",
      "pin", "follow", "unseen", "reader-focus", "more", "scan", "history", "live-refresh",
      "quick-pin", "pinned-return", "whats-new",
      "connection", "clear-cache", "clear-list", "menu-options", "menu-hide", "choose-config", "reconnect", "refresh", "retry-refresh", "open",
      "copy-key", "copy-link", "copy-branch", "copy-issue", "quick-copy-key", "quick-copy-link", "quick-refresh", "clear-filter", "results-clear-filter", "comments-toggle", "comments-retry", "details-toggle", "dismiss-note", "undo-filter-clear", "alert-message", "empty-scan", "dismiss-lookup", "setup-open", "setup-back", "setup-save",
      "setup-token-link", "setup-scoped", "setup-retry", "settings-back", "settings-choose", "settings-reconnect",
      "help", "shortcuts", "help-back", "help-token-link", "options-back", "hide", "fields", "fields-back", "fields-apply", "fields-reset", "fields-empty", "fields-add", "fields-path", "fields-linked", "linked-toggle", "linked-more",
      "reader-issues", "menu-copy-key", "menu-copy-link", "menu-copy-branch", "menu-copy-issue", "menu-open", "menu-refresh",
      "ctx-copy-key", "ctx-copy-link", "ctx-copy-branch", "ctx-copy-issue", "ctx-pin", "ctx-open", "ctx-refresh",
      ...SELECTION_MENU_ITEMS,
      "card-open", "card-copy-key", "card-pin", "card-retry", "card-reconnect", "card-setup", "card-choose-config", "guard-setup",
      ...LINKED_KEY_IDS,
    ].map(id => [id, cx.focus_handle()]));
    for (const topic of ["peek", "options", "fields", "connection", "setup"]) {
      for (const [title] of this.helpSections(topic)) {
        this.actionFocus[this.helpSectionId(title)] ||= cx.focus_handle();
      }
    }
    // Live restores only a prior explicit opt-in; absent/malformed state stays off.
    // A checker run renders a neutral panel and reads no stored session choices.
    const preferences = this.legacyPreferences = uiPreferences(checking || this.linkPreview ? null : localStorage.getItem("preferences"));
    this.live = preferences.live;
    this.autoRefreshPreference = preferences.live; this.idlePaused = false;
    this.lastInteraction = this.now(); this.lastLiveAttempt = 0;
    this.windowInactive = false;
    this.discoveryInput = InputState.new({ placeholder: "Jira by words or key" });
    this.discoveryInput.on("change", (_e, cx) => {
      if (this.model.mode === "text") { this.model.draft = this.discoveryInput.value(); cx.notify(); }
    });
    this.discoveryInput.on("submit", (_e, cx) => this.discover(cx));
    this.discoveryInput.on("focus", (_e, cx) => {
      this.releaseReaderTextFocus(); this.interact(); this.typing = false;
      this.formInputFocus = this.discoveryInput;
      const previous = this.selectQueryOnFocus; this.selectQueryOnFocus = null;
      if (previous && this.discoveryInput.value() === previous) this.discoveryInput.set_selected_range({ start: 0, end: previous.length });
      cx.notify();
    });
    this.discoveryInput.on("blur", (_e, cx) => { if (this.formInputFocus === this.discoveryInput) this.formInputFocus = null; cx.notify(); });
    this.input = InputState.new({ placeholder: "loaded issues" });
    this.input.on("change", (_e, cx) => {
      this.inputChanged(cx);
    });
    this.input.on("submit", (_e, cx) => { this.interact(); this.submit(cx); });
    this.input.on("focus", (_e, cx) => {
      this.releaseReaderTextFocus();
      const passive = !!this.previewFocus && this.previewFocus === this.model.current;
      const preserveFollow = passive || this.clearFocus === this.model.current;
      this.clearFocus = null; this.previewFocus = null;
      if (!passive) this.interact();
      this.typing = true; this.issuesExpanded = true;
      this.model.leaveReader();
      if (!preserveFollow) this.model.browse();
      const previous = this.selectQueryOnFocus;
      this.selectQueryOnFocus = null;
      if (previous && this.input.value() === previous) this.input.set_selected_range({ start: 0, end: previous.length });
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => { this.typing = false; this.clearFocus = null; this.previewFocus = null; cx.notify(); });
    this.demo = !this.linkPreview && options?.demo === true;
    // Non-blocking: Options renders the footer once this resolves. Opening Options retries a failed read.
    this.loadInstalledVersion(cx);
    if (checking) this.loading = false;
    else if (this.demo) { seedDemo(this.model); this.loadFieldLayout(); }
    else this.connect(cx);
    this.rowActions = []; this.rowRefreshPending = false; this.rowRenderRevision = 0;
    // Keep the reader behind a closure: set_props rollback must not traverse
    // the controller's entire state graph when rebuilding this small view.
    // Keep separate retained entities for the fixed row and the virtual list
    // so pin transitions do not move a retained entity between native parents.
    this.selectedRow = this.newSelectedRow(cx);
    this.pinnedSelectedRow = this.newSelectedRow(cx);
    // Native virtual rows cannot register handlers. Retain action views only
    // for the requested viewport, not for all 200 collected issues.
    this.resultActionRows = new Map(); this.resultActionIndices = [];
    this.pinnedResultActions = null;
    // A cached virtual-list layout does not drain Promise jobs on stock hosts.
    // Establish a native wake outside layout so a range request cannot leave
    // the Promise-based row worker asleep. Idle ticks do not redraw or read Jira.
    this.pendingResultActionRange = null;
    if (!checking) {
      this.rowWakeTimer = cx.timer.every(100, cx => {
        if (this.closed) return;
        // A paused alert waits for focus to leave its own controls. This wake
        // already watches external focus moves, so resume here: no second
        // timer and no polling loop of its own.
        if (this.notePaused) this.resumeNoteExpiry(cx);
        // The host delivers "focus" after the keyboard has already moved. Keep
        // the terminal we came from while Peek is unfocused so Escape can return.
        if (!this.isPeekFocused()) this.rememberOrigin();
        // External pane.go or a terminal click never calls our leave paths.
        // Drop the soft text flag and the region ring on the next wake.
        if (this.pointerFocus || this.typing || this.formInputFocus || this.readerTextFocus || this.hostPane) {
          if (this.hostFocusVisible()) this.hostOwnedFocus = true;
          else if (this.hostOwnedFocus || this.hostPane) {
            this.clearSurfaceFocus();
            cx.notify();
          } else if (this.readerTextFocus) {
            this.releaseReaderTextFocus();
            cx.notify();
          }
        }
        const pulse = this.now() < this.focusPulseUntil;
        if (pulse !== this.focusPulseActive) { this.focusPulseActive = pulse; cx.notify(); }
        if (this.surfaceWorkPending) {
          this.surfaceWorkPending = false;
          this.reconcileSurface(cx);
        }
        const recovery = this.linkedFocusRecovery; this.linkedFocusRecovery = null;
        if (recovery) {
          if (this.issueContextCurrent(recovery.context) &&
              (recovery.control ? this.actionFocus[recovery.control]?.is_focused()
                : this.readerIsFocused() && this.readerTextScope === "links" && this.readerTextBlock === recovery.text)) {
            this.syncLinkedFocus(cx, recovery.slots);
          }
          // Retire the temporary native holder even when recovery is canceled.
          cx.notify();
        }
        // Virtual-list render runs inside native layout; defer row allocation
        // and selection refreshes to this native timer so a paint frame cannot
        // blank the retained rows.
        if (this.pendingResultActionRange) {
          const range = this.pendingResultActionRange; this.pendingResultActionRange = null;
          this.requestResultActionRows(range);
        }
        // Row clicks also depend on the Promise worker. A native wake must
        // complete queued actions even when that worker has not resumed.
        // drainRowActions removes the queued batch before executing any entry, so
        // the worker and timer cannot apply a pin toggle or clipboard write twice.
        if (this.rowActions.length) this.drainRowActions(cx);
        if (this.rowRefreshPending) this.updateSelectedRows(cx);
      });
      this.rowTask = cx.spawn(async cx => {
        for (;;) {
          if (!this.rowActions.length && !this.rowRefreshPending) await new Promise(resolve => { this.rowWake = resolve; });
          this.rowWake = null;
          if (this.closed) return;
          this.drainRowActions(cx);
          if (this.rowRefreshPending) {
            this.updateSelectedRows(cx);
          }
        }
      });
      cx.spawn(async (cx) => {
        for (;;) {
          const command = await nextCommand();
          this.handleCommand(command, cx);
        }
      });
      if (this.live) this.scheduleLive(cx);
    } else {
      // No native wake, row worker or command loop during `herdr-app check`.
      this.rowWakeTimer = null; this.rowTask = null; cx.notify();
    }
  }

  rememberOrigin() {
    if (typeof focused !== "function" || typeof panes !== "function") return;
    if (this.isPeekFocused()) return;
    const context = focused();
    if (!context?.terminal) return;
    const address = context.shown || context.terminal;
    if (!terminals().some(t => t.address === address)) return;
    this.origin = { space: context.space, tab: context.tab, terminal: address, backingTerminal: context.terminal, pane: context.pane || null };
  }

  // pane.go invokes this through nextCommand() after the keyboard has moved
  // onto the panel. Keep it synchronous: the next key already belongs here.
  // Do not call browse(cx) here; entering alone must not pause Follow.
  focus(cx) {
    this.releaseReaderTextFocus();
    this.typing = false; this.formInputFocus = null; this.previewFocus = null;
    this.clearFocus = null; this.selectQueryOnFocus = null;
    this.pointerFocus = false;
    this.hostPane = this.focusedPaneId();
    this.hostOwnedFocus = this.hostFocusVisible();
    if (!this.regionRingPersistent()) this.focusPulseUntil = this.now() + 1500;
    this.focusEntryTarget();
    cx?.notify();
  }

  focusedPaneId() {
    try { return focused()?.pane ?? null; } catch { return null; }
  }

  // The host already draws the pane ring. This decides whether Peek's own
  // region ring may paint. A pane copy yields to a focused terminal or another
  // pane; a layout block has no pane; an overlay owns the keyboard locally.
  hostFocusVisible() {
    try {
      if (typeof props === "function" && props()?.overlay) return true;
      const context = focused();
      if (!context) return true;
      if (this.hostPane) return context.pane === this.hostPane;
      // A terminal block (including a layout block) has no model pane, so the
      // pane table cannot identify it. Any terminal focus means Peek lost the
      // keyboard; a layout mod block reports no terminal while it has it.
      if (context.terminal) return false;
      // A layout mod block has no pane while it holds the keyboard. Any
      // focused pane means the block lost it to a terminal or another pane.
      if (!context.pane) return true;
      // A pane copy can be clicked without a focus command. Claim a focused
      // jira-peek pane; any other pane is not ours. A pane the table does not
      // list is a layout block or a stale sample, so keep the local ring.
      const pane = panes().find(candidate => candidate.pane === context.pane);
      return !pane || pane.mod === "jira-peek";
    } catch { return true; }
  }

  // Pane copies have a reliable focused pane id; overlays own the keyboard.
  // A layout mod block does not: focused() keeps reporting the terminal, no
  // blur command arrives, and its handles stay focused, so a persistent ring
  // could never be cleared. Use a short pulse there instead.
  regionRingPersistent() {
    try {
      if (props()?.overlay) return true;
      const paneId = this.hostPane || this.focusedPaneId();
      if (!paneId) return false;
      return panes().find(candidate => candidate.pane === paneId)?.mod === "jira-peek";
    } catch { return false; }
  }

  isBareSurface() {
    try {
      const options = props();
      return !!options?.bare && !options.overlay && this.presentation !== "card" && this.presentation !== "guard";
    } catch { return false; }
  }

  blurInputs() {
    const formInput = this.formInputFocus;
    this.input?.blur?.();
    this.discoveryInput?.blur?.();
    if (formInput !== this.input && formInput !== this.discoveryInput) formInput?.blur?.();
  }

  clearSurfaceFocus() {
    this.pointerFocus = false; this.focusPulseUntil = 0; this.focusPulseActive = false;
    this.hostPane = null; this.hostOwnedFocus = false;
    this.blurInputs();
    this.releaseReaderTextFocus();
    this.typing = false; this.formInputFocus = null; this.previewFocus = null;
    this.clearFocus = null; this.selectQueryOnFocus = null;
  }

  // Paint internal section accent rings for keyboard navigation (:focus-visible),
  // never as a temporary flash on pointer clicks. A bare sheet panel paints none,
  // like Files and Changes: the host reports no focus loss there, so a timed
  // ring would blink on and off with each key.
  regionRingVisible() {
    return !this.pointerFocus && !this.isBareSurface() && this.regionChromeVisible();
  }

  regionChromeVisible() {
    if (this.regionRingPersistent()) return this.hostFocusVisible();
    // Sheet panels have no host border. Local input modality marks the section.
    // Some hosts report the terminal during block entry. A loss is reliable
    // after the host has reported that Peek held focus.
    if (this.pointerFocus) return !this.hostOwnedFocus || this.hostFocusVisible();
    if (this.now() < this.focusPulseUntil) return true;
    try {
      const context = focused();
      return !context || (!context.terminal && !context.pane);
    } catch { return true; }
  }

  // Focus the topmost visible control. Never focus a collapsed list.
  focusEntryTarget() {
    if (this.rowContextMenu) { this.focusRowContextMenuStart(); return; }
    if (this.headerMenuOpen) { this.focusHeaderMenuStart(); return; }
    if (this.helpTopic) { this.actionFocus["help-back"]?.focus(); return; }
    if (this.moreOpen) { this.actionFocus["options-back"]?.focus(); return; }
    if (this.fieldEditor) { this.actionFocus["fields-back"]?.focus(); return; }
    if (this.connectionSettings) { this.actionFocus["settings-back"]?.focus(); return; }
    if (this.setup) {
      if (this.setup.loading) this.actionFocus["setup-back"]?.focus();
      else if (this.setup.busy) this.rootFocus.focus();
      else (this.setup.base || this.actionFocus["setup-back"])?.focus();
      return;
    }
    // Card and Guard mount no list or reader. Focus their one stable action
    // instead of a handle whose surface is absent at this size.
    if (this.presentation === "guard" || this.presentation === "card") { this.rootFocus.focus(); return; }
    if (this.issuesExpanded && this.model.rows().length) { this.handle.focus(); return; }
    if (!this.issuesExpanded && this.issueActionKey()) { this.readerHandle.focus(); return; }
    // A layout block must not focus a native input on entry: the host does not
    // blur its handles when pane focus leaves, so the input border would stay
    // blue. Keep the custom list container and let / reach the filter.
    if (!this.regionRingPersistent()) { this.handle.focus(); return; }
    this.searchInput().focus();
  }

  // Back acts only when a view, panel or discovery mode can close.
  backWouldAct() {
    return !!(this.helpTopic || this.setup || this.fieldEditor || this.connectionSettings || this.moreOpen || this.model.mode);
  }

  // Host mouse "back" button (hosts without it never call this). Same path and
  // guards as the `back` command; "forward" is not bound (no forward history).
  bindMouseBack(el) {
    if (typeof el?.on_mouse_down !== "function") return el;
    // An older host may reject the button name; keep the panel working then.
    try { return el.on_mouse_down("back", (_e, cx) => this.mouseBack(cx)) || el; } catch { return el; }
  }

  mouseBack(cx) {
    if (this.linkPreview || !this.backWouldAct()) return;
    cx.stop_propagation();
    this.pointerPress(cx);
    this.handleCommand("back", cx, "pointer");
  }

  handleCommand(command, cx, modality = "keyboard") {
    if (this.linkPreview) return;
    if (command === "leave") { this.leave(cx); return; }
    if (command === "focus") { this.focus(cx); return; }
    // Guard has no session shortcut beyond host entry, leaving, closing and
    // Back. Host-bound F2/F5 style commands must not act behind it either.
    if (this.presentation === "guard" && !["back", "hide"].includes(command)) return;
    // Card owns one issue and mounts no list, filter or source navigation.
    // Block host-bound commands that would focus or mutate those absent views.
    if (this.presentation === "card" && ["search", "browse", "toggle-issues", "issues", "reader",
      "source-terminal", "source-mine", "source-search", "follow", "unseen"].includes(command)) {
      cx.notify(); return;
    }
    if (modality === "keyboard") this.keyboardFocus(cx);
    if (command === "browse") { this.browse(cx); return; }
    if (command === "back") {
      if (this.helpTopic) this.closeHelp(cx);
      else if (this.setup) this.cancelSetup(cx);
      else if (this.fieldEditor) this.closeFields(cx);
      else if (this.connectionSettings) this.closeSettings(cx);
      else if (this.moreOpen) this.closeOptions(cx);
      else if (this.model.mode) this.discoveryBack(cx);
      cx.notify(); return;
    }
    if (command === "hide") { this.hide(cx); return; }
    if (command === "help") { this.openHelp(cx); return; }
    if (command === "options") { this.openOptions(cx); return; }
    if (command === "reconnect" && this.connectionSettings && !this.helpTopic && !this.setup) { this.reconnect(cx); return; }
    if (command === "setup" && this.connectionSettings && !this.helpTopic && !this.demo) { this.openSetup(cx); return; }
    if (this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || this.moreOpen) { cx.notify(); return; }
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    if (command === "source-terminal") this.switchWorkspace("terminal", cx);
    else if (command === "source-mine") this.switchWorkspace("mine", cx);
    else if (command === "source-search") this.switchWorkspace("text", cx);
    else if (command === "peek") this.peek(cx);
    else if (command === "search") this.search(cx);
    else if (command === "follow") this.follow(cx);
    else if (command === "unseen") this.readNew(cx);
    else if (command === "refresh") this.refresh(cx);
    else if (command === "scan") this.scan(cx, { bypass: true });
    else if (command === "history") this.history(cx);
    else if (command === "reconnect") this.connect(cx);
    else if (command === "clear-cache") this.clearCache(cx);
    else if (command === "clear-list") this.clearList(cx);
    else if (command === "pause") { this.interact(); this.model.browse(); }
    else if (command === "resume" && !this.model.current?.follow) this.follow(cx);
    else if (command === "pin" || command === "unpin") {
      if (this.model.source) { this.model.pinned = command === "pin"; this.adoptSource(cx); }
    }
    else if (command === "reader" || command === "issues") {
      if ((!this.issuesExpanded) !== (command === "reader")) this.toggleIssues(cx);
    }
    else if (command === "toggle-issues") this.toggleIssuesKeyboard(cx);
    else if (command === "fields") this.openFields(cx);
    else if (command === "connection" && !this.demo) this.openConnection(cx);
    else if (command === "setup" && !this.demo) this.openSetup(cx);
    else if (command === "comments" && this.currentFieldLayout().fields.some(f => f.id === "comments" && f.section !== "hidden")) this.toggleComments(cx);
    else if (command === "comments-retry") this.loadComments(cx, true);
    else if (command === "details") this.toggleDetails(cx);
    else if (command === "copy-key" || command === "copy-link") this.copyIssue(command === "copy-link", cx);
    else if (command === "copy-branch") this.copyBranch(cx);
    else if (command === "copy-issue") this.copyIssueMarkdown(cx);
    else if (command === "open") this.openIssue(cx);
    cx.notify();
  }

  isPeekFocused() {
    // readerTextFocus is the only focus state not backed by a handle. Keep its
    // release sites in sync with new panel-exit paths; the context token and
    // readerIsFocused self-correction are the backstops.
    if (this.typing || this.formInputFocus || this.rootFocus?.is_focused() || this.handle?.is_focused() || this.helpHandle?.is_focused() ||
        Object.values(this.actionFocus || {}).some(handle => handle?.is_focused())) return true;
    return this.readerIsFocused();
  }

  readerContextToken() {
    return `${this.epoch}:${this.viewGeneration || 0}:${this.model?.source || ""}:${this.model?.current?.selected || ""}`;
  }

  readerIsFocused() {
    if (this.readerHandle?.is_focused() === true) return true;
    // The soft text flag is the only focus state that can outlive an external
    // pane.go. A host report that the pane is not focused wins over the flag.
    if (!this.hostFocusVisible()) return false;
    if (this.readerTextFocus !== true || this.readerTextFocusContext !== this.readerContextToken()) return false;
    // Self-correct a flag left behind by a focus move that did not pass
    // through one of the explicit release sinks.
    if (this.typing || this.formInputFocus || this.rootFocus?.is_focused() ||
        this.handle?.is_focused() || this.helpHandle?.is_focused() ||
        Object.values(this.actionFocus || {}).some(handle => handle?.is_focused())) return false;
    return true;
  }

  createScrollHandle() {
    const ScrollHandleApi = typeof gpuiBase !== "undefined" ? gpuiBase?.ScrollHandle : undefined;
    return typeof ScrollHandleApi?.new === "function" ? ScrollHandleApi.new() : null;
  }

  pulseLoading(el, active = true) {
    return active && typeof el?.loop === "function"
      ? el.loop("opacity", { from: 0.78, to: 1, period: 1400 })
      : el;
  }

  clearReaderSelection() {
    this.readerSelection = null;
    // A lifecycle change (issue, source, disclosure, modal or focus release)
    // retires the selection menu with the text it was built from.
    this.closeSelectionMenu(null, false);
  }

  releaseReaderTextFocus() {
    this.readerTextFocus = false; this.readerTextFocusContext = null; this.readerTextScope = null; this.readerTextBlock = null;
    this.clearReaderSelection();
  }

  // The painted reader ring is separate from action focus: a retained reader
  // handle may outlive the host pane focus, but the ring must not.
  readerFocusVisible() {
    return this.regionChromeVisible() && this.readerIsFocused();
  }

  readerRingVisible() {
    return this.regionRingVisible() && this.readerIsFocused();
  }

  beginReaderTextFocus(cx, scope = "body", block = null) {
    this.readerTextFocus = true; this.readerTextFocusContext = this.readerContextToken(); this.readerTextScope = scope; this.readerTextBlock = block;
    if (this.readerSelection && this.readerSelection.blockId !== block) this.clearReaderSelection();
    this.interact("pointer");
    // Reader interaction pauses Follow so a new issue cannot replace the text
    // under an in-progress selection. The reader's own click handler does the
    // same for non-text chrome.
    this.model.browse();
    cx?.notify();
  }

  hasKeyModifiers(e) {
    const chord = String(e?.keystroke || "").toLowerCase();
    const chordModified = /(^|-)(ctrl|control|alt|shift|cmd|platform|super|win)(-|$)/.test(chord);
    const mods = e?.modifiers || {};
    return chordModified || !!(mods.shift || mods.control || mods.alt || mods.platform);
  }

  peek(cx) {
    this.rememberOrigin();
    if (this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor) { cx?.notify(); return; }
    if (this.isPeekFocused()) this.returnToTerminal(cx);
    else if (this.issueActionKey()) { this.releaseReaderTextFocus(); this.model.browse(); this.model.enterReader(); this.issuesExpanded = false; this.typing = false; this.moreOpen = false; this.readerHandle.focus(); }
    else { this.search(cx); }
    cx?.notify();
  }

  attachedPanelNode() {
    let shown = null, hidden = null, ambiguous = false;
    function visit(node, parent, visible) {
      if (!node || typeof node !== "object" || ambiguous) return;
      const children = Array.isArray(node.children) ? node.children : [];
      // The generated column owns visibility, sizing and the resize handle.
      const column = node.type === "column" && node.id === "jira-peek" && children.length === 1 &&
        children[0]?.id === "jira-peek-view" && children[0]?.content?.mod === "jira-peek";
      if (column || node.content?.mod === "jira-peek") {
        const match = { panel: node, parent, visible: visible && !node.hidden && !(column && children[0].hidden) };
        if (!match.visible) hidden ??= match;
        else if (shown) ambiguous = true;
        else shown = match;
        return;
      }
      for (const child of children) {
        const active = node.type !== "stack" || !node.active || node.active === child?.id;
        visit(child, node, visible && !node.hidden && active);
      }
    }
    visit(layout(), null, true);
    // Distinguish ambiguous blocks from an absent block so a pane cannot
    // accidentally acquire the close action when several blocks are visible.
    return ambiguous ? { ambiguous: true, visible: false } : shown || hidden;
  }

  attachedPanel() {
    return this.attachedPanelNode()?.panel || null;
  }

  // Which surface the host gave this copy. A pane is unambiguous only when it
  // is the only Peek pane or it holds the pane focus. The layout block has no
  // host identity, so it is the last structural answer before none.
  peekPane() {
    try {
      // panes() spans every tab. Without a focused tab there is no tab to
      // match, so a single copy elsewhere must not make a layout-block copy
      // (or an unattached instance) believe it is a pane.
      const tab = focused()?.tab;
      if (!tab) return null;
      const candidates = panes().filter(pane => pane.mod === "jira-peek" && pane.tab === tab);
      if (!candidates.length) return null;
      if (candidates.length === 1) return candidates[0];
      const focusedPane = focused()?.pane;
      return focusedPane ? candidates.find(pane => pane.pane === focusedPane) || null : null;
    } catch { return null; }
  }

  panelTarget() {
    try {
      if (props()?.overlay) return "overlay";
      const pane = this.peekPane(), attached = this.attachedPanelNode();
      // A hidden block has no surface to close: it must not shadow a visible
      // pane copy and claim the target for a layout.hide that paints nothing.
      if (attached?.ambiguous) return "none";
      const block = attached?.visible;
      // A window can show a layout-block copy and one Peek pane at the same
      // time. A block copy would otherwise adopt that single pane, so its ×
      // could close the copy the user is not looking at. Neither surface owns
      // the target then, and × stays off.
      if (pane && block) return "none";
      if (pane) return "pane";
      if (block) return "block";
    } catch { /* host metadata unavailable */ }
    return "none";
  }

  // Hiding must never leave a blank surface with no way back: a tab's only
  // pane, a root-only block and a stack child all lose their container.
  blockHideSafe() {
    try {
      const found = this.attachedPanelNode();
      if (!found?.visible || !found.parent) return false;
      if (found.parent.type === "stack") return false;
      return (found.parent.children || []).some(child => child !== found.panel && !child.hidden);
    } catch { return false; }
  }

  canClosePanel() {
    const target = this.panelTarget();
    if (target === "overlay") return true;
    if (target === "pane") {
      const pane = this.peekPane();
      if (!pane) return false;
      try { return panes().some(other => other.tab === pane.tab && other.pane !== pane.pane); }
      catch { return false; }
    }
    if (target === "block") return this.blockHideSafe();
    return false;
  }

  // Host sheet panels have no ×: the toolbar toggle closes them. The attached
  // panel follows that and keeps Hide in More. Without a connection More is
  // off, so × stays; a loading connection must not flash it.
  hidesFromMenu() { return this.isBareSurface() && !!(this.model.config || this.loading); }

  hide(cx) {
    const overlay = props()?.overlay;
    if (this.linkPreview && overlay) { this.clearSurfaceFocus(); herdr.closeOverlay(overlay); return; }
    const target = this.panelTarget();
    if (target === "none") return;
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    this.readerSelectionMenu = null;
    // A hidden panel sees no release, so a held list resize ends here.
    this.finishListResize(cx);
    this.rememberOrigin();
    if (!this.returnToTerminal(cx)) { this.clearSurfaceFocus(); cx?.notify(); }
    // Keep local focus state honest even when the host would leave the
    // surface open; the × is disabled then, and a command still must not
    // strand Peek's soft focus.
    if (target === "overlay") { if (overlay) herdr.closeOverlay(overlay); return; }
    if (!this.canClosePanel()) return;
    // A pane closes with the host's pane command; layout.hide would hide a
    // block, not this pane. Native hiding retains the mod instance and width.
    if (target === "pane") {
      const pane = this.peekPane();
      if (pane) run("pane.close", { pane: pane.pane });
      return;
    }
    const panel = this.attachedPanel();
    if (panel) run("layout.hide", { id: panel.id });
  }

  search(cx) {
    if (this.linkPreview || this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor) { cx?.notify(); return; }
    this.releaseReaderTextFocus();
    this.rememberOrigin();
    // The native focus notification may arrive after the first render on a
    // cold opening. Keep source adoption from clearing that first query.
    this.interact(); this.model.browse(); this.model.leaveReader(); this.issuesExpanded = true;
    this.typing = this.model.mode !== "text"; this.searchInput().focus(); cx?.notify();
    if (this.model.mode !== "text") this.reconcilePreview(cx, "open");
  }

  searchInput() { return this.model.mode === "text" ? this.discoveryInput : this.input; }

  browse(cx) {
    if (this.isPeekFocused()) { this.returnToTerminal(cx); return; }
    this.rememberOrigin();
    // Return to an open form without discarding its draft.
    const back = this.helpTopic ? "help-back" : this.setup ? "setup-back"
      : this.fieldEditor ? "fields-back" : this.connectionSettings ? "settings-back"
      : !this.model.config && !this.loading ? "setup-open" : null;
    if (back) { this.actionFocus[back].focus(); cx.notify(); return; }
    this.moreOpen = false;
    this.selectQueryOnFocus = this.searchInput().value();
    this.search(cx);
  }

  consumeBrowseRequest(cx) {
    if (this.linkPreview) return;
    // A visible toolbar can reveal a hidden copy. Consume its request on the
    // native wake after a visible render, including cold starts.
    const request = herdr.shared("jira-peek.browse");
    if (!request || this.panelTarget() !== "block") return;
    const target = this.attachedPanelNode();
    if (!target?.visible || request.id !== target.panel.id) return;
    herdr.setShared("jira-peek.browse", null);
    const context = focused();
    if (Math.abs(this.now() - request.at) > 1000 || !Number.isFinite(request.at) ||
        (request.space ?? null) !== (context?.space ?? null) || (request.tab ?? null) !== (context?.tab ?? null)) return;
    this.releaseReaderTextFocus();
    this.browse(cx);
  }

  // A live terminal pane in the window's tab, preferring the remembered
  // origin when it still has one. Dead terminals never become the target.
  terminalPaneInTab(origin = null) {
    const tab = focused()?.tab;
    if (!tab) return null;
    try {
      const live = new Set(terminals().map(terminal => terminal.address));
      const candidates = panes().filter(pane => pane.tab === tab && pane.terminal && live.has(pane.terminal));
      return (origin && candidates.find(pane => pane.terminal === origin.terminal || pane.terminal === origin.backingTerminal)) || candidates[0] || null;
    } catch { return null; }
  }

  focusTerminalInTab(cx) {
    const pane = this.terminalPaneInTab(this.origin);
    if (!pane) return false;
    this.clearSurfaceFocus();
    this.lastInteraction = this.now();
    run("pane.focus", { pane: pane.pane });
    cx?.notify();
    // Host commands finish after this event; redraw once their focus has landed.
    cx?.timer.after(0, cx => cx.notify());
    return true;
  }

  // Cmd+Alt+Left leaves any Peek surface: remember the origin first, then use
  // it or another terminal in this tab. Never guess a direction the layout may
  // not have; a Peek-only tab has nowhere safe to go.
  leave(cx) {
    this.rememberOrigin();
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    if (!this.returnToTerminal(cx, true)) this.clearSurfaceFocus();
    cx?.notify();
  }

  returnToTerminal(cx, fallback = false) {
    if (!this.isPeekFocused()) return false;
    this.releaseReaderTextFocus();
    const origin = this.origin;
    const context = focused();
    const liveTerminal = origin && terminals().some(t => t.address === origin.terminal);
    const livePane = origin?.pane && panes().some(p => p.pane === origin.pane && p.tab === origin.tab && p.terminal === origin.backingTerminal);
    const sameContext = context && context.space === origin?.space && context.tab === origin?.tab;
    if (!origin || !sameContext || !liveTerminal || (origin.pane && !livePane)) {
      // Escape still leaves when the remembered terminal is gone or no longer
      // belongs to this window; use another terminal in this tab instead of a
      // stale target. Ordinary toggles keep their no-op.
      if (!fallback) return false;
      return this.focusTerminalInTab(cx);
    }
    this.clearSurfaceFocus();
    this.lastInteraction = this.now();
    if (origin.pane) run("pane.focus", { pane: origin.pane });
    else run("pane.focus", { terminal: origin.terminal });
    cx?.notify();
    // Host commands finish after this event; redraw once their focus has landed.
    cx?.timer.after(0, cx => cx.notify());
    return true;
  }

  openIssue(cx) {
    const key = this.issueActionKey();
    const config = this.model.config;
    const link = config && key && issueLink(config.base, key, config.projects);
    if (!link || this.demo) return false;
    cx.open_url(link); this.clearIssueActionNote(); this.interact(); return true;
  }

  issueActionKey() {
    const selected = this.model.current?.selected;
    const config = this.model.config;
    if (!config || !selected || !this.model.current.keys.includes(selected) || parseIssueKey(config.base, selected, config.projects) !== selected) return null;
    // Card is a reading surface with no list or reader grant. Its selected
    // issue is actionable in every browsing state; the button lease still
    // rejects a stale render after the selection or source changes.
    if (this.presentation === "card") return this.model.rows().includes(selected) ? selected : null;
    return (this.issuesExpanded ? this.model.rows().includes(selected) : this.model.readerKey() === selected) ? selected : null;
  }

  // Auxiliary entry retires leases even if the user returns before work drains.
  issueContext() {
    const state = this.model.current, presentation = state?.presentation;
    return { viewGeneration: this.viewGeneration || 0, epoch: this.epoch, source: this.model.sourceRevision, state, key: state?.selected, selection: state?.selectionRevision,
      presentation, projection: presentation?.projection, actions: presentation?.actionsRevision,
      reader: state?.readerGrant, expanded: this.issuesExpanded, surfaceRevision: this.surfaceRevision || 0,
      surface: this.helpTopic || this.setup || this.fieldEditor || this.connectionSettings || this.moreOpen };
  }

  issueContextCurrent(context) {
    const current = this.issueContext();
    return Object.keys(context).every(key => context[key] === current[key]);
  }

  focusResults() {
    this.releaseReaderTextFocus();
    const rows = this.model.rows();
    if (rows.length === 1 && this.issueActionKey()) this.readerHandle.focus();
    else if (rows.length) this.handle.focus();
    else { this.releaseReaderTextFocus(); this.typing = true; this.previewFocus = this.model.current; this.searchInput().focus(); }
  }

  revealSelection() {
    const slots = this.model.compactSlots(), pin = this.model.current?.pinnedIssueKey;
    const sticky = slots[0]?.key === pin ? slots[0] : null;
    if (sticky?.key === this.model.current?.selected) return;
    const scrollable = sticky ? slots.slice(1) : slots;
    const index = scrollable.findIndex(slot => slot.key === this.model.current?.selected);
    if (index < 0) return;
    const page = Math.max(1, this.issuePageSize(slots.length) - (sticky ? 1 : 0)), viewport = this.resultsViewport;
    if (scrollable.length <= page) return;
    const current = viewport && viewport.state === this.model.current && viewport.projection === this.model.current?.presentation?.projection;
    if (current && index >= viewport.range.start && index < viewport.range.end) return;
    this.listScroll.scroll_to_item(index, "top");
  }

  queueRowAction(action, context) {
    this.rowActions.push({ action, context }); this.rowWake?.();
  }

  issueActionUnavailable(cx, message = "The issue changed. Try the action again.") {
    this.issueActionNote = message;
    // A rejected action is a warning the person must see; it never becomes a
    // quiet footer cue.
    this.alertNote("warning", message, cx);
    // Rejections also run from the async row worker, outside input dispatch.
    if (this.moreOpen) this.closeOptions(cx, false); else cx.notify();
  }

  clearIssueActionNote() {
    if (this.note === this.issueActionNote) this.clearAlert();
    this.issueActionNote = null;
  }

  // The alert lane. Rank keeps a failure on screen: a later warning, undo or
  // routine success never hides it, so feedback cannot regress in severity.
  alertNote(kind, text, cx, ms = 0) {
    if (this.note && this.noteKind === "error" && kind !== "error") return false;
    // A focused alert control this message removes must hand the keyboard
    // back; a message that keeps it (the same Undo) leaves focus alone.
    const previousFocus = this.alertFocusOwner();
    this.note = text; this.noteKind = kind;
    // `copyAlert` means "the shown alert is the clipboard failure". A message
    // that replaces it takes the ownership with it, so a later copy success
    // retires its own failure and never an unrelated one.
    if (this.copyAlert && text !== COPY_FAILED) this.copyAlert = false;
    // An unrelated warning or failure retires a pending filter-clear reverse so
    // a hidden undo snapshot cannot outlive its alert.
    if (kind !== "undo") this.filterClearUndo = null;
    const revision = ++this.noteRevision;
    this.noteTimer?.cancel(); this.noteTimer = null;
    this.notePaused = false;
    if (ms > 0 && cx?.timer?.after) this.noteTimer = cx.timer.after(ms, cx => this.expireNote(cx, text, revision));
    // The message owner cannot outlive its own text: a replaced message is
    // unmeasured, so it never keeps the keyboard before it proves it scrolls.
    if (previousFocus === "alert-message" ||
        (previousFocus === "undo-filter-clear" && !this.canUndoFilterClear())) this.restoreAlertFocus();
    cx?.notify();
    return true;
  }

  // Expiry gives way while an alert control owns the keyboard: removing Undo
  // or Dismiss from under a focused control strands the focus path. The
  // housekeeping wake resumes it once focus leaves, so no timer polls.
  expireNote(cx, text, revision) {
    if (this.closed || revision !== this.noteRevision || this.note !== text) return;
    this.noteTimer = null;
    if (this.alertControlsFocused()) { this.notePaused = true; return; }
    this.clearAlert(); cx.notify();
  }

  // The alert is already due when it paused, so leaving its controls retires
  // it now instead of regranting a full window or counting down in a loop.
  resumeNoteExpiry(cx) {
    if (!this.notePaused || this.closed || !this.note) return;
    if (this.alertControlsFocused()) return;
    this.notePaused = false;
    this.clearAlert();
    cx?.notify();
  }

  // Only the alert's own controls count. Focus anywhere else is unrelated and
  // must survive a dismissal or an expiry untouched.
  alertFocusOwner() {
    for (const id of ["undo-filter-clear", "dismiss-note", "alert-message"]) {
      if (this.actionFocus?.[id]?.is_focused?.() === true) return id;
    }
    return null;
  }

  alertControlsFocused() {
    return !!this.note && !this.menuOpen() && !!this.alertFocusOwner();
  }

  // The reader keeps the reading position when it is mounted and visible; the
  // root is always mounted and holds Card, Guard, disconnected and forms.
  restoreAlertFocus() {
    if (this.closed) return;
    const auxiliary = !!(this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || (this.moreOpen && this.model.config));
    const compact = this.presentation === "card" || this.presentation === "guard";
    const reader = !compact && !auxiliary && !!this.model.config && !!this.issueActionKey();
    (reader ? this.readerHandle : this.rootFocus)?.focus?.();
  }

  clearAlert() {
    const owned = this.alertFocusOwner();
    this.note = ""; this.noteKind = ""; this.copyAlert = false;
    this.noteRevision++; this.noteTimer?.cancel(); this.noteTimer = null;
    this.notePaused = false; this.alertMessageOverflow = null;
    this.filterClearUndo = null;
    // The control that owned the keyboard is gone; hand it back instead of
    // leaving the focus path on a removed element.
    if (owned) this.restoreAlertFocus();
  }

  // A message taller than the panel scrolls, and only a real overflow joins the
  // tab order: guessing from the character count would add a stop to every
  // ordinary alert. The message's scroll handle answers exactly; the inner text
  // height is the fallback for a host without it. The outer height is window px.
  measureAlertMessage(text, maxH, size, cx) {
    if (!text) return;
    const scroll = this.alertScroll;
    const viewport = Math.max(0, Number(scroll?.viewport_size?.()?.height) || 0);
    const content = Math.max(0, Number(scroll?.content_size?.()?.height) || 0);
    const measured = (Number(size?.height) || 0) / (this.zoomScale() || 1);
    const available = Math.max(0, maxH - 10);
    const overflow = viewport > 0 && content > 0 ? content > viewport + 0.5 : measured > available + 0.5;
    const previous = this.alertMessageOverflow;
    const same = !!previous && previous.text === text && Math.abs(previous.maxH - maxH) < 0.5;
    if (same && previous.overflow === overflow) return;
    this.alertMessageOverflow = { text, maxH, overflow };
    cx?.notify();
  }

  // A refresh retires feedback for the issue it reloads, but a filter-clear
  // Undo keeps its own JP-004 lifetime: dismissed, expired, edited or
  // source-switched, never merely reloaded.
  clearRefreshAlert() {
    if (this.noteKind === "undo" && this.canUndoFilterClear()) return;
    this.clearAlert();
  }

  // Dismissing a clipboard failure also retires its copy state, so a later
  // render cannot repaint the same message from a second source.
  dismissAlert() {
    if (this.copyAlert) this.clearCopyFeedback();
    this.clearAlert();
  }

  // Routine success and progress. The compact cue takes the footer's hint slot
  // for a moment, so it never floats or changes the footer height and always
  // yields to a focus caption and the keycaps.
  cueNote(text, cx, ms = 2400, label = text) {
    this.cueText = text; this.cueLabel = label;
    const revision = ++this.cueRevision;
    this.cueTimer?.cancel(); this.cueTimer = null;
    if (cx?.timer?.after) this.cueTimer = cx.timer.after(ms, cx => {
      if (this.closed || revision !== this.cueRevision || this.cueText !== text) return;
      this.clearCue(); cx.notify();
    });
  }

  clearCue() {
    this.cueText = ""; this.cueLabel = ""; this.cueRevision++;
    this.cueTimer?.cancel(); this.cueTimer = null;
  }

  // One compact line for the footer. A copy cue follows the issue and
  // connection it confirmed so it never names another body after a move. A
  // row-menu copy that does not change selection names its own key in the
  // short text and the full label; it retires when that row, the selection or
  // the connection changes. The visible text stays short for a selected copy;
  // the accessible label keeps the full action.
  footerCue() {
    if (this.cueText) return { text: this.cueText, label: this.cueLabel || this.cueText };
    if (!this.copyCue || !this.copyNote) return null;
    if (this.copyContext !== this.copyContextToken()) return null;
    const selected = this.model?.current?.selected ?? null;
    if (this.copyCueRow) {
      if (this.copyCueSelection !== selected ||
          !this.model?.current?.keys?.includes(this.copyCueRow) ||
          !this.model.rows().includes(this.copyCueRow)) return null;
    } else if (this.copyScope && this.copyScope !== selected) return null;
    return { text: this.copyCueText || "Copied", label: this.copyNote };
  }

  menuOpen() { return !!(this.rowContextMenu || this.readerSelectionMenu || this.headerMenuOpen); }

  drainRowActions(cx) {
    for (const { action, context, rowKey } of this.rowActions.splice(0)) {
      if (this.closed) continue;
      try {
        if (rowKey) this.performResultAction(rowKey, action, context, cx);
        else if (!this.issueContextCurrent(context) || !this.issueActionKey()) this.issueActionUnavailable(cx);
        else this.performIssueAction(action, cx);
      }
      catch { this.alertNote("error", "Could not complete the issue action. Try again.", cx); }
      cx.notify();
    }
  }

  performIssueAction(action, cx) {
    if (action === "open") this.openIssue(cx);
    else if (action === "copy-key") this.copyIssue(false, cx);
    else if (action === "copy-link") this.copyIssue(true, cx);
    else if (action === "copy-branch") this.copyBranch(cx);
    else if (action === "copy-issue") this.copyIssueMarkdown(cx);
    else if (action === "pin") this.toggleIssuePin(cx);
    else if (action === "pin-issue" || action === "unpin-issue") this.toggleIssuePin(cx, action === "pin-issue");
    else if (action === "refresh") this.refresh(cx);
  }

  refreshSelectedRow() {
    if (!this.selectedRow) return;
    this.rowRefreshPending = true; this.rowWake?.();
  }

  newSelectedRow(cx) {
    return cx.new(SelectedIssueRow, { currentKey: () => this.model.current?.selected,
      renderRow: hovered => this.renderSelectedIssueRow(this.issueContext(), hovered) });
  }

  newResultActions(cx, index) {
    return cx.new(ResultRowActions, { renderActions: () => {
      const key = index < 0 ? this.fixedActionKey : this.resultActionKeys?.[index];
      const context = this.resultActionContext;
      if (!key || !context || key === context.key || !this.issueContextCurrent(context)) return div();
      return this.renderRowHoverActions(key, theme(), !!this.model.source && this.model.source !== "manual", context);
    } });
  }

  updateSelectedRows(cx) {
    if (!this.selectedRow || this.closed) return;
    this.rowRefreshPending = false;
    // Refresh text and action leases before the navigation event returns, so
    // the parent cannot mount the previous ticket's cached row for one frame.
    const revision = ++this.rowRenderRevision;
    for (const name of ["selectedRow", "pinnedSelectedRow"]) {
      try { this[name].set_props({ revision }); }
      catch (error) {
        // Native unmounting may release a row while the panel survives.
        if (!String(error?.message || error).includes("Entity has been released")) throw error;
        this[name] = this.newSelectedRow(cx);
        cx.notify();
      }
    }
    const wanted = new Set(this.resultActionIndices.filter(index => {
      const key = this.resultActionKeys?.[index];
      return key && key !== this.model.current?.selected;
    }));
    if (this.fixedActionKey && this.fixedActionKey !== this.model.current?.selected) wanted.add(-1);
    // Retire outgoing rows before allocating replacements. Dormant/discarded
    // rows must not be recreated by every passive panel refresh.
    for (const [index, row] of this.resultActionRows) {
      if (!wanted.has(index)) { row.release(); this.resultActionRows.delete(index); }
    }
    let changed = false;
    for (const index of wanted) {
      const row = this.resultActionRows.get(index);
      try { if (row) { row.set_props({ revision }); continue; } }
      catch (error) {
        if (!String(error?.message || error).includes("Entity has been released")) throw error;
      }
      this.resultActionRows.set(index, this.newResultActions(cx, index)); changed = true;
    }
    this.pinnedResultActions = this.resultActionRows.get(-1) || null;
    if (changed) cx.notify();
  }

  requestResultActionRows(range) {
    const indices = Array.from({ length: Math.max(0, Math.min(range.end - range.start, MAX_RESULT_ACTION_ROWS)) },
      (_, offset) => range.start + offset);
    if (indices.length === this.resultActionIndices.length && indices.every((value, index) => value === this.resultActionIndices[index])) return;
    this.resultActionIndices = indices;
    // Only enqueue work here. Native layout callbacks cannot create entities.
    this.refreshSelectedRow();
  }

  navigateResults(key, cx) {
    this.model.browse();
    const rows = this.model.rows(), direction = ["up", "arrowup", "pageup", "home"].includes(key) ? -1 : 1;
    const target = key === "home" ? rows[0] : key === "end" ? rows[rows.length - 1]
      : this.model.navigationTarget(direction, key.startsWith("page") ? this.issuePageSize(this.model.compactSlots().length) : 1);
    if (target) {
      this.select(target, cx, false, false);
      this.updateSelectedRows(cx);
      this.revealSelection();
    }
  }

  copyIssue(link, cx) {
    const key = this.issueActionKey(), config = this.model.config;
    if (!key) return;
    const value = link ? config && issueLink(config.base, key, config.projects) : key;
    if (value) this.copy(value, cx, link ? "Issue link copied" : "Issue key copied", value, this.model?.current?.selected || null, { local: true });
  }

  async loadHostIcons() {
    if (typeof readTextFile !== "function" || typeof appHome !== "function") return;
    for (const [name, { asset }] of Object.entries(HOST_ICONS)) {
      try {
        const text = await readTextFile(`${appHome()}/${asset}`);
        if (typeof text === "string" && /<svg[\s>]/.test(text)) this.hostIcons.add(name);
      } catch { /* the fallback icon stays */ }
    }
  }
  iconAsset(icon) {
    const host = HOST_ICONS[icon];
    if (!host) return `${ROOT}/icons/${icon}.svg`;
    return this.hostIcons.has(icon) ? host.asset : `${ROOT}/icons/${host.fallback}.svg`;
  }

  // The branch name needs only the row summary, so it works before details load.
  branchNameFor(key) {
    const config = this.model.config;
    if (!key || !config || parseIssueKey(config.base, key, config.projects) !== key) return null;
    return issueBranchName(key, this.model.metadata.get(key)?.summary ?? this.model.details.get(key)?.summary);
  }

  copyBranch(cx) {
    const name = this.branchNameFor(this.issueActionKey());
    if (name) this.copy(name, cx, "Branch name copied");
  }

  copyIssueMarkdown(cx) {
    const key = this.issueActionKey(), config = this.model.config;
    const unavailable = () => {
      this.clearCopyFeedback();
      this.alertNote("error", "Could not prepare the issue copy. Refresh and try again.", cx);
      return false;
    };
    if (!key || !config) return unavailable();
    const link = issueLink(config.base, key, config.projects), issue = this.model.details.get(key);
    if (!link || !issue || issue.key !== key) return unavailable();
    const markdown = issueAsMarkdown(issue, this.currentFieldLayout(), link, config.base);
    if (!markdown) return unavailable();
    return this.copy(markdown, cx, "Issue copied as Markdown", key);
  }

  keyDown(e, cx, context = null) {
    this.keyboardFocus(cx);
    const guardSurface = this.presentation === "guard" &&
      !(this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || this.moreOpen);
    if (guardSurface) {
      // Guard owns no shortcut beyond leaving. Plain keys must not reach the
      // Stack/reader bindings behind a surface that cannot show their result;
      // modified chords stay available to the host, including its pane chord.
      const guardKey = String(e.key || "").toLowerCase(), guardChord = String(e.keystroke || "").toLowerCase();
      const modified = this.hasKeyModifiers(e);
      if (guardKey === "tab" && (!modified || guardChord === "shift-tab")) {
        if (guardChord === "shift-tab") window.focus_prev(); else window.focus_next();
        cx.stop_propagation(); cx.notify(); return true;
      }
      if (guardKey === "escape" && !modified) {
        // A Guard-sized overlay still has a host surface to dismiss; leaving
        // would move focus behind a surface that stays open.
        if (props()?.overlay) this.hide(cx); else this.leave(cx);
        cx.stop_propagation(); cx.notify(); return true;
      }
      // A focused native control owns its own activation. Consuming Enter or
      // Space here would make the visible Set up target unreachable by keyboard.
      if (!modified && (guardKey === "enter" || guardKey === " " || guardKey === "space") &&
          this.nativeActionFocused(["guard-setup", "hide", "dismiss-note"])) return false;
      if (modified) return false;
      cx.stop_propagation(); return true;
    }
    if (this.pointerRowAction) {
      this.pointerRowAction = false; this.refreshSelectedRow(); cx.notify();
    }
    const shortcut = String(e.keystroke || "").toLowerCase(), pressed = String(e.key || "").toLowerCase();
    // A native text selection can outlive its visible TextView when Options,
    // Help, a form or a filter hides the reader. Do not let the host copy that
    // covered or filtered-out prose; text inputs keep their own copy chord.
    const covered = !!(this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor ||
      (this.moreOpen && this.model.config));
    const excluded = this.issuesExpanded && !this.issueActionKey();
    if ((shortcut === "cmd-c" || shortcut === "ctrl-c") && (covered || excluded) && !this.typing && !this.formInputFocus) {
      cx.stop_propagation(); return true;
    }
    const issueShortcut = ["cmd-enter", "ctrl-enter", "shift-y", "shift-f10"].includes(shortcut) ||
      (!this.hasKeyModifiers(e) && ["y", "r", "p", "c", "d", "l", "m", "b"].includes(pressed));
    if (this.helpTopic) {
      const key = String(e.key || "").toLowerCase();
      if ((!this.hasKeyModifiers(e) && ["escape", "?"].includes(key)) || String(e.keystroke || "").toLowerCase() === "shift-/") {
        this.closeHelp(cx); cx.stop_propagation(); return true;
      }
      if (key === "tab" && (!this.hasKeyModifiers(e) || String(e.keystroke || "").toLowerCase() === "shift-tab")) {
        if (String(e.keystroke || "").toLowerCase() === "shift-tab") window.focus_prev(); else window.focus_next();
        cx.stop_propagation(); cx.notify(); return true;
      }
      if (this.hasKeyModifiers(e)) return false;
      if (["arrowup", "up", "arrowdown", "down", "home", "end"].includes(key) && !this.helpHandle.is_focused()) {
        const order = ["help-back", ...this.helpSections().map(([title]) => this.helpSectionId(title))];
        const current = order.findIndex(id => this.actionFocus[id]?.is_focused());
        const up = key === "arrowup" || key === "up";
        const index = key === "home" ? 0 : key === "end" ? order.length - 1
          : (Math.max(0, current) + (up ? -1 : 1) + order.length) % order.length;
        this.actionFocus[order[index]].focus(); cx.stop_propagation(); cx.notify(); return true;
      }
      if (!this.hasKeyModifiers(e) && (key === "enter" || key === " " || key === "space")) return false;
      if (["arrowup", "up", "arrowdown", "down", "/", "y"].includes(key)) {
        cx.stop_propagation(); return true;
      }
      return false;
    }
    if (this.setupKeyDown(e, cx)) return true;
    const key = String(e.key || "").toLowerCase();
    const chord = String(e.keystroke || "").toLowerCase();
    const modified = this.hasKeyModifiers(e);
    if (this.readerSelectionMenu) {
      if (key === "tab" && (!modified || chord === "shift-tab")) {
        this.moveSelectionMenu(chord === "shift-tab" ? -1 : 1, cx); return true;
      }
      // Modified chords, including native Cmd/Ctrl+C, still reach the host.
      if (modified) return false;
      if (key === "escape") { this.closeSelectionMenu(cx, true, true); return true; }
      if (["arrowup", "up", "arrowdown", "down"].includes(key)) {
        this.moveSelectionMenu(key === "arrowup" || key === "up" ? -1 : 1, cx); return true;
      }
      if (key === "home" || key === "end") {
        this.actionFocus[SELECTION_MENU_ITEMS[key === "home" ? 0 : SELECTION_MENU_ITEMS.length - 1]]?.focus();
        cx.stop_propagation(); cx.notify(); return true;
      }
      if (key === "enter" || key === " " || key === "space") return false;
      cx.stop_propagation(); return true;
    }
    if (this.rowContextMenu) {
      if (key === "tab" && (!modified || chord === "shift-tab")) {
        this.moveRowContextMenu(chord === "shift-tab" ? -1 : 1, cx); return true;
      }
      if (modified) return false;
      if (key === "escape") { this.closeRowContextMenu(cx, true, true); return true; }
      if (["arrowup", "up", "arrowdown", "down"].includes(key)) {
        this.moveRowContextMenu(key === "arrowup" || key === "up" ? -1 : 1, cx); return true;
      }
      if (key === "home" || key === "end") {
        const items = this.rowContextMenuItems(this.rowContextMenu.key).filter(item => item.enabled);
        const target = key === "home" ? items[0] : items[items.length - 1];
        if (target) this.actionFocus[target.id]?.focus();
        cx.stop_propagation(); cx.notify(); return true;
      }
      if (key === "enter" || key === " " || key === "space") return false;
      cx.stop_propagation(); return true;
    }
    if (this.headerMenuOpen) {
      if (key === "tab" && (!modified || chord === "shift-tab")) {
        this.moveHeaderMenu(chord === "shift-tab" ? -1 : 1, cx); return true;
      }
      if (modified) return false;
      if (key === "escape") { this.closeHeaderMenu(cx, true, true); return true; }
      if (["arrowup", "up", "arrowdown", "down"].includes(key)) {
        this.moveHeaderMenu(key === "arrowup" || key === "up" ? -1 : 1, cx); return true;
      }
      if (key === "home" || key === "end") {
        const items = this.headerMenuItems().filter(item => item.enabled);
        const target = key === "home" ? items[0] : items[items.length - 1];
        if (target) this.actionFocus[target.id]?.focus();
        cx.stop_propagation(); cx.notify(); return true;
      }
      if (key === "enter" || key === " " || key === "space") return false;
      cx.stop_propagation(); return true;
    }
    if (key === "tab" && (!modified || chord === "shift-tab")) {
      this.releaseReaderTextFocus();
      if (!this.setup && !this.connectionSettings && !this.fieldEditor && !this.moreOpen) {
        this.interact(); this.model.browse();
      }
      if (chord === "shift-tab") window.focus_prev(); else window.focus_next();
      cx.stop_propagation(); cx.notify(); return true;
    }
    if (this.discoveryInput && this.formInputFocus === this.discoveryInput && !covered) {
      if (!modified && key === "escape") {
        this.model.cancel?.(); this.viewGeneration++; this.handle.focus(); cx.stop_propagation(); cx.notify(); return true;
      }
      if (!modified && ["arrowup", "up", "arrowdown", "down"].includes(key) && this.model.rows().length) {
        this.handle.focus(); this.navigateResults(key, cx); cx.stop_propagation(); cx.notify(); return true;
      }
      if (chord === "cmd-f") { this.search(cx); cx.stop_propagation(); return true; }
      return false;
    }
    if (this.fieldEditor) {
      if (!modified && key === "escape") {
        // The placement picker closes before Fields itself, so Escape never
        // discards a draft while a field's choices are still open.
        if (this.fieldPlacement) {
          const id = this.fieldPlacement;
          this.fieldPlacement = null;
          this.actionFocus[`field-place-${id}`]?.focus();
          cx.notify();
        } else this.closeFields(cx);
        cx.stop_propagation(); return true;
      }
      return false;
    }
    if (this.setup || this.connectionSettings) return false;
    const helpKey = e.key_char === "?" || key === "?" || chord === "shift-/";
    if (helpKey && !this.typing && (!modified || chord === "shift-/" || chord === "shift-?")) {
      this.openHelp(cx, true); cx.stop_propagation(); return true;
    }
    if (this.moreOpen) {
      if (modified) return false;
      if (key === "arrowup" || key === "up" || key === "arrowdown" || key === "down") {
        // The version footer link follows the Options rows but is not a row with its own Help topic.
        const availability = { ...this.optionAvailability(), "whats-new": this.releaseNotesAvailable() }, order = Object.keys(availability);
        const current = order.findIndex(id => this.actionFocus[id]?.is_focused());
        const direction = key === "arrowup" || key === "up" ? -1 : 1;
        const start = current < 0 ? (direction > 0 ? -1 : 0) : current;
        for (let step = 1; step <= order.length; step++) {
          const index = (start + direction * step + order.length) % order.length;
          if (availability[order[index]]) { this.actionFocus[order[index]].focus(); break; }
        }
        cx.stop_propagation(); cx.notify(); return true;
      }
      if (key === "escape") { this.closeOptions(cx); return true; }
      // Let native controls handle activation and leave unrelated host chords alone.
      if (key === "enter" || key === " " || key === "space") return false;
      cx.stop_propagation(); return true;
    }
    // Host chords (including optional Follow/Refresh bindings) belong to keys.json.
    if (!modified && key === "escape") {
      this.interact(); this.clearFocus = null;
      if (this.lookupError) this.lookupError = "";
      // Card mounts no list or disclosures. A copy reached from an expanded
      // Stack can retain issuesExpanded, commentsOpen, detailsOpen or
      // linkedOpen from that larger surface; acting on them would toggle
      // state Card never paints or select behind it. Card therefore handles
      // Escape first: close its overlay, else return to the terminal.
      else if (this.presentation === "card") {
        if (props()?.overlay) this.hide(cx);
        else this.returnToTerminal(cx, true);
      }
      else if (this.linkedOpen && this.linkedOwnsFocus()) this.toggleLinked(cx);
      else if (this.commentsOpen || this.detailsOpen) {
        this.commentsOpen = false; this.detailsOpen = false;
        if (this.issueActionKey()) this.readerHandle.focus();
      } else if (this.model.mode && !this.issuesExpanded) this.discoveryBack(cx);
      // Split keeps the rail beside the reader. Without this step Escape keeps
      // calling select(), which deliberately retains the rail, so it loops.
      // The first Escape collapses once; later Escape keeps the normal reader
      // exit order and never selects the same issue again.
      else if (this.issuesExpanded && this.presentation === "split") {
        // JP-014 clears a query with no matches before the rail collapse. The
        // next Escape then takes the normal collapse step.
        if (this.input.value() && !this.model.rows().length) this.clearFilter(cx);
        else {
          const selected = this.model.current?.selected;
          this.releaseReaderTextFocus();
          this.issuesExpanded = false;
          this.typing = false;
          if (selected && this.model.current.keys.includes(selected)) {
            this.model.enterReader();
            this.readerHandle.focus();
          } else this.rootFocus.focus();
        }
      } else if (this.issuesExpanded && this.issueActionKey()) this.select(this.issueActionKey(), cx);
      else if (this.issuesExpanded && this.input.value()) this.clearFilter(cx);
      // An overlay owns no terminal to return to; close it like its × would.
      else if (props()?.overlay) this.hide(cx);
      else this.returnToTerminal(cx, true);
      cx.stop_propagation(); cx.notify(); return true;
    }
    // Card is one issue, not a hidden list. I cycles that issue and Enter opens
    // it; no filter or arrows exist here, so no other plain key may mutate the
    // session behind the compact surface.
    if (this.presentation === "card" && !covered) {
      // Card action handles are native buttons. Let them activate themselves
      // instead of running the surface's I/Enter semantics over the top.
      if (!modified && (key === "enter" || key === " " || key === "space") &&
          this.nativeActionFocused(["card-open", "card-copy-key", "card-pin", "card-retry",
            "card-reconnect", "card-setup", "card-choose-config", "more", "hide", "dismiss-note"])) return false;
      if (chord === "cmd-enter" || chord === "ctrl-enter") {
        if (!e.is_held) this.openIssue(cx);
        cx.stop_propagation(); return true;
      }
      if (!modified && key === "i") {
        if (!e.is_held) this.cycleCardIssue(cx);
        cx.stop_propagation(); return true;
      }
      if (!modified && key === "enter") {
        if (!e.is_held) this.openIssue(cx);
        cx.stop_propagation(); return true;
      }
      if (chord === "cmd-f") { cx.stop_propagation(); return true; }
      if (!modified) { cx.stop_propagation(); return true; }
      return false;
    }
    if (chord === "cmd-f") { this.search(cx); cx.stop_propagation(); return true; }
    if ((key === "/" || e.key_char === "/") && !modified) {
      if (this.typing) return false;
      this.search(cx); cx.stop_propagation(); return true;
    }
    if (this.typing) {
      if (!modified && ["arrowup", "up", "arrowdown", "down", "pageup", "pagedown"].includes(key)) {
        this.navigateResults(key, cx);
        cx.stop_propagation(); cx.notify(); return true;
      }
      return false;
    }
    const readerFocused = this.readerIsFocused();
    const issueControlFocused = ["quick-copy-key", "quick-copy-link", "quick-refresh", "open", "retry-refresh",
      "comments-toggle", "comments-retry", "details-toggle", "linked-toggle", "linked-more",
      ...LINKED_KEY_IDS, "quick-pin", "pinned-return"]
      .some(id => this.actionFocus[id]?.is_focused());
    if (!readerFocused && !issueControlFocused && !this.handle.is_focused()) return false;
    // Only active issue shortcuts carry the rendered target lease. Editing,
    // auxiliary screens and navigation keep their own live input behavior.
    if (context && issueShortcut && !this.issueContextCurrent(context)) {
      this.issueActionUnavailable(cx); cx.stop_propagation(); return true;
    }
    if (chord === "cmd-enter" || chord === "ctrl-enter") {
      if (!e.is_held) this.openIssue(cx);
      cx.stop_propagation(); return true;
    }
    if (chord === "shift-f10" && this.issueActionKey() && !covered) {
      const reader = !this.issuesExpanded || readerFocused || issueControlFocused;
      this.openRowContextMenu(this.issueActionKey(), this.issueContext(), null, cx, reader);
      cx.stop_propagation(); return true;
    }
    if (chord === "shift-y") {
      this.handleCommand("copy-link", cx); cx.stop_propagation(); return true;
    }
    if (modified) return false;
    if (["f", "n", "c", "d", "l", "p", "k", "i", "m", "b"].includes(key)) {
      if (!e.is_held) {
        if (key === "f" && !this.demo && this.model.source && this.model.source !== "manual") this.follow(cx);
        else if (key === "n") this.readNew(cx);
        else if (key === "c") this.toggleComments(cx, true);
        else if (key === "d") this.toggleDetails(cx, true);
        else if (key === "l") this.toggleLinked(cx, true);
        else if (key === "p") this.toggleIssuePin(cx);
        else if (key === "k") this.returnToPin(cx);
        else if (key === "i") this.toggleIssuesKeyboard(cx);
        else if (key === "m") this.performIssueAction("copy-issue", cx);
        else if (key === "b") this.performIssueAction("copy-branch", cx);
      }
      cx.stop_propagation(); return true;
    }
    if (key === "o" || key === "r") {
      if (!e.is_held) this.handleCommand(key === "o" ? "options" : "refresh", cx);
      cx.stop_propagation(); return true;
    }
    if (!readerFocused && key !== "y") return false;
    if (key === "enter") {
      // Reading stays inside Peek, including a second Enter after choosing a result.
      if (this.issuesExpanded && this.issueActionKey()) this.select(this.issueActionKey(), cx);
      else { this.interact(); this.model.browse(); }
      cx.stop_propagation(); cx.notify(); return true;
    }
    if (key === "y") {
      this.copyIssue(false, cx);
      cx.stop_propagation(); return true;
    }
    if (key === "arrowup" || key === "up" || key === "arrowdown" || key === "down") {
      this.navigateResults(key, cx);
      cx.stop_propagation(); return true;
    }
    return false;
  }

  syncInput() {
    const value = this.model.current?.query || "";
    if (this.input.value() === value) return;
    this.syncing = true;
    try { this.input.set_value(value); } finally { this.syncing = false; }
  }

  inputChanged(cx) {
    if (this.syncing) return;
    this.filterPreview = null;
    this.clearFocus = null;
    this.filterClearUndo = null;
    if (this.noteKind === "undo" && this.note === "Filter cleared") this.clearAlert();
    this.typing = true;
    const query = this.input.value();
    const hadLookupError = !!this.lookupError;
    if (hadLookupError) this.lookupError = "";
    if (query === this.model.current?.query) { if (hadLookupError) cx.notify(); return; }
    this.interact(); this.issuesExpanded = true;
    if (this.model.current) this.model.current.activated = true;
    this.model.filter(query);
    this.retireCopyCueRow();
    this.reconcilePreview(cx, "query");
    this.pump(cx);
    cx.notify();
  }

  clearFilter(cx) {
    this.interact(); this.lookupError = ""; this.filterPreview = null; this.filterClearUndo = null;
    if (this.noteKind === "undo" && this.note === "Filter cleared") this.clearAlert();
    if (this.model.current) this.model.current.activated = true;
    // Native set_value changes the field without guaranteeing a change event.
    this.model.filter(""); this.retireCopyCueRow(); this.syncInput(); this.issuesExpanded = true;
    this.releaseReaderTextFocus(); this.typing = true;
    this.input.focus();
    this.reconcilePreview(cx, "query");
    this.pump(cx);
    cx.notify();
  }

  now() { return Date.now(); }

  cancelPreview() {
    this.previewTimer?.cancel(); this.previewTimer = null; this.previewWait = null;
  }

  previewOwnsFocus() {
    return this.readerIsFocused() || ["quick-copy-key", "quick-copy-link", "quick-refresh", "quick-pin",
      "open", "retry-refresh", "comments-toggle", "comments-retry", "details-toggle"]
      .some(id => this.actionFocus?.[id]?.is_focused());
  }

  reconcilePreview(cx, intent = "passive") {
    this.model.syncPresentations();
    if (!this.issuesExpanded) return;
    this.model.leaveReader();
    if (this.moreOpen) {
      if (!this.issueActionKey() && this.actionFocus?.["copy-issue"]?.is_focused()) this.focusOptionsStart(this.optionAvailability());
      return;
    }
    if (this.helpTopic || this.setup || this.fieldEditor || this.connectionSettings) return;
    const s = this.model.current;
    if (!s) return;
    const deliberate = intent === "query";
    const rows = this.model.rows();
    if (!deliberate) {
      if (!rows.includes(s.selected)) {
        this.cancelPreview();
        if (this.previewOwnsFocus()) {
          this.releaseReaderTextFocus();
          if (rows.length) this.handle.focus();
          else { this.typing = true; this.previewFocus = s; this.searchInput().focus(); }
        }
      }
      // Restore automatic previews when delayed metadata supplies a match.
      // This is not a read: preserve unread state, cooldown and viewport.
      if (intent === "passive" && s.query.trim() && rows.length && !rows.includes(s.selected)) this.select(rows[0], cx, false, false, { deferred: true, passive: true });
      return;
    }
    if (!rows.length) {
      this.cancelPreview();
      if (this.previewOwnsFocus()) { this.releaseReaderTextFocus(); this.typing = true; this.previewFocus = s; this.searchInput().focus(); }
      return;
    }
    const exact = intent === "query" ? this.lookupKey() : null;
    const key = exact && rows.includes(exact) ? exact : rows.includes(s.selected) ? s.selected : rows[0];
    if (s.selected !== key) {
      if (this.previewOwnsFocus()) { this.releaseReaderTextFocus(); this.typing = true; this.previewFocus = s; this.searchInput().focus(); }
      this.select(key, cx, false, true, { deferred: true });
    } else if (deliberate) {
      this.model.select(key);
      if (!this.model.detail(key) && !this.model.failures.has(key)) {
        this.deferPreview(cx, key); this.pump(cx);
      }
    }
  }

  deferPreview(cx, key) {
    if (this.previewWait?.key === key && this.previewWait.state === this.model.current) return;
    this.cancelPreview();
    const wait = { key, state: this.model.current, epoch: this.epoch };
    this.previewWait = wait;
    this.previewTimer = cx.timer.after(150, cx => {
      if (this.previewWait !== wait || wait.epoch !== this.epoch || this.model.current !== wait.state) return;
      this.cancelPreview(); this.pump(cx); cx.notify();
    });
  }
  savePreferences(cx) {
    if (this.demo) {
      localStorage.setItem("preferences", JSON.stringify({ live: this.autoRefreshPreference === true }));
      return;
    }
    if (this.preferencesSaving || this.fieldFileError || this.fieldFileText === null) {
      this.usePreferences(readerPreferences(this.fieldFileDocument), cx);
      this.preferenceError = "Could not save preferences. Check the shared config file, then try again."; cx.notify(); return;
    }
    const token = { epoch: this.epoch }, expected = this.fieldFileText;
    const current = () => this.preferenceSave === token && token.epoch === this.epoch && !this.closed;
    const file = { ...this.fieldFileDocument, preferences: { autoRefresh: this.autoRefreshPreference === true } };
    this.preferenceSave = token;
    this.preferencesSaving = true; this.preferenceError = "";
    cx.spawn(async cx => {
      try {
        await writeTextFile(this.fieldFilePath(), JSON.stringify(file, null, 2) + "\n", expected);
        if (current()) await this.loadFieldLayout(cx);
      } catch {
        if (current()) {
          await this.loadFieldLayout(cx);
          if (!current()) return;
          this.usePreferences(readerPreferences(this.fieldFileDocument), cx);
          this.preferenceError = "Preferences were not saved. The file may have changed; review Options and try again.";
        }
      } finally {
        if (this.preferenceSave === token) { this.preferenceSave = null; this.preferencesSaving = false; }
        cx.notify();
      }
    });
  }

  usePreferences(preferences, cx) {
    if (this.linkPreview) return;
    this.autoRefreshPreference = preferences.live;
    // Reloads and write callbacks never grant a new interaction lease. Check
    // elapsed time even if optimistic Off cancelled its timer during a save.
    if (this.now() - this.lastInteraction >= 5 * 60000) this.idlePaused = true;
    const live = preferences.live && !this.idlePaused && !this.closed, changed = this.live !== live;
    this.live = live;
    if (changed) {
      if (this.live) this.scheduleLive(cx);
      else { this.liveTimer?.cancel(); this.liveTimer = null; this.liveWait = null; }
    }
  }

  currentFieldLayout() { return this.fieldLayout || defaultFieldLayout(this.model.config); }

  fieldFilePath() { return `${appHome()}/data/jira-peek/fields.json`; }

  async loadFieldLayout(cx, initialize = false) {
    this.fieldLayoutKey = `field-layout:${this.configDir || "demo"}:${this.model.config?.base || ""}`;
    if (this.demo) { this.fieldLayout = readFieldLayout(localStorage.getItem(this.fieldLayoutKey), this.model.config); return; }
    const config = this.model.config, directory = this.configDir, epoch = this.epoch;
    if (!config) return;
    const revision = ++this.fieldReadRevision;
    const current = () => epoch === this.epoch && revision === this.fieldReadRevision;
    try {
      let text = await readTextFile(this.fieldFilePath());
      if (!current()) return;
      let file = parseFieldFile(text, { migrateLabels: true });
      const stored = connectionFieldLayout(file, directory, config.base);
      let next = stored || (initialize ? readFieldLayout(localStorage.getItem(this.fieldLayoutKey), config) : defaultFieldLayout(config));
      const migratePreferences = initialize && !file.preferences;
      if (migratePreferences) file = { ...file, preferences: {
        autoRefresh: this.legacyPreferences?.live === true,
      } };
      if (initialize && (!stored || migratePreferences)) {
        // Preserve the previous UI layout even if migration cannot be saved.
        this.useFieldLayout(next, cx);
        const updated = updateFieldFile(file, directory, config.base, next);
        const serialized = JSON.stringify(updated, null, 2) + "\n";
        try { await writeTextFile(this.fieldFilePath(), serialized, text); text = serialized; file = updated; }
        catch {
          // Another panel may have initialized the same connection first.
          text = await readTextFile(this.fieldFilePath()); file = parseFieldFile(text, { migrateLabels: true });
          const concurrent = connectionFieldLayout(file, directory, config.base);
          if (!concurrent) throw new Error("Could not initialize field configuration");
          next = concurrent;
        }
        if (!current()) return;
      }
      this.fieldFileText = text; this.fieldFileDocument = file; this.fieldFileError = "";
      this.preferenceError = ""; this.usePreferences(readerPreferences(file), cx);
      this.useFieldLayout(next, cx);
      // Only the offline demo keeps using localStorage. Native preferences
      // migrate once into the file that both the UI and the user's agent edit.
      if (!this.linkPreview && (stored || initialize)) { try {
        localStorage.removeItem(this.fieldLayoutKey);
        if (file.preferences) localStorage.removeItem("preferences");
      } catch { /* the file remains authoritative */ } }
    } catch (error) {
      if (current()) this.fieldFileError = error?.message === "Comments and Linked Issues cannot be placed in Header. Choose Body, Details or Hidden."
        ? error.message + " The last valid layout is still used."
        : "Could not load fields.json. Check its JSON and settings; the last valid layout and preferences are still used.";
    }
    if (current()) cx.notify();
  }

  useFieldLayout(next, cx) {
    const changedRequest = requestedReaderFields(next) !== requestedReaderFields(this.currentFieldLayout());
    const previousLinked = this.currentFieldLayout().fields.find(f => f.id === "issuelinks");
    this.fieldLayout = next;
    if (!previousLinked && next.fields.some(f => f.id === "issuelinks")) { this.linkedOpen = true; this.linkedAll = false; }

    if (!next.fields.some(field => field.id === "comments" && field.section !== "hidden")) this.commentsOpen = false;
    if (changedRequest && !this.demo) {
      this.revision++;
      for (const model of new Set([this.model, this.terminalModel, ...Object.values(this.remoteViews || {})])) model?.invalidateDetails();
      this.forceKey = null;
    }
    this.pump(cx);
  }

  openFields(cx, initial = this.currentFieldLayout()) {
    if (!this.model.config) return;
    this.rowContextMenu = null;
    this.rememberReaderScroll();
    this.surfaceRevision = (this.surfaceRevision || 0) + 1;
    this.releaseReaderTextFocus();
    const draft = readFieldLayout(initial, this.model.config);
    this.fieldEditor = { ...draft, context: this.model.config.context, epoch: this.epoch, fileText: this.fieldFileText, file: this.fieldFileDocument, error: "", busy: false,
      labels: new Map(draft.fields.map(field => [field.id, this.newSetupInput(field.label)])),
      add: this.newSetupInput("", false, "priority or customfield_10016") };
    this.fieldPlacement = null;
    this.linkedFieldRestore = null;
    for (const field of draft.fields) this.ensureFieldFocus(field.id, cx);
    this.moreOpen = false; this.typing = false; this.model.browse();
    this.actionFocus["fields-back"].focus(); cx.notify();
  }

  // Placement controls are created outside render. A field can carry one
  // trigger and four destination handles.
  ensureFieldFocus(id, cx) {
    this.actionFocus[`field-place-${id}`] ||= cx.focus_handle();
    for (const section of FIELD_SECTIONS) this.actionFocus[`field-place-${id}-${section}`] ||= cx.focus_handle();
  }

  releaseFieldFocus(id) {
    const trigger = `field-place-${id}`;
    for (const key of [trigger, ...FIELD_SECTIONS.map(section => `${trigger}-${section}`)]) {
      this.actionFocus[key]?.release?.();
      delete this.actionFocus[key];
    }
  }

  releaseFields() {
    if (this.fieldEditor.add === this.formInputFocus || [...this.fieldEditor.labels.values()].includes(this.formInputFocus)) this.formInputFocus = null;
    for (const [id, input] of this.fieldEditor.labels) {
      input.release();
      this.releaseFieldFocus(id);
    }
    this.fieldEditor.add.release(); this.fieldEditor = null; this.fieldPlacement = null;
    // A pending Linked Issues restore belongs to the closed draft, not the next one.
    this.linkedFieldRestore = null;
  }

  closeFields(cx, applied = false) {
    if (this.fieldEditor.busy && !applied) return;
    this.releaseReaderTextFocus();
    this.releaseFields();
    this.moreOpen = !applied && !!this.model.config;
    if (this.moreOpen) this.actionFocus.fields.focus();
    else if (this.model.config) { this.restoreReaderScrollPending = true; this.readerHandle.focus(); }
    else this.actionFocus["setup-open"].focus();
    cx.notify();
  }

  resetFields(cx) {
    this.releaseFields();
    this.openFields(cx, defaultFieldLayout(this.model.config));
  }

  // One control both adds and removes Linked Issues, so the draft toggle stays
  // visibly reversible with no second button and no duplicate entry. A removal
  // keeps the draft index, label and placement, so the next press restores the
  // user's field instead of rebuilding the default one. The control keeps focus
  // in both directions, and the generic Add input is never read or rewritten.
  addLinkedField(cx) {
    const editor = this.fieldEditor;
    if (!editor || editor.busy) return;
    const existing = editor.fields.find(f => f.id === "issuelinks");
    if (existing) {
      this.linkedFieldRestore = { index: editor.fields.indexOf(existing), section: existing.section,
        label: editor.labels.get("issuelinks")?.value() ?? "" };
      editor.fields = editor.fields.filter(f => f.id !== "issuelinks");
      editor.labels.get("issuelinks")?.release(); editor.labels.delete("issuelinks");
      this.releaseFieldFocus("issuelinks");
      if (this.fieldPlacement === "issuelinks") this.fieldPlacement = null;
      this.actionFocus["fields-linked"].focus();
      cx.notify(); return;
    }
    // The disabled button already blocks this; a direct call must not exceed
    // the draft cap or consume a pending restore.
    if (editor.fields.length >= MAX_LAYOUT_FIELDS) return;
    const restore = this.linkedFieldRestore;
    this.linkedFieldRestore = null;
    const raw = restore ? restore.label : (FIELD_NAMES.issuelinks || "issuelinks");
    const field = { id: "issuelinks", label: cleanFieldLabel(raw) || FIELD_NAMES.issuelinks || "issuelinks",
      section: restore?.section || "body" };
    const index = restore ? Math.min(Math.max(0, restore.index), editor.fields.length) : editor.fields.length;
    editor.fields.splice(index, 0, field);
    // A restored empty label stays empty so Apply still saves the default, and
    // the next removal/add cycle keeps the same pending value.
    editor.labels.set("issuelinks", this.newSetupInput(raw));
    this.ensureFieldFocus("issuelinks", cx);
    this.actionFocus["fields-linked"].focus();
    cx.notify();
  }

  addField(cx) {
    const editor = this.fieldEditor, id = editor.add.value().trim();
    if (!validFieldId(id)) editor.error = "Use a supported Jira field ID, such as priority or customfield_10016.";
    else if (editor.fields.some(field => field.id === id)) editor.error = "That field is already listed.";
    else if (editor.fields.length >= MAX_LAYOUT_FIELDS) editor.error = `Use up to ${MAX_LAYOUT_FIELDS} fields. Remove a field before adding another.`;
    else {
      const label = FIELD_NAMES[id] || id;
      // A file list is secondary information, so Attachments starts in Details.
      editor.fields.push({ id, label, section: id === "attachment" ? "details" : "body" });
      editor.labels.set(id, this.newSetupInput(label));
      this.ensureFieldFocus(id, cx);
      editor.add.set_value(""); editor.error = ""; editor.labels.get(id).focus();
    }
    cx.notify();
  }

  // One compact trigger per field replaces four always-visible section
  // buttons. The active destination is a native Button, so Tab and Enter/Space
  // reach every choice; the trigger keeps its own label when the picker closes.
  toggleFieldPlacement(field, cx) {
    if (!this.fieldEditor?.fields.includes(field) || this.fieldEditor.busy) return;
    const open = this.fieldPlacement !== field.id;
    this.fieldPlacement = open ? field.id : null;
    (open ? this.actionFocus[`field-place-${field.id}-${field.section}`]
      : this.actionFocus[`field-place-${field.id}`])?.focus();
    cx.notify();
  }

  placeField(field, destination, cx) {
    if (!this.fieldEditor?.fields.includes(field) || this.fieldEditor.busy || this.fieldPlacement !== field.id) return;
    // Header cannot hold a relationship or discussion list. The disabled
    // native choice already prevents a pointer press; revalidate here too.
    if (["comments", "issuelinks"].includes(field.id) && destination === "header") return;
    field.section = destination; this.fieldPlacement = null;
    this.actionFocus[`field-place-${field.id}`]?.focus();
    cx.notify();
  }

  // Mirror the labels that Apply will save, including empty-label defaults.
  draftFieldLabels(fields, labels) {
    return fields.map(field => cleanFieldLabel(labels.get(field.id)?.value() || "") || FIELD_NAMES[field.id] || field.id);
  }

  moveField(id, direction, cx) {
    const fields = this.fieldEditor.fields, from = fields.findIndex(field => field.id === id);
    const group = fields.map((field, i) => field.section === fields[from].section ? i : -1).filter(i => i >= 0);
    const to = group[group.indexOf(from) + direction];
    if (to !== undefined) [fields[from], fields[to]] = [fields[to], fields[from]];
    cx.notify();
  }

  applyFields(cx) {
    const editor = this.fieldEditor;
    if (editor.busy) return;
    if (!this.model.config || editor.context !== this.model.config.context || editor.epoch !== this.epoch) {
      editor.error = "The connection changed. Close and reopen Fields before applying."; cx.notify(); return;
    }
    const next = readFieldLayout({ ...editor, fields: editor.fields.map(field => ({ ...field, label: editor.labels.get(field.id).value() })) }, this.model.config);
    if (this.demo) {
      try { localStorage.setItem(this.fieldLayoutKey, JSON.stringify(next)); }
      catch { editor.error = "Could not save the layout. Your previous layout is unchanged."; cx.notify(); return; }
      this.useFieldLayout(next, cx); this.closeFields(cx, true); return;
    }
    if (this.fieldFileError || editor.fileText !== this.fieldFileText) {
      editor.error = this.fieldFileError || "Fields changed elsewhere. Go back and reopen Fields before applying."; cx.notify(); return;
    }
    const file = updateFieldFile(editor.file, this.configDir, this.model.config.base, next);
    editor.busy = true; editor.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        await writeTextFile(this.fieldFilePath(), JSON.stringify(file, null, 2) + "\n", editor.fileText);
        if (editor.epoch !== this.epoch) return;
        await this.loadFieldLayout(cx);
        if (this.fieldEditor === editor && editor.epoch === this.epoch && !this.fieldFileError) this.closeFields(cx, true);
      } catch {
        if (this.fieldEditor === editor) editor.error = "Could not save. The file may have changed; go back and reopen Fields before retrying.";
        if (editor.epoch === this.epoch) await this.loadFieldLayout(cx);
      } finally { editor.busy = false; cx.notify(); }
    });
  }

  async close(_cx) {
    this.releaseReaderTextFocus(); this.readerTextCache?.clear();
    this.cancelConfirmation(); this.cancelPreview(); this.clearFocus = null; this.filterClearUndo = null;
    this.noteTimer?.cancel(); this.cueTimer?.cancel(); this.copyNoteTimer?.cancel();
    if (this.closed) return;
    this.closed = true;
    this.linkedFocusRecovery = null;
    this.cancelWatchers();
    this.rowTask?.cancel(); this.rowWake?.(); this.rowWake = null;
    this.rowWakeTimer?.cancel(); this.rowWakeTimer = null; this.pendingResultActionRange = null;
    this.selectedRow?.release(); this.selectedRow = null;
    this.pinnedSelectedRow?.release(); this.pinnedSelectedRow = null;
    for (const row of this.resultActionRows?.values() || []) row.release();
    this.resultActionRows?.clear(); this.resultActionIndices = [];
    this.pinnedResultActions = null;
    for (const handle of new Set([this.listScroll, this.readerScroll, this.alertScroll, this.terminalModel?.savedScroll, ...Object.values(this.remoteViews || {}).map(m => m.savedScroll)])) handle?.release?.();
    this.readerScroll = null;
    this.discoveryInput?.release?.();
    this.liveTimer?.cancel(); this.liveTimer = null; this.liveWait = null; this.live = false;
    this.ageTimer?.cancel(); this.ageTimer = null;
  }

  pointerPress(cx) {
    if (this.pointerFocus) return;
    this.pointerFocus = true;
    this.hostOwnedFocus = this.hostFocusVisible();
    this.focusPulseUntil = 0; this.focusPulseActive = false;
    cx?.notify();
  }

  keyboardFocus(cx) {
    if (!this.pointerFocus) return;
    this.pointerFocus = false;
    if (!this.regionRingPersistent()) this.focusPulseUntil = this.now() + 1500;
    cx.notify();
  }

  interact(modality) {
    this.clearFocus = null; this.previewFocus = null; this.lastInteraction = this.now();
    if (modality === "pointer") this.pointerPress();
    if (!this.pointerFocus && !this.regionRingPersistent()) this.focusPulseUntil = this.now() + 1500;
  }
  // Unfocused (active) or not presented (visible: minimized, hidden, covered,
  // other Space). `visible` is absent before the host reports it; a null
  // window or a missing field never pauses.
  windowIsInactive() {
    try { const win = herdr.window?.(); return win?.active === false || win?.visible === false; } catch { return false; }
  }

  scheduleLive(cx) {
    this.liveTimer?.cancel();
    this.liveTimer = null; this.liveWait = null;
    if (!this.live || this.demo || this.closed) return;
    const wait = this.liveWait = {};
    this.liveTimer = cx.timer.after(60000, cx => {
      if (this.liveWait !== wait || !this.live || this.closed) return;
      this.liveTimer = null; this.liveWait = null;
      // An unfocused window does not consume idle time or refresh work. Leave
      // lastLiveAttempt untouched so the return path can refresh a stale issue.
      if (this.windowIsInactive()) {
        this.windowInactive = true;
        this.scheduleLive(cx);
        return;
      }
      const returning = this.windowInactive === true;
      this.windowInactive = false;
      if (returning) this.lastInteraction = this.now();
      if (!returning && this.now() - this.lastInteraction >= 5 * 60000) {
        // The reader already flags the pause beside its fetch time; a second
        // floating message would duplicate it.
        this.idlePaused = true; this.live = false; cx.notify(); return;
      }
      const key = this.model.current?.selected;
      if (key && this.now() - this.lastLiveAttempt >= 60000 && this.now() >= this.model.retryAfter) {
        this.lastLiveAttempt = this.now(); this.refresh(cx, true);
      }
      this.scheduleLive(cx);
    });
  }

  toggleLive(cx) {
    if (this.preferencesSaving) return;
    const resume = this.autoRefreshPreference && this.idlePaused;
    this.interact(); this.idlePaused = false;
    if (!resume) this.autoRefreshPreference = !this.autoRefreshPreference;
    this.live = this.autoRefreshPreference;
    if (!resume) this.savePreferences(cx);
    if (this.live) this.scheduleLive(cx);
    else { this.liveTimer?.cancel(); this.liveTimer = null; this.liveWait = null; }
    cx.notify();
  }

  toggleIssues(cx) {
    this.rowContextMenu = null;
    this.releaseReaderTextFocus();
    this.interact(); this.clearFocus = null;
    if (!this.issuesExpanded) {
      this.selectQueryOnFocus = this.searchInput().value(); this.search(cx);
    } else {
      const key = this.issueActionKey() || this.model.rows()[0];
      if (key) {
        this.select(key, cx);
        // select keeps the rail for a Split reading choice; this control asks
        // for the reader-only surface, so collapse it here.
        if (this.presentation === "split") this.issuesExpanded = false;
      }
      else { this.search(cx); }
    }
    cx.notify();
  }

  // Card has no list surface, so I moves the one visible issue forward instead
  // of expanding a hidden collection. Root focus stays put; the action row is
  // the only other stable target when the reader review handle is unmounted.
  cycleCardIssue(cx) {
    const rows = this.model.rows();
    if (!rows.length) return;
    const index = rows.indexOf(this.model.current?.selected);
    this.select(rows[(index + 1) % rows.length], cx, true);
    this.rootFocus?.focus();
  }

  // A Card retry must still target the issue it painted. The fallback issue
  // has no selection lease, so it is never retried from Card's render.
  retryCardIssue(key, cx) {
    if (this.model.current?.selected !== key) return;
    if (!this.issueActionKey()) this.model.enterReader();
    this.refresh(cx);
  }

  // I is the keyboard swap between list and reader. The header disclosure
  // deliberately lands in the filter; that is wrong here because the next
  // letter would edit the query instead of acting on the selected issue.
  toggleIssuesKeyboard(cx) {
    if (this.linkPreview) return;
    this.rowContextMenu = null;
    this.releaseReaderTextFocus();
    this.interact(); this.clearFocus = null;
    // The reader and the list are both tab stops while Issues is expanded, so
    // the disclosure state alone cannot tell which way I should go. A focused
    // row action belongs to the list side and should read, not re-focus it.
    if (!this.issuesExpanded || (!this.handle.is_focused() && !this.rowActionOwnsFocus())) {
      this.model.browse();
      if (!this.issuesExpanded) this.issuesExpanded = true;
      this.typing = false;
      if (this.model.rows().length) { this.revealSelection(); this.handle.focus(); }
      else this.search(cx);
    } else {
      const key = this.issueActionKey() || this.model.rows()[0];
      if (key) {
        this.select(key, cx);
        // In Split the first I on the rail reads beside it; this branch is the
        // deliberate collapse step, so it may take the rail away in one press.
        if (this.presentation === "split") this.issuesExpanded = false;
      }
      else this.search(cx);
    }
    cx.notify();
  }

  clearList(cx) {
    if (!this.clearListScope()) return;
    this.rowContextMenu = null;
    this.savedReaderScroll = null; this.restoreReaderScrollPending = false;
    this.releaseReaderTextFocus(); this.readerTextCache?.clear();
    const state = this.model.clearList();
    this.pruneMetadataFailures();
    this.cancelConfirmation(); this.cancelPreview(); this.cancelRetry();
    this.interact(); this.lookupError = ""; this.filterPreview = null; this.filterClearUndo = null;
    this.clearAlert(); this.clearCue();
    this.noteTimer?.cancel();
    this.copyNoteTimer?.cancel(); this.copyNoteRevision++; this.copyNote = ""; this.copyValue = null;
    this.copyScope = null; this.copyContext = null; this.copyCue = false; this.copyCueText = "";
    this.copyCueRow = null; this.copyCueSelection = null;
    this.commentsOpen = false; this.detailsOpen = false; this.forceKey = null;
    this.historyPending = null; this.scanPending = null;
    this.moreOpen = false; this.issuesExpanded = true;
    this.syncInput(); this.listScroll.scroll_to_item(0, "top"); this.clearFocus = state;
    this.typing = true;
    this.input.focus();
    // Retire old work by source identity, but keep its occupied slots until it
    // settles. The dedicated baseline must be a read begun after this clear.
    this.queueScreen(cx, this.terminalRead()); cx.notify();
  }

  clearCache(cx) {
    this.resetWorkspace();
    this.rowContextMenu = null;
    this.savedReaderScroll = null; this.restoreReaderScrollPending = false;
    this.releaseReaderTextFocus(); this.readerTextCache?.clear();
    this.cancelConfirmation(); this.cancelPreview(); this.clearFocus = null;
    const config = this.model.config;
    if (!config || this.demo || this.clearing) return;
    this.cancelRetry(); this.commentsRequest = null;
    this.interact(); this.clearing = true; this.loading = true; this.error = null; this.lookupError = "";
    this.cueNote("Clearing local issue cache…", cx);
    const directory = this.configDir;
    // Retire every outstanding result before the bridge changes its cache epoch.
    const token = { epoch: ++this.epoch, directory, context: config.context };
    this.cancelWatchers();
    this.clearToken = token; this.revision++; this.failedMetadata = null; this.model.reset(); this.scanning = null;
    this.historyRead = null; this.historyPending = null; this.scanPending = null;
    this.forceKey = null; this.timer?.cancel(); this.syncInput(); cx.notify();
    cx.spawn(async taskCx => {
      try {
        const result = await this.bridge("clear", token.context);
        if (this.clearToken !== token || token.epoch !== this.epoch) return;
        if (!result.ok) throw new Error(result.error || "request_failed");
        this.cueNote("Local issue cache cleared.", cx);
        this.clearToken = null; this.clearing = false;
        // Connection stays visible after clearing. Use its tracked reconnect
        // path so a failed reload replaces the cache-clear success message, and
        // a successful reload still reports the clear instead of claiming only
        // that the configuration loaded.
        if (this.connectionSettings) this.reconnect(taskCx, directory, "Local issue cache cleared.");
        else this.connect(taskCx, directory);
      } catch {
        if (this.clearToken === token && token.epoch === this.epoch) {
          this.loading = false; this.error = "connection_failed";
          this.alertNote("error", "Could not clear the local issue cache. Reconnect and try again.", taskCx);
          if (this.connectionSettings) this.connectionMessage = "Could not clear the local issue cache. Reconnect and try again.";
        }
      } finally {
        if (this.clearToken === token) { this.clearToken = null; this.clearing = false; taskCx.notify(); }
      }
    });
  }

  setupRoot() { return `${appHome()}/data/jira-peek/connection`; }

  async setupHelper(operation, ...args) {
    // Prepare stages the private request and save verifies it against Jira;
    // both may legitimately exceed the host's 30-second exec default.
    const timeout = operation === "prepare" || operation === "save" ? 120000 : 45000;
    const result = await exec(`${appHome()}/${ROOT}/runtime/jira-peek-bridge`, ["setup", operation, this.setupRoot(), ...args], { timeout });
    if (result.code !== 0) throw new Error("setup_failed");
    let reply;
    try { reply = JSON.parse(result.stdout); } catch { throw new Error("setup_failed"); }
    if (!reply || reply.ok !== true) {
      const codes = ["invalid_site", "invalid_email", "invalid_projects", "invalid_token", "invalid_cloud_id",
        "authentication_failed", "permission_denied", "rate_limited", "connection_failed", "config_changed",
        "unsafe_path", "dependencies_missing", "setup_failed"];
      throw new Error(codes.includes(reply?.error) ? reply.error : "setup_failed");
    }
    return reply;
  }

  newSetupInput(value = "", masked = false, placeholder = "") {
    const input = InputState.new({ value, placeholder });
    input.on("focus", (_e, cx) => { this.formInputFocus = input; cx.notify(); });
    input.on("blur", (_e, cx) => { if (this.formInputFocus === input) this.formInputFocus = null; cx.notify(); });
    // Inline guidance and the draft outline follow edits without a blur. The
    // value stays in InputState; this only repaints the surrounding form.
    if (!masked) input.on("change", (_e, cx) => cx.notify());
    if (masked) input.set_masked(true);
    return input;
  }

  resetSetupToken(form) {
    const old = form.token;
    if (this.formInputFocus === old) this.formInputFocus = null;
    form.token = this.newSetupInput("", true);
    if (old) { old.set_value(""); old.release(); }
  }

  releaseSetup(form) {
    for (const key of ["base", "email", "token", "projects", "cloudId"]) {
      if (this.formInputFocus === form[key]) this.formInputFocus = null;
      if (key === "token") form[key].set_value("");
      form[key].release();
    }
  }

  closeSettings(cx) {
    this.releaseReaderTextFocus();
    this.folderSelection = null;
    this.connectionSettings = false;
    if (this.connectionParent === "options" && this.model.config) { this.moreOpen = true; this.actionFocus.connection?.focus(); }
    else {
      this.moreOpen = false;
      if (this.loading) this.rootFocus?.focus();
      else this.actionFocus["setup-open"]?.focus();
    }
    cx.notify();
  }

  headerMenuItems() {
    // Keep this list in render order and in sync with the disabled state each
    // row paints, so arrow/Tab/Home/End and initial focus can reach every item.
    const items = [];
    const actionable = this.issueActionKey();
    const config = this.model.config;
    const link = actionable && config ? issueLink(config.base, actionable, config.projects) : null;
    const issue = actionable && this.model.details.get(actionable);
    const canCopyIssue = !!link && !!issue && issue.key === actionable;
    if (this.compactChrome) {
      items.push(
        { id: "menu-copy-key", enabled: !!actionable },
        { id: "menu-copy-link", enabled: !!actionable && !!link },
        { id: "menu-copy-branch", enabled: !!this.branchNameFor(actionable) },
        { id: "menu-copy-issue", enabled: canCopyIssue },
        { id: "menu-open", enabled: !!actionable && !!link && !this.demo },
        { id: "menu-refresh", enabled: !!actionable && !this.demo },
      );
    } else {
      items.push({ id: "menu-copy-issue", enabled: canCopyIssue });
    }
    if (this.clearListScope()) items.push({ id: "clear-list", enabled: this.canClearList() });
    items.push({ id: "menu-options", enabled: true });
    if (this.hidesFromMenu()) items.push({ id: "menu-hide", enabled: this.canClosePanel() });
    return items;
  }

  focusHeaderMenuStart() {
    const items = this.headerMenuItems();
    const first = items.find(item => item.enabled) || items[0];
    if (first) this.actionFocus[first.id]?.focus();
  }

  moveHeaderMenu(direction, cx) {
    const items = this.headerMenuItems().filter(item => item.enabled);
    if (!items.length) return;
    const current = items.findIndex(item => this.actionFocus[item.id]?.is_focused());
    const index = current < 0 ? (direction > 0 ? 0 : items.length - 1)
      : (current + direction + items.length) % items.length;
    this.actionFocus[items[index].id]?.focus();
    cx.stop_propagation(); cx.notify();
  }

  openHeaderMenu(cx) {
    if (this.headerMenuOpen || !this.model.config || this.moreOpen || this.helpTopic ||
        this.setup || this.connectionSettings || this.fieldEditor) return;
    this.rowContextMenu = null;
    this.readerSelectionMenu = null;
    this.releaseReaderTextFocus();
    this.interact();
    // A surviving live-reloaded copy can predate these items' handles. Event
    // callbacks may create focus handles; render must not.
    for (const item of this.headerMenuItems()) this.actionFocus[item.id] ||= cx.focus_handle();
    this.headerMenuOpen = true;
    this.focusHeaderMenuStart();
    cx.notify();
  }

  closeHeaderMenu(cx, restore = true, stop = false) {
    if (!this.headerMenuOpen) return;
    this.headerMenuOpen = false;
    if (restore) this.actionFocus.more?.focus();
    if (stop) cx.stop_propagation();
    cx.notify();
  }

  toggleHeaderMenu(cx) {
    if (this.headerMenuOpen) this.closeHeaderMenu(cx, true, true);
    else { this.openHeaderMenu(cx); cx.stop_propagation(); }
  }

  openOptions(cx) {
    if (this.linkPreview || !this.model.config || this.setup || this.connectionSettings || this.fieldEditor) return;
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    if (!this.helpTopic && !this.moreOpen) this.rememberReaderScroll();
    this.surfaceRevision = (this.surfaceRevision || 0) + 1;
    this.releaseReaderTextFocus();
    if (!this.helpTopic && !this.moreOpen) this.rememberMainFocus();
    this.helpTopic = null; this.moreOpen = true;
    this.loadInstalledVersion(cx); this.loadLatestRelease(cx);
    this.focusOptionsStart(this.optionAvailability()); cx.notify();
  }

  // The installed manifest is what the host loaded, so it names the running
  // version. Read at panel start; after a failed read, opening Options retries.
  loadInstalledVersion(cx) {
    if (this.installedVersion || this.versionLoading || this.checking) return;
    this.versionLoading = true;
    (async () => {
      let version = null;
      try {
        const manifest = JSON.parse(await readTextFile(`${appHome()}/${ROOT}/mod.json`) || "{}");
        if (typeof manifest.version === "string" && VERSION_RE.test(manifest.version)) version = manifest.version;
      } catch { /* the footer stays hidden */ }
      this.versionLoading = false;
      if (this.closed || !version) return;
      this.installedVersion = version; cx.notify();
    })();
  }

  // `update --check` caches the newest numbered release. Nothing here uses the
  // network. A missing or malformed file only hides the hint.
  loadLatestRelease(cx) {
    if (this.latestLoading) return;
    this.latestLoading = true;
    (async () => {
      let latest = null;
      try {
        const cached = JSON.parse(await readTextFile(`${appHome()}/data/jira-peek/latest-release.json`) || "{}");
        if (typeof cached.latest === "string" && RELEASE_RE.test(cached.latest)) latest = cached.latest;
      } catch { /* the hint stays hidden */ }
      this.latestLoading = false;
      if (this.closed || latest === this.latestVersion) return;
      this.latestVersion = latest; cx.notify();
    })();
  }

  updateAvailable() { return !this.demo && isNewerRelease(this.latestVersion, this.installedVersion); }

  releaseNotesAvailable() { return !!this.installedVersion && !this.demo; }

  openReleaseNotes(cx) {
    if (!this.releaseNotesAvailable()) return false;
    cx.open_url(`${RELEASE_NOTES_URL}${this.installedVersion}`); this.interact(); return true;
  }

  closeOptions(cx, stopPropagation = true) {
    this.releaseReaderTextFocus();
    this.moreOpen = false; this.restoreReaderScrollPending = true; this.restoreMainFocus();
    if (stopPropagation) cx.stop_propagation();
    cx.notify();
  }

  toggleIssuePin(cx, desired) {
    if (!this.model.source || this.model.source === "manual") {
      this.issueActionUnavailable(cx, "Issue pins require a terminal source."); return;
    }
    const key = this.issueActionKey();
    if (!key) { this.issueActionUnavailable(cx, "Choose an issue in the current results before pinning."); return; }
    if (desired !== undefined && (this.model.current.pinnedIssueKey === key) === desired) {
      this.issueActionUnavailable(cx, desired ? "That issue is already pinned." : "That issue is no longer pinned."); return;
    }
    if (!this.model.toggleIssuePin(key)) { this.issueActionUnavailable(cx); return; }
    this.clearIssueActionNote();
    // The pin, its accent row and Return change in place; no confirmation
    // floats for a routine pin.
    if (this.issuesExpanded) this.revealSelection();
    this.interact(); cx.notify();
  }

  returnToPin(cx) {
    const key = this.model.current?.pinnedIssueKey;
    if (!key || !this.model.current.keys.includes(key)) return;
    this.lookupError = ""; this.filterPreview = null;
    this.select(key, cx);
  }

  rememberReaderScroll() {
    if (typeof this.readerScroll?.offset !== "function") return;
    const key = this.model.current?.selected;
    if (!key) return;
    const offset = this.readerScroll.offset();
    if (!offset || !Number.isFinite(offset.y)) return;
    this.savedReaderScroll = {
      epoch: this.epoch,
      source: this.model.source,
      key,
      offset: { x: Number(offset.x) || 0, y: Number(offset.y) || 0 },
    };
  }

  rememberMainFocus() {
    this.mainFocus = this.handle.is_focused() ? "list" : (!this.issuesExpanded) && this.model.current?.selected ? "reader" : "filter";
  }

  restoreMainFocus() {
    this.releaseReaderTextFocus();
    if (!this.model.config) { (this.loading ? this.rootFocus : this.actionFocus["setup-open"]).focus(); return; }
    if ((!this.issuesExpanded) && this.issueActionKey()) this.readerHandle.focus();
    else if (this.mainFocus === "list") this.focusResults();
    else { this.typing = this.model.mode !== "text"; this.searchInput().focus(); }
  }

  openHelp(cx, shortcuts = false) {
    if (this.setup?.busy || this.fieldEditor?.busy) return;
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    if (!this.helpTopic && !this.moreOpen && !this.setup && !this.fieldEditor && !this.connectionSettings) {
      this.rememberReaderScroll();
    }
    this.surfaceRevision = (this.surfaceRevision || 0) + 1;
    this.releaseReaderTextFocus();
    if (this.helpTopic) { this.closeHelp(cx); return; }
    if (!this.moreOpen && !this.setup && !this.fieldEditor && !this.connectionSettings) this.rememberMainFocus();
    this.helpTopic = this.setup ? "setup" : this.fieldEditor ? "fields" : this.connectionSettings ? "connection" : this.moreOpen ? "options" : !this.model.config ? "connection" : "peek";
    // Options and general Help are sibling pages. Returning from Help should
    // reveal the retained issue/filter view, not another covered page.
    if (this.helpTopic === "options") this.moreOpen = false;
    this.helpExpanded = shortcuts && ["peek", "options"].includes(this.helpTopic) ? "Keyboard" : null;
    this.typing = false;
    this.actionFocus["help-back"]?.focus(); cx.notify();
  }

  closeHelp(cx) {
    if (!this.helpTopic) return;
    this.releaseReaderTextFocus();
    this.helpTopic = null;
    if (this.setup || this.fieldEditor || this.connectionSettings) this.actionFocus.help?.focus();
    else { this.restoreReaderScrollPending = true; this.restoreMainFocus(); }
    cx.stop_propagation(); cx.notify();
  }

  clearListScope() {
    // The header menu action and Options share one Terminal-only scope.
    return !this.demo && !this.model.mode && !!this.model.config && !!this.model.current &&
      this.model.source !== "manual";
  }

  canClearList() {
    const current = this.model.current;
    return this.clearListScope() &&
      !!(current.keys.length || current.candidates.size || current.baselinePending);
  }

  optionAvailability() {
    const selected = this.issueActionKey();
    const config = this.model.config;
    const link = config && selected && issueLink(config.base, selected, config.projects);
    const issue = selected && this.model.details.get(selected);
    return {
      "copy-issue": !!link && !!issue && issue.key === selected,
      pin: !!this.model.source,
      scan: !!this.model.source && this.model.source !== "manual" && !this.demo,
      history: !!this.model.source && this.model.source !== "manual" && !this.demo && !this.historyRead && !this.historyPending,
      "clear-list": this.canClearList(),
      "live-refresh": !this.demo && !this.preferencesSaving && !this.fieldFileError && !!config,
      fields: !!config,
      connection: !this.demo,
      help: true,
    };
  }

  connectionAvailability() {
    return { "clear-cache": !!this.model.config && !this.demo && !this.clearing && !this.loading };
  }

  optionsEnabled(availability) {
    return Object.keys(availability).filter(id => availability[id]);
  }

  focusOptionsStart(availability) {
    const first = this.optionsEnabled(availability)[0];
    (first ? this.actionFocus[first] : this.actionFocus["options-back"])?.focus();
  }

  openConnection(cx) {
    this.rowContextMenu = null;
    this.surfaceRevision = (this.surfaceRevision || 0) + 1;
    this.releaseReaderTextFocus();
    this.connectionParent = "options";
    if (!this.loading) this.connectionMessage = "";
    this.moreOpen = false; this.connectionSettings = true; this.actionFocus["setup-open"]?.focus(); cx.notify();
  }

  runOption(action, cx) {
    this.moreOpen = false;
    this.restoreReaderScrollPending = true;
    action(cx);
    this.restoreMainFocus();
    cx.notify();
  }

  setupKeyDown(e, cx) {
    if (!this.setup && !this.connectionSettings) return false;
    if (String(e.key).toLowerCase() === "escape" && !this.hasKeyModifiers(e)) {
      if (this.setup) this.cancelSetup(cx); else this.closeSettings(cx);
      cx.stop_propagation();
      return true;
    }
    return false;
  }

  openSetup(cx) {
    if (this.linkPreview) return;
    if (this.setup?.busy) return;
    this.rowContextMenu = null;
    this.surfaceRevision = (this.surfaceRevision || 0) + 1;
    this.releaseReaderTextFocus();
    const parent = this.setup?.parent || (this.connectionSettings ? "connection" : "connect");
    if (this.setup) this.releaseSetup(this.setup);
    this.folderSelection = null;
    if (this.loading) { this.epoch++; this.cancelWatchers(); this.loading = false; }
    const form = { parent, loading: true, busy: false, error: "", scoped: false,
      base: this.newSetupInput("", false, "https://your-site.atlassian.net"), email: this.newSetupInput(), token: this.newSetupInput("", true),
      projects: this.newSetupInput("", false, "ABC, DEF"), cloudId: this.newSetupInput() };
    this.setup = form; this.connectionSettings = false; this.moreOpen = false;
    // Keep input inside the already-mounted panel while the form loads.
    this.rootFocus?.focus(); cx.notify();
    cx.spawn(async taskCx => {
      try {
        const result = await this.setupHelper("inspect");
        if (this.setup !== form) return;
        if (typeof result.revision !== "string" || !result.settings || typeof result.settings !== "object") throw new Error("setup_failed");
        form.revision = result.revision;
        for (const key of ["base", "email", "projects", "cloudId"]) form[key].set_value(typeof result.settings[key] === "string" ? result.settings[key] : "");
        form.scoped = !!result.settings.cloudId;
        if (!this.helpTopic) this.requestSetupFocus(form, "base");
      } catch { if (this.setup === form) form.error = "Could not load connection settings. Go back and try again."; }
      finally { if (this.setup === form) { form.loading = false; taskCx.notify(); } }
    });
  }

  cancelSetup(cx) {
    const form = this.setup;
    if (!form || form.busy) return;
    this.releaseReaderTextFocus();
    this.releaseSetup(form); this.setup = null;
    if (form.parent === "connection") { this.connectionSettings = true; this.moreOpen = false; this.actionFocus?.["setup-open"]?.focus(); }
    else { this.connectionSettings = false; (this.model.config ? this.actionFocus?.more : this.actionFocus?.["setup-open"])?.focus(); }
    cx.notify();
  }

  saveSetup(cx) {
    const form = this.setup;
    if (!form || form.busy || form.loading || !form.revision) return;
    const payload = { base: form.base.value(), email: form.email.value(), token: form.token.value(),
      projects: form.projects.value(), cloudId: form.scoped ? form.cloudId.value() : "" };
    this.rootFocus?.focus();
    this.resetSetupToken(form);
    let validation = "";
    if (!payload.base || !payload.email || !payload.token || !payload.projects || (form.scoped && !payload.cloudId))
      validation = "Complete all required fields and re-enter your API token.";
    else if (!JIRA_SITE.test(payload.base))
      validation = "Enter a Jira Cloud site URL ending in atlassian.net.";
    else if (payload.cloudId && !CLOUD_ID.test(payload.cloudId))
      validation = "Enter a valid Cloud ID.";
    if (validation) {
      payload.token = ""; form.error = validation; this.requestSetupFocus(form, "token"); cx.notify(); return;
    }
    form.busy = true; form.error = ""; cx.notify();
    cx.spawn(async taskCx => {
      let ticket;
      try {
        const prepared = await this.setupHelper("prepare", form.revision);
        ticket = prepared.ticket;
        if (typeof ticket !== "string" || !/^[0-9a-f]{48}$/.test(ticket) ||
            prepared.path !== `${this.setupRoot()}/.setup-pending/${ticket}/request.json`) throw new Error("setup_failed");
        try { await writeTextFile(prepared.path, JSON.stringify(payload), ""); }
        finally { payload.token = ""; }
        await this.setupHelper("save", ticket);
        if (this.setup !== form) return;
        this.releaseSetup(form); this.setup = null; this.connectionSettings = false;
        let remembered = true;
        try { localStorage.setItem("configDir", this.setupRoot()); } catch { remembered = false; }
        this.connect(taskCx, this.setupRoot());
        this.rootFocus?.focus();
        // A saved connection is routine success: a compact cue, never a
        // floating confirmation over the reader.
        this.cueNote(remembered ? "Account verified. Connection saved." : "Connection saved. Could not remember the selected folder for next time.", taskCx);
      } catch (error) {
        const messages = {
          invalid_site: "Enter a valid HTTPS Jira Cloud site URL.", invalid_email: "Enter a valid email address.",
          invalid_projects: "Enter uppercase project keys.", invalid_token: "Enter a valid API token.",
          invalid_cloud_id: "Check that the Cloud ID belongs to this Jira site.", authentication_failed: "Jira could not verify these credentials.",
          permission_denied: "Verification needs account read permission; reading issues needs issue read permissions.", rate_limited: "Jira is rate limiting requests. Try again later.",
          connection_failed: "Could not reach Jira. Check your connection.", config_changed: "Connection settings changed. Go back and reopen setup.",
          unsafe_path: "The managed connection location is not safe to use.", dependencies_missing: "The Jira Peek runtime is unavailable. Reinstall the complete bundle and retry.",
        };
        if (this.setup === form) {
          this.resetSetupToken(form);
          const message = Object.hasOwn(messages, error?.message) ? messages[error.message] : "Could not save the connection.";
          form.error = `${message} Re-enter your API token to try again.`;
        }
      } finally {
        payload.token = "";
        // The helper's save also cleans up; cancel is deliberately idempotent.
        if (typeof ticket === "string" && /^[0-9a-f]{48}$/.test(ticket)) { try { await this.setupHelper("cancel", ticket); } catch { /* best effort */ } }
        if (this.setup === form) { form.busy = false; if (form.error) this.requestSetupFocus(form, "token"); taskCx.notify(); }
      }
    });
  }

  requestSetupFocus(form, key) {
    // The input may not be mounted yet (inspection or a replaced token).
    // A new mount identity lets the native size callback hand it focus once.
    form.focusRevision = (form.focusRevision || 0) + 1;
    form.pendingFocus = form[key];
  }

  mountSetupField(form, input, size, cx) {
    if (this.setup !== form || this.helpTopic || form.loading || form.busy ||
        form.pendingFocus !== input || size.width <= 0 || size.height <= 0) return;
    form.pendingFocus = null;
    input.focus(); cx.notify();
  }

  // Secondary screens share one quiet notice shape so a draft warning, a form
  // failure and a saved confirmation do not each invent their own treatment.
  formNotice(text, t, tone = "muted") {
    const error = tone === "error";
    return div().w_full().min_w(0).flex_none().px(10).py(7).rounded(8)
      .bg(t.surface).border_1().border_color(error ? t.blocked : t.border)
      .text_size(this.secondaryTextSize).line_height(1.4)
      .text_color(error ? t.blocked : tone === "success" ? t.foreground : t.muted)
      .role(error ? "alert" : "status").child(text);
  }

  setupField(label, key, t) {
    const form = this.setup, input = form[key], secret = key === "token";
    // Put padding, border and focus styling on the native input itself: every
    // painted pixel belongs to its synchronous native mouse-down focus handler.
    const field = form.busy
      ? div().h(34).px(8).flex().items_center().text_color(t.muted).child(secret ? "Token submitted" : (input.value() || "—"))
      : Input.new(input).accessibility_label(label).when(secret, el => el.role("password_input"))
        .w_full().min_w(0).h(34).px(8).rounded(6).bg(t.input || t.surface).border_1()
        .border_color(this.formInputFocus === input ? t.accent : t.border).text_color(t.foreground);
    return v_flex().id(`setup-field-${key}-${form.focusRevision || 0}`).w_full().min_w(0).flex_none().gap(4)
      .on_size_change((size, cx) => this.mountSetupField(form, input, size, cx))
      .child(div().font_semibold().child(label))
      .child(field);
  }

  setupFieldHint(key, hints, t) {
    const hint = hints[key];
    if (!hint) return null;
    return div().id(`setup-hint-${key}`).min_w(0).text_size(this.metaTextSize).line_height(1.4)
      .text_color(hint.invalid ? t.blocked : t.muted).child(hint.text);
  }

  // Inline destination checks mirror the save path. They never block the form
  // or the token: the account check stays authoritative, and a failed save
  // keeps the previous connection.
  setupIssues(form) {
    const base = form.base.value(), email = form.email.value();
    const projects = form.projects.value().trim(), cloudId = form.cloudId.value();
    const keys = projects.split(/[|,\s]+/);
    const bad = text => ({ text, invalid: true }), ok = text => ({ text, invalid: false });
    return {
      base: base && !JIRA_SITE.test(base)
        ? bad("Enter the HTTPS site root ending in atlassian.net.")
        : ok("Use the site root, without /jira or /browse."),
      email: email && !/^[^@\s]+@[^@\s]+$/.test(email)
        ? bad("Enter the email address for your Atlassian account.") : null,
      projects: projects && (keys.some(key => !/^[A-Z][A-Z0-9_]*$/.test(key)) || new Set(keys).size !== keys.length)
        ? bad("Enter distinct uppercase project keys, like ABC or DEF.")
        : ok("Comma, pipe or space. Uppercase, like ABC, DEF."),
      cloudId: form.scoped ? (cloudId && !CLOUD_ID.test(cloudId)
        ? bad("Use letters, digits and hyphens from your site's Cloud ID.")
        : cloudId ? null : ok("Enter the Cloud ID for this Jira site.")) : null,
    };
  }

  setupGroup(id, title, t, children) {
    return v_flex().id(id).w_full().min_w(0).gap(8)
      .child(div().text_size(this.metaTextSize).font_semibold().text_color(t.muted).child(title))
      .children(children.filter(Boolean));
  }

  renderSetup(root, t) {
    const form = this.setup;
    // Back, Test & save and Help live in the shared header so Setup reads as
    // one screen. Keep only the form, its status line and the intro here.
    if (form.busy || form.error) root.child(this.pulseLoading(v_flex().flex_none().w_full().min_w(0)
      .px(this.contentInset).py(6).child(this.formNotice(form.error || "Testing your Jira connection…", t, form.error ? "error" : "muted")),
      form.busy && !form.error));
    const body = v_flex().id("jira-setup-form").flex_1().min_h(0).w_full().min_w(0).overflow_y_scrollbar().px(this.contentInset).py(12).gap(12)
      .child(div().px(10).py(8).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(this.secondaryTextSize).text_color(t.muted).child("Your token is saved in a private local file."));
    if (form.loading) body.child(this.pulseLoading(div().child("Loading connection settings…")));
    else {
      const hints = this.setupIssues(form);
      body.child(this.setupGroup("setup-group-connection", "Jira Cloud", t, [
        this.setupField("Site URL", "base", t), this.setupFieldHint("base", hints, t),
        this.setupField("Email", "email", t), this.setupFieldHint("email", hints, t),
      ]))
        .child(this.setupGroup("setup-group-access", "Access", t, [
          this.setupField("API token", "token", t),
          this.button("setup-token-link", "Create API token ↗", cx => cx.open_url("https://id.atlassian.com/manage-profile/security/api-tokens"), t,
            { disabled: form.busy, help: "Create an Atlassian API token" }),
          this.toggle("setup-scoped", "Scoped token", form.scoped, (value, cx) => { form.scoped = value; cx.notify(); }, t,
            "Use a scoped API token", "Requires a Cloud ID", form.busy),
          ...(form.scoped ? [this.setupField("Cloud ID", "cloudId", t), this.setupFieldHint("cloudId", hints, t)] : []),
        ]))
        .child(this.setupGroup("setup-group-projects", "Projects", t, [
          this.setupField("Project keys", "projects", t), this.setupFieldHint("projects", hints, t),
        ]))
        .child(div().min_w(0).text_size(this.metaTextSize).line_height(1.4).text_color(t.muted)
          .child("Test & save checks the account first. A failure keeps the current connection."));
    }
    return root.child(body);
  }

  resetWorkspace() {
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    this.savedReaderScroll = null; this.restoreReaderScrollPending = false;
    this.forceMetadataKey = null;
    this.clearReaderSelection();
    this.model.cancel?.(); this.viewGeneration = (this.viewGeneration || 0) + 1;
    if (this.terminalModel) {
      const keep = this.terminalModel.savedScroll;
      for (const handle of new Set([this.listScroll, ...Object.values(this.remoteViews || {}).map(m => m.savedScroll)]))
        if (handle && handle !== keep) handle.release?.();
      if (keep) this.listScroll = keep;
      this.model = this.terminalModel;
    }
    this.terminalModel = null; this.remoteViews = {}; this.workspaceSource = "terminal"; this.discoveryRetryAfter = 0;
    this.filterClearUndo = null;
    this.discoveryInput?.set_value("");
  }

  switchWorkspace(source, cx) {
    if (!this.model.config || this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || this.moreOpen) return;
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    this.savedReaderScroll = null; this.restoreReaderScrollPending = false;
    this.forceMetadataKey = null;
    // Source controls are mutually exclusive. Re-activating the current one
    // keeps its selected state without resetting, refreshing or going Back.
    if (source === (this.workspaceSource || "terminal")) { cx.notify(); return; }
    this.cancelPreview(); this.cancelConfirmation(); this.cancelRetry();
    this.model.cancel?.(); this.viewGeneration = (this.viewGeneration || 0) + 1;
    this.releaseReaderTextFocus(); this.readerTextCache?.clear();
    if (this.model.config.ttl === 0) this.model.details.clear();
    this.model.expanded = this.issuesExpanded;
    this.model.savedScroll = this.listScroll;
    this.terminalModel ||= this.model;
    this.remoteViews ||= {};
    this.model = source === "terminal" ? this.terminalModel :
      (this.remoteViews[source] ||= new DiscoveryModel(this.terminalModel.config, source));
    this.workspaceSource = source;
    this.listScroll = this.model.savedScroll ||= VirtualListScrollHandle.new();
    this.issuesExpanded = this.model.expanded ?? true;
    this.clearAlert(); this.lookupError = ""; this.forceKey = null; this.filterPreview = null; this.filterClearUndo = null;
    this.clearCue();
    this.syncInput(); this.actionFocus[`source-${source}`]?.focus(); this.typing = false;
    if (source === "text") this.discoveryInput.set_value(this.model.draft);
    if (source === "mine" && this.model.status === "idle") this.discover(cx);
    if (source === "terminal") this.adoptSource(cx);
    this.pump(cx); cx.notify();
  }

  discover(cx, more = false) {
    if (!this.model.mode || (more && this.model.status === "loading")) return;
    if (this.now() < (this.discoveryRetryAfter || 0)) { this.model.status = "rate_limited"; cx.notify(); return; }
    if (!more && this.model.mode === "text" && this.discoveryInput?.value) this.model.draft = this.discoveryInput.value();
    const keepReader = this.model.mode === "mine" && !more && !this.issuesExpanded && !!this.model.readerKey();
    const token = this.model.begin(more);
    if (!token) return;
    this.viewGeneration++; this.cancelPreview(); this.forceKey = null;
    this.model.pending = token;
    if (!keepReader) this.issuesExpanded = true;
    this.syncInput(); this.pump(cx); cx.notify();
  }

  discoveryBack(cx) {
    this.model.cancel?.(); this.viewGeneration++; this.cancelPreview(); this.model.leaveReader();
    this.issuesExpanded = true; this.handle.focus(); cx.notify();
  }

  pumpDiscovery(cx) {
    const model = this.model, pending = model.pending;
    if (!pending || this.request || this.backgroundRequest || this.closed) return;
    model.pending = null;
    if (this.now() < (this.discoveryRetryAfter || 0)) {
      model.status = "rate_limited"; cx.notify(); return;
    }
    const token = { ...pending, epoch: this.epoch, viewGeneration: this.viewGeneration, phase: "discover" };
    this.request = token;
    cx.spawn(async cx => {
      const current = () => !this.closed && token.epoch === this.epoch && this.model === model &&
        token.viewGeneration === this.viewGeneration && token.generation === model.generation;
      try {
        const result = await this.bridge("discover", model.config.context, model.mode, token.query, token.page);
        if (this.closed || token.epoch !== this.epoch) return;
        if (["connection_changed", "connection_failed", "configuration_missing"].includes(result.error) ||
            (result.ok && result.context !== model.config.context)) { this.invalidate(cx); return; }
        // A connection's cooldown survives source/query cancellation; only its
        // presentation belongs to the request's current view.
        if (result.error === "rate_limited") this.discoveryRetryAfter = Math.max(this.discoveryRetryAfter || 0,
          this.now() + Math.min(86400, Math.max(1, Number(result.retryAfter) || 30)) * 1000);
        if (!current()) return;
        if (!result.ok) {
          model.status = result.error || "request_failed";
          return;
        }
        model.acceptPage(token, result, this.now());
        // A refresh keeps a surviving reader. A missing selection returns to
        // the list without opening another issue. Split already has the rail
        // open, so recover the removed reader's focus there too.
        if (!model.current.selected) {
          this.issuesExpanded = true;
          if (this.readerHandle.is_focused()) this.handle.focus();
        }
      } catch { if (current()) model.status = "request_failed"; }
      finally {
        if (this.request === token) this.request = null;
        if (this.backgroundRequest === token) this.backgroundRequest = null;
        this.pump(cx); cx.notify();
      }
    });
  }

  renderWorkspaceSources(t) {
    return h_flex().id("jira-workspace-sources").flex_none().gap(2).p(2).rounded(8).bg(t.surface).items_center()
      .children([["terminal", "Terminal", "terminal"], ["mine", "My work", "user-check"], ["text", "Search Jira", "search"]]
        .map(([id, label, icon]) => this.toggle(`source-${id}`, "", (this.workspaceSource || "terminal") === id,
          (_value, cx) => this.switchWorkspace(id, cx), t, label, label, this.demo,
          { icon, iconOnly: true, quiet: true, focusLabel: label, keepPressedWhenDisabled: true })));
  }

  collectionMessage() {
    const m = this.model, search = m.mode === "text", retained = !!m.current.keys.length;
    const retry = search ? "Search again." : "Refresh My work.";
    // Add the stale note only where the title does not already say it.
    const stale = retained ? " List may be stale." : "";
    const failure = { title: `${search ? "Search" : "Refresh"} failed${retained ? " · list may be stale" : ""}`,
      detail: `Couldn’t load results. ${retry}`, tone: "failure" };
    return {
      idle: { title: search ? "Search by words or key" : "Load My work",
        detail: search ? "Press Enter to search Jira." : "Refresh to see issues assigned to you." },
      loading: { title: search ? "Searching…" : "Loading My work…" },
      canceled: { title: search ? "Search canceled" : "Refresh canceled", detail: `${retry}${stale}` },
      discovery_unsupported: { title: search ? "Search unavailable" : "My work unavailable",
        detail: `${search ? "Search" : "My work"} isn’t available for this connection.` },
      permission_denied: { title: `Access denied${retained ? " · list may be stale" : ""}`,
        detail: "Jira denied this search. Check access and scopes.", tone: "failure" },
      rate_limited: { title: "Rate limited · retry later",
        detail: `Jira rate limited this search. ${this.retryHint()}${stale}`, tone: "failure" },
      invalid_request: { title: "Check your search", detail: `Use words or an allowlisted issue key.${stale}` },
      request_failed: failure,
      ready: null,
    }[m.status] ?? (m.status === "ready" ? null : failure);
  }

  // Whole minutes, rounded up; a past or unusable time reads as "shortly".
  retryHint() {
    const wait = Number(this.discoveryRetryAfter) - this.now();
    return Number.isFinite(wait) && wait > 0 ? `Retry in ${Math.ceil(wait / 60000)} min.` : "Retry shortly.";
  }

  // The body paints the collection message only when no row or reader exists.
  collectionBodyEmpty() { return !this.model.compactSlots().length && !this.model.current?.selected; }

  collectionEmptyState() {
    const message = this.collectionMessage();
    if (message) return message;
    const m = this.model;
    if (m.current.query && m.current.keys.length) return { title: "No matches in loaded results",
      detail: "Try another filter or clear it to see loaded issues." };
    if (m.nextPageToken) return m.seenTokens.size >= 199
      ? { title: "No issues loaded · page limit reached", detail: m.mode === "text" ? "Try a narrower search." : "Refresh My work to start again." }
      : { title: "No issues in this page" };
    return m.mode === "text" ? { title: `No issues found for “${m.submitted}”`, detail: "Try fewer words or an issue key." }
      : { title: "No assigned issues found", detail: "Use Search Jira to find other issues." };
  }

  canRetryMyWorkRefresh() {
    const m = this.model;
    // A failed next page keeps its cursor and its existing Load more action.
    return m.mode === "mine" && m.status === "request_failed" && !!m.current.keys.length && !m.nextPageToken;
  }

  // One compact, non-floating confirmation for routine success. It takes the
  // footer's hint slot (or the blank collection status line), so it never
  // floats over the reader, changes the footer height or covers a keycap.
  // role=status announces it without taking focus. A compact mark keeps the
  // check alone when a status line is already occupied: the tooltip and the
  // accessible label still carry the full action.
  renderFooterCue(t, compact = false) {
    const cue = this.footerCue();
    if (!cue) return null;
    const mark = svg(`${ROOT}/icons/check.svg`).size(12).flex_none().text_color(t.accent);
    const root = h_flex().id("jira-peek-cue").min_w(0).items_center()
      .role("status").accessibility_label(cue.label).tooltip(cue.label);
    if (compact) return root.flex_none().child(mark);
    return root.gap(5).child(mark)
      .child(div().min_w(0).truncate().text_color(t.muted).child(cue.text));
  }

  renderCollectionFooter(t, dense = false) {
    const m = this.model;
    const retry = this.canRetryMyWorkRefresh(), context = this.issueContext();
    const scope = `${m.config.base} · ${m.config.projects.join(", ")}`;
    const moreAvailable = !!m.nextPageToken && m.current.keys.length < 200 && m.seenTokens.size < 199;
    const feedback = this.collectionMessage();
    // The Issues header owns the count. The footer keeps only what it does not
    // say: partial results, or feedback the body is not already showing.
    const partial = m.nextPageToken ? m.current.keys.length >= 200 || m.seenTokens.size >= 199 ? "Partial · limit reached" : "Partial" : "";
    const submitted = m.mode === "text" && m.submitted && m.current.keys.length ? `Results for “${m.submitted}”` : "";
    const retained = submitted && m.draft !== m.submitted;
    const message = feedback ? this.collectionBodyEmpty() ? "" : feedback.title
      : [partial, retained && submitted].filter(Boolean).join(" · ");
    const detail = [scope, submitted, ...(feedback ? [feedback.title, feedback.detail] : [partial]), m.fetchedAt ? this.freshnessLabel(m) : ""].filter(Boolean).join("\n");
    // The quiet cue replaces only an otherwise blank, settled status line.
    const cueFree = !retry && !message && !this.focusCaption && ["idle", "ready"].includes(m.status);
    const cue = cueFree ? this.renderFooterCue(t) : null;
    // Partial results, a retained filter, Loading, and Retry own that line
    // first. The copy still confirms in the same footer band as a compact
    // check mark, so no status text or action is replaced and the height holds.
    const compactCue = !cueFree && !this.focusCaption ? this.renderFooterCue(t, true) : null;
    return h_flex().id("discovery-footer").flex_1().min_w(0).gap(6).items_center()
      .child(cue ? cue.flex_1()
        : this.pulseLoading(div().id("discovery-status").flex_1().min_w(0).truncate().tooltip(detail)
        .when(retry, el => el.text_color(t.foreground))
        .accessibility_label(detail).role("status").child(retry ? "List may be stale" : this.focusCaption && ["idle", "ready"].includes(m.status) ? this.focusCaption
          // An empty body already shows the state, and the Issues header shows the count.
          // A blank keeps the footer line the same height as every other state.
          : message || " "),
        m.status === "loading"))
      .when(!!compactCue, el => el.child(compactCue))
      .when(retry, el => el.child(this.button("discovery-retry", "Retry", cx => {
        const current = this.issueContext();
        if (this.closed || this.model !== m || current.surface || !this.canRetryMyWorkRefresh() ||
            ["epoch", "viewGeneration", "surfaceRevision"].some(field => context[field] !== current[field])) return;
        // Retry unmounts immediately. Move its focus before starting work,
        // while preserving the retained reader or list and its local filter.
        if (!this.issuesExpanded && m.readerKey()) this.readerHandle.focus(); else this.handle.focus();
        this.discover(cx);
      }, t, { quiet: true, dense, label: "Retry My work refresh", help: "Retry My work refresh" }).flex_none()))
      .when(m.status === "loading", el => el.child(this.button("discovery-cancel", "Cancel", cx => {
        m.cancel(); this.viewGeneration++;
        if (!this.issuesExpanded && m.readerKey()) this.readerHandle.focus(); else this.handle.focus();
        cx.notify();
      }, t, { quiet: true, dense })))
      .when(moreAvailable && m.status !== "loading" && this.issuesExpanded, el => el.child(
        this.button("discovery-more", "Load more", cx => this.discover(cx, true), t, { quiet: true, dense })));
  }

  renderPinnedReturn(t, dense = false) {
    const key = this.model.current?.pinnedIssueKey;
    // The button adds 14px of padding and border. Keep the tight keycap when
    // the footer cannot hold the 1.5 line-height one plus that (dense, 16, 20).
    const tightCap = dense || this.secondaryTextSize * 1.5 + 4 + 14 > this.footerHeight;
    return this.button("pinned-return",
      h_flex().min_w(0).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().child(`Return to ${key}`)).child(this.keycap("K", t, tightCap)),
      cx => this.returnToPin(cx), t, { quiet: true, dense, label: `Return to pinned issue ${key}`,
        help: `Return to ${key} (K)` }).justify_start();
  }

  // A Stack footer can show the collection count and the pin return together
  // when their text plus ? Keys still fits. Otherwise the pin keeps its return.
  // Measure the full "Return to KEY" string with a conservative UI-font advance
  // and a fixed keycap/padding allowance: underestimating here lets a long key
  // squeeze the collection footer instead of taking the pin-only layout.
  footerFitsPinAndCollection(key) {
    const content = this.width - this.contentInsetFor(this.width) * 2;
    const text = `Return to ${key || ""}`;
    const pin = text.length * this.secondaryTextSize * 0.62 + 32;
    const keys = 52, count = 104;
    return content >= pin + keys + count;
  }

  renderRailUnseen(t, dense = this.denseSplit) {
    const s = this.model.current;
    if (!s?.unseen.size) return null;
    return this.button("unseen", `+${s.unseen.size} new`, cx => this.readNew(cx), t, {
      quiet: true, dense, label: `Read next new issue; ${s.unseen.size} unread`, help: "Read next unread issue (N)",
    });
  }

  issueCount() {
    const state = this.model.current, total = state?.keys.length || 0;
    return state?.query?.trim() ? `${this.model.rows().length}/${total}` : String(total);
  }

  renderRailChrome(t, sourceLabel, { listVisible, unseen = null, inset = this.contentInset } = {}) {
    const s = this.model.current, rows = this.model.rows(), selected = s?.selected;
    // A wide dock may have a narrow Split rail. Reserve space for counts and actions first.
    const filtered = !!s?.query?.trim();
    const minFollowUnits = this.presentation === "split" ? (filtered ? 26 : 22) : (unseen && filtered ? 32 : 28);
    const followState = !this.model.mode && !!s && this.model.source !== "manual" &&
      this.rowRegionWidth >= minFollowUnits * settings().ui_font_size
      ? h_flex().id("jira-follow-state").flex_none().gap(5).items_center()
        .child(div().id("jira-follow-dot").size(6).min_w(6).min_h(6).flex_none().rounded(3)
          .when(!!s.follow, el => el.bg(t.success ?? t.accent))
          .when(!s.follow, el => el.border_1().border_color(t.muted)))
        .child(div().text_size(this.secondaryTextSize).font_medium().text_color(t.muted).child(s.follow ? "Following" : "Paused"))
      : null;
    return v_flex().w_full().min_w(0).flex_none().px(inset).py(this.railChromeTop).gap(8)
      // Non-dense Split gives the rail row the reader title row's height, so
      // both sides centre their first line on the same y.
      .child(h_flex().id("jira-navigation").w_full().min_w(0).gap(8).items_center()
        .when(this.splitTitleAligned, el => el.min_h(this.resultHeaderHeight))
        .child(this.toggle("reader-focus", h_flex().gap(6).items_center()
          .child(svg(`${ROOT}/icons/${listVisible ? "chevron-down" : "chevron-right"}.svg`).size(ICON_SIZE).flex_none())
          .child(div().font_semibold().child("Issues"))
          // A quiet count, not another pill: the title carries the hierarchy.
          .child(div().px(4).text_size(this.metaTextSize).font_medium().text_color(t.muted).child(this.issueCount())), listVisible,
          (_value, cx) => this.toggleIssues(cx), t,
          `Issues (${this.issueCount()}), ${listVisible ? "expanded. Collapse issue list" : "collapsed. Expand issue list"}`,
          null, !selected && !rows.length && !this.model.mode, { quiet: true }).ml(-5))
        .when(!!unseen, el => el.child(unseen))
        .child(div().flex_1().min_w(0))
        .when(!!followState, el => el.child(followState))
        .child(this.renderSourceAction(t).mr(-TRAILING_ICON_INSET)))
      .when(this.model.pinned && !!this.model.source && this.model.source !== "manual", el => {
        const info = this.pinnedSourceInfo(sourceLabel);
        return el.child(h_flex().id("jira-pinned-source").flex_none().min_w(0).gap(6).px(8).py(4).rounded(7).bg(t.surface).items_center().accessibility_label(info.tooltip)
          .text_size(this.secondaryTextSize).text_color(t.muted).tooltip(info.tooltip)
          .when(info.canFocus, chip => chip.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.interact();
              info.invokeRun("pane.focus", info.focusArgs);
              cx.notify();
            }))
          .when(!!info.status, chip => chip.child(div().id("jira-pinned-source-dot")
            .size(6).min_w(6).min_h(6).flex_none().rounded(3)
            .bg(t[info.status] || t.muted)))
          .child(div().min_w(0).truncate().child(info.label))
          // Guard, Card, compact Split and panels under 28u (the narrow-Stack
          // breakpoint) drop the age so it cannot starve the label.
          .when(this.showAgentAge(info), chip => chip.child(div().id("jira-pinned-source-age").flex_none()
            .child(`${info.status ? `${info.status} · ` : ""}${info.age}`))));
      })
      .when(listVisible, el => el.child(h_flex().id("jira-filter-bar").w_full().min_w(0).h(this.filterHeight).items_center()
        .child(this.renderSearch(t).flex_1())))
      .when(listVisible && !!this.lookupError, el => el.child(h_flex().gap(6).items_start()
        .child(this.button("dismiss-lookup", "Dismiss", cx => { this.lookupError = ""; cx.notify(); }, t, {
          label: "Dismiss issue lookup error", help: "Dismiss error",
        }))
        .child(div().flex_1().min_w(0).text_color(t.blocked).child(this.lookupError))));
  }

  // Split only: a quiet row that holds the +new control the navigation row
  // gave up. The Issues header owns the count; the empty row keeps its height.
  renderRailFooter(t, unseen = null, compact = false) {
    return h_flex().id("jira-rail-footer").w_full().flex_none().h(compact ? 24 : this.railFooterHeight).min_w(0).gap(8).items_center()
      .px(this.contentInsetFor(this.railWidth)).border_t(1).border_color(t.border)
      .text_size(this.secondaryTextSize).text_color(t.muted)
      .when(!!unseen, el => el.child(unseen))
      .child(div().flex_1());
  }

  pinnedSourceInfo(sourceLabel) {
    const sourceId = this.model.source;
    const agentList = typeof herdr.agents === "function" ? (() => { try { return herdr.agents() || []; } catch { return []; } })() : [];
    const paneList = typeof herdr.panes === "function" ? (() => { try { return herdr.panes() || []; } catch { return []; } })()
      : (typeof panes === "function" ? (() => { try { return panes() || []; } catch { return []; } })() : []);
    const agent = agentList.find(item => item && item.address === sourceId) || null;
    const pane = paneList.find(item => item && item.terminal === sourceId) ||
      (agent?.pane ? paneList.find(item => item && item.pane === agent.pane) : null) || null;
    const programName = String(agent?.program?.name || pane?.program?.name || "").trim();
    const branch = String(pane?.branch || "").trim();
    const tabName = agent?.tab_name && agent.tab_name !== String(agent.tab_index ?? "") ? String(agent.tab_name).trim() : "";
    const parts = [programName, branch || tabName].filter(Boolean);
    const label = parts.length ? parts.join(" · ") : "Keeping this terminal";
    const rawStatus = agent?.status || pane?.status || null;
    const status = ["working", "blocked", "done", "idle"].includes(rawStatus) ? rawStatus : null;
    const focusArgs = (pane?.pane || agent?.pane) ? { pane: pane?.pane || agent.pane } : sourceId ? { terminal: sourceId } : null;
    const invokeRun = typeof herdr.run === "function" ? herdr.run : (typeof run === "function" ? run : null);
    const canFocus = !!(focusArgs && invokeRun && (pane || agent));
    const tooltip = canFocus ? `Source: ${sourceLabel} · Click to focus` : `Source: ${sourceLabel}`;
    // herdr-app 0.1.19 adds `since` (epoch ms, null on older or remote cores).
    const age = typeof agent?.since === "number" && Number.isFinite(agent.since)
      ? agentAgeLabel(this.now() - agent.since) : "";
    return { label, status, age, focusArgs, invokeRun, canFocus, tooltip };
  }

  showAgentAge(info) {
    if (!info.age || this.compactChrome || ["guard", "card"].includes(this.presentation) ||
        this.width < 28 * settings().ui_font_size) return false;
    this.armAgeTimer();
    return true;
  }

  // One pending minute tick keeps a shown age current. Render re-arms it; it is
  // not armed while the window is inactive or the panel is closed.
  armAgeTimer() {
    const cx = this.renderCx;
    if (this.ageTimer || this.closed || !cx?.timer?.after || this.windowIsInactive()) return;
    this.ageTimer = cx.timer.after(60000, cx => {
      this.ageTimer = null;
      if (!this.closed) cx.notify();
    });
  }

  renderSourceAction(t) {
    const m = this.model, s = m.current;
    if (m.mode) {
      const label = m.mode === "mine" ? "Refresh My work" : "Search Jira";
      return this.button("discovery-submit", label, cx => {
        if (m.mode === "text" && !this.issuesExpanded) this.search(cx);
        else this.discover(cx);
      }, t, { icon: m.mode === "mine" ? "refresh" : "search", iconOnly: true,
        focusLabel: label, label, help: m.mode === "text" && !this.issuesExpanded ? "Edit Jira search" : label,
        spin: m.mode === "mine" && m.status === "loading",
        disabled: m.status === "loading" && (m.mode === "mine" || this.issuesExpanded) });
    }
    return this.button("follow", "", cx => this.follow(cx), t, {
      icon: s?.follow ? "pause" : "play", iconOnly: true,
      label: s?.follow ? "Pause following new issue keys" : "Resume following new issue keys",
      focusLabel: `${s?.follow ? "Pause following" : "Resume following"} · F`,
      help: this.demo ? "Unavailable in demo" : m.source === "manual" ? "Follow unavailable in manual lookup"
        : !s ? "Select a terminal to follow" : s.follow ? "Pause following (F)" : "Resume following (F) · clears filter",
      disabled: !s || this.demo || m.source === "manual",
    });
  }

  async bridge(operation, ...args) {
    if (this.fieldLayout && operation === "issue") args = [args[0], args[1], args[2] || "", requestedReaderFields(this.fieldLayout)];
    if (this.fieldLayout && operation === "comments") args = [args[0], args[1], requestedReaderFields(this.fieldLayout)];
    const result = await exec(`${appHome()}/${ROOT}/runtime/jira-peek-bridge`, [operation,
      this.configDir, `${appHome()}/data/jira-peek/state`, ...args], { timeout: 45000 });
    if (result.code !== 0) throw new Error("connection_failed");
    try { return JSON.parse(result.stdout); } catch { throw new Error("connection_failed"); }
  }

  connect(cx, directory, connectionAttempt = null, successMessage = "Configuration loaded.") {
    if (this.demo || this.setup) return;
    this.resetWorkspace();
    this.cancelConfirmation(); this.cancelPreview(); this.clearFocus = null;
    this.cancelRetry(); this.commentsRequest = null;
    this.clearToken = null; this.clearing = false;
    const epoch = ++this.epoch;
    this.lookupError = ""; this.failedMetadata = null; this.model.reset(); this.syncInput(); this.error = null; this.loading = true;
    this.timer?.cancel(); this.cancelWatchers();
    this.scanning = null; this.historyRead = null;
    this.historyPending = null; this.scanPending = null; this.forceKey = null;
    cx.spawn(async (cx) => {
      try {
        const preview = this.linkPreview;
        if (preview) {
          const configDir = props()?.configDir;
          if (typeof configDir !== "string" || !configDir.startsWith("/") ||
              typeof preview.stamp !== "string" || !/^[a-f0-9]{64}$/.test(preview.stamp)) {
            this.error = "connection_changed";
            return;
          }
          this.configDir = configDir;
        } else if (directory) this.configDir = directory;
        if (!this.configDir) {
          let install = {};
          try { install = JSON.parse(await readTextFile(`${appHome()}/${ROOT}/install.json`) || "{}"); } catch { /* use defaults */ }
          if (epoch !== this.epoch) return;
          this.configDir = props()?.configDir || localStorage.getItem("configDir") || install.configDir || `${appHome()}/data/jira-peek/config`;
        }
        const config = preview ? await this.bridge("link-config", preview.stamp) : await this.bridge("config");
        if (this.closed || epoch !== this.epoch) return;
        if (!config.ok) {
          this.error = config.error;
          if (connectionAttempt === this.connectionAttempt) this.connectionMessage = `Could not reconnect. ${MESSAGES[config.error] || MESSAGES.connection_failed}`;
          return;
        }
        if (preview && (new URL(config.base).origin !== preview.origin || typeof preview.key !== "string" ||
            parseIssueKey(config.base, preview.key, config.projects) !== preview.key)) {
          this.error = "connection_changed";
          return;
        }
        this.model.reset(config);
        this.fieldLayout = defaultFieldLayout(config); this.fieldFileError = "";
        this.watch(this.configDir, epoch, cx);
        this.watch(`${appHome()}/data/jira-peek`, epoch, cx);
        await this.loadFieldLayout(cx, !preview);
        if (this.closed || epoch !== this.epoch) return;
        if (preview) { this.readIssueKey(preview.key, cx); return; }
        if (connectionAttempt === this.connectionAttempt) this.connectionMessage = successMessage;
        if (directory) localStorage.setItem("configDir", directory);
        if (config.interval > 0) this.timer = cx.timer.every(config.interval * 1000, cx => this.scan(cx));
        this.adoptSource(cx);
      } catch {
        if (epoch === this.epoch) {
          this.error = "connection_failed";
          if (connectionAttempt === this.connectionAttempt) this.connectionMessage = `Could not reconnect. ${MESSAGES.connection_failed}`;
        }
      }
      finally {
        if (!this.closed && epoch === this.epoch) { this.loading = false; cx.notify(); }
      }
    });
  }

  cancelWatchers() {
    this.watchers.forEach(task => task.cancel());
    this.watchers = [];
    for (const watch of this.folderWatches || []) watch.cancel?.();
    this.folderWatches?.clear();
  }

  watch(folder, epoch, cx) {
    this.watchers.push(cx.spawn(async (cx) => {
      try {
        while (!this.closed && epoch === this.epoch) {
          const watch = watchFolder(folder);
          this.folderWatches.add(watch);
          let paths;
          try { paths = await watch; }
          finally { this.folderWatches.delete(watch); }
          if (this.closed || epoch !== this.epoch) return;
          // A canceled or reclaimed watch resolves with [] and must not look
          // like a change batch. Restart the watch and wait for real paths.
          if (!Array.isArray(paths) || !paths.length) continue;
          if (paths.some(path => path === `${this.configDir}/config.sh` || path.endsWith("/connection-context"))) {
            const stamp = await this.bridge("stamp");
            if (this.closed || epoch !== this.epoch) return;
            if (!stamp.ok || stamp.context !== this.model.config?.context) { this.invalidate(cx); return; }
          }
          if (paths.includes(this.fieldFilePath())) await this.loadFieldLayout(cx);
        }
      } catch {
        if (!this.closed && epoch === this.epoch) {
          // A missing watcher must not silently allow stale connection data.
          this.invalidate(cx);
        }
      }
    }));
  }

  invalidate(cx) {
    this.resetWorkspace();
    this.cancelConfirmation(); this.cancelPreview(); this.clearFocus = null;
    this.cancelRetry(); this.commentsRequest = null;
    const restoreFocus = !this.setup && !this.connectionSettings && this.isPeekFocused();
    this.releaseReaderTextFocus(); this.readerTextCache?.clear();
    this.epoch++; this.cancelWatchers(); this.failedMetadata = null; this.model.reset(); this.timer?.cancel();
    this.error = "connection_changed"; this.lookupError = ""; this.scanning = null;
    this.clearToken = null; this.clearing = false; this.historyRead = null;
    this.historyPending = null; this.scanPending = null; this.loading = false; this.moreOpen = false;
    if (restoreFocus) this.focusVisibleSurface();
    if (this.connectionSettings) this.connectionMessage = MESSAGES.connection_changed;
    this.forceKey = null; this.syncInput(); cx.notify();
  }

  focusVisibleSurface() {
    this.releaseReaderTextFocus();
    if (this.helpTopic) return;
    if (this.fieldEditor?.busy) this.rootFocus?.focus();
    else if (!this.formInputFocus) this.actionFocus[this.fieldEditor ? "fields-back" : "setup-open"]?.focus();
  }

  chooseConfig(cx) {
    if (this.linkPreview || this.setup) return;
    const inConnection = this.connectionSettings;
    const selection = {}; this.folderSelection = selection;
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({ prompt: "Use Jira Peek configuration" });
        if (this.folderSelection !== selection || this.setup || (inConnection && !this.connectionSettings)) return;
        this.folderSelection = null;
        if (folder) {
          if (inConnection) this.reconnect(cx, folder);
          else this.connect(cx, folder);
        } else if (inConnection && this.connectionSettings) { if (!this.helpTopic) this.actionFocus["settings-choose"]?.focus(); cx.notify(); }
      } catch {
        if (this.folderSelection === selection && !this.setup && (!inConnection || this.connectionSettings)) {
          this.folderSelection = null;
          if (inConnection) this.connectionMessage = "Could not open the folder picker.";
          else this.alertNote("error", "Could not open the folder picker.", cx);
          if (inConnection && !this.helpTopic) this.actionFocus["settings-choose"]?.focus();
          cx.notify();
        }
      }
    });
  }

  // `successMessage` lets a caller that reconnects for a reason (a cache clear)
  // keep that result on the Connection surface; a failure still replaces it.
  reconnect(cx, directory, successMessage = "Configuration loaded.") {
    this.connectionMessage = "";
    const attempt = this.connectionAttempt = (this.connectionAttempt || 0) + 1;
    this.connect(cx, directory, attempt, successMessage);
    if (!this.helpTopic) this.actionFocus["settings-back"]?.focus();
  }

  adoptSource(cx, scan = true) {
    if (this.linkPreview) return;
    this.rememberOrigin();
    if (this.model.mode || this.demo || !this.model.config || this.model.pinned) return;
    const address = focusedSource(focused(), terminals());
    const query = this.typing ? this.input.value() : null;
    // Clicking this panel leaves terminal focus null. Keep that source so
    // filtering and reading never switch underneath the pointer.
    if (address && this.model.useSource(address)) {
      this.rowContextMenu = null;
      this.savedReaderScroll = null; this.restoreReaderScrollPending = false;
      this.forceMetadataKey = null;
      this.releaseReaderTextFocus(); this.readerTextCache?.clear();
      this.cancelConfirmation(); this.cancelPreview(); this.clearFocus = null;
      this.pruneMetadataFailures();
      if (query !== null) { this.model.filter(query); this.model.browse(); }
      this.lookupError = ""; this.syncInput(); this.clearAlert(); this.clearCue(); this.filterClearUndo = null;
      this.revealSelection();
      if (scan) this.scan(cx);
      this.reconcilePreview(cx);
      this.pump(cx);
      cx.notify(); // Source identity may change even when both screens are empty.
    }
  }

  terminalRead(options = {}) {
    return { viewGeneration: this.viewGeneration || 0, epoch: this.epoch, sourceRevision: this.model.sourceRevision,
      address: this.model.source, state: this.model.current, ...options };
  }

  terminalReadCurrent(token) {
    return !this.closed && token.epoch === this.epoch && (token.viewGeneration ?? 0) === (this.viewGeneration ?? 0) && token.sourceRevision === this.model.sourceRevision &&
      token.address === this.model.source && token.state === this.model.current;
  }

  requestSourceCurrent(token) {
    return !this.closed && token.epoch === this.epoch && (token.viewGeneration ?? 0) === (this.viewGeneration ?? 0) && this.model.sources.get(token.address) === token.state;
  }

  cancelConfirmation() {
    this.confirmTimer?.cancel(); this.confirmTimer = null; this.confirmRead = null;
  }

  scan(cx, options = {}) {
    if (this.model.mode || this.demo || !this.model.config || this.closed) return;
    this.adoptSource(cx, false);
    this.queueScreen(cx, this.terminalRead(options));
  }

  queueScreen(cx, token) {
    if (!this.terminalReadCurrent(token) || !token.address || token.address === "manual") return;
    if (this.scanning || this.historyRead) {
      if (this.sameRead(this.scanPending, token)) {
        this.scanPending.bypass ||= token.bypass;
        this.scanPending.confirmation &&= token.confirmation;
      } else this.scanPending = token;
      return;
    }
    this.startScreen(cx, token);
  }

  startScreen(cx, token) {
    const { address, state } = token;
    if (!this.terminalReadCurrent(token)) return;
    if (!terminals().some(t => t.address === address)) {
      const error = "Source terminal is no longer available.";
      if (state.error !== error) { state.error = error; cx.notify(); }
      return;
    }
    this.scanning = token;
    cx.spawn(async cx => {
      try {
        // Passive reads never scroll, send input, or change terminal focus.
        const result = await hc(["read", address, "--lines", "0"]);
        if (!this.terminalReadCurrent(token)) return;
        if (result.code !== 0) throw new Error("unavailable");
        const before = this.screenPresentation();
        state.error = null;
        const previous = state.selected;
        const observed = this.model.observeScreen(result.stdout, this.now(), {
          bypass: token.bypass, truncated: result.truncated === true,
        });
        if (state.selected !== previous) {
          this.revealSelection();
        }
        if (observed.confirm && !token.confirmation) {
          this.cancelConfirmation();
          const confirmation = { ...token, confirmation: true };
          this.confirmRead = confirmation;
          this.confirmTimer = cx.timer.after(250, cx => {
            if (this.confirmRead !== confirmation) return;
            this.cancelConfirmation(); this.queueScreen(cx, confirmation);
          });
        } else if (!observed.confirm) this.cancelConfirmation();
        this.reconcilePreview(cx); this.pump(cx);
        if (before !== this.screenPresentation()) cx.notify();
      } catch {
        if (this.terminalReadCurrent(token)) {
          const error = state.baselinePending ? "Couldn’t read the screen. Scan again."
            : "Source unavailable. Retrying passive reads…";
          if (state.error !== error) { state.error = error; cx.notify(); }
        }
      } finally {
        if (this.scanning === token) {
          this.scanning = null;
          if (token.epoch === this.epoch) {
            this.drainTerminalRead(cx);
            if (!this.scanning && !this.historyRead && !this.terminalReadCurrent(token)) this.scan(cx);
          }
        }
      }
    });
  }

  screenPresentation() {
    // Only the presentation affected by a screen observation. Candidate times,
    // suppression bookkeeping and raw text must still advance on identical reads
    // (notably the second observation at 250ms), without invalidating the view.
    // Candidate membership changes the Clear list row availability, so the
    // shared predicate is presentation; the times themselves stay excluded.
    const s = this.model.current;
    return JSON.stringify([s.keys, s.selected, [...s.unseen], s.error,
      s.screenLimited, s.baselinePending, this.model.readerKey(),
      this.moreOpen ? this.optionAvailability() : null, this.canClearList()]);
  }

  history(cx) {
    if (this.model.mode) return;
    if (this.demo) return;
    const token = this.terminalRead();
    if (!token.address || token.address === "manual" || !token.state || !terminals().some(t => t.address === token.address)) return;
    this.interact();
    if (this.sameRead(this.historyRead, token) || this.sameRead(this.historyPending, token)) return;
    if (this.scanning || this.historyRead) {
      this.historyPending = token;
      this.cueNote("Reading history…", cx); return;
    }
    this.startHistory(cx, token);
  }

  sameRead(a, b) { return !!a && !!b && a.epoch === b.epoch && a.sourceRevision === b.sourceRevision && a.address === b.address && a.state === b.state; }

  startHistory(cx, token) {
    if (!this.terminalReadCurrent(token) || !terminals().some(t => t.address === token.address)) return;
    this.historyRead = token; this.cueNote("Reading history…", cx); cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await hc(["read", token.address, "--lines", "200"]);
        if (!this.terminalReadCurrent(token)) return;
        if (result.code !== 0) throw new Error("unavailable");
        const previous = token.state.selected;
        this.model.merge(extractKeys(result.stdout.slice(-200000), this.model.config.projects));
        if (token.state.selected !== previous) {
          this.revealSelection();
        }
        this.cueNote("History read.", cx);
        this.reconcilePreview(cx); this.pump(cx);
      } catch {
        if (this.terminalReadCurrent(token)) this.cueNote("No history available.", cx);
      } finally {
        if (this.historyRead === token) this.historyRead = null;
        if (token.epoch === this.epoch) { this.drainTerminalRead(cx); cx.notify(); }
      }
    });
  }

  drainTerminalRead(cx) {
    if (this.scanning || this.historyRead) return;
    if (this.historyPending) {
      const pending = this.historyPending; this.historyPending = null;
      if (this.terminalReadCurrent(pending)) { this.startHistory(cx, pending); return; }
    }
    if (this.scanPending) {
      const pending = this.scanPending; this.scanPending = null;
      if (this.terminalReadCurrent(pending)) this.startScreen(cx, pending);
    }
  }

  cancelRetry() {
    this.retryTimer?.cancel(); this.retryTimer = null; this.retryWait = null;
  }

  deferPump(cx) {
    const at = this.model.retryAfter;
    if (this.retryWait?.epoch === this.epoch && this.retryWait.at === at) return;
    this.cancelRetry();
    const wait = { epoch: this.epoch, at };
    this.retryWait = wait;
    this.retryTimer = cx.timer.after(Math.max(1, at - this.now()), cx => {
      if (this.retryWait !== wait || wait.epoch !== this.epoch) return;
      this.retryTimer = null; this.retryWait = null;
      this.pump(cx); cx.notify();
    });
  }

  toggleDetails(cx, keyboard = false) {
    if (!this.issueActionKey() || !this.model.details.has(this.issueActionKey())) return;
    const field = this.currentFieldLayout().fields.find(f => f.id === "issuelinks");
    const linkedFocus = field?.section === "details" && this.linkedOwnsFocus();
    const textFocus = this.readerIsFocused() && (this.readerTextScope === "details" ||
      (this.readerTextScope === "comments" && this.currentFieldLayout().fields.some(f => f.id === "comments" && f.section === "details")));
    this.interact(); this.model.browse(); this.detailsOpen = !this.detailsOpen;
    if (this.detailsOpen) this.pendingReaderScroll = "details";
    if (!this.detailsOpen) {
      if ((field?.section === "details" && this.readerTextScope === "links") || textFocus) this.releaseReaderTextFocus();
      if (this.readerSelection && ["details", "comments", "links"].includes(this.readerSelection.scope)) {
        if (this.readerSelection.scope === "details" ||
            this.currentFieldLayout().fields.some(f => f.section === "details" &&
              ((f.id === "comments" && this.readerSelection.scope === "comments") ||
               (f.id === "issuelinks" && this.readerSelection.scope === "links")))) {
          this.clearReaderSelection();
        }
      }
      if (linkedFocus || textFocus) this.actionFocus["details-toggle"].focus();
    }
    if (keyboard) { this.model.enterReader(); this.issuesExpanded = false; this.typing = false; this.actionFocus["details-toggle"].focus(); }
    cx.notify();
  }

  toggleComments(cx, keyboard = false) {
    if (!this.issueActionKey() || !this.model.details.has(this.issueActionKey())) return;
    const field = this.currentFieldLayout().fields.find(field => field.id === "comments" && field.section !== "hidden");
    if (!field) return;
    this.interact();
    if (field.section === "details") this.detailsOpen = true;
    this.commentsOpen = !this.commentsOpen;
    if (this.commentsOpen) { this.pendingReaderScroll = "comments"; this.model.browse(); this.loadComments(cx); }
    else if (this.readerSelection?.scope === "comments") this.clearReaderSelection();
    if (keyboard) { this.model.enterReader(); this.issuesExpanded = false; this.typing = false; this.actionFocus["comments-toggle"].focus(); }
    cx.notify();
  }

  loadComments(cx, retry = false) {
    const key = this.model.current?.selected, config = this.model.config;
    const issue = this.model.details.get(key);
    if (this.closed || !this.issueActionKey() || !config || !issue?.commentsDeferred || this.demo ||
        !this.currentFieldLayout().fields.some(field => field.id === "comments" && field.section !== "hidden")) return;
    if (retry) issue.commentsError = "";
    if (this.commentsRequest || issue.commentsError ||
        [this.request, this.backgroundRequest].some(token => token?.phase === "issue" && token.key === key)) return;
    const token = { viewGeneration: this.viewGeneration || 0, epoch: this.epoch, revision: this.revision, key, issue, address: this.model.source, state: this.model.current };
    const current = () => this.requestSourceCurrent(token) && token.revision === this.revision && this.model.details.get(key) === issue;
    this.commentsRequest = token; issue.commentsLoading = true;
    cx.spawn(async cx => {
      try {
        const result = await this.bridge("comments", config.context, key);
        if (token.epoch !== this.epoch) return;
        if (["connection_changed", "connection_failed", "configuration_missing"].includes(result.error) ||
            (result.ok && result.context !== config.context)) { this.invalidate(cx); return; }
        if (!current()) return;
        if (!result.ok) throw new Error(result.error === "permission_denied" ? "permission_denied" : "request_failed");
        const comments = result.comments;
        if (comments?.key !== key || !Array.isArray(comments.comments)) throw new Error("request_failed");
        issue.comments = comments.comments; issue.commentsTotal = comments.commentsTotal;
        issue.commentsDeferred = false; issue.commentsLoaded = true; issue.commentsError = "";
        issue.truncated ||= comments.truncated === true;
        issue.unsupportedContent ||= comments.unsupportedContent === true;
      } catch (error) {
        if (current())
          issue.commentsError = error.message === "permission_denied" ? "permission_denied" : "request_failed";
      } finally {
        if (this.commentsRequest === token) issue.commentsLoading = false;
        if (this.commentsRequest === token) {
          this.commentsRequest = null;
          if (token.epoch === this.epoch && this.commentsOpen) this.loadComments(cx);
        }
        cx.notify();
      }
    });
  }

  pruneMetadataFailures() {
    if (this.failedMetadata?.epoch !== this.epoch) return;
    for (const key of this.failedMetadata.keys) {
      if (!["failed", "denied"].includes(this.model.rowStates.get(key)?.status)) this.failedMetadata.keys.delete(key);
    }
  }

  metadataFailure(token, status = "failed") {
    const keys = this.model.settleMetadata(token, [], status);
    if (keys.length) {
      if (this.failedMetadata?.epoch !== token.epoch) this.failedMetadata = { epoch: token.epoch, keys: new Set() };
      for (const key of this.failedMetadata.keys) if (!this.model.metadataAttempts.has(key)) this.failedMetadata.keys.delete(key);
      keys.forEach(key => this.failedMetadata.keys.add(key));
    }
    return keys;
  }

  pump(cx) {
    this.syncDisclosures();
    const config = this.model.config, s = this.model.current;
    if (this.demo || !config || !s || !s.activated || this.closed) return;
    const key = this.issueActionKey(), force = !!key && this.forceKey === key;
    const deferred = this.previewWait?.state === s && this.previewWait.key === key;
    const detail = key && (force || (!deferred && !this.model.detail(key) && !this.model.failures.has(key)));
    if (!detail && this.model.pending) { this.pumpDiscovery(cx); return; }
    // A local key filter can expose older rows outside the recent preload
    // window. Give its matches that window without expanding the request bound.
    const candidates = this.model.mode ? [] : s.query.trim()
      ? [...new Set([...this.model.matchingKeys(), ...s.keys])] : s.keys;
    const forceMeta = this.forceMetadataKey;
    const keys = candidates.slice(0, config.limit).filter(k => k === forceMeta || (!this.model.metadata.has(k) && !this.model.metadataAttempts.has(k)));
    // Count retired work until it actually settles. Only a still-valid request
    // can satisfy the latest selection, including after clearing/re-admitting it.
    const usable = token => token && this.requestSourceCurrent(token) && token.revision === this.revision;
    if (detail && [this.request, this.backgroundRequest].some(token => token?.phase === "issue" && token.key === key && !usable(token))) return;
    if (detail && this.backgroundRequest?.phase === "issue" && this.backgroundRequest.key === key && usable(this.backgroundRequest)) {
      [this.request, this.backgroundRequest] = [this.backgroundRequest, this.request];
    }
    if (this.request) {
      if (!detail || (this.request.phase === "issue" && this.request.key === key && usable(this.request)) || this.backgroundRequest) return;
      this.backgroundRequest = this.request; this.request = null;
    }
    if (!detail && this.backgroundRequest?.phase === "metadata") return;
    if (!detail && !keys.length) { this.cancelRetry(); return; }
    if (this.now() < this.model.retryAfter) { this.deferPump(cx); return; }
    this.cancelRetry();
    const token = { model: this.model, viewGeneration: this.viewGeneration || 0, epoch: this.epoch, revision: this.revision, address: this.model.source, state: s,
      key: detail ? key : null, phase: detail ? "issue" : "metadata" };
    this.request = token;
    if (detail) this.forceKey = null;
    else {
      if (forceMeta && keys.includes(forceMeta)) this.forceMetadataKey = null;
      this.model.beginMetadata(token, keys);
    }
    cx.notify(); // Loading can begin during an otherwise unchanged scan.
    const current = () => this.requestSourceCurrent(token) && token.revision === this.revision;
    const failure = (denied = false) => {
      if (detail) {
        this.model.failIssue(key, denied);
        if (denied) {
          for (const model of [this.terminalModel, ...Object.values(this.remoteViews || {})]) model?.failIssue(key, true);
        }
      } else return this.metadataFailure(token, denied ? "denied" : "failed");
      return [key];
    };
    cx.spawn(async cx => {
      try {
        const result = detail ? await this.bridge("issue", config.context, key, ...(force ? ["refresh"] : []))
          : await this.bridge("metadata", config.context, ...keys);
        if (this.closed || token.epoch !== this.epoch) return;
        // Revocation is authoritative even for a cleared or superseded source.
        if (["connection_changed", "connection_failed", "configuration_missing"].includes(result.error) ||
            (result.ok && result.context !== config.context)) { this.invalidate(cx); return; }
        if (detail && result.error === "permission_denied") {
          for (const model of new Set([token.model, this.model, this.terminalModel, ...Object.values(this.remoteViews || {})])) {
            model?.failIssue(key, true);
            // Inactive models must not accumulate unrelated denial records.
            // prune preserves denials needed by a pending collection handoff.
            model?.prune();
          }
          if (current()) this.clearAlert();
          return;
        }
        if (!current()) return;
        if (["dependencies_missing", "invalid_request", "permission_denied"].includes(result.error)) {
          const affected = failure(result.error === "permission_denied");
          if (affected.length && token.state === this.model.current && !(detail && result.error === "permission_denied"))
            this.alertNote("error", MESSAGES[result.error], cx);
          return;
        }
        if (!result.ok) throw new Error("request_failed");
        if (detail) {
          if (result.issue?.key !== key) throw new Error("request_failed");
          this.model.accept(result.issue);
          if (this.commentsOpen && this.model.current?.selected === key) this.loadComments(cx);
        } else {
          if (!Array.isArray(result.rows)) throw new Error("request_failed");
          const settled = this.model.settleMetadata(token, result.rows);
          if (this.failedMetadata?.epoch === token.epoch) settled.forEach(k => this.failedMetadata.keys.delete(k));
        }
      } catch {
        if (current()) {
          const affected = failure();
          if (detail && this.issueActionKey() === key) this.model.retryAfter = this.now() + 30000;
          if (affected.length && token.state === this.model.current) {
            if (!detail) this.alertNote("warning", "Some issue titles did not load. Preview an issue to load it, or Refresh to retry.", cx);
            else if (this.issueActionKey() === key) this.alertNote("error", "Could not load Jira data. Refresh to retry.", cx);
          }
        }
      } finally {
        if (token.epoch === this.epoch && !detail) (token.model || this.model).releaseMetadata(token);
        if (this.request === token || this.backgroundRequest === token) {
          if (this.request === token) this.request = null;
          else this.backgroundRequest = null;
          this.model.prune(); this.pruneMetadataFailures(); this.reconcilePreview(cx); this.pump(cx);
          if (this.commentsOpen) this.loadComments(cx);
          cx.notify();
        }
      }
    });
  }

  select(key, cx, read = true, reveal = true, { deferred = false, passive = false } = {}) {
    if (!this.model.current?.keys.includes(key)) return;
    this.releaseReaderTextFocus();
    if (!passive) this.interact();
    if (!deferred) this.cancelPreview();
    const previous = this.model.current?.selected;
    if (previous !== key) {
      // A copy cue names the issue and selection it confirmed; a move retires
      // it instead of letting it reappear when the old selection returns.
      this.clearCopyFeedback();
      this.readerTextCache?.clear();
      this.savedReaderScroll = null;
      this.restoreReaderScrollPending = false;
      this.pendingReaderScroll = null;
    }
    this.model.select(key, { passive, read: read || (!this.issuesExpanded && !passive) });
    // A deliberate choice may try another issue immediately; passive scans
    // and automatic refresh still respect the connection's retry cooldown.
    if (!passive && previous !== this.model.current?.selected) this.model.retryAfter = 0;
    // Split keeps its rail beside the reader; an explicit Issues/I toggle is
    // what collapses it. Stack and the other modes keep today's swap.
    if (read) { if (this.presentation !== "split") this.issuesExpanded = false; this.typing = false; }
    if (previous !== key) { this.commentsOpen = false; }
    if (this.forceKey && this.forceKey !== key) this.forceKey = null;
    if (reveal && (!read || previous !== key)) this.revealSelection();
    if (read) this.readerHandle.focus();
    if (!read && !deferred) this.filterPreview = { query: this.input.value(), key };
    if (deferred && !this.model.detail(key)) this.deferPreview(cx, key);
    if (!passive) {
      // A selection retires issue-scoped feedback, but a clipboard failure and
      // a filter-clear Undo are global: each keeps its alert until dismissed,
      // replaced, expired or (for the Undo) invalidated. A pure selection move
      // never revokes the reverse of a filter clear (JP-004).
      this.clearIssueActionNote();
      if (!this.copyAlert && !this.canUndoFilterClear()) this.clearAlert();
      this.clearCue();
    }
    this.pump(cx); cx.notify();
  }

  rowPlaceholder(key) {
    const loading = [this.request, this.backgroundRequest].some(token => token?.phase === "issue" && token.key === key &&
      this.requestSourceCurrent(token) && token.revision === this.revision);
    return this.model.rowPlaceholder(key, loading);
  }
  lookupKey() {
    const raw = this.input.value().trim(), config = this.model.config;
    const keyInput = /^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/.test(raw) ? raw.toUpperCase() : raw;
    return config ? parseIssueKey(config.base, keyInput, config.projects) : null;
  }

  readIssueKey(key, cx) {
    this.lookupError = "";
    if (!this.model.current) this.model.useSource("manual");
    this.model.browse(); this.model.merge([key]);
    this.select(key, cx);
  }

  submit(cx) {
    if (this.model.mode) { const key = this.issueActionKey() || this.model.rows()[0]; if (key) this.select(key, cx); return; }
    const raw = this.input.value().trim();
    const config = this.model.config;
    if (!config) return;
    // An explicit keyboard preview wins over interpreting the unchanged
    // filter as a direct key. Editing the input starts a fresh lookup.
    const preview = this.filterPreview;
    if (preview?.query === this.input.value() && preview.key === this.model.current?.selected && this.model.rows().includes(preview.key)) {
      this.lookupError = ""; this.select(preview.key, cx); return;
    }
    const key = this.lookupKey();
    if (key) {
      this.readIssueKey(key, cx); return;
    }
    const rows = this.model.rows();
    const urlInput = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw);
    // Hyphenated story labels are ordinary filters when they match a row.
    // URLs always go through origin validation, even if their text matches.
    if (urlInput || (!rows.length && /^[A-Za-z][A-Za-z0-9_]*-.*$/.test(raw))) {
      const projects = config?.projects?.join(", ") || "configured projects";
      let origin = "your configured Jira site";
      try { origin = new URL(config.base).origin; } catch { /* config error is shown separately */ }
      this.lookupError = `Use an issue key from ${projects}, or a Jira URL from ${origin}.`;
      cx.notify(); return;
    }
    this.lookupError = "";
    const selected = this.model.current?.selected;
    const target = rows.includes(selected) ? selected : rows[0];
    if (target) this.select(target, cx);
  }

  readNew(cx) {
    if (this.model.mode) return;
    const s = this.model.current;
    const key = s?.keys.find(key => s.unseen.has(key));
    if (!key) return;
    this.lookupError = ""; this.filterPreview = null;
    // select acknowledges only this arrival and leaves the retained query and
    // Paused state intact. Reprinting an old key must not consume new work.
    this.select(key, cx);
  }
  follow(cx) {
    if (this.model.mode) return;
    this.interact(); this.lookupError = "";
    const pausing = this.model.current?.follow;
    if (pausing) {
      this.filterClearUndo = null;
      this.model.browse();
    } else {
      const s = this.model.current;
      const snapshot = s?.query ? {
        query: s.query,
        selectedKey: s.selected,
        unseenKeys: [...s.unseen],
        mode: this.model.mode,
        issuesExpanded: this.issuesExpanded,
        source: this.model.source,
        state: s,
        epoch: this.epoch,
      } : null;
      // A newly followed issue can remove its predecessor's disclosures, now
      // or after the next scan. Move their focus to the persistent reader first.
      if (["comments-toggle", "comments-retry", "details-toggle", "retry-refresh"]
        .some(id => this.actionFocus?.[id]?.is_focused())) {
        this.releaseReaderTextFocus();
        this.issuesExpanded = false; this.readerHandle.focus();
      }
      this.model.follow(); this.syncInput();
      this.filterClearUndo = snapshot;
      // Clearing a filter is reversible for a moment, so it keeps the alert
      // and its inline Undo rather than a quiet cue.
      if (snapshot) this.alertNote("undo", "Filter cleared", cx, 2500);
    }
    if (!pausing) this.revealSelection();
    this.scan(cx); this.pump(cx); cx.notify();
  }

  canUndoFilterClear() {
    const u = this.filterClearUndo;
    return !!u && this.note === "Filter cleared" && !this.closed && !this.model.mode &&
      this.epoch === u.epoch && this.model.source === u.source && this.model.current === u.state;
  }

  undoFilterClear(cx) {
    const snapshot = this.filterClearUndo;
    this.clearAlert();
    if (!snapshot || this.closed || this.epoch !== snapshot.epoch || this.model.mode ||
        this.model.source !== snapshot.source || this.model.current !== snapshot.state) {
      cx?.notify();
      return;
    }
    const s = this.model.current;
    this.interact();
    this.lookupError = "";
    this.filterPreview = null;
    this.model.browse();
    this.model.filter(snapshot.query);
    this.syncInput();
    const target = snapshot.selectedKey && s.keys.includes(snapshot.selectedKey) ? snapshot.selectedKey : null;
    if (s.selected !== target) this.readerTextCache?.clear();
    this.model.setSelected(target);
    s.unseen.clear();
    for (const key of snapshot.unseenKeys) {
      if (s.keys.includes(key)) s.unseen.add(key);
    }
    if (typeof snapshot.issuesExpanded === "boolean") this.issuesExpanded = snapshot.issuesExpanded;
    if (!this.issuesExpanded && this.issueActionKey()) {
      this.model.enterReader();
      this.readerHandle.focus();
    } else if (this.issuesExpanded) {
      this.model.leaveReader();
      this.handle.focus();
    }
    this.revealSelection();
    this.updateSelectedRows(cx);
    this.pump(cx);
    cx.notify();
  }
  refresh(cx, automatic = false) {
    // A refresh may replace the prose under a captured selection menu.
    this.closeSelectionMenu(null, false);
    const key = this.issueActionKey();
    if (this.demo || !key) return;
    // Automatic work never queues behind another request or invalidates it.
    // This also prevents a queued tick from running after Live is paused.
    if (automatic && (!this.live || this.request || this.backgroundRequest || this.now() < this.model.retryAfter ||
        this.now() - this.lastInteraction >= 5 * 60000)) return;
    this.interactIfManual(automatic);
    if (!automatic) this.cancelPreview();
    this.revision++;
    this.model.retryIssue(key, { manual: !automatic,
      failedMetadata: this.failedMetadata?.epoch === this.epoch ? this.failedMetadata.keys : null });
    this.forceKey = key; this.clearRefreshAlert();
    this.pump(cx); cx.notify();
  }
  interactIfManual(automatic) { if (!automatic) this.interact(); }
  copyContextToken() { return `${this.epoch}:${this.viewGeneration || 0}:${this.model?.sourceRevision ?? 0}`; }

  // A row a copy cue names can leave the list without a selection change (a
  // filter, a clear or new results). Retire the cue then, so the same row does
  // not make a stale confirmation reappear when it returns.
  retireCopyCueRow() {
    if (!this.copyCueRow) return false;
    if (this.model.current?.keys?.includes(this.copyCueRow) && this.model.rows().includes(this.copyCueRow)) return false;
    this.clearCopyFeedback();
    return true;
  }

  clearCopyFeedback() {
    this.copyNoteRevision++; this.copyNoteTimer?.cancel();
    this.copyNote = ""; this.copyValue = null; this.copyScope = null; this.copyContext = null; this.copyCue = false; this.copyCueText = "";
    this.copyCueRow = null; this.copyCueSelection = null;
  }

  // A copy answer stays on the control that caused it: Copy key and Copy link
  // paint their own checkmark, and a selection, quote, branch or Markdown copy
  // shows one compact footer cue. A branch or Markdown copy from a row menu
  // keeps its row unselected; its cue names that row's key so it cannot be
  // read as a confirmation for the selected issue. Only a clipboard failure
  // takes the alert, because it is the one outcome the person must act on.
  copy(value, cx, label = "Copied", retained = value, scope = this.model?.current?.selected || null, { local = false, cue = "Copied", rowCue = "" } = {}) {
    const revision = ++this.copyNoteRevision;
    this.copyNoteTimer?.cancel();
    const selected = this.model?.current?.selected || null;
    // A non-local copy scoped to a row that is not selected keeps that row's
    // identity in both the short text and the accessible label.
    const rowOnly = !local && !!scope && scope !== selected;
    let copied = false;
    try {
      cx.write_to_clipboard(value);
      this.copyNote = rowOnly ? `${label} for ${scope}` : label;
      this.copyValue = retained;
      this.copyScope = scope; this.copyContext = this.copyContextToken(); this.copyCue = !local;
      this.copyCueText = local ? "" : rowOnly ? `${scope} · ${rowCue || cue}` : cue;
      this.copyCueRow = rowOnly ? scope : null; this.copyCueSelection = rowOnly ? selected : null;
      copied = true;
      this.clearIssueActionNote();
      // A retry that succeeds retires its own earlier clipboard failure, never
      // an unrelated warning or another operation's failure.
      if (this.copyAlert) { this.copyAlert = false; if (this.noteKind === "error") this.clearAlert(); }
    } catch {
      // A clipboard failure is global, not issue-specific: keep it visible
      // even when the failed copy came from a hovered, unselected row.
      this.copyNote = "Could not copy to the clipboard."; this.copyValue = null;
      this.copyScope = null; this.copyContext = null; this.copyCue = false; this.copyCueText = "";
      this.copyCueRow = null; this.copyCueSelection = null;
      this.copyAlert = true;
      this.alertNote("error", COPY_FAILED, cx);
    }
    cx.notify();
    this.copyNoteTimer = cx.timer.after(2200, cx => {
      if (this.closed || revision !== this.copyNoteRevision) return;
      this.copyNote = ""; this.copyValue = null; this.copyScope = null; this.copyContext = null; this.copyCue = false; this.copyCueText = ""; cx.notify();
      this.copyCueRow = null; this.copyCueSelection = null;
    });
    return copied;
  }
  button(id, title, action, t, options = {}) {
    const { active = false, disabled = false, label = title, help = label, row = false, flushLeft = false, trailing = "", trailingKeycap = "", trailingIcon = "", stateIcon = "", icon = "", iconOnly = false, quiet = false, primary = false, focusLabel = label, iconButtonSize = ICON_TARGET, iconSize = ICON_SIZE, dense = false, accentText = false } = options;
    const focus = this.actionFocus[id];
    const primaryFill = t.solid || t.selected, primaryText = t.solid_foreground || t.foreground;
    const context = ISSUE_ACTIONS.has(id) ? this.issueContext() : null;
    if (iconOnly && focus.is_focused()) this.focusCaption = focusLabel;
    const keepsFocusWrapper = disabled && focus.is_focused();
    const button = Button.new(id).track_focus(focus).tab_index(0).tab_stop(!disabled)
      .accessibility_label(label).tooltip(help).disabled(disabled)
      .when(!disabled, el => el.cursor_pointer())
      .when(row, el => el.h(this.controlRowHeight).min_h(this.controlRowHeight).flex_none().px(8).rounded(ROW_RADIUS))
      .when(row && (!flushLeft || keepsFocusWrapper), el => el.w_full())
      // A flush disclosure keeps its label on the reader gutter while its
      // hover/focus fill breathes symmetrically into the gutter instead of
      // starting hard on the first glyph. It has no w_full: a stretching
      // parent (a v_flex with no items_*) fills it, and the negative right
      // margin then pulls the chevron onto the shared trailing icon edge.
      // Inside the disabled focus wrapper the wrapper takes the margins and
      // the button fills it.
      .when(row && flushLeft && !keepsFocusWrapper, el => el.ml(-8).mr(-TRAILING_ICON_INSET))
      .when(!row && !iconOnly, el => el.px(quiet ? 4 : 9).rounded(6).border_1()
        .border_color(focus.is_focused() ? t.accent : quiet ? "#00000000" : t.border)
        .when(dense, item => item.py(1).min_h(24))
        .when(!dense, item => item.py(6).min_h(32)))
      .when(iconOnly, el => el.size(iconButtonSize).min_w(iconButtonSize).min_h(iconButtonSize).p(0).flex_none().rounded(6)
        .border_1().border_color(focus.is_focused() ? t.accent : "#00000000"))
      .text_color(disabled ? t.dim : accentText ? t.accent : primary ? primaryText : (active ? t.accent : iconOnly ? t.muted : t.foreground))
      .when(primary && !disabled, el => el.bg(primaryFill))
      .when(!primary && active && !row && !disabled, el => el.bg(t.selected))
      .when(!primary && focus.is_focused(), el => el.bg(t.selected))
      .hover(el => el.when(!disabled, item => item.bg(primary ? primaryFill : t.hover)
        .text_color(accentText && !primary ? t.accent : primary ? primaryText : t.foreground)))
      .active(el => el.when(!disabled, item => item.bg(primary ? primaryFill : t.selected)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (disabled) return;
        if (context && (!this.issueContextCurrent(context) || !this.issueActionKey())) {
          this.issueActionUnavailable(cx);
          return;
        }
        this.interact(); action(cx);
      });
    let glyph = icon ? svg(this.iconAsset(icon)).size(iconSize).flex_none() : null;
    if (glyph && options.spin && typeof glyph.spin === "function") glyph = glyph.spin(900);
    const contents = iconOnly ? (glyph || title) : row ? h_flex().w_full().h_full().min_w(0).gap(6).items_center()
      .when(!!glyph, el => el.child(glyph))
      .child(div().min_w(0).flex_1().truncate().when(flushLeft, el => el.font_medium()).child(title))
      .when(!!trailing, el => el.child(div().flex_none().text_color(t.muted).child(trailing)))
      .when(!!trailingKeycap, el => el.child(this.keycap(trailingKeycap, t).when(row && flushLeft, cap => cap.mr(-TRAILING_ICON_INSET))))
      .when(!!trailingIcon, el => el.child(svg(`${ROOT}/icons/${trailingIcon}.svg`).size(ICON_SIZE).flex_none().text_color(t.muted)))
      .when(!!stateIcon, el => el.child(svg(`${ROOT}/icons/${stateIcon}.svg`).size(ICON_SIZE).flex_none().text_color(t.muted)))
      : glyph ? h_flex().min_w(0).gap(6).items_center()
        .child(glyph).child(div().min_w(0).truncate().child(title)) : title;
    button.child(contents);
    // Native Button drops its focus handle while disabled. Keep existing focus
    // through an in-flight action without making the disabled button a tab stop.
    return keepsFocusWrapper ? div().flex().items_stretch().track_focus(focus).tab_stop(false)
      .when(row && flushLeft, el => el.ml(-8).mr(-TRAILING_ICON_INSET)).child(button) : button;
  }
  toggle(id, title, pressed, onChange, t, label, help, disabled = false, options = {}) {
    const { row = false, trailing = "", trailingIcon = "", rowHeight = this.controlRowHeight, quiet = false, bare = false, icon = "", iconOnly = false, focusLabel = label, keepPressedWhenDisabled = false } = options;
    // Only the demo's disabled source controls set this: the pressed one keeps
    // its fill and accent while disabled.
    const keepTint = keepPressedWhenDisabled && iconOnly && !!pressed;
    const focus = this.actionFocus[id];
    const issueAction = ISSUE_ACTIONS.has(id);
    if (iconOnly && focus.is_focused()) this.focusCaption = focusLabel;
    const toggle = Toggle.new(id).track_focus(focus).tab_index(0).tab_stop(!disabled).accessibility_label(label)
      .pressed(!!pressed).disabled(disabled)
      .when(!disabled, el => el.cursor_pointer())
      .when(row, el => el.w_full().h(rowHeight).min_h(rowHeight).flex_none().px(8).rounded(5))
      .when(!row && !iconOnly, el => el.px(quiet ? 4 : 9).py(6).min_h(32).rounded(6).border_1()
        .border_color(focus.is_focused() ? t.accent : quiet ? "#00000000" : t.border))
      .when(iconOnly, el => el.size(ICON_TARGET).min_w(ICON_TARGET).min_h(ICON_TARGET).p(0).rounded(6).border_1()
        .border_color(focus.is_focused() ? t.accent : "#00000000"))
      .text_color(disabled && !keepTint ? t.dim : (bare && !row && pressed && !disabled) ? t.accent
        : (!row && pressed && !quiet ? t.accent : iconOnly ? (pressed && (!disabled || keepTint) ? t.accent : t.muted) : t.foreground))
      .when((!row && pressed && !quiet && !bare) || (iconOnly && pressed && (!disabled || keepTint)) || focus.is_focused(), el => el.bg(t.selected))
      .hover(el => el.when(!disabled, item => item.bg(t.hover).text_color(t.foreground)))
      .on_change((value, cx) => {
        cx.stop_propagation();
        // Stable native IDs can outlive a render. Resolve the reader target
        // now; queued selected-row actions retain their original lease.
        if (issueAction) {
          if (this.closed) return;
          if (!this.issueActionKey() || this.issueContext().surface) { this.issueActionUnavailable(cx); return; }
        } else if (disabled) return;
        this.interact(); onChange(value, cx);
      })
      .child(iconOnly ? svg(`${ROOT}/icons/${icon}.svg`).size(ICON_SIZE).flex_none()
        : row ? h_flex().w_full().h_full().min_w(0).gap(6).items_center()
        .when(!!icon, el => el.child(svg(`${ROOT}/icons/${icon}.svg`).size(ICON_SIZE).flex_none()))
        .child(div().min_w(0).flex_1().truncate().child(title))
        .when(!!trailing, el => el.child(div().flex_none().px(7).py(1).rounded(999).text_size(this.metaTextSize).font_medium()
          .when(pressed && !disabled, pill => pill.bg(t.selected).text_color(t.accent))
          .when(!pressed || disabled, pill => pill.bg(t.surface).border_1().border_color(t.border).text_color(t.muted)).child(trailing)))
        .when(!!trailingIcon, el => el.child(svg(`${ROOT}/icons/${trailingIcon}.svg`).size(ICON_SIZE).flex_none().text_color(t.muted))) : title);
    // hosts through herdr-app 0.1.20 do not forward Toggle tooltips; a supported div owns the help text.
    return div().flex_none().when(row, el => el.w_full().h(rowHeight))
      .when(!disabled, el => el.cursor_pointer())
      .when(!!help, el => el.tooltip(help)).child(toggle);
  }
  readerTextId(key, suffix) {
    return `reader-text-${this.epoch}-${this.model.source || "manual"}-${key || "pending"}-${suffix}`;
  }

  readerHtml(id, value) {
    // Lazy init also covers a surviving copy created before a hot-reloaded
    // build added these fields; its next render must not throw.
    const cache = this.readerTextCache || (this.readerTextCache = new Map());
    const cached = cache.get(id);
    if (cached && cached.value === value) return cached.html;
    const html = readerTextHtml(value);
    cache.set(id, { value, html });
    if (cache.size > 160) cache.delete(cache.keys().next().value);
    return html;
  }

  commentHash(comment) {
    if (!comment || typeof comment !== "object") return fnv1a32("");
    const cache = this.commentHashCache || (this.commentHashCache = new WeakMap());
    let hash = cache.get(comment);
    if (hash === undefined) {
      hash = fnv1a32(`${comment.author ?? ""}\u0000${comment.created ?? ""}\u0000${comment.body ?? ""}`);
      cache.set(comment, hash);
    }
    return hash;
  }

  handleReaderSelectionChange(blockId, scope, selection, context, value, cx) {
    if (this.closed) return;
    const raw = typeof selection?.text === "string" ? selection.text : "";
    // Native selections copy a reader &nbsp; as U+00A0; copied text uses
    // spaces. Line endings normalize so one write is portable; all other
    // whitespace is preserved exactly as selected.
    const text = raw.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
    if (!text.trim()) {
      if (this.readerSelection?.blockId === blockId) {
        // A press inside the open selection menu clears the native highlight
        // before the item activates. Keep that menu's snapshot so the action
        // still runs once; every other path dismisses it explicitly.
        this.readerSelection = null;
        cx?.notify();
      }
      return;
    }
    if (!context || !this.issueContextCurrent(context) || context.surface) return;
    const key = this.issueActionKey();
    if (!key) return;
    // A menu built from an older selection is stale as soon as another text
    // range is selected, even within the same block.
    if (this.readerSelectionMenu) this.closeSelectionMenu(null, false);
    this.readerSelection = {
      blockId,
      scope,
      key,
      text,
      value,
      contextToken: this.readerContextToken(),
      surfaceRevision: this.surfaceRevision || 0,
    };
    cx?.notify();
  }

  // Selectable prose is silent. Its menu is the only copy affordance, so the
  // snapshot must still belong to the painted block, issue, source and surface.
  readerSelectionCurrent(sel) {
    if (!sel || !sel.text || !sel.text.trim()) return false;
    const auxiliary = !!(this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || (this.moreOpen && this.model.config));
    if (auxiliary || this.presentation === "guard" || this.presentation === "card") return false;
    const key = this.issueActionKey();
    return !!key && sel.key === key && sel.contextToken === this.readerContextToken() &&
      sel.surfaceRevision === (this.surfaceRevision || 0) &&
      this.readerBlocks?.get(sel.blockId) === sel.value;
  }

  formatQuoteSelection(text, key) {
    const lines = String(text ?? "").replace(/\r\n?/g, "\n").trim().split("\n");
    return `${lines.map(line => (line.length ? `> ${line}` : ">")).join("\n")}\n(${key})`;
  }

  selectionMenuWidth() { return Math.max(0, Math.min(this.menuWidth(), this.width - 16)); }
  selectionMenuHeight() { return Math.max(0, 2 * this.controlRowHeight + 12); }

  // The host reports window-relative pointer positions and no panel offset.
  // A root handler also carries a root-relative local position, so their
  // difference is the panel origin in window pixels. A move, a press inside
  // the panel and a press outside it all measure it, which is what keeps a
  // cold press, a resize and a zoom change honest without a prior move.
  trackPanelOrigin(event) {
    const p = event?.position, l = event?.local_position;
    if (!p || !l) return false;
    if (![p.x, p.y, l.x, l.y].every(n => typeof n === "number" && Number.isFinite(n))) return false;
    // Stored as measured: window pixels at the zoom the host already applied.
    this.panelOrigin = { x: p.x - l.x, y: p.y - l.y, zoom: this.zoomScale(), width: this.width, height: this.height };
    return true;
  }

  zoomScale() {
    const zoom = Number(settings().zoom);
    return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  }

  // A moved panel or a changed zoom makes the stored origin a guess. It is
  // only a starting point: a same-size move emits neither a layout nor a move
  // event, so a current-looking origin can still be wrong. Every menu open
  // re-measures from the root press instead of trusting this.
  panelOriginCurrent() {
    const o = this.panelOrigin;
    return !!o && o.zoom === this.zoomScale() && o.width === this.width && o.height === this.height;
  }

  // Window coordinates become panel units exactly once: subtract the measured
  // root origin, then divide by the host zoom. The card is clamped inside the
  // panel so Split and short views never lose a row off an edge.
  selectionMenuPlacement(event) {
    const scale = this.zoomScale();
    const originX = Number.isFinite(this.panelOrigin?.x) ? this.panelOrigin.x : 0;
    const originY = Number.isFinite(this.panelOrigin?.y) ? this.panelOrigin.y : 0;
    const width = this.selectionMenuWidth(), height = this.selectionMenuHeight();
    const rawX = typeof event?.position?.x === "number" ? (event.position.x - originX) / scale : this.width - width - 8;
    const rawY = typeof event?.position?.y === "number" ? (event.position.y - originY) / scale : this.height - height - 8;
    const maxX = Math.max(8, this.width - width - 8), maxY = Math.max(8, this.height - height - 8);
    return { x: Math.min(maxX, Math.max(8, Math.round(rawX))), y: Math.min(maxY, Math.max(8, Math.round(rawY))) };
  }

  handleReaderTextRightDown(blockId, event, cx) {
    if (this.closed) return;
    const sel = this.readerSelection;
    // Right-clicking another block or stale text must not open a menu. No
    // character hit test is possible inside one TextView, so a press anywhere
    // in the block that owns the selection is eligible.
    if (!sel || sel.blockId !== blockId || !this.readerSelectionCurrent(sel)) return;
    if (!this.openSelectionMenu(blockId, event, cx)) return;
    // The block reports its own box, never the panel's origin, and a same-size
    // pane move keeps the cached origin looking current. Always leave this
    // press to the root, whose own position and local position measure the
    // panel at the moment the menu opens; the root consumes it.
    this.menuOriginPending = this.readerSelectionMenu;
  }

  // The press that opened the menu reached the root: its local position is the
  // panel origin the block press could not report, so the card lands on the
  // pointer before the frame is painted. A press with no root position still
  // consumes the event, as an opened menu always does.
  confirmMenuOrigin(event, cx) {
    const menu = this.menuOriginPending;
    this.menuOriginPending = null;
    const row = !!menu && menu === this.rowContextMenu;
    if (!menu || (!row && menu !== this.readerSelectionMenu)) return;
    // A menu that lost its issue or block is about to be retired: moving it
    // would be a stale write to a card no frame paints.
    if ((row || this.selectionMenuCurrent(menu)) && this.trackPanelOrigin(event)) {
      const place = row ? this.rowMenuPlacement(event, menu.key, menu.reader) : this.selectionMenuPlacement(event);
      menu.x = place.x; menu.y = place.y;
    }
    cx?.stop_propagation();
    cx?.notify();
  }

  openSelectionMenu(blockId, event, cx) {
    if (this.closed || this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || this.moreOpen) return false;
    const sel = this.readerSelection;
    if (!sel || sel.blockId !== blockId || !this.readerSelectionCurrent(sel)) return false;
    // Only one context card is open at a time.
    this.headerMenuOpen = false;
    this.rowContextMenu = null;
    this.menuOriginPending = null;
    const context = this.issueContext();
    const place = this.selectionMenuPlacement(event);
    this.readerSelectionMenu = {
      blockId, key: sel.key, text: sel.text, value: sel.value,
      context, contextToken: sel.contextToken, surfaceRevision: sel.surfaceRevision,
      x: place.x, y: place.y,
    };
    for (const id of SELECTION_MENU_ITEMS) this.actionFocus[id] ||= cx.focus_handle();
    this.focusSelectionMenuStart();
    cx?.notify();
    return true;
  }

  closeSelectionMenu(cx = null, restore = true, stop = false) {
    if (!this.readerSelectionMenu) return;
    this.readerSelectionMenu = null;
    this.menuOriginPending = null;
    if (restore && cx && this.issueActionKey()) this.readerHandle?.focus();
    if (stop) cx?.stop_propagation();
    cx?.notify();
  }

  // Focus sits on an item of a menu that is about to be dismissed.
  menuItemFocused(ids) {
    return (ids || []).some(id => this.actionFocus[id]?.is_focused() === true);
  }

  // Card and Guard mount neither list nor reader, so a dismissed menu hands
  // focus back to the panel root there. Called only when an item of that menu
  // owned focus, so a resize never pulls focus off another control. A closed
  // panel or a reader that is not painted gets no write at all.
  restoreDismissedMenuFocus() {
    if (this.closed) return;
    if (this.presentation === "guard" || this.presentation === "card") { this.rootFocus.focus(); return; }
    if (this.issueActionKey() && this.readerHandle) { this.readerHandle.focus(); return; }
    this.rootFocus.focus();
  }

  focusSelectionMenuStart() {
    if (!this.readerSelectionMenu) return;
    this.actionFocus[SELECTION_MENU_ITEMS[0]]?.focus();
  }

  moveSelectionMenu(direction, cx) {
    if (!this.readerSelectionMenu) return;
    const current = SELECTION_MENU_ITEMS.findIndex(id => this.actionFocus[id]?.is_focused());
    const index = current < 0 ? (direction > 0 ? 0 : SELECTION_MENU_ITEMS.length - 1)
      : (current + direction + SELECTION_MENU_ITEMS.length) % SELECTION_MENU_ITEMS.length;
    this.actionFocus[SELECTION_MENU_ITEMS[index]]?.focus();
    cx?.stop_propagation(); cx?.notify();
  }

  selectionMenuCurrent(menu) {
    if (!menu || !menu.text || !menu.text.trim()) return false;
    if (this.presentation === "guard" || this.presentation === "card") return false;
    if (this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || (this.moreOpen && this.model.config)) return false;
    const key = this.issueActionKey();
    return !!key && menu.key === key && menu.contextToken === this.readerContextToken() &&
      menu.surfaceRevision === (this.surfaceRevision || 0) &&
      this.issueContextCurrent(menu.context) &&
      this.readerBlocks?.get(menu.blockId) === menu.value;
  }

  runSelectionMenuAction(kind, menu, cx) {
    // A captured item click runs at most once and only for the menu still open.
    if (this.readerSelectionMenu !== menu) return;
    this.readerSelectionMenu = null;
    if (this.closed) return;
    if (!this.selectionMenuCurrent(menu)) {
      this.issueActionUnavailable(cx, "The selection changed. Try again.");
      return;
    }
    const value = kind === "quote" ? this.formatQuoteSelection(menu.text, menu.key) : menu.text;
    this.readerHandle.focus();
    this.interact();
    this.copy(value, cx, kind === "quote" ? "Quote copied" : "Selection copied", value, menu.key);
  }

  renderSelectionMenu(t) {
    const menu = this.readerSelectionMenu;
    if (!menu) return null;
    const card = v_flex().id("jira-selection-menu").w_full().rounded(10).border_1().border_color(t.border)
      .bg(t.popover || t.surface).p(4).gap(2).shadow_md()
      .max_h(Math.max(120, this.height - menu.y - 8)).overflow_y_scrollbar()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
      .child(this.button("selection-copy", "Copy", cx => this.runSelectionMenuAction("copy", menu, cx), t, {
        row: true, icon: "copy", label: "Copy selected text", help: "Copy selected text",
      }))
      .child(this.button("selection-quote", "Copy as quote", cx => this.runSelectionMenuAction("quote", menu, cx), t, {
        row: true, icon: "copy", label: `Copy selected text as a quote from ${menu.key}`, help: "Copy as a quote with the issue key",
      }));
    return div().id("jira-selection-menu-backdrop").absolute().inset_0()
      .on_mouse_down("left", (_e, cx) => this.closeSelectionMenu(cx, true, true))
      // Let a right press continue, so it opens the menu of what is below.
      .on_mouse_down("right", (_e, cx) => this.closeSelectionMenu(cx))
      .child(div().id("jira-selection-menu-position").absolute().left(menu.x).top(menu.y)
        .w(this.selectionMenuWidth()).child(card));
  }

  readerTextView(id, value, t, options = {}) {
    // The selection menu validates that this exact block is still painted with
    // this value before it writes.
    if (this.readerBlocks) this.readerBlocks.set(id, value);
    // TextView's host focus handle is created with tab_stop=false, so Tab
    // continues through panel controls instead of stopping on every block.
    const selectionContext = this.issueContext();
    const selectionScope = options.scope || "body";
    const textView = TextView.html(id, this.readerHtml(id, value)).selectable(true).scrollable(false)
      .w_full().min_w(0)
      .text_size(options.size ?? this.bodyTextSize)
      // Long prose gets a little more air than the host's default leading; a
      // dense Split strip keeps the same readable step in less height.
      .line_height(options.lineHeight ?? (this.denseSplit ? 1.5 : 1.6))
      .text_color(options.color ?? t.foreground)
      .when(options.semibold, el => el.font_semibold());
    if (typeof textView.on_selection_change === "function") {
      textView.on_selection_change((selection, cx) =>
        this.handleReaderSelectionChange(id, selectionScope, selection, selectionContext, value, cx));
    }
    return div().id(`reader-text-wrap-${id}`).w_full().min_w(0).cursor_text()
      // The host delivers a right press to this wrapper, not the TextView
      // (`on_mouse_down` is unwired on TextView). The wrapper is the whole
      // selectable block, which is the finest hit test the host exposes.
      .on_mouse_down("right", (e, cx) => this.handleReaderTextRightDown(id, e, cx))
      .on_mouse_down("left", (_e, cx) => this.beginReaderTextFocus(cx, selectionScope, id))
      .child(textView);
  }
  // Presentation and the sizes derived from a region width are unit-relative.
  // Split can pass its reader width here before measuring freshness or insets.
  get presentation() { return presentationMode(this.width, this.height, settings().ui_font_size); }
  // Split keeps a fixed rail and centres a capped reading measure. Both
  // widths are unit-relative; invalid geometry degrades to zero, not a throw.
  get railWidth() { return splitRailWidth(this.width); }
  // A collapsed rail with a selected reader leaves the full width, capped at
  // the reading measure. With no selection the rail still paints.
  get railVisible() { return this.presentation === "split" && (this.issuesExpanded || !this.model.current?.selected); }
  get readerWidth() {
    if (this.presentation !== "split") return this.width;
    const available = this.railVisible ? this.width - this.railWidth : this.width;
    return Math.max(0, Math.min(available, readerMaxWidth(settings().ui_font_size)));
  }
  // Rows live in the rail in Split and in the panel in Stack/Card. Measure
  // them against that region, not the whole panel.
  get rowRegionWidth() { return this.presentation === "split" ? this.railWidth : this.width; }
  get readerRegionWidth() { return this.presentation === "split" ? this.readerWidth : this.width; }
  // Short Split chrome starts at 40u. Only the scrolling reader keeps its body;
  // the header-field grid and the list budget shrink first.
  get compactChrome() { return this.presentation === "split" && this.height <= 40 * settings().ui_font_size; }
  // A top/bottom strip under 26u is the board's dense reader: one 28px footer,
  // 24px rail footer, heavier gaps and no separate centred Issues row. The
  // extra height is what lets a second body line fit beside complete rows.
  // Non-dense Split only: the rail row and the reader title share geometry.
  // Stack and dense Split keep their own.
  get splitTitleAligned() { return this.presentation === "split" && !this.denseSplit; }
  // Top padding of the rail chrome block (Stack's top block too, where
  // compactChrome is always false, so it stays 8). The Split reader title
  // reuses it.
  get railChromeTop() { return this.compactChrome ? 4 : 8; }
  get denseSplit() { return this.presentation === "split" && this.height < 26 * settings().ui_font_size; }
  get footerHeight() { return this.denseSplit ? 28 : this.chromeHeight; }
  // Split shows six rows (two when short); Stack keeps four.
  get listRowBudget() { return this.compactChrome ? 2 : this.presentation === "split" ? 6 : MAX_LIST_ROWS; }
  // A bare block is a sheet panel: the stock Files/Changes header, list rows and
  // footer all start on a 14px gutter. Attached blocks keep that gutter at every
  // width so the Peek column lines up with the host's own panels.
  contentInsetFor(width) { return this.isBareSurface() ? 14 : width < 340 ? 12 : 16; }
  get contentInset() { return this.contentInsetFor(this.width); }
  // Card keeps the board's 16px gutter even at its minimum 300px box, so the
  // reading and action measure is the card width minus 32px. Guard stays
  // tighter because it has no reading measure.
  get cardInset() { return 16; }
  get surfaceInset() { return this.presentation === "card" ? this.cardInset : this.contentInset; }
  get secondaryTextSize() { return Math.max(11, settings().ui_font_size - 1); }
  // The stock Files/Changes sheet sets its bare title at 12.5px, one half step
  // below the default 13px UI size. Preserve that offset at larger sizes.
  get bareHeaderTextSize() { return Math.max(11.5, settings().ui_font_size - 0.5); }
  // The type ramp is unit-relative. The promoted summary keeps one clear step
  // above body prose in Stack, Split and Card; body prose is one pixel above
  // the host unit so the reader stays comfortable at long lengths.
  get readerTitleSize() {
    const unit = settings().ui_font_size;
    if (this.presentation === "stack" && this.issuesExpanded && this.height < 36 * unit) return unit + 4;
    // A dense Split strip drops one step (20 at u=13) so the title, two body
    // lines and the first bullet can share 300 pixels without shrinking body
    // prose. It stays one clear step above the 14px body.
    if (this.denseSplit) return unit + 7;
    return unit + (this.presentation === "split" ? 9 : this.presentation === "card" ? 5 : 7);
  }
  get bodyTextSize() { return settings().ui_font_size + 1; }
  // Freshness, status labels and card metadata sit below body prose, never
  // below the legible 11px floor.
  get metaTextSize() { return Math.max(11, settings().ui_font_size - 2); }
  // The header stamp shares its row with the 24px Refresh target and a 4px
  // gap. Decide from the configured stamp, not transient progress text, so
  // loading/refreshing never moves the title.
  compactFreshnessFor(width) {
    const available = width - this.contentInsetFor(width) * 2 - 28;
    return available < this.metaTextSize * FRESHNESS_FULL_EM;
  }
  get compactFreshness() { return this.compactFreshnessFor(this.width); }
  get monoFont() { return settings().font_family || "Geist Mono"; }
  get controlRowHeight() { return Math.max(32, Math.ceil((settings().ui_font_size * 1.5 + 8) / 4) * 4); }
  get headerHeight() { return this.presentation === "guard" || this.isBareSurface() ? 32 : this.chromeHeight; }
  get chromeHeight() { return Math.max(40, Math.ceil((settings().ui_font_size * 1.5 + 14) / 4) * 4); }
  get filterHeight() { return Math.max(36, this.controlRowHeight); }
  get resultHeaderHeight() { return Math.max(32, Math.ceil((this.secondaryTextSize * 1.4 + 6) / 4) * 4); }
  // Short Split rows are a quieter index: a 24px identity at u=13 with tighter
  // insets. Stack, Card and Guard keep the shared 32px identity.
  get issueIdentityHeight() {
    return this.compactChrome ? Math.ceil((settings().ui_font_size * 1.5 + 4) / 4) * 4 : this.resultHeaderHeight;
  }
  // A full row carries key/status, summary and the assignee · updated line.
  // Its 32px identity already supplies the top breathing room, so the three
  // lines plus the closing hairline stay on the approved 64px grid. Short
  // Split keeps two lines and its 48px compact row; the meta line is omitted
  // there rather than stealing the second visible result.
  get issueRowHeight() {
    const identity = this.issueIdentityHeight;
    const summary = Math.ceil(settings().ui_font_size * 1.3);
    if (this.compactChrome) return Math.ceil((identity + summary + 2 + 2 + 1) / 4) * 4;
    const meta = Math.ceil(this.metaTextSize * 1.25);
    return Math.ceil((identity + summary + meta + 1) / 4) * 4;
  }

  resultRow(element, t, regionWidth = this.rowRegionWidth) {
    // Spare fractional height must stay below the content in both row types.
    // The identity line centres its own text, which is the full row's top
    // inset; only compact two-line rows need explicit padding. A bare sheet
    // drops the extra pixel so the key sits on the stock 14px panel gutter.
    const inset = this.contentInsetFor(regionWidth), bare = this.isBareSurface();
    return element.relative().v_flex().items_start().justify_start().w_full().h(this.issueRowHeight).min_w(0).overflow_x_hidden()
      .px(bare ? inset : inset - 1).pt(this.compactChrome ? 2 : 0).pb(this.compactChrome ? 2 : 0)
      .gap(0).border_b(1).border_color(t.border);
  }

  resultSummary(key, row, available, t) {
    return div().id(`issue-summary-${key}`).w_full().min_w(0).truncate().line_height(1.2)
      .when(available, el => el.cursor_pointer())
      .text_color(available && row?.summary ? t.foreground : t.muted)
      .when(available && !!row?.summary, el => el.font_medium().tooltip(row.summary.slice(0, 512)))
      .child(!available ? "No longer matches" : row?.summary || this.rowPlaceholder(key));
  }

  // Row metadata uses the issue fields the reader already loaded: assignee and
  // the update stamp. It stays absent rather than inventing a placeholder when
  // details or either value are unavailable.
  rowMeta(key) {
    const issue = this.model.details.get(key);
    const metadata = Array.isArray(issue?.metadata) ? issue.metadata : [];
    const pick = id => {
      const field = metadata.find(item => item?.id === id);
      if (!field || field.value === null || field.value === undefined || typeof field.value === "object") return "";
      return displayDate(String(field.value)).replace(/\s+/g, " ").trim();
    };
    return [pick("assignee"), pick("updated")].filter(Boolean).join(" · ");
  }

  rowMetaLine(key, t) {
    const meta = this.rowMeta(key);
    if (!meta) return null;
    // Two quiet pixels separate the assignee/update line from the summary
    // without leaving the 64px row: both lines use the tighter leading.
    return div().id(`issue-meta-${key}`).w_full().min_w(0).truncate().line_height(1.2).pt(2)
      .text_size(this.metaTextSize).text_color(t.muted).tooltip(meta).child(meta);
  }

  // Jira statuses arrive in title case. A status reads as a sentence, not a
  // heading, so keep the first word capitalised and soften the rest; all-caps
  // acronyms such as QA stay intact.
  statusText(value) {
    const text = String(value ?? "").trim().replace(/\s+/g, " ");
    if (!text) return "";
    return text.charAt(0).toUpperCase() +
      text.slice(1).replace(/\s([A-Z][a-z]+)/g, (_, word) => ` ${word.toLowerCase()}`);
  }

  // Done-group statuses draw a hollow ring so they differ from the filled
  // blue In progress dot; the colour and the 7px size do not change.
  statusDot(status, t) {
    const color = statusColor(status, t);
    const dot = div().size(7).min_w(7).min_h(7).flex_none().rounded(3.5);
    return statusIsDone(status) ? dot.border_2().border_color(color) : dot.bg(color);
  }

  // Card, Guard and the reader identity use a chip. Lists use the unboxed label.
  // The dot keeps the hollow Done ring and the label uses a 16% role tint,
  // so contrast follows the theme's own foreground/background pair. The outer
  // row may stretch; the chip itself hugs its text and truncates. The rail
  // asks for its 12px index step; other surfaces keep the meta step.
  statusLabel(status, t, { placeholder = "", size = this.metaTextSize, quiet = false } = {}) {
    const normalized = this.statusText(status), text = normalized || placeholder;
    if (!normalized) {
      return h_flex().min_w(0).items_center()
        .when(!!text, el => el.child(div().min_w(0).truncate().text_size(size).text_color(t.muted).child(text)));
    }
    if (quiet) return h_flex().min_w(0).gap(5).items_center()
      .child(this.statusDot(status, t))
      .child(div().min_w(0).truncate().text_size(size).text_color(t.muted).child(text));
    const chip = h_flex().id("jira-status-chip").relative().min_w(0).gap(5).items_center().px(7).py(1).rounded(999)
      .child(div().absolute().inset_0().rounded(999).bg(statusColor(status, t)).opacity(0.16))
      .child(this.statusDot(status, t))
      .child(div().min_w(0).truncate().text_size(size).line_height(1.35).text_color(t.foreground).child(text));
    return h_flex().min_w(0).items_center().child(chip);
  }

  freshnessLabel(issue, compact = false) {
    const at = issue?.fetchedAt || issue?.loadedAt;
    if (!Number.isFinite(at)) return "Freshness unavailable";
    const timestamp = new Date(at).toISOString();
    const time = `${timestamp.slice(11, 16)} UTC`;
    const stamp = `${displayDate(timestamp)} · ${time}`;
    return compact ? stamp : `Fetched ${stamp}`;
  }
  // `failure` tints only the title; the footer and detail keep their tones.
  message(title, detail, t, failure = false) {
    return v_flex().px(this.contentInset).py(16).gap(8)
      .child(div().font_semibold().when(failure, el => el.text_color(t.blocked ?? t.muted)).child(title))
      .when(!!detail, el => el.child(div().text_color(t.muted).line_height(1.5).child(detail)));
  }

  optionDivider(t) { return div().h(1).flex_none().my(4).mx(8).bg(t.border); }

  // Plain and Button keycaps share one height: line_height(1.5) gives
  // 22 / 26.5 / 32.5 px at fonts 13 / 16 / 20. A container with less room
  // passes tight to keep the older line_height(1) box of 16 / 19 / 23 px.
  keycap(key, t, tight = false) {
    return div().flex_none().px(5).py(1).min_w(20).rounded(4).border_1().border_color(t.border).line_height(tight ? 1 : 1.5)
      .bg(t.raised || t.chrome).shadow_2xs().font_medium().text_color(t.muted).font_family(this.monoFont).text_size(this.secondaryTextSize).child(key);
  }

  herdrBindings() {
    try {
      if (typeof herdr.keys !== "function") return [];
      const seen = new Set();
      return herdr.keys()
        .filter(binding => binding && String(binding.section) === "mod:jira-peek" &&
          typeof binding.keys === "string" && String(binding.action).startsWith("jira-peek."))
        .filter(binding => {
          const id = `${binding.action}\u0000${binding.keys}`;
          if (seen.has(id)) return false;
          seen.add(id); return true;
        })
        .map(binding => {
          const command = binding.action.slice("jira-peek.".length);
          return { keys: binding.keys, label: Object.hasOwn(BINDING_LABELS, command) ? BINDING_LABELS[command] : command.replace(/-/g, " ") };
        })
        .sort((a, b) => a.label.localeCompare(b.label) || a.keys.localeCompare(b.keys));
    } catch { return []; }
  }

  renderHerdrBindings(t) {
    const bindings = this.herdrBindings();
    if (!bindings.length) return null;
    return v_flex().id("jira-herdr-bindings").min_w(0).pt(8).gap(6).border_t(1).border_color(t.border)
      .child(div().text_size(this.secondaryTextSize).text_color(t.muted).child("Your bindings"))
      .children(bindings.map(({ keys: chord, label }) => h_flex().min_w(0).gap(8).items_start().role("group")
        .accessibility_label(`${label}: ${chord}`)
        .child(div().flex_1().min_w(0).child(label)).child(this.keycap(chord, t))));
  }

  renderShortcuts(t, more = false) {
    // One row per chord across both sections. Core keeps the daily reading and
    // copy loop; More shortcuts holds modified, paging and disclosure keys.
    const rows = more ? [
      ["⌘/Ctrl+Enter", "Open in Jira", "Command or Control plus Enter opens in Jira"],
      ["⇧F10", "Issue actions", "Shift plus F10 opens the issue menu"],
      ["L", "Linked issues", "L opens linked issues"],
      ["R", "Refresh", "R refreshes the issue"],
      ["F / N", "Follow / next unread", "F toggles Follow. N reads the next unread issue"],
      ["C / D", "Comments / details", "C opens comments. D opens details"],
      ["⌘F", "Focus the filter (macOS)", "Command F on macOS focuses the filter"],
      ["Tab / ⇧Tab", "Next / previous control", "Tab and Shift plus Tab move between controls"],
      ["O / ?", "Options / keys", "O opens Options. Question mark opens the key guide"],
      ["PgUp / PgDn", "Page the issue list", "Page Up and Page Down page the issue list"],
      ["Home / End", "First / last result", "Home and End reach the first or last result"],
      ["Drag / ⌘/Ctrl+C", "Select / copy text", "Drag to select. Command or Control plus C copies"],
    ] : [
      ["/", "Find an issue", "slash"], ["↑ ↓", "Choose an issue", "Up and Down arrows"],
      ["Enter", "Read in Peek", "Enter"],
      ...(this.focusableHost ? [["Host pane chord", "Enter Peek", "the host's pane navigation chord. On macOS it is Command Option Right", true]] : []),
      ["I", "Issues list / reader", "I swaps the list and reader"],
      ["P / K", "Pin / return", "P pins or unpins. K returns to the pin"],
      ["Y / ⇧Y", "Copy key / link", "Y copies the issue key. Shift plus Y copies the link"],
      ["B", "Copy branch name", "B copies a git branch name made from the key and summary"],
      ["M", "Copy as Markdown", "M copies the issue as Markdown"],
      ["Esc", "Back / leave", "Escape"],
    ];
    const custom = more ? this.renderHerdrBindings(t) : null;
    return v_flex().id(more ? "jira-more-shortcuts" : "jira-shortcuts").min_w(0).gap(8)
      .children(rows.map(([key, label, spoken, plain]) => h_flex().min_w(0).gap(8).items_center().role("group")
        .accessibility_label(`${label}: ${spoken || key}`)
        .child(div().flex_1().min_w(0).child(label))
        // A keycap row is padding 1 plus a 1px border per side; plain text matches it.
        .child(plain ? div().flex_none().py(2).line_height(1.5).text_size(this.secondaryTextSize).text_color(t.muted).child(key) : this.keycap(key, t))))
      .when(!!custom, el => el.child(custom));
  }

  helpSectionId(title) { return `help-section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`; }

  helpSections(topic = this.helpTopic) {
    const issueHelp = [
      ["Keyboard", "/ finds, ↑↓ previews, Enter reads, Escape steps back."],
      ["More shortcuts", "Letter shortcuts work while reading, not typing. Your bindings appear below."],
      ["Issues", "Filter, preview with ↑↓, read with Enter. A key or URL looks it up and PgUp/PgDn page results."],
      ["Open in Jira", "Cmd/Ctrl+Enter opens the issue. On Card, Enter does too."],
      ["Following / Paused", "New terminals start Paused. F toggles Follow and N reads the next unread."],
      ["Keyboard browsing", this.focusableHost ? "Host pane navigation (⌘⌥→ on macOS) enters Peek. I swaps list and reader."
        : "This older host has no keyboard entry. Click Issues first."],
      ["Window sizes", "Split keeps the Issues rail (Escape collapses it). Card shows one issue. Guard needs a larger panel."],
      ["Workspace sources", "Header tabs switch Terminal, My work and Search. Search submits on Enter."],
    ];
    const optionHelp = [
      ["Copy as Markdown", "Copies loaded data (Hidden fields excluded, 262,144 characters max). Do not paste it into a shell."],
      ["Pin and return", "P pins the viewed issue. One pin per terminal, and K reads it again."],
      ["Keep this terminal", "Keep reading keys from one terminal across panes. This is separate from pinning an issue."],
      ["Scan screen", "Find issue keys in the visible terminal text now."],
      ["Read history", "Find keys in up to 200 recent terminal lines."],
      ["Clear list", "Forgets this terminal's issues, filter and pin. Scan screen or Read history restores them."],
      ["Auto-refresh issue", "Refreshes the selected issue every minute. Idle panels pause after five minutes."],
      ["Fields", "Choose what the reader shows. Reorder, rename or hide fields."],
      ["Connection", "Set up or switch Jira, or clear saved issue data."],
    ];
    return ({
      peek: [...issueHelp, ...optionHelp],
      options: [...issueHelp.slice(0, 2), ...optionHelp, ...issueHelp.slice(2)],
      fields: [
        ["Place fields", "Header sits at the top, Body in the main reader, Details in its own section, and Hidden leaves the field out."],
        ["Preview and order", "The preview follows your draft. Move fields with ↑ ↓ to reorder them within a placement."],
        ["Choose and label", "Add a standard or customfield_ ID, then rename or remove it."],
        ["Apply or cancel", "Apply saves this layout. Back or Escape discards edits."],
        ["Ask your agent", "Copy config path shares the JSON file. Edits reload automatically."],
      ],
      connection: [
        ["Choose a connection", "Set up Jira saves locally. Choose existing folder loads a config.sh."],
        ["Reconnect", "Reloads the selected configuration."],
        ["Clear cache", "Removes saved issue data. Credentials and configuration stay."],
        ["Find issues", "Keys must be in an allowed project, in terminal text or entered directly."]
      ],
      setup: [
        ["Connection details", "Enter site, email, API token and project keys. A scoped token adds a Cloud ID."],
        ["Test & save", "Verifies the account, then saves the connection privately."],
        ["Cancel", "Discards this form. Help keeps your entries."]
      ]
    })[topic] || [];
  }

  renderHelp(root, t) {
    const groups = this.helpSections();
    const nested = !!(this.setup || this.fieldEditor || this.connectionSettings);
    const title = ({ fields: "Fields help", connection: "Connection help", setup: "Setup help" })[this.helpTopic];
    const backTitle = this.setup ? "Back to setup" : this.fieldEditor ? "Back to Fields" : this.connectionSettings ? "Back to Connection"
      : "Back to Issues";
    const content = v_flex().id(`jira-peek-help-content-${this.helpTopic}`).flex_1().min_h(0).min_w(0).overflow_y_scrollbar().px(this.contentInset - 9).py(8)
      .track_focus(this.helpHandle).tab_index(0).role("pane").accessibility_label("Help topics")
      .border_1().border_color(this.helpHandle.is_focused() ? t.accent : "#00000000");
    const groupLabels = { Issues: "Reading", "Copy as Markdown": "Issue actions",
      "Keep this terminal": "Terminal", "Auto-refresh issue": "Settings" };
    let grouped = false;
    for (const [title, description] of groups) {
      const expanded = this.helpExpanded === title;
      const tokenGuide = (this.helpTopic === "setup" && title === "Connection details") ||
        (this.helpTopic === "connection" && title === "Choose a connection");
      if (!nested && groupLabels[title]) {
        const group = groupLabels[title];
        if (grouped) content.child(div().id(`jira-help-group-divider-${group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`)
          .h(1).flex_none().mx(8).mt(12).bg(t.border));
        content.child(div().px(8).pt(grouped ? 8 : 16).pb(4)
          .text_size(this.secondaryTextSize).font_semibold().text_color(t.muted).child(group));
        grouped = true;
      }
      content.child(v_flex().id(`${this.helpSectionId(title)}-group`).flex_none().min_w(0)
        .child(this.toggle(this.helpSectionId(title), title, expanded, (open, cx) => {
          this.helpExpanded = open ? title : null; cx.notify();
        }, t, `${expanded ? "Hide" : "Show"} ${title} help`,
        `${expanded ? "Collapse" : "Expand"} help`, false,
        { row: true, icon: expanded ? "chevron-down" : "chevron-right" }))
        .when(expanded, el => el.child(v_flex().id(`${this.helpSectionId(title)}-body`).min_w(0).pl(30).pr(8).pt(8).pb(12).gap(8)
          .child(title === "Keyboard" || title === "More shortcuts" ? this.renderShortcuts(t, title === "More shortcuts") : div().text_color(t.muted).line_height(1.5).child(description))
          .when(tokenGuide, body => body.child(this.button("help-token-link", "API token guide ↗",
            cx => cx.open_url("https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/"), t,
            { help: "API token guide" })))))
        .when(expanded, el => el.child(this.optionDivider(t))));
    }
    return root.child(v_flex().id("jira-peek-help").flex_1().min_h(0).min_w(0)
      .when(nested, el => el.child(h_flex().flex_none().px(10).py(6).gap(8).items_center().border_b(1).border_color(t.border)
        .child(this.button("help-back", backTitle, cx => this.closeHelp(cx), t, { label: `${backTitle}; close help` }))
        .child(div().font_semibold().child(title))))
      .child(content));
  }

  optionGroupLabel(id, title, t, first = false) {
    return div().id(`jira-options-group-${id}`).w_full().min_w(0).flex_none().px(8)
      .pt(first ? 4 : 12).pb(2).text_size(this.metaTextSize).font_semibold().text_color(t.muted).child(title);
  }

  renderOptions(root, t, sourceLabel, selected, link, availability) {
    const actionable = this.issueActionKey();
    const copyIssueReason = !actionable
      ? selected ? "Select a result in the current filter" : "Select an issue first"
      : !link ? "The Jira link is unavailable" : "Load the issue details first";
    return root.child(v_flex().id("jira-peek-options").flex_1().min_h(0).overflow_y_scrollbar().px(this.contentInset - 8).py(8)
      .when(!!(this.fieldFileError || this.preferenceError), el => el.child(div().py(6).text_color(t.blocked).child(this.fieldFileError || this.preferenceError)))
      .child(this.optionGroupLabel("actions", "Issue actions", t, true))
      .child(this.button("copy-issue", "Copy as Markdown", cx => this.runOption(c => this.copyIssueMarkdown(c), cx), t,
        { row: true, disabled: !availability["copy-issue"],
          label: availability["copy-issue"] ? "Copy as Markdown" : `Copy as Markdown; ${copyIssueReason}`,
          help: availability["copy-issue"] ? "Copy as Markdown" : `${copyIssueReason}, then copy as Markdown` }))
      .child(this.optionGroupLabel("terminal", "Terminal", t))
      .when(!!this.model.mode, el => el.child(div().px(8).text_color(t.muted).child("Terminal only")))
      .child(this.toggle("pin", "Keep this terminal", this.model.pinned, (pinned, cx) => {
        if (!this.model.source) return;
        this.model.pinned = pinned; this.adoptSource(cx); cx.notify();
      }, t, "Keep reading issue keys from this terminal", `Keep terminal: ${sourceLabel}`, !availability.pin, { row: true, trailing: this.model.pinned ? "On" : "Off" }))
      .child(this.button("scan", "Scan screen", cx => this.runOption(c => this.scan(c, { bypass: true }), cx), t, {
        row: true, disabled: !availability.scan, label: "Scan current terminal screen for issue keys",
        help: "Find keys on screen",
      }))
      .child(this.button("history", this.historyRead ? "Reading history…" : "Read history", cx => this.runOption(c => this.history(c), cx), t, {
        row: true, disabled: !availability.history, label: "Read available terminal history",
        help: "Find keys in history (up to 200 lines)",
      }))
      .child(this.button("clear-list", "Clear list", cx => this.clearList(cx), t, {
        row: true, disabled: !availability["clear-list"], label: "Clear list for this terminal",
        help: "Clear this terminal’s list, filter and pin",
      }))
      .child(this.optionGroupLabel("settings", "Settings", t))
      .child(this.toggle("live-refresh", "Auto-refresh issue", this.live, (_value, cx) => this.toggleLive(cx), t,
        this.autoRefreshPreference && this.idlePaused ? "Resume auto-refresh in this panel" : "Automatically refresh selected issue",
        this.autoRefreshPreference && this.idlePaused ? "Resume auto-refresh here" : this.live ? "Turn off auto-refresh for all panels" : "Refresh issue every minute",
        !availability["live-refresh"], { row: true, trailing: this.live ? "On" : this.autoRefreshPreference && this.idlePaused ? "Paused" : "Off" }))
      .child(this.button("fields", "Fields", cx => this.openFields(cx), t, {
        row: true, disabled: !availability.fields, trailingIcon: "chevron-right", label: "Configure field placement and visibility",
        help: "Arrange reader fields",
      }))
      .child(this.button("connection", "Connection", cx => this.openConnection(cx), t, {
        row: true, disabled: !availability.connection, trailingIcon: "chevron-right", label: "Jira connection settings",
        help: "Manage Jira connection",
      }))
      .child(this.optionDivider(t))
      .child(this.button("help", "Help", cx => this.openHelp(cx), t, {
        row: true, icon: "help", trailing: "?", help: "Help (?)",
      }))
      .when(!!this.installedVersion, el => el.child(this.optionDivider(t))
        .child(h_flex().id("jira-peek-version").w_full().min_w(0).flex_none().px(8).gap(8).items_center()
          .text_size(this.metaTextSize).text_color(t.muted)
          .child(div().min_w(0).flex_1().truncate().child(`Jira Peek ${this.installedVersion}`))
          .child(this.button("whats-new", "What’s new ↗", cx => this.openReleaseNotes(cx), t, {
            quiet: true, dense: true, disabled: !this.releaseNotesAvailable(),
            label: `What’s new in Jira Peek ${this.installedVersion}; opens the release notes in your browser`,
            help: "Open the release notes in your browser",
          }).flex_none().text_size(this.metaTextSize).when(!this.demo, link => link.text_color(t.muted)))))
      .when(!!this.installedVersion && this.updateAvailable(), el => el
        .child(div().id("jira-peek-update").w_full().min_w(0).flex_none().px(8).truncate()
          .text_size(this.metaTextSize).text_color(t.muted).child(`Update available: ${this.latestVersion}`))));
  }

  syncDisclosures() {
    const disclosureIdentity = `${this.workspaceSource || "terminal"}:${this.epoch}:${this.model.config?.context || ""}:${this.model.source || "none"}:${this.model.current?.selected || "none"}`;
    if (this.disclosureIdentity !== disclosureIdentity) {
      this.disclosureIdentity = disclosureIdentity; this.commentsOpen = false; this.detailsOpen = false; this.linkedOpen = true; this.linkedAll = false; this.linkedSlots = [];
      this.clearReaderSelection();
    }
  }

  renderHeader(t) {
    const nested = !!(this.setup || this.connectionSettings || this.fieldEditor);
    const secondary = !nested && !!(this.helpTopic || (this.moreOpen && this.model.config));
    const guard = this.presentation === "guard";
    const card = this.presentation === "card";
    // Guard is not a navigation surface: sources and Help join More behind the
    // resize threshold, leaving the board's title + × header. Card is one
    // issue; its board header keeps title, More and ×, not source navigation.
    const sources = !!this.model.config && !this.linkPreview && !guard && !card && !nested && !secondary;
    const bare = this.isBareSurface();
    const header = h_flex().id("jira-peek-title").w_full().min_w(0).h(this.headerHeight).flex_none().px(this.surfaceInset).gap(8)
      .items_center()
      .when(!bare, el => el.bg(t.chrome).border_b(1).border_color(t.border));
    if (secondary) {
      const back = "←";
      header.child(this.button(this.helpTopic ? "help-back" : "options-back", back,
        cx => this.helpTopic ? this.closeHelp(cx) : this.closeOptions(cx), t,
        { iconOnly: true, label: this.model.config ? "Back to Issues" : "Back to Jira Peek", help: `${this.model.config ? "Back to Issues" : "Back to Jira Peek"} (Esc)` }))
        .child(div().min_w(0).flex_1().font_semibold().child(this.helpTopic ? "Help" : "Options"));
      if (this.helpTopic) return header.when(!!this.model.config, el => el.child(this.button("more", "Options", cx => this.openOptions(cx), t,
        { icon: "more", iconOnly: true, focusLabel: "Options · O", help: "Options (O)" }).mr(-TRAILING_ICON_INSET)));
      return header;
    }
    if (!this.helpTopic && this.setup) {
      const form = this.setup;
      const backLabel = form.parent === "connection" ? "Cancel setup; return to Connection"
        : this.model.config ? "Cancel setup; return to Jira Peek" : "Cancel setup; return to Connect Jira";
      header.child(this.button("setup-back", "←", cx => this.cancelSetup(cx), t,
        { iconOnly: true, label: backLabel, help: `${backLabel} (Esc)`, disabled: form.busy }))
        .child(div().min_w(0).flex_1().truncate().font_semibold().child("Set up Jira"))
        .child(this.button("setup-save", form.busy ? "Testing…" : "Test & save", cx => this.saveSetup(cx), t,
          { primary: true, dense: bare, disabled: form.busy || form.loading || !form.revision,
            label: "Test and save the Jira connection" }));
      if (!form.loading && !form.revision) header.child(this.button("setup-retry", "Retry", cx => this.openSetup(cx), t,
        { dense: bare, disabled: form.busy, label: "Retry loading connection settings" }));
      return header.child(this.button("help", "Help", cx => this.openHelp(cx), t,
        { icon: "help", iconOnly: true, help: "Help (?)", disabled: form.busy }).mr(-TRAILING_ICON_INSET));
    }
    if (!this.helpTopic && !this.setup && (this.fieldEditor || this.connectionSettings)) {
      const fields = this.fieldEditor;
      const backLabel = fields ? "Back to Options; discard field changes"
        : this.connectionParent === "options" && this.model.config ? "Back to Options" : "Back to Connect Jira";
      header.child(this.button(fields ? "fields-back" : "settings-back", "←",
        cx => fields ? this.closeFields(cx) : this.closeSettings(cx), t,
        { iconOnly: true, label: backLabel, help: `${backLabel} (Esc)`, disabled: !!fields?.busy }))
        .child(div().min_w(0).flex_1().font_semibold().child(fields ? "Fields" : "Connection"));
      if (fields) header.child(this.button("fields-apply", fields.busy ? "Saving…" : "Apply", cx => this.applyFields(cx), t, {
        primary: true, dense: bare, disabled: fields.busy || !!this.fieldFileError || fields.fileText !== this.fieldFileText || fields.context !== this.model.config?.context,
        label: "Apply field layout" }));
      return header.child(this.button("help", "Help", cx => this.openHelp(cx), t,
        { icon: "help", iconOnly: true, help: "Help (?)", disabled: !!fields?.busy }).mr(-TRAILING_ICON_INSET));
    }
    // Only the panel title hides in a short Stack; sources, menu and × stay.
    // The freed space carries the selected key so the panel keeps its identity.
    const panelTitle = this.presentation !== "stack" || stackTitleVisible(this.height, settings().ui_font_size);
    const headerKey = this.presentation === "stack" && !panelTitle ? this.model.current?.selected : null;
    header.child(h_flex().min_w(0).flex_1().gap(8).items_center()
      .when(panelTitle, el => el.child(div().id("jira-panel-title").min_w(0).truncate()
        .when(bare, title => title.font_medium().text_size(this.bareHeaderTextSize))
        .when(!bare, title => title.font_semibold())
        .child(this.linkPreview ? "Issue preview" : "Jira Peek")))
      .when(!panelTitle && !!headerKey, el => el.child(div().id("jira-panel-key").min_w(0).truncate()
        .font_family(this.monoFont).text_size(bare ? this.bareHeaderTextSize : this.metaTextSize).text_color(t.muted).child(headerKey))))
      .when(sources, el => el.child(this.renderWorkspaceSources(t))
        .child(div().flex_none().w(1).h(16).bg(t.border)))
      .child(h_flex().flex_none().gap(0).mr(-TRAILING_ICON_INSET).items_center()
        .when(!guard && !this.linkPreview, el => el.child(this.button("more", this.headerMenuOpen ? "More actions, open" : "More actions",
          cx => this.toggleHeaderMenu(cx), t, {
            icon: "more", iconOnly: true, active: this.headerMenuOpen,
            focusLabel: "More actions", help: "More actions",
            disabled: nested || !this.model.config,
          })))
        .when(!guard && (nested || !this.model.config), el => el.child(this.button("help", "Help", cx => this.openHelp(cx), t, {
          icon: "help", iconOnly: true,
          focusLabel: "Help · ?",
          label: this.helpTopic ? "Close Jira Peek help" : "Open Jira Peek help",
          help: "Help (?)", disabled: !!this.setup?.busy || !!this.fieldEditor?.busy,
        })))
        .when(!nested && !this.helpTopic && !this.hidesFromMenu(), el => el.child(this.button("hide", "×", cx => this.hide(cx), t, {
          icon: "close", iconOnly: true,
          label: this.linkPreview ? "Close issue preview" : "Hide Jira Peek",
          help: this.linkPreview ? "Close issue preview (Esc)" : "Hide Jira Peek",
          disabled: !this.canClosePanel(),
        }))));
    return header;
  }

  escapeHint() {
    if (this.linkPreview) return "Esc Close";
    if (this.lookupError) return "Esc Dismiss";
    if (this.linkedOpen && this.linkedOwnsFocus()) return "Esc Close linked";
    if (this.commentsOpen || this.detailsOpen) {
      if (this.commentsOpen && this.detailsOpen) return "Esc Close all";
      return this.commentsOpen ? "Esc Close comments" : "Esc Close details";
    }
    if (this.model.mode && !this.issuesExpanded) return "Esc Show list";
    if (this.issuesExpanded && this.presentation === "split") {
      return this.input.value() && !this.model.rows().length ? "Esc Clear filter" : "Esc Close list";
    }
    if (this.issuesExpanded && this.issueActionKey()) return "Esc Close list";
    if (this.issuesExpanded && this.input.value()) return "Esc Clear filter";
    if (props()?.overlay) return "Esc Close";
    return "Esc Leave";
  }

  // Render only requests this work. Re-read the current source, toolbar
  // request and focus on the native wake: none of those observations is a lease
  // to change focus later. Do not schedule a Promise from render; native layout
  // can defer its drain, and synchronous input callbacks inherit the phase.
  reconcileSurface(cx) {
    if (!this.setup && !this.connectionSettings) this.adoptSource(cx);
    this.consumeBrowseRequest(cx);
    const s = this.model.current;
    const pinnedReturn = !!s?.pinnedIssueKey && (this.issuesExpanded || s.pinnedIssueKey !== s.selected);
    if (!this.moreOpen && !this.helpTopic && this.actionFocus["pinned-return"].is_focused() && !pinnedReturn) {
      this.restoreMainFocus(); cx.notify();
    }
  }

  rowContextMenuItems(key) {
    const config = this.model.config;
    const link = key && config ? issueLink(config.base, key, config.projects) : null;
    const issue = key ? this.model.details.get(key) : null;
    const canCopyIssue = !!link && !!issue && issue.key === key;
    const branchName = this.branchNameFor(key);
    const canPin = !this.linkPreview && !!this.model.source && this.model.source !== "manual";
    const pinned = this.model.current?.pinnedIssueKey === key;
    return [
      { id: "ctx-copy-key", title: "Copy key", icon: "copy", enabled: !!key,
        label: `Copy issue key ${key}`, help: `Copy ${key}` },
      { id: "ctx-copy-link", title: "Copy link", icon: "link", enabled: !!link,
        label: link ? `Copy link to ${key}` : "Copy link unavailable", help: `Copy link to ${key}` },
      { id: "ctx-copy-branch", title: "Copy branch name", icon: "branch", enabled: !!branchName,
        label: branchName ? `Copy branch name ${branchName}` : "Copy branch name unavailable", help: "Copy branch name" },
      { id: "ctx-copy-issue", title: "Copy as Markdown", icon: "copy", enabled: canCopyIssue,
        label: canCopyIssue ? `Copy ${key} as Markdown` : `Copy ${key} as Markdown; load issue details first`,
        help: "Copy as Markdown" },
      { id: "ctx-pin", title: pinned ? "Unpin" : "Pin", icon: "pin", enabled: canPin, desiredPin: !pinned,
        label: `${pinned ? "Unpin" : "Pin"} issue ${key}`, help: `${pinned ? "Unpin" : "Pin"} ${key}` },
      { id: "ctx-open", title: "Open in Jira", icon: "external-link", enabled: !!link && !this.demo,
        label: link && !this.demo ? `Open ${key} in Jira` : `Open ${key} in Jira unavailable`, help: `Open ${key} in Jira` },
      { id: "ctx-refresh", title: "Refresh", icon: "refresh", enabled: !this.demo,
        label: `Refresh ${key}`, help: `Refresh ${key}` },
    ];
  }

  focusRowContextMenuStart() {
    if (!this.rowContextMenu) return;
    const items = this.rowContextMenuItems(this.rowContextMenu.key);
    const first = items.find(item => item.enabled) || items[0];
    if (first) this.actionFocus[first.id]?.focus();
  }

  moveRowContextMenu(direction, cx) {
    if (!this.rowContextMenu) return;
    const items = this.rowContextMenuItems(this.rowContextMenu.key).filter(item => item.enabled);
    if (!items.length) return;
    const current = items.findIndex(item => this.actionFocus[item.id]?.is_focused());
    const index = current < 0 ? (direction > 0 ? 0 : items.length - 1)
      : (current + direction + items.length) % items.length;
    this.actionFocus[items[index].id]?.focus();
    cx?.stop_propagation(); cx?.notify();
  }

  // The longest label needs a 162 / 188 / 223 px card at fonts 13 / 16 / 20.
  // One width serves the header card and the row menu, limited to the panel.
  menuWidth() { return Math.max(184, Math.ceil(9 * settings().ui_font_size + 48)); }
  headerMenuWidth() { return Math.max(0, Math.min(this.menuWidth(), this.width - 2 * this.surfaceInset - 26)); }
  // The painted card: item rows with their gaps, the title line, padding and
  // borders. The native row-menu evidence measures 277 px at font 13 and 344 at 20.
  rowMenuHeight(items) { return Math.ceil(items * (this.controlRowHeight + 2) + 1.62 * this.metaTextSize + 21); }
  rowMenuWidth() { return Math.max(0, Math.min(this.menuWidth(), this.width - 16)); }

  contextTargetVisible(key, reader) {
    // The reader can hold an explicit grant outside the retained local filter.
    if (reader) return !!key && this.issueActionKey() === key;
    return !this.linkPreview && (this.issuesExpanded || !this.model.current?.selected) &&
      !!this.model.current?.keys.includes(key) && this.model.rows().includes(key);
  }

  openRowContextMenu(key, context, event, cx, reader = false) {
    if (this.closed || !this.model.config || this.helpTopic || this.setup ||
        this.connectionSettings || this.fieldEditor || this.moreOpen) return;
    if (this.presentation === "guard" || this.presentation === "card") return;
    if (!this.contextTargetVisible(key, reader) || !this.issueContextCurrent(context)) return;
    this.headerMenuOpen = false;
    this.readerSelectionMenu = null;
    this.rowContextMenu = { key, context, ...this.rowMenuPlacement(event, key, reader), reader };
    for (const item of this.rowContextMenuItems(key)) this.actionFocus[item.id] ||= cx.focus_handle();
    this.focusRowContextMenuStart();
    cx?.notify();
  }

  // A pointer press is in window pixels: subtract the panel origin, then
  // divide by the zoom.
  rowMenuPlacement(event, key, reader) {
    const scale = this.zoomScale(), press = event?.position;
    const left = reader && this.presentation === "split" && this.railVisible ? this.railWidth : 0;
    const rawX = typeof press?.x === "number" ? (press.x - (this.panelOrigin?.x || 0)) / scale : left + this.surfaceInset;
    // Keyboard invocation starts at the top of the list, below the filter.
    const rawY = typeof press?.y === "number" ? (press.y - (this.panelOrigin?.y || 0)) / scale
      : this.headerHeight + (reader ? 8 : this.splitRailChromeHeight() - this.railFooterHeight);
    const x = Math.max(8, Math.min(Math.max(8, this.width - this.rowMenuWidth() - 8), Math.round(rawX)));
    const y = Math.max(this.headerHeight + 4, Math.min(this.height - this.rowMenuHeight(this.rowContextMenuItems(key).length) - 8, Math.round(rawY)));
    return { x, y };
  }

  // Rows cannot report the panel origin, so the press continues to the root,
  // which places the menu and consumes the event. An enclosing row handler
  // must not open a second menu for the same press.
  openPressedRowMenu(key, context, event, cx, reader = false) {
    const open = this.rowContextMenu;
    if (open && this.menuOriginPending === open) return;
    this.openRowContextMenu(key, context, event, cx, reader);
    if (this.rowContextMenu !== open) this.menuOriginPending = this.rowContextMenu;
  }

  closeRowContextMenu(cx, restore = true, stop = false) {
    if (!this.rowContextMenu) return;
    const reader = this.rowContextMenu.reader;
    this.rowContextMenu = null;
    if (restore) {
      if (!reader && this.issuesExpanded && this.model.rows().length) this.handle?.focus();
      else if (this.issueActionKey()) this.readerHandle?.focus();
    }
    if (stop) cx?.stop_propagation();
    cx?.notify();
  }

  runRowContextAction(item, expectedMenu, cx) {
    const menu = this.rowContextMenu;
    this.rowContextMenu = null;
    if (this.closed) return;
    if (!menu || (expectedMenu && menu !== expectedMenu)) {
      this.issueActionUnavailable(cx, "That issue is no longer available. Try the action again.");
      return;
    }
    const key = menu.key, context = menu.context, current = this.issueContext();
    if (!context || ["viewGeneration", "epoch", "source", "state", "surface", "surfaceRevision"].some(f => context[f] !== current[f]) ||
        (menu.reader && !this.issueContextCurrent(context)) || !this.contextTargetVisible(key, menu.reader) ||
        current.surface || !this.model.config ||
        parseIssueKey(this.model.config.base, key, this.model.config.projects) !== key) {
      this.issueActionUnavailable(cx, "That issue is no longer available. Try the action again.");
      return;
    }
    if (menu.reader) this.readerHandle.focus();
    else this.handle.focus();
    this.interact();
    const config = this.model.config;
    const link = issueLink(config.base, key, config.projects);
    if (item.id === "ctx-copy-key") {
      this.model.browse();
      this.copy(key, cx, "Issue key copied", key, key, { local: true });
    } else if (item.id === "ctx-copy-link") {
      if (!link) { this.issueActionUnavailable(cx); return; }
      this.model.browse();
      this.copy(link, cx, "Issue link copied", link, key, { local: true });
    } else if (item.id === "ctx-copy-branch") {
      const name = this.branchNameFor(key);
      if (!name) { this.issueActionUnavailable(cx); return; }
      this.model.browse();
      this.copy(name, cx, "Branch name copied", name, key, { rowCue: "Branch copied" });
    } else if (item.id === "ctx-copy-issue") {
      const issue = this.model.details.get(key);
      const markdown = link && issue && issue.key === key ? issueAsMarkdown(issue, this.currentFieldLayout(), link, config.base) : null;
      if (!markdown) { this.issueActionUnavailable(cx, "Could not prepare the issue copy. Refresh and try again."); return; }
      this.model.browse();
      this.copy(markdown, cx, "Issue copied as Markdown", key, key, { rowCue: "Markdown copied" });
    } else if (item.id === "ctx-pin") {
      const desired = item.desiredPin;
      if (desired === false && this.model.current.pinnedIssueKey !== key) {
        this.issueActionUnavailable(cx, "That issue is no longer pinned."); return;
      }
      if (desired === true && this.model.current.pinnedIssueKey === key) {
        this.issueActionUnavailable(cx, "That issue is already pinned."); return;
      }
      if (!this.model.toggleIssuePin(key)) {
        this.issueActionUnavailable(cx, "Issue pins require a terminal source."); return;
      }
      this.clearIssueActionNote();
    } else if (item.id === "ctx-open") {
      if (!link || this.demo) { this.issueActionUnavailable(cx); return; }
      cx.open_url(link);
      this.clearIssueActionNote();
    } else if (item.id === "ctx-refresh") {
      if (this.demo) { this.issueActionUnavailable(cx); return; }
      if (key === this.issueActionKey()) this.refresh(cx);
      else {
        this.revision++;
        this.model.retryIssue(key, { manual: true,
          failedMetadata: this.failedMetadata?.epoch === this.epoch ? this.failedMetadata.keys : null });
        this.forceMetadataKey = key;
        this.clearRefreshAlert();
        this.pump(cx);
      }
    }
    this.updateSelectedRows(cx);
    cx.notify();
  }

  attachRowContextMenu(el, key, context, reader = false) {
    if (!key || typeof el?.on_mouse_down !== "function") return el;
    return el.on_mouse_down("right", (e, cx) => {
      this.openPressedRowMenu(key, context, e, cx, reader);
    });
  }

  attachRowViewportContextMenu(el, scrollable, activeKeys, context) {
    if (!scrollable?.length || typeof el?.on_mouse_down !== "function") return el;
    return el.on_mouse_down("right", (e, cx) => {
      if (!e?.position || !e?.bounds) return;
      const zoom = Number(settings().zoom), scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      const offsetY = typeof this.listScroll?.offset === "function" ? (Number(this.listScroll.offset()?.y) || 0) : 0;
      const localY = (e.position.y - e.bounds.y) / scale + offsetY;
      const index = Math.floor(localY / this.issueRowHeight);
      const key = scrollable[index]?.key;
      if (key && activeKeys.has(key)) this.openPressedRowMenu(key, context, e, cx);
    });
  }

  renderRowContextMenu(t) {
    const menu = this.rowContextMenu;
    if (!menu) return null;
    const items = this.rowContextMenuItems(menu.key);
    // One element must not hold both the absolute offset and the scroll box:
    // the scroll box clipped at the panel origin. The outer div only positions;
    // the card only draws and scrolls.
    const card = v_flex().id("jira-row-context-menu").w_full().rounded(10).border_1().border_color(t.border)
      .bg(t.popover || t.surface).p(4).gap(2).shadow_md()
      .max_h(Math.max(120, this.height - menu.y - 8)).overflow_y_scrollbar()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
      .child(div().id("jira-row-context-title").px(8).py(4).mb(2).border_b(1).border_color(t.border).text_size(this.metaTextSize)
        .font_family(this.monoFont).font_medium().text_color(t.muted).truncate().child(menu.key));
    for (const item of items) {
      this.actionFocus[item.id] ||= this.rootFocus;
      card.child(this.button(item.id, item.title, cx => this.runRowContextAction(item, menu, cx), t, {
        row: true, icon: item.icon, disabled: !item.enabled,
        label: item.label, help: item.help,
      }));
    }
    return div().id("jira-row-context-backdrop").absolute().inset_0()
      .on_mouse_down("left", (_e, cx) => this.closeRowContextMenu(cx, true, true))
      // Let a right press continue, so it opens the menu of the row below.
      .on_mouse_down("right", (_e, cx) => this.closeRowContextMenu(cx))
      .child(div().id("jira-row-context-position").absolute().left(menu.x).top(menu.y).w(this.rowMenuWidth()).child(card));
  }

  render(cx) {
    this.renderCx = cx;
    // Rebuilt every frame: the selection menu may only act on a block that is
    // still painted with the value it captured.
    this.readerBlocks = new Map();
    this.surfaceWorkPending = true;
    this.focusCaption = "";
    this.syncDisclosures();
    this.syncLinkedFocus();
    // The pointer can leave a six-pixel strip that is unmounting without a
    // hover-out event. Never let that stale flag paint the grip at rest when
    // the list returns; presentation/toggle/filter paths all pass through here.
    if (this.presentation !== "stack" || !this.issuesExpanded || !this.model.rows().length) {
      this.listEdgeHover = false;
    }
    const t = theme(), s = this.model.current, config = this.model.config;
    const selected = s?.selected;
    const pinnedReturn = !!s?.pinnedIssueKey && (this.issuesExpanded || s.pinnedIssueKey !== selected);
    const source = this.demo ? { title: "Catalog · feature/preserve-filters", status: "working" }
      : panes().find(p => p.terminal === this.model.source) || terminals().find(t => t.address === this.model.source);
    const sourceLabel = this.demo ? source.title : this.model.source === "manual" ? "Manual Jira lookup"
      : source?.title || this.model.source || "No terminal selected";
    const link = config && selected && issueLink(config.base, selected, config.projects);
    const optionAvailability = this.optionAvailability();
    // Inherit Herdr's UI size throughout; the host applies zoom itself.
    const context = this.issueContext();
    // Card and Guard replace the whole box. Give them the board's raised
    // surface instead of inheriting the terminal fill, and keep the border and
    // radius inside the host block so the host cannot clip the silhouette.
    const compactSurface = this.presentation === "card" || this.presentation === "guard";
    // Prefer the host's elevated panel role. Some themes name only surface or
    // chrome; skip any role that would paint the terminal fill unchanged.
    const surfaceFill = [t.raised, t.surface, t.chrome].find(color => color && color !== t.background) || t.background;
    const bare = this.isBareSurface();
    const box = v_flex().id("jira-peek");
    // Window events let a list resize continue past the panel edge. Older
    // hosts lack them and finish the drag when the pointer leaves.
    const windowDrag = typeof box.on_window_mouse_move === "function" && typeof box.on_window_mouse_up === "function";
    const root = this.bindMouseBack(box.relative().size_full().min_h(0).min_w(0).overflow_hidden()
      .when(!bare, el => el.bg(compactSurface ? surfaceFill : t.background)).text_color(t.foreground).text_size(settings().ui_font_size)
      .when(compactSurface, el => el.border_1().border_color(t.border).rounded(12).shadow_sm())
      .track_focus(this.rootFocus)
      .on_mouse_move((e, cx) => {
        this.trackPanelOrigin(e);
        if (!windowDrag) this.dragListResize(e, cx);
      })
      .when(!windowDrag, el => el
        .on_mouse_up("left", (_e, cx) => this.finishListResize(cx))
        .on_hover((hovered, cx) => {
          if (!hovered) this.finishListResize(cx);
        }))
      // Window events run JavaScript on every pointer move, terminals included,
      // so register them only during a drag. The grip press repaints; a release
      // before that frame is cleaned up by the next move without the button.
      .when(windowDrag && !!this.listResize, el => el
        .on_window_mouse_move((e, cx) => {
          // A release outside the window sends no up. Keep the dragged height
          // rather than applying the position the pointer came back at.
          if (e.pressed_button !== "left") this.finishListResize(cx);
          else this.dragListResize(e, cx);
        })
        .on_window_mouse_up("left", (_e, cx) => this.finishListResize(cx)))
      .on_size_change((size, cx) => {
        // Layout dimensions include Herdr's zoom; builder lengths do not.
        // Keep responsive breakpoints and list budgets in the same units.
        const scale = this.zoomScale();
        const width = Math.round(size.width / scale * 100) / 100;
        const height = Math.round(size.height / scale * 100) / 100;
        // A zoom change can leave the logical size identical. The zoom the
        // layout was last reported at still reports the change. Identical
        // callbacks leave everyone alone.
        const zoomChanged = this.layoutZoom !== scale;
        this.layoutZoom = scale;
        if (width !== this.width || height !== this.height || zoomChanged) {
          // Chosen chrome and responsive items depend on the old geometry.
          const wasCompact = this.compactChrome, hidFromMenu = this.hidesFromMenu();
          // An item of a menu the new presentation unmounts must not keep
          // focus; nothing is restored unless that item owned it.
          const rowItemFocus = !!this.rowContextMenu &&
            this.menuItemFocused(this.rowContextMenuItems(this.rowContextMenu.key).map(item => item.id));
          const selectionItemFocus = !!this.readerSelectionMenu && this.menuItemFocused(SELECTION_MENU_ITEMS);
          this.width = width; this.height = height;
          // A resize that flips compact chrome (for example Split across 40u)
          // or crosses into Guard unmounts the menu's compact items. Close the
          // retained menu, then land focus on a control the new presentation
          // still paints. Guard hides More, so root holds focus there.
          if (this.headerMenuOpen && (this.compactChrome !== wasCompact || this.hidesFromMenu() !== hidFromMenu ||
              this.presentation === "guard")) {
            this.closeHeaderMenu(cx, false);
            if (this.presentation === "guard") this.rootFocus.focus();
            else this.actionFocus.more?.focus();
          }
          let dismissedFocus = false;
          if (this.rowContextMenu && (this.presentation === "guard" || this.presentation === "card")) {
            this.closeRowContextMenu(cx, false);
            dismissedFocus = rowItemFocus;
          }
          // The selection card is clamped to the geometry it opened in, so any
          // real size or zoom change can clip it and trap focus and keys in
          // Stack and Split as well. Dismiss it everywhere; only focus the
          // menu owned is handed back.
          if (this.readerSelectionMenu) {
            this.closeSelectionMenu(cx, false);
            dismissedFocus = dismissedFocus || selectionItemFocus;
          }
          if (dismissedFocus) this.restoreDismissedMenuFocus();
          cx.notify();
        }
      })
      .on_key_down((e, cx) => {
        this.keyDown(e, cx, context);
      })
      .on_mouse_down("left", (e, cx) => {
        // Every press inside the panel measures the origin the host omits.
        this.trackPanelOrigin(e);
        this.pointerPress(cx);
      })
      .on_mouse_down("right", (e, cx) => this.confirmMenuOrigin(e, cx))
      .on_mouse_down_out((e, cx) => {
        // A press outside still reports this panel's local position, so the
        // next press inside lands correctly after the pane moved.
        this.trackPanelOrigin(e);
        // The menu backdrops cover this panel only. A press in another pane
        // dismisses menus too, and leaves focus with that pane. Clearing the
        // surface focus closes the selection menu.
        this.closeHeaderMenu(cx, false);
        this.closeRowContextMenu(cx, false);
        this.clearSurfaceFocus();
        cx.notify();
      }))
      .child(this.renderHeader(t));

    const auxiliary = !!(this.helpTopic || this.setup || this.connectionSettings || this.fieldEditor || (this.moreOpen && config));
    const content = v_flex().id("jira-peek-content").relative().flex_1().min_h(0).min_w(0);
    const split = this.presentation === "split";
    // Retain native scroll state while auxiliary screens cover the reader.
    // Visibility hides descendants from hit testing and focus traversal without
    // collapsing the scroll viewport; display:none or unmounting resets it.
    const peek = v_flex().id("jira-peek-body").size_full().min_h(0).min_w(0)
      .when(auxiliary, el => el.invisible());
    // Disconnected entry has no reading position; omit its duplicate setup action.
    content.child(auxiliary && !config ? peek : this.renderPeek(peek, t, sourceLabel));
    if (auxiliary) {
      const surface = v_flex().id("jira-peek-surface").absolute().inset_0().min_h(0).min_w(0).bg(t.background)
        // Help can use the quiet footer without resizing the retained reader.
        // Restore the caption strip when its header icon owns focus.
        .when(!!this.helpTopic && !this.focusCaption, el => el.bottom(compactSurface ? 0 : -this.footerHeight));
      if (this.helpTopic) content.child(this.renderHelp(surface, t));
      else if (this.setup) content.child(this.renderSetup(surface, t));
      else if (this.fieldEditor) content.child(this.renderFields(surface, t));
      else if (this.connectionSettings) content.child(this.renderConnection(surface, t));
      else content.child(this.renderOptions(surface, t, sourceLabel, selected, link, optionAvailability));
    }
    const rows = this.model.rows();
    const reading = !auxiliary && !this.typing && this.issueActionKey() && this.readerFocusVisible();
    // The reader footer is the only visible state for this text; the hidden
    // copy reserves the same wrapped height when focus leaves the reader.
    const escHint = this.escapeHint();
    const hint = this.linkPreview ? "Esc Close" : this.focusableHost ? `I List · ${escHint}` : `I List · / Find · ${escHint}`;
    const caption = this.regionChromeVisible() ? (this.focusCaption || (!auxiliary && (this.typing || this.handle.is_focused())
      ? (rows.length ? `↑↓ ${this.height < 500 ? "Select" : "Preview"} · ↵ Read` : this.model.mode ? "Filter loaded results" : this.typing ? "Enter a key to look up" : "Press / to filter") : "")) : "";
    const stack = this.presentation === "stack";
    // A narrow Stack keeps one concise, truncated hint instead of emptying
    // most of the footer bar. The collection footer, pin return, focus caption
    // and ? Keys keep their slots.
    const narrowStack = stack && this.width < 28 * settings().ui_font_size;
    const hintText = narrowStack ? (reading ? "I List · Esc" : this.linkPreview ? "Esc Close" : "/ Find") : hint;
    // Routine success takes the footer's generic hint slot for a moment: the
    // navigation caption, the inert reading hint or the / Find reminder. It
    // never floats, never changes the footer height, yields to an explicit
    // focused-control label and an active text entry, and never replaces the
    // pin return or the collection footer, which keep their own slots below.
    // The shortcut reminder returns with the cue's timer.
    const cue = compactSurface ? null : this.footerCue();
    const explicitLabel = this.regionChromeVisible() ? this.focusCaption : "";
    const cueSlot = !!cue && !explicitLabel && !this.typing && !this.formInputFocus;
    const rowFooter = stack || split;
    const collectionFooter = !auxiliary && !!this.model.mode && !!config;
    const pinReturn = !auxiliary && pinnedReturn;
    const settledCollection = collectionFooter && this.model.status !== "loading" && !!this.model.current?.keys.length;
    const bothFooter = pinReturn && settledCollection && rowFooter && this.footerFitsPinAndCollection(s?.pinnedIssueKey);
    // When both do not fit, the pin return keeps its slot instead of the count.
    const pinOnly = pinReturn && settledCollection && rowFooter && !bothFooter;
    // Card and Guard replace the whole footer. Build none of it there: their
    // own hint is the only footer-height element on those surfaces.
    const footerHint = compactSurface ? null : div().relative().flex_1().min_w(0)
      .when(!cueSlot, el => el.child(div().id("jira-reader-hint").min_w(0).truncate()
        .when(!reading || !!caption, hint => hint.invisible()).child(config && selected ? hintText : " ")))
      .when(!!cueSlot, el => el.child(this.renderFooterCue(t).absolute().inset_0()))
      .when(!cueSlot && !!caption, el => el.child(div().id("jira-focus-caption").absolute().inset_0().child(caption)))
      .when(!cueSlot && !this.linkPreview && !reading && !caption && !auxiliary && !!config, el => el.child(div().absolute().inset_0()
        .child(narrowStack ? "/ Find" : "/ Find an issue")));
    const footerContent = compactSurface ? null : bothFooter ? h_flex().id("jira-footer-both").flex_1().min_w(0).gap(8).items_center()
      .child(this.renderCollectionFooter(t, this.denseSplit)).child(this.renderPinnedReturn(t, this.denseSplit).flex_none())
      : pinOnly ? this.renderPinnedReturn(t, this.denseSplit).flex_1().min_w(0).ml(-KEY_BUTTON_INSET)
        : collectionFooter ? this.renderCollectionFooter(t, this.denseSplit)
          : pinReturn ? this.renderPinnedReturn(t, this.denseSplit).flex_1().min_w(0).ml(-KEY_BUTTON_INSET) : footerHint;
    // The bottom alert is reserved for what the person must act on: a failure,
    // a warning, or a step they can undo. It is a restrained host popover:
    // one short message in the normal foreground, a theme severity mark for an
    // error or warning, then the trailing action and the host close icon.
    // Routine success never reaches this lane.
    // A disconnected panel paints its alert inside the connect panel; do not
    // mount the same message twice through the floating alert.
    const alertText = !config ? "" : this.note;
    // Severity borrows the host's own status colors: blocked for a failure and
    // working (its attention tone) for a warning. Undo carries no mark.
    const alertSeverity = this.noteKind === "error" ? t.blocked ?? t.muted
      : this.noteKind === "warning" ? t.working ?? t.accent ?? t.muted : null;
    const undoFilterClear = !!alertText && this.canUndoFilterClear();
    // Card and Guard mount no footer band, so reserving it would spend a
    // quarter of a short panel on empty space and clip the message sooner.
    const alertFooter = compactSurface ? 0 : this.footerHeight;
    const alertMaxH = Math.max(72, this.height - this.headerHeight - alertFooter - 24);
    const alertMeasure = this.alertMessageOverflow;
    const alertOverflow = !!alertMeasure && alertMeasure.overflow === true &&
      alertMeasure.text === alertText && Math.abs(alertMeasure.maxH - alertMaxH) < 0.5;
    const alertMessageFocus = this.actionFocus["alert-message"];
    const alertInset = this.presentation === "card" ? this.cardInset : this.contentInsetFor(this.readerRegionWidth);
    const alertLeft = this.presentation === "split"
      ? (this.railVisible ? this.railWidth : 0) +
        Math.max(0, ((this.width - (this.railVisible ? this.railWidth : 0)) - this.readerWidth) / 2)
      : 0;
    // A pointer or header menu keeps its own layer; the alert returns as soon
    // as it closes, so the two never overlap.
    // Vertically centered children keep a single line compact (~40px): the
    // message is not stretched to the action height and no first-line offset
    // shifts it above the buttons. A wrapped message grows the popover.
    const alert = alertText && !this.menuOpen() ? h_flex().id("jira-peek-toast").absolute()
      .left(alertLeft + alertInset).bottom((compactSurface ? 12 : alertFooter) + 8)
      .max_w(Math.max(0, Math.min(this.readerRegionWidth - alertInset * 2, 420)))
      .max_h(alertMaxH)
      .gap(6).items_center().px(10).py(4).rounded(10).border_1().border_color(t.border)
      .text_size(this.secondaryTextSize).shadow_md()
      .bg(t.popover || surfaceFill)
      .role(this.noteKind === "error" ? "alert" : "status")
      .accessibility_label(alertText)
      // The message can own the keyboard only when it really scrolls; the
      // alert border carries that focus so the popover gains no second edge
      // and an ordinary message keeps Undo and Dismiss as its only stops.
      .when(alertOverflow && alertMessageFocus.is_focused(), el => el.border_color(t.accent))
      // A drawn exclamation keeps one crisp size at every host font: a 2px
      // stem and dot in the severity color inside a 10px centered slot.
      .when(!!alertSeverity, el => el.child(v_flex().id("jira-peek-severity").flex_none().w(10)
        .gap(2).items_center().justify_center()
        .child(div().w(2).h(7).rounded(1).bg(alertSeverity))
        .child(div().size(2).rounded(1).bg(alertSeverity))))
      .child(div().id("jira-peek-alert-message").flex_1().min_w(0).min_h(0).max_h(Math.max(0, alertMaxH - 10))
        .overflow_y_scrollbar().rounded(4).line_height(1.35).text_color(t.foreground)
        .when(!!this.alertScroll, el => el.track_scroll(this.alertScroll))
        .when(alertOverflow, el => el.track_focus(alertMessageFocus).tab_index(0).tab_stop(true)
          .role("group").accessibility_label("Message, scrollable for the full text")
          .border_1().border_color(alertMessageFocus.is_focused() ? t.accent : "#00000000"))
        .child(div().id("jira-peek-alert-message-text").min_w(0)
          .on_size_change((size, cx) => this.measureAlertMessage(alertText, alertMaxH, size, cx))
          .child(alertText)))
      .when(undoFilterClear, el => el.child(this.button("undo-filter-clear", "Undo", cx => this.undoFilterClear(cx), t, {
        quiet: true, accentText: true,
        label: "Undo filter clear", help: "Restore previous filter and selection",
      }).flex_none()))
      .child(this.button("dismiss-note", "Dismiss", cx => { this.dismissAlert(); cx.notify(); }, t, {
        icon: "close", iconOnly: true, label: "Dismiss message", help: "Dismiss message",
      }).flex_none().mr(-4)) : null;
    // The invisible reading hint reserves the same wrapped height on focus and
    // blur. A short icon label must not resize the reader or move its passage.
    return root.child(content)
      // Preserve a removed control's native ownership until the next wake;
      // unmounting it immediately clears focus before the task can recheck it.
      .when(!this.moreOpen && !this.helpTopic && !pinnedReturn && this.actionFocus["pinned-return"].is_focused(),
        el => el.child(div().id("pin-focus-retained").size(0).flex_none().overflow_hidden().tab_stop(false)
          .track_focus(this.actionFocus["pinned-return"])))
      .when(!!this.linkedFocusRecovery?.retain, el => el.child(div().id("linked-focus-retained")
        .size(0).flex_none().overflow_hidden().tab_stop(false)
        .track_focus(this.actionFocus[this.linkedFocusRecovery.control])))
      .when(!compactSurface, el => el
        .child(h_flex().id("jira-control-hint").flex_none().h(this.footerHeight).min_w(0).px(this.contentInset).gap(8).items_center().when(!bare, el => el.bg(t.chrome).border_t(1).border_color(t.border)).text_size(this.secondaryTextSize).text_color(t.muted)
        .when(!!this.helpTopic && !this.focusCaption, el => el.invisible())
        .child(footerContent)
        .when(!auxiliary, el => el.child(this.button("shortcuts", config ? "? Keys" : "? Help", cx => this.openHelp(cx, true), t, {
          quiet: true, dense: this.denseSplit, label: config ? "Keyboard shortcuts" : "Connection help",
          help: config ? "Keyboard shortcuts (?)" : "Connection help",
        }).flex_none()))))
      // Keep one resize cursor and prevent row hover/actions during the drag.
      .when(!!this.listResize, el => el.child(div().id("jira-list-resize-capture")
        .absolute().inset_0().cursor_row_resize()))
      .when(this.headerMenuOpen && this.presentation !== "guard", el => el
        // The backdrop is the card's parent, not a sibling. A sibling backdrop
        // can win hit testing and swallow every press inside the card, leaving
        // the menu visible but unclickable. The card stops mouse-down so only
        // presses outside it reach the backdrop.
        .child(div().id("jira-header-menu-backdrop").absolute().w_full()
          .top(this.headerHeight).left(0).right(0).bottom(0)
          .on_mouse_down("left", (_e, cx) => { this.closeHeaderMenu(cx, true, true); })
          .on_mouse_down("right", (_e, cx) => this.closeHeaderMenu(cx))
          // A normal right-aligned row is more reliable than an absolute card
          // with a trailing inset: the host collapsed `right` to the leading
          // edge, and a computed `left` depends on a measured width that can be
          // absent in a retained copy. Keep the row below the header so the
          // More target is never covered by its own backdrop.
          .child(h_flex().id("jira-header-menu-row").w_full().pt(4)
            .pr(this.surfaceInset + 26).justify_end().items_start()
            .on_mouse_down("left", (_e, cx) => { this.closeHeaderMenu(cx, true, true); })
            .child(v_flex().id("jira-header-menu").w(this.headerMenuWidth()).rounded(10).border_1().border_color(t.border)
              .bg(t.popover || t.surface).p(4).gap(2).shadow_md()
            // Short Split cannot fit the compact four-action menu above the
            // shared footer; cap it and keep every row reachable by scrolling.
            .max_h(Math.max(120, this.height - this.headerHeight - 12)).overflow_y_scrollbar()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
            // Short Split chrome cannot rely on the reader title for its
            // actions, so More carries the issue actions first.
            .when(true, el => {
              const actionable = this.issueActionKey();
              const link = actionable && this.model.config && issueLink(this.model.config.base, actionable, this.model.config.projects);
              const issue = actionable && this.model.details.get(actionable);
              const canCopyIssue = !!link && !!issue && issue.key === actionable;
              const branchName = this.branchNameFor(actionable);
              const copyMarkdown = () => this.button("menu-copy-issue", "Copy as Markdown", cx => {
                this.headerMenuOpen = false; this.performIssueAction("copy-issue", cx);
              }, t, { row: true, icon: "copy", disabled: !canCopyIssue,
                label: canCopyIssue ? `Copy ${actionable} as Markdown` : "Copy as Markdown; load issue details first",
                help: "Copy as Markdown (M)" });
              if (!this.compactChrome) return el.child(copyMarkdown()).child(this.optionDivider(t));
              return el.child(this.button("menu-copy-key", "Copy key", cx => {
                this.headerMenuOpen = false; this.performIssueAction("copy-key", cx);
              }, t, { row: true, icon: "copy", disabled: !actionable,
                label: actionable ? `Copy issue key ${actionable}` : "Copy key; select a matching issue first",
                help: "Copy issue key" }))
                .child(this.button("menu-copy-link", "Copy link", cx => {
                  this.headerMenuOpen = false; this.performIssueAction("copy-link", cx);
                }, t, { row: true, icon: "link", disabled: !actionable || !link,
                  label: actionable && link ? `Copy link to ${actionable}` : "Copy link; select a matching issue with a Jira link",
                  help: "Copy issue link" }))
                .child(this.button("menu-copy-branch", "Copy branch name", cx => {
                  this.headerMenuOpen = false; this.performIssueAction("copy-branch", cx);
                }, t, { row: true, icon: "branch", disabled: !branchName,
                  label: branchName ? `Copy branch name ${branchName}` : "Copy branch name; select a matching issue first",
                  help: "Copy branch name (B)" }))
                .child(copyMarkdown())
                .child(this.button("menu-open", "Open in Jira", cx => {
                  this.headerMenuOpen = false; this.performIssueAction("open", cx);
                }, t, { row: true, icon: "external-link", disabled: !actionable || !link || this.demo,
                  label: actionable ? `Open ${actionable} in Jira` : "Open in Jira; select a matching issue first",
                  help: `Open selected issue in Jira (⌘/Ctrl+Enter)` }))
                .child(this.button("menu-refresh", "Refresh", cx => {
                  this.headerMenuOpen = false; this.performIssueAction("refresh", cx);
                }, t, { row: true, icon: "refresh", disabled: !actionable || this.demo,
                  spin: !!actionable && this.request?.phase === "issue" && this.request.key === actionable,
                  label: actionable ? `Refresh ${actionable}` : "Refresh; select a matching issue first",
                  help: "Refresh issue (R)" }))
                .child(this.optionDivider(t));
            })
            .when(this.clearListScope(), el => el.child(this.button("clear-list", "Clear list", cx => {
              if (!this.canClearList()) return;
              this.headerMenuOpen = false; this.clearList(cx);
            }, t, { row: true, icon: "eraser", disabled: !this.canClearList(),
              label: "Clear list for this terminal", help: "Clear this terminal’s list, filter and pin" })))
            .child(this.button("menu-options", "Options", cx => {
              this.headerMenuOpen = false; this.openOptions(cx);
            }, t, { row: true, icon: "options", label: "Open Options", help: "Open Options" }))
            .when(this.hidesFromMenu(), el => el.child(this.button("menu-hide", "Hide Jira Peek", cx => this.hide(cx), t,
              { row: true, icon: "close", disabled: !this.canClosePanel(), label: "Hide Jira Peek", help: "Hide Jira Peek" })))))))
      .when(!!this.rowContextMenu && !auxiliary && this.presentation !== "guard" && this.presentation !== "card",
        el => el.child(this.renderRowContextMenu(t)))
      .when(!!this.readerSelectionMenu && !auxiliary && this.presentation !== "guard" && this.presentation !== "card",
        el => el.child(this.renderSelectionMenu(t)))
      .when(!!alert, el => el.child(alert));
  }

  fieldButton(id, title, action, t, disabled = false, active = false, label = title) {
    disabled ||= !!this.fieldEditor?.busy;
    const focus = this.actionFocus[id];
    const button = Button.new(id).tab_index(0).tab_stop(!disabled).disabled(disabled)
      .accessibility_label(label).tooltip(label).h(26).px(7).rounded(5)
      .border_1().border_color(active ? t.accent : t.border)
      .bg(active ? t.selected : t.background).text_color(disabled ? t.dim : active ? t.accent : t.foreground)
      .when(!disabled, el => el.cursor_pointer().hover(item => item.bg(t.hover))).focus(el => el.border_1().border_color(t.accent))
      .when(!!focus, el => el.track_focus(focus))
      .on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) { this.interact(); action(cx); } }).child(title);
    return button;
  }

  fieldSectionCue(section) {
    return ({ header: "At the top", body: "In the main reader", details: "In Details", hidden: "Not shown" })[section] || "";
  }

  // The proof is a section title on the reader. The cue stays broad because the
  // header grid can sit under the key, and Description is itself a Body field.
  fieldSectionHeading(section, t) {
    const label = section[0].toUpperCase() + section.slice(1), cue = this.fieldSectionCue(section);
    return h_flex().id(`fields-section-${section}`).w_full().min_w(0).flex_none().gap(8).items_center()
      .child(div().flex_none().font_semibold().child(label))
      .child(div().flex_1().min_w(0).truncate().text_size(this.metaTextSize).text_color(t.muted)
        .tooltip(`${label}: ${cue}`).child(cue));
  }

  // The draft outline reads the live InputState labels, so it follows typing
  // without saving. Hidden stays listed to show what Apply will omit.
  renderDraftOutline(editor, t) {
    const text = FIELD_SECTIONS.map(section => {
      const fields = editor.fields.filter(field => field.section === section);
      const names = this.draftFieldLabels(fields, editor.labels);
      return `${section[0].toUpperCase() + section.slice(1)}: ${names.length ? names.join(", ") : "—"}`;
    }).join(" · ");
    return v_flex().id("fields-outline").w_full().min_w(0).flex_none().gap(3).px(10).py(8).rounded(8)
      .bg(t.surface).border_1().border_color(t.border).role("group")
      .accessibility_label(`Preview. ${text}`)
      .child(h_flex().min_w(0).gap(6).items_center()
        .child(div().flex_none().text_size(this.metaTextSize).font_semibold().text_color(t.muted).child("Preview"))
        .child(div().flex_1().min_w(0).truncate().text_size(this.metaTextSize).text_color(t.muted)
          .tooltip("Fields grouped by placement, in saved order. Reorder within a placement with the arrow buttons.")
          .child("Grouped by placement · reorder with ↑ ↓")))
      .child(div().min_w(0).text_size(this.secondaryTextSize).line_height(1.4).text_color(t.muted)
        .child(text.length > 220 ? text.slice(0, 219) + "…" : text).when(text.length > 220, el => el.tooltip(text)));
  }

  renderFields(root, t) {
    const editor = this.fieldEditor;
    const linkedField = editor.fields.find(f => f.id === "issuelinks");
    const linkedFull = editor.fields.length >= MAX_LAYOUT_FIELDS && !linkedField;
    const body = v_flex().id("jira-field-editor").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().px(this.contentInset).py(12).gap(10)
      // The same control adds and removes the optional field, so the draft is
      // reversible without hunting for the card's remove glyph.
      .child(this.button("fields-linked", linkedField ? "Remove Linked Issues" : "Add Linked Issues", cx => this.addLinkedField(cx), t,
        { row: true, icon: "link", disabled: editor.busy || linkedFull,
          label: linkedField ? "Remove Linked Issues from this layout" : "Add Linked Issues to this layout",
          help: linkedField ? "Removes the draft Linked Issues field. Add puts it back with its label and placement."
            : "Adds Linked Issues to the draft, in Body." }))
      .when(linkedFull, el => el.child(this.formNotice(`Remove a field before adding Linked Issues (${MAX_LAYOUT_FIELDS}-field limit).`, t)))
      .child(this.toggle("fields-empty", "Show empty fields", editor.showEmpty, (value, cx) => { editor.showEmpty = value; cx.notify(); }, t,
        "Show empty fields", "Show empty fields as a dash", editor.busy, { row: true, trailing: editor.showEmpty ? "On" : "Off" }));
    if (!this.demo) body.child(this.button("fields-path", "Copy config path", cx => {
      cx.write_to_clipboard(this.fieldFilePath()); editor.notice = "Config path copied."; cx.notify();
    }, t, { row: true, help: "Copy field config path" }));
    if (editor.notice) body.child(this.formNotice(editor.notice, t, "success"));
    if (editor.error) body.child(this.formNotice(editor.error, t, "error"));
    else if (this.fieldFileError) body.child(this.formNotice(this.fieldFileError, t, "error"));
    else if (editor.fileText !== this.fieldFileText) body.child(this.formNotice("Fields changed elsewhere. Go back and reopen Fields before applying.", t, "error"));
    else if (editor.context !== this.model.config?.context) body.child(this.formNotice("The connection changed. Go back and reconnect before editing fields.", t, "error"));
    body.child(this.renderDraftOutline(editor, t));
    for (const section of FIELD_SECTIONS) {
      const fields = editor.fields.filter(field => field.section === section);
      if (!fields.length) continue;
      body.child(this.fieldSectionHeading(section, t));
      for (const [index, field] of fields.entries()) {
        const choicesOpen = this.fieldPlacement === field.id;
        const headerBlocked = ["comments", "issuelinks"].includes(field.id);
        const sectionLabel = section[0].toUpperCase() + section.slice(1);
        body.child(v_flex().id(`edit-field-${field.id}`).min_w(0).gap(6).p(10).rounded(8).bg(t.surface).border_1().border_color(t.border)
          .child(h_flex().gap(4).items_center()
            .child(div().flex_1().min_w(0).h(30).px(6).bg(t.input || t.background).border_1().border_color(t.border).rounded(5)
              .child(Input.new(editor.labels.get(field.id)).disabled(editor.busy).h_full().accessibility_label(`Display label for ${field.id}`)))
            .child(this.fieldButton(`field-up-${field.id}`, "↑", cx => this.moveField(field.id, -1, cx), t, index === 0, false, `Move ${field.label} up in ${section}`))
            .child(this.fieldButton(`field-down-${field.id}`, "↓", cx => this.moveField(field.id, 1, cx), t, index === fields.length - 1, false, `Move ${field.label} down in ${section}`))
            .child(this.fieldButton(`field-remove-${field.id}`, "×", cx => {
              editor.fields = editor.fields.filter(item => item.id !== field.id);
              if (this.fieldEditor !== editor || !editor.labels.has(field.id)) return;
              editor.labels.get(field.id).release(); editor.labels.delete(field.id);
              this.releaseFieldFocus(field.id);
              if (this.fieldPlacement === field.id) this.fieldPlacement = null;
              editor.add.focus(); cx.notify();
            }, t, false, false, `Remove ${field.label} from the layout`)))
          .child(h_flex().min_w(0).gap(6).items_center()
            .child(this.fieldButton(`field-place-${field.id}`,
              h_flex().gap(4).items_center().child(div().text_color(t.muted).child("Placement:"))
                .child(div().child(sectionLabel))
                .child(svg(`${ROOT}/icons/${choicesOpen ? "chevron-down" : "chevron-right"}.svg`).size(12).flex_none()),
              cx => this.toggleFieldPlacement(field, cx), t, false, choicesOpen,
              `Placement: ${sectionLabel} for ${field.label}. ${choicesOpen ? "Hide" : "Show"} placement choices`))
            .child(div().flex_1().min_w(0).truncate().text_right().font_family(this.monoFont).text_size(this.metaTextSize)
              .text_color(t.muted).tooltip(`Jira field ID: ${field.id}`).child(field.id)))
          .when(choicesOpen, el => el.child(v_flex().id(`field-place-options-${field.id}`).min_w(0).gap(4)
            .child(h_flex().gap(4).flex_wrap().children(FIELD_SECTIONS.map(destination => {
              const blocked = headerBlocked && destination === "header";
              const title = destination[0].toUpperCase() + destination.slice(1);
              return this.fieldButton(`field-place-${field.id}-${destination}`, title, cx => this.placeField(field, destination, cx), t,
                blocked, section === destination,
                blocked ? `Header is unavailable for ${field.label}` : `Place ${field.label} in ${destination}`);
            })))
            .when(headerBlocked, hint => hint.child(div().text_size(this.metaTextSize).text_color(t.muted)
              .child(`${field.label} cannot go in Header.`))))));
      }
    }
    return root.child(body
      .child(div().font_semibold().child("Add a field"))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).h(32).px(6).border_1().border_color(t.border).rounded(5)
          .child(Input.new(editor.add).disabled(editor.busy).h_full().accessibility_label("Jira field ID")))
        .child(this.button("fields-add", "Add", cx => this.addField(cx), t, { disabled: editor.busy })))
      .child(div().text_size(this.metaTextSize).line_height(1.4).text_color(t.muted)
        .child("Enter a Jira field ID, such as priority, duedate or customfield_10016."))
      .child(this.button("fields-reset", "Reset layout", cx => this.resetFields(cx), t,
        { disabled: editor.busy || editor.context !== this.model.config?.context })));
  }

  connectionGroup(id, title, t, children) {
    return v_flex().id(id).w_full().min_w(0).flex_none().gap(4).pt(4)
      .child(div().px(8).pt(4).pb(2).text_size(this.metaTextSize).font_semibold().text_color(t.muted).child(title))
      .children(children.filter(Boolean));
  }

  connectionHint(id, text, t) {
    return div().id(id).w_full().min_w(0).flex_none().px(8).pb(2)
      .text_size(this.metaTextSize).line_height(1.4).text_color(t.muted).child(text);
  }

  renderConnection(root, t) {
    const config = this.model.config;
    const scope = config ? [config.base, config.projects?.join(", ")].filter(Boolean).join(" · ") : "";
    return root.child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().px(this.contentInset - 8).py(8).gap(4)
      .child(this.connectionGroup("settings-group-jira", "Jira", t, [
        this.button("setup-open", "Set up Jira", cx => this.openSetup(cx), t, { primary: true, row: true }),
        this.connectionHint("settings-hint-setup", "Saves a private connection for this app.", t),
        this.button("settings-choose", "Choose existing folder…", cx => this.chooseConfig(cx), t, { row: true }),
        this.connectionHint("settings-hint-choose", "Uses a folder that already holds a config.sh.", t),
        this.button("settings-reconnect", this.loading ? "Connecting…" : "Reconnect", cx => this.reconnect(cx), t,
          { row: true, disabled: !!this.loading, help: "Reload connection" }),
        this.connectionHint("settings-hint-reconnect", "Reloads the selected configuration after edits.", t),
      ]))
      .when(!!scope, el => el.child(div().id("settings-scope").w_full().min_w(0).flex_none().px(8).pb(2)
        .truncate().text_size(this.metaTextSize).line_height(1.4).text_color(t.muted).tooltip(scope).child(scope)))
      .child(this.connectionGroup("settings-group-local", "Local data", t, [
        this.button("clear-cache", this.clearing ? "Clearing cache…" : "Clear cache", cx => this.clearCache(cx), t, {
          row: true, disabled: !this.connectionAvailability()["clear-cache"],
          label: "Clear local Jira issue cache and reconnect", help: "Clear issue cache and reconnect",
        }),
        this.connectionHint("settings-hint-clear", "Removes saved issue data. Credentials and configuration stay.", t),
      ]))
      .when(!this.loading && !!this.connectionMessage,
        el => el.child(this.formNotice(this.connectionMessage, t, this.error ? "error" : "success"))));
  }

  renderHeaderField(field, t, stacked = false, statusSize = this.metaTextSize, quiet = false) {
    const status = field.id === "status";
    return h_flex().id(`header-field-${field.id}`).min_w(0).gap(4).items_center()
      .when(stacked, el => el.w_full().line_height(1.5)).when(!stacked, el => el.max_w(240))
      .tooltip(`${field.label}: ${field.value.slice(0, 512)}`)
      .when(!status || field.label !== "Status", el => el.child(div().flex_none().max_w(100).truncate()
        .text_size(this.secondaryTextSize).text_color(t.muted).child(`${field.label}:`)))
      .child(status
        ? this.statusLabel(field.value, t, { size: statusSize, quiet }).flex_1()
        : div().flex_1().min_w(0).truncate().text_size(this.secondaryTextSize).text_color(t.foreground)
          .child(displayDate(field.value).replace(/\s+/g, " ")));
  }

  // Header fields that scroll with the reader read as label/value cells, not
  // inline "Label: value" prose. The column count is explicit so Split can
  // reuse the grid with its reader width instead of the panel width.
  renderReaderFieldGrid(fields, t, columns = 2) {
    if (!fields.length) return null;
    const count = Math.max(1, Math.floor(columns) || 1), cells = fields.map(field => {
      // Status keeps the reader's sentence case and role colour; other values
      // keep the compact date/text projection. Both avoid a raw Jira label.
      const value = field.id === "status" ? this.statusText(field.value) : displayDate(field.value).replace(/\s+/g, " ");
      return v_flex().id(`header-field-${field.id}`).flex_1().min_w(0).gap(2)
        .tooltip(`${field.label}: ${field.value.slice(0, 512)}`)
        .child(div().min_w(0).truncate().text_size(this.metaTextSize).font_medium().line_height(1.3).text_color(t.muted).child(field.label))
        .child(div().min_w(0).truncate().text_size(this.secondaryTextSize).line_height(1.4)
          .text_color(field.id === "status" ? statusColor(field.value, t) : t.foreground).child(value));
    });
    const rows = [];
    for (let start = 0; start < cells.length; start += count) {
      const row = h_flex().w_full().min_w(0).gap(12).items_start();
      for (let index = start; index < start + count; index++) row.child(index < cells.length ? cells[index] : div().flex_1());
      rows.push(row);
    }
    return v_flex().id("jira-header-fields").w_full().min_w(0).gap(8).pt(READER_SECTION_GAP)
      .border_t(1).border_color(t.border).children(rows);
  }

  renderField(field, issue, t, hideLabel = false) {
    if (field.id === "issuelinks") return this.renderLinked(field, issue, t);
    if (field.id === "comments") return this.renderComments(issue, t, field.label, field.section);
    const key = issue?.key || this.model.current?.selected || "pending";
    const attachment = field.id === "attachment", details = field.section === "details";
    const value = attachment ? (field.value === "—" ? "No attachments" : field.value) : displayDate(field.value);
    // Details are reference data: their labels drop to the meta step and a
    // file list to the reference step, leaving body prose as the loudest text.
    return v_flex().id(`reader-field-${field.id}`).min_w(0).gap(4)
      .when(!hideLabel, el => el.child(div().text_size(details ? this.metaTextSize : this.secondaryTextSize)
        .line_height(1.3).text_color(t.muted).child(field.label)))
      .child(this.readerTextView(this.readerTextId(key, field.id), value, t, {
        color: field.id === "status" ? statusColor(field.value, t) : t.foreground,
        semibold: field.id === "summary", scope: details ? "details" : "body",
        ...(attachment ? { size: this.secondaryTextSize, lineHeight: 1.5 } : {}),
      }))
      .when(attachment && field.value !== "—", el => el.child(div().text_size(this.metaTextSize).line_height(1.5).text_color(t.muted)
        .child("Open in Jira to view files.")))
      .when(field.unsupportedContent || field.truncated, el => el.child(div()
        .text_size(this.metaTextSize).line_height(1.5).text_color(t.muted)
        .child(field.unsupportedContent ? "Partly shown." : "Shortened.")));
  }

  linkedRows(issue = this.model.details.get(this.issueActionKey())) {
    const groups = new Map();
    for (const row of linkedIssueData(issue).records) {
      const group = JSON.stringify([row.type, row.direction, row.label]);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ ...row, group });
    }
    return [...groups.values()].flat().map((row, index) => ({ ...row, slot: index,
      fingerprint: JSON.stringify(row), identity: `${index}-${fnv1a32(JSON.stringify(row))}` }));
  }

  linkedOwnsFocus() {
    return this.actionFocus["linked-toggle"]?.is_focused() || this.actionFocus["linked-more"]?.is_focused() ||
      LINKED_KEY_IDS.some(id => this.actionFocus[id]?.is_focused()) ||
      (this.readerIsFocused() && this.readerTextScope === "links");
  }

  linkedField(issue = this.model.details.get(this.issueActionKey())) {
    return Object.values(placedFields(issue, this.currentFieldLayout())).flat().find(f => f.id === "issuelinks");
  }

  syncLinkedFocus(cx = null, old = this.linkedSlots || []) {
    if (this.helpTopic || this.moreOpen || this.fieldEditor || this.setup || this.connectionSettings) {
      if (this.linkedFocusRecovery) this.linkedFocusRecovery.retain = false;
      return;
    }
    const issue = this.model.details.get(this.issueActionKey()), field = issue && this.linkedField(issue);
    const shown = field && this.linkedOpen && (field.section !== "details" || this.detailsOpen);
    const allRows = shown ? this.linkedRows(issue) : [], moreShown = shown && allRows.length > 5;
    const rows = allRows.slice(0, this.linkedAll ? 100 : 5);
    const changedFocus = old.some((id, i) => this.actionFocus[`linked-key-${i}`]?.is_focused() &&
      (id !== rows[i]?.fingerprint || !rows[i] || !issueLink(this.model.config.base, rows[i].key, this.model.config.projects)));
    const validText = rows.some(row => this.readerTextId(issue?.key, `linked-${row.identity}`) === this.readerTextBlock);
    const removedText = this.readerIsFocused() && this.readerTextScope === "links" && !validText;
    const removedControl = (!moreShown && this.actionFocus["linked-more"]?.is_focused()) ||
      (!shown && LINKED_KEY_IDS.some(id => this.actionFocus[id]?.is_focused()));
    const removedDisclosure = (!field || (field.section === "details" && !this.detailsOpen)) &&
      this.actionFocus["linked-toggle"]?.is_focused();
    if (changedFocus || removedText || removedControl || removedDisclosure) {
      if (!cx) {
        // Stock hosts reject focus mutations during render. The existing
        // native wake rechecks both the issue lease and current focus owner.
        const control = ["linked-toggle", "linked-more", ...LINKED_KEY_IDS].find(id => this.actionFocus[id]?.is_focused());
        const pending = this.linkedFocusRecovery;
        if (pending && (!this.issueContextCurrent(pending.context) || pending.control !== control ||
            (!control && pending.text !== this.readerTextBlock))) this.linkedFocusRecovery = null;
        this.linkedFocusRecovery ||= { context: this.issueContext(), slots: old, control, text: this.readerTextBlock };
      } else {
        this.releaseReaderTextFocus();
        const target = moreShown ? "linked-more" : field && (field.section !== "details" || this.detailsOpen) ? "linked-toggle"
          : field?.section === "details" ? "details-toggle" : null;
        (target ? this.actionFocus[target] : this.readerHandle).focus();
      }
    }
    if (!cx && this.linkedFocusRecovery) {
      const recovery = this.linkedFocusRecovery, control = recovery.control;
      const mounted = control === "linked-more" ? moreShown : control === "linked-toggle" ? field && (field.section !== "details" || this.detailsOpen)
        : rows.some(row => `linked-key-${row.slot}` === control && issueLink(this.model.config.base, row.key, this.model.config.projects));
      recovery.retain = !!control && this.issueContextCurrent(recovery.context) && this.actionFocus[control]?.is_focused() && !mounted;
    }
    this.linkedSlots = rows.map(row => row.fingerprint);
  }

  toggleLinked(cx, keyboard = false) {
    const issue = this.model.details.get(this.issueActionKey()), field = issue && this.linkedField(issue);
    if (this.closed || !field || (field.section === "details" && !this.detailsOpen)) return;
    const owned = this.linkedOwnsFocus();
    this.interact(); this.model.browse(); this.linkedOpen = !this.linkedOpen;
    if (this.linkedOpen) this.pendingReaderScroll = "linked";
    else {
      this.releaseReaderTextFocus();
      if (owned) this.actionFocus["linked-toggle"].focus();
    }
    if (keyboard) { this.model.enterReader(); this.issuesExpanded = false; this.typing = false; this.actionFocus["linked-toggle"]?.focus(); }
    cx.notify();
  }

  toggleLinkedAll(cx) {
    const issue = this.model.details.get(this.issueActionKey()), field = issue && this.linkedField(issue);
    if (this.closed || !field || !this.linkedOpen || (field.section === "details" && !this.detailsOpen) || this.linkedRows(issue).length <= 5) return;
    this.releaseReaderTextFocus(); this.model.browse(); this.linkedAll = !this.linkedAll;
    this.actionFocus["linked-more"].focus(); cx.notify();
  }

  openLinked(row, context, cx) {
    const field = this.linkedField();
    if (this.closed || !this.issueContextCurrent(context) || !this.issueActionKey() || !field || !this.linkedOpen ||
        (field.section === "details" && !this.detailsOpen) ||
        !this.linkedRows().slice(0, this.linkedAll ? 100 : 5).some(item => item.slot === row.slot && item.fingerprint === row.fingerprint)) {
      this.issueActionUnavailable(cx); return;
    }
    const config = this.model.config, url = issueLink(config.base, row.key, config.projects);
    if (!url) { this.issueActionUnavailable(cx); return; }
    this.releaseReaderTextFocus(); this.model.browse(); cx.open_url(url); cx.notify();
  }

  renderLinkedRows(rows, issue, t) {
    const content = v_flex().min_w(0).gap(8), context = this.issueContext();
    let group = null;
    for (const [index, row] of rows.entries()) {
      if (group !== row.group) {
        group = row.group;
        content.child(div().text_size(this.secondaryTextSize).font_semibold().line_height(1.3).text_color(t.muted).child(row.label));
      }
      const allowed = !!issueLink(this.model.config.base, row.key, this.model.config.projects);
      content.child(v_flex().id(`linked-row-${row.identity}`).min_w(0).gap(4)
        .when(index < rows.length - 1, el => el.pb(8).border_b(1).border_color(t.border))
        .child(h_flex().min_w(0).gap(8).items_center().flex_wrap()
          .child(allowed ? this.button(`linked-key-${row.slot}`, row.key, cx => this.openLinked(row, context, cx), t,
            { quiet: true, label: `${row.label}: Open ${row.key} in Jira`, help: `Open ${row.key} in Jira`, icon: "external-link" }).ml(-KEY_BUTTON_INSET).min_w(0).max_w(this.readerRegionWidth - this.contentInsetFor(this.readerRegionWidth) * 2 - 8)
            : div().min_w(0).child(row.key))
          // Linked rows are dense, so status keeps the quiet dot and muted
          // label rather than the reader's tinted chip; the dot still carries
          // the same role colour and hollow Done ring.
          .when(!!row.status, el => el.child(h_flex().id(`linked-status-${row.identity}`).min_w(0).gap(5).items_center()
            .child(this.statusDot(row.status, t))
            .child(div().min_w(0).text_size(this.metaTextSize).text_color(t.muted).child(this.statusText(row.status))))))
        .when(!allowed, el => el.child(div().text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child("Outside configured projects")))
        .when(!!row.summary, el => el.child(this.readerTextView(this.readerTextId(issue.key, `linked-${row.identity}`), row.summary, t,
          { scope: "links", size: this.secondaryTextSize, lineHeight: 1.45 }))));
    }
    return content;
  }

  renderLinked(field, issue, t) {
    const data = field.links, rows = this.linkedRows(issue);
    const count = data.truncated ? `${rows.length}+` : `${rows.length}`;
    const description = data.state !== "available" ? field.label : `${field.label} (${count})`;
    const note = text => div().text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child(text);
    const body = v_flex().min_w(0).gap(8);
    if (this.linkedOpen) {
      if (rows.length > 5) {
        // Keep the focusable native Button above either size of the list.
        // Stock 0.1.15's script Accordion binding drops labels and focus, so
        // use the same working Button pattern as Details/Comments instead.
        const trigger = this.button("linked-more", this.linkedAll ? "Show fewer" : `Show all ${rows.length}`, cx => this.toggleLinkedAll(cx), t,
          { quiet: true, label: this.linkedAll ? "Show fewer linked issues" : `Show all ${rows.length} linked issues` }).ml(-KEY_BUTTON_INSET);
        body.child(trigger).child(this.renderLinkedRows(rows.slice(0, this.linkedAll ? 100 : 5), issue, t));
      } else body.child(this.renderLinkedRows(rows, issue, t));
      if (data.state !== "available") body.child(note("Unavailable"));
      else if (!rows.length && !data.malformed) body.child(note("No linked issues"));
      if (data.malformed) body.child(note("Some links hidden."));
      if (data.truncated) body.child(note("More links in Jira."));
    }
    const trigger = this.button("linked-toggle", description, cx => this.toggleLinked(cx), t,
      { row: true, flushLeft: true, trailingKeycap: "L", active: this.linkedOpen, stateIcon: this.linkedOpen ? "chevron-down" : "chevron-right",
        label: `${this.linkedOpen ? "Hide" : "Show"} ${description}; ${this.linkedOpen ? "expanded" : "collapsed"}`, help: `${this.linkedOpen ? "Hide" : "Show"} ${field.label}` });
    return v_flex().id("reader-field-issuelinks").min_w(0).gap(8)
      .pt(field.section === "details" ? DETAILS_FIELD_GAP : READER_SECTION_GAP).border_t(1).border_color(t.border)
      // A collapsed Body disclosure is a row, not a section: the next rule needs the full section gap.
      .when(field.section === "body" && !this.linkedOpen && !this.denseSplit, el => el.pb(READER_SECTION_GAP - READER_GAP))
      .child(trigger).when(this.linkedOpen, el => el.child(body));
  }

  renderComments(issue, t, label, section = "body") {
    const count = issue.commentsTotal ?? issue.comments?.length ?? 0;
    return v_flex().id("reader-field-comments").min_w(0).gap(8)
      .pt(section === "details" ? DETAILS_FIELD_GAP : READER_SECTION_GAP).border_t(1).border_color(t.border)
      .when(section === "body" && !this.commentsOpen && !this.denseSplit, el => el.pb(READER_SECTION_GAP - READER_GAP))
      .child(this.button("comments-toggle", issue.commentsDeferred ? label : `${label} (${count})`, cx => this.toggleComments(cx), t, {
        row: true, flushLeft: true, trailingKeycap: "C", stateIcon: this.commentsOpen ? "chevron-down" : "chevron-right",
        active: this.commentsOpen, label: `${this.commentsOpen ? "Hide" : "Show"} ${issue.commentsDeferred ? "issue" : count} comments`,
        help: `${this.commentsOpen ? "Hide" : "Show"} comments (C)`,
      }))
      .when(this.commentsOpen, el => el.child(v_flex().gap(8)
        .when(issue.commentsDeferred && !issue.commentsError, section => section.child(this.pulseLoading(div()
          .text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child("Loading comments…"), !!issue.commentsLoading)))
        .when(!!issue.commentsError, section => section.child(h_flex().gap(8).items_center()
          .child(this.button("comments-retry", "Retry", cx => {
            this.loadComments(cx, true); this.actionFocus["comments-toggle"].focus(); cx.notify();
          }, t, { label: "Retry loading comments", help: "Retry loading comments" }))
          .child(div().flex_1().min_w(0).text_size(this.secondaryTextSize).line_height(1.5).text_color(t.blocked ?? t.muted)
            .child(issue.commentsError === "permission_denied" ? "Jira denied access to comments." : "Could not load comments."))))
        .when(!issue.commentsDeferred && !count, section => section.child(div()
          .text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child("No comments.")))
        .when(issue.commentsTotal > (issue.comments?.length || 0), section => section.child(div()
          .text_size(this.metaTextSize).line_height(1.5).text_color(t.muted)
          .child(issue.comments?.length ? "More in Jira."
            : `${issue.commentsTotal} ${issue.commentsTotal === 1 ? "comment" : "comments"} in Jira.`)))
        .children((issue.comments || []).map((comment, i) => {
          const [initial = "?"] = String(comment.author || "").trim();
          return v_flex().id(`comment-${i}`).min_w(0).gap(6)
            .when(i < issue.comments.length - 1, el => el.pb(10).border_b(1).border_color(t.border))
            .child(h_flex().min_w(0).gap(6).items_center()
              .child(div().size(20).min_w(20).min_h(20).flex_none().rounded(999).bg(t.raised || t.chrome)
                .border_1().border_color(t.border).flex().items_center().justify_center()
                .text_size(this.metaTextSize).font_semibold().text_color(t.muted).child(initial.toUpperCase()))
              .child(div().flex_1().min_w(0).text_size(this.secondaryTextSize).font_semibold().truncate().tooltip(comment.author).child(comment.author))
              .child(div().flex_none().text_size(this.metaTextSize).text_color(t.muted).child(displayDate(comment.created))))
            .child(this.readerTextView(this.readerTextId(issue.key, `comment-${i}-${this.commentHash(comment)}`),
              comment.body ?? "", t, { scope: "comments" }));
        }))));
  }

  issueKeyWidth(key, regionWidth = this.rowRegionWidth) {
    return Math.min(Math.ceil(key.length * this.secondaryTextSize * 0.63) + 8,
      Math.max(64, regionWidth - this.contentInsetFor(regionWidth) * 2 - (this.model.source === "manual" ? 64 : 96) - 6 - 36));
  }

  performResultAction(key, action, context, cx) {
    // A row owns its explicit key, not the selected issue or projection. Keep
    // source/connection boundaries even if the same key exists in both sources.
    const current = this.issueContext();
    if (!context || ["viewGeneration", "epoch", "source", "state", "surface", "surfaceRevision"].some(field => context[field] !== current[field]) ||
        !this.issuesExpanded || current.surface || !this.model.current?.keys.includes(key) ||
        !this.model.rows().includes(key) || !this.model.config ||
        parseIssueKey(this.model.config.base, key, this.model.config.projects) !== key) {
      this.issueActionUnavailable(cx, "That issue is no longer available. Try the action again."); return;
    }
    this.interact();
    if (action === "pin" || action === "unpin") {
      if (action === "unpin" && this.model.current.pinnedIssueKey !== key) {
        this.issueActionUnavailable(cx, "That issue is no longer pinned."); return;
      }
      if (action === "pin" && this.model.current.pinnedIssueKey === key) {
        this.issueActionUnavailable(cx, "That issue is already pinned."); return;
      }
      if (!this.model.toggleIssuePin(key)) {
        this.issueActionUnavailable(cx, "Issue pins require a terminal source."); return;
      }
      this.clearIssueActionNote();
    }
    else {
      const value = action === "copy-link" ? issueLink(this.model.config.base, key, this.model.config.projects) : key;
      if (!value) return;
      this.model.browse();
      this.copy(value, cx, action === "copy-link" ? "Issue link copied" : "Issue key copied", value, key, { local: true });
    }
    this.updateSelectedRows(cx); this.handle.focus(); cx.notify();
  }

  renderRowHoverActions(key, t, canPin, context, regionWidth = this.rowRegionWidth) {
    const pinned = this.model.current?.pinnedIssueKey === key;
    const link = issueLink(this.model.config.base, key, this.model.config.projects);
    const glyph = (name, icon, label, copied = false, active = false) => Button.new(`row-${name}-${key}`)
      .size(ICON_TARGET).min_w(ICON_TARGET).min_h(ICON_TARGET).p(0).flex_none().justify_center().items_center().rounded(6).tab_stop(false)
      .accessibility_label(label).tooltip(label).cursor_pointer().text_color(copied || active ? t.accent : t.muted)
      .on_mouse_down("left", (_event, cx) => {
        this.pointerPress(cx); this.pointerRowAction = true; this.rowPress = key; cx.stop_propagation();
      })
      .on_click((_event, cx) => {
        cx.stop_propagation();
        this.rowActions.push({ action: name === "pin" && pinned ? "unpin" : name, context, rowKey: key }); this.rowWake?.();
      })
      .when(!!icon, el => el.hover(item => item.bg(t.hover).text_color(copied || active ? t.accent : t.foreground))
        .child(svg(`${ROOT}/icons/${copied ? "check" : icon}.svg`).size(ICON_SIZE).flex_none()));
    const hoverRow = h_flex().id(`row-hover-${key}`).absolute().inset_0().px(this.contentInsetFor(regionWidth) - 1)
      .pt(this.compactChrome ? 2 : 0)
      .justify_end().items_start().opacity(0).hover(el => el.opacity(1))
      .child(glyph("copy-key", "copy", `Copy issue key ${key}`, this.copyNote === "Issue key copied" && this.copyValue === key))
      .child(glyph("copy-link", "link", `Copy link to ${key}`, this.copyNote === "Issue link copied" && this.copyValue === link))
      .when(canPin, el => el.child(glyph("pin", "pin", `${pinned ? "Unpin" : "Pin"} issue ${key}`, false, pinned)));
    return this.attachRowContextMenu(hoverRow, key, context);
  }

  renderIssueActions(t, queued = false, context = this.issueContext(), hovered = false, regionWidth = this.readerRegionWidth, rail = false, leading = null) {
    const s = this.model.current, selected = s?.selected, issue = this.model.details.get(selected), config = this.model.config;
    const link = config && selected && issueLink(config.base, selected, config.projects);
    const selectionExcluded = !this.issueActionKey();
    const keyCopied = this.copyNote === "Issue key copied" && this.copyValue === selected;
    const linkCopied = this.copyNote === "Issue link copied" && this.copyValue === link;
    const projection = queued && this.model.mode ? this.model.metadata.get(selected) : issue || this.model.metadata.get(selected);
    const fieldLayout = this.currentFieldLayout(), regions = placedFields(projection, fieldLayout);
    const inlineStatus = regions.header.find(field => field.id === "status" && field.label === "Status");
    const inlineStatusConfigured = fieldLayout.fields.some(field => field.id === "status" && field.label === "Status" && field.section === "header");
    const keyWidth = this.issueKeyWidth(selected, regionWidth);
    const act = (action, cx) => queued ? this.queueRowAction(action, context) : this.performIssueAction(action, cx);
    const actions = h_flex().id("jira-issue-action-buttons").flex_none().h(32).items_center()
      .child(this.button("quick-copy-key", "Copy key", cx => act("copy-key", cx), t, {
        icon: keyCopied ? "check" : "copy", iconOnly: true, focusLabel: "Copy key · Y",
        disabled: selectionExcluded, active: keyCopied,
        label: keyCopied ? `${selected} copied` : `Copy issue key ${selected}`,
        help: keyCopied ? "Key copied" : `Copy ${selected} (Y)`,
      }))
      .child(this.button("quick-copy-link", "Copy link", cx => act("copy-link", cx), t, {
        icon: linkCopied ? "check" : "link", iconOnly: true, focusLabel: "Copy link · Shift+Y",
        active: linkCopied, disabled: selectionExcluded || !link, label: linkCopied ? `Link to ${selected} copied` : `Copy link to ${selected}`,
        help: linkCopied ? "Link copied" : "Copy link (Shift+Y)",
      }))
      .when(this.model.source !== "manual", el => el.child(this.toggle("quick-pin", "", s?.pinnedIssueKey === selected,
        (value, cx) => {
          const intent = value ? "pin-issue" : "unpin-issue";
          if (this.issuesExpanded) this.queueRowAction(intent, this.issueContext());
          else this.performIssueAction(intent, cx);
        },
        t, `${s?.pinnedIssueKey === selected ? "Unpin" : "Pin"} issue ${selected}`,
        s?.pinnedIssueKey === selected ? "Unpin issue (P)" : `Pin issue (P)${s?.pinnedIssueKey ? ` · replaces ${s.pinnedIssueKey}` : ""}`,
        selectionExcluded || !this.model.source, { icon: "pin", iconOnly: true, focusLabel: `${s?.pinnedIssueKey === selected ? "Unpin issue" : "Pin issue"} · P` })));
    // The reader title is a stretching v_flex, so the row fills it and its
    // negative right margin reaches the trailing icon edge. The queued row
    // caller is an h_flex that would shrink it, so that one keeps w_full.
    return h_flex().id("jira-issue-actions").when(queued, el => el.w_full()).min_w(0).h(this.resultHeaderHeight).mr(-TRAILING_ICON_INSET).items_center().line_height(1.4)
      .when(!!leading, el => el.child(leading.flex_none()))
      .child(h_flex().id("jira-issue-identity").flex_1().min_w(0).items_center()
        .child(h_flex().id("jira-issue-key-slot").min_w(0).h(this.resultHeaderHeight).items_center()
          .when(inlineStatusConfigured, el => el.flex_none().w(keyWidth))
          .when(!inlineStatusConfigured, el => el.flex_1())
          .child(this.button("open", div().min_w(0).truncate()
            .when(!selectionExcluded && !!link && !this.demo, el => el.cursor_pointer()).child(selected), cx => act("open", cx), t, {
            quiet: true, disabled: selectionExcluded || !link || this.demo, label: `Open ${selected} in Jira`,
            help: `Open ${selected} in Jira (⌘/Ctrl+Enter)`,
          }).flex_none().min_w(0).max_w(keyWidth + KEY_BUTTON_INSET)
            .min_h(this.resultHeaderHeight).h(this.resultHeaderHeight).ml(-KEY_BUTTON_INSET).px(KEY_BUTTON_INSET - 1).py(3).text_size(this.secondaryTextSize).font_family(this.monoFont).font_medium().text_color(t.accent)))
        .when(inlineStatusConfigured, el => el.child(inlineStatus
          ? this.renderHeaderField(inlineStatus, t, false, rail ? this.secondaryTextSize : this.metaTextSize, rail).flex_1().ml(6)
          : div().flex_1().min_w(0))))
      .child(actions);
  }

  rowActionOwnsFocus() {
    return ["open", "quick-copy-key", "quick-copy-link", "quick-pin"]
      .some(id => this.actionFocus[id].is_focused());
  }

  // Native buttons activate themselves on Enter/Space. Root key handlers must
  // stay out of the way while one owns focus.
  nativeActionFocused(ids) {
    return ids.some(id => this.actionFocus[id]?.is_focused());
  }

  renderSelectedIssueRow(context, hovered = false) {
    const key = context.key, row = this.model.metadata.get(key), t = theme();
    if (!this.issueContextCurrent(context) || !this.issuesExpanded || !this.issueActionKey()) return div().h(this.issueRowHeight);
    // Split keeps one owner for the copy/open/pin controls: the reader title
    // row. The rail row stays a quiet index, so the two columns never mount the
    // same native action id twice.
    const split = this.presentation === "split";
    const meta = this.compactChrome ? null : this.rowMetaLine(key, t);
    const identity = split
      ? h_flex().id(`issue-identity-${key}`).flex_1().min_w(0).gap(6).items_center()
        .child(div().id(`issue-key-${key}`).flex_none().min_w(0).w(this.issueKeyWidth(key)).pr(KEY_BUTTON_INSET)
          .truncate().text_size(this.secondaryTextSize).font_family(this.monoFont).font_medium().text_color(t.accent).child(key))
        .child(div().flex_1().min_w(0).when(!!row?.status, el => el.child(this.statusLabel(row.status, t, { quiet: true,
          size: this.secondaryTextSize,
        }).tooltip(`Status: ${row.status}`))))
      : this.renderIssueActions(t, true, context, hovered, this.readerRegionWidth, true);
    const selectedRowEl = this.resultRow(v_flex().id("jira-selected-result"), t).bg(t.selected)
      .on_mouse_down("left", () => { this.pointerRowAction = true; });
    this.attachRowContextMenu(selectedRowEl, key, context);
    return selectedRowEl
      .child(h_flex().id(`issue-title-${key}`).w_full().h(this.issueIdentityHeight).min_w(0).items_center()
        .child(identity))
      .child(this.resultSummary(key, row, true, t))
      .when(!!meta, el => el.child(meta));
  }

  renderSearch(t) {
    const remote = this.model.mode === "text", input = this.searchInput();
    const focused = remote ? this.formInputFocus === input : this.typing;
    const label = remote ? "Search Jira: words or issue key" : this.model.mode ? "Filter loaded results locally"
      : "Filter detected or loaded Jira issues, or look up a Jira key or URL directly";
    return h_flex().id("search").w_full().min_w(0).h(this.filterHeight).min_h(this.filterHeight).pl(8).gap(4).items_center().bg(t.input || t.surface).rounded(6).border_1().overflow_hidden()
      .border_color(focused ? t.accent : t.border).cursor_text()
      .tooltip(remote ? "Search Jira. Enter submits" : this.model.mode ? "Filter loaded results locally"
        : "Filter loaded issues locally. Enter looks up a Jira key or URL")
      .child(svg(`${ROOT}/icons/search.svg`).id("jira-filter-icon").size(ICON_SIZE).flex_none().text_color(t.muted))
      // The mode word stays visible after typing starts, so the same input
      // never hides whether it filters loaded rows or searches Jira.
      .child(div().id("jira-search-mode").flex_none().text_size(this.metaTextSize).font_medium().text_color(t.muted)
        .child(remote ? "Search" : "Filter"))
      .child(Input.new(input).id("jira-query-input").accessibility_label(label).flex_1().min_w(0).h(this.filterHeight - 2).text_color(t.foreground))
      .when(remote && (!input.value() || focused), el => el.child(div().id("jira-submit-keycap").flex_none()
        .mr(input.value() ? 0 : TRAILING_ICON_INSET).child(this.keycap("↵", t))))
      .when(!remote && !input.value() && !focused, el => el.child(div().id("jira-filter-keycap").flex_none().mr(TRAILING_ICON_INSET).child(this.keycap("/", t))))
      .when(!!input.value(), el => el.child(this.button(remote ? "clear-search" : "clear-filter", "×", cx => {
        if (!remote) return this.clearFilter(cx);
        // Clearing the draft never clears retained results or submits a request.
        this.model.draft = ""; this.discoveryInput.set_value(""); this.discoveryInput.focus(); cx.notify();
      }, t, { icon: "close", iconOnly: true, label: remote ? "Clear Jira search" : "Clear issue filter",
        focusLabel: remote ? "Clear search" : "Clear filter", help: remote ? "Clear search" : "Clear filter" })));
  }

  readerHeaderFields(fields) {
    // The default status belongs beside the key. Custom labels and placement
    // keep their configured header/body/details behavior.
    return fields.filter(field => !(field.id === "status" && field.label === "Status"));
  }

  // Card's default layout leaves Header empty: Status moved to the identity
  // row and the remaining fields are Details. Fall back to the three metadata
  // values that make the card useful at a glance, never repeating Status.
  cardMetaFallback(issue) {
    const metadata = Array.isArray(issue?.metadata) ? issue.metadata : [];
    const values = [];
    for (const id of ["assignee", "priority", "updated"]) {
      const value = metadata.find(field => field?.id === id)?.value;
      if (value === null || value === undefined || typeof value === "object") continue;
      const text = displayDate(String(value)).replace(/\s+/g, " ").trim();
      // Freshness already carries the fetch stamp. Label the issue's own
      // update date so the line never shows two unlabelled dates.
      if (text) values.push(id === "updated" ? `Updated ${text}` : text);
    }
    return values.slice(0, 3);
  }

  freshnessHeightFor(width) {
    const available = width - this.contentInsetFor(width) * 2 - 28;
    const fit = this.compactFreshnessFor(width) ? FRESHNESS_COMPACT_EM : FRESHNESS_FULL_EM;
    const lines = available < this.metaTextSize * fit ? 2 : 1;
    return Math.max(this.denseSplit ? 18 : 24, Math.ceil(this.metaTextSize * 1.5) * lines);
  }
  freshnessHeight() { return this.freshnessHeightFor(this.width); }

  peekFixedHeight() {
    const listVisible = this.issuesExpanded || !this.model.current?.selected;
    // Only Stack and Split reach this budget; both scroll header fields with
    // the reader, so the reader grid never reserves a fixed height here.
    return this.headerHeight + this.footerHeight + this.controlRowHeight + 16
      + (listVisible ? this.filterHeight + 16 : 0)
      + (this.model.pinned ? Math.ceil(settings().ui_font_size * 1.5) : 0)
      + (this.model.current?.selected ? (listVisible && this.model.rows().includes(this.model.current.selected) ? 12 : this.resultHeaderHeight + 12)
        + READER_SECTION_GAP
        + this.freshnessHeight() : 0);
  }

  // The Split rail owns its navigation, filter and footer; the remainder is the
  // scrolling list. Short chrome reduces the row budget and its own padding,
  // but not the control heights.
  get railFooterHeight() { return this.denseSplit ? 24 : this.controlRowHeight; }
  splitRailChromeHeight() {
    const pinned = this.model.pinned && !!this.model.source && this.model.source !== "manual";
    const error = !!this.lookupError, line = Math.ceil(this.secondaryTextSize * 1.5);
    // The lookup-error row carries a normal Dismiss target, not one text line.
    const errorHeight = error ? Math.max(line, this.controlRowHeight) : 0;
    const children = 1 + (pinned ? 1 : 0) + 1 + (error ? 1 : 0);
    return this.railChromeTop * 2 + this.controlRowHeight + (pinned ? line : 0) + this.filterHeight + errorHeight
      + Math.max(0, children - 1) * 8 + this.railFooterHeight;
  }
  splitRailSpaceAfterChrome() {
    return this.height - this.headerHeight - this.footerHeight - this.splitRailChromeHeight();
  }
  splitListHeightLimit() {
    return Math.max(0, this.splitRailSpaceAfterChrome());
  }

  finishListResize(cx) {
    const resize = this.listResize;
    if (!resize) return;
    this.listResize = null;
    this.listEdgeHover = false;
    // A release at the press point keeps the previous choice, even when the
    // visible list was temporarily clamped smaller by a filter.
    if (resize.moved && resize.height !== resize.start) this.listHeightPx = resize.height;
    cx.notify();
  }

  dragListResize(e, cx) {
    if (!this.listResize) return;
    const zoom = Number(settings().zoom) || 1;
    const delta = (e.position.y - this.listResize.y) / zoom;
    // A click at the bottom edge of a short filtered list must not replace
    // the chosen height with the temporary count-clamped height.
    if (!this.listResize.moved && Math.abs(delta) < RESIZE_DRAG_THRESHOLD) return;
    this.listResize.moved = true;
    // The choice keeps its full one-to-four-row range while fewer matches
    // are shown; only the rendered list shrinks to the available rows.
    const height = Math.max(this.listResize.minimum * this.issueRowHeight + 2,
      Math.min(this.listRowBudget * this.issueRowHeight + 2, this.listResize.start + delta));
    if (height !== this.listResize.height) {
      this.listResize.height = height;
      cx.notify();
    }
  }

  // Paging and the automatic viewport share one complete-row budget.
  splitListMetrics(count) {
    const rowHeight = this.issueRowHeight;
    const limit = Math.max(0, this.splitListHeightLimit());
    // Below one complete row plus its border there is no honest viewport. Do
    // not paint a sliver or claim a page that cannot be fully read.
    if (limit < rowHeight + 2) return { rows: 0, height: 0 };
    const visibleCount = this.model.current?.presentation?.viewportCount || count;
    const rows = Math.min(visibleCount, this.listRowBudget,
      Math.floor(Math.max(0, limit - 2) / rowHeight));
    const full = rows * rowHeight + 2;
    return { rows, height: Math.min(full, limit) };
  }
  issueListHeight(count) {
    if (!count) return 0;
    const rowHeight = this.issueRowHeight;
    const minimum = count > 1 && this.model.rows().includes(this.model.current?.pinnedIssueKey) ? 2 : 1;
    const split = this.presentation === "split", budget = this.listRowBudget;
    if (this.listHeightPx) {
      const chosen = Math.max(minimum * rowHeight + 2,
        Math.min(Math.min(count, budget) * rowHeight + 2, this.listHeightPx));
      return split ? Math.min(chosen, this.splitListHeightLimit()) : chosen;
    }
    if (split) return this.splitListMetrics(count).height;
    const available = this.height - this.peekFixedHeight() - Math.max(96, Math.ceil(settings().ui_font_size * 4.65)) - 2;
    const page = Math.max(minimum, Math.min(this.model.current?.presentation?.viewportCount || count,
      this.height < 500 ? 2 : budget, Math.floor(available / rowHeight)));
    return page * rowHeight + 2;
  }
  issuePageSize(count) {
    if (this.presentation === "split" && !this.listHeightPx) return this.splitListMetrics(count).rows;
    return Math.max(1, Math.floor((this.issueListHeight(count) - 2) / this.issueRowHeight));
  }

  // Guard is a resize target, not a reader. It reports the count and the
  // selected identity, then explains the size that restores Stack. Rendering
  // reads session state only: no selection, filter, expansion or fetch.
  renderGuard(root, t) {
    const s = this.model.current, config = this.model.config;
    const count = s?.keys.length || 0, selected = s?.selected || null;
    const unit = settings().ui_font_size;
    const minimum = `${Math.ceil(18 * unit)} × ${Math.ceil(15 * unit)}`;
    // The count, key and status form one group centred in the available body,
    // so a tall narrow dock does not leave a stripe of dead space at the top.
    // The resize hint stays anchored to the bottom edge with its own padding.
    const group = v_flex().id("jira-guard-group").flex_1().min_h(0).min_w(0).w_full().justify_center().gap(4)
      .child(div().id("jira-guard-count").text_size(this.readerTitleSize).line_height(1.25)
        .font_semibold().child(`${count} ${count === 1 ? "issue" : "issues"}`));
    if (!config) {
      group.child(div().id("jira-guard-connect").text_color(t.muted).child("Connect Jira"))
        .child(this.button("guard-setup", "Set up Jira", cx => this.openSetup(cx), t,
          { primary: true, label: "Set up a Jira connection" }));
    } else if (!selected) {
      group.child(div().id("jira-guard-empty").text_color(t.muted).child("No issue selected"));
    } else {
      const status = this.model.metadata.get(selected)?.status || this.model.details.get(selected)?.status || "";
      group.child(div().id("jira-guard-key").tooltip(selected).w_full().min_w(0).truncate().font_family(this.monoFont)
        .text_size(this.bodyTextSize).line_height(1.3).text_color(t.accent).child(selected))
        .child(this.statusLabel(status, t, { placeholder: "No status" }).id("jira-guard-status").w_full());
    }
    const body = v_flex().id("jira-guard-body").flex_1().min_h(0).min_w(0).w_full().overflow_hidden()
      .px(this.contentInset).pt(8).pb(12)
      .child(group)
      .child(div().id("jira-guard-hint").tooltip("Widen or raise the panel to show issue controls").w_full().min_w(0).flex_none().text_size(this.metaTextSize)
        .text_color(t.muted).line_height(1.4).child(`Resize to at least ${minimum}`));
    return root.child(body);
  }

  // Card is one issue, not a clipped Stack. It shows the selected issue, or
  // the first current match when nothing is selected, without changing that
  // selection. Actions keep the reader lease through performIssueAction.
  renderCard(root, t) {
    const s = this.model.current, config = this.model.config;
    const dense = this.height < 19 * settings().ui_font_size;
    const tight = this.height < 17 * settings().ui_font_size;
    // Tight Cards leave room for the shortcut hint below the action row.
    const body = v_flex().id("jira-card-body").flex_1().min_h(0).min_w(0).w_full().overflow_hidden()
      .px(this.cardInset).pt(tight ? 3 : dense ? 4 : 10).pb(tight ? 4 : dense ? 6 : 12)
      .gap(tight ? 1 : dense ? 4 : 6);
    if (!config) {
      if (this.loading) return root.child(body.child(this.pulseLoading(div().id("card-loading").text_color(t.muted).child("Loading…"))));
      const failed = !!this.error && this.error !== "configuration_missing";
      body.child(div().id("card-connect").font_semibold().child(failed ? "Jira unavailable" : "Connect Jira"));
      if (failed) {
        body.child(div().id("card-error").text_color(t.muted).line_height(1.4)
          .child(MESSAGES[this.error] || MESSAGES.connection_failed))
          .child(this.button("card-reconnect", "Retry", cx => this.connect(cx), t,
            { primary: true, label: "Retry connecting to Jira", help: "Retry connecting to Jira" }));
      } else {
        body.child(this.button("card-setup", "Set up Jira", cx => this.openSetup(cx), t, { primary: true }))
          .child(this.button("card-choose-config", "Choose folder…", cx => this.chooseConfig(cx), t, {
            label: "Choose Jira Peek configuration folder", help: "Choose configuration folder",
          }));
      }
      return root.child(body);
    }

    const selected = s?.selected, key = selected || this.model.rows()[0] || null;
    if (!key) return root.child(body.child(div().id("card-empty").text_color(t.muted).child("No issue selected")));
    const issue = this.model.details.get(key), row = this.model.metadata.get(key);
    const actionable = this.issueActionKey();
    const link = actionable && issueLink(config.base, actionable, config.projects);
    const status = issue?.status || row?.status || "";
    const summary = issue?.summary || row?.summary || "";
    const pinned = !!s?.pinnedIssueKey && s.pinnedIssueKey === actionable;
    const keyCopied = this.copyNote === "Issue key copied" && this.copyValue === actionable;
    const identityHeight = tight ? 24 : dense ? Math.min(this.resultHeaderHeight, 28) : this.resultHeaderHeight;
    // Narrow cards keep all three 32px targets in one row by dropping the two
    // secondary labels; 300x250 and wider keeps the board's text actions.
    const iconActions = this.width < 22 * settings().ui_font_size;
    const busy = this.request?.phase === "issue" && this.request.key === key;
    const failed = this.model.failures.has(key);
    // Open is the primary action only when it can actually run. Demo and
    // unresolved issues promote Copy key instead and leave Open quiet.
    const openPrimary = !!actionable && !!link && !this.demo;
    // The compact stamp is fixed-width; add the "Fetched" label only when the
    // card is wide enough that it cannot truncate the UTC date/year.
    const fetchedStamp = issue ? this.freshnessLabel(issue, true) : "Details not loaded";
    const freshness = busy ? (issue ? "Refreshing…" : "Loading…")
      : issue ? (this.width >= 22 * settings().ui_font_size ? `Fetched ${fetchedStamp}` : fetchedStamp)
        : "Details not loaded";
    body.child(h_flex().id("card-identity").w_full().min_w(0).h(identityHeight).items_center().gap(8)
      .child(div().id("card-issue-key").tooltip(key).flex_none().min_w(0).max_w("60%").truncate().font_family(this.monoFont)
        .text_size(settings().ui_font_size).text_color(t.accent).child(key))
      .child(this.statusLabel(status, t, { placeholder: "No status" }).id("card-issue-status").flex_1()
        .when(!!status, el => el.tooltip(`Status: ${status}`))))
      .child(div().id("card-issue-title").w_full().min_w(0).flex_none().font_semibold()
        .text_size(this.readerTitleSize)
        .when(this.height < 18.5 * settings().ui_font_size, el => el.truncate())
        .when(this.height >= 18.5 * settings().ui_font_size, el => el.line_height(1.25)
          // A capped measure breaks a two-line title before its last word can
          // orphan on a line of its own.
          .max_w(18 * settings().ui_font_size)
          .max_h(Math.ceil(this.readerTitleSize * 1.25 * 2)).overflow_hidden())
        .when(!!summary, el => el.tooltip(summary)).child(summary || "No title"));
    if (failed) {
      body.child(h_flex().id("card-freshness-row").w_full().min_w(0).gap(8).items_center()
        .child(div().id("card-freshness").flex_1().min_w(0).truncate().text_size(this.metaTextSize)
          .text_color(t.blocked).child(this.model.denied.has(key) ? "No access" : issue ? "Refresh failed" : "Could not load issue"))
        .child(this.button("card-retry", "Retry", cx => this.retryCardIssue(key, cx), t,
          { quiet: true, disabled: !selected, label: selected ? `Retry loading ${key}` : "Retry; select an issue first",
            help: "Retry loading issue" })));
    } else {
      body.child(this.pulseLoading(div().id("card-freshness").w_full().min_w(0).flex_none().truncate()
        .text_size(this.metaTextSize).text_color(t.muted).child(freshness), busy));
    }
    // One quiet line, not a header-field grid: configured header values first,
    // then the issue's own assignee, priority and update stamp when the default
    // layout leaves Header empty. Status stays on the identity row only.
    const dateFields = new Set(["created", "updated", "duedate", "resolutiondate"]);
    const configuredMeta = placedFields(issue, this.currentFieldLayout()).header
      .filter(field => field.id !== "status").slice(0, 3)
      .map(field => {
        const text = displayDate(field.value).replace(/\s+/g, " ");
        return dateFields.has(field.id) ? `${field.label} ${text}` : text;
      });
    const meta = configuredMeta.length ? configuredMeta : this.cardMetaFallback(issue);
    if (meta.length) body.child(div().id("card-meta").w_full().min_w(0).flex_none().truncate()
      .text_size(this.metaTextSize).text_color(t.muted).tooltip(meta.join(" · ")).child(meta.join(" · ")));
    body.child(h_flex().id("card-actions").w_full().min_w(0).min_h(this.resultHeaderHeight).items_center().gap(8)
      .mt(tight ? 1 : 4)
      .child(this.button("card-open", "Open in Jira", cx => this.performIssueAction("open", cx), t, {
        primary: openPrimary, icon: "external-link", disabled: !actionable || !link || this.demo,
        // A disabled Open is a placeholder, not a competing outlined target.
        quiet: !openPrimary,
        label: actionable ? `Open ${actionable} in Jira` : "Open in Jira; select an issue first",
        help: actionable && link ? `Open ${actionable} in Jira (⌘/Ctrl+Enter)` : "Open in Jira",
      }))
      // Trailing pair owns the card's right edge. The flexible spacer removes
      // the dead gutter when the three targets are narrower than the measure.
      .child(div().id("card-action-spacer").flex_1().min_w(0))
      .child(this.button("card-copy-key", iconActions ? "" : keyCopied ? "Copied" : "Copy key",
        cx => this.performIssueAction("copy-key", cx), t, {
          quiet: openPrimary || !actionable, active: openPrimary ? keyCopied : !!actionable,
          disabled: !actionable,
          iconOnly: iconActions, icon: iconActions ? (keyCopied ? "check" : "copy") : "",
          focusLabel: "Copy key",
          label: keyCopied ? `${actionable} copied` : actionable ? `Copy issue key ${actionable}` : "Copy key; select an issue first",
          help: keyCopied ? "Key copied" : "Copy issue key",
        }))
      .child(this.button("card-pin", iconActions ? "" : pinned ? "Unpin" : "Pin",
        cx => this.performIssueAction(pinned ? "unpin-issue" : "pin-issue", cx), t, {
          quiet: true, active: pinned, iconOnly: iconActions, icon: iconActions ? "pin" : "",
          disabled: !actionable || !this.model.source || this.model.source === "manual",
          focusLabel: pinned ? "Unpin issue" : "Pin issue",
          label: `${pinned ? "Unpin" : "Pin"} issue ${actionable || key}`,
          help: pinned ? "Unpin issue (P)" : "Pin issue (P)",
        })));
    // Advertise only what this surface implements: I moves to the next match
    // and Enter opens it in Jira. There is no filter, list or n/N position.
    // Follow the Open action's own gate: a demo or unresolved issue cannot
    // open, so the hint advertises only I then.
    // A failed 250px card needs its Retry row; the browsing hint is the first
    // thing to fold rather than clip through the bottom edge.
    if (this.model.rows().length && !(failed && this.height < 20 * settings().ui_font_size)) {
      const hint = h_flex().id("card-hint").w_full().min_w(0).flex_none().mt_auto().gap(6).items_center()
        .text_size(this.secondaryTextSize).text_color(t.muted)
        .child(this.keycap("I", t, dense)).child(div().child("next"));
      if (actionable && link && !this.demo) {
        hint.child(this.keycap("Enter", t, dense)).child(div().min_w(0).truncate().child("open in Jira"));
      }
      body.child(hint);
    }
    return root.child(body);
  }

  renderPeek(root, t, sourceLabel) {
    // Card and Guard are separate surfaces, not a shortened Stack: neither
    // mounts the filter, list, reader or the shared footer.
    if (this.presentation === "guard") return this.renderGuard(root, t);
    if (this.presentation === "card") return this.renderCard(root, t);
    const s = this.model.current, config = this.model.config;
    const split = this.presentation === "split";
    const stack = this.presentation === "stack";
    // Stack and Split scroll configured header fields with the reader. Card and
    // Guard return above with their own single-issue or resize surface.
    const scrollReader = stack || split;
    const rows = this.model.rows(), selected = s?.selected, issue = this.model.details.get(selected);
    const compact = this.model.compactSlots(), context = this.issueContext();
    const link = config && selected && issueLink(config.base, selected, config.projects);
    const issueBusy = this.request?.phase === "issue" && this.request.key === selected;
    const issueDebounced = !!this.previewWait && this.previewWait.state === s && this.previewWait.key === selected;
    const issueQueued = !!selected && !issue && !this.model.failures.has(selected) && !!this.request && !issueBusy;
    const refreshQueued = !!selected && !!issue && this.forceKey === selected && !issueBusy;
    const issueFailed = !!selected && this.model.failures.has(selected);
    const issueWaiting = !!selected && !issue && !issueFailed && !issueBusy && !issueQueued && this.now() < this.model.retryAfter;
    const countDescription = `${rows.length} issues shown of ${s?.keys.length || 0} discovered; search checks keys and fields loaded so far.`;
    const listVisible = !this.linkPreview && (this.issuesExpanded || !selected);
    const minimumListRows = compact.length > 1 && compact[0]?.key === s?.pinnedIssueKey ? 2 : 1;
    const listHeight = this.listResize ? this.listResize.height : this.issueListHeight(compact.length);
    // Split never puts the reader below the list in one scroll surface; both
    // columns scroll independently. Stack keeps today's short-panel fallback.
    const singleScroll = !split && (this.height < 380 || (!!selected && this.height < this.peekFixedHeight()
      + Math.max(96, Math.ceil(settings().ui_font_size * 4.65)) + (compact.length && listVisible
        ? ((this.listHeightPx || this.listResize) ? listHeight : this.issueRowHeight * minimumListRows + 2) : 0)));
    if (singleScroll) root.overflow_y_scrollbar();
    // Title and freshness measure the reader's own column, not the panel.
    const railVisible = split && listVisible;
    const regionWidth = split ? (railVisible ? this.readerWidth : Math.min(this.width, readerMaxWidth(settings().ui_font_size)))
      : this.width;
    const regionInset = this.contentInsetFor(regionWidth);
    const selectionExcluded = !!selected && !this.issueActionKey();
    // Split keeps the copy/open/pin controls in the reader title; its rail row
    // is a quiet index. Other modes keep the selected row as the sole owner.
    const rowOwnsActions = !split && listVisible && rows.includes(selected);
    if (!config || !compact.length || !listVisible) {
      this.resultActionIndices = []; this.resultActionKeys = []; this.fixedActionKey = null;
    }
    this.refreshSelectedRow();
    if (rowOwnsActions) {
      for (const [id, label] of [["quick-copy-key", "Copy key · Y"], ["quick-copy-link", "Copy link · Shift+Y"],
        ["quick-pin", s?.pinnedIssueKey === selected ? "Unpin issue · P" : "Pin issue · P"], ["quick-refresh", "Refresh · R"]])
        if (this.actionFocus[id].is_focused()) this.focusCaption = label;
    }
    if (!config) {
      const missing = this.error === "configuration_missing";
      const connect = v_flex().flex_1().min_h(0).min_w(0).p(16).gap(12)
        .child(this.pulseLoading(div().font_semibold().child(this.loading ? (this.clearing ? "Clearing cache…" : "Connecting to Jira…")
          : this.linkPreview ? "Could not open issue" : this.error && !missing ? "Connection needs attention" : "Connect Jira"), !!this.loading))
        .when(!this.loading, el => el.child(div().text_color(t.muted).child(MESSAGES[this.error] || MESSAGES.configuration_missing)))
        .when(!this.loading && !this.linkPreview, el => el.child(this.button("setup-open", "Set up Jira", cx => this.openSetup(cx), t, { primary: true })))
        .when(!this.loading && !this.linkPreview, el => el.child(this.button("choose-config", "Choose configuration folder…", cx => this.chooseConfig(cx), t, {
          label: "Choose Jira Peek configuration folder", help: "Choose configuration folder",
        })))
        .when(!this.loading && !this.linkPreview && !!this.error && !missing, el => el.child(this.button("reconnect", "Reconnect", cx => this.connect(cx), t, {
          label: "Reconnect to Jira", help: "Reconnect to Jira",
        })))
        .when(!this.loading && !!this.note, el => el.child(h_flex().gap(8).items_start().role("alert")
          .accessibility_label(this.note)
          .child(div().flex_1().min_w(0).text_color(t.blocked).child(this.note))
          .child(this.button("dismiss-note", "Dismiss", cx => { this.dismissAlert(); cx.notify(); }, t, {
            label: "Dismiss connection message", help: "Dismiss message",
          }))));
      // Split's body is a row; a disconnected panel still reads as one column.
      if (!split) return root.when(this.issuesExpanded, el => el.child(div().px(10).py(5).child(this.renderSearch(t)))).child(connect);
      return root.child(v_flex().w_full().flex_1().min_h(0).min_w(0)
        .when(this.issuesExpanded, el => el.child(div().px(10).py(5).child(this.renderSearch(t))))
        .child(connect));
    }

    // One rail builder feeds both presentations: Stack mounts it above the
    // results, Split mounts it as the fixed left column. Split moves the +new
    // control to the quiet rail footer so the top row keeps Issues and source.
    const compactSplitFooter = split && listVisible && this.splitRailSpaceAfterChrome() < 0;
    const unseen = this.renderRailUnseen(t, this.denseSplit || compactSplitFooter);
    const railChrome = this.renderRailChrome(t, sourceLabel, {
      listVisible, unseen: split ? null : unseen,
      inset: split ? this.contentInsetFor(this.railWidth) : this.contentInset,
    });
    if (!split && !this.linkPreview) root.child(railChrome);

    const results = v_flex().id("issue-list").relative().flex_1().min_h(0).min_w(0).overflow_x_hidden()
      .when(split, el => el.flex_none())
      .when(singleScroll, el => el.flex_none().h_auto().pb(SINGLE_SCROLL_BOTTOM_GAP))
      .role("group").accessibility_label(`Filtered issues; ${rows.length} matching results`)
      .track_focus(this.handle).tab_index(0).tab_stop(listVisible)
      .on_scroll_wheel((_e, cx) => {
        this.rowPress = null;
        const following = this.model.current?.follow;
        this.interact(); this.model.browse();
        const actionFocused = this.rowActionOwnsFocus();
        if (actionFocused) this.handle.focus();
        if (following || actionFocused) cx.notify();
      })
      .on_key_down((e, cx) => {
        if (!this.handle.is_focused() || this.hasKeyModifiers(e)) return;
        const key = String(e.key || "").toLowerCase();
        if (key === "enter") {
          const target = this.issueActionKey() || this.model.rows()[0];
          if (target) this.select(target, cx);
        } else if (["up", "arrowup", "down", "arrowdown", "pageup", "pagedown", "home", "end"].includes(key)) this.navigateResults(key, cx);
        else return;
        cx.stop_propagation();
      });
    let listGrip = null;
    if (this.collectionBodyEmpty()) {
      const collectionEmpty = this.model.mode ? this.collectionEmptyState() : null;
      const emptyTitle = collectionEmpty?.title ?? (s?.baselinePending ? "Clearing list…" : s?.cleared ? "List cleared · waiting for new issues" : s?.error ? "Terminal unavailable" : s?.query ? "No matches" : this.model.source ? "No Jira issues detected" : "No terminal selected");
      // A Search or My work state owns its detail, even when it has none.
      const emptyDetail = collectionEmpty ? collectionEmpty.detail || "" : (s?.screenLimited ? "Screen too busy. Use Read history or enter a key."
        : s?.baselinePending ? s.error
        : s?.cleared ? "Scan screen or Read history to restore."
        : s?.error
        ? `${s.error} Enter a key to look it up.`
        : s?.query
          ? "Try another filter or enter a key."
          : this.model.source
            ? config.interval > 0 ? "Keys from this terminal appear here." : "Enter a key or scan the screen."
            : "Focus a terminal or enter a key.");
      const canScanEmpty = !this.model.mode && !s?.baselinePending && !s?.cleared && !s?.error && !s?.query && this.optionAvailability().scan;
      const emptyLoading = (!!this.model.mode && this.model.status === "loading") || !!s?.baselinePending;
      const emptyBox = this.pulseLoading(this.message(emptyTitle, emptyDetail, t, collectionEmpty?.tone === "failure").flex_1().min_h(0), emptyLoading);
      if (canScanEmpty) emptyBox.child(h_flex().items_center()
        .child(this.button("empty-scan", "Scan screen", cx => this.scan(cx, { bypass: true }), t, {
          quiet: true, label: "Scan current terminal screen for issue keys", help: "Find keys on screen",
        }).ml(-4)));
      results.child(emptyBox);
    } else if (compact.length && listVisible) {
      const activeKeys = new Set(rows), compactActive = compact.filter(slot => activeKeys.has(slot.key));
      const sticky = compact[0]?.key === s?.pinnedIssueKey ? compact[0] : null;
      const scrollable = sticky ? compact.slice(1) : compact;
      this.fixedActionKey = sticky?.key;
      this.resultActionKeys = scrollable.map(slot => slot.key);
      this.resultActionContext = context;
      const actionIndex = new Map(scrollable.map((slot, index) => [slot, index]));
      const itemKeys = scrollable.map(slot => `${context.projection ?? "following"}/${slot.id}`);
      const slotById = new Map(scrollable.map((slot, index) => [itemKeys[index], slot]));
      const viewport = { state: s, projection: context.projection, range: { start: 0, end: 0 } };
      this.resultsViewport = viewport;
      // Herdr can retire a child between the panel render and a deferred
      // layout pass. One failed mount otherwise drops the entire visible range.
      // Keep the plain row and let the native wake rebuild the released view.
      const mountRow = (element, entity) => {
        try { return element.child(entity); }
        catch (error) {
          if (!String(error?.message || error).includes("Entity has been released")) throw error;
          this.rowRefreshPending = true;
          return null;
        }
      };
      const renderRow = (slot, fixed = false) => {
        const key = slot.key, available = !!key && activeKeys.has(key);
        const row = this.model.metadata.get(key);
        const isSelected = available && key === selected;
        if (isSelected) {
          const mounted = mountRow(div().id(`issue-${key}`).w_full().h(this.issueRowHeight).min_w(0)
            .role("list_box_option").accessibility_label(`${key}${row?.summary ? `, ${row.summary}` : ""}`)
            .set_position(compactActive.indexOf(slot) + 1, compactActive.length).selected(true).aria_selected(true).aria_active_descendant(),
            fixed ? this.pinnedSelectedRow : this.selectedRow);
          if (mounted) return mounted;
        }
        const actions = available && !isSelected && this.resultActionRows.get(fixed ? -1 : actionIndex.get(slot));
        const canPin = !!this.model.source && this.model.source !== "manual";
        const pinned = key === s?.pinnedIssueKey;
        const meta = available && !this.compactChrome ? this.rowMetaLine(key, t) : null;
        return this.resultRow(Button.new(`issue-${key || slot.id}`), t).rounded(0).tab_stop(false)
          .role("list_box_option").accessibility_label(key ? `${key}${row?.summary ? `, ${row.summary}` : ""}${available ? "" : ", no longer matches"}` : "Result expired; update results")
          .when(available, el => el.cursor_pointer().set_position(compactActive.indexOf(slot) + 1, compactActive.length))
          .disabled(!available).selected(available && key === selected)
          .when(isSelected, el => el.bg(t.selected).aria_selected(true).aria_active_descendant())
          .hover(el => el.when(available, item => item.bg(t.hover))).active(el => el.when(available, item => item.bg(t.selected)))
          .when(fixed, el => el.on_click((_event, cx) => {
            if (!this.issueContextCurrent(context) || !this.model.rows().includes(key)) return;
            if (this.rowPress === key) { this.rowPress = null; return; }
            this.handle.focus(); this.select(key, cx, false, false); this.interact("pointer"); this.updateSelectedRows(cx);
          }).on_mouse_down("left", () => { this.pointerRowAction = true; this.rowPress = null; }))
          .when(available && fixed, el => this.attachRowContextMenu(el, key, context))
          .child(h_flex().id(`issue-title-${key || slot.id}`).w_full().h(this.issueIdentityHeight).min_w(0).items_center().line_height(1.4)
            .child(h_flex().id(`issue-identity-${key || slot.id}`).flex_1().min_w(0).gap(6).items_center()
              .child(div().id(`issue-key-${key || slot.id}`).flex_none().min_w(0).w(this.issueKeyWidth(key || "Result expired")).pr(KEY_BUTTON_INSET).truncate().text_size(this.secondaryTextSize).font_family(this.monoFont).font_medium().text_color(key === selected ? t.accent : t.muted)
                .when(available, el => el.cursor_pointer()).child(key || "Result expired"))
              .child(div().flex_1().min_w(0).when(!!row?.status, el => el.child(this.statusLabel(row.status, t, { quiet: true,
                size: split ? this.secondaryTextSize : this.metaTextSize,
              }).tooltip(`Status: ${row.status}`)))))
            .child(div().w(canPin ? 96 : 64).flex_none()))
          .child(this.resultSummary(key, row, available, t))
          .when(!!meta, el => el.child(meta))
          .when(available && pinned, el => el.child(Button.new(`row-pin-indicator-${key}`).absolute().right(this.contentInsetFor(this.rowRegionWidth) - 1)
            .top(this.compactChrome ? 2 : 0).size(32)
            .p(0).tab_stop(false).cursor_pointer().accessibility_label(`Unpin issue ${key}`).tooltip(`Unpin issue ${key}`)
            .on_mouse_down("left", (_event, cx) => { this.pointerPress(cx); this.pointerRowAction = true; this.rowPress = key; cx.stop_propagation(); })
            .on_click((_event, cx) => {
              cx.stop_propagation(); this.rowActions.push({ action: "unpin", context, rowKey: key }); this.rowWake?.();
            })
            .items_center().justify_center().text_color(t.accent).child(svg(`${ROOT}/icons/pin.svg`).size(16))))
          .when(!!actions, el => mountRow(el, actions) || el);
      };
      // Only the non-pinned rows are virtualized. The fixed row is the same
      // result, not a second copy, and owns actions only when selected.
      const list = v_virtual_list("jira-issue-options", scrollable.length, this.issueRowHeight, index => itemKeys[index], range => {
        // Only record the range here; the native timer does the allocation.
        this.pendingResultActionRange = { start: range.start, end: range.end };
        const page = Math.max(1, this.issuePageSize(compact.length) - (sticky ? 1 : 0));
        viewport.range = { start: range.start, end: Math.min(range.end, range.start + page) };
        return scrollable.slice(range.start, range.end).map(slot => renderRow(slot));
      }).size_full().min_w(0)
        .track_scroll(this.listScroll)
        .on_item_click((id, cx) => {
          const key = slotById.get(id)?.key;
          if (!this.issueContextCurrent(context) || !this.model.rows().includes(key)) return;
          if (this.rowPress === key) { this.rowPress = null; return; }
          // The native list also reports clicks on controls inside the selected
          // row. Reselecting that row rebuilds it before its action completes.
          if (key === this.model.current?.selected) return;
          this.handle.focus(); this.select(key, cx, false, false); this.interact("pointer"); this.updateSelectedRows(cx);
        });
      // Newer hosts name the pressed row. Older ones derive it from the scroll offset.
      const rowSecondaryClick = typeof list.on_item_secondary_click === "function";
      if (rowSecondaryClick) list.on_item_secondary_click((id, event, cx) => {
        const key = slotById.get(id)?.key;
        if (!activeKeys.has(key) || !this.issueContextCurrent(context)) return;
        this.openPressedRowMenu(key, context, event, cx);
      });
      results.child(v_flex().id("jira-compact-results").relative().w_full().min_w(0).flex_none().h(listHeight).min_h(0).overflow_x_hidden()
        // The resting list is frameless. Keyboard focus paints the one-pixel
        // accent ring around the whole list as an overlay: a layout border
        // would inset and re-truncate every row when a click moves focus from
        // the filter into the list, and again when the focus pulse ends.
        .role("list_box").accessibility_label("Matching issues")
        .when(!!sticky, el => el.child(renderRow(sticky, true)))
        .child(v_flex().id("jira-issue-scroll-viewport").relative().w_full().flex_1().min_h(0).overflow_x_hidden()
        .on_mouse_down("left", (e, cx) => {
          this.pointerRowAction = true; this.rowPress = null;
          this.pointerPress(cx);
          if (e.bounds && e.position.x >= e.bounds.x + e.bounds.width - 10 && this.rowActionOwnsFocus()) {
            this.handle.focus(); cx.notify();
          }
        })
        .map(el => rowSecondaryClick ? el : this.attachRowViewportContextMenu(el, scrollable, activeKeys, context))
          .child(list)
          .child(Scrollbar.vertical("jira-issue-options").absolute().inset_0()))
        .when(this.regionRingVisible() && this.handle.is_focused(), el => el.child(div().id("jira-list-focus-ring")
          .absolute().inset_0().border_1().border_color(t.accent))));
      // Built here with the list, mounted last on the results surface below.
      if (!split) listGrip = div().id("jira-list-resize").absolute().top(listHeight).left(0).w_full().h(6).cursor_row_resize()
          .accessibility_label("Resize issue list").tooltip("Drag to resize issue list")
          .flex().items_center().justify_center().hover(el => el.bg(t.hover))
          .on_hover((hovered, cx) => {
            if (this.listEdgeHover === hovered) return;
            this.listEdgeHover = hovered; cx.notify();
          })
          // The strip is always there; its two-pixel grip rests at the quiet
          // border tone, then brightens on hover or during a drag.
          .child(div().id("jira-list-grip").w(36).h(2).rounded(999).bg(t.border)
            .when(!!this.listResize, item => item.bg(t.accent))
            .when(!this.listResize && !!this.listEdgeHover, item => item.bg(t.accent)))
          .on_mouse_down("left", (e, cx) => {
            this.interact("pointer"); this.model.browse();
            this.listResize = { y: e.position.y, start: listHeight, height: listHeight,
              minimum: minimumListRows, moved: false };
            cx.stop_propagation(); cx.notify();
          });

    }

    let issueStatus = null;
    if (selected && issueFailed) {
      const denied = this.model.denied.has(selected);
      const statusText = denied ? MESSAGES.permission_denied : issue ? "Refresh failed. Showing the last loaded issue." : "Issue unavailable. Check the key and access.";
      issueStatus = h_flex().id("jira-issue-status").role("status").flex_none().px(this.contentInsetFor(this.readerRegionWidth)).py(6).gap(8).items_start()
        .child(this.button("retry-refresh", denied ? "Check access" : "Retry", cx => {
          if (denied) this.openIssue(cx);
          else this.refresh(cx);
        }, t, {
          label: denied ? `Check access to ${selected} in Jira` : `Retry loading ${selected}`,
          help: denied ? "Open in Jira to check access" : "Retry loading issue",
          icon: denied ? "external-link" : "", disabled: denied && this.demo,
        }))
        .child(div().flex_1().min_w(0).text_color(issueFailed ? t.blocked : t.muted).child(statusText));
    }

    let readerArea = null;
    if (selected) {
      // Keep the old reader mounted to preserve its place, but remove it from
      // painting and focus traversal when the filter excludes its selection.
      const preview = v_flex().id("jira-issue-preview").size_full().min_w(0).min_h(0)
        .when(singleScroll, el => el.h_auto())
        .when(selectionExcluded, el => el.invisible());
      // Keep the displayed issue identifiable while its description is scrolled
      // or search results are filtered without changing the selected preview.
      const fieldLayout = this.currentFieldLayout();
      const knownIssue = issue || this.model.metadata.get(selected);
      const regions = placedFields(knownIssue, fieldLayout);
      // Only promote the default first body field. Explicit placement, labels,
      // hidden fields and reordered layouts keep their configured meaning.
      const firstBody = fieldLayout.fields.find(field => field.section === "body");
      const title = firstBody?.id === "summary" && firstBody.label === "Summary"
        ? regions.body.find(field => field.id === "summary") : null;
      const headerFields = this.readerHeaderFields(regions.header);
      const bodyFields = regions.body.filter(field => field !== title);
      // The complete default title always scrolls. It cannot consume the
      // fixed action area or disappear behind a truncated result summary.
      const summaryTitle = title ? v_flex().id("jira-issue-summary").min_w(0).flex_none()
        .font_semibold().text_size(this.readerTitleSize).line_height(1.22)
        .child(this.readerTextView(this.readerTextId(selected, "summary-title"), title.value, t,
          { size: this.readerTitleSize, lineHeight: 1.22, semibold: true })) : null;
      const progress = issueFailed ? "" : refreshQueued ? "Queued…"
        : issueBusy ? issue ? "Refreshing…" : "Loading issue…"
          : issueWaiting ? "Waiting to retry…" : issueDebounced ? "Loading issue…"
            : issueQueued ? "Queued…" : "";
      // The stamp and its row measure the reader's region, not the panel: in
      // Split the capped reading measure decides whether the compact form fits.
      const compactFreshness = this.compactFreshnessFor(regionWidth);
      const fullFreshness = issue ? this.freshnessLabel(issue) : "Issue details unavailable";
      const freshnessText = progress || (issue ? this.freshnessLabel(issue, compactFreshness) : "Issue details unavailable");
      const idle = this.autoRefreshPreference && this.idlePaused && !this.linkPreview;
      const freshnessHelp = [progress, (issue || !progress) && fullFreshness,
        idle && "Auto-refresh paused · Resume in Options"].filter(Boolean).join(" ");
      const freshness = h_flex().id("jira-freshness-row").w_full().min_w(0).min_h(this.freshnessHeightFor(regionWidth)).flex_none().gap(4).items_center()
        .child(this.pulseLoading(div().id("jira-freshness").min_w(0).line_height(1.5).text_size(this.metaTextSize).text_color(t.muted)
          .accessibility_label(freshnessHelp).tooltip(freshnessHelp)
          .when(!!progress, el => el.role("status"))
          .child(freshnessText), issueBusy || refreshQueued || issueDebounced || issueQueued))
        .child(this.button("quick-refresh", "Refresh", cx => this.refresh(cx), t, {
          icon: "refresh", iconOnly: true, iconButtonSize: 24, iconSize: 13, focusLabel: "Refresh · R",
          spin: issueBusy,
          disabled: selectionExcluded || this.demo || issueBusy || refreshQueued, label: `Refresh ${selected}`,
          help: "Refresh issue (R)",
        }));
      // Stack and Split move configured header fields into the reader scroll.
      // A hidden Split rail must leave a visible way back, not only the I key.
      const restoreIssues = split && !listVisible
        ? this.button("reader-issues", h_flex().gap(6).items_center()
          .child(svg(`${ROOT}/icons/chevron-right.svg`).size(ICON_SIZE).flex_none())
          .child(div().font_semibold().child("Issues"))
          .child(div().px(6).py(1).rounded(999).bg(t.surface).border_1().border_color(t.border).text_size(this.metaTextSize).font_medium().text_color(t.muted).child(this.issueCount())),
        cx => this.toggleIssuesKeyboard(cx), t, {
          quiet: true, label: `Issues (${this.issueCount()}), collapsed. Expand issue list`,
          help: "Expand Issues (I)",
        }) : null;
      preview.child(v_flex().id("jira-reader-title")
        .when(!rowOwnsActions && !selectionExcluded, el => this.attachRowContextMenu(el, selected, this.issueContext(), true))
        .relative().w_full().min_w(0).flex_none().px(regionInset)
        .pt(this.denseSplit ? 0 : this.splitTitleAligned ? this.railChromeTop : 2).pb(this.denseSplit ? 2 : 6)
        .role("group").accessibility_label(`Selected issue ${selected}${listVisible && rows.includes(selected) ? `, ${rows.indexOf(selected) + 1} of ${rows.length} matching results` : ""}`)
        // A dense strip folds the way back into the title row instead of
        // centring a separate Issues band above the key.
        .when(!!restoreIssues && !this.denseSplit, el => el.child(restoreIssues.ml(-5)))
        .when(!rowOwnsActions, el => el.child(this.renderIssueActions(t, false, this.issueContext(),
          false, this.readerRegionWidth, false, this.denseSplit ? restoreIssues : null)))
        .when(!scrollReader, el => el.child(freshness))
        // The key/status row is an eyebrow above the summary, not a second
        // panel header. An inset hairline separates it without a full-width
        // rule; the accent ring takes over while the reader owns focus. A
        // selected list row already supplies the separation.
        .when(!this.readerRingVisible() && !rowOwnsActions, el => el.child(div().id("jira-reader-title-divider")
          .absolute().left(regionInset).right(regionInset).bottom(0).h(1).bg(t.border))));
      if (idle && !progress) preview.child(div().id("jira-auto-paused").px(regionInset)
        .text_size(this.metaTextSize).text_color(t.muted).child("Auto-refresh paused · Resume in Options"));
      if (issueStatus) preview.child(issueStatus);
      const readerId = `reader-${this.epoch}-${this.model.source}-${selected}`;
      const reader = v_flex().id(readerId).flex_1().min_h(0)
        .when(!singleScroll, el => el.overflow_y_scroll())
        .when(!singleScroll && !!this.readerScroll, el => typeof el.track_scroll === "function" ? el.track_scroll(this.readerScroll) : el)
        .when(singleScroll, el => el.flex_none().min_h(120))
        .px(regionInset - 1).pt(this.denseSplit ? 4 : 8)
        .pb(this.denseSplit ? 16 : READER_SECTION_GAP + READER_BOTTOM_GAP)
        .gap(this.denseSplit ? 6 : READER_GAP)
        .role("pane").accessibility_label(`Issue reader for ${selected}`)
        .track_focus(this.readerHandle).tab_index(0)
        .border_1().border_color(this.readerRingVisible() ? t.accent : "#00000000")
        .on_click((_e, cx) => {
          this.interact("pointer"); this.model.browse();
          if (!this.readerIsFocused()) { this.releaseReaderTextFocus(); this.readerHandle.focus(); }
          cx.notify();
        })
        .on_key_down((e, cx) => {
          const key = String(e.key || "").toLowerCase(), chord = String(e.keystroke || "").toLowerCase();
          if ((!this.hasKeyModifiers(e) && ["pageup", "pagedown", "home", "end", "space", " "].includes(key)) || chord === "shift-space") {
            this.interact(); this.model.browse(); cx.notify();
          }
          // The native scroll container handles the movement after this callback.
        })
        // Native focus can leave without a Peek action; invalidate its cached hint.
        // A press on the open selection menu is outside the reader but must not
        // retire the menu's snapshot before its item activates.
        .on_mouse_down_out((_e, cx) => { if (!this.readerSelectionMenu) this.releaseReaderTextFocus(); cx.notify(); })
        .on_scroll_wheel((_e, cx) => { this.interact(); if (s.follow) { this.model.browse(); cx.notify(); } });
      const disclosureIndices = { comments: null, details: null, linked: null };
      let readerChildIndex = 0;
      if (summaryTitle) { reader.child(summaryTitle); readerChildIndex++; }
      // Stack and Split read title, freshness, body, header fields, then Details.
      if (scrollReader) { reader.child(freshness); readerChildIndex++; }
      if (issue) {
        if (issue.unsupportedContent) { reader.child(div().text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child("Partly shown.")); readerChildIndex++; }
        else if (issue.truncated) { reader.child(div().text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child("Shortened.")); readerChildIndex++; }
        reader.children(bodyFields.map((field, index) => {
          if (field.id === "comments") disclosureIndices.comments = readerChildIndex;
          else if (field.id === "issuelinks") disclosureIndices.linked = readerChildIndex;
          readerChildIndex++;
          return this.renderField(field, issue, t,
            !!title && index === 0 && field.id === "description" && field.label === "Description");
        }));
      } else if (!issueFailed) {
        const summaryFields = bodyFields.filter(field => field.id === "summary");
        reader.children(summaryFields.map(field => this.renderField(field, null, t)));
        readerChildIndex += summaryFields.length;
      }
      // Split reuses the reader grid at four columns; short Split chrome drops
      // it entirely before it can crowd the title and body.
      if (scrollReader && headerFields.length && !(split && this.compactChrome)) {
        reader.child(this.renderReaderFieldGrid(headerFields, t, split ? 4 : 2));
        readerChildIndex++;
      }
      if (issue) {
        disclosureIndices.details = readerChildIndex;
        if (disclosureIndices.comments === null && regions.details.some(f => f.id === "comments")) disclosureIndices.comments = readerChildIndex;
        if (disclosureIndices.linked === null && regions.details.some(f => f.id === "issuelinks")) disclosureIndices.linked = readerChildIndex;
        reader.child(v_flex().id("jira-reader-details").min_w(0).gap(8).pt(READER_SECTION_GAP).border_t(1).border_color(t.border)
          .child(this.button("details-toggle", `Details (${regions.details.length})`, cx => this.toggleDetails(cx), t,
          { row: true, flushLeft: true, trailingKeycap: "D", stateIcon: this.detailsOpen ? "chevron-down" : "chevron-right",
            active: this.detailsOpen, label: `${this.detailsOpen ? "Hide" : "Show"} issue details (${regions.details.length})`, help: `${this.detailsOpen ? "Hide" : "Show"} details (D)` }))
          .when(this.detailsOpen, el => el.child(v_flex().id("jira-details-fields").gap(DETAILS_FIELD_GAP)
            .when(!regions.details.length, el => el.child(div().text_size(this.metaTextSize).line_height(1.5).text_color(t.muted).child("No details to show.")))
            .children(regions.details.map(field => this.renderField(field, issue, t))))));
        readerChildIndex++;
      }
      if (this.restoreReaderScrollPending) {
        const saved = this.savedReaderScroll;
        this.restoreReaderScrollPending = false;
        if (!singleScroll && saved && saved.epoch === this.epoch && saved.source === this.model.source &&
            saved.key === selected && saved.offset?.y > 0) {
          // No stock host through 0.1.20 provides these setters; kept for forward compatibility.
          if (typeof this.readerScroll?.scroll_to_offset === "function") this.readerScroll.scroll_to_offset(saved.offset);
          else if (typeof this.readerScroll?.set_offset === "function") this.readerScroll.set_offset(saved.offset);
        }
      }
      if (this.pendingReaderScroll) {
        const target = this.pendingReaderScroll;
        this.pendingReaderScroll = null;
        if (!singleScroll && typeof this.readerScroll?.scroll_to_item === "function") {
          const idx = disclosureIndices[target];
          if (Number.isInteger(idx) && idx >= 0) this.readerScroll.scroll_to_item(idx);
        }
      }
      // The named overlay bar keeps the theme's own policy: it appears while the
      // reader scrolls and hides at rest. A forced `always` painted a full-height
      // thumb over content that fit, because overflow is only known after layout
      // (content_size/viewport_size are the previous frame's) and no render-time
      // signal is reliable enough to switch modes. The wrapper adds no height,
      // and the reader keeps its id, focus and handle.
      if (singleScroll) preview.child(reader);
      else preview.child(v_flex().id("jira-reader-scroll").relative().flex_1().min_h(0).min_w(0)
        .child(reader)
        .child(Scrollbar.vertical(readerId).absolute().inset_0()));
      readerArea = v_flex().relative().flex_1().min_h(0).min_w(0)
        .when(singleScroll, el => el.flex_none().h_auto()).child(preview)
        .when(selectionExcluded, el => el.child(v_flex().id("jira-select-result").absolute().inset_0().bg(t.background).px(regionInset).py(16).gap(8)
          .child(div().font_semibold().child(rows.length ? "Outside filter" : "No matches"))
          .child(this.button("results-clear-filter", "Clear filter", cx => {
            if (this.issueContextCurrent(context)) this.clearFilter(cx);
          }, t, { label: "Clear filter", help: "Show all loaded issues" }))));
      if (!split) results.child(readerArea);
    } else if (rows.length) results.child((this.model.mode || s?.follow
      ? this.message("Select an issue", "", t) : this.message("Paused", "Select an issue or press F.", t)).flex_1());
    else results.child(div().flex_1());
    // The resize strip is the last child of the relative results surface, so it
    // sits below the list edge and above nothing that is clickable.
    if (listGrip) results.child(listGrip);
    if (split) {
      // Rail and reader are siblings; each keeps its own scrollbar. The reader
      // centres a capped measure with a flex wrapper instead of auto margins.
      const columns = h_flex().id("jira-peek-columns").w_full().flex_1().min_h(0).min_w(0).items_stretch();
      if (listVisible) {
        // The rail chrome budget already includes the footer. It can fit
        // even when the space left over for list rows is zero.
        const footerFits = this.splitRailSpaceAfterChrome() >= 0;
        const showUnseenFooter = !footerFits && !!unseen;
        columns.child(v_flex().id("jira-peek-rail").w(this.railWidth).flex_none().h_full().min_h(0).min_w(0)
          .child(railChrome).child(results).child(div().flex_1())
          .when(footerFits || showUnseenFooter, el => el.child(this.renderRailFooter(t, unseen, showUnseenFooter))));
      }
      columns.child(h_flex().id("jira-reader-column").flex_1().min_w(0).min_h(0).items_stretch().justify_center()
        .when(listVisible, el => el.border_l(1).border_color(t.border))
        // A full-width child with max-width keeps its 100% flex base, so
        // justify_center has no free space and the capped measure paints at
        // the column's leading edge. Size the item to the measure itself.
        .child(v_flex().id("jira-reader-content").w(regionWidth || this.width)
          .max_w(regionWidth || this.width).flex_none().h_full().min_w(0).min_h(0)
          .child(readerArea || div().flex_1())));
      root.child(columns);
    } else root.child(results);
    if (s?.error && (rows.length || selected)) root.child(div().flex_none().px(12).py(5).text_color(t.blocked).child(s.error));
    if (this.fieldFileError || this.preferenceError) root.child(div().flex_none().px(12).py(5).text_color(t.blocked).child(this.fieldFileError || this.preferenceError));
    return root;
  }
}
