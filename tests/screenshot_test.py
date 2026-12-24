"""Offline host selection/provenance checks; never launch the desktop app."""
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import contextlib
import io
import tempfile
import subprocess
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("capture", Path(__file__).resolve().parents[1] / "docs/screenshots/capture.py")
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)


class LayoutLookupTests(unittest.TestCase):
    def test_missing_sheet_evidence_cannot_be_a_full_pass(self):
        result = capture.finalize_verification({"ok": True, "sheetFrames": []}, [], False)
        self.assertFalse(result["complete"])
        self.assertIn("native sheet integration", result["skippedChecks"])

    def test_incomplete_stock_sheet_fails_before_launching_commands(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            (home / "layouts").mkdir()
            for missing in ("panel-body", "jira-peek-view"):
                column = {"id": "jira-peek", "type": "column", "children": []}
                nodes = [column]
                if missing != "panel-body":
                    nodes.append({"id": "panel-body", "type": "stack"})
                if missing != "jira-peek-view":
                    column["children"].append({"id": "jira-peek-view", "content": {"mod": "jira-peek"}})
                (home / "layouts/main-jira-peek.json").write_text(json.dumps({"id": "sheet", "children": nodes}))
                with self.assertRaisesRegex(RuntimeError, "stock sheet"):
                    capture.capture_sheet_evidence(None, {}, home, home, home)

    def test_finds_nodes_nested_inside_the_0_1_20_sheet(self):
        layout = {"id": "root", "children": [
            {"id": "sheet", "children": [
                {"id": "sheet-tabs"},
                {"id": "work", "children": [{"id": "work-body", "children": [
                    {"id": "main", "content": {}}, {"id": "jira-peek"}]}]}]}]}
        self.assertIs(capture.find_layout_node(layout, "main"), layout["children"][0]["children"][1]["children"][0]["children"][0])
        self.assertEqual(capture.find_layout_node(layout, "jira-peek"), {"id": "jira-peek"})
        self.assertEqual(capture.find_layout_node(layout, "root"), layout)

    def test_finds_flat_layouts_and_raises_for_a_missing_node(self):
        flat = {"id": "root", "children": [{"id": "main"}, {"id": "jira-peek"}]}
        self.assertEqual(capture.find_layout_node(flat, "main"), {"id": "main"})
        with self.assertRaises(StopIteration):
            capture.find_layout_node(flat, "absent")

    def test_review_fixture_uses_the_recursive_lookup(self):
        source = (Path(__file__).resolve().parents[1] / "docs/screenshots/capture.py").read_text()
        self.assertNotIn('for node in body["children"] if node["id"]', source)
        self.assertIn("show_one_terminal(toolbar_layout, address)", source)

    def test_one_terminal_drops_only_the_tab_block_option_patches(self):
        tab_style = {"content": {"pane": {"gap": 12}}}
        layout = {"id": "root", "options": {
            "pane_gaps": {"default": "off", "set": {
                "8": {"main": dict(tab_style), "sheet": {"gap": 8}},
                "12": {"main": {"background": "chrome", **tab_style}, "sheet": {"gap": 12}}}},
            "sidebar_button": {"default": "rail"},
        }, "children": [{"id": "main", "content": {"tab": "active", "pane": {"gap": 1}}}]}
        capture.show_one_terminal(layout, "term-1")
        self.assertEqual(capture.find_layout_node(layout, "main")["content"], {"terminal": "term-1"})
        self.assertEqual(layout["options"], {
            "pane_gaps": {"default": "off", "set": {
                "8": {"sheet": {"gap": 8}},
                "12": {"main": {"background": "chrome"}, "sheet": {"gap": 12}}}},
            "sidebar_button": {"default": "rail"},
        })

    def test_a_rejected_review_layout_stops_the_review(self):
        def check(**status):
            with patch.object(capture.subprocess, "run"), patch.object(capture.time, "sleep"), \
                    patch.object(capture, "app_status", return_value=status):
                capture.require_review_layout("app", {}, "peek-review-toolbar", timeout=.01)

        check(layout="peek-review-toolbar", errors=[])
        with self.assertRaisesRegex(RuntimeError, "was rejected.*pane_gaps"):
            check(layout="peek-review-toolbar", errors=['option "pane_gaps"'])
        with self.assertRaisesRegex(RuntimeError, "did not appear"):
            check(layout="main", errors=[])


class SheetMatrixTests(unittest.TestCase):
    template = json.dumps({
        "id": "root", "type": "row", "theme": "fixture",
        "options": {"pane_gaps": {"default": "off", "set": {}}},
        "children": [
            {"id": "sidebar", "hidden": False, "size": {"px": 220}},
            {"id": "sheet", "children": [
                {"id": "jira-peek", "type": "column", "size": {"px": 420}, "children": [
                    {"id": "jira-peek-view", "content": {"mod": "jira-peek", "props": {}}}]}]}]})

    def test_only_two_extra_frames_are_added(self):
        self.assertEqual([(item["theme"], item["gap"]) for item in capture.SHEET_MATRIX],
                         [("paper", "off"), ("graphite", "8")])
        self.assertEqual([item["frame"] for item in capture.SHEET_MATRIX],
                         ["sheet-paper-off", "sheet-graphite-8"])

    def test_existing_frames_and_names_are_preserved(self):
        self.assertEqual([(item["theme"], item["gap"], item["frame"]) for item in capture.SHEET_EVIDENCE],
                         [("graphite", "off", "sheet-graphite"),
                          ("paper", "8", "sheet-paper"),
                          ("fixture-slate", "12", "sheet-fixture-slate")])
        names = [item["frame"] for item in capture.SHEET_EVIDENCE + capture.SHEET_MATRIX]
        self.assertEqual(len(names), len(set(names)))

    def test_each_extra_frame_shares_one_variable_with_an_existing_frame(self):
        existing = {(item["theme"], item["gap"]) for item in capture.SHEET_EVIDENCE}
        for item in capture.SHEET_MATRIX:
            theme, gap = item["theme"], item["gap"]
            self.assertEqual(sum(theme == other[0] for other in existing), 1, item["frame"])
            self.assertEqual(sum(gap == other[1] for other in existing), 1, item["frame"])

    def test_shared_variant_keeps_width_and_visibility_for_both_frames(self):
        for item in capture.SHEET_MATRIX:
            layout = capture.sheet_variant(self.template, item["theme"], item["gap"])
            self.assertEqual(layout["theme"], item["theme"])
            self.assertEqual(layout["options"]["pane_gaps"]["default"], item["gap"])
            self.assertTrue(capture.find_layout_node(layout, "sidebar")["hidden"])
            panel = capture.find_layout_node(layout, "jira-peek")
            self.assertFalse(panel["hidden"])
            self.assertEqual(panel["size"], {"px": 420})
            props = capture.find_layout_node(panel, "jira-peek-view")["content"]["props"]
            self.assertEqual(props, {"demo": True, "sheetCheck": "column"})
        self.assertFalse(json.loads(self.template)["children"][0]["hidden"])

    def test_capture_runs_both_matrices_through_the_shared_variant(self):
        import inspect
        source = inspect.getsource(capture.capture_sheet_evidence)
        self.assertIn("for item in SHEET_EVIDENCE", source)
        self.assertIn("for item in SHEET_MATRIX", source)
        self.assertEqual(source.count("layout = variant("), 1)
        self.assertIn('variant(item["theme"], item["gap"], item["frame"])', source)


class MenuPixelTests(unittest.TestCase):
    def test_translucent_border_composites_over_the_theme_background(self):
        self.assertEqual(capture.color_rgb("#ffffff18", (23, 25, 29)), (45, 47, 50))
        self.assertEqual(capture.color_rgb("#101114"), (16, 17, 20))

    def test_menu_card_is_read_from_painted_border_pixels(self):
        width, height = 400, 300
        background, border = (23, 25, 29), (45, 47, 50)
        pixels = [[background] * width for _ in range(height)]
        left, right, top, bottom = 100, 300, 50, 150
        for x in range(left, right + 1):
            pixels[top][x] = border
            pixels[bottom][x] = border
        for y in range(top, bottom + 1):
            pixels[y][left] = border
            pixels[y][right] = border
        expected = {"colors": {"border": "#ffffff18", "background": "#17191d"},
                    "cardRight": right, "cardTop": top, "cardWidth": right - left}
        card = capture.find_menu_card((width, height, lambda x, y: pixels[y][x]), 0, expected, 1)
        self.assertEqual(card, {"left": left, "right": right, "top": top,
                                "width": right - left})

    def test_menu_edge_wins_over_similarly_colored_filter_behind_it(self):
        pixels = card_pixels(400, 300, (23, 25, 29), (37, 39, 43), (58, 59, 63), (100, 300, 50, 150))
        width, height, pixel = pixels
        def with_filter(x, y):
            return (56, 57, 61) if x < 100 and 85 <= y < 119 else pixel(x, y)
        expected = {"colors": {"border": "#ffffff18", "card": "#25272b", "background": "#17191d"},
                    "cardRight": 300, "cardTop": 50, "cardWidth": 200}
        card = capture.find_menu_card((width, height, with_filter), 0, expected, 1)
        self.assertEqual(card["width"], 200)

    def test_menu_card_absent_when_the_border_is_not_painted(self):
        expected = {"colors": {"border": "#ffffff18", "background": "#17191d"},
                    "cardRight": 300, "cardTop": 50, "cardWidth": 200}
        pixels = (400, 300, lambda x, y: (23, 25, 29))
        self.assertIsNone(capture.find_menu_card(pixels, 0, expected, 1))


def card_pixels(width, height, background, fill, border, box):
    """Small generated frame: a filled card with a 1px border on a panel background."""
    left, right, top, bottom = box
    pixels = [[background] * width for _ in range(height)]
    for y in range(top, bottom + 1):
        for x in range(left, right + 1):
            edge = x in (left, right) or y in (top, bottom)
            pixels[y][x] = border if edge else fill
    return width, height, lambda x, y: pixels[y][x]


class MenuCardFillTests(unittest.TestCase):
    colors = {"border": "#ffffff18", "background": "#17191d", "surface": "#17191d", "card": "#25272b"}
    box = (100, 300, 50, 150)

    def expected(self, colors=None):
        return {"colors": colors or self.colors, "cardRight": 300, "cardTop": 50, "cardWidth": 200}

    def test_card_with_popover_fill_unlike_the_panel_background_is_found(self):
        fill = capture.color_rgb("#25272b")
        border = capture.color_rgb("#ffffff18", fill)
        self.assertNotEqual(border, capture.color_rgb("#ffffff18", (23, 25, 29)))
        pixels = card_pixels(400, 300, (23, 25, 29), fill, border, self.box)
        card = capture.find_menu_card(pixels, 0, self.expected(), 1)
        self.assertEqual(card, {"left": 100, "right": 300, "top": 50, "width": 200})

    def test_card_fill_follows_the_product_fallback(self):
        self.assertEqual(capture.menu_card_fill({"background": "#17191d", "surface": "#202226"}),
                         capture.color_rgb("#202226"))
        self.assertEqual(capture.menu_card_fill({"background": "#17191d", "surface": "#202226", "card": "#25272b"}),
                         capture.color_rgb("#25272b"))
        self.assertEqual(capture.menu_card_fill({"background": "#17191d", "card": None}), (23, 25, 29))

    def test_card_with_a_wrong_border_is_rejected(self):
        fill = capture.color_rgb("#25272b")
        for wrong in ((45, 47, 50), (90, 20, 20)):  # blended over the background; arbitrary colour
            pixels = card_pixels(400, 300, (23, 25, 29), fill, wrong, self.box)
            self.assertIsNone(capture.find_menu_card(pixels, 0, self.expected(), 1), wrong)

    def test_card_width_prefers_the_method_then_the_literal_then_raises(self):
        literal = 'x.id("jira-header-menu").w(184).rounded(8)'
        method = "  headerMenuWidth() { return this.width < 400 ? 160 : 184; }\n"
        self.assertEqual(capture.menu_card_width_expression(literal), "184")
        self.assertEqual(capture.menu_card_width_expression(method + 'x.id("jira-header-menu").w(this.headerMenuWidth())'),
                         "this.headerMenuWidth()")
        # One source of truth: the literal is ignored once the method exists.
        self.assertEqual(capture.menu_card_width_expression(method + literal), "this.headerMenuWidth()")
        with self.assertRaisesRegex(RuntimeError, "headerMenuWidth"):
            capture.menu_card_width_expression('x.id("jira-header-menu").w(this.menuWidth()).rounded(8)')
        with self.assertRaisesRegex(RuntimeError, "headerMenuWidth"):
            capture.menu_card_width_expression("no menu here")

    def test_no_second_width_constant_remains(self):
        self.assertNotIn("cardWidth:184", Path(capture.__file__).read_text())


class MenuCloseCheckTests(unittest.TestCase):
    card = {"left": 1, "right": 2, "top": 3, "width": 1}

    def test_close_passes_only_after_an_open_card_was_seen(self):
        self.assertTrue(capture.menu_close_check(self.card, None)[0])

    def test_close_fails_when_no_card_was_seen_open(self):
        passed, detail = capture.menu_close_check(None, None)
        self.assertFalse(passed)
        self.assertFalse(detail["openBefore"])

    def test_close_fails_when_the_card_is_still_there(self):
        self.assertFalse(capture.menu_close_check(self.card, self.card)[0])


BACKGROUND, CHROME, WINDOW = (23, 25, 29), (16, 17, 20), (0, 0, 0)
ROW_COLORS = {"border": "#ffffff18", "chrome": "#101114", "background": "#17191d",
              "surface": "#17191d", "card": "#25272b"}
ROW_ITEM = {"font": 13, "width": 360, "height": 660, "x": 126, "y": 256}


def row_menu_frame(left=126, right=310, top=256, bottom=494, clip_x=None, clip_y=None, band=True):
    """A 1x frame: 360pt panel with a header, then a bordered card with a highlight band."""
    fill = capture.color_rgb("#25272b")
    border = capture.color_rgb("#ffffff18", fill)
    width, height = 420, 700
    pixels = [[WINDOW if x >= 360 else (CHROME if y < 40 else BACKGROUND) for x in range(width)]
              for y in range(height)]
    for y in range(top, bottom + 1):
        for x in range(left, right + 1):
            if y >= height or (clip_x is not None and x > clip_x) or (clip_y is not None and y > clip_y):
                continue
            edge = x in (left, right) or y in (top, bottom)
            pixels[y][x] = border if edge or (band and 300 <= y <= 324 and left + 4 <= x <= right - 4) else fill
    return width, height, lambda x, y: pixels[y][x]


def row_menu_evidence(**changes):
    evidence = {"ok": True, "width": 360, "height": 660, "presentation": "stack", "uiFont": 13,
                "listVisible": True, "menu": {"key": "DEMO-1", "x": 126, "y": 256},
                "painted": {"key": "DEMO-1", "x": 126, "y": 256}, "rowMenuWidth": 184,
                "colors": ROW_COLORS}
    evidence.update(changes)
    return evidence


class RowMenuPixelTests(unittest.TestCase):
    def problems(self, pixels, **changes):
        return capture.row_menu_card_problems(pixels, row_menu_evidence(**changes), ROW_ITEM)[0]

    def test_complete_card_passes(self):
        problems, measured = capture.row_menu_card_problems(row_menu_frame(), row_menu_evidence(), ROW_ITEM)
        self.assertEqual(problems, [])
        self.assertEqual((measured["left"], measured["right"], measured["top"], measured["bottom"]),
                         (126, 310, 256, 494))

    def test_source_track_does_not_end_the_header(self):
        width, height, pixel = row_menu_frame()

        def with_source_track(x, y):
            return BACKGROUND if 165 <= x < 265 and 1 <= y < 39 else pixel(x, y)

        self.assertEqual(self.problems((width, height, with_source_track)), [])

    def test_interior_hairline_is_not_the_bottom_border(self):
        width, height, pixel = row_menu_frame()
        border = pixel(126, 256)

        def with_hairline(x, y):
            return border if y == 328 and 126 <= x <= 310 else pixel(x, y)

        problems, measured = capture.row_menu_card_problems(
            (width, height, with_hairline), row_menu_evidence(), ROW_ITEM)
        self.assertFalse(problems)
        self.assertEqual(measured["bottom"], 494)

    def test_card_clipped_at_its_own_width_from_the_panel_edge_fails(self):
        # The 0.18.0 bug: the scroll box cut the card at x = its own width (184).
        problems = self.problems(row_menu_frame(clip_x=184))
        self.assertTrue(any("right border missing" in item for item in problems), problems)

    def test_card_clipped_at_the_bottom_fails(self):
        # The highlight band must not be mistaken for a bottom border.
        problems = self.problems(row_menu_frame(clip_y=400))
        self.assertTrue(any("bottom border missing" in item for item in problems), problems)

    def test_card_running_past_the_panel_fails(self):
        problems = self.problems(row_menu_frame(top=500, bottom=738), menu={"x": 126, "y": 500})
        self.assertTrue(problems, problems)

    def test_wrong_width_fails(self):
        problems = self.problems(row_menu_frame(right=300))
        self.assertTrue(any("painted width" in item or "right border" in item for item in problems), problems)

    def test_card_at_another_position_fails(self):
        self.assertTrue(self.problems(row_menu_frame(left=26, right=210)))

    def test_missing_card_or_evidence_fails(self):
        self.assertTrue(self.problems(row_menu_frame(left=2, right=3, top=2, bottom=3)))
        self.assertTrue(capture.row_menu_card_problems(row_menu_frame(), {}, ROW_ITEM)[0])
        self.assertTrue(self.problems(row_menu_frame(), rowMenuWidth=0))

    def test_in_app_evidence_must_name_the_open_painted_menu(self):
        self.assertEqual(capture.row_menu_evidence_problems(row_menu_evidence(), ROW_ITEM), [])
        for change in ({"ok": False}, {"menu": None}, {"painted": None}, {"listVisible": False},
                       {"presentation": "card"}, {"uiFont": 20}, {"width": 300},
                       {"menu": {"x": 8, "y": 256}}):
            self.assertTrue(capture.row_menu_evidence_problems(row_menu_evidence(**change), ROW_ITEM), change)


class RowMenuRunTests(unittest.TestCase):
    """capture_row_menus with a mocked host: no app, no pointer, no helper."""

    def run_capture(self, frame, write_evidence=True):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)

        def fake_run(args, **kwargs):
            if "layout.switch" in args and write_evidence:
                font = 13 if "13" in args[-1] else 20
                item = next(entry for entry in capture.ROW_MENU_EVIDENCE if entry["font"] == font)
                (root / f"row-menu-evidence-{font}.json").write_text(json.dumps(row_menu_evidence(
                    width=item["width"], uiFont=font, menu={"x": item["x"], "y": item["y"]},
                    rowMenuWidth=184)))
            return None

        item = dict(ROW_ITEM)
        with patch.object(capture, "ROW_MENU_EVIDENCE", (item,)), \
                patch.object(capture.subprocess, "run", side_effect=fake_run), \
                patch.object(capture, "app_status", return_value={}), \
                patch.object(capture, "capture_mode_frame"), \
                patch.object(capture, "bmp_pixels", return_value=frame), \
                patch.object(capture, "native_input_tool", side_effect=AssertionError("helper")), \
                patch.object(capture.time, "sleep"), \
                contextlib.redirect_stdout(io.StringIO()):
            return capture.capture_row_menus("app", {}, root, root, root)

    def test_complete_frame_passes_without_the_pointer(self):
        results, failures = self.run_capture(row_menu_frame())
        self.assertEqual(failures, [])
        self.assertTrue(results["13"]["ok"])

    def test_clipped_frame_is_a_failure(self):
        results, failures = self.run_capture(row_menu_frame(clip_x=184))
        self.assertEqual(failures, ["row-menu-13"])
        self.assertFalse(results["13"]["ok"])

    def test_missing_evidence_is_a_failure_not_a_pass(self):
        results, failures = self.run_capture(row_menu_frame(), write_evidence=False)
        self.assertEqual(failures, ["row-menu-13"])
        self.assertIn("did not complete", " ".join(results["13"]["problems"]))

    def test_failures_reach_ok_and_complete(self):
        for no_pointer in (False, True):
            verification = capture.finalize_verification({"ok": True}, ["row-menu-13"], no_pointer)
            self.assertFalse(verification["ok"])
            self.assertFalse(verification["complete"])
            self.assertEqual(verification["modeFailures"], ["row-menu-13"])

    def test_run_is_wired_outside_the_pointer_gate_and_menu_only_names_it(self):
        import inspect
        source = inspect.getsource(capture.capture_app)
        call = "capture_row_menus(app, env, home, output_dir, base)"
        self.assertIn(call, source)
        self.assertIn("row_menu_failures", source)
        self.assertIn('"rowMenus": row_menus', source)
        line = next(item for item in source.splitlines() if call in item)
        self.assertNotIn("no_pointer", line)
        self.assertNotIn(call, inspect.getsource(capture.menu_evidence_or_skip))
        self.assertIn("row context menus", capture.MENU_ONLY_SKIPPED)


