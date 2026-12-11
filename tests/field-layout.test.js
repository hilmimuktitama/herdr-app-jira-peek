import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIELD_NAMES, validFieldId, cleanFieldLabel } from "../mods/jira-peek/model.js";
import { defaultFieldLayout, readFieldLayout, requestedReaderFields, placedFields, parseFieldFile, connectionFieldLayout, updateFieldFile, readerPreferences } from "../mods/jira-peek/model.js";

const field = (id, section, label = id) => ({ id, section, label });
const saved = fields => ({ version: 1, showEmpty: false, fields });

const connection = { configDir: "/fictional/connection", base: "https://jira.example.test", fields: [{ id: "summary", section: "body" }] };

test("native model and schema agree on field IDs and intentional reader aliases", () => {
  const schema = JSON.parse(readFileSync(new URL("../mods/jira-peek/fields.schema.json", import.meta.url), "utf8"));
  const [standard, custom] = schema.$defs.field.properties.id.anyOf;
  assert.deepEqual([...standard.enum].sort(), Object.keys(FIELD_NAMES).sort());
  for (const id of [...standard.enum, "link", "customfield_0", "customfield_123456789012",
    "customfield_1234567890123", "customfield_", "customfield_1x", "customfield_1;echo", "constructor", "unknown"]) {
    const expected = standard.enum.includes(id) || new RegExp(custom.pattern).test(id);
    assert.equal(validFieldId(id), expected, id);
  }
});

test("reader preferences accept legacy keys, return only auto-refresh and survive field updates", () => {
  const file = parseFieldFile('{"version":1,"preferences":{"autoRefresh":true,"highlightSource":false},"connections":[]}');
  assert.deepEqual(readerPreferences(file), { live: true });
  assert.deepEqual(readerPreferences(parseFieldFile(null)), { live: false });
  const other = { configDir: "/fictional/other", base: "https://other.example.test", fields: [field("priority", "header")] };
  const shared = parseFieldFile(JSON.stringify({ version: 1, preferences: file.preferences, connections: [connection, other] }));
  const updated = updateFieldFile(shared, connection.configDir, connection.base, saved([]));
  assert.deepEqual(updated.preferences, file.preferences);
  assert.deepEqual(updated.connections.find(entry => entry.configDir === "/fictional/other"), other);
  for (const preferences of [null, [], false, { autoRefresh: "yes" }, { highlightSource: 0 }, { unknown: true }]) {
    assert.throws(() => parseFieldFile(JSON.stringify({ version: 1, connections: [], preferences })));
  }
});

test("shared files select the exact connection, preserve other entries, and allow an empty layout", () => {
  const file = parseFieldFile(JSON.stringify({ version: 1, connections: [connection, { ...connection, base: "https://another.example.test", fields: [] }] }));
  assert.equal(connectionFieldLayout(file, connection.configDir, connection.base).fields[0].label, "Summary");
  assert.equal(connectionFieldLayout(file, "/elsewhere", connection.base), null);
  assert.deepEqual(connectionFieldLayout(file, connection.configDir, "https://another.example.test").fields, []);
  const updated = updateFieldFile(file, connection.configDir, connection.base, saved([field("priority", "header")]));
  assert.equal(updated.connections.length, 2);
  assert.deepEqual(updated.connections[0], file.connections[1]);
  assert.deepEqual(file.connections[0], connection, "updating a draft cannot mutate the original document");
  assert.deepEqual(parseFieldFile(JSON.stringify(updated)), updated);
});

