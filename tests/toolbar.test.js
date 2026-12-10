import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = process.platform === "darwin" ? "macos" : process.platform;
const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
const bridgeBin = join(root, ".release-runtime", `jira-peek-bridge-${target}-${arch}`);
assert.ok(existsSync(bridgeBin), "Run scripts/package-runtime.py before the toolbar tests");

const generated = (() => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "jira-peek-toolbar-"));
  try {
    mkdirSync(join(home, "mods/tabs"), { recursive: true });
    mkdirSync(join(home, "layouts"), { recursive: true });
    let source = readFileSync(join(root, "tests/fixtures/tabs.js"), "utf8");
    source = source.replace('      .when(enabled.includes("changes"),',
      '      .child(div().id("custom-before").on_click(() => run("custom.before", {})).child("Before"))\n      .when(enabled.includes("changes"),');
    source = source.replace('      .when(w?.buttons,',
      '      .child(div().id("custom-after").on_click(() => run("custom.after", {})).child("After"))\n      .when(w?.buttons,');
    writeFileSync(join(home, "mods/tabs/main.js"), source);
    writeFileSync(join(home, "layouts/main.json"), JSON.stringify({
      id: "root", type: "column", children: [
        { id: "tabs", type: "block", content: { mod: "tabs" } },
        { id: "work-body", type: "row", children: [
          { id: "terminal", type: "block", content: { tab: "active" } },
          { id: "peek-sidebar", type: "block", size: { px: 420 }, hidden: true, content: { mod: "jira-peek" } },
        ] },
      ],
    }));
    execFileSync(bridgeBin, ["manage", "install", "--source-root", root, "--app-home", home, "--attach", "main"], { cwd: root });
    return readFileSync(join(home, "mods/tabs-jira-peek/main.js"), "utf8");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
})();

function harness(panel) {
  const nodes = new Map(), calls = [];
  const element = id => {
    const state = { nodeId: id, children: [], events: {}, properties: {} };
    const node = new Proxy(state, { get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        if (key === "id") { state.nodeId = args[0]; nodes.set(args[0], node); }
        else if (key === "child") state.children.push(args[0]);
        else if (key === "when") { if (args[0]) args[1](node); }
        else if (key.startsWith("on_")) state.events[key] = args.at(-1);
        else state.properties[key] = args[0];
        return node;
      };
    }});
    if (id) nodes.set(id, node);
    return node;
  };
  const api = {
    View: class {}, div: () => element(), h_flex: () => element(), Toggle: { new: element },
    svg: asset => { const node = element(); node.properties.asset = asset; return node; },
    theme: () => ({}), window: () => ({}), settings: () => ({ ui_font_size: 13 }),
    shared: () => ["files", "changes"], layout: () => ({ id: "root", children: panel ? [panel] : [] }),
    run: (command, args) => {
      calls.push({ command, args });
      if (command === "layout.toggle" && args.id === panel?.id) panel.hidden = !panel.hidden;
    },
  };
  const code = generated.replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const Tabs = new Function(...Object.keys(api), code)(...Object.values(api));
  const view = new Tabs();
  return { calls, render() { nodes.clear(); return { tree: view.render(), nodes }; } };
}

test("generated toggle follows visibility, toggles the actual panel and stops toolbar dragging", () => {
  const panel = { id: "peek-sidebar", hidden: true, content: { mod: "jira-peek" } };
  const h = harness(panel);
  let button = h.render().nodes.get("panel-jira-peek");
  assert.equal(button.properties.pressed, false);
  assert.equal(button.properties.accessibility_label, "Jira Peek");
  let stopped = false;
  button.events.on_mouse_down({}, { stop_propagation() { stopped = true; } });
  assert.equal(stopped, true);
  button.events.on_change();
  assert.deepEqual(h.calls.at(-1), { command: "layout.toggle", args: { id: "peek-sidebar" } });
  assert.equal(panel.hidden, false);
  button = h.render().nodes.get("panel-jira-peek");
  assert.equal(button.properties.pressed, true);
  button.events.on_change();
  assert.equal(panel.hidden, true);
  assert.equal(h.render().nodes.get("panel-jira-peek").properties.pressed, false);
});

test("generated toggle matches the host panel button size, not the UI font size", () => {
  const { properties } = harness({ id: "peek-sidebar", hidden: false }).render().nodes.get("panel-jira-peek");
  assert.deepEqual([properties.h, properties.px, properties.rounded, properties.text_size], [26, 8, 6, 12]);
  assert.equal(generated.includes("ui_font_size"), false);
});

test("generated toggle shows the 14px Peek icon before the label like the host panel buttons", () => {
  const { children, properties } = harness({ id: "peek-sidebar", hidden: false }).render().nodes.get("panel-jira-peek");
  assert.equal(children.length, 1);
  const [icon, label] = children[0].children;
  assert.equal(icon.properties.asset, "mods/tabs-jira-peek/peek.svg");
  assert.equal(icon.properties.size, 14);
  assert.equal(label, "Jira Peek");
  assert.equal(children[0].properties.gap, 5);
  assert.equal("items_center" in children[0].properties, true);
  assert.equal(properties.accessibility_label, "Jira Peek");
  assert.equal(generated.match(/from "gpui-kit"/g).length, 1);
  assert.match(generated, /import \{ View, div, svg \} from "gpui-kit";/);
  // The icon ships beside the generated copy, never in the bundle's own file set.
  assert.equal(existsSync(new URL("../mods/jira-peek/icons/peek.svg", import.meta.url)), false);
  assert.equal(generated.includes("icons/peek.svg"), false);
});

test("Jira Peek follows Changes immediately and preserves custom controls and handlers", () => {
  const h = harness({ id: "peek-sidebar", hidden: false });
  const { tree, nodes } = h.render();
  assert.deepEqual(tree.children.map(node => node.nodeId), [
    "panel-files", "custom-before", "panel-changes", "panel-jira-peek", "custom-after",
  ]);
  nodes.get("custom-before").events.on_click();
  nodes.get("custom-after").events.on_click();
  assert.deepEqual(h.calls.map(call => call.command), ["custom.before", "custom.after"]);
});

test("generated toolbar omits the toggle when its panel is absent", () => {
  const h = harness(null);
  const { tree, nodes } = h.render();
  assert.equal(nodes.has("panel-jira-peek"), false);
  assert.deepEqual(tree.children.map(node => node.nodeId), ["panel-files", "custom-before", "panel-changes", "custom-after"]);
  assert.deepEqual(h.calls, []);
});