class RowMenuFixtureSourceTests(unittest.TestCase):
    source = Path(capture.__file__).read_text()

    def fixture(self):
        start = self.source.index("  rowMenuEvidence(cx) {")
        return self.source[start:self.source.index("  renderGuard(...args)", start)]

    def test_offset_is_far_from_the_panel_origin(self):
        for item in capture.ROW_MENU_EVIDENCE:
            self.assertGreaterEqual(item["x"], 100)
            self.assertGreaterEqual(item["y"], 200)
        self.assertEqual([item["font"] for item in capture.ROW_MENU_EVIDENCE], [13, 20])

    def test_fixture_uses_the_product_open_path_in_a_task(self):
        body = self.fixture()
        self.assertIn("cx.spawn(async cx =>", body)
        self.assertIn("this.openRowContextMenu(key,this.issueContext(),", body)
        self.assertIn("fixture.x*scale", body)
        self.assertNotIn("this.rowContextMenu=", body.replace(" ", ""))

    def test_fixture_opens_no_url_and_writes_no_clipboard(self):
        body = self.fixture()
        for word in ("open_url", "openIssue", "clipboard", "copy(", "runRowContextAction", "refresh("):
            self.assertNotIn(word, body)
        self.assertNotIn("on_mouse", body)


class AnimatedFrameTests(unittest.TestCase):
    def test_animated_frame_list_is_exact(self):
        self.assertEqual(sorted(capture.ANIMATED_FRAMES), sorted([
            "search-loading.png", "my-work-refreshing.png", "app-refreshing.png",
            "app-loading.png", "app-refreshing-large.png"]))

    def test_only_the_five_layouts_are_frozen(self):
        frozen = sorted(name for name, target in capture.capture_targets(Path("/x"))
                        if capture.animated_frame_name(name) in capture.ANIMATED_FRAMES)
        self.assertEqual(frozen, ["peek-loading", "peek-my-work-refreshing", "peek-refreshing",
                                  "peek-refreshing-large", "peek-search-loading"])

    def test_fixture_overrides_exist_in_the_disposable_copy_only(self):
        source = Path(capture.__file__).read_text()
        self.assertIn("pulseLoading(el, ...args) { return props()?.freezeAnimation ? el", source)
        self.assertIn("props()?.freezeAnimation && options.spin ? {...options, spin: false}", source)
        self.assertNotIn("freezeAnimation", (Path(capture.__file__).parents[2] / "mods/jira-peek/main.js").read_text())

    def test_settled_frame_returns_the_first_repeat(self):
        frames = iter([b"a", b"b", b"b"])
        self.assertEqual(capture.settled_frame(lambda: next(frames), sleep=lambda _: None), b"b")

    def test_unfrozen_frame_that_never_settles_still_raises(self):
        counter = iter(range(100))
        with self.assertRaisesRegex(RuntimeError, "did not settle"):
            capture.settled_frame(lambda: str(next(counter)).encode(), sleep=lambda _: None)

    def test_frozen_frame_settles_unchanged_loop(self):
        self.assertEqual(capture.settled_frame(lambda: b"static", sleep=lambda _: None), b"static")