test("invalid shared files reject the entire edit instead of silently changing working layouts", () => {
  const doc = entry => JSON.stringify({ version: 1, connections: [entry] });
  for (const invalid of ["", "null", "[]", "{", JSON.stringify({ version: 2, connections: [] }),
    JSON.stringify({ version: 1, connections: [], typo: true }),
    JSON.stringify({ version: 1, connections: [connection, connection] }),
    ...[null, { ...connection, configDir: "relative" }, { ...connection, base: "https://user:secret@jira.example.test" },
      { ...connection, showEmpty: "false" }, { ...connection, unknown: true },
      { ...connection, fields: [{ id: "summarry", section: "body" }] },
      { ...connection, fields: [{ id: "comments", section: "header" }] },
      { ...connection, fields: [field("summary", "body", " trailing ")] },
      { ...connection, fields: [field("summary", "body", "\u202eTitle")] },
      { ...connection, fields: [field("summary", "body", "x".repeat(81))] },
      { ...connection, fields: [...connection.fields, ...connection.fields] },
      { ...connection, fields: Array.from({ length: 33 }, (_, i) => field(`customfield_${i}`, "body")) }
    ].map(doc)]) assert.throws(() => parseFieldFile(invalid));
  assert.deepEqual(parseFieldFile(null), { version: 1, connections: [] });
});

test("the installed schema accepts documented origins and custom IDs", () => {
  const schema = JSON.parse(readFileSync(new URL("../mods/jira-peek/fields.schema.json", import.meta.url), "utf8"));
  const origin = new RegExp(schema.$defs.connection.properties.base.pattern);
  for (const base of ["https://jira.example.test", "https://jira.example.test:8443", "https://jira.example.test:65535",
    "https://jira.example.test:00443", "https://jira.example.test:00065535", "https://jira.example.test:0",
    "https://10.0.0.5:8443", "https://[::1]:443", "https://[2001:db8::1]",
    "https://-jira.example.test", "https://jira.example.test-", "https://jira.example.test.", "https://a..b"]) {
    assert.equal(origin.test(base), true);
    assert.doesNotThrow(() => parseFieldFile(JSON.stringify({ version: 1, connections: [{ ...connection, base }] })));
  }
  for (const base of ["http://jira.example.test", "https://jira.example.test/path", "https://user:secret@jira.example.test",
    "https://[", "https://[::1", "https://[]", "https://a:b", "https://a:99999", "https://a:65536",
    "https://a:00065536", "https://a:000099999", "https://jira.example.test:", "https://[::1]:", "https://a:abc"]) assert.equal(origin.test(base), false);
  assert.equal(new RegExp(schema.$defs.field.properties.id.anyOf[1].pattern).test("customfield_10016"), true);
});

test("parseFieldFile rejects an origin that cannot be parsed but keeps valid IPv6 origins", () => {
  const doc = base => JSON.stringify({ version: 1, connections: [{ ...connection, base }] });
  for (const base of ["https://[", "https://a:99999", "https://jira.example.test:", "https://[::1]:"]) {
    assert.throws(() => parseFieldFile(doc(base)), String(base));
  }
  for (const base of ["https://jira.example.test", "https://jira.example.test:8443", "https://[::1]:443", "https://[2001:db8::1]"]) {
    assert.doesNotThrow(() => parseFieldFile(doc(base)), String(base));
  }
});

test("default layout uses configured IDs and labels, with a fixed summary and grouped secondary fields", () => {
  const config = { fields: [{ id: "summary", label: "Title" }, { id: "status", label: "Workflow" }, { id: "customfield_10016", label: "Points" }, { id: "comments" }, { id: "link" }] };
  const layout = defaultFieldLayout(config);
  assert.deepEqual(layout.fields, [field("summary", "body", "Title"), field("status", "header", "Workflow"),
    field("customfield_10016", "details", "Points"), field("comments", "body", "Comments")]);
  assert.equal(layout.showEmpty, false);
});

test("corrupt, duplicate, oversized and unsupported saved layouts fall back to the configured layout", () => {
  const config = { fields: [{ id: "priority" }] };
  for (const invalid of ["not json", null, { version: 2, fields: [] }, saved([null]),
    saved([field("summary", "footer")]), saved([field("comments", "header")]),
    saved([field("constructor", "body")]), saved([field("customfield_1;echo", "body")]),
    saved([field("summary", "body"), field("summary", "hidden")]),
    saved(Array.from({ length: 33 }, (_, i) => field(`customfield_${i}`, "body")))]) {
    assert.deepEqual(readFieldLayout(invalid, config), defaultFieldLayout(config));
  }
  assert.deepEqual(readFieldLayout(saved([]), config).fields, []);
});

