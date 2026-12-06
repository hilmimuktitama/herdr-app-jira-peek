// Entirely fictional toolbar fixture: a minimal stand-in for the 0.1.19+ sheet toolbar structure.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, theme, window, shared, layout, settings } from "herdr";
import { SIDEBAR, findNode } from "./sidebar.js";

export default class SheetTabs extends View {
  render(cx) {
    const t = theme();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const panelLabels = true;
    const panelIcons = true;
    const stop = (_e, cx) => cx.stop_propagation();
    const panelButton = (id, label, icon) => div().id(`panel-${id}`).child(label);
    return h_flex().id("sheet-tab-row").size_full()
      .child(div().flex_1())
      .child(h_flex().h(35).self_end()
        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
        .when(w?.buttons, el => el));
  }
}