class NoPointerTests(unittest.TestCase):
    def test_no_pointer_never_touches_the_helper_and_records_the_skip(self):
        with patch.object(capture, "native_input_tool", side_effect=AssertionError("helper")) as tool, \
                patch.object(capture, "capture_menu_evidence", side_effect=AssertionError("menu")) as menu:
            menus, failures = capture.menu_evidence_or_skip(True, "app", {}, None, Path("."), Path("."), Path("."))
        tool.assert_not_called()
        menu.assert_not_called()
        self.assertEqual(menus["status"], "not run")
        self.assertEqual(failures, [])

    def test_pointer_run_still_uses_menu_evidence(self):
        with patch.object(capture, "capture_menu_evidence", return_value=({"360": {}}, [])) as menu:
            self.assertEqual(capture.menu_evidence_or_skip(False, 1, 2, 3, 4, 5, 6), ({"360": {}}, []))
        menu.assert_called_once()

    def test_no_pointer_run_is_not_complete(self):
        verification = capture.finalize_verification({"ok": True}, [], True)
        self.assertFalse(verification["complete"])
        self.assertEqual(verification["skippedChecks"], list(capture.POINTER_CHECKS))
        full = capture.finalize_verification({"ok": True}, [], False)
        self.assertTrue(full["complete"])
        self.assertEqual(full["skippedChecks"], [])

    def test_failures_are_never_complete_with_the_pointer_on(self):
        verification = capture.finalize_verification({"ok": True}, ["menu-360"], False)
        self.assertFalse(verification["ok"])
        self.assertFalse(verification["complete"])

    def test_failures_are_never_complete_with_no_pointer(self):
        verification = capture.finalize_verification({"ok": True}, ["title-headers"], True)
        self.assertFalse(verification["ok"])
        self.assertFalse(verification["complete"])

    def test_reduced_diagnostic_run_names_its_omitted_checks(self):
        verification = capture.finalize_verification(
            {"ok": True, "nativeAcceptance": False,
             "omittedChecks": ["Linked Issues replacement focus", "Fields invalidation focus"]}, [], False)
        self.assertTrue(verification["ok"])
        self.assertFalse(verification["complete"])
        self.assertEqual(verification["skippedChecks"],
                         ["Linked Issues replacement focus", "Fields invalidation focus"])

    def test_diagnostic_flag_alone_is_never_complete(self):
        self.assertFalse(capture.finalize_verification({"ok": True, "nativeAcceptance": False}, [], False)["complete"])

    def test_missing_or_non_true_ok_is_not_ok(self):
        for value in ({}, {"ok": None}, {"ok": "yes"}, {"ok": False}):
            verification = capture.finalize_verification(dict(value), [], False)
            self.assertFalse(verification["ok"], value)
            self.assertFalse(verification["complete"], value)

    def test_only_a_clean_full_run_is_complete(self):
        verification = capture.finalize_verification({"ok": True}, [], False)
        self.assertTrue(verification["ok"])
        self.assertTrue(verification["complete"])
        self.assertEqual(verification["skippedChecks"], [])

    def test_menu_only_run_is_never_complete(self):
        self.assertFalse(capture.menu_only_verification({"menus": {}}, [])["complete"])
        self.assertTrue(capture.menu_only_verification({"menus": {}}, [])["ok"])
        self.assertTrue(capture.menu_only_verification({"menus": {}}, [])["skippedChecks"])

    def test_other_failures_still_fail_a_no_pointer_run(self):
        verification = capture.finalize_verification({"ok": True}, ["title-headers"], True)
        self.assertFalse(verification["ok"])
        self.assertEqual(verification["modeFailures"], ["title-headers"])

    def test_frozen_frames_are_recorded(self):
        verification = capture.finalize_verification({}, [], False, ["app-loading.png"])
        self.assertEqual(verification["animationFrozen"]["frames"], ["app-loading.png"])
        self.assertNotIn("animationFrozen", capture.finalize_verification({}, [], False))

    def run_main(self, *argv):
        error = io.StringIO()
        with patch.object(capture.sys, "argv", ["capture.py", *argv]), \
                patch.object(capture, "capture_app") as app, \
                patch.object(capture, "keyboard_entry") as keyboard, \
                contextlib.redirect_stderr(error):
            try:
                capture.main()
                code = 0
            except SystemExit as exit_:
                code = exit_.code
        return code, error.getvalue(), app, keyboard

    def test_contradictory_flag_combinations_fail_clearly(self):
        for argv, message in ((("--no-pointer", "--menu-check", "--output-dir", "/x"), "--menu-check"),
                              (("--no-pointer", "--keyboard-entry", "--output-dir", "/x"), "--keyboard-entry"),
                              (("--no-pointer",), "--output-dir")):
            code, error, app, keyboard = self.run_main(*argv)
            self.assertEqual(code, 2, argv)
            self.assertIn(message, error)
            app.assert_not_called()
            keyboard.assert_not_called()

    def test_valid_no_pointer_reaches_capture_app(self):
        code, _, app, _ = self.run_main("--no-pointer", "--output-dir", "/x")
        self.assertEqual(code, 0)
        self.assertTrue(app.call_args.kwargs["no_pointer"])


