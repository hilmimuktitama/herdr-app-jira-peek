// Event/state integration only. Native geometry is checked with Computer Use.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as model from "../mods/jira-peek/model.js";
import { seedDemo } from "../mods/jira-peek/demo.js";

const code = readFileSync(new URL("../mods/jira-peek/main.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "").replace("export default class", "return class");

function harness(focusableHost = false, cacheRetained = false, options = {}) {
  const elements = new Map();
  const host = { settings: { ui_font_size: 13, font_size: 14, zoom: 1 }, focus: null, panes: [], agents: [], terminals: [], runs: [], urls: [], clipboard: [], traversal: [], rendererHighlights: [], textViews: [], scrollHandles: [], folder: Promise.resolve(null), keys: [],
    checking: options.checking === true, windowActive: options.windowActive !== false, windowVisible: options.windowVisible,
    hostVersion: options.hostVersion !== undefined ? options.hostVersion : focusableHost ? "0.1.16" : "0.1.10",
    checkingApi: options.checkingApi !== false, windowApi: options.windowApi !== false,
    execs: [], folderWatches: [], storageWrites: [] };
  host.props = { demo: options.demo !== false };
  host.theme = { accent: "#82aaff", foreground: "#eeeeee", muted: "#999999" };
  host.layout = { id: "root", children: [{ id: "fixture-peek", content: { mod: "jira-peek" }, size: { px: 360 } }] };
  host.closedOverlays = [];
  host.storage = new Map([["preferences", '{"live":false,"readerFocus":false}']]);
  host.files = new Map(Object.entries(options.hostFiles || {})); host.jobs = []; host.timers = []; host.nestedViews = [];
  let active = null;
  const activate = target => {
    if (active === target) return;
    const previous = active; active = target;
    previous?.blur?.(); target?.onFocus?.();
  };
  const element = (id) => {
    const state = { nativeId: id, childNodes: [], events: {}, mouseDown: {}, properties: {}, owned: false };
    const own = child => {
      if (child && typeof child === "object" && child.childNodes) {
        assert.equal(child.owned, false, "native elements are single-use values"); child.owned = true;
      }
    };
    const node = new Proxy(state, { get(target, property) {
      if (property in target) return target[property];
      if (options.motionApi === false && (property === "spin" || property === "loop")) return undefined;
      if (options.trackScrollApi === false && property === "track_scroll") return undefined;
      if (options.selectionChangeApi === false && property === "on_selection_change") return undefined;
      // Newer host APIs stay absent unless a test asks, so the fallbacks keep their coverage.
      if (property === "on_window_mouse_move" && ![true, "move"].includes(options.windowMouseApi)) return undefined;
      if (property === "on_window_mouse_up" && ![true, "up"].includes(options.windowMouseApi)) return undefined;
      if (property === "on_item_secondary_click" && !options.secondaryClickApi) return undefined;
      return (...args) => {
        assert.equal(state.owned, false, "finish native elements before attaching them to a parent");
        if (property === "id") { state.nativeId = args[0]; elements.set(args[0], node); }
        else if (property === "when" && args[0]) args[1](node);
        else if (property === "child") { const child = args[0]?.renderView ? args[0].renderView() : args[0]; own(child); state.childNodes.push(child); }
        else if (property === "map") {
          // `events.on_mouse_down` keeps naming the handler registered before the branch.
          const press = state.events.on_mouse_down;
          const mapped = args[0](node);
          if (press) state.events.on_mouse_down = press;
          return mapped;
        }
        else if (property === "header" || property === "panel") { own(args[0]); state.childNodes.push(args[0]); state.properties[property] = args; }
        else if (property === "children") { args[0].forEach(own); state.childNodes.push(...args[0]); }
        else if (property.startsWith("on_")) {
          if (property === "on_mouse_down") {
            if (options.rightClickApi === false && args[0] === "right") return node;
            if (options.backButtonApi === false && args[0] === "back") throw new Error("unknown mouse button");
            state.mouseDown[args[0]] = args[1];
          }
          if (property === "on_window_mouse_up") state.windowUpButton = args[0];
          state.events[property] = ["on_mouse_down", "on_mouse_up", "on_window_mouse_up"].includes(property) ? args[1] : args[0];
        }
        else state.properties[property] = args;
        return node;
      };
    }});
    if (id) elements.set(id, node);
    return node;
  };
  const focus = () => {
    assert.ok(!host.rendering, "cx.focus_handle() cannot run during render/layout");
    const handle = { focus() {
      assert.ok(!host.rendering, "FocusHandle.focus() cannot run during render/layout");
      activate(handle);
    }, is_focused() { return active === handle; } };
    return handle;
  };
  const cloneDescription = node => {
    if (!node || typeof node !== "object" || !node.childNodes) return node;
    const copy = element(node.nativeId);
    copy.properties = { ...node.properties }; copy.events = { ...node.events };
    copy.children(node.childNodes.map(cloneDescription));
    return copy;
  };
  let spawned = 0;
  const cx = { stopped: false, notify() { assert.ok(!host.rendering, "cx.notify() cannot run during render/layout"); host.notifications = (host.notifications || 0) + 1; }, new(Class, p) {
    assert.ok(!host.rendering, "retained entities must be created outside render/layout");
    const child = new Class(); child.init?.(p, cx); let description, released = false;
    const entity = { get released() { return released; }, renderView() {
      if (released) throw new Error("this Entity has been released and can no longer be mounted");
      if (cacheRetained) {
        description ||= child.render(cx);
        return cloneDescription(description);
      }
      return child.render(cx);
    }, set_props(next) {
      assert.ok(!host.rendering, "retained props cannot change during render/layout");
      if (released) throw new Error("this Entity has been released and can no longer be updated");
      p = next; child.update?.(p); description = null;
    }, release() { const previous = released; released = true; return !previous; } };
    host.nestedViews.push(entity); return entity;
  }, stop_propagation() { this.stopped = true; }, focus_handle: focus, spawn() {},
    timer: { after(ms, fn) { const timer = { ms, cancel() {}, fire: () => fn(cx) }; host.timers.push(timer); return timer; },
      every(ms, fn) {
        const timer = { ms, repeating: true, cancelled: false, cancel() { this.cancelled = true; }, fire() { if (!this.cancelled) fn(cx); } };
        host.timers.push(timer); return timer;
      } },
    open_url(url) { host.urls.push(url); }, write_to_clipboard(value) { host.clipboard.push(value); } };
  // Model cached retained descriptions without a notify(target) extension.
  // Run the real row worker; explicit props updates invalidate its cached text.
  if (cacheRetained) cx.spawn = body => { if (++spawned === 1) body(cx); return { cancel() {} }; };
  const InputState = { new(options = {}) { return { options, text: options.value || "", events: {},
    on(name, fn) { this.events[name] = fn; }, value() { return this.text; },
    set_value(value) { assert.ok(!host.rendering, "InputState.set_value() cannot run during render/layout"); this.text = value; this.events.change?.({}, cx); },
    edit(value) { this.text = value; this.events.change?.({}, cx); },
    focus() { assert.ok(!host.rendering, "InputState.focus() cannot run during render/layout"); activate(this); }, onFocus() { this.events.focus?.({}, cx); },
    blur() { if (active === this) active = null; this.events.blur?.({}, cx); },
    is_focused() { return active === this; }, set_selected_range(range) { this.selection = range; }, set_masked() {}, release() {} }; } };
  const api = { herdr: { setTerminalHighlight(...args) { host.rendererHighlights.push(args); return true; } }, ...model, View: class {}, seedDemo, div: () => element(), h_flex: () => element(), v_flex: () => element(),
    svg: path => { const node = element(); node.properties.asset = path; node.properties.imageKind = "tinted"; return node; },
    image: path => { const node = element(); node.properties.asset = path; node.properties.imageKind = "full-color"; return node; },
    TextView: { html: (id, html) => {
      const node = element(id);
      node.properties.textViewHtml = html;
      node.properties.textViewText = String(html)
        .replace(/^<div>/, "").replace(/<\/div>$/, "").replace(/<br><br>/g, "\n\n").replace(/<br>/g, "\n")
        .replace(/&nbsp;/g, "\u00a0")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      node.child(node.properties.textViewText);
      host.textViews.push(node);
      return node;
    } },
    Button: { new: id => { const node = element(id); node.properties.nativeType = "Button"; return node; } }, Toggle: { new: element }, Input: { new: state => { const node = element(); node.properties.inputState = state; return node; } }, InputState,
    Scrollbar: { vertical: id => { const node = element(); node.properties.scrollbarFor = id; return node; } }, v_virtual_list: (id, count, _height, getKey, render) => {
      const node = element(id); node.itemKeys = Array.from({ length: count }, (_, index) => getKey(index));
      node.renderRange = range => {
        host.rendering = true;
        try { return render(range); } finally { host.rendering = false; }
      };
      const start = host.virtualStart || 0;
      return node.children(render({ start, end: Math.min(count, start + (host.virtualCount || count)) }));
    },
    VirtualListScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    gpuiBase: options.scrollHandleApi === false ? {} : {
      ScrollHandle: {
        new: () => {
          const handle = {
            offsetValue: { x: 0, y: 0 },
            scrollItems: [],
            scrollOffsets: [],
            released: false,
            offset() { return this.offsetValue; },
            scroll_to_item(index) { this.scrollItems.push(index); },
            ...(options.scrollOffsetApi ? {
              scroll_to_offset(offset) { this.scrollOffsets.push(offset); this.offsetValue = { ...offset }; },
            } : {}),
            release() { this.released = true; return true; },
          };
          host.scrollHandles.push(handle);
          return handle;
        },
      },
    },
    localStorage: { getItem: key => host.storage.get(key) || null, setItem(key, value) {
      if (host.saveThrows) throw new Error("fictional storage failure");
      host.storageWrites.push({ key, value });
      host.storage.set(key, value);
    }, removeItem: key => host.storage.delete(key) },
    appHome: () => "/fictional/herdr-app",
    readTextFile: async path => host.readFile ? host.readFile(path) : host.files.get(path) ?? null,
    writeTextFile: async (path, text, expected) => {
      if (host.writeFile) return host.writeFile(path, text, expected);
      host.beforeWrite?.();
      if (host.fileWriteThrows || (host.files.get(path) ?? null) !== expected) throw new Error("File changed or unavailable");
      host.files.set(path, text);
    },
    props: () => host.props, layout: () => host.layout, settings: () => host.settings, theme: () => host.theme, panes: () => host.panes,
    window: { focus_next: () => host.traversal.push("next"), focus_prev: () => host.traversal.push("previous") },
    focused: () => host.focus, terminals: () => host.terminals,
    exec: async (command, args, execOptions) => {
      host.execs.push({ command, args, options: execOptions });
      return host.execReply ? host.execReply(command, args, execOptions) : { code: 0, stdout: "{}", stderr: "" };
    },
    watchFolder: folder => {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      promise.cancel = () => { promise.cancelled = true; resolve([]); };
      host.folderWatches.push({ folder, watch: promise, resolve });
      return promise;
    },
    run: options.runApi === false ? undefined : (name, args) => { host.runs.push({ name, args }); }, pickFolder: () => host.folder };
  if (options.readTextFileApi === false) delete api.readTextFile;
  if (options.appHomeApi === false) delete api.appHome;
  api.herdr.closeOverlay = id => host.closedOverlays.push(id);
  api.herdr.commands = () => [];
  api.herdr.agents = options.agentsApi === false ? undefined : () => host.agents;
  api.herdr.panes = options.panesApi === false ? undefined : () => host.panes;
  api.herdr.run = options.runApi === false ? undefined : (name, args) => { host.runs.push({ name, args }); };
  api.herdr.keys = options.keysApi === false ? undefined : () => host.keys;
  api.herdr.checking = host.checkingApi ? () => host.checking : undefined;
  api.herdr.updates = host.hostVersion === null ? undefined : () => ({ app: { version: host.hostVersion, ready: null, updates: true }, core: { version: null }, checking: false });
  api.herdr.window = host.windowApi ? () => ({ platform: "macos", titlebar: "system", buttons: true, maximized: false, fullscreen: false, active: host.windowActive, ...(host.windowVisible === undefined ? {} : { visible: host.windowVisible }) }) : undefined;
  host.shared = new Map();
  api.herdr.shared = key => host.shared.get(key);
  api.herdr.setShared = (key, value) => host.shared.set(key, value);
  const Constructor = new Function(...Object.keys(api), code)(...Object.values(api));
  const view = new Constructor(); view.init({}, cx);
  const frame = () => {
    elements.clear(); host.textViews = []; host.rendering = true;
    try { view.render(cx); } finally { host.rendering = false; }
    return elements;
  };
  const render = (settleRows = true) => {
    frame();
    if (settleRows && view.surfaceWorkPending && view.rowWakeTimer) { view.rowWakeTimer.fire(); frame(); }
    if (settleRows && view.linkedFocusRecovery && view.rowWakeTimer) { view.rowWakeTimer.fire(); frame(); }
    // Advance the panel's scheduled native wake outside the frame. Cached
    // layout alone cannot be assumed to drain JavaScript Promise jobs.
    if (settleRows && view.rowWakeTimer && (view.rowRefreshPending || view.pendingResultActionRange)) {
      const created = host.nestedViews.length;
      view.rowWakeTimer.fire();
      if (host.nestedViews.length !== created) frame();
    }
    return elements;
  };
  const key = (value, modifiers = {}) => ({ key: value,
    keystroke: [modifiers.control && "ctrl", modifiers.alt && "alt", modifiers.shift && "shift", modifiers.platform && "cmd", value].filter(Boolean).join("-"),
    modifiers: { control: false, alt: false, shift: false, platform: false, function: false, ...modifiers } });
  const dispatch = (value, modifiers = {}) => {
    cx.stopped = false;
    render().get("jira-peek").events.on_key_down(key(value, modifiers), cx);
    return cx.stopped;
  };
  return { view, cx, render, key, dispatch, host, api };
}

function childText(node) {
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  return (node?.childNodes || []).flatMap(childText);
}

// The reader drops a projected heading's rule and blank line.
const readerProse = value => String(value).replace(/\n────────\n\n/g, "\n");

function readerText(h) {
  const { source, current } = h.view.model;
  return childText(h.render().get(`reader-${h.view.epoch}-${source}-${current.selected}`));
}

async function nativeFields(h) {
  h.view.demo = false; h.view.configDir = "/fictional/connection-one";
  h.cx.spawn = fn => { h.host.jobs.push(fn(h.cx)); return { cancel() {} }; };
  await h.view.loadFieldLayout(h.cx, true);
}

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

function descendants(node) {
  if (!node || typeof node !== "object") return [];
  return [node, ...(node.childNodes || []).flatMap(descendants)];
}

// The named Scrollbar that drives a reader's own scroll area.
function readerScrollbar(nodes, id) {
  return descendants(nodes.get("jira-reader-scroll")).find(node => node.properties.scrollbarFor === id);
}

function clickResult(h, key) {
  const nodes = h.render(), list = nodes.get("jira-issue-options");
  const index = list.childNodes.indexOf(nodes.get(`issue-${key}`));
  assert.ok(index >= 0, `${key} must be a displayed compact result`);
  list.events.on_item_click(list.itemKeys[index], h.cx);
}

function pressRowAction(h, nodes, key, action) {
  const button = nodes.get(`row-${action}-${key}`);
  button.events.on_mouse_down({}, h.cx);
  const row = nodes.get(`issue-${key}`);
  if (row.events.on_click) row.events.on_click({}, h.cx);
  else {
    const list = nodes.get("jira-issue-options"), index = list.childNodes.indexOf(row);
    assert.ok(index >= 0); list.events.on_item_click(list.itemKeys[index], h.cx);
  }
  button.events.on_click({}, h.cx);
  h.view.drainRowActions(h.cx);
}

function pressReaderText(h, predicate = () => true) {
  const nodes = h.render();
  const text = h.host.textViews.find(node => predicate(node));
  assert.ok(text, "a matching reader TextView must be rendered");
  const wrapper = nodes.get(`reader-text-wrap-${text.nativeId}`);
  assert.ok(wrapper?.events.on_mouse_down, "reader text has a pointer wrapper");
  wrapper.events.on_mouse_down({}, h.cx);
  return { nodes, text, wrapper };
}

test("selected row actions stay visible in Stack while unselected rows stay hover-only and keep the saved pin visible", () => {
  const h = harness(); h.view.search(h.cx);
  const selected = h.view.model.current.selected, pinned = "DEMO-1038";
  h.view.model.toggleIssuePin(pinned);
  let nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").events.on_hover, undefined);
  for (const id of ["quick-copy-key", "quick-copy-link", "quick-pin"]) {
    assert.equal(nodes.get(id).properties.invisible, undefined, `${id} stays visible on the selected row`);
  }
  for (const key of h.view.model.rows()) {
    if (key !== selected) {
      const hover = nodes.get(`row-hover-${key}`);
      assert.equal(hover.properties.opacity[0], 0, "unhovered rows stay quiet");
      const probe = { opacity(value) { this.value = value; return this; } };
      hover.properties.hover[0](probe); assert.equal(probe.value, 1);
    }
    assert.equal(descendants(nodes.get(`issue-${key}`)).some(node => node.properties?.asset?.endsWith("/check.svg")), false);
  }
  assert.ok(descendants(nodes.get(`row-pin-indicator-${pinned}`)).some(node => node.properties?.asset?.endsWith("/pin.svg")));
  nodes.get("jira-selected-result").events.on_hover(true, h.cx); nodes = h.render();
  assert.equal(nodes.get("quick-copy-key").properties.invisible, undefined);
  assert.equal(nodes.get(`row-hover-${pinned}`).properties.opacity[0], 0);
  nodes.get("jira-selected-result").events.on_hover(false, h.cx); nodes = h.render();
  assert.equal(nodes.get("quick-copy-key").properties.invisible, undefined);
  h.view.actionFocus["quick-copy-key"].focus();
  assert.equal(h.render().get("quick-copy-key").properties.invisible, undefined);
  nodes.get("jira-issue-scroll-viewport").events.on_mouse_down({}, h.cx);
  assert.equal(h.render().get("quick-copy-key").properties.invisible, undefined);
  assert.equal(h.view.model.current.selected, selected);
});

test("moving selection updates the selected row actions and keeps them visible", () => {
  const h = harness(); h.view.search(h.cx);
  assert.equal(h.render().get("quick-copy-key").properties.invisible, undefined);
  h.view.select("DEMO-1038", h.cx, false, false);
  const frame = h.render();
  assert.equal(frame.get("quick-copy-key").properties.accessibility_label[0], "Copy issue key DEMO-1038");
  assert.equal(frame.get("quick-copy-key").properties.invisible, undefined);
});

test("hovered unselected rows copy and pin in one click without changing preview, unread state or scrolling", () => {
  for (const zoom of [1, 1.5, 2]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.host.settings.zoom = zoom; h.view.search(h.cx);
    const selected = h.view.model.current.selected, key = "DEMO-1038", state = h.view.model.current;
    const query = state.query, scrolls = [];
    h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
    let reads = 0; h.view.pump = () => reads++; state.unseen.add(key);
    pressRowAction(h, h.render(), key, "copy-key");
    pressRowAction(h, h.render(), key, "copy-link");
    assert.deepEqual(h.host.clipboard, [key, `https://jira.example.test/browse/${key}`]);
    assert.equal(h.view.copyScope, key, "row copy feedback belongs to the row that was copied");
    assert.equal(childText(h.render().get("jira-peek")).includes("Issue link copied"), false,
      "row copy feedback does not appear under a different selected issue");
    pressRowAction(h, h.render(), key, "pin"); assert.equal(state.pinnedIssueKey, key);
    const fixed = h.render(); assert.ok(fixed.get("jira-compact-results").childNodes.includes(fixed.get(`issue-${key}`)));
    pressRowAction(h, fixed, key, "pin"); assert.equal(state.pinnedIssueKey, null);
    assert.equal(state.selected, selected); assert.equal(state.query, query);
    assert.deepEqual([...state.unseen], [key]); assert.equal(state.follow, false);
    assert.deepEqual(scrolls, []); assert.equal(reads, 0);
    assert.equal(h.view.issuesExpanded, true);
  }
});

test("a hovered-row clipboard failure remains visible under another selected issue", () => {
  const h = harness(); h.view.search(h.cx);
  const key = "DEMO-1038";
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  pressRowAction(h, h.render(), key, "copy-key");
  assert.equal(h.view.copyNote, "Could not copy to the clipboard.");
  assert.equal(h.view.copyScope, null);
  assert.ok(childText(h.render().get("jira-peek")).includes("Could not copy to the clipboard."));
});

test("a clipboard failure takes the alert in the error tone and a routine copy stays in the footer cue", () => {
  const h = harness(); h.view.search(h.cx);
  h.host.theme.blocked = "#f7768e";
  h.view.select(h.view.issueActionKey(), h.cx, true);
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  h.view.copy("DEMO-1038", h.cx, "Issue key copied", "DEMO-1038", null, { local: true });
  assert.equal(h.view.copyValue, null);
  const tone = () => {
    const mark = h.render().get("jira-peek-severity");
    assert.ok(mark, "an error leads with its severity mark");
    return descendants(mark).find(node => node.properties.h?.[0] === 7).properties.bg[0];
  };
  assert.equal(tone(), h.host.theme.blocked, "a clipboard failure is an error");
  delete h.host.theme.blocked;
  assert.equal(tone(), h.host.theme.muted, "blocked falls back to muted");

  h.cx.write_to_clipboard = () => {};
  h.view.copy("fictional text", h.cx, "Quote copied", "fictional text", null);
  const nodes = h.render();
  assert.equal(nodes.has("jira-peek-toast"), false, "a routine copy never floats");
  const cue = nodes.get("jira-peek-cue");
  assert.ok(cue, "the footer paints the compact confirmation");
  assert.equal(cue.properties.role[0], "status");
  assert.equal(cue.properties.accessibility_label[0], "Quote copied");
  assert.ok(childText(cue).includes("Copied"), "the visible cue stays short");
  assert.ok(descendants(cue).some(node => node.properties?.asset?.endsWith("/check.svg")));
  assert.equal(nodes.get("jira-control-hint").properties.h[0], h.view.chromeHeight, "the cue never changes footer height");
  assert.equal(nodes.get("jira-reader-hint"), undefined, "the cue takes the reserved hint slot");
  assert.ok(nodes.get("shortcuts"), "the ? Keys keycap keeps its place");
  assert.equal(descendants(nodes.get("jira-control-hint")).includes(cue), true, "the cue lives inside the footer band");
  h.host.timers.findLast(timer => timer.ms === 2200).fire();
  assert.equal(h.render().has("jira-peek-cue"), false, "the cue expires on its own");
});

test("feedback routing keeps routine success in the footer and reserves the alert for action", () => {
  const h = harness(); h.view.search(h.cx);
  const key = h.view.issueActionKey();
  h.view.select(key, h.cx, true);
  // Copy key and Copy link answer on their own checkmarks.
  h.view.copyIssue(false, h.cx);
  let nodes = h.render();
  assert.equal(nodes.has("jira-peek-toast"), false);
  assert.equal(nodes.has("jira-peek-cue"), false, "Copy key keeps its local checkmark");
  h.view.clearCopyFeedback();
  h.view.copyBranch(h.cx);
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-toast"), false, "a routine branch copy never floats");
  assert.equal(nodes.get("jira-peek-cue").properties.accessibility_label[0], "Branch name copied");
  h.view.copyIssueMarkdown(h.cx);
  nodes = h.render();
  assert.equal(nodes.get("jira-peek-cue").properties.accessibility_label[0], "Issue copied as Markdown");
  // A rejected action is a warning; a clipboard failure is an error.
  h.view.issueActionUnavailable(h.cx, "That issue is no longer available. Try the action again.");
  nodes = h.render();
  assert.equal(nodes.get("jira-peek-toast").properties.role[0], "status");
  assert.equal(nodes.get("jira-peek-toast").properties.accessibility_label[0],
    "That issue is no longer available. Try the action again.");
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  h.view.copyBranch(h.cx);
  nodes = h.render();
  assert.equal(nodes.get("jira-peek-toast").properties.role[0], "alert");
  assert.ok(childText(nodes.get("jira-peek-toast")).includes("Could not copy to the clipboard."));
  assert.equal(nodes.has("jira-peek-cue"), false, "a failure never becomes a quiet cue");
});

test("a failure keeps the alert against a later warning and a routine success", () => {
  const h = harness(); h.view.search(h.cx);
  h.view.select(h.view.issueActionKey(), h.cx, true);
  h.view.alertNote("error", "Fictional failure", h.cx);
  assert.equal(h.view.alertNote("warning", "Fictional warning", h.cx), false, "a warning cannot hide a failure");
  h.view.cueNote("Fictional success", h.cx);
  const nodes = h.render();
  assert.equal(h.view.note, "Fictional failure");
  assert.ok(childText(nodes.get("jira-peek-toast")).includes("Fictional failure"));
  assert.equal(nodes.get("jira-peek-cue").properties.accessibility_label[0], "Fictional success",
    "the success cue stays in its own lane");
  h.view.alertNote("error", "Fictional second failure", h.cx);
  assert.equal(h.view.note, "Fictional second failure", "a newer failure replaces the older one");
  click(h, "dismiss-note");
  assert.equal(h.view.note, ""); assert.equal(h.view.noteKind, "");
});

test("a selection retires issue-scoped feedback but keeps a global clipboard failure", () => {
  const h = harness(); h.view.search(h.cx);
  h.view.alertNote("error", "Could not load Jira data. Refresh to retry.", h.cx);
  h.view.select("DEMO-1038", h.cx);
  assert.equal(h.view.note, "", "an issue-scoped failure does not follow a new selection");
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  h.view.copyIssue(false, h.cx);
  h.view.select("DEMO-1042", h.cx);
  assert.ok(h.render().has("jira-peek-toast"), "a clipboard failure stays visible across selections");
  assert.ok(childText(h.render().get("jira-peek-toast")).includes("Could not copy to the clipboard."));
});

test("a stale cue or alert timer never clears newer feedback", () => {
  const h = harness(); h.view.search(h.cx);
  h.view.select(h.view.issueActionKey(), h.cx, true);
  h.view.cueNote("First fictional cue", h.cx);
  const first = h.host.timers.at(-1);
  h.view.cueNote("Second fictional cue", h.cx);
  first.fire();
  assert.equal(h.view.cueText, "Second fictional cue", "the older cue timer releases nothing newer");
  h.view.alertNote("undo", "Filter cleared", h.cx, 2500);
  const undo = h.host.timers.at(-1);
  h.view.alertNote("error", "Fictional failure", h.cx);
  undo.fire();
  assert.equal(h.view.note, "Fictional failure", "a stale undo timer cannot clear a newer failure");
});

test("the bottom alert stays readable inside the reader at 300px, large type and both themes", () => {
  const long = "Could not load Jira data. Refresh to retry. A fictional explanation long enough to need wrapping in the narrowest panel without clipping or covering the footer.";
  for (const [width, height, font, presentation] of [[300, 360, 13, "stack"], [600, 500, 20, "stack"], [300, 300, 13, "card"]]) {
    const h = harness(); h.host.settings.ui_font_size = font;
    h.host.theme.popover = "#1b1b1b"; h.host.theme.border = "#303030"; h.host.theme.blocked = "#f7768e";
    h.view.search(h.cx);
    h.render().get("jira-peek").events.on_size_change({ width, height }, h.cx);
    assert.equal(h.view.presentation, presentation);
    h.view.alertNote("error", long, h.cx);
    const nodes = h.render(), alert = nodes.get("jira-peek-toast");
    assert.ok(alert, `${presentation} ${width}x${height}@${font} paints the alert`);
    assert.ok(alert.properties.absolute);
    assert.deepEqual(alert.properties.bottom, [presentation === "card" ? 20 : h.view.footerHeight + 8],
      "the alert sits above the footer, never over it");
    assert.ok(alert.properties.max_w[0] > 0 && alert.properties.max_w[0] <= h.view.readerRegionWidth);
    assert.ok(alert.properties.max_h[0] > 0 && alert.properties.max_h[0] <= h.view.height);
    assert.deepEqual(alert.properties.bg, ["#1b1b1b"], "the host popover surface carries the alert");
    assert.deepEqual(alert.properties.border_color, ["#303030"]);
    // One native popover shape: a soft host edge and elevation, not a panel.
    assert.deepEqual(alert.properties.rounded, [10]);
    assert.ok(alert.properties.shadow_md, "the alert shares the host menu's elevation");
    assert.deepEqual([alert.properties.px[0], alert.properties.py[0]], [10, 4], "balanced compact insets");
    assert.ok(alert.properties.items_center, "message and actions share one vertical center");
    assert.equal(alert.properties.items_start, undefined, "no first-line offset");
    const message = descendants(alert).find(node => node.properties.text_color && childText(node).join("") === long);
    assert.ok(message, "the whole message is painted");
    assert.equal(message.properties.truncate, undefined, "a long message wraps instead of truncating");
    assert.equal(message.properties.mt, undefined, "the message is not nudged off the action baseline");
    assert.deepEqual(message.properties.text_color, [h.host.theme.foreground], "the message keeps normal foreground ink");
    const dismiss = nodes.get("dismiss-note");
    assert.equal(dismiss.properties.nativeType, "Button");
    assert.equal(dismiss.properties.tab_stop[0], true, "Dismiss is keyboard reachable");
    assert.equal(dismiss.properties.accessibility_label[0], "Dismiss message");
    assert.equal(dismiss.properties.tooltip[0], "Dismiss message");
    assert.deepEqual(dismiss.properties.size, [32], "the close keeps the host 32px target");
    assert.ok(descendants(dismiss).some(node => node.properties?.asset?.endsWith("/close.svg")),
      "Dismiss is the familiar host close glyph, not a text button");
    const mark = nodes.get("jira-peek-severity");
    assert.ok(mark, "an error leads with a severity mark");
    assert.deepEqual(descendants(mark).find(node => node.properties.h?.[0] === 7).properties.bg, ["#f7768e"]);
    assert.equal(descendants(alert).some(node => node.properties?.size?.[0] === 6), false,
      "no informational dot remains");
  }
  const light = harness(); light.host.settings.ui_font_size = 16;
  light.host.theme.popover = "#fbf1c7"; light.host.theme.background = "#fdf6e3"; light.host.theme.blocked = "#9d0006";
  light.host.theme.working = "#b57614";
  light.view.search(light.cx);
  light.view.alertNote("warning", "Fictional light warning", light.cx);
  const lightNodes = light.render(), lightAlert = lightNodes.get("jira-peek-toast");
  assert.deepEqual(lightAlert.properties.bg, ["#fbf1c7"], "a light theme keeps its own popover surface");
  assert.equal(lightAlert.properties.role[0], "status", "a warning is polite, not an assertive failure");
  assert.deepEqual(descendants(lightNodes.get("jira-peek-severity")).find(node => node.properties.h?.[0] === 7).properties.bg,
    ["#b57614"], "a warning borrows the host attention tone");
  const plain = harness(); plain.host.theme.background = "#101010";
  plain.view.search(plain.cx); plain.view.alertNote("warning", "Fictional warning", plain.cx);
  assert.deepEqual(plain.render().get("jira-peek-toast").properties.bg, ["#101010"],
    "without a popover role the host background fills the alert");
});

test("the alert follows the Split reader origin and yields to open menus", () => {
  const h = harness(); h.view.search(h.cx);
  h.render().get("jira-peek").events.on_size_change({ width: 800, height: 600 }, h.cx);
  assert.equal(h.view.presentation, "split");
  h.view.alertNote("warning", "Fictional warning", h.cx);
  let alert = h.render().get("jira-peek-toast");
  assert.ok(alert.properties.absolute, "the alert floats over the reader, not the rail");
  const rail = h.view.railVisible ? h.view.railWidth : 0;
  const origin = rail + Math.max(0, ((h.view.width - rail) - h.view.readerWidth) / 2) +
    h.view.contentInsetFor(h.view.readerRegionWidth);
  assert.ok(alert.properties.left[0] === origin, "the alert starts in the reader column, not the rail");
  // Menus own their layer; the same alert returns when they close.
  click(h, "more");
  assert.equal(h.view.headerMenuOpen, true);
  assert.equal(h.render().has("jira-peek-toast"), false, "no alert under the header menu");
  click(h, "more");
  assert.equal(h.view.headerMenuOpen, false);
  alert = h.render().get("jira-peek-toast");
  assert.ok(alert, "the alert returns after the menu closes");
  assert.ok(childText(alert).includes("Fictional warning"));
  const nodes = h.render();
  nodes.get("jira-reader-title").mouseDown.right({}, h.cx);
  assert.ok(h.view.rowContextMenu);
  assert.equal(h.render().has("jira-peek-toast"), false, "no alert under a row menu");
  h.view.closeRowContextMenu(h.cx, false);
  assert.ok(h.render().has("jira-peek-toast"));
});

test("the routine cue never takes a focus caption or a visible menu keycap", () => {
  const h = harness(); h.view.search(h.cx);
  h.view.select(h.view.issueActionKey(), h.cx, true);
  h.view.cueNote("Copied", h.cx);
  let nodes = h.render();
  assert.ok(nodes.has("jira-peek-cue"));
  assert.ok(nodes.has("shortcuts"), "? Keys keeps its place");
  // A focused icon action owns the caption; the cue yields instead of covering it.
  h.view.actionFocus["quick-copy-key"].focus();
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false);
  assert.ok(nodes.get("jira-focus-caption"), "the focus caption keeps the slot");
  assert.ok(childText(nodes.get("jira-focus-caption")).join(" ").includes("Copy key"));
  assert.equal(nodes.get("jira-control-hint").properties.h[0], h.view.chromeHeight,
    "the caption and cue never change the footer height");
  // Outside the reader the footer returns its own caption/hint; no cue floats.
  h.view.typing = true;
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false);
  assert.equal(nodes.has("jira-peek-toast"), false);
  assert.ok(nodes.has("jira-control-hint"));
});

test("JP-047: Card and Guard give the alert the space a footer they never mount would take", () => {
  const long = "Could not load Jira data. Refresh to retry. " + "Fictional detail. ".repeat(12);
  for (const [width, height, presentation] of [[300, 300, "card"], [220, 420, "guard"]]) {
    const h = harness(); h.view.search(h.cx);
    h.render().get("jira-peek").events.on_size_change({ width, height }, h.cx);
    assert.equal(h.view.presentation, presentation);
    h.view.alertNote("error", long, h.cx);
    const nodes = h.render(), alert = nodes.get("jira-peek-toast");
    assert.equal(nodes.has("jira-control-hint"), false, `${presentation} mounts no footer band`);
    assert.deepEqual(alert.properties.bottom, [20], "the alert keeps its own bottom gap");
    assert.deepEqual(alert.properties.max_h, [h.view.height - h.view.headerHeight - 24],
      "no footer height is reserved where none is mounted");
  }
  const h = harness(); h.view.search(h.cx);
  h.render().get("jira-peek").events.on_size_change({ width: 320, height: 500 }, h.cx);
  assert.equal(h.view.presentation, "stack");
  h.view.alertNote("error", long, h.cx);
  assert.deepEqual(h.render().get("jira-peek-toast").properties.max_h,
    [h.view.height - h.view.headerHeight - h.view.footerHeight - 24], "a mounted footer keeps its reserve");
});

test("JP-047: only a warning that really overflows joins the tab order and paints focus", () => {
  const long = "Fictional warning " + "with more detail ".repeat(24);
  const h = harness(); h.view.search(h.cx);
  h.render().get("jira-peek").events.on_size_change({ width: 420, height: 500 }, h.cx);
  assert.equal(h.view.presentation, "stack");
  h.view.alertNote("warning", long, h.cx);
  let nodes = h.render();
  const message = () => nodes.get("jira-peek-alert-message");
  const measure = (height) => nodes.get("jira-peek-alert-message-text").events.on_size_change({ width: 200, height }, h.cx);
  assert.equal(message().properties.tab_stop, undefined, "an unmeasured message adds no stop");
  // The message fits: its own measurement never adds a stop.
  measure(40);
  nodes = h.render();
  assert.equal(message().properties.tab_stop, undefined, "a fitting message never joins the tab order");
  assert.equal(nodes.get("dismiss-note").properties.tab_stop[0], true, "Dismiss keeps its stop");
  // A real overflow makes the scroll region reachable and loses no control.
  const maxH = nodes.get("jira-peek-toast").properties.max_h[0];
  measure(maxH + 40);
  nodes = h.render();
  assert.equal(message().properties.tab_stop[0], true, "the overflowing message is keyboard reachable");
  assert.equal(message().properties.tab_index[0], 0);
  assert.equal(message().properties.track_focus.length, 1);
  assert.equal(message().properties.accessibility_label[0], "Message, scrollable for the full text");
  assert.deepEqual(message().properties.border_color, ["#00000000"], "no ring at rest");
  assert.equal(nodes.get("dismiss-note").properties.tab_stop[0], true, "Dismiss survives the extra stop");
  // Focus paints the alert edge so the message owner is visible without a
  // second border, and a new message is not judged by the old measurement.
  h.view.actionFocus["alert-message"].focus();
  nodes = h.render();
  assert.deepEqual(nodes.get("jira-peek-toast").properties.border_color, [h.host.theme.accent]);
  assert.deepEqual(message().properties.border_color, [h.host.theme.accent]);
  h.view.alertNote("warning", "Short fictional warning.", h.cx);
  nodes = h.render();
  assert.equal(message().properties.tab_stop, undefined, "a replacement message starts unmeasured");
});

test("JP-047: the alert message's own scroll area decides when it needs a stop", () => {
  const long = "Fictional warning " + "with more detail ".repeat(24);
  const h = harness(); h.view.search(h.cx);
  h.render().get("jira-peek").events.on_size_change({ width: 420, height: 500 }, h.cx);
  h.view.alertNote("warning", long, h.cx);
  let nodes = h.render();
  assert.ok(h.view.alertScroll, "the alert keeps its own scroll position");
  assert.ok(nodes.get("jira-peek-alert-message").properties.track_scroll, "the message tracks that handle");
  // The host's own content/viewport answer wins over any guessed height.
  h.view.alertScroll.viewport_size = () => ({ width: 100, height: 90 });
  h.view.alertScroll.content_size = () => ({ width: 100, height: 300 });
  nodes.get("jira-peek-alert-message-text").events.on_size_change({ width: 200, height: 20 }, h.cx);
  nodes = h.render();
  assert.equal(nodes.get("jira-peek-alert-message").properties.tab_stop[0], true,
    "a real content overflow is reachable even when a child reports a fitting height");
  // Content that fits never adds the stop, so Undo and Dismiss stay the only stops.
  h.view.alertNote("warning", "Short fictional warning.", h.cx);
  nodes = h.render();
  h.view.alertScroll.content_size = () => ({ width: 100, height: 60 });
  nodes.get("jira-peek-alert-message-text").events.on_size_change({ width: 200, height: 20 }, h.cx);
  nodes = h.render();
  assert.equal(nodes.get("jira-peek-alert-message").properties.tab_stop, undefined);
  assert.equal(nodes.get("dismiss-note").properties.tab_stop[0], true);
});

test("JP-047: a focused alert pauses expiry and hands focus back when its control goes", async () => {
  const setup = () => {
    const h = harness();
    h.view.demo = false; h.view.pump = () => {};
    h.host.terminals.push({ address: h.view.model.source, state: "live" });
    h.view.search(h.cx);
    h.view.input.edit("catalog");
    click(h, "follow");
    return h;
  };
  // The control under the keyboard is never taken away by its own timer.
  let h = setup(); h.render();
  h.view.actionFocus["undo-filter-clear"].focus();
  h.host.timers.findLast(timer => timer.ms === 2500).fire();
  assert.equal(h.view.notePaused, true, "a focused alert pauses its expiry");
  assert.equal(h.view.note, "Filter cleared");
  assert.equal(h.view.noteTimer, null, "a paused alert arms no second timer");
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.note, "Filter cleared", "the wake leaves a still-focused alert alone");
  assert.equal(h.view.noteTimer, null, "resuming does not poll while focus stays");
  assert.equal(h.render().has("undo-filter-clear"), true);
  // Leaving the control resumes; the expired alert retires and steals nothing.
  h.view.handle.focus();
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.note, "");
  assert.equal(h.view.notePaused, false);
  assert.equal(h.render().has("jira-peek-toast"), false);
  assert.equal(h.view.handle.is_focused(), true, "an unrelated focus is never touched");

  // Undo activation restores the filter and hands the keyboard to the reader.
  h = setup(); h.render();
  const state = h.view.model.current;
  assert.equal(state.query, "", "Follow cleared the filter");
  click(h, "undo-filter-clear");
  assert.equal(state.query, "catalog", "the intended filter restoration still runs");
  assert.equal(h.view.input.value(), "catalog");
  assert.equal(h.view.handle.is_focused(), true, "Undo keeps its own focus target for the restored list");
  assert.equal(h.render().has("jira-peek-toast"), false);

  // Dismiss on Card hands focus to the always-mounted root, not a hidden reader.
  h = harness(); h.view.search(h.cx);
  h.render().get("jira-peek").events.on_size_change({ width: 300, height: 300 }, h.cx);
  assert.equal(h.view.presentation, "card");
  h.view.alertNote("error", "Fictional failure", h.cx);
  h.render();
  click(h, "dismiss-note");
  assert.equal(h.view.rootFocus.is_focused(), true, "Card hands focus to its mounted root");
  assert.equal(h.render().has("jira-peek-toast"), false);

  // A replacement that drops the focused Undo hands focus back too.
  h = setup(); h.render();
  h.view.actionFocus["undo-filter-clear"].focus();
  h.view.alertNote("error", "Fictional failure", h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true, "a replacement returns focus to the reader");
  assert.equal(h.render().has("undo-filter-clear"), false);
  // A focused message never survives its own text being replaced.
  h = harness(); h.view.search(h.cx);
  h.view.alertNote("warning", "Fictional warning", h.cx);
  h.render();
  h.view.actionFocus["alert-message"].focus();
  h.view.alertNote("warning", "Fictional other warning", h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true, "a replaced message hands focus back");
  // With focus elsewhere, a dismissal leaves it exactly where it was.
  h = setup(); h.render();
  h.view.handle.focus();
  h.view.alertNote("error", "Fictional failure", h.cx);
  h.view.dismissAlert(); h.cx.notify();
  assert.equal(h.view.handle.is_focused(), true, "an unrelated focus survives dismissal");
  // Disposal cancels a paused alert's timer and never chases focus afterwards.
  h = setup(); h.render();
  h.view.actionFocus["undo-filter-clear"].focus();
  h.host.timers.findLast(timer => timer.ms === 2500).fire();
  assert.equal(h.view.notePaused, true);
  await h.view.close(h.cx);
  assert.equal(h.view.closed, true);
  assert.equal(h.view.noteTimer, null);
  assert.equal(h.view.rowWakeTimer, null, "a closed panel cancels the wake that would resume");
  assert.equal(h.view.notePaused, true, "disposal leaves the paused alert alone");
});

test("a queued row action rejects unavailable rows, source changes and auxiliary screens visibly", () => {
  for (const change of [h => h.view.input.edit("unmatched-fictional-filter"), h => h.view.model.useSource("fictional-other"),
    h => h.view.openOptions(h.cx)]) {
    const h = harness(); h.view.search(h.cx);
    h.render().get("row-copy-key-DEMO-1038").events.on_click({}, h.cx);
    change(h); h.view.drainRowActions(h.cx);
    assert.deepEqual(h.host.clipboard, [], String(change));
    assert.match(h.view.note, /no longer available/);
  }
});

test("reader pin handlers resolve the live selection and source without remounting", () => {
  for (const expanded of [false, true]) for (const changeSource of [false, true]) {
    const h = harness();
    if (expanded) h.view.search(h.cx);
    const pin = h.render().get("quick-pin").events.on_change;
    if (changeSource) {
      h.view.model.useSource("fictional-second"); h.view.model.merge(["DEMO-6001"]);
      h.view.select("DEMO-6001", h.cx, false, !expanded);
    } else h.view.select("DEMO-1038", h.cx, false, !expanded);
    const selected = h.view.issueActionKey();
    assert.ok(selected);
    pin(true, h.cx); h.view.drainRowActions(h.cx);
    assert.equal(h.view.model.current.pinnedIssueKey, selected);
    pin(false, h.cx); h.view.drainRowActions(h.cx);
    assert.equal(h.view.model.current.pinnedIssueKey, null);
  }
});

test("a retained reader pin gives visible feedback when the live issue cannot be pinned", () => {
  for (const change of [h => h.view.model.clearList(), h => h.view.openHelp(h.cx),
    h => { h.view.model.useSource("manual"); h.view.model.merge(["DEMO-6001"]); h.view.select("DEMO-6001", h.cx); }]) {
    const h = harness(); const pin = h.render().get("quick-pin").events.on_change;
    change(h);
    let notifications = 0; h.cx.notify = () => notifications++;
    pin(true, h.cx);
    assert.equal(h.view.model.current.pinnedIssueKey, null);
    assert.match(h.view.note, /issue changed|require a terminal/); assert.ok(notifications);
  }
});

test("queued row pins survive projection and selection changes but never cross source or connection boundaries", () => {
  for (const change of [h => h.view.input.edit("DEMO"),
    h => h.view.select("DEMO-1019", h.cx, false, false)]) {
    const h = harness(); h.view.search(h.cx);
    h.render().get("row-pin-DEMO-1038").events.on_click({}, h.cx);
    change(h); h.view.drainRowActions(h.cx);
    assert.equal(h.view.model.current.pinnedIssueKey, "DEMO-1038");
  }
  for (const change of [h => h.view.epoch++, h => h.view.input.edit("no-matches"),
    h => { h.view.model.useSource("fictional-second"); h.view.model.merge(["DEMO-1038"]); },
    h => { h.view.model.config.projects = ["OTHER"]; }]) {
    const h = harness(); h.view.search(h.cx);
    h.render().get("row-pin-DEMO-1038").events.on_click({}, h.cx);
    change(h); h.view.drainRowActions(h.cx);
    assert.equal(h.view.model.current.pinnedIssueKey, null);
    assert.match(h.view.note, /no longer available/);
  }
});

test("a pinned unselected row has a visible hover glyph and an actionable persistent unpin", () => {
  const h = harness(); h.view.search(h.cx);
  const selected = h.view.model.current.selected, key = "DEMO-1038";
  h.view.model.toggleIssuePin(key);
  const nodes = h.render(), hover = nodes.get(`row-pin-${key}`), indicator = nodes.get(`row-pin-indicator-${key}`);
  const hovered = { bg() { return this; }, text_color(value) { this.color = value; return this; } };
  hover.properties.hover[0](hovered);
  assert.equal(hovered.color, h.host.theme.accent, "the pinned hover glyph keeps its accent");
  assert.notEqual(hovered.color, h.host.theme.foreground);
  assert.ok(descendants(hover).some(node => node.properties?.asset?.endsWith("/pin.svg")));
  assert.equal(hover.properties.accessibility_label[0], `Unpin issue ${key}`);
  assert.equal(indicator.properties.accessibility_label[0], `Unpin issue ${key}`);
  h.view.readerHandle.focus();
  indicator.events.on_mouse_down({}, h.cx);
  nodes.get(`issue-${key}`).events.on_click({}, h.cx);
  indicator.events.on_click({}, h.cx);
  h.view.drainRowActions(h.cx);
  assert.equal(h.view.model.current.pinnedIssueKey, null);
  assert.equal(h.view.model.current.selected, selected);
  assert.equal(h.view.handle.is_focused(), true, "explicit row actions focus the list while preserving the preview");
  indicator.events.on_click({}, h.cx); h.view.drainRowActions(h.cx);
  assert.equal(h.view.model.current.pinnedIssueKey, null, "an old unpin must never repin");
  assert.match(h.view.note, /no longer pinned/);
});

test("retained hover pin controls preserve their rendered pin or unpin intent", () => {
  for (const movePin of [false, true]) {
    const h = harness(); h.view.search(h.cx);
    const key = "DEMO-1038", selected = h.view.model.current.selected;
    h.view.model.toggleIssuePin(key);
    const stale = h.render().get(`row-pin-${key}`);
    assert.equal(stale.properties.accessibility_label[0], `Unpin issue ${key}`);
    h.view.model.toggleIssuePin(movePin ? selected : key);
    const pinBefore = h.view.model.current.pinnedIssueKey;
    stale.events.on_click({}, h.cx); h.view.drainRowActions(h.cx);
    assert.equal(h.view.model.current.pinnedIssueKey, pinBefore, "an obsolete hover unpin must not repin or move the pin");
    assert.match(h.view.note, /no longer pinned/);
  }
  const h = harness(); h.view.search(h.cx); const key = "DEMO-1038";
  const stale = h.render().get(`row-pin-${key}`);
  h.view.model.toggleIssuePin(key);
  stale.events.on_click({}, h.cx); h.view.drainRowActions(h.cx);
  assert.equal(h.view.model.current.pinnedIssueKey, key, "an obsolete hover pin must not unpin");
  assert.match(h.view.note, /already pinned/);
});

test("stale root issue shortcuts report rejection without acting on another issue", () => {
  for (const [key, modifiers] of [["p", {}], ["y", {}], ["y", {shift:true}], ["r", {}],
    ["c", {}], ["d", {}], ["enter", {platform:true}], ["enter", {control:true}]]) {
    const h = harness(); h.view.readerHandle.focus();
    const stale = h.render().get("jira-peek").events.on_key_down;
    h.view.select("DEMO-1038", h.cx);
    let notifications = 0, actions = 0;
    h.cx.notify = () => notifications++;
    h.view.refresh = h.view.toggleComments = h.view.toggleDetails = () => actions++;
    stale(h.key(key, modifiers), h.cx);
    assert.match(h.view.note, /issue changed/); assert.ok(notifications);
    assert.equal(h.view.model.current.pinnedIssueKey, null); assert.equal(actions, 0);
    assert.deepEqual(h.host.clipboard, []); assert.deepEqual(h.host.urls, []);
    assert.ok(childText(h.render().get("jira-peek")).includes(h.view.note));
  }
});

test("a retained root handler leaves unrelated controls and auxiliary screens alone", () => {
  for (const target of ["help", "options", "control"]) {
    const h = harness(); const stale = h.render().get("jira-peek").events.on_key_down;
    h.view.select("DEMO-1038", h.cx);
    if (target === "help") h.view.openHelp(h.cx);
    else if (target === "options") h.view.openOptions(h.cx);
    else h.view.actionFocus.more.focus();
    stale(h.key("p"), h.cx);
    assert.equal(h.view.note, ""); assert.equal(h.view.model.current.pinnedIssueKey, null);
    if (target === "options") assert.equal(h.view.moreOpen, true);
  }
});

test("a successful pin shows in the pin state and clears only the previous action rejection", () => {
  const h = harness(); h.view.readerHandle.focus();
  const stale = h.render().get("jira-peek").events.on_key_down;
  h.view.select("DEMO-1038", h.cx); stale(h.key("p"), h.cx);
  assert.match(h.view.note, /issue changed/);
  const key = h.view.issueActionKey();
  h.view.toggleIssuePin(h.cx);
  assert.equal(h.view.note, "", "a successful pin retires its own rejection");
  assert.equal(h.view.model.current.pinnedIssueKey, key);
  assert.equal(h.render().has("jira-peek-toast"), false, "a routine pin never floats");
  assert.equal(h.render().has("jira-peek-cue"), false, "the pin, its accent row and Return are the confirmation");
  h.view.alertNote("warning", "Unrelated connection warning", h.cx);
  h.view.toggleIssuePin(h.cx);
  assert.equal(h.view.note, "Unrelated connection warning", "an unrelated warning survives a later pin");
  assert.equal(h.view.model.current.pinnedIssueKey, null);
  h.view.search(h.cx); h.view.issueActionUnavailable(h.cx);
  pressRowAction(h, h.render(), "DEMO-1042", "pin");
  assert.equal(h.view.model.current.pinnedIssueKey, "DEMO-1042");
  assert.equal(h.view.note, "", "the successful row pin retires the rejection it replaced");
  h.view.issueActionUnavailable(h.cx);
  h.view.copyIssue(false, h.cx); assert.equal(h.view.note, "", "a successful copy clears its own stale rejection");
});

test("pin feedback explains unsupported and filtered selections without suggesting a blind retry", () => {
  const h = harness();
  h.view.model.useSource("manual"); h.view.model.merge(["DEMO-6001"]); h.view.select("DEMO-6001", h.cx);
  h.view.toggleIssuePin(h.cx); assert.equal(h.view.note, "Issue pins require a terminal source.");
  h.view.model.useSource("fictional-second"); h.view.model.merge(["DEMO-6001"]); h.view.select("DEMO-6001", h.cx);
  h.view.search(h.cx); h.view.input.edit("unmatched-fictional-filter");
  h.view.toggleIssuePin(h.cx); assert.equal(h.view.note, "Choose an issue in the current results before pinning.");
});

test("a routine pin changes the pin, accent row and Return in place with no footer band", () => {
  const h = harness(); h.view.search(h.cx);
  const key = h.view.issueActionKey();
  h.view.toggleIssuePin(h.cx);
  assert.equal(h.view.note, ""); assert.equal(h.view.cueText, "");
  let nodes = h.render();
  assert.equal(nodes.has("jira-peek-toast"), false, "no floating confirmation");
  assert.equal(nodes.has("jira-peek-cue"), false, "no footer confirmation");
  assert.ok(descendants(nodes.get("quick-pin")).some(node => node.properties?.asset?.endsWith("/pin.svg")));
  assert.equal(nodes.get("quick-pin").properties.pressed[0], true, "the pin control shows the pinned state in place");
  assert.ok(nodes.has("pinned-return"), "the Return control names the pinned issue");
  assert.ok(childText(nodes.get("pinned-return")).includes(`Return to ${key}`));
  assert.deepEqual(nodes.get("jira-control-hint").properties.h, [h.view.chromeHeight],
    "a pin never changes the footer height");
  h.view.toggleIssuePin(h.cx);
  assert.equal(h.view.model.current.pinnedIssueKey, null, "P again unpins without a message");
  nodes = h.render();
  assert.equal(nodes.has("pinned-return"), false);
});

test("asynchronous row rejection does not invoke input-event propagation APIs", () => {
  const h = harness(); h.view.search(h.cx);
  h.render().get("row-pin-DEMO-1038").events.on_click({}, h.cx);
  h.view.openOptions(h.cx);
  h.cx.stop_propagation = () => { throw new Error("No input event is being dispatched"); };
  h.view.drainRowActions(h.cx);
  assert.match(h.view.note, /no longer available/); assert.equal(h.view.moreOpen, false);
  assert.equal(h.view.model.current.pinnedIssueKey, null);
});

test("result summaries keep the full row width and only header buttons can copy or pin", () => {
  const h = harness(); h.view.search(h.cx);
  for (const width of [300, 360, 420]) for (const font of [13, 16, 20]) {
    h.view.width = width; h.host.settings.ui_font_size = font;
    if (h.view.presentation !== "stack") continue;
    const nodes = h.render(), selected = h.view.model.current.selected;
    const selectedSummary = nodes.get(`issue-summary-${selected}`);
    const key = h.view.model.rows().find(key => key !== selected), row = nodes.get(`issue-${key}`);
    const summary = row.childNodes[1];
    assert.deepEqual(summary.properties.w_full, selectedSummary.properties.w_full);
    assert.equal(summary.properties.pr, undefined, "actions do not reserve space on the summary line");
    for (const action of ["copy-key", "copy-link", "pin"]) {
      const button = nodes.get(`row-${action}-${key}`);
      assert.deepEqual(button.properties.size, nodes.get("quick-copy-key").properties.size);
      assert.equal(button.properties.h_full, undefined, "action targets do not extend onto the title");
    }
  }
  const key = h.view.model.rows()[1], nodes = h.render();
  nodes.get("jira-issue-scroll-viewport").events.on_mouse_down({bounds:{x:0,width:360},
    position:{x:330,y:100},local_position:{x:330,y:100}}, h.cx);
  const list = nodes.get("jira-issue-options"), index = list.childNodes.indexOf(nodes.get(`issue-${key}`));
  list.events.on_item_click(list.itemKeys[index], h.cx); h.view.drainRowActions(h.cx);
  assert.equal(h.view.model.current.selected, key);
  assert.deepEqual(h.host.clipboard, []);
  assert.equal(h.view.model.current.pinnedIssueKey, null);
});

test("filtered-list pages end at complete rows and Page Down matches the visible page across font sizes", () => {
  const h = harness(); h.view.model.merge(Array.from({length: 20}, (_, i) => `DEMO-${3000+i}`));
  h.view.search(h.cx);
  for (const font of [13, 16, 20, 24]) {
    // Keep a Stack geometry at every font: 28u is the Card ceiling and 58u
    // would turn the widest case into Split.
    h.view.width = Math.max(400, Math.ceil(28 * font) + 1);
    for (const height of [300, 379, 380, 499, 500, 800]) {
      h.host.settings.ui_font_size = font; h.view.height = height;
      if (h.view.presentation !== "stack") continue;
      const first = h.view.model.rows()[0]; h.view.select(first, h.cx, false, false);
      const nodes = h.render(), extent = nodes.get("jira-compact-results").properties.h[0] - 2;
      const page = Math.floor(extent / h.view.issueRowHeight);
      assert.equal(extent - page * h.view.issueRowHeight,
        0, "automatic pages contain only complete rows");

      assert.ok(page >= 1 && page <= (height < 500 ? 2 : 4));
      h.view.handle.focus(); nodes.get("issue-list").events.on_key_down(h.key("pagedown"), h.cx);
      assert.equal(h.view.model.current.selected, h.view.model.rows()[page]);
    }
  }
});

test("dragging the list border tracks fractional pointer movement at host zoom without snapping", () => {
  const h = harness(); h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`));
  h.view.height = 400; h.host.settings.zoom = 1.5; h.view.search(h.cx);
  let nodes = h.render();
  const initialHeight = nodes.get("jira-compact-results").properties.h[0];
  const selected = h.view.model.current.selected, query = h.view.model.current.query;
  nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:200 + 1.5 * (h.view.issueRowHeight * 3 + 2 - initialHeight + 0.25)}}, h.cx);
  const baseline = h.view.listResize.height;
  for (const delta of [0.5, 1, 2, 1, 0]) {
    const y = 200 + 1.5 * (baseline - initialHeight + delta);
    nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y}}, h.cx);
    const dragging = h.render();
    assert.equal(dragging.get("jira-compact-results").properties.h[0], baseline + delta);
    assert.ok(dragging.has("jira-list-resize-capture"));
  }
  nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
  nodes = h.render();
  assert.equal(nodes.has("jira-list-resize-capture"), false);
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 3 + 2.25);
  assert.ok(nodes.get("jira-peek-body").properties.overflow_y_scrollbar, "short panels scroll together to retain the reader");
  assert.equal(h.view.model.current.selected, selected);
  assert.equal(h.view.model.current.query, query);
  h.view.handle.focus(); nodes.get("issue-list").events.on_key_down(h.key("pagedown"), h.cx);
  assert.equal(h.view.model.current.selected, h.view.model.rows()[3]);
  h.view.listHeightPx -= 0.5;
  assert.equal(h.view.issuePageSize(12), 2, "frame borders and a partial row must not count toward Page Down");
  h.view.listHeightPx += 0.5;
  h.view.model.filter("DEMO-3000"); h.render();
  assert.equal(h.view.issueListHeight(1), h.view.issueRowHeight + 2);
  h.view.model.filter(""); h.render();
  assert.equal(h.view.issueListHeight(12), h.view.issueRowHeight * 3 + 2.25);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:900}}, h.cx);
  assert.equal(h.view.listHeightPx, h.view.issueRowHeight * 3 + 2.25, "movement after release must not resize");
});

test("resizing while fewer matches are shown keeps the chosen height", () => {
  const h = harness(); h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`));
  h.view.height = 400;
  h.view.search(h.cx);
  let nodes = h.render();
  nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:200 + h.view.issueRowHeight * 4}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
  const chosen = h.view.listHeightPx;
  assert.equal(chosen, h.view.issueRowHeight * 4 + 2);

  h.view.model.filter("DEMO-3000"); nodes = h.render();
  assert.equal(h.view.issueListHeight(1), h.view.issueRowHeight + 2);

  // Below the drag threshold, a click on the short list's edge keeps the choice.
  for (const wobble of [1, 5]) {
    nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
    nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:200 + wobble}}, h.cx);
    nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
    assert.equal(h.view.listHeightPx, chosen);
  }

  // The visible list is already at the one-row minimum, so an upward drag
  // cannot shrink it and must not replace the larger hidden choice either.
  nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:190}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
  assert.equal(h.view.listHeightPx, chosen);

  // Crossing the threshold and returning to the press point keeps the choice.
  nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:210}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:200}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
  assert.equal(h.view.listHeightPx, chosen);
  h.view.model.filter(""); nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").properties.h[0], chosen,
    "clearing the filter must restore the chosen height");

  h.view.model.filter("DEMO-3000"); nodes = h.render();
  // A deliberate drag from the short list previews and stores a new choice even
  // though only one match can fill it.
  nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:200 + h.view.issueRowHeight}}, h.cx);
  nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 2 + 2);
  nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
  assert.equal(h.render().get("jira-compact-results").properties.h[0], h.view.issueRowHeight + 2,
    "the temporary shrink returns after release");
  h.view.model.filter(""); nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 2 + 2);
});

test("filtered resizing keeps the chosen height with two or three matches", () => {
  for (const matches of [2, 3]) {
    const h = harness(); h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`));
    h.view.height = 400;
    h.view.search(h.cx);
    let nodes = h.render();
    nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
    nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:200 + h.view.issueRowHeight * 4}}, h.cx);
    nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
    const chosen = h.view.listHeightPx;
    assert.equal(chosen, h.view.issueRowHeight * 4 + 2);

    for (let i = 0; i < matches; i++)
      h.view.model.metadata.set(`DEMO-${3000+i}`, { summary: "needle", status: "Open" });
    h.view.model.filter("needle"); nodes = h.render();
    assert.equal(h.view.model.compactSlots().length, matches);
    assert.equal(h.view.issueListHeight(matches), matches * h.view.issueRowHeight + 2);

    nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
    nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y:201}}, h.cx);
    nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
    assert.equal(h.view.listHeightPx, chosen, `${matches} matches must keep the choice`);
    h.view.model.filter(""); nodes = h.render();
    assert.equal(nodes.get("jira-compact-results").properties.h[0], chosen);
  }
});

test("list resizing stays bounded and stops when the pointer leaves the panel", () => {
  const h = harness(); h.view.search(h.cx);
  let nodes = h.render();
  const start = () => nodes.get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx);
  const move = y => nodes.get("jira-peek").events.on_mouse_move({position:{x:200,y}}, h.cx);
  start(); move(2000);
  assert.equal(h.render().get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 4 + 2);
  move(-2000);
  assert.equal(h.render().get("jira-compact-results").properties.h[0], h.view.issueRowHeight + 2);
  nodes.get("jira-peek").events.on_hover(false, h.cx);
  assert.equal(h.view.listHeightPx, h.view.issueRowHeight + 2);
  move(2000); assert.equal(h.view.listHeightPx, h.view.issueRowHeight + 2);
  h.view.model.current.pinnedIssueKey = h.view.model.rows()[0];
  nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 2 + 2,
    "a fixed pin must leave one scrolling row");
});

test("each result sizes its key independently and keeps full-width summaries", () => {
  for (const width of [300, 360, 420]) {
    const h = harness(); h.view.model.merge(["DEMO-2"]);
    h.view.select("DEMO-1042", h.cx, false, false); h.view.search(h.cx);
    h.view.width = width;
    const before = h.render().get("issue-key-DEMO-2").properties.w;
    h.view.model.merge(["DEMO-900000000000000"]);
    const nodes = h.render();
    assert.deepEqual(nodes.get("issue-key-DEMO-2").properties.w, before, "a long-key arrival must not widen existing rows");
    assert.ok(nodes.get("issue-key-DEMO-2").properties.w[0] < nodes.get("issue-key-DEMO-900000000000000").properties.w[0]);
    for (const key of h.view.model.rows()) assert.equal(nodes.get(`issue-summary-${key}`).properties.pr, undefined);
    h.view.model.filter("DEMO-2");
    assert.deepEqual(h.view.model.rows(), ["DEMO-2"], "filter removes the long row");
    assert.deepEqual(h.render().get("issue-key-DEMO-2").properties.w, before, "filtering must not resize a retained key");
    h.view.model.filter("");
  }
});

test("the selected result owns its actions once, with no checkmark or duplicate identity below", () => {
  const h = harness(); h.view.search(h.cx);
  const key = h.view.model.current.selected, issue = h.view.model.details.get(key), nodes = h.render();
  assert.equal(childText(nodes.get("jira-peek")).filter(text => text === key).length, 1);
  assert.equal(childText(nodes.get("jira-issue-summary")).filter(text => text === issue.summary).length, 1);
  assert.equal(nodes.has(`issue-${key}`), true);
  assert.equal(nodes.has("jira-selected-position"), false);
  assert.ok(nodes.get("jira-reader-title").properties.accessibility_label[0].includes("1 of 4 matching results"));
  assert.equal(descendants(nodes.get(`issue-${key}`)).some(node => node.properties.asset === "mods/jira-peek/icons/check.svg"), false);
  const virtual = descendants(nodes.get("jira-issue-options"));
  for (const id of ["quick-copy-key", "quick-copy-link", "quick-pin", "open"]) {
    assert.equal(virtual.includes(nodes.get(id)), true, id);
    assert.ok(descendants(nodes.get(`issue-${key}`)).includes(nodes.get(id)), id);
    assert.equal(descendants(nodes.get("jira-reader-title")).includes(nodes.get(id)), false, id);
  }
  assert.ok(descendants(nodes.get("jira-freshness-row")).includes(nodes.get("quick-refresh")));
});

test("captures append automatically without moving existing rows, resizing the viewport or selecting them", () => {
  const h = harness(); h.view.search(h.cx);
  const before = h.render(), key = h.view.model.current.selected;
  const itemKeys = before.get("jira-issue-options").itemKeys;
  const height = before.get("jira-compact-results").properties.h;
  const filterHeight = before.get("jira-filter-bar").properties.h;
  const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
  h.view.model.merge(["DEMO-2001", "DEMO-2002", "DEMO-2003", "DEMO-2004", "DEMO-2005", "DEMO-2006"]);
  h.view.model.accept({ key: "DEMO-2001", summary: "New fictional issue" }); h.view.reconcilePreview(h.cx);
  const after = h.render();
  assert.deepEqual(after.get("jira-issue-options").itemKeys.slice(0, itemKeys.length), itemKeys);
  assert.equal(after.get("jira-issue-options").itemKeys.length, itemKeys.length + 6);
  assert.deepEqual(after.get("jira-compact-results").properties.h, height, "arrivals keep the page stable");

  assert.deepEqual(after.get("jira-filter-bar").properties.h, filterHeight);
  assert.equal(h.view.model.current.selected, key); assert.deepEqual(scrolls, []);
  assert.equal(after.has("jira-filter-count"), false);
  assert.equal(after.has("update-results"), false);
  assert.equal(after.has("jira-results-status"), false);
  before.get("jira-issue-options").events.on_item_click(itemKeys[1], h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1038", "an existing click target remains valid during append-only arrivals");
});

test("queued card, toggle, row, Options and shortcut events cannot redirect after A to B to A", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.search(h.cx);
  const selected = h.view.model.current.selected, before = h.render();
  const list = before.get("jira-issue-options"), rowId = list.itemKeys[1];
  const copy = before.get("quick-copy-key").events.on_click;
  const pin = before.get("quick-pin").events.on_change;
  const shortcut = before.get("jira-peek").events.on_key_down;
  h.view.select("DEMO-1038", h.cx, false, false); h.view.select(selected, h.cx, false, false);
  copy({}, h.cx); pin(true, h.cx); list.events.on_item_click(rowId, h.cx); shortcut(h.key("y"), h.cx);
  assert.deepEqual(h.host.clipboard, []); assert.equal(h.view.model.current.pinnedIssueKey, null);
  assert.equal(h.view.model.current.selected, selected);
  h.view.rowWakeTimer.fire(); // Complete queued rejections before testing a new Options lease.
  h.view.openOptions(h.cx); const issueOption = h.render().get("copy-issue").events.on_click;
  h.view.model.select("DEMO-1038"); h.view.model.select(selected);
  issueOption({}, h.cx);
  assert.deepEqual(h.host.clipboard, []); assert.equal(h.view.moreOpen, false);
  assert.match(h.view.note, /The issue changed\. Try the action again\./);
});

test("queued actions cannot survive source A to B to A or invalidation and reactivation", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.search(h.cx);
  const key = h.view.model.current.selected, source = h.view.model.source;
  let action = h.render().get("quick-copy-key").events.on_click;
  h.view.model.useSource("fictional-other"); h.view.model.merge(["DEMO-5000"]); h.view.model.useSource(source);
  action({}, h.cx); assert.deepEqual(h.host.clipboard, []);
  const issue = h.view.model.details.get(key);
  h.view.input.edit("filters"); action = h.render().get("quick-copy-key").events.on_click;
  h.view.model.accept({ ...issue, summary: "Harbor" }); h.view.reconcilePreview(h.cx);
  h.view.model.accept(issue); h.view.reconcilePreview(h.cx);
  action({}, h.cx); assert.deepEqual(h.host.clipboard, []);
  assert.equal(h.view.model.current.selected, key);
  click(h, "quick-copy-key"); assert.deepEqual(h.host.clipboard, [key]);
});

test("invalidation with one survivor repairs focus and passively previews without reading it", () => {
  const h = harness(), m = h.view.model;
  m.accept({ ...m.details.get("DEMO-1042"), summary: "Orchard first" });
  m.accept({ ...m.details.get("DEMO-1038"), summary: "Orchard second" });
  h.view.search(h.cx); h.view.input.edit("orchard"); h.view.actionFocus.open.focus();
  const interaction = h.view.lastInteraction;
  m.accept({ ...m.details.get("DEMO-1042"), summary: "Harbor" }); h.view.reconcilePreview(h.cx);
  assert.equal(h.view.handle.is_focused(), true); assert.equal(m.current.selected, "DEMO-1038");
  assert.equal(h.view.issueActionKey(), "DEMO-1038"); assert.equal(h.view.lastInteraction, interaction);
  clickResult(h, "DEMO-1038");
  assert.equal(m.current.selected, "DEMO-1038"); assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.render().has("jira-issue-options"), true);
  assert.equal(h.render().has("jira-selected-position"), false);
  assert.ok(h.render().get("jira-reader-title").properties.accessibility_label[0].includes("1 of 1 matching results"));
  h.render().get("issue-list").events.on_key_down(h.key("Enter"), h.cx);
  assert.equal(h.view.issuesExpanded, false); assert.equal(h.view.issueActionKey(), "DEMO-1038");
});

test("metadata-only matches become available immediately without another control or focus change", () => {
  const h = harness(); h.view.search(h.cx); h.view.input.edit("orchard");
  const key = h.view.model.current.selected;
  h.view.model.accept({ ...h.view.model.details.get(key), summary: "Orchard" }); h.view.reconcilePreview(h.cx);
  assert.equal(h.view.model.current.unseen.size, 0); assert.deepEqual(h.view.model.rows(), [key]);
  assert.equal(h.render().has("update-results"), false);
  assert.equal(h.view.input.is_focused(), true); assert.equal(h.view.issueActionKey(), key);
  assert.equal(h.render().has("jira-issue-options"), true);
});

test("outside-filter reader grants survive reader Help but not reopening, auxiliary screens and blind collapse", () => {
  const h = harness(); h.view.search(h.cx); h.view.input.edit("filters");
  h.view.model.merge(["DEMO-6000"]); h.view.readNew(h.cx);
  assert.equal(h.view.issueActionKey(), "DEMO-6000");
  h.view.openHelp(h.cx); h.view.closeHelp(h.cx); assert.equal(h.view.issueActionKey(), "DEMO-6000");
  h.render().get("jira-reader-title").mouseDown.right({}, h.cx);
  assert.equal(h.view.rowContextMenu.key, "DEMO-6000");
  h.view.closeRowContextMenu(h.cx);
  h.view.search(h.cx); assert.equal(h.view.issueActionKey(), null);
  h.view.openOptions(h.cx); h.view.openHelp(h.cx); h.view.closeHelp(h.cx);
  h.view.issuesExpanded = false; h.view.copyIssue(false, h.cx);
  assert.equal(h.view.issueActionKey(), null); assert.deepEqual(h.host.clipboard, []);
  h.view.model.current.pinnedIssueKey = "DEMO-6000"; h.view.returnToPin(h.cx);
  assert.equal(h.view.issueActionKey(), "DEMO-6000");
  h.view.search(h.cx); click(h, "results-clear-filter");
  assert.equal(h.view.issueActionKey(), "DEMO-6000"); assert.equal(h.view.input.value(), "");
});

test("reader entry ends editing even if the host omits blur when the filter unmounts", () => {
  const h = harness(); h.view.search(h.cx); h.view.input.edit("1042");
  h.view.input.blur = () => {};
  h.view.input.events.submit({}, h.cx);
  assert.equal(h.view.typing, false); assert.equal(h.view.readerHandle.is_focused(), true);
  h.dispatch("y"); assert.deepEqual(h.host.clipboard, ["DEMO-1042"]);
});

test("arrows after a filter edit use current matches even before the next frame is rendered", () => {
  const h = harness(); h.view.search(h.cx);
  const keyDown = h.render().get("jira-peek").events.on_key_down;
  h.view.input.edit("add");
  keyDown(h.key("ArrowDown"), h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1019");
  assert.equal(h.view.input.is_focused(), true); assert.equal(h.view.input.value(), "add");
});

test("rapid results navigation and Enter use the current selection between frames", () => {
  const h = harness(); h.view.search(h.cx); h.view.handle.focus();
  const keyDown = h.render().get("issue-list").events.on_key_down;
  keyDown(h.key("ArrowDown"), h.cx); keyDown(h.key("ArrowDown"), h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1026");
  keyDown(h.key("Enter"), h.cx);
  assert.equal(h.view.issuesExpanded, false); assert.equal(h.view.issueActionKey(), "DEMO-1026");
});

test("long titles always lead the scrollable body and late configured headers join the reader without moving the title", () => {
  for (const height of [379, 380, 499, 500, 800]) {
    const h = harness(), key = h.view.model.current.selected;
    h.view.width = Math.max(300, 28 * 20 + 1); h.view.height = height; h.host.settings.ui_font_size = 20;
    if (h.view.presentation !== "stack") continue;
    const issue = h.view.model.details.get(key), summary = "Keep the fictional catalog filters and keyboard context when returning from a saved item. ".repeat(8).trimEnd();
    h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
    h.view.fieldLayout.fields.push({ id: "customfield_10016", label: "Acceptance", section: "header" });
    h.view.model.accept({ ...issue, summary }); h.view.search(h.cx);
    const before = h.render();
    assert.equal(childText(before.get("jira-reader-title")).includes(summary), false);
    assert.equal(readerText(h).filter(text => text === summary).length, 1);
    const id = `reader-${h.view.epoch}-${h.view.model.source}-${key}`;
    assert.ok(Object.hasOwn(before.get("jira-peek-body").properties, "overflow_y_scrollbar") ||
      (Object.hasOwn(before.get(id).properties, "overflow_y_scroll") && readerScrollbar(before, id)),
      "the short panel or the reader still scrolls");
    h.view.model.accept({ ...issue, summary, metadata: [{ id: "customfield_10016", value: "Late acceptance text ".repeat(30) }] });
    const after = h.render(), grid = after.get("jira-header-fields");
    // Stack scrolls configured header fields with the body, so a late value
    // joins the reader instead of reserving fixed height under the identity.
    assert.ok(grid, "the late header value renders");
    assert.ok(descendants(after.get(`reader-${h.view.epoch}-${h.view.model.source}-${key}`)).includes(grid));
    assert.equal(childText(after.get("jira-reader-title")).includes("Late acceptance"), false);
  }
});

test("Stack scrolls body before a two-column header-field grid before Details", () => {
  const h = harness(), key = h.view.model.current.selected;
  h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
  for (const id of ["assignee", "priority"]) {
    h.view.fieldLayout.fields.find(field => field.id === id).section = "header";
  }
  const nodes = h.render(), reader = nodes.get(`reader-${h.view.epoch}-${h.view.model.source}-${key}`);
  const order = reader.childNodes.map(node => node.nativeId);
  const title = order.indexOf("jira-issue-summary"), freshness = order.indexOf("jira-freshness-row"),
    body = order.indexOf("reader-field-description"), grid = order.indexOf("jira-header-fields"),
    details = order.indexOf("jira-reader-details");
  assert.ok(title >= 0 && title < freshness && freshness < body && body < grid && grid < details,
    `${title} < ${freshness} < ${body} < ${grid} < ${details}`);
  assert.equal(descendants(nodes.get("jira-reader-title")).some(node => node.nativeId === "jira-header-fields"), false);
  const gridNode = nodes.get("jira-header-fields");
  assert.equal(gridNode.childNodes.length, 1);
  assert.deepEqual(gridNode.childNodes[0].childNodes.map(node => node.nativeId),
    ["header-field-assignee", "header-field-priority"]);
  assert.deepEqual(childText(nodes.get("header-field-assignee")), ["Assignee", "Alex Example"]);
  assert.deepEqual(childText(nodes.get("header-field-priority")), ["Priority", "High"]);
});

test("Stack hides only the panel title below 26u tall", () => {
  const h = harness();
  h.view.width = 400;
  h.view.height = 337;
  assert.equal(h.view.presentation, "stack");
  let nodes = h.render();
  assert.equal(nodes.has("jira-panel-title"), false);
  assert.deepEqual(childText(nodes.get("jira-panel-key")), [h.view.model.current.selected],
    "the freed header space carries the selected issue key");
  assert.deepEqual(nodes.get("jira-panel-key").properties.text_size, [h.view.metaTextSize]);
  assert.deepEqual(nodes.get("jira-panel-key").properties.font_family, [h.view.monoFont]);
  assert.ok(nodes.has("more")); assert.ok(nodes.has("hide"));
  h.view.height = 338;
  nodes = h.render();
  assert.ok(nodes.has("jira-panel-title"));
  assert.equal(nodes.has("jira-panel-key"), false);

  h.view.width = 300; h.view.height = 300;
  assert.equal(h.view.presentation, "card");
  assert.ok(h.render().has("jira-panel-title"), "Card keeps today's title");
  h.view.width = 800; h.view.height = 300;
  assert.equal(h.view.presentation, "split");
  assert.ok(h.render().has("jira-panel-title"), "Split below 26u keeps the title");
});

test("status labels keep one sentence case inside a soft chip tinted from the status role", () => {
  const h = harness();
  Object.assign(h.host.theme, { info: "#7aa2f7", success: "#9ece6a", working: "#fabd2f", done: "#c0caf5",
    blocked: "#f7768e" });
  h.view.search(h.cx);
  const selected = h.view.model.current.selected;
  let nodes = h.render();
  const header = nodes.get("header-field-status");
  assert.deepEqual(childText(header), ["In progress"], "the reader identity uses sentence case");
  const dot = descendants(header).find(node => node.properties.size?.[0] === 7);
  assert.ok(dot, "the status dot is seven pixels");
  assert.deepEqual(dot.properties.bg, ["#7aa2f7"], "In progress follows the info role");
  assert.equal(nodes.has("jira-status-chip"), false, "the Stack list uses unboxed labels");
  assert.ok(descendants(header).some(node => node.properties.text_color?.[0] === h.host.theme.muted));
  h.view.issuesExpanded = false;
  const chip = h.render().get("jira-status-chip");
  assert.ok(descendants(chip).some(node => node.properties.bg?.[0] === "#7aa2f7" && node.properties.opacity?.[0] === 0.16));
  h.view.issuesExpanded = true;
  nodes = h.render();

  const other = h.view.model.rows().find(key => key !== selected);
  const otherText = childText(nodes.get(`issue-${other}`));
  assert.ok(otherText.includes("In review"), "list rows use the same sentence case");
  assert.ok(descendants(nodes.get(`issue-${other}`)).some(node => node.properties.size?.[0] === 7));
  assert.deepEqual(descendants(nodes.get(`issue-${other}`)).find(node => node.properties.size?.[0] === 7).properties.bg,
    ["#fabd2f"], "In review uses the working role, not progress");
  const done = nodes.get("issue-DEMO-1026");
  const doneDot = descendants(done).find(node => node.properties.size?.[0] === 7);
  assert.deepEqual(doneDot.properties.border_color,
    ["#9ece6a"], "Done follows success rather than the older done role");
  assert.equal(doneDot.properties.bg, undefined, "Done is a ring, not a fill");
  const todo = nodes.get("issue-DEMO-1019");
  assert.deepEqual(descendants(todo).find(node => node.properties.size?.[0] === 7).properties.bg,
    [h.host.theme.muted], "To do stays quiet and muted");

  h.view.width = 1200; h.view.height = 800;
  nodes = h.render();
  assert.equal(h.view.presentation, "split");
  assert.deepEqual(childText(nodes.get(`issue-identity-${selected}`)), [selected, "In progress"]);
  assert.ok(descendants(nodes.get(`issue-identity-${selected}`)).some(node => node.properties.size?.[0] === 7));
  assert.ok(descendants(nodes.get(`issue-identity-${selected}`)).some(node =>
    node.properties.text_size?.[0] === h.view.secondaryTextSize), "the rail status keeps the 12px index step");
});

test("rows add one quiet assignee and update line under the summary", () => {
  const h = harness(); h.view.search(h.cx);
  const selected = h.view.model.current.selected;
  const other = h.view.model.rows().find(key => key !== selected);
  let nodes = h.render();
  assert.deepEqual(childText(nodes.get(`issue-meta-${other}`)), ["Alex Example · 31 Oct 2026"]);
  assert.deepEqual(nodes.get(`issue-meta-${other}`).properties.text_size, [h.view.metaTextSize]);
  assert.deepEqual(nodes.get(`issue-meta-${other}`).properties.tooltip, ["Alex Example · 31 Oct 2026"]);
  assert.deepEqual(childText(nodes.get(`issue-meta-${selected}`)), ["Alex Example · 31 Oct 2026"],
    "the selected Stack row keeps the same third line");
  assert.equal(h.view.issueRowHeight, 64, "three lines still fit the approved 64px row");
  assert.equal(h.view.issueIdentityHeight, 32, "the key/status identity keeps its 32px action row");
  // The summary leads: the key gains weight, status stays at the meta step and
  // the assignee line keeps a quiet two-pixel separation of its own.
  assert.deepEqual(nodes.get(`issue-key-${other}`).properties.font_medium, [], "the key anchors the row");
  assert.deepEqual(nodes.get(`issue-summary-${other}`).properties.line_height, [1.2]);
  assert.deepEqual(nodes.get(`issue-meta-${other}`).properties.line_height, [1.2]);
  assert.deepEqual(nodes.get(`issue-meta-${other}`).properties.pt, [2]);
  const statusText = descendants(nodes.get(`issue-identity-${other}`)).find(node =>
    node.properties.text_size && childText(node).join("") === "In review");
  assert.ok(statusText, "the row paints its status");
  assert.deepEqual(statusText.properties.text_size, [h.view.metaTextSize], "status sits below the key step");
  const count = descendants(nodes.get("reader-focus")).find(node => node.properties.px?.[0] === 4 &&
    childText(node).join("") === "4");
  assert.ok(count, "the Issues count stays beside its label");
  assert.equal(count.properties.border_1, undefined, "the count is a quiet number, not another pill");
  assert.equal(count.properties.bg, undefined);

  // A tall Stack panel keeps four complete rows at the default 360x624 size.
  Object.assign(h.view, { width: 360, height: 624 });
  assert.equal(h.view.presentation, "stack");
  assert.equal(h.view.issueListHeight(4), h.view.issueRowHeight * 4 + 2);
  nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 4 + 2);

  // Split's rail selected row carries the same line.
  Object.assign(h.view, { width: 1200, height: 800 });
  assert.equal(h.view.presentation, "split");
  nodes = h.render();
  assert.deepEqual(childText(nodes.get(`issue-meta-${selected}`)), ["Alex Example · 31 Oct 2026"]);
  assert.deepEqual(nodes.get("jira-selected-result").properties.bg, [h.host.theme.selected]);

  // Missing metadata omits the line instead of inventing a placeholder.
  Object.assign(h.view, { width: 700, height: 600 });
  h.view.model.details.get(other).metadata = [];
  assert.equal(h.render().has(`issue-meta-${other}`), false);
});

test("Guard centres its compact group in a tall dock and keeps the hint at the bottom", () => {
  const h = harness();
  h.view.width = 220; h.view.height = 698;
  assert.equal(h.view.presentation, "guard");
  const nodes = h.render();
  assert.equal(nodes.get("jira-peek-title").properties.h[0], 32, "Guard keeps its 32px header");
  assert.ok(Array.isArray(nodes.get("jira-guard-group").properties.flex_1),
    "the compact group takes the flexible body height");
  assert.ok(nodes.get("jira-guard-group").properties.justify_center,
    "the compact group is centred in the tall body");
  assert.deepEqual(nodes.get("jira-guard-group").properties.gap, [4]);
  assert.equal(nodes.get("jira-guard-body").childNodes.at(-1), nodes.get("jira-guard-hint"));
  assert.deepEqual(nodes.get("jira-guard-body").properties.pb, [12]);
  assert.equal(nodes.has("jira-control-hint"), false);
  // The same layout still fits the smallest Guard surface.
  h.view.height = 180;
  const small = h.render();
  assert.deepEqual(childText(small.get("jira-guard-status")), ["In progress"]);
  assert.deepEqual(childText(small.get("jira-guard-hint")), ["Resize to at least 234 × 195"]);
});

test("the resting list frame is quiet while keyboard focus keeps the accent ring", () => {
  const h = harness(); h.host.theme.border = "#333333"; h.view.search(h.cx);
  let nodes = h.render();
  const list = nodes.get("jira-compact-results");
  assert.equal(list.properties.border_color, undefined,
    "the resting list has no boxed data-grid edge");
  const other = h.view.model.rows().find(key => key !== h.view.model.current.selected);
  assert.deepEqual(nodes.get(`issue-${other}`).properties.border_color,
    [h.host.theme.border], "row hairlines still separate results");
  assert.equal(nodes.get("jira-list-focus-ring"), undefined, "the resting list paints no ring");
  h.view.handle.focus();
  nodes = h.render();
  const ring = nodes.get("jira-list-focus-ring");
  assert.deepEqual(ring.properties.border_color, [h.host.theme.accent],
    "keyboard focus still paints the accent ring");
  assert.ok(ring.properties.absolute && ring.properties.inset_0, "the ring overlays the rows");
  assert.equal(nodes.get("jira-compact-results").properties.border_1, undefined,
    "focus never adds a layout border that would shift and re-truncate rows");
});

test("Split and Stack readers keep 12px of bottom breathing room above the footer", () => {
  const h = harness(); h.view.search(h.cx);
  const reader = () => h.render().get(`reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`);
  assert.equal(h.view.presentation, "stack");
  assert.deepEqual(reader().properties.pb, [24]);
  Object.assign(h.view, { width: 1200, height: 800 });
  assert.equal(h.view.presentation, "split");
  assert.deepEqual(reader().properties.pb, [24], "Split ends its scroll with the same gap");
});

test("Card is one issue with its own actions, meta line, hint and no shared footer", () => {
  // The default layout leaves Header empty. Card falls back to the issue's
  // assignee, priority and update stamp, with Status left on the identity row.
  const plain = harness(); plain.view.demo = false;
  plain.view.width = 300; plain.view.height = 250;
  const plainNodes = plain.render();
  assert.ok(childText(plainNodes.get("card-freshness"))[0].startsWith("Fetched "),
    "the 300px Card labels its fetched stamp");
  plain.view.width = 250;
  assert.ok(!childText(plain.render().get("card-freshness"))[0].startsWith("Fetched "),
    "a narrow Card drops the prefix before it can truncate the stamp");
  plain.view.width = 300;
  assert.deepEqual(childText(plainNodes.get("card-meta")), ["Alex Example · High · Updated 31 Oct 2026"]);
  assert.deepEqual(plainNodes.get("card-meta").properties.text_size, [11]);
  assert.deepEqual(plainNodes.get("card-meta").properties.tooltip, ["Alex Example · High · Updated 31 Oct 2026"],
    "the truncated meta line keeps its full value in the tooltip");
  assert.deepEqual(childText(plainNodes.get("card-issue-key")), ["DEMO-1042"]);
  assert.equal(childText(plainNodes.get("card-issue-status")).includes("In progress"), true);
  assert.equal(childText(plainNodes.get("card-meta")).includes("In progress"), false,
    "the fallback never repeats the status");

  // No metadata means no invented meta line.
  const bare = harness(); bare.view.demo = false;
  bare.view.width = 300; bare.view.height = 250;
  bare.view.model.details.get("DEMO-1042").metadata = [];
  assert.equal(bare.render().has("card-meta"), false, "no metadata means no meta line");

  const h = harness(); h.view.demo = false;
  h.host.theme.solid = "#2f6fed"; h.host.theme.solid_foreground = "#ffffff";
  h.view.width = 300; h.view.height = 250;
  h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
  for (const id of ["assignee", "priority", "updated"]) h.view.fieldLayout.fields.find(field => field.id === id).section = "header";
  assert.equal(h.view.presentation, "card");
  const nodes = h.render();
  assert.ok(nodes.has("jira-panel-title"));
  assert.ok(nodes.has("more"), "Card keeps the header More action");
  assert.equal(nodes.has("jira-workspace-sources"), false, "Card is one issue, not source navigation");
  for (const id of ["jira-card-body", "card-identity", "card-issue-key", "card-issue-status", "card-issue-title",
    "card-freshness", "card-meta", "card-actions", "card-open", "card-copy-key", "card-pin", "card-hint"]) {
    assert.ok(nodes.has(id), id);
  }
  assert.ok(nodes.get("card-issue-title").properties.max_h, "300x250 Card allows a two-line title");
  assert.deepEqual(nodes.get("card-issue-title").properties.max_w, [18 * 13],
    "the two-line title keeps an 18u measure so the last word does not orphan");
  assert.deepEqual(childText(nodes.get("card-issue-key")), ["DEMO-1042"]);
  assert.deepEqual(childText(nodes.get("card-issue-status")), ["In progress"]);
  assert.ok(descendants(nodes.get("card-issue-status")).some(node =>
    node.properties.size?.[0] === 7), "the status dot carries the colour");
  assert.deepEqual(nodes.get("card-issue-title").properties.text_size, [18], "Card title keeps its own ramp step");
  assert.ok(childText(nodes.get("card-issue-title"))[0].includes("Keep filters"));
  assert.deepEqual(nodes.get("card-meta").properties.text_size, [11]);
  assert.deepEqual(childText(nodes.get("card-meta")), ["Alex Example · High · Updated 31 Oct 2026"],
    "three configured header values, with Status left to the identity row");
  assert.equal(childText(nodes.get("card-actions")).includes("Open in Jira"), true);
  assert.equal(childText(nodes.get("card-actions")).includes("Pin"), true);
  assert.deepEqual(nodes.get("card-open").properties.text_color, [h.host.theme.solid_foreground],
    "Open is primary when the issue is actionable and has a link");
  assert.deepEqual(nodes.get("card-open").properties.bg, [h.host.theme.solid],
    "the primary action paints the solid fill");
  assert.deepEqual(nodes.get("card-copy-key").properties.border_color, ["#00000000"],
    "Copy key stays quiet behind a live Open");
  assert.deepEqual(childText(nodes.get("card-hint")), ["I", "next", "Enter", "open in Jira"]);
  // The hint uses available space above it without an extra flex row.
  const bodyChildren = nodes.get("jira-card-body").childNodes;
  const metaIndex = bodyChildren.indexOf(nodes.get("card-meta"));
  const actionsIndex = bodyChildren.indexOf(nodes.get("card-actions"));
  const hint = nodes.get("card-hint");
  assert.equal(actionsIndex, metaIndex + 1, "actions follow meta directly");
  assert.equal(bodyChildren[actionsIndex + 1], hint, "no spacer adds a second gap below the actions");
  assert.equal(bodyChildren.at(-1), hint, "the hint is last");
  assert.deepEqual(hint.properties.mt_auto, [], "the hint absorbs spare height above it");
  assert.deepEqual(nodes.get("card-actions").properties.mt, [4], "meta and actions keep a 10px gap");
  assert.deepEqual(nodes.get("jira-card-body").properties.pb, [12], "the hint keeps bottom breathing room");
  for (const id of ["open", "quick-copy-key", "quick-copy-link", "quick-pin", "quick-refresh", "jira-issue-actions"]) {
    assert.equal(nodes.has(id), false, `${id} stays off the Card surface`);
  }
  for (const id of ["jira-control-hint", "jira-reader-hint", "shortcuts", "issue-list", "jira-filter-bar",
    "search", "jira-issue-preview", "jira-issue-summary", "jira-footer-both"]) {
    assert.equal(nodes.has(id), false, id);
  }

  click(h, "card-copy-key");
  assert.deepEqual(h.host.clipboard, ["DEMO-1042"]);
  click(h, "card-pin");
  assert.equal(h.view.model.current.pinnedIssueKey, "DEMO-1042");
  click(h, "card-open");
  assert.deepEqual(h.host.urls, ["https://jira.example.test/browse/DEMO-1042"]);
});

test("Card keeps its one-issue surfaces across the size range", () => {
  for (const [width, height, font] of [[234, 195, 13], [360, 300, 20]]) {
    const h = harness(); h.view.demo = false;
    h.view.width = width; h.view.height = height; h.host.settings.ui_font_size = font;
    assert.equal(h.view.presentation, "card", `${width}x${height} at ${font}`);
    const nodes = h.render();
    assert.deepEqual(nodes.get("jira-card-body").properties.gap, [1], "tight Cards reserve space for the hint");
    for (const id of ["card-issue-key", "card-issue-title", "card-freshness", "card-actions",
      "card-open", "card-copy-key", "card-pin", "card-hint"]) {
      assert.ok(nodes.has(id), `${width}x${height} ${id}`);
    }
    if (width < 22 * font) {
      assert.deepEqual(nodes.get("card-copy-key").properties.size, [32], "narrow cards keep 32px icon targets");
      assert.deepEqual(nodes.get("card-pin").properties.size, [32]);
    } else {
      assert.ok(childText(nodes.get("card-copy-key")).includes("Copy key"));
      assert.ok(childText(nodes.get("card-pin")).includes("Pin"));
    }
    assert.equal(nodes.has("jira-control-hint"), false);
    assert.equal(nodes.has("issue-list"), false);
  }
});

test("Card actions keep their rendered lease and Card keys never reach a hidden list", () => {
  const h = harness(); h.view.demo = false;
  h.view.width = 300; h.view.height = 250;
  const staleCopy = h.render().get("card-copy-key").events.on_click;
  h.view.select("DEMO-1038", h.cx);
  h.cx.notify = () => {};
  staleCopy({}, h.cx);
  assert.deepEqual(h.host.clipboard, []);
  assert.match(h.view.note, /issue changed/);

  const fresh = harness(); fresh.view.demo = false;
  fresh.view.width = 300; fresh.view.height = 250;
  const keyDown = fresh.render().get("jira-peek").events.on_key_down;
  const selected = fresh.view.model.current.selected;
  fresh.cx.stopped = false; keyDown(fresh.key("i"), fresh.cx);
  assert.notEqual(fresh.view.model.current.selected, selected, "I moves to the next matching issue");
  assert.equal(fresh.view.issuesExpanded, false, "I never opens a list surface");
  fresh.cx.stopped = false; keyDown(fresh.key("enter"), fresh.cx);
  assert.equal(fresh.host.urls.at(-1), `https://jira.example.test/browse/${fresh.view.model.current.selected}`,
    "Enter opens the selected issue in Jira");
  const after = fresh.view.model.current.selected;
  for (const key of ["/", "ArrowDown", "p", "y", "?"]) {
    fresh.cx.stopped = false; keyDown(fresh.key(key), fresh.cx);
    assert.equal(fresh.cx.stopped, true, key);
    assert.equal(fresh.view.model.current.selected, after, `${key} does not move selection`);
    assert.equal(fresh.view.issuesExpanded, false, `${key} does not open the list`);
    assert.ok(!fresh.view.typing, `${key} does not start filtering`);
  }
});

test("Card ignores host-bound list and source commands", () => {
  const h = harness(); h.view.width = 300; h.view.height = 250;
  assert.equal(h.view.presentation, "card");
  const before = { typing: h.view.typing, expanded: h.view.issuesExpanded,
    source: h.view.workspaceSource, selected: h.view.model.current?.selected };
  for (const command of ["search", "browse", "toggle-issues", "issues", "reader",
    "source-terminal", "source-mine", "source-search", "follow", "unseen"]) {
    h.view.handleCommand(command, h.cx);
  }
  assert.equal(h.view.typing, before.typing);
  assert.equal(h.view.issuesExpanded, before.expanded);
  assert.equal(h.view.workspaceSource, before.source);
  assert.equal(h.view.model.current?.selected, before.selected);
  assert.equal(h.render().has("search"), false, "no hidden filter is mounted on Card");
});

test("Card and Guard help end at the root because they paint no shared footer", () => {
  for (const [width, height] of [[300, 250], [220, 180]]) {
    const h = harness(); h.view.width = width; h.view.height = height;
    h.view.openHelp(h.cx);
    const surface = h.render().get("jira-peek-surface");
    assert.equal(surface.properties.bottom, undefined, `${width}x${height} help reaches the root edge`);
  }
});

test("an extreme Split height paints no partial row and claims no page", () => {
  const h = harness(); h.view.width = 1200; h.view.height = 195; h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.splitListMetrics(4).rows, 0);
  assert.equal(h.view.splitListMetrics(4).height, 0);
  assert.equal(h.render().get("jira-compact-results").properties.h[0], 0);
});

test("Card advertises Enter only while the viewed issue is actionable", () => {
  const h = harness(); h.view.demo = false;
  h.view.width = 300; h.view.height = 250;
  assert.equal(h.view.presentation, "card");
  let nodes = h.render();
  assert.deepEqual(childText(nodes.get("card-hint")), ["I", "next", "Enter", "open in Jira"]);
  h.view.model.current.selected = null;
  nodes = h.render();
  assert.equal(h.view.issueActionKey(), null);
  assert.deepEqual(childText(nodes.get("card-hint")), ["I", "next"],
    "with no selection Enter is disabled and does nothing");
  assert.equal(nodes.get("card-open").properties.disabled[0], true);
  assert.ok(nodes.has("card-issue-key"), "the fallback issue still paints");
});

test("a demo Card does not advertise Enter for its disabled Open action", () => {
  const h = harness();
  h.view.width = 300; h.view.height = 250;
  assert.equal(h.view.demo, true);
  assert.equal(h.view.presentation, "card");
  const nodes = h.render();
  assert.equal(nodes.get("card-open").properties.disabled[0], true, "Open is off in the demo");
  assert.deepEqual(nodes.get("card-open").properties.border_color, ["#00000000"],
    "a disabled Open is quiet and does not compete with live text actions");
  assert.deepEqual(nodes.get("card-copy-key").properties.text_color, [h.host.theme.accent],
    "Copy key becomes the primary action when Open cannot act");
  assert.deepEqual(childText(nodes.get("card-hint")), ["I", "next"],
    "the hint follows the same gate as the Open action");
  // The native button swallows the press while disabled; the action itself is
  // also a demo no-op.
  nodes.get("card-open").events.on_click({}, h.cx);
  assert.deepEqual(h.host.urls, []);
});

test("Card Escape leaves instead of acting on a list retained from a larger Stack", () => {
  const h = harness(); h.view.demo = false;
  h.view.width = 300; h.view.height = 250;
  h.view.issuesExpanded = true;
  h.view.typing = false; h.view.rootFocus.focus();
  h.view.input.edit("DEMO-1042");
  const selected = h.view.model.current.selected, query = h.view.model.current.query;
  let selects = 0; const select = h.view.select;
  h.view.select = (...args) => { selects++; return select.apply(h.view, args); };
  assert.equal(h.dispatch("escape"), true);
  assert.equal(selects, 0, "Escape must not select through the hidden list");
  assert.equal(h.view.model.current.query, query, "Escape must not clear the filter");
  assert.equal(h.view.model.current.selected, selected);
  assert.equal(h.view.issuesExpanded, true, "Card has no list state to collapse");

  // With no selection the old chain reached clearFilter instead.
  h.view.model.current.selected = null;
  h.view.input.edit("no-such-issue");
  const held = h.view.input.value();
  h.view.rootFocus.focus();
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.input.value(), held, "Escape must not clear the retained query");
  assert.equal(h.view.model.current.query, "no-such-issue");
});

test("Card Escape ignores disclosures retained from a larger Stack", () => {
  const h = harness(); h.view.demo = false;
  h.host.layout = { id: "root", type: "row", children: [{ id: "fixture-main", content: { tab: "active" } }] };
  h.host.terminals = [{ address: "t-main" }];
  h.host.panes = [{ pane: "p-main", terminal: "t-main", tab: "tab-a" }];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-main", terminal: "t-main", shown: null, agent: null, cwd: null };
  h.view.width = 500; h.view.height = 900;
  assert.equal(h.view.presentation, "stack");
  h.render();
  h.view.commentsOpen = true; h.view.detailsOpen = true;
  h.view.width = 300; h.view.height = 250;
  assert.equal(h.view.presentation, "card");
  h.view.origin = { space: "space-a", tab: "tab-a", terminal: "t-main", backingTerminal: "t-main", pane: "p-main" };
  h.view.rootFocus.focus();
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-main" } }],
    "Escape returns to the terminal first");
  assert.equal(h.view.commentsOpen, true, "the hidden comments disclosure never toggles");
  assert.equal(h.view.detailsOpen, true, "the hidden details disclosure never toggles");
  assert.equal(h.view.readerHandle.is_focused(), false, "Card never focuses its hidden reader");

  // An overlay owns no terminal: Escape closes it like its × would.
  h.host.props.overlay = "fictional-overlay";
  h.view.rootFocus.focus();
  h.view.commentsOpen = true; h.view.detailsOpen = true;
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.closedOverlays, ["fictional-overlay"]);
  assert.equal(h.view.commentsOpen, true);
  assert.equal(h.view.detailsOpen, true);
});

test("Card and Guard native actions keep Enter and Space", () => {
  const card = harness(); card.view.demo = false;
  card.host.props.overlay = "fictional-overlay";
  card.view.width = 300; card.view.height = 250;
  assert.equal(card.view.presentation, "card");
  const selected = card.view.model.current.selected;
  for (const id of ["card-open", "card-copy-key", "card-pin", "more", "hide"]) {
    card.view.actionFocus[id].focus();
    assert.equal(card.dispatch("enter"), false, `${id} Enter reaches the native control`);
    assert.equal(card.dispatch("space"), false, `${id} Space reaches the native control`);
    assert.equal(card.view.model.current.selected, selected, `${id} leaves the selection alone`);
    assert.deepEqual(card.host.urls, [], `${id} never opens Jira behind the button`);
    assert.deepEqual(card.host.clipboard, [], `${id} never copies behind the button`);
    assert.equal(card.view.model.current.pinnedIssueKey, null, `${id} never pins behind the button`);
    assert.equal(card.view.headerMenuOpen, false, `${id} never opens the More card`);
    assert.deepEqual(card.host.closedOverlays, [], `${id} never hides behind the button`);
  }
  // Root focus keeps the Card surface semantics.
  card.view.rootFocus.focus();
  assert.equal(card.dispatch("enter"), true);
  assert.deepEqual(card.host.urls, ["https://jira.example.test/browse/DEMO-1042"]);
  assert.equal(card.dispatch("i"), true);
  assert.notEqual(card.view.model.current.selected, selected, "I still cycles the one visible issue");

  const guard = harness();
  guard.view.model.reset(null); guard.view.width = 220; guard.view.height = 180;
  assert.equal(guard.view.presentation, "guard");
  guard.view.rootFocus.focus();
  assert.equal(guard.dispatch("enter"), true, "Guard still consumes plain keys on its own surface");
  assert.equal(guard.dispatch("space"), true);
  guard.view.actionFocus["guard-setup"].focus();
  assert.equal(guard.dispatch("enter"), false, "the visible Set up target keeps Enter");
  assert.equal(guard.dispatch("space"), false, "the visible Set up target keeps Space");
  assert.ok(!guard.view.setup, "the root handler did not activate the target itself");
});

test("Card degrades to compact connect, loading, failure, empty and first-match states", () => {
  const unconfigured = harness();
  unconfigured.view.model.reset(null); unconfigured.view.width = 300; unconfigured.view.height = 250;
  assert.equal(unconfigured.view.presentation, "card");
  let nodes = unconfigured.render();
  assert.deepEqual(childText(nodes.get("card-connect")), ["Connect Jira"]);
  assert.ok(nodes.has("card-setup")); assert.ok(nodes.has("card-choose-config"));
  assert.equal(nodes.has("jira-control-hint"), false);
  unconfigured.view.loading = true;
  nodes = unconfigured.render();
  assert.deepEqual(childText(nodes.get("card-loading")), ["Loading…"]);
  unconfigured.view.loading = false; unconfigured.view.error = "connection_failed";
  nodes = unconfigured.render();
  assert.ok(nodes.has("card-error")); assert.ok(nodes.has("card-reconnect"));
  assert.equal(childText(nodes.get("card-reconnect")).includes("Retry"), true);

  const h = harness(); h.view.demo = false;
  h.view.width = 300; h.view.height = 250;
  h.view.model.current.selected = null;
  nodes = h.render();
  assert.equal(h.view.model.current.selected, null, "Card render never selects the fallback issue");
  assert.deepEqual(childText(nodes.get("card-issue-key")), ["DEMO-1042"]);
  assert.ok(childText(nodes.get("card-issue-title"))[0].includes("Keep filters"));
  assert.equal(nodes.get("card-open").properties.disabled[0], true, "a fallback is not actionable");
  assert.equal(nodes.get("card-pin").properties.disabled[0], true);
  h.view.model.merge([]);
  const empty = h.view.model.current;
  empty.keys = []; empty.latestObserved = null; empty.pinnedIssueKey = null; empty.selected = null; empty.presentation = null;
  nodes = h.render();
  assert.deepEqual(childText(nodes.get("card-empty")), ["No issue selected"]);
  assert.equal(nodes.has("card-issue-key"), false);

  const failed = harness(); failed.view.demo = false;
  failed.view.width = 300; failed.view.height = 250;
  const failedKey = failed.view.model.current.selected;
  failed.view.model.failures.add(failedKey);
  let retried = 0; failed.view.refresh = () => retried++;
  const failedNodes = failed.render();
  assert.deepEqual(childText(failedNodes.get("card-freshness")), ["Refresh failed"]);
  click(failed, "card-retry");
  assert.equal(retried, 1, "Card retry acts on the issue it painted");
});

test("Guard reports count, identity and a unit-relative resize hint with no menu or shortcuts", () => {
  for (const [unit, width, height, hint] of [
    [13, 220, 180, "Resize to at least 234 × 195"],
    [20, 300, 250, "Resize to at least 360 × 300"],
  ]) {
    const h = harness(); h.host.settings.ui_font_size = unit; h.view.width = width; h.view.height = height;
    assert.equal(h.view.presentation, "guard", `${width}x${height} at ${unit}`);
    const nodes = h.render();
    assert.ok(nodes.has("jira-panel-title"));
    assert.ok(nodes.has("hide"), "Guard keeps the close control");
    assert.equal(nodes.has("more"), false, "Guard hides More");
    assert.equal(nodes.has("jira-workspace-sources"), false, "Guard is not a source navigation surface");
    assert.equal(nodes.get("jira-peek-title").properties.h[0], 32, "Guard keeps the 32px title + close header");
    assert.deepEqual(childText(nodes.get("jira-guard-count")), ["4 issues"]);
    assert.deepEqual(nodes.get("jira-guard-count").properties.text_size, [h.view.readerTitleSize],
      "the count is the Guard heading");
    assert.deepEqual(childText(nodes.get("jira-guard-key")), ["DEMO-1042"]);
    assert.deepEqual(nodes.get("jira-guard-key").properties.text_size, [h.view.bodyTextSize],
      "the key is body-size mono, below the count");
    assert.deepEqual(childText(nodes.get("jira-guard-status")), ["In progress"]);
    assert.ok(descendants(nodes.get("jira-guard-status")).some(node =>
      node.properties.size?.[0] === 7), "Guard uses the same status dot");
    assert.ok(descendants(nodes.get("jira-guard-status")).some(node =>
      node.properties.text_size?.[0] === h.view.metaTextSize), "the status label keeps the meta step");
    assert.deepEqual(nodes.get("jira-guard-hint").properties.text_size, [Math.max(11, unit - 2)]);
    assert.deepEqual(childText(nodes.get("jira-guard-hint")), [hint]);
    assert.deepEqual(nodes.get("jira-guard-body").properties.pt, [8], "Guard tightens its top padding");
    assert.deepEqual(nodes.get("jira-guard-body").properties.pb, [12], "the hint keeps bottom padding");
    assert.ok(Array.isArray(nodes.get("jira-guard-group").properties.flex_1),
      "the group takes the flexible body height");
    assert.ok(nodes.get("jira-guard-group").properties.justify_center, "the count/key/status group is centred");
    assert.equal(nodes.get("jira-guard-body").childNodes.at(-1), nodes.get("jira-guard-hint"),
      "the resize hint is anchored at the bottom of the Guard body");
    for (const id of ["jira-control-hint", "shortcuts", "jira-card-body", "card-actions", "issue-list",
      "jira-filter-bar", "search", "jira-issue-preview"]) {
      assert.equal(nodes.has(id), false, id);
    }

    const state = h.view.model.current, selected = state.selected, follow = state.follow;
    const keyDown = nodes.get("jira-peek").events.on_key_down;
    for (const key of ["i", "/", "ArrowDown", "p", "o", "?", "y", "Enter"]) {
      h.cx.stopped = false; keyDown(h.key(key), h.cx);
      assert.equal(h.cx.stopped, true, `${key} is consumed by Guard`);
      assert.equal(h.view.model.current.selected, selected, `${key} keeps selection`);
      assert.equal(h.view.model.current.follow, follow, `${key} keeps Follow`);
      assert.equal(h.view.issuesExpanded, false, `${key} keeps the list closed`);
      assert.ok(!h.view.typing, `${key} keeps the filter closed`);
    }
    h.view.headerMenuOpen = true;
    assert.equal(h.render().has("jira-header-menu"), false, "Guard paints no More menu");
    h.view.headerMenuOpen = false;
    let refreshed = 0; h.view.refresh = () => refreshed++;
    h.view.handleCommand("refresh", h.cx);
    h.view.handleCommand("search", h.cx);
    assert.equal(refreshed, 0, "host-bound shortcuts do not refresh behind Guard");
    assert.ok(!h.view.typing, "host-bound search does not open a filter behind Guard");

    h.view.model.current.selected = null;
    const empty = h.render();
    assert.equal(h.view.model.current.selected, null, "Guard render never chooses an issue");
    assert.deepEqual(childText(empty.get("jira-guard-empty")), ["No issue selected"]);
    assert.deepEqual(childText(empty.get("jira-guard-hint")), [hint]);
  }
});

test("Guard without a connection offers count and one Set up Jira target", () => {
  const h = harness();
  h.view.model.reset(null); h.view.width = 220; h.view.height = 180;
  assert.equal(h.view.presentation, "guard");
  const nodes = h.render();
  assert.deepEqual(childText(nodes.get("jira-guard-count")), ["0 issues"]);
  assert.deepEqual(childText(nodes.get("jira-guard-connect")), ["Connect Jira"]);
  assert.ok(nodes.has("guard-setup"));
  assert.equal(nodes.has("setup-open"), false, "Guard offers exactly one setup target");
  assert.equal(nodes.has("help"), false, "Guard no-config keeps only Connect and ×");
  assert.equal(nodes.has("jira-control-hint"), false);
  nodes.get("guard-setup").events.on_click({}, h.cx);
  assert.ok(h.view.setup, "the one Guard action opens setup");
});

test("Guard Escape dismisses its overlay instead of leaving behind it", () => {
  const h = harness();
  h.view.width = 220; h.view.height = 180;
  assert.equal(h.view.presentation, "guard");
  h.host.props.overlay = "guard-overlay";
  h.view.rootFocus.focus();
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.closedOverlays, ["guard-overlay"]);
  assert.deepEqual(h.host.runs, [], "an overlay Guard runs no pane command");

  const plain = harness();
  plain.view.width = 220; plain.view.height = 180;
  assert.equal(plain.view.presentation, "guard");
  plain.view.rootFocus.focus();
  assert.equal(plain.dispatch("escape"), true);
  assert.deepEqual(plain.host.closedOverlays, [], "no overlay means no close");
});

test("region-local inset, freshness and height helpers delegate to the panel width", () => {
  const h = harness();
  assert.equal(h.view.contentInsetFor(339), 12);
  assert.equal(h.view.contentInsetFor(340), 16);
  assert.equal(h.view.contentInset, h.view.contentInsetFor(h.view.width));
  assert.equal(h.view.readerTitleSize, 20);
  assert.equal(h.view.bodyTextSize, 14);
  assert.equal(h.view.metaTextSize, 11);
  assert.equal(h.view.compactFreshnessFor(210), true);
  assert.equal(h.view.compactFreshnessFor(270), false);
  assert.equal(h.view.compactFreshness, h.view.compactFreshnessFor(h.view.width));
  assert.equal(h.view.freshnessHeightFor(180), 24);
  assert.equal(h.view.freshnessHeightFor(270), 24);
  assert.equal(h.view.freshnessHeight(), h.view.freshnessHeightFor(h.view.width));
});

test("Stack and Split scroll header fields instead of reserving them in the fixed budget", () => {
  const fields = layout => {
    for (const id of ["assignee", "priority", "updated", "description"]) {
      layout.fields.find(field => field.id === id).section = "header";
    }
    return layout;
  };
  const stack = harness();
  stack.view.width = 400; stack.view.height = 800;
  const stackFixed = stack.view.peekFixedHeight();
  stack.view.fieldLayout = fields(model.defaultFieldLayout(stack.view.model.config));
  assert.equal(stack.view.presentation, "stack");
  assert.equal(stack.view.peekFixedHeight(), stackFixed);

  const split = harness();
  split.view.width = 800; split.view.height = 800;
  const splitFixed = split.view.peekFixedHeight();
  split.view.fieldLayout = fields(model.defaultFieldLayout(split.view.model.config));
  assert.equal(split.view.presentation, "split");
  // Split scrolls the same grid with the reader, so no fixed reservation and
  // no height change when configured header fields arrive.
  assert.equal(split.view.peekFixedHeight(), splitFixed);
  // The grid lives in the scrolling reader, never in a fixed title reservation.
  assert.ok(split.render().has("jira-header-fields"));
});

test("Split paints a fixed rail beside a centred, capped reader", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 800;
  h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.railWidth, 360);
  assert.equal(h.view.readerWidth, 520);
  const nodes = h.render();
  const rail = nodes.get("jira-peek-rail"), column = nodes.get("jira-reader-column"),
    content = nodes.get("jira-reader-content");
  assert.ok(rail && column && content);
  assert.equal(rail.properties.w[0], 360);
  assert.deepEqual(nodes.get("jira-peek-columns").childNodes, [rail, column]);
  for (const id of ["jira-navigation", "jira-filter-bar", "issue-list", "jira-issue-scroll-viewport", "jira-rail-footer"]) {
    assert.ok(descendants(rail).includes(nodes.get(id)), id);
  }
  assert.ok(descendants(column).includes(nodes.get("jira-issue-preview")));
  assert.equal(content.properties.max_w[0], 520);
  // The reader centres with a flex wrapper, not auto margins.
  assert.deepEqual(column.properties.justify_center, []);
  const readerId = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  const reader = nodes.get(readerId);
  assert.ok(reader.properties.overflow_y_scroll, "the reader keeps its own scroll region");
  assert.equal(Object.hasOwn(reader.properties, "overflow_y_scrollbar"), false, "no duplicate base bar");
  const bar = readerScrollbar(nodes, readerId);
  assert.ok(bar?.properties.absolute, "a named overlay bar marks the scrollable reader");
  assert.equal(Object.hasOwn(bar.properties, "mode"), false,
    "the bar follows the theme instead of painting over content that fits");
  assert.ok(bar.properties.inset_0, "the bar covers the reader box without adding height");
  assert.equal(Object.hasOwn(nodes.get("jira-peek-body").properties, "overflow_y_scrollbar"), false,
    "Split never puts both columns in one outer scroll");
  assert.equal(nodes.has("jira-list-resize"), false, "Split has no list grip");
});

test("a 400px Stack reader marks its own overflow without adding height or moving focus", () => {
  const h = harness(); h.view.width = 296; h.view.height = 400; h.view.search(h.cx);
  assert.equal(h.view.presentation, "stack");
  const id = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  const nodes = h.render(), reader = nodes.get(id), wrapper = nodes.get("jira-reader-scroll");
  assert.ok(wrapper?.properties.relative, "the reader sits in a relative wrapper");
  assert.ok(reader.properties.overflow_y_scroll, "the reader owns vertical scrolling");
  assert.equal(Object.hasOwn(reader.properties, "overflow_y_scrollbar"), false, "no duplicate base bar");
  assert.equal(Object.hasOwn(nodes.get("jira-peek-body").properties, "overflow_y_scrollbar"), false,
    "the 400px Stack still scrolls the reader independently");
  const bar = readerScrollbar(nodes, id);
  assert.ok(bar?.properties.absolute && bar.properties.inset_0, "the overlay bar covers the reader box");
  assert.equal(Object.hasOwn(bar.properties, "mode"), false, "no forced always mode paints a thumb over fitting content");
  assert.equal(reader.properties.track_scroll?.[0], h.view.readerScroll, "the reader keeps its scroll handle");
  assert.equal(reader.properties.track_focus?.[0], h.view.readerHandle, "focus stays on the reader");
  assert.deepEqual(reader.properties.tab_index, [0]);
  assert.ok(reader.properties.flex_1 && wrapper.properties.flex_1, "both fill the existing reader area");
  assert.equal(reader.properties.h, undefined); assert.equal(wrapper.properties.h, undefined);
});

test("an under-380 Stack keeps one whole-body scroll and no reader overlay", () => {
  const h = harness(); h.view.width = 296; h.view.height = 379; h.view.search(h.cx);
  assert.equal(h.view.presentation, "stack");
  const id = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  const nodes = h.render();
  assert.ok(nodes.get("jira-peek-body").properties.overflow_y_scrollbar);
  assert.equal(Object.hasOwn(nodes.get(id).properties, "overflow_y_scroll"), false);
  assert.equal(nodes.has("jira-reader-scroll"), false);
  assert.equal(readerScrollbar(nodes, id), undefined);
  assert.ok(nodes.get(id).properties.min_h[0] >= 120);
});

test("minimum-height Split keeps both footers and exposes the unread action", () => {
  const h = harness();
  const unread = "DEMO-1038";
  h.view.width = 1200; h.view.height = 195;
  h.view.model.current.unseen.add(unread);
  h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.issuePageSize(4), 0);
  const nodes = h.render();
  const footer = nodes.get("jira-rail-footer");
  const unseen = nodes.get("unseen");
  assert.ok(footer, "the footer fits with zero list rows");
  assert.deepEqual(footer.properties.h, [24]);
  assert.ok(descendants(footer).includes(unseen));
  assert.deepEqual(unseen.properties.min_h, [24]);
  assert.ok(nodes.has("jira-control-hint"));
  click(h, "unseen");
  assert.equal(h.view.model.current.selected, unread);
});

test("Split hides only the rail footer when extra rail chrome takes its space", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 195;
  h.view.search(h.cx);
  h.view.lookupError = "Issue unavailable.";
  let nodes = h.render();
  assert.ok(nodes.has("jira-peek-rail"));
  assert.ok(nodes.has("dismiss-lookup"));
  assert.equal(nodes.has("jira-rail-footer"), false);
  assert.ok(nodes.has("jira-control-hint"));

  h.view.height = 216;
  assert.equal(h.view.splitListHeightLimit(), 0);
  assert.ok(h.render().has("jira-rail-footer"), "the footer returns at an exact fit");
  h.view.issuesExpanded = false;
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-rail"), false);
  assert.equal(nodes.has("jira-rail-footer"), false);
  assert.ok(nodes.has("jira-control-hint"));
});

test("Split budgets six complete rows and moves +new into the quiet rail footer", () => {
  const h = harness();
  h.view.model.merge(["DEMO-2001", "DEMO-2002", "DEMO-2003", "DEMO-2004", "DEMO-2005", "DEMO-2006"]);
  h.view.model.current.unseen.add("DEMO-2001");
  h.view.width = 1200; h.view.height = 800;
  h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.listRowBudget, 6);
  assert.equal(h.view.issuePageSize(10), 6);
  let nodes = h.render();
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 6 + 2);
  assert.equal(nodes.has("jira-rail-count"), false, "the Issues header owns the count; the rail repeats no total");
  assert.equal(childText(nodes.get("jira-rail-footer")).join(" ").includes("loaded"), false);
  assert.ok(descendants(nodes.get("jira-rail-footer")).includes(nodes.get("unseen")));
  assert.equal(descendants(nodes.get("jira-navigation")).includes(nodes.get("unseen")), false);

  h.view.width = 700;
  assert.equal(h.view.presentation, "stack");
  assert.equal(h.view.listRowBudget, 4);
  assert.equal(h.view.issuePageSize(10), 4);
  nodes = h.render();
  assert.ok(descendants(nodes.get("jira-navigation")).includes(nodes.get("unseen")));
  assert.equal(nodes.has("jira-rail-footer"), false);
});

test("Split Enter reads beside the rail and I restores a hidden rail", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 800;
  h.view.search(h.cx);
  h.view.handle.focus();
  h.render().get("issue-list").events.on_key_down(h.key("enter"), h.cx);
  assert.equal(h.view.issuesExpanded, true, "Enter keeps the rail");
  assert.equal(h.view.readerHandle.is_focused(), true);
  assert.ok(h.render().has("jira-peek-rail"));
  // I from the reader returns focus to the rail; the next I collapses it.
  h.dispatch("i");
  assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.view.issuesExpanded, true);
  h.dispatch("i");
  assert.equal(h.view.issuesExpanded, false);
  let nodes = h.render();
  assert.equal(nodes.has("jira-peek-rail"), false);
  assert.ok(descendants(nodes.get("jira-reader-title")).includes(nodes.get("reader-issues")),
    "a hidden rail leaves a visible Issues control in the reader title");
  assert.equal(h.view.readerHandle.is_focused(), true);
  h.dispatch("i");
  nodes = h.render();
  assert.ok(nodes.has("jira-peek-rail"));
  assert.equal(nodes.has("reader-issues"), false);
});

test("short Split shows complete rows without an extra scroll indicator", () => {
  const h = harness();
  h.view.width = 1200;
  for (const [height, rows] of [[300, 2], [260, 1], [520, 2]]) {
    h.view.height = height;
    h.view.search(h.cx);
    assert.equal(h.view.presentation, "split", `${height} presentation`);
    assert.equal(h.view.compactChrome, true, `${height} compact chrome`);
    assert.equal(h.view.listRowBudget, 2, `${height} row budget`);
    assert.equal(h.view.issueIdentityHeight, 24, `${height} compact identity at u=13`);
    assert.equal(h.view.issueRowHeight, 48, `${height} compact row at u=13`);
    const nodes = h.render();
    const list = nodes.get("jira-compact-results");
    assert.equal(list.properties.h[0], rows * h.view.issueRowHeight + 2, `${height} complete rows`);
    assert.equal(h.view.issuePageSize(4), rows, `${height} complete page`);
    assert.equal(nodes.has("jira-more-rows"), false);
    assert.deepEqual(nodes.get("jira-selected-result").properties.bg, [h.host.theme.selected]);

    if (height === 300) {
      const selected = h.view.model.current.selected;
      const other = h.view.model.rows().find(key => key !== selected);
      assert.equal(nodes.has(`issue-meta-${selected}`), false, "compact rows omit the third line");
      assert.equal(nodes.get(`issue-title-${selected}`).properties.h[0], 24, "24px compact identity");
      assert.equal(nodes.get(`issue-${other}`).properties.pt[0], 2, "tight top padding");
      assert.equal(nodes.get(`issue-${other}`).properties.pb[0], 2, "tight bottom padding");
      assert.equal(nodes.get(`row-hover-${other}`).properties.pt[0], 2, "hover targets stay inside the row");
      h.view.model.toggleIssuePin(other);
      const pinnedNodes = h.render();
      assert.equal(pinnedNodes.get(`row-pin-indicator-${other}`).properties.top[0], 2, "the pin fits the compact row");
    }
  }
  // The compact row is unit-relative; Stack keeps its shared 64px row.
  h.host.settings.ui_font_size = 20;
  h.view.height = 520;
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.compactChrome, true);
  assert.equal(h.view.issueIdentityHeight, 36);
  assert.equal(h.view.issueRowHeight, 68);
  h.host.settings.ui_font_size = 13;
  h.view.width = 700; h.view.height = 600;
  assert.equal(h.view.presentation, "stack");
  assert.equal(h.view.issueRowHeight, 64, "Stack keeps its shared row height with the meta line");
});

test("short Stack keeps reader bottom breathing room above the fixed footer", () => {
  const h = harness();
  h.view.width = 360; h.view.height = 312;
  assert.equal(h.view.presentation, "stack");
  assert.ok(h.view.height < 380, "the short Stack shares one outer scroll");
  const nodes = h.render();
  const reader = nodes.get(`reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`);
  assert.ok(reader, "the short Stack paints its reader");
  assert.ok(reader.properties.pb[0] >= 24, "the reader ends with extra bottom breathing room");
  assert.equal(nodes.get("issue-list").properties.pb[0], 12,
    "the scroll content ends above the footer instead of on its border");
  assert.ok(nodes.has("jira-control-hint"), "the fixed footer stays");
  assert.equal(nodes.get("jira-reader-details").properties.pt[0], 12,
    "the details divider keeps its section spacing");
});

test("Split Escape collapses the rail once and never re-selects the issue", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 800;
  h.view.search(h.cx);
  h.view.origin = { space: "space-a", tab: "tab-a", pane: "p-origin", terminal: "t-origin", backingTerminal: "t-origin" };
  h.host.terminals = [{ address: "t-origin" }];
  h.host.panes = [{ pane: "p-origin", terminal: "t-origin", tab: "tab-a" }];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-peek", terminal: null };
  assert.equal(h.view.typing, true, "the filter starts focused");
  const selected = h.view.model.current.selected;
  let selects = 0; const select = h.view.select;
  h.view.select = (...args) => { selects++; return select.apply(h.view, args); };

  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.issuesExpanded, false, "first Escape collapses the rail");
  assert.equal(h.view.typing, false, "the reader focus ends filtering");
  assert.equal(h.view.model.current.selected, selected);
  assert.equal(selects, 0, "Escape never calls select again");
  assert.equal(h.view.readerHandle.is_focused(), true, "the reader keeps focus after the collapse");
  let nodes = h.render();
  assert.equal(nodes.has("jira-peek-rail"), false);
  assert.ok(nodes.has("reader-issues"), "the reader keeps a visible way back");

  h.dispatch("escape");
  assert.equal(selects, 0);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }],
    "the second Escape follows the normal reader-to-terminal order");

  // Without a selection the collapse still happens and lands on the root.
  const empty = harness();
  empty.view.width = 1200; empty.view.height = 800;
  empty.view.model.current.selected = null;
  empty.view.issuesExpanded = true;
  empty.view.handle.focus();
  assert.equal(empty.dispatch("escape"), true);
  assert.equal(empty.view.issuesExpanded, false);
  assert.equal(empty.view.rootFocus.is_focused(), true, "no selection focuses the root");
});

test("Split Escape clears a no-match query before collapsing the rail", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 800;
  h.view.search(h.cx);
  h.view.input.edit("no-such-issue");
  assert.equal(h.view.model.current.query, "no-such-issue");
  assert.equal(h.view.model.rows().length, 0);
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.model.current.query, "", "JP-014 clears the empty query first");
  assert.equal(h.view.input.value(), "");
  assert.equal(h.view.issuesExpanded, true, "the clear keeps the rail up");
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.issuesExpanded, false, "the next Escape collapses the rail");
});

test("short Split More lists every painted item in focus order", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 300;
  h.view.search(h.cx);
  click(h, "more");
  // Demo disables Open and Refresh; both keep their painted row and slot.
  assert.deepEqual(h.view.headerMenuItems(),
    [{ id: "menu-copy-key", enabled: true }, { id: "menu-copy-link", enabled: true },
      { id: "menu-copy-branch", enabled: true }, { id: "menu-copy-issue", enabled: true },
      { id: "menu-open", enabled: false }, { id: "menu-refresh", enabled: false },
      { id: "menu-options", enabled: true }]);
  assert.equal(h.view.actionFocus["menu-copy-key"].is_focused(), true, "initial focus reaches the first issue action");
  let nodes = h.render();
  for (const [id, disabled] of [["menu-copy-key", false], ["menu-copy-link", false], ["menu-copy-branch", false], ["menu-copy-issue", false],
    ["menu-open", true], ["menu-refresh", true]]) {
    assert.equal(nodes.get(id).properties.disabled?.[0], disabled, `${id} disabled state`);
  }
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["menu-copy-link"].is_focused(), true);
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["menu-copy-branch"].is_focused(), true);
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["menu-copy-issue"].is_focused(), true);
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["menu-options"].is_focused(), true, "disabled actions are skipped");
  assert.equal(h.dispatch("home"), true);
  assert.equal(h.view.actionFocus["menu-copy-key"].is_focused(), true);
  assert.equal(h.dispatch("end"), true);
  assert.equal(h.view.actionFocus["menu-options"].is_focused(), true);
  assert.equal(h.dispatch("tab"), true);
  assert.equal(h.view.actionFocus["menu-copy-key"].is_focused(), true, "Tab wraps through the same order");

  // A real Terminal source adds Clear list after the issue actions.
  h.view.demo = false;
  assert.deepEqual(h.view.headerMenuItems().map(item => item.id),
    ["menu-copy-key", "menu-copy-link", "menu-copy-branch", "menu-copy-issue", "menu-open", "menu-refresh", "clear-list", "menu-options"]);
  assert.deepEqual(h.view.headerMenuItems().map(item => item.enabled), [true, true, true, true, true, true, true, true]);
});

test("Card and Guard paint a raised surface inside the host block", () => {
  const h = harness();
  Object.assign(h.host.theme, { background: "#131619", surface: "#17191c", raised: "#202225",
    chrome: "#101214", border: "#25282c" });
  h.view.width = 300; h.view.height = 250;
  let nodes = h.render();
  assert.ok(nodes.get("jira-peek").properties.bg.includes("#202225"),
    "Card uses the host raised role, not the terminal fill");
  assert.deepEqual(nodes.get("jira-peek").properties.border_1, []);
  assert.deepEqual(nodes.get("jira-peek").properties.border_color, ["#25282c"]);
  assert.ok(nodes.get("jira-peek").properties.rounded.includes(12));
  assert.ok(nodes.get("jira-peek").properties.overflow_hidden);
  h.view.width = 220; h.view.height = 180;
  nodes = h.render();
  assert.equal(h.view.presentation, "guard");
  assert.ok(nodes.get("jira-peek").properties.bg.includes("#202225"));
  assert.deepEqual(nodes.get("jira-peek").properties.border_color, ["#25282c"]);
  delete h.host.theme.raised;
  nodes = h.render();
  assert.ok(nodes.get("jira-peek").properties.bg.includes("#17191c"),
    "Themes without raised fall back to surface");
});

test("Stack lists hide horizontal overflow so no scrollbar can paint in a row", () => {
  const h = harness(); h.view.width = 360; h.view.height = 624;
  h.host.theme.border = "#333333";
  h.view.search(h.cx);
  const nodes = h.render();
  for (const id of ["issue-list", "jira-compact-results", "jira-issue-scroll-viewport"]) {
    assert.ok(nodes.get(id).properties.overflow_x_hidden, `${id} hides horizontal overflow`);
  }
  const grip = descendants(nodes.get("jira-list-resize")).find(node => node.properties.h?.[0] === 2);
  assert.ok(grip, "the resize strip keeps its two-pixel grip");
  assert.deepEqual(grip.properties.bg, [h.host.theme.border],
    "the grip rests at the quiet border tone so it stays discoverable");
  nodes.get("jira-list-resize").events.on_hover(true, h.cx);
  const hovered = descendants(h.render().get("jira-list-resize")).find(node => node.properties.h?.[0] === 2);
  assert.deepEqual(hovered.properties.bg, [h.host.theme.accent],
    "hover brightens the grip");
});

test("the resize grip cannot stay visible after its strip unmounts", () => {
  const h = harness(); h.view.width = 360; h.view.height = 624; h.host.theme.border = "#333333";
  h.view.search(h.cx);
  let nodes = h.render();
  nodes.get("jira-list-resize").events.on_hover(true, h.cx);
  assert.equal(h.view.listEdgeHover, true);
  const hovered = descendants(h.render().get("jira-list-resize")).find(node => node.properties.h?.[0] === 2);
  assert.deepEqual(hovered.properties.bg, [h.host.theme.accent], "hover brightens the grip");
  h.view.input.edit("no-such-fictional-match");
  nodes = h.render();
  assert.equal(h.view.listEdgeHover, false, "filtering the strip away clears the hover flag");
  h.view.clearFilter(h.cx);
  nodes = h.render();
  const grip = descendants(nodes.get("jira-list-resize")).find(node => node.properties.h?.[0] === 2);
  assert.deepEqual(grip.properties.bg, [h.host.theme.border],
    "the restored grip returns to the quiet border tone, not the accent");
});

test("dense Split keeps the 28px footer and a 20px title without changing body prose", () => {
  const h = harness(); h.view.width = 1200; h.view.height = 300; h.view.search(h.cx);
  const nodes = h.render();
  assert.equal(h.view.denseSplit, true);
  assert.equal(h.view.footerHeight, 28);
  assert.equal(h.view.readerTitleSize, 20);
  assert.equal(h.view.bodyTextSize, 14);
  assert.deepEqual(nodes.get("jira-control-hint").properties.h, [28]);
  const reader = nodes.get(`reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`);
  assert.deepEqual(reader.properties.gap, [6]);
  assert.deepEqual(reader.properties.pb, [16]);
  assert.deepEqual(nodes.get("jira-reader-title").properties.pb, [2]);
  h.view.height = 520;
  assert.equal(h.view.denseSplit, false);
  assert.equal(h.view.footerHeight, h.view.chromeHeight);
  assert.equal(h.view.readerTitleSize, 22);
});

test("short Split chrome drops the header grid and keeps the four actions in More", () => {
  const h = harness();
  h.view.width = 1200; h.view.height = 300;
  h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
  for (const id of ["assignee", "priority"]) h.view.fieldLayout.fields.find(field => field.id === id).section = "header";
  h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.compactChrome, true);
  assert.equal(h.view.listRowBudget, 2);
  let nodes = h.render();
  assert.equal(nodes.has("jira-header-fields"), false);
  assert.ok(nodes.has("jira-issue-summary"));
  assert.ok(nodes.has("reader-field-description"));
  assert.equal(nodes.get("jira-control-hint").properties.h[0], 28, "dense strip uses the 28px footer");
  assert.equal(nodes.get("jira-compact-results").properties.h[0], h.view.issueRowHeight * 2 + 2,
    "two complete rows");
  assert.equal(nodes.has("jira-list-resize"), false);
  nodes.get("more").events.on_click({}, h.cx);
  nodes = h.render();
  for (const id of ["menu-copy-key", "menu-copy-link", "menu-copy-branch", "menu-open", "menu-refresh"]) assert.ok(nodes.has(id), id);
  assert.equal(h.view.compactChrome, true);
  h.view.height = 800;
  assert.equal(h.view.compactChrome, false);
  nodes = h.render();
  assert.equal(nodes.has("menu-copy-key"), false);
  assert.ok(nodes.has("open"), "tall Split keeps the reader's own actions");
  assert.equal(descendants(nodes.get("jira-reader-title")).includes(nodes.get("open")), true);
});

test("Split measures the reader and freshness from the capped column", () => {
  const h = harness();
  h.host.settings.ui_font_size = 20;
  h.view.width = 1200; h.view.height = 800;
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.railWidth, 360);
  assert.equal(h.view.readerWidth, 800);
  assert.equal(h.render().get("jira-reader-content").properties.max_w[0], 800);

  h.host.settings.ui_font_size = 13;
  h.view.width = 754;
  h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.ok(Math.abs(h.view.railWidth - 241.28) < 0.01);
  assert.ok(Math.abs(h.view.readerWidth - 512.72) < 0.01);
  let nodes = h.render();
  assert.ok(Math.abs(nodes.get("jira-reader-content").properties.max_w[0] - 512.72) < 0.01);
  assert.ok(Math.abs(nodes.get("jira-reader-content").properties.w[0] - 512.72) < 0.01,
    "the measure owns its width so justify_center can centre it");
  assert.ok(nodes.get("jira-reader-content").properties.flex_none);
  assert.equal(h.view.readerTitleSize, 22, "Split keeps the largest title step");
  assert.deepEqual(nodes.get("jira-issue-summary").properties.text_size, [22]);
  assert.equal(nodes.get("jira-freshness-row").properties.min_h[0], h.view.freshnessHeightFor(h.view.readerWidth));

  // A collapsed rail leaves the full panel width up to the 40em reading cap.
  h.view.issuesExpanded = false;
  assert.equal(h.view.readerWidth, 520);
  nodes = h.render();
  assert.equal(nodes.get("jira-reader-content").properties.max_w[0], 520);
  assert.equal(nodes.get("jira-reader-content").properties.w[0], 520);
  assert.equal(nodes.get("jira-freshness-row").properties.min_h[0], h.view.freshnessHeightFor(520));
  h.view.issuesExpanded = true;

  // Split uses the shared reader grid at four columns, inside the reader.
  h.view.width = 1200; h.view.height = 800;
  h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
  for (const id of ["assignee", "priority", "updated"]) h.view.fieldLayout.fields.find(field => field.id === id).section = "header";
  const tall = h.render(), grid = tall.get("jira-header-fields");
  assert.ok(grid);
  assert.equal(grid.childNodes.length, 1);
  assert.equal(grid.childNodes[0].childNodes.length, 4);
  assert.ok(descendants(tall.get(`reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`)).includes(grid));
  assert.equal(descendants(tall.get("jira-reader-title")).includes(grid), false);
});

test("filtering retains its highlighted match with a complete reader title and Enter retains context", () => {
  const h = harness(); h.view.height = 400;
  h.view.search(h.cx); h.view.input.edit("empty-results");
  const key = "DEMO-1038", issue = h.view.model.details.get(key);
  assert.equal(h.view.model.current.selected, key);
  assert.equal(h.view.input.is_focused(), true); assert.equal(h.view.previewWait, undefined);
  let nodes = h.render();
  assert.equal(nodes.has(`issue-${key}`), true);
  assert.deepEqual(childText(nodes.get("jira-issue-summary")), [issue.summary]);
  assert.equal(nodes.has("header-field-status"), true, "reader status remains beside the key");
  assert.ok(readerText(h).includes(issue.description));
  assert.deepEqual(childText(nodes.get("open")), [key]);
  h.view.input.events.submit({}, h.cx);
  assert.equal(h.view.issuesExpanded, false); assert.equal(h.view.readerHandle.is_focused(), true);
  assert.equal(h.view.input.value(), "empty-results");
  assert.ok(readerText(h).includes(issue.summary));
  h.view.toggleIssues(h.cx); nodes = h.render();
  assert.equal(h.view.input.value(), "empty-results"); assert.equal(h.view.model.current.selected, key);
  assert.equal(nodes.has("jira-issue-summary"), true);
});

test("deduplication preserves renamed, reordered, hidden and explicitly placed fields", () => {
  for (const section of ["header", "body", "details", "hidden"]) for (const expanded of [true, false]) {
    const h = harness(), issue = h.view.model.details.get(h.view.model.current.selected);
    h.render();
    h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
    const summary = h.view.fieldLayout.fields.find(field => field.id === "summary");
    summary.section = section; summary.label = "Outcome";
    h.view.fieldLayout.fields.find(field => field.id === "status").label = "Workflow";
    h.view.issuesExpanded = expanded; h.view.detailsOpen = true;
    const nodes = h.render();
    assert.equal(nodes.has("jira-issue-summary"), false);
    // Stack scrolls configured header fields with the body, so every section
    // now resolves inside the reader instead of the fixed title row.
    const content = childText(nodes.get(`reader-${h.view.epoch}-${h.view.model.source}-${issue.key}`));
    assert.equal(content.includes(issue.summary), section !== "hidden");
    assert.ok(nodes.has("header-field-status"), "renamed status stays visible");
  }
  const h = harness(); h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
  const fields = h.view.fieldLayout.fields;
  fields.push(fields.shift()); // Summary after Description is not a promoted title.
  fields.unshift({ id: "priority", label: "Priority", section: "header" });
  // Keep the layout valid while moving Priority ahead of Status.
  h.view.fieldLayout.fields = fields.filter((field, i) => field.id !== "priority" || i === 0);
  h.view.search(h.cx);
  assert.ok(h.render().has("reader-field-summary"));
  assert.equal(h.render().has("header-field-status"), true, "reader status stays inline while browsing");
});

test("the header menu exposes Clear list without taking filter width", () => {
  for (const follow of [true, false]) {
    const h = harness(); h.view.demo = false; h.view.pump = () => {};
    h.host.terminals.push({ address: h.view.model.source, state: "live" });
    const m = h.view.model;
    m.pinned = true;
    h.view.search(h.cx); h.view.input.edit("catalog");
    m.current.follow = follow; m.current.unseen.add("DEMO-1038");
    let nodes = h.render();
    assert.equal(nodes.has("clear-list-inline"), false);
    assert.equal(nodes.get("jira-filter-bar").childNodes.length, 1, "the filter keeps the full row");
    assert.ok(nodes.get("search").properties.flex_1);
    assert.deepEqual(childText(nodes.get("unseen")), ["+1 new"]);

    click(h, "more");
    nodes = h.render();
    assert.equal(h.view.headerMenuOpen, true);
    assert.ok(nodes.has("jira-header-menu"));
    assert.equal(nodes.get("more").properties.accessibility_label[0], "More actions, open");
    assert.equal(nodes.get("jira-header-menu-backdrop").properties.top[0], h.view.chromeHeight,
      "the backdrop starts below the header so More stays clickable");
    const menuRow = nodes.get("jira-header-menu-row");
    assert.ok(menuRow, "a normal flex row owns the menu alignment");
    assert.ok(menuRow.properties.w_full);
    assert.ok(menuRow.properties.justify_end, "the menu row aligns the card to the trailing edge");
    assert.deepEqual(menuRow.properties.pt, [4]);
    assert.deepEqual(menuRow.properties.pr, [h.view.surfaceInset + 26]);
    assert.equal(nodes.get("jira-header-menu").properties.left, undefined,
      "the card is not absolutely positioned from the leading edge");
    assert.equal(nodes.get("jira-header-menu").properties.right, undefined);
    const clear = nodes.get("clear-list");
    assert.ok(clear);
    assert.deepEqual(childText(clear), ["Clear list"]);
    assert.equal(clear.properties.accessibility_label[0], "Clear list for this terminal");
    assert.equal(clear.properties.tooltip[0], "Clear this terminal’s list, filter and pin");
    assert.ok(descendants(clear).some(node => String(node.properties.asset || "").endsWith("/icons/eraser.svg")));
    assert.equal(h.view.actionFocus["menu-copy-issue"].is_focused(), true);

    assert.equal(h.dispatch("down"), true);
    assert.equal(h.view.actionFocus["clear-list"].is_focused(), true);
    assert.equal(h.dispatch("down"), true);
    assert.equal(h.view.actionFocus["menu-options"].is_focused(), true);
    assert.equal(h.dispatch("down"), true);
    assert.equal(h.view.actionFocus["menu-copy-issue"].is_focused(), true);
    assert.equal(h.dispatch("down"), true);
    assert.equal(h.view.actionFocus["clear-list"].is_focused(), true);
    assert.equal(h.dispatch("tab"), true);
    assert.equal(h.view.actionFocus["menu-options"].is_focused(), true);
    assert.equal(h.dispatch("tab", { shift: true }), true);
    assert.equal(h.view.actionFocus["clear-list"].is_focused(), true);

    assert.equal(h.dispatch("escape"), true);
    assert.equal(h.view.headerMenuOpen, false);
    assert.equal(h.view.actionFocus.more.is_focused(), true);
    assert.equal(h.render().get("more").properties.accessibility_label[0], "More actions");

    click(h, "more");
    let calls = 0; const clearList = h.view.clearList;
    h.view.clearList = cx => { calls++; clearList.call(h.view, cx); };
    click(h, "clear-list");
    assert.equal(calls, 1, "the menu item uses the shared clearList exactly once");
    assert.equal(h.view.headerMenuOpen, false);
    assert.equal(h.view.input.value(), ""); assert.equal(m.current.query, "");
    assert.equal(h.view.input.is_focused(), true);
    assert.equal(m.current.follow, follow);
    assert.equal(m.pinned, true, "Keep this terminal survives");
    assert.deepEqual(m.current.keys, []);
    assert.equal(m.current.selected, null);
    assert.equal(m.current.pinnedIssueKey, null);
    assert.equal(m.current.unseen.size, 0);
    assert.equal(m.current.baselinePending, true);
    assert.equal(h.view.typing, true);
    assert.equal(h.view.issuesExpanded, true);

    click(h, "more");
    assert.equal(h.view.actionFocus["clear-list"].is_focused(), true);
    assert.equal(h.render().get("clear-list").properties.disabled?.[0], false,
      "a pending baseline keeps the item available");
    assert.equal(h.dispatch("escape"), true);
    m.observeScreen("", 0);
    click(h, "more");
    nodes = h.render();
    assert.equal(nodes.get("clear-list").properties.disabled?.[0], true);
    assert.equal(h.view.actionFocus["menu-options"].is_focused(), true,
      "a disabled Clear list is skipped when the menu opens");
    assert.equal(h.dispatch("escape"), true);
    m.merge(["DEMO-2001"]);
    click(h, "more");
    assert.equal(h.render().get("clear-list").properties.disabled?.[0], false);
  }
});

test("the header menu keeps Clear list Terminal-only and Options available", () => {
  const terminal = harness(); terminal.view.demo = false; terminal.view.pump = () => {};
  terminal.view.search(terminal.cx);
  click(terminal, "more");
  assert.ok(terminal.render().get("clear-list"));
  click(terminal, "menu-options");
  assert.ok(terminal.render().has("jira-peek-options"), "Options remains one menu click away");

  const demo = harness(); demo.view.search(demo.cx);
  click(demo, "more");
  assert.equal(demo.render().has("clear-list"), false);
  assert.ok(demo.render().has("menu-options"));

  for (const source of ["mine", "text"]) {
    const h = harness(); h.view.demo = false; h.view.pump = () => {};
    h.view.switchWorkspace(source, h.cx); h.view.issuesExpanded = true;
    click(h, "more");
    assert.equal(h.render().has("clear-list"), false, `${source} hides Clear list`);
    assert.ok(h.render().has("menu-options"));
  }

  const manual = harness(); manual.view.demo = false; manual.view.pump = () => {};
  manual.view.model.useSource("manual"); manual.view.model.merge(["DEMO-6001"]);
  manual.view.issuesExpanded = true; click(manual, "more");
  assert.equal(manual.render().has("clear-list"), false);

  const noSource = harness(); noSource.view.demo = false;
  noSource.view.model.reset(noSource.view.model.config); noSource.view.issuesExpanded = true;
  click(noSource, "more");
  assert.equal(noSource.render().has("clear-list"), false);

  const empty = harness(); empty.view.demo = false; empty.view.pump = () => {};
  empty.view.search(empty.cx);
  empty.view.model.clearList(); empty.view.model.observeScreen("", 0);
  click(empty, "more");
  assert.equal(empty.render().get("clear-list").properties.disabled?.[0], true,
    "an empty Terminal list keeps an inert item");

  const unconfigured = harness(); unconfigured.view.demo = false;
  unconfigured.view.model.reset(null);
  assert.equal(unconfigured.render().get("more").properties.disabled?.[0], true);
  assert.equal(unconfigured.render().has("jira-header-menu"), false);
});

test("the header menu Clear list shares the Options row contract and survives reload", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.host.terminals.push({ address: h.view.model.source, state: "live" });
  h.view.search(h.cx); h.view.input.edit("catalog");
  click(h, "more");
  const menu = h.render().get("clear-list");
  const label = menu.properties.accessibility_label[0], help = menu.properties.tooltip[0];
  click(h, "menu-options");
  const option = h.render().get("clear-list");
  assert.ok(option);
  assert.equal(option.properties.accessibility_label[0], label);
  assert.equal(option.properties.tooltip[0], help);
  click(h, "options-back");

  delete h.view.actionFocus["menu-options"];
  click(h, "more");
  const reloaded = h.render().get("menu-options");
  assert.ok(h.view.actionFocus["menu-options"], "opening the menu backfills a surviving copy's handle");
  assert.deepEqual(reloaded.properties.track_focus, [h.view.actionFocus["menu-options"]]);
});

test("the header menu backdrop dismisses and restores trigger focus", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.search(h.cx);
  click(h, "more");
  let nodes = h.render();
  const backdrop = nodes.get("jira-header-menu-backdrop");
  assert.ok(backdrop);
  backdrop.events.on_mouse_down({}, h.cx);
  nodes = h.render();
  assert.equal(h.view.headerMenuOpen, false);
  assert.equal(h.view.actionFocus.more.is_focused(), true);
  assert.equal(nodes.has("jira-header-menu"), false);
});

test("the header menu row stays below the header at narrow Stack widths", () => {
  for (const width of [360, 480, 530]) {
    const h = harness(); h.view.demo = false; h.view.pump = () => {};
    h.view.width = width; h.view.height = 660;
    h.view.search(h.cx);
    click(h, "more");
    const nodes = h.render();
    assert.equal(h.view.presentation, "stack");
    const backdrop = nodes.get("jira-header-menu-backdrop");
    assert.equal(backdrop.properties.top[0], h.view.chromeHeight,
      `${width}px: the backdrop starts below the header`);
    assert.deepEqual(backdrop.childNodes.map(node => node.nativeId), ["jira-header-menu-row"]);
    const row = nodes.get("jira-header-menu-row");
    assert.ok(row.properties.w_full);
    assert.ok(row.properties.justify_end, `${width}px: the row right-aligns the card`);
    assert.deepEqual(row.properties.pt, [4]);
    assert.deepEqual(row.properties.pr, [h.view.surfaceInset + 26]);
    const menu = nodes.get("jira-header-menu");
    assert.equal(menu.properties.left, undefined);
    assert.equal(menu.properties.right, undefined);
  }
});

test("a press in another pane dismisses every open menu without taking focus back", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.search(h.cx);
  const outside = () => {
    let stopped = false;
    h.render().get("jira-peek").events.on_mouse_down_out({}, { ...h.cx, stop_propagation() { stopped = true; } });
    assert.equal(stopped, false, "the other pane still receives the press");
    assert.equal(h.view.menuOpen(), false);
  };
  click(h, "more");
  assert.ok(h.render().has("jira-header-menu"));
  h.view.actionFocus.more.blur?.();
  outside();
  assert.equal(h.render().has("jira-header-menu"), false);
  assert.equal(h.view.actionFocus.more.is_focused(), false, "More does not pull focus from the pressed pane");
  h.view.rowContextMenu = { key: "DEMO-1042", x: 40, y: 40 };
  outside();
  h.view.readerSelectionMenu = { text: "fictional", x: 40, y: 40 };
  outside();
});

test("header menu presses stay on the card instead of its backdrop", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.search(h.cx);
  click(h, "more");
  const nodes = h.render();
  const backdrop = nodes.get("jira-header-menu-backdrop");
  const row = nodes.get("jira-header-menu-row");
  const menu = nodes.get("jira-header-menu");
  // A sibling backdrop can win native hit testing and swallow every press on
  // the card, so the menu looks open but nothing inside it works.
  assert.deepEqual(backdrop.childNodes.map(node => node.nativeId), ["jira-header-menu-row"]);
  assert.deepEqual(row.childNodes.map(node => node.nativeId), ["jira-header-menu"]);
  assert.ok(menu.events.on_mouse_down, "the card stops its own presses");
  let stopped = false;
  menu.events.on_mouse_down({}, { stop_propagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(h.view.headerMenuOpen, true, "a press on the card does not dismiss it");
});

test("resizing into Guard closes the header menu", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.width = 1200; h.view.height = 800;
  h.view.search(h.cx);
  click(h, "more");
  assert.equal(h.view.headerMenuOpen, true);
  const root = h.render().get("jira-peek");
  root.events.on_size_change({ width: 220, height: 180 }, h.cx);
  assert.equal(h.view.presentation, "guard");
  assert.equal(h.view.headerMenuOpen, false);
  assert.equal(h.view.actionFocus.more.is_focused(), false, "Guard hides More");
  assert.equal(h.view.rootFocus.is_focused(), true, "Guard returns focus to its root");
  assert.equal(h.render().has("jira-header-menu"), false);
});

test("a Split resize across 40u closes the header menu", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.width = 1200; h.view.height = 520;
  h.view.search(h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.compactChrome, true);
  click(h, "more");
  assert.equal(h.view.headerMenuOpen, true);
  assert.equal(h.view.actionFocus["menu-copy-key"].is_focused(), true, "the compact item owns focus");
  h.render().get("jira-peek").events.on_size_change({ width: 1200, height: 521 }, h.cx);
  assert.equal(h.view.compactChrome, false);
  assert.equal(h.view.headerMenuOpen, false, "the focused compact item unmounted");
  assert.notEqual(h.view.presentation, "guard");
  assert.equal(h.view.actionFocus.more.is_focused(), true, "focus lands on the retained More action");
  assert.equal(h.render().has("jira-header-menu"), false);
  // The reverse boundary must close too; focus can also sit on a retained item.
  click(h, "more");
  assert.equal(h.view.headerMenuOpen, true);
  h.render().get("jira-peek").events.on_size_change({ width: 1200, height: 520 }, h.cx);
  assert.equal(h.view.compactChrome, true);
  assert.equal(h.view.headerMenuOpen, false);
  assert.notEqual(h.view.presentation, "guard");
  assert.equal(h.view.actionFocus.more.is_focused(), true, "the 521→520 resize still lands on More");
});

test("the header menu keeps Clear list available while reading", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.search(h.cx); h.view.issuesExpanded = false;
  click(h, "more");
  const nodes = h.render();
  const clear = nodes.get("clear-list");
  assert.ok(clear);
  assert.equal(clear.properties.disabled?.[0], false);
  assert.ok(nodes.has("jira-header-menu"));
});

test("asynchronous loss of the focused preview transfers focus before hiding or replacing its actions", async () => {
  for (const remaining of [false, true]) {
    const h = harness();
    h.view.model.metadata.set("DEMO-1038", { key: "DEMO-1038", summary: "Orchard steps" });
    h.view.model.metadata.set("DEMO-1019", { key: "DEMO-1019", summary: remaining ? "Orchard paths" : "Harbor" });
    h.view.search(h.cx); h.view.input.edit("orchard");
    const key = h.view.model.current.selected;
    let resolve;
    const response = new Promise(done => { resolve = done; }).then(summary => {
      h.view.model.accept({ ...h.view.model.details.get(key), summary }); h.view.reconcilePreview(h.cx);
    });
    h.view.actionFocus.open.focus();
    const interaction = h.view.lastInteraction;
    h.view.now = () => interaction + 5000;
    resolve("Harbor paths"); await response;
    assert.equal(remaining ? h.view.handle.is_focused() : h.view.input.is_focused(), true);
    assert.equal(h.view.actionFocus.open.is_focused(), false);
    assert.equal(h.view.lastInteraction, interaction);
    assert.equal(h.view.model.current.selected, remaining ? "DEMO-1019" : key);
    assert.equal(h.view.issueActionKey(), remaining ? "DEMO-1019" : null);
    if (!remaining) {
      const nodes = h.render();
      assert.ok(Object.hasOwn(nodes.get("jira-issue-preview").properties, "invisible"));
      assert.equal(nodes.get("quick-copy-key").properties.disabled[0], true);
    }
  }
});

test("reopening an unchanged exact-key filter keeps the explicit pointer or arrow preview and viewport", () => {
  for (const pointer of [false, true]) {
    const h = harness();
    h.view.model.merge(["DEMO-10421"]);
    h.view.model.accept({ key: "DEMO-10421", summary: "Fictional longer issue", status: "Ready" });
    h.view.search(h.cx); h.view.input.edit("DEMO-1042");
    assert.equal(h.view.model.current.selected, "DEMO-1042");
    const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
    if (pointer) clickResult(h, "DEMO-10421");
    else { h.view.handle.focus(); h.render().get("issue-list").events.on_key_down(h.key("ArrowUp"), h.cx); }
    assert.equal(h.view.model.current.selected, "DEMO-10421");
    h.view.submit(h.cx); const count = scrolls.length;
    h.view.toggleIssues(h.cx);
    assert.equal(h.view.model.current.selected, "DEMO-10421");
    assert.equal(h.view.input.value(), "DEMO-1042"); assert.equal(scrolls.length, count);
  }
});

test("known browse URLs preview immediately; automatic key-prefix previews never commit a lookup", () => {
  const h = harness(), url = "https://jira.example.test/browse/DEMO-1038?view=reader";
  h.view.search(h.cx); h.view.input.edit(url);
  assert.equal(h.view.model.current.selected, "DEMO-1038"); assert.deepEqual(h.view.model.rows(), ["DEMO-1038"]);
  h.view.submit(h.cx); assert.equal(h.view.input.value(), url); assert.equal(h.view.issuesExpanded, false);
  for (const explicit of [false, true]) {
    const trial = harness(); trial.view.search(trial.cx); trial.view.input.edit("DEMO-10");
    assert.equal(trial.view.filterPreview, null);
    if (explicit) clickResult(trial, "DEMO-1038");
    trial.view.submit(trial.cx);
    assert.equal(trial.view.model.current.selected, explicit ? "DEMO-1038" : "DEMO-10");
  }
});

test("extreme-height browsing keeps a scrollable body and the reader identity without forcing Enter", () => {
  const h = harness(); h.view.height = 300; h.view.search(h.cx);
  const nodes = h.render(), id = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  assert.ok(nodes.has("issue-list")); assert.ok(nodes.has(id));
  assert.ok(Object.hasOwn(nodes.get("jira-peek-body").properties, "overflow_y_scrollbar"));
  assert.equal(nodes.get(id).properties.overflow_y_scrollbar, undefined);
  assert.ok(nodes.get(id).properties.min_h[0] >= 120);
  h.view.submit(h.cx);
  assert.ok(h.render().has(id));
});

test("Fields applies placement, labels, order and visibility without changing the selected issue or query", () => {
  const h = harness();
  h.view.model.filter("catalog");
  const selected = h.view.model.current.selected;
  h.view.openFields(h.cx);
  place(h, "assignee", "header");
  place(h, "status", "hidden");
  h.render().get("field-up-description").events.on_click({}, h.cx);
  h.view.fieldEditor.labels.get("description").set_value("Acceptance notes");
  h.render().get("fields-apply").events.on_click({}, h.cx);
  assert.equal(h.view.fieldEditor, null);
  assert.equal(h.view.model.current.selected, selected);
  assert.equal(h.view.model.current.query, "catalog");
  const nodes = h.render();
  assert.ok(nodes.has("header-field-assignee"));
  assert.equal(nodes.has("header-field-status"), false);
  const reader = readerText(h);
  assert.ok(reader.indexOf("Acceptance notes") < reader.indexOf("Summary"));
  assert.ok(childText(nodes.get("jira-reader-title")).join(" ").includes(selected));
  assert.ok(nodes.has("open"));
  assert.equal(JSON.parse(h.host.storage.get(h.view.fieldLayoutKey)).fields.find(f => f.id === "status").section, "hidden");
});

test("Fields keeps one compact placement trigger with focus, Escape and a live draft outline", () => {
  const h = harness();
  h.view.openFields(h.cx);
  let nodes = h.render();
  assert.equal(nodes.has("field-place-summary-header"), false, "destinations stay behind one trigger");
  const trigger = nodes.get("field-place-summary");
  assert.ok(trigger);
  assert.match(trigger.properties.accessibility_label[0], /^Placement: Body for Summary\. Show placement choices$/,
    "the accessible name leads with the visible placement text, then names the field and the action");
  assert.match(childText(trigger).join(" "), /Placement: Body/, "the trigger names placement in plain words");
  assert.equal(trigger.properties.accessibility_label[0].startsWith(childText(trigger).join(" ")), true,
    "the accessible name starts with exactly the rendered label");
  assert.deepEqual(childText(nodes.get("fields-section-header")).slice(0, 2), ["Header", "At the top"],
    "a section heading says where the field appears");
  assert.deepEqual(childText(nodes.get("fields-section-body")).slice(0, 2), ["Body", "In the main reader"],
    "Body is the main reader, not a position tied to one field");
  assert.deepEqual(childText(nodes.get("fields-outline")).slice(0, 2), ["Preview", "Grouped by placement · reorder with ↑ ↓"],
    "the preview explains grouping and reordering");
  assert.ok(descendants(nodes.get("edit-field-summary"))
    .some(node => node.properties.tooltip?.[0] === "Jira field ID: summary"), "the raw ID stays available on hover");
  const id = descendants(nodes.get("edit-field-summary")).find(node => node.properties.tooltip?.[0] === "Jira field ID: summary");
  assert.deepEqual(id.properties.flex_1, [], "the raw ID fills the row instead of a percent cap");
  assert.equal(id.properties.max_w, undefined, "no percent width competes with Placement");
  trigger.properties.track_focus[0].focus();
  trigger.events.on_click({}, h.cx);
  nodes = h.render();
  assert.ok(nodes.has("field-place-summary-header"));
  assert.equal(h.view.actionFocus["field-place-summary-body"].is_focused(), true, "opening moves focus to the current choice");
  click(h, "field-place-summary-header");
  nodes = h.render();
  assert.equal(nodes.has("field-place-summary-header"), false, "choosing closes the picker");
  assert.match(nodes.get("field-place-summary").properties.accessibility_label[0], /^Placement: Header for Summary\./);
  assert.equal(nodes.get("field-place-summary").properties.accessibility_label[0]
    .startsWith(childText(nodes.get("field-place-summary")).join(" ")), true,
    "the accessible name follows the new section and keeps the rendered prefix");
  assert.equal(h.view.actionFocus["field-place-summary"].is_focused(), true, "focus returns to the trigger");
  const outline = () => childText(h.render().get("fields-outline")).join(" ");
  assert.match(outline(), /Header: .*Summary/);
  h.view.fieldEditor.labels.get("summary").set_value("Task");
  assert.match(outline(), /Header: .*Task/, "the outline follows unsaved label edits");
  click(h, "field-place-summary");
  assert.equal(h.dispatch("escape"), true);
  assert.ok(h.view.fieldEditor, "the first Escape closes the picker, not Fields");
  assert.equal(h.view.fieldPlacement, null);
  assert.equal(h.view.actionFocus["field-place-summary"].is_focused(), true);
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.fieldEditor, null);
  assert.equal(Object.keys(h.view.actionFocus).some(key => key.startsWith("field-place-")), false);
});

test("Fields placement cues name reader regions, not one field or fixed anatomy", () => {
  const h = harness();
  const cues = Object.fromEntries(["header", "body", "details", "hidden"].map(section => [section, h.view.fieldSectionCue(section)]));
  assert.deepEqual(cues, { header: "At the top", body: "In the main reader", details: "In Details", hidden: "Not shown" });
  assert.equal(Object.values(cues).some(cue => /description|beside the key/i.test(cue)), false,
    "Description can move or be hidden, and the header grid can sit under the key");
  const help = Object.fromEntries(h.view.helpSections("fields"));
  assert.match(help["Place fields"], /Header sits at the top/);
  assert.match(help["Place fields"], /Body in the main reader/);
  assert.doesNotMatch(help["Place fields"], /beside the key|under the description/);
  assert.equal(help["Place fields"].includes(";"), false, "new UI prose avoids semicolons");
  assert.equal(help["Preview and order"].includes(";"), false);
  assert.match(help["Preview and order"], /within a placement/);
});

test("Fields keeps Placement and the field ID inside a 300px panel", () => {
  const h = harness(); h.view.width = 300; h.view.height = 700;
  h.view.openFields(h.cx);
  const nodes = h.render(), card = nodes.get("edit-field-summary");
  const trigger = nodes.get("field-place-summary");
  assert.ok(trigger, "Placement stays mounted at the narrowest panel");
  assert.match(childText(trigger).join(" "), /Placement: Body/);
  assert.equal(trigger.properties.accessibility_label[0].startsWith(childText(trigger).join(" ")), true,
    "the narrow trigger keeps the rendered label as the accessible name prefix");
  assert.match(trigger.properties.accessibility_label[0], /Body for Summary/, "the narrow name still names section and field");
  const id = descendants(card).find(node => node.properties.tooltip?.[0] === "Jira field ID: summary");
  assert.deepEqual(id.properties.flex_1, [], "the ID takes the remaining row width");
  assert.deepEqual(id.properties.min_w, [0], "the ID can shrink below its content");
  assert.deepEqual(id.properties.text_right, [], "the ID stays on the trailing edge");
  assert.equal(id.properties.max_w, undefined, "no percent width or spacer is needed");
});

test("Fields keeps conflict and changed-connection warnings above the draft outline", () => {
  const h = harness();
  h.view.openFields(h.cx);
  h.view.fieldFileText = "changed elsewhere";
  const nodes = h.render();
  assert.match(childText(nodes.get("jira-field-editor")).join(" "), /Fields changed elsewhere/);
  assert.ok(nodes.has("fields-outline"), "the draft outline stays readable while the save is blocked");
  assert.ok(descendants(nodes.get("jira-field-editor")).some(node => node.properties.role?.[0] === "alert"),
    "a blocked save reads as one alert notice");
  assert.equal(nodes.get("fields-apply").properties.disabled[0], true);
});

function linkedFixture(h, count = 7) {
  const issue = h.view.model.details.get("DEMO-1042");
  const records = Array.from({ length: count }, (_, i) => ({ id: String(i), type: i < 2 ? "blocks" : "relates",
    direction: i < 2 ? "inward" : "outward", label: i < 2 ? "is blocked by" : "relates to",
    key: `DEMO-${2000 + i}`, summary: `Fictional linked summary ${i}`, status: "Open" }));
  issue.metadata = [...(issue.metadata || []).filter(f => f.id !== "issuelinks"), { id: "issuelinks", value: records.map(r => r.label + ": " + r.key).join("\n"),
    links: { state: "available", records, malformed: false, truncated: false } }];
  return { issue, records };
}
function addLinked(h) {
  h.view.openFields(h.cx); h.render().get("fields-linked").events.on_click({}, h.cx);
  h.render().get("fields-apply").events.on_click({}, h.cx);
  h.render();
}
function linkedChange(h, id) { h.render().get(id).events.on_click({}, h.cx); }

test("linked rows pair status with the shared quiet dot, not the reader chip", () => {
  const h = harness(); const { records } = linkedFixture(h, 2);
  Object.assign(h.host.theme, { success: "#9ece6a" });
  records[1].status = "Done";
  addLinked(h); h.view.linkedOpen = true;
  const nodes = h.render();
  const statuses = [...nodes.keys()].filter(id => String(id).startsWith("linked-status-")).map(id => nodes.get(id));
  assert.equal(statuses.length, 2, "each linked row with a status shows one status group");
  const [open, done] = statuses;
  assert.deepEqual(childText(open), ["Open"]);
  const openDot = descendants(open).find(node => node.properties.size?.[0] === 7);
  assert.deepEqual(openDot.properties.bg, [h.host.theme.muted], "an unmapped status keeps the muted dot");
  const doneDot = descendants(done).find(node => node.properties.size?.[0] === 7);
  assert.deepEqual(doneDot.properties.border_color, ["#9ece6a"], "Done keeps the hollow success ring");
  assert.equal(descendants(open).some(node => node.properties.opacity?.[0] === 0.16), false, "linked rows draw no chip tint");
  assert.equal(descendants(open).find(node => childText(node).join("") === "Open" && node.properties.text_color).properties.text_color[0],
    h.host.theme.muted, "the linked label stays muted");
});

test("Linked Issues uses the same field record, custom labels and shared placement rules", () => {
  const h = harness(); const { issue } = linkedFixture(h);
  h.view.openFields(h.cx);
  h.render().get("fields-linked").events.on_click({}, h.cx);
  assert.equal(h.view.fieldEditor.fields.find(f => f.id === "issuelinks").label, "Linked Issues");
  click(h, "field-place-issuelinks");
  assert.deepEqual(h.render().get("field-place-issuelinks-header").properties.disabled, [true]);
  assert.ok(childText(h.render().get("field-place-options-issuelinks")).join(" ").includes("cannot go in Header"));
  h.view.fieldEditor.labels.get("issuelinks").set_value("Dependencies");
  h.render().get("fields-apply").events.on_click({}, h.cx);
  assert.ok(childText(h.render().get("reader-field-issuelinks")).join(" ").includes("Dependencies"));
  assert.match(h.render().get("linked-toggle").properties.accessibility_label[0], /Hide Dependencies/);
  assert.ok(model.issueAsMarkdown(issue, h.view.fieldLayout, "https://fictional.example.test/browse/DEMO-1042").includes("DEMO-2006"));
  for (const section of ["details", "hidden"]) {
    h.view.openFields(h.cx);
    place(h, "issuelinks", section);
    h.render().get("fields-apply").events.on_click({}, h.cx);
    h.view.detailsOpen = true;
    assert.equal(h.render().has("reader-field-issuelinks"), section !== "hidden");
    assert.equal(model.requestedReaderFields(h.view.fieldLayout).includes("issuelinks"), section !== "hidden");
    assert.equal(model.issueAsMarkdown(issue, h.view.fieldLayout, "https://fictional.example.test/browse/DEMO-1042").includes("Dependencies"), section !== "hidden");
  }
});

test("collapsed Body disclosures add the section gap minus the reader gap, and nothing else does", () => {
  const h = harness(); linkedFixture(h); addLinked(h);
  h.view.width = 400; h.view.height = 800;
  const pb = id => h.render().get(id).properties.pb;
  const ids = ["reader-field-comments", "reader-field-issuelinks"];
  assert.equal(h.view.presentation, "stack");
  h.view.commentsOpen = false; h.view.linkedOpen = false;
  for (const id of ids) assert.deepEqual(pb(id), [2], `${id} collapsed in Body (12 section gap - 10 reader gap)`);
  h.view.commentsOpen = true; h.view.linkedOpen = true;
  for (const id of ids) assert.equal(pb(id), undefined, `${id} expanded keeps no extra padding`);
  h.view.commentsOpen = false; h.view.linkedOpen = false;
  h.view.width = 800; h.view.height = 300;
  assert.equal(h.view.denseSplit, true);
  for (const id of ids) assert.equal(pb(id), undefined, `${id} in dense Split keeps no extra padding`);
  h.view.height = 800;
  h.view.openFields(h.cx);
  for (const id of ["comments", "issuelinks"]) place(h, id, "details");
  h.render().get("fields-apply").events.on_click({}, h.cx);
  h.view.detailsOpen = true;
  for (const id of ids) assert.equal(pb(id), undefined, `${id} collapsed in Details keeps no extra padding`);
});

test("native reader disclosures share a trailing SVG chevron with the content gutter, and unmount content", () => {
  const h = harness(); linkedFixture(h); addLinked(h);
  let nodes = h.render();
  assert.equal(nodes.get("linked-toggle").properties.nativeType, "Button");
  assert.match(nodes.get("linked-toggle").properties.accessibility_label[0], /Hide Linked Issues.*expanded/);
  assert.ok(nodes.get("linked-toggle").properties.track_focus, "stock native Button owns actual focus");
  const assets = node => { const out = []; const walk = n => { if (n?.properties?.asset) out.push(n.properties.asset); n?.childNodes?.forEach(walk); }; walk(node); return out; };
  assert.ok(assets(nodes.get("linked-toggle")).includes("mods/jira-peek/icons/chevron-down.svg"));
  assert.ok(assets(nodes.get("comments-toggle")).includes("mods/jira-peek/icons/chevron-right.svg"));
  assert.ok(assets(nodes.get("details-toggle")).includes("mods/jira-peek/icons/chevron-right.svg"));
  for (const [id, chevron, keycap] of [["linked-toggle", "chevron-down", "L"], ["comments-toggle", "chevron-right", "C"], ["details-toggle", "chevron-right", "D"]]) {
    const trigger = nodes.get(id), row = trigger.childNodes[0];
    assert.equal(trigger.properties.px[0], 8, id + " keeps its right inset");
    assert.equal(trigger.properties.pl, undefined, id + " starts on the reader gutter");
    assert.deepEqual(trigger.properties.ml, [-8], id + " breathes into the left gutter");
    assert.deepEqual(trigger.properties.mr, [-6], id + " reaches the shared trailing icon edge");
    assert.equal(trigger.properties.mx, undefined, id + " no longer uses a symmetric margin");
    assert.equal(trigger.properties.w_full, undefined, id + " is filled by its stretching parent, not w_full");
    assert.notEqual(row.childNodes[0].properties.asset, `mods/jira-peek/icons/${chevron}.svg`, id + " has no leading chevron");
    assert.equal(row.childNodes.at(-1).properties.asset, `mods/jira-peek/icons/${chevron}.svg`, id + " keeps its state chevron trailing");
    const cap = row.childNodes.at(-2);
    assert.deepEqual(childText(cap), [keycap], id + " trails a boxed keycap");
    assert.ok(cap.properties.border_1, id + " keycap is boxed");
    assert.deepEqual(cap.properties.font_family, [h.view.monoFont]);
  }
  assert.equal(nodes.has("linked-key-4"), true); assert.equal(nodes.has("linked-key-5"), false);
  linkedChange(h, "linked-more"); assert.equal(h.render().has("linked-key-6"), true);
  linkedChange(h, "linked-toggle"); nodes = h.render();
  assert.equal(nodes.has("linked-key-0"), false); assert.equal(nodes.has("linked-more"), false);
  assert.match(nodes.get("linked-toggle").properties.accessibility_label[0], /Show Linked Issues.*collapsed/);
  assert.ok(assets(nodes.get("linked-toggle")).includes("mods/jira-peek/icons/chevron-right.svg"));
  linkedChange(h, "linked-toggle"); assert.equal(h.render().has("linked-key-6"), true, "reopening retains Show all");
});

test("reader disclosure flush rows leave other row actions inset", () => {
  const h = harness(); linkedFixture(h); addLinked(h); h.render();
  openOptions(h);
  const fields = h.render().get("fields");
  assert.equal(fields.properties.px[0], 8, "Options rows keep their horizontal inset");
  assert.equal(fields.properties.pl, undefined, "Options rows do not opt into flush alignment");
});

test("linked key and Show all buttons cancel their 5px button inset with a negative left margin", () => {
  const h = harness(); const { records } = linkedFixture(h); addLinked(h);
  let nodes = h.render();
  const width = h.view.readerRegionWidth - h.view.contentInsetFor(h.view.readerRegionWidth) * 2 - 8;
  for (const id of ["linked-key-0", "linked-more"]) {
    assert.deepEqual(nodes.get(id).properties.ml, [-5], `${id} sets a -5 left margin (4px padding plus 1px border)`);
  }
  assert.deepEqual(nodes.get("linked-key-0").properties.max_w, [width], "the key button still cannot overflow");
  records[1].key = "OTHER-7";
  nodes = h.render();
  assert.equal(nodes.has("linked-key-1"), false);
  const plain = descendants(nodes.get("reader-field-issuelinks")).find(node => childText(node).join("") === "OTHER-7" && !node.properties.nativeType);
  assert.ok(plain, "the outside-project key is plain text");
  assert.equal(plain.properties.ml, undefined, "plain keys have no button inset to cancel");
});

test("linked key opens validated Jira URL without changing parent state and rejects stale memberships", () => {
  const h = harness(); const { records } = linkedFixture(h); addLinked(h);
  const state = h.view.model.current, before = { key: state.selected, query: state.query, unread: [...state.unseen], pinned: state.pinnedIssueKey };
  let button = h.render().get("linked-key-0"); button.events.on_click({}, h.cx);
  assert.match(h.host.urls.at(-1), /\/browse\/DEMO-2000$/);
  assert.deepEqual({ key: state.selected, query: state.query, unread: [...state.unseen], pinned: state.pinnedIssueKey }, before);
  const count = h.host.urls.length; records[0].key = "DEMO-2999";
  button.events.on_click({}, h.cx); assert.equal(h.host.urls.length, count);
  records[0].key = "OTHER-7";
  assert.equal(h.render().has("linked-key-0"), false);
  assert.ok(readerText(h).includes("Outside configured projects"));
});

test("linked disclosure Escape and text focus are scoped, with independent nested Details state", () => {
  const h = harness(); linkedFixture(h); addLinked(h);
  h.view.fieldLayout.fields.find(f => f.id === "issuelinks").section = "details";
  h.view.detailsOpen = true; let nodes = h.render();
  const wraps = [...nodes.entries()].filter(([id]) => id.startsWith("reader-text-wrap-") && id.includes("linked-"));
  wraps[0][1].events.on_mouse_down({}, h.cx);
  assert.equal(h.view.readerTextScope, "links");
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.linkedOpen, false); assert.equal(h.view.detailsOpen, true);
  assert.equal(h.view.readerTextFocus, false); assert.equal(h.view.actionFocus["linked-toggle"].is_focused(), true);
  h.view.toggleDetails(h.cx); assert.equal(h.view.detailsOpen, false);
  h.view.toggleDetails(h.cx); assert.equal(h.view.linkedOpen, false, "outer Details preserves inner collapse");
  h.view.syncDisclosures(); assert.equal(h.view.linkedOpen, false);
  h.view.select("DEMO-1038", h.cx); h.render(); assert.equal(h.view.linkedOpen, true);
});

test("moving a focused Linked Issues field into closed Details recovers to Details", () => {
  const h = harness(); linkedFixture(h); addLinked(h);
  h.view.actionFocus["linked-toggle"].focus();
  h.view.fieldLayout.fields.find(f => f.id === "issuelinks").section = "details";
  h.render();
  assert.equal(h.view.actionFocus["details-toggle"].is_focused(), true);
});

test("refresh recovers only removed linked focus; auxiliary screens retain their focus", () => {
  const h = harness(); const { records } = linkedFixture(h); addLinked(h);
  h.view.actionFocus["linked-key-0"].focus(); records[0].key = "DEMO-2999"; h.render();
  assert.equal(h.view.actionFocus["linked-more"].is_focused(), true);
  h.view.openFields(h.cx); h.view.fieldEditor.labels.get("summary").focus();
  records[0].key = "DEMO-2998"; h.render();
  assert.equal(h.view.fieldEditor.labels.get("summary").is_focused(), true);
});

test("refresh recovers a removed Show all/fewer control without stealing unrelated focus", () => {
  for (const all of [false, true]) for (const focused of [false, true]) {
    const h = harness(); const { records } = linkedFixture(h); addLinked(h);
    if (all) linkedChange(h, "linked-more");
    const focus = focused ? h.view.actionFocus["linked-more"] : h.view.readerHandle;
    focus.focus(); records.splice(4);
    assert.equal(h.render().has("linked-more"), false);
    assert.equal((focused ? h.view.actionFocus["linked-toggle"] : focus).is_focused(), true);
    assert.equal(h.view.linkedAll, all, "refresh preserves the user's preview choice");
  }
});

test("retired linked controls cannot change state or focus after their content disappears", () => {
  for (const reason of ["invalidate", "hidden", "details", "shrink", "collapsed", "closed"]) {
    const h = harness(); const { records } = linkedFixture(h); addLinked(h);
    const nodes = h.render(), more = nodes.get("linked-more").events.on_click;
    const toggle = nodes.get("linked-toggle").events.on_click;
    if (reason === "invalidate") {
      h.view.demo = false; h.view.pump = () => {};
      const next = structuredClone(h.view.fieldLayout);
      next.fields.find(f => f.id === "description").section = "hidden";
      h.view.useFieldLayout(next, h.cx);
      assert.equal(h.view.model.details.size, 0);
      h.view.fieldLayout.showEmpty = true;
    } else if (["hidden", "details"].includes(reason)) {
      h.view.fieldLayout.fields.find(f => f.id === "issuelinks").section = reason;
    } else if (reason === "shrink") records.splice(4);
    else if (reason === "collapsed") h.view.linkedOpen = false;
    else h.view.closed = true;
    h.view.readerHandle.focus();
    const before = { open: h.view.linkedOpen, all: h.view.linkedAll };
    more({}, h.cx);
    assert.deepEqual({ open: h.view.linkedOpen, all: h.view.linkedAll }, before, reason);
    assert.equal(h.view.readerHandle.is_focused(), true, reason);
    if (!["shrink", "collapsed"].includes(reason)) {
      toggle({}, h.cx);
      assert.deepEqual({ open: h.view.linkedOpen, all: h.view.linkedAll }, before, reason);
      assert.equal(h.view.readerHandle.is_focused(), true, reason);
    }
  }
});

test("deferred linked focus recovery rechecks ownership and the issue lease outside render", () => {
  for (const changed of ["focus", "issue", "source", "connection", "auxiliary", "restored", "closed"]) {
    const h = harness(); const { records } = linkedFixture(h); addLinked(h);
    h.view.actionFocus["linked-more"].focus();
    const original = records.splice(4);
    h.render(false);
    assert.ok(h.view.linkedFocusRecovery, "render queues recovery rather than mutating native focus");
    assert.equal(h.view.actionFocus["linked-more"].is_focused(), true);
    if (changed === "focus") h.view.actionFocus["quick-refresh"].focus();
    else if (changed === "issue") h.view.select("DEMO-1038", h.cx);
    else if (changed === "source") h.view.model.useSource("fictional-other-source");
    else if (changed === "connection") h.view.epoch++;
    else if (changed === "auxiliary") h.view.openOptions(h.cx);
    else if (changed === "closed") { h.view.close(h.cx); assert.equal(h.view.linkedFocusRecovery, null); continue; }
    else records.push(...original);
    h.view.rowWakeTimer.fire();
    assert.equal(h.view.linkedFocusRecovery, null);
    if (changed === "focus") assert.equal(h.view.actionFocus["quick-refresh"].is_focused(), true);
    else if (changed === "restored") assert.equal(h.view.actionFocus["linked-more"].is_focused(), true);
    else assert.equal(h.view.actionFocus["linked-toggle"].is_focused(), false);
  }
});

test("a restored linked control replaces its temporary focus holder before recovery", () => {
  const h = harness(); const { records } = linkedFixture(h); addLinked(h);
  h.view.actionFocus["linked-more"].focus(); const rest = records.splice(4);
  assert.equal(h.render(false).has("linked-focus-retained"), true);
  records.push(...rest);
  const nodes = h.render(false);
  assert.equal(nodes.has("linked-more"), true);
  assert.equal(nodes.has("linked-focus-retained"), false);
});

test("pending linked recovery retains a changed row if it subsequently unmounts", () => {
  const h = harness(); const { records } = linkedFixture(h); addLinked(h);
  h.view.actionFocus["linked-key-0"].focus(); records[0].summary = "Fictional updated summary";
  h.render(false); assert.equal(h.view.linkedFocusRecovery.retain, false);
  h.view.fieldLayout.fields.find(f => f.id === "issuelinks").section = "hidden";
  const nodes = h.render(false);
  assert.equal(nodes.has("linked-key-0"), false);
  assert.equal(nodes.has("linked-focus-retained"), true);
});

test("canceling linked recovery repaints to retire its temporary native holder", () => {
  const h = harness(); const { records } = linkedFixture(h); addLinked(h);
  h.view.actionFocus["linked-more"].focus(); records.splice(4); h.render(false);
  h.view.actionFocus["quick-refresh"].focus(); h.render(false);
  let notified = 0; h.cx.notify = () => notified++;
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.linkedFocusRecovery, null);
  assert.ok(notified > 0);
  assert.equal(h.render(false).has("linked-focus-retained"), false);
  assert.equal(h.view.actionFocus["quick-refresh"].is_focused(), true);
});

test("newly disappearing linked focus replaces an obsolete recovery owner", () => {
  for (const placement of ["body", "hidden"]) {
    const h = harness(); const { records } = linkedFixture(h); addLinked(h);
    linkedChange(h, "linked-more");
    h.view.actionFocus["linked-key-0"].focus(); records[0].summary = "Fictional changed summary";
    h.render(false); assert.equal(h.view.linkedFocusRecovery.control, "linked-key-0");
    h.view.actionFocus["linked-key-6"].focus();
    records.splice(4); h.view.fieldLayout.fields.find(f => f.id === "issuelinks").section = placement;
    assert.equal(h.render(false).has("linked-focus-retained"), true);
    assert.equal(h.view.linkedFocusRecovery.control, "linked-key-6");
    h.view.rowWakeTimer.fire();
    assert.equal((placement === "body" ? h.view.actionFocus["linked-toggle"] : h.view.readerHandle).is_focused(), true);
  }
});

test("default summary leads the scrolling reader once; customized placement and labels stay in the reader layout", () => {
  const h = harness(), issue = h.view.model.details.get("DEMO-1042");
  assert.deepEqual(childText(h.render().get("jira-issue-summary")), [issue.summary]);
  assert.equal(readerText(h).includes(issue.summary), true);
  assert.equal(readerText(h).includes("Description"), false);
  h.view.height = 400;
  assert.equal(readerText(h).filter(text => text === issue.summary).length, 1, "short panels scroll the title with the body");
  assert.equal(childText(h.render().get("jira-reader-title")).includes(issue.summary), false);
  h.view.height = 800;
  for (const section of ["hidden", "details", "header"]) {
    h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
    h.view.fieldLayout.fields.find(field => field.id === "summary").section = section;
    h.view.detailsOpen = true;
    assert.equal(h.render().has("jira-issue-summary"), false, section);
    assert.equal(childText(h.render().get("jira-peek")).includes(issue.summary), section !== "hidden", section);
  }
  h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
  h.view.fieldLayout.fields.find(field => field.id === "summary").label = "Outcome";
  assert.equal(h.render().has("jira-issue-summary"), false);
  assert.deepEqual(childText(h.render().get("reader-field-summary")), ["Outcome", issue.summary]);
});

test("Fields cancel, Escape and draft reset leave the saved layout untouched", () => {
  const h = harness(), before = structuredClone(h.view.fieldLayout);
  h.view.openFields(h.cx);
  h.view.fieldEditor.labels.get("summary").set_value("Discard this");
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.moreOpen, true);
  assert.deepEqual(h.view.fieldLayout, before);
  h.view.openFields(h.cx);
  h.render().get("field-remove-summary").events.on_click({}, h.cx);
  h.render().get("fields-reset").events.on_click({}, h.cx);
  assert.ok(h.view.fieldEditor.fields.some(f => f.id === "summary"));
  h.render().get("fields-back").events.on_click({}, h.cx);
  assert.deepEqual(h.view.fieldLayout, before);
  assert.equal(h.host.storage.has(h.view.fieldLayoutKey), false);
});

test("attachment is a names-only field that starts in Details and never links or loads files", () => {
  const h = harness();
  assert.equal(h.view.model.config.fields.some(f => f.id === "attachment"), true, "the demo requests attachment names");
  let nodes = h.render();
  assert.equal(nodes.has("reader-field-attachment"), false, "a closed Details keeps the file list collapsed");
  h.view.detailsOpen = true; nodes = h.render();
  const field = nodes.get("reader-field-attachment");
  assert.ok(field, "Details lists attachments for the demo issue");
  assert.deepEqual(childText(field), ["Attachments", "catalog-filters.png (184 KB)\nback-navigation.mov (2.4 MB)", "Open in Jira to view files."]);
  assert.equal(descendants(field).some(node => node.properties.asset || node.properties.nativeType === "Button"), false,
    "file names are plain selectable text: no image, icon or link target");
  h.view.select("DEMO-1038", h.cx); nodes = h.render();
  assert.equal(nodes.has("reader-field-attachment"), false, "an issue without attachments hides the empty field");
  h.view.openFields(h.cx);
  h.view.fieldEditor.fields = h.view.fieldEditor.fields.filter(f => f.id !== "attachment");
  h.view.fieldEditor.add.set_value("attachment"); h.view.addField(h.cx);
  assert.deepEqual(h.view.fieldEditor.fields.find(f => f.id === "attachment"), { id: "attachment", label: "Attachments", section: "details" },
    "a typed attachment ID starts in Details with its standard label");
});

test("Fields adds custom IDs and empty fields, validates duplicates, and scopes persistence to the connection", () => {
  const h = harness();
  h.view.configDir = "/fictional/connection-one"; h.view.loadFieldLayout();
  h.view.openFields(h.cx);
  for (const id of ["customfield_10016", "duedate"]) {
    h.view.fieldEditor.add.set_value(id); h.render().get("fields-add").events.on_click({}, h.cx);
  }
  h.view.fieldEditor.labels.get("customfield_10016").set_value("Points");
  h.view.fieldEditor.showEmpty = true;
  h.view.fieldEditor.add.set_value("duedate"); h.view.addField(h.cx);
  assert.match(h.view.fieldEditor.error, /already listed/);
  h.view.fieldEditor.add.set_value("customfield_1;echo"); h.view.addField(h.cx);
  assert.match(h.view.fieldEditor.error, /supported Jira field ID/);
  h.view.model.details.get("DEMO-1042").metadata.push({ id: "customfield_10016", value: "0" });
  h.view.applyFields(h.cx);
  assert.deepEqual(childText(h.render().get("reader-field-customfield_10016")), ["Points", "0"]);
  assert.deepEqual(childText(h.render().get("reader-field-duedate")), ["Due date", "—"]);
  const saved = structuredClone(h.view.fieldLayout);
  h.view.configDir = "/fictional/connection-two"; h.view.loadFieldLayout();
  assert.equal(h.view.fieldLayout.fields.some(f => f.id === "customfield_10016"), false);
  h.view.configDir = "/fictional/connection-one"; h.view.model.config.context = "new-epoch"; h.view.loadFieldLayout();
  assert.deepEqual(h.view.fieldLayout, saved);
  h.view.model.config.base = "https://another.example.test"; h.view.loadFieldLayout();
  assert.equal(h.view.fieldLayout.fields.some(f => f.id === "customfield_10016"), false);
});

test("Fields keeps draft on storage failure, blocks changed connections and isolates reader shortcuts", () => {
  const h = harness(), before = structuredClone(h.view.fieldLayout);
  h.view.openFields(h.cx);
  h.view.fieldEditor.labels.get("summary").set_value("Draft title");
  for (const key of ["/", "up", "down", "enter"]) assert.equal(h.dispatch(key), false);
  h.view.handleCommand("refresh", h.cx);
  h.host.saveThrows = true; h.view.applyFields(h.cx);
  assert.match(h.view.fieldEditor.error, /Could not save/);
  assert.deepEqual(h.view.fieldLayout, before);
  h.host.saveThrows = false; h.view.model.config.context = "changed"; h.view.applyFields(h.cx);
  assert.match(h.view.fieldEditor.error, /connection changed/);
  assert.deepEqual(h.view.fieldLayout, before);
});

test("agents and UI share Linked Issues fields, preserving custom placement and rejecting Header", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  file.connections[0].fields.push({ id: "issuelinks", label: "Dependencies", section: "details" });
  h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  assert.deepEqual(h.view.fieldLayout.fields.find(f => f.id === "issuelinks"), { id: "issuelinks", label: "Dependencies", section: "details" });
  h.view.openFields(h.cx);
  assert.match(h.render().get("fields-linked").properties.accessibility_label[0], /^Remove Linked Issues/,
    "an existing Linked Issues draft is reversible from the same control");
  click(h, "fields-linked");
  assert.equal(h.view.fieldEditor.fields.filter(f => f.id === "issuelinks").length, 0);
  assert.match(h.render().get("fields-linked").properties.accessibility_label[0], /^Add Linked Issues/);
  click(h, "fields-linked");
  assert.equal(h.view.fieldEditor.fields.filter(f => f.id === "issuelinks").length, 1, "Add never duplicates the field");
  assert.deepEqual(h.view.fieldEditor.fields.find(f => f.id === "issuelinks"), { id: "issuelinks", label: "Dependencies", section: "details" },
    "Add restores the draft label and placement");
  place(h, "issuelinks", "body");
  h.view.applyFields(h.cx); await nextTurn();
  const saved = JSON.parse(h.host.files.get(path));
  assert.deepEqual(saved.connections[0].fields.find(f => f.id === "issuelinks"), { id: "issuelinks", label: "Dependencies", section: "body" });
  saved.connections[0].fields.find(f => f.id === "issuelinks").section = "header";
  h.host.files.set(path, JSON.stringify(saved)); await h.view.loadFieldLayout(h.cx);
  assert.match(h.view.fieldFileError, /cannot be placed in Header/);
  assert.equal(h.view.fieldLayout.fields.find(f => f.id === "issuelinks").section, "body");
});

test("JP-024: the Linked Issues control toggles one draft entry, keeps focus and Apply/Cancel scope", () => {
  const h = harness();
  const saved = JSON.parse(JSON.stringify(h.view.fieldLayout));
  h.view.openFields(h.cx);
  click(h, "fields-linked");
  const linked = h.view.fieldEditor.fields.find(f => f.id === "issuelinks");
  assert.equal(h.view.actionFocus["fields-linked"].is_focused(), true, "Add keeps focus on the reversible control");
  assert.equal(h.view.fieldEditor.labels.get("issuelinks").is_focused(), false, "the new label never takes focus");
  h.view.fieldEditor.labels.get("issuelinks").set_value("Dependencies");
  place(h, "issuelinks", "details");
  h.view.fieldEditor.add.set_value("customfield_10016");
  click(h, "fields-add");
  const custom = h.view.fieldEditor.fields.find(f => f.id === "customfield_10016");
  h.view.fieldEditor.labels.get("customfield_10016").set_value("Team");
  assert.ok(custom, "the second configured field exists before the toggle");
  // A half-typed custom ID is the user's Add draft, not toggle input.
  h.view.fieldEditor.add.set_value("customfield_100");
  const index = h.view.fieldEditor.fields.indexOf(linked);
  click(h, "fields-linked");
  assert.equal(h.view.fieldEditor.fields.some(f => f.id === "issuelinks"), false, "Remove drops the draft entry");
  assert.equal(h.view.actionFocus["fields-linked"].is_focused(), true, "focus stays on the reversible control");
  assert.equal(h.view.fieldEditor.add.value(), "customfield_100", "the generic Add draft survives Remove");
  assert.ok(h.view.fieldEditor.fields.includes(custom), "another configured field survives the removal");
  assert.equal(h.view.fieldEditor.labels.get("customfield_10016").value(), "Team", "another label survives the removal");
  click(h, "fields-linked");
  assert.deepEqual(h.view.fieldEditor.fields.filter(f => f.id === "issuelinks"),
    [{ id: "issuelinks", label: "Dependencies", section: "details" }], "Add restores one entry with its label and placement");
  assert.equal(h.view.fieldEditor.fields.indexOf(h.view.fieldEditor.fields.find(f => f.id === "issuelinks")), index,
    "Add restores the original index instead of appending");
  assert.equal(h.view.fieldEditor.add.value(), "customfield_100", "the generic Add draft survives Add");
  assert.deepEqual(h.view.fieldLayout, saved, "the draft toggle never edits the saved layout before Apply");
  click(h, "fields-back");
  assert.deepEqual(h.view.fieldLayout, saved, "Back discards the toggle with the rest of the draft");
  assert.equal(h.view.linkedFieldRestore, null, "Back drops the draft restore");
  h.view.openFields(h.cx);
  assert.equal(h.render().get("fields-linked").properties.accessibility_label[0], "Add Linked Issues to this layout");
  assert.equal(h.view.fieldEditor.fields.some(f => f.id === "issuelinks"), false, "a discarded removal of a configured field returns with the saved layout");
  click(h, "fields-linked");
  assert.deepEqual(h.view.fieldEditor.fields.find(f => f.id === "issuelinks"),
    { id: "issuelinks", label: "Linked Issues", section: "body" }, "a new draft adds a fresh field, not the cancelled draft");
});

test("JP-024: Linked Issues restores its middle index and both drafts across repeated presses", () => {
  const h = harness();
  const initial = { version: 1, showEmpty: false, fields: [
    { id: "summary", label: "Summary", section: "body" },
    { id: "issuelinks", label: "Dependencies", section: "details" },
    { id: "customfield_10016", label: "Points", section: "details" },
    { id: "duedate", label: "Due date", section: "details" },
  ] };
  h.view.openFields(h.cx, initial);
  const ids = () => h.view.fieldEditor.fields.map(field => field.id);
  assert.deepEqual(ids(), ["summary", "issuelinks", "customfield_10016", "duedate"], "the configured field starts in the middle");
  h.view.fieldEditor.add.set_value("customfield_100");
  for (let press = 1; press <= 3; press++) {
    click(h, "fields-linked");
    assert.deepEqual(ids(), ["summary", "customfield_10016", "duedate"], `press ${press} removes only Linked Issues`);
    assert.equal(h.view.actionFocus["fields-linked"].is_focused(), true, `press ${press} keeps focus after Remove`);
    click(h, "fields-linked");
    assert.deepEqual(ids(), ["summary", "issuelinks", "customfield_10016", "duedate"], `press ${press} restores the middle index`);
    assert.deepEqual(h.view.fieldEditor.fields.find(field => field.id === "issuelinks"),
      { id: "issuelinks", label: "Dependencies", section: "details" }, `press ${press} restores label and placement`);
    assert.equal(h.view.fieldEditor.labels.get("issuelinks").value(), "Dependencies", `press ${press} restores the label draft`);
    assert.equal(h.view.actionFocus["fields-linked"].is_focused(), true, `press ${press} never bounces focus`);
    assert.equal(h.view.fieldEditor.add.value(), "customfield_100", `press ${press} leaves the generic Add draft`);
  }
});

test("JP-024: a pending empty Linked Issues label survives removal and re-add", () => {
  const h = harness();
  h.view.openFields(h.cx);
  click(h, "fields-linked");
  h.view.fieldEditor.labels.get("issuelinks").set_value("");
  click(h, "fields-linked");
  click(h, "fields-linked");
  assert.equal(h.view.fieldEditor.labels.get("issuelinks").value(), "", "the pending empty label stays empty");
  assert.equal(h.view.fieldEditor.fields.find(field => field.id === "issuelinks").label, "Linked Issues",
    "an empty draft label falls back to the default name");
  assert.match(childText(h.render().get("fields-outline")).join(" "), /Linked Issues/);
});

test("JP-024: Reset layout and a new draft clear the pending Linked Issues restore", () => {
  const h = harness();
  h.view.openFields(h.cx);
  click(h, "fields-linked");
  h.view.fieldEditor.labels.get("issuelinks").set_value("Dependencies");
  place(h, "issuelinks", "details");
  click(h, "fields-linked");
  assert.ok(h.view.linkedFieldRestore, "Remove keeps a draft restore");
  click(h, "fields-reset");
  assert.equal(h.view.linkedFieldRestore, null, "Reset drops the pending restore");
  assert.equal(h.view.fieldEditor.fields.some(field => field.id === "issuelinks"), false, "Reset drops the removed optional field");
  click(h, "fields-linked");
  assert.deepEqual(h.view.fieldEditor.fields.find(field => field.id === "issuelinks"),
    { id: "issuelinks", label: "Linked Issues", section: "body" }, "a later Add is fresh, not the reset draft");
  click(h, "fields-linked");
  assert.ok(h.view.linkedFieldRestore, "the second draft also keeps its own restore");
  click(h, "fields-back");
  assert.equal(h.view.linkedFieldRestore, null, "Back drops the restore with the draft");
});

test("JP-024: the Linked Issues toggle refuses a busy or full draft", () => {
  const h = harness();
  h.view.openFields(h.cx);
  const editor = h.view.fieldEditor, before = editor.fields.map(field => field.id);
  editor.busy = true;
  assert.equal(h.render().get("fields-linked").properties.disabled[0], true, "a busy draft disables the toggle");
  h.view.addLinkedField(h.cx);
  assert.deepEqual(editor.fields.map(field => field.id), before, "a busy draft never changes");
  editor.busy = false;

  const full = harness();
  const fields = Array.from({ length: 32 }, (_, index) => ({ id: `customfield_${10000 + index}`, label: `Field ${index}`, section: "details" }));
  full.view.openFields(full.cx, { version: 1, showEmpty: false, fields });
  assert.equal(full.view.fieldEditor.fields.length, 32);
  assert.equal(full.render().get("fields-linked").properties.disabled[0], true, "a full draft disables the toggle");
  full.view.addLinkedField(full.cx);
  assert.equal(full.view.fieldEditor.fields.length, 32, "a full draft rejects the optional field");
  assert.equal(full.view.fieldEditor.fields.some(field => field.id === "issuelinks"), false);
});

test("JP-015: Help keeps text selection in More shortcuts and drops the redundant topic", () => {
  const h = harness();
  openHelp(h);
  // Absence must be proven by the rendered text, not a guessed element ID.
  assert.doesNotMatch(childText(h.render().get("jira-peek-help")).join(" "), /Select (?:and|\/) copy text/i,
    "no separate copy topic is listed");
  assert.ok(h.render().has("help-section-more-shortcuts-group"), "More shortcuts still documents selection");
  h.view.helpExpanded = "More shortcuts";
  const shortcuts = h.render().get("jira-more-shortcuts");
  const rows = childText(shortcuts).join(" ");
  assert.match(rows, /Select \/ copy text/);
  assert.ok(descendants(shortcuts).some(node => /Select \/ copy text: Drag to select/.test(node.properties.accessibility_label?.[0] || "")),
    "the copy row keeps its spoken instruction");
  assert.equal(h.view.helpSections("peek").some(([title]) => /^select (?:and|\/) copy text/i.test(title)), false);
});

test("a field selection change discards an in-flight issue and reloads with the saved selection", async () => {
  const h = harness(), pending = [];
  await nativeFields(h); h.view.model.details.clear();
  h.view.bridge = (...args) => new Promise(resolve => pending.push({ args, resolve }));
  const key = h.view.model.current.selected, context = h.view.model.config.context;
  h.view.pump(h.cx);
  h.view.openFields(h.cx);
  place(h, "description", "hidden");
  h.view.applyFields(h.cx);
  await nextTurn();
  assert.equal(pending.length, 1);
  pending[0].resolve({ ok: true, context, issue: { key, description: "Obsolete body" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.view.model.details.has(key), false);
  assert.equal(pending.length, 2);
  pending[1].resolve({ ok: true, context, issue: { key, summary: "Fresh title", description: "" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.view.model.details.get(key).summary, "Fresh title");
  assert.equal(h.render().has("reader-field-description"), false);
});

test("label and placement changes reuse already loaded data", async () => {
  const h = harness(); await nativeFields(h);
  const issue = h.view.model.details.get("DEMO-1042"), revision = h.view.revision;
  h.view.openFields(h.cx);
  h.view.fieldEditor.labels.get("summary").set_value("Title");
  place(h, "assignee", "body");
  h.view.applyFields(h.cx);
  await nextTurn();
  assert.equal(h.view.fieldEditor, null);
  assert.equal(h.view.fieldLayout.fields.find(field => field.id === "summary").label, "Title");
  assert.equal(h.view.revision, revision);
  assert.equal(h.view.model.details.get("DEMO-1042"), issue);
});

test("native Fields migrates legacy preferences once and shares the file with agent edits", async () => {
  const h = harness(); h.view.pump = () => {};
  const legacyKey = "field-layout:/fictional/connection-one:" + h.view.model.config.base;
  const legacy = { version: 1, showEmpty: true, fields: [{ id: "priority", label: "Urgency", section: "header" }] };
  h.host.storage.set(legacyKey, JSON.stringify(legacy));
  await nativeFields(h);
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  assert.equal(h.host.storage.has(legacyKey), false);
  assert.deepEqual(h.view.fieldLayout, legacy);
  assert.equal(file.connections.length, 1);
  const selected = h.view.model.current.selected;
  file.connections[0].fields[0].label = "Agent label";
  h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  assert.equal(h.view.fieldLayout.fields[0].label, "Agent label");
  assert.equal(h.view.model.current.selected, selected);
  h.view.openFields(h.cx);
  h.render().get("fields-path").events.on_click({}, h.cx);
  assert.equal(h.host.clipboard.at(-1), path);
  h.view.fieldEditor.labels.get("priority").set_value("UI label");
  h.view.applyFields(h.cx); await nextTurn();
  assert.equal(h.view.fieldEditor, null);
  assert.equal(JSON.parse(h.host.files.get(path)).connections[0].fields[0].label, "UI label");
  assert.equal(h.host.storage.has(legacyKey), false);
});

test("native Fields preserves other connections and restores defaults when an entry is removed", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  const other = { configDir: "/fictional/second", base: "https://another.example.test", fields: [] };
  file.connections.push(other); h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  h.view.openFields(h.cx); h.view.fieldEditor.labels.get("summary").set_value("Task");
  h.view.applyFields(h.cx); await nextTurn();
  assert.deepEqual(JSON.parse(h.host.files.get(path)).connections.find(entry => entry.configDir === other.configDir), other);
  h.host.files.set(path, JSON.stringify({ version: 1, connections: [other] })); await h.view.loadFieldLayout(h.cx);
  assert.deepEqual(h.view.fieldLayout, model.defaultFieldLayout(h.view.model.config));
  h.view.configDir = other.configDir; h.view.model.config.base = other.base;
  await h.view.loadFieldLayout(h.cx, true);
  assert.deepEqual(h.view.fieldLayout.fields, []);
});

test("invalid agent edits keep the last valid layout, block UI writes and recover after repair", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  const path = h.view.fieldFilePath(), validText = h.host.files.get(path), validLayout = h.view.fieldLayout;
  h.view.openFields(h.cx);
  for (const badText of ["{", validText.replace('"header"', '"headre"')]) {
    h.host.files.set(path, badText); await h.view.loadFieldLayout(h.cx);
    assert.equal(h.view.fieldLayout, validLayout);
    assert.match(h.view.fieldFileError, /last valid layout/);
    h.view.applyFields(h.cx); assert.equal(h.host.files.get(path), badText);
  }
  h.host.files.set(path, validText); await h.view.loadFieldLayout(h.cx);
  assert.equal(h.view.fieldFileError, "");
  h.view.applyFields(h.cx); await nextTurn(); assert.equal(h.view.fieldEditor, null);
});

test("a stale UI draft cannot overwrite an agent edit, even before the file watcher runs", async () => {
  for (const watchFirst of [true, false]) {
    const h = harness(); h.view.pump = () => {}; await nativeFields(h);
    h.view.openFields(h.cx); h.view.fieldEditor.labels.get("summary").set_value("Stale UI");
    const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
    file.connections[0].fields.find(field => field.id === "summary").label = "Agent wins";
    const agentText = JSON.stringify(file);
    if (watchFirst) { h.host.files.set(path, agentText); await h.view.loadFieldLayout(h.cx); }
    else h.host.beforeWrite = () => h.host.files.set(path, agentText);
    h.view.applyFields(h.cx); await nextTurn();
    assert.equal(h.host.files.get(path), agentText);
    assert.match(h.view.fieldEditor.error, /changed/);
    assert.equal(h.view.fieldLayout.fields.find(field => field.id === "summary").label, "Agent wins");
  }
});

test("failed migration retains legacy preferences and failed saves retain the UI draft", async () => {
  const h = harness(); h.view.pump = () => {};
  const legacyKey = "field-layout:/fictional/connection-one:" + h.view.model.config.base;
  const legacy = { version: 1, showEmpty: false, fields: [{ id: "summary", label: "Retained", section: "body" }] };
  h.host.storage.set(legacyKey, JSON.stringify(legacy)); h.host.fileWriteThrows = true;
  await nativeFields(h);
  assert.deepEqual(h.view.fieldLayout, legacy); assert.ok(h.host.storage.has(legacyKey));
  assert.match(h.view.fieldFileError, /Could not load/);
  h.host.fileWriteThrows = false; await h.view.loadFieldLayout(h.cx, true);
  const before = h.host.files.get(h.view.fieldFilePath());
  h.view.openFields(h.cx); h.view.fieldEditor.labels.get("summary").set_value("Unsaved");
  h.host.fileWriteThrows = true; h.view.applyFields(h.cx); await nextTurn();
  assert.equal(h.host.files.get(h.view.fieldFilePath()), before);
  assert.equal(h.view.fieldEditor.labels.get("summary").value(), "Unsaved");
  assert.equal(h.view.fieldEditor.busy, false);
  assert.deepEqual(h.view.fieldLayout, legacy);
});

test("a delayed field file read cannot replace a newer edit or a different connection", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  const original = h.host.files.get(h.view.fieldFilePath()), pending = [];
  h.host.readFile = () => new Promise(resolve => pending.push(resolve));
  const first = h.view.loadFieldLayout(h.cx), second = h.view.loadFieldLayout(h.cx);
  const edited = JSON.parse(original); edited.connections[0].fields = [];
  pending[1](JSON.stringify(edited)); await second;
  pending[0](original); await first;
  assert.deepEqual(h.view.fieldLayout.fields, []);
  const third = h.view.loadFieldLayout(h.cx); h.view.epoch++;
  pending[2](original); await third;
  assert.deepEqual(h.view.fieldLayout.fields, []);
});

test("Hide targets the attached layout block and retains reading state", () => {
  const h = harness();
  // A layout block needs a visible sibling: hiding the window's only child
  // would leave no way back to Peek.
  h.host.layout.children.push({ id: "fixture-main", content: { tab: "active" } });
  assert.equal(h.view.panelTarget(), "block");
  assert.equal(h.view.canClosePanel(), true);
  h.view.model.browse();
  h.view.model.filter("catalog");
  h.view.syncDisclosures();
  h.view.commentsOpen = true;
  const state = h.view.model.current;
  const before = structuredClone(state);
  const scroll = h.view.listScroll;
  h.host.focus = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  h.host.panes = [{ pane: "p1", terminal: "t1", tab: "tab1" }];
  h.host.terminals = [{ address: "t1" }];
  h.view.rememberOrigin();
  h.view.actionFocus.hide.focus();
  const button = h.render().get("hide");
  assert.deepEqual(button.properties.accessibility_label, ["Hide Jira Peek"]);
  button.events.on_click({}, h.cx);
  assert.deepEqual(h.host.runs, [
    { name: "pane.focus", args: { pane: "p1" } },
    { name: "layout.hide", args: { id: "fixture-peek" } },
  ]);
  assert.equal(h.view.model.current, state);
  assert.deepEqual(state, before);
  assert.equal(h.view.listScroll, scroll);
  assert.equal(h.view.commentsOpen, true);
  assert.deepEqual(h.host.layout.children[0].size, { px: 360 });
});

test("JP-017: the attached sheet panel hides from More instead of a header ×", () => {
  const h = harness(true);
  Object.assign(h.view, { width: 360, height: 800 });
  h.host.props = { demo: true, bare: true };
  h.host.layout.children.push({ id: "fixture-main", content: { tab: "active" } });
  assert.equal(h.render().has("hide"), false, "host sheet panels have no ×");
  click(h, "more");
  const ids = h.view.headerMenuItems().map(item => item.id);
  assert.deepEqual(ids.slice(-2), ["menu-options", "menu-hide"]);
  const item = h.render().get("menu-hide");
  assert.deepEqual(item.properties.accessibility_label, ["Hide Jira Peek"]);
  assert.equal(item.properties.disabled[0], false);
  h.view.moveHeaderMenu(-1, h.cx);
  h.view.actionFocus["menu-options"].focus();
  h.view.moveHeaderMenu(1, h.cx);
  assert.equal(h.view.actionFocus["menu-hide"].is_focused(), true, "arrows reach Hide");
  item.events.on_click({}, h.cx);
  assert.deepEqual(h.host.runs.at(-1), { name: "layout.hide", args: { id: "fixture-peek" } });
  assert.equal(h.view.headerMenuOpen, false);

  // A Card has the × again, so the menu that listed Hide closes.
  click(h, "more");
  h.render().get("jira-peek").events.on_size_change({ width: 360, height: 280 }, h.cx);
  assert.equal(h.view.presentation, "card");
  assert.equal(h.view.headerMenuOpen, false);
  assert.equal(h.render().has("hide"), true);

  // Without a connection More is off: × stays, but never flashes while loading.
  Object.assign(h.view, { width: 360, height: 800 });
  h.view.model.config = null;
  h.view.loading = true;
  assert.equal(h.render().has("hide"), false);
  h.view.loading = false;
  assert.equal(h.render().has("hide"), true);

  // Outside the sheet × stays and More does not repeat it.
  const standard = harness(true);
  assert.equal(standard.render().has("hide"), true);
  assert.equal(standard.view.headerMenuItems().some(entry => entry.id === "menu-hide"), false);
});

test("closing an overlay leaves an attached Jira Peek panel alone", () => {
  const h = harness();
  h.host.props.overlay = "fixture-overlay";
  assert.equal(h.view.panelTarget(), "overlay");
  h.render().get("hide").events.on_click({}, h.cx);
  assert.deepEqual(h.host.closedOverlays, ["fixture-overlay"]);
  assert.deepEqual(h.host.runs, []);
});

test("JP-017: the sheet toggle and close share the outer column and leave Files alone", () => {
  const h = harness();
  const view = { id: "jira-peek-view", type: "block", content: { mod: "jira-peek", props: { bare: true } } };
  const column = { id: "jira-peek", type: "column", children: [view] };
  const stack = { id: "panel-body", type: "stack", active: "files", children: [
    { id: "files", content: { mod: "files" } }, { id: "changes", content: { mod: "changes" } },
  ] };
  h.host.layout = { id: "sheet", type: "row", children: [
    { id: "main", content: { tab: "active" } }, stack, column,
  ] };
  assert.equal(h.view.attachedPanel().id, column.id);
  assert.equal(h.view.canClosePanel(), true);
  h.view.hide(h.cx);
  assert.deepEqual(h.host.runs, [{ name: "layout.hide", args: { id: column.id } }]);
  column.hidden = true;
  assert.equal(h.view.panelTarget(), "none");
  column.hidden = false;
  stack.active = "changes";
  assert.equal(h.view.panelTarget(), "block");
  column.children.push({ id: "custom", content: { mod: "files" } });
  assert.equal(h.view.attachedPanel().id, view.id, "never hide a custom sibling with the view");
  assert.equal(h.view.canClosePanel(), true);
  h.view.hide(h.cx);
  assert.deepEqual(h.host.runs.at(-1), { name: "layout.hide", args: { id: view.id } });
});

test("JP-017: an inactive stack child or hidden ancestor cannot own a close or browse request", () => {
  const h = harness();
  const peek = { id: "fixture-peek", content: { mod: "jira-peek" } };
  const stack = { id: "panel-body", type: "stack", active: "files", children: [
    { id: "files", content: { mod: "files" } }, peek,
  ] };
  h.host.layout = { id: "panel", type: "column", children: [stack] };
  let browsed = false;
  h.view.browse = () => { browsed = true; };
  h.host.shared.set("jira-peek.browse", { id: peek.id, at: h.view.now() });
  for (const [active, hidden] of [["files", false], [peek.id, true]]) {
    stack.active = active;
    h.host.layout.hidden = hidden;
    assert.equal(h.view.panelTarget(), "none");
    h.view.consumeBrowseRequest(h.cx);
    assert.equal(browsed, false);
    assert.ok(h.host.shared.get("jira-peek.browse"));
  }
  h.host.layout.hidden = false;
  assert.equal(h.view.panelTarget(), "block");
  assert.equal(h.view.canClosePanel(), false);
});

test("block close is off when hiding would empty the window or a stack", () => {
  const root = harness();
  assert.equal(root.view.panelTarget(), "block");
  assert.equal(root.view.canClosePanel(), false);
  assert.equal(root.render().get("hide").properties.disabled[0], true);
  root.view.hide(root.cx);
  assert.deepEqual(root.host.runs, [], "a root-only block keeps its close off");

  const stack = harness();
  stack.host.layout = { id: "root", type: "row", children: [
    { id: "fixture-main", content: { tab: "active" } },
    { id: "fixture-stack", type: "stack", active: "fixture-peek", children: [
      { id: "fixture-peek", content: { mod: "jira-peek" } },
      { id: "fixture-files", content: { mod: "files" } },
    ] },
  ] };
  assert.equal(stack.view.panelTarget(), "block");
  assert.equal(stack.view.canClosePanel(), false, "hiding the active stack child leaves an empty stack");
  stack.view.hide(stack.cx);
  assert.deepEqual(stack.host.runs, []);

  const sibling = harness();
  sibling.host.layout = { id: "root", type: "row", children: [
    { id: "fixture-peek", content: { mod: "jira-peek" } },
    { id: "fixture-main", content: { tab: "active" } },
  ] };
  assert.equal(sibling.view.canClosePanel(), true);
  sibling.view.hide(sibling.cx);
  assert.deepEqual(sibling.host.runs, [{ name: "layout.hide", args: { id: "fixture-peek" } }]);
});

test("a Peek pane closes with pane.close only in a split tab", () => {
  const h = harness();
  h.host.layout = { id: "root", type: "row", children: [{ id: "fixture-main", content: { tab: "active" } }] };
  h.host.terminals = [{ address: "t-main" }];
  h.host.panes = [
    { pane: "p-peek", mod: "jira-peek", tab: "tab-a", terminal: null },
    { pane: "p-main", terminal: "t-main", tab: "tab-a" },
  ];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-peek", terminal: null, shown: null, agent: null, cwd: null };
  assert.equal(h.view.panelTarget(), "pane");
  assert.equal(h.view.canClosePanel(), true);
  const button = h.render().get("hide");
  assert.equal(button.properties.disabled[0], false);
  button.events.on_click({}, h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.close", args: { pane: "p-peek" } }]);

  h.host.panes = [h.host.panes[0]];
  assert.equal(h.view.canClosePanel(), false, "a tab's only pane keeps its close off");
  assert.equal(h.render().get("hide").properties.disabled[0], true);
  h.view.hide(h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.close", args: { pane: "p-peek" } }], "hiding must not close the tab");
});

test("two Peek panes close only the focused copy; otherwise the pane target is ambiguous", () => {
  const h = harness();
  h.host.layout = { id: "root", type: "row", children: [{ id: "fixture-main", content: { tab: "active" } }] };
  h.host.terminals = [{ address: "t-main" }];
  h.host.panes = [
    { pane: "p-peek-a", mod: "jira-peek", tab: "tab-a", terminal: null },
    { pane: "p-peek-b", mod: "jira-peek", tab: "tab-a", terminal: null },
    { pane: "p-main", terminal: "t-main", tab: "tab-a" },
  ];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-main", terminal: "t-main", shown: null, agent: null, cwd: null };
  assert.equal(h.view.panelTarget(), "none");
  assert.equal(h.view.canClosePanel(), false);
  h.host.focus = { ...h.host.focus, pane: "p-peek-b", terminal: null };
  assert.equal(h.view.panelTarget(), "pane");
  assert.equal(h.view.canClosePanel(), true);
  h.view.hide(h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.close", args: { pane: "p-peek-b" } }]);
});

test("a block copy and one Peek pane keep the close target ambiguous", () => {
  const h = harness();
  h.host.layout = { id: "root", type: "row", children: [
    { id: "fixture-peek", content: { mod: "jira-peek" } },
    { id: "fixture-main", content: { tab: "active" } },
  ] };
  h.host.terminals = [{ address: "t-main" }];
  h.host.panes = [
    { pane: "p-peek", mod: "jira-peek", tab: "tab-a", terminal: null },
    { pane: "p-main", terminal: "t-main", tab: "tab-a" },
  ];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-main", terminal: "t-main", shown: null, agent: null, cwd: null };
  assert.equal(h.view.peekPane().pane, "p-peek");
  assert.equal(h.view.attachedPanel().id, "fixture-peek");
  assert.equal(h.view.panelTarget(), "none", "a block copy must not adopt the tab's single pane");
  assert.equal(h.view.canClosePanel(), false);
  assert.equal(h.render().get("hide").properties.disabled[0], true);
  h.view.hide(h.cx);
  assert.deepEqual(h.host.runs, [], "the × must close neither copy");
});

test("a hidden block does not shadow the visible Peek pane", () => {
  const h = harness();
  h.host.layout = { id: "root", type: "row", children: [
    { id: "fixture-peek", content: { mod: "jira-peek" }, hidden: true },
    { id: "fixture-main", content: { tab: "active" } },
  ] };
  h.host.terminals = [{ address: "t-main" }];
  h.host.panes = [
    { pane: "p-peek", mod: "jira-peek", tab: "tab-a", terminal: null },
    { pane: "p-main", terminal: "t-main", tab: "tab-a" },
  ];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-peek", terminal: null, shown: null, agent: null, cwd: null };
  assert.equal(h.view.attachedPanel().id, "fixture-peek");
  assert.equal(h.view.panelTarget(), "pane", "a hidden block is not a close target");
  assert.equal(h.view.canClosePanel(), true);
  assert.equal(h.render().get("hide").properties.disabled[0], false);

  h.host.layout.children[0].hidden = false;
  h.host.focus = { ...h.host.focus, pane: "p-main", terminal: "t-main" };
  assert.equal(h.view.panelTarget(), "none", "a visible block and a pane still leave × off");
  assert.equal(h.view.canClosePanel(), false);
  assert.equal(h.render().get("hide").properties.disabled[0], true);
});

test("leaving a two-pane tab returns to the remembered terminal, else a live one beside Peek", () => {
  const h = harness();
  h.host.layout = { id: "root", type: "row", children: [{ id: "fixture-main", content: { tab: "active" } }] };
  h.host.terminals = [{ address: "t-main" }, { address: "t-side" }];
  h.host.panes = [
    { pane: "p-peek", mod: "jira-peek", tab: "tab-a", terminal: null },
    { pane: "p-main", terminal: "t-main", tab: "tab-a" },
    { pane: "p-side", terminal: "t-side", tab: "tab-a" },
  ];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-side", terminal: "t-side", shown: null, agent: null, cwd: null };
  h.view.origin = { space: "space-a", tab: "tab-a", terminal: "t-side", backingTerminal: "t-side", pane: "p-side" };
  h.view.actionFocus.hide.focus();
  h.view.handleCommand("leave", h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-side" } }]);

  h.host.runs.length = 0;
  h.view.origin = null;
  h.host.focus = { ...h.host.focus, pane: "p-peek", terminal: null };
  h.view.handleCommand("leave", h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-main" } }]);
});

test("Herdr UI font-size changes reach the panel without resetting reading state or applying zoom twice", () => {
  const h = harness();
  h.view.model.browse();
  h.view.model.filter("catalog");
  const selected = h.view.model.current.selected;
  for (const ui_font_size of [12, 13, 18]) {
    h.host.settings = { ui_font_size, font_size: 24, font_family: "Fictional Mono", zoom: 1.5 };
    for (const helpTopic of [null, "peek"]) {
      h.view.helpTopic = helpTopic;
      const root = h.render().get("jira-peek");
      assert.deepEqual(root.properties.text_size, [ui_font_size]);
      const title = h.render().get("jira-issue-summary");
      assert.deepEqual(title.properties.text_size, [ui_font_size + 7]);
      const description = descendants(h.render().get("reader-field-description"))
        .find(node => node.properties.textViewText !== undefined);
      assert.deepEqual(description.properties.text_size, [ui_font_size + 1], "body prose keeps its own step");
      assert.equal(description.properties.line_height[0], 1.6);
      assert.deepEqual(h.render().get("open").properties.font_family, ["Fictional Mono"]);
      assert.ok(descendants(root).slice(1).filter(node => node.properties.text_size).every(node =>
        [ui_font_size + 7, ui_font_size + 1, ui_font_size, Math.max(11, ui_font_size - 2),
          Math.max(11, ui_font_size - 1)].includes(node.properties.text_size[0])), "title, body and metadata follow the UI size; the host applies zoom");
      assert.equal(h.view.model.current.selected, selected);
      assert.equal(h.view.model.current.query, "catalog");
      assert.equal(h.view.model.current.follow, false);
    }
  }
});

test("host zoom preserves short-panel title placement and the tiny-panel scrolling fallback", () => {
  for (const zoom of [0.8, 1, 1.4, 2]) {
    const h = harness(); h.host.settings.zoom = zoom;
    const key = h.view.model.current.selected, issue = h.view.model.details.get(key);
    h.render().get("jira-peek").events.on_size_change({ width: 300 * zoom, height: 400 * zoom }, h.cx);
    let nodes = h.render();
    assert.equal(h.view.width, 300); assert.equal(h.view.height, 400);
    assert.ok(readerText(h).includes(issue.summary));
    assert.equal(childText(nodes.get("jira-reader-title")).includes(issue.summary), false);
    assert.equal(nodes.get("jira-freshness").properties.accessibility_label[0], h.view.freshnessLabel(issue));
    assert.deepEqual(childText(nodes.get("jira-freshness")), [h.view.freshnessLabel(issue)]);
    nodes.get("jira-peek").events.on_size_change({ width: 300 * zoom, height: 320 * zoom }, h.cx);
    nodes = h.render();
    assert.ok(nodes.get("jira-peek-body").properties.overflow_y_scrollbar);
    assert.equal(h.view.model.current.selected, key);
  }
});

test("deferred, failed and empty comments retain the complete issue and a usable disclosure", () => {
  const h = harness(); h.render();
  const issue = h.view.model.details.get("DEMO-1042");
  issue.comments = []; issue.commentsTotal = 0; issue.commentsDeferred = true;
  h.view.commentsOpen = true;
  let text = readerText(h);
  assert.ok(text.includes(readerProse(issue.description))); assert.ok(text.includes("Loading comments…"));
  assert.deepEqual(childText(h.render().get("comments-toggle")), ["Comments", "C"]);
  issue.commentsError = "permission_denied";
  text = readerText(h);
  assert.ok(text.includes(readerProse(issue.description))); assert.ok(text.includes("Jira denied access to comments."));
  assert.ok(h.render().get("comments-retry"));
  issue.commentsError = ""; issue.commentsDeferred = false; issue.commentsLoaded = true;
  assert.ok(readerText(h).includes("No comments."));
  assert.deepEqual(childText(h.render().get("comments-toggle")), ["Comments (0)", "C"]);
});

test("partial comments say only what the header does not", () => {
  const h = harness(); h.render();
  const issue = h.view.model.details.get("DEMO-1042");
  issue.commentsDeferred = false; issue.commentsLoaded = true; h.view.commentsOpen = true;
  issue.commentsTotal = issue.comments.length + 3;
  let text = readerText(h);
  assert.ok(text.includes("More in Jira."));
  assert.equal(text.some(line => /Showing|Open in Jira for the rest/.test(line)), false);
  issue.comments = []; issue.commentsTotal = 4;
  text = readerText(h);
  assert.ok(text.includes("4 comments in Jira."));
  assert.deepEqual(childText(h.render().get("comments-toggle")), ["Comments (4)", "C"], "the header carries the count");
  issue.commentsTotal = 1;
  assert.ok(readerText(h).includes("1 comment in Jira."));
});

test("unavailable Linked Issues keep a plain header and one short note", () => {
  const h = harness(); const { issue } = linkedFixture(h, 0); addLinked(h);
  Object.assign(issue.metadata.find(field => field.id === "issuelinks"),
    { value: "Unavailable", links: { state: "unavailable", records: [], malformed: true, truncated: false } });
  // An unavailable state with no records is hidden unless Show empty is on; malformed keeps it visible.
  h.view.linkedOpen = true;
  const nodes = h.render();
  assert.deepEqual(childText(nodes.get("linked-toggle")), ["Linked Issues", "L"], "no (unavailable) count");
  const text = childText(nodes.get("reader-field-issuelinks"));
  assert.ok(text.includes("Unavailable")); assert.ok(text.includes("Some links hidden."));
  assert.equal(text.some(line => /data unavailable|could not be shown/.test(line)), false);
  assert.equal(model.linkedIssueText({ state: "unavailable", records: [], malformed: true, truncated: false }),
    "Unavailable\n\nSome links hidden.", "the Markdown copy reads as a label and a short state");
});

test("rate-limit retry hint rounds up to whole minutes and never prints a timestamp", () => {
  const h = harness();
  h.view.now = () => 1_000_000;
  for (const [after, expected] of [[1_000_001, "Retry in 1 min."], [1_060_000, "Retry in 1 min."], [1_060_001, "Retry in 2 min."],
    [1_000_000 + 5 * 60000, "Retry in 5 min."], [1_000_000, "Retry shortly."], [900_000, "Retry shortly."],
    [0, "Retry shortly."], [undefined, "Retry shortly."], [Number.NaN, "Retry shortly."]]) {
    h.view.discoveryRetryAfter = after;
    assert.equal(h.view.retryHint(), expected, String(after));
  }
  h.view.switchWorkspace("text", h.cx);
  h.view.discoveryRetryAfter = 1_000_000 + 90_000; h.view.model.status = "rate_limited";
  const detail = childText(h.render().get("issue-list")).join(" ");
  assert.ok(detail.includes("Retry in 2 min."));
  assert.equal(/\d{4}-\d{2}-\d{2}T/.test(detail), false, "no ISO timestamp");
});

test("a failed Search says it once in the empty body and keeps the footer for stale results", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("text", h.cx);
  const m = h.view.model;
  m.status = "request_failed";
  let nodes = h.render();
  assert.equal(childText(nodes.get("issue-list")).filter(line => line === "Search failed").length, 1);
  assert.deepEqual(childText(nodes.get("discovery-status")), [" "], "the empty footer keeps its line without repeating the title");
  assert.ok(nodes.get("discovery-status").properties.tooltip[0].includes("Search failed"), "the tooltip still names the failure");
  m.current.keys = ["DEMO-701"]; m.metadata.set("DEMO-701", { key: "DEMO-701", summary: "Fictional orchard" });
  assert.ok(childText(h.render().get("discovery-status")).join("").includes("Search failed"), "a retained list keeps the failure in the footer");
  m.status = "ready"; m.nextPageToken = "more"; h.view.handle.focus();
  assert.deepEqual(childText(h.render().get("discovery-status")), ["Partial"], "partial results keep their footer note");
  m.nextPageToken = "";
  assert.deepEqual(childText(h.render().get("discovery-status")), [" "], "a complete list repeats no count");
});

test("Setup, Options and row placeholders drop copy that repeats a visible label", () => {
  const h = harness(); h.view.demo = false; h.view.model.reset(); h.view.openSetup(h.cx); h.view.setup.loading = false;
  const form = childText(h.render().get("jira-setup-form"));
  assert.ok(form.includes("Your token is saved in a private local file."), "token safety text stays");
  assert.equal(form.some(line => /Scoped tokens require|account read permission/.test(line)), false);
  const before = h.render().get("setup-group-access").childNodes.length;
  h.view.setup.scoped = true;
  assert.equal(h.render().get("setup-group-access").childNodes.length, before + 2, "the Cloud ID field and its hint appear with a scoped token");
  const o = harness(); openOptions(o);
  const options = childText(o.render().get("jira-peek-options"));
  assert.ok(options.includes("Copy as Markdown"));
  assert.equal(options.some(line => /Copy issue as Markdown/.test(line)), false);
  assert.equal(o.view.model.rowPlaceholder("DEMO-1"), "Select to load");
  o.view.model.denied.add("DEMO-1");
  assert.equal(o.view.model.rowPlaceholder("DEMO-1"), "No access");
});

test("Setup groups the connection form and explains destinations inline without blocking Test & save", () => {
  const h = harness();
  h.view.demo = false; h.view.model.reset(); h.view.openSetup(h.cx);
  const form = h.view.setup;
  form.loading = false; form.busy = false; form.revision = "fictional-revision";
  form.base.set_value("http://fictional-site"); form.email.set_value("not-an-email");
  form.projects.set_value("abc"); form.scoped = true;
  let nodes = h.render();
  for (const id of ["setup-group-connection", "setup-group-access", "setup-group-projects"]) assert.ok(nodes.has(id), id);
  for (const key of ["base", "email", "projects"]) {
    const hint = nodes.get(`setup-hint-${key}`);
    assert.ok(hint, `${key} shows inline guidance`);
    assert.notDeepEqual(hint.properties.text_color, [h.host.theme.muted], `${key} marks an invalid destination`);
  }
  assert.deepEqual(nodes.get("setup-hint-cloudId").properties.text_color, [h.host.theme.muted], "an empty Cloud ID keeps quiet guidance");
  assert.match(childText(nodes.get("setup-hint-base")).join(""), /site root/);
  assert.match(childText(nodes.get("setup-hint-email")).join(""), /email address/);
  assert.match(childText(nodes.get("setup-hint-projects")).join(""), /uppercase/i);
  assert.equal(nodes.get("setup-save").properties.disabled[0], false, "guidance never replaces the account check");
  form.base.set_value("https://fictional-site.atlassian.net"); form.email.set_value("person@example.test");
  form.projects.set_value("ABC, DEF"); form.cloudId.set_value("cloud-id-1");
  nodes = h.render();
  for (const key of ["base", "projects"]) assert.deepEqual(nodes.get(`setup-hint-${key}`).properties.text_color, [h.host.theme.muted], key);
  assert.equal(nodes.has("setup-hint-email"), false, "a plausible email needs no hint");
  assert.equal(nodes.has("setup-hint-cloudId"), false, "a usable Cloud ID needs no hint");
  assert.ok(childText(nodes.get("jira-setup-form")).includes("Your token is saved in a private local file."));
});

test("a Paused reader asks for one action and an empty field editor adds no intro", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.model.current.selected = null; h.view.model.current.follow = false;
  const text = childText(h.render().get("jira-peek"));
  assert.ok(text.includes("Paused") && text.includes("Select an issue or press F."));
  assert.equal(text.some(line => /stay unread|Select an issue to read/.test(line)), false);
  h.view.openFields(h.cx);
  const editor = childText(h.render().get("jira-field-editor"));
  assert.equal(editor.some(line => /Arrange this connection|stays visible/.test(line)), false);
});

test("unsupported content and deferred retry are explained without hiding the description", () => {
  const h = harness(); const issue = h.view.model.details.get("DEMO-1042");
  issue.unsupportedContent = true;
  assert.ok(readerText(h).includes(readerProse(issue.description)));
  assert.ok(readerText(h).includes("Partly shown."));
  h.view.model.details.delete("DEMO-1042"); h.view.model.retryAfter = h.view.now() + 30000;
  assert.deepEqual(childText(h.render().get("jira-freshness")), ["Waiting to retry…"]);
  h.view.model.failures.add("DEMO-1042"); h.view.model.denied.add("DEMO-1042");
  assert.ok(childText(h.render().get("jira-peek")).includes("Jira denied this request. Check issue access and token permissions."));
  h.view.demo = false;
  let opened = false;
  h.view.openIssue = () => { opened = true; };
  click(h, "retry-refresh");
  assert.equal(opened, true, "permission recovery opens the issue rather than retrying a denied request");
});

test("session titles stay out of the reader and Options; source identity is available in tooltips", () => {
  for (const kind of ["ordinary", "pinned", "manual", "missing"]) {
    const h = harness(); h.view.demo = false;
    const title = "Fictional terminal with a long descriptive title";
    h.host.panes = [{ pane: "p-example", terminal: "t-example", title }];
    h.host.terminals = [{ address: "t-example", title }];
    h.view.model.useSource(kind === "manual" ? "manual" : kind === "missing" ? null : "t-example");
    h.view.model.pinned = kind !== "ordinary";
    const defaultRender = h.render();
    assert.equal(defaultRender.get("jira-source-row"), undefined);
    assert.equal(childText(defaultRender.get("jira-peek")).includes(title), false, "session title must not appear in the default view");
    const indicator = defaultRender.get("jira-pinned-source");
    assert.equal(!!indicator, kind === "pinned", "only a pinned terminal gets the compact toolbar indicator");
    if (indicator) {
      assert.deepEqual(childText(indicator), ["Keeping this terminal"]);
      assert.ok(Object.hasOwn(indicator.properties, "flex_none"), "pinned indicator must not shrink");
      assert.match(indicator.properties.tooltip?.[0] || "", /Source: Fictional terminal/);
    }
    h.view.moreOpen = true;
    const optionsRender = h.render();
    const texts = childText(optionsRender.get("jira-peek-surface"));
    assert.equal(optionsRender.has("jira-source-row"), false, "Options must not render a session-title row");
    assert.equal(texts.includes(title), false, "Options must not repeat the session title");
    assert.doesNotMatch(texts.join(" "), /(?:Pinned )?terminal:/i);
    assert.equal(texts.includes("Keeping this terminal"), false, "Options must not duplicate the reader marker");
    assert.deepEqual(childText(optionsRender.get("pin")), ["Keep this terminal", kind !== "ordinary" ? "On" : "Off"]);
    const source = kind === "manual" ? "Manual Jira lookup" : kind === "missing" ? "No terminal selected" : title;
    const pin = optionsRender.get("pin");
    assert.equal(pin.properties.tooltip, undefined, "the Toggle itself carries no tooltip; hosts do not forward it");
    const owner = descendants(optionsRender.get("jira-peek")).find(node => node.childNodes?.includes(pin));
    assert.ok(owner.properties.tooltip?.[0]?.includes(source), "Keep this terminal help on the wrapper retains optional source identity");
  }
});

test("search placeholder and accessible help explain filtering and direct Jira lookup", () => {
  const h = harness(); h.view.handleCommand("search", h.cx);
  assert.equal(h.view.input.options.placeholder, "loaded issues");
  assert.deepEqual(childText(h.render().get("jira-search-mode")), ["Filter"],
    "the local mode word stays visible beside the field");
  const nodes = descendants(h.render().get("search"));
  for (const property of ["accessibility_label", "tooltip"]) {
    const value = nodes.map(n => n.properties[property]?.[0]).find(Boolean);
    assert.ok(value, property);
    assert.match(value, /filter/i, property);
    assert.match(value, /(?:detected|discovered|loaded)/i, property);
    assert.match(value, /(?:Jira|issue).*(?:key|URL)/i, property);
    assert.match(value, /(?:URL|link)/i, property);
  }
  assert.match(nodes.map(n => n.properties.tooltip?.[0]).find(Boolean), /locally/i,
    "the local field says the filter is local");
  h.view.input.edit("catalog");
  assert.ok(childText(h.render().get("search")).includes("Filter"),
    "typing never hides the local mode word");

  // Search uses the same position but names its remote intent: Enter submits
  // a Jira query instead of filtering the loaded list.
  h.view.switchWorkspace("text", h.cx);
  assert.equal(h.view.discoveryInput.options.placeholder, "Jira by words or key");
  let remote = descendants(h.render().get("search"));
  assert.deepEqual(childText(h.render().get("jira-search-mode")), ["Search"]);
  const tooltip = remote.map(n => n.properties.tooltip?.[0]).find(Boolean);
  assert.match(tooltip, /Search Jira/i);
  assert.match(tooltip, /Enter submits/i);
  assert.equal(remote.some(node => node.properties.inputState), true);
  h.view.discoveryInput.edit("orchard");
  remote = childText(h.render().get("search"));
  assert.ok(remote.includes("Search"), "typing never hides the remote mode word");
});

test("the idle filter shows a search icon and a boxed slash keycap", () => {
  const h = harness(); h.view.issuesExpanded = true;
  let nodes = h.render();
  assert.ok(nodes.has("jira-filter-icon"), "the field leads with a search glyph");
  assert.ok(descendants(nodes.get("jira-filter-icon")).length >= 1);
  const keycap = nodes.get("jira-filter-keycap");
  assert.ok(keycap, "an idle empty field advertises the / key");
  assert.deepEqual(childText(keycap), ["/"]);
  assert.deepEqual(keycap.properties.mr, [6], "the keycap clears the field's right border");
  assert.equal(nodes.get("search").properties.mr, undefined, "only the keycap carries the inset");
  assert.ok(descendants(keycap).some(node => node.properties.border_1), "the slash is a boxed keycap");
  assert.deepEqual(descendants(keycap).find(node => node.properties.border_1).properties.font_family, [h.view.monoFont]);

  h.view.input.focus(); nodes = h.render();
  assert.equal(nodes.has("jira-filter-keycap"), false, "focus hides the keycap");
  h.view.input.edit("catalog"); nodes = h.render();
  assert.equal(nodes.has("jira-filter-keycap"), false, "a non-empty field keeps its keycap hidden");
  assert.ok(nodes.has("clear-filter"), "the clear action stays available");
  h.view.input.blur(); nodes = h.render();
  assert.equal(nodes.has("jira-filter-keycap"), false, "blur does not reintroduce the keycap over text");
  h.view.input.set_value(""); h.view.input.blur(); nodes = h.render();
  assert.ok(nodes.has("jira-filter-keycap"), "an idle empty field shows the keycap again");
});

test("empty guidance distinguishes automatic scanning, manual scanning and no terminal", () => {
  for (const kind of ["automatic", "manual", "missing"]) {
    const h = harness(); h.view.demo = false;
    const config = { ...h.view.model.config, interval: kind === "automatic" ? 5 : 0 };
    h.view.model.reset(config); h.view.model.pinned = true;
    if (kind !== "missing") h.view.model.useSource("t-empty");
    const text = childText(h.render().get("jira-peek"));
    assert.ok(text.includes(kind === "missing" ? "No terminal selected" : "No Jira issues detected"), kind);
    const helper = kind === "automatic" ? "Keys from this terminal appear here."
      : kind === "manual" ? "Enter a key or scan the screen."
      : "Focus a terminal or enter a key.";
    assert.ok(text.includes(helper), kind);
  }
});

test("Details reveals metadata while the reader keeps freshness, pauses Follow, and survives a same-issue refresh", () => {
  const h = harness();
  const issue = h.view.model.details.get("DEMO-1042");
  const fetchedAt = Date.parse("2026-10-30T08:45:00Z");
  issue.fetchedAt = fetchedAt;
  issue.metadata = [{ id: "assignee", label: "Assignee", value: "Mira Fiction" }, { id: "priority", label: "Priority", value: "Urgent" }];
  const freshness = `Fetched ${model.displayDate(new Date(fetchedAt).toISOString())} · 08:45 UTC`;
  assert.equal(h.view.model.current.follow, true);
  assert.ok(readerText(h).includes(freshness), "Stack reads the freshness stamp after the title");
  for (const value of issue.metadata.flatMap(field => [field.label, field.value])) {
    assert.equal(readerText(h).includes(value), false, value);
  }
  h.render().get("details-toggle").events.on_click({}, h.cx);
  assert.equal(h.view.model.current.follow, false);
  for (const value of [freshness, ...issue.metadata.flatMap(field => [field.label, field.value])]) {
    assert.ok(readerText(h).includes(value), value);
  }
  h.view.fieldLayout.fields.push({ id: "customfield_10016", label: "Team", section: "details" });
  h.view.model.accept({ ...issue, metadata: [...issue.metadata, { id: "customfield_10016", label: "Team", value: "Orchid" }] });
  assert.ok(readerText(h).includes("Orchid"));
  assert.ok(readerText(h).includes(freshness));
  h.render().get("details-toggle").events.on_click({}, h.cx);
  assert.equal(readerText(h).includes("Orchid"), false);
});

test("Details remains available without metadata and resets for a different issue or source", () => {
  const h = harness();
  const issue = h.view.model.details.get("DEMO-1042");
  issue.metadata = [];
  issue.fetchedAt = Date.parse("2026-10-30T08:45:00Z");
  const freshness = h.view.freshnessLabel(issue);
  h.render().get("details-toggle").events.on_click({}, h.cx);
  assert.ok(readerText(h).includes(freshness));
  h.view.select("DEMO-1038", h.cx);
  assert.equal(readerText(h).includes("Alex Example"), false);
  h.view.select("DEMO-1042", h.cx);
  assert.ok(readerText(h).includes(freshness), "the reader stamp stays outside Details");
  assert.equal(readerText(h).filter(text => text === "Alex Example").length, 0);
  h.render().get("details-toggle").events.on_click({}, h.cx);
  assert.ok(readerText(h).includes(freshness));
  h.view.model.useSource("t-fictional-other");
  h.view.model.merge(["DEMO-1042"]);
  assert.equal(readerText(h).includes(freshness), false);
});

test("the entire multiline description is visible immediately and stays complete on refresh and source switch", () => {
  const h = harness();
  const originalSource = h.view.model.source;
  const issue = h.view.model.details.get("DEMO-1042");
  const description = `Fictional requirements:\n${"Context about the fictional catalog. ".repeat(20)}\nAcceptance criteria:\n- Preserve filters.\n- Final criterion: restore the selected issue.`;
  issue.description = description; issue.truncated = true;
  let text = readerText(h);
  assert.ok(text.includes(description));
  assert.ok(text.includes("Shortened."));
  assert.ok(text.indexOf("DEMO-1042") < text.indexOf(description));
  assert.ok(text.indexOf(issue.summary) < text.indexOf(description));
  if (issue.status) assert.ok(text.indexOf(issue.status) < text.indexOf(description));
  assert.equal(h.render().has("description-more"), false);
  assert.equal(text.includes("Show more"), false);
  h.view.model.accept({ ...issue, description: `${description}\nRefreshed context.` });
  assert.ok(readerText(h).includes(`${description}\nRefreshed context.`));
  h.view.model.useSource("t-fictional-other"); h.view.model.follow(); h.view.model.merge(["DEMO-1042"]);
  assert.ok(readerText(h).includes(`${description}\nRefreshed context.`));
  h.view.model.useSource(originalSource);
  assert.ok(readerText(h).includes(`${description}\nRefreshed context.`));
});

test("default glance overrides the old expanded-list preference; browsing pauses and arrows keep the list", () => {
  const { view, cx, render, key } = harness();
  assert.equal(render().has("search"), false);
  view.toggleIssues(cx);
  assert.equal(view.model.current.follow, false);
  const list = render().get("issue-list");
  view.handle.focus();
  list.events.on_key_down(key("ArrowDown"), cx);
  assert.equal((!view.issuesExpanded), false);
  assert.equal(view.model.current.selected, "DEMO-1038");
  render().get("issue-list").events.on_key_down(key("Enter"), cx);
  assert.equal(render().has("search"), false);
  assert.equal(view.model.current.follow, false);
});

test("opening Issues focuses the retained filter without silently replacing an excluded selection", () => {
  const h = harness(), selected = h.view.model.current.selected;
  h.view.model.filter("catalog"); h.view.syncInput();
  toggle(h, "reader-focus", true);
  assert.equal(h.view.input.is_focused(), true);
  assert.deepEqual(h.view.input.selection, { start: 0, end: 7 });
  click(h, "clear-filter");
  assert.equal(h.view.input.value(), ""); assert.equal(h.view.model.current.query, "");
  assert.equal(h.view.input.is_focused(), true); assert.equal((!h.view.issuesExpanded), false);
  assert.equal(h.view.model.current.selected, selected); assert.equal(h.view.model.current.follow, false);
  assert.equal(h.render().has("clear-filter"), false);
});

test("Clear restores every result without relying on native programmatic input events", () => {
  for (const query of ["empty-results", "no fictional match"]) {
    const h = harness(), selected = h.view.model.current.selected;
    const all = h.view.model.rows();
    h.view.search(h.cx); h.view.input.edit(query);
    assert.ok(h.view.model.rows().length < all.length);
    const preview = h.view.model.current.selected;
    h.view.filterPreview = { query, key: selected };
    h.view.lookupError = "Earlier lookup error";
    click(h, "clear-filter");
    assert.equal(h.view.input.value(), ""); assert.equal(h.view.model.current.query, "");
    assert.deepEqual(h.view.model.rows(), all);
    assert.equal(h.view.filterPreview, null); assert.equal(h.view.lookupError, "");
    assert.equal(h.view.model.current.selected, preview); assert.equal(h.view.model.current.follow, false);
    assert.equal(h.view.input.is_focused(), true); assert.equal((!h.view.issuesExpanded), false);
    assert.equal(h.render().has("jira-select-result"), false);
  }
});

test("excluded selections cannot be copied, opened or manually refreshed through any action path", () => {
  for (const query of ["no fictional match", "https://foreign.example.test/browse/DEMO-1042"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    const original = h.view.model.current.selected;
    h.view.search(h.cx); h.view.input.edit(query);
    const nodes = h.render();
    assert.ok(nodes.has("jira-select-result"));
    assert.ok(Object.hasOwn(nodes.get("jira-issue-preview").properties, "invisible"));
    for (const id of ["quick-copy-key", "quick-copy-link", "open", "quick-refresh"]) {
      assert.equal(nodes.get(id).properties.disabled[0], true, id);
      nodes.get(id).events.on_click({}, h.cx);
    }
    const revision = h.view.revision;
    for (const command of ["copy-key", "copy-link", "copy-issue", "open", "refresh"]) h.view.handleCommand(command, h.cx);
    h.view.handle.focus(); h.dispatch("y"); h.dispatch("y", { shift: true });
    assert.deepEqual(h.host.clipboard, []); assert.deepEqual(h.host.urls, []);
    assert.equal(h.view.revision, revision);
    assert.equal(h.view.optionAvailability()["copy-issue"], false);
    if (h.view.model.rows().length) {
      clickResult(h, "DEMO-1038");
      click(h, "quick-copy-key"); click(h, "quick-copy-link"); click(h, "open");
      assert.deepEqual(h.host.clipboard, ["DEMO-1038", "https://jira.example.test/browse/DEMO-1038"]);
      assert.deepEqual(h.host.urls, ["https://jira.example.test/browse/DEMO-1038"]);
    } else {
      click(h, "clear-filter");
      click(h, "quick-copy-key");
      assert.deepEqual(h.host.clipboard, [original]);
      assert.equal(h.render().has("jira-select-result"), false);
      assert.equal(childText(h.render().get("jira-peek")).includes("No matches"), false);
    }
  }
});

test("new arrivals open one unread issue despite a later known key and preserve Paused and the filter", () => {
  const h = harness(), known = h.view.model.current.selected;
  h.view.search(h.cx); h.view.input.edit("catalog");
  h.view.model.merge(["DEMO-2010"]); h.view.model.merge(["DEMO-2011"]);
  h.view.model.merge([known]);
  assert.equal(h.view.model.current.unseen.size, 2);
  click(h, "unseen");
  assert.equal(h.view.model.current.selected, "DEMO-2011");
  assert.deepEqual([...h.view.model.current.unseen], ["DEMO-2010"]);
  assert.equal(h.view.model.current.follow, false); assert.equal(h.view.input.value(), "catalog");
  assert.equal((!h.view.issuesExpanded), true); assert.equal(h.view.readerHandle.is_focused(), true);
  toggle(h, "reader-focus", true);
  assert.equal(h.view.model.current.query, "catalog"); assert.equal(h.view.input.value(), "catalog");
  click(h, "unseen");
  assert.equal(h.view.model.current.selected, "DEMO-2010");
  assert.equal(h.view.model.current.unseen.size, 0); assert.equal(h.view.model.current.follow, false);
});

test("unread activity stays beside Issues and preserves the current reader and actions", () => {
  const h = harness(), selected = h.view.model.current.selected;
  h.view.issuesExpanded = false; h.view.model.browse();
  const passage = readerText(h);
  for (const keys of [["DEMO-2010"], ["DEMO-2011", "DEMO-2012"]]) {
    h.view.model.merge(keys);
    const nodes = h.render();
    assert.ok(descendants(nodes.get("jira-navigation")).includes(nodes.get("unseen")));
    assert.equal(h.view.model.current.selected, selected);
    assert.deepEqual(readerText(h), passage);
    click(h, "quick-copy-link");
    assert.equal(h.host.clipboard.at(-1), `https://jira.example.test/browse/${selected}`);
  }
  while (h.view.model.current.unseen.size) click(h, "unseen");
  assert.equal(h.render().has("unseen"), false);
  assert.equal(h.view.model.current.follow, false);
});

test("full-width filtering preserves unread activity and survives reading an unrelated issue", () => {
  const h = harness(), m = h.view.model;
  const template = m.details.get(m.current.selected);
  m.reset(m.config); m.useSource("fictional-count-review"); m.follow();
  const matches = ["DEMO-201", "DEMO-202", "DEMO-203", "DEMO-204"];
  const others = Array.from({ length: 8 }, (_, i) => `DEMO-${211 + i}`);
  m.merge([...matches, ...others]);
  for (const key of m.current.keys) m.accept({ ...template, key, summary: matches.includes(key) ? "Navigation review" : "Export review", values: [] });
  h.view.search(h.cx); h.view.input.edit("navigation");
  m.merge(["DEMO-219"]); m.accept({ ...template, key: "DEMO-219", summary: "Export review", values: [] });
  let nodes = h.render();
  assert.deepEqual(m.rows(), matches);
  assert.equal(nodes.has("jira-filter-count"), false);
  assert.ok(descendants(nodes.get("jira-filter-bar")).includes(nodes.get("search")));
  assert.ok(nodes.get("search").properties.flex_1);
  assert.deepEqual(childText(nodes.get("unseen")), ["+1 new"]);
  click(h, "unseen");
  assert.equal(m.current.selected, "DEMO-219");
  assert.equal(m.current.unseen.size, 0);
  toggle(h, "reader-focus", true);
  nodes = h.render();
  assert.equal(h.view.input.value(), "navigation");
  assert.deepEqual(m.rows(), matches);
  assert.equal(nodes.has("jira-filter-count"), false);
  h.view.input.edit("no matching fictional issue");
  assert.equal(h.render().has("jira-filter-count"), false);
});

test("navigation has a current accessible name without a stale hover instruction across ten toggles", () => {
  const h = harness();
  for (let i = 0; i < 10; i++) {
    const nodes = h.render(), navigation = nodes.get("reader-focus");
    assert.equal(navigation.properties.accessibility_label[0], `Issues (${h.view.model.current.keys.length}), ${h.view.issuesExpanded ? "expanded. Collapse issue list" : "collapsed. Expand issue list"}`);
    const wrapper = nodes.get("jira-navigation").childNodes[0];
    assert.ok(descendants(wrapper).includes(navigation));
    assert.ok(descendants(wrapper).every(node => !node.properties.tooltip), "neither the toggle nor its wrapper owns a tooltip");
    assert.ok(nodes.get("follow").properties.tooltip, "other controls keep their useful help");
    toggle(h, "reader-focus", (!h.view.issuesExpanded));
  }
});

test("last successful fetch is visible beside Refresh and survives failed refreshes", () => {
  const h = harness(), key = h.view.model.current.selected;
  const issue = h.view.model.details.get(key);
  issue.fetchedAt = Date.parse("2026-11-02T06:40:00Z");
  assert.deepEqual(childText(h.render().get("jira-freshness")), [h.view.freshnessLabel(issue)]);
  const reader = h.render().get(`reader-${h.view.epoch}-${h.view.model.source}-${key}`);
  assert.ok(descendants(reader).some(node => childText(node).includes(h.view.freshnessLabel(issue))));
  h.view.model.failures.add(key);
  assert.deepEqual(childText(h.render().get("jira-freshness")), [h.view.freshnessLabel(issue)]);
  h.view.model.accept({ ...issue, fetchedAt: Date.parse("2026-11-02T06:43:00Z") });
  assert.ok(childText(h.render().get("jira-freshness"))[0].includes("06:43 UTC"));
});

test("all issue progress appears once immediately before Refresh, retaining fetch time and failure recovery", () => {
  for (const phase of ["loading", "refresh", "refresh-queued", "queued", "debounced", "cooldown"]) {
    const h = harness(), key = h.view.model.current.selected;
    h.view.demo = false; h.view.model.pinned = true;
    const issue = h.view.model.details.get(key);
    const freshness = h.view.freshnessLabel(issue);
    if (!["refresh", "refresh-queued"].includes(phase)) h.view.model.details.delete(key);
    if (["loading", "refresh"].includes(phase)) h.view.request = { phase: "issue", key };
    if (phase === "refresh-queued") h.view.forceKey = key;
    if (phase === "queued") h.view.request = { phase: "metadata" };
    if (phase === "debounced") h.view.previewWait = { state: h.view.model.current, key };
    if (phase === "cooldown") h.view.model.retryAfter = Date.now() + 60000;
    const expected = { loading: "Loading issue…", refresh: "Refreshing…", "refresh-queued": "Queued…",
      queued: "Queued…", debounced: "Loading issue…", cooldown: "Waiting to retry…" }[phase];
    for (const width of [300, 420]) for (const font of [13, 20]) {
      h.view.width = width; h.host.settings.ui_font_size = font;
      if (h.view.presentation !== "stack") continue;
      const nodes = h.render(), row = nodes.get("jira-freshness-row"), label = nodes.get("jira-freshness");
      assert.deepEqual(childText(label), [expected]);
      assert.equal(row.properties.min_h[0], h.view.freshnessHeight(), "progress keeps the settled row floor");
      assert.equal(childText(nodes.get("jira-peek")).filter(text => text === expected).length, 1);
      assert.equal(row.childNodes.indexOf(nodes.get("quick-refresh")), row.childNodes.indexOf(label) + 1);
      assert.equal(nodes.has("jira-issue-status"), false);
      if (phase.startsWith("refresh")) assert.ok(label.properties.tooltip[0].includes(freshness));
    }
    h.view.request = null; h.view.forceKey = null; h.view.previewWait = null; h.view.model.retryAfter = 0;
    h.view.model.details.set(key, issue); h.view.model.failures.add(key);
    const failed = h.render();
    assert.deepEqual(childText(failed.get("jira-freshness")), [freshness]);
    assert.equal(failed.get("jira-freshness-row").properties.min_h[0], h.view.freshnessHeight(), "completion keeps the same row floor");
    assert.ok(failed.has("retry-refresh"));
  }
});

test("pointer preview keeps the issue list and its viewport stable across repeated selections", () => {
  const h = harness(); h.view.toggleIssues(h.cx);
  const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
  for (const key of ["DEMO-1038", "DEMO-1026", "DEMO-1042"]) {
    clickResult(h, key);
    assert.equal(h.view.model.current.selected, key); assert.equal((!h.view.issuesExpanded), false);
    assert.equal(h.view.handle.is_focused(), true); assert.ok(h.render().has("issue-list"));
  }
  assert.deepEqual(scrolls, [], "clicked rows must not jump away from the pointer");
  h.render().get("issue-list").events.on_key_down(h.key("Enter"), h.cx);
  assert.equal((!h.view.issuesExpanded), true); assert.equal(h.view.readerHandle.is_focused(), true);
  assert.deepEqual(scrolls, [], "reading the current preview preserves the list viewport for reopening");
});

test("the selected issue exposes one-click copy, refresh and Jira actions beside its identity", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  const key = h.view.model.current.selected; let refreshed = 0;
  h.view.refresh = () => refreshed++;
  const nodes = h.render(), reader = nodes.get(`reader-${h.view.epoch}-${h.view.model.source}-${key}`);
  assert.ok(descendants(reader).includes(nodes.get("quick-refresh")), "Stack keeps Refresh beside the freshness stamp");
  for (const id of ["quick-copy-key", "quick-copy-link", "quick-refresh", "open"]) {
    assert.ok(descendants(nodes.get(id === "quick-refresh" ? "jira-freshness-row" : "jira-reader-title")).includes(nodes.get(id)), id);
    assert.ok(nodes.get(id).properties.min_h[0] >= (id === "quick-refresh" ? 24 : 32), id);
  }
  click(h, "quick-copy-key"); assert.equal(h.host.clipboard.at(-1), key);
  click(h, "quick-copy-link"); assert.equal(h.host.clipboard.at(-1), `https://jira.example.test/browse/${key}`);
  click(h, "quick-refresh"); assert.equal(refreshed, 1);
  click(h, "open"); assert.equal(h.host.urls.at(-1), `https://jira.example.test/browse/${key}`);
  assert.equal(h.view.moreOpen, false); assert.equal(h.view.model.current.selected, key);
});

test("a slow issue immediately shows its known title without borrowing another issue's description", () => {
  const h = harness(); const key = h.view.model.current.selected;
  const summary = h.view.model.metadata.get(key).summary;
  h.view.model.details.delete(key); h.view.request = { phase: "issue", key };
  const nodes = h.render();
  assert.deepEqual(childText(nodes.get("jira-issue-summary")), [summary]);
  assert.equal(descendants(nodes.get("jira-reader-title")).includes(nodes.get("jira-issue-summary")), false);
  assert.equal(readerText(h).includes(summary), true);
  assert.equal(nodes.get("quick-refresh").properties.disabled[0], true);
  assert.deepEqual(childText(nodes.get("jira-freshness")), ["Loading issue…"]);
  assert.equal(readerText(h).join("\n").includes("Returning from a product should restore filters and position."), false);
});

test("known loading titles keep their final slot, respect layouts and leave link copying available", () => {
  for (const height of [405, 735]) for (const summary of ["Catalog exports", "Keep catalog filters when returning from a saved item"]) {
    const h = harness(), key = h.view.model.current.selected;
    h.view.height = height; h.view.demo = false;
    const issue = h.view.model.details.get(key);
    issue.summary = summary; h.view.model.metadata.get(key).summary = summary;
    h.view.model.details.delete(key); h.view.request = { phase: "issue", key };
    const before = h.render();
    const beforeFreshness = childText(before.get("jira-freshness"));
    const heading = childText(before.get("jira-reader-title")).filter(text => text && !beforeFreshness.includes(text));
    assert.equal(before.get("quick-copy-link").properties.disabled[0], false);
    click(h, "quick-copy-link");
    assert.equal(h.host.clipboard.at(-1), `https://jira.example.test/browse/${key}`);
    h.view.model.details.set(key, issue); h.view.request = null;
    const after = h.render();
    // The reserved timestamp fills in after loading without moving actions.
    const freshness = childText(after.get("jira-freshness"));
    assert.deepEqual(childText(after.get("jira-reader-title")).filter(text => !freshness.includes(text)), heading);
    assert.equal(after.get("jira-freshness").properties.accessibility_label[0], h.view.freshnessLabel(issue));
    assert.equal(readerText(h).includes(summary), true);
    h.view.model.details.delete(key);
    h.view.fieldLayout = model.defaultFieldLayout(h.view.model.config);
    h.view.fieldLayout.fields.find(field => field.id === "summary").section = "hidden";
    assert.equal(childText(h.render().get("jira-peek")).includes(summary), false);
  }
});

test("unknown headings leave actions usable because their title cannot change the fixed action area", () => {
  const h = harness(), key = h.view.model.current.selected;
  h.view.demo = false; h.view.model.details.delete(key); h.view.model.metadata.delete(key);
  for (const showEmpty of [false, true]) {
    h.view.fieldLayout = { ...model.defaultFieldLayout(h.view.model.config), showEmpty };
    assert.equal(h.render().get("quick-copy-link").properties.disabled[0], false);
    h.render().get("quick-copy-link").events.on_click({}, h.cx);
    assert.equal(h.host.clipboard.at(-1), `https://jira.example.test/browse/${key}`);
  }
  h.view.height = 405;
  assert.equal(h.render().get("quick-copy-link").properties.disabled[0], false, "a scrolling title cannot move the actions");
});

test("readable fields and titles have no hover tooltip; clipped header values and actions retain help", () => {
  const h = harness(); h.view.syncDisclosures(); h.view.detailsOpen = true;
  const nodes = h.render();
  for (const id of ["jira-issue-summary", "reader-field-description", "reader-field-assignee"]) {
    assert.ok(nodes.has(id), id);
    assert.equal(descendants(nodes.get(id)).some(node => node.properties.tooltip), false, id);
  }
  assert.ok(nodes.get("header-field-status").properties.tooltip);
  assert.ok(nodes.get("quick-copy-link").properties.tooltip);
});

test("focused icons show concise labels immediately in the reserved footer and clear on blur", () => {
  const h = harness(true); h.view.issuesExpanded = false;
  const { when: _beforeCondition, ...before } = h.render().get("jira-control-hint").properties;
  const timers = h.host.timers.length;
  for (const [id, label] of [["more", "More actions"], ["hide", "Hide Jira Peek"],
    ["quick-copy-link", "Copy link · Shift+Y"], ["quick-refresh", "Refresh · R"]]) {
    h.view.actionFocus[id].focus();
    assert.deepEqual(childText(h.render().get("jira-focus-caption")), [label]);
    const { when: _condition, ...layout } = h.render().get("jira-control-hint").properties;
    assert.deepEqual(layout, before);
    h.cx.focus_handle().focus();
    assert.equal(h.render().has("jira-focus-caption"), false);
  }
  assert.equal(h.host.timers.length, timers);
  h.view.search(h.cx); h.view.input.edit("catalog");
  h.view.actionFocus["clear-filter"].focus();
  assert.deepEqual(childText(h.render().get("jira-focus-caption")), ["Clear filter"]);
});

test("icon actions retain names, tooltips and native keyboard focus across panel screens", () => {
  const h = harness();
  for (const id of ["more", "hide", "quick-copy-key", "quick-copy-link", "quick-refresh"]) {
    const node = h.render().get(id);
    assert.deepEqual(childText(node), [], id);
    assert.ok(node.properties.accessibility_label[0], id);
    assert.ok(node.properties.tooltip[0], id);
    assert.equal(node.properties.track_focus[0], h.view.actionFocus[id], id);
    assert.ok(descendants(node).some(child => child.properties.asset), id);
  }
  assert.equal(h.render().has("help"), false);
  h.view.openOptions(h.cx);
  assert.ok(childText(h.render().get("options-back")).includes("←"));
  assert.deepEqual(h.render().get("help").properties.accessibility_label, ["Help"]);
  h.view.openHelp(h.cx);
  assert.ok(childText(h.render().get("help-back")).includes("←"));
  assert.deepEqual(h.render().get("more").properties.accessibility_label, ["Options"]);
});

test("copy confirmation stays on its action without moving the reader or hiding errors", () => {
  const h = harness(); const key = h.view.model.current.selected;
  click(h, "quick-copy-key");
  assert.deepEqual(childText(h.render().get("quick-copy-key")), []);
  assert.ok(descendants(h.render().get("quick-copy-key")).some(node => node.properties.asset === "mods/jira-peek/icons/check.svg"));
  assert.equal(h.render().has("dismiss-note"), false, "successful copies do not add a footer");
  h.view.note = "Fictional operation failed";
  const buttonSize = h.render().get("quick-copy-link").properties.size;
  click(h, "quick-copy-link");
  assert.deepEqual(h.render().get("quick-copy-link").properties.accessibility_label, [`Link to ${key} copied`]);
  assert.ok(descendants(h.render().get("quick-copy-link")).some(node => node.properties.asset === "mods/jira-peek/icons/check.svg"));
  assert.deepEqual(h.render().get("quick-copy-link").properties.size, buttonSize);
  assert.ok(childText(h.render().get("jira-peek")).includes("Fictional operation failed"));
  h.view.select("DEMO-1038", h.cx);
  assert.deepEqual(h.render().get("quick-copy-link").properties.accessibility_label, ["Copy link to DEMO-1038"]);
  assert.ok(descendants(h.render().get("quick-copy-link")).some(node => node.properties.asset === "mods/jira-peek/icons/link.svg"));
  h.cx.write_to_clipboard = () => { throw new Error("Unavailable"); };
  click(h, "quick-copy-key");
  assert.ok(childText(h.render().get("jira-peek")).includes("Could not copy to the clipboard."));
});

test("Copy as Markdown sits in Options, copies loaded details and retains only a short token", () => {
  const h = harness(); h.view.search(h.cx);
  const selected = h.view.model.current.selected;
  let requests = 0;
  h.view.bridge = () => { requests++; throw new Error("copy must not request Jira data"); };
  openOptions(h);
  const option = h.render().get("copy-issue");
  assert.deepEqual(childText(option), ["Copy as Markdown"]);
  click(h, "copy-issue");
  assert.equal(requests, 0);
  assert.equal(h.host.clipboard.length, 1);
  const markdown = h.host.clipboard[0];
  assert.match(markdown, new RegExp(`^# ${selected} — `));
  assert.ok(markdown.includes(`https://jira.example.test/browse/${selected}`));
  assert.match(markdown, /## Comments \(1\)/);
  assert.match(markdown, /\*\*Sam Sample\*\* — 31 Oct 2026/);
  assert.equal(h.view.copyNote, "Issue copied as Markdown");
  assert.equal(h.view.copyValue, selected, "the confirmation must not retain the full document");
  // Options closes after the action; the confirmation waits in the footer's
  // blank middle slot when the reader owns the footer.
  h.view.select(selected, h.cx, true);
  const cue = h.render().get("jira-peek-cue");
  assert.ok(cue, "the footer confirmation is an accessible status");
  assert.equal(cue.properties.role[0], "status");
  assert.equal(cue.properties.accessibility_label[0], "Issue copied as Markdown");
  assert.ok(childText(cue).includes("Copied"), "the visible cue stays short; the label carries the action");
  assert.equal(h.render().has("jira-peek-toast"), false, "the copy never floats over the reader");
  h.view.alertNote("warning", "Fictional operation status", h.cx);
  assert.equal(h.render().get("jira-peek-toast").properties.accessibility_label[0], "Fictional operation status",
    "the alert and the cue stay separate lanes");
  assert.ok(h.render().has("jira-peek-cue"), "a warning does not hide the routine copy cue");
  h.view.clearAlert();
  h.view.select("DEMO-1038", h.cx);
  assert.equal(descendants(h.render().get("jira-peek")).some(node =>
    node.properties.role?.[0] === "status" && childText(node).includes("Issue copied as Markdown")), false,
  "a stale copy confirmation does not follow a different selection");
  h.view.select(selected, h.cx, true);
  h.view.epoch++;
  assert.equal(descendants(h.render().get("jira-peek")).some(node =>
    node.properties.role?.[0] === "status" && childText(node).includes("Issue copied as Markdown")), false,
  "a connection epoch change retires the old copy confirmation");
  h.host.timers.findLast(timer => timer.ms === 2200).fire();
  assert.equal(h.view.copyValue, null);
});

test("Copy as Markdown keeps retained content after a recorded failure or TTL expiry", () => {
  const h = harness(); h.view.search(h.cx);
  const key = h.view.model.current.selected, issue = h.view.model.details.get(key);
  h.view.model.failures.add(key);
  assert.equal(h.view.optionAvailability()["copy-issue"], true);
  h.view.copyIssueMarkdown(h.cx);
  assert.equal(h.host.clipboard.length, 1);
  assert.ok(h.host.clipboard[0].includes(`https://jira.example.test/browse/${key}`));

  h.view.model.failures.clear();
  h.view.model.details.set(key, { ...issue, fetchedAt: 1, loadedAt: 1 });
  h.view.model.config.ttl = 10;
  assert.equal(h.view.model.detail(key), null, "TTL has expired");
  assert.equal(h.view.optionAvailability()["copy-issue"], true, "displayed retained content stays copyable");
  h.view.copyIssueMarkdown(h.cx);
  assert.equal(h.host.clipboard.length, 2);
  assert.match(h.host.clipboard[1], /Fetched 01 Jan 1970 · 00:00 UTC/);
});

test("Copy as Markdown clipboard failure stays visible and can be dismissed", () => {
  const h = harness(); h.view.search(h.cx);
  const key = h.view.model.current.selected;
  assert.equal(h.view.copyIssueMarkdown(h.cx), true);
  assert.equal(h.view.copyNote, "Issue copied as Markdown");
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  assert.equal(h.view.copyIssueMarkdown(h.cx), false);
  assert.equal(h.view.copyNote, "Could not copy to the clipboard.");
  assert.equal(h.view.copyScope, null, "clipboard failure is not scoped to one issue");
  h.view.select("DEMO-1038", h.cx);
  assert.ok(childText(h.render().get("jira-peek")).includes("Could not copy to the clipboard."));
  h.view.select(key, h.cx);
  const dismiss = h.render().get("dismiss-note");
  assert.ok(dismiss, "the failure confirmation is dismissible");
  dismiss.events.on_click({}, h.cx);
  assert.equal(h.view.copyNote, ""); assert.equal(h.view.copyValue, null); assert.equal(h.view.copyScope, null);
});

test("a copy success retires only its own clipboard failure, never a replacement or a dismissal", () => {
  const h = harness(); h.view.search(h.cx);
  h.view.select(h.view.issueActionKey(), h.cx, true);
  const fail = () => { h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); }; };
  const succeed = () => { h.cx.write_to_clipboard = () => {}; };
  fail(); h.view.copyBranch(h.cx);
  assert.equal(h.view.note, "Could not copy to the clipboard.");
  assert.equal(h.view.copyAlert, true);
  // The short copy-feedback timer retires the control feedback, not the alert.
  h.host.timers.filter(timer => timer.ms === 2200).at(-1).fire();
  assert.equal(h.view.copyNote, "");
  assert.equal(h.view.copyAlert, true, "the shown failure still belongs to the copy");
  succeed(); h.view.copyBranch(h.cx);
  assert.equal(h.view.copyAlert, false);
  assert.equal(h.view.copyNote, "Branch name copied");
  assert.equal(h.view.note, "", "a successful retry clears its own failure");
  // A replacement message is no longer the copy's to clear.
  fail(); h.view.copyBranch(h.cx);
  h.view.alertNote("error", "Could not load Jira data. Refresh to retry.", h.cx);
  assert.equal(h.view.copyAlert, false, "replacement drops the copy ownership");
  succeed(); h.view.copyBranch(h.cx);
  assert.equal(h.view.note, "Could not load Jira data. Refresh to retry.",
    "a routine copy must not hide an unrelated failure");
  // Dismissing a clipboard failure retires the failure and its ownership together.
  fail(); h.view.copyBranch(h.cx);
  click(h, "dismiss-note");
  assert.equal(h.view.copyAlert, false);
  assert.equal(h.view.note, "");
  succeed(); h.view.copyBranch(h.cx);
  assert.equal(h.view.note, "", "a dismissed failure stays dismissed");
});

test("Copy as Markdown reports a stale or unprepared action instead of doing nothing", () => {
  const h = harness(); h.view.search(h.cx);
  const selected = h.view.model.current.selected;
  h.view.model.details.delete(selected);
  assert.equal(h.view.copyIssueMarkdown(h.cx), false);
  assert.match(h.view.note, /Could not prepare the issue copy/);
  assert.deepEqual(h.host.clipboard, []);
  assert.equal(h.render().get("quick-copy-issue"), undefined, "Markdown copy does not add a reader icon");
});

test("Copy as Markdown stays disabled until the issue body is loaded", () => {
  const h = harness(); h.view.search(h.cx);
  const selected = h.view.model.current.selected;
  h.view.model.details.delete(selected);
  openOptions(h);
  const option = h.render().get("copy-issue");
  assert.equal(option.properties.disabled[0], true);
  assert.match(option.properties.accessibility_label[0], /Load the issue details first/);
  h.view.closeOptions(h.cx);
  h.view.handleCommand("copy-issue", h.cx);
  assert.deepEqual(h.host.clipboard, []);
});

test("Copy as Markdown explains a filtered-out disabled selection", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.search(h.cx); h.view.input.edit("no fictional match");
  openOptions(h);
  const option = h.render().get("copy-issue");
  assert.equal(option.properties.disabled[0], true);
  assert.match(option.properties.accessibility_label[0], /Select a result in the current filter/);
});

test("Copy as Markdown follows the viewed issue through a pin detour", () => {
  const h = harness(); h.view.search(h.cx);
  const viewed = h.view.model.current.selected;
  const pinned = viewed === "DEMO-1038" ? "DEMO-1042" : "DEMO-1038";
  h.view.model.toggleIssuePin(pinned);
  h.view.copyIssueMarkdown(h.cx);
  assert.match(h.host.clipboard.at(-1), new RegExp(`^# ${viewed} — `));
  h.view.returnToPin(h.cx);
  h.view.copyIssueMarkdown(h.cx);
  assert.match(h.host.clipboard.at(-1), new RegExp(`^# ${pinned} — `));
});

test("browsing exposes four complete rows normally and keeps the selected preview visible in short panels", () => {
  const h = harness(); h.view.model.merge(["DEMO-2001", "DEMO-2002", "DEMO-2003"]);
  h.view.select("DEMO-1042", h.cx); h.view.toggleIssues(h.cx);
  const tall = h.render().get("jira-compact-results").properties.h[0];
  const page = Math.floor((tall - 2) / h.view.issueRowHeight);
  assert.equal(page, 4, "four complete rows");
  assert.equal(tall - 2 - page * h.view.issueRowHeight,
    0, "only whole rows");
  h.view.height = 400;
  assert.ok(h.render().get("jira-compact-results").properties.h[0] >= h.view.issueRowHeight);
  assert.ok(h.render().get("jira-compact-results").properties.h[0] <= h.view.issueRowHeight * 2 + 2);
  const nodes = h.render();
  const previewParent = descendants(nodes.get("jira-peek")).find(node => node.childNodes.includes(nodes.get("jira-issue-preview")));
  // The already selected issue is readable without an Enter or second click.
  assert.equal(previewParent.properties.invisible, undefined);
  assert.equal(nodes.has("jira-issue-summary"), true);
  assert.ok(readerText(h).includes(readerProse(h.view.model.details.get(h.view.model.current.selected).description)));
  h.view.handle.focus(); nodes.get("issue-list").events.on_key_down(h.key("enter"), h.cx);
  assert.equal((!h.view.issuesExpanded), true);
  assert.equal(h.view.readerHandle.is_focused(), true);
  assert.equal(h.render().get("issue-list").properties.tab_stop[0], false);
});

test("loading and failure feedback stay below the issue actions and preserve the loaded body", () => {
  for (const phase of ["loading", "failed"]) {
    const h = harness(); const key = h.view.model.current.selected;
    h.view.demo = false; h.view.model.pinned = true;
    if (phase === "loading") h.view.request = { phase: "issue", key };
    else h.view.model.failures.add(key);
    const nodes = h.render(), children = nodes.get("jira-issue-preview").childNodes;
    if (phase === "failed") assert.ok(children.indexOf(nodes.get("jira-issue-status")) > children.indexOf(nodes.get("jira-reader-title")));
    else {
      assert.equal(nodes.has("jira-issue-status"), false);
      assert.deepEqual(childText(nodes.get("jira-freshness")), ["Refreshing…"]);
    }
    assert.ok(readerText(h).join("\n").includes("Returning from a product should restore filters and position."));
    assert.equal(nodes.get("quick-refresh").properties.disabled[0], phase === "loading");
    assert.ok(nodes.has("quick-copy-key")); assert.ok(nodes.has("quick-copy-link"));
  }
});

test("first discovery cannot hide focused search or interrupt its query", () => {
  const { view, cx, render } = harness();
  const config = view.model.config; view.model.reset(config); view.model.useSource("t-empty");
  assert.equal(render().has("search"), true);
  assert.equal(render().get("reader-focus").properties.disabled[0], true);
  view.input.events.focus({}, cx);
  view.input.edit("filters");
  view.model.merge(["DEMO-2001"]);
  assert.equal(render().has("search"), true);
  assert.equal(view.input.value(), "filters");
  assert.equal(view.model.current.follow, false);
});

test("Enter in a filtered list commits a visible result, the automatically previewed matching ticket", () => {
  const { view, cx, render, key } = harness();
  view.toggleIssues(cx);
  view.input.edit("empty-results");
  assert.deepEqual(view.model.rows(), ["DEMO-1038"]);
  assert.equal(view.model.current.selected, "DEMO-1038");
  view.handle.focus(); render().get("issue-list").events.on_key_down(key("Enter"), cx);
  assert.equal(view.model.current.selected, "DEMO-1038");
  assert.equal((!view.issuesExpanded), true);
});

test("optional disclosures pause Follow, survive refresh, and reset on a different issue", () => {
  const { view, cx, render } = harness();
  const issue = view.model.details.get("DEMO-1042");
  issue.description = "Keep fictional filters and the reading position. ".repeat(20);
  issue.commentsTotal = 3;
  render().get("comments-toggle").events.on_click({}, cx);
  assert.equal(view.commentsOpen, true); assert.equal(view.model.current.follow, false);
  render().get("details-toggle").events.on_click({}, cx);
  view.model.accept({ ...issue, summary: "Refreshed fictional summary" }); render();
  assert.equal(view.commentsOpen, true); assert.equal(view.detailsOpen, true);
  view.select("DEMO-1038", cx); render();
  assert.equal(view.commentsOpen, false); assert.equal(view.detailsOpen, false);
});

function terminalFixture(h, shown = null) {
  h.host.terminals = [{ address: "t-origin" }, { address: "t-replacement" }];
  h.host.panes = [{ pane: "p-origin", terminal: "t-origin", tab: "tab-a" }];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-origin", terminal: "t-origin", shown, agent: null, cwd: null };
  h.view.demo = false; h.view.model.pinned = true;
  h.view.adoptSource(h.cx, false);
}
function panelFocus(h) {
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-peek", terminal: null, shown: null, agent: null, cwd: null };
}

test("focus command shows the visible reader and keeps Follow until a browse key", () => {
  const h = harness(true); terminalFixture(h);
  // The host sends "focus" after the keyboard has moved, so the origin is
  // remembered by the unfocused native wake instead.
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.origin?.terminal, "t-origin");
  panelFocus(h);
  h.view.issuesExpanded = false;
  h.view.model.current.follow = true;
  h.view.typing = true; h.view.formInputFocus = h.view.input; h.view.previewFocus = h.view.model.current;
  h.view.handleCommand("focus", h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true, "collapsed entry focuses the visible reader");
  assert.equal(h.view.handle.is_focused(), false, "a collapsed list never takes focus");
  assert.equal(h.view.typing, false);
  assert.equal(h.view.formInputFocus, null);
  assert.equal(h.view.previewFocus, null);
  assert.equal(h.view.model.current.follow, true, "entry alone does not pause Follow");
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.model.current.follow, false, "the first browse key pauses Follow");
  assert.deepEqual(h.host.runs, [], "entry needs no host command");
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
});

test("pane entry focuses the visible list, filter, or setup control", () => {
  const expanded = harness(true); terminalFixture(expanded); panelFocus(expanded);
  expanded.view.issuesExpanded = true;
  expanded.view.handleCommand("focus", expanded.cx);
  assert.equal(expanded.view.handle.is_focused(), true, "visible list takes focus");

  const block = harness(true); terminalFixture(block); panelFocus(block);
  block.view.model.reset(block.view.model.config);
  block.view.issuesExpanded = true;
  block.view.handleCommand("focus", block.cx);
  assert.equal(block.view.handle.is_focused(), true, "a block keeps the custom list, not a native input");

  const pane = harness(true); terminalFixture(pane); panelFocus(pane);
  pane.host.panes.push({ pane: "p-peek", mod: "jira-peek", tab: "tab-a", terminal: null });
  pane.view.hostPane = "p-peek";
  pane.view.model.reset(pane.view.model.config);
  pane.view.issuesExpanded = true;
  pane.view.handleCommand("focus", pane.cx);
  assert.equal(pane.view.input.is_focused(), true, "a pane copy focuses the filter when empty");

  const setup = harness(true); terminalFixture(setup); panelFocus(setup);
  setup.view.openSetup(setup.cx);
  setup.view.setup.loading = false; setup.view.setup.busy = false;
  setup.view.handleCommand("focus", setup.cx);
  assert.equal(setup.view.formInputFocus, setup.view.setup.base, "ready Setup focuses the first field");
});

test("external pane leave clears the soft reader text focus and its ring", () => {
  const h = harness(true); terminalFixture(h);
  panelFocus(h);
  h.view.hostPane = "p-peek";
  h.view.beginReaderTextFocus(h.cx);
  assert.equal(h.view.readerIsFocused(), true);
  assert.equal(h.view.readerTextFocus, true);
  // Cmd+Alt+Left does not call any mod leave path. The live focus report is
  // the only signal; the next render must hide the ring and the wake clears
  // the soft flag.
  terminalFixture(h);
  assert.equal(h.view.readerIsFocused(), false, "the ring hides without waiting for the wake");
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.readerTextFocus, false, "the wake clears the stale flag");
  assert.equal(h.view.isPeekFocused(), false);
});

test("the last focused Peek copy keeps the ring, and overlays keep local focus", () => {
  const h = harness(true); terminalFixture(h);
  h.host.panes = [
    { pane: "p-peek", mod: "jira-peek", tab: "tab-a", focused: false },
    { pane: "p-other", mod: "jira-peek", tab: "tab-a", focused: true },
  ];
  h.view.hostPane = "p-peek";
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-other", terminal: null, shown: null, agent: null, cwd: null };
  assert.equal(h.view.hostFocusVisible(), false, "the copy that lost focus hides its ring");
  h.view.hostPane = "p-other";
  assert.equal(h.view.hostFocusVisible(), true, "the last focused copy keeps it");
  h.host.props = { demo: true, overlay: "overlay-1" };
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-origin", terminal: "t-origin", shown: null, agent: null, cwd: null };
  assert.equal(h.view.hostFocusVisible(), true, "an overlay owns the keyboard locally");
});

test("a layout block keeps its ring until a pane takes focus", () => {
  const h = harness(true); terminalFixture(h);
  h.view.hostPane = null;
  h.host.focus = { space: "space-a", tab: "tab-a", pane: null, terminal: null, shown: null, agent: null, cwd: null };
  assert.equal(h.view.hostFocusVisible(), true, "a focused block has no pane");
  h.host.focus = { space: "space-a", tab: "tab-a", pane: null, terminal: "t1", shown: null, agent: null, cwd: null };
  assert.equal(h.view.hostFocusVisible(), false, "a terminal block takes the ring");
  h.host.focus = { space: "space-a", tab: "tab-a", pane: "p-origin", terminal: "t-origin", shown: null, agent: null, cwd: null };
  assert.equal(h.view.hostFocusVisible(), false, "a terminal pane takes the ring");
});

test("a retained reader handle never paints after the block focus pulse expires", () => {
  const h = harness(true); terminalFixture(h);
  panelFocus(h);
  h.view.issuesExpanded = false;
  h.view.handleCommand("focus", h.cx);
  assert.equal(h.view.readerFocusVisible(), true);
  terminalFixture(h);
  h.view.focusPulseUntil = 0;
  assert.equal(h.view.readerFocusVisible(), false, "the painted ring hides after the pulse");
});

test("a layout focus border leaves keyboard section rings and pointer hints available", () => {
  const h = harness(true); terminalFixture(h); panelFocus(h);
  h.host.layout = { id: "root", children: [{ id: "fixture-peek", content: { mod: "jira-peek" }, size: { px: 360 }, focus: { border: { width: 1, color: "accent" } } }] };
  h.view.focusPulseUntil = h.view.now() + 1500;
  h.host.focus = { space: "space-a", tab: "tab-a", pane: null, terminal: "t1", shown: null, agent: null, cwd: null };
  assert.equal(h.view.regionRingVisible(), true);
  h.view.pointerPress(h.cx);
  assert.equal(h.view.regionChromeVisible(), true);
  assert.equal(h.view.regionRingVisible(), false);
});

test("the leave command clears soft focus and focuses a terminal in the tab", () => {
  const h = harness(true); terminalFixture(h); panelFocus(h);
  h.view.handleCommand("focus", h.cx);
  h.view.beginReaderTextFocus(h.cx);
  h.view.hostPane = "p-peek";
  h.view.handleCommand("leave", h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
  assert.equal(h.view.readerTextFocus, false);
  assert.equal(h.view.hostPane, null);
  assert.equal(h.view.typing, false);
});

test("header menu entry focuses its first enabled item", () => {
  const h = harness(true); terminalFixture(h); panelFocus(h);
  h.view.openHeaderMenu(h.cx);
  h.view.handleCommand("focus", h.cx);
  const first = h.view.headerMenuItems().find(item => item.enabled);
  assert.ok(first);
  assert.equal(h.view.actionFocus[first.id].is_focused(), true);
});

test("Escape stays put when the tab has no terminal to focus", () => {
  const h = harness(true); panelFocus(h);
  h.view.handleCommand("focus", h.cx);
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.runs, []);
});

test("focus command targets a visible control on every auxiliary screen", () => {
  for (const [name, open, focused] of [
    ["Help", h => h.view.openHelp(h.cx), h => h.view.actionFocus["help-back"].is_focused()],
    ["Options", h => h.view.openOptions(h.cx), h => h.view.actionFocus["options-back"].is_focused()],
    ["Fields", h => h.view.openFields(h.cx), h => h.view.actionFocus["fields-back"].is_focused()],
    ["Connection", h => h.view.openConnection(h.cx), h => h.view.actionFocus["settings-back"].is_focused()],
    ["Setup", h => h.view.openSetup(h.cx), h => h.view.actionFocus["setup-back"].is_focused()],
  ]) {
    const h = harness(true);
    open(h);
    h.view.handleCommand("focus", h.cx);
    assert.equal(focused(h), true, name);
    assert.equal(h.view.handle.is_focused(), false, `${name} keeps focus on its own screen`);
  }
});

test("Escape closes an overlay copy instead of moving focus behind it", () => {
  const h = harness(true);
  panelFocus(h);
  h.host.props = { demo: true, overlay: "overlay-1" };
  h.view.handle.focus();
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.runs, [], "an overlay does not run pane commands");
  assert.deepEqual(h.host.closedOverlays, ["overlay-1"]);
});

test("reader identity isolates scroll positions by connection, source, and issue", () => {
  const h = harness();
  const original = [...h.render().keys()].find(id => id.startsWith("reader-0-"));
  assert.ok(original);
  h.view.epoch++;
  assert.equal(h.render().has(original), false);
  const id = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  assert.ok(h.render().has(id));
  h.view.select("DEMO-1038", h.cx);
  assert.equal(h.render().has(id), false);
  const selected = h.view.model.current.selected;
  const previous = `reader-${h.view.epoch}-${h.view.model.source}-${selected}`;
  h.view.model.useSource("fictional-secondary"); h.view.model.follow(); h.view.model.merge([selected]);
  assert.equal(h.render().has(previous), false);
  assert.ok(h.render().has(`reader-${h.view.epoch}-fictional-secondary-${selected}`));
});

test("the mod opts into stock keyboard focus", () => {
  const definition = JSON.parse(readFileSync(new URL("../mods/jira-peek/mod.json", import.meta.url), "utf8"));
  assert.equal(definition.focusable, true);
});

test("host checking renders a neutral panel without connect, timers or writes", () => {
  const h = harness(false, false, { checking: true, demo: false });
  assert.equal(h.view.checking, true);
  assert.equal(h.view.demo, false);
  assert.equal(h.view.model.config, null);
  assert.equal(h.view.loading, false);
  assert.deepEqual(h.host.execs, [], "checking must not run the bridge");
  assert.deepEqual(h.host.folderWatches, [], "checking must not start folder watches");
  assert.deepEqual(h.host.timers, [], "checking must not install timers");
  assert.deepEqual(h.host.storageWrites, [], "checking must not write local preferences");
  assert.ok(h.host.notifications > 0, "the checker still receives one neutral render");
  assert.ok(h.render().has("jira-peek"));
});

test("Help describes keyboard entry only on focusable hosts", () => {
  for (const [version, supported] of [["0.1.10", false], ["0.1.11", false], ["0.1.12", true], ["0.1.16", true], [null, false]]) {
    const h = harness(false, false, { hostVersion: version });
    h.view.openHelp(h.cx);
    const content = h.render().get(`jira-peek-help-content-${h.view.helpTopic}`);
    assert.deepEqual(content.properties.track_focus, [h.view.helpHandle]);
    assert.deepEqual(content.properties.tab_index, [0]);
    h.view.helpHandle.focus();
    assert.equal(h.view.isPeekFocused(), true);
    const sections = h.view.helpSections();
    const keyboard = sections.find(([title]) => title === "Keyboard")[1];
    assert.match(keyboard, /Escape steps back/);
    const browsing = sections.find(([title]) => title === "Keyboard browsing")[1];
    assert.equal(browsing.includes("pane navigation"), supported, String(version));
    assert.equal(browsing.includes("older host"), !supported, String(version));
    assert.equal(browsing.includes("asks the host to move focus left"), false,
      "the copy does not claim a host focus move Peek cannot make");
    assert.equal(keyboard.includes("Enter stays in Peek"), false, "Enter is qualified for Card");
    assert.equal(sections.some(([, body]) => /Enter stays in Peek/.test(body)), false);
    const sizes = sections.find(([title]) => title === "Window sizes")[1];
    assert.match(sizes, /Split keeps the Issues rail/);
    assert.match(sizes, /Escape collapses it/);
    assert.match(sizes, /Card shows one issue/);
    assert.match(sizes, /Guard needs a larger panel/);
    assert.equal(sections.some(([, body]) => /patched host/i.test(body)), false);
    assert.equal(h.view.focusableHost, supported);
    const hint = childText(h.render().get("jira-control-hint")).join(" ");
    assert.equal(hint.includes("/ Find"), !supported, String(version));
  }
});

test("browse hands off from the terminal to selected search text and back without resuming Follow", () => {
  const h = harness(); terminalFixture(h);
  h.view.model.filter("catalog"); h.view.syncInput();
  h.view.handleCommand("browse", h.cx);
  assert.equal(h.view.input.is_focused(), true);
  assert.deepEqual(h.view.input.selection, { start: 0, end: 7 });
  assert.equal(h.view.model.current.query, "catalog");
  assert.equal(h.view.model.current.follow, false);
  const selected = h.view.model.current.selected;
  h.view.model.merge(["DEMO-1050"]);
  assert.equal(h.view.model.current.selected, selected);
  panelFocus(h); h.view.handleCommand("browse", h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
  assert.equal(h.view.model.current.query, "catalog");
  assert.equal(h.view.model.current.follow, false);
});

test("JP-017: only the visible sheet column consumes its browse request once", () => {
  const h = harness(); terminalFixture(h);
  const column = { id: "jira-peek", type: "column", hidden: true, children: [
    { id: "jira-peek-view", content: { mod: "jira-peek" } },
  ] };
  const stack = { type: "stack", active: "files", children: [
    { id: "inactive", content: { mod: "jira-peek" } },
    { id: "files", content: { mod: "files" } },
  ] };
  h.host.layout.children = [stack, column];
  const request = { id: column.id, at: h.view.now(), space: "space-a", tab: "tab-a" };
  h.host.shared.set("jira-peek.browse", request);
  let calls = 0;
  h.view.browse = () => { calls++; };
  const unchanged = () => {
    h.view.consumeBrowseRequest(h.cx);
    assert.equal(calls, 0);
    assert.equal(h.host.shared.get("jira-peek.browse"), request);
  };
  unchanged();
  column.hidden = false;
  assert.equal(h.view.attachedPanel().id, column.id);
  h.host.props.overlay = "preview-overlay";
  unchanged();
  delete h.host.props.overlay;
  h.host.panes.push({ pane: "peek", tab: "tab-a", mod: "jira-peek" });
  unchanged();
  stack.active = "inactive";
  assert.equal(h.view.panelTarget(), "none");
  h.host.panes.pop();
  assert.equal(h.view.attachedPanel(), null);
  assert.equal(h.view.canClosePanel(), false);
  unchanged();
  stack.children[0].hidden = true;
  h.view.consumeBrowseRequest(h.cx);
  h.view.consumeBrowseRequest(h.cx);
  assert.equal(calls, 1);
  assert.equal(h.host.shared.get("jira-peek.browse"), null);
});

test("toolbar browse waits for visibility and is consumed once after the first visible render", () => {
  const h = harness(); terminalFixture(h);
  const panel = h.host.layout.children[0]; panel.hidden = true;
  h.host.shared.set("jira-peek.browse", { id: panel.id, at: h.view.now(), space: "space-a", tab: "tab-a" });
  h.render();
  assert.equal(h.view.input.is_focused(), false);
  assert.ok(h.host.shared.get("jira-peek.browse"));
  panel.hidden = false; h.render();
  assert.equal(h.view.input.is_focused(), true);
  assert.equal(h.host.shared.get("jira-peek.browse"), null);
  h.render();
  assert.deepEqual(h.host.runs, []);
});

test("cold browse accepts typing while connecting and retains it when the source becomes available", () => {
  const h = harness(); terminalFixture(h);
  const config = h.view.model.config;
  h.view.model.reset(); h.view.loading = true;
  // A freshly created native input can receive text before its focus event.
  h.view.input.onFocus = () => {};
  h.view.handleCommand("browse", h.cx);
  assert.ok(h.render().has("search"));
  h.view.input.edit("ABC-8"); h.view.submit(h.cx);
  assert.equal(h.view.input.value(), "ABC-8");
  assert.ok(!h.view.lookupError);
  h.view.model.reset(config); h.view.loading = false; h.view.model.pinned = false;
  h.render();
  assert.equal(h.view.model.current.query, "ABC-8");
  assert.equal(h.view.model.current.follow, false);
  assert.equal(h.view.input.is_focused(), true);
});

test("a delayed focus event cannot select the first characters typed into an empty filter", () => {
  const h = harness(); terminalFixture(h);
  const onFocus = h.view.input.onFocus; h.view.input.onFocus = () => {};
  h.view.handleCommand("browse", h.cx);
  h.view.input.edit("c"); onFocus.call(h.view.input);
  assert.equal(h.view.input.selection, undefined);
  assert.equal(h.view.input.value(), "c");
});

test("toolbar requests also work without a selected space or tab", () => {
  const h = harness();
  h.host.shared.set("jira-peek.browse", { id: "fixture-peek", at: h.view.now(), space: null, tab: null });
  h.render();
  assert.equal(h.view.input.is_focused(), true);
  assert.equal(h.host.shared.get("jira-peek.browse"), null);
});

test("browse without a configured connection focuses setup instead of an absent search field", () => {
  const h = harness(); h.view.model.reset(); h.view.loading = false;
  h.view.handleCommand("browse", h.cx);
  assert.equal(h.view.actionFocus["setup-open"].is_focused(), true);
  assert.equal(h.render().has("search"), false);
});

test("expired or context-changed toolbar requests cannot steal focus", () => {
  for (const change of [
    request => { request.at -= 2000; },
    request => { delete request.at; },
    request => { request.space = "another-space"; },
    request => { request.tab = "another-tab"; },
  ]) {
    const h = harness(); terminalFixture(h);
    const request = { id: "fixture-peek", at: h.view.now(), space: "space-a", tab: "tab-a" };
    change(request); h.host.shared.set("jira-peek.browse", request); h.render();
    assert.equal(h.view.input.is_focused(), false);
    assert.equal(h.host.shared.get("jira-peek.browse"), null);
    assert.deepEqual(h.host.runs, []);
  }
});

test("browse returns to an open Fields draft and closes ordinary Options to search", () => {
  const h = harness(); terminalFixture(h); h.view.openFields(h.cx);
  const draft = h.view.fieldEditor; draft.labels.get("summary").set_value("Unsaved title");
  h.cx.focus_handle().focus(); h.view.handleCommand("browse", h.cx);
  assert.equal(h.view.fieldEditor, draft);
  assert.equal(draft.labels.get("summary").value(), "Unsaved title");
  assert.equal(h.view.actionFocus["fields-back"].is_focused(), true);
  h.view.closeFields(h.cx); h.view.moreOpen = true; h.cx.focus_handle().focus();
  h.view.handleCommand("browse", h.cx);
  assert.equal(h.view.moreOpen, false);
  assert.equal(h.view.input.is_focused(), true);
});

test("Escape collapses all disclosures before returning to the terminal", () => {
  const h = harness(); terminalFixture(h);
  const issue = h.view.model.details.get("DEMO-1042");
  issue.description = "Fictional description remains readable. ".repeat(8).trimEnd();
  issue.metadata = [{ id: "assignee", label: "Owner", value: "Fictional owner" }];
  h.view.handleCommand("peek", h.cx); panelFocus(h);
  h.render().get("comments-toggle").events.on_click({}, h.cx);
  h.render().get("details-toggle").events.on_click({}, h.cx);
  for (const text of [issue.description, issue.comments[0].body, "Fictional owner"]) assert.ok(readerText(h).includes(text));
  h.view.readerHandle.focus();
  assert.equal(h.dispatch("escape"), true);
  assert.ok(readerText(h).includes(issue.description));
  for (const text of [issue.comments[0].body, "Fictional owner"]) assert.equal(readerText(h).includes(text), false);
  assert.deepEqual(h.host.runs, []);
  h.dispatch("escape");
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
});

test("peek enters the reader and returns to the actual terminal with a pinned source", () => {
  const h = harness(); terminalFixture(h);
  h.view.handleCommand("peek", h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true);
  panelFocus(h); h.view.handleCommand("peek", h.cx);
  assert.equal(h.host.runs.length, 1);
  assert.equal(h.host.runs[0].name, "pane.focus");
  assert.ok(h.host.runs[0].args.pane === "p-origin" || h.host.runs[0].args.terminal === "t-origin");
});

test("Escape leaves for a live terminal in the tab if the origin disappeared, changed identity, or changed tab", () => {
  for (const [change, runs] of [
    [h => { h.host.terminals = []; h.host.panes = []; }, []],
    [h => { h.host.panes[0].terminal = "t-replacement"; }, [{ name: "pane.focus", args: { pane: "p-origin" } }]],
    [h => { h.host.focus.tab = "tab-b"; }, []],
  ]) {
    const h = harness(); terminalFixture(h); h.view.handleCommand("peek", h.cx); panelFocus(h); change(h);
    h.dispatch("escape");
    assert.deepEqual(h.host.runs, runs);
  }
});

test("shown replacement returns to the live replacement, never a stale terminal", () => {
  for (const valid of [true, false]) {
    const h = harness(); terminalFixture(h, "t-replacement");
    h.view.handleCommand("peek", h.cx); panelFocus(h);
    if (!valid) h.host.terminals = h.host.terminals.filter(t => t.address !== "t-replacement");
    h.dispatch("escape");
    if (valid) {
      assert.equal(h.host.runs.length, 1);
      assert.equal(h.host.runs[0].name, "pane.focus");
      assert.deepEqual(h.host.runs[0].args, { pane: "p-origin" });
    } else assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
  }
});

test("empty entry focuses search and Escape returns to the origin", () => {
  const h = harness(); terminalFixture(h);
  h.view.model.reset(h.view.model.config); h.view.model.useSource("t-empty");
  h.view.handleCommand("peek", h.cx); assert.equal(h.view.typing, true);
  panelFocus(h); h.dispatch("escape");
  assert.equal(h.host.runs.length, 1); assert.equal(h.host.runs[0].name, "pane.focus");
});

test("choosing a filtered result needs only one Escape to return", () => {
  const h = harness(); terminalFixture(h); h.view.handleCommand("peek", h.cx); panelFocus(h);
  h.dispatch("/"); h.view.input.edit("empty"); h.view.submit(h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1038");
  assert.equal(h.view.readerHandle.is_focused(), true); assert.equal(h.render().has("search"), false);
  h.dispatch("escape");
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
  assert.equal(h.view.model.current.query, "empty");
});

test("reader arrows select without showing the list, pause Follow, and leave modifier chords alone", () => {
  const h = harness(); h.view.readerHandle.focus();
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.model.current.selected, "DEMO-1038");
  assert.equal(h.view.model.current.follow, false); assert.equal(h.render().get("issue-list").properties.tab_stop[0], false);
  assert.equal(h.dispatch("up"), true); assert.equal(h.view.model.current.selected, "DEMO-1042");
  for (const modifier of ["shift", "control", "alt", "platform"]) {
    assert.equal(h.dispatch("down", { [modifier]: true }), false);
    assert.equal(h.view.model.current.selected, "DEMO-1042");
  }
});

test("search and Escape collapse browsing without clearing the query; Options closes first", () => {
  const h = harness(); h.view.readerHandle.focus();
  assert.equal(h.dispatch("/"), true); assert.equal(h.view.typing, true);
  assert.equal(h.view.model.current.follow, false); assert.equal(h.render().has("search"), true);
  h.view.input.edit("filter"); h.view.moreOpen = true; h.dispatch("escape");
  assert.equal(h.view.moreOpen, false); assert.equal(h.view.input.value(), "filter");
  h.dispatch("escape"); assert.equal(h.view.input.value(), "filter");
  assert.equal(h.render().has("search"), false); assert.equal(h.view.readerHandle.is_focused(), true);
  h.dispatch("f", { platform: true }); assert.equal(h.view.typing, true); assert.equal(h.render().has("search"), true);
});

test("typing and button focus do not trigger reader shortcuts", () => {
  const h = harness(); h.view.readerHandle.focus(); h.dispatch("/");
  assert.equal(h.dispatch("y"), false); assert.equal(h.dispatch("/"), false);
  assert.deepEqual(h.host.clipboard, []);
  h.view.actionFocus.open.focus(); assert.equal(h.view.typing, false);
  assert.equal(h.dispatch("enter"), false); assert.deepEqual(h.host.urls, []);
});

test("Enter reads inside Peek even when repeated; Space remains native and Y copies the key", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.model.details.get("DEMO-1042").description = "Fictional description. ".repeat(30);
  h.view.search(h.cx); h.view.input.edit("1042"); h.view.input.events.submit({}, h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true);
  assert.equal(h.dispatch("enter"), true);
  assert.equal(h.dispatch("enter"), true);
  assert.deepEqual(h.host.urls, []);
  assert.equal(h.view.model.current.selected, "DEMO-1042");
  assert.equal(h.view.model.current.query, "1042");
  assert.equal(h.view.model.current.follow, false);
  assert.equal(h.dispatch("space"), false);
  assert.equal(h.dispatch("y"), true);
  assert.deepEqual(h.host.clipboard, ["DEMO-1042"]);
});

test("explicit browser chords open the viewed issue once per press from reader, list and issue controls", () => {
  for (const target of ["reader", "list", "quick-pin"]) for (const modifiers of [{platform:true}, {control:true}]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    h.view.model.toggleIssuePin("DEMO-1042"); h.view.select("DEMO-1038", h.cx);
    if (target === "list") { h.view.search(h.cx); h.view.handle.focus(); }
    else if (target !== "reader") h.view.actionFocus[target].focus();
    assert.equal(h.dispatch("enter", modifiers), true);
    assert.deepEqual(h.host.urls, ["https://jira.example.test/browse/DEMO-1038"]);
    h.view.keyDown({...h.key("enter", modifiers), is_held:true}, h.cx);
    assert.equal(h.host.urls.length, 1, "held key must not open repeated browser tabs");
    assert.equal(h.view.model.current.pinnedIssueKey, "DEMO-1042");
  }
});

test("browser chords respect editing, auxiliary screens, excluded selections and unrelated modifiers", () => {
  for (const target of ["search", "fields", "options", "help", "setup", "connection", "excluded"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.readerHandle.focus();
    if (target === "search") h.view.search(h.cx);
    if (target === "fields") h.view.openFields(h.cx);
    if (target === "options") h.view.openOptions(h.cx);
    if (target === "help") h.view.openHelp(h.cx);
    if (target === "setup") h.view.openSetup(h.cx);
    if (target === "connection") h.view.openConnection(h.cx);
    if (target === "excluded") { h.view.search(h.cx); h.view.input.edit("no-matching-result"); h.view.handle.focus(); }
    h.dispatch("enter", {platform:true}); h.dispatch("enter", {control:true});
    assert.deepEqual(h.host.urls, [], target);
  }
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.readerHandle.focus();
  for (const modifiers of [{shift:true}, {alt:true}, {platform:true,shift:true}, {control:true,alt:true}, {control:true,platform:true}]) {
    assert.equal(h.dispatch("enter", modifiers), false);
  }
  assert.deepEqual(h.host.urls, []);
  h.view.actionFocus.open.focus();
  assert.equal(h.dispatch("enter"), false, "native focused-button activation remains available");
  click(h, "open"); assert.equal(h.host.urls.length, 1);
});

test("issue action buttons copy the current issue and open Options without taking native activation", () => {
  for (const id of ["quick-copy-key", "quick-copy-link", "quick-refresh", "open", "retry-refresh",
    "comments-toggle", "comments-retry", "details-toggle"]) {
    const h = harness(); h.view.issuesExpanded = false; h.view.readerHandle.focus();
    h.dispatch("y", { shift: true });
    assert.equal(h.host.clipboard.at(-1), "https://jira.example.test/browse/DEMO-1042");
    h.view.select("DEMO-1038", h.cx); h.render();
    h.view.actionFocus[id].focus();
    assert.equal(h.dispatch("y", { shift: true }), true, id);
    assert.equal(h.host.clipboard.at(-1), "https://jira.example.test/browse/DEMO-1038", id);
    assert.deepEqual(h.render().get("quick-copy-link").properties.accessibility_label, ["Link to DEMO-1038 copied"], id);
    assert.equal(h.dispatch("y"), true, id);
    assert.equal(h.host.clipboard.at(-1), "DEMO-1038", id);
    assert.equal(h.dispatch("enter"), false, id);
    assert.equal(h.dispatch("space"), false, id);
    assert.equal(h.dispatch("down"), false, id);
    assert.deepEqual(h.host.urls, [], id);
    assert.equal(h.dispatch("o"), true, id);
    assert.equal(h.view.moreOpen, true, id);
  }
});

test("Refresh focus copies the newly selected link during and after the request in either direction", () => {
  for (const [previous, selected] of [["DEMO-1042", "DEMO-1038"], ["DEMO-1038", "DEMO-1042"]]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    h.view.issuesExpanded = false; h.view.select(previous, h.cx);
    click(h, "quick-copy-link");
    assert.equal(h.host.clipboard.at(-1), `https://jira.example.test/browse/${previous}`);
    h.view.select(selected, h.cx);
    h.view.pump = () => { h.view.request = { phase: "issue", key: h.view.forceKey }; };
    // Native Button takes focus before invoking its click callback.
    h.render().get("quick-refresh").properties.track_focus[0].focus();
    click(h, "quick-refresh");
    assert.equal(h.view.request.key, selected);
    for (const pending of [true, false]) {
      if (!pending) { h.view.request = null; h.view.forceKey = null; }
      assert.equal(h.render().get("quick-refresh").properties.disabled[0], pending);
      assert.equal(h.dispatch("y", { shift: true }), true);
      assert.equal(h.host.clipboard.at(-1), `https://jira.example.test/browse/${selected}`);
      assert.deepEqual(h.render().get("quick-copy-link").properties.accessibility_label, [`Link to ${selected} copied`]);
      assert.equal(h.dispatch("enter"), false);
      assert.equal(h.dispatch("space"), false);
    }
  }
});

test("a narrow Stack drops only the idle reader hint and keeps ? Keys", () => {
  const h = harness();
  h.view.width = 400; h.view.height = 800;
  assert.equal(h.view.presentation, "stack");
  let nodes = h.render();
  assert.ok(nodes.has("jira-reader-hint"));
  assert.ok(nodes.has("shortcuts"));
  h.view.width = 360;
  nodes = h.render();
  assert.ok(nodes.has("jira-reader-hint"), "narrow Stack keeps a concise hint");
  assert.ok(nodes.get("jira-reader-hint").properties.truncate, "the hint truncates instead of overflowing");
  assert.ok(childText(nodes.get("jira-control-hint")).join(" ").includes("/ Find"),
    "the idle hint stays readable at narrow widths");
  assert.equal(nodes.has("jira-focus-caption"), false);
  assert.ok(nodes.has("jira-control-hint"));
  assert.ok(nodes.has("shortcuts"));
  h.view.handle.focus();
  nodes = h.render();
  assert.ok(nodes.has("jira-focus-caption"), "focus captions keep their slot");
  h.view.readerHandle.focus();
  nodes = h.render();
  assert.ok(nodes.has("jira-reader-hint"));
  assert.deepEqual(childText(nodes.get("jira-reader-hint")), ["I List · Esc"],
    "reading keeps the compact list/back hint");
  h.cx.focus_handle().focus();
  h.view.width = 300; h.view.height = 300;
  assert.equal(h.view.presentation, "card");
  const card = h.render();
  assert.equal(card.has("jira-reader-hint"), false, "Card never advertises the shared reader hint");
  assert.equal(card.has("jira-control-hint"), false, "Card replaces the global footer");
  assert.ok(card.has("card-hint"), "Card owns its short hint");
});

test("a settled collection and a pin share the Stack footer when it fits", () => {
  const h = refreshingMyWork();
  h.view.width = 400; h.view.issuesExpanded = true;
  h.view.model.current.pinnedIssueKey = "DEMO-701";
  let nodes = h.render();
  assert.ok(nodes.has("jira-footer-both"));
  const footer = descendants(nodes.get("jira-footer-both"));
  assert.ok(footer.includes(nodes.get("discovery-status")));
  assert.ok(footer.includes(nodes.get("pinned-return")));
  assert.equal(nodes.get("pinned-return").properties.ml, undefined, "beside the count the return keeps its own inset");
  assert.ok(nodes.has("shortcuts"));
  h.view.width = 360;
  assert.ok(h.render().has("jira-footer-both"), "360 still fits a short key, count and ? Keys");
  h.view.model.current.pinnedIssueKey = "ORBITALCATALOG-123456";
  h.view.issuesExpanded = true;
  nodes = h.render();
  assert.equal(nodes.has("jira-footer-both"), false, "a long key keeps the count out of 360");
  assert.ok(nodes.has("pinned-return"), "the pin return wins when both do not fit");
  assert.equal(nodes.has("discovery-status"), false);
  assert.deepEqual(nodes.get("pinned-return").properties.ml, [-5], "a lone return text sits on the footer gutter");
  assert.ok(nodes.has("shortcuts"));
  h.view.width = 270;
  nodes = h.render();
  assert.equal(nodes.has("jira-footer-both"), false);
  assert.equal(nodes.has("discovery-status"), false, "the pin return wins when both do not fit");
  assert.ok(nodes.has("pinned-return"));
  const pin = nodes.get("pinned-return");
  assert.deepEqual(pin.properties.justify_start, [], "Return to KEY starts at the leading edge");
  assert.deepEqual(pin.properties.ml, [-5], "a lone return cancels the quiet button's 4 px padding and 1 px border");
  assert.equal(pin.childNodes[0].properties.w_full, undefined, "the label keeps its own width");
  assert.ok(nodes.has("shortcuts"));
});

test("a collection footer confirms a routine copy in its blank status line", () => {
  const h = refreshingMyWork();
  h.view.width = 400; h.view.issuesExpanded = true;
  let nodes = h.render();
  assert.deepEqual(childText(nodes.get("discovery-status")), [" "], "a settled collection footer is blank");
  h.view.copyBranch(h.cx);
  nodes = h.render();
  const cue = nodes.get("jira-peek-cue");
  assert.ok(cue, "the blank status line carries the compact confirmation");
  assert.equal(cue.properties.role[0], "status");
  assert.equal(cue.properties.accessibility_label[0], "Branch name copied");
  assert.equal(nodes.has("discovery-status"), false);
  assert.ok(nodes.has("shortcuts"), "? Keys keeps its place");
});

test("JP-047: an occupied collection status keeps its text and actions beside the compact copy cue", async () => {
  // The check alone keeps partial results, a retained filter, Loading and
  // Retry readable; the label and tooltip carry the full confirmation.
  const compactCue = (h, nodes) => {
    const cue = nodes.get("jira-peek-cue");
    assert.ok(cue, "the routine copy still confirms");
    assert.equal(cue.properties.role[0], "status");
    assert.equal(cue.properties.accessibility_label[0], "Branch name copied");
    assert.deepEqual(cue.properties.tooltip, ["Branch name copied"], "the tooltip keeps the full action");
    assert.deepEqual(childText(cue), [], "the mark keeps the occupied status line alone");
    assert.ok(descendants(cue).some(node => node.properties?.asset?.endsWith("/check.svg")));
    assert.equal(nodes.has("jira-peek-toast"), false, "no floating confirmation");
    assert.equal(nodes.get("jira-control-hint").properties.h[0], h.view.chromeHeight,
      "the compact cue never changes the footer height");
    assert.ok(descendants(nodes.get("jira-control-hint")).includes(nodes.get("discovery-status")),
      "the status line keeps its own slot");
    return cue;
  };
  const h = refreshingMyWork();
  h.view.width = 400; h.view.issuesExpanded = true;
  const m = h.view.model, selected = m.current.selected;
  m.nextPageToken = "page-two"; m.seenTokens = new Set();
  h.view.copyBranch(h.cx);
  let nodes = h.render();
  assert.deepEqual(childText(nodes.get("discovery-status")), ["Partial"], "partial results stay readable");
  compactCue(h, nodes);
  assert.deepEqual(childText(nodes.get("discovery-more")).join(""), "Load more", "the page action stays");
  assert.equal(m.current.selected, selected, "no copy path changes selection");
  assert.ok(nodes.has("shortcuts"), "? Keys keeps its place");
  // A focused icon action still owns the caption, so the cue waits.
  h.view.actionFocus["discovery-submit"].focus();
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false, "a focus caption still wins");
  assert.deepEqual(childText(nodes.get("discovery-status")), ["Refresh My work"], "the caption keeps its slot");
  h.view.handle.focus();
  nodes = h.render();
  assert.ok(nodes.has("jira-peek-cue"), "the cue returns with the generic slot");
  assert.deepEqual(childText(nodes.get("discovery-status")), ["Partial"]);
  // A retained filter names its submitted results in the same band.
  const t = harness(); t.view.demo = false; t.view.pump = () => {};
  t.view.switchWorkspace("text", t.cx);
  t.view.discoveryInput.edit("orchard");
  t.view.discover(t.cx);
  const tm = t.view.model;
  tm.acceptPage(tm.pending, { rows: [{ key: "DEMO-701", summary: "Fictional orchard" }],
    nextPageToken: "", isLast: true }, 1234);
  tm.pending = null;
  t.view.issuesExpanded = true;
  t.view.discoveryInput.edit("retained draft");
  t.view.select("DEMO-701", t.cx);
  assert.equal(tm.draft, "retained draft");
  assert.equal(tm.submitted, "orchard");
  t.view.copyBranch(t.cx);
  nodes = t.render();
  assert.deepEqual(childText(nodes.get("discovery-status")), ["Results for “orchard”"], "the filter stays named");
  compactCue(t, nodes);
  // Loading My work keeps Cancel, then a failed refresh keeps Retry.
  const l = refreshingMyWork();
  let finish;
  l.view.bridge = () => new Promise(resolve => { finish = resolve; });
  l.view.discover(l.cx); l.view.pumpDiscovery(l.cx);
  assert.equal(l.view.model.status, "loading");
  l.view.copyBranch(l.cx);
  nodes = l.render();
  compactCue(l, nodes);
  assert.ok(nodes.has("discovery-cancel"), "Cancel keeps its action");
  finish({ ok: false, error: "request_failed", retryAfter: 10 });
  await Promise.all(l.host.jobs);
  assert.equal(l.view.model.status, "request_failed");
  l.view.copyBranch(l.cx);
  nodes = l.render();
  compactCue(l, nodes);
  assert.deepEqual(childText(nodes.get("discovery-status")), ["List may be stale"]);
  assert.ok(nodes.has("discovery-retry"), "Retry keeps its action");
  // The cue still expires, and a clipboard failure is still an error.
  h.host.timers.findLast(timer => timer.ms === 2200).fire();
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false, "the compact cue expires on its own");
  assert.deepEqual(childText(nodes.get("discovery-status")), ["Partial"], "the status line survives it");
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  h.view.copyBranch(h.cx);
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false, "a failure never becomes a compact cue");
  assert.equal(nodes.get("jira-peek-toast").properties.role[0], "alert");
});

test("the reading hint hides without changing its layout when focus leaves the reader", () => {
  for (const nativeInput of [false, true]) {
    const h = harness(nativeInput); h.view.issuesExpanded = false; h.view.readerHandle.focus();
    const hint = h.render().get("jira-reader-hint");
    assert.ok(hint);
    assert.equal(hint.properties.invisible, undefined);
    const { when: _condition, ...hintLayout } = hint.properties;
    for (const focus of [h.view.actionFocus["quick-refresh"], h.view.actionFocus["comments-toggle"],
      h.view.actionFocus["details-toggle"], h.cx.focus_handle()]) {
      focus.focus();
      const retained = h.render().get("jira-reader-hint");
      assert.deepEqual(childText(retained), childText(hint));
      const { invisible, when: _condition, ...layout } = retained.properties;
      assert.deepEqual(invisible, []);
      assert.deepEqual(layout, hintLayout);
    }
    h.view.readerHandle.focus();
    assert.equal(h.render().get("jira-reader-hint").properties.invisible, undefined);
  }
});

test("an outside pointer press invalidates the cached reader before the next frame", () => {
  const h = harness(true); h.view.issuesExpanded = false; h.view.readerHandle.focus();
  const readerId = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  let frame = h.render(), dirty = false;
  h.cx.notify = () => { dirty = true; };
  const hint = frame.get("jira-reader-hint");
  assert.equal(hint.properties.invisible, undefined);
  const selected = h.view.model.current.selected, timers = h.host.timers.length;
  // Outside-press listeners run in capture, before the terminal takes focus.
  frame.get(readerId).events.on_mouse_down_out?.({}, h.cx);
  h.cx.focus_handle().focus();
  if (dirty) frame = h.render();
  const retained = frame.get("jira-reader-hint");
  assert.deepEqual(retained.properties.invisible, [], "the next frame must hide the stale hint");
  assert.deepEqual(childText(retained), childText(hint), "reserve the same text layout");
  assert.equal(h.cx.stopped, false, "let the terminal receive the pointer press");
  assert.equal(h.host.timers.length, timers, "redraw from the event, not a timer");
  assert.equal(h.view.model.current.selected, selected);
  assert.deepEqual(h.host.runs, []);
  assert.deepEqual(h.host.clipboard, []);
  dirty = false;
  frame.get(readerId).events.on_click({}, h.cx);
  if (dirty) frame = h.render();
  assert.equal(frame.get("jira-reader-hint").properties.invisible, undefined);
});

test("reader and list shortcuts copy links, refresh once per press and return from Options ready to continue", () => {
  for (const target of ["reader", "list"]) {
    const h = harness();
    h.view.issuesExpanded = !(target === "reader");
    const focus = target === "reader" ? h.view.readerHandle : h.view.handle;
    focus.focus();
    assert.equal(h.dispatch("y", { shift: true }), true);
    assert.deepEqual(h.host.clipboard, ["https://jira.example.test/browse/DEMO-1042"]);
    let refreshes = 0; h.view.refresh = () => refreshes++;
    assert.equal(h.dispatch("r"), true); assert.equal(refreshes, 1);
    h.view.keyDown({ ...h.key("r"), is_held: true }, h.cx);
    assert.equal(refreshes, 1, "holding R must not keep invalidating requests");
    assert.equal(h.dispatch("o"), true); assert.equal(h.view.moreOpen, true);
    h.dispatch("escape"); assert.equal(focus.is_focused(), true, target);
    h.dispatch("y"); assert.equal(h.host.clipboard.at(-1), "DEMO-1042");
  }
});

test("I swaps the list and reader without editing the query", () => {
  const h = harness();
  h.view.input.set_value("DEMO-10"); h.view.inputChanged(h.cx);
  h.view.select("DEMO-1042", h.cx);
  assert.equal(h.view.issuesExpanded, false);
  const query = h.view.input.value();
  h.view.readerHandle.focus();
  h.view.model.current.follow = true;
  assert.equal(h.dispatch("i"), true);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.view.input.is_focused(), false);
  assert.equal(h.view.typing, false);
  assert.equal(h.view.model.current.follow, false, "I pauses Follow like any browse key");
  assert.equal(h.view.input.value(), query, "I must not edit the filter");
  assert.equal(h.dispatch("i"), true);
  assert.equal(h.view.issuesExpanded, false);
  assert.equal(h.view.readerHandle.is_focused(), true);
  // The reader and the list are both tab stops while Issues is expanded. I
  // must still go to the list instead of collapsing like Escape.
  h.view.issuesExpanded = true; h.view.readerHandle.focus();
  h.view.model.current.follow = true;
  assert.equal(h.dispatch("i"), true);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.view.typing, false);
  assert.equal(h.view.model.current.follow, false, "I pauses Follow from either surface");
  assert.equal(h.view.input.value(), query);
  // A focused row action is still the list side; I reads instead of re-focusing
  // the list container.
  h.view.issuesExpanded = true; h.view.actionFocus.open.focus();
  assert.equal(h.dispatch("i"), true);
  assert.equal(h.view.issuesExpanded, false);
  assert.equal(h.view.readerHandle.is_focused(), true);
  // The native command uses the same focus-aware swap for an alternate chord.
  h.view.issuesExpanded = false; h.view.readerHandle.focus();
  h.view.handleCommand("toggle-issues", h.cx);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.handle.is_focused(), true);
});

test("I falls back to the filter when the list has no rows", () => {
  const h = harness();
  h.view.input.set_value("no fictional match"); h.view.inputChanged(h.cx);
  h.view.issuesExpanded = false; h.view.typing = false; h.view.readerHandle.focus();
  assert.equal(h.dispatch("i"), true);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.input.is_focused(), true);
  assert.equal(h.view.typing, true);
  assert.equal(h.view.input.value(), "no fictional match");
});

test("I falls back to the filter from an expanded empty list", () => {
  const h = harness();
  h.view.input.set_value("no fictional match"); h.view.inputChanged(h.cx);
  h.view.issuesExpanded = true; h.view.typing = false; h.view.handle.focus();
  assert.equal(h.view.model.rows().length, 0);
  assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.dispatch("i"), true);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.input.is_focused(), true);
  assert.equal(h.view.typing, true);
  assert.equal(h.view.input.value(), "no fictional match");
});

test("question mark opens shortcut help and Escape restores reader, list or filter through Options", () => {
  for (const target of ["reader", "list", "filter"]) {
    const h = harness();
    h.view.issuesExpanded = !(target === "reader");
    const focus = target === "reader" ? h.view.readerHandle : target === "list" ? h.view.handle : h.view.input;
    focus.focus();
    if (target === "filter") h.view.input.edit("add");
    h.view.openOptions(h.cx);
    assert.equal(h.dispatch("/", { shift: true }), true);
    assert.equal(h.view.helpTopic, "options");
    const text = childText(h.render().get(`jira-peek-help-content-${h.view.helpTopic}`));
    assert.equal(text[0], "Keyboard");
    h.dispatch("escape");
    assert.equal(h.view.moreOpen, false); assert.equal(focus.is_focused(), true, target);
    if (target === "filter") assert.equal(h.view.input.value(), "add");
  }
  const h = harness(); h.view.readerHandle.focus();
  h.view.keyDown({ key: "?", key_char: "?", keystroke: "?" }, h.cx);
  assert.equal(h.view.helpTopic, "peek");
});

test("new shortcuts leave text editing, unrelated controls, forms and host chords alone", () => {
  for (const target of ["input", "button", "setup", "fields"]) {
    const h = harness();
    if (target === "input") h.view.search(h.cx);
    else if (target === "button") h.view.actionFocus.more.focus();
    else if (target === "setup") { h.view.openSetup(h.cx); h.view.setup.base.focus(); }
    else { h.view.openFields(h.cx); h.view.fieldEditor.labels.get("summary").focus(); }
    let refreshes = 0; h.view.refresh = () => refreshes++;
    for (const k of ["r", "o", "y", "i"]) assert.equal(h.dispatch(k), false, target);
    assert.equal(h.dispatch("y", { shift: true }), false, target);
    if (target !== "button") assert.equal(h.dispatch("/", { shift: true }), false, target);
    assert.equal(refreshes, 0); assert.deepEqual(h.host.clipboard, []);
    assert.equal(h.view.helpTopic, null);
  }
  const h = harness(); h.view.readerHandle.focus();
  for (const modifier of ["control", "alt", "platform"]) for (const k of ["r", "o", "y", "i", "/"]) {
    assert.equal(h.dispatch(k, { [modifier]: true }), false);
  }
});

test("Page Up/Down move by visible issue rows without leaving the filter or list", () => {
  for (const target of ["input", "list"]) for (const height of [800, 400]) {
    const h = harness(); h.view.height = height;
    h.view.model.merge(Array.from({ length: 30 }, (_, i) => `DEMO-${2000 + i}`));
    h.view.model.select("DEMO-1042");
    h.view.search(h.cx); h.view.input.edit("DEMO-20");
    const focus = target === "input" ? h.view.input : h.view.handle; focus.focus();
    const send = key => target === "input" ? h.dispatch(key)
      : h.render().get("issue-list").events.on_key_down(h.key(key), h.cx);
    const rows = h.view.model.rows(), step = h.view.issuePageSize(h.view.model.compactSlots().length);
    h.host.virtualCount = step;
    const scrolls = []; h.view.listScroll.scroll_to_item = i => { scrolls.push(i); h.host.virtualStart = i; };
    send("pagedown"); assert.equal(h.view.model.current.selected, rows[step]);
    send("pagedown"); assert.equal(h.view.model.current.selected, rows[step * 2]);
    send("pageup"); assert.equal(h.view.model.current.selected, rows[step]);
    send("pageup"); assert.equal(h.view.model.current.selected, rows[0]);
    assert.equal(focus.is_focused(), true); assert.equal(h.view.input.value(), "DEMO-20");
    assert.equal((!h.view.issuesExpanded), false); assert.deepEqual(scrolls, [step, step * 2, step, 0]);
  }
});

test("Escape returns immediately after reading a long description", () => {
  const h = harness(); terminalFixture(h);
  const description = "Fictional description. ".repeat(30).trimEnd();
  h.view.model.details.get("DEMO-1042").description = description;
  h.view.handleCommand("peek", h.cx); panelFocus(h);
  assert.ok(readerText(h).includes(description));
  assert.equal(h.dispatch("escape"), true);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
});

test("setup Escape honors busy cancellation guard", () => {
  const h = harness(); h.view.demo = false; h.view.model.reset(); h.view.openSetup(h.cx); h.view.setup.busy = true;
  h.dispatch("escape"); assert.ok(h.view.setup); h.dispatch("f5"); assert.deepEqual(h.host.runs, []);
  h.view.setup.busy = false; h.dispatch("escape");
  assert.equal(h.view.setup, null); assert.equal(!!h.view.connectionSettings, false);
});

test("keyboard commands protect setup and return from the immediately focused filter", () => {
  const h = harness(); terminalFixture(h); h.view.handleCommand("peek", h.cx); panelFocus(h);
  h.view.toggleIssues(h.cx); assert.equal(h.view.input.is_focused(), true);
  h.view.handleCommand("peek", h.cx); assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
  h.view.openSetup(h.cx); h.host.runs = []; h.view.readerHandle.focus();
  h.view.handleCommand("peek", h.cx); h.view.handleCommand("search", h.cx);
  assert.equal(h.dispatch("enter"), false); assert.equal(h.dispatch("y"), false);
  assert.deepEqual(h.host.runs, []); assert.deepEqual(h.host.urls, []); assert.deepEqual(h.host.clipboard, []);
});

test("full keystrokes protect modified arrows even without modifier fields", () => {
  const h = harness(); h.view.readerHandle.focus();
  h.render().get("jira-peek").events.on_key_down({ key: "down", keystroke: "cmd-down" }, h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1042"); assert.equal(h.cx.stopped, false);
  h.view.toggleIssues(h.cx);
  h.render().get("issue-list").events.on_key_down({ key: "down", keystroke: "cmd-down" }, h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1042"); assert.equal(h.cx.stopped, false);
});

test("Tab delegates native traversal in reader, setup and settings without consuming host chords", () => {
  for (const screen of ["reader", "setup", "settings"]) {
    const h = harness(); h.view.readerHandle.focus();
    if (screen === "setup") h.view.openSetup(h.cx);
    if (screen === "settings") h.view.connectionSettings = true;
    assert.equal(h.dispatch("tab"), true, screen);
    assert.equal(h.dispatch("tab", { shift: true }), true, screen);
    assert.deepEqual(h.host.traversal, ["next", "previous"], screen);
    assert.equal(h.dispatch("tab", { control: true }), false, screen);
    assert.equal(h.dispatch("tab", { platform: true, shift: true }), false, screen);
    assert.deepEqual(h.host.traversal, ["next", "previous"], screen);
  }
});

test("Follow and Refresh use configurable commands, never hardcoded F2/F5", () => {
  for (const screen of ["reader", "setup", "settings"]) {
    const h = harness(); h.view.readerHandle.focus();
    if (screen === "setup") h.view.openSetup(h.cx);
    if (screen === "settings") h.view.connectionSettings = true;
    const actions = [];
    h.view.follow = () => actions.push("follow");
    h.view.refresh = () => actions.push("refresh");
    assert.equal(h.dispatch("f2"), false, screen);
    assert.equal(h.dispatch("f5"), false, screen);
    assert.deepEqual(actions, [], screen);
    h.view.handleCommand("follow", h.cx); h.view.handleCommand("refresh", h.cx);
    assert.deepEqual(actions, screen === "reader" ? ["follow", "refresh"] : [], screen);
  }
});

test("settings and loading setup keep focus inside the mounted panel", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.moreOpen = true;
  h.view.actionFocus.connection.focus();
  h.render().get("connection").events.on_click({}, h.cx);
  assert.equal(h.view.connectionSettings, true); assert.equal(h.view.moreOpen, false);
  assert.equal(h.view.actionFocus["setup-open"].is_focused(), true);
  h.render().get("setup-open").events.on_click({}, h.cx);
  assert.equal(h.view.setup.loading, true); assert.equal(h.view.connectionSettings, false);
  assert.equal(h.view.rootFocus.is_focused(), true);
  h.view.cancelSetup(h.cx);
  assert.equal(h.view.actionFocus["setup-open"].is_focused(), true);
});

test("modified Escape leaves setup and settings intact for host shortcuts", () => {
  for (const screen of ["setup", "settings"]) {
    const h = harness();
    if (screen === "setup") { h.view.demo = false; h.view.model.reset(); h.view.openSetup(h.cx); }
    else h.view.connectionSettings = true;
    for (const modifier of ["control", "alt", "shift", "platform"]) {
      assert.equal(h.dispatch("escape", { [modifier]: true }), false, modifier);
      assert.ok(h.view.setup || h.view.connectionSettings);
    }
    h.render().get("jira-peek").events.on_key_down({ key: "escape", keystroke: "ctrl-alt-shift-escape" }, h.cx);
    assert.equal(h.cx.stopped, false); assert.ok(h.view.setup || h.view.connectionSettings);
    assert.equal(h.dispatch("escape"), true);
    assert.equal(!!h.view.setup, false);
    assert.equal(!!h.view.connectionSettings, false);
  }
});

test("native control focus takes precedence over the host's retained terminal identity", () => {
  const h = harness(); terminalFixture(h);
  h.view.handleCommand("peek", h.cx);
  // Herdr can retain the same terminal context during programmatic mod focus.
  h.view.handleCommand("peek", h.cx);
  assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { pane: "p-origin" } }]);
});

test("layout terminals return by address without borrowing a model pane", () => {
  for (const modelPane of [false, true]) {
    const h = harness(); terminalFixture(h);
    h.host.focus.pane = null;
    if (!modelPane) h.host.panes = [];
    h.view.adoptSource(h.cx, false);
    h.view.handleCommand("peek", h.cx); panelFocus(h);
    h.dispatch("escape");
    assert.deepEqual(h.host.runs, [{ name: "pane.focus", args: { terminal: "t-origin" } }]);
  }
});

test("input arrows browse visible results while retaining focus and query, and clamp at edges", () => {
  const h = harness(); h.view.handleCommand("search", h.cx);
  h.view.input.edit("add");
  assert.deepEqual(h.view.model.rows(), ["DEMO-1038", "DEMO-1019"]);
  for (const [arrow, expected] of [["down", "DEMO-1019"], ["down", "DEMO-1019"], ["down", "DEMO-1019"], ["up", "DEMO-1038"], ["up", "DEMO-1038"]]) {
    assert.equal(h.dispatch(arrow), true);
    assert.equal(h.view.model.current.selected, expected);
    assert.equal(h.view.input.is_focused(), true);
    assert.equal(h.view.input.value(), "add");
    assert.equal((!h.view.issuesExpanded), false);
    assert.equal(h.view.model.current.follow, false);
    assert.ok(h.render().has(`reader-${h.view.epoch}-${h.view.model.source}-${expected}`));
    assert.ok(h.render().has("issue-list"));
  }
  h.view.input.edit("add keyboard");
  assert.equal(h.view.input.is_focused(), true);
  assert.equal(h.view.input.value(), "add keyboard");
  assert.deepEqual(h.view.model.rows(), ["DEMO-1019"]);
});

test("first arrow with an excluded selection chooses the first visible result in input and list", () => {
  for (const target of ["input", "list"]) for (const arrow of ["up", "down"]) {
    const h = harness(); h.view.handleCommand("search", h.cx); h.view.input.edit("add");
    h.view.model.select("DEMO-1042"); // Exercise a retained selection excluded by a later metadata update.
    assert.equal(h.view.model.current.selected, "DEMO-1042");
    if (target === "input") assert.equal(h.dispatch(arrow), true);
    else {
      h.view.handle.focus(); h.cx.stopped = false;
      h.render().get("issue-list").events.on_key_down(h.key(arrow), h.cx);
      assert.equal(h.cx.stopped, true);
    }
    assert.equal(h.view.model.current.selected, "DEMO-1038", `${target} ${arrow}`);
  }
});

test("empty results and modified arrows leave selection and native editing alone", () => {
  const h = harness(); h.view.handleCommand("search", h.cx); h.view.input.edit("no fictional match");
  let pumps = 0; h.view.pump = () => { pumps++; };
  for (const arrow of ["up", "down"]) h.dispatch(arrow);
  assert.equal(h.view.model.current.selected, "DEMO-1042"); assert.equal(pumps, 0);
  assert.equal(h.view.input.is_focused(), true); assert.equal(h.view.input.value(), "no fictional match");
  h.view.input.edit("add");
  const selected = h.view.model.current.selected; pumps = 0;
  for (const modifier of ["shift", "control", "alt", "platform"]) {
    assert.equal(h.dispatch("down", { [modifier]: true }), false);
  }
  for (const chord of ["shift-up", "ctrl-down", "alt-up", "cmd-down"]) {
    h.cx.stopped = false;
    h.render().get("jira-peek").events.on_key_down({ key: chord.endsWith("up") ? "up" : "down", keystroke: chord }, h.cx);
    assert.equal(h.cx.stopped, false, chord);
  }
  for (const key of ["left", "right", "home", "end", "backspace", "delete", "y", "space"]) assert.equal(h.dispatch(key), false, key);
  assert.equal(h.view.model.current.selected, selected); assert.equal(pumps, 0);
  assert.deepEqual(h.host.urls, []); assert.deepEqual(h.host.clipboard, []);
  assert.equal(h.view.input.is_focused(), true);
});

test("arrows in setup and on buttons do not browse issues", () => {
  for (const target of ["setup", "button"]) {
    const h = harness(); h.view.handleCommand("search", h.cx);
    if (target === "setup") { h.view.openSetup(h.cx); h.view.setup.base.focus(); }
    else h.view.actionFocus.open.focus();
    for (const arrow of ["up", "down"]) assert.equal(h.dispatch(arrow), false, target);
    assert.equal(h.view.model.current.selected, "DEMO-1042");
  }
});

test("input submit commits the selected visible result once, or the first visible result", () => {
  for (const visibleSelection of [true, false]) {
    const h = harness(); h.view.handleCommand("search", h.cx); h.view.input.edit("add");
    if (visibleSelection) h.view.model.select("DEMO-1019");
    let selects = 0; const select = h.view.select.bind(h.view);
    h.view.select = (...args) => { selects++; return select(...args); };
    assert.equal(h.dispatch("enter"), false);
    h.view.input.events.submit({}, h.cx);
    assert.equal(selects, 1);
    assert.equal(h.view.model.current.selected, visibleSelection ? "DEMO-1019" : "DEMO-1038");
    assert.equal(h.view.readerHandle.is_focused(), true); assert.equal(h.render().has("search"), false);
  }
});

test("Enter commits an explicit keyboard preview even when the filter also looks like an issue key", () => {
  for (const key of ["down", "pagedown"]) {
    const h = harness(); h.view.search(h.cx); h.view.input.edit("DEMO-10");
    h.dispatch(key); const selected = h.view.model.current.selected;
    assert.notEqual(selected, "DEMO-10");
    h.view.input.events.submit({}, h.cx);
    assert.equal(h.view.model.current.selected, selected);
    assert.equal(h.view.readerHandle.is_focused(), true);
    assert.equal(h.view.input.value(), "DEMO-10");
    h.view.search(h.cx); h.view.input.edit("DEMO-1026");
    h.view.input.events.submit({}, h.cx);
    assert.equal(h.view.model.current.selected, "DEMO-1026");
  }
});

test("fresh direct key and Jira URL lookups work without previewing a result and reject invalid input", () => {
  for (const [input, expected] of [["demo-1026", "DEMO-1026"], ["https://jira.example.test/browse/DEMO-1026", "DEMO-1026"]]) {
    const h = harness(); h.view.handleCommand("search", h.cx); h.view.input.edit(input);
    h.view.input.events.submit({}, h.cx);
    assert.equal(h.view.model.current.selected, expected); assert.equal(h.view.readerHandle.is_focused(), true);
  }
  for (const input of ["OTHER-123", "DEMO-oops", "https://foreign.example.test/browse/DEMO-1026"]) {
    const h = harness(); h.view.handleCommand("search", h.cx); h.view.input.edit(input);
    h.view.input.events.submit({}, h.cx);
    assert.equal(h.view.model.current.selected, "DEMO-1042"); assert.ok(h.view.lookupError);
    assert.equal(h.view.input.is_focused(), true);
  }
});

test("an undiscovered allowed key shows no matches and remains available through Enter", () => {
  for (const input of ["demo-2500", "https://jira.example.test/browse/DEMO-2500"]) {
    for (const selected of [true, false]) {
      const h = harness();
      if (!selected) { h.view.model.reset(h.view.model.config); h.view.model.useSource("fictional-empty"); }
      h.view.search(h.cx); h.view.input.edit(input);
      assert.deepEqual(h.view.model.rows(), []);
      assert.equal(h.render().has("direct-lookup"), false);
      assert.equal(childText(h.render().get("jira-peek")).includes("No matches"), true);
      assert.equal(childText(h.render().get("jira-peek")).includes("Look up"), false);
      assert.equal(h.view.model.current.keys.includes("DEMO-2500"), false);
      h.view.input.events.submit({}, h.cx);
      assert.equal(h.view.model.current.selected, "DEMO-2500");
      assert.equal((!h.view.issuesExpanded), true); assert.equal(h.view.lookupError, "");
    }
  }
});

test("a key prefix keeps matching rows without a separate lookup prompt", () => {
  const h = harness(); h.view.search(h.cx); h.view.input.edit("DEMO-10");
  assert.ok(h.view.model.rows().includes("DEMO-1038"));
  assert.equal(h.render().has("direct-lookup"), false);
  const text = childText(h.render().get("jira-peek"));
  assert.equal(text.includes("Look up"), false);
  assert.equal(text.includes("No matches"), false);
  assert.equal(h.view.model.current.keys.includes("DEMO-10"), false);
});

test("Enter accepts a unique hyphenated title match but never bypasses foreign URL validation", () => {
  const h = harness();
  h.view.model.metadata.get("DEMO-1038").summary = "NAV-S03: Catalog keyboard navigation";
  h.view.search(h.cx); h.view.input.edit("NAV-S03");
  assert.deepEqual(h.view.model.rows(), ["DEMO-1038"]);
  h.view.submit(h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1038"); assert.equal(h.view.lookupError, "");
  h.view.model.metadata.get("DEMO-1042").summary = "https://foreign.example.test/browse/DEMO-1042";
  h.view.search(h.cx); h.view.input.edit("https://foreign.example.test/browse/DEMO-1042");
  assert.deepEqual(h.view.model.rows(), []);
  assert.equal(h.render().has("direct-lookup"), false);
  h.view.submit(h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-1038"); assert.ok(h.view.lookupError);
});

test("direct search captures the latest terminal before focus moves and guards its identity", () => {
  for (const tab of ["tab-a", "tab-b"]) for (const state of ["valid", "deleted", "replaced"]) {
    const h = harness(); terminalFixture(h);
    h.host.terminals.push({ address: "t-b" });
    h.host.panes.push({ pane: "p-b", terminal: "t-b", tab });
    h.host.focus = { space: "space-a", tab, pane: "p-b", terminal: "t-b", shown: null, agent: null, cwd: null };
    h.view.handleCommand("search", h.cx); // No render between terminal A and B.
    h.host.focus = { ...h.host.focus, pane: "p-peek", terminal: null };
    h.view.handleCommand("search", h.cx); // Search inside Peek must preserve B.
    h.view.input.edit("add"); h.view.input.events.submit({}, h.cx);
    if (state === "deleted") h.host.terminals = h.host.terminals.filter(t => t.address !== "t-b");
    if (state === "replaced") h.host.panes.find(p => p.pane === "p-b").terminal = "t-replacement";
    h.dispatch("escape");
    const expected = state === "valid" || (state === "replaced" && tab === "tab-b")
      ? [{ name: "pane.focus", args: { pane: "p-b" } }]
      : tab === "tab-a" ? [{ name: "pane.focus", args: { pane: "p-origin" } }]
      : [];
    assert.deepEqual(h.host.runs, expected, `${tab} ${state}`);
  }
});

function click(h, id) {
  const node = h.render().get(id);
  assert.ok(node, `${id} is mounted`);
  assert.equal(node.properties.disabled?.[0], false, `${id} is enabled`);
  node.properties.track_focus?.[0]?.focus();
  node.events.on_click({}, h.cx); h.view.drainRowActions(h.cx);
}
function toggle(h, id, value) {
  const node = h.render().get(id);
  assert.ok(node, `${id} is mounted`);
  assert.equal(node.properties.disabled?.[0], false, `${id} is enabled`);
  node.properties.track_focus?.[0]?.focus();
  node.events.on_change(value, h.cx); h.view.drainRowActions(h.cx);
}
// Fields keeps one placement trigger per card. Open it before choosing a
// destination, as a pointer or keyboard user would.
function place(h, id, section) {
  if (!h.render().has(`field-place-${id}-${section}`)) click(h, `field-place-${id}`);
  click(h, `field-place-${id}-${section}`);
}
function openOptions(h) {
  const nodes = h.render();
  if (nodes.has("jira-peek-options")) return;
  if (nodes.has("help-back")) { click(h, "more"); return; }
  if (h.view.headerMenuOpen) { click(h, "menu-options"); return; }
  click(h, "more");
  if (h.view.headerMenuOpen) click(h, "menu-options");
}
function openHelp(h) {
  // Main-view Help is also a public command; Options and nested forms have a named entry.
  if (h.render().has("help")) click(h, "help");
  else h.view.handleCommand("help", h.cx);
}
function focusedControl(h) {
  return [...h.render()].find(([, node]) => node.properties.track_focus?.[0]?.is_focused())?.[0];
}

test("Options covers the retained reader and preserves search, selection, description and disclosures on close", () => {
  for (const close of ["back", "escape"]) {
    const h = harness();
    const description = "Fictional description that should remain available.";
    h.view.model.details.get("DEMO-1042").description = description;
    click(h, "comments-toggle"); click(h, "details-toggle");
    h.view.handleCommand("search", h.cx); h.view.input.edit("filter");
    const selected = h.view.model.current.selected, mode = (!h.view.issuesExpanded);
    openOptions(h);
    const rendered = h.render();
    for (const id of ["copy-issue", "pin", "scan", "history", "clear-list", "live-refresh", "fields", "connection", "help"]) assert.ok(rendered.has(id), id);
    for (const id of ["refresh", "copy-key", "copy-link", "clear-cache", "highlight-source"]) assert.equal(rendered.has(id), false, id);
    assert.ok(rendered.has(`reader-${h.view.epoch}-${h.view.model.source}-${selected}`), "keep the native reader mounted so its scroll state survives");
    assert.ok(Object.hasOwn(rendered.get("jira-peek-body").properties, "invisible"), "reader must not paint or participate in focus traversal beneath Options");
    assert.equal(Object.hasOwn(rendered.get("jira-peek-body").properties, "hidden"), false, "collapsing the viewport resets native scroll state");
    assert.equal(childText(rendered.get("jira-peek")).includes("Show more"), false);
    assert.deepEqual(childText(rendered.get("options-back")), ["←"]);
    assert.equal(rendered.has("hide"), false, "Options must not offer an ambiguous panel-wide close button");
    if (close === "back") click(h, "options-back"); else assert.equal(h.dispatch("escape"), true);
    assert.equal(h.view.input.value(), "filter"); assert.equal(h.view.model.current.selected, selected);
    assert.equal((!h.view.issuesExpanded), mode); assert.equal(h.view.commentsOpen, true); assert.equal(h.view.detailsOpen, true);
    assert.ok(readerText(h).includes(description));
    assert.equal(Object.hasOwn(h.render().get("jira-peek-body").properties, "invisible"), false);
    assert.equal(h.view.input.is_focused(), true);
  }
});

test("Options and Connection group their native rows under short headings", () => {
  const h = harness();
  openOptions(h);
  let nodes = h.render();
  const headings = ["actions", "terminal", "settings"].map(id => childText(nodes.get(`jira-options-group-${id}`)).join(""));
  assert.deepEqual(headings, ["Issue actions", "Terminal", "Settings"]);
  for (const id of ["copy-issue", "pin", "scan", "history", "clear-list", "live-refresh", "fields", "connection", "help"]) assert.ok(nodes.has(id), id);
  assert.equal(h.view.actionFocus["copy-issue"].is_focused(), true, "the first action still owns initial focus");
  h.view.openConnection(h.cx);
  nodes = h.render();
  assert.deepEqual([...nodes.keys()].filter(id => String(id).startsWith("settings-group-")).map(id => childText(nodes.get(id))[0]),
    ["Jira", "Local data"]);
  for (const id of ["settings-hint-setup", "settings-hint-choose", "settings-hint-reconnect", "settings-hint-clear"]) assert.ok(nodes.has(id), id);
  const config = h.view.model.config, scope = nodes.get("settings-scope");
  assert.ok(scope, "the current connection identity stays visible without credentials");
  assert.ok(childText(scope).join(" ").includes(config.base));
  assert.equal(childText(scope).join(" ").includes(config.projects.join(", ")), true);
});

test("Connection Back and Escape return one level and preserve the reader state", () => {
  for (const back of ["button", "escape"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    h.view.handleCommand("search", h.cx); h.view.input.edit("filter");
    const selected = h.view.model.current.selected;
    openOptions(h); click(h, "connection");
    assert.equal(h.render().has("jira-peek-options"), false);
    assert.ok(Object.hasOwn(h.render().get("jira-peek-body").properties, "invisible"));
    if (back === "button") click(h, "settings-back"); else assert.equal(h.dispatch("escape"), true);
    assert.ok(h.render().has("jira-peek-options"));
    assert.equal(focusedControl(h), "connection");
    assert.equal(h.view.input.value(), "filter"); assert.equal(h.view.model.current.selected, selected);
    assert.equal(h.dispatch("escape"), true); assert.equal(h.view.input.is_focused(), true);
  }
});

test("Clear cache is available in Connection with busy, focus and Back behavior", async () => {
  const h = connectionFixture();
  const config = h.view.model.config;
  const requests = [];
  h.view.bridge = (...args) => new Promise(resolve => requests.push({ args, resolve }));
  h.view.watch = () => {}; h.view.loadFieldLayout = async () => {}; h.view.adoptSource = () => {};
  const node = h.render().get("clear-cache");
  assert.ok(node);
  assert.equal(node.properties.disabled[0], false);
  node.properties.track_focus[0].focus();
  node.events.on_click({}, h.cx);
  assert.equal(h.view.clearing, true);
  assert.equal(requests[0].args[0], "clear");
  const busy = h.render().get("clear-cache");
  assert.equal(busy.properties.disabled[0], true);
  assert.equal(childText(busy)[0], "Clearing cache…");
  assert.ok(h.render().has("settings-back"));
  requests[0].resolve({ ok: true }); await nextTick();
  assert.equal(h.view.clearing, false); assert.equal(h.view.loading, true);
  assert.equal(requests[1].args[0], "config");
  assert.equal(h.render().get("settings-reconnect").properties.disabled[0], true);
  assert.equal(focusedControl(h), "settings-back");
  requests[1].resolve({ ...config, ok: true }); await nextTick();
  assert.equal(h.view.loading, false); assert.equal(h.view.error, null);
  assert.equal(h.view.connectionSettings, true);
  assert.equal(h.view.connectionMessage, "Local issue cache cleared.");
  assert.match(childText(h.render().get("jira-peek-surface")).join(" "), /Local issue cache cleared/);
  assert.ok(descendants(h.render().get("jira-peek-surface")).some(node => node.properties.role?.[0] === "status" &&
    childText(node).join(" ").includes("Local issue cache cleared")), "the completed clear reads as one status notice");
  click(h, "settings-back"); assert.ok(h.render().has("jira-peek-options"));
});

test("a failed reconnect after cache clearing replaces the success message", async () => {
  for (const throws of [false, true]) {
    const h = connectionFixture(), calls = [];
    h.view.bridge = async operation => {
      calls.push(operation);
      if (operation === "clear") return { ok: true };
      if (throws) throw new Error("FICTIONAL_RAW_FAILURE_SENTINEL");
      return { ok: false, error: "connection_failed" };
    };
    click(h, "clear-cache"); await nextTick();
    assert.deepEqual(calls, ["clear", "config"]);
    assert.equal(h.view.model.config, null); assert.equal(h.view.error, "connection_failed");
    assert.equal(h.view.loading, false); assert.equal(h.view.clearing, false);
    const nodes = h.render(), text = childText(nodes.get("jira-peek-surface")).join(" ");
    assert.match(text, /Could not reconnect/);
    assert.ok(descendants(nodes.get("jira-peek-surface")).some(node => node.properties.role?.[0] === "alert" &&
      childText(node).join(" ").includes("Could not reconnect")), "a failed reconnect reads as one alert notice");
    assert.equal(text.includes("Local issue cache cleared."), false);
    assert.equal(text.includes("FICTIONAL_RAW_FAILURE_SENTINEL"), false);
    assert.equal(nodes.get("settings-reconnect").properties.disabled[0], false);
    assert.equal(nodes.get("settings-back").properties.disabled[0], false);
  }
});

test("an older post-clear reconnect cannot overwrite a newer successful attempt", async () => {
  const h = connectionFixture(), config = h.view.model.config;
  const first = deferredResult(), second = deferredResult(); let reloads = 0;
  h.view.watch = () => {}; h.view.loadFieldLayout = async () => {}; h.view.adoptSource = () => {};
  h.view.bridge = operation => operation === "clear" ? Promise.resolve({ ok: true })
    : (++reloads === 1 ? first.promise : second.promise);
  click(h, "clear-cache"); await nextTick();
  h.view.reconnect(h.cx);
  second.resolve({ ...config, ok: true }); await nextTick();
  first.resolve({ ok: false, error: "connection_failed" }); await nextTick();
  assert.equal(h.view.connectionMessage, "Configuration loaded.");
  assert.equal(h.view.model.config.context, config.context);
  assert.equal(h.view.error, null); assert.equal(h.view.loading, false);
});

test("leaving Connection during a cache clear does not let its reload steal focus", async () => {
  const h = connectionFixture(), clear = deferredResult(), reload = deferredResult();
  h.view.bridge = operation => operation === "clear" ? clear.promise : reload.promise;
  click(h, "clear-cache"); click(h, "settings-back");
  assert.equal(h.view.connectionSettings, false);
  const focused = h.view.rootFocus.is_focused();
  clear.resolve({ ok: true }); await nextTick();
  reload.resolve({ ok: false, error: "connection_failed" }); await nextTick();
  assert.equal(h.view.connectionSettings, false);
  assert.equal(h.view.rootFocus.is_focused(), focused);
  assert.equal(h.view.actionFocus["settings-back"].is_focused(), false);
});

test("a successful cache clear keeps its own result on Connection, and a later reconnect reports the reload", async () => {
  const h = connectionFixture(), config = h.view.model.config;
  h.view.watch = () => {}; h.view.loadFieldLayout = async () => {}; h.view.adoptSource = () => {};
  h.view.bridge = async operation => operation === "clear" ? { ok: true } : { ...config, ok: true };
  click(h, "clear-cache"); await nextTick();
  assert.equal(h.view.connectionMessage, "Local issue cache cleared.",
    "the reload after a clear must not overwrite the clear it completed");
  const nodes = h.render();
  assert.ok(descendants(nodes.get("jira-peek-surface")).some(node => node.properties.role?.[0] === "status" &&
    childText(node).join(" ").includes("Local issue cache cleared")), "the result stays on the visible surface");
  assert.equal(focusedControl(h), "settings-back");
  assert.ok(childText(nodes.get("jira-focus-caption")).join(" ").includes("Back"),
    "the focused Back caption owns the footer, so the result must live on the surface");
  assert.equal(nodes.get("settings-reconnect").properties.disabled[0], false);
  click(h, "settings-reconnect"); await nextTick();
  assert.equal(h.view.connectionMessage, "Configuration loaded.", "a later deliberate reconnect reports its own reload");
  assert.equal(h.view.error, null);
});

test("disconnected Connection cannot clear a cache without a configuration", () => {
  const h = harness(); h.view.demo = false;
  openOptions(h); click(h, "connection");
  h.view.model.reset(); h.view.loading = false;
  const node = h.render().get("clear-cache");
  assert.equal(node.properties.disabled[0], true);
  assert.equal(h.view.connectionAvailability()["clear-cache"], false);
  node.events.on_click({}, h.cx);
  assert.equal(!!h.view.clearing, false);
});

test("Connection reports a failed cache clear and keeps recovery navigation usable", async () => {
  const h = connectionFixture(), result = deferredResult();
  h.view.bridge = () => result.promise;
  click(h, "clear-cache");
  assert.equal(h.render().get("settings-back").properties.disabled[0], false);
  result.reject(new Error("FICTIONAL_RAW_FAILURE_SENTINEL")); await nextTick();
  assert.equal(h.view.loading, false); assert.equal(h.view.clearing, false);
  assert.equal(h.view.connectionSettings, true);
  const nodes = h.render(), text = childText(nodes.get("jira-peek-surface")).join(" ");
  assert.match(text, /Could not clear the local issue cache/);
  assert.equal(text.includes("FICTIONAL_RAW_FAILURE_SENTINEL"), false);
  assert.equal(nodes.get("settings-reconnect").properties.disabled[0], false);
  assert.equal(nodes.get("settings-back").properties.disabled[0], false);
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.connectionSettings, false);
  assert.equal(focusedControl(h), "setup-open");
});

test("disconnected Connection exposes one setup focus target after a failed reconnect", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  openOptions(h); click(h, "connection");
  h.view.model.reset(); h.view.loading = false; h.view.error = "connection_failed";
  const rendered = h.render();
  const setupTargets = descendants(rendered.get("jira-peek"))
    .filter(node => node.properties.track_focus?.[0] === h.view.actionFocus["setup-open"]);
  assert.equal(setupTargets.length, 1, "the hidden entry must not duplicate Connection's setup action");
  assert.ok(descendants(rendered.get("jira-peek-surface")).includes(setupTargets[0]));
  assert.deepEqual(childText(rendered.get("jira-peek-body")), []);
  click(h, "settings-back");
  assert.ok(childText(h.render().get("jira-peek-body")).includes("Connect Jira") ||
    childText(h.render().get("jira-peek-body")).includes("Connection needs attention"));
  assert.equal(focusedControl(h), "setup-open");
});

test("setup Cancel and Escape return to Connection, whose Back returns to Options", () => {
  for (const cancel of ["button", "escape"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    openOptions(h); click(h, "connection"); click(h, "setup-open");
    if (cancel === "button") click(h, "setup-back"); else assert.equal(h.dispatch("escape"), true);
    assert.ok(h.render().has("settings-back")); assert.equal(focusedControl(h), "setup-open");
    click(h, "settings-back"); assert.ok(h.render().has("jira-peek-options"));
    assert.equal(focusedControl(h), "connection");
  }
});

test("direct setup Cancel and Escape return to Connect Jira", () => {
  for (const cancel of ["button", "escape"]) {
    const h = harness(); h.view.demo = false; h.view.model.reset(); h.view.loading = false;
    click(h, "setup-open");
    if (cancel === "button") click(h, "setup-back"); else assert.equal(h.dispatch("escape"), true);
    const nodes = h.render();
    assert.ok(childText(nodes.get("jira-peek")).includes("Connect Jira"));
    assert.equal(nodes.has("settings-back"), false); assert.equal(focusedControl(h), "setup-open");
  }
});

test("canceling the Connection folder picker keeps its screen and focuses its row", async () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  let resolve; h.host.folder = new Promise(r => { resolve = r; });
  h.cx.spawn = fn => { fn(h.cx); return { cancel() {} }; };
  openOptions(h); click(h, "connection"); click(h, "settings-choose");
  resolve(null); await new Promise(r => setImmediate(r));
  assert.ok(h.render().has("settings-choose")); assert.equal(focusedControl(h), "settings-choose");
  click(h, "settings-back"); assert.ok(h.render().has("jira-peek-options"));
});

test("Options toggles stay open and actions dismiss before running with visible focus", async () => {
  for (const id of ["pin", "live-refresh"]) {
    const h = harness(); await nativeFields(h); h.view.model.pinned = true;
    openOptions(h); const before = h.render().get(id).properties.pressed[0];
    toggle(h, id, !before);
    await nextTurn();
    assert.ok(h.render().has("jira-peek-options"));
    assert.equal(h.render().get(id).properties.pressed[0], !before);
  }
  for (const [id, method] of [["copy-issue", "copyIssueMarkdown"], ["scan", "scan"], ["history", "history"]]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    let called = 0; h.view[method] = () => { called++; assert.equal(h.view.moreOpen, false, id); };
    openOptions(h); click(h, id); assert.equal(called, 1, id);
    const rendered = h.render(); assert.equal(rendered.has("jira-peek-options"), false, id);
    assert.ok(focusedControl(h) || h.view.readerHandle.is_focused() || h.view.input.is_focused(), `${id} must focus a visible destination`);
    if (focusedControl(h)) assert.notEqual(rendered.get(focusedControl(h)).properties.disabled?.[0], true, id);
  }
});

test("legacy highlightSource settings load inertly without losing auto-refresh or layouts", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  const fields = structuredClone(file.connections);
  file.preferences = { autoRefresh: true, highlightSource: false };
  h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  assert.equal(h.view.live, true);
  assert.equal(h.view.highlightSource, undefined, "the retired preference does not drive the panel");
  assert.deepEqual(h.host.rendererHighlights, [], "loading preferences never decorates a terminal");
  h.view.model.merge(["DEMO-2010"]); h.view.select("DEMO-2010", h.cx); h.render();
  h.view.openOptions(h.cx); h.render();
  assert.deepEqual(h.host.rendererHighlights, [], "selection and Options never decorate a terminal");
  h.view.closeOptions(h.cx);
  h.view.toggleLive(h.cx); await nextTurn();
  const written = JSON.parse(h.host.files.get(path));
  assert.equal(written.preferences.autoRefresh, false);
  assert.equal(Object.hasOwn(written.preferences, "highlightSource"), false, "a later save drops the retired key");
  assert.deepEqual(written.connections, fields);
  assert.equal(h.host.storage.has("preferences"), false);
  h.view.openFields(h.cx); h.view.fieldEditor.labels.get("summary").set_value("Task");
  h.view.applyFields(h.cx); await nextTurn();
  assert.deepEqual(JSON.parse(h.host.files.get(path)).preferences, written.preferences);
});

test("older field files migrate UI preferences without changing their layouts", async () => {
  const h = harness(); h.view.pump = () => {};
  h.view.legacyPreferences = { live: true, highlightSource: false };
  const file = { version: 1, connections: [{ configDir: "/fictional/connection-one", base: h.view.model.config.base, fields: [] }] };
  h.host.files.set(h.view.fieldFilePath(), JSON.stringify(file));
  await nativeFields(h);
  const saved = JSON.parse(h.host.files.get(h.view.fieldFilePath()));
  assert.deepEqual(saved.preferences, { autoRefresh: true });
  assert.deepEqual(saved.connections[0].fields, []);
  assert.equal(h.view.live, true);
  assert.equal(h.view.highlightSource, undefined);
});

test("preference saves cannot overwrite a newer field edit and failed writes restore saved values", async () => {
  for (const conflict of [true, false]) {
    const h = harness(); h.view.pump = () => {}; await nativeFields(h);
    const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
    if (conflict) {
      file.connections[0].fields[0].label = "Agent edit retained";
      h.host.beforeWrite = () => h.host.files.set(path, JSON.stringify(file));
    } else h.host.fileWriteThrows = true;
    h.view.toggleLive(h.cx); await nextTurn();
    assert.equal(h.view.live, false);
    assert.equal(h.view.preferencesSaving, false);
    assert.match(h.view.preferenceError, /not saved/);
    assert.deepEqual(JSON.parse(h.host.files.get(path)), file);
  }
});

test("invalid reader preferences keep the last working settings and repair reloads them", async () => {
  const h = harness(); await nativeFields(h);
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  file.preferences.autoRefresh = "yes";
  h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  assert.equal(h.view.live, false); assert.ok(h.view.fieldFileError);
  assert.equal(h.view.optionAvailability()["live-refresh"], false);
  file.preferences.autoRefresh = true;
  h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  assert.equal(h.view.live, true); assert.equal(h.view.fieldFileError, "");
});

test("idle refresh pauses locally without writing, and file repair cannot renew its lease", async () => {
  const h = harness(); await nativeFields(h);
  let now = 1_000_000; h.view.now = () => now; h.view.lastInteraction = now;
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  file.preferences.autoRefresh = true;
  const valid = JSON.stringify(file);
  h.host.files.set(path, valid); await h.view.loadFieldLayout(h.cx);
  const timer = h.host.timers.findLast(timer => timer.ms === 60000);
  h.host.files.set(path, "{"); await h.view.loadFieldLayout(h.cx);
  now += 5 * 60000; timer.fire();
  assert.equal(h.view.live, false); assert.equal(h.view.preferenceError, "");
  assert.equal(h.view.autoRefreshPreference, true); assert.equal(h.view.idlePaused, true);
  h.host.files.set(path, valid); await h.view.loadFieldLayout(h.cx);
  assert.equal(h.view.live, false, "repairing an unrelated file error must not undo the idle pause");
  h.view.toggleLive(h.cx); await nextTurn();
  assert.equal(h.view.live, true);
});

test("idle expiry is local across two panels; remote Off/On does not resume an expired lease", async () => {
  const a = harness(), b = harness(); a.view.pump = () => {}; b.view.pump = () => {};
  b.host.files = a.host.files;
  const now = 1_000_000;
  for (const h of [a, b]) { h.view.now = () => now; h.view.lastInteraction = now; await nativeFields(h); }
  const path = a.view.fieldFilePath(), file = JSON.parse(a.host.files.get(path));
  file.preferences.autoRefresh = true; a.host.files.set(path, JSON.stringify(file));
  for (const h of [a, b]) await h.view.loadFieldLayout(h.cx);
  a.view.lastInteraction = now - 5 * 60000;
  const original = a.host.files.get(path);
  a.host.timers.findLast(timer => timer.ms === 60000).fire(); await nextTurn();
  await b.view.loadFieldLayout(b.cx);
  assert.equal(a.view.live, false); assert.equal(a.view.idlePaused, true); assert.equal(b.view.live, true);
  assert.equal(a.host.files.get(path), original);
  b.view.toggleLive(b.cx); await nextTurn(); await a.view.loadFieldLayout(a.cx);
  assert.equal(a.view.autoRefreshPreference, false); assert.equal(a.view.idlePaused, true);
  b.view.toggleLive(b.cx); await nextTurn(); await a.view.loadFieldLayout(a.cx);
  assert.equal(b.view.live, true); assert.equal(a.view.live, false); assert.equal(a.view.lastInteraction, now - 5 * 60000);
  a.view.moreOpen = true;
  assert.deepEqual(a.render().get("live-refresh").properties.pressed, [false]);
  const beforeResume = a.host.files.get(path);
  a.view.toggleLive(a.cx); await nextTurn();
  assert.equal(a.view.live, true); assert.equal(a.view.lastInteraction, now);
  assert.equal(a.host.files.get(path), beforeResume, "local resume does not write shared settings");
  a.view.toggleLive(a.cx); await nextTurn(); await b.view.loadFieldLayout(b.cx);
  assert.equal(b.view.live, false); assert.equal(JSON.parse(a.host.files.get(path)).preferences.autoRefresh, false);
});

test("inactive windows skip refreshes without consuming idle time and refresh once on return", () => {
  const h = harness(); h.view.demo = false; h.view.live = true; h.view.autoRefreshPreference = true;
  let now = 1_000_000; h.view.now = () => now; h.view.lastInteraction = now; h.view.lastLiveAttempt = 0;
  let refreshed = 0; h.view.refresh = (_cx, background) => { refreshed++; assert.equal(background, true); };
  assert.ok(h.view.model.current?.selected, "the demo fixture selects an issue");
  h.view.scheduleLive(h.cx);
  const tick = () => h.host.timers.findLast(timer => timer.ms === 60000).fire();

  h.host.windowActive = false;
  now += 10 * 60000; tick();
  assert.equal(refreshed, 0, "an unfocused window does not refresh");
  assert.equal(h.view.lastLiveAttempt, 0, "an unfocused window does not advance the attempt clock");
  assert.equal(h.view.live, true);
  assert.equal(h.view.idlePaused, false, "inactive time does not trigger the idle pause");

  h.host.windowActive = true;
  tick();
  assert.equal(refreshed, 1, "returning refreshes the stale issue once");
  assert.equal(h.view.lastLiveAttempt, now);
  assert.equal(h.view.lastInteraction, now, "returning resets the idle clock");

  now += 60000; tick();
  assert.equal(refreshed, 2, "the normal one-minute cadence still applies");
});

test("hidden windows (visible false) pause refresh like inactive ones; absent visible never pauses", () => {
  const h = harness(); h.view.demo = false; h.view.live = true; h.view.autoRefreshPreference = true;
  let now = 1_000_000; h.view.now = () => now; h.view.lastInteraction = now; h.view.lastLiveAttempt = 0;
  let refreshed = 0; h.view.refresh = () => { refreshed++; };
  h.view.scheduleLive(h.cx);
  const tick = () => h.host.timers.findLast(timer => timer.ms === 60000).fire();
  h.host.windowVisible = false;
  now += 10 * 60000; tick();
  assert.equal(refreshed, 0); assert.equal(h.view.lastLiveAttempt, 0);
  assert.equal(h.view.live, true); assert.equal(h.view.idlePaused, false);
  h.host.windowVisible = true; tick();
  assert.equal(refreshed, 1, "becoming visible refreshes the stale issue once");
  assert.equal(h.view.lastInteraction, now);
  // A host that reports no `visible` field (before 0.1.18) keeps the old behavior.
  const old = harness(); old.view.demo = false; old.view.live = true;
  let t2 = 1_000_000; old.view.now = () => t2; old.view.lastInteraction = t2;
  old.view.scheduleLive(old.cx);
  assert.equal(old.view.windowIsInactive(), false);
  t2 += 5 * 60000; old.host.timers.findLast(timer => timer.ms === 60000).fire();
  assert.equal(old.view.idlePaused, true);
});

test("JP-029: windowIsInactive pauses only on active === false or visible === false", () => {
  const h = harness();
  const check = win => { h.api.herdr.window = typeof win === "function" ? win : () => win; return h.view.windowIsInactive(); };
  assert.equal(check({ visible: false }), true);
  assert.equal(check({ active: false }), true);
  assert.equal(check({ active: true, visible: false }), true);
  assert.equal(check({ active: true, visible: true }), false);
  assert.equal(check({ active: true }), false, "a missing visible field never pauses");
  assert.equal(check({ visible: undefined }), false);
  assert.equal(check({ visible: null }), false, "only the boolean false pauses");
  assert.equal(check({ visible: 0 }), false);
  assert.equal(check({}), false);
  assert.equal(check(null), false, "a null window never pauses");
  assert.equal(check(undefined), false);
  assert.equal(check(() => { throw new Error("host failure"); }), false, "a throwing host never pauses");
});

test("mouse back button acts like the back command only when Back would act", () => {
  const h = harness();
  const press = () => { const node = h.render().get("jira-peek"); assert.equal(typeof node.mouseDown.back, "function"); node.mouseDown.back({}, h.cx); };
  assert.equal(h.render().get("jira-peek").mouseDown.forward, undefined, "forward is not bound");
  h.cx.stopped = false; press();
  assert.equal(h.cx.stopped, false, "nothing to close: the event is not consumed");
  openOptions(h); assert.equal(h.view.moreOpen, true);
  const cx = { ...h.cx, stopped: false, stop_propagation() { this.stopped = true; } };
  h.render().get("jira-peek").mouseDown.back({}, cx);
  assert.equal(cx.stopped, true, "an acting press consumes the event");
  assert.equal(h.view.moreOpen, false);
  h.view.openHelp(h.cx); assert.ok(h.view.helpTopic);
  h.view.linkPreview = { url: "https://example.invalid" };
  press(); assert.ok(h.view.helpTopic, "a link preview owns input");
  h.view.linkPreview = null;
  press(); assert.equal(h.view.helpTopic, null);
  // Older hosts that reject the button name keep the panel rendering.
  const legacy = harness(false, false, { backButtonApi: false });
  assert.doesNotThrow(() => legacy.render());
});

test("hosts without a window API keep the existing idle refresh behavior", () => {
  const h = harness(false, false, { windowApi: false }); h.view.demo = false; h.view.live = true;
  let now = 1_000_000; h.view.now = () => now; h.view.lastInteraction = now;
  h.view.scheduleLive(h.cx);
  now += 5 * 60000; h.host.timers.findLast(timer => timer.ms === 60000).fire();
  assert.equal(h.view.live, false);
  assert.equal(h.view.idlePaused, true);
});

test("preference write completion after idle expiry retains opt-in and cannot resume the local lease", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  let now = 1_000_000; h.view.now = () => now; h.view.lastInteraction = now;
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  file.preferences.autoRefresh = true; h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  let finish;
  h.host.writeFile = (path, text, expected) => new Promise(resolve => { finish = () => {
    assert.equal(h.host.files.get(path), expected); h.host.files.set(path, text); resolve();
  }; });
  h.view.savePreferences(h.cx);
  assert.equal(h.view.preferencesSaving, true);
  now += 5 * 60000; h.host.timers.findLast(timer => timer.ms === 60000).fire();
  assert.equal(h.view.live, false); finish(); await nextTurn();
  assert.equal(h.view.live, false); assert.equal(h.view.idlePaused, true);
  assert.equal(h.view.lastInteraction, now - 5 * 60000); assert.equal(h.view.preferencesSaving, false);
  assert.equal(JSON.parse(h.host.files.get(path)).preferences.autoRefresh, true);
  h.host.writeFile = null; h.view.savePreferences(h.cx); await nextTurn();
  assert.equal(JSON.parse(h.host.files.get(path)).preferences.autoRefresh, true, "unrelated preference preserves saved opt-in");
  assert.equal(h.view.live, false);
});

test("a pending Off that fails after the idle deadline cannot restore an active lease or overwrite concurrent fields", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  let now = 1_000_000; h.view.now = () => now; h.view.lastInteraction = now;
  const path = h.view.fieldFilePath(), file = JSON.parse(h.host.files.get(path));
  file.preferences.autoRefresh = true; h.host.files.set(path, JSON.stringify(file)); await h.view.loadFieldLayout(h.cx);
  let fail; h.host.writeFile = () => new Promise((_resolve, reject) => { fail = reject; });
  h.view.toggleLive(h.cx); assert.equal(h.view.live, false);
  file.connections[0].fields[0].label = "Fictional concurrent edit";
  const concurrent = JSON.stringify(file); h.host.files.set(path, concurrent);
  now += 5 * 60000; fail(new Error("fictional CAS conflict")); await nextTurn();
  assert.equal(h.host.files.get(path), concurrent); assert.equal(h.view.autoRefreshPreference, true);
  assert.equal(h.view.live, false); assert.equal(h.view.idlePaused, true); assert.equal(h.view.liveTimer, null);
  assert.equal(h.view.lastInteraction, now - 5 * 60000); assert.match(h.view.preferenceError, /not saved/);
});

test("stale preference completion after invalidation cannot renew a lease or release newer ownership", async () => {
  const h = harness(); h.view.pump = () => {}; await nativeFields(h);
  let finish; h.host.writeFile = () => new Promise(resolve => { finish = resolve; });
  h.view.toggleLive(h.cx); const timestamp = h.view.lastInteraction;
  h.view.invalidate(h.cx);
  const newerOwner = {}; h.view.preferenceSave = newerOwner;
  finish(); await nextTurn();
  assert.equal(h.view.preferenceSave, newerOwner); assert.equal(h.view.preferencesSaving, true);
  assert.equal(h.view.lastInteraction, timestamp); assert.equal(h.view.preferenceError, "");
});

test("Fields invalidation retains mounted focus, draft and stale-Apply protection without stealing terminal input", async () => {
  for (const target of ["control", "input", "help", "busy", "busy-input", "terminal"]) {
    const h = harness(); h.view.pump = () => {}; await nativeFields(h); h.view.openFields(h.cx);
    const draft = h.view.fieldEditor, input = draft.labels.get("summary");
    input.set_value("Fictional draft retained");
    let releases = 0; const release = input.release; input.release = () => { releases++; release(); };
    const terminal = h.cx.focus_handle();
    if (target === "input") input.focus();
    else if (target === "busy-input") { input.focus(); draft.busy = true; }
    else if (target === "help") h.view.openHelp(h.cx);
    else if (target === "busy") { draft.busy = true; h.view.actionFocus["fields-apply"].focus(); }
    else if (target === "terminal") terminal.focus();
    h.view.invalidate(h.cx); const nodes = h.render();
    assert.equal(h.view.fieldEditor, draft); assert.equal(input.value(), "Fictional draft retained");
    assert.equal(nodes.has("fields-back"), target !== "help");
    if (target === "input") assert.equal(input.is_focused(), true);
    else if (target === "help") { assert.equal(h.view.actionFocus["help-back"].is_focused(), true); h.view.closeHelp(h.cx); }
    else if (target === "busy" || target === "busy-input") { assert.equal(h.view.rootFocus.is_focused(), true); draft.busy = false; }
    else if (target === "terminal") assert.equal(terminal.is_focused(), true);
    else assert.equal(h.view.actionFocus["fields-back"].is_focused(), true);
    assert.equal(h.view.actionFocus["setup-open"].is_focused(), false);
    h.view.applyFields(h.cx); assert.match(draft.error, /connection changed/i);
    h.view.closeFields(h.cx); assert.equal(releases, 1); assert.equal(h.view.fieldEditor, null);
  }
});

test("TTL-zero logical body survives exclusion, auxiliary pages and hide while actions stay excluded", async () => {
  const h = harness(); h.view.model.pinned = true;
  let requests = 0; h.view.bridge = async () => { requests++; throw new Error("unexpected fictional request"); };
  await nativeFields(h);
  h.view.model.config = { ...h.view.model.config, ttl: 0 }; h.view.model.prune();
  const key = h.view.model.current.selected, body = h.view.model.details.get(key);
  assert.ok(body);
  h.view.search(h.cx); h.view.input.edit("no fictional matching row exists");
  assert.equal(h.view.issueActionKey(), null); h.view.copyIssue(false, h.cx);
  assert.equal(h.host.clipboard.length, 0); assert.equal(h.view.model.details.get(key), body);
  h.view.clearFilter(h.cx); assert.equal(h.view.model.details.get(key), body);
  h.view.openFields(h.cx); h.render(); h.view.openHelp(h.cx); h.render();
  h.view.closeHelp(h.cx); h.view.closeFields(h.cx); h.view.closeOptions(h.cx);
  h.view.hide(h.cx);
  assert.equal(h.view.model.details.get(key), body); assert.equal(requests, 0);
});

test("native InputState focus tracking requires only focus/blur events and clears on draft release", () => {
  const h = harness(); h.view.openFields(h.cx);
  const input = h.view.fieldEditor.labels.get("summary");
  delete input.is_focused; input.focus();
  assert.equal(h.view.formInputFocus, input); assert.equal(h.view.isPeekFocused(), true);
  h.view.invalidate(h.cx); assert.equal(h.view.formInputFocus, input);
  h.view.closeFields(h.cx); assert.equal(h.view.formInputFocus, null);
});

test("Fields Apply pending during invalidation retains the draft through write success and failure", async () => {
  for (const succeeds of [true, false]) {
    const h = harness(); h.view.pump = () => {}; await nativeFields(h);
    h.view.openFields(h.cx); const draft = h.view.fieldEditor;
    draft.labels.get("summary").set_value("Fictional pending draft");
    const path = h.view.fieldFilePath(), original = h.host.files.get(path);
    let settle;
    h.host.writeFile = (path, text, expected) => new Promise((resolve, reject) => { settle = () => {
      if (!succeeds) { reject(new Error("fictional delayed write failure")); return; }
      assert.equal(h.host.files.get(path), expected); h.host.files.set(path, text); resolve();
    }; });
    h.view.actionFocus["fields-apply"].focus(); h.view.applyFields(h.cx);
    assert.equal(draft.busy, true); h.view.invalidate(h.cx);
    assert.equal(h.view.rootFocus.is_focused(), true);
    settle(); await nextTurn();
    assert.equal(h.view.fieldEditor, draft); assert.equal(draft.busy, false);
    assert.equal(draft.labels.get("summary").value(), "Fictional pending draft");
    assert.equal(h.render().has("fields-back"), true); assert.equal(h.view.rootFocus.is_focused(), true);
    assert.equal(h.view.fieldFileText, original, "stale completion does not load fields into the invalidated connection");
    if (!succeeds) { assert.match(draft.error, /Could not save/); assert.equal(h.host.files.get(path), original); }
    h.view.closeFields(h.cx); assert.equal(h.view.fieldEditor, null);
  }
});

test("agent commands set Follow and source pinning idempotently and preserve an open field draft", () => {
  const h = harness(); h.view.scan = () => {}; h.view.pump = () => {};
  for (let i = 0; i < 2; i++) h.view.handleCommand("pause", h.cx);
  assert.equal(h.view.model.current.follow, false);
  for (let i = 0; i < 2; i++) h.view.handleCommand("resume", h.cx);
  assert.equal(h.view.model.current.follow, true);
  for (let i = 0; i < 2; i++) h.view.handleCommand("pin", h.cx);
  assert.equal(h.view.model.pinned, true);
  h.view.handleCommand("unpin", h.cx); assert.equal(h.view.model.pinned, false);
  h.view.handleCommand("fields", h.cx);
  h.view.fieldEditor.labels.get("summary").set_value("Keep this draft");
  let called = 0; h.view.connect = () => called++; h.view.clearCache = () => called++; h.view.history = () => called++;
  for (const command of ["reconnect", "clear-cache", "history", "resume", "connection"]) h.view.handleCommand(command, h.cx);
  assert.equal(called, 0); assert.equal(h.view.fieldEditor.labels.get("summary").value(), "Keep this draft");
  h.view.handleCommand("help", h.cx); assert.equal(h.view.helpTopic, "fields");
  h.view.handleCommand("back", h.cx); assert.equal(h.view.helpTopic, null); assert.ok(h.view.fieldEditor);
  h.view.handleCommand("back", h.cx); assert.equal(h.view.fieldEditor, null);
});

test("agent commands route existing actions without submitting terminal input", () => {
  for (const [command, method] of [["history", "history"], ["reconnect", "connect"], ["clear-cache", "clearCache"], ["open", "openIssue"], ["hide", "hide"]]) {
    const h = harness(); let called = 0; h.view[method] = () => called++;
    h.view.handleCommand(command, h.cx); assert.equal(called, 1, command);
    assert.deepEqual(h.host.runs, []);
  }
  const h = harness();
  h.view.handleCommand("issues", h.cx); assert.equal((!h.view.issuesExpanded), false);
  h.view.handleCommand("reader", h.cx); assert.equal((!h.view.issuesExpanded), true);
  h.view.handleCommand("copy-key", h.cx); assert.equal(h.host.clipboard.at(-1), h.view.model.current.selected);
  h.view.handleCommand("copy-link", h.cx); assert.match(h.host.clipboard.at(-1), /^https:\/\/jira\.example\.test\/browse\//);
  h.view.handleCommand("copy-branch", h.cx); assert.match(h.host.clipboard.at(-1), /^DEMO-\d+-[a-z0-9-]+$/);
  assert.deepEqual(h.host.runs, []);
});

test("Options arrows skip disabled rows and modified keys and global commands do not leak", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.scanning = {}; h.view.historyRead = {}; // A passive scan keeps Scan available; History is disabled.
  openOptions(h);
  h.view.actionFocus["copy-link"].focus();
  assert.equal(h.dispatch("down"), true);
  assert.equal(focusedControl(h), "copy-issue");
  h.view.actionFocus["copy-issue"].focus();
  assert.equal(h.dispatch("down"), true);
  assert.equal(focusedControl(h), "pin");
  assert.equal(h.dispatch("down"), true);
  assert.equal(focusedControl(h), "scan", "an in-flight passive scan does not disable Scan");
  assert.equal(h.dispatch("down"), true);
  assert.equal(focusedControl(h), "clear-list", "disabled History is skipped");
  h.dispatch("down"); assert.equal(focusedControl(h), "live-refresh");
  const selection = h.view.model.current.selected;
  for (const mod of ["shift", "control", "alt", "platform"]) {
    assert.equal(h.dispatch("up", { [mod]: true }), false);
    assert.equal(h.dispatch("escape", { [mod]: true }), false);
  }
  assert.equal(focusedControl(h), "live-refresh"); assert.equal(h.view.model.current.selected, selection);
  assert.equal(h.dispatch("tab"), true); assert.equal(h.dispatch("tab", { shift: true }), true);
  assert.deepEqual(h.host.traversal, ["next", "previous"]);
  let calls = 0; h.view.refresh = () => calls++; h.view.follow = () => calls++; h.view.scan = () => calls++;
  for (const command of ["refresh", "follow", "scan", "search", "peek", "copy-issue"]) h.view.handleCommand(command, h.cx);
  assert.equal(calls, 0); assert.deepEqual(h.host.clipboard, []); assert.ok(h.render().has("jira-peek-options"));
  assert.equal(h.view.model.current.selected, selection);
});

const nextTick = () => new Promise(resolve => setImmediate(resolve));

test("connection invalidation retires Options keyboard mode and restores visible focus", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  openOptions(h); h.view.actionFocus["live-refresh"].focus();
  h.view.invalidate(h.cx);
  const nodes = h.render();
  assert.equal(nodes.has("jira-peek-options"), false);
  assert.equal(h.view.moreOpen, false);
  assert.equal(focusedControl(h), "setup-open");
  assert.equal(nodes.get("setup-open").properties.disabled[0], false);
  assert.equal(h.dispatch("down"), false);
  assert.equal(focusedControl(h), "setup-open");
});

test("connection invalidation preserves active Connection and setup navigation", () => {
  for (const screen of ["connection", "setup"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    openOptions(h); click(h, "connection");
    if (screen === "setup") click(h, "setup-open");
    h.view.invalidate(h.cx);
    if (screen === "setup") {
      assert.ok(h.view.setup); click(h, "setup-back");
    }
    assert.ok(h.render().has("settings-back"), screen);
    click(h, "settings-back");
    assert.equal(focusedControl(h), "setup-open", screen);
    assert.equal(h.view.moreOpen, false);
  }
});

function deferredResult() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function connectionFixture() {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.configDir = "/fictional/config";
  h.cx.spawn = fn => { fn(h.cx); return { cancel() {} }; };
  openOptions(h); click(h, "connection");
  return h;
}

test("Options arrow navigation moves between the remaining unique actions", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  openOptions(h);
  assert.equal(h.render().get("copy-issue").properties.disabled[0], false);
  for (const [start, key, expected] of [["copy-issue", "down", "pin"], ["pin", "up", "copy-issue"], ["scan", "down", "history"]]) {
    h.render().get(start).properties.track_focus[0].focus();
    assert.equal(h.dispatch(key), true);
    assert.equal(focusedControl(h), expected, `${start} ${key}`);
  }
});

test("opening Options in demo and empty states focuses an enabled mounted control", () => {
  for (const state of ["demo", "empty"]) {
    const h = harness();
    if (state === "empty") { h.view.demo = false; h.view.model.reset(h.view.model.config); }
    openOptions(h);
    const nodes = h.render();
    assert.equal(nodes.get("copy-issue").properties.disabled[0], state === "empty", state);
    const focused = focusedControl(h);
    assert.equal(focused, state === "demo" ? "copy-issue" : "live-refresh", state);
    assert.notEqual(nodes.get(focused).properties.disabled?.[0], true, state);
  }
});

test("setup cancellation retains Connection as parent during and after failed reconnect", async () => {
  for (const phase of ["loading", "failed"]) {
    const h = connectionFixture(), result = deferredResult();
    h.view.bridge = () => result.promise;
    click(h, "settings-reconnect");
    if (phase === "failed") { result.resolve({ ok: false, error: "configuration_missing" }); await nextTick(); }
    click(h, "setup-open"); click(h, "setup-back");
    assert.ok(h.render().has("settings-back"), phase);
    assert.equal(focusedControl(h), "setup-open", phase);
    if (phase === "loading") { result.resolve({ ok: false, error: "configuration_missing" }); await nextTick(); }
    assert.ok(h.render().has("settings-back"), `${phase} after late result`);
  }
});

test("reconnect exposes enabled Back while pending, reports failure, and can retry", async () => {
  const h = connectionFixture(), first = deferredResult(), second = deferredResult();
  const pending = [first, second]; let requests = 0;
  h.view.bridge = () => pending[requests++].promise;
  click(h, "settings-reconnect");
  let nodes = h.render();
  assert.equal(focusedControl(h), "settings-back");
  assert.equal(nodes.get("settings-back").properties.disabled[0], false);
  assert.equal(nodes.get("settings-reconnect").properties.disabled[0], true);
  assert.ok(childText(nodes.get("settings-reconnect")).includes("Connecting…"));
  first.resolve({ ok: false, error: "configuration_missing" }); await nextTick();
  nodes = h.render();
  assert.match(childText(nodes.get("jira-peek")).join(" "), /Could not reconnect/i);
  assert.equal(nodes.get("settings-reconnect").properties.disabled[0], false);
  click(h, "settings-reconnect"); assert.equal(requests, 2);
  assert.equal(focusedControl(h), "settings-back");
  second.resolve({ ok: false, error: "configuration_missing" }); await nextTick();
  assert.ok(h.render().has("settings-reconnect"));
});

test("a late folder result after Back is ignored and picker errors remain visible in Connection", async () => {
  {
    const h = connectionFixture(), result = deferredResult(); h.host.folder = result.promise;
    let connections = 0; h.view.connect = () => { connections++; };
    click(h, "settings-choose"); click(h, "settings-back");
    result.resolve("/fictional/late-folder"); await nextTick();
    assert.equal(connections, 0); assert.ok(h.render().has("jira-peek-options"));
    assert.equal(focusedControl(h), "connection");
  }
  {
    const h = connectionFixture(), result = deferredResult(); h.host.folder = result.promise;
    click(h, "settings-choose"); result.reject(new Error("fictional picker error")); await nextTick();
    const nodes = h.render();
    assert.ok(nodes.has("settings-choose")); assert.equal(focusedControl(h), "settings-choose");
    assert.match(childText(nodes.get("jira-peek")).join(" "), /could not open the folder picker/i);
  }
});

test("disabled Options controls cannot dismiss the menu or perform their actions", () => {
  const h = harness(); // Demo makes these actions unavailable.
  let actions = 0;
  for (const method of ["scan", "history"]) h.view[method] = () => actions++;
  openOptions(h);
  const nodes = h.render();
  for (const id of ["scan", "history", "connection"]) {
    const node = nodes.get(id);
    assert.equal(node.properties.disabled[0], true, id);
    node.events.on_click({}, h.cx);
    assert.ok(h.render().has("jira-peek-options"), id);
  }
  const live = h.view.live, toggleNode = nodes.get("live-refresh");
  assert.equal(toggleNode.properties.disabled[0], true);
  toggleNode.events.on_change(!live, h.cx);
  assert.equal(h.view.live, live); assert.ok(h.render().has("jira-peek-options"));
  assert.equal(actions, 0); assert.equal(!!h.view.connectionSettings, false);
});

test("Help covers the retained reader and Back restores its state and filter focus", () => {
  const h = harness();
  const description = "Fictional issue description remains complete.";
  h.view.model.details.get("DEMO-1042").description = description;
  click(h, "comments-toggle"); click(h, "details-toggle");
  h.view.handleCommand("search", h.cx); h.view.input.edit("filter");
  const selected = h.view.model.current.selected, source = h.view.model.source, mode = (!h.view.issuesExpanded);
  openHelp(h);
  let nodes = h.render();
  assert.equal(h.view.helpTopic, "peek");
  assert.ok(nodes.has("jira-peek-help"));
  assert.ok(nodes.has(`reader-${h.view.epoch}-${source}-${selected}`));
  assert.ok(Object.hasOwn(nodes.get("jira-peek-body").properties, "invisible"));
  assert.equal(Object.hasOwn(nodes.get("jira-peek-body").properties, "hidden"), false);
  assert.equal(nodes.get("more").properties.disabled[0], false, "Help has a direct route to Options");
  assert.equal(nodes.has("hide"), false);
  click(h, "help-back");
  nodes = h.render();
  assert.equal(h.view.helpTopic, null); assert.equal(nodes.has("jira-peek-help"), false);
  assert.equal(h.view.input.is_focused(), true);
  assert.equal(h.view.input.value(), "filter"); assert.equal(h.view.model.current.selected, selected);
  assert.equal((!h.view.issuesExpanded), mode); assert.equal(h.view.commentsOpen, true); assert.equal(h.view.detailsOpen, true);
  assert.ok(readerText(h).includes(description));
});

test("Help returns to Issues from Options and preserves nested forms on Escape", () => {
  for (const parent of ["options", "connection", "disconnected", "setup", "empty"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    if (parent === "disconnected") h.view.model.reset();
    else if (parent === "empty") h.view.model.reset(h.view.model.config);
    else {
      openOptions(h);
      if (parent !== "options") click(h, "connection");
      if (parent === "setup") click(h, "setup-open");
    }
    const form = h.view.setup, settings = h.view.connectionSettings, more = h.view.moreOpen;
    openHelp(h);
    assert.equal(h.view.helpTopic, parent === "disconnected" ? "connection" : parent === "empty" ? "peek" : parent, parent);
    assert.ok(h.render().has("jira-peek-help"), parent);
    const back = {options: "←", connection: "Back to Connection", disconnected: "←", setup: "Back to setup", empty: "←"}[parent];
    assert.deepEqual(childText(h.render().get("help-back")), [back]);
    assert.equal(h.render().has("hide"), false, parent);
    assert.equal(h.dispatch("escape"), true, parent);
    assert.equal(h.view.helpTopic, null, parent);
    assert.equal(h.view.setup, form, parent); assert.equal(h.view.connectionSettings, settings, parent);
    assert.equal(h.view.moreOpen, parent === "options" ? false : more, parent);
    if (parent === "options") assert.equal(h.view.readerHandle.is_focused(), true);
    else if (parent === "empty") assert.equal(h.view.input.is_focused(), true);
    else assert.equal(focusedControl(h), parent === "disconnected" ? "setup-open" : "help", parent);
    if (parent === "options") assert.equal(h.render().has("jira-peek-options"), false);
    if (parent === "connection") assert.ok(h.render().has("settings-back"));
    if (parent === "setup") assert.ok(h.render().has("jira-setup-form"));
  }
});

test("Options and Help navigate directly and return to the same filtered issue view", () => {
  const h = harness();
  h.view.handleCommand("search", h.cx); h.view.input.edit("catalog");
  const selected = h.view.model.current.selected;
  openOptions(h); openHelp(h);
  assert.equal(h.view.moreOpen, false);
  assert.equal(childText(h.render().get("jira-peek")).includes("Back to Options"), false);
  openOptions(h);
  assert.equal(h.view.helpTopic, null); assert.equal(h.view.moreOpen, true);
  assert.ok(focusedControl(h));
  openHelp(h); click(h, "help-back");
  const nodes = h.render();
  assert.equal(nodes.has("jira-peek-options"), false);
  assert.equal(nodes.has("jira-peek-help"), false);
  assert.equal(h.view.input.value(), "catalog");
  assert.equal(h.view.model.current.selected, selected);
  assert.equal((!h.view.issuesExpanded), false);
  assert.equal(h.view.model.current.follow, false);
  assert.equal(nodes.has("hide"), true, "panel close belongs only to the main view");
  assert.deepEqual(h.host.runs, []); assert.deepEqual(h.host.closedOverlays, []);
});

test("Options offers named Help after its issue settings and includes it in arrow navigation", () => {
  const h = harness();
  openOptions(h);
  assert.deepEqual(childText(h.render().get("help")), ["Help", "?"]);
  h.view.actionFocus.fields.focus();
  h.dispatch("down");
  assert.equal(h.view.actionFocus.help.is_focused(), true, "disabled demo settings are skipped");
  click(h, "help");
  assert.equal(h.view.helpTopic, "options");
  click(h, "help-back");
  assert.equal(h.view.readerHandle.is_focused(), true);
});

test("Help explains every Options row under its exact visible label from either entry point", () => {
  for (const from of ["issues", "options"]) {
    const h = harness();
    openOptions(h);
    const nodes = h.render();
    const labels = Object.keys(h.view.optionAvailability()).filter(id => id !== "help").map(id => childText(nodes.get(id))[0]);
    assert.equal(labels.length, 8);
    if (from === "issues") click(h, "options-back");
    openHelp(h);
    const content = h.render().get(`jira-peek-help-content-${h.view.helpTopic}`);
    const headings = content.childNodes.map(group => childText(group)[0]);
    let previous = -1;
    for (const label of labels) {
      const position = headings.indexOf(label);
      assert.ok(position > previous, `${from}: ${label} has its own explanation in Options order`);
      previous = position;
    }
    assert.ok(Object.hasOwn(content.properties, "overflow_y_scrollbar"));
    assert.equal(childText(content).some(text => text.includes("separate from pinning an issue")), false);
    toggle(h, "help-section-keep-this-terminal", true);
    assert.ok(childText(h.render().get(`jira-peek-help-content-${h.view.helpTopic}`)).some(text => text.includes("separate from pinning an issue")));
  }
});

test("flush disclosure rows have no w_full and other row buttons keep it, also in the disabled focus wrapper", () => {
  const h = harness(); const t = h.host.theme;
  for (const id of ["flush", "plain"]) h.view.actionFocus[id] = h.cx.focus_handle();
  const flush = h.view.button("flush", "Flush", () => {}, t, { row: true, flushLeft: true });
  const plain = h.view.button("plain", "Plain", () => {}, t, { row: true });
  assert.equal(flush.properties.w_full, undefined);
  assert.deepEqual(flush.properties.ml, [-8]);
  assert.deepEqual(flush.properties.mr, [-6]);
  assert.ok(plain.properties.w_full, "normal rows keep w_full");
  assert.equal(plain.properties.ml, undefined);
  h.view.actionFocus.flush.focus();
  const wrapped = h.view.button("flush", "Flush", () => {}, t, { row: true, flushLeft: true, disabled: true });
  assert.deepEqual(wrapped.properties.ml, [-8], "the focus wrapper takes the flush margins");
  assert.deepEqual(wrapped.properties.mr, [-6]);
  assert.ok(wrapped.childNodes[0].properties.w_full, "the button fills the wrapper");
  assert.equal(wrapped.childNodes[0].properties.ml, undefined);
});

test("reader action row has no w_full, and the queued row caller keeps it", () => {
  const h = harness();
  h.view.search(h.cx);
  h.render();
  const actions = h.view.renderIssueActions(h.host.theme, false);
  assert.equal(actions.properties.w_full, undefined, "the stretching reader title fills it");
  assert.deepEqual(actions.properties.mr, [-6]);
  const title = h.render().get("jira-reader-title");
  assert.ok(title.properties.w_full && title.properties.items_center === undefined, "the reader title stretches its children");
  assert.ok(h.view.renderIssueActions(h.host.theme, true).properties.w_full, "an h_flex parent needs w_full");
});

test("keycaps share the 1.5 line height and tight containers keep the 1 line height", () => {
  const h = harness(); const t = h.host.theme;
  assert.deepEqual(h.view.keycap("K", t).properties.line_height, [1.5]);
  assert.deepEqual(h.view.keycap("K", t, true).properties.line_height, [1]);
  h.view.search(h.cx); h.view.model.current.pinnedIssueKey = "DEMO-1";
  const capOf = () => descendants(h.view.renderPinnedReturn(t, h.view.denseSplit)).find(node => childText(node).join("") === "K" && node.properties.border_1);
  // Footer heights 40 / 40 / 44 hold a 36 px button only at font 13.
  for (const [font, expected] of [[13, 1.5], [16, 1], [20, 1]]) {
    h.host.settings.ui_font_size = font; h.view.width = 400; h.view.height = 700;
    assert.deepEqual(capOf().properties.line_height, [expected], `non-dense footer at ${font}`);
  }
  for (const font of [13, 16, 20]) {
    h.host.settings.ui_font_size = font; h.view.width = 60 * font; h.view.height = 24 * font;
    assert.equal(h.view.denseSplit, true);
    assert.deepEqual(capOf().properties.line_height, [1], `dense footer at ${font}`);
  }
  h.host.settings.ui_font_size = 13;
  const focusable = harness(true);
  const hostRow = descendants(focusable.view.renderShortcuts(focusable.host.theme, false))
    .find(node => node.properties?.py?.[0] === 2 && childText(node).join("") !== "");
  assert.ok(hostRow, "the plain Help value is rendered");
  assert.deepEqual(hostRow.properties.line_height, [1.5], "plain Help values match keycap height");
});

test("Card hint keycaps use 1.5 above the dense limit and 1 below it", () => {
  for (const [font, height, expected] of [[13, 250, 1.5], [13, 230, 1], [16, 320, 1.5], [16, 280, 1], [20, 400, 1.5], [20, 350, 1]]) {
    const h = harness(); h.view.demo = false; h.host.settings.ui_font_size = font; h.view.width = 22 * font; h.view.height = height;
    assert.equal(h.view.presentation, "card", `${font}/${height}`);
    const cap = descendants(h.render().get("card-hint")).find(node => childText(node).join("") === "I" && node.properties.border_1);
    assert.deepEqual(cap.properties.line_height, [expected], `${font}/${height}`);
  }
});

test("menus share one font-scaled width, limited to the panel, with a stable header right edge", () => {
  const h = harness();
  for (const [font, width] of [[13, 184], [16, 192], [20, 228]]) {
    h.host.settings.ui_font_size = font; h.view.width = 800; h.view.height = 600;
    assert.equal(h.view.menuWidth(), width, `menu at ${font}`);
    assert.ok(h.view.menuWidth() >= [162, 188, 223][[13, 16, 20].indexOf(font)], "the label fits");
    assert.equal(h.view.headerMenuWidth(), width);
    assert.equal(h.view.rowMenuWidth(), width);
  }
  h.host.settings.ui_font_size = 20; h.view.width = 240;
  assert.equal(h.view.headerMenuWidth(), 240 - 2 * h.view.surfaceInset - 26, "header card stays inside the gutters");
  assert.equal(h.view.rowMenuWidth(), 224, "row menu is limited to width - 16");
  h.view.width = 300;
  assert.equal(h.view.headerMenuWidth(), 228, "a wide enough panel keeps the full card");
  h.view.width = 200;
  assert.equal(h.view.rowMenuWidth(), 184, "limited to width - 16");
  // Header card: fixed width, right edge anchored by the row padding.
  for (const font of [13, 16, 20]) {
    h.host.settings.ui_font_size = font; h.view.width = 700; h.view.height = 700; h.view.demo = false;
    h.view.openHeaderMenu(h.cx);
    const nodes = h.render();
    assert.deepEqual(nodes.get("jira-header-menu").properties.w, [h.view.headerMenuWidth()]);
    assert.equal(nodes.get("jira-header-menu").properties.min_w, undefined);
    assert.deepEqual(nodes.get("jira-header-menu-row").properties.pr, [h.view.surfaceInset + 26], "the right edge does not move");
    h.view.closeHeaderMenu(h.cx, false);
  }
  // Row menu: same width and the clamp keeps an 8px edge margin.
  for (const font of [13, 16, 20]) {
    const r = harness(); r.view.demo = false; r.view.pump = () => {}; r.view.issuesExpanded = true;
    r.host.settings.ui_font_size = font; r.view.width = 700; r.view.height = 700;
    const nodes = r.render();
    const edge = { position: { x: 5000, y: 120 } };
    nodes.get("row-hover-DEMO-1038").mouseDown.right(edge, r.cx);
    const menu = r.view.rowContextMenu, w = r.view.rowMenuWidth();
    assert.equal(menu.x, 700 - w - 8, `right-edge clamp at ${font}`);
    const after = r.render(), place = after.get("jira-row-context-position"), card = after.get("jira-row-context-menu");
    assert.deepEqual(place.properties.w, [w], "the positioned element keeps the menu width");
    assert.deepEqual(place.properties.left, [menu.x]); assert.deepEqual(place.properties.top, [menu.y]);
    assert.ok(place.properties.absolute);
    assert.deepEqual(place.childNodes, [card], "the card is the only child of the positioned element");
    for (const name of ["overflow_y_scrollbar", "overflow_scroll", "max_h"]) assert.equal(place.properties[name], undefined, `positioned: no ${name}`);
    for (const name of ["absolute", "left", "top", "right", "bottom"]) assert.equal(card.properties[name], undefined, `card: no ${name}`);
    assert.ok(card.properties.overflow_y_scrollbar, "the card scrolls");
    assert.ok(card.properties.w_full, "the card fills the positioned width");
    assert.deepEqual(card.properties.max_h, [Math.max(120, r.view.height - menu.y - 8)], "max_h uses the menu's y");
    assert.equal(typeof card.mouseDown.left, "function", "left presses stop on the card");
    assert.equal(typeof card.mouseDown.right, "function", "right presses stop on the card");
    assert.deepEqual(place.mouseDown, {}, "the positioned element handles no presses");
    assert.ok(descendants(after.get("jira-row-context-backdrop")).includes(card));
  }
});

test("non-dense Split gives the rail and reader rows equal min_h and h values and one top padding; dense Split and Stack are unchanged", () => {
  const parentOf = (nodes, child) => descendants(nodes.get("jira-peek")).find(node => node.childNodes?.includes(child));
  for (const font of [13, 16, 20]) {
    for (const [label, height, dense] of [["normal", 41 * font, false], ["compact", 30 * font, false], ["dense", 24 * font, true]]) {
      const h = harness(); h.view.demo = false; h.host.settings.ui_font_size = font;
      h.view.width = 60 * font; h.view.height = height; h.view.issuesExpanded = true;
      assert.equal(h.view.presentation, "split"); assert.equal(h.view.denseSplit, dense);
      assert.equal(h.view.compactChrome, label !== "normal");
      const nodes = h.render();
      const nav = nodes.get("jira-navigation"), rail = parentOf(nodes, nav), title = nodes.get("jira-reader-title");
      const actions = nodes.get("jira-issue-actions");
      const tag = `${label} at ${font}`;
      assert.deepEqual(rail.properties.py, [h.view.compactChrome ? 4 : 8], tag);
      if (dense) {
        assert.equal(nav.properties.min_h, undefined, tag + " keeps its rail row");
        assert.deepEqual(title.properties.pt, [0], tag + " keeps its title padding");
        continue;
      }
      assert.deepEqual(nav.properties.min_h, [h.view.resultHeaderHeight], tag);
      assert.deepEqual(actions.properties.h, [h.view.resultHeaderHeight], tag);
      assert.deepEqual(title.properties.pt, rail.properties.py, tag + " shares one top padding");
      assert.deepEqual(title.properties.pb, [6], tag + " keeps the focus ring clear of the hairline");
      // This compares declared min_h with h; it proves equal inputs, not the painted centre.
      assert.equal(rail.properties.py[0] + nav.properties.min_h[0] / 2, title.properties.pt[0] + actions.properties.h[0] / 2, tag + ": both sides declare the same top padding and row height");
    }
    const stack = harness(); stack.view.demo = false; stack.host.settings.ui_font_size = font;
    stack.view.width = 30 * font; stack.view.height = 45 * font; stack.view.issuesExpanded = false;
    assert.equal(stack.view.presentation, "stack");
    const stackNodes = stack.render();
    if (stackNodes.has("jira-reader-title")) assert.deepEqual(stackNodes.get("jira-reader-title").properties.pt, [2], "Stack keeps pt 2");
    assert.ok(stackNodes.has("jira-navigation"), `Stack mounts its navigation row at ${font}`);
    assert.equal(stackNodes.get("jira-navigation").properties.min_h, undefined, `Stack navigation row keeps its height at ${font}`);
    assert.deepEqual(parentOf(stackNodes, stackNodes.get("jira-navigation")).properties.py, [8], `Stack keeps py 8 at ${font}`);
  }
});

test("the resize strip is the last child of the list surface, just below the list, in every Stack state", () => {
  const stackHarness = () => {
    const h = harness(); h.view.model.merge(Array.from({ length: 12 }, (_, i) => `DEMO-${3000 + i}`));
    h.view.width = 400; h.view.height = 700; h.view.search(h.cx);
    return h;
  };
  const check = (h, tag) => {
    const nodes = h.render(), list = nodes.get("issue-list"), grip = nodes.get("jira-list-resize");
    assert.ok(grip, tag);
    assert.equal(list.childNodes.at(-1), grip, `${tag}: last child of issue-list`);
    assert.equal(descendants(nodes.get("jira-compact-results")).includes(grip), false, `${tag}: not inside the clipped list`);
    assert.deepEqual(grip.properties.top, [nodes.get("jira-compact-results").properties.h[0]], `${tag}: top equals the list height`);
    assert.equal(list.childNodes[0], nodes.get("jira-compact-results"), `${tag}: the list starts at y 0 of the surface`);
    assert.equal(grip.properties.bottom, undefined, tag);
    assert.deepEqual(grip.properties.h, [6]);
    assert.equal(grip.properties.accessibility_label[0], "Resize issue list");
    assert.ok(grip.events.on_mouse_down);
    return { nodes, grip };
  };
  const h = stackHarness();
  assert.ok(h.view.model.current.selected);
  check(h, "reader selected");
  // A live drag moves the strip with the dragged height.
  const { nodes, grip } = check(h, "before drag");
  const before = grip.properties.top[0];
  grip.events.on_mouse_down({ position: { x: 200, y: 200 } }, h.cx);
  nodes.get("jira-peek").events.on_mouse_move({ position: { x: 200, y: 200 - h.view.issueRowHeight } }, h.cx);
  const during = check(h, "during drag");
  assert.equal(during.grip.properties.top[0], h.view.listResize.height);
  assert.notEqual(during.grip.properties.top[0], before);
  nodes.get("jira-peek").events.on_mouse_up({}, h.cx);
  // Filtered-out selection keeps the strip.
  const f = stackHarness(); const selected = f.view.model.current.selected;
  f.view.model.filter(f.view.model.rows().find(key => key !== selected));
  if (f.view.model.rows().includes(selected)) f.view.model.filter("DEMO-3011");
  assert.equal(f.view.model.rows().includes(selected), false);
  check(f, "filtered-out selection");
  // No selection: the space below the list holds only the message, not a control.
  const n = stackHarness(); n.view.model.current.selected = null;
  const noSel = check(n, "no selection");
  // singleScroll: short panel.
  const single = stackHarness(); single.view.height = 360;
  check(single, "singleScroll");
  for (const [label, setup] of [
    ["collapsed list", x => { x.view.issuesExpanded = false; }],
    ["empty list", x => { x.view.model.current.keys = []; }],
    ["Split", x => { x.view.width = 800; x.view.height = 500; }],
    ["Card", x => { x.view.width = 300; x.view.height = 250; }],
    ["Guard", x => { x.view.width = 200; x.view.height = 150; }],
  ]) {
    const x = stackHarness(); setup(x);
    assert.equal(x.render().has("jira-list-resize"), false, `no strip in ${label}`);
  }
});

test("Options Help puts More shortcuts in the unlabelled intro, before Settings", () => {
  const h = harness();
  openOptions(h); openHelp(h);
  assert.equal(h.view.helpTopic, "options");
  const content = h.render().get("jira-peek-help-content-options");
  const entries = content.childNodes.map(node => childText(node)[0]);
  const expected = ["Keyboard", "More shortcuts", "Issue actions", "Copy as Markdown", "Pin and return",
    "Terminal", "Keep this terminal", "Scan screen", "Read history", "Clear list", "Settings", "Auto-refresh issue",
    "Fields", "Connection", "Reading", "Issues", "Open in Jira", "Following / Paused", "Keyboard browsing", "Window sizes",
    "Workspace sources"];
  assert.deepEqual(entries.filter(text => text !== undefined), expected);
  assert.equal(entries[0], "Keyboard");
  assert.ok(entries.indexOf("More shortcuts") < entries.indexOf("Issue actions"), "More shortcuts joins the intro");
  assert.ok(entries.indexOf("More shortcuts") < entries.indexOf("Settings"), "More shortcuts is not below Settings");
  assert.ok(entries.indexOf("Auto-refresh issue") === entries.indexOf("Settings") + 1);
  assert.deepEqual(h.view.helpSections("peek").slice(0, 2).map(([title]) => title),
    ["Keyboard", "More shortcuts"], "the peek topic keeps its order");
});

test("Done-group status dots are hollow rings and every other group stays filled", () => {
  const h = harness();
  Object.assign(h.host.theme, { info: "#7aa2f7", success: "#9ece6a", working: "#fabd2f", done: "#c0caf5", blocked: "#f7768e" });
  const dotOf = status => {
    const dots = descendants(h.view.statusLabel(status, h.host.theme)).filter(node => node.properties?.size?.[0] === 7);
    assert.equal(dots.length, 1, status);
    return dots[0];
  };
  for (const status of ["Done", "Closed", "Resolved"]) {
    const dot = dotOf(status);
    assert.ok(dot, status);
    assert.deepEqual(dot.properties.size, [7]);
    assert.ok(Object.hasOwn(dot.properties, "border_2"), `${status} draws a 2px border`);
    assert.deepEqual(dot.properties.border_color, ["#9ece6a"], `${status} keeps the success colour`);
    assert.equal(dot.properties.bg, undefined, `${status} has no fill`);
  }
  for (const [status, color] of [["In progress", "#7aa2f7"], ["In review", "#fabd2f"], ["Blocked", "#f7768e"], ["To do", h.host.theme.muted]]) {
    const dot = dotOf(status);
    assert.deepEqual(dot.properties.size, [7]);
    assert.deepEqual(dot.properties.bg, [color], status);
    assert.equal(Object.hasOwn(dot.properties, "border_2"), false, `${status} has no ring`);
    assert.equal(dot.properties.border_color, undefined);
  }
  // Legacy theme: done keeps its older role as the ring colour.
  for (const key of ["success", "info"]) delete h.host.theme[key];
  assert.deepEqual(dotOf("Done").properties.border_color, ["#c0caf5"]);
});

test("Help opens collapsed, reveals only the chosen explanation and can close it again", () => {
  const h = harness(); openHelp(h);
  const bodies = () => [...h.render().keys()].filter(id => id.startsWith("help-section-") && id.endsWith("-body"));
  assert.deepEqual(bodies(), []);
  toggle(h, "help-section-keyboard", true);
  assert.deepEqual(bodies(), ["help-section-keyboard-body"]);
  assert.equal(h.view.actionFocus["help-section-keyboard"].is_focused(), true);
  assert.equal(h.dispatch("enter"), false, "native toggle owns keyboard activation");
  assert.equal(h.dispatch("space"), false);
  toggle(h, "help-section-copy-as-markdown", true);
  assert.deepEqual(bodies(), ["help-section-copy-as-markdown-body"]);
  assert.equal(h.render().get("help-section-keyboard").properties.pressed[0], false);
  assert.equal(h.render().get("help-section-copy-as-markdown").properties.accessibility_label[0], "Hide Copy as Markdown help");
  toggle(h, "help-section-copy-as-markdown", false);
  assert.deepEqual(bodies(), []);
  toggle(h, "help-section-scan-screen", true);
  click(h, "help-back"); openHelp(h);
  assert.deepEqual(bodies(), [], "each visit starts with the compact topic list");
});

test("Help keeps every shortcut and copy-safety guidance without retired topics", () => {
  const h = harness(); openHelp(h);
  assert.equal(h.render().has("help-section-highlight-source"), false);
  toggle(h, "help-section-keyboard", true);
  const core = childText(h.render().get("jira-shortcuts")).join(" ");
  toggle(h, "help-section-issues", true);
  assert.match(childText(h.render().get("jira-peek-help")).join(" "), /PgUp\/PgDn page results/);
  toggle(h, "help-section-more-shortcuts", true);
  let text = childText(h.render().get("jira-peek-help")).join(" ");
  const more = childText(h.render().get("jira-more-shortcuts")).join(" ");
  for (const fragment of ["Find an issue", "Choose an issue", "Read in Peek", "Issues list / reader", "Pin / return",
    "Copy key / link", "Copy branch name", "Copy as Markdown", "Back / leave"]) assert.ok(core.includes(fragment), fragment);
  for (const fragment of ["Open in Jira", "Comments / details", "Select / copy text",
    "Refresh", "Follow / next unread", "Focus the filter", "Next / previous control", "Options / keys",
    "Page the issue list", "First / last result"]) assert.ok(more.includes(fragment), fragment);
  for (const fragment of ["Copy key / link", "Copy branch name", "Copy as Markdown", "Issues list / reader"])
    assert.equal(more.includes(fragment), false, `${fragment} appears once`);
  for (const fragment of ["Open in Jira", "Page the issue list", "Comments / details"])
    assert.equal(core.includes(fragment), false, `${fragment} appears once`);
  toggle(h, "help-section-copy-as-markdown", true);
  text = childText(h.render().get("jira-peek-help")).join(" ");
  assert.match(text, /Do not paste it into a shell/);
  assert.match(text, /262,144/);
  assert.match(text, /Hidden fields/);
  toggle(h, "help-section-keep-this-terminal", true);
  text = childText(h.render().get("jira-peek-help")).join(" ");
  assert.match(text, /separate from pinning an issue/);
});

test("Help lists each shortcut once and keeps advanced keys under More shortcuts", () => {
  const h = harness(true), t = h.host.theme;
  const labels = more => descendants(h.view.renderShortcuts(t, more))
    .filter(node => node.properties.role?.[0] === "group")
    .map(node => node.properties.accessibility_label[0].split(":")[0]);
  const core = labels(false), advanced = labels(true);
  assert.equal(core.length, 10);
  assert.equal(advanced.length, 12);
  assert.equal(new Set([...core, ...advanced]).size, 22, "no chord appears in both sections");
  for (const label of ["Issues list / reader", "Copy key / link", "Copy branch name", "Copy as Markdown", "Pin / return"]) assert.ok(core.includes(label), label);
  for (const label of ["Issue actions", "Linked issues", "Open in Jira", "Comments / details", "Refresh", "Page the issue list", "First / last result"]) assert.ok(advanced.includes(label), label);
  assert.equal(core.includes("Open in Jira"), false);
  assert.equal(advanced.includes("Copy key / link"), false);
  const topics = h.view.helpSections("peek").map(([title]) => title);
  assert.equal(topics.includes("Keyboard scrolling"), false, "scrolling guidance lives under Issues");
  assert.ok(topics.includes("Pin and return"), "one pin topic replaces two rows");
  assert.ok(h.view.helpSections("peek").find(([title]) => title === "Issues")[1].includes("PgUp/PgDn page results"));
});

test("More shortcuts lists the user's Herdr bindings", () => {
  const h = harness(true);
  h.host.keys = [
    { section: "mod:jira-peek", keys: "f5", action: "jira-peek.refresh" },
    { section: "mod:jira-peek", keys: "f5", action: "jira-peek.refresh" },
    { section: "mod:jira-peek", keys: "alt-2", action: "jira-peek.source-mine" },
    { section: "mod:jira-peek", keys: "cmd-alt-i", action: "jira-peek.toggle-issues" },
    { section: "mod:jira-peek", keys: "f6", action: "jira-peek.focus" },
    { section: "mod:jira-peek", keys: "f7", action: "jira-peek.peek" },
    { section: "mod:jira-peek", keys: "f4", action: "jira-peek.follow" },
    { section: "mod:jira-peek", keys: "f8", action: "pane.go:left" },
    { section: "terminal", keys: "f9", action: "jira-peek.refresh" },
    { section: "global", keys: "cmd-alt-left", action: "pane.go:left" },
  ];
  openHelp(h);
  toggle(h, "help-section-more-shortcuts", true);
  const nodes = h.render();
  const block = childText(nodes.get("jira-herdr-bindings")).join(" ");
  assert.ok(block.includes("Your bindings"));
  for (const fragment of ["f5", "Refresh issue", "alt-2", "My work source", "cmd-alt-i", "Issues list / reader", "Take keyboard focus", "Focus Peek", "f4", "Toggle Follow"]) assert.ok(block.includes(fragment), fragment);
  assert.equal(block.includes("f9"), false, "only mod:jira-peek bindings are listed");
  assert.equal(block.includes("f8"), false, "a mod-scoped non-Peek action is not a Peek binding");
  assert.equal(block.includes("cmd-alt-left"), false, "global chords stay out of the mod binding list");
  const rows = descendants(nodes.get("jira-herdr-bindings")).filter(node => node.properties.role?.[0] === "group");
  assert.equal(rows.length, 6, "duplicate action + chord entries collapse");
  const names = rows.map(node => node.properties.accessibility_label?.[0]);
  assert.equal(names.length, new Set(names).size, "distinct commands keep distinct accessible names");
  assert.ok(names.every(Boolean));
  h.host.keys = [{ section: "mod:jira-peek", keys: "f10", action: "jira-peek.constructor" }];
  assert.equal(h.view.herdrBindings()[0].label, "constructor", "unknown commands cannot hit Object prototypes");
  const empty = harness(true);
  openHelp(empty);
  toggle(empty, "help-section-more-shortcuts", true);
  assert.equal(empty.render().has("jira-herdr-bindings"), false, "no block without user bindings");
});

test("Help renders without the host keys API", () => {
  const h = harness(true, false, { keysApi: false });
  openHelp(h);
  toggle(h, "help-section-more-shortcuts", true);
  const nodes = h.render();
  assert.ok(nodes.has("jira-peek-help"));
  assert.equal(nodes.has("jira-herdr-bindings"), false);
});

test("nested Help uses the same collapsed topics and preserves its form draft", () => {
  const h = harness(); h.view.openFields(h.cx);
  h.view.fieldEditor.labels.get("summary").set_value("Fictional draft label");
  const editor = h.view.fieldEditor; openHelp(h);
  assert.equal(h.render().has("help-section-place-fields-body"), false);
  toggle(h, "help-section-place-fields", true);
  assert.ok(h.render().has("help-section-place-fields-body"));
  h.dispatch("escape");
  assert.equal(h.view.fieldEditor, editor);
  assert.equal(editor.labels.get("summary").value(), "Fictional draft label");
});

test("setup Help preserves form values and pending inspection cannot take focus", async () => {
  const h = connectionFixture(), result = deferredResult();
  h.view.setupHelper = () => result.promise;
  click(h, "setup-open");
  const form = h.view.setup;
  form.token.set_value("fictional-token");
  openHelp(h);
  const focusBefore = focusedControl(h);
  result.resolve({ revision: "fictional-revision", settings: { base: "https://example.invalid", email: "person@example.invalid", projects: "FICTION", cloudId: "fictional-cloud" } });
  await nextTick();
  assert.equal(h.view.helpTopic, "setup"); assert.equal(focusedControl(h), focusBefore);
  assert.equal(form.base.is_focused(), false);
  const values = [form.base, form.email, form.token, form.projects, form.cloudId].map(input => input.value());
  assert.equal(form.token.value(), "fictional-token");
  click(h, "help-back");
  assert.equal(h.view.setup, form); assert.equal(form.scoped, true);
  assert.deepEqual([form.base, form.email, form.token, form.projects, form.cloudId].map(input => input.value()), values);
  assert.equal(focusedControl(h), "help");
});

test("Help isolates reader commands while preserving native traversal and modified chords", () => {
  const h = harness(); terminalFixture(h); h.view.handleCommand("peek", h.cx); panelFocus(h);
  const selected = h.view.model.current.selected, follow = h.view.model.current.follow;
  openHelp(h);
  for (const modifier of ["shift", "control", "alt", "platform"]) {
    assert.equal(h.dispatch("escape", { [modifier]: true }), false);
    assert.equal(h.view.helpTopic, "peek");
  }
  assert.equal(h.dispatch("tab"), true); assert.equal(h.dispatch("tab", { shift: true }), true);
  assert.deepEqual(h.host.traversal, ["next", "previous"]);
  for (const key of ["/", "down", "y"]) h.dispatch(key);
  for (const command of ["refresh", "follow", "scan", "search", "peek"]) h.view.handleCommand(command, h.cx);
  assert.equal(h.view.helpTopic, "peek"); assert.equal(h.view.model.current.selected, selected);
  assert.equal(h.view.model.current.follow, follow); assert.equal(h.view.typing, false);
  assert.deepEqual(h.host.runs, []); assert.deepEqual(h.host.clipboard, []); assert.deepEqual(h.host.urls, []);
  assert.equal(h.dispatch("escape"), true); assert.equal(h.view.readerHandle.is_focused(), true);
});

test("connection invalidation does not steal focus from Help", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  openHelp(h);
  const focusBefore = focusedControl(h);
  h.view.invalidate(h.cx);
  assert.equal(h.view.helpTopic, "peek"); assert.ok(h.render().has("jira-peek-help"));
  assert.equal(focusedControl(h), focusBefore);
  assert.deepEqual(childText(h.render().get("help-back")), ["←"]);
  click(h, "help-back"); assert.equal(focusedControl(h), "setup-open");
});

test("pending folder results cannot focus Connection controls behind Help", async () => {
  for (const outcome of ["cancel", "error", "selected"]) {
    const h = connectionFixture(), picker = deferredResult();
    h.host.folder = picker.promise;
    h.view.bridge = async () => ({ok: false, error: "configuration_missing"});
    click(h, "settings-choose"); openHelp(h);
    const focusBefore = focusedControl(h);
    if (outcome === "error") picker.reject(new Error("fictional picker failure"));
    else picker.resolve(outcome === "selected" ? "/fictional/other-config" : null);
    await nextTick();
    assert.equal(h.view.helpTopic, "connection", outcome);
    assert.equal(focusedControl(h), focusBefore, outcome);
    assert.deepEqual(childText(h.render().get("help-back")), ["Back to Connection"]);
    click(h, "help-back"); assert.equal(h.view.connectionSettings, true);
  }
});

test("busy setup disables Help and openHelp cannot alter the form", () => {
  const h = harness(); h.view.demo = false; h.view.model.reset(); h.view.openSetup(h.cx);
  const form = h.view.setup; form.token.set_value("fictional-token"); form.busy = true;
  assert.equal(h.render().get("help").properties.disabled[0], true);
  h.view.openHelp(h.cx);
  assert.equal(h.view.helpTopic, null); assert.equal(h.view.setup, form);
  assert.equal(form.token.value(), "fictional-token"); assert.equal(h.render().has("jira-peek-help"), false);
});

test("only setup and connection Help offer the fixed API token guide URL", () => {
  const guide = "https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/";
  for (const topic of ["peek", "options", "connection", "setup"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    if (topic !== "peek") openOptions(h);
    if (topic === "connection" || topic === "setup") click(h, "connection");
    if (topic === "setup") { click(h, "setup-open"); h.view.setup.token.set_value("fictional-token"); }
    openHelp(h);
    assert.equal(h.render().has("help-token-link"), false);
    if (topic === "connection" || topic === "setup") {
      toggle(h, topic === "setup" ? "help-section-connection-details" : "help-section-choose-a-connection", true);
    }
    const link = h.render().get("help-token-link");
    if (topic === "connection" || topic === "setup") {
      assert.ok(link, topic); assert.ok(childText(link).includes("API token guide ↗"));
      click(h, "help-token-link"); assert.deepEqual(h.host.urls, [guide]);
      assert.equal(h.view.helpTopic, topic);
    } else assert.equal(link, undefined, topic);
  }
});

test("disclosure shortcuts reveal their controls, honor field placement, and keep Escape focused", () => {
  const h = harness(); h.render(); h.view.readerHandle.focus();
  assert.equal(h.dispatch("d"), true);
  assert.equal(h.view.detailsOpen, true);
  assert.equal(h.view.actionFocus["details-toggle"].is_focused(), true);
  h.dispatch("escape");
  assert.equal(h.view.detailsOpen, false);
  assert.equal(h.view.readerHandle.is_focused(), true);
  h.view.currentFieldLayout().fields.find(field => field.id === "comments").section = "details";
  assert.equal(h.dispatch("c"), true);
  assert.equal(h.view.detailsOpen, true);
  assert.equal(h.view.commentsOpen, true);
  assert.equal(h.view.actionFocus["comments-toggle"].is_focused(), true);
  assert.ok(childText(h.render().get("jira-details-fields")).includes("Comments (1)"));
  h.dispatch("escape");
  h.view.currentFieldLayout().fields.find(field => field.id === "comments").section = "hidden";
  h.dispatch("c");
  assert.equal(h.view.commentsOpen, false);
  assert.equal(h.view.readerHandle.is_focused(), true);
});

test("follow and unread shortcuts preserve deliberate reading and ignore key repeats", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.scan = () => {}; h.view.pump = () => {};
  h.view.readerHandle.focus(); h.view.model.browse();
  assert.equal(h.dispatch("f"), true); assert.equal(h.view.model.current.follow, true);
  h.view.keyDown({ ...h.key("f"), is_held: true }, h.cx);
  assert.equal(h.view.model.current.follow, true);
  h.dispatch("f"); assert.equal(h.view.model.current.follow, false);
  h.view.model.filter("catalog"); h.view.syncInput();
  h.view.model.merge(["DEMO-3101", "DEMO-3102"]);
  h.dispatch("n");
  assert.equal(h.view.model.current.selected, "DEMO-3101");
  assert.deepEqual([...h.view.model.current.unseen], ["DEMO-3102"]);
  assert.equal(h.view.model.current.follow, false);
  assert.equal(h.view.model.current.query, "catalog");
  h.view.keyDown({ ...h.key("n"), is_held: true }, h.cx);
  assert.equal(h.view.model.current.selected, "DEMO-3101");
});

test("new reading shortcuts do not change typed text, drafts, excluded selections, or host chords", () => {
  for (const target of ["search", "fields", "setup"]) {
    const h = harness();
    if (target === "search") h.view.search(h.cx);
    if (target === "fields") h.view.openFields(h.cx);
    if (target === "setup") h.view.openSetup(h.cx);
    for (const key of ["c", "d", "f", "n"]) assert.equal(h.dispatch(key), false, target);
    assert.equal(h.view.commentsOpen, false); assert.equal(h.view.detailsOpen, false);
  }
  const h = harness(); h.view.readerHandle.focus();
  for (const modifier of ["shift", "control", "alt", "platform"]) {
    for (const key of ["c", "d", "f", "n"]) {
      if (modifier === "platform" && key === "f") continue; // Existing native Find shortcut.
      assert.equal(h.dispatch(key, { [modifier]: true }), false);
    }
  }
  h.view.search(h.cx); h.view.input.edit("no fictional match"); h.view.handle.focus();
  h.dispatch("c"); h.dispatch("d");
  assert.equal(h.view.commentsOpen, false); assert.equal(h.view.detailsOpen, false);
});

test("keyboard paging pauses Follow before native scrolling without swallowing the key", () => {
  const h = harness(true); h.view.readerHandle.focus();
  const selected = h.view.model.current.selected;
  for (const key of ["pageup", "pagedown", "home", "end", "space"]) {
    h.view.model.current.follow = true; h.cx.stopped = false;
    h.render().get(`reader-${h.view.epoch}-${h.view.model.source}-${selected}`).events.on_key_down(h.key(key), h.cx);
    assert.equal(h.view.model.current.follow, false, key);
    assert.equal(h.cx.stopped, false, "native pane still handles movement");
    h.view.model.merge(["DEMO-3200"]);
    assert.equal(h.view.model.current.selected, selected);
  }
});

test("shortcut help opens directly, navigates topics with arrows, and returns to the reading focus", () => {
  const h = harness(true); h.view.readerHandle.focus();
  h.dispatch("/", { shift: true });
  assert.equal(h.view.helpExpanded, "Keyboard");
  assert.ok(h.render().has("jira-shortcuts"));
  for (const label of ["Find an issue", "Read in Peek", "Back / leave", "Pin / return", "Issues list / reader", "Copy branch name", "Copy as Markdown", "Enter Peek"]) {
    assert.ok(childText(h.render().get("jira-shortcuts")).includes(label), label);
  }
  assert.equal(childText(h.render().get("jira-shortcuts")).includes("Open in Jira"), false, "advanced keys stay under More shortcuts");
  assert.ok(childText(h.render().get("jira-shortcuts")).includes("Host pane chord"));
  assert.equal(childText(h.render().get("jira-shortcuts")).join(" ").includes("Letter keys stay"), false, "no footer note under the shortcut rows");
  assert.ok(h.view.helpSections().find(([title]) => title === "Keyboard browsing")[1].includes("⌘⌥→ on macOS"), "the macOS chord stays in Help");
  const shortcutRows = descendants(h.render().get("jira-shortcuts"))
    .filter(node => node.properties.role?.[0] === "group");
  assert.equal(shortcutRows.length, 10);
  assert.ok(shortcutRows.every(node => node.properties.accessibility_label?.[0]),
    "every shortcut row keeps a group role and an accessible name");
  assert.equal(childText(h.render().get("jira-shortcuts")).includes("Comments / details"), false);
  assert.equal(h.render().has("jira-more-shortcuts"), false);
  h.dispatch("down");
  assert.equal(h.view.actionFocus["help-section-keyboard"].is_focused(), true);
  h.dispatch("end");
  const last = h.view.helpSections().at(-1)[0];
  assert.equal(h.view.actionFocus[h.view.helpSectionId(last)].is_focused(), true);
  h.dispatch("/", { shift: true });
  assert.equal(h.view.helpTopic, null); assert.equal(h.view.readerHandle.is_focused(), true);
  click(h, "shortcuts"); assert.ok(h.render().has("jira-shortcuts"));
  toggle(h, "help-section-more-shortcuts", true);
  assert.equal(h.render().has("jira-shortcuts"), false);
  const more = childText(h.render().get("jira-more-shortcuts"));
  for (const label of ["⌘/Ctrl+Enter", "Open in Jira", "Follow / next unread", "Comments / details"]) assert.ok(more.includes(label));
  h.dispatch("escape"); assert.equal(h.view.readerHandle.is_focused(), true);
});

test("Options does not advertise or trigger duplicated reader actions", () => {
  const h = harness(); h.view.readerHandle.focus(); h.view.openOptions(h.cx);
  for (const [key, modifiers, stopped] of [["y", {}, true], ["y", { shift: true }, false], ["r", {}, true]]) {
    assert.equal(h.dispatch(key, modifiers), stopped, key);
    assert.equal(h.view.moreOpen, true);
    assert.deepEqual(h.host.clipboard, []);
  }
  assert.equal(h.dispatch("escape"), true);
  h.view.readerHandle.focus(); h.dispatch("y");
  assert.equal(h.host.clipboard.at(-1), "DEMO-1042");
  h.dispatch("y", { shift: true });
  assert.equal(h.host.clipboard.at(-1), "https://jira.example.test/browse/DEMO-1042");
});

test("C and D from a short results list reveal the reader before focusing the disclosure", () => {
  for (const key of ["c", "d"]) {
    const h = harness(); h.view.height = 400; h.view.search(h.cx); h.view.handle.focus();
    assert.ok(h.render().has("issue-list"));
    h.dispatch(key);
    assert.equal((!h.view.issuesExpanded), true);
    assert.equal(h.render().get("issue-list").properties.tab_stop[0], false);
    assert.equal(h.view.actionFocus[key === "c" ? "comments-toggle" : "details-toggle"].is_focused(), true);
  }
});

test("Tab traversal pauses main-view Follow before discovery without changing auxiliary screens", () => {
  for (const shift of [false, true]) {
    const h = harness(); h.view.actionFocus["quick-copy-key"].focus();
    h.view.model.current.follow = true;
    const selected = h.view.model.current.selected;
    assert.equal(h.dispatch("tab", { shift }), true);
    assert.equal(h.view.model.current.follow, false);
    h.view.model.merge(["DEMO-4100"]);
    assert.equal(h.view.model.current.selected, selected);
    assert.deepEqual([...h.view.model.current.unseen], ["DEMO-4100"]);
    assert.deepEqual(h.host.traversal, [shift ? "previous" : "next"]);
  }
  for (const screen of ["options", "help", "fields", "setup", "connection"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    h.view.handleCommand(screen, h.cx);
    h.view.model.current.follow = true;
    h.dispatch("tab");
    assert.equal(h.view.model.current.follow, true, screen);
  }
});

test("resuming Follow moves disclosure focus to the reader before immediate or delayed selection changes", () => {
  for (const delayed of [false, true]) for (const focus of ["comments-toggle", "comments-retry", "details-toggle", "retry-refresh"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    h.view.scan = () => {}; h.view.pump = () => {};
    h.view.currentFieldLayout().fields.find(field => field.id === "comments").section = "details";
    h.view.readerHandle.focus(); h.dispatch("c"); h.render();
    h.view.actionFocus[focus].focus();
    const old = h.view.model.current.selected;
    if (!delayed) h.view.model.merge(["DEMO-4200"]);
    h.dispatch("f");
    assert.equal(h.view.readerHandle.is_focused(), true, focus);
    assert.equal(h.view.model.current.follow, true);
    if (delayed) { assert.equal(h.view.model.current.selected, old); h.view.model.merge(["DEMO-4200"]); }
    h.render();
    assert.equal(h.view.model.current.selected, "DEMO-4200");
    assert.equal(h.view.detailsOpen, false); assert.equal(h.view.commentsOpen, false);
    assert.equal(h.view.readerHandle.is_focused(), true, focus);
    assert.equal(h.view.actionFocus[focus].is_focused(), false);
  }
});


test("P pins the viewed issue directly and K retains the query and unrelated unread activity", () => {
  const h = harness(); const target = h.view.model.current.selected;
  assert.equal(h.render().has("pinned-return"), false);
  h.view.readerHandle.focus(); h.dispatch("p");
  assert.equal(h.view.model.current.pinnedIssueKey, target);
  assert.equal(h.view.model.current.follow, false);
  assert.equal(h.view.moreOpen, false);
  assert.equal(h.render().get("quick-pin").properties.pressed[0], true);
  assert.equal(h.render().has("pinned-return"), false, "no added row while reading the pin");
  h.view.select("DEMO-1038", h.cx); h.dispatch("y");
  assert.equal(h.host.clipboard.at(-1), "DEMO-1038");
  h.view.model.merge(["DEMO-5001", "DEMO-5002"]);
  h.view.model.current.unseen.add(target);
  h.view.search(h.cx); h.view.input.edit("unmatched-return-query"); h.view.handle.focus();
  assert.equal(h.view.issueActionKey(), null);
  h.dispatch("p"); assert.equal(h.view.model.current.pinnedIssueKey, target, "excluded selection cannot move the pin");
  h.dispatch("k");
  assert.equal(h.view.model.current.selected, target);
  assert.equal(h.view.model.current.query, "unmatched-return-query");
  assert.equal(h.view.model.current.follow, false);
  assert.deepEqual([...h.view.model.current.unseen], ["DEMO-5001", "DEMO-5002"]);
  assert.equal(h.view.readerHandle.is_focused(), true);
  assert.equal(h.view.issueActionKey(), target);
  h.dispatch("y"); assert.equal(h.host.clipboard.at(-1), target);
  h.view.toggleIssues(h.cx); assert.equal(h.view.input.value(), "unmatched-return-query");
  assert.ok(h.render().has("pinned-return"));
  assert.deepEqual(h.render().get("pinned-return").properties.ml, [-5], "a return with no collection footer is alone");
  click(h, "pinned-return"); assert.equal(h.view.readerHandle.is_focused(), true);
  assert.deepEqual(h.render().get("jira-control-hint").properties.h, [40]);
});

test("the inline pin moves immediately, toggles off, and never opens management or requests data", () => {
  const h = harness(); const old = h.view.model.current.selected;
  let reads = 0; h.view.pump = () => reads++; h.view.scan = () => reads++;
  toggle(h, "quick-pin", true); assert.equal(h.view.model.current.pinnedIssueKey, old);
  h.view.select("DEMO-1038", h.cx); const expectedReads = reads;
  h.view.actionFocus["quick-pin"].focus();
  h.dispatch("p");
  assert.equal(h.view.model.current.pinnedIssueKey, "DEMO-1038");
  assert.equal(h.view.moreOpen, false); assert.equal(h.view.actionFocus["quick-pin"].is_focused(), true);
  assert.equal(h.render().get("quick-pin").properties.accessibility_label[0], "Unpin issue DEMO-1038");
  toggle(h, "quick-pin", false);
  assert.equal(h.view.model.current.pinnedIssueKey, null);
  assert.equal(h.view.model.current.selected, "DEMO-1038"); assert.equal(reads, expectedReads);
  h.view.openOptions(h.cx);
  const labels = childText(h.render().get("jira-peek-options")).join(" ");
  assert.match(labels, /Keep this terminal/);
  assert.doesNotMatch(labels, /Bookmark|Replace|Clear pin|Pin issue/);
});

test("P and K leave editing, auxiliary screens, modified and held keys alone", () => {
  for (const key of ["p", "k"]) {
    const h = harness(); const target = h.view.model.current.selected;
    h.view.model.toggleIssuePin(target); h.view.select("DEMO-1038", h.cx);
    for (const screen of ["search", "fields", "options", "help"]) {
      if (screen === "search") { h.view.search(h.cx); h.view.input.edit(key); }
      if (screen === "fields") h.view.openFields(h.cx);
      if (screen === "options") h.view.openOptions(h.cx);
      if (screen === "help") h.view.openHelp(h.cx);
      const selected = h.view.model.current.selected;
      h.dispatch(key);
      assert.equal(h.view.model.current.selected, selected, screen);
      assert.equal(h.view.model.current.pinnedIssueKey, target, screen);
      if (screen === "help") h.view.closeHelp(h.cx);
      if (screen === "fields") h.view.closeFields(h.cx);
      if (h.view.moreOpen) h.view.closeOptions(h.cx);
    }
    h.view.select("DEMO-1038", h.cx);
    h.view.readerHandle.focus(); h.view.issuesExpanded = false;
    for (const modifiers of [{shift:true},{control:true},{alt:true},{platform:true}]) {
      h.dispatch(key, modifiers);
      assert.equal(h.view.model.current.selected, "DEMO-1038");
      assert.equal(h.view.model.current.pinnedIssueKey, target);
    }
    h.view.keyDown({...h.key(key), is_held:true}, h.cx);
    assert.equal(h.view.model.current.selected, "DEMO-1038");
    assert.equal(h.view.model.current.pinnedIssueKey, target);
  }
});

test("pinned return reloads normally at TTL zero; manual lookup cannot pin an issue", () => {
  const h = harness(); const target = h.view.model.current.selected;
  h.view.model.config.ttl = 0; h.view.model.toggleIssuePin(target);
  h.view.select("DEMO-1038", h.cx); assert.equal(h.view.model.details.has(target), false);
  const loads = []; h.view.pump = () => loads.push(h.view.model.current.selected);
  h.view.readerHandle.focus(); h.dispatch("k"); assert.deepEqual(loads, [target]);
  h.dispatch("p");
  assert.equal(h.view.model.current.pinnedIssueKey, null);
  assert.equal(h.view.model.current.selected, target); assert.equal(h.view.readerHandle.is_focused(), true);
  assert.deepEqual(loads, [target], "unpin does not request issue data");
  h.view.model.useSource("manual"); h.view.model.merge([target]); h.view.readerHandle.focus();
  h.dispatch("p"); assert.equal(h.view.model.current.pinnedIssueKey, null);
  assert.equal(h.render().has("quick-pin"), false);
});


test("Up and Down preserve every filtered row and its ID, moving only the selected highlight", () => {
  for (const target of ["input", "list"]) {
    const h = harness(); h.view.search(h.cx);
    h.view.input.edit("DEMO");
    const rows = h.view.model.rows(), initial = h.render().get("jira-issue-options").itemKeys;
    const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
    if (target === "list") h.view.handle.focus();
    for (const [key, selected] of [["down", rows[1]], ["down", rows[2]], ["up", rows[1]], ["up", rows[0]], ["down", rows[1]]]) {
      if (target === "input") h.dispatch(key);
      else h.render().get("issue-list").events.on_key_down(h.key(key), h.cx);
      const nodes = h.render();
      assert.equal(h.view.model.current.selected, selected);
      assert.deepEqual(nodes.get("jira-issue-options").itemKeys, initial);
      assert.deepEqual(h.view.model.rows(), rows);
      for (const row of rows) assert.equal(nodes.get(`issue-${row}`).properties.selected[0], row === selected);
      assert.equal(nodes.has("jira-filter-count"), false);
    }
    assert.deepEqual(scrolls, [], "all four rows fit; arrow navigation must not scroll");
    assert.equal((target === "input" ? h.view.input : h.view.handle).is_focused(), true);
  }
});

test("keyboard reveal uses the native visible interval and scrolls only when the selection leaves it", () => {
  const h = harness(); h.view.model.merge(Array.from({length: 20}, (_, i) => `DEMO-${3000+i}`));
  h.view.search(h.cx); h.view.input.edit("DEMO-30");
  const rows = h.view.model.rows(); h.host.virtualStart = 8; h.host.virtualCount = 4;
  h.view.model.select(rows[9]); h.render();
  const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => { scrolls.push(args); h.host.virtualStart = args[0]; };
  h.dispatch("down"); h.dispatch("down");
  assert.deepEqual(scrolls, []);
  h.dispatch("down"); assert.deepEqual(scrolls, [[12, "top"]]);
  h.dispatch("down"); assert.deepEqual(scrolls, [[12, "top"]]);
  assert.equal(h.view.model.current.selected, rows[13]);
});

test("issue actions stay visible in a right-hand group with pointer cursors and working key shortcuts", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  const key = h.view.model.current.selected;
  let nodes = h.render();
  assert.deepEqual(childText(nodes.get("open")), [key]);
  assert.equal(descendants(nodes.get("open")).some(node => node.properties.asset), false);
  for (const id of ["open", "quick-copy-key", "quick-pin", "quick-copy-link"]) {
    assert.ok(descendants(nodes.get("jira-issue-actions")).includes(nodes.get(id)));
  }
  for (const expanded of [false, true]) {
    h.view.issuesExpanded = expanded;
    const rendered = h.render();
    assert.ok(descendants(rendered.get("jira-issue-actions")).includes(rendered.get("header-field-status")));
    assert.equal(rendered.has("jira-header-fields"), false, "default status adds no row below freshness");
    const identity = descendants(rendered.get("jira-issue-identity"));
    const actions = descendants(rendered.get("jira-issue-action-buttons"));
    assert.deepEqual(["quick-copy-key", "quick-copy-link", "quick-pin"].map(id => actions.indexOf(rendered.get(id))), [...["quick-copy-key", "quick-copy-link", "quick-pin"].map(id => actions.indexOf(rendered.get(id)))].sort((a, b) => a - b));
    const freshnessRow = rendered.get("jira-freshness-row");
    assert.ok(descendants(freshnessRow).includes(rendered.get("quick-refresh")));
    assert.equal(actions.includes(rendered.get("quick-refresh")), false);
    assert.ok(freshnessRow.childNodes.indexOf(rendered.get("jira-freshness")) < freshnessRow.childNodes.indexOf(rendered.get("quick-refresh")));
    assert.deepEqual(rendered.get("quick-refresh").properties.size, [24]);
    assert.deepEqual(rendered.get("quick-refresh").properties.cursor_pointer, []);
    assert.ok(descendants(rendered.get("quick-refresh")).some(node => node.properties.asset === "mods/jira-peek/icons/refresh.svg" && node.properties.size[0] === 13));
    for (const id of ["quick-copy-key", "quick-pin", "quick-copy-link"]) {
      const control = rendered.get(id);
      assert.ok(actions.includes(control), `${id} belongs to the right-hand group`);
      assert.equal(identity.includes(control), false, `${id} is separate from the key and status`);
      assert.deepEqual(control.properties.cursor_pointer, [], id);
      assert.notDeepEqual(control.properties.opacity, [0], id);
      if (id === "quick-pin") {
        const wrapper = actions.find(node => node.childNodes?.includes(control));
        assert.notDeepEqual(wrapper.properties.opacity, [0], "pin wrapper stays visible too");
      }
    }
    assert.deepEqual(rendered.get("open").properties.cursor_pointer, []);
  }
  click(h, "open"); assert.deepEqual(h.host.urls, [`https://jira.example.test/browse/${key}`]);
  click(h, "quick-copy-key"); assert.deepEqual(h.host.clipboard, [key]);
  h.view.handle.focus(); h.dispatch("y"); assert.deepEqual(h.host.clipboard, [key, key]);
  assert.match(h.render().get("quick-copy-key").properties.accessibility_label[0], /copied/, "copy feedback survives moving focus");
  h.view.request = { phase: "issue", key };
  const busy = h.render().get("quick-refresh");
  assert.deepEqual(busy.properties.disabled, [true]);
  assert.equal(busy.properties.cursor_pointer, undefined, "an in-flight action does not advertise another click");
});

test("Follow icons show the next action and retain keyboard and manual-mode behavior", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  for (const following of [true, false]) {
    h.view.model.current.follow = following;
    const control = h.render().get("follow");
    assert.deepEqual(childText(control), []);
    assert.ok(descendants(control).some(node => node.properties.asset === `mods/jira-peek/icons/${following ? "pause" : "play"}.svg`));
    assert.equal(control.properties.pressed, undefined);
    assert.equal(control.properties.accessibility_label[0], following ? "Pause following new issue keys" : "Resume following new issue keys");
    assert.match(control.properties.tooltip[0], following ? /Pause following.*F/ : /Resume following.*F.*clears filter/);
    click(h, "follow"); assert.equal(h.view.model.current.follow, !following);
    h.view.handle.focus(); h.dispatch("f"); assert.equal(h.view.model.current.follow, following);
  }
  h.view.model.useSource("manual"); h.view.model.merge(["DEMO-1042"]); h.view.model.browse();
  const manual = h.render().get("follow");
  assert.deepEqual(manual.properties.disabled, [true]);
  assert.match(manual.properties.tooltip[0], /unavailable in manual/);
  manual.events.on_click({}, h.cx); assert.equal(h.view.model.current.follow, false);
});


test("queued selected-row actions retain their issue lease through selection and source changes", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.search(h.cx);
  const key = h.view.model.current.selected;
  for (const action of ["open", "copy-key", "copy-link", "pin", "refresh"]) {
    const context = h.view.issueContext();
    h.view.queueRowAction(action, context);
    h.view.select("DEMO-1038", h.cx, false, false); h.view.select(key, h.cx, false, false);
    h.view.drainRowActions(h.cx);
    assert.match(h.view.note, /issue changed/);
  }
  assert.deepEqual(h.host.clipboard, []); assert.deepEqual(h.host.urls, []);
  assert.equal(h.view.model.current.pinnedIssueKey, null);
  const context = h.view.issueContext(); h.view.queueRowAction("copy-link", context);
  h.view.model.useSource("other-fictional-source"); h.view.model.merge([key]);
  h.view.drainRowActions(h.cx); assert.deepEqual(h.host.clipboard, []);
});

test("cached native selected rows refresh their key, title and action lease across cached ticket navigation", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => {
    h.render(); await new Promise(resolve => setImmediate(resolve)); return h.render();
  };
  h.view.search(h.cx); await settle();
  const order = h.view.model.rows(), slots = h.render().get("jira-issue-options").itemKeys;
  const previousClick = h.render().get("quick-copy-key").events.on_click;
  try {
    for (const [navigation, key] of [["down", order[1]], ["down", order[2]], [null, order[0]], [null, order[3]], [null, order[1]]]) {
      if (navigation) h.dispatch(navigation);
      else {
        const list = h.render().get("jira-issue-options");
        list.events.on_item_click(list.itemKeys[order.indexOf(key)], h.cx);
      }
      const nodes = await settle(), selected = nodes.get(`issue-${key}`);
      assert.deepEqual(childText(nodes.get("open")), [key]);
      assert.ok(childText(selected).includes(h.view.model.metadata.get(key).summary));
      assert.deepEqual(nodes.get("jira-issue-options").itemKeys, slots);
      assert.match(nodes.get("quick-copy-key").properties.accessibility_label[0], new RegExp(key));
    }
    const count = h.host.clipboard.length;
    previousClick({}, h.cx); await settle();
    assert.equal(h.host.clipboard.length, count, "an old row cannot copy a replacement selection");
    click(h, "quick-copy-key"); await settle();
    assert.equal(h.host.clipboard.at(-1), order[1]);
    const key = h.view.model.current.selected;
    h.view.model.metadata.set(key, { ...h.view.model.metadata.get(key), summary: "Updated fictional title", status: "In Review" });
    const nodes = await settle();
    assert.ok(childText(nodes.get(`issue-${key}`)).includes("Updated fictional title"));
  } finally { await h.view.close(h.cx); }
});

test("selected-row actions preserve the query, row geometry and slot IDs, and wheel scrolling repairs focus", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.search(h.cx);
  h.view.input.edit("DEMO");
  const key = h.view.model.current.selected, before = h.render(), slots = before.get("jira-issue-options").itemKeys;
  const height = before.get(`issue-${key}`).properties.h;
  click(h, "quick-copy-link"); toggle(h, "quick-pin", true);
  let refreshes = 0; h.view.refresh = () => refreshes++; click(h, "quick-refresh");
  assert.equal(refreshes, 1); assert.equal(h.view.model.current.pinnedIssueKey, key);
  assert.deepEqual(h.host.clipboard, [`https://jira.example.test/browse/${key}`]);
  assert.equal(h.view.model.current.query, "DEMO"); assert.equal(h.view.model.current.selected, key);
  const nodes = h.render();
  assert.deepEqual(nodes.get("jira-issue-options").itemKeys, slots.slice(1), "the pinned row moves outside the scrolling portion only");
  assert.deepEqual(nodes.get(`issue-${key}`).properties.h, height);
  assert.equal(nodes.get("jira-compact-results").events.on_mouse_down, undefined,
    "the fixed selected pin must not inherit scrollbar focus recovery");
  h.view.actionFocus["quick-pin"].focus();
  nodes.get("jira-issue-scroll-viewport").events.on_mouse_down({
    bounds: { x: 0, width: 360 }, position: { x: 355 },
  }, h.cx);
  assert.equal(h.view.handle.is_focused(), true, "the scrolling viewport still repairs scrollbar focus");
  h.view.actionFocus["quick-copy-link"].focus();
  nodes.get("issue-list").events.on_scroll_wheel({}, h.cx);
  assert.equal(h.view.handle.is_focused(), true);
});


test("matching pin stays in the list frame while other results scroll and selection changes", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => { h.render(); await new Promise(resolve => setImmediate(resolve)); return h.render(); };
  try {
    h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`));
    h.view.search(h.cx); h.view.input.edit("DEMO");
    const pinned = h.view.model.rows()[3]; h.view.select(pinned, h.cx, false, false); h.view.toggleIssuePin(h.cx);
    let nodes = await settle(), box = nodes.get("jira-compact-results"), list = nodes.get("jira-issue-options");
    assert.equal(h.view.model.rows()[0], pinned);
    assert.ok(box.childNodes.includes(nodes.get(`issue-${pinned}`)), "pin is the first row inside the list frame");
    assert.ok(!descendants(list).includes(nodes.get(`issue-${pinned}`)), "pin is not duplicated in the scrolling list");
    assert.equal(list.itemKeys.length, h.view.model.rows().length - 1);
    const listHeight = box.properties.h; h.host.virtualStart = 5; h.host.virtualCount = 3;
    nodes = await settle(); assert.ok(nodes.get("jira-compact-results").childNodes.includes(nodes.get(`issue-${pinned}`)));
    const next = h.view.model.rows()[6]; h.view.select(next, h.cx, false, false); nodes = await settle();
    assert.ok(nodes.get("jira-compact-results").childNodes.includes(nodes.get(`issue-${pinned}`)));
    assert.ok(childText(nodes.get(`issue-${pinned}`)).includes(pinned));
    nodes.get(`issue-${pinned}`).events.on_click({}, h.cx); nodes = await settle();
    assert.equal(h.view.model.current.selected, pinned); assert.deepEqual(childText(nodes.get("open")), [pinned]);
    nodes.get("issue-list").events.on_key_down(h.key("down"), h.cx); nodes = await settle(); assert.equal(h.view.model.current.selected, h.view.model.rows()[1]);
    nodes.get("issue-list").events.on_key_down(h.key("up"), h.cx); nodes = await settle(); assert.equal(h.view.model.current.selected, pinned);
    h.view.model.merge(["DEMO-5000"]); nodes = await settle();
    assert.equal(h.view.model.current.selected, pinned); assert.deepEqual(nodes.get("jira-compact-results").properties.h, listHeight);
    h.view.input.edit("DEMO-5000"); nodes = await settle();
    assert.equal(h.view.model.current.pinnedIssueKey, pinned); assert.equal(nodes.has(`issue-${pinned}`), false);
    h.view.input.edit("DEMO"); nodes = await settle(); assert.ok(nodes.get("jira-compact-results").childNodes.includes(nodes.get(`issue-${pinned}`)));
    h.view.model.useSource("fictional-other"); h.view.model.follow(); h.view.model.merge(["DEMO-9999"]); nodes = await settle();
    assert.equal(nodes.has(`issue-${pinned}`), false); h.view.model.useSource("t-demo"); nodes = await settle();
    assert.equal(h.view.model.current.pinnedIssueKey, pinned); assert.ok(nodes.get("jira-compact-results").childNodes.includes(nodes.get(`issue-${pinned}`)));
    h.view.select(pinned, h.cx, false, false); h.view.toggleIssuePin(h.cx); nodes = await settle();
    assert.equal(h.view.model.current.pinnedIssueKey, null);
    assert.ok(!nodes.get("jira-compact-results").childNodes.includes(nodes.get(`issue-${pinned}`)));
  } finally { await h.view.close(h.cx); }
});

test("sticky pin reserves a scrolling row in short panels and reveals the right virtual index", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.height = 300;
  h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`)); h.view.search(h.cx);
  const rows = h.view.model.rows(); h.view.select(rows[1], h.cx, false, false); h.view.toggleIssuePin(h.cx);
  const nodes = h.render(), frame = nodes.get("jira-compact-results");
  assert.ok(frame.properties.h[0] >= h.view.issueRowHeight * 2);
  assert.ok(descendants(nodes.get("jira-peek")).some(node => node.properties.overflow_y_scrollbar));
  const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
  h.view.select(h.view.model.rows()[7], h.cx, false, false); h.view.revealSelection();
  assert.deepEqual(scrolls.at(-1), [6, "top"]);
  h.view.select(h.view.model.current.pinnedIssueKey, h.cx, false, false); const count = scrolls.length;
  h.view.revealSelection(); assert.equal(scrolls.length, count, "the pinned row needs no virtual scrolling");
});

test("a stale sticky-row click cannot select an issue after the filter or source changes", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.search(h.cx);
  const pin = h.view.model.rows()[1]; h.view.select(pin, h.cx, false, false); h.view.toggleIssuePin(h.cx);
  h.view.select(h.view.model.rows()[1], h.cx, false, false);
  let oldClick = h.render().get(`issue-${pin}`).events.on_click;
  h.view.input.edit("empty-results"); const selected = h.view.model.current.selected;
  oldClick({}, h.cx); assert.equal(h.view.model.current.selected, selected);
  h.view.input.edit("DEMO"); h.view.select(h.view.model.rows()[1], h.cx, false, false);
  oldClick = h.render().get(`issue-${pin}`).events.on_click;
  h.view.model.useSource("fictional-other"); h.view.model.follow(); h.view.model.merge(["DEMO-9999"]);
  oldClick({}, h.cx); assert.equal(h.view.model.current.selected, "DEMO-9999");
});


test("unpinning reveals the selected issue at its restored list position", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.model.merge(Array.from({length: 16}, (_, i) => `DEMO-${3000+i}`)); h.view.search(h.cx);
  const key = h.view.model.rows()[8]; h.view.select(key, h.cx, false, false); h.view.toggleIssuePin(h.cx); h.render();
  const scrolls = []; h.view.listScroll.scroll_to_item = (...args) => scrolls.push(args);
  h.view.toggleIssuePin(h.cx);
  assert.equal(h.view.model.current.pinnedIssueKey, null); assert.equal(h.view.model.current.selected, key);
  assert.deepEqual(scrolls.at(-1), [h.view.model.rows().indexOf(key), "top"]);
});


test("compact refresh follows the fetched timestamp and rejects stale selections", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  for (const expanded of [false, true]) for (const width of [300, 360, 420]) for (const font of [13, 20]) {
    h.view.issuesExpanded = expanded; h.view.width = width; h.host.settings.ui_font_size = font;
    if (h.view.presentation !== "stack") continue;
    const nodes = h.render(), row = nodes.get("jira-freshness-row"), button = nodes.get("quick-refresh");
    assert.equal(row.childNodes.indexOf(button), row.childNodes.indexOf(nodes.get("jira-freshness")) + 1);
    assert.ok(h.view.freshnessHeight() >= 24);
    assert.deepEqual(button.properties.size, [24]);
    assert.match(button.properties.accessibility_label[0], new RegExp(h.view.model.current.selected));
    assert.ok(childText(nodes.get("jira-freshness"))[0].includes(" UTC"));
  }
  const previous = h.render().get("quick-refresh").events.on_click;
  let calls = 0; h.view.refresh = () => calls++;
  h.view.select("DEMO-1038", h.cx, false, false); previous({}, h.cx); assert.equal(calls, 0);
  h.render().get("quick-refresh").events.on_click({}, h.cx); assert.equal(calls, 1);
});

test("freshness reserves only painted lines and keeps the full stamp in its name", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  const issue = h.view.model.details.get("DEMO-1042");
  issue.fetchedAt = Date.parse("2026-11-01T08:45:00Z");
  const full = h.view.freshnessLabel(issue), compact = h.view.freshnessLabel(issue, true);
  assert.match(full, /^Fetched /); assert.equal(compact, full.slice("Fetched ".length));
  for (const [width, font, isCompact, height] of [
    [260, 20, true, 27], [300, 13, false, 24], [300, 16, false, 24],
    [300, 20, true, 27], [300, 21, true, 29], [355, 20, false, 27],
    [360, 13, false, 24], [360, 16, false, 24], [360, 20, false, 27],
    [420, 13, false, 24], [420, 16, false, 24], [420, 20, false, 27],
  ]) {
    h.view.issuesExpanded = false; h.view.width = width; h.host.settings.ui_font_size = font;
    if (h.view.presentation !== "stack") continue;
    const nodes = h.render(), row = nodes.get("jira-freshness-row"), label = nodes.get("jira-freshness");
    assert.equal(h.view.compactFreshness, isCompact, `${width}/${font} compact`);
    assert.equal(h.view.freshnessHeight(), height, `${width}/${font} height`);
    assert.equal(row.properties.min_h[0], height, `${width}/${font} row floor`);
    assert.equal(row.properties.h, undefined, `${width}/${font} does not reserve a second line`);
    assert.deepEqual(childText(label), [isCompact ? compact : full], `${width}/${font} visible`);
    assert.equal(label.properties.accessibility_label[0], full, `${width}/${font} accessibility`);
    assert.equal(label.properties.tooltip[0], full, `${width}/${font} tooltip`);
    assert.ok(childText(label)[0].includes(" UTC"), `${width}/${font} keeps UTC visible`);
    assert.match(childText(label)[0], new RegExp(`${new Date(issue.fetchedAt).getUTCFullYear()}`), `${width}/${font} keeps the year`);
  }
});

test("Details keeps one freshness line, under the title, and adds no second row", () => {
  const h = harness(); h.view.demo = false;
  const issue = h.view.model.details.get("DEMO-1042");
  issue.fetchedAt = Date.parse("2026-11-01T08:45:00Z");
  issue.metadata = [{ id: "assignee", label: "Assignee", value: "Mira Fiction" }];
  for (const [width, font] of [[236, 13], [360, 20], [300, 16]]) {
    h.view.width = width; h.host.settings.ui_font_size = font;
    if (!h.view.detailsOpen) h.render().get("details-toggle").events.on_click({}, h.cx);
    const nodes = h.render();
    assert.equal(nodes.has("jira-details-freshness"), false, `${width}/${font} no second freshness row`);
    assert.equal(nodes.get("jira-freshness").childNodes.length, 1, `${width}/${font} keeps the line under the title`);
    const fields = nodes.get("jira-details-fields");
    assert.ok(fields, `${width}/${font} still renders the Details fields`);
    assert.ok(!childText(fields).some(text => /Fetched|UTC/.test(text)), `${width}/${font} Details holds no timestamp`);
  }
  issue.metadata = [];
  h.view.model.details.set("DEMO-1042", issue);
  assert.deepEqual(childText(h.render().get("jira-details-fields")), ["No details to show."]);
});

test("stale reader copy, open and refresh handlers report the changed issue without retargeting", () => {
  for (const id of ["quick-copy-key", "quick-copy-link", "quick-refresh", "open"]) {
    const h = harness(); h.view.demo = false; h.view.model.pinned = true;
    const handler = h.render().get(id).events.on_click;
    let refreshes = 0; h.view.refresh = () => refreshes++;
    h.view.select("DEMO-1038", h.cx);
    let notifications = 0; h.cx.notify = () => notifications++;
    handler({}, h.cx);
    assert.match(h.view.note, /issue changed/); assert.ok(notifications);
    assert.deepEqual(h.host.clipboard, []); assert.deepEqual(h.host.urls, []); assert.equal(refreshes, 0);
  }
});


test("each key retains its own status spacing and clipping across selection, sizes and navigation", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => { h.render(); await new Promise(resolve => setImmediate(resolve)); return h.render(); };
  try {
    h.view.model.config.projects.push("ORBITALCATALOG");
    h.view.model.merge(["DEMO-2", "ORBITALCATALOG-123456"]);
    for (const key of ["DEMO-2", "ORBITALCATALOG-123456"]) h.view.model.accept({key, summary:"Fictional key layout", status:"In Progress"});
    h.view.search(h.cx);
    for (const width of [300, 360, 420]) for (const font of [13, 16, 20]) {
      h.view.width = width; h.host.settings.ui_font_size = font;
      if (h.view.presentation !== "stack") continue;
      const ordinaryWidths = new Map();
      for (const key of ["DEMO-1042", "DEMO-1038", "DEMO-2", "ORBITALCATALOG-123456"]) {
        h.view.select(key === "DEMO-1042" ? "DEMO-1038" : "DEMO-1042", h.cx, false, false);
        ordinaryWidths.set(key, (await settle()).get(`issue-key-${key}`).properties.w[0]);
      }
      for (const [selected, other] of [["DEMO-1042", "DEMO-1038"], ["DEMO-1038", "DEMO-1042"],
        ["DEMO-2", "ORBITALCATALOG-123456"], ["ORBITALCATALOG-123456", "DEMO-2"]]) {
        h.view.select(selected, h.cx, false, false);
        const nodes = await settle(), open = nodes.get("open"), ordinary = nodes.get(`issue-key-${other}`);
        const slot = nodes.get("jira-issue-key-slot");
        assert.equal(slot.properties.w[0], ordinaryWidths.get(selected), "the same key retains its width on selection");
        assert.equal(ordinary.properties.w[0], ordinaryWidths.get(other), "selecting another key does not resize this row");
        assert.equal(open.properties.w, undefined, "the hover button must not fill the key slot");
        assert.equal(open.properties.flex_1, undefined, "short keys keep a compact hover target");
        assert.equal(open.properties.max_w[0] + open.properties.ml[0], slot.properties.w[0], "long keys stay inside their own slot");
        assert.equal(ordinary.properties.pr[0], -open.properties.ml[0], "plain and clickable keys reserve the same trailing inset for truncation");
        for (const row of [nodes.get("jira-selected-result"), nodes.get(`issue-${other}`)]) {
          assert.deepEqual(row.properties.justify_start, [], "selection must not vertically center spare row height");
        }
        assert.equal(nodes.get("header-field-status").properties.ml[0], nodes.get(`issue-identity-${other}`).properties.gap[0]);
        assert.deepEqual(open.properties.text_size, ordinary.properties.text_size);
        assert.deepEqual(open.properties.font_family, ordinary.properties.font_family);
        assert.equal(childText(open)[0], selected);
        assert.equal(open.childNodes[0].properties.w_full, undefined, "the key text sizes the hover button naturally");
        assert.deepEqual(open.childNodes[0].properties.cursor_pointer, []);
        assert.ok(open.properties.tooltip[0].includes(selected), "a clipped key keeps its full identity in the tooltip");
        open.events.on_click({}, h.cx);
        h.view.drainRowActions(h.cx);
        assert.equal(h.host.urls.at(-1), `https://jira.example.test/browse/${selected}`, "truncation never changes the Jira target");
      }
    }
  } finally { await h.view.close(h.cx); }
});

test("an action on the selected virtual row keeps focus and pins the issue when its list receives the click", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => { h.render(); await new Promise(resolve => setImmediate(resolve)); return h.render(); };
  try {
    h.view.search(h.cx); const nodes = await settle(), key = h.view.model.current.selected;
    const list = nodes.get("jira-issue-options"), index = h.view.model.rows().indexOf(key);
    const toggle = nodes.get("quick-pin").events.on_change;
    h.view.actionFocus["quick-pin"].focus();
    list.events.on_item_click(list.itemKeys[index], h.cx);
    assert.equal(h.view.actionFocus["quick-pin"].is_focused(), true, "the list must not take focus from the action being clicked");
    toggle(true, h.cx); await settle();
    assert.equal(h.view.model.current.pinnedIssueKey, key);
    assert.equal(h.view.model.rows()[0], key);
    h.view.select("DEMO-1038", h.cx, false, false); const after = await settle();
    assert.ok(after.has("pinned-return"));
  } finally { await h.view.close(h.cx); }
});


test("a different virtual row remains selectable while a selected-row action has focus", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true; h.view.search(h.cx);
  const nodes = h.render(), list = nodes.get("jira-issue-options"), rows = h.view.model.rows();
  h.view.actionFocus["quick-pin"].focus(); list.events.on_item_click(list.itemKeys[1], h.cx);
  assert.equal(h.view.model.current.selected, rows[1]); assert.equal(h.view.handle.is_focused(), true);
});


test("a click reported on the selected row does not cancel its pin when focus is elsewhere", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => { h.render(); await new Promise(resolve => setImmediate(resolve)); return h.render(); };
  try {
    h.view.search(h.cx); const nodes = await settle(), key = h.view.model.current.selected;
    const list = nodes.get("jira-issue-options"), id = list.itemKeys[h.view.model.rows().indexOf(key)];
    const pin = nodes.get("quick-pin").events.on_change;
    list.events.on_item_click(id, h.cx);
    assert.equal(h.view.input.is_focused(), true);
    pin(true, h.cx); await settle(); assert.equal(h.view.model.current.pinnedIssueKey, key);
  } finally { await h.view.close(h.cx); }
});

test("arrow navigation paints the new cached row in its first frame", async () => {
  for (const pinned of [false, true]) {
    const h = harness(false, true);
    try {
      h.view.search(h.cx);
      if (pinned) h.view.model.toggleIssuePin(h.view.model.current.selected);
      h.render(); await nextTurn(); h.render();
      const rows = h.view.model.rows();
      for (const direction of ["down", "down", "up", "up", "down"]) {
        h.view.navigateResults(direction, h.cx);
        const selected = h.view.model.current.selected, frame = h.render();
        assert.ok(childText(frame.get("jira-selected-result")).includes(selected), "the first frame must not reuse the previous row identity");
        assert.ok(childText(frame.get("jira-selected-result")).includes(h.view.model.metadata.get(selected).summary));
        assert.equal(frame.get("quick-copy-key").properties.accessibility_label[0], `Copy issue key ${selected}`);
        assert.deepEqual(h.view.model.rows(), rows, "arrows must not reorder results");
        await nextTurn();
      }
      h.view.selectedRow.release(); h.view.pinnedSelectedRow.release();
      h.view.navigateResults("up", h.cx);
      const selected = h.view.model.current.selected, frame = h.render();
      assert.ok(childText(frame.get("jira-selected-result")).includes(selected), "native row recovery must also be ready for the first frame");
    } finally { await h.view.close(h.cx); }
  }
});

test("repeated pin cycles keep cached row actions aligned with the selected issue", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => { h.render(); await nextTurn(); return h.render(); };
  try {
    h.view.search(h.cx);
    const first = "DEMO-1042", second = "DEMO-1038";
    h.view.select(first, h.cx, false, false);
    for (let cycle = 0; cycle < 3; cycle++) {
      let nodes = await settle();
      assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Pin issue ${first}`);
      nodes.get("quick-pin").events.on_change(true, h.cx); nodes = await settle();
      assert.equal(h.view.model.current.pinnedIssueKey, first);
      assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Unpin issue ${first}`);
      assert.equal(nodes.get("quick-copy-key").properties.accessibility_label[0], `Copy issue key ${first}`);
      nodes.get("quick-pin").events.on_change(false, h.cx); nodes = await settle();
      assert.equal(h.view.model.current.pinnedIssueKey, null);
      assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Pin issue ${first}`);
    }
    let nodes = await settle(); nodes.get("quick-pin").events.on_change(true, h.cx); await settle();
    h.view.select(second, h.cx, false, false); nodes = await settle();
    assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Pin issue ${second}`);
    assert.equal(nodes.get("quick-copy-key").properties.accessibility_label[0], `Copy issue key ${second}`);
    assert.equal(nodes.get("quick-refresh").properties.accessibility_label[0], `Refresh ${second}`);
    assert.ok(nodes.has("pinned-return"));
    nodes.get("quick-pin").events.on_change(true, h.cx); nodes = await settle();
    assert.equal(h.view.model.current.pinnedIssueKey, second);
    assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Unpin issue ${second}`);
  } finally { await h.view.close(h.cx); }
});

test("row actions allocate only after layout and retire outside the viewport", async () => {
  const h = harness();
  const live = () => h.host.nestedViews.filter(row => !row.released).length;
  try {
    assert.equal(live(), 2, "collapsed panels must not reserve 200 action views");
    h.view.model.merge(Array.from({ length: 200 }, (_, index) => `DEMO-${6000 + index}`));
    h.host.virtualCount = 6; h.view.search(h.cx);
    const before = h.host.nestedViews.length;
    h.render(false);
    assert.equal(h.host.nestedViews.length, before, "layout only requests work");
    h.view.updateSelectedRows(h.cx); h.render();
    assert.ok(live() <= 8);
    const outgoing = [...h.view.resultActionRows.values()];
    h.host.virtualStart = 100; h.render();
    assert.ok(outgoing.every(row => row.released), "offscreen actions are explicitly released");
    assert.ok(live() <= 8);
    h.view.issuesExpanded = false; h.render();
    assert.equal(live(), 2);
    const dormant = h.host.nestedViews.length;
    for (let i = 0; i < 100; i++) h.render();
    assert.equal(h.host.nestedViews.length, dormant, "passive refreshes do not recreate dormant actions");
  } finally { await h.view.close(h.cx); }
  assert.equal(live(), 0);
});

test("native wake completes queued pin and copy actions when the Promise worker has not resumed", async () => {
  // This harness does not run cx.spawn: only native timer callbacks advance.
  const h = harness();
  try {
    h.view.search(h.cx);
    const key = h.view.model.current.selected;
    const context = h.view.issueContext();
    h.view.queueRowAction("pin", context);
    assert.equal(h.view.model.current.pinnedIssueKey, null);
    h.view.rowWakeTimer.fire();
    assert.equal(h.view.model.current.pinnedIssueKey, key);
    assert.equal(h.view.rowActions.length, 0);
    h.view.rowWakeTimer.fire();
    assert.equal(h.view.model.current.pinnedIssueKey, key, "a drained toggle must not run twice");
    h.view.queueRowAction("pin", h.view.issueContext());
    h.view.rowWakeTimer.fire();
    assert.equal(h.view.model.current.pinnedIssueKey, null);
    h.view.queueRowAction("copy-key", h.view.issueContext());
    h.view.rowWakeTimer.fire();
    assert.deepEqual(h.host.clipboard, [key]);
    h.view.queueRowAction("pin", h.view.issueContext());
    h.view.select("DEMO-1038", h.cx, false, false);
    h.view.rowWakeTimer.fire();
    assert.equal(h.view.model.current.pinnedIssueKey, null, "stale actions still reject their old target");
    assert.ok(h.view.note.includes("changed"));
  } finally { await h.view.close(h.cx); }
});

test("a released row cannot blank a cached virtual range before the next native wake", () => {
  const h = harness();
  h.view.search(h.cx);
  const list = h.render().get("jira-issue-options");
  const keys = h.view.resultActionKeys, selected = h.view.model.current.selected;
  const index = keys.indexOf(selected);
  assert.ok(index >= 0);
  const range = { start: 0, end: keys.length };
  const actions = [...h.view.resultActionRows.values()];
  assert.ok(actions.length);
  h.view.selectedRow.release();
  for (const row of actions) row.release();
  const created = h.host.nestedViews.length;
  const first = list.renderRange(range);
  assert.equal(first.length, keys.length);
  for (const [i, key] of keys.entries()) assert.ok(childText(first[i]).includes(key));
  assert.deepEqual(first[index].properties.aria_selected, [true]);
  assert.ok(childText(first[index]).includes(h.view.model.metadata.get(selected).summary));
  assert.equal(h.host.nestedViews.length, created);
  assert.equal(h.view.rowRefreshPending, true);
  h.view.rowWakeTimer.fire();
  const recovered = list.renderRange(range).flatMap(descendants);
  assert.ok(recovered.some(node => node.nativeId === "quick-copy-key" &&
    node.properties.accessibility_label[0] === `Copy issue key ${selected}`));
  assert.ok(recovered.some(node => node.nativeId === `row-copy-key-${keys.find(key => key !== selected)}`));
});

test("an initially empty list sizes its first matching batch and keeps that page on later arrivals", () => {
  const h = harness();
  h.view.model.useSource("empty-terminal");
  h.view.search(h.cx);
  h.view.height = 765;
  h.view.width = 420;
  h.view.model.merge(Array.from({ length: 34 }, (_, i) => `DEMO-${i + 1}`));
  assert.equal(h.view.issuePageSize(34), 4);
  h.view.model.filter("DEMO-34");
  assert.equal(h.view.issuePageSize(1), 1);
  h.view.model.merge(["DEMO-341", "DEMO-342"]);
  assert.equal(h.view.issuePageSize(3), 1);
});

test("cached list layout gets its own native wake without a parent rebuild or Promise drain", async () => {
  const h = harness();
  let notifications = 0;
  h.cx.notify = () => notifications++;
  const wake = h.view.rowWakeTimer;
  try {
    h.view.model.merge(Array.from({ length: 200 }, (_, index) => `DEMO-${6000 + index}`));
    h.host.virtualCount = 6; h.view.search(h.cx);
    const list = h.render().get("jira-issue-options");
    h.view.updateSelectedRows(h.cx);
    const outgoing = [...h.view.resultActionRows.values()], created = h.host.nestedViews.length;
    // Reuse the cached native callback, exactly as wheel/scrollbar movement
    // does. Do not rebuild the parent or flush JavaScript Promise jobs.
    list.renderRange({ start: 40, end: 46 });
    assert.equal(h.host.nestedViews.length, created);
    assert.deepEqual(h.view.pendingResultActionRange, { start: 40, end: 46 });
    assert.equal(h.view.rowRefreshPending, false);
    wake.fire();
    assert.equal(h.view.pendingResultActionRange, null);
    assert.equal(h.view.rowRefreshPending, false);
    assert.ok(outgoing.every(row => row.released));
    assert.deepEqual([...h.view.resultActionRows.keys()], [40, 41, 42, 43, 44, 45]);
    const painted = list.renderRange({ start: 40, end: 46 });
    const key = h.view.resultActionKeys[40];
    assert.ok(painted.flatMap(descendants).some(node => node.nativeId === `row-copy-key-${key}`));
    const idle = notifications, revision = h.view.rowRenderRevision;
    for (let i = 0; i < 20; i++) wake.fire();
    assert.equal(notifications, idle, "idle native wakes must not redraw");
    assert.equal(h.view.rowRenderRevision, revision, "idle native wakes must not invalidate child snapshots");
  } finally { await h.view.close(h.cx); }
  assert.equal(wake.cancelled, true);
  const closed = h.host.nestedViews.length;
  h.view.rowRefreshPending = true; wake.fire();
  assert.equal(h.host.nestedViews.length, closed, "a late tick cannot recreate closed rows");
});

test("long-running viewport churn and native disposal keep retained rows bounded", async () => {
  const h = harness(false, true);
  const live = () => h.host.nestedViews.filter(row => !row.released).length;
  try {
    h.view.demo = false; h.view.model.pinned = true;
    h.view.model.merge(Array.from({ length: 200 }, (_, index) => `DEMO-${6000 + index}`));
    h.host.virtualCount = 6; h.view.search(h.cx);
    const keys = h.view.model.rows();
    for (let cycle = 0; cycle < 400; cycle++) {
      h.host.virtualStart = (cycle * 7) % 190;
      h.view.model.toggleIssuePin(keys[0]);
      h.view.select(keys[(cycle + 5) % keys.length], h.cx, false, false);
      if (cycle % 5 === 0) for (const row of h.host.nestedViews) row.release();
      h.render(); await nextTurn(); h.render();
      assert.ok(live() <= 9, `cycle ${cycle}: two selected views, six viewport actions and one fixed pin`);
      if (cycle % 10 === 0) {
        h.view.model.filter(keys[cycle % keys.length]); h.render();
        assert.ok(live() <= 3, "filtering releases the old viewport");
        h.view.model.filter(""); h.render();
      }
      if (cycle % 20 === 0) {
        h.view.issuesExpanded = false; h.render(); assert.equal(live(), 2);
        h.view.search(h.cx); h.render();
      }
    }
    assert.ok(h.host.nestedViews.length > 2000, "exercise repeated allocation and retirement, not just initialization");
  } finally { await h.view.close(h.cx); }
  assert.equal(live(), 0);
  await h.view.close(h.cx); assert.equal(live(), 0, "close is idempotent");
});

test("released native rows recover after clearing and reopening without stale actions", async () => {
  const h = harness(false, true); h.view.demo = false; h.view.model.pinned = true;
  const settle = async () => { h.render(); await nextTurn(); return h.render(); };
  try {
    h.view.search(h.cx);
    const first = "DEMO-1042", second = "DEMO-1038";
    const issues = [first, second].map(key => h.view.model.details.get(key));
    h.view.select(first, h.cx, false, false);
    let nodes = await settle();
    const stalePin = nodes.get("quick-pin").events.on_change;
    // Native unmounting can discard both row entities while the panel survives.
    // This happens across hide/reopen, empty results and pin placement changes.
    for (const row of h.host.nestedViews) row.release();
    h.view.model.clearList(); await settle();
    h.view.model.merge([first, second]); issues.forEach(issue => h.view.model.accept(issue));
    h.view.select(second, h.cx, false, false);
    nodes = await settle();
    assert.ok(childText(nodes.get("jira-selected-result")).includes(second));
    assert.ok(childText(nodes.get("jira-selected-result")).includes(h.view.model.metadata.get(second).summary));
    assert.equal(nodes.get("quick-refresh").properties.accessibility_label[0], `Refresh ${second}`);
    stalePin(true, h.cx); await settle();
    assert.equal(h.view.model.current.pinnedIssueKey, second, "a retained handler pins the currently displayed issue");
    nodes.get("quick-pin").events.on_change(false, h.cx); nodes = await settle();
    for (let cycle = 0; cycle < 3; cycle++) {
      nodes.get("quick-pin").events.on_change(true, h.cx); nodes = await settle();
      assert.equal(h.view.model.current.pinnedIssueKey, second);
      assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Unpin issue ${second}`);
      nodes.get("quick-pin").events.on_change(false, h.cx); nodes = await settle();
      assert.equal(h.view.model.current.pinnedIssueKey, null);
    }
    nodes.get("quick-copy-key").events.on_click({}, h.cx); await settle();
    assert.deepEqual(h.host.clipboard, [second]);
    h.view.select(first, h.cx, false, false); nodes = await settle();
    assert.ok(childText(nodes.get("jira-selected-result")).includes(first));
    assert.equal(nodes.get("quick-pin").properties.accessibility_label[0], `Pin issue ${first}`);
  } finally { await h.view.close(h.cx); }
});

test("reader prose is escaped into selectable HTML TextView blocks without markdown interpretation", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  const issue = h.view.model.details.get(key);
  const dangerous = '<script>alert("x")</script> &amp; "quotes" \u0000\r\nline\tend';
  h.view.model.accept({ ...issue, description: dangerous });
  const { text } = pressReaderText(h, node => node.properties.textViewText?.includes("<script>"));
  assert.ok(text.properties.textViewHtml.startsWith("<div>"));
  assert.ok(text.properties.textViewHtml.endsWith("</div>"));
  assert.equal(text.properties.textViewHtml.includes("<pre>"), false);
  assert.ok(text.properties.textViewHtml.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"));
  assert.ok(text.properties.textViewHtml.includes("&amp;amp;"), "literal entities are escaped once");
  assert.equal(text.properties.textViewHtml.includes("\u0000"), false);
  assert.equal(text.properties.textViewHtml.includes("\r"), false);
  assert.ok(text.properties.textViewHtml.includes("<br>"), "single newline becomes <br>");
  assert.equal(text.properties.textViewHtml.includes("\n"), false);
  assert.equal(text.properties.textViewHtml.includes("\t"), false);
  assert.equal(text.properties.selectable[0], true);
  assert.equal(text.properties.scrollable[0], false);
  assert.ok(text.properties.textViewText.includes("<script>"));
  assert.ok(text.properties.textViewText.includes("&amp;"));
});

test("readerTextHtml lays text out as proportional prose and keeps structure", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  const issue = h.view.model.details.get(key);
  const html = value => {
    h.view.model.accept({ ...issue, description: value });
    h.render();
    const view = h.host.textViews.filter(node => node.nativeId.endsWith("-description")).at(-1);
    return view?.properties.textViewHtml;
  };
  assert.equal(html("one\n\ntwo\nthree"), "<div>one<br><br>two<br>three</div>");
  assert.equal(html("a\r\nb\rc"), "<div>a<br>b<br>c</div>");
  assert.equal(html("a\n\n\n  \n\nb"), "<div>a<br><br>b</div>", "blank and whitespace-only lines separate paragraphs");
  assert.equal(html("a b  c"), "<div>a b&nbsp; c</div>", "single spaces stay normal, runs alternate");
  assert.equal(html("a     b"), "<div>a&nbsp; &nbsp; &nbsp;b</div>");
  assert.equal(html(" x"), "<div>&nbsp;x</div>");
  assert.equal(html("    x"), "<div>&nbsp; &nbsp; x</div>");
  assert.equal(html("a\tb"), "<div>a&nbsp; &nbsp;b</div>", "tabs reach the next 4-column stop");
  assert.equal(html("\tx"), "<div>&nbsp; &nbsp; x</div>");
  assert.equal(html("ab\tc"), "<div>ab&nbsp; c</div>");
  assert.equal(html("trailing  \nnext"), "<div>trailing&nbsp; <br>next</div>");
  assert.equal(html("<script>alert(1)</script>"), "<div>&lt;script&gt;alert(1)&lt;/script&gt;</div>");
  assert.equal(html("&lt;b&gt; & \"'"), "<div>&amp;lt;b&amp;gt; &amp; &quot;&#39;</div>", "entities round-trip as literal text");
  assert.equal(html("a\u0000b"), "<div>ab</div>");
  assert.equal(/<(?!\/?(div|br)>)/.test(html("<img src=x onerror=1>\n<br>")), false, "only div and br tags are emitted");
  assert.equal(html("intro\n\nGoals\n────────\n\n• one\n• two"), "<div>intro<br><br>Goals<br>• one<br>• two</div>",
    "a projected heading drops its rule and gap and sits on top of its section");
  assert.equal(html("<i>\n────────\n\nx"), "<div>&lt;i&gt;<br>x</div>", "heading text stays escaped");
  assert.equal(html("a\n\n────────\n\nb"), "<div>a<br><br>────────<br><br>b</div>", "a standalone divider stays literal");
});

test("Copy quote turns a copied &nbsp; (U+00A0) back into a normal space", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  const issue = h.view.model.details.get(key);
  h.view.model.accept({ ...issue, description: "if x:\n    y" });
  h.render();
  const text = h.host.textViews.filter(node => node.nativeId.endsWith("-description")).at(-1);
  text.events.on_selection_change({ text: "if x:\n\u00a0\u00a0 \u00a0y" }, h.cx);
  assert.equal(h.view.readerSelection.text, "if x:\n    y");
  assert.equal(h.view.formatQuoteSelection(h.view.readerSelection.text, key), `> if x:\n>     y\n(${key})`);
});

test("reader TextView ids are issue and field keyed, stable across frames, and never reused across issues", () => {
  const h = harness();
  h.view.select("DEMO-1042", h.cx);
  h.render();
  const first = h.host.textViews.find(node => node.nativeId.includes("summary-title"));
  assert.ok(first.nativeId.includes("DEMO-1042"));
  h.render();
  assert.equal(h.host.textViews.find(node => node.nativeId.includes("summary-title")).nativeId, first.nativeId);
  h.view.select("DEMO-1038", h.cx);
  h.render();
  const second = h.host.textViews.find(node => node.nativeId.includes("summary-title"));
  assert.notEqual(second.nativeId, first.nativeId);
  assert.ok(second.nativeId.includes("DEMO-1038"));
  assert.equal(h.host.textViews.some(node => node.nativeId === first.nativeId), false);
});

test("duplicate identical comments get distinct TextView identities", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  const issue = h.view.model.details.get(key);
  const comment = { author: "Sam Sample", created: "2026-10-31T09:30:00Z", body: "Thanks!" };
  h.view.model.accept({ ...issue, comments: [comment, { ...comment }], commentsTotal: 2 });
  h.render();
  h.view.commentsOpen = true;
  h.render();
  const ids = h.host.textViews.filter(node => node.nativeId.includes("-comment-")).map(node => node.nativeId);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test("reader text focus keeps shortcuts and the footer hint after a text press", () => {
  const h = harness();
  h.view.model.current.follow = true;
  const key = h.view.model.current.selected;
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  assert.equal(h.view.readerIsFocused(), true);
  assert.equal(h.view.isPeekFocused(), true);
  assert.equal(h.view.model.current.follow, false, "text interaction pauses Follow");
  assert.equal(h.render().get("jira-reader-hint").properties.invisible, undefined);
  assert.equal(childText(h.render().get("jira-reader-hint")).join(" "), "I List · / Find · Esc Leave");
  assert.equal(h.dispatch("y"), true);
  assert.deepEqual(h.host.clipboard, [key]);
  assert.equal(h.dispatch("c", { platform: true }), false, "Cmd+C belongs to native selection copy");
  assert.equal(h.dispatch("a", { platform: true }), false, "Cmd+A belongs to the focused TextView");
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.readerTextFocus, false, "Escape releases the text focus sub-state");
});

test("reader text focus is released by every focus sink and cannot survive an issue change", () => {
  const h = harness();
  const focusText = () => {
    h.view.readerTextFocus = true; h.view.readerTextFocusContext = h.view.readerContextToken();
    assert.equal(h.view.readerTextFocus, true);
  };
  focusText(); h.view.search(h.cx); assert.equal(h.view.readerIsFocused(), false);
  focusText(); h.view.select("DEMO-1038", h.cx, false, false); assert.equal(h.view.readerIsFocused(), false);
  focusText(); h.view.openOptions(h.cx); assert.equal(h.view.readerIsFocused(), false); h.view.closeOptions(h.cx);
  focusText(); h.view.openHelp(h.cx); assert.equal(h.view.readerIsFocused(), false); h.view.closeHelp(h.cx);
  focusText(); h.view.focusResults(); assert.equal(h.view.readerIsFocused(), false);
  focusText(); h.view.input.onFocus(); assert.equal(h.view.readerIsFocused(), false);
  focusText(); h.dispatch("tab"); assert.equal(h.view.readerIsFocused(), false);
  h.view.input.focus(); focusText(); h.view.model.select("DEMO-1042"); assert.equal(h.view.readerIsFocused(), false, "context change invalidates a stale flag");
  focusText(); h.view.invalidate(h.cx); assert.equal(h.view.readerIsFocused(), false);
  focusText(); h.view.hide(h.cx); assert.equal(h.view.readerIsFocused(), false);
});

test("only reader prose becomes TextView; list rows and chrome stay plain", () => {
  const h = harness();
  h.view.select("DEMO-1042", h.cx);
  h.render();
  const ids = h.host.textViews.map(node => node.nativeId);
  assert.ok(ids.length > 0);
  assert.ok(ids.every(id => id.startsWith("reader-text-")));
  assert.equal(ids.some(id => id.includes("issue-") || id.includes("row-") || id.includes("header-field")), false);
});

test("collapsing Details or Comments unmounts their selectable text", () => {
  const h = harness();
  h.render();
  h.view.detailsOpen = true; h.view.commentsOpen = true;
  h.render();
  const before = h.host.textViews.map(node => node.nativeId);
  assert.ok(before.some(id => id.includes("-priority")));
  assert.ok(before.some(id => id.includes("-comment-")));
  h.view.detailsOpen = false; h.view.commentsOpen = false;
  h.render();
  const after = h.host.textViews.map(node => node.nativeId);
  assert.equal(after.some(id => id.includes("-priority")), false);
  assert.equal(after.some(id => id.includes("-comment-")), false);
});

test("selection copy stays silent and does not reuse the footer copy feedback", () => {
  const h = harness();
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  assert.equal(h.view.copyNote, "");
  h.dispatch("c", { platform: true });
  assert.equal(h.view.copyNote, "");
  assert.deepEqual(h.host.clipboard, []);
});

test("a covered reader selection cannot be copied behind Options or Help", () => {
  const h = harness();
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  h.view.openOptions(h.cx);
  assert.equal(h.dispatch("c", { platform: true }), true, "covered prose copy is consumed");
  assert.deepEqual(h.host.clipboard, []);
  h.view.closeOptions(h.cx);
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  h.view.openHelp(h.cx);
  assert.equal(h.dispatch("c", { platform: true }), true, "Help-covered prose copy is consumed");
  assert.deepEqual(h.host.clipboard, []);
});

test("same-issue refresh keeps the text id but re-escapes changed content", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  h.render();
  const before = h.host.textViews.find(node => node.nativeId.includes("-description"));
  const issue = h.view.model.details.get(key);
  h.view.model.accept({ ...issue, description: "Refreshed <value> & detail" });
  h.render();
  const after = h.host.textViews.find(node => node.nativeId.includes("-description"));
  assert.equal(after.nativeId, before.nativeId);
  assert.notEqual(after.properties.textViewHtml, before.properties.textViewHtml);
  assert.ok(after.properties.textViewHtml.includes("Refreshed &lt;value&gt; &amp; detail"));
});

test("comment identities change on reorder and on an edited body", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  const issue = h.view.model.details.get(key);
  const first = { author: "Sam Sample", created: "2026-10-31T09:30:00Z", body: "First" };
  const second = { author: "Alex Example", created: "2026-10-31T10:00:00Z", body: "Second" };
  h.view.model.accept({ ...issue, comments: [first, second], commentsTotal: 2 });
  h.render(); h.view.commentsOpen = true; h.render();
  const original = h.host.textViews.filter(node => node.nativeId.includes("-comment-")).map(node => node.nativeId);
  h.view.model.accept({ ...issue, comments: [second, first], commentsTotal: 2 });
  h.render();
  const reordered = h.host.textViews.filter(node => node.nativeId.includes("-comment-")).map(node => node.nativeId);
  assert.notDeepEqual(reordered, original);
  h.view.model.accept({ ...issue, comments: [{ ...second, body: "Second edited" }, first], commentsTotal: 2 });
  h.render();
  const edited = h.host.textViews.filter(node => node.nativeId.includes("-comment-")).map(node => node.nativeId);
  assert.notEqual(edited[0], reordered[0]);
});

test("Cmd+C stays native for a visible reader control but is consumed for excluded prose", () => {
  const h = harness();
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  h.view.actionFocus["details-toggle"].focus();
  assert.equal(h.view.readerIsFocused(), false, "a focused reader control supersedes the text sub-state");
  assert.equal(h.dispatch("c", { platform: true }), false, "a visible reader control keeps native copy");
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  h.view.issuesExpanded = true;
  h.view.model.filter("no-such-result");
  assert.equal(h.view.issueActionKey(), null);
  assert.equal(h.dispatch("c", { platform: true }), true, "excluded prose copy is consumed");
  h.view.input.onFocus();
  assert.equal(h.dispatch("c", { platform: true }), false, "the filter keeps its native copy chord");
});

test("clearFilter returns keyboard and copy ownership to the filter after text selection", () => {
  const h = harness();
  pressReaderText(h, node => node.nativeId.includes("summary-title"));
  h.view.issuesExpanded = true;
  h.view.model.filter("no-such-result");
  h.view.clearFilter(h.cx);
  assert.equal(h.view.readerIsFocused(), false);
  assert.equal(h.view.typing, true);
  assert.equal(h.dispatch("c", { platform: true }), false, "the filter keeps its native copy chord");
});

test("reader rendering lazily recreates text caches for a surviving hot-reloaded copy", () => {
  const h = harness();
  h.render();
  delete h.view.readerTextCache;
  delete h.view.commentHashCache;
  h.view.commentsOpen = true;
  assert.doesNotThrow(() => h.render());
  assert.ok(h.host.textViews.length > 0);
});

test("workspace sources stay beside the title as 32px icons at every width", () => {
  const h = harness(); h.view.demo = false; h.host.theme.selected = "#123456";
  for (const [width, font] of [[420, 13], [360, 13], [359, 13], [300, 13], [300, 20], [360, 20], [420, 20], [539, 20], [540, 20]]) {
    h.view.width = width; h.host.settings.ui_font_size = font;
    const nodes = h.render();
    assert.equal(nodes.has("jira-source-row"), false, `${width}px / ${font}px`);
    const parent = nodes.get("jira-peek-title");
    if (h.view.presentation === "guard") {
      assert.equal(nodes.has("jira-workspace-sources"), false, `${width}px / ${font}px Guard sources`);
      assert.equal(nodes.has("more"), false, `${width}px / ${font}px Guard More`);
      assert.ok(descendants(parent).includes(nodes.get("hide")), `${width}px / ${font}px Guard close`);
      continue;
    }
    assert.equal(h.view.presentation, "stack", `${width}px / ${font}px keeps Stack mode`);
    assert.ok(descendants(parent).includes(nodes.get("jira-workspace-sources")));
    assert.equal(descendants(nodes.get("jira-peek-body")).includes(nodes.get("jira-workspace-sources")), false);
    for (const [id, label, icon] of [["terminal", "Terminal", "terminal"], ["mine", "My work", "user-check"],
      ["text", "Search Jira", "search"]]) {
      const button = nodes.get(`source-${id}`);
      assert.deepEqual(childText(button), [], `${width}px / ${font}px ${id}`);
      assert.ok(descendants(button).some(node => node.properties?.asset?.endsWith(`/icons/${icon}.svg`)));
      assert.equal(button.properties.accessibility_label[0], label);
      assert.equal(descendants(parent).find(node => node.childNodes?.includes(button)).properties.tooltip[0], label);
      assert.equal(button.properties.pressed[0], id === "terminal");
      assert.deepEqual(button.properties.size, [32]);
      if (id === "terminal") {
        assert.deepEqual(button.properties.text_color, [h.host.theme.accent], "the active source uses the accent icon");
        assert.deepEqual(button.properties.bg, [h.host.theme.selected], "the active source paints its tile");
      } else {
        assert.deepEqual(button.properties.text_color, [h.host.theme.muted]);
        assert.equal(button.properties.bg, undefined);
      }
    }
  }
  for (const [width, font] of [[420, 13], [300, 13]]) {
    h.view.width = width; h.host.settings.ui_font_size = font;
    h.view.actionFocus["source-text"].focus();
    assert.deepEqual(childText(h.render().get("jira-focus-caption")), ["Search Jira"], `${width}px`);
  }
  h.host.theme.selected = "#123456";
  const focusedSource = h.render().get("source-text");
  assert.deepEqual(focusedSource.properties.bg, ["#123456"], "focus keeps the visible tile");
  h.view.openOptions(h.cx);
  assert.equal(h.render().has("jira-workspace-sources"), false, "no source controls behind Options");
  const before = h.view.model;
  h.view.switchWorkspace("text", h.cx);
  assert.equal(h.view.model, before, "covered navigation cannot switch the source");
});

test("source activation retains native focus and repeated activation leaves the reader unchanged", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.render().get("source-text").events.on_change(true, h.cx);
  assert.equal(h.view.workspaceSource, "text");
  assert.equal(h.view.actionFocus["source-text"].is_focused(), true);
  h.view.discoveryInput.edit("orchard");
  h.view.discover(h.cx);
  const token = h.view.model.pending;
  h.view.model.acceptPage(token, { rows: [{ key: "DEMO-701", summary: "Fictional orchard" }], nextPageToken: "page-two", isLast: false }, 1234);
  h.view.model.pending = null;
  h.view.model.select("DEMO-701"); h.view.issuesExpanded = false;
  const generation = h.view.viewGeneration, modelBefore = h.view.model;
  h.render().get("source-text").events.on_change(false, h.cx);
  assert.equal(h.view.issuesExpanded, false);
  assert.equal(h.view.viewGeneration, generation);
  assert.equal(h.view.model, modelBefore);
  assert.equal(h.render().get("source-text").properties.pressed[0], true);
  h.view.discoveryBack(h.cx);
  assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.view.model.submitted, "orchard");
  assert.equal(h.view.model.nextPageToken, "page-two");
});

test("workspace roundtrip restores reader, draft, results filter and its native list handle", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  const terminal = h.view.model;
  h.view.switchWorkspace("text", h.cx);
  h.view.discoveryInput.edit("orchard"); h.view.discover(h.cx);
  h.view.model.acceptPage(h.view.model.pending, { rows: [{ key: "DEMO-701", summary: "Fictional orchard" }], nextPageToken: "", isLast: true }, 1234);
  h.view.model.pending = null;
  h.view.model.filter("701"); h.view.model.select("DEMO-701");
  h.view.issuesExpanded = false; h.view.discoveryInput.edit("unsent draft");
  const search = h.view.model, scroll = h.view.listScroll;
  h.view.switchWorkspace("terminal", h.cx);
  assert.equal(h.view.model, terminal);
  h.view.switchWorkspace("text", h.cx);
  assert.equal(h.view.model, search); assert.equal(h.view.listScroll, scroll);
  assert.equal(h.view.issuesExpanded, false);
  assert.equal(h.view.model.current.selected, "DEMO-701");
  assert.equal(h.view.input.value(), "701");
  assert.equal(h.view.discoveryInput.value(), "unsent draft");
  assert.equal(h.view.model.submitted, "orchard");
  h.view.discoveryBack(h.cx);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.input.value(), "701");
});

test("selected collection row renders refreshed status while reader keeps its own body", () => {
 const h=harness(); h.view.demo=false; h.view.pump=()=>{};
 h.view.switchWorkspace("mine",h.cx); const m=h.view.model; m.config={...m.config,ttl:10};
 m.acceptPage(m.pending,{rows:[{key:"DEMO-701",summary:"Old orchard",status:"Open"}],nextPageToken:"",isLast:true},100);
 m.pending=null; h.view.select("DEMO-701",h.cx);
 m.accept({key:"DEMO-701",summary:"Old orchard",status:"Open",description:"Retained body",fetchedAt:100},100);
 h.view.discoveryBack(h.cx);
 m.acceptPage(m.begin(),{rows:[{key:"DEMO-701",summary:"New orchard",status:"Done"}],nextPageToken:"",isLast:true},200);
 m.filter("Done");
 const row=childText(h.render().get("jira-selected-result"));
 assert.ok(row.includes("Done"),JSON.stringify(row)); assert.equal(row.includes("Open"),false);
 assert.ok(row.includes("New orchard"));
 h.view.select("DEMO-701",h.cx);
 assert.ok(childText(h.render().get("jira-issue-actions")).includes("Open"),"reader status belongs to retained body");
});


test("the demo description matches the real projection of a paragraph, heading and three-item list", () => {
  // projection.rs: paragraph "text\n\n"; heading "text\n────────\n\n"; listItem "• text\n"; bulletList adds "\n\n".
  // The reader trims the trailing newlines, so the demo omits the three the projection ends with.
  const projected = ["Returning from a product should restore filters and position.\n\n",
    "Acceptance criteria\n────────\n\n",
    ["Keep the selected category and price range.", "Restore the previous scroll position.", "Support browser Back and the catalog link."]
      .map(item => `• ${item}\n`).join("") + "\n\n"].join("");
  assert.equal(harness().view.model.details.get("DEMO-1042").description, projected.trimEnd());
});

test("the demo's disabled source tabs tint only the active source; live panels and other disabled toggles are unchanged", () => {
  const demo = harness(); assert.equal(demo.view.demo, true);
  // The shared theme lacks these roles; define them so every comparison is a real colour.
  Object.assign(demo.host.theme, { dim: "#555566", selected: "#223344" });
  const theme = demo.host.theme, nodes = demo.render();
  const active = nodes.get("source-terminal");
  assert.equal(active.properties.disabled[0], true, "the active source stays disabled in the demo");
  assert.equal(active.properties.pressed[0], true, "the pressed state stays exposed");
  assert.equal(active.properties.tab_stop[0], false, "a disabled source is not a tab stop");
  assert.deepEqual(active.properties.text_color, [theme.accent], "the active source keeps the accent");
  assert.deepEqual(active.properties.bg, [theme.selected], "the active source keeps the pressed fill");
  assert.equal(active.properties.cursor_pointer, undefined);
  for (const id of ["source-mine", "source-text"]) {
    const idle = nodes.get(id);
    assert.equal(idle.properties.disabled[0], true, id);
    assert.equal(idle.properties.pressed[0], false, id);
    assert.deepEqual(idle.properties.text_color, [theme.dim], `${id} stays dim`);
    assert.equal(idle.properties.bg, undefined, `${id} has no fill`);
  }
  const live = harness(); live.view.demo = false; live.view.pump = () => {};
  Object.assign(live.host.theme, { dim: "#555566", selected: "#223344" });
  const liveActive = live.render().get("source-terminal");
  assert.equal(liveActive.properties.disabled[0], false);
  assert.deepEqual(liveActive.properties.text_color, [live.host.theme.accent]);
  assert.deepEqual(liveActive.properties.bg, [live.host.theme.selected]);
  const other = demo.view.toggle("source-terminal", "", true, () => {}, demo.host.theme, "Terminal", "Terminal", true,
    { icon: "terminal", iconOnly: true, quiet: true }).childNodes[0];
  assert.deepEqual(other.properties.text_color, [theme.dim], "another pressed, disabled icon toggle has no tint");
  assert.equal(other.properties.bg, undefined);
});

test("source commands preserve drafts, saved views and auxiliary screen guards", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  const terminal = h.view.model;
  h.view.handleCommand("source-search", h.cx);
  assert.equal(h.view.workspaceSource, "text");
  assert.equal(h.view.model.status, "idle", "switching does not submit Search");
  h.view.discoveryInput.edit("unsent orchard");
  const search = h.view.model;
  h.view.handleCommand("source-mine", h.cx);
  assert.equal(h.view.workspaceSource, "mine");
  const token = h.view.model.pending;
  h.view.handleCommand("source-mine", h.cx);
  assert.equal(h.view.model.pending, token, "repeated activation does not refresh");
  h.view.handleCommand("source-terminal", h.cx);
  assert.equal(h.view.model, terminal);
  h.view.handleCommand("source-search", h.cx);
  assert.equal(h.view.model, search);
  assert.equal(h.view.discoveryInput.value(), "unsent orchard");
  for (const screen of ["moreOpen", "connectionSettings", "fieldEditor", "setup", "helpTopic"]) {
    h.view[screen] = true;
    h.view.handleCommand("source-terminal", h.cx);
    assert.equal(h.view.model, search, screen);
    h.view[screen] = null;
  }
});

test("collection refresh and Search use the shared toolbar action slot", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("mine", h.cx);
  const m = h.view.model;
  m.acceptPage(m.pending, { rows: [], nextPageToken: "", isLast: true }, 1234);
  m.pending = null;
  const refresh = h.render().get("discovery-submit");
  assert.deepEqual(childText(refresh), []);
  assert.ok(descendants(h.render().get("jira-navigation")).some(node => node.nativeId === "discovery-submit"));
  assert.ok(h.render().get("discovery-status").properties.tooltip[0].includes(h.view.freshnessLabel(m)));
  assert.equal(refresh.properties.accessibility_label[0], "Refresh My work");
  click(h, "discovery-submit");
  assert.equal(m.status, "loading");
  h.view.switchWorkspace("text", h.cx);
  const submit = h.render().get("discovery-submit");
  assert.deepEqual(childText(submit), []);
  assert.equal(submit.properties.accessibility_label[0], "Search Jira");
  h.view.discoveryInput.edit("orchard"); click(h, "discovery-submit");
  assert.equal(h.view.model.submitted, "orchard");
});

test("Options, Fields and Connection share a header Back target", () => {
  const h = harness();
  h.view.openOptions(h.cx);
  for (const screen of ["options", "fields", "connection"]) {
    if (screen === "fields") h.view.openFields(h.cx);
    if (screen === "connection") { h.view.demo = false; h.view.openConnection(h.cx); }
    const nodes = h.render(), id = screen === "connection" ? "settings-back" : `${screen}-back`;
    const back = nodes.get(id);
    assert.ok(descendants(nodes.get("jira-peek-title")).includes(back));
    assert.deepEqual(childText(back), ["←"]);
    assert.equal(back.properties.size[0], 32);
    if (screen !== "options") { click(h, id); assert.equal(h.view.moreOpen, true); }
  }
});


test("Search status, cancel and pagination stay in the shared footer", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("text", h.cx);
  let nodes = h.render();
  assert.ok(descendants(nodes.get("jira-navigation")).includes(nodes.get("discovery-submit")));
  assert.ok(descendants(nodes.get("jira-control-hint")).includes(nodes.get("discovery-status")));
  assert.equal(nodes.has("discovery-search-row"), false);
  assert.equal(nodes.has("discovery-actions"), false);
  assert.ok(nodes.get("discovery-status").properties.tooltip[0].includes("Search by words or key"));
  h.view.discoveryInput.edit("orchard"); click(h, "discovery-submit");
  nodes = h.render();
  assert.ok(nodes.has("discovery-cancel"));
  assert.ok(nodes.get("discovery-status").properties.tooltip[0].includes("Searching…"));
  assert.ok(descendants(nodes.get("jira-control-hint")).includes(nodes.get("discovery-cancel")));
  const m = h.view.model;
  m.acceptPage(m.pending, { rows: [], nextPageToken: "page-two", isLast: false }, 1234);
  m.pending = null;
  assert.ok(h.render().has("discovery-more"));
  click(h, "discovery-more");
  assert.equal(m.pending.page, "page-two");
  m.acceptPage(m.pending, { rows: [], nextPageToken: "", isLast: true }, 1235);
  m.pending = null;
  nodes = h.render();
  assert.equal(nodes.has("discovery-more"), false);
  assert.equal(nodes.has("discovery-actions"), false);
  assert.ok(nodes.has("discovery-status"));
});


test("the idle Search footer hides its title only while the empty body shows it", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("text", h.cx);
  const m = h.view.model, title = "Search by words or key";
  assert.equal(m.status, "idle");
  h.view.handle.focus();
  let nodes = h.render();
  assert.ok(childText(nodes.get("issue-list")).includes(title), "the empty body shows the title");
  let status = nodes.get("discovery-status");
  assert.deepEqual(status.childNodes, [" "], "the footer paints one space, not the visible title, so the target keeps its line height");
  assert.ok(status.properties.tooltip[0].includes(title), "the tooltip keeps the title");
  assert.ok(status.properties.accessibility_label[0].includes(title), "the label keeps the title");
  assert.deepEqual(status.properties.role, ["status"]);
  const hint = nodes.get("jira-control-hint");
  assert.deepEqual(hint.childNodes, [nodes.get("discovery-footer"), nodes.get("shortcuts")], "? Keys stays after the footer slot");
  assert.ok(descendants(nodes.get("discovery-footer")).includes(status));
  assert.deepEqual(childText(nodes.get("shortcuts")), ["? Keys"]);
  assert.ok(status.properties.flex_1, "the status slot still fills the row");
  // A focus caption stays visible in the same slot.
  h.view.actionFocus["source-text"].focus();
  assert.deepEqual(childText(h.render().get("discovery-status")), ["Search Jira"], "an icon focus caption stays visible");
  h.view.handle.focus();
  // Retained keys put the list in the body, so the footer keeps its title.
  m.current.keys = ["DEMO-701"]; m.metadata.set("DEMO-701", { key: "DEMO-701", summary: "Fictional orchard" });
  nodes = h.render();
  assert.equal(m.compactSlots().length, 1, "a retained row replaces the empty body");
  assert.equal(childText(nodes.get("issue-list")).includes(title), false);
  assert.deepEqual(childText(nodes.get("discovery-status")), [title], "the footer is the only place for the title");
});

test("render defers source and toolbar work, rechecks current state, and leaves idle ticks quiet", () => {
  const h = harness(); terminalFixture(h);
  h.view.model.pinned = false;
  const original = h.view.model.source;
  let scans = 0; h.view.scan = () => { scans++; }; h.view.pump = () => {};
  h.render(false);
  assert.equal(h.view.model.source, original);
  assert.equal(scans, 0);
  h.host.focus.terminal = "t-replacement"; h.host.focus.shown = "t-replacement";
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.model.source, "t-replacement");
  assert.equal(scans, 1);
  h.render();
  const count = h.host.notifications;
  h.view.rowWakeTimer.fire(); h.view.rowWakeTimer.fire();
  assert.equal(h.host.notifications, count, "idle wake must not redraw");
  const panel = h.host.layout.children[0];
  h.host.shared.set("jira-peek.browse", {id:panel.id,at:h.view.now(),space:"space-a",tab:"tab-a"});
  h.render(false); panel.hidden = true;
  h.view.rowWakeTimer.fire();
  assert.equal(h.view.input.is_focused(), false, "hidden panel cannot claim focus from a previous render");
  panel.hidden = false; h.render(false); const wake = h.view.rowWakeTimer; h.view.close(h.cx); wake.fire();
  assert.equal(h.view.input.is_focused(), false, "closed panel cannot consume deferred work");
});

test("source query restoration tolerates synchronous input change and resets its guard on failure", () => {
  const h = harness();
  h.view.model.filter("fictional restored draft");
  const revision = h.view.model.current.query;
  const preview = h.view.filterPreview = { query: revision };
  const clearFocus = h.view.clearFocus = h.view.model.current;
  h.view.syncInput();
  assert.equal(h.view.filterPreview, preview);
  assert.equal(h.view.clearFocus, clearFocus);
  assert.equal(h.view.input.value(), revision);
  assert.equal(h.view.model.current.query, revision);
  assert.equal(h.view.syncing, false);
  h.view.model.filter("another draft");
  h.view.input.set_value = () => { throw new Error("fictional input failure"); };
  assert.throws(() => h.view.syncInput(), /fictional input failure/);
  assert.equal(h.view.syncing, false);
});

test("stale pin focus recovery waits for the native wake and respects a newer focus owner", () => {
  const h = harness();
  h.view.actionFocus["pinned-return"].focus();
  assert.ok(h.render(false).has("pin-focus-retained"), "keep native focus mounted until the wake");
  assert.equal(h.view.actionFocus["pinned-return"].is_focused(), true);
  h.view.actionFocus.help.focus(); h.view.rowWakeTimer.fire();
  assert.equal(h.view.actionFocus.help.is_focused(), true);
  h.view.actionFocus["pinned-return"].focus(); h.render(false); h.view.rowWakeTimer.fire();
  assert.equal(h.view.actionFocus["pinned-return"].is_focused(), false);
});


test("all sources share one toolbar and input geometry with source-specific intent", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  for (const width of [300, 360, 420]) for (const font of [13, 16, 20]) {
    h.view.width = width; h.host.settings.ui_font_size = font;
    if (h.view.presentation !== "stack") continue;
    let geometry;
    for (const source of ["terminal", "mine", "text"]) {
      h.view.switchWorkspace(source, h.cx); h.view.issuesExpanded = true;
      const nodes = h.render(), input = nodes.get("jira-query-input");
      const current = [nodes.get("jira-navigation").properties.gap, nodes.get("jira-filter-bar").properties.h, nodes.get("search").properties.h];
      geometry ||= current; assert.deepEqual(current, geometry);
      assert.equal(input.properties.inputState, source === "text" ? h.view.discoveryInput : h.view.input);
      assert.equal(input.properties.inputState.options.placeholder, source === "text"
        ? "Jira by words or key" : "loaded issues");
      assert.deepEqual(childText(nodes.get("jira-search-mode")), [source === "text" ? "Search" : "Filter"]);
      assert.equal(nodes.has("discovery-back"), false);
      assert.equal(nodes.has("follow"), source === "terminal");
      assert.equal(nodes.has("jira-filter-keycap"), source !== "text",
        "only the local filter advertises the / key");
      assert.equal(nodes.has("clear-list-inline"), false, "the filter row has no list action");
      assert.equal(nodes.has("jira-header-menu"), false);
      assert.equal([...nodes.values()].filter(node => node.properties.inputState).length, 1);
    }
  }
});

test("Search typing and clearing only edit its draft; Enter explicitly submits", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("text", h.cx); h.view.search(h.cx);
  const m = h.view.model;
  assert.equal(h.view.discoveryInput.is_focused(), true);
  h.view.discoveryInput.edit("orchard");
  assert.ok(!m.pending); assert.equal(m.submitted, ""); assert.equal(m.current.query, "");
  h.view.discoveryInput.events.submit({}, h.cx);
  assert.equal(m.pending.query, "orchard");
  m.acceptPage(m.pending, { rows: [{key:"DEMO-701",summary:"Fictional orchard"}],nextPageToken:"next",isLast:false }, 1234);
  m.pending=null;
  h.view.discoveryInput.edit("unsent draft");
  assert.equal(m.submitted,"orchard"); assert.deepEqual(m.rows(),["DEMO-701"]);
  assert.ok(h.render().has("jira-submit-keycap"));
  assert.match(childText(h.render().get("discovery-status")).join(" "), /Results for “orchard”/);
  click(h,"clear-search");
  assert.equal(m.draft,""); assert.equal(m.submitted,"orchard"); assert.equal(m.nextPageToken,"next");
  assert.deepEqual(m.rows(),["DEMO-701"]); assert.equal(m.pending,null);
  assert.equal(h.view.discoveryInput.is_focused(),true);
});

test("Search reader entry, Issues, find commands and arrows focus the visible field or results", () => {
  const h = harness(); h.view.demo=false; h.view.pump=()=>{};
  h.view.switchWorkspace("text",h.cx); h.view.discoveryInput.edit("orchard"); h.view.discover(h.cx);
  const m=h.view.model;
  m.acceptPage(m.pending,{rows:[{key:"DEMO-701",summary:"Fictional orchard"}],nextPageToken:"",isLast:true},1234); m.pending=null;
  h.view.select("DEMO-701",h.cx);
  const generation=h.view.viewGeneration;
  click(h,"discovery-submit");
  assert.equal(h.view.issuesExpanded,true); assert.equal(h.view.discoveryInput.is_focused(),true);
  assert.equal(h.view.viewGeneration,generation,"opening the field does not submit");
  h.view.discoveryInput.edit("unsent draft");
  h.view.keyDown({key:"arrowdown"},h.cx);
  assert.equal(h.view.handle.is_focused(),true);
  h.render().get("issue-list").events.on_key_down({key:"enter"},h.cx);
  assert.equal(h.view.issuesExpanded,false);
  h.view.toggleIssues(h.cx);
  assert.equal(h.view.discoveryInput.is_focused(),true); assert.equal(m.draft,"unsent draft");
  assert.deepEqual(h.view.discoveryInput.selection,{start:0,end:12});
  h.view.keyDown({key:"escape"},h.cx);
  assert.equal(h.view.handle.is_focused(),true);
  h.view.handleCommand("search",h.cx);
  assert.equal(h.view.discoveryInput.is_focused(),true);
  h.view.openHelp(h.cx); h.view.closeHelp(h.cx);
  assert.equal(h.view.discoveryInput.is_focused(),true,"Help returns to the visible Search field");
  h.view.openOptions(h.cx); h.view.closeOptions(h.cx);
  assert.equal(h.view.discoveryInput.is_focused(),true,"Options returns to the visible Search field");
  h.view.switchWorkspace("mine",h.cx); h.view.search(h.cx);
  assert.equal(h.view.input.is_focused(),true);
});


function refreshingMyWork() {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("mine", h.cx);
  const m = h.view.model;
  m.acceptPage(m.pending, {rows:[{key:"DEMO-701",summary:"Fictional orchard"}],nextPageToken:"",isLast:true}, 100);
  m.pending = null;
  m.accept({key:"DEMO-701",summary:"Fictional orchard",description:"Retained reading body",fetchedAt:100}, 100);
  h.view.select("DEMO-701", h.cx);
  h.cx.spawn = fn => { h.host.jobs.push(fn(h.cx)); return {cancel() {}}; };
  return h;
}

test("My work refresh preserves the reader through loading, success and failure", async () => {
  for (const error of [null, "request_failed", "permission_denied", "rate_limited"]) {
    const h = refreshingMyWork(), m = h.view.model, body = m.details.get("DEMO-701");
    let finish;
    h.view.bridge = () => new Promise(resolve => { finish = resolve; });
    h.view.discover(h.cx); h.view.pumpDiscovery(h.cx);
    assert.equal(h.view.issuesExpanded, false, "loading keeps the reader");
    assert.equal(h.view.issueActionKey(), "DEMO-701");
    assert.equal(m.details.get("DEMO-701"), body);
    finish(error ? {ok:false,error,retryAfter:10} : {ok:true,context:m.config.context,
      rows:[{key:"DEMO-701",summary:"Updated orchard",status:"Done"}],nextPageToken:"",isLast:true});
    await Promise.all(h.host.jobs);
    assert.equal(h.view.issuesExpanded, false);
    assert.equal(h.view.issueActionKey(), "DEMO-701");
    assert.equal(m.details.get("DEMO-701"), body);
    assert.equal(h.view.readerHandle.is_focused(), true);
    assert.equal(m.status, error || "ready");
  }
});

test("My work refresh returns to the list if its reader disappears without picking another issue", async () => {
  const h = refreshingMyWork(), m = h.view.model;
  h.view.bridge = async () => ({ok:true,context:m.config.context,
    rows:[{key:"DEMO-702",summary:"Another fictional orchard"}],nextPageToken:"",isLast:true});
  h.view.actionFocus["source-mine"].focus();
  h.view.discover(h.cx); h.view.pumpDiscovery(h.cx); await Promise.all(h.host.jobs);
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(m.current.selected, null); assert.equal(h.view.issueActionKey(), null);
  assert.deepEqual(m.rows(), ["DEMO-702"]);
  assert.equal(m.details.has("DEMO-701"), false);
  assert.equal(h.view.actionFocus["source-mine"].is_focused(), true, "completion does not steal focus");
});

test("canceling a reader refresh ignores its late result and retains reading state", async () => {
  const h = refreshingMyWork(), m = h.view.model;
  let finish;
  h.view.bridge = () => new Promise(resolve => { finish = resolve; });
  h.view.discover(h.cx); h.view.pumpDiscovery(h.cx);
  click(h, "discovery-cancel");
  finish({ok:true,context:m.config.context,rows:[],nextPageToken:"",isLast:true});
  await Promise.all(h.host.jobs);
  assert.equal(h.view.issuesExpanded, false); assert.equal(h.view.issueActionKey(), "DEMO-701");
  assert.equal(m.status, "canceled"); assert.ok(m.details.has("DEMO-701"));
  assert.equal(h.view.readerHandle.is_focused(), true);
});

test("refresh completion respects a deliberate return to the list", async () => {
  const h = refreshingMyWork(), m = h.view.model;
  let finish;
  h.view.bridge = () => new Promise(resolve => { finish = resolve; });
  h.view.discover(h.cx); h.view.pumpDiscovery(h.cx);
  h.view.toggleIssues(h.cx);
  finish({ok:true,context:m.config.context,rows:[{key:"DEMO-701",summary:"Updated orchard"}],nextPageToken:"",isLast:true});
  await Promise.all(h.host.jobs);
  assert.equal(h.view.issuesExpanded, true); assert.equal(h.view.input.is_focused(), true);
});

test("Search empty states distinguish idle, loading, complete, partial and failed results", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("text", h.cx);
  const m = h.view.model, text = () => childText(h.render().get("issue-list"));
  const terminalHint = () => text().some(line => /terminal|scan the screen|Keys from this/i.test(line));
  assert.ok(text().includes("Search by words or key"));
  assert.equal(terminalHint(), false, "a Search state without a detail never borrows the terminal hint");
  h.view.discoveryInput.edit("orchard"); h.view.discover(h.cx);
  assert.ok(text().includes("Searching…")); assert.equal(terminalHint(), false);
  assert.equal(text().some(line => line.includes("orchard")), false, "loading says it once, without echoing the query");
  m.acceptPage(m.pending, {rows:[],nextPageToken:"next",isLast:false}, 100); m.pending = null;
  assert.ok(text().includes("No issues in this page")); assert.ok(h.render().has("discovery-more"));
  h.view.discover(h.cx, true);
  m.acceptPage(m.pending, {rows:[],nextPageToken:"",isLast:true}, 101); m.pending = null;
  h.view.discoveryInput.edit("unsent draft");
  assert.ok(text().includes("No issues found for “orchard”"));
  assert.equal(terminalHint(), false);
  assert.equal(text().some(line => line.includes("unsent draft")), false);
  m.nextPageToken = "bounded"; m.seenTokens = new Set(Array.from({length:199},(_,i)=>String(i)));
  assert.ok(text().includes("No issues loaded · page limit reached")); assert.equal(h.render().has("discovery-more"), false);
  for (const [status,title] of [["canceled","Search canceled"],["request_failed","Search failed"],
    ["permission_denied","Access denied"],["rate_limited","Rate limited · retry later"],
    ["discovery_unsupported","Search unavailable"],["invalid_request","Check your search"]]) {
    m.status = status;
    assert.ok(text().includes(title), status);
    assert.equal(text().some(line => line.startsWith("No issues found")), false);
  }
});

test("Search empty-state titles take the blocked tone only for real failures", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.host.theme.blocked = "#f7768e";
  h.view.switchWorkspace("text", h.cx);
  const m = h.view.model, blocked = h.host.theme.blocked;
  const titleColour = title => {
    const node = descendants(h.render().get("issue-list")).find(n => childText(n).join("") === title && n.properties.font_semibold);
    assert.ok(node, `${title} is painted as an empty-state title`);
    return node.properties.text_color?.[0];
  };
  for (const [status, title, failed] of [
    ["idle", "Search by words or key", false], ["loading", "Searching…", false],
    ["canceled", "Search canceled", false], ["discovery_unsupported", "Search unavailable", false],
    ["invalid_request", "Check your search", false],
    ["request_failed", "Search failed", true], ["permission_denied", "Access denied", true],
    ["rate_limited", "Rate limited · retry later", true],
    ["fictional_backend_error", "Search failed", true]]) {
    m.status = status;
    assert.equal(titleColour(title), failed ? blocked : undefined, status);
  }
  m.status = "ready"; m.submitted = "orchard";
  assert.equal(titleColour("No issues found for “orchard”"), undefined, "no results is not a failure");
  delete h.host.theme.blocked; m.status = "request_failed";
  assert.equal(titleColour("Search failed"), h.host.theme.muted, "blocked falls back to muted");
  h.host.theme.blocked = blocked; m.status = "permission_denied";
  assert.equal(h.render().get("discovery-status").properties.text_color, undefined, "the footer keeps its own tone");
});

test("collection footer keeps errors concise and exposes their full details despite icon focus", () => {
  const h = refreshingMyWork(), m = h.view.model;
  h.view.actionFocus["source-mine"].focus();
  for (const [status,title,detail] of [
    ["request_failed","List may be stale","Refresh My work."],
    ["permission_denied","Access denied · list may be stale","Check access and scopes"],
    ["rate_limited","Rate limited · retry later","Retry shortly."],
    ["discovery_unsupported","My work unavailable","My work isn’t available for this connection."]]) {
    m.status = status;
    const node = h.render().get("discovery-status");
    assert.deepEqual(childText(node), [title]);
    assert.ok(node.properties.tooltip[0].includes(detail));
    assert.ok(node.properties.tooltip[0].includes(m.config.base));
    assert.equal(node.properties.accessibility_label[0], node.properties.tooltip[0]);
  }
});

test("a retained My work failure names the stale list and leaves the issue fetch stamp alone", () => {
  const h = refreshingMyWork(), m = h.view.model;
  h.view.width = 296; h.view.height = 400;
  const before = h.render(), freshness = () => childText(h.render().get("jira-freshness"));
  m.status = "request_failed";
  const nodes = h.render();
  assert.deepEqual(childText(nodes.get("discovery-status")), ["List may be stale"]);
  assert.ok(nodes.get("discovery-retry"), "Retry stays beside the stale list note at a narrow width");
  assert.deepEqual(freshness(), childText(before.get("jira-freshness")),
    "the collection failure never rewrites the issue timestamp");
  assert.match(nodes.get("jira-freshness").properties.accessibility_label[0], /Fetched/);
  assert.equal(m.details.get("DEMO-701").fetchedAt, 100);
});

test("My work Retry refreshes the collection once and retains reader, filter and fetch times", async () => {
  const h = refreshingMyWork(), m = h.view.model;
  h.view.search(h.cx); h.view.input.edit("orchard"); h.view.select("DEMO-701", h.cx); m.status = "request_failed";
  const body = m.details.get("DEMO-701"), fetchedAt = m.fetchedAt, calls = [];
  let finish;
  h.view.bridge = (...args) => { calls.push(args); return new Promise(resolve => { finish = resolve; }); };
  const retry = h.render().get("discovery-retry");
  h.view.actionFocus["discovery-retry"].focus();
  retry.events.on_click({}, h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true, "unmounting Retry returns focus to its reader");
  assert.equal(h.view.issuesExpanded, false);
  assert.equal(h.view.input.value(), "orchard");
  assert.equal(m.fetchedAt, fetchedAt);
  assert.equal(m.details.get("DEMO-701"), body);
  assert.equal(h.render().has("discovery-retry"), false);
  retry.events.on_click({}, h.cx);
  h.view.pumpDiscovery(h.cx);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["discover", m.config.context, "mine", "", ""]);
  finish({ok:true,context:m.config.context,rows:[{key:"DEMO-701",summary:"Fictional orchard"}],nextPageToken:"",isLast:true});
  await Promise.all(h.host.jobs);
  assert.equal(m.status, "ready");
  assert.equal(h.view.issuesExpanded, false);
  assert.equal(h.view.input.value(), "orchard");
  assert.equal(m.details.get("DEMO-701"), body);
  assert.equal(h.render().has("discovery-retry"), false);
  assert.deepEqual(childText(h.render().get("discovery-status")), [" "], "the footer does not repeat the Issues count");
});

test("My work Retry preserves list context and does not reopen a reader", () => {
  const h = refreshingMyWork(), m = h.view.model;
  h.view.toggleIssues(h.cx); m.filter("orchard"); h.view.syncInput(); m.status = "request_failed";
  h.view.actionFocus["discovery-retry"].focus(); click(h, "discovery-retry");
  assert.equal(h.view.issuesExpanded, true);
  assert.equal(h.view.handle.is_focused(), true);
  assert.equal(h.view.input.value(), "orchard");
  assert.equal(m.status, "loading");
});

test("collection Retry only handles retained My work first-page request failures", () => {
  const h = refreshingMyWork(), m = h.view.model;
  for (const status of ["ready", "loading", "canceled", "permission_denied", "rate_limited", "discovery_unsupported"]) {
    m.status = status; assert.equal(h.render().has("discovery-retry"), false, status);
  }
  m.status = "request_failed"; m.nextPageToken = "fictional-next";
  h.view.toggleIssues(h.cx);
  assert.equal(h.render().has("discovery-retry"), false, "failed pagination retains Load more");
  assert.equal(h.render().has("discovery-more"), true);
  m.nextPageToken = ""; m.current.keys = [];
  assert.equal(h.render().has("discovery-retry"), false, "empty collection uses its existing recovery");
  h.view.switchWorkspace("text", h.cx);
  h.view.model.status = "request_failed"; h.view.model.current.keys = ["DEMO-701"];
  assert.equal(h.render().has("discovery-retry"), false, "Search retains submitted-query ownership");
});

test("retired collection Retry callbacks cannot act after source or auxiliary roundtrips", () => {
  for (const boundary of ["source", "options", "closed"]) {
    const h = refreshingMyWork(), m = h.view.model;
    m.status = "request_failed";
    const retry = h.render().get("discovery-retry");
    if (boundary === "source") { h.view.switchWorkspace("terminal", h.cx); h.view.switchWorkspace("mine", h.cx); }
    else if (boundary === "options") { h.view.openOptions(h.cx); h.view.closeOptions(h.cx); }
    else h.view.closed = true;
    const generation = m.generation;
    retry.events.on_click({}, h.cx);
    assert.equal(m.status, "request_failed", boundary);
    assert.equal(m.generation, generation, boundary);
  }
});

test("Retry recovers a removed reader's focus without overriding a deliberate focus move", async () => {
  for (const moved of [false, true]) {
    const h = refreshingMyWork(), m = h.view.model;
    m.status = "request_failed";
    let finish;
    h.view.bridge = () => new Promise(resolve => { finish = resolve; });
    click(h, "discovery-retry"); h.view.pumpDiscovery(h.cx);
    if (moved) h.view.actionFocus.more.focus();
    finish({ok:true,context:m.config.context,rows:[{key:"DEMO-702",summary:"Another fictional orchard"}],nextPageToken:"",isLast:true});
    await Promise.all(h.host.jobs);
    assert.equal(h.view.issuesExpanded, true);
    assert.equal(m.current.selected, null);
    assert.equal(h.view.readerHandle.is_focused(), false, "removed reader cannot retain focus");
    assert.equal(h.view.handle.is_focused(), !moved);
    assert.equal(h.view.actionFocus.more.is_focused(), moved, "completion preserves deliberate focus movement");
  }
});

test("folder watches cancel on reconnect and close, and ignore empty batches", async () => {
  const startWatch = h => {
    h.view.demo = false; h.view.epoch = 1;
    h.cx.spawn = fn => { const task = fn(h.cx); h.host.jobs.push(task); return { cancel() { this.cancelled = true; } }; };
    h.view.watch("/fictional/connection", 1, h.cx);
    return nextTurn();
  };

  const h = harness(); await startWatch(h);
  assert.equal(h.host.folderWatches.length, 1);
  h.host.folderWatches[0].resolve([]); await nextTurn();
  assert.equal(h.host.folderWatches.length, 2, "a canceled or reclaimed watch restarts on its empty batch");
  assert.deepEqual(h.host.execs, [], "an empty batch performs no bridge work");
  const active = h.host.folderWatches[1].watch;
  h.view.connect(h.cx);
  assert.equal(active.cancelled, true, "reconnect cancels the outstanding folder watch");
  assert.equal(h.view.watchers.length, 0);

  const k = harness(); await startWatch(k);
  const closing = k.host.folderWatches[0].watch;
  await k.view.close(k.cx);
  assert.equal(closing.cancelled, true, "close cancels the outstanding folder watch");
  assert.equal(k.view.folderWatches.size, 0);
});

test("bridge reads and setup verification pass explicit exec timeouts", async () => {
  const h = harness();
  h.view.configDir = "/fictional/connection-one";
  h.host.execReply = () => ({ code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" });
  await h.view.bridge("config");
  await h.view.setupHelper("inspect");
  await h.view.setupHelper("prepare", "fictional-revision");
  await h.view.setupHelper("save", "fictional-ticket");
  await h.view.setupHelper("cancel", "fictional-ticket");
  assert.deepEqual(h.host.execs.map(call => call.options?.timeout), [45000, 45000, 120000, 120000, 45000]);

  h.host.execReply = () => ({ code: 1, stdout: "", stderr: "timed out" });
  await assert.rejects(h.view.bridge("config"), /connection_failed/);
  await assert.rejects(h.view.setupHelper("inspect"), /setup_failed/);
  await assert.rejects(h.view.setupHelper("prepare", "fictional-revision"), /setup_failed/);
});

test("a Peek pane in another tab does not take over a block copy", () => {
  const h = harness();
  h.host.layout = { id: "root", children: [
    { id: "fixture-peek", content: { mod: "jira-peek" } },
    { id: "fixture-main", content: { tab: "active" } },
  ] };
  h.host.panes = [{ pane: "p-other", mod: "jira-peek", tab: "tab-b", terminal: null }];
  h.host.focus = { space: "space-a", tab: "tab-a", pane: null, terminal: null, shown: null, agent: null, cwd: null };
  assert.equal(h.view.panelTarget(), "block");
  assert.equal(h.view.canClosePanel(), true);
});

test("no focused tab means no pane copy to adopt", () => {
  const h = harness();
  h.host.layout = { id: "root", children: [
    { id: "fixture-peek", content: { mod: "jira-peek" } },
    { id: "fixture-main", content: { tab: "active" } },
  ] };
  h.host.panes = [{ pane: "p-other", mod: "jira-peek", tab: "tab-b", terminal: null }];
  h.host.focus = null;
  assert.equal(h.view.peekPane(), null);
  assert.equal(h.view.panelTarget(), "block");
  assert.equal(h.view.canClosePanel(), true);
});

test("Split measures row keys and reader actions inside their own columns", () => {
  const h = harness();
  Object.assign(h.view, { width: 1200, height: 800 });
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.railWidth, 360);
  assert.equal(h.view.readerWidth, 520);
  assert.ok(h.view.issueKeyWidth("FICTIONAL-LONG-KEY-123") <= h.view.railWidth - 24);
  assert.ok(h.view.issueKeyWidth("FICTIONAL-LONG-KEY-123", h.view.readerWidth) <= h.view.readerWidth);
  Object.assign(h.view, { width: 360, height: 624 });
  assert.equal(h.view.presentation, "stack");
  assert.ok(h.view.issueKeyWidth("FICTIONAL-LONG-KEY-123") <= 336);
});

test("Card actions stay available without a list or reader grant", () => {
  const h = harness(); h.view.demo = false;
  h.view.width = 300; h.view.height = 250;
  h.view.issuesExpanded = false; h.view.model.leaveReader();
  assert.equal(h.view.issueActionKey(), h.view.model.current.selected);
  const nodes = h.render();
  assert.equal(nodes.get("card-copy-key").properties.disabled[0], false);
  click(h, "card-copy-key");
  assert.deepEqual(h.host.clipboard, [h.view.model.current.selected]);
});

test("primary actions use solid tokens and fall back to selection and foreground", () => {
  const guard = harness();
  guard.host.theme.selected = "#224466";
  guard.host.theme.solid = "#1f6feb";
  guard.host.theme.solid_foreground = "#ffffff";
  guard.view.model.reset(null); guard.view.width = 220; guard.view.height = 180;
  assert.equal(guard.view.presentation, "guard");
  let nodes = guard.render();
  assert.deepEqual(nodes.get("guard-setup").properties.bg, [guard.host.theme.solid]);
  assert.deepEqual(nodes.get("guard-setup").properties.text_color, [guard.host.theme.solid_foreground]);
  delete guard.host.theme.solid; delete guard.host.theme.solid_foreground;
  nodes = guard.render();
  assert.deepEqual(nodes.get("guard-setup").properties.bg, [guard.host.theme.selected],
    "primary falls back to the selection token");
  assert.deepEqual(nodes.get("guard-setup").properties.text_color, [guard.host.theme.foreground],
    "primary text falls back to foreground");

  const card = harness(); card.host.theme.selected = "#224466";
  card.host.theme.solid = "#1f6feb"; card.host.theme.solid_foreground = "#ffffff";
  card.view.demo = false; card.view.width = 300; card.view.height = 250;
  assert.equal(card.view.presentation, "card");
  const open = card.render().get("card-open");
  assert.deepEqual(open.properties.bg, [card.host.theme.solid]);
  assert.deepEqual(open.properties.text_color, [card.host.theme.solid_foreground]);
});

test("the header More card prefers the popover token over the plain surface", () => {
  const h = harness();
  h.host.theme.surface = "#101010"; h.host.theme.popover = "#181818";
  click(h, "more");
  assert.deepEqual(h.render().get("jira-header-menu").properties.bg, [h.host.theme.popover]);
  delete h.host.theme.popover;
  assert.deepEqual(h.render().get("jira-header-menu").properties.bg, [h.host.theme.surface],
    "the card falls back to the surface token");
});

test("Stack keeps whole rows and a stable Issues header when results overflow", () => {
  const h = harness(); h.view.width = 400; h.view.height = 800; h.view.search(h.cx);
  assert.equal(h.view.presentation, "stack");
  const count = h.view.model.rows().length;
  assert.equal(h.render().has("jira-more-rows"), false);

  const exactHeight = h.render().get("jira-compact-results").properties.h[0];
  assert.equal(exactHeight - 2, count * h.view.issueRowHeight, "a complete page has no peek");
  h.view.model.merge(["DEMO-2001"]);
  const height = h.render().get("jira-compact-results").properties.h[0];
  const page = Math.floor((height - 2) / h.view.issueRowHeight);
  assert.equal(height - 2, page * h.view.issueRowHeight);
  assert.ok(page < count + 1);
  assert.equal(h.render().has("jira-more-rows"), false);
  // A user-chosen list height keeps its exact resize semantics.
  h.view.listHeightPx = h.view.issueRowHeight * 2 + 2;
  assert.equal(h.view.issueListHeight(count + 1), h.view.listHeightPx);
});

test("Stack with a selected list row owns its separator and paints no eyebrow divider", () => {
  const h = harness(); h.host.theme.border = "#333333";
  h.view.search(h.cx);
  const nodes = h.render();
  assert.equal(h.view.presentation, "stack");
  assert.ok(nodes.has("jira-compact-results"), "the list is visible");
  assert.equal(nodes.has("jira-reader-title-divider"), false, "the selected row already supplies separation");
  assert.ok(nodes.get("jira-reader-title"), "the title block stays");
});

test("the reader eyebrow uses an inset hairline and hides it under focus", () => {
  const h = harness(); h.host.theme.border = "#333333";
  h.view.width = 800; h.view.height = 600;
  h.view.search(h.cx);
  let nodes = h.render();
  assert.equal(h.view.presentation, "split", "the reader owns its actions in Split");
  const title = nodes.get("jira-reader-title");
  assert.deepEqual(title.properties.pb, [6], "the eyebrow keeps a tight bottom inset");
  assert.equal(title.properties.border_b, undefined, "no full-width rule under the eyebrow");
  const divider = nodes.get("jira-reader-title-divider");
  assert.ok(divider);
  const inset = h.view.contentInsetFor(h.view.readerRegionWidth);
  assert.deepEqual(divider.properties.left, [inset]);
  assert.deepEqual(divider.properties.right, [inset]);
  assert.deepEqual(divider.properties.bg, [h.host.theme.border]);
  h.view.readerHandle.focus();
  nodes = h.render();
  assert.equal(nodes.has("jira-reader-title-divider"), false, "focus lets the accent ring own the edge");
});

test("small polish: failure tones, sentence case, pin captions, muted chevron and notice inset", () => {
  const h = harness(true); h.host.theme.blocked = "#f7768e"; h.render();
  const textNode = (root, text) => descendants(root).find(n => childText(n).join("") === text && n.properties.text_color);
  // Comments failure uses the blocked tone, falling back to muted.
  const issue = h.view.model.details.get("DEMO-1042");
  issue.comments = []; issue.commentsTotal = 0; issue.commentsDeferred = true; issue.commentsError = "permission_denied";
  h.view.commentsOpen = true;
  const denied = () => textNode(h.render().get("reader-field-comments"), "Jira denied access to comments.");
  assert.deepEqual(denied().properties.text_color, [h.host.theme.blocked]);
  delete h.host.theme.blocked;
  assert.deepEqual(denied().properties.text_color, [h.host.theme.muted]);
  h.host.theme.blocked = "#f7768e";
  // Disclosure state chevrons stay muted.
  const chevron = descendants(h.render().get("details-toggle")).find(n => n.properties.asset?.endsWith("chevron-right.svg"));
  assert.deepEqual(chevron.properties.text_color, [h.host.theme.muted]);
  // Fields error copy uses sentence case.
  h.view.openFields(h.cx); h.view.fieldFileText = "changed elsewhere";
  const fieldsText = childText(h.render().get("jira-peek")).join(" ");
  assert.ok(fieldsText.includes("Go back and reopen Fields"), "sentence case in the Fields notice");
  assert.equal(fieldsText.includes("Go Back"), false);
  h.view.closeFields(h.cx, true);
  // Panel notices share the 12 px inset.
  h.view.fieldFileError = "Fictional layout notice";
  assert.deepEqual(textNode(h.render().get("jira-peek"), "Fictional layout notice").properties.px, [12]);
  h.view.fieldFileError = "";
  // A pinned issue says "Unpin issue" in both focus captions.
  for (const expanded of [true, false]) {
    h.view.issuesExpanded = expanded;
    for (const [pinned, caption] of [[true, "Unpin issue · P"], [false, "Pin issue · P"]]) {
      h.view.model.current.pinnedIssueKey = pinned ? "DEMO-1042" : null;
      h.view.actionFocus["quick-pin"].focus();
      assert.deepEqual(childText(h.render().get("jira-focus-caption")), [caption], `${expanded ? "row" : "reader"} ${pinned}`);
      h.cx.focus_handle().focus();
    }
  }
});

test("a selected row that has not yet re-rendered still gets its pin caption from the panel frame", () => {
  // The retained row entity repaints on the native wake, after the panel frame.
  // Without that repaint, only the panel's own caption loop can name the action.
  const h = harness(true, true);
  h.view.issuesExpanded = true;
  for (const [pinned, caption] of [[false, "Pin issue · P"], [true, "Unpin issue · P"]]) {
    h.view.model.current.pinnedIssueKey = pinned ? "DEMO-1042" : null;
    h.render(false); h.render(false); // the second frame replays the cached row
    h.view.actionFocus["quick-pin"].focus();
    assert.deepEqual(childText(h.render(false).get("jira-focus-caption")), [caption], `pinned ${pinned}`);
    h.cx.focus_handle().focus();
  }
});

test("a selection outside the filter names itself briefly and keeps only Clear filter", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.search(h.cx); h.view.input.edit("no fictional match");
  let nodes = h.render(), overlay = nodes.get("jira-select-result");
  assert.deepEqual(childText(overlay), ["No matches", "Clear filter"]);
  assert.ok(descendants(overlay).includes(nodes.get("results-clear-filter")));
  const original = h.view.model.current.selected;
  h.view.input.edit("empty-results"); h.view.model.current.selected = original;
  assert.ok(h.view.model.rows().length && !h.view.model.rows().includes(original), "the selection is outside a non-empty filter");
  overlay = h.render().get("jira-select-result");
  assert.deepEqual(childText(overlay), ["Outside filter", "Clear filter"], "no explanatory sentence repeats the button");
});

test("trailing icon clusters share one right-edge inset", () => {
  const h = harness(); h.view.search(h.cx);
  const nodes = h.render();
  assert.deepEqual(nodes.get("jira-issue-actions").properties.mr, [-6]);
  assert.deepEqual(nodes.get("follow").properties.mr, [-6]);
});

test("Help bodies indent under their disclosure and separate labeled groups", () => {
  const h = harness();
  h.view.openHelp(h.cx);
  toggle(h, "help-section-keyboard", true);
  let nodes = h.render();
  const body = nodes.get("help-section-keyboard-body");
  assert.deepEqual(body.properties.pl, [30], "body text aligns under the disclosure label");
  assert.deepEqual(body.properties.pr, [8]);
  assert.ok(nodes.has("jira-help-group-divider-issue-actions"), "Issue actions gets its own divider");
  assert.ok(nodes.has("jira-help-group-divider-terminal"), "Terminal gets its own divider");
});

test("the host pane chord is plain text, not a boxed keycap", () => {
  const h = harness(true);
  h.view.openHelp(h.cx, true);
  const nodes = h.render();
  const row = descendants(nodes.get("jira-shortcuts")).find(node =>
    node.properties.role?.[0] === "group" && /Enter Peek/.test(node.properties.accessibility_label?.[0] || ""));
  assert.ok(row, "the host pane row is present");
  const trailing = row.childNodes.at(-1);
  assert.equal(trailing.properties.border_1, undefined, "a descriptive chord is not a literal key");
  assert.deepEqual(childText(trailing), ["Host pane chord"]);
  assert.deepEqual(trailing.properties.text_color, [h.host.theme.muted]);
  assert.deepEqual(row.properties.items_center, [], "rows centre label and value");
  assert.equal(row.properties.items_start, undefined);
  assert.deepEqual(trailing.properties.py, [2], "padding 1 plus the 1px keycap border on each side");
  const keycapRow = descendants(nodes.get("jira-shortcuts")).find(node => node.properties.role?.[0] === "group" &&
    node.childNodes.at(-1)?.properties.border_1);
  assert.deepEqual(keycapRow.childNodes.at(-1).properties.py, [1], "the boxed keycap keeps its padding");
  const shortcuts = nodes.get("jira-shortcuts");
  assert.equal(childText(shortcuts).join("").includes("Letter keys stay"), false, "the footer note is gone");
  assert.equal(shortcuts.childNodes.length, 10, "the rows are the only children; no empty footer row");
});

test("Setup keeps one header row with Back, Test & save and Help", () => {
  const h = harness();
  h.host.theme.solid = "#1f6feb"; h.host.theme.solid_foreground = "#ffffff";
  h.view.demo = false; h.view.model.reset(); h.view.openSetup(h.cx);
  const form = h.view.setup;
  form.loading = false; form.busy = false; form.revision = "fictional-revision";
  const nodes = h.render();
  const header = nodes.get("jira-peek-title");
  const body = nodes.get("jira-setup-form");
  for (const id of ["setup-back", "setup-save", "help"]) {
    assert.ok(descendants(header).includes(nodes.get(id)), `${id} lives in the shared header`);
    assert.equal(descendants(body).includes(nodes.get(id)), false, `${id} is not duplicated in the body`);
  }
  assert.equal(nodes.has("jira-panel-title"), false, "Setup does not repeat the Jira Peek title");
  assert.equal(childText(body).includes("Set up Jira"), false, "the header title replaces the body heading");
  assert.deepEqual(childText(nodes.get("setup-save")), ["Test & save"]);
  assert.deepEqual(nodes.get("setup-save").properties.bg, [h.host.theme.solid], "Test & save is primary");
  assert.deepEqual(nodes.get("setup-save").properties.text_color, [h.host.theme.solid_foreground]);
  assert.ok(nodes.get("setup-back").properties.accessibility_label[0].includes("Cancel setup"));
  assert.equal(nodes.get("setup-back").properties.track_focus.length, 1);
});

test("Terminal nav row shows non-interactive Following/Paused readout beside Follow and hides below 28u", () => {
  const h = harness();
  h.view.width = 400; h.view.height = 800;
  let nodes = h.render();
  const state = nodes.get("jira-follow-state");
  assert.ok(state, "Following readout renders at >= 28u");
  assert.equal(state.events.on_click, undefined, "state readout is non-interactive");
  assert.equal(state.properties.tab_index, undefined);
  assert.deepEqual(childText(state), ["Following"]);
  assert.deepEqual(nodes.get("jira-follow-dot").properties.bg, [h.host.theme.accent]);
  assert.deepEqual(nodes.get("follow").properties.mr, [-6]);

  h.view.search(h.cx);
  nodes = h.render();
  assert.deepEqual(childText(nodes.get("jira-follow-state")), ["Paused"]);
  assert.equal(nodes.get("jira-follow-dot").properties.bg, undefined);
  assert.deepEqual(nodes.get("jira-follow-dot").properties.border_color, [h.host.theme.muted]);

  // Narrow Stack (< 28u = 364 at u=13) hides the readout while keeping Follow.
  h.view.width = 360;
  nodes = h.render();
  assert.equal(nodes.has("jira-follow-state"), false);
  assert.ok(nodes.has("follow"));

  // Unit-relative boundary at u=20 (28u = 560).
  h.host.settings.ui_font_size = 20;
  h.view.width = 559;
  assert.equal(h.render().has("jira-follow-state"), false);
  h.view.width = 560;
  assert.equal(h.render().has("jira-follow-state"), true);

  // Remote and manual sources hide the Terminal Follow readout.
  h.host.settings.ui_font_size = 13;
  h.view.width = 800; h.view.demo = false; h.view.pump = () => {};
  h.view.model.useSource("manual");
  assert.equal(h.render().has("jira-follow-state"), false);
  h.view.switchWorkspace("mine", h.cx);
  assert.equal(h.render().has("jira-follow-state"), false);
});

test("resuming Follow over a non-empty filter offers Undo toast that restores query, selection, unread set and Paused state", () => {
  const h = harness();
  h.view.demo = false; h.view.pump = () => {};
  h.host.theme.selected = "#2a2a2a"; h.host.theme.hover = "#242424";
  h.host.terminals.push({ address: h.view.model.source, state: "live" });
  const m = h.view.model;
  m.merge(["DEMO-2001"]);
  m.current.unseen.add("DEMO-2001");
  h.view.search(h.cx);
  h.view.input.edit("catalog");
  const prevQuery = m.current.query;
  const prevSelected = m.current.selected;
  const prevUnseen = new Set(m.current.unseen);
  assert.equal(prevQuery, "catalog");
  assert.equal(m.current.follow, false);
  assert.ok(prevUnseen.has("DEMO-2001"));

  // Follow clears the filter and shows the Filter cleared toast with Undo.
  click(h, "follow");
  assert.equal(m.current.follow, true);
  assert.equal(m.current.query, "");
  assert.equal(h.view.input.value(), "");
  assert.equal(m.current.unseen.size, 0);
  let nodes = h.render();
  assert.ok(nodes.has("jira-peek-toast"));
  assert.ok(childText(nodes.get("jira-peek-toast")).includes("Filter cleared"));
  assert.ok(nodes.has("undo-filter-clear"));
  // The actionable alert reads message first, then Undo and a clear Dismiss,
  // stays in the host theme and never covers the footer.
  const alert = nodes.get("jira-peek-toast");
  assert.equal(alert.properties.role[0], "status");
  assert.equal(alert.properties.accessibility_label[0], "Filter cleared");
  assert.deepEqual(alert.properties.bottom, [h.view.footerHeight + 8]);
  assert.equal(nodes.get("jira-peek-severity"), undefined, "Undo is not an error or a warning, so it carries no severity mark");
  const message = descendants(alert).find(node => childText(node).join("") === "Filter cleared");
  assert.deepEqual(message.properties.text_color, [h.host.theme.foreground], "the undo message keeps normal foreground ink");
  const ordered = alert.childNodes;
  assert.equal(ordered.indexOf(nodes.get("undo-filter-clear")), ordered.length - 2, "Undo trails the message");
  assert.equal(ordered.indexOf(nodes.get("dismiss-note")), ordered.length - 1, "Dismiss closes the alert");
  assert.equal(nodes.get("dismiss-note").properties.nativeType, "Button");
  assert.equal(nodes.get("dismiss-note").properties.tab_stop[0], true);
  assert.equal(nodes.get("dismiss-note").properties.accessibility_label[0], "Dismiss message");
  assert.deepEqual(nodes.get("dismiss-note").properties.size, [32], "the close keeps the host 32px target");
  // Undo is accent ink on the popover, not a filled button at rest.
  const undoButton = nodes.get("undo-filter-clear");
  assert.deepEqual(undoButton.properties.text_color, [h.host.theme.accent]);
  assert.equal(undoButton.properties.bg, undefined, "no rest fill");
  assert.equal(undoButton.properties.h, undefined, "the action keeps its natural line, not a stretched row");
  h.view.actionFocus["undo-filter-clear"].focus();
  const focused = h.render().get("undo-filter-clear");
  assert.deepEqual(focused.properties.bg, [h.host.theme.selected], "focus paints the host selection fill");
  assert.deepEqual(focused.properties.text_color, [h.host.theme.accent], "focus keeps the accent label");
  h.view.rootFocus?.focus();
  const hovered = { bg(value) { this.fill = value; return this; }, text_color(value) { this.color = value; return this; },
    when(condition, apply) { if (condition) apply(this); return this; } };
  h.render().get("undo-filter-clear").properties.hover[0](hovered);
  assert.deepEqual(hovered.fill, h.host.theme.hover, "hover paints the host hover fill");
  assert.deepEqual(hovered.color, h.host.theme.accent, "hover keeps the accent label");

  // Clicking Undo restores the query, previous selection, unread set, and Paused state.
  click(h, "undo-filter-clear");
  assert.equal(m.current.follow, false);
  assert.equal(m.current.query, prevQuery);
  assert.equal(h.view.input.value(), prevQuery);
  assert.equal(m.current.selected, prevSelected);
  assert.deepEqual([...m.current.unseen], [...prevUnseen]);
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-toast"), false);
  assert.equal(nodes.has("undo-filter-clear"), false);

  // Following with an empty filter produces no Filter cleared toast.
  m.filter(""); h.view.syncInput();
  click(h, "follow");
  assert.equal(m.current.follow, true);
  assert.equal(h.render().has("undo-filter-clear"), false);

  // Subsequent filter edits, source switches, and 2.5s timer expiry clear the undo snapshot.
  h.view.search(h.cx);
  h.view.input.edit("DEMO-1038");
  click(h, "follow");
  assert.ok(h.render().has("undo-filter-clear"));
  h.view.input.edit("x");
  assert.equal(h.view.filterClearUndo, null);
  assert.equal(h.render().has("undo-filter-clear"), false);

  h.view.input.edit("DEMO-1038");
  click(h, "follow");
  assert.ok(h.render().has("undo-filter-clear"));
  const toastTimer = h.host.timers.findLast(timer => timer.ms === 2500);
  toastTimer.fire();
  assert.equal(h.view.filterClearUndo, null);
  assert.equal(h.render().has("undo-filter-clear"), false);

  h.view.search(h.cx);
  h.view.input.edit("DEMO-1038");
  click(h, "follow");
  assert.ok(h.render().has("undo-filter-clear"));
  click(h, "dismiss-note");
  assert.equal(h.view.filterClearUndo, null, "Dismiss retires the Undo with its alert");
  assert.equal(h.render().has("jira-peek-toast"), false);

  h.view.search(h.cx);
  h.view.input.edit("DEMO-1038");
  click(h, "follow");
  assert.ok(h.render().has("undo-filter-clear"));
  h.view.switchWorkspace("mine", h.cx);
  assert.equal(h.view.filterClearUndo, null);
});

test("JP-004: a filter-clear Undo survives list navigation and refresh but not an error", () => {
  const h = harness();
  h.view.demo = false; h.view.pump = () => {};
  h.host.terminals.push({ address: h.view.model.source, state: "live" });
  const m = h.view.model;
  m.merge(["DEMO-2001"]); m.current.unseen.add("DEMO-2001");
  h.view.search(h.cx);
  h.view.input.edit("catalog");
  const before = { selected: m.current.selected, unseen: [...m.current.unseen] };
  click(h, "follow");
  assert.ok(h.render().has("undo-filter-clear"), "Undo is offered");
  assert.equal(h.view.note, "Filter cleared");

  // Arrow navigation is a pure selection move: the reverse of the filter clear
  // stays valid and its alert does not vanish before dismissal or expiry.
  h.view.handle.focus();
  h.render().get("issue-list").events.on_key_down(h.key("down"), h.cx);
  assert.notEqual(m.current.selected, before.selected, "the arrow moved the selection");
  assert.ok(h.view.filterClearUndo, "navigation keeps the snapshot");
  assert.equal(h.view.note, "Filter cleared");
  assert.ok(h.render().has("undo-filter-clear"), "Undo survives keyboard navigation");

  // R reloads the issue; it retires failures, never this actionable Undo.
  const revision = h.view.revision;
  h.dispatch("r");
  assert.equal(h.view.revision, revision + 1, "R refreshed the selected issue");
  assert.ok(h.view.filterClearUndo, "a refresh keeps the snapshot");
  assert.equal(h.view.note, "Filter cleared");
  assert.ok(h.render().has("undo-filter-clear"), "Undo survives a keyboard refresh");

  // The surviving action still restores everything it promised.
  click(h, "undo-filter-clear");
  assert.equal(m.current.query, "catalog");
  assert.equal(h.view.input.value(), "catalog");
  assert.equal(m.current.selected, before.selected);
  assert.deepEqual([...m.current.unseen], before.unseen);
  assert.equal(h.view.filterClearUndo, null);

  // An error cannot leave a hidden Undo behind an alert that has replaced it.
  h.view.search(h.cx);
  h.view.input.edit("catalog");
  click(h, "follow");
  assert.ok(h.render().has("undo-filter-clear"));
  h.view.alertNote("error", "Could not load Jira data. Refresh to retry.", h.cx);
  assert.equal(h.view.filterClearUndo, null, "an error retires the reverse it cannot honour");
  assert.equal(h.render().has("undo-filter-clear"), false);
});

test("header More Copy as Markdown and M shortcut invoke Markdown copy with input and modifier guards", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  // Header More menu exposes Copy as Markdown and calls copy-issue.
  click(h, "more");
  let nodes = h.render();
  assert.ok(nodes.has("menu-copy-issue"));
  assert.deepEqual(childText(nodes.get("menu-copy-issue")), ["Copy as Markdown"]);
  click(h, "menu-copy-issue");
  assert.equal(h.view.headerMenuOpen, false);
  assert.equal(h.host.clipboard.length, 1);
  assert.match(h.host.clipboard[0], new RegExp(`^# ${key} —`));
  assert.equal(h.view.copyNote, "Issue copied as Markdown");

  // Disabled in header More when selection has no loaded details.
  h.view.model.details.clear();
  click(h, "more");
  assert.equal(h.render().get("menu-copy-issue").properties.disabled?.[0], true);
  assert.equal(h.dispatch("escape"), true);

  // Restore details and verify M in reader and list focus, plus input/modifier guards.
  seedDemo(h.view.model);
  h.host.clipboard.length = 0;
  h.view.readerHandle.focus();
  assert.equal(h.dispatch("m"), true);
  assert.equal(h.host.clipboard.length, 1);
  assert.match(h.host.clipboard[0], /^# DEMO-1042 —/);

  h.host.clipboard.length = 0;
  h.view.search(h.cx);
  // Typing in filter input must NOT trigger M shortcut.
  assert.equal(h.view.typing, true);
  assert.equal(h.dispatch("m"), false);
  assert.equal(h.host.clipboard.length, 0);

  // Modifier chords must NOT trigger M shortcut.
  h.view.handle.focus();
  assert.equal(h.dispatch("m", { platform: true }), false);
  assert.equal(h.dispatch("m", { control: true }), false);
  assert.equal(h.dispatch("m", { shift: true }), false);
  assert.equal(h.host.clipboard.length, 0);

  // Unmodified M in list focus copies Markdown.
  assert.equal(h.dispatch("m"), true);
  assert.equal(h.host.clipboard.length, 1);
  assert.match(h.host.clipboard[0], /^# DEMO-1042 —/);

  // Help Keyboard section lists M.
  h.view.openHelp(h.cx, true);
  assert.ok(childText(h.render().get("jira-shortcuts")).includes("M"));
});

test("Terminal empty-list state offers inline Scan screen gated on optionAvailability().scan", () => {
  const h = harness();
  h.view.demo = false;
  h.view.model.reset(h.view.model.config);
  h.view.model.pinned = true;
  h.view.model.useSource("t-empty");
  let scans = [];
  h.view.scan = (_cx, opts) => scans.push(opts);

  let nodes = h.render();
  assert.ok(nodes.has("empty-scan"), "inline Scan screen renders when terminal source is empty");
  assert.deepEqual(childText(nodes.get("empty-scan")), ["Scan screen"]);
  click(h, "empty-scan");
  assert.deepEqual(scans, [{ bypass: true }]);

  // Gated off when query is active ("No matches").
  h.view.model.filter("DEMO-999");
  assert.equal(h.render().has("empty-scan"), false);
  h.view.model.filter("");

  // Gated off for demo, manual, missing terminal, and remote workspaces.
  h.view.demo = true;
  assert.equal(h.render().has("empty-scan"), false);
  h.view.demo = false;
  h.view.model.useSource("manual");
  assert.equal(h.render().has("empty-scan"), false);
  h.view.model.reset(h.view.model.config);
  assert.equal(h.render().has("empty-scan"), false);
  h.view.switchWorkspace("mine", h.cx);
  assert.equal(h.render().has("empty-scan"), false);
});

test("short Split preserves a 24px unread rail footer when splitRailSpaceAfterChrome() < 0", () => {
  const h = harness();
  const unread = "DEMO-1038";
  h.view.width = 1200; h.view.height = 195;
  h.view.search(h.cx);
  h.view.lookupError = "Issue unavailable.";
  assert.ok(h.view.splitRailSpaceAfterChrome() < 0);

  // No unread items -> rail footer remains hidden.
  assert.equal(h.render().has("jira-rail-footer"), false);

  // With unread items -> compact 24px rail footer keeps +N new and drops count label.
  h.view.model.current.unseen.add(unread);
  const nodes = h.render();
  const footer = nodes.get("jira-rail-footer");
  assert.ok(footer, "unread arrivals remain reachable when rail space is tight");
  assert.deepEqual(footer.properties.h, [24]);
  assert.equal(nodes.has("jira-rail-count"), false, "count label drops first");
  assert.ok(descendants(footer).includes(nodes.get("unseen")));
  assert.deepEqual(nodes.get("unseen").properties.min_h, [24]);
  click(h, "unseen");
  assert.equal(h.view.model.current.selected, unread);
});

test("footer Esc hint describes what Escape will actually do next", () => {
  const h = harness();
  h.view.width = 400; h.view.height = 800;
  h.view.readerHandle.focus();
  assert.equal(childText(h.render().get("jira-reader-hint")).join(" "), "I List · / Find · Esc Leave");

  h.view.commentsOpen = true;
  assert.equal(childText(h.render().get("jira-reader-hint")).join(" "), "I List · / Find · Esc Close comments");

  h.view.commentsOpen = false;
  h.view.detailsOpen = true;
  assert.equal(childText(h.render().get("jira-reader-hint")).join(" "), "I List · / Find · Esc Close details");

  // Linked disclosure takes Escape precedence when it owns focus.
  h.view.detailsOpen = false;
  h.view.linkedOpen = true;
  h.view.actionFocus["linked-toggle"].focus();
  assert.equal(h.view.escapeHint(), "Esc Close linked");

  // Stack with list expanded + selection closes list on Escape.
  h.view.readerHandle.focus();
  h.view.issuesExpanded = true;
  assert.equal(childText(h.render().get("jira-reader-hint")).join(" "), "I List · / Find · Esc Close list");

  // Split with rail open closes list, or clears no-match filter first.
  h.view.width = 1200; h.view.height = 800;
  assert.equal(childText(h.render().get("jira-reader-hint")).join(" "), "I List · / Find · Esc Close list");
  h.view.input.edit("no-such-issue");
  h.view.typing = false; h.view.readerHandle.focus();
  assert.equal(h.view.escapeHint(), "Esc Clear filter");

  // Remote collection collapsed reader returns to list.
  h.view.demo = false; h.view.pump = () => {};
  h.view.switchWorkspace("mine", h.cx);
  h.view.model.merge(["DEMO-701"]);
  h.view.model.accept({ key: "DEMO-701", summary: "Remote item", status: "Open" });
  h.view.select("DEMO-701", h.cx);
  h.view.issuesExpanded = false;
  h.view.readerHandle.focus();
  assert.equal(h.view.escapeHint(), "Esc Show list");

  // Narrow Stack (< 28u) keeps concise hint.
  const narrow = harness();
  narrow.view.width = 360; narrow.view.height = 800;
  narrow.view.commentsOpen = true;
  narrow.view.readerHandle.focus();
  assert.deepEqual(childText(narrow.render().get("jira-reader-hint")), ["I List · Esc"]);
});

test("mod.json palette entries match Herdr command palette schema and handled jira-peek commands", () => {
  const definition = JSON.parse(readFileSync(new URL("../mods/jira-peek/mod.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(definition.palette));
  assert.equal(definition.palette.length, 13, "USAGE.md documents 13 Command Palette actions");
  const commands = definition.palette.map(entry => entry.command);
  assert.equal(new Set(commands).size, commands.length, "palette entries must not duplicate commands");
  for (const entry of definition.palette) {
    assert.equal(typeof entry.title, "string");
    assert.ok(entry.title.trim().length > 0);
    assert.match(entry.command, /^jira-peek\.[a-z-]+$/);
    assert.equal(entry.group, "Jira Peek");
    assert.equal(entry.args, undefined, "mod commands omit args in palette entries");
    if (entry.words !== undefined) assert.equal(typeof entry.words, "string");
  }
  for (const expected of ["jira-peek.copy-issue", "jira-peek.open", "jira-peek.source-mine",
    "jira-peek.source-search", "jira-peek.unseen", "jira-peek.follow", "jira-peek.scan"]) {
    assert.ok(commands.includes(expected), `palette includes ${expected}`);
  }
  const h = harness();
  h.view.demo = false;
  h.view.pump = () => {};
  h.view.handleCommand("source-mine", h.cx);
  assert.equal(h.view.workspaceSource, "mine");
});

// The handler registry is the command chain inside handleCommand. Read its
// literal names from the source so a new palette or binding entry without a
// handler fails here.
function handledCommands() {
  const start = code.search(/^  handleCommand\(/m);
  const end = code.indexOf("\n  }\n", start);
  assert.ok(start > 0 && end > start, "handleCommand is locatable");
  const body = code.slice(start, end);
  return new Set([...body.matchAll(/command === "([a-z-]+)"/g)].map(m => m[1]));
}

test("every mod.json palette command has a handler and the handled set covers it exactly", () => {
  const definition = JSON.parse(readFileSync(new URL("../mods/jira-peek/mod.json", import.meta.url), "utf8"));
  const palette = new Set(definition.palette.map(entry => entry.command.replace(/^jira-peek\./, "")));
  const handled = handledCommands();
  for (const name of palette) assert.ok(handled.has(name), `palette command ${name} has a handler`);
  // Handled-but-not-palette commands are host bindings or agent commands; pin them
  // so a palette entry cannot be dropped silently.
  const binding = ["toggle-issues", "leave"];
  for (const name of binding) assert.ok(handled.has(name) && !palette.has(name), `${name} is handled and binding-only`);
  assert.deepEqual([...palette].sort(), ["copy-branch", "copy-issue", "copy-key", "copy-link", "follow", "open", "options", "refresh",
    "scan", "source-mine", "source-search", "source-terminal", "unseen"]);
});

test("jira-peek.leave is bound in keys.json, handled by handleCommand and dispatches leave()", () => {
  const keys = JSON.parse(readFileSync(new URL("../keys.json", import.meta.url), "utf8"));
  const section = keys["mod:jira-peek"];
  assert.ok(section, "keys.json declares the mod:jira-peek section");
  assert.equal(section["cmd-alt-left"], "jira-peek.leave");
  // Every declared binding maps to a handled command.
  const handled = handledCommands();
  for (const action of new Set(Object.values(section))) {
    assert.match(action, /^jira-peek\.[a-z-]+$/);
    assert.ok(handled.has(action.slice("jira-peek.".length)), `${action} has a handler`);
  }
  // main.js receives the command without the prefix; "leave" reaches leave().
  const h = harness();
  let left = 0; h.view.leave = () => { left++; };
  h.view.handleCommand("leave", h.cx);
  assert.equal(left, 1);
  // A mod binding appears in More shortcuts with its friendly label.
  h.host.keys = [{ section: "mod:jira-peek", keys: "cmd-alt-left", action: "jira-peek.leave" }];
  assert.deepEqual(h.view.herdrBindings(), [{ keys: "cmd-alt-left", label: "Leave Peek" }]);
});

test("GPU-native spin and loop loading animations activate in-flight and degrade safely when absent", () => {
  const h = harness();
  h.view.demo = false;
  h.view.pump = () => {};
  h.view.model.reset(h.view.model.config);
  h.view.model.useSource("t1");
  h.view.model.merge(["DEMO-1042"]);
  h.view.model.accept({ key: "DEMO-1042", summary: "Issue", status: "Open", description: "Body", fetchedAt: 100 });
  h.view.select("DEMO-1042", h.cx);
  const selected = h.view.model.current.selected;
  const baselineTimers = h.host.timers.length;

  // Idle issue: no spin on refresh icon and no loop on freshness text.
  let nodes = h.render();
  const refreshSvg = node => descendants(node).find(child => String(child.properties?.asset || "").endsWith("/refresh.svg"));
  assert.equal(refreshSvg(nodes.get("quick-refresh")).properties.spin, undefined);
  assert.equal(nodes.get("jira-freshness").properties.loop, undefined);

  // In-flight issue refresh: spin(900) + loop("opacity", { from: 0.78, to: 1, period: 1400 }), zero extra timers.
  h.view.request = { phase: "issue", key: selected };
  nodes = h.render();
  assert.deepEqual(refreshSvg(nodes.get("quick-refresh")).properties.spin, [900]);
  assert.deepEqual(nodes.get("jira-freshness").properties.loop, ["opacity", { from: 0.78, to: 1, period: 1400 }]);
  assert.equal(h.host.timers.length, baselineTimers, "animations must not add JS timers");

  // Compact Split header More menu refresh icon also spins while in-flight.
  h.view.width = 1200; h.view.height = 400;
  h.view.openHeaderMenu(h.cx);
  assert.deepEqual(refreshSvg(h.render().get("menu-refresh")).properties.spin, [900]);
  h.view.closeHeaderMenu(h.cx);

  // Collection My work loading: spin on toolbar refresh + loop on discovery-status.
  h.view.request = null;
  h.view.width = 400; h.view.height = 800;
  h.view.switchWorkspace("mine", h.cx);
  h.view.model.status = "loading";
  nodes = h.render();
  assert.deepEqual(refreshSvg(nodes.get("discovery-submit")).properties.spin, [900]);
  assert.deepEqual(nodes.get("discovery-status").properties.loop, ["opacity", { from: 0.78, to: 1, period: 1400 }]);

  // Comments loading pulses.
  h.view.switchWorkspace("terminal", h.cx);
  h.view.syncDisclosures();
  const loadedIssue = h.view.model.details.get("DEMO-1042");
  loadedIssue.commentsDeferred = true;
  loadedIssue.commentsLoading = true;
  h.view.commentsOpen = true;
  nodes = h.render();
  const loadingCommentsNode = descendants(nodes.get("reader-field-comments"))
    .find(child => child.childNodes?.[0] === "Loading comments…");
  assert.deepEqual(loadingCommentsNode.properties.loop, ["opacity", { from: 0.78, to: 1, period: 1400 }]);

  // Feature-absent fallback: no .spin or .loop methods on older hosts.
  const legacy = harness(false, false, { motionApi: false });
  legacy.view.request = { phase: "issue", key: legacy.view.model.current.selected };
  assert.doesNotThrow(() => legacy.render());
  legacy.view.model.config = null; legacy.view.loading = true;
  assert.doesNotThrow(() => legacy.render());
});

test("reader ScrollHandle tracks scroll, reveals C/D/L sections, restores across Help/Options, and degrades safely", async () => {
  const h = harness(true, false, { scrollOffsetApi: true });
  linkedFixture(h); addLinked(h);
  h.view.linkedOpen = false;
  h.view.readerHandle.focus();

  const readerId = `reader-${h.view.epoch}-${h.view.model.source}-DEMO-1042`;
  let nodes = h.render();
  assert.ok(h.view.readerScroll, "ScrollHandle is created when exported by gpui-base");
  assert.deepEqual(nodes.get(readerId).properties.track_scroll, [h.view.readerScroll]);

  // Press C, D, L to open Comments, Details, Linked Issues and reveal exact direct child indices.
  const readerChildren = () => h.render().get(readerId).childNodes.map(node => node.nativeId);
  assert.equal(h.dispatch("c"), true);
  let children = readerChildren();
  assert.equal(h.view.readerScroll.scrollItems.at(-1), children.indexOf("reader-field-comments"));

  assert.equal(h.dispatch("d"), true);
  children = readerChildren();
  assert.equal(h.view.readerScroll.scrollItems.at(-1), children.indexOf("jira-reader-details"));

  assert.equal(h.dispatch("l"), true);
  children = readerChildren();
  assert.equal(h.view.readerScroll.scrollItems.at(-1), children.indexOf("reader-field-issuelinks"));

  // Closing a disclosure does not trigger another scroll_to_item.
  const countBeforeClose = h.view.readerScroll.scrollItems.length;
  assert.equal(h.dispatch("l"), true);
  assert.equal(h.view.readerScroll.scrollItems.length, countBeforeClose);

  // Round-trip through Help and Options preserves/restores reader scroll offset when supported.
  h.view.readerScroll.offsetValue = { x: 0, y: 184 };
  h.view.openHelp(h.cx);
  h.render();
  h.view.readerScroll.offsetValue = { x: 0, y: 0 };
  h.view.closeHelp(h.cx);
  h.render();
  assert.deepEqual(h.view.readerScroll.scrollOffsets.at(-1), { x: 0, y: 184 });

  h.view.readerScroll.offsetValue = { x: 0, y: 240 };
  h.view.openOptions(h.cx);
  h.render();
  h.view.readerScroll.offsetValue = { x: 0, y: 0 };
  h.view.closeOptions(h.cx);
  h.render();
  assert.deepEqual(h.view.readerScroll.scrollOffsets.at(-1), { x: 0, y: 240 });

  // Issue change clears saved scroll offset.
  h.view.select("DEMO-1038", h.cx);
  assert.equal(h.view.savedReaderScroll, null);

  await h.view.close(h.cx);
  assert.equal(h.view.readerScroll, null);

  // Feature-absent fallback: no ScrollHandle export or no track_scroll method.
  const legacy = harness(false, false, { scrollHandleApi: false, trackScrollApi: false });
  assert.equal(legacy.view.readerScroll, null);
  assert.doesNotThrow(() => {
    legacy.render();
    legacy.view.readerHandle.focus();
    legacy.dispatch("c");
    legacy.dispatch("d");
    legacy.view.openOptions(legacy.cx);
    legacy.view.closeOptions(legacy.cx);
    legacy.render();
  });
});

test("reader selection is silent and a right press opens a clamped two-item menu at the panel pointer", () => {
  const h = harness();
  let nodes = h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "  First line\nSecond line  " }, h.cx);
  nodes = h.render();
  // Selecting is silent: no toast, no Copy quote button, no clipboard write.
  assert.equal(nodes.has("jira-peek-toast"), false);
  assert.equal(nodes.has("copy-quote"), false);
  assert.equal(h.view.copyNote, "");
  assert.equal(h.host.clipboard.length, 0);
  // Native Cmd+C stays the host's own chord.
  assert.equal(h.dispatch("c", { platform: true }), false);

  // The root reports window-relative positions; its own local position gives
  // the panel origin. A press at 400,300 lands at panel 160,200 at zoom 1.
  nodes.get("jira-peek").events.on_mouse_move({ position: { x: 240, y: 100 }, local_position: { x: 0, y: 0 } }, h.cx);
  let wrap = nodes.get(`reader-text-wrap-${desc.nativeId}`);
  h.cx.stopped = false;
  wrap.mouseDown.right({ position: { x: 400, y: 300 } }, h.cx);
  assert.equal(h.cx.stopped, false, "the block press leaves the placement to the root");
  nodes.get("jira-peek").mouseDown.right({ position: { x: 400, y: 300 }, local_position: { x: 160, y: 200 } }, h.cx);
  assert.equal(h.cx.stopped, true, "an opened menu consumes the right press at the root");
  nodes = h.render();
  const menu = nodes.get("jira-selection-menu");
  assert.ok(menu, "the selection menu renders at the panel root");
  assert.deepEqual(childText(menu), ["Copy", "Copy as quote"]);
  let place = nodes.get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [160]);
  assert.deepEqual(place.properties.top, [200]);
  assert.deepEqual(place.properties.w, [h.view.selectionMenuWidth()]);
  assert.ok(descendants(nodes.get("jira-selection-menu-backdrop")).includes(menu));
  assert.equal(typeof menu.mouseDown.left, "function");
  assert.equal(typeof menu.mouseDown.right, "function");
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), true, "keyboard focus lands on the first item");
  // Tab and arrows move between the two items; Enter stays the native button's.
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["selection-quote"].is_focused(), true);
  assert.equal(h.dispatch("tab"), true);
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), true);
  assert.equal(h.dispatch("tab", { shift: true }), true);
  assert.equal(h.view.actionFocus["selection-quote"].is_focused(), true);
  assert.equal(h.dispatch("home"), true);
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), true);
  assert.equal(h.dispatch("end"), true);
  assert.equal(h.view.actionFocus["selection-quote"].is_focused(), true);
  assert.equal(h.dispatch("enter"), false, "activation is the native button's own");

  // Zoom applies once, to the window offset only.
  h.host.settings.zoom = 2;
  h.view.closeSelectionMenu(h.cx, false);
  nodes = h.render();
  nodes.get("jira-peek").events.on_mouse_move({ position: { x: 240, y: 100 }, local_position: { x: 0, y: 0 } }, h.cx);
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 440, y: 400 } }, h.cx);
  place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [100]);
  assert.deepEqual(place.properties.top, [150]);
  h.host.settings.zoom = 1;

  // Bottom-right presses clamp inside the panel with an 8px margin.
  h.view.closeSelectionMenu(h.cx, false);
  h.view.width = 400; h.view.height = 300;
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 4000, y: 4000 } }, h.cx);
  place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [400 - h.view.selectionMenuWidth() - 8]);
  assert.deepEqual(place.properties.top, [300 - h.view.selectionMenuHeight() - 8], "a short view keeps the card reachable");

  // Split clamps against the panel, not the reader column, and keeps a top margin.
  h.view.closeSelectionMenu(h.cx, false);
  h.view.width = 1200; h.view.height = 800;
  nodes = h.render();
  assert.equal(h.view.presentation, "split");
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 9000, y: 1 } }, h.cx);
  place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [1200 - h.view.selectionMenuWidth() - 8]);
  assert.deepEqual(place.properties.top, [8]);
});

test("a cold right press places the selection menu from the press's own root position", () => {
  const h = harness();
  h.view.width = 500; h.view.height = 700;
  h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Paragraph" }, h.cx);
  let nodes = h.render();
  assert.equal(h.view.panelOrigin, null, "no move has measured the panel");
  h.cx.stopped = false;
  // The block press reports its own box, never the panel's: the wrapper must
  // not treat that as the root origin, and it must not consume the press
  // before the root reports where the panel starts.
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({
    position: { x: 260, y: 300 },
    local_position: { x: 80, y: 40 },
    bounds: { x: 180, y: 260, width: 400, height: 40 },
  }, h.cx);
  assert.equal(h.cx.stopped, false, "an unmeasured origin leaves the press to the root");
  assert.ok(h.view.readerSelectionMenu, "the menu still opens on the block press");
  // The root sees the same press with its own local position: origin 100,80.
  h.render().get("jira-peek").mouseDown.right({ position: { x: 260, y: 300 }, local_position: { x: 160, y: 220 } }, h.cx);
  assert.equal(h.cx.stopped, true, "an opened menu consumes the right press");
  assert.deepEqual([h.view.panelOrigin.x, h.view.panelOrigin.y], [100, 80], "the root press is the measurement");
  const place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [160], "the card lands on the pointer");
  assert.deepEqual(place.properties.top, [220]);
});

test("a resize or zoom change re-measures the panel origin on the next right press", () => {
  const h = harness();
  h.view.width = 500; h.view.height = 700;
  h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Paragraph" }, h.cx);
  let nodes = h.render();
  nodes.get("jira-peek").events.on_mouse_move({ position: { x: 160, y: 180 }, local_position: { x: 60, y: 100 } }, h.cx);
  assert.equal(h.view.panelOriginCurrent(), true);
  // The pane moved: the retained origin is now a guess.
  nodes.get("jira-peek").events.on_size_change({ width: 700, height: 600 }, h.cx);
  assert.equal(h.view.panelOriginCurrent(), false);
  h.cx.stopped = false;
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 520, y: 420 } }, h.cx);
  assert.equal(h.cx.stopped, false, "a stale origin leaves the press to the root");
  h.render().get("jira-peek").mouseDown.right({ position: { x: 520, y: 420 }, local_position: { x: 220, y: 320 } }, h.cx);
  assert.equal(h.cx.stopped, true);
  assert.deepEqual([h.view.panelOrigin.x, h.view.panelOrigin.y], [300, 100]);
  let place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [220]);
  assert.deepEqual(place.properties.top, [320]);

  // Zoom changes the window pixels the origin is measured in.
  h.view.closeSelectionMenu(h.cx, false);
  h.host.settings.zoom = 2;
  assert.equal(h.view.panelOriginCurrent(), false, "a zoom change invalidates the measured origin");
  h.cx.stopped = false;
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 740, y: 520 } }, h.cx);
  assert.equal(h.cx.stopped, false);
  h.render().get("jira-peek").mouseDown.right({ position: { x: 740, y: 520 }, local_position: { x: 140, y: 220 } }, h.cx);
  assert.deepEqual([h.view.panelOrigin.x, h.view.panelOrigin.y], [600, 300], "the origin is window pixels at the new zoom");
  place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [70], "zoom divides the offset once");
  assert.deepEqual(place.properties.top, [110]);
  h.host.settings.zoom = 1;
});

test("a same-size pane move cannot leave the selection menu on the cached origin", () => {
  const h = harness();
  h.view.width = 500; h.view.height = 700;
  h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Paragraph" }, h.cx);
  let nodes = h.render();
  nodes.get("jira-peek").events.on_mouse_move({ position: { x: 160, y: 180 }, local_position: { x: 60, y: 100 } }, h.cx);
  assert.equal(h.view.panelOriginCurrent(), true, "the measured origin matches the size and zoom");
  // The pane moved but kept its size, so no layout or move callback follows.
  h.cx.stopped = false;
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 360, y: 280 } }, h.cx);
  assert.equal(h.cx.stopped, false, "the press reaches the root even with a current-looking origin");
  h.render().get("jira-peek").mouseDown.right({ position: { x: 360, y: 280 }, local_position: { x: 60, y: 100 } }, h.cx);
  assert.equal(h.cx.stopped, true);
  assert.deepEqual([h.view.panelOrigin.x, h.view.panelOrigin.y], [300, 180], "the root press re-measures the moved pane");
  const place = h.render().get("jira-selection-menu-position");
  assert.deepEqual(place.properties.left, [60], "the card lands on the press, not the stale origin");
  assert.deepEqual(place.properties.top, [100]);
});

test("a real resize or zoom change dismisses the selection menu in Stack and Split", () => {
  const h = harness();
  h.view.width = 700; h.view.height = 700;
  h.render();
  let desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Paragraph" }, h.cx);
  let nodes = h.render();
  // A cold press at the bottom-right edge opens the card there.
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 700, y: 700 } }, h.cx);
  nodes.get("jira-peek").mouseDown.right({ position: { x: 700, y: 700 }, local_position: { x: 700, y: 700 } }, h.cx);
  nodes = h.render();
  assert.ok(nodes.get("jira-selection-menu"));
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), true);
  const staleActivate = nodes.get("selection-copy").events.on_click;
  // 700→420 keeps Stack but clips the card at 508,616.
  nodes.get("jira-peek").events.on_size_change({ width: 420, height: 420 }, h.cx);
  assert.equal(h.view.presentation, "stack");
  assert.equal(h.view.readerSelectionMenu, null, "the card is clamped to geometry that no longer exists");
  assert.equal(h.view.menuOriginPending, null);
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), false);
  assert.equal(h.view.readerHandle.is_focused(), true, "the reader that owned the menu takes focus back");
  assert.equal(h.render().has("jira-selection-menu"), false);
  // A captured item press from the retired card never writes.
  const writes = h.host.clipboard.length;
  staleActivate({}, h.cx);
  assert.equal(h.host.clipboard.length, writes, "a stale activation after the dismissal does nothing");
  assert.equal(h.view.copyNote, "");

  // An identical layout callback leaves the open card and its focus alone.
  desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Again" }, h.cx);
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 200, y: 200 } }, h.cx);
  nodes.get("jira-peek").mouseDown.right({ position: { x: 200, y: 200 }, local_position: { x: 200, y: 200 } }, h.cx);
  nodes.get("jira-peek").events.on_size_change({ width: 420, height: 420 }, h.cx);
  assert.ok(h.view.readerSelectionMenu, "an unchanged layout keeps the card");
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), true);

  // The same logical size at a new zoom still dismisses it.
  h.host.settings.zoom = 2;
  nodes.get("jira-peek").events.on_size_change({ width: 840, height: 840 }, h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "a zoom change sizes the card too");
  assert.equal(h.view.readerHandle.is_focused(), true);
  h.host.settings.zoom = 1;

  // Split dismisses the same way.
  h.view.width = 1200; h.view.height = 800;
  h.render();
  desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Split" }, h.cx);
  nodes = h.render();
  assert.equal(h.view.presentation, "split");
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({ position: { x: 600, y: 300 } }, h.cx);
  nodes.get("jira-peek").mouseDown.right({ position: { x: 600, y: 300 }, local_position: { x: 600, y: 300 } }, h.cx);
  assert.ok(h.view.readerSelectionMenu);
  nodes.get("jira-peek").events.on_size_change({ width: 960, height: 640 }, h.cx);
  assert.equal(h.view.presentation, "split");
  assert.equal(h.view.readerSelectionMenu, null);
  assert.equal(h.render().has("jira-selection-menu"), false);
});

test("resizing into Guard or Card hands a dismissed menu's focus to the panel root", () => {
  const h = harness();
  h.view.width = 500; h.view.height = 700;
  h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "Paragraph" }, h.cx);
  let nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), true);
  nodes.get("jira-peek").events.on_size_change({ width: 200, height: 200 }, h.cx);
  assert.equal(h.view.presentation, "guard");
  assert.equal(h.view.readerSelectionMenu, null);
  assert.equal(h.view.actionFocus["selection-copy"].is_focused(), false, "Guard unmounts the menu items");
  assert.equal(h.view.rootFocus.is_focused(), true, "Guard returns focus to its root");
  assert.equal(h.render().has("jira-selection-menu"), false);

  // Card unmounts a row menu the same way.
  h.render().get("jira-peek").events.on_size_change({ width: 500, height: 700 }, h.cx);
  assert.equal(h.view.presentation, "stack");
  nodes = h.render();
  nodes.get("jira-reader-title").mouseDown.right({}, h.cx);
  assert.ok(h.view.rowContextMenu);
  const item = ["ctx-copy-key", "ctx-copy-link", "ctx-copy-branch", "ctx-copy-issue", "ctx-pin", "ctx-open", "ctx-refresh"]
    .find(id => h.view.actionFocus[id].is_focused());
  assert.ok(item, "the row menu owns focus");
  nodes.get("jira-peek").events.on_size_change({ width: 300, height: 280 }, h.cx);
  assert.equal(h.view.presentation, "card");
  assert.equal(h.view.rowContextMenu, null);
  assert.equal(h.view.actionFocus[item].is_focused(), false, "Card unmounts the row items");
  assert.equal(h.view.rootFocus.is_focused(), true, "Card returns focus to its root");

  // A resize does not pull focus off a control the menu never owned.
  h.render().get("jira-peek").events.on_size_change({ width: 500, height: 700 }, h.cx);
  nodes = h.render();
  nodes.get("jira-reader-title").mouseDown.right({}, h.cx);
  assert.ok(h.view.rowContextMenu);
  h.view.readerHandle.focus();
  nodes = h.render();
  nodes.get("jira-peek").events.on_size_change({ width: 300, height: 280 }, h.cx);
  assert.equal(h.view.presentation, "card");
  assert.equal(h.view.rowContextMenu, null);
  assert.equal(h.view.readerHandle.is_focused(), true, "unrelated focus is left alone");
  assert.equal(h.view.rootFocus.is_focused(), false);
});

test("selection menu Copy writes the exact snapshot once and Copy as quote reuses the Markdown format", () => {
  const h = harness();
  const key = h.view.model.current.selected;
  let nodes = h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "  if x:\n\tvalue  " }, h.cx);
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  nodes = h.render();
  const captured = nodes.get("selection-copy").events.on_click;
  click(h, "selection-copy");
  assert.equal(h.host.clipboard.at(-1), "  if x:\n\tvalue  ", "whitespace is preserved exactly");
  assert.equal(h.view.copyNote, "Selection copied");
  assert.equal(h.view.readerSelectionMenu, null);
  assert.equal(h.render().get("jira-peek-cue").properties.accessibility_label[0], "Selection copied",
    "the selection copy confirms quietly in the footer");
  const writes = h.host.clipboard.length;
  captured({}, h.cx);
  assert.equal(h.host.clipboard.length, writes, "a captured click never writes twice");

  // Quote uses the existing blockquote plus key formatting.
  nodes = h.render();
  const next = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  next.events.on_selection_change({ text: "First line\n  indented" }, h.cx);
  nodes = h.render();
  nodes.get(`reader-text-wrap-${next.nativeId}`).mouseDown.right({}, h.cx);
  click(h, "selection-quote");
  assert.equal(h.host.clipboard.at(-1), `> First line\n>   indented\n(${key})`);
  assert.equal(h.view.copyNote, "Quote copied");
});

test("selection menu survives the native selection clearing on its own press but rejects stale text and issues", () => {
  const h = harness();
  let nodes = h.render();
  let desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "snapshot text" }, h.cx);
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  // A left press on the menu clears the host's invisible highlight first.
  desc.events.on_selection_change({ text: "" }, h.cx);
  nodes = h.render();
  assert.ok(nodes.get("jira-selection-menu"), "the snapshot outlives the cleared native selection");
  click(h, "selection-quote");
  assert.equal(h.host.clipboard.at(-1), "> snapshot text\n(DEMO-1042)");

  // Replaced text under the same block id rejects the old snapshot.
  nodes = h.render();
  desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "before refresh" }, h.cx);
  nodes = h.render();
  nodes.get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  nodes = h.render();
  const staleClick = nodes.get("selection-copy").events.on_click;
  h.view.readerBlocks.set(desc.nativeId, "after refresh");
  const before = h.host.clipboard.length;
  staleClick({}, h.cx);
  assert.equal(h.host.clipboard.length, before);
  assert.match(h.view.note, /selection changed/);
  assert.equal(h.view.readerSelectionMenu, null);

  // A selection change or issue/source change dismisses the open menu.
  h.view.note = "";
  desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "select me" }, h.cx);
  h.render();
  h.render().get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  assert.ok(h.view.readerSelectionMenu);
  h.view.select("DEMO-1038", h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "an issue change retires the menu");
  assert.equal(h.render().has("jira-selection-menu"), false);

  // A new range replaces an open menu before any source change.
  h.view.note = "";
  desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "old range" }, h.cx);
  h.render().get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  assert.ok(h.view.readerSelectionMenu);
  desc.events.on_selection_change({ text: "new range" }, h.cx);
  assert.equal(h.view.readerSelectionMenu, null);

  desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  desc.events.on_selection_change({ text: "source text" }, h.cx);
  h.render().get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
  assert.ok(h.view.readerSelectionMenu);
  h.view.switchWorkspace("mine", h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "a source change retires the menu");

  // A selection callback captured before an issue change cannot arm a menu.
  const stale = harness();
  let frame = stale.render();
  const oldCallback = stale.host.textViews.find(node => node.nativeId.endsWith("-description")).events.on_selection_change;
  stale.view.select("DEMO-1038", stale.cx);
  frame = stale.render();
  oldCallback({ text: "stale callback" }, stale.cx);
  assert.equal(!!stale.view.readerSelection, false);
  const currentDesc = stale.host.textViews.find(node => node.nativeId.endsWith("-description"));
  frame.get(`reader-text-wrap-${currentDesc.nativeId}`).mouseDown.right({}, stale.cx);
  assert.equal(!!stale.view.readerSelectionMenu, false);
});

test("selection menu dismisses on Escape, outside press, and modal entry without other actions", () => {
  const h = harness();
  let nodes = h.render();
  const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  const open = () => {
    h.render();
    const view = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
    view.events.on_selection_change({ text: "keep me" }, h.cx);
    h.render().get(`reader-text-wrap-${view.nativeId}`).mouseDown.right({}, h.cx);
    assert.ok(h.view.readerSelectionMenu);
  };
  open();
  const expanded = h.view.issuesExpanded;
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.readerSelectionMenu, null);
  assert.equal(h.view.issuesExpanded, expanded, "Escape does not collapse the list behind the menu");
  assert.equal(h.host.clipboard.length, 0);

  open();
  h.render().get("jira-selection-menu-backdrop").events.on_mouse_down({}, h.cx);
  assert.equal(h.view.readerSelectionMenu, null);
  assert.equal(h.host.clipboard.length, 0);

  open();
  h.view.openOptions(h.cx);
  assert.equal(h.view.readerSelectionMenu, null);
  h.view.closeOptions(h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "returning from Options does not restore a retired menu");

  open();
  h.view.refresh(h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "a refresh retires the captured text");
});

test("selection menu stays exclusive with row and header menus, and honors block, surface and host limits", () => {
  const h = harness();
  h.view.demo = false; h.view.pump = () => {};
  h.view.issuesExpanded = true;
  h.view.select("DEMO-1042", h.cx, false, false);
  const selectDescription = () => {
    const desc = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
    desc.events.on_selection_change({ text: "reader range" }, h.cx);
    h.render().get(`reader-text-wrap-${desc.nativeId}`).mouseDown.right({}, h.cx);
    assert.ok(h.view.readerSelectionMenu);
    return desc;
  };
  let nodes = h.render();
  // An unrelated block's wrapper never opens the menu, even with a live
  // selection recorded for the description.
  const title = h.host.textViews.find(node => node.nativeId.endsWith("-summary-title"));
  const desc = selectDescription();
  h.view.closeSelectionMenu(h.cx, false);
  h.render().get(`reader-text-wrap-${title.nativeId}`).mouseDown.right({}, h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "right presses in another block stay inert");

  selectDescription();
  nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
  assert.equal(!!h.view.readerSelectionMenu, false, "the row menu replaces the selection menu");
  nodes = h.render();
  assert.ok(nodes.get("jira-row-context-menu"));
  for (const id of ["ctx-copy-key", "ctx-copy-link", "ctx-copy-branch", "ctx-copy-issue", "ctx-pin", "ctx-open", "ctx-refresh"]) {
    assert.ok(nodes.has(id), `${id} still renders`);
  }

  h.view.closeRowContextMenu(h.cx, false);
  selectDescription();
  h.render();
  h.view.openHeaderMenu(h.cx);
  assert.equal(h.view.readerSelectionMenu, null, "the header menu replaces the selection menu");
  // A new selection menu closes an open header menu in turn.
  const afterHeader = h.host.textViews.find(node => node.nativeId.endsWith("-description"));
  afterHeader.events.on_selection_change({ text: "header then selection" }, h.cx);
  h.render().get(`reader-text-wrap-${afterHeader.nativeId}`).mouseDown.right({}, h.cx);
  assert.equal(!!h.view.readerSelectionMenu, true);
  assert.equal(h.view.headerMenuOpen, false, "only one card stays open");
  h.view.closeSelectionMenu(h.cx, false);

  // Card and Guard never offer the reader menu.
  h.view.closeHeaderMenu(h.cx, false);
  const card = harness();
  card.view.demo = false;
  let frame = card.render();
  const cardDesc = card.host.textViews.find(node => node.nativeId.endsWith("-description"));
  cardDesc.events.on_selection_change({ text: "card text" }, card.cx);
  card.view.width = 320; card.view.height = 260;
  frame = card.render();
  assert.equal(card.view.presentation, "card");
  card.view.openSelectionMenu(cardDesc.nativeId, { position: { x: 10, y: 10 } }, card.cx);
  assert.equal(!!card.view.readerSelectionMenu, false);
  assert.equal(frame.has("jira-selection-menu"), false);

  const guard = harness();
  guard.view.demo = false;
  guard.render();
  const guardDesc = guard.host.textViews.find(node => node.nativeId.endsWith("-description"));
  guardDesc.events.on_selection_change({ text: "guard text" }, guard.cx);
  guard.view.width = 200; guard.view.height = 400;
  assert.equal(guard.view.presentation, "guard");
  assert.equal(guard.view.openSelectionMenu(guardDesc.nativeId, { position: { x: 10, y: 10 } }, guard.cx), false);

  // Hosts without the right-press or selection APIs stay inert.
  const legacy = harness(false, false, { rightClickApi: false });
  let legacyNodes = legacy.render();
  const legacyDesc = legacy.host.textViews.find(node => node.nativeId.endsWith("-description"));
  legacyDesc.events.on_selection_change({ text: "legacy" }, legacy.cx);
  legacyNodes = legacy.render();
  assert.equal(legacyNodes.get(`reader-text-wrap-${legacyDesc.nativeId}`).mouseDown.right, undefined);
  assert.equal(!!legacy.view.readerSelectionMenu, false);

  const noSelection = harness(false, false, { selectionChangeApi: false });
  noSelection.render();
  const plain = noSelection.host.textViews.find(node => node.nativeId.endsWith("-description"));
  assert.equal(plain.events.on_selection_change, undefined);
  assert.equal(plain ? noSelection.render().has("jira-selection-menu") : false, false);
});

test("pinned source chip shows a compact agent state age only when since is a number", () => {
  const h = harness(); h.view.demo = false;
  const now = 5_000_000_000; h.view.now = () => now;
  h.host.theme = { ...h.host.theme, done: "#58a6ff" };
  h.host.panes = [{ pane: "pane-9", terminal: "t-age", branch: "feat/example", program: { name: "Example Agent" } }];
  h.host.agents = [{ address: "t-age", pane: "pane-9", status: "done", program: { name: "Example Agent" }, since: now - 4 * 60000 - 5000 }];
  h.host.terminals = [{ address: "t-age", title: "t" }];
  h.view.model.useSource("t-age"); h.view.model.pinned = true;
  const ageText = () => { const n = h.render().get("jira-pinned-source-age"); return n ? childText(n) : null; };
  assert.deepEqual(ageText(), ["done · 4m"]);
  for (const [ms, text] of [[0, "<1m"], [59_000, "<1m"], [-5000, "<1m"], [3 * 3600_000 + 1, "3h"], [49 * 3600_000, "2d"]]) {
    h.host.agents[0].since = now - ms; assert.deepEqual(ageText(), [`done · ${text}`]);
  }
  for (const since of [null, undefined, "12", NaN, Infinity]) { h.host.agents[0].since = since; assert.equal(ageText(), null); }
  h.host.agents[0].since = now - 60000; h.host.agents[0].status = "unknown";
  assert.deepEqual(ageText(), ["1m"]);
  h.host.agents[0].status = "done";
  h.view.width = 120; assert.equal(ageText(), null, "narrow presentations drop the age");
});

test("agent age re-renders on one bounded minute timer that is cleared on close", () => {
  const h = harness(); h.view.demo = false;
  const now = 5_000_000_000; h.view.now = () => now;
  h.host.panes = [{ pane: "pane-9", terminal: "t-age", program: { name: "Example Agent" } }];
  h.host.agents = [{ address: "t-age", pane: "pane-9", status: "working", program: { name: "Example Agent" } }];
  h.host.terminals = [{ address: "t-age", title: "t" }];
  h.view.model.useSource("t-age"); h.view.model.pinned = true;
  const minute = () => h.host.timers.filter(timer => timer.ms === 60000 && timer !== h.view.liveTimer);
  h.render(); assert.equal(h.view.ageTimer ?? null, null, "no age: no timer");
  h.host.agents[0].since = now - 1000;
  h.render(); h.render(); h.render();
  assert.ok(h.view.ageTimer, "age shown: timer armed");
  assert.equal(minute().length, 1, "renders do not stack timers");
  const armed = h.view.ageTimer; armed.fire();
  assert.equal(h.view.ageTimer, null); h.render();
  assert.ok(h.view.ageTimer && h.view.ageTimer !== armed, "render re-arms after a tick");
  h.view.close?.(h.cx) ?? h.view.dispose?.(h.cx);
  assert.equal(h.view.ageTimer, null, "close clears the timer");
  // Hidden window: not armed.
  const hidden = harness(false, false, { windowVisible: false }); hidden.view.demo = false;
  hidden.view.now = () => now;
  hidden.host.panes = h.host.panes; hidden.host.terminals = h.host.terminals;
  hidden.host.agents = [{ ...h.host.agents[0] }];
  hidden.view.model.useSource("t-age"); hidden.view.model.pinned = true;
  hidden.render(); assert.equal(hidden.view.ageTimer ?? null, null);
  // Narrow panel (< 28u): the age and its timer are dropped.
  const narrow = harness(); narrow.view.demo = false; narrow.view.now = () => now;
  narrow.host.panes = h.host.panes; narrow.host.terminals = h.host.terminals;
  narrow.host.agents = [{ ...h.host.agents[0] }];
  narrow.view.model.useSource("t-age"); narrow.view.model.pinned = true;
  narrow.view.width = 28 * 13 - 1; narrow.view.height = 800;
  assert.equal(narrow.render().has("jira-pinned-source-age"), false);
  narrow.view.width = 400; assert.equal(narrow.render().has("jira-pinned-source-age"), true);
});

test("pinned terminal source chip derives agent/branch label with status dot, focuses pane on click, and falls back safely", () => {
  const h = harness();
  h.view.demo = false;
  h.host.theme = { ...h.host.theme, working: "#3fb950", blocked: "#f85149", done: "#58a6ff", idle: "#8b949e" };
  h.host.panes = [{ pane: "pane-7", terminal: "t-agent", title: "Private session title", branch: "feat/native-chip", program: { name: "Claude Code" } }];
  h.host.agents = [{ address: "t-agent", pane: "pane-7", status: "working", program: { name: "Claude Code" }, tab_name: "Build" }];
  h.host.terminals = [{ address: "t-agent", title: "Private session title" }];
  h.view.model.useSource("t-agent");
  h.view.model.pinned = true;

  let nodes = h.render();
  let chip = nodes.get("jira-pinned-source");
  assert.ok(chip);
  assert.deepEqual(childText(chip), ["Claude Code · feat/native-chip"]);
  assert.deepEqual(nodes.get("jira-pinned-source-dot").properties.bg, ["#3fb950"]);
  chip.events.on_click({}, h.cx);
  assert.deepEqual(h.host.runs.at(-1), { name: "pane.focus", args: { pane: "pane-7" } });

  // Verify blocked, done, and idle status dot palette mapping.
  for (const [status, expectedColor] of [["blocked", "#f85149"], ["done", "#58a6ff"], ["idle", "#8b949e"]]) {
    h.host.agents[0].status = status;
    nodes = h.render();
    assert.deepEqual(nodes.get("jira-pinned-source-dot").properties.bg, [expectedColor]);
  }

  // Fallback when agents()/panes() are absent on older host.
  const legacy = harness(false, false, { agentsApi: false, panesApi: false, runApi: false });
  legacy.view.demo = false;
  legacy.host.terminals = [{ address: "t-legacy", title: "Opaque title" }];
  legacy.view.model.useSource("t-legacy");
  legacy.view.model.pinned = true;
  nodes = legacy.render();
  chip = nodes.get("jira-pinned-source");
  assert.deepEqual(childText(chip), ["Keeping this terminal"]);
  assert.equal(nodes.has("jira-pinned-source-dot"), false);
  assert.equal(chip.events.on_click, undefined);
});

test("right-click context menu on issue rows targets row key without changing selection or Follow, and enforces leases", () => {
  for (const layoutMode of ["stack", "split"]) {
    const h = harness();
    h.view.demo = false;
    h.view.pump = () => {};
    if (layoutMode === "split") { h.view.width = 1200; h.view.height = 800; }
    else { h.view.width = 400; h.view.height = 800; }
    const s = h.view.model.current;
    s.follow = true;
    h.view.issuesExpanded = true;
    const selected = "DEMO-1042";
    const other = "DEMO-1038";
    h.view.select(selected, h.cx, false, false);
    s.follow = true;

    let nodes = h.render();
    const rowHover = nodes.get(`row-hover-${other}`);
    assert.ok(rowHover?.mouseDown?.right, `right-click handler present in ${layoutMode}`);
    rowHover.mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);

    nodes = h.render();
    const menu = nodes.get("jira-row-context-menu");
    assert.ok(menu, `context menu renders in ${layoutMode}`);
    assert.equal(s.selected, selected, "opening context menu must not change selection");
    assert.equal(s.follow, true, "opening context menu must not pause Follow");
    assert.ok(childText(menu).includes(other));
    for (const id of ["ctx-copy-key", "ctx-copy-link", "ctx-copy-branch", "ctx-copy-issue", "ctx-pin", "ctx-open", "ctx-refresh"]) {
      assert.ok(nodes.has(id), `${id} rendered`);
    }
    const iconOf = id => descendants(nodes.get(id)).map(n => String(n.properties.asset || "")).find(Boolean) || "";
    // This harness has no stock host branch icon, so Copy branch name keeps the copy icon.
    assert.equal(iconOf("ctx-copy-branch"), "mods/jira-peek/icons/copy.svg");

    // Copy key, link, Markdown, Open, Pin, and Refresh all act on the right-clicked row (DEMO-1038).
    click(h, "ctx-copy-key");
    assert.equal(h.host.clipboard.at(-1), other);
    assert.equal(h.view.rowContextMenu, null);
    assert.equal(s.selected, selected);

    nodes = h.render();
    nodes.get(`row-hover-${other}`).mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
    h.render();
    click(h, "ctx-copy-link");
    assert.match(h.host.clipboard.at(-1), new RegExp(`/browse/${other}$`));

    nodes = h.render();
    nodes.get(`row-hover-${other}`).mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
    h.render();
    click(h, "ctx-copy-branch");
    assert.equal(h.host.clipboard.at(-1), `${other}-add-an-empty-results-state`);
    assert.equal(s.selected, selected, "Copy branch name acts on the row without selecting it");

    nodes = h.render();
    nodes.get(`row-hover-${other}`).mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
    h.render();
    click(h, "ctx-copy-issue");
    assert.match(h.host.clipboard.at(-1), new RegExp(`^# ${other} —`));

    nodes = h.render();
    nodes.get(`row-hover-${other}`).mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
    h.render();
    click(h, "ctx-open");
    assert.match(h.host.urls.at(-1), new RegExp(`/browse/${other}$`));

    nodes = h.render();
    nodes.get(`row-hover-${other}`).mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
    h.render();
    click(h, "ctx-pin");
    assert.equal(s.pinnedIssueKey, other);

    // Selected row also supports right-click context menu (including Unpin on pinned issue).
    nodes = h.render();
    const selectedRow = nodes.get("jira-selected-result");
    assert.ok(selectedRow?.mouseDown?.right);
    selectedRow.mouseDown.right({ position: { x: 40, y: 90 } }, h.cx);
    nodes = h.render();
    assert.deepEqual(childText(nodes.get("ctx-pin")), ["Pin"]);
    click(h, "ctx-refresh");
    assert.equal(h.view.rowContextMenu, null);
  }

  // Dismissal: Esc, outside click, switching source, and opening auxiliary screen.
  const h = harness();
  h.view.demo = false; h.view.pump = () => {};
  h.view.issuesExpanded = true;
  let nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({}, h.cx);
  assert.ok(h.view.rowContextMenu);
  assert.equal(h.dispatch("escape"), true);
  assert.equal(h.view.rowContextMenu, null);

  nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({}, h.cx);
  h.render().get("jira-row-context-backdrop").events.on_mouse_down({}, h.cx);
  assert.equal(h.view.rowContextMenu, null);

  nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({}, h.cx);
  h.view.openOptions(h.cx);
  assert.equal(h.view.rowContextMenu, null);
  h.view.closeOptions(h.cx);

  // Lease validation (RC-01, RC-02): auxiliary roundtrip retires a captured context menu item click.
  nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({}, h.cx);
  const staleCopyClick = h.render().get("ctx-copy-key").events.on_click;
  h.view.openOptions(h.cx);
  h.view.closeOptions(h.cx);
  const beforeClip = h.host.clipboard.length;
  staleCopyClick({}, h.cx);
  assert.equal(h.host.clipboard.length, beforeClip, "retired context menu action must not copy after auxiliary roundtrip");
  assert.match(h.view.note, /no longer available/);

  // Non-selected row refresh queues forceMetadataKey without changing selection.
  h.view.note = "";
  h.view.select("DEMO-1042", h.cx, false, false);
  nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({}, h.cx);
  h.render();
  click(h, "ctx-refresh");
  assert.equal(h.view.forceMetadataKey, "DEMO-1038");
  assert.equal(h.view.model.current.selected, "DEMO-1042");

  // Switching source closes context menu.
  nodes = h.render();
  nodes.get("row-hover-DEMO-1038").mouseDown.right({}, h.cx);
  h.view.switchWorkspace("mine", h.cx);
  assert.equal(h.view.rowContextMenu, null);

  // Feature-absent fallback: no on_mouse_down or right-click handler ignored on older host.
  const legacy = harness(false, false, { rightClickApi: false });
  legacy.view.issuesExpanded = true;
  assert.doesNotThrow(() => legacy.render());
  assert.equal(legacy.view.attachRowContextMenu({ plain: true }, "DEMO-1038", legacy.view.issueContext()).plain, true);
  assert.equal(legacy.view.attachRowViewportContextMenu({ plain: true }, [{ key: "DEMO-1038" }], new Set(["DEMO-1038"]), legacy.view.issueContext()).plain, true);
});

const MANIFEST = "/fictional/herdr-app/mods/jira-peek/mod.json";
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function optionsWithManifest(text, { demo = false } = {}) {
  const h = harness(); h.view.demo = demo; h.view.model.pinned = true;
  await tick(); // init's own (failed) read settles first; Options then retries
  if (text !== undefined) h.host.files.set(MANIFEST, text);
  openOptions(h); await tick();
  return h;
}

test("Options footer shows the installed version and opens that release's notes", async () => {
  const h = await optionsWithManifest(JSON.stringify({ name: "Jira Peek", version: "7.8.9" }));
  const nodes = h.render();
  assert.deepEqual(childText(nodes.get("jira-peek-version")).join(""), "Jira Peek 7.8.9What’s new ↗");
  assert.equal(childText(nodes.get("whats-new")).join(""), "What’s new ↗");
  assert.equal(h.view.actionFocus["whats-new"].is_focused(), false, "the footer link never takes default focus");
  click(h, "whats-new");
  assert.deepEqual(h.host.urls, ["https://github.com/hilmimuktitama/herdr-app-jira-peek/releases/tag/v7.8.9"]);
  // A prerelease suffix is allowed and stays in the tag.
  const pre = await optionsWithManifest(JSON.stringify({ version: "1.2.3-rc.1" }));
  click(pre, "whats-new");
  assert.deepEqual(pre.host.urls, ["https://github.com/hilmimuktitama/herdr-app-jira-peek/releases/tag/v1.2.3-rc.1"]);
});

test("Options footer is hidden when the installed version is missing or invalid", async () => {
  const bad = [undefined, "", "not json", "{}", JSON.stringify({ version: 7 }), JSON.stringify({ version: "1.2" }),
    JSON.stringify({ version: "v1.2.3" }), JSON.stringify({ version: "1.2.3/../../x" }), JSON.stringify({ version: "1.2.3 " }),
    JSON.stringify({ version: "1.2.3?x=1" }), JSON.stringify({ version: "1.2.3-" + "a".repeat(40) })];
  for (const text of bad) {
    const h = await optionsWithManifest(text);
    const nodes = h.render();
    assert.equal(nodes.has("jira-peek-version"), false, String(text));
    assert.equal(nodes.has("whats-new"), false, String(text));
    assert.equal(h.view.releaseNotesAvailable(), false);
    assert.deepEqual(h.host.urls, []);
  }
  const failing = harness(); failing.view.demo = false; failing.view.model.pinned = true;
  failing.host.readFile = async () => { throw new Error("fictional read failure"); };
  await tick(); openOptions(failing); await tick();
  assert.equal(failing.render().has("whats-new"), false);
});

test("Options footer reads the manifest once and retries only after a failed read", async () => {
  const h = await optionsWithManifest(JSON.stringify({ version: "3.2.1" }));
  let count = 0; h.host.readFile = async path => { if (path === MANIFEST) count++; return h.host.files.get(path) ?? null; };
  click(h, "options-back"); openOptions(h); await tick();
  assert.equal(count, 0, "a cached version is not read again");
  const miss = await optionsWithManifest(undefined);
  assert.equal(miss.render().has("whats-new"), false);
  miss.host.files.set(MANIFEST, JSON.stringify({ version: "3.2.2" }));
  click(miss, "options-back"); openOptions(miss); await tick();
  assert.ok(miss.render().has("whats-new"), "the next Options open retries the read");
});

const LATEST = "/fictional/herdr-app/data/jira-peek/latest-release.json";
async function optionsWithLatest(installed, latest, { demo = false } = {}) {
  const h = harness(); h.view.demo = demo; h.view.model.pinned = true;
  await tick();
  h.host.files.set(MANIFEST, JSON.stringify({ version: installed }));
  if (latest !== undefined) h.host.files.set(LATEST, typeof latest === "string" ? latest : JSON.stringify(latest));
  openOptions(h); await tick();
  return h;
}

test("Options footer shows a quiet cached Update available line only for a newer strict release", async () => {
  const h = await optionsWithLatest("0.20.1", { latest: "0.21.0", checked: "2030-01-02" });
  const nodes = h.render();
  assert.equal(childText(nodes.get("jira-peek-update")).join(""), "Update available: 0.21.0");
  assert.equal(nodes.get("jira-peek-update").properties.tab_stop, undefined, "plain text is not a focus stop");
  assert.equal(nodes.get("jira-peek-update").properties.on_click, undefined);
  for (const [installed, latest] of [["0.21.0", "0.21.0"], ["0.22.0", "0.21.0"], ["0.9.0", "0.10.0"], ["1.0.0", "0.99.99"]]) {
    const same = await optionsWithLatest(installed, { latest });
    assert.equal(same.render().has("jira-peek-update"), installed === "0.9.0", `${installed} vs ${latest}`);
  }
  const bad = [undefined, "", "not json", "{}", { latest: 21 }, { latest: "0.21.0-rc1" }, { latest: "v0.21.0" },
    { latest: "0.21" }, { latest: "0.21.0 " }, { latest: "0.21.0\n<x>" }];
  for (const latest of bad) {
    const miss = await optionsWithLatest("0.20.1", latest);
    assert.equal(miss.render().has("jira-peek-update"), false, String(JSON.stringify(latest)));
    assert.equal(miss.render().has("jira-peek-version"), true, "a bad cache never hides the version row");
  }
  const demo = await optionsWithLatest("0.20.1", { latest: "0.21.0" }, { demo: true });
  assert.equal(demo.render().has("jira-peek-update"), false);
});

test("Options footer treats an installed prerelease as older than the same release", async () => {
  const h = await optionsWithLatest("0.21.0-beta", { latest: "0.21.0" });
  assert.equal(childText(h.render().get("jira-peek-update")).join(""), "Update available: 0.21.0");
  const newer = await optionsWithLatest("0.22.0-beta", { latest: "0.21.0" });
  assert.equal(newer.render().has("jira-peek-update"), false);
});

test("Update available line does not change Options focus order or actions", async () => {
  const withHint = await optionsWithLatest("0.20.1", { latest: "0.21.0" });
  const without = await optionsWithLatest("0.20.1", { latest: "0.20.1" });
  const ids = h => [...h.render().keys()].filter(id => h.view.actionFocus[id]);
  assert.deepEqual(ids(withHint), ids(without));
  withHint.view.actionFocus.help.focus();
  assert.equal(withHint.dispatch("down"), true);
  assert.equal(withHint.view.actionFocus["whats-new"].is_focused(), true);
  assert.equal(withHint.dispatch("down"), true);
  assert.equal(withHint.view.actionFocus["whats-new"].is_focused(), false);
});

test("Options footer link joins arrow and Tab order after Help and stays inert in the demo", async () => {
  const h = await optionsWithManifest(JSON.stringify({ version: "0.19.0" }));
  const nodes = h.render();
  assert.equal(nodes.get("whats-new").properties.tab_stop?.[0], true);
  assert.deepEqual(nodes.get("whats-new").properties.track_focus, [h.view.actionFocus["whats-new"]]);
  assert.equal(Object.hasOwn(h.view.optionAvailability(), "whats-new"), false, "the link is not an Options row with a Help topic");
  h.view.actionFocus.help.focus();
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["whats-new"].is_focused(), true);
  assert.equal(h.dispatch("down"), true);
  assert.equal(h.view.actionFocus["whats-new"].is_focused(), false, "arrows wrap past the footer link");

  const demo = await optionsWithManifest(JSON.stringify({ version: "0.19.0" }), { demo: true });
  const link = demo.render().get("whats-new");
  assert.ok(childText(demo.render().get("jira-peek-version")).join("").startsWith("Jira Peek 0.19.0"));
  assert.equal(link.properties.disabled[0], true);
  assert.equal(demo.view.openReleaseNotes(demo.cx), false);
  assert.deepEqual(demo.host.urls, []);
});

// JP-012: Copy branch name takes the host's stock git-branch icon when it exists, else the copy icon.
const HOST_BRANCH_ICON = "mods/workspace-chrome/git-branch.svg";
const HOST_BRANCH_FILE = `/fictional/herdr-app/${HOST_BRANCH_ICON}`;
async function branchIcons(options) {
  const h = harness(false, false, { demo: true, ...options });
  await h.view.hostIconsReady;
  h.view.demo = false; h.view.pump = () => {};
  const assetOf = (nodes, id) => descendants(nodes.get(id)).map(n => String(n.properties.asset || "")).find(Boolean);
  h.view.height = 300; h.view.width = 1200; h.view.headerMenuOpen = true;
  const compact = assetOf(h.render(), "menu-copy-branch");
  h.view.headerMenuOpen = false;
  const key = h.view.model.current.selected;
  h.view.rowContextMenu = { key, context: h.view.issueContext(), x: 40, y: 120 };
  for (const item of h.view.rowContextMenuItems(key)) h.view.actionFocus[item.id] ||= h.cx.focus_handle();
  const row = assetOf(h.render(), "ctx-copy-branch");
  return { h, compact, row };
}
test("JP-012: Copy branch name uses the host git-branch icon when the host ships it", async () => {
  const { h, compact, row } = await branchIcons({ hostFiles: { [HOST_BRANCH_FILE]: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" } });
  assert.equal(compact, HOST_BRANCH_ICON);
  assert.equal(row, HOST_BRANCH_ICON);
  assert.deepEqual([...h.view.hostIcons], ["branch"]);
});
test("JP-012: Copy branch name keeps the copy icon when the host icon is absent, unreadable or not an SVG", async () => {
  for (const options of [{}, { hostFiles: { [HOST_BRANCH_FILE]: "not an image" } }]) {
    const { compact, row } = await branchIcons(options);
    assert.equal(compact, "mods/jira-peek/icons/copy.svg");
    assert.equal(row, "mods/jira-peek/icons/copy.svg");
  }
  const failing = harness(false, false, { demo: true });
  failing.host.readFile = () => { throw new Error("fictional read failure"); };
  failing.view.hostIcons.clear();
  await failing.view.loadHostIcons();
  assert.equal(failing.view.hostIcons.size, 0);
  assert.equal(failing.view.iconAsset("branch"), "mods/jira-peek/icons/copy.svg");
});
test("JP-012: Copy branch name falls back when the host lacks readTextFile or appHome", async () => {
  for (const options of [{ readTextFileApi: false }, { appHomeApi: false }]) {
    const { compact, row } = await branchIcons({ ...options, hostFiles: { [HOST_BRANCH_FILE]: "<svg/>" } });
    assert.equal(compact, "mods/jira-peek/icons/copy.svg");
    assert.equal(row, "mods/jira-peek/icons/copy.svg");
  }
});
test("JP-012: the host icon probe never changes other icons and the bundle ships no branch or peek icon", async () => {
  const h = harness(false, false, { demo: true, hostFiles: { [HOST_BRANCH_FILE]: "<svg/>" } });
  await h.view.hostIconsReady;
  assert.equal(h.view.iconAsset("copy"), "mods/jira-peek/icons/copy.svg");
  assert.equal(h.view.iconAsset("pin"), "mods/jira-peek/icons/pin.svg");
  for (const name of ["branch", "peek"]) assert.equal(existsSync(new URL(`../mods/jira-peek/icons/${name}.svg`, import.meta.url)), false);
});
// JP-012: Copy branch name needs only the row summary and shares the lease rules
// of Copy key and Copy link. B is a plain reader shortcut like M.
test("JP-012: B, the palette command and the More menu copy KEY-summary-slug from the row summary", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  const key = h.view.model.current.selected;
  assert.equal(key, "DEMO-1042");
  h.view.model.details.delete(key); // no loaded details: the row summary is enough
  h.view.handle.focus(); h.dispatch("b");
  assert.deepEqual(h.host.clipboard, ["DEMO-1042-keep-filters-when-navigating-back"]);
  assert.equal(h.view.copyNote, "Branch name copied");
  h.view.handleCommand("copy-branch", h.cx);
  assert.equal(h.host.clipboard.at(-1), "DEMO-1042-keep-filters-when-navigating-back");
  h.view.height = 300; h.view.width = 1200;
  h.view.headerMenuOpen = true;
  assert.equal(h.view.compactChrome, true);
  const nodes = h.render();
  assert.equal(nodes.get("menu-copy-branch").properties.disabled[0], false);
  assert.equal(nodes.get("menu-copy-branch").properties.tooltip[0], "Copy branch name (B)");
  assert.ok(descendants(nodes.get("menu-copy-branch")).some(n => n.properties.asset === "mods/jira-peek/icons/copy.svg"));
  h.host.clipboard.length = 0;
  click(h, "menu-copy-branch");
  assert.deepEqual(h.host.clipboard, ["DEMO-1042-keep-filters-when-navigating-back"]);
  assert.equal(h.view.headerMenuOpen, false);
  assert.deepEqual(h.host.runs, [], "Copy branch name never sends terminal input");
  assert.deepEqual(h.host.urls, []);
});

test("JP-012: Copy branch name falls back to the key, follows a changed summary and rejects invalid keys", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  const key = h.view.model.current.selected;
  h.view.model.metadata.get(key).summary = "🚀 !!!";
  h.view.handleCommand("copy-branch", h.cx);
  assert.equal(h.host.clipboard.at(-1), key);
  h.view.model.metadata.get(key).summary = "[BE] Fix  login: redirect";
  h.view.handleCommand("copy-branch", h.cx);
  assert.equal(h.host.clipboard.at(-1), `${key}-be-fix-login-redirect`);
  assert.equal(h.view.branchNameFor("OTHER-1"), null, "a key outside the allowlist has no branch name");
  assert.equal(h.view.branchNameFor("demo-1042"), null);
  assert.equal(h.view.branchNameFor(null), null);
});

test("JP-012: Copy branch name is disabled for excluded selections and retired row menus", () => {
  const h = harness(); h.view.demo = false; h.view.model.pinned = true;
  h.view.search(h.cx); h.view.input.edit("no fictional match");
  assert.equal(h.view.headerMenuItems().find(item => item.id === "menu-copy-branch")?.enabled ?? false, false);
  h.view.handleCommand("copy-branch", h.cx);
  h.view.handle.focus(); h.dispatch("b");
  assert.deepEqual(h.host.clipboard, [], "a filtered-out selection copies nothing");
  assert.equal(h.view.branchNameFor(h.view.issueActionKey()), null);

  const stale = harness(); stale.view.demo = false; stale.view.pump = () => {};
  stale.view.issuesExpanded = true; stale.view.select("DEMO-1042", stale.cx, false, false);
  stale.render().get("row-hover-DEMO-1038").mouseDown.right({}, stale.cx);
  const staleClick = stale.render().get("ctx-copy-branch").events.on_click;
  stale.view.openOptions(stale.cx); stale.view.closeOptions(stale.cx);
  staleClick({}, stale.cx);
  assert.deepEqual(stale.host.clipboard, [], "a retired menu cannot copy");
  assert.match(stale.view.note, /no longer available/);

  const gone = harness(); gone.view.demo = false; gone.view.pump = () => {};
  gone.view.issuesExpanded = true; gone.view.select("DEMO-1042", gone.cx, false, false);
  gone.render().get("row-hover-DEMO-1038").mouseDown.right({}, gone.cx);
  const goneClick = gone.render().get("ctx-copy-branch").events.on_click;
  gone.view.search(gone.cx); gone.view.input.edit("Cache catalog");
  gone.render();
  goneClick({}, gone.cx);
  assert.deepEqual(gone.host.clipboard, [], "a row that no longer matches the filter copies nothing");
});

test("JP-012: Copy branch name works in demo mode and across sources like Copy key", () => {
  const demo = harness(); assert.equal(demo.view.demo, true);
  demo.view.handleCommand("copy-branch", demo.cx);
  assert.equal(demo.host.clipboard.at(-1), "DEMO-1042-keep-filters-when-navigating-back");
  assert.equal(demo.view.rowContextMenuItems("DEMO-1038").find(item => item.id === "ctx-copy-branch").enabled, true);
  for (const source of ["mine", "search"]) {
    const h = harness(); h.view.demo = false; h.view.pump = () => {};
    h.view.switchWorkspace(source, h.cx);
    const items = h.view.rowContextMenuItems("DEMO-1038");
    assert.equal(items.find(item => item.id === "ctx-copy-branch").enabled, true, source);
    assert.deepEqual(items.map(item => item.id).slice(0, 3), ["ctx-copy-key", "ctx-copy-link", "ctx-copy-branch"], source);
  }
});

test("JP-012: B stays plain text in inputs and is ignored with modifiers", () => {
  const h = harness(); h.view.demo = false;
  h.view.search(h.cx);
  h.dispatch("b");
  assert.deepEqual(h.host.clipboard, [], "typing B in the filter never copies");
  h.view.typing = false; h.view.handle.focus();
  h.dispatch("b", { shift: true }); h.dispatch("b", { platform: true }); h.dispatch("b", { control: true }); h.dispatch("b", { alt: true });
  assert.deepEqual(h.host.clipboard, [], "modified B is not Copy branch name");
});

test("JP-004: Following/Paused readout stays quiet and frameless without pill chrome", () => {
  const h = harness({ width: 420, height: 640 });
  const nodes = h.render();
  const state = nodes.get("jira-follow-state");
  assert.ok(state, "Following/Paused readout renders at 420px width");
  assert.equal(state.properties.border_1, undefined, "Following/Paused readout has no pill border");
  assert.equal(state.properties.border_color, undefined, "Following/Paused readout has no border color");
  assert.equal(state.properties.bg, undefined, "Following/Paused readout has no surface fill");
});

test("JP-010: resting Stack list has no surface fill and resize strip has no top border", () => {
  const h = harness({ width: 380, height: 640 });
  h.view.issuesExpanded = true;
  const nodes = h.render();
  const list = nodes.get("jira-compact-results");
  assert.ok(list, "expanded Stack list renders");
  assert.equal(list.properties.bg, undefined, "resting Stack list stays frameless with no tinted fill");
  assert.equal(list.properties.border_1, undefined, "resting Stack list has no border");
  const resize = nodes.get("jira-list-resize");
  assert.ok(resize, "Stack resize strip renders");
  assert.equal(resize.properties.border_t, undefined, "resize strip adds no top border line");
});

test("JP-011: reader disclosures and header fields stay flush to the reader gutter", () => {
  const h = harness({ width: 380, height: 640 });
  const { issue } = linkedFixture(h, 1);
  addLinked(h);
  h.view.fieldLayout.fields.find(field => field.id === "assignee").section = "header";
  const [firstComment] = issue.comments;
  issue.comments = [firstComment, { ...firstComment, author: "Casey Example" }];
  h.view.commentsOpen = true;
  h.view.detailsOpen = true;
  const nodes = h.render();
  const linkedRowId = [...nodes.keys()].find(id => String(id).startsWith("linked-row-"));
  assert.ok(linkedRowId, "fixture's linked row renders");
  for (const id of ["comment-0", "comment-1", "jira-details-fields", "jira-header-fields", linkedRowId]) {
    const row = nodes.get(id);
    assert.ok(row, `${id} renders`);
    for (const property of ["p", "px", "border_1"]) {
      assert.equal(row.properties[property], undefined, `${id} stays flush without ${property}`);
    }
  }
  assert.deepEqual(nodes.get("comment-0").properties.border_b, [1]);
  assert.equal(nodes.get("comment-1").properties.border_b, undefined);
  const badge = descendants(nodes.get("comment-1")).find(node => node.properties.size?.[0] === 20);
  assert.ok(badge, "comment renders a 20px author badge");
  assert.deepEqual(childText(badge), ["C"]);
});

test("JP-010, JP-011 and JP-024: reader prose leads, reference rows and state notes recede", () => {
  const h = harness({ width: 380, height: 640 });
  const unit = h.host.settings.ui_font_size, prose = unit + 1,
    reference = Math.max(11, unit - 1), meta = Math.max(11, unit - 2);
  const { issue } = linkedFixture(h, 2);
  addLinked(h);
  Object.assign(h.view, { detailsOpen: true, commentsOpen: true, linkedOpen: true });
  const nodes = h.render();
  const textView = suffix => h.host.textViews.filter(node => node.nativeId.endsWith(`-${suffix}`)).at(-1);
  const description = textView("description");
  assert.deepEqual(description.properties.text_size, [prose], "description stays the primary reading step");
  assert.deepEqual(description.properties.line_height, [1.6], "long prose gets a readable leading");
  const comment = h.host.textViews.find(node => node.nativeId.includes("-comment-"));
  assert.deepEqual(comment.properties.text_size, [prose], "comment bodies read at prose size");
  assert.deepEqual(comment.properties.line_height, [1.6]);
  const author = descendants(nodes.get("comment-0")).find(node => childText(node).join("") === issue.comments[0].author);
  assert.deepEqual(author.properties.text_size, [reference], "the comment author is a reference label");
  assert.deepEqual(author.properties.font_semibold, []);
  const attachment = textView("attachment");
  assert.deepEqual(attachment.properties.text_size, [reference], "attachment names step below prose");
  assert.deepEqual(attachment.properties.line_height, [1.5]);
  const detailLabel = descendants(nodes.get("reader-field-attachment")).find(node => childText(node).join("") === "Attachments");
  assert.deepEqual(detailLabel.properties.text_size, [meta], "Details labels use the meta step");
  const attachmentNote = descendants(nodes.get("reader-field-attachment")).find(node => childText(node).join("") === "Open in Jira to view files.");
  assert.deepEqual(attachmentNote.properties.text_size, [meta], "the attachment hint stays quiet");
  const linked = h.host.textViews.find(node => node.nativeId.includes("-linked-"));
  assert.deepEqual(linked.properties.text_size, [reference], "linked summaries stay dense reference rows");
  assert.deepEqual(linked.properties.line_height, [1.45]);
});

test("JP-011 and JP-024: reader loading, empty and failure notes stay at the meta step", () => {
  const h = harness({ width: 380, height: 640 });
  h.render();
  const unit = h.host.settings.ui_font_size, meta = Math.max(11, unit - 2), reference = Math.max(11, unit - 1);
  const issue = h.view.model.details.get("DEMO-1042");
  Object.assign(issue, { comments: [], commentsTotal: 0, commentsDeferred: true, commentsLoaded: false });
  h.view.commentsOpen = true;
  const note = (nodes, id, text) => descendants(nodes.get(id))
    .find(node => node.childNodes?.length === 1 && node.childNodes[0] === text);
  let nodes = h.render();
  assert.deepEqual(note(nodes, "reader-field-comments", "Loading comments…").properties.text_size, [meta]);
  Object.assign(issue, { commentsDeferred: false, commentsLoaded: true });
  nodes = h.render();
  assert.deepEqual(note(nodes, "reader-field-comments", "No comments.").properties.text_size, [meta]);
  issue.commentsError = "permission_denied";
  nodes = h.render();
  assert.equal(note(nodes, "reader-field-comments", "Jira denied access to comments.").properties.text_size[0], reference,
    "a comment failure reads as a secondary explanation, not body prose");
  issue.commentsError = ""; issue.commentsTotal = 1; issue.comments = [];
  nodes = h.render();
  assert.deepEqual(note(nodes, "reader-field-comments", "1 comment in Jira.").properties.text_size, [meta]);
  issue.metadata = [];
  h.view.detailsOpen = true;
  nodes = h.render();
  assert.deepEqual(note(nodes, "jira-details-fields", "No details to show.").properties.text_size, [meta]);
  issue.truncated = true;
  nodes = h.render();
  assert.deepEqual(note(nodes, `reader-${h.view.epoch}-${h.view.model.source}-${issue.key}`, "Shortened.").properties.text_size, [meta]);

  const linked = harness({ width: 380, height: 640 });
  const { issue: linkedIssue } = linkedFixture(linked, 0);
  addLinked(linked);
  Object.assign(linkedIssue.metadata.find(field => field.id === "issuelinks"),
    { value: "Unavailable", links: { state: "unavailable", records: [], malformed: true, truncated: true } });
  const linkedNodes = linked.render();
  for (const text of ["Unavailable", "Some links hidden.", "More links in Jira."]) {
    assert.deepEqual(note(linkedNodes, "reader-field-issuelinks", text).properties.text_size, [meta], text);
  }
});

test("JP-010: pointer clicks never flash section focus rings while keyboard navigation keeps them", () => {
  const h = harness(true); terminalFixture(h);
  panelFocus(h);
  const readerId = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  let frame = h.render();
  // Pointer click on the reader focuses it without painting a temporary accent ring or starting the 1.5s pulse.
  frame.get(readerId).events.on_click({}, h.cx);
  assert.equal(h.view.readerIsFocused(), true);
  assert.equal(h.view.focusPulseUntil, 0, "pointer click must not start the 1.5s pulse");
  assert.equal(h.view.readerRingVisible(), false, "pointer click does not flash the reader accent border");
  assert.equal(h.view.readerFocusVisible(), true, "the reader still shows keyboard hints");
  frame = h.render();
  assert.deepEqual(frame.get(readerId).properties.border_color, ["#00000000"]);
  // Keyboard navigation restores the section ring (:focus-visible).
  h.view.keyDown({ key: "Tab", keystroke: "tab" }, h.cx);
  assert.equal(h.view.pointerFocus, false);
  h.view.issuesExpanded = true;
  h.view.handle.focus();
  frame = h.render();
  assert.ok(frame.get("jira-list-focus-ring"), "keyboard focus paints the list accent ring");
  // Clicking a list row switches back to pointer modality and suppresses the blue ring.
  h.view.model.merge(["ABC-99"]);
  clickResult(h, "ABC-99");
  frame = h.render();
  assert.equal(frame.get("jira-list-focus-ring"), undefined, "pointer row selection suppresses the list focus ring");
  h.view.handleCommand("toggle-issues", h.cx);
  assert.equal(h.view.pointerFocus, false, "a host-bound command restores keyboard modality");
  frame = h.render();
  frame.get("jira-peek").mouseDown.left({}, h.cx);
  frame.get("more").events.on_click({}, h.cx);
  assert.equal(h.view.pointerFocus, true, "a native button keeps the press modality");
  assert.equal(h.view.focusPulseUntil, 0);
});

test("JP-045: bare layout uses a 32px borderless header, aligned menu and quiet footer", () => {
  const h = harness(true);
  h.host.props = { demo: true, bare: true };
  let blurred = 0;
  h.view.input.blur = () => { blurred += 1; };
  h.view.discoveryInput.blur = () => { blurred += 1; };
  h.view.formInputFocus = { blur: () => { blurred += 1; } };
  const frame = h.render();
  const root = frame.get("jira-peek");
  const header = frame.get("jira-peek-title");
  const footer = frame.get("jira-control-hint");
  assert.equal(root.properties.bg, undefined, "bare surface lets the host layout surface show through");
  assert.deepEqual(header.properties.h, [32], "bare header uses the 32px 0.1.19+ convention");
  assert.deepEqual(header.properties.px, [14], "bare header uses the stock sheet gutter");
  const title = frame.get("jira-panel-title");
  assert.deepEqual(title.properties.text_size, [12.5], "bare title uses the stock sheet size");
  assert.deepEqual(title.properties.font_medium, [], "bare title keeps the stock sheet weight");
  assert.equal(title.properties.font_semibold, undefined);
  assert.equal(header.properties.bg, undefined, "bare header omits chrome fill");
  assert.equal(header.properties.border_b, undefined, "bare header omits the bottom hairline");
  assert.equal(footer.properties.bg, undefined, "bare footer omits chrome fill");
  assert.equal(footer.properties.border_t, undefined, "bare footer omits the top hairline");
  assert.deepEqual(footer.properties.px, [14], "bare footer shares the stock sheet gutter");
  h.view.openHeaderMenu(h.cx);
  assert.deepEqual(h.render().get("jira-header-menu-backdrop").properties.top, header.properties.h);
  root.events.on_mouse_down_out({}, h.cx);
  assert.equal(blurred, 3, "outside press blurs the filter, discovery and active form inputs");
  assert.equal(h.view.focusPulseUntil, 0);
});

test("JP-045: bare sheet aligns list and reader to its gutter and keeps keyboard focus hints", () => {
  const h = harness(true);
  h.host.props = { demo: true, bare: true };
  h.host.theme.selected = "#43464a";
  Object.assign(h.view, { width: 360, height: 800 });
  h.view.search(h.cx);
  h.view.handle.focus();
  const nodes = h.render();
  assert.equal(nodes.get("jira-peek-title").properties.px[0], 14, "bare header gutter");
  assert.equal(nodes.get("jira-control-hint").properties.px[0], 14, "bare footer gutter");
  assert.equal(nodes.get("jira-selected-result").properties.px[0], 14, "bare row text sits on the gutter");
  assert.equal(nodes.get("jira-reader-title").properties.px[0], 14, "bare reader title sits on the gutter");
  assert.deepEqual(nodes.get("jira-selected-result").properties.bg, ["#43464a"],
    "the selected row uses the host selected fill");
  assert.equal(nodes.get("jira-list-focus-ring"), undefined, "a sheet panel paints no list ring that could blink");
  assert.equal(h.view.regionChromeVisible(), true, "keyboard hints stay available without the ring");
  assert.deepEqual(nodes.get("more").properties.size, [32], "more keeps its 32px target");
  const caption = childText(nodes.get("jira-focus-caption")).join(" ");
  assert.match(caption, /^↑↓ (Select|Preview) · ↵ Read$/);
  h.view.width = 300;
  assert.equal(h.render().get("jira-peek-title").properties.px[0], 14,
    "a narrow bare block keeps the stock sheet gutter instead of the dock's 12px inset");

  h.view.issuesExpanded = false;
  h.view.readerHandle.focus();
  const readerId = `reader-${h.view.epoch}-${h.view.model.source}-${h.view.model.current.selected}`;
  for (const pulse of [h.view.now() + 1500, 0]) {
    h.view.focusPulseUntil = pulse;
    assert.deepEqual(h.render().get(readerId).properties.border_color, ["#00000000"], "the reader edge never blinks");
  }

  // A standard block keeps its semibold title, wider gutter and arrow cue.
  const standard = harness(true);
  Object.assign(standard.view, { width: 360, height: 800 });
  standard.view.search(standard.cx);
  standard.view.handle.focus();
  const frame = standard.render();
  assert.equal(frame.get("jira-peek-title").properties.px[0], 16, "standard header gutter");
  assert.deepEqual(frame.get("jira-panel-title").properties.font_semibold, []);
  assert.equal(frame.get("jira-panel-title").properties.font_medium, undefined);
  assert.match(childText(frame.get("jira-focus-caption")).join(" "), /↑↓ (Select|Preview) · ↵ Read/);
});

test("JP-010: hiding or leaving the panel releases the active Setup input", () => {
  for (const exit of ["hide", "leave", "external"]) {
    const h = harness(true); terminalFixture(h);
    h.view.rememberOrigin();
    panelFocus(h);
    h.host.layout = { id: "root", type: "row", children: [
      { id: "terminal", content: { tab: "active" } },
      { id: "peek", content: { mod: "jira-peek" } },
    ] };
    const input = h.view.newSetupInput("fictional");
    input.focus();
    h.view.pointerPress(h.cx);
    assert.equal(h.view.formInputFocus, input);
    if (exit === "external") {
      terminalFixture(h);
      assert.equal(h.view.regionChromeVisible(), false);
      h.view.rowWakeTimer.fire();
    } else h.view.handleCommand(exit, h.cx);
    assert.equal(input.is_focused(), false, exit);
    assert.equal(h.view.formInputFocus, null, exit);
    assert.equal(h.view.pointerFocus, false, exit);
    assert.equal(h.view.focusPulseUntil, 0, exit);
  }
});

test("reader identity menu validates the original selection and restores reader focus", () => {
  const h = harness(); h.view.demo = false; h.view.pump = () => {};
  h.view.issuesExpanded = false;
  const open = () => h.render().get("jira-reader-title").mouseDown.right({ position: { x: 48, y: 70 } }, h.cx);
  open();
  assert.ok(h.render().has("ctx-copy-branch"));
  h.view.closeRowContextMenu(h.cx);
  assert.equal(h.view.readerHandle.is_focused(), true);
  assert.equal(h.dispatch("f10", { shift: true }), true);
  assert.equal(h.view.rowContextMenu.reader, true);
  const stale = h.render().get("ctx-copy-key").events.on_click;
  h.view.model.current.selected = "DEMO-1038";
  stale({}, h.cx);
  assert.ok(h.view.note.includes("no longer available"));
});

test("filtered counts, native selection and paused refresh remain visible in context", () => {
  const h = harness(); h.host.theme.selected = "#43464a";
  h.view.search(h.cx); h.view.model.filter("1042");
  assert.equal(h.view.issueCount(), "1/4");
  assert.deepEqual(h.render().get("jira-selected-result").properties.bg, ["#43464a"]);
  h.view.issuesExpanded = false;
  h.view.idlePaused = true; h.view.autoRefreshPreference = true;
  const nodes = h.render();
  assert.ok(childText(nodes.get("reader-focus")).includes("1/4"));
  assert.ok(nodes.has("jira-auto-paused"));
  assert.ok(childText(nodes.get("jira-freshness")).join("").includes("UTC"));
});

test("Split budgets the Follow readout against filtered counts and actual rail width", () => {
  const h = harness();
  Object.assign(h.view, { height: 800, issuesExpanded: true });
  for (const [width, query, visible] of [[850, "", false], [900, "  ", true], [1000, "1042", false], [1100, "1042", true]]) {
    h.view.width = width;
    h.view.model.filter(query);
    const nodes = h.render();
    assert.equal(nodes.has("jira-follow-state"), visible, String(width));
  }
});

test("Shift+F10 follows Split focus and rejects a selection outside the filter", () => {
  const h = harness();
  Object.assign(h.view, { demo: false, width: 1100, height: 800, issuesExpanded: true });
  h.view.handle.focus();
  h.dispatch("f10", { shift: true });
  assert.ok(h.view.rowContextMenu.y >= h.view.headerHeight + h.view.filterHeight + h.view.controlRowHeight);
  h.dispatch("escape");
  assert.ok(h.view.handle.is_focused());
  h.view.readerHandle.focus();
  h.dispatch("f10", { shift: true });
  assert.ok(h.view.rowContextMenu.x > h.view.railWidth);
  h.dispatch("escape");
  assert.ok(h.view.readerHandle.is_focused());
  h.view.model.filter("1038");
  assert.equal(h.view.issueActionKey(), null);
  h.dispatch("f10", { shift: true });
  assert.equal(h.view.rowContextMenu, null);
  assert.equal(h.render().get("jira-reader-title")?.mouseDown?.right, undefined);
});

test("link previews offer issue actions without terminal pinning", () => {
  const h = harness();
  Object.assign(h.view, { demo: false, linkPreview: { key: "DEMO-1042" }, issuesExpanded: false });
  h.render().get("jira-reader-title").mouseDown.right({}, h.cx);
  const nodes = h.render();
  for (const id of ["ctx-copy-key", "ctx-open", "ctx-refresh"]) assert.equal(nodes.get(id).properties.disabled[0], false);
  assert.equal(nodes.get("ctx-pin").properties.disabled[0], true);
});

test("JP-047: a routine cue takes a generic hint slot but never a focused label or a pinned slot", () => {
  // Terminal list focus: the navigation caption yields to the short-lived cue.
  const list = harness(); list.view.search(list.cx);
  list.view.handle.focus();
  let nodes = list.render();
  assert.ok(childText(nodes.get("jira-focus-caption")).join(" ").includes("Read"),
    "the focused list starts on its own navigation caption");
  list.view.copyBranch(list.cx);
  nodes = list.render();
  const cue = nodes.get("jira-peek-cue");
  assert.ok(cue, "a list-focused copy still confirms in the footer");
  assert.equal(cue.properties.role[0], "status");
  assert.equal(cue.properties.accessibility_label[0], "Branch name copied");
  assert.ok(childText(cue).includes("Copied"), "the visible cue stays short");
  assert.equal(nodes.has("jira-focus-caption"), false, "the generic caption yields to the cue");
  assert.equal(descendants(nodes.get("jira-control-hint")).some(node => node.nativeId === "jira-focus-caption"), false,
    "no caption shares the cue's slot");
  assert.equal(nodes.get("jira-reader-hint"), undefined, "no second hint shares the slot");
  assert.equal(nodes.get("jira-control-hint").properties.h[0], list.view.chromeHeight,
    "the cue never changes the footer height");
  assert.ok(nodes.has("shortcuts"), "? Keys keeps its place");
  assert.equal(descendants(nodes.get("jira-control-hint")).includes(cue), true, "the cue lives inside the footer band");
  assert.equal(nodes.has("jira-peek-toast"), false, "routine success never floats");
  // The caption and the shortcut reminder return with the cue's timer.
  list.host.timers.filter(timer => timer.ms === 2200).at(-1).fire();
  nodes = list.render();
  assert.equal(nodes.has("jira-peek-cue"), false, "the cue expires on its own");
  assert.ok(childText(nodes.get("jira-focus-caption")).join(" ").includes("Read"), "the caption returns");
  // The Markdown shortcut takes the same generic slot while the list owns focus.
  list.view.handleCommand("copy-issue", list.cx);
  nodes = list.render();
  assert.equal(nodes.get("jira-peek-cue").properties.accessibility_label[0], "Issue copied as Markdown");
  assert.equal(nodes.has("jira-focus-caption"), false);

  // Pointer-only reader: the / Find reminder no longer hides the cue.
  const pointer = harness(); pointer.view.search(pointer.cx);
  pointer.view.select(pointer.view.issueActionKey(), pointer.cx, true);
  pointer.view.pointerPress(pointer.cx); pointer.view.rootFocus.focus();
  assert.equal(pointer.view.readerFocusVisible(), false, "the reader stays pointer-only");
  const footerText = frame => childText(frame.get("jira-control-hint")).join("\n");
  let frame = pointer.render();
  assert.ok(footerText(frame).includes("Find an issue"), "the inert reader shows the / Find reminder first");
  pointer.view.copyIssueMarkdown(pointer.cx);
  frame = pointer.render();
  assert.equal(frame.get("jira-peek-cue").properties.accessibility_label[0], "Issue copied as Markdown");
  assert.equal(frame.get("jira-peek-cue").properties.role[0], "status");
  assert.equal(footerText(frame).includes("Find an issue"), false, "the cue replaces the reminder instead of overlapping it");
  assert.ok(footerText(frame).includes("Copied"));
  assert.equal(frame.get("jira-control-hint").properties.h[0], pointer.view.chromeHeight);
  assert.equal(frame.has("jira-peek-toast"), false);

  // The pin return and the collection footer keep their slots.
  const pin = harness(); pin.view.search(pin.cx);
  pin.view.toggleIssuePin(pin.cx); pin.view.handle.focus();
  pin.view.copyBranch(pin.cx);
  const pinned = pin.render();
  assert.ok(pinned.has("pinned-return"), "the pin return stays mounted");
  assert.equal(childText(pinned.get("jira-control-hint")).join("\n").includes("Copied"), false,
    "the cue never replaces the pin return");
  assert.equal(descendants(pinned.get("jira-control-hint")).some(node => node.nativeId === "jira-peek-cue"), false);
});

test("JP-047: a row-menu copy confirms its own row and never borrows another selected issue", () => {
  const h = harness(); h.view.search(h.cx);
  const other = "DEMO-1038", selected = h.view.model.current.selected;
  assert.notEqual(other, selected);
  h.view.select(selected, h.cx, false, false);
  h.view.handle.focus();
  const openCopy = (key, item) => {
    const nodes = h.render();
    (nodes.get(`row-hover-${key}`) || nodes.get("jira-selected-result")).mouseDown.right({ position: { x: 40, y: 120 } }, h.cx);
    h.render();
    click(h, item);
    return h.render();
  };
  const cueText = nodes => childText(nodes.get("jira-peek-cue")).join("");
  // Another row: the copy belongs to that row, not to the selected issue.
  let nodes = openCopy(other, "ctx-copy-branch");
  assert.equal(h.view.copyScope, other, "the row copy keeps its own scope");
  assert.equal(h.view.model.current.selected, selected, "the row menu never changes selection");
  assert.equal(h.host.clipboard.length, 1, "the row menu copies once");
  let cue = nodes.get("jira-peek-cue");
  assert.ok(cue, "an unselected row confirms its own copy");
  assert.equal(cue.properties.role[0], "status");
  assert.equal(cue.properties.accessibility_label[0], `Branch name copied for ${other}`,
    "the accessible label names the copied key and the full action");
  assert.ok(cueText(nodes).includes(`${other} · Branch copied`), "the visible cue names the copied row");
  assert.equal(cueText(nodes).includes(selected), false, "the cue never names the selected issue");
  assert.equal(nodes.has("jira-peek-toast"), false, "no floating confirmation");
  // Copy as Markdown from the same unselected row replaces the cue with its
  // own keyed confirmation.
  nodes = openCopy(other, "ctx-copy-issue");
  cue = nodes.get("jira-peek-cue");
  assert.equal(cue.properties.accessibility_label[0], `Issue copied as Markdown for ${other}`);
  assert.ok(cueText(nodes).includes(`${other} · Markdown copied`));
  assert.equal(h.view.model.current.selected, selected, "Markdown also leaves selection alone");
  // A selection change retires the row cue and it does not come back when the
  // old selection or the copied row returns.
  h.view.select("DEMO-1026", h.cx, false, false);
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false, "a move retires the row cue");
  h.view.select(selected, h.cx, false, false);
  assert.equal(h.render().has("jira-peek-cue"), false, "the old selection does not revive it");
  // The same row under its own selection keeps the selected copy path.
  h.view.select(other, h.cx, false, false);
  h.view.handle.focus();
  nodes = openCopy(other, "ctx-copy-branch");
  cue = nodes.get("jira-peek-cue");
  assert.ok(cue, "the selected row confirms its own copy");
  assert.equal(cue.properties.accessibility_label[0], "Branch name copied");
  assert.equal(cueText(nodes).includes(`${other} ·`), false, "a selected copy keeps the short generic cue");
  assert.equal(nodes.has("jira-focus-caption"), false, "the generic caption yields to the cue");
  // Copy as Markdown from the same row menu keeps the same local rule.
  nodes = openCopy(other, "ctx-copy-issue");
  assert.equal(nodes.get("jira-peek-cue").properties.accessibility_label[0], "Issue copied as Markdown");
  // Filtering the copied row out retires its cue, and clearing the filter does
  // not bring a stale confirmation back.
  h.view.select(selected, h.cx, false, false);
  h.view.handle.focus();
  nodes = openCopy(other, "ctx-copy-branch");
  assert.ok(nodes.get("jira-peek-cue"));
  h.view.model.filter(selected); h.view.retireCopyCueRow();
  nodes = h.render();
  assert.equal(nodes.has("jira-peek-cue"), false, "a retired row takes its cue with it");
  h.view.model.filter(""); h.render();
  assert.equal(h.render().has("jira-peek-cue"), false, "the row's return does not revive the cue");
  // A connection change retires it too.
  nodes = openCopy(other, "ctx-copy-branch");
  assert.ok(nodes.get("jira-peek-cue"));
  h.view.epoch++;
  assert.equal(h.render().has("jira-peek-cue"), false, "a new connection retires the row cue");
  // The timer expires a keyed cue exactly like a selected one.
  nodes = openCopy(other, "ctx-copy-branch");
  assert.ok(nodes.get("jira-peek-cue"));
  h.host.timers.filter(timer => timer.ms === 2200).at(-1).fire();
  assert.equal(h.render().has("jira-peek-cue"), false, "the keyed cue expires");
  // A clipboard failure is still an error, never a quiet keyed cue.
  h.cx.write_to_clipboard = () => { throw new Error("Fictional clipboard failure"); };
  nodes = openCopy(other, "ctx-copy-branch");
  assert.equal(nodes.has("jira-peek-cue"), false, "a failure never becomes a quiet cue");
  assert.equal(nodes.get("jira-peek-toast").properties.role[0], "alert");
  assert.equal(h.view.model.current.selected, selected, "no copy path changes selection");
});

function resizeHarness(windowMouseApi = true) {
  const h = harness(false, false, { windowMouseApi });
  h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`));
  h.view.height = 400; h.host.settings.zoom = 1.5; h.view.search(h.cx);
  const root = () => h.render().get("jira-peek");
  const zoomed = height => 200 + 1.5 * (height - h.view.listResize.start);
  return { h, root,
    rows: count => count * h.view.issueRowHeight + 2,
    press: () => h.render().get("jira-list-resize").events.on_mouse_down({position:{x:200,y:200}}, h.cx),
    at: (height, pressed_button = "left") => ({ position: {x:-500, y:zoomed(height)}, pressed_button }),
  };
}

function assertNoWindowHandlers(node) {
  assert.equal(node.events.on_window_mouse_move, undefined);
  assert.equal(node.events.on_window_mouse_up, undefined);
}

test("JP-010: a window-tracked list resize continues past the panel edge and ends on a window release", () => {
  const { h, root, rows, press, at } = resizeHarness();
  assertNoWindowHandlers(root());
  press();
  let node = root();
  assert.equal(node.windowUpButton, "left");
  assert.equal(node.events.on_hover, undefined, "leaving the panel does not finish the drag");
  assert.equal(node.events.on_mouse_up, undefined);
  node.events.on_window_mouse_move(at(9000), h.cx);
  assert.equal(h.render().get("jira-compact-results").properties.h[0], rows(4));
  root().events.on_window_mouse_move(at(-9000), h.cx);
  assert.equal(h.render().get("jira-compact-results").properties.h[0], rows(1));
  root().events.on_window_mouse_move(at(rows(3) + 2.25), h.cx);
  assert.equal(h.view.listResize.height, rows(3) + 2.25, "movement is divided by the zoom");

  // The panel's own move handler only measures the origin on this path.
  root().events.on_mouse_move({ position: {x:300,y:900}, local_position: {x:10,y:20} }, h.cx);
  assert.equal(h.view.listResize.height, rows(3) + 2.25);
  assert.deepEqual([h.view.panelOrigin.x, h.view.panelOrigin.y], [290, 880]);

  node = root();
  node.events.on_window_mouse_up({}, h.cx);
  assert.equal(h.view.listResize, null);
  assert.equal(h.view.listHeightPx, rows(3) + 2.25);
  node.events.on_window_mouse_move({ position: {x:0,y:9000}, pressed_button: "left" }, h.cx);
  assert.equal(h.view.listHeightPx, rows(3) + 2.25);
  assertNoWindowHandlers(root());

  // A wobble below the drag threshold keeps the choice.
  press();
  root().events.on_window_mouse_move({ position: {x:200,y:200 + 1.5 * 5}, pressed_button: "left" }, h.cx);
  root().events.on_window_mouse_up({}, h.cx);
  assert.equal(h.view.listHeightPx, rows(3) + 2.25);
});

test("JP-010: a release outside the window keeps the last dragged height on the next move", () => {
  for (const released of [undefined, "right"]) {
    const { h, root, rows, press, at } = resizeHarness();
    press();
    root().events.on_window_mouse_move(at(rows(3)), h.cx);
    const reentry = { ...at(rows(1)), pressed_button: released, local_position: {x:1,y:1} };
    const node = root();
    // The host delivers the same re-entry move to both listeners.
    node.events.on_mouse_move(reentry, h.cx);
    node.events.on_window_mouse_move(reentry, h.cx);
    assert.equal(h.view.listResize, null, `${released} ends the drag`);
    assert.equal(h.view.listHeightPx, rows(3));
    node.events.on_window_mouse_move({ position: {x:200,y:9000}, pressed_button: "left" }, h.cx);
    root().events.on_mouse_move({ position: {x:200,y:9000}, local_position: {x:1,y:1} }, h.cx);
    assert.equal(h.view.listHeightPx, rows(3));
    assertNoWindowHandlers(root());
  }
});

test("JP-010: hosts without both window mouse events keep the panel-bound resize", () => {
  for (const api of [false, "move", "up"]) {
    const { h, root, rows, press } = resizeHarness(api);
    press();
    assertNoWindowHandlers(root());
    root().events.on_mouse_move({ position: {x:200,y:9000} }, h.cx);
    assert.equal(h.view.listResize.height, rows(4), `${api}: the root move drags`);
    root().events.on_hover(false, h.cx);
    assert.equal(h.view.listResize, null, `${api}: leaving the panel finishes`);
    assert.equal(h.view.listHeightPx, rows(4));
    press();
    root().events.on_mouse_up({}, h.cx);
    assert.equal(h.view.listResize, null, `${api}: a release inside finishes`);
  }
});

function secondaryHarness(options = { secondaryClickApi: true }) {
  const h = harness(false, false, options);
  h.view.demo = false; h.view.pump = () => {}; h.view.model.pinned = true;
  h.view.model.merge(Array.from({length: 12}, (_, i) => `DEMO-${3000+i}`));
  h.view.search(h.cx); h.view.input.edit("DEMO-30");
  const press = (handler, key, position = {x:40,y:120}) => {
    let stopped = false;
    handler(key, { position }, { ...h.cx, stop_propagation() { stopped = true; } });
    return stopped;
  };
  return { h, press };
}

test("JP-012: a right press on a virtual row opens the menu for the row the host names", () => {
  const { h, press } = secondaryHarness();
  const pinned = h.view.model.rows()[3];
  h.view.select(pinned, h.cx, false, false); h.view.toggleIssuePin(h.cx);
  h.view.model.current.follow = true;
  h.view.model.current.unseen.add("DEMO-3009");
  h.host.virtualStart = 5; h.host.virtualCount = 3;
  const nodes = h.render(), list = nodes.get("jira-issue-options");
  assert.equal(h.view.model.rows()[0], pinned);
  const expected = h.view.model.rows()[7];
  const { selected, query, follow } = h.view.model.current, unseen = [...h.view.model.current.unseen];
  assert.equal(nodes.get("jira-issue-scroll-viewport").mouseDown.right, undefined, "no scroll-offset fallback");
  assert.equal(press(list.events.on_item_secondary_click, list.itemKeys[6]), false, "the root still has to place the menu");
  assert.equal(h.view.rowContextMenu.key, expected);
  assert.deepEqual([h.view.model.current.selected, h.view.model.current.query, h.view.model.current.follow,
    [...h.view.model.current.unseen]], [selected, query, follow, unseen]);
  assert.ok(childText(h.render().get("jira-row-context-menu")).includes(expected));
});

test("JP-012: a stale or unknown virtual row press does nothing and keeps propagating", () => {
  const stale = (name, change) => {
    const { h, press } = secondaryHarness();
    h.view.model.browse();
    const list = h.render().get("jira-issue-options");
    const handler = list.events.on_item_secondary_click, id = list.itemKeys[1];
    const changed = change(h) || id;
    const sentinel = h.view.rowContextMenu = { sentinel: name };
    h.view.headerMenuOpen = true;
    assert.equal(press(handler, changed), false, `${name} does not stop propagation`);
    assert.equal(h.view.rowContextMenu, sentinel, name);
    assert.equal(h.view.headerMenuOpen, true, name);
  };
  stale("unknown id", () => "following/unknown");
  stale("expired slot", h => {
    const slot = h.view.model.resultSlots()[1];
    slot.key = null;
  });
  stale("selection", h => { h.view.select(h.view.model.rows()[5], h.cx, false, false); });
  stale("source", h => { h.view.model.useSource("fictional-other"); h.view.model.follow(); });
  stale("auxiliary screen", h => { h.view.openOptions(h.cx); });
});

test("JP-012: without the row press API the viewport finds the row from the scroll offset", () => {
  const { h } = secondaryHarness({});
  h.host.settings.zoom = 1.5;
  const rowHeight = h.view.issueRowHeight;
  h.view.listScroll = { offset: () => ({ y: rowHeight * 3 }), scroll_to_item() {} };
  const nodes = h.render();
  assert.equal(nodes.get("jira-issue-options").events.on_item_secondary_click, undefined);
  const selected = h.view.model.current.selected;
  nodes.get("jira-issue-scroll-viewport").mouseDown.right(
    { position: {x:40,y:100 + 1.5 * rowHeight * 1.5}, bounds: {x:0,y:100} }, h.cx);
  assert.equal(h.view.rowContextMenu.key, h.view.model.rows()[4]);
  assert.equal(h.view.model.current.selected, selected);
});

test("JP-012: an outside press closes a menu opened from a virtual row", () => {
  const { h, press } = secondaryHarness({ secondaryClickApi: true, windowMouseApi: true });
  const list = h.render().get("jira-issue-options");
  press(list.events.on_item_secondary_click, list.itemKeys[1]);
  assert.ok(h.view.rowContextMenu);
  const root = h.render().get("jira-peek");
  assertNoWindowHandlers(root);
  root.events.on_mouse_down_out({}, h.cx);
  assert.equal(h.view.rowContextMenu, null);
});

test("JP-012: the row menu opens at the pointer in a docked, zoomed panel", () => {
  for (const zoom of [1, 1.5]) {
    const { h, press } = secondaryHarness();
    h.host.settings.zoom = zoom; h.view.width = 420; h.view.height = 700;
    const nodes = h.render(), list = nodes.get("jira-issue-options"), root = nodes.get("jira-peek");
    // An origin measured before the pane moved must not decide the position.
    h.view.trackPanelOrigin({ position: {x:50,y:50}, local_position: {x:0,y:0} });
    const local = { x: 60 * zoom, y: 250 * zoom }, position = { x: 900 + local.x, y: 46 + local.y };
    press(list.events.on_item_secondary_click, list.itemKeys[1], position);
    h.cx.stopped = false;
    root.mouseDown.right({ position, local_position: local }, h.cx);
    assert.equal(h.cx.stopped, true, "the root consumes the press");
    assert.deepEqual([h.view.rowContextMenu.x, h.view.rowContextMenu.y], [60, 250]);
    const place = h.render().get("jira-row-context-position");
    assert.deepEqual([place.properties.left, place.properties.top], [[60], [250]]);
    // A later press that opened nothing leaves the root handler idle.
    h.cx.stopped = false;
    root.mouseDown.right({ position, local_position: local }, h.cx);
    assert.equal(h.cx.stopped, false);
  }
});

test("JP-012: each right press moves the row menu without a dismissing press between", () => {
  const { h, press } = secondaryHarness();
  h.view.model.browse();
  const { selected, query, follow } = h.view.model.current;
  let nodes = h.render();
  const rightPress = (index, y) => {
    const list = nodes.get("jira-issue-options"), local = { x: 40, y }, position = { x: 940, y: y + 46 };
    const backdrop = nodes.has("jira-row-context-menu") && nodes.get("jira-row-context-backdrop");
    h.cx.stopped = false;
    if (backdrop) backdrop.mouseDown.right({ position }, h.cx);
    assert.equal(h.cx.stopped, false, "the backdrop lets the press reach the row");
    press(list.events.on_item_secondary_click, list.itemKeys[index], position);
    nodes.get("jira-peek").mouseDown.right({ position, local_position: local }, h.cx);
    nodes = h.render();
    assert.equal(h.view.rowContextMenu.key, h.view.model.rows()[index]);
    assert.equal(h.view.rowContextMenu.y, y);
    assert.ok(nodes.has("jira-row-context-menu"));
  };
  rightPress(1, 200); rightPress(2, 230); rightPress(2, 240); rightPress(0, 180);
  const current = h.view.model.current;
  assert.deepEqual([current.selected, current.query, current.follow], [selected, query, follow]);
  // Outside every row the press only dismisses.
  nodes.get("jira-row-context-backdrop").mouseDown.right({}, h.cx);
  nodes.get("jira-peek").mouseDown.right({ position: {x:940,y:600}, local_position: {x:40,y:554} }, h.cx);
  assert.equal(h.view.rowContextMenu, null);
});

test("JP-012: an inner row handler and its list open one menu for one press", () => {
  const { h, press } = secondaryHarness();
  const list = h.render().get("jira-issue-options"), context = h.view.issueContext(), inner = h.view.model.rows()[1];
  h.view.openPressedRowMenu(inner, context, { position: {x:40,y:200} }, h.cx);
  const menu = h.view.rowContextMenu;
  press(list.events.on_item_secondary_click, list.itemKeys[2]);
  assert.equal(h.view.rowContextMenu, menu);
});

test("JP-012: a refused rapid press leaves the open row menu where it is", () => {
  const { h } = secondaryHarness();
  h.render();
  const [first, second] = h.view.model.rows(), context = h.view.issueContext();
  h.view.openPressedRowMenu(first, context, { position: {x:40,y:200} }, h.cx);
  const root = h.render().get("jira-peek"), local_position = {x:40,y:300};
  root.mouseDown.right({ position: {x:40,y:200}, local_position: {x:40,y:200} }, h.cx);
  const menu = h.view.rowContextMenu;
  h.view.openPressedRowMenu(second, { ...context, epoch: -1 }, { position: local_position }, h.cx);
  h.cx.stopped = false;
  root.mouseDown.right({ position: local_position, local_position }, h.cx);
  assert.equal(h.view.rowContextMenu, menu);
  assert.deepEqual([menu.key, menu.x, menu.y, h.cx.stopped], [first, 40, 200, false]);
});

test("JP-012: a low press keeps the whole row menu inside the panel", () => {
  for (const [font, painted] of [[13, 277], [20, 344]]) {
    const { h, press } = secondaryHarness();
    h.host.settings.ui_font_size = font; h.view.width = 562; h.view.height = 660;
    const list = h.render().get("jira-issue-options");
    press(list.events.on_item_secondary_click, list.itemKeys[1], { x: 40, y: 640 });
    const { y } = h.view.rowContextMenu;
    assert.ok(y + painted <= 660 - 8 + 1, `font ${font}: ${y}`);
    assert.ok(y + painted >= 660 - 8 - 4, `font ${font}: no larger lift than needed`);
  }
});

test("JP-012: a right press moves on from the header and selection menus and stops on their cards", () => {
  const { h, press } = secondaryHarness();
  h.view.model.browse();
  const local = {x:40,y:220};
  const through = backdrop => {
    const nodes = h.render(), list = nodes.get("jira-issue-options");
    h.cx.stopped = false;
    nodes.get(backdrop).mouseDown.right({ position: local }, h.cx);
    assert.equal(h.cx.stopped, false, `${backdrop} lets the press reach the row`);
    assert.equal(h.view.menuOpen(), false, `${backdrop} dismisses`);
    press(list.events.on_item_secondary_click, list.itemKeys[2], local);
    nodes.get("jira-peek").mouseDown.right({ position: local, local_position: local }, h.cx);
    assert.equal(h.view.rowContextMenu.key, h.view.model.rows()[2]);
    h.view.closeRowContextMenu(h.cx, false);
  };
  const cardStops = card => {
    h.cx.stopped = false;
    h.render().get(card).mouseDown.right({ position: local }, h.cx);
    assert.equal(h.cx.stopped, true, `${card} never opens the row behind it`);
    assert.equal(h.view.menuOpen(), true);
  };
  h.view.openHeaderMenu(h.cx); cardStops("jira-header-menu"); through("jira-header-menu-backdrop");
  h.view.select(h.view.model.rows()[0], h.cx, false, false);
  h.view.readerSelectionMenu = { key: h.view.model.rows()[0], text: "fictional", x: 40, y: 40 };
  h.view.selectionMenuCurrent = () => true;
  cardStops("jira-selection-menu"); through("jira-selection-menu-backdrop");
});

test("JP-010: hiding the panel ends a held list resize", () => {
  const { h, root, rows, press, at } = resizeHarness();
  press();
  root().events.on_window_mouse_move(at(rows(3)), h.cx);
  h.view.panelTarget = () => "block";
  h.view.hide(h.cx);
  assert.equal(h.view.listResize, null);
  assert.equal(h.view.listHeightPx, rows(3));
  assertNoWindowHandlers(root());
});
