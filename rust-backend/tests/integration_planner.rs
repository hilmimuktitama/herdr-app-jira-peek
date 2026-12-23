#[path = "../src/management/integration.rs"]
#[allow(dead_code)]
mod integration;
use integration::*;
use serde_json::{json, Value};
use std::os::unix::fs::PermissionsExt;
use std::{
    cell::Cell,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
const TOOLBAR: &str = include_str!("../../tests/fixtures/tabs.js");
const SHEET_TOOLBAR: &str = include_str!("../../tests/fixtures/sheet-tabs.js");
const SHEET_SIDEBAR: &str = include_str!("../../tests/fixtures/sheet-sidebar.js");
const SHEET_LAYOUT: &str = include_str!("../../tests/fixtures/sheet-layout.json");
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .into()
}
fn temp() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap()
}
fn layout(panel: bool) -> Value {
    let mut body = json!({"id":"work-body","type":"row","children":[{"id":"terminal","type":"block","content":{"tab":"active"}}]});
    if panel {
        body["children"].as_array_mut().unwrap().push(json!({"id":"peek-sidebar","type":"block","size":{"px":420},"hidden":true,"content":{"mod":"jira-peek"}}));
    }
    json!({"id":"root","type":"column","children":[{"id":"tabs","type":"block","content":{"mod":"tabs"}},body]})
}
fn write(home: &Path, relative: &str, bytes: impl AsRef<[u8]>) {
    let path = home.join(relative);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}