ROOT = Path(__file__).resolve().parents[1]


class FocusLossTests(unittest.TestCase):
    def test_wait_timeout_names_the_failing_step(self):
        error = "Timed out waiting for native state at step 7 (setup input focus after mount)"
        self.assertEqual(capture.wait_timeout_step(error), "step 7 (setup input focus after mount)")
        self.assertEqual(capture.wait_timeout_step("Timed out waiting for native state at step 3"), "step 3")
        self.assertIsNone(capture.wait_timeout_step("Native request failed"))

    def test_focus_loss_message_carries_the_step(self):
        message = capture.focus_loss_message("step 7 (x)")
        self.assertTrue(message.startswith("isolated window lost focus; keep input idle and retry"))
        self.assertIn("step 7 (x)", message)

    def test_timeout_reports_focus_loss_only_when_another_app_is_frontmost(self):
        error = "Timed out waiting for native state at step 2 (a)"
        self.assertIn(capture.FOCUS_LOSS_MESSAGE,
                      capture.timeout_failure_message(error, "step 2 (a)", 999, 123))
        self.assertEqual(capture.timeout_failure_message(error, "step 2 (a)", 123, 123), error)

    def test_unknown_focus_state_is_never_called_a_focus_loss(self):
        self.assertEqual(capture.timeout_failure_message("generic timeout", "step 1", None, 123), "generic timeout")

    def test_helper_reports_no_frontmost_app_as_unknown(self):
        done = subprocess.CompletedProcess([], 0, stdout="-1\n", stderr="")
        with patch.object(capture.sys, "platform", "darwin"), \
                patch.object(capture, "native_input_tool", return_value="tool"), \
                patch.object(capture.subprocess, "run", return_value=done):
            self.assertIsNone(capture.frontmost_pid(None))

    def test_native_failure_message_ignores_unrelated_errors_without_probing(self):
        with patch.object(capture, "frontmost_pid", side_effect=AssertionError("probed")):
            self.assertEqual(capture.native_failure_message("Setup failed", None, 1), "Setup failed")

    def test_native_failure_message_uses_the_wait_step(self):
        with patch.object(capture, "frontmost_pid", return_value=55):
            message = capture.native_failure_message(
                "Timed out waiting for native state at step 4 (deferred toolbar focus)", None, 1)
        self.assertIn(capture.FOCUS_LOSS_MESSAGE, message)
        self.assertIn("step 4 (deferred toolbar focus)", message)

    def test_missing_result_file_is_attributed_to_the_integration_sequence(self):
        with patch.object(capture, "frontmost_pid", return_value=55):
            message = capture.native_failure_message("Native async integration check did not complete", None, 1)
        self.assertIn("integration sequence", message)

    def test_helper_can_read_the_frontmost_application(self):
        self.assertIn('case "frontmost": frontmost()', capture.NATIVE_INPUT_HELPER)