test("placement follows IDs and saved order even when labels repeat or change", () => {
  const layout = readFieldLayout(saved([field("customfield_10017", "body", "Notes"), field("summary", "hidden"),
    field("customfield_10016", "header", "Notes"), field("status", "details", "Workflow")]));
  const regions = placedFields({ summary: "Hidden title", status: "Review", metadata: [
    { id: "customfield_10016", label: "An old name", value: 0 },
    { id: "customfield_10017", label: "An old name", value: "First paragraph\n\nSecond paragraph\n\n" },
  ] }, layout);
  assert.equal(regions.header[0].value, "0");
  assert.equal(regions.body[0].value, "First paragraph\n\nSecond paragraph");
  assert.equal(regions.details[0].label, "Workflow");
  assert.equal(regions.body.length, 1);
  assert.equal(requestedReaderFields(layout), "customfield_10016,customfield_10017,status");
  assert.equal(requestedReaderFields({ fields: [...layout.fields].reverse() }), requestedReaderFields(layout));
});

test("empty fields are optional while zero, false, comments and content notices survive", () => {
  const layout = saved([field("duedate", "body"), field("customfield_1", "body"), field("comments", "details")]);
  const issue = { metadata: [{ id: "duedate", value: " \n\t" }, { id: "customfield_1", value: false, truncated: true, unsupportedContent: true }] };
  const compact = placedFields(issue, layout);
  assert.deepEqual(compact.body.map(f => f.value), ["false"]);
  assert.equal(compact.body[0].truncated, true);
  assert.equal(compact.body[0].unsupportedContent, true);
  assert.equal(compact.details[0].id, "comments");
  assert.deepEqual(placedFields(issue, { ...layout, showEmpty: true }).body.map(f => f.value), ["—", "false"]);
});

test("saved labels are bounded, cleaned, and default when blank", () => {
  const layout = readFieldLayout(saved([field("summary", "body", "\u202e\u0000Title"),
    field("status", "header", "  "), field("customfield_1", "details", "x".repeat(100))]));
  assert.deepEqual(layout.fields.map(f => f.label), ["Title", "Status", "x".repeat(80)]);
});

test("cleanFieldLabel keeps a cut astral pair well-formed and cleaning idempotent", () => {
  const cleaned = cleanFieldLabel(`${"a".repeat(79)}🚀`);
  assert.equal(cleaned, "a".repeat(79));
  assert.ok(cleaned.length <= 80);
  assert.ok(cleaned.isWellFormed());
  assert.equal(cleanFieldLabel(cleaned), cleaned);
});

test("cleanFieldLabel replaces unpaired surrogates and stays total, trimmed and idempotent", () => {
  assert.equal(cleanFieldLabel("\uD800 "), "\uFFFD");
  assert.equal(cleanFieldLabel("\uDC00"), "\uFFFD");
  for (const input of ["\uD800", "\uD800 ", "\uDC00", "A\uD800B", "\uDC00Tail", "\uD800\uDC00", "\uDC00\uD800", `${"a".repeat(79)}\uD800 \uDC00`]) {
    const cleaned = cleanFieldLabel(input);
    assert.ok(cleaned.isWellFormed(), JSON.stringify(input));
    assert.ok(cleaned.length <= 80, JSON.stringify(input));
    assert.equal(cleaned, cleaned.trim(), JSON.stringify(input));
    assert.equal(cleanFieldLabel(cleaned), cleaned, JSON.stringify(input));
  }
  assert.equal(cleanFieldLabel("\uD800\uDC00"), "\uD800\uDC00");
});

test("cleanFieldLabel trims the space left by the 80-unit cut so the saved file reloads", () => {
  const label = cleanFieldLabel(`${"a".repeat(79)} b`);
  assert.equal(label, "a".repeat(79));
  assert.equal(parseFieldFile(JSON.stringify({ version: 1,
    connections: [{ ...connection, fields: [field("summary", "body", label)] }] })).connections[0].fields[0].label, label);
});

test("cleanFieldLabel removes U+061C and folds U+2028/U+2029 to one line", () => {
  assert.equal(cleanFieldLabel("A\u061CB"), "AB");
  assert.equal(cleanFieldLabel("One\u2028Two"), "One Two");
  assert.equal(cleanFieldLabel("One\u2029Two"), "One Two");
});