fn fixture(personal: bool) -> tempfile::TempDir {
    let home = temp();
    let h = home.path();
    let mut source = layout(personal);
    write(h, "mods/tabs/main.js", TOOLBAR);
    write(h, "keys.json", br#"{"global":{"f2":"fictional-action"}}"#);
    if personal {
        source["children"][0]["content"]["mod"] = json!("worktree-tabs");
        source["children"][0]["id"] = json!("personal-toolbar");
        let code=format!("import {{ customAction }} from \"./controls.js\";\n{}",TOOLBAR.replace("import { h_flex }","import { h_flex, Button, Toggle }").replace("      .when(w?.buttons,","      .child(Button.new(\"custom-action\").on_click(customAction).child(\"Q\"))\n      .when(w?.buttons,"));
        write(h, "mods/worktree-tabs/main.js", code);
        write(
            h,
            "mods/worktree-tabs/controls.js",
            "export const customAction = () => \"fictional-action\";\n",
        );
        write(
            h,
            "mods/worktree-tabs/icons/custom.svg",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        );
        write(h,"mods/worktree-tabs/mod.json",br#"{"place":"top","title":"Personal tabs","focusable":true,"cloned_from":{"name":"tabs","version":"0.1.13"}}"#);
        write(h, "layouts/workbench.json", source.to_string());
    } else {
        write(h, "layouts/main.json", source.to_string());
    }
    home
}
fn assert_plan(home: &Path, source: &str) -> AttachmentPlan {
    let plan = plan_attachment(home, source, true).unwrap();
    assert!(!plan.files().is_empty());
    plan
}
fn assert_refused(home: &Path, source: &str) {
    assert!(plan_attachment(home, source, true).is_err());
}
#[test]
fn toolbar_transform_retains_custom_controls() {
    for source in [TOOLBAR.to_owned(),TOOLBAR.replace("import { h_flex }","import { h_flex, Toggle }"),TOOLBAR.replace("      .when(enabled.includes(\"changes\"),","      .child(div().id(\"custom-before\").on_click(() => run(\"custom.before\", {})).child(\"Before\"))\n      .when(enabled.includes(\"changes\"),").replace("      .when(w?.buttons,","      .child(div().id(\"custom-after\").on_click(() => run(\"custom.after\", {})).child(\"Q\"))\n      .when(w?.buttons,")] {
        for panel in ["peek-sidebar","quoted-\"-peek","fictional-🧭-peek"] {
            let patched = integrate_toolbar(&source, panel, "tabs-jira-peek").unwrap();
            assert!(patched.contains("panel-jira-peek"));
            assert!(patched.contains("mods/tabs-jira-peek/peek.svg"));
            if source.contains("custom-before") { assert!(patched.contains("custom-before") && patched.contains("custom-after")); }
        }
    }
}
#[test]
fn ambiguous_toolbar_and_binding_vectors_are_refused() {
    let changes = TOOLBAR
        .lines()
        .find(|line| line.contains("panelButton(\"changes\""))
        .unwrap()
        .to_owned()
        + "\n";
    let mut variants = vec![
        TOOLBAR.replace(&changes, &format!("/*\n{changes}*/\n")),
        TOOLBAR.replace(
            &changes,
            &format!("      .when(true, el => {{\n        return el\n{changes}      }})\n"),
        ),
        TOOLBAR
            .replace("function find(node, id) {", "/*\nfunction find(node, id) {")
            .replace("export default", "*/\nexport default"),
        TOOLBAR.replace(&changes, &format!("{changes}{changes}")),
        TOOLBAR.replace(
            "    return h_flex().size_full()",
            "    return h_flex().size_full();\n    h_flex()",
        ),
        TOOLBAR.replace(
            "return h_flex().size_full()",
            "return h_flex().id(\"panel-jira-peek\").size_full()",
        ),
    ];
    for declaration in [
        "const run = () => null;",
        "const find = () => null;",
        "let run;",
        "let custom, run;",
        "let custom, find;",
        "let custom, Toggle;",
        "let custom, run\n    (0);",
        "let { settings } = {};",
        "let [Toggle] = [];",
        "const custom = 1, run = () => null;",
        "function find() { return null; }",
        r"const \u0072un = () => null;",
    ] {
        variants.push(TOOLBAR.replace(
            "    const t = theme();",
            &format!("    {declaration}\n    const t = theme();"),
        ));
    }
    for extra in [
        "/*".repeat(4000),
        "\"unterminated".into(),
        "{".repeat(129) + &"}".repeat(129),
    ] {
        variants.push(format!("{TOOLBAR}\n{extra}"));
    }
    for source in variants {
        assert!(integrate_toolbar(&source, "peek-sidebar", "tabs-jira-peek").is_err());
    }
}
#[test]
fn stock_and_personal_plans_match_bytes_and_repair_is_idempotent() {
    for personal in [false, true] {
        let home = fixture(personal);
        let h = home.path();
        let source = if personal { "workbench" } else { "main" };
        write(h, "settings.json", "fictional settings");
        write(h, "data/jira-peek/fields.json", "fictional fields");
        let before = tree(h);
        let plan = assert_plan(h, source);
        let lock = Cell::new(false);
        let checks = Cell::new(0);
        for _ in 0..2 {
            let repaired = repair_integration(
                h,
                source,
                true,
                |operation| {
                    lock.set(true);
                    let result = operation();
                    lock.set(false);
                    result
                },
                || Ok("fictional managed fingerprint"),
                |staged| {
                    assert!(lock.get());
                    assert!(staged.join("main.js").is_file());
                    if personal {
                        assert!(staged.join("controls.js").is_file());
                        assert!(staged.join("icons/custom.svg").is_file());
                    }
                    checks.set(checks.get() + 1);
                    Ok(())
                },
            )
            .unwrap();
            assert_eq!(repaired.plan.files(), plan.files());
            assert_eq!(repaired.cleanup, CleanupReport::default());
        }
        assert_eq!(checks.get(), 2);
        let after = tree(h);
        for (path, bytes) in before {
            assert_eq!(after[&path], bytes);
        }
        assert_plan(h, source);
    }
}
fn tree(root: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut result = std::collections::BTreeMap::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                pending.push(path);
            } else {
                result.insert(
                    path.strip_prefix(root).unwrap().into(),
                    fs::read(path).unwrap(),
                );
            }
        }
    }
    result
}
#[test]
fn panel_identity_visibility_and_layout_validation() {
    for case in 0..10 {
        let home = fixture(true);
        let h = home.path();
        let path = h.join("layouts/workbench.json");
        let mut source: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        match case {
            0 => source["children"][1]["hidden"] = json!(true),
            1 => source["children"][1]["type"] = json!("stack"),
            2 => source["children"][1]["children"][1]["id"] = json!("terminal"),
            3 => source["children"][1]["children"][1]["type"] = json!("row"),
            4 => source["children"][1]["children"][1]["id"] = Value::Null,
            5 => {
                let panel = source["children"][1]["children"][1].clone();
                source["children"][1]["children"]
                    .as_array_mut()
                    .unwrap()
                    .push(panel);
            }
            6 => source["children"][1]["content"] = json!([]),
            7 => source["children"][1]["children"] = json!({}),
            8 => source["children"][0]["id"] = json!("unidentified"),
            _ => source["children"][1]["id"] = json!("personal-body"),
        }
        fs::write(&path, source.to_string()).unwrap();
        if case >= 8 {
            assert_plan(h, "workbench");
        } else {
            assert_refused(h, "workbench");
        }
    }
    for case in 0..4 {
        let home = fixture(false);
        let h = home.path();
        let mut source = layout(false);
        match case {
            0 => source["children"][1]["hidden"] = json!(true),
            1 => {
                source["children"][1] =
                    json!({"type":"stack","children":[source["children"][1].clone()]})
            }
            2 => source["children"][1]["children"][0]["id"] = json!("jira-peek"),
            _ => source["children"][1]["id"] = json!("missing-body"),
        }
        write(h, "layouts/main.json", source.to_string());
        assert_refused(h, "main");
    }
}
#[test]
fn shortcut_and_identity_dependencies_are_validated() {
    let variants = [
        (
            "mods/worktree-tabs/controls.js",
            r#"const action = () => run("worktree-tabs.custom", {});"#,
        ),
        (
            "mods/worktree-tabs/controls.js",
            r#"const prefix = "worktree-tabs";"#,
        ),
        (
            "mods/worktree-tabs/controls.js",
            r#"const custom = () => nextCommand();"#,
        ),
        (
            "mods/worktree-tabs/controls.js",
            r#"import { nextCommand as waitCommand } from "herdr";"#,
        ),
        (
            "mods/worktree-tabs/controls.js",
            r#"const action = () => run("worktree\u002dtabs.custom", {});"#,
        ),
        (
            "mods/worktree-tabs/controls.js",
            r#"const action = () => run("worktree-t\abs.custom", {});"#,
        ),
        ("keys.json", r#"{"global":{"f2":"worktree-tabs.custom"}}"#),
        ("keys.json", r#"{"mod:worktree-tabs":{"f2":"custom"}}"#),
        ("keys.json", "{invalid"),
        ("keys.json", "[]"),
    ];
    for (path, value) in variants {
        let home = fixture(true);
        write(home.path(), path, value);
        let before = tree(home.path());
        assert_refused(home.path(), "workbench");
        assert_eq!(tree(home.path()), before);
    }
    let home = fixture(true);
    write(
        home.path(),
        "keys.json",
        r#"{"mod:worktree-tabs":{},"global":{"f2":"fictional-action"}}"#,
    );
    assert_plan(home.path(), "workbench");
    let home = fixture(false);
    write(home.path(),"mods/tabs/main.js",TOOLBAR.replace("    const t = theme();","    const t = theme();\n    const fictional = { tabs: [] }; fictional.tabs.find(() => null);"));
    assert_plan(home.path(), "main");
}
#[test]
fn bounded_ordered_json_rejects_duplicates_and_matches_python_escaping() {
    let home = fixture(true);
    let h = home.path();
    for payload in [
        r#"{"place":"top","title":"Personal","x":1,"x":2}"#.into(),
        format!("{{\"custom\":{}0{}}}", "[".repeat(128), "]".repeat(128)),
    ] {
        write(h, "mods/worktree-tabs/mod.json", payload);
        assert_refused(h, "workbench");
    }
    // Keep the tabs ID so metadata is parsed as the selected clone's metadata.
    let mut source = layout(true);
    source["children"][0]["content"]["mod"] = json!("worktree-tabs");
    write(h, "layouts/workbench.json", source.to_string());
    write(
        h,
        "mods/worktree-tabs/mod.json",
        format!("{{\"custom\":{}0{}}}", "[".repeat(127), "]".repeat(127)),
    );
    assert_plan(h, "workbench");
    write(h,"mods/worktree-tabs/mod.json","{\"z\":\"🧭é\\u007f\",\"a\":123456789012345678901234567890,\"n\":[1e-7,1e20,1.0,-0.0,1e-4]}");
    assert_plan(h, "workbench");
    write(
        h,
        "layouts/workbench.json",
        r#"{"id":"root","id":"duplicate","children":[]}"#,
    );
    assert_refused(h, "workbench");
}
#[test]
fn expected_state_native_failure_and_bundle_drift_prevent_publication() {
    for case in 0..6 {
        let home = fixture(true);
        let h = home.path();
        if case == 1 {
            fs::remove_file(h.join("keys.json")).unwrap();
        }
        let calls = Cell::new(0);
        let result = repair_integration(
            h,
            "workbench",
            true,
            |op| op(),
            || {
                let n = calls.get();
                calls.set(n + 1);
                Ok(if case == 4 && n >= 1 || case == 5 && n >= 2 {
                    "changed"
                } else {
                    "original"
                })
            },
            |_| {
                match case {
                    0 => write(h, "mods/worktree-tabs/controls.js", "concurrent edit"),
                    1 => write(
                        h,
                        "keys.json",
                        r#"{"global":{"f2":"worktree-tabs.custom"}}"#,
                    ),
                    2 => write(h, "mods/worktree-tabs/new.js", "concurrent addition"),
                    3 => return Err(IntegrationError::NativeCheck),
                    _ => (),
                }
                Ok(())
            },
        );
        assert!(result.is_err());
        assert!(!h.join("layouts/workbench-jira-peek.json").exists());
        assert!(!h.join("mods/workbench-tabs-jira-peek").exists());
    }
}
#[test]
fn diagnosis_is_read_only_and_never_claims_rendering() {
    let home = fixture(true);
    let h = home.path();
    let active = ActiveLayout {
        name: Some("workbench".into()),
        errors: false,
    };
    let before = tree(h);
    let report = diagnose_integration(h, None, active.clone(), BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::None);
    assert_eq!(report.configured, ConfiguredIntegration::No);
    assert_eq!(
        toolbar_clone_origin(h, "worktree-tabs"),
        Some(("tabs".into(), "0.1.13".into()))
    );
    assert_eq!(toolbar_clone_origin(h, "tabs"), None);
    assert_eq!(report.next_action, NextAction::Repair);
    assert!(!report.rendering_verified);
    assert_eq!(tree(h), before);
    let plan = plan_attachment(h, "workbench", true).unwrap();
    apply_attachment(&plan, h).unwrap();
    let report = diagnose_integration(h, None, active, BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::Matching);
    assert_eq!(report.next_action, NextAction::SelectLayout);
    let active = ActiveLayout {
        name: Some("workbench-jira-peek".into()),
        errors: false,
    };
    let report = diagnose_integration(h, None, active.clone(), BundleState::Valid).unwrap();
    assert_eq!(report.configured, ConfiguredIntegration::Yes);
    assert_eq!(report.next_action, NextAction::VerifyButton);
    assert!(!report.rendering_verified);
    let errors = ActiveLayout {
        errors: true,
        ..active.clone()
    };
    assert_eq!(
        diagnose_integration(h, None, errors, BundleState::Valid)
            .unwrap()
            .next_action,
        NextAction::InspectHostErrors
    );
    write(
        h,
        "mods/workbench-tabs-jira-peek/controls.js",
        "personal changes",
    );
    let before = tree(h);
    let report = diagnose_integration(h, None, active, BundleState::Valid).unwrap();
    assert_eq!(report.configured, ConfiguredIntegration::Personal);
    assert_eq!(report.next_action, NextAction::PersonalIntegration);
    assert_eq!(
        report.conflicts,
        vec![PathBuf::from("mods/workbench-tabs-jira-peek/controls.js")]
    );
    assert_eq!(tree(h), before);
    assert_refused(h, "workbench");
    assert_eq!(
        diagnose_integration(h, None, ActiveLayout::default(), BundleState::Valid)
            .unwrap()
            .next_action,
        NextAction::ChooseSource
    );
    assert_eq!(parse_active_layout(br#"{"layout":"workbench","errors":["fictional error"],"private":"must not be returned"}"#),ActiveLayout {name:Some("workbench".into()),errors:true});
    for status in [
        br#"{"layout":"../bad"}"#.as_slice(),
        br#"{"layout":"workbench","layout":"other"}"#,
        b"invalid",
    ] {
        assert_eq!(parse_active_layout(status), ActiveLayout::default());
    }
}

#[test]
fn partially_missing_generated_copy_is_repair_not_personal() {
    let home = fixture(false);
    let h = home.path();
    let plan = plan_attachment(h, "main", true).unwrap();
    apply_attachment(&plan, h).unwrap();
    fs::remove_file(h.join("mods/tabs-jira-peek/mod.json")).unwrap();
    let active = ActiveLayout {
        name: Some("main-jira-peek".into()),
        errors: false,
    };
    let report = diagnose_integration(h, None, active, BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::PartialOrConflicting);
    assert_eq!(report.configured, ConfiguredIntegration::No);
    assert_eq!(report.next_action, NextAction::Repair);
}
#[test]
fn unsupported_source_with_missing_generated_toolbar_is_unverified() {
    let home = fixture(false);
    let h = home.path();
    let plan = plan_attachment(h, "main", true).unwrap();
    apply_attachment(&plan, h).unwrap();
    fs::remove_dir_all(h.join("mods/tabs-jira-peek")).unwrap();
    write(h, "mods/tabs/main.js", "unsupported fictional toolbar");
    let active = ActiveLayout {
        name: Some("main-jira-peek".into()),
        errors: false,
    };
    let report = diagnose_integration(h, None, active, BundleState::Valid).unwrap();
    assert_eq!(report.configured, ConfiguredIntegration::Unverified);
    assert_eq!(report.next_action, NextAction::ManualIntegration);
}
#[test]
fn explicit_source_diagnosis_is_not_hijacked_by_active_personal_layout() {
    let home = fixture(false);
    let h = home.path();
    let plan = plan_attachment(h, "main", true).unwrap();
    apply_attachment(&plan, h).unwrap();
    write(h, "layouts/other.json", layout(false).to_string());
    let active = ActiveLayout {
        name: Some("main-jira-peek".into()),
        errors: false,
    };
    let report = diagnose_integration(h, Some("other"), active, BundleState::Valid).unwrap();
    assert_eq!(report.source.as_deref(), Some("other"));
    assert_ne!(report.configured, ConfiguredIntegration::Personal);
    assert_eq!(report.next_action, NextAction::Repair);
}
#[test]
fn personal_generated_copy_is_not_reported_as_missing_or_broken() {
    let home = fixture(false);
    let h = home.path();
    let mut personal = layout(true);
    personal["children"][0]["content"]["mod"] = json!("tabs-jira-peek");
    personal["children"][1]["children"][1]["id"] = json!("jira-peek");
    write(h, "layouts/main-jira-peek.json", personal.to_string());
    write(h, "mods/tabs-jira-peek/main.js", "personal toolbar copy");
    write(
        h,
        "mods/tabs-jira-peek/mod.json",
        br#"{"place":"none","title":"Tabs with Jira Peek","cloned_from":{"name":"tabs","version":"0.1.11"}}"#,
    );
    let active = ActiveLayout {
        name: Some("main-jira-peek".into()),
        errors: false,
    };
    let report = diagnose_integration(h, None, active, BundleState::Valid).unwrap();
    assert_eq!(report.configured, ConfiguredIntegration::Personal);
    assert_eq!(report.next_action, NextAction::PersonalIntegration);
    assert_eq!(
        toolbar_clone_origin(h, "tabs-jira-peek"),
        Some(("tabs".into(), "0.1.11".into()))
    );
    assert!(report
        .conflicts
        .contains(&PathBuf::from("mods/tabs-jira-peek/main.js")));
    assert_eq!(attachment_conflicts(h, "main").unwrap(), report.conflicts);
}
#[test]
fn rust_generated_toggle_behavior_preserves_q_and_actual_panel_target() {
    let source=TOOLBAR.replace("      .when(w?.buttons,","      .child(div().id(\"custom-q\").on_click(() => run(\"custom.q\", {})).child(\"Q\"))\n      .when(w?.buttons,");
    let generated = integrate_toolbar(&source, "peek-sidebar", "tabs-jira-peek").unwrap();
    let mut child=Command::new("node").args(["--input-type=module","-e",r#"
import assert from 'node:assert/strict';
let generated=''; for await (const part of process.stdin) generated+=part;
function harness(panel) {
  const nodes=new Map(), calls=[];
  const element=id=>{
    const state={nodeId:id,children:[],events:{},properties:{}};
    const node=new Proxy(state,{get(target,key){
      if(key in target)return target[key];
      return (...args)=>{
        if(key==='id'){state.nodeId=args[0];nodes.set(args[0],node);}
        else if(key==='child')state.children.push(args[0]);
        else if(key==='when'){if(args[0])args[1](node);}
        else if(key.startsWith('on_'))state.events[key]=args.at(-1);
        else state.properties[key]=args[0];
        return node;
      };
    }}); if(id)nodes.set(id,node); return node;
  };
  const api={View:class{},div:()=>element(),h_flex:()=>element(),Toggle:{new:element},svg:asset=>{const n=element();n.properties.asset=asset;return n;},theme:()=>({}),window:()=>({}),settings:()=>({ui_font_size:13}),shared:()=>['files','changes'],layout:()=>({id:'root',children:panel?[panel]:[]}),run:(command,args)=>{calls.push({command,args});if(command==='layout.toggle'&&args.id===panel?.id)panel.hidden=!panel.hidden;}};
  const Tabs=new Function(...Object.keys(api),generated.replace(/^import .*;\n/gm,'').replace('export default class','return class'))(...Object.values(api));
  return {calls,render(){nodes.clear();return {tree:new Tabs().render(),nodes};}};
}
const panel={id:'peek-sidebar',hidden:true,content:{mod:'jira-peek'}};
const h=harness(panel);let {tree,nodes}=h.render();let button=nodes.get('panel-jira-peek');
assert.deepEqual(tree.children.map(n=>n.nodeId),['panel-files','panel-changes','panel-jira-peek','custom-q']);
assert.equal(button.properties.pressed,false);assert.equal(button.properties.accessibility_label,'Jira Peek');
const row=button.children[0];assert.equal(button.children.length,1);assert.equal(row.properties.gap,5);assert.equal('items_center' in row.properties,true);
assert.equal(row.children[0].properties.asset,'mods/tabs-jira-peek/peek.svg');assert.equal(row.children[0].properties.size,14);assert.equal(row.children[1],'Jira Peek');
assert.equal(button.properties.text_size,12);assert.equal(button.properties.h,26);assert.equal(button.properties.px,8);assert.equal(button.properties.rounded,6);
let stopped=false;button.events.on_mouse_down({}, {stop_propagation(){stopped=true;}});assert.equal(stopped,true);
button.events.on_change();assert.equal(panel.hidden,false);assert.equal(h.render().nodes.get('panel-jira-peek').properties.pressed,true);
h.render().nodes.get('panel-jira-peek').events.on_change();assert.equal(panel.hidden,true);
h.render().nodes.get('custom-q').events.on_click();assert.deepEqual(h.calls,[{command:'layout.toggle',args:{id:'peek-sidebar'}},{command:'layout.toggle',args:{id:'peek-sidebar'}},{command:'custom.q',args:{}}]);
assert.equal(harness(null).render().nodes.has('panel-jira-peek'),false);
"#]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(generated.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}
#[test]
fn bounds_symlinks_retargeting_and_source_names_preserve_files() {
    let home = fixture(false);
    let h = home.path();
    for name in ["../main", "/main", "main/other", "main-jira-peek", ""] {
        assert_refused(h, name);
    }
    let plan = plan_attachment(h, "main", true).unwrap();
    apply_attachment(&plan, h).unwrap();
    let mut other = layout(true);
    other["children"][1]["children"][1]["id"] = json!("other-peek");
    write(h, "layouts/other.json", other.to_string());
    let before = tree(h);
    assert_refused(h, "other");
    assert_eq!(tree(h), before);
    let home = fixture(true);
    let h = home.path();
    let target = h.join("mods/worktree-tabs/controls.js");
    fs::remove_file(&target).unwrap();
    std::os::unix::fs::symlink(h.join("missing"), &target).unwrap();
    assert_refused(h, "workbench");
    let home = fixture(false);
    let h = home.path();
    for n in 0..256 {
        write(h, &format!("mods/tabs/{n}.js"), b"fixture");
    }
    assert_refused(h, "main");
    let home = fixture(false);
    let h = home.path();
    write(h, "mods/tabs/gpui-kit.d.ts", b"generated");
    write(h, "mods/tabs/jsconfig.json", b"generated");
    let plan = assert_plan(h, "main");
    assert!(!plan
        .files()
        .keys()
        .any(|p| p.file_name().unwrap() == "gpui-kit.d.ts"));
    for depth in [61, 62, 63, 64, 65, 80] {
        let mut source = layout(false);
        for _ in 0..depth {
            source = json!({"children":[source]});
        }
        write(h, "layouts/main.json", source.to_string());
        assert_eq!(
            plan_attachment(h, "main", true).is_ok(),
            depth <= 62,
            "layout depth {depth}"
        );
    }
}
#[test]
fn diagnosis_bundle_states_unsupported_partial_and_explicit_source() {
    let home = fixture(true);
    let h = home.path();
    let active = ActiveLayout {
        name: Some("workbench".into()),
        errors: false,
    };
    assert_eq!(
        diagnose_integration(h, None, active.clone(), BundleState::Missing)
            .unwrap()
            .next_action,
        NextAction::InstallBundle
    );
    assert_eq!(
        diagnose_integration(h, None, active.clone(), BundleState::Invalid)
            .unwrap()
            .next_action,
        NextAction::PreserveBundle
    );
    let plan = plan_attachment(h, "workbench", true).unwrap();
    let main = plan.toolbar_directory().unwrap().join("main.js");
    fs::create_dir_all(main.parent().unwrap()).unwrap();
    fs::write(&main, &plan.files()[&main]).unwrap();
    let report = diagnose_integration(
        h,
        Some("workbench"),
        ActiveLayout::default(),
        BundleState::Valid,
    )
    .unwrap();
    assert_eq!(report.prepared, PreparedIntegration::PartialOrConflicting);
    assert_eq!(report.configured, ConfiguredIntegration::Unavailable);
    assert_eq!(report.next_action, NextAction::Repair);
    write(
        h,
        "mods/worktree-tabs/main.js",
        "unsupported custom toolbar",
    );
    let before = tree(h);
    let report = diagnose_integration(h, None, active, BundleState::Valid).unwrap();
    assert_eq!(report.next_action, NextAction::ManualIntegration);
    assert!(report.unsupported.is_some());
    assert!(!report.rendering_verified);
    assert_eq!(tree(h), before);
}

fn sheet_fixture(clone: bool) -> tempfile::TempDir {
    let home = temp();
    let h = home.path();
    let (name, layout) = if clone {
        (
            "worktree-sheet",
            SHEET_LAYOUT.replace("\"mod\": \"sheet-tabs\"", "\"mod\": \"worktree-sheet\""),
        )
    } else {
        ("sheet-tabs", SHEET_LAYOUT.to_owned())
    };
    write(h, &format!("mods/{name}/main.js"), SHEET_TOOLBAR);
    write(h, &format!("mods/{name}/sidebar.js"), SHEET_SIDEBAR);
    let metadata = if clone {
        r#"{"place":"none","title":"Sheet tabs","cloned_from":{"name":"sheet-tabs","version":"0.1.19"}}"#
    } else {
        r#"{"place":"none","title":"Sheet tabs"}"#
    };
    write(h, &format!("mods/{name}/mod.json"), metadata);
    write(h, "layouts/main.json", layout);
    write(h, "keys.json", r#"{"global":{"f2":"fictional-action"}}"#);
    home
}
#[test]
fn sheet_tabs_stock_overflow_popup_keeps_its_target_and_other_identity_dependencies_fail() {
    let home = sheet_fixture(false);
    let h = home.path();
    let main = "mods/sheet-tabs/main.js";
    let popup = r#"    const more = (side, hidden) => h_flex()
        .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: "sheet-tabs", kind: "popup", width: 220,
          height: Math.min(310, hidden.length * 31 + 10), props: { hidden } }));"#;
    let source = SHEET_TOOLBAR.replace(
        "    return h_flex()",
        &format!("{popup}\n    return h_flex()"),
    );
    assert!(source.contains(popup));
    write(h, main, &source);
    let plan = assert_plan(h, "main");
    let generated = &plan.files()[&h.join("mods/main-tabs-jira-peek/main.js")];
    assert!(std::str::from_utf8(generated).unwrap().contains(popup));

    write(
        h,
        main,
        source.replace("kind: \"popup\"", "kind: \"window\""),
    );
    assert!(matches!(
        plan_attachment(h, "main", true),
        Err(IntegrationError::ToolbarIdentity)
    ));
    write(
        h,
        main,
        source + "\nconst action = () => run(\"sheet-tabs.custom\", {});\n",
    );
    assert!(matches!(
        plan_attachment(h, "main", true),
        Err(IntegrationError::ToolbarIdentity)
    ));
}

#[test]
fn sheet_panel_inherits_gap_styles_and_repairs_only_exact_older_copies() {
    let home = sheet_fixture(false);
    let h = home.path();
    let mut source: Value = serde_json::from_str(SHEET_LAYOUT).unwrap();
    source["options"]["pane_gaps"] = json!({"set":{"8":{"panel":{
        "padding":0,"background":"background","corners":{"radii":[11,11,11,11]},
        "hidden":true,"size":{"px":450}
    }}}});
    let body = &mut source["children"][1]["children"][1]["children"];
    let stock = json!({"id":"panel","type":"column","hidden":true,"children":[
        {"id":"panel-body","type":"stack","active":"files","children":[
            {"id":"files","type":"block"},{"id":"changes","type":"block"}]}]});
    body[1]["children"]
        .as_array_mut()
        .unwrap()
        .push(stock.clone());
    let input = source.to_string();
    write(h, "layouts/main.json", &input);
    let path = h.join("layouts/main-jira-peek.json");
    let expected = assert_plan(h, "main").files()[&path].clone();
    let layout: Value = serde_json::from_slice(&expected).unwrap();
    let panes = &layout["children"][1]["children"][1]["children"][1]["children"];
    assert_eq!(panes[1], stock);
    assert_eq!(panes[2]["id"], "jira-peek");
    assert_eq!(panes[2]["type"], "column");
    assert_eq!(
        panes[2]["children"][0]["content"],
        json!({"mod":"jira-peek","props":{"bare":true}})
    );
    assert_eq!(
        layout["options"]["pane_gaps"]["set"]["8"]["jira-peek"],
        json!({"padding":0,"background":"background","corners":{"radii":[11,11,11,11]}})
    );
    // A visible focus border would square the sheet or the gapped column.
    assert!(panes[2].get("focus").is_none());
    assert!(panes[2]["children"][0].get("focus").is_none());

    // Keep historical bytes independent of the planner and its JSON writer.
    // The pre-focus generator used the same layout with a plain block.
    let previous = include_str!("../../tests/fixtures/sheet-0.23.2.json");
    let start = previous.find(r#""focus": {"#).unwrap();
    let end = previous[start..].find("\n            },").unwrap() + start;
    let mut plain = previous.to_owned();
    plain.replace_range(
        start..end,
        "\"content\": {\n                \"mod\": \"jira-peek\"\n              }",
    );
    let bordered = include_str!("../../tests/fixtures/sheet-0.24.0.json");
    for seed in [previous, plain.as_str(), bordered] {
        fs::write(&path, format!("{seed} ")).unwrap();
        assert!(matches!(repair(h), Err(IntegrationError::Conflict)));
        assert_eq!(fs::read_to_string(&path).unwrap(), format!("{seed} "));
        fs::write(&path, seed).unwrap();
        let repaired = repair(h).unwrap();
        assert_eq!(repaired.cleanup.updated, vec![path.clone()]);
        assert_eq!(fs::read(&path).unwrap(), expected);
    }
    assert_eq!(
        layout_integration(h, "main-jira-peek")
            .unwrap()
            .panel_id
            .as_deref(),
        Some("jira-peek")
    );
    assert!(repair(h).unwrap().cleanup.updated.is_empty());
}

#[test]
fn sheet_tabs_default_and_clone_sit_inside_the_right_margin() {
    for clone in [false, true] {
        let home = sheet_fixture(clone);
        let h = home.path();
        let before = tree(h);
        let plan = assert_plan(h, "main");
        let layout: Value = serde_json::from_slice(
            plan.files()
                .iter()
                .find(|(path, _)| path.ends_with("layouts/main-jira-peek.json"))
                .unwrap()
                .1,
        )
        .unwrap();
        let source: Value = serde_json::from_str(SHEET_LAYOUT).unwrap();
        assert_eq!(layout["title"], source["title"]);
        assert_eq!(layout["options"], source["options"]);
        assert_eq!(
            layout["children"][1]["children"][0]["content"]["mod"],
            "main-tabs-jira-peek"
        );
        let ids: Vec<_> = layout["children"][1]["children"][1]["children"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["id"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(
            ids,
            [
                "sheet-left-margin",
                "sheet",
                "jira-peek",
                "sheet-right-margin"
            ]
        );
        let peek = &layout["children"][1]["children"][1]["children"][2];
        assert_eq!(
            peek["focus"],
            serde_json::json!({"border": {"width": 1, "color": "accent"}})
        );
        assert_eq!(
            peek["content"],
            serde_json::json!({"mod": "jira-peek", "props": {"bare": true}})
        );
        let toolbar = String::from_utf8(
            plan.files()
                .iter()
                .find(|(path, _)| path.ends_with("mods/main-tabs-jira-peek/main.js"))
                .unwrap()
                .1
                .clone(),
        )
        .unwrap();
        assert!(toolbar.contains("findNode(root, \"jira-peek\")"));
        assert!(!toolbar.contains(" find("));
        // JP-017: the toggle matches the sheet-tabs panel buttons.
        assert!(toolbar.contains(".h(28).px(9).flex_none().rounded(7).text_size(12.5)"));
        assert!(!toolbar.contains("ui_font_size"));
        assert!(plan
            .files()
            .keys()
            .any(|path| path.ends_with("mods/main-tabs-jira-peek/sidebar.js")));
        // Planning is read-only and repeatable.
        assert_eq!(tree(h), before);
        assert_eq!(
            plan_attachment(h, "main", true).unwrap().files(),
            plan.files()
        );
    }
}

#[test]
fn sheet_tabs_attachment_keeps_custom_content_after_the_right_margin() {
    let home = sheet_fixture(false);
    let h = home.path();
    let mut source: Value = serde_json::from_str(SHEET_LAYOUT).unwrap();
    let trailing =
        json!({"id":"fictional-extra","type":"block","content":{"mod":"fictional-extra"}});
    source["children"][1]["children"][1]["children"]
        .as_array_mut()
        .unwrap()
        .push(trailing.clone());
    write(h, "layouts/main.json", source.to_string());
    let plan = assert_plan(h, "main");
    let layout: Value =
        serde_json::from_slice(&plan.files()[&h.join("layouts/main-jira-peek.json")]).unwrap();
    let children = layout["children"][1]["children"][1]["children"]
        .as_array()
        .unwrap();
    assert_eq!(children[2]["content"]["props"]["bare"], true);
    assert_eq!(children[3]["id"], "sheet-right-margin");
    assert_eq!(children[4], trailing);
}
#[test]
fn sheet_toolbar_transform_fails_closed() {
    let patched = integrate_toolbar(SHEET_TOOLBAR, "peek-sidebar", "tabs-jira-peek").unwrap();
    assert!(
        patched.contains("panel-jira-peek") && patched.contains("mods/tabs-jira-peek/peek.svg")
    );
    assert!(integrate_toolbar(&patched, "peek-sidebar", "tabs-jira-peek").is_err());
    let changes = SHEET_TOOLBAR
        .lines()
        .find(|line| line.contains("panelButton(\"changes\""))
        .unwrap()
        .to_owned()
        + "\n";
    let broken = [
        SHEET_TOOLBAR.replace("panelIcons && enabled", "enabled"),
        SHEET_TOOLBAR.replace("import { SIDEBAR, findNode }", "import { SIDEBAR }"),
        SHEET_TOOLBAR.replace("findNode(root, SIDEBAR.id)", "findNode(root, \"sidebar\")"),
        format!("{SHEET_TOOLBAR}\n{changes}"),
        SHEET_TOOLBAR.replace("const panelIcons = true;", "const findNode = () => null;"),
        "// unknown toolbar\n".to_owned(),
    ];
    for source in broken {
        assert!(integrate_toolbar(&source, "peek-sidebar", "tabs-jira-peek").is_err());
    }
}

fn attached_tabs_copy() -> (tempfile::TempDir, PathBuf, Vec<u8>) {
    let home = fixture(false);
    let h = home.path();
    let plan = plan_attachment(h, "main", true).unwrap();
    apply_attachment(&plan, h).unwrap();
    let main = h.join("mods/tabs-jira-peek/main.js");
    let legacy = legacy_toolbars(TOOLBAR, "jira-peek", "tabs-jira-peek")
        .unwrap()
        .remove(0);
    fs::write(&main, &legacy).unwrap();
    fs::set_permissions(&main, std::os::unix::fs::PermissionsExt::from_mode(0o640)).unwrap();
    (home, main, legacy)
}
fn repair(h: &Path) -> Result<RepairResult, IntegrationError> {
    repair_integration(
        h,
        "main",
        true,
        |operation| operation(),
        || Ok("fictional managed fingerprint"),
        |_| Ok(()),
    )
}
#[test]
fn peek_icon_is_in_both_toolbars_and_legacy_output_matches_python() {
    let tabs = integrate_toolbar(TOOLBAR, "peek-sidebar", "tabs-jira-peek").unwrap();
    assert!(tabs.contains("import { View, div, svg } from \"gpui-kit\";"));
    assert!(tabs.contains(
        ".child(h_flex().gap(5).items_center()\n            .child(svg(\"mods/tabs-jira-peek/peek.svg\").size(14)).child(\"Jira Peek\")));"
    ));
    let present = TOOLBAR.replace("import { View, div }", "import { View, svg, div }");
    assert!(
        integrate_toolbar(&present, "peek-sidebar", "tabs-jira-peek")
            .unwrap()
            .contains("import { View, svg, div } from \"gpui-kit\";")
    );
    assert!(integrate_toolbar(
        &TOOLBAR.replace("import { View, div } from \"gpui-kit\";\n", ""),
        "peek-sidebar",
        "tabs-jira-peek"
    )
    .is_err());
    let sheet = integrate_toolbar(SHEET_TOOLBAR, "peek-sidebar", "tabs-jira-peek").unwrap();
    assert!(sheet.contains("h_flex().gap(6).items_center()"));
    assert!(sheet.contains(".accessibility_label(\"Jira Peek\").when(!panelLabels, el => el.tooltip(\"Jira Peek\")).pressed"));
    assert!(sheet.contains(".size(14)).when(panelLabels, el => el.child(\"Jira Peek\"))));"));
    let without = SHEET_TOOLBAR.replace("    const panelLabels = true;\n", "");
    let kept = integrate_toolbar(&without, "peek-sidebar", "tabs-jira-peek").unwrap();
    assert!(!kept.contains("panelLabels") && kept.contains(".child(\"Jira Peek\")));"));
    for source in [TOOLBAR, SHEET_TOOLBAR, without.as_str()] {
        for panel in ["peek-sidebar", "quoted-\"-peek"] {
            let older = legacy_toolbars(source, panel, "tabs-jira-peek").unwrap();
            assert_eq!(older.len(), 2);
            let hex = |bytes: &[u8]| bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
            assert!(!hex(&older[0]).is_empty());
            assert!(String::from_utf8(older[0].clone())
                .unwrap()
                .contains("text_size(settings().ui_font_size)"));
            assert!(!String::from_utf8(older[0].clone())
                .unwrap()
                .contains("peek.svg"));
            // 0.22.0 output: the icon came from the bundle, which no longer ships it.
            let second = String::from_utf8(older[1].clone()).unwrap();
            assert!(second.contains("mods/jira-peek/icons/peek.svg"));
            assert!(!second.contains("mods/tabs-jira-peek"));
            assert_ne!(
                older[1],
                integrate_toolbar(source, panel, "tabs-jira-peek")
                    .unwrap()
                    .into_bytes()
            );
        }
    }
}
#[test]
fn toolbar_icon_ships_beside_the_copy_and_not_in_the_bundle() {
    // The bundle's mods/jira-peek file set is what 0.21.0 compiled in: no peek or branch icon.
    for gone in ["icons/peek.svg", "icons/branch.svg"] {
        assert!(!root().join("mods/jira-peek").join(gone).exists());
    }
    assert!(PEEK_SVG.contains("<svg") && PEEK_SVG.contains("</svg>"));
    let home = fixture(false);
    let h = home.path();
    let plan = plan_attachment(h, "main", true).unwrap();
    let icon = h.join("mods/tabs-jira-peek").join(PEEK_ICON);
    assert_eq!(plan.files()[&icon], PEEK_SVG.as_bytes());
    let main =
        String::from_utf8(plan.files()[&h.join("mods/tabs-jira-peek/main.js")].clone()).unwrap();
    assert!(main.contains("svg(\"mods/tabs-jira-peek/peek.svg\")"));
    assert!(!main.contains("icons/peek.svg"));
    // The generated name, not the source toolbar's, selects the path.
    let sheet = integrate_toolbar(SHEET_TOOLBAR, "peek-sidebar", "work-tabs-jira-peek").unwrap();
    assert!(sheet.contains("mods/work-tabs-jira-peek/peek.svg"));
    assert!(integrate_toolbar(TOOLBAR, "peek-sidebar", "bad/name").is_err());
    // A stock toolbar that already owns peek.svg is not overwritten.
    let clash = fixture(false);
    write(clash.path(), "mods/tabs/peek.svg", "<svg/>");
    assert!(plan_attachment(clash.path(), "main", true).is_err());
    // Attach writes the icon with the copy; a differing icon is a preserved conflict.
    apply_attachment(&plan, h).unwrap();
    assert_eq!(fs::read(&icon).unwrap(), PEEK_SVG.as_bytes());
    assert!(plan_attachment(h, "main", true).is_ok());
    fs::write(&icon, "<svg>personal</svg>").unwrap();
    assert!(matches!(
        plan_attachment(h, "main", true),
        Err(IntegrationError::Conflict)
    ));
    assert!(attachment_conflicts(h, "main")
        .unwrap()
        .contains(&PathBuf::from("mods/tabs-jira-peek/peek.svg")));
}
#[test]
fn a_0_22_0_generated_copy_is_upgraded_and_gains_its_icon() {
    let (home, main, _) = attached_tabs_copy();
    let h = home.path();
    let icon = h.join("mods/tabs-jira-peek").join(PEEK_ICON);
    let older = legacy_toolbars(TOOLBAR, "jira-peek", "tabs-jira-peek").unwrap();
    // The 0.22.0 copy also lacked the icon file.
    fs::write(&main, &older[1]).unwrap();
    fs::remove_file(&icon).unwrap();
    let report =
        diagnose_integration(h, Some("main"), ActiveLayout::default(), BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::Outdated);
    assert!(report.conflicts.is_empty());
    let repaired = repair(h).unwrap();
    assert_eq!(repaired.cleanup.updated, vec![main.clone()]);
    assert_eq!(fs::read(&icon).unwrap(), PEEK_SVG.as_bytes());
    assert!(String::from_utf8(fs::read(&main).unwrap())
        .unwrap()
        .contains("mods/tabs-jira-peek/peek.svg"));
    assert!(repair(h).unwrap().cleanup.updated.is_empty());
    let report =
        diagnose_integration(h, Some("main"), ActiveLayout::default(), BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::Matching);
}
#[test]
fn repair_replaces_an_unmodified_legacy_generated_toolbar_atomically() {
    let (home, main, legacy) = attached_tabs_copy();
    let h = home.path();
    let active = ActiveLayout::default();
    let report = diagnose_integration(h, Some("main"), active, BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::Outdated);
    assert_eq!(report.next_action, NextAction::UpdateGenerated);
    assert!(report.conflicts.is_empty());
    assert_eq!(fs::read(&main).unwrap(), legacy);
    let before = tree(h);
    let repaired = repair(h).unwrap();
    assert_eq!(repaired.cleanup.updated, vec![main.clone()]);
    let expected = plan_attachment(h, "main", true).unwrap();
    assert_eq!(fs::read(&main).unwrap(), expected.files()[&main]);
    assert!(String::from_utf8(fs::read(&main).unwrap())
        .unwrap()
        .contains("peek.svg"));
    assert_eq!(
        fs::metadata(&main).unwrap().permissions().mode() & 0o777,
        0o640
    );
    let after = tree(h);
    for (path, bytes) in before {
        if path != main.strip_prefix(h).unwrap() {
            assert_eq!(after[&path], bytes);
        }
    }
    assert!(fs::read_dir(main.parent().unwrap()).unwrap().all(|e| !e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with(".jira-peek-attach-")));
    assert!(repair(h).unwrap().cleanup.updated.is_empty());
    let report =
        diagnose_integration(h, Some("main"), ActiveLayout::default(), BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::Matching);
}
#[test]
fn a_hand_modified_legacy_toolbar_is_still_a_preserved_conflict() {
    let (home, main, mut legacy) = attached_tabs_copy();
    let h = home.path();
    legacy.extend_from_slice(b"// fictional personal edit\n");
    fs::write(&main, &legacy).unwrap();
    let before = tree(h);
    assert!(matches!(repair(h), Err(IntegrationError::Conflict)));
    assert_eq!(tree(h), before);
    let report =
        diagnose_integration(h, Some("main"), ActiveLayout::default(), BundleState::Valid).unwrap();
    assert_eq!(report.prepared, PreparedIntegration::PartialOrConflicting);
    assert_eq!(report.next_action, NextAction::PreserveConflicts);
    assert_eq!(
        report.conflicts,
        vec![PathBuf::from("mods/tabs-jira-peek/main.js")]
    );
    // A host toolbar that changed since the copy was generated no longer reproduces the legacy bytes.
    let (home, main, legacy) = attached_tabs_copy();
    let h = home.path();
    write(
        h,
        "mods/tabs/main.js",
        format!("{TOOLBAR}\n// fictional host update\n"),
    );
    let before = tree(h);
    assert!(matches!(repair(h), Err(IntegrationError::Conflict)));
    assert_eq!(tree(h), before);
    assert_eq!(fs::read(&main).unwrap(), legacy);
}

#[test]
fn repair_upgrades_legacy_layout_block_to_focus_border_and_bare_surface() {
    let home = sheet_fixture(false);
    let h = home.path();
    // Seed an unmodified pre-focus-border layout written by an earlier installer.
    let plan = plan_attachment(h, "main", true).unwrap();
    let layout_path = h.join("layouts/main-jira-peek.json");
    let current = String::from_utf8(plan.files()[&layout_path].clone()).unwrap();
    let new_block = concat!(
        "              \"max\": 640,\n",
        "              \"focus\": {\n",
        "                \"border\": {\n",
        "                  \"width\": 1,\n",
        "                  \"color\": \"accent\"\n",
        "                }\n",
        "              },\n",
        "              \"content\": {\n",
        "                \"mod\": \"jira-peek\",\n",
        "                \"props\": {\n",
        "                  \"bare\": true\n",
        "                }\n",
        "              }"
    );
    let old_block = concat!(
        "              \"max\": 640,\n",
        "              \"content\": {\n",
        "                \"mod\": \"jira-peek\"\n",
        "              }"
    );
    assert!(
        current.contains(new_block),
        "expected new block format in:\n{current}"
    );
    let legacy_text = current.replace(new_block, old_block);
    std::fs::write(&layout_path, legacy_text.as_bytes()).unwrap();
    let repaired = repair(h).unwrap();
    assert_eq!(repaired.cleanup.updated, vec![layout_path.clone()]);
    let upgraded: Value = serde_json::from_slice(&std::fs::read(&layout_path).unwrap()).unwrap();
    assert_eq!(
        upgraded["children"][1]["children"][1]["children"][2]["focus"],
        serde_json::json!({"border": {"width": 1, "color": "accent"}})
    );
    assert_eq!(
        upgraded["children"][1]["children"][1]["children"][2]["content"]["props"]["bare"],
        Value::Bool(true)
    );
    assert_eq!(
        repaired.plan.files()[&layout_path],
        std::fs::read(&layout_path).unwrap()
    );
    assert!(repair(h).unwrap().cleanup.updated.is_empty());
    let edited = legacy_text.replace("\"max\": 640", "\"max\": 620");
    assert_ne!(edited, legacy_text);
    write(h, "layouts/main-jira-peek.json", &edited);
    let before = tree(h);
    assert!(matches!(repair(h), Err(IntegrationError::Conflict)));
    assert_eq!(tree(h), before);
}