class InteractionExpectationTests(unittest.TestCase):
    markdown = "\n\n".join(["# ABC-2 \u2014 Keep catalog filters", "https://jira.example.test/browse/ABC-2",
                             "- **Status:** Open"])

    def test_clipboard_markdown_must_name_key_title_and_url(self):
        self.assertEqual(capture.markdown_clipboard_problems(self.markdown, "ABC-2", "Keep catalog filters"), [])

    def test_clipboard_rejects_empty_wrong_issue_and_missing_url(self):
        self.assertEqual(capture.markdown_clipboard_problems("  ", "ABC-2", "T"), ["clipboard is empty"])
        self.assertTrue(capture.markdown_clipboard_problems(self.markdown, "ABC-3", "Keep catalog filters"))
        self.assertTrue(capture.markdown_clipboard_problems("# ABC-2 \u2014 T\n\nbody", "ABC-2", "T"))
        self.assertTrue(capture.markdown_clipboard_problems(None, "ABC-2", "T"))

    def test_clipboard_rejects_an_unchanged_sentinel_and_oversized_text(self):
        self.assertTrue(capture.markdown_clipboard_problems("fictional-clipboard-sentinel", "ABC-2", "T"))
        huge = self.markdown + "x" * capture.MARKDOWN_LIMIT
        self.assertIn("document exceeds the 262,144-character bound",
                      capture.markdown_clipboard_problems(huge, "ABC-2", "Keep catalog filters"))

    def test_release_notes_url_is_the_one_documented_request(self):
        url = "https://github.com/hilmimuktitama/herdr-app-jira-peek/releases/tag/v0.20.0"
        self.assertEqual(capture.expected_release_notes_url("0.20.0"), url)
        self.assertEqual(capture.release_notes_problems([url], "0.20.0"), [])
        for requests in ([], [url, url], ["https://example.test/"], None, [url + "x"]):
            self.assertTrue(capture.release_notes_problems(requests, "0.20.0"), requests)

    def test_release_notes_prefix_matches_the_shipped_constant(self):
        source = (ROOT / "mods/jira-peek/main.js").read_text()
        self.assertIn(f'const RELEASE_NOTES_URL = "{capture.RELEASE_NOTES_URL_PREFIX}";', source)

    def test_pin_sequence_is_pin_unpin_pin_from_an_unpinned_start(self):
        self.assertEqual(capture.pin_sequence_problems(None, ["ABC-2", None, "ABC-2"], "ABC-2"), [])
        self.assertTrue(capture.pin_sequence_problems("ABC-2", ["ABC-2", None, "ABC-2"], "ABC-2"))
        self.assertTrue(capture.pin_sequence_problems(None, ["ABC-2", "ABC-2", "ABC-2"], "ABC-2"))
        self.assertTrue(capture.pin_sequence_problems(None, ["ABC-2"], "ABC-2"))

    def test_sweep_covers_the_region_right_to_left_then_top_to_bottom(self):
        points = capture.sweep_points(10, 20, 40, 20, 20, 20)
        self.assertEqual(points[:3], [(50, 20), (30, 20), (10, 20)])
        self.assertEqual(points[-1], (10, 40))
        self.assertTrue(all(10 <= x <= 50 and 20 <= y <= 40 for x, y in points))

    def test_terminal_link_gap_is_recorded_not_claimed(self):
        self.assertIn("not exercised natively", capture.TERMINAL_LINK_GAP)

    def test_latest_release_seed_is_opt_in_and_fixture_only(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp, patch.dict(capture.os.environ, {}, clear=False):
            capture.os.environ.pop("JIRA_PEEK_FIXTURE_LATEST_RELEASE", None)
            capture.seed_latest_release(tmp)
            self.assertFalse((Path(tmp) / "data").exists())
            capture.os.environ["JIRA_PEEK_FIXTURE_LATEST_RELEASE"] = "9.9.0"
            capture.seed_latest_release(tmp)
            seeded = json.loads((Path(tmp) / "data/jira-peek/latest-release.json").read_text())
            self.assertEqual(seeded, {"latest": "9.9.0", "checked": "2030-01-01"})

    def test_non_macos_interaction_run_fails_instead_of_passing(self):
        with patch.object(capture.sys, "platform", "linux"):
            result, failures = capture.capture_interaction_evidence(None, {}, None, Path("/x"), Path("/x"), Path("/x"), "a")
        self.assertFalse(result["ok"])
        self.assertEqual(failures, ["interaction"])
        self.assertEqual(result["terminalLinkPreview"]["status"], "not run")

    def test_interaction_flags_and_skips_are_honest(self):
        self.assertTrue(any("interaction" in item for item in capture.POINTER_CHECKS))
        verification = capture.interaction_only_verification({}, [])
        self.assertTrue(verification["ok"])
        self.assertFalse(verification["complete"])
        self.assertIn("integration sequence", verification["skippedChecks"])
        self.assertFalse(capture.interaction_only_verification({}, ["interaction"])["ok"])

    def test_interaction_check_cannot_combine_with_no_pointer(self):
        args = type("A", (), {"no_pointer": True, "menu_check": False, "keyboard_entry": False,
                              "interaction_check": True, "output_dir": "/x"})()
        self.assertIn("--interaction-check", capture.flag_conflicts(args))

    def test_pin_and_whats_new_are_the_only_tracked_controls(self):
        source = (ROOT / "docs/screenshots/capture.py").read_text()
        self.assertIn('["quick-pin","whats-new"].includes(id)', source)
        self.assertIn("if(!props()?.fixtureInteraction) return super.openReleaseNotes(cx);", source)

    def test_fixture_class_defines_each_method_once(self):
        # A later duplicate silently replaces the earlier method (the spin freeze for the
        # animated frames was lost this way); JavaScript raises no error for it.
        import ast
        import re
        from collections import Counter
        tree = ast.parse((ROOT / "docs/screenshots/capture.py").read_text())
        sources = [node.value for node in ast.walk(tree) if isinstance(node, ast.Constant)
                   and isinstance(node.value, str) and "class NativeCheck extends Panel" in node.value]
        self.assertEqual(len(sources), 1)
        body = sources[0][sources[0].index("class NativeCheck"):]
        names = re.findall(r"^  (?:async )?([A-Za-z_]\w*)\(", body, re.M)
        self.assertEqual([name for name, count in Counter(names).items() if count > 1], [])

    def test_button_override_keeps_the_animation_freeze_and_the_tracker(self):
        source = (ROOT / "docs/screenshots/capture.py").read_text()
        self.assertIn("props()?.freezeAnimation && options.spin", source)
        self.assertIn("return this.fixtureTrack(id, super.button(", source)

    def test_production_panel_has_no_fixture_hooks(self):
        for name in ("main.js", "model.js"):
            self.assertNotIn("fixtureInteraction", (ROOT / "mods/jira-peek" / name).read_text())


class SelectionMenuTests(unittest.TestCase):
    def frame(self, width, height, changed=None):
        changed = changed or {}
        def pixel(x, y):
            return (255, 255, 255) if changed.get((x, y)) else (0, 0, 0)
        return (width, height, pixel)

    def test_quote_payload_blockquotes_each_line_then_names_the_key(self):
        self.assertEqual(capture.selection_quote_payload("one line", "ABC-2"), "> one line\n(ABC-2)")
        self.assertEqual(capture.selection_quote_payload("first\n\nlast", "ABC-2"),
                         "> first\n>\n> last\n(ABC-2)")
        self.assertEqual(capture.selection_quote_payload("  padded \r\n", "ABC-2"), "> padded\n(ABC-2)")

    def test_copy_payload_is_the_selected_text(self):
        self.assertEqual(capture.selection_copy_problems("partial text", "partial text"), [])
        self.assertTrue(capture.selection_copy_problems("other", "partial text"))
        self.assertTrue(capture.selection_copy_problems(None, "partial text"))
        self.assertTrue(capture.selection_copy_problems("", "partial text"))

    def test_quote_payload_must_match_and_name_the_key(self):
        text = "ive a secondary pre"
        self.assertEqual(capture.selection_quote_problems("> ive a secondary pre\n(ABC-2)", text, "ABC-2"), [])
        self.assertTrue(capture.selection_quote_problems("> ive a secondary pre", text, "ABC-2"))
        self.assertTrue(capture.selection_quote_problems("> ive a secondary pre\n(ABC-3)", text, "ABC-2"))
        self.assertTrue(capture.selection_quote_problems(None, text, "ABC-2"))

    def test_partial_selection_must_come_from_the_body_and_not_be_the_whole_block(self):
        description = "This fictional catalog supports two export plans.\nReading checkpoint 1. Preserve the category."
        self.assertEqual(capture.selection_partial_problems("catalog supports two", description, "Catalog exports"), [])
        self.assertTrue(capture.selection_partial_problems("ab", description))
        self.assertTrue(capture.selection_partial_problems("Catalog exports", description, "Catalog exports"))
        self.assertTrue(capture.selection_partial_problems("Not in the description at all", description))
        self.assertTrue(capture.selection_partial_problems(description, description))

    def test_changed_box_finds_the_painted_card_and_honours_a_region(self):
        before = self.frame(20, 20)
        after = self.frame(20, 20, {(x, y): True for x in range(4, 10) for y in range(5, 9)})
        box = capture.changed_bounding_box(before, after)
        self.assertEqual((box["left"], box["top"], box["right"], box["bottom"]), (2, 4, 10, 10))
        self.assertIsNone(capture.changed_bounding_box(before, before))
        elsewhere = {"left": 0, "top": 0, "right": 3, "bottom": 3}
        self.assertIsNone(capture.changed_bounding_box(before, after, region=elsewhere))
        with self.assertRaises(RuntimeError):
            capture.changed_bounding_box(before, self.frame(10, 20))

    def test_card_must_paint_at_the_press_and_not_over_the_docked_pane(self):
        card = {"left": 300, "top": 200, "right": 500, "bottom": 300, "count": 40, "sampled": 2}
        self.assertEqual(capture.menu_placement_problems(card, (305, 198), panel_left=240), [])
        self.assertTrue(capture.menu_placement_problems(card, (545, 198), panel_left=240))
        self.assertTrue(capture.menu_placement_problems(card, (305, 198), panel_left=340))
        self.assertTrue(capture.menu_placement_problems(None, (305, 198)))

    def test_edge_card_must_move_inside_the_frame(self):
        inside = {"left": 300, "top": 400, "right": 500, "bottom": 640}
        overflow = {"left": 300, "top": 500, "right": 700, "bottom": 700}
        self.assertEqual(capture.menu_clamp_problems(inside, (600, 430), (640, 660)), [])
        self.assertTrue(capture.menu_clamp_problems(overflow, (600, 430), (640, 660)))
        self.assertTrue(capture.menu_clamp_problems(None, (600, 430), (640, 660)))

    def test_layout_docks_the_shipped_panel_after_a_nonzero_origin(self):
        name, layout = capture.selection_menu_layout("terminal-address")
        self.assertGreater(capture.SELECTION_MENU_DOCK, 0)
        dock, column = layout["children"]
        self.assertEqual(dock["size"]["px"], capture.SELECTION_MENU_DOCK)
        panel = column["children"][0]
        self.assertEqual(panel["content"]["mod"], "jira-peek")
        self.assertEqual(panel["content"]["props"], {"fixtureSelectionMenu": True,
                                                     "source": "terminal-address",
                                                     "fixtureUiFontSize": 13})
        self.assertNotIn("demo", panel["content"]["props"])
        self.assertEqual(name, "peek-selection-menu")

    def test_selection_menu_check_needs_a_pointer_and_is_never_complete(self):
        args = type("A", (), {"no_pointer": True, "menu_check": False, "keyboard_entry": False,
                              "interaction_check": False, "selection_menu_check": True,
                              "output_dir": "/x"})()
        self.assertIn("--selection-menu-check", capture.flag_conflicts(args))
        with self.assertRaisesRegex(SystemExit, "selection-menu-check"):
            capture.capture_app(None, output_dir="/x", no_pointer=True, selection_menu_only=True)
        verification = capture.selection_menu_only_verification({}, [])
        self.assertTrue(verification["ok"])
        self.assertFalse(verification["complete"])
        self.assertIn("interaction", verification["skippedChecks"])
        self.assertFalse(capture.selection_menu_only_verification({}, ["selection menu"])["ok"])

    def test_fixture_records_the_payload_instead_of_the_shared_pasteboard(self):
        source = (ROOT / "docs/screenshots/capture.py").read_text()
        self.assertIn("if (!props()?.fixtureSelectionMenu) return super.copy(value, cx, ...rest);", source)
        self.assertIn('key === "write_to_clipboard" ? () => {}', source)
        self.assertIn("handleReaderSelectionChange(blockId, scope, selection, ...rest)", source)

    def test_production_panel_has_no_selection_fixture_hook(self):
        for name in ("main.js", "model.js"):
            self.assertNotIn("fixtureSelectionMenu", (ROOT / "mods/jira-peek" / name).read_text())


class ScreenshotHostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bundle = self.root / "Herdr.app"
        self.app = self.bundle / "Contents/MacOS/Herdr"
        self.app.parent.mkdir(parents=True)
        self.app.write_text("#!/bin/sh\nprintf 'herdr-app 0.1.15\\n'\n")
        self.app.chmod(0o755)
        self.info = self.bundle / "Contents/Info.plist"
        self.info.write_bytes(plistlib.dumps({"CFBundleShortVersionString": "0.1.15"}))

    def test_macos_prefers_desktop_bundle_over_stale_path(self):
        with patch.object(capture.sys, "platform", "darwin"), patch.object(capture, "desktop_binaries", return_value=[self.app]), patch.object(capture.shutil, "which") as which:
            self.assertEqual(capture.select_app_binary(), str(self.app.resolve()))
            which.assert_not_called()

    def test_setup_tls_fixture_is_local_and_honors_native_failure_control(self):
        home = self.root / 'fictional-app'
        home.mkdir()
        fixture = capture.setup_transport(self.root, home)
        self.addCleanup(fixture.close)
        code, account = fixture.request()
        self.assertEqual(code, 200)
        self.assertEqual(account['accountId'], 'fictional-native-reader')
        code, issue = fixture.request(path='/rest/api/3/issue/ABC-202')
        self.assertEqual(code, 200)
        self.assertEqual(issue['key'], 'ABC-202')
        (home / 'fixture-response.json').write_text(json.dumps({'mode': 'failure'}))
        self.assertEqual(fixture.request()[0], 401)
        before = len(fixture.calls)
        with self.assertRaises(OSError):
            fixture.request(authority='unroutable.example.invalid')
        self.assertEqual(len(fixture.calls), before)

    def test_explicit_binary_wins_and_resolves_symlinks(self):
        link = self.root / "explicit"
        link.symlink_to(self.app)
        with patch.object(capture, "desktop_binaries") as bundles:
            self.assertEqual(capture.select_app_binary(link), str(self.app.resolve()))
            bundles.assert_not_called()

    def test_ambiguous_bundles_require_explicit_choice(self):
        with patch.object(capture.sys, "platform", "darwin"), patch.object(capture, "desktop_binaries", return_value=[self.app, self.app]):
            with self.assertRaisesRegex(RuntimeError, "Multiple desktop bundles"):
                capture.select_app_binary()

    def test_path_fallback_without_desktop_bundle(self):
        with patch.object(capture.sys, "platform", "darwin"), patch.object(capture, "desktop_binaries", return_value=[]), patch.object(capture.shutil, "which", return_value=str(self.app)):
            self.assertEqual(capture.select_app_binary(), str(self.app.resolve()))

    def test_non_executable_fails_before_launch(self):
        self.app.chmod(0o644)
        with self.assertRaisesRegex(RuntimeError, "not executable"):
            capture.select_app_binary(self.app)

    def test_metadata_mismatch_is_not_reported_as_matching_host(self):
        self.info.write_bytes(plistlib.dumps({"CFBundleShortVersionString": "0.1.14"}))
        with self.assertRaisesRegex(RuntimeError, "versions differ"):
            capture.host_identity(str(self.app), os.environ.copy())

    def test_pending_update_is_rejected_before_startup_can_swap_app(self):
        self.bundle.with_name("Herdr.app.new.noindex").mkdir()
        with self.assertRaisesRegex(RuntimeError, "update is staged"):
            capture.host_identity(str(self.app), os.environ.copy())

    def test_same_version_binary_replacement_invalidates_evidence(self):
        expected = capture.host_identity(str(self.app), os.environ.copy())
        capture.verify_host_identity(str(self.app), os.environ.copy(), expected)
        self.app.write_text(self.app.read_text() + "# different executable, same version\n")
        with self.assertRaisesRegex(RuntimeError, "changed during native QA"):
            capture.verify_host_identity(str(self.app), os.environ.copy(), expected)


class KeyboardEntryOutcomeTests(unittest.TestCase):
    def test_full_pass_requires_entry_and_escape(self):
        outcome = capture.keyboard_outcome(True, True)
        self.assertTrue(outcome["ok"])
        self.assertTrue(outcome["entry_ok"])
        self.assertEqual(outcome["status"], "entry-and-escape-verified")
        self.assertTrue(outcome["entry"]["verified"])
        self.assertTrue(outcome["escape"]["verified"])
        self.assertIsNone(outcome["escape"]["blocker"])

    def test_blocked_escape_is_unverified_not_a_pass(self):
        outcome = capture.keyboard_outcome(True, False, "CGEventPostToPid denied")
        self.assertFalse(outcome["ok"])
        self.assertTrue(outcome["entry_ok"])
        self.assertEqual(outcome["status"], "entry-verified-escape-unverified")
        self.assertTrue(outcome["entry"]["verified"])
        self.assertFalse(outcome["escape"]["verified"])
        self.assertEqual(outcome["escape"]["blocker"], "CGEventPostToPid denied")

    def test_entry_failure_fails_the_run(self):
        outcome = capture.keyboard_outcome(False, False, "pane.go did not move focus")
        self.assertFalse(outcome["ok"])
        self.assertFalse(outcome["entry_ok"])
        self.assertEqual(outcome["status"], "entry-failed")
        self.assertFalse(outcome["entry"]["verified"])

    def test_missing_escape_blocker_stays_explicit(self):
        outcome = capture.keyboard_outcome(True, False)
        self.assertFalse(outcome["ok"])
        self.assertEqual(outcome["escape"]["blocker"], "Escape was not verified")


class KeyboardTargetTests(unittest.TestCase):
    app = "/Applications/Herdr.app/Contents/MacOS/Herdr"

    def test_isolated_process_is_the_only_target(self):
        command = capture.verify_escape_target(4242, self.app, {4242: self.app}, set())
        self.assertEqual(command, self.app)

    def test_existing_herdr_process_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "another Herdr process"):
            capture.verify_escape_target(4242, self.app, {4242: self.app}, {4242})

    def test_other_executable_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "not the selected isolated host"):
            capture.verify_escape_target(4242, self.app, {4242: "/tmp/Herdr"}, set())

    def test_missing_process_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "is not running"):
            capture.verify_escape_target(4242, self.app, {}, set())

    def test_ps_prose_naming_herdr_is_not_a_process(self):
        output = (" 4242 /Applications/Herdr.app/Contents/MacOS/Herdr\n"
                  " 9001 opencode --prompt 'Herdr migration notes'\n"
                  " 9002 herdr-app status\n")
        self.assertEqual(capture.herdr_process_ids(output), {4242, 9002})