test("parseFieldFile rejects a lone-surrogate label", () => {
  const doc = label => JSON.stringify({ version: 1, connections: [{ ...connection, fields: [field("summary", "body", label)] }] });
  for (const label of ["\uD800Title", "Title\uDC00"]) assert.throws(() => parseFieldFile(doc(label)), String(label));
  assert.doesNotThrow(() => parseFieldFile(doc("Title 🚀")));
});

test("strict parsing rejects a label that cleaning would change", () => {
  const doc = label => JSON.stringify({ version: 1, connections: [{ ...connection, fields: [field("summary", "body", label)] }] });
  for (const label of ["A\u061CB", "One\u2028Two", "One\u2029Two", `${"a".repeat(79)} `, "\uD800Title", "Title\uDC00"]) {
    assert.throws(() => parseFieldFile(doc(label)), String(label));
    assert.doesNotThrow(() => parseFieldFile(doc(cleanFieldLabel(label))), String(label));
  }
});

test("the load path migrates only legacy labels and preserves every layout entry", () => {
  const legacy = [
    field("summary", "body", "Summary\u061C"),
    field("status", "header", "One\u2028Two"),
    field("priority", "details", `${"a".repeat(79)} `),
    field("description", "body", "Title\uD800"),
    { id: "assignee", section: "details" },
  ];
  const other = { ...connection, base: "https://other.example.test", showEmpty: true,
    fields: [field("updated", "details", "Updated\u2029note")] };
  const doc = JSON.stringify({ version: 1, preferences: { autoRefresh: true },
    connections: [{ ...connection, showEmpty: true, fields: legacy }, other] });
  assert.throws(() => parseFieldFile(doc), "the strict default still rejects the raw legacy labels");

  const migrated = parseFieldFile(doc, { migrateLabels: true });
  assert.deepEqual(migrated.connections[0].fields.map(({ id, section }) => ({ id, section })),
    legacy.map(({ id, section }) => ({ id, section })));
  assert.deepEqual(migrated.connections[0].fields.map(field => field.label),
    ["Summary", "One Two", "a".repeat(79), "Title\uFFFD", undefined]);
  assert.equal(migrated.connections[0].showEmpty, true);
  assert.deepEqual(migrated.connections[1], { ...other, fields: [field("updated", "details", "Updated note")] });
  assert.deepEqual(migrated.preferences, { autoRefresh: true });
  const layout = connectionFieldLayout(migrated, connection.configDir, connection.base);
  assert.deepEqual(layout.fields.map(field => field.id), legacy.map(field => field.id));
  assert.deepEqual(layout.fields.map(field => field.label), ["Summary", "One Two", "a".repeat(79), "Title\uFFFD", "Assignee"]);
  // The migrated document is already clean, so a normal save round-trips strictly.
  assert.deepEqual(parseFieldFile(JSON.stringify(migrated)), migrated);
});

test("legacy label migration still fails closed for every other invalid entry", () => {
  const doc = entry => JSON.stringify({ version: 1, connections: [entry] });
  const legacyField = field("summary", "body", "Old\u061C");
  for (const invalid of [
    "{",
    JSON.stringify({ version: 2, connections: [] }),
    doc({ ...connection, unknown: true, fields: [legacyField] }),
    doc({ ...connection, base: "https://user:secret@jira.example.test", fields: [legacyField] }),
    doc({ ...connection, base: "https://jira.example.test:", fields: [legacyField] }),
    doc({ ...connection, configDir: "relative", fields: [legacyField] }),
    doc({ ...connection, showEmpty: "false", fields: [legacyField] }),
    doc({ ...connection, fields: [field("comments", "header", "Old\u061C")] }),
    doc({ ...connection, fields: [field("summarry", "body", "Old\u061C")] }),
    doc({ ...connection, fields: [field("summary", "aside", "Old\u061C")] }),
    doc({ ...connection, fields: [field("summary", "body", 7)] }),
    doc({ ...connection, fields: [field("summary", "body", "x".repeat(81))] }),
    doc({ ...connection, fields: [legacyField, field("summary", "body")] }),
    doc({ ...connection, fields: Array.from({ length: 33 }, () => legacyField) }),
    JSON.stringify({ version: 1, connections: [connection, connection] }),
  ]) assert.throws(() => parseFieldFile(invalid, { migrateLabels: true }));
});

