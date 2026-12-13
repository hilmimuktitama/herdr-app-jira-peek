use crate::config::{csv, matches, Config};
use serde_json::{json, Value};
pub fn cut(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
fn len(s: &str) -> usize {
    s.chars().count()
}
fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Bool(_) | Value::Number(_) => v.to_string(),
        _ => String::new(),
    }
}
pub fn clean(s: &str) -> String {
    s.replace("\r\n","\n").replace('\r',"\n").chars().filter(|c|!matches!(*c,'\u{0}'..='\u{8}'|'\u{b}'|'\u{c}'|'\u{e}'..='\u{1f}'|'\u{61c}'|'\u{7f}'..='\u{9f}'|'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}')).collect()
}
fn string(v: &Value) -> String {
    clean(v.as_str().unwrap_or(""))
}
fn line(s: &str) -> String {
    let mut result = String::new();
    let mut space = false;
    for c in s.replace("\r\n", "\n").replace('\r', "\n").chars() {
        if matches!(c, '\n' | '\t' | '\u{2028}' | '\u{2029}') {
            if !space {
                result.push(' ')
            }
            space = true;
        } else {
            result.push(if matches!(c,'\u{0}'..='\u{8}'|'\u{b}'|'\u{c}'|'\u{e}'..='\u{1f}'|'\u{7f}'..='\u{9f}'){' '}else{c});
            space = false
        }
    }
    clean(&result)
}
fn visible(v: &Value) -> String {
    match v {
        Value::Array(a) => a
            .iter()
            .map(visible)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        Value::Object(_) => ["displayName", "name", "value", "key"]
            .iter()
            .find_map(|k| (!v[k].is_null() && v[k] != false).then(|| text(&v[k])))
            .unwrap_or_default(),
        _ => text(v),
    }
}
fn children(v: &Value) -> &[Value] {
    v["content"].as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn inline(v: &Value) -> String {
    if let Some(a) = v.as_array() {
        return a.iter().map(inline).collect::<Vec<_>>().join(" ");
    }
    if !v.is_object() {
        return text(v);
    }
    match v["type"].as_str().unwrap_or("") {
        "text" => text(&v["text"]),
        "hardBreak" => " ".into(),
        _ => children(v).iter().map(inline).collect::<Vec<_>>().join(" "),
    }
}
pub fn raw<'a>(v: &'a Value, id: &str) -> &'a Value {
    if id == "key" {
        return &v["key"];
    }
    if v["fields"].as_object().is_some_and(|o| o.contains_key(id)) {
        &v["fields"][id]
    } else {
        &v[id]
    }
}
pub fn label(id: &str, labels: &str) -> String {
    for p in labels.split(',') {
        if let Some((k, l)) = p.split_once(':') {
            if k == id {
                return l.into();
            }
        }
    }
    match id {
        "key" => "Key",
        "summary" => "Summary",
        "status" => "Status",
        "assignee" => "Assignee",
        "reporter" => "Reporter",
        "priority" => "Priority",
        "issuetype" => "Type",
        "project" => "Project",
        "created" => "Created",
        "updated" => "Updated",
        "duedate" => "Due date",
        "resolution" => "Resolution",
        "labels" => "Labels",
        "components" => "Components",
        "fixVersions" => "Fix versions",
        "versions" => "Affects versions",
        "parent" => "Parent",
        "issuelinks" => "Linked Issues",
        "attachment" => "Attachments",
        "description" => "Description",
        "comments" => "Comments",
        "link" => "Link",
        _ => id,
    }
    .into()
}
fn known(t: &str) -> bool {
    matches!(
        t,
        "text"
            | "hardBreak"
            | "mention"
            | "emoji"
            | "media"
            | "mediaInline"
            | "inlineCard"
            | "blockCard"
            | "embedCard"
            | "rule"
            | "orderedList"
            | "doc"
            | "paragraph"
            | "heading"
            | "codeBlock"
            | "blockquote"
            | "bulletList"
            | "listItem"
            | "table"
            | "tableRow"
            | "tableCell"
            | "tableHeader"
            | "mediaSingle"
            | "mediaGroup"
            | "panel"
            | "expand"
            | "nestedExpand"
            | "taskList"
            | "taskItem"
            | "decisionList"
            | "decisionItem"
            | "status"
    )
}
fn unsupported(v: &Value) -> bool {
    if let Some(a) = v.as_array() {
        a.iter().any(unsupported)
    } else if v.is_object() {
        !known(v["type"].as_str().unwrap_or("")) || children(v).iter().any(unsupported)
    } else {
        false
    }
}
#[derive(Default)]
struct Render {
    media: usize,
    total_media: usize,
}
fn media_count(v: &Value) -> usize {
    if let Some(a) = v.as_array() {
        return a.iter().map(media_count).sum();
    }
    if !v.is_object() || !known(v["type"].as_str().unwrap_or("")) {
        return 0;
    }
    let own = if matches!(v["type"].as_str().unwrap_or(""), "media" | "mediaInline") {
        1
    } else {
        0
    };
    own + children(v).iter().map(media_count).sum::<usize>()
}
#[derive(Clone, Copy)]
enum ListKind {
    Bullet,
    Ordered,
    Task,
    Decision,
}
fn child_body(v: &Value, state: &mut Render) -> String {
    children(v).iter().map(|c| render(c, state)).collect()
}
fn render_list_item(item: &Value, state: &mut Render) -> String {
    // Keep adjacent inline spans together, even in a task with nested blocks.
    if !matches!(
        item["type"].as_str(),
        Some("listItem" | "taskItem" | "decisionItem")
    ) {
        return render(item, state).trim_end_matches('\n').to_owned();
    }
    let mut out = String::new();
    for child in children(item) {
        let value = render(child, state);
        if value.is_empty() {
            continue;
        }
        let block = value.ends_with('\n') && child["type"] != "hardBreak";
        if block && !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        if block {
            out.push_str(value.trim_end_matches('\n'));
            out.push('\n');
        } else {
            out.push_str(&value);
        }
    }
    out.truncate(out.trim_end_matches('\n').len());
    out
}
fn render_list(v: &Value, state: &mut Render, kind: ListKind) -> String {
    let mut out = String::new();
    let start = match kind {
        ListKind::Ordered => v["attrs"]["order"].as_i64().filter(|n| *n > 0).unwrap_or(1),
        _ => 1,
    };
    for (i, item) in children(v).iter().enumerate() {
        let marker = match kind {
            ListKind::Bullet => "• ".to_string(),
            ListKind::Ordered => format!("{}. ", start.saturating_add(i as i64)),
            ListKind::Task => {
                if item["attrs"]["state"] == "DONE" {
                    "[x] ".to_string()
                } else {
                    "[ ] ".to_string()
                }
            }
            ListKind::Decision => "Decision: ".to_string(),
        };
        let content = render_list_item(item, state);
        if content.is_empty() {
            out.push_str(marker.trim_end());
            out.push('\n');
            continue;
        }
        let content_indent = " ".repeat(marker.chars().count());
        let mut lines = content.split('\n');
        out.push_str(&marker);
        if let Some(first) = lines.next() {
            out.push_str(first);
        }
        for line in lines {
            out.push('\n');
            if !line.is_empty() {
                out.push_str(&content_indent);
                out.push_str(line);
            }
        }
        out.push('\n');
    }
    out.push('\n');
    out
}
fn cell(v: &Value, state: &mut Render) -> String {
    let s = child_body(v, state);
    let mut out = String::new();
    let mut newline = false;
    for c in s.chars() {
        if c == '\n' {
            if !newline {
                out.push(' ')
            }
            newline = true;
        } else {
            out.push(c);
            newline = false;
        }
    }
    out.trim_end_matches(' ').into()
}
pub fn body(v: &Value) -> String {
    let mut state = Render {
        total_media: media_count(v),
        ..Render::default()
    };
    render(v, &mut state)
}
fn render(v: &Value, state: &mut Render) -> String {
    if let Some(s) = v.as_str() {
        return clean(s);
    }
    if let Some(a) = v.as_array() {
        return a.iter().map(|x| render(x, state)).collect();
    }
    if !v.is_object() {
        return String::new();
    }
    let t = v["type"].as_str().unwrap_or("");
    let attrs = &v["attrs"];
    match t {
        "text" => string(&v["text"]),
        "hardBreak" => "\n".into(),
        "mention" => attrs["text"]
            .as_str()
            .map(clean)
            .unwrap_or("@mention".into()),
        "emoji" => string(if attrs["text"].is_null() || attrs["text"] == false {
            &attrs["shortName"]
        } else {
            &attrs["text"]
        }),
        "status" => string(&attrs["text"]),
        // Ordinals are positional, not file identity. Media attributes such as
        // id, alt and filename stay unread so nothing is inferred or fetched.
        "media" | "mediaInline" => {
            state.media += 1;
            if state.total_media > 1 {
                format!("[Attachment {}]", state.media)
            } else {
                "[Attachment]".into()
            }
        }
        "mediaGroup" => {
            let s = children(v)
                .iter()
                .map(|c| render(c, state))
                .collect::<Vec<_>>()
                .join("\n");
            if s.is_empty() {
                s
            } else {
                s + "\n\n"
            }
        }
        "mediaSingle" => {
            let s = child_body(v, state);
            let s = s.trim_end_matches('\n');
            if s.is_empty() {
                String::new()
            } else {
                format!("{s}\n\n")
            }
        }
        "inlineCard" | "blockCard" | "embedCard" => "[Linked content]".into(),
        "rule" => "────────\n\n".into(),
        "bulletList" => render_list(v, state, ListKind::Bullet),
        "orderedList" => render_list(v, state, ListKind::Ordered),
        "taskList" => render_list(v, state, ListKind::Task),
        "decisionList" => render_list(v, state, ListKind::Decision),
        "panel" | "expand" | "nestedExpand" => {
            let title = if t == "panel" {
                match attrs["panelType"].as_str().unwrap_or("") {
                    "info" => "Info",
                    "warning" => "Warning",
                    "success" => "Success",
                    "error" => "Error",
                    _ => "Note",
                }
                .into()
            } else {
                string(&attrs["title"])
            };
            format!(
                "{}{}\n\n",
                if title.is_empty() {
                    title
                } else {
                    title + "\n"
                },
                child_body(v, state)
            )
        }
        "table" => {
            let rows = children(v);
            let merged = rows.iter().flat_map(children).any(|x| {
                ["colspan", "rowspan"]
                    .iter()
                    .any(|k| !x["attrs"][k].is_null() && x["attrs"][k] != 1)
            });
            if rows.len() > 1
                && !children(&rows[0]).is_empty()
                && children(&rows[0])
                    .iter()
                    .all(|x| x["type"] == "tableHeader")
                && !merged
            {
                let labels: Vec<_> = children(&rows[0]).iter().map(|x| cell(x, state)).collect();
                rows[1..]
                    .iter()
                    .map(|r| {
                        let cells = children(r);
                        (0..labels.len().max(cells.len()))
                            .map(|i| {
                                let label = labels
                                    .get(i)
                                    .filter(|s| !s.is_empty())
                                    .cloned()
                                    .unwrap_or(format!("Column {}", i + 1));
                                let value = cells
                                    .get(i)
                                    .map(|c| cell(c, state))
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or("—".into());
                                format!("{label}: {value}")
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
                    + "\n\n"
            } else {
                format!(
                    "{}{}\n\n",
                    if merged {
                        "[Table has merged cells. Open in Jira for column relationships.]\n"
                    } else {
                        ""
                    },
                    child_body(v, state)
                )
            }
        }
        "tableCell" | "tableHeader" => cell(v, state) + "  │  ",
        _ if known(t) => {
            let s = child_body(v, state);
            let trim = s.trim_end_matches('\n');
            match t {
                "listItem" | "taskItem" | "decisionItem" => format!("{trim}\n"),
                "heading" => format!("{trim}\n────────\n\n"),
                "codeBlock" => {
                    trim.split('\n')
                        .map(|l| {
                            if l.is_empty() {
                                String::new()
                            } else {
                                format!("    {l}")
                            }
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                        + "\n\n"
                }
                "blockquote" => {
                    trim.split('\n')
                        .map(|l| {
                            if l.is_empty() {
                                "│".to_string()
                            } else {
                                format!("│ {l}")
                            }
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                        + "\n\n"
                }
                "tableRow" => s.strip_suffix("  │  ").unwrap_or(&s).to_owned() + "\n",
                "paragraph" => s + "\n\n",
                _ => s,
            }
        }
        _ => "[Unsupported content]\n\n".into(),
    }
}
fn link_line(v: &Value) -> String {
    format!(
        "{}: {}{}{}",
        v["label"].as_str().unwrap_or(""),
        v["key"].as_str().unwrap_or(""),
        if v["summary"] == "" {
            String::new()
        } else {
            format!(" — {}", v["summary"].as_str().unwrap_or(""))
        },
        if v["status"] == "" {
            String::new()
        } else {
            format!(" [{}]", v["status"].as_str().unwrap_or(""))
        }
    )
}
fn links(v: &Value) -> Value {
    let mut out = json!({"state":if v.is_array(){"available"}else{"unavailable"},"records":[],"malformed":false,"truncated":false});
    let mut records = vec![];
    let mut remaining = 20000i64;
    for l in v.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        if !l.is_object() || (l.get("inwardIssue").is_none() && l.get("outwardIssue").is_none()) {
            out["malformed"] = json!(true);
            continue;
        }
        for direction in ["inward", "outward"] {
            let Some(target) = l.get(format!("{direction}Issue")) else {
                continue;
            };
            let key = target["key"].as_str().unwrap_or("");
            if !matches(r"^[A-Z][A-Z0-9_]*-[0-9]+$", key) || len(key) > 512 {
                out["malformed"] = json!(true);
                continue;
            }
            let kind = &l["type"];
            let typ = if !kind["id"].is_null() {
                format!("id:{}", line(&text(&kind["id"])))
            } else if !kind["name"].is_null() {
                format!("name:{}", line(&text(&kind["name"])))
            } else {
                "unknown".into()
            };
            let label = line(&text(&kind[direction]));
            let label = if label.is_empty() {
                "Linked issue".into()
            } else {
                label
            };
            let summary = line(&text(&target["fields"]["summary"]));
            let status = line(&visible(&target["fields"]["status"]));
            if len(&label) > 256 || len(&summary) > 4096 || len(&status) > 256 {
                out["truncated"] = json!(true)
            }
            let r = json!({"id":cut(&line(&text(&l["id"])),128),"type":cut(&typ,256),"direction":direction,"label":cut(&label,256),"key":key,"summary":cut(&summary,4096),"status":cut(&status,256)});
            let size = len(&link_line(&r)) as i64;
            if records.len() >= 100 || size > remaining {
                out["truncated"] = json!(true)
            } else {
                records.push(r);
                remaining -= size + 1;
            }
        }
    }
    out["records"] = json!(records);
    out
}
fn links_text(v: &Value) -> String {
    let mut s = if v["state"] == "unavailable" {
        "Unavailable".into()
    } else if v["records"].as_array().unwrap().is_empty() && v["malformed"] == false {
        "No linked issues".into()
    } else {
        v["records"]
            .as_array()
            .unwrap()
            .iter()
            .map(link_line)
            .collect::<Vec<_>>()
            .join("\n")
    };
    if v["malformed"] == true {
        s += "\nSome links hidden."
    }
    if v["truncated"] == true {
        s += "\nLinked issues are shortened. Open in Jira for the full relationships."
    }
    s
}
// Attachments list each file's name and size only. Content, thumbnails,
// authors and URLs are never projected, so the panel cannot fetch or follow
// them; Open in Jira is the way to the file itself.
fn size_label(n: f64) -> String {
    if n < 1024. {
        return format!("{} B", n.floor() as i64);
    }
    let kb = (n / 1024. + 0.5).floor() as i64;
    if kb < 1024 {
        return format!("{kb} KB");
    }
    let tenths = (n * 10. / 1048576. + 0.5).floor() as i64;
    format!("{}.{} MB", tenths / 10, tenths % 10)
}
fn attachments_text(v: &Value) -> String {
    let files: Vec<&Value> = v
        .as_array()
        .map(|a| a.iter().filter(|e| e.is_object()).collect())
        .unwrap_or_default();
    let mut lines: Vec<String> = files
        .iter()
        .take(100)
        .map(|e| {
            // Trim spaces so a blank name reads "Unnamed file". A size past 2^53 is
            // not a real Jira value; show the name alone, as the jq path does.
            let name = cut(line(&text(&e["filename"])).trim_matches(' '), 256);
            let name = if name.is_empty() {
                "Unnamed file".to_string()
            } else {
                name
            };
            match e["size"]
                .as_f64()
                .filter(|n| *n >= 0. && *n <= 9007199254740991.)
            {
                Some(n) => format!("{name} ({})", size_label(n)),
                None => name,
            }
        })
        .collect();
    if files.len() > 100 {
        lines.push(format!(
            "Showing 100 of {} attachments. Open in Jira for the rest.",
            files.len()
        ));
    }
    lines.join("\n")
}
fn app(v: &Value, id: &str) -> String {
    let r = raw(v, id);
    line(&if id == "issuelinks" {
        links_text(&links(r))
    } else if id == "attachment" {
        attachments_text(r)
    } else if r["type"] == "doc" {
        inline(r)
    } else {
        visible(r)
    })
}
fn reader(v: &Value, id: &str) -> String {
    let r = raw(v, id);
    if id == "issuelinks" {
        links_text(&links(r))
    } else if id == "attachment" {
        attachments_text(r)
    } else if r["type"] == "doc" {
        body(r)
    } else {
        clean(&visible(r))
    }
}
pub fn row(v: &Value, picker: &str) -> Value {
    json!({"key":v["key"],"summary":cut(&app(v,"summary"),4096),"status":cut(&app(v,"status"),4096),"values":csv(picker).iter().map(|id|cut(&app(v,id),4096)).collect::<Vec<_>>()})
}
pub fn issue(v: &Value, c: &Config) -> Value {
    let selected = csv(c.get("READER_FIELDS"));
    let has = |s: &str| selected.iter().any(|v| v == s);
    let description = if has("description") {
        body(raw(v, "description"))
    } else {
        String::new()
    };
    let cv = raw(v, "comments");
    let comments: Vec<_> = if has("comments") {
        cv.as_array()
            .or_else(|| cv["comments"].as_array())
            .map(|a| a.iter().filter(|x| x.is_object()).collect())
            .unwrap_or_default()
    } else {
        vec![]
    };
    let reported = if has("comments") {
        cv["total"].as_f64().unwrap_or(0.)
    } else {
        0.
    };
    let mut truncated =
        len(&description) > 100000 || comments.len() > 100 || reported > comments.len() as f64;
    let mut unsupported_content = has("description") && unsupported(raw(v, "description"));
    let mut remaining = 1000000;
    let projected:Vec<_>=comments.iter().take(100).map(|x|{let s=body(&x["body"]);let size=len(&s).min(20000).min(remaining);remaining-=size;truncated|=len(&s)>size;unsupported_content|=unsupported(&x["body"]);let author=if x["author"].is_object(){&x["author"]["displayName"]}else{&x["author"]};json!({"author":cut(&if author.is_null()||*author==false{"Unknown author".into()}else{line(author.as_str().unwrap_or(""))},256),"created":cut(&string(&x["created"]),128),"body":cut(&s,size)})}).collect();
    let metadata:Vec<_>=selected.iter().filter(|id|!matches!(id.as_str(),"key"|"summary"|"description"|"comments"|"link")).map(|id|{let value=reader(v,id);let linked=if id=="issuelinks"{links(raw(v,id))}else{Value::Null};let short=len(&value)>20000||linked["truncated"]==true;truncated|=short;let mut m=json!({"id":id,"label":cut(&clean(&label(id,c.get("FIELD_LABELS"))),256),"value":cut(&value,20000),"truncated":short,"unsupportedContent":raw(v,id)["type"]=="doc"&&unsupported(raw(v,id))});if id=="issuelinks"{m["links"]=linked}m}).collect();
    for id in csv(&format!("summary,status,{}", c.get("PICKER_FIELDS"))) {
        truncated |= len(&app(v, &id)) > 4096;
    }
    let mut out = row(v, c.get("PICKER_FIELDS"));
    out["metadata"] = json!(metadata);
    out["description"] = json!(cut(&description, 100000));
    out["commentsDeferred"] = json!(has("comments") && v["_peek_comments_deferred"] == true);
    out["commentsTotal"] = if reported > comments.len() as f64 {
        cv["total"].clone()
    } else {
        json!(comments.len())
    };
    out["unsupportedContent"] = json!(unsupported_content);
    out["truncated"] = json!(truncated);
    out["comments"] = json!(projected);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(value: &str) -> Value {
        json!({"type": "text", "text": value})
    }
    fn paragraph(value: &str) -> Value {
        json!({"type": "paragraph", "content": [text(value)]})
    }
    fn item(children: Vec<Value>) -> Value {
        json!({"type": "listItem", "content": children})
    }
    fn doc(content: Vec<Value>) -> Value {
        json!({"type": "doc", "content": content})
    }

    #[test]
    fn inline_task_spans_and_table_media_are_rendered_once() {
        let task = json!({"type":"taskList","content":[{"type":"taskItem",
            "attrs":{"state":"DONE"},"content":[text("Keep "),text("together")]}]});
        assert_eq!(body(&task), "[x] Keep together\n\n");
        let nested = json!({"type":"taskList","content":[{"type":"taskItem",
            "content":[paragraph("Parent"), {"type":"bulletList","content":[item(vec![paragraph("Child")])]}]}]});
        assert_eq!(body(&nested), "[ ] Parent\n    • Child\n\n");
        let cell = json!({"type":"tableCell","content":[{"type":"mediaInline"}]});
        let table = json!({"type":"table","content":[{"type":"tableRow","content":[cell,cell]}]});
        assert_eq!(body(&table).trim(), "[Attachment 1]  │  [Attachment 2]");
    }

    #[test]
    fn nested_bullets_and_numbered_lists_indent_without_blank_gaps() {
        let bullet = doc(vec![json!({
            "type": "bulletList",
            "content": [
                item(vec![
                    paragraph("Parent"),
                    json!({"type": "bulletList", "content": [
                        item(vec![paragraph("Child")]),
                        item(vec![paragraph("Child two")])
                    ]})
                ]),
                item(vec![paragraph("Next")])
            ]
        })]);
        assert_eq!(
            body(&bullet),
            "• Parent\n  • Child\n  • Child two\n• Next\n\n"
        );

        let ordered = doc(vec![json!({
            "type": "orderedList",
            "attrs": {"order": 3},
            "content": [
                item(vec![
                    paragraph("Parent"),
                    json!({"type": "orderedList", "content": [
                        item(vec![paragraph("Child")]),
                        item(vec![paragraph("Child two")])
                    ]})
                ]),
                item(vec![paragraph("Next")])
            ]
        })]);
        assert_eq!(
            body(&ordered),
            "3. Parent\n   1. Child\n   2. Child two\n4. Next\n\n"
        );
    }

    #[test]
    fn quotes_keep_the_bar_prefix_without_trailing_space() {
        let quoted = doc(vec![json!({
            "type": "blockquote",
            "content": [
                paragraph("First"),
                paragraph("Second"),
                json!({"type": "bulletList", "content": [
                    item(vec![
                        paragraph("Parent"),
                        json!({"type": "bulletList", "content": [item(vec![paragraph("Child")])]})
                    ])
                ]})
            ]
        })]);
        assert_eq!(
            body(&quoted),
            "│ First\n│\n│ Second\n│\n│ • Parent\n│   • Child\n\n"
        );
        assert!(!body(&quoted).contains("│ \n"));
    }

    #[test]
    fn code_blocks_indent_only_nonempty_lines_and_stay_inside_items() {
        let top = doc(vec![json!({
            "type": "codeBlock",
            "content": [text("one\n\ntwo")]
        })]);
        assert_eq!(body(&top), "    one\n\n    two\n\n");

        let listed = doc(vec![json!({
            "type": "bulletList",
            "content": [item(vec![
                paragraph("Build"),
                json!({"type": "codeBlock", "content": [text("cargo test\n\nok")]})
            ])]
        })]);
        assert_eq!(body(&listed), "• Build\n      cargo test\n\n      ok\n\n");
    }

    #[test]
    fn media_markers_use_ordinals_and_never_project_attributes() {
        let single = doc(vec![json!({
            "type": "paragraph",
            "content": [{"type": "mediaInline", "attrs": {"filename": "only.png"}}]
        })]);
        assert_eq!(body(&single), "[Attachment]\n\n");

        let media = doc(vec![
            json!({
                "type": "mediaGroup",
                "content": [
                    {"type": "media", "attrs": {"id": "PRIVATE_1", "alt": "secret.png", "filename": "secret.png"}},
                    {"type": "media", "attrs": {"id": "PRIVATE_2", "alt": "other.png"}},
                    {"type": "mediaInline", "attrs": {"id": "PRIVATE_3", "filename": "third.png"}}
                ]
            }),
            paragraph("After"),
        ]);
        let rendered = body(&media);
        assert_eq!(
            rendered,
            "[Attachment 1]\n[Attachment 2]\n[Attachment 3]\n\nAfter\n\n"
        );
        for private in [
            "PRIVATE_1",
            "PRIVATE_2",
            "PRIVATE_3",
            "secret.png",
            "other.png",
            "third.png",
        ] {
            assert!(!rendered.contains(private), "leaked {private}");
        }
    }
}