class GalleryTests(unittest.TestCase):
    sheet = json.dumps({"theme": "graphite", "options": {"pane_gaps": {"default": "off"}}, "children": [
        {"id": "sidebar", "type": "column"},
        {"id": "sheet", "children": [
            {"id": "panel", "type": "column", "hidden": True,
             "children": [{"id": "panel-body", "type": "stack"}]},
            {"id": "jira-peek", "type": "column", "hidden": True, "children": [
                {"id": "jira-peek-view", "content": {"mod": "jira-peek", "props": {"bare": True}}}]},
        ]},
    ]})

    def test_public_gallery_is_four_images_with_stock_sheet_heroes(self):
        targets = capture.capture_targets()
        self.assertEqual([target.name for _, target in targets],
                         ["preview.png", "app-light.png", "app-help.png", "app-short.png"])
        self.assertEqual([name for name, _ in targets[:2]],
                         [name for name, _, _ in capture.GALLERY_SHEET])
        self.assertEqual([theme for _, theme, _ in capture.GALLERY_SHEET], ["graphite", "paper"])

    def test_qa_output_keeps_the_docked_demo_frames(self):
        names = [name for name, _ in capture.capture_targets(Path("/x"))]
        self.assertEqual(names[:2], ["peek-demo", "peek-light"])
        self.assertFalse({name for name, _, _ in capture.GALLERY_SHEET} & set(names))

    def test_gallery_shows_both_host_panel_and_peek(self):
        layout = capture.gallery_variant(self.sheet, "paper")
        self.assertEqual(layout["theme"], "paper")
        self.assertEqual(layout["options"]["pane_gaps"]["default"], capture.GALLERY_GAP)
        self.assertFalse(capture.find_layout_node(layout, "panel")["hidden"])
        self.assertFalse(capture.find_layout_node(layout, "jira-peek")["hidden"])
        self.assertTrue(capture.find_layout_node(layout, "sidebar")["hidden"])

    def test_host_without_a_sheet_fails_before_publishing(self):
        with self.assertRaisesRegex(RuntimeError, "no public image"):
            capture.require_gallery_sheet(json.dumps({"id": "work"}))
        capture.require_gallery_sheet(self.sheet)

    def test_transcript_tells_the_demo_story_without_local_identity(self):
        text = "\n".join(capture.GALLERY_TRANSCRIPT)
        demo = (capture.ROOT / "mods/jira-peek/demo.js").read_text()
        for key in ("DEMO-1042", "DEMO-1038", "DEMO-1026", "DEMO-1019"):
            self.assertIn(key, text)
            self.assertIn(key, demo)
        self.assertNotRegex(text, r"/Users/|/home/|/private/|@")

    def test_gallery_project_is_a_fictional_repository_with_changes(self):
        import subprocess
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw) / "Catalog"
            folder.mkdir()
            env = {**os.environ, "HOME": raw, "XDG_CONFIG_HOME": raw}
            capture.create_gallery_project(folder, env)

            def git(*args):
                return subprocess.check_output(["git", "-C", str(folder), *args], text=True).splitlines()

            self.assertEqual(git("branch", "--show-current"), [capture.GALLERY_BRANCH])
            self.assertEqual(git("log", "--format=%an <%ae>"), ["Alex Example <alex@example.test>"])
            self.assertEqual(sorted(line.split()[-1] for line in git("status", "--short")),
                             sorted(capture.GALLERY_EDITS))