test("legacy migration accepts only the label classes an older cleaner could write", () => {
  const doc = label => JSON.stringify({ version: 1, connections: [{ ...connection, fields: [field("summary", "body", label)] }] });
  // Any leading or trailing whitespace and C0/C1 controls were already removed
  // by the older cleaner unless the exact 80-unit cut left the trailing unit.
  for (const label of [" leading", "trailing ", "\u2028Title", "\u2029Title", "Updated\u2029",
    `${"a".repeat(78)}\u2028`, "A\u0001B", "A\u007fB", " leading\u061C", "A\u0001\u061CB"]) {
    assert.throws(() => parseFieldFile(doc(label), { migrateLabels: true }), JSON.stringify(label));
    assert.throws(() => parseFieldFile(doc(label)), JSON.stringify(label));
  }
  // The exact 80-unit cut is the only legacy source of trailing whitespace,
  // including a trailing U+2028/U+2029.
  const cut = `${"a".repeat(79)} `;
  assert.equal(cut.length, 80);
  assert.throws(() => parseFieldFile(doc(cut)), "strict parsing still rejects the legacy cut");
  assert.equal(parseFieldFile(doc(cut), { migrateLabels: true }).connections[0].fields[0].label, "a".repeat(79));
  assert.doesNotThrow(() => parseFieldFile(doc(`${"a".repeat(78)}  `), { migrateLabels: true }));
  for (const separator of ["\u2028", "\u2029"]) {
    const separatorCut = `${"a".repeat(79)}${separator}`;
    assert.equal(separatorCut.length, 80);
    assert.throws(() => parseFieldFile(doc(separatorCut)), JSON.stringify(separator));
    assert.equal(parseFieldFile(doc(separatorCut), { migrateLabels: true }).connections[0].fields[0].label,
      "a".repeat(79), JSON.stringify(separator));
  }
  // Internal separators and the other legacy classes still migrate and reload.
  for (const [label, cleaned] of [["A\u061CB", "AB"], ["One\u2028Two", "One Two"], ["One\u2029Two", "One Two"],
    ["Title\uD800", "Title\uFFFD"], ["\uDC00Tail", "\uFFFDTail"]]) {
    const migrated = parseFieldFile(doc(label), { migrateLabels: true });
    assert.equal(migrated.connections[0].fields[0].label, cleaned, JSON.stringify(label));
    assert.doesNotThrow(() => parseFieldFile(JSON.stringify(migrated)), JSON.stringify(label));
  }
});


test("Linked Issues has shared placement validation and honest empty/unavailable states", () => {
  const layout = saved([field("issuelinks", "body", "Dependencies")]);
  for (const state of ["available", "unavailable"]) {
    const issue = { metadata: [{ id: "issuelinks", links: { state, records: [], malformed: false, truncated: false } }] };
    assert.deepEqual(placedFields(issue, layout).body, []);
    const visible = placedFields(issue, { ...layout, showEmpty: true }).body[0];
    assert.equal(visible.label, "Dependencies");
    assert.match(visible.value, state === "available" ? /No linked issues/ : /^Unavailable$/);
  }
  const malformed = { metadata: [{ id: "issuelinks", links: { state: "available", records: [], malformed: true } }] };
  assert.match(placedFields(malformed, layout).body[0].value, /Some links hidden\./);
  assert.throws(() => parseFieldFile(JSON.stringify({ version: 1, connections: [{ ...connection,
    fields: [field("issuelinks", "header")] }] })), /cannot be placed in Header/);
  const valid = parseFieldFile(JSON.stringify({ version: 1, connections: [{ ...connection, fields: layout.fields }] }));
  assert.equal(connectionFieldLayout(valid, connection.configDir, connection.base).fields[0].label, "Dependencies");
});