class InputReceiverEnvironmentTests(unittest.TestCase):
    def test_receiver_reads_home_from_argv_not_environment(self):
        import pty, subprocess, sys, time
        receiver = Path(capture.__file__).resolve().parent / "input-receiver.py"
        env = {k: v for k, v in os.environ.items() if k != "HERDR_APP_HOME"}
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            master, slave = pty.openpty()
            process = subprocess.Popen([sys.executable, str(receiver), str(home)], stdin=slave,
                                       stdout=slave, stderr=subprocess.PIPE, env=env)
            try:
                deadline = time.monotonic() + 10
                while not (home / "fixture-receiver-ready").exists() and time.monotonic() < deadline:
                    self.assertIsNone(process.poll(), "receiver exited without HERDR_APP_HOME")
                    time.sleep(.05)
                self.assertTrue((home / "fixture-receiver-ready").exists())
            finally:
                process.kill()
                process.wait()
                process.stderr.close()
                os.close(master)
                os.close(slave)

    def test_every_launch_site_passes_the_home(self):
        source = Path(capture.__file__).read_text()
        self.assertEqual(source.count("input-receiver.py"), 4)
        for line in source.splitlines():
            if "input-receiver.py" in line and "# " not in line.split("input-receiver.py")[0]:
                self.assertIn("home", line)


if __name__ == "__main__":
    unittest.main()
