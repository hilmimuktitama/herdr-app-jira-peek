#!/usr/bin/env python3
"""Capture native Herdr app frames using isolated, entirely fictional fixtures.

Requires herdr-app and hc; no Jira account or live session is used.
"""

import argparse
import contextlib
import hashlib
import importlib.util
import json
import math
import os
import platform
import plistlib
import re
from pathlib import Path
import shutil
import shlex
import struct
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
KEYBOARD_EVENT_LOG = "fixture-keyboard-events.jsonl"
# Native presentation evidence. Each entry is an exact panel size inside a
# fixture-only layout; the instrumented panel checks the shipped predicates and
# writes its measured geometry and assertions before Python captures the frame.
# 360x300 is a Card under the shipped 24u boundary, so the short Stack starts at
# the first Stack height at 360px, 312 (24u), still below the 26u title boundary.
MODE_EVIDENCE = (
    {"mode": "split", "width": 1120, "height": 700, "presentation": "split"},
    {"mode": "card", "width": 300, "height": 250, "presentation": "card"},
    {"mode": "guard", "width": 220, "height": 180, "presentation": "guard"},
    {"mode": "stack", "width": 360, "height": 624, "presentation": "stack"},
    {"mode": "stack-short", "width": 360, "height": 312, "presentation": "stack",
     "note": "360x300 is Card at 24u; 312 is the first Stack height at this width and is below the 26u title boundary."},
    {"mode": "stack-fields", "width": 360, "height": 624, "presentation": "stack"},
)
# Header More menu evidence. Each width gets a real native pointer press on the
# ellipsis, a captured frame, and a pixel read of the painted card. The fixture
# keeps the menu closed so the press proves the trigger is reachable.
MENU_EVIDENCE = (
    {"width": 360, "height": 660},
    {"width": 480, "height": 660},
    {"width": 530, "height": 660},
)
# Pointer-free row context menu evidence. The fixture opens the menu in code at
# a position far from the panel origin (a menu clipped at its own width from the
# left edge would otherwise look whole at x=0), then the pixels are read.
ROW_MENU_EVIDENCE = (
    {"font": 13, "width": 360, "height": 660, "x": 126, "y": 256},
    {"font": 20, "width": 562, "height": 660, "x": 197, "y": 302},
)
# Frames whose loading text or refresh glyph the panel animates (pulseLoading,
# button spin). The fixture renders exactly these frames static in the
# disposable copy so the byte-equal settle loop applies unchanged to all frames.
# Their pixels say nothing about the animation itself.
def layout_nodes(node):
    """Yield a layout node and all nested descendants. The herdr-app 0.1.20
    stock layout nests `main` inside `sheet`, so lookups cannot be top-level."""
    yield node
    for child in node.get("children", []):
        yield from layout_nodes(child)


def find_layout_node(layout, node_id):
    return next(node for node in layout_nodes(layout) if node.get("id") == node_id)


ANIMATED_FRAMES = (
    "search-loading.png", "my-work-refreshing.png", "app-refreshing.png",
    "app-loading.png", "app-refreshing-large.png",
)
ANIMATION_FROZEN_NOTE = ("Loading text and refresh glyph animation was frozen in the disposable "
                         "fixture copy for these frames only; they are not evidence of the animation.")
# Checks that need the native pointer; --no-pointer skips exactly these.
POINTER_CHECKS = ("header More menu (native pointer press, outside press, Escape)",
                  "interaction (pointer Pin/Unpin/Pin, Copy as Markdown clipboard, What's new URL)")
KEYBOARD_WRAPPER = '''
import Panel from "./panel.js";
import {appHome,props,readTextFile,writeTextFile} from "herdr";
export default class KeyboardFixture extends Panel {
  async record(kind, extra) {
    const home = appHome();
    // Never write unless the host resolved the disposable HERDR_APP_HOME.
    if (!this.fixtureExpectedHome || home !== this.fixtureExpectedHome) return;
    const path = home + "__EVENT_LOG__";
    try {
      const previous = await readTextFile(path);
      await writeTextFile(path, (previous || "") + JSON.stringify({kind,home,...extra}) + "\\n", previous);
    } catch (error) { this.fixtureKeyboardLogError = String(error); }
  }
  init(p,cx) {
    this.fixtureExpectedHome = props()?.fixtureAppHome || null;
    this.record("init", {expected:this.fixtureExpectedHome});
    return super.init(p,cx);
  }
  keyDown(event,cx,context) {
    this.record("key", {key:String(event?.key),keystroke:String(event?.keystroke)});
    return super.keyDown(event,cx,context);
  }
}
'''.replace("__EVENT_LOG__", "/" + KEYBOARD_EVENT_LOG)
NATIVE_INPUT_HELPER = r'''
import AppKit
import CoreGraphics
import Foundation

func number(_ value: String) -> Double { Double(value) ?? 0 }

func windowBounds(_ pid: Int32) {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let info = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { return }
    var best: (Double, Double, Double, Double) = (0, 0, 0, 0)
    for window in info {
        guard let owner = window[kCGWindowOwnerPID as String] as? Int, Int32(owner) == pid else { continue }
        guard let layer = window[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
        guard let bounds = window[kCGWindowBounds as String] as? [String: Any] else { continue }
        let x = bounds["X"] as? Double ?? 0
        let y = bounds["Y"] as? Double ?? 0
        let width = bounds["Width"] as? Double ?? 0
        let height = bounds["Height"] as? Double ?? 0
        if width * height > best.2 * best.3 { best = (x, y, width, height) }
    }
    guard best.2 > 0 && best.3 > 0 else { exit(4) }
    print("\(best.0) \(best.1) \(best.2) \(best.3)")
}

func activate(_ pid: Int32) {
    guard let app = NSRunningApplication(processIdentifier: pid) else { exit(2) }
    app.activate(options: [.activateIgnoringOtherApps])
    usleep(250000)
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
    if front != pid {
        FileHandle.standardError.write("frontmost \(front) is not \(pid)\n".data(using: .utf8)!)
        exit(3)
    }
    print("active")
}

func frontmost() {
    print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1)
}

func click(_ point: CGPoint) {
    func post(_ type: CGEventType) {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?
            .post(tap: .cghidEventTap)
    }
    CGWarpMouseCursorPosition(point)
    CGAssociateMouseAndMouseCursorPosition(1)
    usleep(60000)
    post(.mouseMoved)
    usleep(60000)
    post(.leftMouseDown)
    usleep(60000)
    post(.leftMouseUp)
    print("clicked")
}

func park(_ point: CGPoint) {
    CGWarpMouseCursorPosition(point)
    CGAssociateMouseAndMouseCursorPosition(1)
    // Warping alone can leave the host's hover tooltip open. A real moved
    // event clears the hover state without pressing anything.
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)?
        .post(tap: .cghidEventTap)
    print("parked")
}

func rightClick(_ point: CGPoint) {
    func post(_ type: CGEventType, _ button: CGMouseButton) {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)?
            .post(tap: .cghidEventTap)
    }
    CGWarpMouseCursorPosition(point)
    CGAssociateMouseAndMouseCursorPosition(1)
    usleep(60000)
    // The pointer move carries the left button, like a real move; only the
    // press and release carry the right button.
    post(.mouseMoved, .left)
    usleep(60000)
    post(.rightMouseDown, .right)
    usleep(60000)
    post(.rightMouseUp, .right)
    print("right-clicked")
}

// A drag selects text the way a person does: press, several moved events, release.
func drag(_ from: CGPoint, _ to: CGPoint) {
    func moved(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton) {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)?
            .post(tap: .cghidEventTap)
    }
    CGWarpMouseCursorPosition(from)
    CGAssociateMouseAndMouseCursorPosition(1)
    usleep(60000)
    moved(.mouseMoved, from, .left)
    usleep(60000)
    moved(.leftMouseDown, from, .left)
    usleep(60000)
    let steps = 8
    for step in 1...steps {
        let fraction = Double(step) / Double(steps)
        let point = CGPoint(x: from.x + (to.x - from.x) * fraction,
                            y: from.y + (to.y - from.y) * fraction)
        moved(.leftMouseDragged, point, .left)
        usleep(30000)
    }
    moved(.leftMouseUp, to, .left)
    print("dragged")
}

// Send one key to the isolated PID only (never a global, untargeted event).
func keys(_ pid: Int32, _ code: UInt16, _ shifted: Bool) {
    let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)!
    let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)!
    if shifted {
        down.flags = .maskShift
        up.flags = .maskShift
    }
    down.postToPid(pid)
    usleep(20000)
    up.postToPid(pid)
    print("posted=\(code)")
}

// 1 when the topmost window at the point belongs to `pid`, else 0. Used so a
// foreign window (an open prompt, another app) never silently swallows a press.
// Reads owner pids and rectangles only; never a title or window content.
func cover(_ pid: Int32, _ point: CGPoint) {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let windows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { print("0"); return }
    for window in windows {
        guard let layer = window[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
        guard let bounds = window[kCGWindowBounds as String] as? [String: Any] else { continue }
        let x = bounds["X"] as? Double ?? 0, y = bounds["Y"] as? Double ?? 0
        let width = bounds["Width"] as? Double ?? 0, height = bounds["Height"] as? Double ?? 0
        if point.x < x || point.x >= x + width || point.y < y || point.y >= y + height { continue }
        let owner = window[kCGWindowOwnerPID as String] as? Int ?? -1
        print(owner == Int(pid) ? "1" : "0")
        return
    }
    print("0")
}

func escape(_ pid: Int32) {
    let down = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: true)!
    let up = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: false)!
    down.postToPid(pid)
    usleep(20000)
    up.postToPid(pid)
    print("posted=53")
}

let args = CommandLine.arguments
guard args.count >= 2 else { exit(64) }
switch args[1] {
case "bounds": windowBounds(Int32(number(args[2])))
case "activate": activate(Int32(number(args[2])))
case "frontmost": frontmost()
case "click": click(CGPoint(x: number(args[2]), y: number(args[3])))
case "park": park(CGPoint(x: number(args[2]), y: number(args[3])))
case "rightclick": rightClick(CGPoint(x: number(args[2]), y: number(args[3])))
case "drag": drag(CGPoint(x: number(args[2]), y: number(args[3])),
                  CGPoint(x: number(args[4]), y: number(args[5])))
case "keys": keys(Int32(number(args[2])), UInt16(number(args[3])), number(args[4]) != 0)
case "cover": cover(Int32(number(args[2])), CGPoint(x: number(args[3]), y: number(args[4])))
case "escape": escape(Int32(number(args[2])))
default: exit(64)
}
'''
ESCAPE_HELPER = r'''
#include <ApplicationServices/ApplicationServices.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc != 2) {
        fprintf(stderr, "usage: post-escape PID\n");
        return 2;
    }
    long value = strtol(argv[1], NULL, 10);
    if (value <= 0) {
        fprintf(stderr, "invalid pid\n");
        return 2;
    }
    pid_t pid = (pid_t)value;
    fprintf(stderr, "accessibility=%s\n", AXIsProcessTrusted() ? "trusted" : "untrusted");
    CGEventRef down = CGEventCreateKeyboardEvent(NULL, 53, true);
    CGEventRef up = CGEventCreateKeyboardEvent(NULL, 53, false);
    if (!down || !up) {
        if (down) CFRelease(down);
        if (up) CFRelease(up);
        fprintf(stderr, "event-create-failed\n");
        return 3;
    }
    CGEventPostToPid(pid, down);
    usleep(20000);
    CGEventPostToPid(pid, up);
    CFRelease(down);
    CFRelease(up);
    fprintf(stderr, "posted=53\n");
    return 0;
}
'''


def setup_transport(base, home):
    """Production libcurl setup stays on a fictional-only HTTPS proxy."""
    spec = importlib.util.spec_from_file_location('native_setup_tls', ROOT / 'rust-backend/tests/lifecycle_acceptance_test.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    class NativeSetup(module.JiraTLSFixture):
        authority = 'fictional-peek.atlassian.net'
        email = 'reader@example.test'
        token = 'fictional_native_token'

        def response(self, path):
            control = home / 'fixture-response.json'
            response = json.loads(control.read_text()) if control.exists() else {}
            if response.get('mode') == 'slow':
                time.sleep(6)
            if response.get('mode') == 'failure':
                return 401, {'errorMessages': ['Fictional authentication failure']}
            if path.endswith('/myself'):
                return 200, {'accountId': 'fictional-native-reader', 'active': True}
            if '/comment?' in path:
                return 200, {'comments': [], 'startAt': 0, 'maxResults': 100, 'total': 0}
            if '/issue/bulkfetch' in path:
                return 200, {'issues': []}
            match = re.search(r'/issue/(ABC-[0-9]+)(?:[/?]|$)', path)
            if match:
                return 200, {'key': match[1], 'fields': {
                    'summary': 'Connection setup works inside Herdr', 'status': {'name': 'Open'},
                    'description': 'This issue and account are entirely fictional.'}}
            return 404, {'errorMessages': ['Unsupported fictional endpoint']}

    return NativeSetup(base / 'setup-tls')


def desktop_binaries():
    return [p / "Contents/MacOS/Herdr" for p in
            (Path("/Applications/Herdr.app"), Path.home() / "Applications/Herdr.app")]


def select_app_binary(binary=None):
    """Prefer the installed desktop on macOS over a potentially stale CLI link."""
    if binary is None and sys.platform == "darwin":
        available = [p for p in desktop_binaries() if p.is_file()]
        if len(available) > 1:
            raise RuntimeError("Multiple desktop bundles found; select one with --app-binary")
        binary = next(iter(available), None)
    binary = binary or shutil.which("herdr-app")
    if not binary:
        raise RuntimeError("herdr-app is required for native screenshots")
    path = Path(binary).expanduser().resolve(strict=True)
    if not path.is_file() or not os.access(path, os.X_OK):
        raise RuntimeError("Selected desktop binary is not executable")
    return str(path)


def host_identity(app, env):
    """Capture the executable itself, not just a version label or bundle plist."""
    path = Path(app)
    version = subprocess.check_output([app, "--version"], env=env, text=True, timeout=10).strip()
    if not version.startswith("herdr-app "):
        raise RuntimeError("Selected executable did not identify itself as herdr-app")
    identity = {"executable": str(path), "version": version,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    if path.parent.name == "MacOS" and path.parent.parent.name == "Contents":
        bundle = path.parent.parent.parent
        with (bundle / "Contents/Info.plist").open("rb") as stream:
            info = plistlib.load(stream)
        identity["bundle_version"] = info.get("CFBundleShortVersionString")
        if identity["bundle_version"] != version.removeprefix("herdr-app "):
            raise RuntimeError("Desktop bundle metadata and executable versions differ; finish the host update before QA")
        if any(bundle.with_name(bundle.name + suffix).exists() for suffix in (".new", ".new.noindex")):
            raise RuntimeError("Desktop update is staged; finish it before QA to avoid testing a different host")
    return identity


def verify_host_identity(app, env, expected):
    if host_identity(app, env) != expected:
        raise RuntimeError("Desktop executable changed during native QA; results cannot be attributed to the selected host")


def parse_process_table(output):
    """Parse `ps -o pid=,command=` without matching prose that names a host."""
    table = {}
    for line in output.splitlines():
        match = re.match(r"\s*(\d+)\s+(\S.*?)\s*$", line)
        if match:
            table[int(match.group(1))] = match.group(2)
    return table


def herdr_process_ids(output):
    ids = set()
    for pid, command in parse_process_table(output).items():
        executable = command.split()[0]
        if executable.endswith("/Contents/MacOS/Herdr") or Path(executable).name == "herdr-app":
            ids.add(pid)
    return ids


def verify_escape_target(pid, app, process_table, existing):
    """Return the target command only when it is the selected isolated host."""
    if pid in existing:
        raise RuntimeError(f"Escape target {pid} is another Herdr process; refusing to post")
    command = process_table.get(pid)
    if not command:
        raise RuntimeError(f"Escape target {pid} is not running; refusing to post")
    if command != app and not command.startswith(app + " "):
        raise RuntimeError(f"Escape target {pid} is not the selected isolated host: {command}")
    return command


def keyboard_outcome(entry_verified, escape_verified, escape_blocker=None):
    """Classify a keyboard run without turning a blocked Escape into a pass."""
    entry, escape = bool(entry_verified), bool(escape_verified)
    if escape:
        status, blocker = "entry-and-escape-verified", None
    elif entry:
        status, blocker = "entry-verified-escape-unverified", escape_blocker or "Escape was not verified"
    else:
        status, blocker = "entry-failed", escape_blocker
    return {
        "ok": entry and escape,
        "entry_ok": entry,
        "status": status,
        "entry": {"verified": entry},
        "escape": {"verified": escape, "blocker": blocker},
    }


def file_signature(path):
    try:
        stat = Path(path).stat()
    except FileNotFoundError:
        return {"exists": False}
    return {"exists": True, "mtime_ns": stat.st_mtime_ns, "size": stat.st_size}


def read_json_lines(path):
    path = Path(path)
    if not path.exists():
        return []
    records = []
    for line in path.read_text().splitlines():
        try:
            records.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return records


def app_status(app, env):
    result = subprocess.run([app, "status"], env=env, capture_output=True, text=True, timeout=5)
    if result.returncode:
        raise RuntimeError("herdr-app status failed: " + result.stderr.strip())
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError("herdr-app status returned no JSON: " + error.msg) from error


def wait_for_focus(app, env, expected, timeout=4):
    """Return the last focus value and every distinct observation."""
    seen, deadline = [], time.monotonic() + timeout
    while True:
        value = app_status(app, env).get("focused_pane")
        if not seen or seen[-1] != value:
            seen.append(value)
        if value == expected or time.monotonic() >= deadline:
            return value, seen
        time.sleep(.1)


def run_command(env, *args, check=False, timeout=30):
    result = subprocess.run(args, env=env, capture_output=True, text=True, timeout=timeout)
    if check and result.returncode:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError("Command failed: " + " ".join(map(str, args[:3])) + (": " + detail if detail else ""))
    return result


def minimum_stack_width(font):
    """Narrowest Stack width (28u) plus 2px headroom for rounding."""
    return 28 * font + 2


# The custom-header frame is a 562x624 Stack panel at UI font 20. Its fixture
# uses a one-line title, a one-line body and a Details comments block so the
# configured header grid paints inside the frame. In-app evidence must confirm
# that the last render called renderReaderFieldGrid.
TITLE_HEADERS = {
    "mode": "title-headers",
    "layout": "peek-title-headers",
    "frame": "title-headers.png",
    "width": minimum_stack_width(20),
    "height": 624,
    "font": 20,
    "presentation": "stack",
}


def animated_frame_name(layout_name):
    """Map a capture layout name such as peek-loading to its frame file name."""
    for name, target in capture_targets(Path(".")):
        if name == layout_name:
            return target.name
    return None


def settled_frame(take, attempts=8, pause=.15, sleep=time.sleep):
    """Return the first frame whose bytes equal the previous one, else raise."""
    previous = None
    for _ in range(attempts):
        current = take()
        if current == previous:
            return current
        previous = current
        sleep(pause)
    raise RuntimeError("Native demo frame did not settle; refusing to publish it")


def menu_card_width_expression(panel_source):
    """JS expression for the card width in the fixture evidence; exactly one source.

    Prefer the panel's headerMenuWidth() method (evaluated at render time). Only when
    it does not exist, use the numeric `.w(N)` literal. Raise when neither exists."""
    if re.search(r"^\s+headerMenuWidth\s*\(\s*\)\s*\{", panel_source, re.M):
        return "this.headerMenuWidth()"
    match = re.search(r'\.id\("jira-header-menu"\)\.w\((\d+)\)', panel_source)
    if match:
        return match.group(1)
    raise RuntimeError("The header menu width is neither a headerMenuWidth() method nor a numeric "
                       "literal in main.js; the fixture cannot record the real card width")


# A synthetic theme exercises host-derived colors and closely spaced surface
# tones without reading any theme or setting from the user's app home.
MATRIX_THEMES = ("graphite", "paper", "fixture-slate")
SLATE_THEME = {
    "background": "#27313a", "foreground": "#e2ebf0", "selection": "#445562",
    "colors": {"surface": "#2d3740", "input": "#35404a", "selected": "#435462",
               "hover": "#384854", "accent": "#87ddcd", "muted": "#bac9d3"},
    "ansi": ["#394854", "#ff9999", "#9bd8a9", "#ebca86", "#97caff", "#e2b4ec", "#8fded9", "#e2ebf0",
             "#8596a6", "#ffb0ad", "#b0efbf", "#ffe19b", "#acd7ff", "#f0caff", "#adf2ec", "#ffffff"],
}


# The two hero images show the stock host sheet, not a docked fixture panel.
# Gaps off is the stock default.
GALLERY_GAP = "off"
GALLERY_SHEET = (
    ("gallery-graphite", "graphite", ROOT / "preview.png"),
    ("gallery-paper", "paper", OUT / "app-light.png"),
)
# The fictional project in the gallery's Files pane. The terminal transcript and
# the panel's offline demo tell the same story about it.
GALLERY_BRANCH = "feature/preserve-filters"
GALLERY_FILES = {
    "README.md": "# Catalog\n\nA fictional product catalog.\n",
    "CHANGELOG.md": "# Changelog\n",
    "index.html": "<main id=\"catalog\"></main>\n",
    "package.json": '{"name": "catalog", "private": true}\n',
    "src/catalog.js": "export const catalog = [];\n",
    "src/filters.js": "export const filters = [];\n",
    "src/history.js": "export const history = [];\n",
    "src/thumbnails.js": "export const thumbnails = [];\n",
    "tests/filters.test.js": "// restores the category and price range\n",
}
GALLERY_EDITS = {
    "src/filters.js": "export const filters = [];\nexport const restore = saved => saved ?? filters;\n",
    "tests/filters.test.js": "// restores the category, price range and scroll position\n",
}
GALLERY_TRANSCRIPT = (
    "$ git log --oneline -4",
    "\x1b[33mf1a2b3c\x1b[0m DEMO-1042 Keep filters when navigating back",
    "\x1b[33ma2b3c4d\x1b[0m DEMO-1038 Add an empty-results state",
    "\x1b[33mb3c4d5e\x1b[0m DEMO-1026 Cache catalog thumbnails",
    "\x1b[33mc4d5e6f\x1b[0m DEMO-1019 Add keyboard navigation",
    "",
    "$ npm test -- filters",
    "",
    "  \x1b[32m✓\x1b[0m restores the selected category",
    "  \x1b[32m✓\x1b[0m restores the price range",
    "  \x1b[31m✗\x1b[0m restores the scroll position  (DEMO-1042)",
    "",
    "  2 passed, \x1b[31m1 failed\x1b[0m",
    "",
    "$ git status --short",
    " \x1b[31mM\x1b[0m src/filters.js",
    " \x1b[31mM\x1b[0m tests/filters.test.js",
    "",
    "$ ",
)


def capture_targets(output_dir=None):
    """Keep the public gallery small; explicit QA output retains every view."""
    captures = [(name, target) for name, _, target in GALLERY_SHEET] + [
        ("peek-help", OUT / "app-help.png"),
        ("peek-short", OUT / "app-short.png"),
    ]
    if output_dir is not None:
        # QA keeps the docked-panel demo and light frames; its sheet frames are
        # the separate sheet-*.png set.
        captures[:2] = [("peek-demo", ROOT / "preview.png"), ("peek-light", OUT / "app-light.png")]
        captures += [("peek-" + name, OUT / filename) for name, filename in (
            ("my-work", "my-work.png"), ("my-work-reader", "my-work-reader.png"),
            ("search", "search.png"), ("search-reader", "search-reader.png"),
            ("search-idle", "search-idle.png"), ("search-loading", "search-loading.png"), ("search-empty", "search-empty.png"), ("search-failure", "search-failure.png"), ("my-work-refreshing", "my-work-refreshing.png"), ("my-work-failure", "my-work-failure.png"),
            ("narrow", "app-narrow.png"), ("reader", "app-reader.png"),
            ("refreshing", "app-refreshing.png"), ("loading", "app-loading.png"),
            ("paused", "app-paused.png"), ("refreshing-large", "app-refreshing-large.png"),
            ("options", "app-options.png"), ("browse", "app-browse.png"),
            ("fields-picker", "fields-picker.png"), ("connection", "connection.png"),
            ("excluded", "filtered-result.png"), ("lookup", "direct-lookup.png"),
            ("title-300", "title-300.png"), ("title-360", "title-360.png"),
            ("title-420", "title-420.png"),
            ("title-379", "title-379.png"), ("title-380", "title-380.png"),
            ("title-499", "title-499.png"), ("title-500", "title-500.png"),
        )]
        captures.extend([("peek-alignment", OUT / "alignment-300.png"),
                         ("peek-alignment-wide", OUT / "alignment-420.png"),
                         ("peek-alignment-large", OUT / "alignment-large.png")])
        captures.append(("peek-sticky", OUT / "sticky-scrolled.png"))
        captures.extend(("peek-key-" + name, OUT / ("keys-" + name + ".png"))
                        for name in ("300", "360", "420", "font16", "font20"))
        captures.extend((f"peek-matrix-{appearance}-{width}-{font}", OUT / f"matrix-{appearance}-{width}-{font}.png")
                        for appearance in MATRIX_THEMES for font in (13, 16, 20)
                        for width in ((300, 360, 420) if font < 20 else (360, 420)))
        captures.extend((f"peek-spacing-{state}-{appearance}-{font}", OUT / f"spacing-{state}-{appearance}-{font}.png")
                        for state in ("collapsed", "expanded", "nested") for appearance in ("graphite", "paper") for font in (13, 20))
        captures.extend((f"peek-clear-{appearance}-{width}-{font}-{state}", OUT / f"clear-list-{appearance}-{width}-{font}-{state}.png")
                        for appearance in ("graphite", "paper")
                        for font in (13, 16, 20)
                        for width in ((300, 360, 420) if font < 20 else (360, 420, minimum_stack_width(20)))
                        for state in ("matches", "empty"))
        captures.extend((f"peek-clear-closed-{appearance}-{width}-{font}", OUT / f"clear-list-closed-{appearance}-{width}-{font}.png")
                        for appearance in ("graphite", "paper")
                        for font in (13, 20)
                        for width in ((300, 360, 420) if font == 13 else (360, 420, minimum_stack_width(20))))
        captures.append(("main-jira-peek", OUT / "app-toolbar.png"))
        captures.append(("workbench-jira-peek", OUT / "app-custom-toolbar.png"))
        captures = [(name, Path(output_dir) / target.name) for name, target in captures]
    return captures


def mode_layout(item):
    """Put one panel at an exact size in a fixture-only layout; the rest stays empty."""
    name = "peek-mode-" + item["mode"]
    return name, {
        "id": name + "-root", "type": "row", "theme": "graphite",
        "children": [{
            "id": name + "-column", "type": "column", "size": {"px": item["width"]},
            "children": [{
                "id": name + "-panel", "type": "block", "size": {"px": item["height"]},
                "content": {"mod": "jira-peek", "props": {
                    "demo": True, "modeEvidence": item["mode"],
                    "modeWidth": item["width"], "modeHeight": item["height"],
                    "modePresentation": item["presentation"]}},
            }],
        }],
    }


def menu_layout(item):
    """A closed header menu at an exact size; the native check presses More itself."""
    name = "peek-menu-" + str(item["width"])
    return name, {
        "id": name + "-root", "type": "row", "theme": "graphite",
        "children": [{
            "id": name + "-column", "type": "column", "size": {"px": item["width"]},
            "children": [{
                "id": name + "-panel", "type": "block", "size": {"px": item["height"]},
                "content": {"mod": "jira-peek", "props": {
                    "demo": True, "captureScreen": "menu",
                    "fixtureMenuEvidence": True,
                    "fixtureUiFontSize": 13,
                    "menuWidth": item["width"], "menuHeight": item["height"]}},
            }],
        }],
    }


def row_menu_layout(item):
    """An exact-size Stack panel whose fixture opens the row menu in code."""
    name = "peek-row-menu-" + str(item["font"])
    return name, {
        "id": name + "-root", "type": "row", "theme": "graphite",
        "children": [{
            "id": name + "-column", "type": "column", "size": {"px": item["width"]},
            "children": [{
                "id": name + "-panel", "type": "block", "size": {"px": item["height"]},
                "content": {"mod": "jira-peek", "props": {
                    "demo": True, "captureScreen": "menu", "fixtureUiFontSize": item["font"],
                    "fixtureRowMenu": {"x": item["x"], "y": item["y"],
                                       "width": item["width"], "height": item["height"]}}},
            }],
        }],
    }


def mode_evidence_problems(evidence, item):
    """Return why the in-app mode evidence is not acceptable; empty means pass."""
    problems = []
    if evidence.get("mode") != item["mode"]:
        problems.append(f"mode {evidence.get('mode')!r} != {item['mode']!r}")
    if not evidence.get("ok"):
        problems.append(evidence.get("error") or "in-app mode assertions failed")
    measured = evidence.get("measured") or {}
    for axis in ("width", "height"):
        value = measured.get(axis)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or abs(value - item[axis]) > 1:
            problems.append(f"measured {axis} {value!r} != {item[axis]}")
    if evidence.get("presentation") != item["presentation"]:
        problems.append(f"presentation {evidence.get('presentation')!r} != {item['presentation']!r}")
    failed = [check.get("name") for check in evidence.get("checks", []) if not check.get("pass")]
    if failed:
        problems.append("failed assertions: " + ", ".join(str(name) for name in failed))
    if evidence.get("renderError"):
        problems.append("render error: " + str(evidence["renderError"]))
    return problems


def capture_mode_frame(app, env, target, base):
    """Capture only a settled mode frame; the QA panel can repaint after a resize."""
    frame = base / "mode-frame.png"
    previous = None
    for _ in range(8):
        subprocess.run([app, "shot", str(frame)], env=env, capture_output=True, timeout=5, check=True)
        current = frame.read_bytes()
        if current == previous:
            target.write_bytes(current)
            return
        previous = current
        time.sleep(.15)
    raise RuntimeError("Native mode frame did not settle: " + target.name)


def capture_mode_evidence(app, env, home, output_dir, base):
    """Run in-app mode assertions, keep one native frame per mode, return results and failures."""
    modes, failures = {}, []
    for item in MODE_EVIDENCE:
        mode = item["mode"]
        name = "peek-mode-" + mode
        result = {"mode": mode, "size": {"width": item["width"], "height": item["height"]},
                  "presentation": item["presentation"], "frame": str(output_dir / f"mode-{mode}.png")}
        if item.get("note"):
            result["note"] = item["note"]
        evidence_path = home / f"mode-evidence-{mode}.json"
        try:
            evidence_path.unlink(missing_ok=True)
            subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})],
                           env=env, capture_output=True, text=True, timeout=5, check=True)
            evidence = None
            for _ in range(300):
                if evidence_path.exists():
                    evidence = json.loads(evidence_path.read_text())
                    break
                time.sleep(.1)
            if evidence is None:
                raise RuntimeError("Native mode evidence did not complete")
            problems = mode_evidence_problems(evidence, item)
            status = json.loads(subprocess.run([app, "status"], env=env, capture_output=True,
                                               text=True, timeout=5, check=True).stdout)
            if status.get("errors"):
                problems.append("native errors: " + json.dumps(status["errors"]))
            if status.get("overlays"):
                problems.append("overlay obscures the mode frame: " + json.dumps(status["overlays"]))
            result.update(ok=not problems, measured=evidence.get("measured"),
                          measuredPresentation=evidence.get("presentation"),
                          assertions=evidence.get("checks", []),
                          renderOrder=(evidence.get("reader") or {}).get("renderOrder", []))
            if problems:
                result["problems"] = problems
                failures.append(mode)
        except Exception as error:
            result.update(ok=False, error=str(error))
            failures.append(mode)
        try:
            capture_mode_frame(app, env, Path(result["frame"]), base)
            result["captured"] = True
        except Exception as error:
            result["captured"] = False
            result.setdefault("problems", []).append("frame: " + str(error))
            if result.get("ok"):
                result["ok"] = False
                failures.append(mode)
        modes[mode] = result
        detail = "" if result.get("ok") else ": " + "; ".join(result.get("problems", [result.get("error", "")]))
        print(f"Mode evidence: {mode} {item['width']}x{item['height']} "
              + ("PASS" if result.get("ok") else "FAIL" + detail), flush=True)
    return modes, failures


def title_headers_problems(evidence):
    """Return why the in-app custom-header evidence is not acceptable; empty means pass."""
    problems, expected = [], TITLE_HEADERS
    if evidence.get("mode") != expected["mode"]:
        problems.append(f"mode {evidence.get('mode')!r} != {expected['mode']!r}")
    if not evidence.get("ok"):
        problems.append(evidence.get("error") or "in-app custom-header assertions failed")
    measured = evidence.get("measured") or {}
    for axis in ("width", "height"):
        value = measured.get(axis)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or abs(value - expected[axis]) > 1:
            problems.append(f"measured {axis} {value!r} != {expected[axis]}")
    if evidence.get("presentation") != expected["presentation"]:
        problems.append(f"presentation {evidence.get('presentation')!r} != {expected['presentation']!r}")
    grid = evidence.get("grid") or {}
    if not grid.get("mounted"):
        problems.append("the captured render did not call renderReaderFieldGrid for the header grid")
    failed = [check.get("name") for check in evidence.get("checks", []) if not check.get("pass")]
    if failed:
        problems.append("failed assertions: " + ", ".join(str(name) for name in failed))
    if evidence.get("renderError"):
        problems.append("render error: " + str(evidence["renderError"]))
    return problems


def capture_title_headers(app, env, home, output_dir, base):
    """Assert the configured header grid painted this render, then keep its settled frame."""
    result = {"mode": TITLE_HEADERS["mode"],
              "size": {"width": TITLE_HEADERS["width"], "height": TITLE_HEADERS["height"]},
              "presentation": TITLE_HEADERS["presentation"],
              "frame": str(output_dir / TITLE_HEADERS["frame"])}
    problems = []
    evidence_path = home / "title-headers-evidence.json"
    try:
        evidence_path.unlink(missing_ok=True)
        subprocess.run([app, "do", "layout.switch", json.dumps({"name": TITLE_HEADERS["layout"]})],
                       env=env, capture_output=True, text=True, timeout=5, check=True)
        evidence = None
        for _ in range(300):
            if evidence_path.exists():
                evidence = json.loads(evidence_path.read_text())
                break
            time.sleep(.1)
        if evidence is None:
            raise RuntimeError("Native custom-header evidence did not complete")
        problems += title_headers_problems(evidence)
        status = app_status(app, env)
        if status.get("errors"):
            problems.append("native errors: " + json.dumps(status["errors"]))
        if status.get("overlays"):
            problems.append("overlay obscures the custom-header frame: " + json.dumps(status["overlays"]))
        result.update(measured=evidence.get("measured"), title=evidence.get("title"),
                      grid=evidence.get("grid"), assertions=evidence.get("checks", []))
    except Exception as error:
        problems.append(str(error))
    result["ok"] = not problems
    if problems:
        result["problems"] = problems
    try:
        capture_mode_frame(app, env, Path(result["frame"]), base)
        result["captured"] = True
    except Exception as error:
        result["captured"] = False
        result["ok"] = False
        result["problems"] = problems + ["frame: " + str(error)]
    print("Custom-header evidence: " + TITLE_HEADERS["mode"] + " "
          + f"{TITLE_HEADERS['width']}x{TITLE_HEADERS['height']} "
          + ("PASS" if result["ok"] else "FAIL: " + "; ".join(result["problems"])), flush=True)
    return result


def native_input_tool(base):
    """Compile the isolated pointer/keyboard helper once per native run."""
    binary = base / "peek-native-input"
    if binary.exists():
        return binary
    source = base / "peek-native-input.swift"
    source.write_text(NATIVE_INPUT_HELPER)
    result = subprocess.run(["swiftc", "-O", str(source), "-o", str(binary)],
                            capture_output=True, text=True, timeout=120)
    if result.returncode:
        raise RuntimeError("Native input helper did not compile: " + result.stderr[-400:])
    return binary


def bmp_pixels(path):
    """Read the sips-converted 24/32-bit BMP without extra Python packages."""
    data = path.read_bytes()
    if data[:2] != b"BM":
        raise RuntimeError("Pixel evidence is not a BMP")
    offset = struct.unpack_from("<I", data, 10)[0]
    width, height = struct.unpack_from("<ii", data, 18)
    depth = struct.unpack_from("<H", data, 28)[0]
    if depth not in (24, 32):
        raise RuntimeError(f"Unsupported BMP depth {depth}")
    top_down, height = height < 0, abs(height)
    step = depth // 8
    stride = ((width * depth + 31) // 32) * 4

    def pixel(x, y):
        row = y if top_down else height - 1 - y
        index = offset + row * stride + x * step
        blue, green, red = data[index:index + 3]
        return red, green, blue

    return width, height, pixel


def color_rgb(value, base=(23, 25, 29)):
    """Parse a theme colour and composite its optional alpha over the base."""
    text = str(value).strip().lower()
    red = green = blue = alpha = None
    if text.startswith("#"):
        hexa = text[1:]
        if len(hexa) == 3:
            hexa = "".join(character * 2 for character in hexa)
        if len(hexa) in (6, 8):
            red, green, blue = (int(hexa[index:index + 2], 16) for index in (0, 2, 4))
            alpha = int(hexa[6:8], 16) / 255 if len(hexa) == 8 else 1
    else:
        match = re.fullmatch(r"rgba?\(([^)]+)\)", text)
        if match:
            parts = [part.strip() for part in match.group(1).split(",")]
            red, green, blue = (round(float(part)) for part in parts[:3])
            alpha = float(parts[3]) if len(parts) > 3 else 1
    if red is None:
        raise RuntimeError("Unsupported theme colour: " + str(value))
    if alpha < 1:
        red, green, blue = (round(channel * alpha + under * (1 - alpha))
                            for channel, under in zip((red, green, blue), base))
    return red, green, blue


def close_color(left, right, tolerance=3):
    return all(abs(a - b) <= tolerance for a, b in zip(left, right))


def find_more_right(pixels, panel_top, more_center, scale, chrome):
    """Measure the painted More target's trailing edge in the open frame."""
    width, height, pixel = pixels
    center_y = int(round(panel_top + more_center["y"] * scale))
    left = int(round((more_center["x"] - 20) * scale))
    right = int(round((more_center["x"] + 20) * scale))
    seen = [x for x in range(max(0, left), min(width, right))
            if not close_color(pixel(x, center_y), chrome)]
    return max(seen) if seen else None


def menu_card_fill(colors):
    """The card paints on `popover || surface` (main.js); fall back to the panel background."""
    background = color_rgb(colors["background"])
    fill = colors.get("card") or colors.get("popover") or colors.get("surface")
    return color_rgb(fill, background) if fill else background


def find_menu_card(pixels, panel_top, expected, scale):
    """Locate the painted card by its border, starting from the recorded contract."""
    width, height, pixel = pixels
    # The translucent border composites over the card's own fill.
    border = color_rgb(expected["colors"]["border"], menu_card_fill(expected["colors"]))
    right_guess = int(round(expected["cardRight"] * scale))
    top_guess = int(round(panel_top + expected["cardTop"] * scale))
    bottom_limit = min(height, top_guess + int(round(240 * scale)))
    best = None
    for x in range(right_guess - 8, right_guess + 3):
        count = sum(1 for y in range(top_guess, bottom_limit) if close_color(pixel(x, y), border))
        if best is None or count > best[1]:
            best = (x, count)
    if best is None or best[1] < int(round(20 * scale)):
        return None
    right_border = best[0]
    inset = int(round(4 * scale))
    top = None
    for y in range(max(0, top_guess - 8), min(height, top_guess + 9)):
        if close_color(pixel(right_border - inset, y), border):
            top = y
            break
    if top is None:
        return None
    left_guess = int(round((expected["cardRight"] - expected["cardWidth"]) * scale))
    # The input behind the menu can match its translucent border over a
    # short band. As on the right, prefer the strongest vertical edge.
    left_border = None
    best_count = 0
    for x in range(left_guess - 8, left_guess + 3):
        count = sum(1 for y in range(top, min(height, top + int(round(200 * scale))))
                    if close_color(pixel(x, y), border))
        if count > best_count:
            left_border, best_count = x, count
    if left_border is None or best_count < int(round(20 * scale)):
        return None
    return {"left": left_border, "right": right_border, "top": top,
            "width": right_border - left_border}


def menu_close_check(open_card, card_after):
    """A close check passes only when an open card was seen just before and none is seen after."""
    return bool(open_card is not None and card_after is None), {
        "openBefore": open_card is not None, "card": card_after}


def row_menu_card_problems(pixels, evidence, item):
    """Read the row menu card from the frame; return (problems, measured).

    Needs all four borders at the evidence position, the painted width equal to
    rowMenuWidth() (5 physical px) and the bottom inside the panel. No card, no
    evidence or no panel is a problem, never a pass."""
    width, height, pixel = pixels
    try:
        menu, colors = evidence["menu"], evidence["colors"]
        chrome = color_rgb(colors["chrome"])
        border = color_rgb(colors["border"], menu_card_fill(colors))
        menu_x, menu_y, menu_w = float(menu["x"]), float(menu["y"]), float(evidence["rowMenuWidth"])
    except (KeyError, TypeError, ValueError, RuntimeError) as error:
        return ["row menu evidence is incomplete: " + repr(error)], {}
    if not menu_w > 0:
        return ["rowMenuWidth() is not positive"], {}
    panel_top = next((y for y in range(min(height, 240)) if close_color(pixel(5, y), chrome)), None)
    if panel_top is None:
        return ["the painted panel header was not found"], {}
    edge = panel_top + 2
    # The source track interrupts the header fill, which resumes before the panel edge.
    panel_right = next((x + 1 for x in range(width - 1, -1, -1)
                        if close_color(pixel(x, edge), chrome)), 0)
    scale = round(panel_right / item["width"] * 4) / 4
    if not 1 <= scale <= 3 or abs(panel_right - scale * item["width"]) > 2:
        return [f"unexpected panel width {panel_right}px for {item['width']}pt"], {}
    corner, window = int(round(8 * scale)), int(round(6 * scale))
    segment = int(round(48 * scale))
    exp_left, exp_top = int(round(menu_x * scale)), panel_top + int(round(menu_y * scale))
    exp_width = int(round(menu_w * scale))
    panel_bottom = min(height, panel_top + int(round(item["height"] * scale)))

    def is_border(x, y):
        return 0 <= x < width and 0 <= y < height and close_color(pixel(x, y), border)

    def column(x, start=exp_top + corner):
        return sum(is_border(x, y) for y in range(start, start + segment)) / segment

    def row(y, left, right):
        return sum(is_border(x, y) for x in range(left, right)) / max(1, right - left)

    left_hits = [x for x in range(exp_left - window, exp_left + window + 1) if column(x) >= .9]
    right_hits = [x for x in range(exp_left + exp_width - window, exp_left + exp_width + window + 1)
                  if column(x) >= .9]
    problems, measured = [], {"scale": scale, "panelTop": panel_top, "expectedLeft": exp_left,
                              "expectedTop": exp_top, "expectedWidth": exp_width}
    if not left_hits:
        problems.append("left border missing at the expected position")
    if not right_hits:
        problems.append("right border missing at the expected position (clipped?)")
    if problems:
        return problems, measured
    left, right = min(left_hits), max(right_hits)
    span = (left + corner, right - corner)
    top_hits = [y for y in range(exp_top - window, exp_top + window + 1) if row(y, *span) >= .9]
    if not top_hits:
        return ["top border missing at the expected position"], measured
    top = min(top_hits)
    # A bottom border is a thin line where both sides of the card have ended.
    # The focused row and dividers can also match the border colour inside the card.
    bottom, y = None, top + segment
    while y < panel_bottom:
        if row(y, *span) >= .9:
            run = y
            while run < panel_bottom and row(run, *span) >= .9:
                run += 1
            if run - y <= int(round(3 * scale)) and not (is_border(left, run) or is_border(right, run)):
                bottom = run - 1
                break
            y = run
        y += 1
    measured.update(left=left, right=right, top=top, bottom=bottom, width=right - left,
                    panelBottom=panel_bottom)
    if abs(left - exp_left) > 4:
        problems.append(f"left {left} != expected {exp_left}")
    if abs(top - exp_top) > 4:
        problems.append(f"top {top} != expected {exp_top}")
    if abs((right - left) - exp_width) > 5:
        problems.append(f"painted width {right - left} != rowMenuWidth() {exp_width}")
    if bottom is None:
        problems.append("bottom border missing inside the panel (clipped?)")
    elif bottom > panel_bottom:
        problems.append(f"bottom {bottom} is below the panel bottom {panel_bottom}")
    return problems, measured


def row_menu_evidence_problems(evidence, item):
    """Return why the in-app row menu evidence is not acceptable; empty means pass."""
    problems = []
    if not evidence.get("ok"):
        problems.append(evidence.get("error") or "in-app row menu assertions failed")
    for axis in ("width", "height"):
        value = evidence.get(axis)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or abs(value - item[axis]) > 1:
            problems.append(f"measured {axis} {value!r} != {item[axis]}")
    if evidence.get("presentation") != "stack":
        problems.append(f"presentation {evidence.get('presentation')!r} != 'stack'")
    if evidence.get("uiFont") != item["font"]:
        problems.append(f"font {evidence.get('uiFont')!r} != {item['font']}")
    if evidence.get("listVisible") is not True:
        problems.append("the issue list is not visible")
    menu = evidence.get("menu") or {}
    for axis in ("x", "y"):
        value = menu.get(axis)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or abs(value - item[axis]) > 1:
            problems.append(f"menu {axis} {value!r} != {item[axis]} (the product moved it)")
    if not evidence.get("painted"):
        problems.append("the captured render did not paint the row menu")
    if evidence.get("renderError"):
        problems.append("render error: " + str(evidence["renderError"]))
    return problems


def capture_row_menus(app, env, home, output_dir, base):
    """Open the row menu in code, keep one settled frame per font, read its card pixels."""
    results, failures = {}, []
    for item in ROW_MENU_EVIDENCE:
        name, _ = row_menu_layout(item)
        result = {"font": item["font"], "size": {"width": item["width"], "height": item["height"]},
                  "frame": str(output_dir / f"row-menu-{item['font']}.png")}
        problems = []
        path = home / f"row-menu-evidence-{item['font']}.json"
        try:
            path.unlink(missing_ok=True)
            subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})],
                           env=env, capture_output=True, text=True, timeout=5, check=True)
            evidence = None
            for _ in range(300):
                if path.exists():
                    evidence = json.loads(path.read_text())
                    break
                time.sleep(.1)
            if evidence is None:
                raise RuntimeError("Native row menu evidence did not complete")
            result["evidence"] = evidence
            problems += row_menu_evidence_problems(evidence, item)
            status = app_status(app, env)
            if status.get("errors"):
                problems.append("native errors: " + json.dumps(status["errors"]))
            if status.get("overlays"):
                problems.append("overlay obscures the row menu frame: " + json.dumps(status["overlays"]))
            capture_mode_frame(app, env, Path(result["frame"]), base)
            result["captured"] = True
            converted = base / "row-menu-frame.bmp"
            subprocess.run(["sips", "-s", "format", "bmp", result["frame"], "--out", str(converted)],
                           capture_output=True, timeout=20, check=True)
            found, measured = row_menu_card_problems(bmp_pixels(converted), evidence, item)
            problems += found
            result["card"] = measured
        except Exception as error:
            problems.append(str(error))
        result["ok"] = not problems
        if problems:
            result["problems"] = problems
            failures.append(f"row-menu-{item['font']}")
        results[str(item["font"])] = result
        print(f"Row menu: font {item['font']} {item['width']}x{item['height']} "
              + ("PASS" if result["ok"] else "FAIL: " + "; ".join(problems)), flush=True)
    return results, failures


def capture_menu_pixels(app, env, process, tool, home, base, item, evidence, output_dir):
    """Press More natively, capture the painted card, then dismiss outside and with Escape."""
    result = {"width": item["width"], "height": item["height"],
              "frame": str(output_dir / f"menu-{item['width']}.png"),
              "evidence": evidence, "checks": []}
    checks = result["checks"]

    def check(name, passed, detail):
        checks.append({"name": name, "pass": bool(passed), "detail": detail})

    check("measuredSize",
          abs(float(evidence.get("width", 0)) - item["width"]) <= 1 and
          abs(float(evidence.get("height", 0)) - item["height"]) <= 1,
          {"width": evidence.get("width"), "height": evidence.get("height")})
    check("menuStartedClosed", evidence.get("menuClosed") is True,
          {"menuClosed": evidence.get("menuClosed")})

    def run_tool(*arguments, timeout=10):
        return subprocess.run([str(tool), *map(str, arguments)], capture_output=True,
                              text=True, timeout=timeout)

    def settled(path):
        capture_mode_frame(app, env, Path(path), base)
        converted = base / "menu-frame.bmp"
        subprocess.run(["sips", "-s", "format", "bmp", str(path), "--out", str(converted)],
                       capture_output=True, timeout=20, check=True)
        return bmp_pixels(converted)

    def card_for(path):
        pixels = settled(path)
        return pixels, find_menu_card(pixels, panel_top, evidence, scale)

    bounds = run_tool("bounds", process.pid)
    if bounds.returncode:
        raise RuntimeError("Could not read the isolated window bounds")
    window_x, window_y, window_width, window_height = map(float, bounds.stdout.split())
    active = run_tool("activate", process.pid)
    if active.returncode == 2:
        raise RuntimeError("The isolated window was not found: " + active.stderr.strip())
    if active.returncode:
        raise RuntimeError(focus_loss_message("activate the isolated window before the header menu press")
                           + ": " + active.stderr.strip())
    probe = base / "menu-probe.png"
    subprocess.run([app, "shot", str(probe)], env=env, capture_output=True, timeout=5, check=True)
    frame_width, _, probe_pixels = settled(probe)
    scale = frame_width / window_width
    if not 1 <= scale <= 3:
        raise RuntimeError(f"Unexpected native screenshot scale {scale}")
    chrome = color_rgb(evidence["colors"]["chrome"])
    panel_top = None
    for y in range(0, min(240, int(round(80 * scale)))):
        if close_color(probe_pixels(5, y), chrome):
            panel_top = y
            break
    if panel_top is None:
        raise RuntimeError("Could not locate the painted panel header")
    more_center = evidence["moreCenter"]
    more_screen = (window_x + more_center["x"],
                   window_y + panel_top / scale + more_center["y"])
    outside_screen = (window_x + item["width"] * .5,
                      window_y + panel_top / scale + item["height"] * .75)
    neutral_screen = (window_x + 10,
                      window_y + panel_top / scale + item["height"] * .8)
    result["pointer"] = {"window": [window_x, window_y, window_width, window_height],
                         "scale": scale, "panelTop": panel_top,
                         "moreCenter": more_center, "moreScreen": list(more_screen),
                         "outsideScreen": list(outside_screen),
                         "evidenceWidth": evidence.get("width"),
                         "evidenceHeight": evidence.get("height"),
                         "evidenceInset": evidence.get("surfaceInset"),
                         "evidenceChrome": evidence.get("chromeHeight")}

    def press(point, label, park=True):
        clicked = run_tool("click", point[0], point[1])
        check(label, clicked.returncode == 0, {"x": point[0], "y": point[1]})
        if park:
            run_tool("park", neutral_screen[0], neutral_screen[1])
            time.sleep(.8)

    press(more_screen, "morePress", park=False)
    immediate = base / "menu-immediate.png"
    capture_mode_frame(app, env, immediate, base)
    immediate_bmp = base / "menu-immediate.bmp"
    subprocess.run(["sips", "-s", "format", "bmp", str(immediate), "--out", str(immediate_bmp)],
                   capture_output=True, timeout=20, check=True)
    immediate_pixels = bmp_pixels(immediate_bmp)
    result["immediateCard"] = find_menu_card(immediate_pixels, panel_top, evidence, scale)
    run_tool("park", neutral_screen[0], neutral_screen[1])
    time.sleep(.8)
    pixels, card = card_for(result["frame"])
    check("menuOpen", card is not None, {"card": card})
    if card is not None:
        expected_right = evidence["cardRight"] * scale
        expected_top = panel_top + evidence["cardTop"] * scale
        more_right = find_more_right(pixels, panel_top, more_center, scale, chrome)
        result.update(card=card, moreRight=more_right,
                      expectedRight=expected_right, expectedTop=expected_top)
        check("rightAlignedBelowEllipsis",
              more_right is not None and abs(card["right"] - more_right) <= 4,
              {"cardRight": card["right"], "moreRight": more_right})
        check("paintedAtContract",
              abs(card["right"] - expected_right) <= 4 and abs(card["top"] - expected_top) <= 4,
              {"cardRight": card["right"], "expectedRight": expected_right,
               "cardTop": card["top"], "expectedTop": expected_top})
        header_bottom = panel_top + evidence["chromeHeight"] * scale
        check("belowHeader", card["top"] >= header_bottom - 2,
              {"cardTop": card["top"], "headerBottom": header_bottom})
        check("cardWidth", abs(card["width"] - evidence["cardWidth"] * scale) <= 5,
              {"painted": card["width"], "expected": evidence["cardWidth"] * scale})

    open_before_outside = card
    press(outside_screen, "outsidePress")
    closed_frame = base / "menu-closed-outside.png"
    _, outside_card = card_for(closed_frame)
    check("outsidePressCloses", *menu_close_check(open_before_outside, outside_card))

    press(more_screen, "morePressAgain")
    _, reopened = card_for(base / "menu-reopened.png")
    check("moreStillClickable", reopened is not None, {"card": reopened})

    escaped = run_tool("escape", process.pid)
    check("escapePosted", escaped.returncode == 0, escaped.stdout.strip() or escaped.stderr.strip())
    run_tool("park", neutral_screen[0], neutral_screen[1])
    time.sleep(.8)
    _, escaped_card = card_for(base / "menu-closed-escape.png")
    check("escapeCloses", *menu_close_check(reopened, escaped_card))
    result["ok"] = all(item["pass"] for item in checks)
    return result


def interaction_evidence_or_skip(no_pointer, app, env, process, home, output_dir, base, address):
    """Run the pointer/clipboard/URL interaction evidence, or record that --no-pointer skipped it."""
    if no_pointer:
        return {"status": "not run", "reason": "--no-pointer"}, []
    return capture_interaction_evidence(app, env, process, home, output_dir, base, address)


def menu_evidence_or_skip(no_pointer, app, env, process, home, output_dir, base):
    """Run the pointer menu evidence, or record that --no-pointer skipped it."""
    if no_pointer:
        return {"status": "not run", "reason": "--no-pointer"}, []
    return capture_menu_evidence(app, env, process, home, output_dir, base)


FOCUS_LOSS_MESSAGE = "isolated window lost focus; keep input idle and retry"
WAIT_TIMEOUT_RE = re.compile(r"Timed out waiting for native state at step (\d+)(?: \((.*)\))?")


def wait_timeout_step(error):
    """Name the failing integration step from the panel's wait-timeout error, else None."""
    match = WAIT_TIMEOUT_RE.search(str(error))
    if not match:
        return None
    return f"step {match.group(1)} ({match.group(2)})" if match.group(2) else f"step {match.group(1)}"


def focus_loss_message(step):
    return f"{FOCUS_LOSS_MESSAGE} (failing step: {step})"


def timeout_failure_message(error, step, frontmost_pid, window_pid):
    """Return the focus-loss message when a timeout happened while another app held focus.

    `frontmost_pid` is None when it could not be read; the original error then stands, so
    an unknown focus state is never reported as a focus loss."""
    if frontmost_pid is not None and frontmost_pid != window_pid:
        return focus_loss_message(step or "unknown")
    return str(error)


def frontmost_pid(base):
    """The frontmost application's PID (macOS only), or None when it cannot be read."""
    if sys.platform != "darwin":
        return None
    try:
        tool = native_input_tool(base)
        result = subprocess.run([str(tool), "frontmost"], capture_output=True, text=True, timeout=10)
        pid = int(result.stdout.strip()) if result.returncode == 0 else None
    except Exception:
        return None
    # The helper prints -1 when macOS reports no frontmost app: unknown, not a focus loss.
    return pid if pid is not None and pid > 0 else None


def native_failure_message(error, base, window_pid, step=None):
    """Replace a generic native timeout with the focus-loss message when focus moved away."""
    step = step or wait_timeout_step(error)
    if step is None and "did not complete" not in str(error):
        return str(error)
    return timeout_failure_message(error, step or "integration sequence", frontmost_pid(base), window_pid)


# Interaction evidence. These expectations are pure so they can be unit tested.
RELEASE_NOTES_URL_PREFIX = "https://github.com/hilmimuktitama/herdr-app-jira-peek/releases/tag/v"
FIXTURE_JIRA_BASE = "https://jira.example.test"
MARKDOWN_LIMIT = 262144
INTERACTION_SIZE = {"width": 360, "height": 660}
TERMINAL_LINK_GAP = ("Terminal link previews are not exercised natively: a Cmd/Ctrl-click needs "
                     "a modifier pointer event, the opt-in companion enable step and a host link "
                     "route, and an unrouted click falls through to the host's real URL opener. "
                     "The fixture cannot contain that without risking a browser launch, so JP-046 "
                     "stays covered by unit tests and manual review.")

# The reader selection-menu check docks a fictional context column before Peek so
# the panel's origin is not the window origin. A pointer conversion that subtracts
# the wrong origin then paints the card far from the press.
SELECTION_MENU_SIZE = {"width": 360, "height": 660}
SELECTION_MENU_DOCK = 240
# Candidate row centres inside the painted card, in logical points from its top.
SELECTION_MENU_ROW_OFFSETS = (18, 32, 46, 60, 74, 88)
SELECTION_MENU_KEYS = {"f10": 109, "return": 36}


def selection_quote_payload(text, key):
    """The documented quote payload: each line blockquoted, then the issue key."""
    lines = str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip().split("\n")
    body = "\n".join(("> " + line) if line else ">" for line in lines)
    return body + f"\n({key})"


def selection_copy_problems(payload, text):
    """Copy must put the selected text itself on the clipboard."""
    if not isinstance(payload, str) or not payload:
        return ["no clipboard payload was recorded"]
    if payload != text:
        return [f"copy payload {payload!r} != selected text {text!r}"]
    return []


def selection_quote_problems(payload, text, key):
    """Copy as quote must be the blockquote plus the exact issue key."""
    if not isinstance(payload, str) or not payload:
        return ["no clipboard payload was recorded"]
    expected = selection_quote_payload(text, key)
    problems = [] if payload == expected else [f"quote payload {payload!r} != {expected!r}"]
    if f"({key})" not in payload:
        problems.append(f"quote payload does not name {key}")
    return problems


def selection_partial_problems(text, description, title=None):
    """A partial body drag selects some of the description, never all of it or a label."""
    selected = (text or "").strip()
    if len(selected) < 3:
        return ["selection is too short to be a partial drag"]
    if title and selected == title.strip():
        return ["the whole title was selected, not a partial body range"]
    plain = " ".join((description or "").split())
    if not plain:
        return []
    lines = [" ".join(line.split()) for line in selected.split("\n") if line.strip()]
    missing = [line for line in lines if line not in plain]
    if missing:
        return [f"selected line {line[:60]!r} is not in the issue description" for line in missing[:2]]
    if selected == (description or "").strip():
        return ["the whole description was selected, not a partial range"]
    return []


def changed_bounding_box(before, after, step=2, threshold=8, region=None):
    """Bounding box of pixels that changed between two BMP frames, or None.

    `region` limits the scan to a dict with left/top/right/bottom in frame pixels."""
    width, height, first = before
    other_width, other_height, second = after
    if (width, height) != (other_width, other_height):
        raise RuntimeError("frames differ in size")
    if region:
        x0, x1 = max(0, int(region["left"])), min(width, int(region["right"]) + 1)
        y0, y1 = max(0, int(region["top"])), min(height, int(region["bottom"]) + 1)
    else:
        x0, x1, y0, y1 = 0, width, 0, height
    left = top = None
    right = bottom = -1
    count = 0
    for y in range(y0, y1, step):
        for x in range(x0, x1, step):
            a, b = first(x, y), second(x, y)
            if max(abs(a[0] - b[0]), abs(a[1] - b[1]), abs(a[2] - b[2])) <= threshold:
                continue
            count += 1
            if left is None or x < left:
                left = x
            if top is None or y < top:
                top = y
            if x > right:
                right = x
            if y > bottom:
                bottom = y
    if left is None:
        return None
    return {"left": max(0, left - step), "top": max(0, top - step),
            "right": min(width - 1, right + step), "bottom": min(height - 1, bottom + step),
            "count": count, "sampled": step}


def menu_placement_problems(box, press, tolerance=14, panel_left=None):
    """The card must paint at the press, and never over the docked pane before Peek."""
    if not box:
        return ["no menu card painted after the right press"]
    problems = []
    if abs(box["left"] - press[0]) > tolerance or abs(box["top"] - press[1]) > tolerance:
        problems.append(f"card at {box['left']},{box['top']} is not at the press "
                        f"{round(press[0])},{round(press[1])}: pointer origin offset")
    if panel_left is not None and box["left"] < panel_left - 4:
        problems.append(f"card left {box['left']} paints over the docked pane at {panel_left}")
    return problems


def menu_clamp_problems(box, press, frame, margin=2):
    """At the panel's right or bottom edge the card must move inside, not overflow."""
    if not box:
        return ["no menu card painted after the edge press"]
    width, height = frame[0], frame[1]
    problems = []
    if box["right"] > width - 1 - margin:
        problems.append(f"card right {box['right']} overflows the frame {width}")
    if box["bottom"] > height - 1 - margin:
        problems.append(f"card bottom {box['bottom']} overflows the frame {height}")
    if box["left"] >= press[0] and box["right"] >= width - 1 - margin:
        problems.append(f"card left {box['left']} stayed right of the press {round(press[0])}")
    return problems



def expected_release_notes_url(version):
    return RELEASE_NOTES_URL_PREFIX + version


def release_notes_problems(requests, version):
    """Exactly one request, equal to the fixed release-notes URL for the installed version."""
    expected = expected_release_notes_url(version)
    if not isinstance(requests, list) or requests != [expected]:
        return [f"expected exactly one open_url request {expected!r}, saw {requests!r}"]
    return []


def markdown_clipboard_problems(text, key, title, base=FIXTURE_JIRA_BASE):
    """The copied document must be the issue's Markdown: heading with key and title, then its URL."""
    if not isinstance(text, str) or not text.strip():
        return ["clipboard is empty"]
    problems, lines = [], text.split("\n")
    heading = f"# {key} — {title}"
    if lines[0] != heading:
        problems.append(f"first line is {lines[0]!r}, expected {heading!r}")
    url = f"{base}/browse/{key}"
    if url not in lines:
        problems.append(f"issue URL {url!r} is missing")
    if len(text) > MARKDOWN_LIMIT:
        problems.append("document exceeds the 262,144-character bound")
    return problems


def pin_sequence_problems(initial, observed, key):
    """Pin, Unpin, Pin from an unpinned start: the pinned key after each click."""
    problems, expected = [], [key, None, key]
    if initial is not None:
        problems.append(f"expected an unpinned start, saw {initial!r}")
    if list(observed) != expected:
        problems.append(f"expected pinned keys {expected!r} after three clicks, saw {list(observed)!r}")
    return problems


def sweep_points(origin_x, origin_y, width, height, step_x, step_y):
    """Window points to hover, right to left then top to bottom, inside the given region."""
    points, y = [], origin_y
    while y <= origin_y + height:
        x = origin_x + width
        while x >= origin_x:
            points.append((x, y))
            x -= step_x
        y += step_y
    return points


def read_interaction_state(home):
    try:
        return json.loads((Path(home) / "interaction-state.json").read_text())
    except (OSError, ValueError):
        return {}


def wait_interaction_state(home, predicate, timeout=5, pause=.1):
    """Return (state, matched) once the predicate holds or the timeout passes."""
    deadline = time.monotonic() + timeout
    while True:
        state = read_interaction_state(home)
        if predicate(state):
            return state, True
        if time.monotonic() >= deadline:
            return state, False
        time.sleep(pause)


def read_clipboard():
    return subprocess.run(["pbpaste"], capture_output=True, timeout=5).stdout.decode("utf-8", "replace")


def write_clipboard(text):
    subprocess.run(["pbcopy"], input=text.encode("utf-8"), capture_output=True, timeout=5, check=True)


def interaction_layout(address):
    name = "peek-interaction"
    return name, {
        "id": name + "-root", "type": "row", "theme": "graphite",
        "children": [{
            "id": name + "-column", "type": "column", "size": {"px": INTERACTION_SIZE["width"]},
            "children": [{
                "id": name + "-panel", "type": "block", "size": {"px": INTERACTION_SIZE["height"]},
                "content": {"mod": "jira-peek", "props": {
                    "fixtureInteraction": True, "source": address, "fixtureUiFontSize": 13}},
            }],
        }],
    }


def selection_menu_layout(address):
    """A docked Peek pane with a nonzero origin: a fictional context block comes first.

    The reader code is the shipped mod; only the QA-only props are added."""
    name = "peek-selection-menu"
    panel = {
        "id": name + "-panel", "type": "block", "size": {"px": SELECTION_MENU_SIZE["height"]},
        "content": {"mod": "jira-peek", "props": {
            "fixtureSelectionMenu": True, "source": address, "fixtureUiFontSize": 13}},
    }
    return name, {
        "id": name + "-root", "type": "row", "theme": "graphite",
        "children": [
            {"id": name + "-dock", "type": "block", "size": {"px": SELECTION_MENU_DOCK},
             "content": {"mod": "capture-context"}},
            {"id": name + "-column", "type": "column", "size": {"px": SELECTION_MENU_SIZE["width"]},
             "children": [panel]},
        ],
    }


def seed_latest_release(home):
    """Opt-in QA seed: JIRA_PEEK_FIXTURE_LATEST_RELEASE=<x.y.z> writes the fictional update-hint cache
    into the isolated app home only. Unset (the default) leaves the control case untouched."""
    latest = os.environ.get("JIRA_PEEK_FIXTURE_LATEST_RELEASE")
    if not latest:
        return
    target = Path(home) / "data/jira-peek/latest-release.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"latest": latest, "checked": "2030-01-01"}))


def capture_interaction_evidence(app, env, process, home, output_dir, base, address):
    """Native pointer Pin/Unpin/Pin, Copy as Markdown clipboard read-back, and What's new URL.

    Only the isolated process is targeted. The macOS clipboard is saved and restored (text
    only); open_url is intercepted in the fixture copy so no browser opens."""
    result = {"checks": [], "terminalLinkPreview": {"status": "not run", "reason": TERMINAL_LINK_GAP}}
    checks = result["checks"]

    def check(name, passed, detail):
        checks.append({"name": name, "pass": bool(passed), "detail": detail})

    if sys.platform != "darwin":
        result.update(ok=False, error="interaction checks need macOS (pointer, pbpaste)")
        return result, ["interaction"]
    try:
        tool = native_input_tool(base)

        def run_tool(*arguments, timeout=10):
            return subprocess.run([str(tool), *map(str, arguments)], capture_output=True,
                                  text=True, timeout=timeout)

        (home / "fixture-response.json").write_text(json.dumps({"mode": "success", "rich": True}))
        (home / "interaction-state.json").unlink(missing_ok=True)
        name, layout = interaction_layout(address)
        (home / f"layouts/{name}.json").write_text(json.dumps(layout))
        subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})],
                       env=env, capture_output=True, timeout=5, check=True)
        state, ready = wait_interaction_state(
            home, lambda s: s.get("ready") and s.get("presentation") == "stack"
            and abs(float(s.get("width") or 0) - INTERACTION_SIZE["width"]) <= 1, timeout=40)
        check("ready", ready, {key: state.get(key) for key in
                               ("ready", "source", "selected", "title", "keys", "request", "failed", "presentation", "width", "demo")})
        if not ready:
            raise RuntimeError("the interaction panel never loaded the fictional issue")
        key, title = state["selected"], state["title"]
        result["issue"] = {"key": key, "title": title}

        bounds = run_tool("bounds", process.pid)
        if bounds.returncode:
            raise RuntimeError("Could not read the isolated window bounds")
        window_x, window_y, window_width, window_height = map(float, bounds.stdout.split())
        active = run_tool("activate", process.pid)
        if active.returncode == 2:
            raise RuntimeError("The isolated window was not found: " + active.stderr.strip())
        if active.returncode:
            raise RuntimeError(focus_loss_message("activate the isolated window before pointer checks")
                               + ": " + active.stderr.strip())
        neutral = (window_x + 10, window_y + min(window_height - 20, 520))

        def assert_focus(step):
            front = frontmost_pid(base)
            if front is not None and front != process.pid:
                raise RuntimeError(focus_loss_message(step))

        def locate(control_id, step_x, step_y, region_height):
            """Hover until the tracked control reports its bounds, then verify the calibration."""
            seen = lambda: (read_interaction_state(home).get("pointer") or {}).get(control_id) or {}
            before = seen().get("n", 0)
            middle = (window_x + INTERACTION_SIZE["width"] / 2, window_y + 200)
            points = [middle] + sweep_points(window_x + 8, window_y + 24, INTERACTION_SIZE["width"] - 16,
                                             region_height, step_x, step_y)
            entry = point = None
            for point in points:
                run_tool("park", point[0], point[1])
                for _ in range(5):
                    time.sleep(.05)
                    entry = seen()
                    if entry.get("n", 0) > before:
                        break
                if entry and entry.get("n", 0) > before:
                    break
            else:
                assert_focus(f"locate {control_id}")
                raise RuntimeError(f"{control_id} was never reported by the pointer sweep")
            box, position = entry["bounds"], entry["position"]
            center = (point[0] - position["x"] + box["x"] + box["width"] / 2,
                      point[1] - position["y"] + box["y"] + box["height"] / 2)
            run_tool("park", center[0], center[1])
            time.sleep(.3)
            probe = seen()
            drift = (abs(probe["position"]["x"] - (box["x"] + box["width"] / 2)),
                     abs(probe["position"]["y"] - (box["y"] + box["height"] / 2))) if probe.get("position") else None
            check(f"{control_id}Calibrated", bool(drift) and max(drift) <= 3,
                  {"bounds": box, "hover": list(point), "center": list(center), "drift": drift})
            if not drift or max(drift) > 3:
                raise RuntimeError(f"pointer calibration for {control_id} did not verify")
            return center

        def press(point):
            clicked = run_tool("click", point[0], point[1])
            run_tool("park", neutral[0], neutral[1])
            return clicked.returncode == 0

        # Pin -> Unpin -> Pin with the real pointer on the reader's inline pin.
        pin = locate("quick-pin", 24, 24, 360)
        initial = read_interaction_state(home).get("pinnedIssueKey")
        observed = []
        for index, expected in enumerate((key, None, key)):
            clicked = press(pin)
            state, matched = wait_interaction_state(home, lambda s, e=expected: s.get("pinnedIssueKey") == e, timeout=4)
            observed.append(state.get("pinnedIssueKey"))
            check(f"pinClick{index + 1}", clicked and matched, {"expected": expected, "pinnedIssueKey": observed[-1]})
            if not matched:
                assert_focus(f"pin click {index + 1}")
                break
            time.sleep(.4)
        problems = pin_sequence_problems(initial, observed, key)
        check("pinUnpinPin", not problems, problems or {"initial": initial, "observed": observed})
        subprocess.run([app, "shot", str(output_dir / "interaction-pin.png")], env=env,
                       capture_output=True, timeout=10)

        # Copy as Markdown through the real command; read the system clipboard back.
        saved = read_clipboard()
        sentinel = "fictional-clipboard-sentinel-do-not-keep"
        try:
            write_clipboard(sentinel)
            did = subprocess.run([app, "do", "jira-peek.copy-issue"], env=env, capture_output=True,
                                 text=True, timeout=10)
            clip, deadline = sentinel, time.monotonic() + 5
            while clip == sentinel and time.monotonic() < deadline:
                time.sleep(.1)
                clip = read_clipboard()
            problems = markdown_clipboard_problems(clip, key, title)
            if clip == sentinel:
                problems.append("clipboard never changed from the sentinel")
            check("copyMarkdown", did.returncode == 0 and not problems,
                  {"command": did.returncode, "problems": problems, "characters": len(clip),
                   "firstLine": clip.split("\n")[0][:120]})
        finally:
            write_clipboard(saved)
            check("clipboardRestored", read_clipboard() == saved, "text clipboard content restored")

        # What's new: open Options, press the footer link, read the intercepted URL.
        seed_latest_release(home)
        subprocess.run([app, "do", "jira-peek.options"], env=env, capture_output=True, timeout=10)
        state, opened = wait_interaction_state(home, lambda s: s.get("moreOpen") and s.get("installedVersion"), timeout=6)
        check("optionsOpen", opened, {"moreOpen": state.get("moreOpen"), "installedVersion": state.get("installedVersion")})
        if opened:
            version = json.loads((home / "mods/jira-peek/mod.json").read_text())["version"]
            check("versionMatchesInstall", state.get("installedVersion") == version,
                  {"panel": state.get("installedVersion"), "modJson": version})
            check("openUrlIntercepted", state.get("interceptsOpenUrl") is True and state.get("demo") is False
                  and state.get("openUrls") == [], {"openUrls": state.get("openUrls"), "demo": state.get("demo")})
            link = locate("whats-new", 40, 20, 600)
            subprocess.run([app, "shot", str(output_dir / "interaction-options.png")], env=env,
                           capture_output=True, timeout=10)
            clicked = press(link)
            state, requested = wait_interaction_state(home, lambda s: bool(s.get("openUrls")), timeout=4)
            problems = release_notes_problems(state.get("openUrls"), version)
            check("whatsNewUrl", clicked and requested and not problems,
                  problems or {"requested": state.get("openUrls")})
            subprocess.run([app, "do", "jira-peek.back"], env=env, capture_output=True, timeout=10)
        status = app_status(app, env)
        if status.get("errors"):
            check("nativeErrors", False, status["errors"])
        if status.get("overlays"):
            check("overlays", False, status["overlays"])
    except Exception as error:
        result["error"] = str(error)
        check("completed", False, str(error))
        with contextlib.suppress(Exception):
            (output_dir / "interaction-app.log").write_bytes((base / "app.log").read_bytes())
            (output_dir / "interaction-last-state.json").write_text(
                json.dumps(read_interaction_state(home), indent=2) + "\n")
            subprocess.run([app, "shot", str(output_dir / "interaction-failure.png")], env=env,
                           capture_output=True, timeout=10)
    result["ok"] = bool(checks) and all(item["pass"] for item in checks)
    failed = [item["name"] for item in checks if not item["pass"]]
    print("Interaction: " + ("PASS" if result["ok"] else "FAIL: " + "; ".join(failed or [result.get("error", "unknown")])),
          flush=True)
    return result, ([] if result["ok"] else ["interaction"])


MENU_ONLY_SKIPPED = ("integration sequence", "full QA frames", "presentation modes", "title headers",
                     "row context menus", "interaction", "selection menu")
SELECTION_ONLY_SKIPPED = ("integration sequence", "full QA frames", "presentation modes", "title headers",
                          "row context menus", "header More menu", "interaction")
INTERACTION_ONLY_SKIPPED = ("integration sequence", "full QA frames", "presentation modes", "title headers", "row context menus",
                            "header More menu")


def interaction_only_verification(verification, interaction_failures):
    """--interaction-check runs only the interaction evidence, so it is ok at most, never complete."""
    verification.update(ok=not interaction_failures, complete=False, skippedChecks=list(INTERACTION_ONLY_SKIPPED))
    return verification


def finalize_verification(verification, evidence_failures, no_pointer, animation_frozen=()):
    """Set ok/complete/skippedChecks. `ok` is true only when the run recorded ok:true and
    no evidence failed (a missing value is not ok). `complete` is the only full-pass signal:
    it needs ok, no failures, no skipped check and no reduced diagnostic."""
    skipped = (list(POINTER_CHECKS) if no_pointer else []) + list(verification.get("omittedChecks") or [])
    if verification.get("sheetFrames") == []:
        skipped.append("native sheet integration")
    ok = verification.get("ok") is True and not evidence_failures
    verification["ok"] = ok
    if evidence_failures:
        verification["modeFailures"] = evidence_failures
    verification["complete"] = ok and not skipped and verification.get("nativeAcceptance") is not False
    verification["skippedChecks"] = skipped
    if animation_frozen:
        verification["animationFrozen"] = {"frames": sorted(animation_frozen), "note": ANIMATION_FROZEN_NOTE}
    return verification


def menu_only_verification(verification, menu_failures):
    """--menu-check runs only the menu evidence, so it is ok at most, never complete."""
    verification.update(ok=not menu_failures, complete=False, skippedChecks=list(MENU_ONLY_SKIPPED))
    return verification


def flag_conflicts(args):
    """Return a message when --no-pointer is combined with something it contradicts."""
    if not getattr(args, "no_pointer", False):
        return None
    if args.menu_check:
        return "--no-pointer contradicts --menu-check (which runs only pointer evidence)"
    if getattr(args, "interaction_check", False):
        return "--no-pointer contradicts --interaction-check (which runs only pointer evidence)"
    if getattr(args, "selection_menu_check", False):
        return "--no-pointer contradicts --selection-menu-check (which runs only pointer evidence)"
    if args.keyboard_entry:
        return "--no-pointer contradicts --keyboard-entry (which posts a native key event)"
    if args.output_dir is None:
        return "--no-pointer applies to QA runs and requires --output-dir"
    return None


def capture_selection_menu_evidence(app, env, process, home, output_dir, base, address):
    """Native JP-012/JP-042 reader selection-menu evidence in a docked pane.

    Drives the shipped reader with real mouse events: a partial drag, a right press in
    that block, the real Copy and Copy as quote rows, Escape, an outside press and a
    press in another block. The isolated copy records payloads at the clipboard
    boundary, so the shared pasteboard is never read or written."""
    result = {"checks": [], "keyboard": {"status": "not run"}, "issue": None}
    checks = result["checks"]
    failures = []

    def check(name, passed, detail, advisory=False):
        entry = {"name": name, "pass": bool(passed), "detail": detail}
        if advisory:
            entry["advisory"] = True
        checks.append(entry)
        return passed

    if sys.platform != "darwin":
        result.update(ok=False, error="selection menu checks need macOS pointer events")
        return result, ["selection menu"]
    try:
        tool = native_input_tool(base)

        def run_tool(*arguments, timeout=15):
            return subprocess.run([str(tool), *map(str, arguments)], capture_output=True,
                                  text=True, timeout=timeout)

        (home / "fixture-response.json").write_text(json.dumps({"mode": "success", "rich": True}))
        name, layout = selection_menu_layout(address)
        (home / f"layouts/{name}.json").write_text(json.dumps(layout))
        width, height = SELECTION_MENU_SIZE["width"], SELECTION_MENU_SIZE["height"]
        subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})], env=env,
                       capture_output=True, timeout=5, check=True)
        state, ready = wait_interaction_state(
            home, lambda s: s.get("ready")
            and abs(float(s.get("width") or 0) - width) <= 1
            and abs(float(s.get("height") or 0) - height) <= 1
            and bool(s.get("title")), timeout=45)
        check("ready", ready, {key: state.get(key) for key in
                               ("ready", "presentation", "width", "height", "selected", "title", "demo")})
        if not ready:
            raise RuntimeError("the docked selection panel never loaded the fictional issue")
        key = state["selected"]
        result["issue"] = {"key": key, "title": state["title"], "docked": SELECTION_MENU_DOCK}

        bounds = run_tool("bounds", process.pid)
        if bounds.returncode:
            raise RuntimeError("Could not read the isolated window bounds")
        window_x, window_y, window_width, window_height = map(float, bounds.stdout.split())
        active = run_tool("activate", process.pid)
        if active.returncode == 2:
            raise RuntimeError("The isolated window was not found: " + active.stderr.strip())
        if active.returncode:
            raise RuntimeError(focus_loss_message("activate the isolated window before selection checks")
                               + ": " + active.stderr.strip())

        def frame(label):
            path = output_dir / f"selection-{label}.png"
            capture_mode_frame(app, env, path, base)
            converted = base / f"selection-{label}.bmp"
            subprocess.run(["sips", "-s", "format", "bmp", str(path), "--out", str(converted)],
                           capture_output=True, timeout=20, check=True)
            return bmp_pixels(converted)

        probe = frame("probe")
        frame_width, frame_height = probe[0], probe[1]
        scale = frame_width / window_width
        if not 1 <= scale <= 3:
            raise RuntimeError(f"Unexpected native screenshot scale {scale}")
        result["window"] = {"origin": [window_x, window_y], "size": [window_width, window_height],
                            "scale": round(scale, 3), "frame": [frame_width, frame_height]}
        neutral = (window_x + 20, window_y + 40)

        def park():
            run_tool("park", neutral[0], neutral[1])
            time.sleep(.35)

        def occluded(point):
            """True when another process's window owns this screen point.

            A press there never reaches the isolated app. The rig checks the point
            first so a foreign window is recorded as occlusion instead of being
            mistaken for a product failure. Owner pid and rectangle only."""
            got = run_tool("cover", process.pid, round(point[0]), round(point[1]))
            return got.returncode != 0 or got.stdout.strip() != "1"

        def note_occluded(label, point):
            result.setdefault("occluded", []).append(
                {"check": label, "point": [round(point[0]), round(point[1])]})

        def press(point, label="press"):
            if occluded(point):
                note_occluded(label, point)
                return False
            park()
            clicked = run_tool("click", point[0], point[1])
            time.sleep(.45)
            return clicked.returncode == 0

        def right_press(point, label="right press"):
            if occluded(point):
                note_occluded(label, point)
                return False
            # A shell or editor that comes forward between steps would receive the
            # press instead of the isolated window. Re-activate only when the
            # isolated app is not frontmost, and record the conflict.
            front = run_tool("frontmost").stdout.strip()
            front_pid = int(front) if front.lstrip("-").isdigit() else -1
            if front_pid != process.pid:
                result.setdefault("focusLoss", []).append({"beforeRightPress": front_pid})
                run_tool("activate", process.pid)
                time.sleep(.4)
            clicked = run_tool("rightclick", point[0], point[1])
            time.sleep(.5)
            return clicked.returncode == 0

        def drag(start, end, label="drag"):
            for point in (start, end):
                if occluded(point):
                    note_occluded(label, point)
                    return False
            dragged = run_tool("drag", *start, *end)
            time.sleep(.45)
            return dragged.returncode == 0

        def selection_after(previous, timeout=4):
            deadline = time.monotonic() + timeout
            latest = read_interaction_state(home)
            while time.monotonic() < deadline:
                event = latest.get("selectionEvent") or {}
                if int(event.get("n") or 0) > previous:
                    return latest, event
                time.sleep(.1)
                latest = read_interaction_state(home)
            return latest, (latest.get("selectionEvent") or {})

        # A real partial drag. Sweep downward until the title and the body answer;
        # the harness learns the block from the shipped selection callback.
        # Presses stay in the reader gutter band, left of any centred prompt, so a
        # foreign window over the panel's middle cannot swallow the gesture.
        text_left = window_x + SELECTION_MENU_DOCK + 56
        text_span = 96
        title_point = body_point = low_point = None
        body_text = low_text = None
        recorded = int((read_interaction_state(home).get("selectionEvent") or {}).get("n") or 0)
        attempts = []
        for offset in range(64, int(window_height) - 64, 24):
            start = (text_left, window_y + offset)
            end = (start[0] + text_span, start[1])
            if occluded(start) or occluded(end):
                note_occluded(f"sweep {offset}", start if occluded(start) else end)
                attempts.append({"y": offset, "result": "covered"})
                continue
            if not drag(start, end, f"sweep {offset}"):
                attempts.append({"y": offset, "result": "input failed"})
                continue
            latest, event = selection_after(recorded)
            number = int(event.get("n") or 0)
            if number <= recorded:
                attempts.append({"y": offset, "result": "no selection callback"})
                continue
            recorded = number
            text = str(event.get("text") or "").strip()
            attempts.append({"y": offset, "scope": event.get("scope"), "text": text[:40]})
            if not text:
                continue
            is_title = (event.get("scope") == "title"
                        or bool(latest.get("title")) and text in str(latest.get("title")))
            if is_title:
                if title_point is None:
                    title_point = end
                continue
            if body_point is None:
                problems = selection_partial_problems(text, latest.get("descriptionPlain"), latest.get("title"))
                if problems:
                    attempts[-1]["problems"] = problems
                    continue
                body_point, body_text = end, text
                break
        result["sweep"] = attempts
        check("partialDrag", body_point is not None and bool(body_text),
              {"text": (body_text or "")[:80], "length": len(body_text or ""),
               "bodyPoint": list(body_point or []), "titlePoint": list(title_point or [])})
        if body_point is None:
            raise RuntimeError("No partial body selection was produced by a drag")

        def restore_selection():
            """Dismiss any card, then drag the same body line again; returns (text, point)."""
            press((window_x + SELECTION_MENU_DOCK + 8, body_point[1]), "dismiss")
            dragged = int((read_interaction_state(home).get("selectionEvent") or {}).get("n") or 0)
            start = (body_point[0] - text_span, body_point[1])
            drag(start, body_point, "restore selection")
            latest, event = selection_after(dragged)
            text = str((latest.get("selection") or {}).get("text") or "").strip()
            return text or body_text, body_point

        def menu_now():
            return read_interaction_state(home).get("selectionMenu") or None

        def menu_rect(menu, pad=0):
            """The card's own rectangle from the painted state, in frame pixels."""
            left = (SELECTION_MENU_DOCK + menu["x"]) * scale
            top = (panel_top_screen - window_y + menu["y"]) * scale
            return {"left": int(math.floor(left)) - pad, "right": int(math.ceil(left + menu["w"] * scale)) + pad,
                    "top": int(math.floor(top)) - pad, "bottom": int(math.ceil(top + menu["h"] * scale)) + pad}

        def painted(before_frame, after_frame, menu):
            """A card really painted in its own rectangle, not a repaint elsewhere."""
            rect = menu_rect(menu, 2)
            box = changed_bounding_box(before_frame, after_frame, region=rect)
            if not box:
                return None
            area = max(1, (rect["right"] - rect["left"]) * (rect["bottom"] - rect["top"]))
            return box if box["count"] * box["sampled"] ** 2 >= area * 0.1 else None

        def press_panel(point):
            return ((point[0] - window_x) - SELECTION_MENU_DOCK,
                    (point[1] - panel_top_screen))

        restore_selection()
        park()
        before = frame("body")
        before_ups = int((read_interaction_state(home).get("rightUp") or 0))
        right_press(body_point, "body press")
        park()
        menu = menu_now()
        if not menu:
            raise RuntimeError("The right press opened no selection menu")
        # The menu's own panel-local position minus the press gives the panel
        # origin the host omits; this is the conversion the fixture must prove.
        panel_top_screen = body_point[1] - menu["y"]
        panel_origin_x = body_point[0] - menu["x"]
        opened = frame("open")
        card = painted(before, opened, menu)
        result["menuBox"] = {key: menu[key] for key in ("x", "y", "w", "h")}
        result["card"] = card
        result["panelOrigin"] = {"x": panel_origin_x - window_x, "y": panel_top_screen - window_y}
        result["rightUp"] = int((read_interaction_state(home).get("rightUp") or 0)) - before_ups
        result["fieldRight"] = read_interaction_state(home).get("fieldRight")
        check("menuOpened", card is not None and result["rightUp"] >= 1,
              {"card": card, "box": result["menuBox"], "press": list(body_point),
               "rightUp": result["rightUp"], "occluded": result.get("occluded")})
        press_px, press_py = press_panel(body_point)
        place = {"x": menu["x"], "y": menu["y"], "w": menu["w"], "h": menu["h"]}
        problems = []
        if abs(panel_origin_x - (window_x + SELECTION_MENU_DOCK)) > 2:
            problems.append(f"panel origin x {panel_origin_x - window_x} != dock {SELECTION_MENU_DOCK}")
        if abs(place["x"] - press_px) > 14 or abs(place["y"] - press_py) > 14:
            problems.append(f"card at {place['x']},{place['y']} is not at the press "
                            f"{round(press_px)},{round(press_py)}: pointer origin offset")
        if place["x"] < 0 or place["x"] + place["w"] > width:
            problems.append(f"card {place['x']}..{place['x'] + place['w']} leaves the pane {width}")
        check("menuAtPointer", not problems, problems or {"box": place, "press": list(body_point)})

        escaped = run_tool("escape", process.pid)
        time.sleep(.5)
        park()
        closed = frame("escape")
        still_shown = menu_now()
        remaining = painted(opened, closed, menu) is not None
        after_escape = read_interaction_state(home)
        check("escapeClosesMenu", escaped.returncode == 0 and still_shown is None and remaining,
              {"cardStillShown": still_shown, "cardRemoved": remaining,
               "escape": escaped.stdout.strip()})
        check("escapeKeepsReader", after_escape.get("ready") and after_escape.get("selected") == key,
              {"selected": after_escape.get("selected"), "ready": after_escape.get("ready")})
        if not (after_escape.get("ready") and after_escape.get("selected") == key):
            raise RuntimeError("Escape left the reader while a selection menu was open")

        restore_selection()
        right_press(body_point, "reopen press")
        park()
        reopened = frame("reopened")
        reopened_menu = menu_now()
        reopened_card = painted(before, reopened, reopened_menu) if reopened_menu else None
        outside = (window_x + SELECTION_MENU_DOCK + 8, body_point[1])
        pressed = press(outside, "outside press")
        park()
        after_outside = frame("outside")
        still_open = menu_now()
        cleared = reopened_menu is not None and painted(reopened, after_outside, reopened_menu) is not None
        check("outsidePressClosesMenu",
              pressed and reopened_card is not None and still_open is None and cleared,
              {"card": reopened_card, "cardStillShown": still_open, "cleared": cleared})

        # Find the two real rows by pressing candidate centres inside the state card.
        text, point = restore_selection()
        right_press(point, "row-open press")
        park()
        row_menu = menu_now()
        found, unexpected = {}, []
        if row_menu:
            for offset in SELECTION_MENU_ROW_OFFSETS:
                text, point = restore_selection()
                right_press(point, "row press")
                card_at = menu_now()
                if not card_at:
                    continue
                target = (window_x + SELECTION_MENU_DOCK + card_at["x"] + 12,
                          panel_top_screen + card_at["y"] + offset)
                before_copies = len(read_interaction_state(home).get("copies") or [])
                press(target, "row action")
                latest = read_interaction_state(home)
                copies = latest.get("copies") or []
                if len(copies) <= before_copies:
                    continue
                payload = copies[-1].get("value")
                entry = {"offset": offset, "payload": payload, "selection": text,
                         "selectionCleared": not (latest.get("selection") or {}).get("text")}
                if payload == selection_quote_payload(text, key):
                    found["quote"] = entry
                elif payload == text:
                    found["copy"] = entry
                else:
                    unexpected.append({"offset": offset, "payload": str(payload)[:80]})
                if "quote" in found and "copy" in found:
                    break
        result["rows"] = found
        result["unexpectedRows"] = unexpected
        result["selectionClearedOnPress"] = {name: entry.get("selectionCleared")
                                             for name, entry in found.items()}
        copy_problems = (["no Copy row was activated by a pointer press"] if "copy" not in found
                         else selection_copy_problems(found["copy"]["payload"],
                                                      found["copy"]["selection"]))
        check("copyRow", not copy_problems, copy_problems or found.get("copy"))
        quote_problems = (["no Copy as quote row was activated by a pointer press"]
                          if "quote" not in found else
                          selection_quote_problems(found["quote"]["payload"],
                                                   found["quote"]["selection"], key))
        check("quoteRow", not quote_problems, quote_problems or found.get("quote"))

        # Another block must not offer this block's text. The title is a distinct
        # selectable block; with no title hit, use the reader gutter.
        other_press = title_point or (window_x + SELECTION_MENU_DOCK + 8, body_point[1])
        text, point = restore_selection()
        other_ups = int((read_interaction_state(home).get("rightUp") or 0))
        right_press(other_press, "other-block press")
        other_ups = int((read_interaction_state(home).get("rightUp") or 0)) - other_ups
        park()
        other_frame = frame("other-block")
        other_menu = menu_now()
        other_card = painted(before, other_frame, other_menu) if other_menu else None
        other_payload = other_menu.get("text") if other_menu else None
        check("unrelatedBlock", other_ups >= 1 and other_menu is None
              and other_payload != text
              and other_payload != selection_quote_payload(text, key),
              {"card": other_card, "menu": other_menu, "payload": str(other_payload)[:60],
               "rightUp": other_ups, "point": list(other_press), "fromTitle": bool(title_point)})

        # A lower body selection proves bottom-edge clamping when one is reachable.
        # Walk up from the panel's bottom because the last line is the clearest.
        grabbed = int((read_interaction_state(home).get("selectionEvent") or {}).get("n") or 0)
        for offset in (680, 640, 600, 560):
            low_start = (text_left, window_y + offset)
            low_end = (text_left + text_span, low_start[1])
            if occluded(low_start) or occluded(low_end):
                note_occluded(f"low sweep {offset}", low_start if occluded(low_start) else low_end)
                continue
            if not drag(low_start, low_end, f"low sweep {offset}"):
                continue
            latest, event = selection_after(grabbed)
            number = int(event.get("n") or 0)
            if number <= grabbed:
                continue
            grabbed = number
            text = str(event.get("text") or "").strip()
            if text and text != str(latest.get("title") or "").strip() and not selection_partial_problems(
                    text, latest.get("descriptionPlain"), latest.get("title")):
                low_point, low_text = low_end, text
                break

        # Right edge: the card must move inside the pane, not overflow it. The
        # press y stays below any foreign window over the panel's top half.
        text, point = restore_selection()
        edge_y = min(window_y + 640, max(window_y + 440, point[1]))
        edge = (window_x + SELECTION_MENU_DOCK + width - 24, edge_y)
        right_press(edge, "right-edge press")
        park()
        edge_menu = menu_now()
        edge_frame = frame("edge")
        edge_card = painted(before, edge_frame, edge_menu) if edge_menu else None
        result["edgeCard"] = edge_card
        result["edgeMenu"] = {key: (edge_menu or {}).get(key) for key in ("x", "y", "w", "h")}
        edge_px, _ = press_panel(edge)
        problems = []
        if not edge_menu:
            problems.append("no menu card painted after the edge press")
        else:
            if edge_menu["x"] + edge_menu["w"] > width - 8 + 1:
                problems.append(f"card right {edge_menu['x'] + edge_menu['w']} overflows the pane {width}")
            if edge_menu["x"] < 7:
                problems.append(f"card left {edge_menu['x']} is outside the pane")
            if edge_menu["x"] >= edge_px - 8:
                problems.append(f"card left {edge_menu['x']} stayed at the press {round(edge_px)}")
            if edge_card is None:
                problems.append("the clamped card was not painted in its own rectangle")
        check("rightEdgeClamp", not problems, problems or {"card": edge_card,
                                                          "box": result["edgeMenu"], "press": list(edge)})

        if low_point:
            text, point = restore_selection()
            bottom = (window_x + SELECTION_MENU_DOCK + width - 40, low_point[1])
            right_press(bottom, "bottom-edge press")
            park()
            bottom_menu = menu_now()
            bottom_frame = frame("bottom")
            bottom_card = painted(before, bottom_frame, bottom_menu) if bottom_menu else None
            _, bottom_py = press_panel(bottom)
            problems = []
            if not bottom_menu:
                problems.append("no menu card painted after the bottom-edge press")
            else:
                if bottom_menu["y"] + bottom_menu["h"] > height - 8 + 1:
                    problems.append(f"card bottom {bottom_menu['y'] + bottom_menu['h']} overflows the pane {height}")
                if bottom_menu["y"] < 7:
                    problems.append(f"card top {bottom_menu['y']} is outside the pane")
                if bottom_menu["y"] >= bottom_py - 8:
                    problems.append(f"card top {bottom_menu['y']} stayed below the press {round(bottom_py)}")
                if bottom_card is None:
                    problems.append("the clamped card was not painted in its own rectangle")
            check("bottomEdgeClamp", not problems, problems or {"card": bottom_card,
                                                               "press": list(bottom)})
        else:
            check("bottomEdgeClamp", True, "no body selection near the bottom edge was reachable",
                  advisory=True)

        # Shift+F10 is the documented issue-menu chord; record whether it opens a
        # selection menu and whether Return copies the selected text.
        text, point = restore_selection()
        posted = run_tool("keys", process.pid, SELECTION_MENU_KEYS["f10"], 1)
        time.sleep(.5)
        park()
        key_card = changed_bounding_box(before, frame("keyboard"))
        keyboard = {"status": "not observed", "card": key_card}
        if posted.returncode == 0 and key_card:
            run_tool("keys", process.pid, SELECTION_MENU_KEYS["return"], 0)
            time.sleep(.5)
            copies = read_interaction_state(home).get("copies") or []
            payload = (copies[-1] or {}).get("value") if copies else None
            if payload == text or payload == selection_quote_payload(text, key):
                keyboard = {"status": "passed", "payload": str(payload)[:80]}
            else:
                keyboard = {"status": "other action", "payload": str(payload)[:80]}
        result["keyboard"] = keyboard
        check("keyboardActivation", keyboard.get("status") == "passed", keyboard, advisory=True)

        status = app_status(app, env)
        if status.get("errors"):
            check("nativeErrors", False, status["errors"])
        if status.get("overlays"):
            check("overlays", False, status["overlays"])
    except Exception as error:
        result["error"] = str(error)
        check("completed", False, str(error))
        with contextlib.suppress(Exception):
            (output_dir / "selection-app.log").write_bytes((base / "app.log").read_bytes())
            (output_dir / "selection-last-state.json").write_text(
                json.dumps(read_interaction_state(home), indent=2) + "\n")
            subprocess.run([app, "shot", str(output_dir / "selection-failure.png")], env=env,
                           capture_output=True, timeout=10)
    result["ok"] = bool(checks) and all(item["pass"] for item in checks if not item.get("advisory"))
    failures = [item["name"] for item in checks
                if not item["pass"] and not item.get("advisory")]
    print("Selection menu: " + ("PASS" if result["ok"] else
                                "FAIL: " + "; ".join(failures or [result.get("error", "unknown")])),
          flush=True)
    return result, ([] if result["ok"] else ["selection menu"])


def selection_menu_only_verification(verification, failures):
    """--selection-menu-check is focused evidence: ok at most, never complete."""
    verification.update(ok=not failures, complete=False, skippedChecks=list(SELECTION_ONLY_SKIPPED))
    return verification


def capture_menu_evidence(app, env, process, home, output_dir, base):
    """Run the three native More-menu checks and retain one open frame per width."""
    results, failures = {}, []
    try:
        tool = native_input_tool(base)
    except Exception as error:
        results["error"] = str(error)
        return results, [f"menu: {error}"]
    for item in MENU_EVIDENCE:
        path = home / f"menu-evidence-{item['width']}.json"
        frame = output_dir / f"menu-{item['width']}.png"
        result = {"width": item["width"], "height": item["height"], "frame": str(frame)}
        try:
            path.unlink(missing_ok=True)
            name, _ = menu_layout(item)
            subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})],
                           env=env, capture_output=True, timeout=5, check=True)
            evidence = None
            for _ in range(300):
                if path.exists():
                    evidence = json.loads(path.read_text())
                    break
                time.sleep(.1)
            if evidence is None:
                raise RuntimeError("Native menu evidence did not complete")
            (output_dir / f"menu-evidence-{item['width']}.json").write_text(
                json.dumps(evidence, indent=2) + "\n")
            result.update(capture_menu_pixels(app, env, process, tool, home, base,
                                              item, evidence, output_dir))
            status = app_status(app, env)
            if status.get("errors"):
                result["checks"].append({"name": "nativeErrors", "pass": False,
                                         "detail": status["errors"]})
            if status.get("overlays"):
                result["checks"].append({"name": "overlays", "pass": False,
                                         "detail": status["overlays"]})
            result["ok"] = all(check["pass"] for check in result["checks"])
        except Exception as error:
            result.update(ok=False, error=str(error))
        if not result.get("ok"):
            failures.append(str(item["width"]))
        results[str(item["width"])] = result
        if result.get("ok"):
            detail = "PASS"
        else:
            failed = [check["name"] for check in result.get("checks", []) if not check["pass"]]
            detail = "FAIL: " + ("; ".join(failed) if failed else result.get("error", "unknown error"))
            if result.get("pointer"):
                detail += " " + json.dumps({"pointer": result["pointer"],
                                            "immediateCard": result.get("immediateCard")})
        print(f"Header menu: {item['width']}x{item['height']} {detail}", flush=True)
    return results, failures


def keyboard_entry(binary=None, output_dir=None):
    """Check pane.go entry and PID-targeted Escape in an isolated fictional host."""
    if sys.platform != "darwin":
        raise SystemExit("--keyboard-entry requires macOS for the CGEventPostToPid Escape helper")
    output_dir = Path(output_dir).resolve() if output_dir else Path(tempfile.mkdtemp(prefix="jira-peek-keyboard-"))
    output_dir.mkdir(parents=True, exist_ok=True)
    print("Fictional keyboard evidence: " + str(output_dir), flush=True)
    app, core = select_app_binary(binary), shutil.which("hc")
    if not app or not core:
        raise SystemExit("herdr-app and hc are required for the keyboard-entry check")
    app = str(Path(app).resolve())
    personal_log = Path.home() / ".config/herdr-app" / KEYBOARD_EVENT_LOG
    personal_before = file_signature(personal_log)
    with tempfile.TemporaryDirectory(prefix="peek-keyboard-") as temporary:
        base = Path(temporary).resolve()
        home = base / "app"
        env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()
               and not k.startswith(("HERDR_", "HC_", "TWG_", "CURL_", "SSL_", "JIRA_PEEK_"))}
        env.update(HERDR_APP_HOME=str(home), HERDR_TELEMETRY="0", HC_SESSION="jpk",
                   HERDR_RELEASES_URL="http://127.0.0.1:9", HC_SOCKET=str(base / "hc.sock"),
                   XDG_STATE_HOME=str(base / "state"), XDG_CONFIG_HOME=str(base / "config"),
                   XDG_CACHE_HOME=str(base / "cache"), XDG_RUNTIME_DIR=str(base / "run"))
        identity = host_identity(app, env)
        print("Native host: " + identity["version"] + " · " + app, flush=True)
        for directory in (home / "layouts", home / "mods", home / "data/jira-peek",
                          base / "run", base / "config/herdr-core"):
            directory.mkdir(parents=True, mode=0o700)
        (base / "config/herdr-core/config.toml").write_text("notes = false\n")
        mod = home / "mods/jira-peek"
        shutil.copytree(ROOT / "mods/jira-peek", mod)
        (mod / "main.js").rename(mod / "panel.js")
        (mod / "main.js").write_text(KEYBOARD_WRAPPER)
        (home / "settings.json").write_text(json.dumps({"core": core, "telemetry": False,
                                                        "sounds": {"enabled": False}, "appearance": "dark"}))
        (home / "shared.json").write_text(json.dumps({"frame.welcomed": "skipped"}))
        (home / "update-notes.json").write_text(json.dumps({"last_run": identity["version"].split()[-1], "presented": []}))
        event_log = home / KEYBOARD_EVENT_LOG
        evidence = {
            "output": str(output_dir),
            "host": identity,
            "herdr_app": identity["version"].split()[-1],
            "herdr_core": subprocess.check_output([core, "--version"], env=env, text=True).strip(),
            "fixture": {
                "app_home": str(home),
                "event_log": str(event_log),
                "personal_event_log": str(personal_log),
                "personal_event_log_before": personal_before,
                "mod_sha256": hashlib.sha256((ROOT / "mods/jira-peek/main.js").read_bytes()).hexdigest(),
            },
            "panes": {},
            "entry": {"verified": False, "method": "pane.go", "direction": "right"},
            "escape": {"verified": False, "attempted": False, "blocker": "Entry did not pass; Escape was not run"},
        }
        log = (base / "app.log").open("w")
        process = subprocess.Popen([app], env=env, stdout=log, stderr=log)
        try:
            try:
                ready = False
                for _ in range(75):
                    result = run_command(env, app, "status")
                    if result.returncode == 0:
                        ready = True
                        break
                    if process.poll() is not None:
                        break
                    time.sleep(.2)
                if not ready:
                    raise RuntimeError("Isolated Herdr window did not become ready")
                verify_host_identity(app, env, identity)
                created = run_command(env, app, "do", "space.new", json.dumps({
                    "name": "Fictional keyboard entry", "folder": str(base),
                    "argv": [sys.executable, str(OUT / "input-receiver.py"), str(home)]}), check=True, timeout=10)
                space = json.loads(created.stdout)
                time.sleep(1)
                listing = json.loads(run_command(env, app, "ls", check=True).stdout)
                terminal_pane = next((terminal["pane"] for item in listing["spaces"]
                                      for tab in item["tabs"] for terminal in tab["terminals"]
                                      if terminal["terminal"] == space["terminal"]), None)
                if not terminal_pane:
                    raise RuntimeError("Fictional space did not expose its terminal pane")
                split = run_command(env, app, "do", "pane.split", json.dumps({
                    "direction": "right", "pane": terminal_pane, "mod": "jira-peek",
                    "props": {"demo": True, "fixtureAppHome": str(home)}}), check=True)
                mod_pane = json.loads(split.stdout)["pane"]
                evidence["panes"] = {"terminal": terminal_pane, "mod": mod_pane}
                init_records = []
                for _ in range(80):
                    init_records = [record for record in read_json_lines(event_log)
                                    if record.get("kind") == "init"]
                    if init_records or process.poll() is not None:
                        break
                    time.sleep(.1)
                if not init_records:
                    raise RuntimeError("Instrumented mod did not record an isolated init; refusing to claim entry or isolation")
                if any(record.get("home") != str(home) or record.get("expected") != str(home)
                       for record in init_records):
                    raise RuntimeError("Instrumented mod did not resolve appHome() to the isolated HERDR_APP_HOME")
                if file_signature(personal_log) != personal_before:
                    raise RuntimeError("Keyboard fixture touched the personal app home log; stopping without cleaning it up: " + str(personal_log))
                # The mod's origin tracker samples every 100ms; keep the
                # terminal focused long enough that entry records its source.
                run_command(env, app, "do", "pane.focus", json.dumps({"terminal": space["terminal"]}), check=True)
                time.sleep(.8)
                focused_before, seen_before = wait_for_focus(app, env, terminal_pane, timeout=2)
                evidence["entry"].update(focused_before=focused_before, observed_before=seen_before)
                run_command(env, app, "shot", str(output_dir / "keyboard-terminal.png"), check=True)
                if focused_before != terminal_pane:
                    evidence["entry"]["blocker"] = f"Terminal pane did not take focus before entry; focused_pane={focused_before}"
                else:
                    run_command(env, app, "do", "pane.go", json.dumps({"direction": "right"}), check=True)
                    focused_after, seen_after = wait_for_focus(app, env, mod_pane, timeout=4)
                    status = app_status(app, env)
                    evidence["entry"].update(focused_after=focused_after, observed_after=seen_after,
                                             errors=status.get("errors", []), overlays=status.get("overlays", []))
                    if focused_after != mod_pane:
                        evidence["entry"]["blocker"] = f"pane.go right did not focus the Peek pane; focused_pane={focused_after}"
                    elif status.get("errors"):
                        evidence["entry"]["blocker"] = "Peek pane reported native errors: " + json.dumps(status["errors"])
                    elif status.get("overlays"):
                        evidence["entry"]["blocker"] = "An overlay obscured the Peek pane: " + json.dumps(status["overlays"])
                    else:
                        evidence["entry"]["verified"] = True
                run_command(env, app, "shot", str(output_dir / "keyboard-entry.png"), check=True)
                if evidence["entry"]["verified"]:
                    escape = evidence["escape"]
                    escape["blocker"] = None
                    try:
                        process_output = run_command(env, "ps", "-axo", "pid=,command=", check=True).stdout
                        process_table = parse_process_table(process_output)
                        other_herdr = herdr_process_ids(process_output) - {process.pid}
                        escape["other_herdr_count"] = len(other_herdr)
                        escape["target"] = verify_escape_target(process.pid, app, process_table, other_herdr)
                        helper_source = base / "post-escape.c"
                        helper_source.write_text(ESCAPE_HELPER)
                        try:
                            compiled = subprocess.run(
                                ["clang", "-O2", "-framework", "ApplicationServices", "-o",
                                 str(base / "post-escape"), str(helper_source)],
                                env=env, capture_output=True, text=True, timeout=60)
                        except OSError as error:
                            escape["blocker"] = "clang unavailable for the CGEventPostToPid helper: " + str(error)
                        else:
                            if compiled.returncode:
                                escape["blocker"] = "CGEventPostToPid helper did not compile: " + (
                                    compiled.stderr.strip() or compiled.stdout.strip())
                            else:
                                escape["attempted"] = True
                                posted = run_command(env, str(base / "post-escape"), str(process.pid), timeout=10)
                                escape["helper"] = {"returncode": posted.returncode,
                                                    "stderr": posted.stderr.strip(), "stdout": posted.stdout.strip()}
                                if posted.returncode:
                                    escape["blocker"] = (
                                        f"CGEventPostToPid helper failed ({posted.returncode}): "
                                        + (posted.stderr.strip() or posted.stdout.strip()))
                                else:
                                    focused_after, seen_after = wait_for_focus(app, env, terminal_pane, timeout=5)
                                    # Logging is asynchronous; wait briefly before
                                    # recording the advisory key-delivery evidence.
                                    received = False
                                    for _ in range(10):
                                        received = any(record.get("kind") == "key"
                                                       and str(record.get("key", "")).lower() == "escape"
                                                       for record in read_json_lines(event_log))
                                        if received:
                                            break
                                        time.sleep(.1)
                                    escape.update(focused_after=focused_after, observed_after=seen_after,
                                                  mod_received_escape=received)
                                    if focused_after == terminal_pane:
                                        escape["verified"] = True
                                    else:
                                        escape["blocker"] = (
                                            f"Escape posted to isolated pid {process.pid} but focused_pane stayed {focused_after}"
                                            + ("; the mod recorded the key" if received else "; the mod did not record the key"))
                    except RuntimeError as error:
                        escape["blocker"] = str(error)
                    run_command(env, app, "shot", str(output_dir / "keyboard-escape.png"), check=True)
                records = read_json_lines(event_log)
                evidence["fixture"].update(event_log_records=len(records),
                                            event_log_homes=sorted({record.get("home") for record in records}))
                if any(record.get("home") != str(home) for record in records):
                    raise RuntimeError("Instrumented mod logged outside the isolated HERDR_APP_HOME")
                if file_signature(personal_log) != personal_before:
                    raise RuntimeError("Keyboard fixture touched the personal app home log; stopping without cleaning it up: " + str(personal_log))
                evidence["fixture"]["personal_event_log_after"] = file_signature(personal_log)
                verify_host_identity(app, env, identity)
                outcome = keyboard_outcome(evidence["entry"]["verified"], evidence["escape"]["verified"],
                                           evidence["escape"].get("blocker"))
                evidence["ok"], evidence["entry_ok"], evidence["status"] = (
                    outcome["ok"], outcome["entry_ok"], outcome["status"])
                evidence["entry"]["verified"] = outcome["entry"]["verified"]
                evidence["escape"].update(outcome["escape"])
                log.flush()
                (output_dir / "keyboard-app.log").write_bytes((base / "app.log").read_bytes())
                if event_log.exists():
                    (output_dir / "keyboard-event-log.jsonl").write_bytes(event_log.read_bytes())
                (output_dir / "keyboard-entry.json").write_text(json.dumps(evidence, indent=2) + "\n")
            except Exception as error:
                evidence["ok"], evidence["status"] = False, "error"
                evidence["error"] = str(error)
                evidence["entry_ok"] = evidence["entry"]["verified"]
                if not evidence["escape"].get("verified"):
                    evidence["escape"]["blocker"] = evidence["escape"].get("blocker") or str(error)
                try:
                    log.flush()
                    (output_dir / "keyboard-app.log").write_bytes((base / "app.log").read_bytes())
                    if event_log.exists():
                        (output_dir / "keyboard-event-log.jsonl").write_bytes(event_log.read_bytes())
                    (output_dir / "keyboard-entry.json").write_text(json.dumps(evidence, indent=2) + "\n")
                except OSError:
                    pass
                raise
        finally:
            subprocess.run([app, "do", "app.quit"], env=env, capture_output=True, timeout=5)
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)
            subprocess.run([core, "server", "stop"], env=env, capture_output=True, timeout=10)
            log.close()
    print("Pane entry: " + ("PASS" if evidence["entry"]["verified"] else "FAIL")
          + " (" + str(evidence["entry"].get("focused_before")) + " -> "
          + str(evidence["entry"].get("focused_after")) + ")", flush=True)
    print("Escape: " + ("PASS" if evidence["escape"]["verified"] else "UNVERIFIED: "
                        + str(evidence["escape"].get("blocker"))), flush=True)
    print("Keyboard evidence: " + str(output_dir / "keyboard-entry.json"), flush=True)
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", action="store_true", help="Capture native app frames (the default; retained for compatibility)")
    parser.add_argument("--app-review", action="store_true", help="Keep the isolated window open until Enter for interaction review")
    parser.add_argument("--row-stress", action="store_true", help="Exercise more than 10,000 native row allocations and retirements")
    parser.add_argument("--menu-check", action="store_true", help="Run only the isolated header More-menu evidence")
    parser.add_argument("--interaction-check", action="store_true", help="Run only the isolated pointer Pin/Unpin/Pin, Copy as Markdown clipboard and What's new URL evidence (macOS; keep input idle)")
    parser.add_argument("--selection-menu-check", action="store_true", help="Run only the isolated reader selection-menu evidence: partial drag, right press, Copy / Copy as quote payloads, Escape, outside press, edge clamping (macOS; keep input idle; payloads are recorded in the fixture, never the pasteboard)")
    parser.add_argument("--diagnostic-without-focus-tests", action="store_true", help="Run remaining integration checks while explicitly excluding the two known native focus failures; never native acceptance")
    parser.add_argument("--bridge-binary", type=Path, help="Use an alternate bridge executable only inside the disposable fixture")
    parser.add_argument("--await-activation", action="store_true", help="Pause before integration so the isolated window can be activated for focus checks")
    parser.add_argument("--panel-revision", help="Use panel/model from this local Git revision in the disposable installation")
    parser.add_argument("--app-binary", type=Path, help="Desktop executable; defaults to the installed macOS bundle, otherwise herdr-app on PATH")
    parser.add_argument("--output-dir", type=Path, help="Write QA frames and evidence here instead of the four documentation images")
    parser.add_argument("--keyboard-entry", action="store_true", help="Check pane.go entry and PID-targeted Escape in the isolated fictional host (macOS only)")
    parser.add_argument("--no-pointer", action="store_true", help="With --output-dir, skip only the pointer-driven header menu evidence. Partial evidence (complete:false), never a release gate")
    args = parser.parse_args()
    conflict = flag_conflicts(args)
    if conflict:
        parser.error(conflict)
    if args.keyboard_entry:
        result = keyboard_entry(args.app_binary, args.output_dir)
        if not result.get("ok"):
            raise SystemExit(1)
        return
    capture_app(args.app_binary, review=args.app_review, output_dir=args.output_dir, row_stress=args.row_stress, panel_revision=args.panel_revision, await_activation=args.await_activation, bridge_binary=args.bridge_binary, diagnostic_without_focus=args.diagnostic_without_focus_tests, menu_only=args.menu_check, no_pointer=args.no_pointer, interaction_only=args.interaction_check, selection_menu_only=args.selection_menu_check)


def production_bridge():
    target = {"Darwin": "macos", "Linux": "linux"}.get(platform.system())
    arch = {"arm64": "aarch64", "aarch64": "aarch64", "x86_64": "x86_64"}.get(platform.machine())
    binary = ROOT / ".release-runtime" / f"jira-peek-bridge-{target}-{arch}"
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise RuntimeError("Build host assets with python3 scripts/package-runtime.py")
    return binary


def attach_fixture(home, source, app, env):
    """Prepare the real toolbar beside a clean install, then copy fixture outputs."""
    with tempfile.TemporaryDirectory(prefix="peek-attachment-", dir=home.parent) as temporary:
        staging = Path(temporary)
        shutil.copytree(home / "layouts", staging / "layouts")
        shutil.copytree(home / "mods", staging / "mods", ignore=shutil.ignore_patterns("jira-peek"))
        if (home / "keys.json").is_file():
            shutil.copy2(home / "keys.json", staging / "keys.json")
        subprocess.run([production_bridge(), "manage", "install", "--source-root", ROOT,
                        "--app-home", staging, "--attach", source],
                       env=env, capture_output=True, timeout=60, check=True)
        name = f"{source}-jira-peek.json"
        prepared = staging / "layouts" / name
        layout = json.loads(prepared.read_text())
        toolbar = next(node["content"]["mod"] for node in layout_nodes(layout)
                       if str(node.get("content", {}).get("mod", "")).endswith("tabs-jira-peek"))
        generated = staging / "mods" / toolbar
        subprocess.run([app, "check", str(generated)], env=env, capture_output=True, timeout=60, check=True)
        shutil.copytree(generated, home / "mods" / toolbar, dirs_exist_ok=True)
        shutil.copy2(prepared, home / "layouts" / name)


# Stock sheet base frames: terminal focused, sidebar hidden, Peek visible in the
# generated column. Keep the original QA combinations for comparison.
SHEET_EVIDENCE = (
    {"theme": "graphite", "gap": "off", "frame": "sheet-graphite"},
    {"theme": "paper", "gap": "8", "frame": "sheet-paper"},
    {"theme": "fixture-slate", "gap": "12", "frame": "sheet-fixture-slate"},
)
# Two extra base frames separate the two variables. `sheet-paper-off` repeats
# the graphite/off setup with only the theme changed; `sheet-graphite-8` repeats
# the paper/8 setup with only the theme changed. Both use the same width, focus
# and visibility as the frames they pair with.
SHEET_MATRIX = (
    {"theme": "paper", "gap": "off", "frame": "sheet-paper-off"},
    {"theme": "graphite", "gap": "8", "frame": "sheet-graphite-8"},
)


def sheet_variant(template, theme, gap):
    """Build one stock-sheet variant without changing its size or pane order."""
    layout = json.loads(template)
    layout["theme"] = theme
    layout["options"]["pane_gaps"]["default"] = gap
    find_layout_node(layout, "sidebar")["hidden"] = True
    panel = find_layout_node(layout, "jira-peek")
    find_layout_node(panel, "jira-peek-view")["content"]["props"].update(demo=True, sheetCheck="column")
    panel["hidden"] = False
    return layout


def show_one_terminal(layout, address):
    """Replace the stock tab block with one terminal. Options that style tab
    content would then make the host reject the whole layout, so drop only those."""
    find_layout_node(layout, "main")["content"] = {"terminal": address}
    for option in layout.get("options", {}).values():
        for patches in option.get("set", {}).values():
            if "main" in patches:
                patches["main"].pop("content", None)
                if not patches["main"]:
                    del patches["main"]


def require_review_layout(app, env, name, timeout=5):
    """Show a review layout once: `layout.switch` succeeds even when the host
    then rejects the file, so read the status before the review starts."""
    subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})],
                   env=env, capture_output=True, timeout=5, check=True)
    deadline = time.monotonic() + timeout
    status = {}
    while status.get("layout") != name and time.monotonic() < deadline:
        time.sleep(.5)
        status = app_status(app, env)
        if status.get("errors"):
            raise RuntimeError(f"Review layout {name} was rejected: " + json.dumps(status["errors"]))
    if status.get("layout") != name:
        raise RuntimeError(f"Review layout {name} did not appear")


def has_stock_sheet(template):
    """False on a host without a sheet; raise when the attached sheet is incomplete."""
    stock = json.loads(template)
    ids = {node.get("id") for node in layout_nodes(stock)}
    if "sheet" not in ids and "panel-body" not in ids:
        return False
    try:
        sheet = find_layout_node(stock, "sheet")
        stack = find_layout_node(sheet, "panel-body")
        column = next(child for child in sheet.get("children", []) if child.get("id") == "jira-peek")
        view = find_layout_node(column, "jira-peek-view")
    except StopIteration:
        raise RuntimeError("Expected the Files/Changes stack and embedded Jira Peek column in the stock sheet") from None
    if (stack.get("type") != "stack" or column.get("type") != "column"
            or view.get("content", {}).get("mod") != "jira-peek"):
        raise RuntimeError("Unexpected stock sheet stack or panel type")
    return True


def require_gallery_sheet(template):
    if not has_stock_sheet(template):
        raise RuntimeError("The gallery needs a host with the stock sheet; no public image was written")


def open_catalog_space(app, env, home, folder, transcript=None):
    """Open a fictional space whose terminal only records input."""
    argv = [sys.executable, str(OUT / "input-receiver.py"), str(home)]
    if transcript:
        argv.append(str(transcript))
    subprocess.run([app, "do", "space.new", json.dumps({"name": "Catalog", "folder": str(folder), "argv": argv})],
                   env=env, capture_output=True, timeout=5, check=True)


def create_gallery_project(folder, env):
    """A small fictional Git repository with two uncommitted edits."""
    git_env = {k: v for k, v in env.items() if not k.startswith("GIT_")}
    git_env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                   GIT_AUTHOR_DATE="2026-10-31T09:00:00Z", GIT_COMMITTER_DATE="2026-10-31T09:00:00Z")

    def git(*args):
        subprocess.run(["git", "-C", str(folder), *args], env=git_env, check=True,
                       capture_output=True, timeout=10)

    for name, text in GALLERY_FILES.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_text(text)
    git("init", "--template=")
    git("symbolic-ref", "HEAD", "refs/heads/" + GALLERY_BRANCH)
    git("config", "user.name", "Alex Example")
    git("config", "user.email", "alex@example.test")
    git("config", "commit.gpgsign", "false")
    git("add", ".")
    git("commit", "-m", "DEMO-1019 Add keyboard navigation")
    for name, text in GALLERY_EDITS.items():
        (folder / name).write_text(text)


def gallery_variant(template, theme):
    """The stock sheet with Files/Changes and Jira Peek both open."""
    layout = sheet_variant(template, theme, GALLERY_GAP)
    find_layout_node(layout, "panel")["hidden"] = False
    return layout


def capture_gallery_sheet(app, env, home, base):
    """Write the two hero images from the installed stock sheet."""
    template = (home / "layouts/main-jira-peek.json").read_text()
    require_gallery_sheet(template)
    # Under the isolated HOME, so the host never paints a temporary path.
    folder = Path(env["HOME"]) / "Catalog"
    folder.mkdir(parents=True)
    create_gallery_project(folder, env)
    transcript = base / "gallery-transcript.txt"
    # The receiver's terminal is raw, so each line needs its own carriage return.
    transcript.write_bytes(("\x1b]0;Catalog\x07\x1b[2J\x1b[H" + "\r\n".join(GALLERY_TRANSCRIPT)).encode())
    for stale in ("fixture-discovery", "fixture-receiver-ready"):
        (home / stale).unlink(missing_ok=True)
    open_catalog_space(app, env, home, folder, transcript)
    # The host would name the tab after the receiver's interpreter.
    subprocess.run([app, "do", "tab.rename", '{"name":"filters"}'],
                   env=env, capture_output=True, timeout=5, check=True)
    for _ in range(50):
        if (home / "fixture-receiver-ready").exists():
            break
        time.sleep(.1)
    else:
        raise RuntimeError("The gallery terminal did not start")
    for name, theme, target in GALLERY_SHEET:
        (home / f"layouts/{name}.json").write_text(json.dumps(gallery_variant(template, theme)))
        subprocess.run([app, "do", "layout.switch", json.dumps({"name": name})],
                       env=env, capture_output=True, timeout=5, check=True)
        # The file list, Git status and panel load after the layout switch.
        time.sleep(3)
        status = app_status(app, env)
        if status.get("errors") or status.get("overlays"):
            raise RuntimeError("Obscured sheet fixture or host error; refusing to publish " + target.name)
        capture_mode_frame(app, env, target, base)
        print("Captured stock sheet demo: " + target.name)


def capture_sheet_evidence(app, env, home, output_dir, base):
    """Use the installed toolbar and the host's Files/Changes stack in a fictional space."""
    template = (home / "layouts/main-jira-peek.json").read_text()
    if not has_stock_sheet(template):
        print("Skipping native sheet integration on a layout without a sheet", flush=True)
        return []

    def command(action, **args):
        subprocess.run([app, "do", action, json.dumps(args)], env=env, capture_output=True, timeout=5, check=True)

    folder = base / "Catalog"
    folder.mkdir()
    (folder / "filters.js").write_text("export const filters = [];\n")
    (home / "fixture-discovery").write_text("DEMO-1042")
    open_catalog_space(app, env, home, folder)
    frames = []

    def frame(label):
        time.sleep(.6)
        status = app_status(app, env)
        if status.get("errors") or status.get("overlays"):
            raise RuntimeError("Obscured sheet fixture or host error in " + label)
        capture_mode_frame(app, env, output_dir / (label + ".png"), base)
        frames.append(label)
        return status.get("focused_pane")

    def variant(theme, gap, name):
        layout = sheet_variant(template, theme, gap)
        (home / f"layouts/{name}.json").write_text(json.dumps(layout))
        command("layout.switch", name=name)
        time.sleep(.5)
        return layout

    for item in SHEET_EVIDENCE:
        theme, gap, name = item["theme"], item["gap"], item["frame"]
        layout = variant(theme, gap, name)
        terminal = frame(name)
        if theme == "graphite":
            panel = find_layout_node(layout, "jira-peek")
            view = find_layout_node(panel, "jira-peek-view")
            command("pane.go", direction="right")
            if frame(name + "-focus") == terminal:
                # A layout mod can keep the underlying terminal pane ID.
                if (output_dir / (name + ".png")).read_bytes() == (output_dir / (name + "-focus.png")).read_bytes():
                    raise RuntimeError("No visible focus change on sheet entry")
            command("pane.go", direction="left")
            command("layout.show", id="panel")
            for child in ("files", "changes"):
                command("layout.select", stack="panel-body", child=child)
                frame(name + "-" + child)
            for action in ("hide", "show"):
                command("layout." + action, id="jira-peek")
                frame(name + "-" + action)
            (home / "fixture-discovery").write_text("\033]11;#243640\007DEMO-1042")
            frame(name + "-program")
            (home / "fixture-discovery").write_text("\033]111\007DEMO-1042")
            # A personal stack can host Peek directly. Exercise activation
            # without changing how the generated toolbar toggles its column.
            find_layout_node(layout, "sheet")["children"].remove(panel)
            find_layout_node(layout, "panel")["hidden"] = False
            stack = find_layout_node(layout, "panel-body")
            view["id"] = "jira-peek"
            view["content"]["props"]["sheetCheck"] = "stack"
            find_layout_node(layout, "tabs")["content"]["mod"] = "sheet-tabs"
            for choice in layout["options"]["pane_gaps"]["set"].values():
                choice.pop("jira-peek", None)
            stack["children"].append(view)
            (home / "layouts/peek-personal-stack.json").write_text(json.dumps(layout))
            command("layout.switch", name="peek-personal-stack")
            time.sleep(.5)
            for child, label in (("jira-peek", "open"), ("files", "away"), ("jira-peek", "return")):
                command("layout.select", stack="panel-body", child=child)
                frame("sheet-stack-" + label)
    for item in SHEET_MATRIX:
        variant(item["theme"], item["gap"], item["frame"])
        frame(item["frame"])
    for first, second in (("graphite-files", "graphite-changes"), ("graphite-hide", "graphite-show"),
                          ("stack-open", "stack-away"), ("stack-away", "stack-return")):
        if (output_dir / f"sheet-{first}.png").read_bytes() == (output_dir / f"sheet-{second}.png").read_bytes():
            raise RuntimeError(f"No visible change between {first} and {second}")
    return frames


def capture_app(binary=None, review=False, output_dir=None, row_stress=False, panel_revision=None, await_activation=False, bridge_binary=None, diagnostic_without_focus=False, menu_only=False, no_pointer=False, interaction_only=False, selection_menu_only=False):
    """Native app frames only; never use the person's app home or core socket."""
    if no_pointer and (menu_only or interaction_only or selection_menu_only or output_dir is None):
        raise SystemExit("--no-pointer needs --output-dir and cannot be combined with --menu-check, --interaction-check or --selection-menu-check")
    if review and output_dir is None:
        output_dir = tempfile.mkdtemp(prefix="jira-peek-frames-")
    if menu_only and output_dir is None:
        output_dir = tempfile.mkdtemp(prefix="jira-peek-menu-")
    if selection_menu_only and output_dir is None:
        output_dir = tempfile.mkdtemp(prefix="jira-peek-selection-menu-")
    if interaction_only and output_dir is None:
        output_dir = tempfile.mkdtemp(prefix="jira-peek-interaction-")
    output_dir = Path(output_dir).resolve() if output_dir else None
    if output_dir:
        output_dir.mkdir(parents=True, exist_ok=True)
        print("Fictional QA frames: " + str(output_dir), flush=True)
    app, core = select_app_binary(binary), shutil.which("hc")
    # A direct bundle executable lets macOS identify a separately named test
    # copy correctly; launching through a symlink can lose that bundle identity.
    app = str(Path(app).resolve()) if app else app
    if not app or not core:
        raise SystemExit("herdr-app and hc are required for native screenshots")
    with tempfile.TemporaryDirectory(prefix="peek-app-") as temporary, contextlib.ExitStack() as cleanup:
        base = Path(temporary).resolve()
        home = base / "app"
        env = {k: v for k, v in os.environ.items() if 'proxy' not in k.lower()
               and not k.startswith(("HERDR_", "HC_", "TWG_", "CURL_", "SSL_", "JIRA_PEEK_"))}
        env.update(HERDR_APP_HOME=str(home), HERDR_TELEMETRY="0", HC_SESSION="jp",
                   HERDR_RELEASES_URL="http://127.0.0.1:9",
                   HC_SOCKET=str(base / "hc.sock"), XDG_STATE_HOME=str(base / "state"),
                   XDG_CONFIG_HOME=str(base / "config"), XDG_CACHE_HOME=str(base / "cache"),
                   XDG_RUNTIME_DIR=str(base / "run"), HOME=str(base / "home"))
        (base / "home").mkdir(mode=0o700)
        identity = host_identity(app, env)
        print("Native host: " + identity["version"] + " · " + app, flush=True)
        for directory in (home / "layouts", home / "mods/capture-context", base / "run", base / "config/herdr-core"):
            directory.mkdir(parents=True, mode=0o700)
        (base / "config/herdr-core/config.toml").write_text("notes = false\n")
        subprocess.run([production_bridge(), "manage", "install", "--source-root", ROOT, "--app-home", home],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        (home / "settings.json").write_text(json.dumps({"core": core, "telemetry": False, "sounds": {"enabled": False}, "appearance": "dark"}))
        (home / "shared.json").write_text(json.dumps({"frame.welcomed": "skipped"}))
        app_version = identity["version"].split()[-1]
        (home / "update-notes.json").write_text(json.dumps({"last_run": app_version, "presented": []}))
        # Exercise the real async native exec/file-watch boundary as well as
        # the static demo. This transport has no network implementation.
        fixture_config = home / "data/jira-peek/config"
        (fixture_config / "config.sh").write_text("JIRA_BASE='https://jira.example.test'\nJIRA_SITE='jira-example'\nJIRA_PROJECTS='ABC'\n")
        fake_twg = base / "twg"
        fake_twg.write_text("#!" + sys.executable + '''
import json,os,re,sys,time
from pathlib import Path
if "whoami" in sys.argv:
    print('{"accountId":"fictional-native-reader"}'); sys.exit(0)
control=Path(os.environ["HERDR_APP_HOME"])/"fixture-response.json"
response=json.loads(control.read_text()) if control.exists() else {}
if response.get("mode") == "slow": time.sleep(6)
if response.get("mode") == "failure":
    print('{"error":"Fictional request failure"}'); sys.exit(1)
keys=[arg for arg in sys.argv if re.fullmatch(r"ABC-[0-9]+",arg)]
fields=sys.argv[sys.argv.index("--fields")+1] if "--fields" in sys.argv else ""
if response.get("delayIssue") and ("description" in fields or "--comments" in sys.argv): time.sleep(response["delayIssue"])
if response.get("metadataDelay") and fields and "description" not in fields and "--comments" not in sys.argv:
    (control.parent/"fixture-metadata-started").write_text("started")
    time.sleep(response["metadataDelay"])
if response.get("slowIssue") in keys:
    (control.parent/"fixture-issue-started").write_text("started")
    time.sleep(2)
def issue_links():
    return [{"id":str(i), "type":{"id":"1" if i < 2 else "2", "inward":"is blocked by", "outward":"relates to"},
        ("inwardIssue" if i < 2 else "outwardIssue"):{"key":"ABC-"+str(i+2),
            "fields":{"summary":"Fictional linked catalog item "+str(i+2), "status":{"name":"Open"}}}}
        for i in range(7)]
def issue(key):
    if response.get("rich"):
        summary="Keep catalog filters when returning from an item"
        description="Returning to the fictional catalog should restore filters and reading position.\\n\\n" + "\\n\\n".join("Acceptance step %d: keep the chosen category and price range visible. Keyboard and pointer navigation must preserve the reader's place." % i for i in range(1,13))
        if response.get("unreadReview"):
            summary="Viewport restoration" if key in ["ABC-201","ABC-202","ABC-203","ABC-204"] else "Catalog exports"
        if response.get("readerReview"):
            summary="Catalog exports" if int(key.split("-")[1]) % 2 else "Keep catalog filters when returning from a saved item"
            def paragraph(text): return {"type":"paragraph","content":[{"type":"text","text":text}]}
            def cell(kind,text): return {"type":kind,"content":[paragraph(text)]}
            table={"type":"table","content":[
                {"type":"tableRow","content":[cell("tableHeader",text) for text in ["Capability","Basic plan","Team plan"]]},
                {"type":"tableRow","content":[cell("tableCell",text) for text in ["Saved exports",
                    "Up to 7 days from the time a fictional catalog export finishes",
                    "Up to 42 days, including archived catalog versions kept for review, with the original category and selection preserved so reviewers can compare every saved version"]]}]}
            description={"type":"doc","content":[paragraph("This fictional catalog supports two export plans. Each retention limit belongs to its named plan."),table]
                + [paragraph("Reading checkpoint %d. Preserve the chosen category and price range when returning to the catalog. This passage must remain readable while the pointer rests over it." % i) for i in range(1,21)]}
        return {"key":key,"summary":summary, "status":{"name":"Awaiting cross-team review"},
            "assignee":{"displayName":"Alex Example"},"priority":{"name":"High"},
            "customfield_10016":0,"customfield_10017":{"type":"doc","content":[
                {"type":"paragraph","content":[{"type":"text","text":"Keep the catalog category when returning."}]},
                {"type":"paragraph","content":[{"type":"text","text":"Check keyboard and pointer navigation."}]}]},
            "labels":["catalog","navigation"],"duedate":None,
            "issuelinks":issue_links(),
            "description":description,
            "comments":[{"author":{"displayName":"Sam Sample"},"created":"2026-10-31T08:00:00Z","body":"Verified with entirely fictional catalog records."}]}
    return {"key":key,"summary":"Fictional native integration","status":{"name":"Open"},"issuelinks":issue_links(),"description":"Offline integration body","comments":[]}
if "--comments" in sys.argv: print(json.dumps({"data":issue(keys[0])}))
else: print(json.dumps({"data":{"items":[{"input":key,"ok":True,"data":issue(key)} for key in keys]}}))
''')
        fake_twg.chmod(0o700)
        env["TWG_BIN_PATH"] = str(fake_twg)
        # Exercise the real token-save helper without making any network call.
        fake_curl = base / "curl"
        fake_curl.write_text("#!" + sys.executable + "\n" + (OUT / "app-setup-curl.py").read_text())
        fake_curl.chmod(0o700)
        env["CURL_BIN_PATH"] = str(fake_curl)
        # Keep the historical curl shim for --panel-revision comparisons; the
        # current Rust setup path uses real libcurl through the local TLS fixture.
        setup_tls = setup_transport(base, home)
        cleanup.callback(setup_tls.close)
        env.update(setup_tls.environment())
        mod = home / "mods/jira-peek"
        bridge_identity = None
        if bridge_binary:
            bridge_binary = Path(bridge_binary).resolve(strict=True)
            bridge_identity = {"executable": str(bridge_binary), "sha256": hashlib.sha256(bridge_binary.read_bytes()).hexdigest()}
            target = mod / "runtime/jira-peek-bridge"
            shutil.copy2(bridge_binary, target)
            (mod / "runtime/app-bridge.sh").write_text(
                "#!/bin/sh\nexec " + shlex.quote(str(target)) + ' "$@"\n')
        installed_bridge = mod / "runtime/jira-peek-bridge"
        bridge_identity = {"executable": str(installed_bridge),
                           "sha256": hashlib.sha256(installed_bridge.read_bytes()).hexdigest(),
                           "buildInfo": json.loads(subprocess.check_output([str(installed_bridge), "--build-info"]))}
        if panel_revision:
            for filename in ("main.js", "model.js"):
                (mod / filename).write_bytes(subprocess.check_output(
                    ["git", "show", f"{panel_revision}:mods/jira-peek/{filename}"], cwd=ROOT))
        (mod / "main.js").rename(mod / "panel.js")
        # Controlled host-setting input for real native font/layout checks.
        # This shim exists only in the disposable fictional fixture copy.
        panel_source_sha256 = hashlib.sha256((mod / "panel.js").read_bytes()).hexdigest()
        panel_source = (mod / "panel.js").read_text()
        menu_card_width_logical = menu_card_width_expression(panel_source)
        settings_import = "theme, settings, props,"
        if settings_import not in panel_source:
            raise RuntimeError("The font fixture must be updated for the current panel imports")
        panel_source = panel_source.replace(settings_import, "theme, settings as fixtureSettings, props,", 1)
        # props() is scoped to the currently rendering entity. Forward the
        # controlled font to retained rows on creation and invalidation too.
        for constructor in ("SelectedIssueRow", "ResultRowActions"):
            token = f"return cx.new({constructor}, {{"
            if token not in panel_source:
                raise RuntimeError("The retained-row font fixture must be updated")
            panel_source = panel_source.replace(token, token + " fixtureUiFontSize: props()?.fixtureUiFontSize,", 1)
        panel_source = panel_source.replace(".set_props({ revision });",
            ".set_props({ revision, fixtureUiFontSize: props()?.fixtureUiFontSize });")
        panel_source += "\nfunction settings() { const value=fixtureSettings(); return props()?.fixtureUiFontSize ? {...value,ui_font_size:props().fixtureUiFontSize} : value; }\n"
        # Fixture-only attribution for the cloud Clear/rediscovery timeout.
        # Keep production errors sanitized; this rig has fictional data only.
        panel_source = panel_source.replace(
            "// A missing watcher must not silently allow stale connection data.",
            'this.fixtureInvalidationReason = "directory-watch-failed";\n'
            '          // A missing watcher must not silently allow stale connection data.')
        panel_source = panel_source.replace(
            'if (!stamp.ok || stamp.context !== this.model.config?.context) { this.invalidate(cx); return; }',
            'if (!stamp.ok || stamp.context !== this.model.config?.context) { '
            'this.fixtureInvalidationReason = "connection-stamp-changed"; this.invalidate(cx); return; }')
        # Controlled focus observation exercises automatic adoption during a real render.
        panel_source = panel_source.replace("hc, focused, terminals,", "hc, focused as fixtureFocused, terminals,")
        panel_source += '\nfunction focused() { return herdr.shared("fixture.lifecycle-focus") || fixtureFocused(); }\n'
        (mod / "panel.js").write_text(panel_source)
        (mod / "main.js").write_text('''
import Panel from "./panel.js";
import {DiscoveryModel,placedFields,stackTitleVisible} from "./model.js";
import {div} from "gpui-kit";
import {exec,props,terminals,appHome,readTextFile,writeTextFile,run,setShared,shared,theme,settings as hostSettings} from "herdr";
export default class NativeCheck extends Panel {
  adoptSource(...args) { if (!props()?.noTerminal) return super.adoptSource(...args); }
  // Disposable copy only. Since 0.18.0 the panel animates loading text
  // (pulseLoading) and refresh glyphs (button option spin); a byte-equal settle
  // loop can never pass on those frames. For the frames named in
  // ANIMATED_FRAMES only, render them static. Published mod code is unchanged
  // and every other frame keeps the real animation path.
  pulseLoading(el, ...args) { return props()?.freezeAnimation ? el : super.pulseLoading(el, ...args); }
  button(id, title, action, t, options = {}) {
    return this.fixtureTrack(id, super.button(id, title, action, t,
      props()?.freezeAnimation && options.spin ? {...options, spin: false} : options));
  }
  renderFields(...args) { this.fixtureRenderedEditor=this.fieldEditor; return super.renderFields(...args); }
  // QA-only (fixtureSelectionMenu). Record the payload at the clipboard
  // boundary instead of writing the person's shared pasteboard: the shipped
  // action, selection snapshot and quote formatting all still run.
  copy(value, cx, ...rest) {
    if (!props()?.fixtureSelectionMenu) return super.copy(value, cx, ...rest);
    this.fixtureCopies = [...(this.fixtureCopies || []), {value, label: rest[0] ?? "Copied"}];
    const sink = new Proxy(cx, {get: (target, key) => key === "write_to_clipboard" ? () => {}
      : (typeof target[key] === "function" ? target[key].bind(target) : target[key])});
    return super.copy(value, sink, ...rest);
  }
  // QA-only: the native selection callback is the only place the dragged text
  // and its end position are visible to the rig.
  handleReaderSelectionChange(blockId, scope, selection, ...rest) {
    if (props()?.fixtureSelectionMenu) this.fixtureSelectionEvent = {
      n: (this.fixtureSelectionEvent?.n || 0) + 1, blockId, scope,
      text: typeof selection?.text === "string" ? selection.text : null,
      position: selection?.position || null, range: selection?.range || null};
    return super.handleReaderSelectionChange(blockId, scope, selection, ...rest);
  }
  invalidate(cx) {
    this.fixtureInvalidation = {reason:this.fixtureInvalidationReason || "request-context-or-authentication",
      selected:this.model.current?.selected, keys:this.model.current?.keys,
      request:this.request?.phase, background:this.backgroundRequest?.phase};
    this.fixtureInvalidationReason=null;
    return super.invalidate(cx);
  }
  renderIssueActions(...args) {
    if (!this.keyWidthFixture) return super.renderIssueActions(...args);
    // Exercise an enabled Open target with fictional cached data only.
    const demo = this.demo; this.demo = false;
    try { return super.renderIssueActions(...args); } finally { this.demo = demo; }
  }
  handleCommand(command, cx) {
    if (this.keyWidthFixture && ["fixture-key-short", "fixture-key-long"].includes(command)) {
      this.select(command === "fixture-key-short" ? "DEMO-2" : "ORBITALCATALOG-123456", cx, false, false);
      this.updateSelectedRows(cx); cx.notify(); return;
    }
    return super.handleCommand(command, cx);
  }
  async bridge(...args) {
    if (args[0] === "issue" && this.fixtureDeniedIssue === args[2]) {
      await exec("/bin/sleep",["1"]); return {ok:false,error:"permission_denied"};
    }
    if (args[0] === "discover" && this.fixtureDiscovery) {
      this.fixtureDiscoveryReads=(this.fixtureDiscoveryReads || 0)+1;
      if (this.fixtureDiscoveryOmit) return {ok:true,context:args[1],rows:[{key:"ABC-702",summary:"Another fictional orchard",status:"Open"}],nextPageToken:"",isLast:true};
      if (this.fixtureRateLimit) { await exec("/bin/sleep",["1"]); return {ok:false,error:"rate_limited",retryAfter:10}; }
      if (props()?.review) {
        const response=JSON.parse(await readTextFile(appHome()+"/fixture-response.json") || "{}");
        const mode=response.mode;
        if (mode === "slow") await exec("/bin/sleep",["6"]);
        if (mode === "failure") return {ok:false,error:"request_failed"};
        if(response.discoveryStatus) return {ok:true,context:args[1],rows:[{key:"ABC-701",summary:"Refreshed fictional orchard",status:response.discoveryStatus}],nextPageToken:"",isLast:true};
        if (props()?.many) return {ok:true,context:args[1],
          rows:Array.from({length:50},(_,i)=>({key:`ABC-${701+i+(args[4]?50:0)}`,summary:`Fictional discovery orchard ${i+1+(args[4]?50:0)}`,status:"Open"})),
          nextPageToken:args[4] ? "" : "fictional-page",isLast:!!args[4]};
      }
      return {ok:true,context:args[1],rows:[{key:args[4] ? "ABC-702" : "ABC-701",summary:"Fictional discovery orchard",status:"Open"}],nextPageToken:args[4] ? "" : "fictional-page",isLast:!!args[4]};
    }
    if (["issue", "metadata"].includes(args[0])) this.fixtureJiraReads=(this.fixtureJiraReads || 0)+1;
    return super.bridge(...args);
  }
  newResultActions(cx,index) {
    this.rowStressCreated=(this.rowStressCreated || 0)+1;
    return super.newResultActions(cx,index);
  }
  openIssue(cx) {
    if (!this.keyWidthFixture && !props()?.review) return super.openIssue(cx);
    // Record the real action's URL boundary without opening an external site.
    const demo=this.demo;
    if(this.keyWidthFixture) this.demo=false;
    try {
      return super.openIssue({open_url:url => {
        const requests=shared("fixture.open-urls") || [];
        setShared("fixture.open-urls",[...requests,url]); cx.notify();
      }});
    } finally { this.demo=demo; }
  }
  // QA-only interaction evidence (fixtureInteraction). Nothing here ships: the
  // disposable copy records where tracked controls paint so a native pointer can
  // press them, intercepts the What's new URL so no browser opens, and mirrors
  // the observable state to a file the Python rig polls.
  fixtureTrack(id,element) {
    if(!props()?.fixtureInteraction || !["quick-pin","whats-new"].includes(id)) return element;
    const record=event => {
      if(!event?.bounds || !event?.position) return;
      const log=this.fixturePointer || (this.fixturePointer={}), last=log[id];
      log[id]={n:(last?.n || 0)+1,
        bounds:{x:event.bounds.x,y:event.bounds.y,width:event.bounds.width,height:event.bounds.height},
        position:{x:event.position.x,y:event.position.y}};
    };
    // A native Button may not expose pointer moves; its disposable wrapper does.
    if(id === "whats-new") return div().flex_none().on_mouse_move(record).child(element);
    return typeof element?.on_mouse_move === "function" ? element.on_mouse_move(record) || element : element;
  }
  toggle(id,...args) { return this.fixtureTrack(id,super.toggle(id,...args)); }
  openReleaseNotes(cx) {
    if(!props()?.fixtureInteraction) return super.openReleaseNotes(cx);
    // Record the real action's URL boundary without opening a browser.
    return super.openReleaseNotes({open_url:url => {
      const requests=shared("fixture.open-urls") || [];
      setShared("fixture.open-urls",[...requests,url]); cx.notify();
    }});
  }
  interactionState() {
    const s=this.model.current, selected=s?.selected || null;
    const issue=selected ? this.model.details.get(selected) : null;
    return {ready:!!(this.model.config && selected && issue && !this.demo),
      source:this.model.source || null,selected,title:issue?.summary || null,keys:s?.keys?.length || 0,
      request:this.request?.phase || null,failed:selected ? this.model.failures.has(selected) : false,
      pinnedIssueKey:s?.pinnedIssueKey || null,moreOpen:!!this.moreOpen,demo:!!this.demo,
      installedVersion:this.installedVersion || null,interceptsOpenUrl:true,
      openUrls:shared("fixture.open-urls") || [],copyNote:this.copyNote || null,
      selection:this.readerSelection ? {blockId:this.readerSelection.blockId,scope:this.readerSelection.scope,
        key:this.readerSelection.key,text:this.readerSelection.text} : null,
      selectionEvent:this.fixtureSelectionEvent || null,
      fieldRight:this.fixtureFieldRight || null,
      rightUp:this.fixtureRightUp || 0,
      selectionMenu:this.readerSelectionMenu ? {blockId:this.readerSelectionMenu.blockId,
        text:this.readerSelectionMenu.text,x:this.readerSelectionMenu.x,y:this.readerSelectionMenu.y,
        w:this.selectionMenuWidth(),h:this.selectionMenuHeight()} : null,
      copies:this.fixtureCopies || [],
      descriptionPlain:(() => { const d=issue?.description, out=[];
        const walk=value => { if (typeof value === "string") { out.push(value); return; }
          if (Array.isArray(value)) { value.forEach(walk); return; }
          if (value && typeof value === "object") {
            if (typeof value.text === "string") out.push(value.text);
            if (Array.isArray(value.content)) value.content.forEach(walk); } };
        walk(d); return out.join("\\n"); })(),
      width:this.width,height:this.height,presentation:this.presentation,
      pointer:this.fixturePointer || {}};
  }
  keyDown(event,cx,context) {
    if(props()?.review && String(event.key).toLowerCase() === "tab") this.reviewFocusEvent=Date.now();
    return super.keyDown(event,cx,context);
  }
  modeEvidence(cx) {
    const mode=props()?.modeEvidence;
    if(!mode) return;
    const requested={width:Number(props()?.modeWidth),height:Number(props()?.modeHeight)};
    const expected=props()?.modePresentation;
    this.fixtureModeOrder=[]; this.fixtureModeSurface=null;
    // Split and Stack show the list; Card and Guard stay single-surface.
    this.issuesExpanded=mode === "split" || mode === "stack";
    if(mode === "stack-fields") {
      // Move two configured fields to Header so the reader grid is exercised.
      const layout=this.currentFieldLayout(), moved=new Set(["assignee","priority"]);
      this.fieldLayout={...layout,fields:layout.fields.map(field =>
        moved.has(field.id) ? {...field,section:"header"} : field)};
    }
    cx.spawn(async cx => {
      for(let i=0;i<200;i++) {
        // A retained panel can keep its previous width for a frame after the
        // layout switch. Wait for the requested size, not just any size.
        if(Math.abs(this.width-requested.width)<1 && Math.abs(this.height-requested.height)<1 &&
            this.model.config && this.model.details.get(this.model.current?.selected) &&
            this.fixtureModeSurface) break;
        await cx.sleep(50);
      }
      // Disclosure identity settles on the first render; set Details after it.
      if(mode === "stack-fields") { this.detailsOpen=true; cx.notify(); }
      await cx.sleep(300);
      const presentation=this.presentation, split=presentation === "split",
        card=presentation === "card", guard=presentation === "guard", stack=presentation === "stack";
      const s=this.model.current, selected=s?.selected || null;
      const issue=this.model.details.get(selected), rows=this.model.rows();
      const listVisible=this.issuesExpanded || !selected;
      const key=card ? (selected || rows[0] || null) : selected;
      const layout=this.currentFieldLayout(), regions=placedFields(issue,layout);
      const firstBody=layout.fields.find(field => field.section === "body");
      const title=firstBody?.id === "summary" && firstBody.label === "Summary"
        ? regions.body.find(field => field.id === "summary") : null;
      const bodyFields=regions.body.filter(field => field !== title);
      const headerFields=this.readerHeaderFields(regions.header);
      const detailsFields=regions.details;
      const order=[...this.fixtureModeOrder];
      const gridIndex=order.findIndex(entry => entry.kind === "grid");
      const fieldIndexes=order.map((entry,index)=>({entry,index})).filter(item => item.entry.kind === "field");
      const unit=Number(props()?.fixtureUiFontSize || hostSettings().ui_font_size) || 13;
      const pageRows=this.issuePageSize(rows.length), checks=[];
      const check=(name,pass,detail) => checks.push({name,pass:!!pass,detail});
      // These evaluate the shipped presentation predicates from measured state.
      // This fixture cannot walk the native view tree, so they make no mount
      // claim: the captured frame beside them is the visual proof of the paint.
      const predicate=(name,pass,expression,extra={}) =>
        check(name,pass,{predicate:expression,visual:"captured frame",...extra});
      check("measuredSize",Math.abs(this.width-requested.width)<1 && Math.abs(this.height-requested.height)<1,
        {width:this.width,height:this.height});
      check("presentation",presentation === expected,presentation);
      check("surface",this.fixtureModeSurface === presentation,this.fixtureModeSurface);
      if(expected === "split") {
        predicate("splitColumnsPredicate",split,"presentation === 'split'");
        predicate("splitRailPredicate",split && this.railVisible && listVisible,
          "presentation === 'split' && railVisible && listVisible",{railVisible:this.railVisible,listVisible});
        predicate("splitReaderPredicate",split && !!selected && !!issue,
          "presentation === 'split' && selected && issue loaded",{selected});
        predicate("splitGripAbsentPredicate",!(!split && listVisible && rows.length > 0),
          "presentation === 'split' (the grip mounts only when !split)",{listVisible,rows:rows.length});
      }
      if(expected === "card") {
        predicate("cardIdentityPredicate",card && !!key,
          "presentation === 'card' && issue identity available",{key});
        predicate("cardActionsPredicate",card && !!key,
          "presentation === 'card' && issue identity available",{key});
        predicate("cardFooterAbsentPredicate",card || guard,
          "presentation === 'card' || presentation === 'guard' (compact surfaces)");
        predicate("cardIssueListAbsentPredicate",card || guard,
          "presentation === 'card' || presentation === 'guard' (compact surfaces)");
      }
      if(expected === "guard") {
        predicate("guardCountPredicate",guard,"presentation === 'guard'");
        predicate("guardKeyPredicate",guard && !!selected,
          "presentation === 'guard' && selected",{selected});
        predicate("guardHintPredicate",guard,"presentation === 'guard'");
        predicate("guardCardActionsAbsentPredicate",!(card && !!key),
          "presentation !== 'card'",{key});
        predicate("guardFooterAbsentPredicate",card || guard,
          "presentation === 'card' || presentation === 'guard' (compact surfaces)");
        predicate("guardMoreAbsentPredicate",guard,"presentation === 'guard'");
        predicate("guardIssueListAbsentPredicate",card || guard,
          "presentation === 'card' || presentation === 'guard' (compact surfaces)");
      }
      if(expected === "stack") {
        predicate("stackPreviewPredicate",stack && !!selected,
          "presentation === 'stack' && selected",{selected});
        check("stackReaderBody",!!issue && String(issue.description || "").trim().length > 0,
          {bodyLength:String(issue?.description || "").length});
        if(mode === "stack")
          predicate("stackFourRowsPredicate",stack && listVisible && rows.length === 4 && pageRows >= 4,
            "presentation === 'stack' && listVisible && rows.length === 4 && pageRows >= 4",
            {rows:rows.length,pageRows});
      }
      if(mode === "stack-short") {
        predicate("shortStackTitleAbsentPredicate",
          stack && !stackTitleVisible(this.height,unit) && this.height < 26*unit,
          "presentation === 'stack' && !stackTitleVisible(height, unit) && height < 26 * unit",
          {height:this.height,threshold:26*unit});
        predicate("shortStackReaderBodyPredicate",
          !!issue && String(issue.description || "").trim().length > 0,
          "selected issue has a non-empty description",{bodyLength:String(issue?.description || "").length});
      }
      if(mode === "stack-fields") {
        check("headerGrid",headerFields.length > 0 && gridIndex >= 0,
          {element:"jira-header-fields",fields:headerFields.map(field => field.id),
           source:"renderReaderFieldGrid call"});
        check("gridAfterBody",gridIndex >= 0 &&
          fieldIndexes.filter(item => item.entry.section !== "details").every(item => item.index < gridIndex),
          {after:"body"});
        check("gridBeforeDetails",gridIndex >= 0 && detailsFields.length > 0 &&
          fieldIndexes.filter(item => item.entry.section === "details").every(item => item.index > gridIndex),
          {before:"jira-reader-details",detailsFields:detailsFields.map(field => field.id)});
      }
      const evidence={
        ok:checks.every(item => item.pass) && !this.fixtureRenderFailure,
        mode,requested:{width:requested.width,height:requested.height,presentation:expected},
        measured:{width:this.width,height:this.height},presentation,uiFont:unit,
        surface:this.fixtureModeSurface,selected,key,rows:rows.length,
        list:{visible:listVisible,pageRows,rowBudget:this.listRowBudget},
        reader:{mounted:!!selected,bodyLength:String(issue?.description || "").length,
          headerFields:headerFields.map(field => field.id),bodyFields:bodyFields.map(field => field.id),
          detailsFields:detailsFields.map(field => field.id),renderOrder:order},
        checks,renderError:this.fixtureRenderFailure || null,
      };
      await writeTextFile(appHome()+"/mode-evidence-"+mode+".json",JSON.stringify(evidence),null);
    });
  }
  titleHeadersEvidence(cx) {
    if(!props()?.fixtureHeaders) return;
    const expected=props()?.fixtureExpectedSize || {};
    cx.spawn(async cx => {
      for(let i=0;i<300;i++) {
        if(Math.abs(this.width-Number(expected.width))<1 &&
            Math.abs(this.height-Number(expected.height))<1 && this.model.config &&
            this.model.details.get(this.model.current?.selected)) break;
        await cx.sleep(50);
      }
      await cx.sleep(400);
      const checks=[], check=(name,pass,detail)=>checks.push({name,pass:!!pass,detail});
      const presentation=this.presentation, measured={width:this.width,height:this.height};
      const order=[...(this.fixtureModeOrderLast || [])], gridIndex=order.findIndex(entry => entry.kind === "grid");
      const gridIds=(order[gridIndex] || {}).ids || [];
      const selected=this.model.current?.selected || null, issue=this.model.details.get(selected);
      const headerFields=this.readerHeaderFields(placedFields(issue,this.currentFieldLayout()).header);
      check("measuredSize",Math.abs(this.width-Number(expected.width))<1 &&
        Math.abs(this.height-Number(expected.height))<1,{width:this.width,height:this.height,requested:expected});
      check("presentation",presentation === "stack",presentation);
      check("shortTitle",issue?.summary === "Preserve filters",{summary:issue?.summary || null});
      // The flag is set only by the real renderReaderFieldGrid call during the
      // render that just painted this frame. A missing grid fails the evidence.
      check("headerGridMounted",!!this.fixtureHeaderGridLast,
        {element:"jira-header-fields",ids:gridIds});
      check("headerGridFields",headerFields.length > 0 &&
        headerFields.every(field => gridIds.includes(field.id)),
        {configured:headerFields.map(field => field.id),mounted:gridIds});
      check("headerGridAfterBody",gridIndex >= 0 && order.filter(entry =>
        entry.kind === "field" && entry.section !== "details").every(entry => order.indexOf(entry) < gridIndex),
        {renderOrder:order});
      const evidence={ok:checks.every(item => item.pass) && !this.fixtureRenderFailure,
        mode:"title-headers",requested:expected,measured,presentation,selected,
        title:issue?.summary || null,
        grid:{mounted:!!this.fixtureHeaderGridLast,ids:gridIds,renderOrderIndex:gridIndex},
        checks,renderError:this.fixtureRenderFailure || null};
      await writeTextFile(appHome()+"/title-headers-evidence.json",JSON.stringify(evidence),null);
    });
  }
  menuEvidence(cx) {
    if(!props()?.fixtureMenuEvidence) return;
    const requested={width:Number(props()?.menuWidth),height:Number(props()?.menuHeight)};
    cx.spawn(async cx => {
      for(let i=0;i<200;i++) {
        if(Math.abs(this.width-requested.width)<1 && Math.abs(this.height-requested.height)<1 &&
            this.model.config && this.fixtureModeSurface &&
            this.model.details.get(this.model.current?.selected)) break;
        await cx.sleep(50);
      }
      // Let native layout and the fictional rows settle before the pointer check.
      await cx.sleep(500);
      const t=theme(), inset=this.surfaceInset, chrome=this.chromeHeight;
      const color=value=>String(value);
      const evidence={
        width:this.width,height:this.height,presentation:this.presentation,
        chromeHeight:chrome,surfaceInset:inset,cardWidth:Number(__MENU_CARD_WIDTH__),
        // These are the builder's intended paint bounds. The native pixel read
        // compares them with the frame; it does not treat them as proof alone.
        cardRight:this.width - (inset + 26),cardTop:chrome + 4,
        moreCenter:{x:this.width - (inset + 26) - 16,y:chrome / 2},
        // The card paints on `t.popover || t.surface` (main.js header menu);
        // the border blends over that fill, not over the panel background.
        colors:{border:color(t.border),chrome:color(t.chrome),
          background:color(t.background),surface:color(t.surface),
          card:(t.popover || t.surface) == null ? null : color(t.popover || t.surface)},
        menuClosed:!this.headerMenuOpen,requested,
      };
      if(!(evidence.cardWidth>0)) throw new Error("header menu width unavailable");
      await writeTextFile(appHome()+"/menu-evidence-"+requested.width+".json",
        JSON.stringify(evidence),null);
    });
  }
  // QA-only: record that the render which painted the frame drew the row menu.
  renderRowContextMenu(...args) {
    const out=super.renderRowContextMenu(...args), menu=this.rowContextMenu;
    this.fixtureRowMenuPainted=out && menu ? {key:menu.key,x:menu.x,y:menu.y} : null;
    return out;
  }
  // Opens the row menu through the product's own openRowContextMenu from a task
  // (never from render/layout). It only sets state; nothing is clicked, so no
  // clipboard write, URL opening or refresh can run.
  rowMenuEvidence(cx) {
    const fixture=props()?.fixtureRowMenu;
    if(!fixture) return;
    const requested={width:Number(fixture.width),height:Number(fixture.height)};
    // The task context may not mint focus handles; create the menu's handles
    // here, with the same ids the product's open path would use.
    for(const item of this.rowContextMenuItems("DEMO-1")) this.actionFocus[item.id] ||= cx.focus_handle();
    cx.spawn(async cx => {
      for(let i=0;i<200;i++) {
        if(Math.abs(this.width-requested.width)<1 && Math.abs(this.height-requested.height)<1 &&
            this.model.config && this.fixtureModeSurface && this.model.rows().length) break;
        await cx.sleep(50);
      }
      await cx.sleep(500);
      const key=this.model.rows()[0], zoom=Number(hostSettings().zoom), scale=Number.isFinite(zoom) && zoom>0 ? zoom : 1;
      // The product divides the pointer position by the zoom; pass it multiplied.
      this.openRowContextMenu(key,this.issueContext(),{position:{x:fixture.x*scale,y:fixture.y*scale}},cx);
      await cx.sleep(800);
      const t=theme(), menu=this.rowContextMenu;
      const evidence={ok:!!menu && !this.fixtureRenderFailure,key,requested:{x:fixture.x,y:fixture.y,...requested},
        menu:menu ? {key:menu.key,x:menu.x,y:menu.y} : null,painted:this.fixtureRowMenuPainted || null,
        rowMenuWidth:this.rowMenuWidth(),width:this.width,height:this.height,presentation:this.presentation,
        uiFont:Number(props()?.fixtureUiFontSize),zoom:scale,listVisible:!!this.issuesExpanded,
        rows:this.model.rows().length,chromeHeight:this.chromeHeight,
        colors:{border:String(t.border),chrome:String(t.chrome),background:String(t.background),
          surface:String(t.surface),card:(t.popover || t.surface) == null ? null : String(t.popover || t.surface)},
        renderError:this.fixtureRenderFailure || null};
      await writeTextFile(appHome()+"/row-menu-evidence-"+props()?.fixtureUiFontSize+".json",JSON.stringify(evidence),null);
    });
  }
  renderGuard(...args) { this.fixtureModeSurface="guard"; return super.renderGuard(...args); }
  renderCard(...args) { this.fixtureModeSurface="card"; return super.renderCard(...args); }
  renderPeek(...args) {
    this.fixtureModeSurface=this.presentation;
    return super.renderPeek(...args);
  }
  renderField(field,...args) {
    if(props()?.modeEvidence || props()?.fixtureHeaders)
      this.fixtureModeOrder.push({kind:"field",id:field.id,section:field.section});
    const el=super.renderField(field,...args);
    if(!props()?.fixtureSelectionMenu) return el;
    // QA-only: record whether the field wrapper itself saw a right press, so a
    // press lost before the prose block is distinguishable from an inert menu.
    return el.on_mouse_down("right",event=>{
      this.fixtureFieldRight={n:(this.fixtureFieldRight?.n||0)+1,field:field?.id,
        position:event?.position||null};});
  }
  renderReaderFieldGrid(fields,...args) {
    if(props()?.modeEvidence || props()?.fixtureHeaders)
      this.fixtureModeOrder.push({kind:"grid",ids:fields.map(field => field.id)});
    if(props()?.fixtureHeaders) {
      this.fixtureHeaderGrid=true; this.fixtureHeaderGridIds=fields.map(field => field.id);
    }
    return super.renderReaderFieldGrid(fields,...args);
  }
  render(cx) {
    this.fixtureRenderCount=(this.fixtureRenderCount || 0)+1;
    if (props()?.sheetCheck && this.width > 0 && this.height > 0 && this.isBareSurface()) {
      const panel=this.attachedPanelNode();
      if (panel?.visible && (panel.panel.id !== "jira-peek" || this.canClosePanel() !== (props().sheetCheck === "column")))
        throw new Error("Unexpected native Peek target in " + props().sheetCheck);
    }
    if(props()?.modeEvidence || props()?.fixtureHeaders) this.fixtureModeOrder=[];
    if(props()?.fixtureHeaders) { this.fixtureHeaderGrid=false; this.fixtureHeaderGridIds=[]; }
    const activity=props()?.review && this.reviewReady && shared("fixture.activity");
    if(activity && this.model.config && activity.number !== this.reviewActivity) {
      this.reviewActivity=activity.number;
      cx.spawn(async cx => {
        await cx.sleep(500);
        const template=this.model.details.get(this.model.current?.selected);
        if(!template) return;
        const matches=["ABC-201","ABC-202","ABC-203","ABC-204"];
        const keys=[...matches,"ABC-1","ABC-2",...Array.from({length:6},(_,i)=>`ABC-${211+i}`)];
        const state=this.model.current;
        state.keys=keys; state.unseen.clear(); state.snapshot="ABC-2";
        for(const key of keys) this.model.accept({...template,key,summary:matches.includes(key)?"Viewport restoration":"Catalog exports",values:[]});
        this.model.filter(""); this.syncInput(); this.select(matches[0],cx); cx.notify();
      });
    }
    const trial=props()?.review && this.reviewReady && shared("fixture.open");
    if(trial && this.model.config && trial.key !== this.reviewTrialKey) {
      this.reviewTrialKey=trial.key;
      cx.spawn(async cx => {
        await cx.sleep(1);
        this.model.merge([trial.key]);
        this.model.metadata.set(trial.key,{key:trial.key,summary:trial.summary,status:"Awaiting cross-team review"});
        this.select(trial.key,cx); cx.notify();
      });
    }
    let root;
    const demo = this.demo;
    if (this.clearListFixture) this.demo = false;
    try { root = super.render(cx); }
    catch (error) { this.fixtureRenderFailure=String(error); throw error; }
    finally { if (this.clearListFixture) this.demo = demo; }
    if (props()?.fixtureHeaders) {
      // Snapshot what the render that just finished actually called. A missing
      // grid here fails the custom-header evidence instead of only looking wrong.
      this.fixtureHeaderGridLast=!!this.fixtureHeaderGrid;
      this.fixtureModeOrderLast=[...this.fixtureModeOrder];
    }
    if (props()?.review) {
      const state = {query:this.input.value(), modelQuery:this.model.current?.query,
        workspace:this.workspaceSource, searchDraft:this.model.draft, submitted:this.model.submitted,
        inlineSources:true, collectionStatus:this.model.status,
        rows:this.model.rows(), total:this.model.current?.keys.length, unread:[...(this.model.current?.unseen || [])],
        compact:this.model.compactSlots?.().map(slot=>({id:slot.id,key:slot.key})),
        uiFont:props()?.fixtureUiFontSize || 13,
        actionKey:this.issueActionKey(), typing:!!this.typing, reader:(!this.issuesExpanded),
        selected:this.model.current?.selected, follow:this.model.current?.follow,
        pinnedIssue:this.model.current?.pinnedIssueKey,
        loaded:this.model.details.has(this.model.current?.selected), caption:this.focusCaption,
        copyValue:this.copyValue, copyNote:this.copyNote,
        width:this.width,height:this.height,focusEvent:this.reviewFocusEvent,
        loading:!!this.loading, origin:this.origin, focused:this.isPeekFocused(),
        readerFocused:this.readerHandle.is_focused(), helpFocused:this.helpHandle.is_focused(),
        helpTopic:this.helpTopic, helpExpanded:this.helpExpanded,
        control:Object.keys(this.actionFocus).find(id=>this.actionFocus[id].is_focused())};
      const text = JSON.stringify(state);
      if (text !== this.keyboardSnapshot) { this.keyboardSnapshot=text; setShared("fixture.keyboard",state); }
    }
    if (props()?.fixtureSelectionMenu) {
      // QA-only: a release the host delivers to this panel, even when a child
      // handles it. A press lost to a foreign window never increments this, so
      // an absent menu cannot be mistaken for an inert one.
      root = root.on_window_mouse_up("right", () => {
        this.fixtureRightUp = (this.fixtureRightUp || 0) + 1;
      });
    }
    return root;
  }
  init(p,cx) {
    this.keyWidthFixture = props()?.captureScreen === "key-widths";
    // QA-only: show the configured-Terminal surface for the Clear list and
    // header-menu frames without adopting a live terminal or changing the
    // fictional demo data.
    this.clearListFixture = ["clear-list", "menu"].includes(props()?.captureScreen);
    super.init(p,cx);
    if (["refreshing", "refreshing-large", "loading"].includes(props()?.captureScreen)) {
      const key=this.model.current.selected;
      if (props().captureScreen === "loading") this.model.details.delete(key);
      this.request={phase:"issue",key};
    }
    if (props()?.captureScreen === "paused") {
      const config=this.model.config; this.model.reset(config); this.model.useSource("t-fictional-paused");
      this.model.merge(["DEMO-1042", "DEMO-1038"]);
    }
    if (props()?.demo) {
      this.live=false;
      for(const issue of this.model.details.values()) issue.fetchedAt=Date.parse("2026-11-01T08:45:00Z");
      const screen = props().captureScreen || "";
      if (screen.startsWith("my-work") || screen.startsWith("search")) {
        const terminal = this.model;
        this.terminalModel = terminal;
        const mode = screen.startsWith("search") ? "text" : "mine";
        this.model = new DiscoveryModel(terminal.config, mode);
        this.remoteViews = {[mode]:this.model}; this.workspaceSource = mode;
        const empty = ["search-idle", "search-loading", "search-empty", "search-failure"].includes(screen);
        if(mode === "text" && screen !== "search-idle") { this.model.draft="catalog"; this.discoveryInput.set_value("catalog"); }
        if(screen !== "search-idle") {
          const token = this.model.begin();
          const issues = empty ? [] : [...terminal.details.values()].filter(issue => issue.status !== "Done");
          if(screen !== "search-loading") this.model.acceptPage(token, {rows:issues.map(({key,summary,status})=>({key,summary,status})),
            nextPageToken:"",isLast:true}, Date.parse("2026-11-01T08:45:00Z"));
          const read = screen.endsWith("-reader") || screen.startsWith("my-work-");
          for (const issue of issues) this.model.accept(issue);
          if(issues.length) this.model.select(issues[0].key, {read});
          this.issuesExpanded = !read;
          if(screen.endsWith("-failure")) this.model.status="request_failed";
          if(screen === "my-work-refreshing") this.model.status="loading";
        } else this.issuesExpanded = true;
        this.syncInput();
      }
      if (screen.startsWith("spacing-")) {
        const nested=screen === "spacing-nested", expanded=screen === "spacing-expanded";
        const issue=this.model.details.get("DEMO-1042");
        const records=["DEMO-1038","DEMO-1019"].map((key,i)=>({id:String(i),type:"blocks",direction:"outward",label:"blocks",key,
          summary:i ? "Check filter navigation." : "Keep the category filter.",status:"Open"}));
        this.fieldLayout={...this.currentFieldLayout(),fields:[
          {id:"summary",label:"Summary",section:"body"}, {id:"description",label:"Description",section:"body"},
          {id:"comments",label:"Comments",section:nested ? "details" : "body"},
          {id:"issuelinks",label:"Linked Issues",section:nested ? "details" : "body"},
          {id:"priority",label:"Priority",section:"details"},
          {id:"attachment",label:"Attachments",section:"details"}]};
        this.model.accept({...issue,summary:"Review catalog spacing",description:"Keep the fictional catalog filter.",
          comments:[{author:"Sam Sample",created:"2026-10-31T09:30:00Z",body:"The filter is preserved."}],commentsTotal:1,
          metadata:[...issue.metadata,{id:"issuelinks",value:"Two fictional links",links:{state:"available",records,malformed:false,truncated:false}},
            {id:"attachment",label:"Attachments",value:"catalog-filters.png (184 KB)\\nback-navigation.mov (2.4 MB)"}]});
        this.issuesExpanded=false; this.syncDisclosures();
        this.commentsOpen=expanded; this.linkedOpen=expanded; this.detailsOpen=nested;
      }
      if (screen === "fields-picker") {
        this.openFields(cx);
        this.toggleFieldPlacement(this.fieldEditor.fields.find(f=>f.id==="summary"),cx);
      }
      if (screen === "connection") this.connectionSettings=true;
      if (props().captureScreen === "options") this.moreOpen=true;
      if (props().captureScreen === "help") { this.helpTopic="options"; this.helpExpanded="Keyboard"; }
      if (props().captureScreen === "browse") this.issuesExpanded = true;
      if (props().captureScreen === "alignment") {
        for (const issue of [...this.model.details.values()]) this.model.accept({...issue, status:"In Progress"});
        this.issuesExpanded=true; this.model.select("DEMO-1042");
      }
      if (props().captureScreen === "key-widths") {
        this.model.config.projects.push("ORBITALCATALOG");
        const keys=["DEMO-2", "ORBITALCATALOG-123456"];
        this.model.merge(keys);
        for(const key of keys) this.model.accept({key,summary:"Fictional key layout",status:"In Progress",
          fetchedAt:Date.parse("2026-11-01T08:45:00Z"),description:"Entirely fictional key and hover review."});
        this.issuesExpanded=true; this.model.filter("Fictional key layout"); this.syncInput();
        this.model.select(keys[0]);
      }
      if (props().captureScreen === "sticky") {
        this.issuesExpanded=true;
        const keys=Array.from({length:12},(_,i)=>`DEMO-${2000+i}`);
        this.model.merge(keys);
        for(const key of keys) this.model.accept({key,summary:`Fictional catalog task ${key}`,status:"In Review"});
        this.model.select("DEMO-1042"); this.model.toggleIssuePin("DEMO-1042");
        this.model.select("DEMO-2005");
        cx.spawn(async cx => { await cx.sleep(500); this.listScroll.scroll_to_item(5,"top"); cx.notify(); });
      }
      if (props().captureScreen === "long-title") {
        const key="DEMO-1042", issue=this.model.details.get(key), headers=!!props().fixtureHeaders;
        if(headers) {
          // The custom-header frame places two configured fields in Header and
          // the comments block in Details. The grid then paints directly after
          // the short body, inside the 624px Stack frame.
          const fields=this.currentFieldLayout().fields.map(field =>
            field.id === "comments" ? {...field,section:"details"} : field);
          this.fieldLayout={...this.currentFieldLayout(),fields:[...fields,
            {id:"customfield_10016",label:"Acceptance",section:"header"},
            {id:"customfield_10017",label:"Context",section:"header"}]};
          issue.metadata.push({id:"customfield_10016",value:"Keep fictional category and price filters"},
            {id:"customfield_10017",value:"Fictional context for the header grid."});
        }
        // A one-line title and short body keep the configured header grid
        // inside the 624px Stack viewport. The title-wrap frames keep the long
        // title because wrapping is what they prove.
        this.model.accept({...issue, ...(headers ? {description:"Fictional header review body."} : {}),
          summary:headers ? "Preserve filters"
            : "Preserve catalog category and price filters when returning from a saved item after changing the sorting order"});
        // Collapse the list for the custom-header frame and keep the issue
        // selected so the reader gets the full panel height.
        this.issuesExpanded=!headers; this.model.filter(key); this.syncInput();
        if(headers) this.model.select(key,{read:true});
        else this.reconcilePreview(cx,"query");
      }
      if (["clear-list", "menu"].includes(props().captureScreen)) {
        this.issuesExpanded = true;
        const extra = Array.from({length:16},(_,i)=>`DEMO-${2001+i}`);
        const template = this.model.details.get("DEMO-1042");
        this.model.merge(extra);
        for (const key of extra) this.model.accept({...template, key, summary:"New fictional key", status:"To Do"});
        this.model.current.follow = false;
        for (const key of extra) this.model.current.unseen.add(key);
        this.model.filter(props().fixtureNoMatches ? "no fictional match" : "add");
        this.syncInput(); this.reconcilePreview(cx, "query");
        // The menu evidence keeps the card closed so the native check proves
        // the ellipsis target itself opens it.
        this.headerMenuOpen = props().captureScreen === "clear-list" && !props().fixtureMenuClosed;
      }
      if (["excluded","lookup"].includes(props().captureScreen)) {
        this.issuesExpanded = true;
        this.model.filter(props().captureScreen === "excluded" ? "empty-results" : "DEMO-2500"); this.syncInput();
        this.reconcilePreview(cx,"query");
      }
    }
    if (props()?.review) {
      this.fixtureDiscovery=true;
      this.issuesExpanded = false; this.live=false;
      cx.spawn(async cx => {
        for(let i=0;i<200 && !this.model.config;i++) await cx.sleep(100);
        if(!this.model.config || !props().source) return;
        this.model.useSource(props().source); this.model.pinned=true;
        if(props().many) this.model.merge(Array.from({length:30},(_,i)=>`ABC-${i+1}`));
        this.scan(cx); this.pump(cx); this.reviewReady=true; cx.notify();
      });
    }
    if (props()?.fixtureInteraction || props()?.fixtureSelectionMenu) {
      // Source adoption mirrors review mode without its interactive controls.
      this.issuesExpanded=false; this.live=false;
      setShared("fixture.open-urls",[]);
      cx.spawn(async cx => {
        for(let i=0;i<200 && !this.model.config;i++) await cx.sleep(100);
        if(!this.model.config || !props().source) return;
        this.model.useSource(props().source); this.model.pinned=false;
        this.scan(cx); this.pump(cx); cx.notify();
        // Select the fictional screen key explicitly: a scan alone leaves the
        // list unread (Paused) and nothing selected until the reader asks.
        for(let i=0;i<30 && !this.model.current?.selected;i++) await cx.sleep(100);
        if(!this.model.current?.selected) { this.model.merge(["ABC-2"]); this.select("ABC-2",cx); }
        let written="";
        while(!this.closed) {
          const text=JSON.stringify(this.interactionState());
          if(text !== written) { const previous=written || null; written=text; await writeTextFile(appHome()+"/interaction-state.json",text,previous); }
          await cx.sleep(50);
        }
      });
    }
    if (props()?.rowStress) {
      this.issuesExpanded=true;
      const keys=Array.from({length:200},(_,i)=>`DEMO-${6000+i}`);
      this.model.merge(keys); this.model.select(keys[0]);
      cx.spawn(async cx => {
        let peak=0,cycles=0;
        try {
          await cx.sleep(100);
          for(;cycles<3000 && (this.rowStressCreated || 0)<12000;cycles++) {
            for(const row of this.resultActionRows.values()) row.release();
            this.updateSelectedRows(cx);
            this.listScroll.scroll_to_item((cycles*7)%190,"top");
            cx.notify(); await cx.sleep(20);
            peak=Math.max(peak,this.resultActionRows.size);
            if(peak>7) throw new Error("Native action viewport exceeded its bound");
          }
          if(this.rowStressCreated<10000) throw new Error("Native stress did not cross the retained-object limit cumulatively");
          this.issuesExpanded=false; cx.notify(); await cx.sleep(100);
          if(this.resultActionRows.size) throw new Error("Collapsed native list retained actions");
          await writeTextFile(appHome()+"/row-stress.json",JSON.stringify({ok:true,cycles,created:this.rowStressCreated,peakActions:peak,collapsedActions:this.resultActionRows.size}),null);
        } catch(error) {
          await writeTextFile(appHome()+"/row-stress.json",JSON.stringify({ok:false,error:String(error),cycles,created:this.rowStressCreated}),null);
        }
      });
    }
    this.modeEvidence(cx);
    this.titleHeadersEvidence(cx);
    this.menuEvidence(cx);
    this.rowMenuEvidence(cx);
    if (!props()?.integration) return;
    cx.spawn(async cx => {
      let waitStep = 0;
      let waitLabel = "";
      const wait = async (predicate, label = "") => {
        waitStep++; waitLabel = label;
        for(let i=0;i<200;i++) { if(predicate()) return; await cx.sleep(100); }
        throw new Error("Timed out waiting for native state at step "+waitStep+(waitLabel ? " ("+waitLabel+")" : ""));
      };
      try {
        await wait(()=>this.model.config);
        const lifecycleSource=props().source;
        await wait(()=>terminals().some(t=>t.address === lifecycleSource));
        this.model.useSource("manual"); this.model.pinned=false;
        setShared("fixture.lifecycle-focus",{terminal:lifecycleSource,shown:lifecycleSource});
        cx.notify();
        await wait(()=>this.model.source === lifecycleSource, "render-triggered source adoption");
        await cx.sleep(250);
        if(this.fixtureRenderFailure) throw new Error(this.fixtureRenderFailure);
        setShared("jira-peek.browse",{id:"native-check",at:Date.now(),space:null,tab:null});
        cx.notify();
        await wait(()=>this.typing && this.issuesExpanded && !shared("jira-peek.browse"), "deferred toolbar focus");
        if(this.fixtureRenderFailure) throw new Error(this.fixtureRenderFailure);
        setShared("fixture.lifecycle-focus",null);
        this.model.current.pinnedIssueKey="ABC-2"; cx.notify(); await cx.sleep(150);
        this.actionFocus["pinned-return"].focus();
        this.model.current.pinnedIssueKey=null; cx.notify();
        await wait(()=>!this.actionFocus["pinned-return"].is_focused(), "deferred removed pin focus recovery");
        if(this.fixtureRenderFailure) throw new Error(this.fixtureRenderFailure);
        this.openSetup(cx);
        await wait(()=>this.setup && !this.setup.loading && this.formInputFocus === this.setup.base, "setup input focus after mount");
        const setupForm=this.setup;
        this.saveSetup(cx); // Empty fictional token: validate locally, never contact Jira.
        await wait(()=>setupForm.error && this.formInputFocus === setupForm.token, "setup token focus after local validation");
        this.cancelSetup(cx);
        const source=props().source;
        await wait(()=>terminals().some(t=>t.address === source));
        this.model.useSource(source); this.model.pinned=true; this.scan(cx);
        await wait(()=>this.model.current.keys.includes("ABC-2"));
        if(this.model.current.follow || this.model.current.activated || this.model.current.selected || this.fixtureJiraReads)
          throw new Error("Paused startup performed Jira reads or selected an issue");
        if(!this.model.current.unseen.has("ABC-2")) throw new Error("Paused startup lost unread discovery");
        this.model.follow(); this.pump(cx);
        await wait(()=>this.model.details.get("ABC-2"));
        if(this.model.current.keys.includes("ABC-1")) throw new Error("Automatic scan unexpectedly read history");
        this.history(cx);
        await wait(()=>this.model.current.keys.includes("ABC-1"));
        this.input.set_value("https://jira.example.test/browse/ABC-1?source=fictional"); this.submit(cx);
        await wait(()=>this.model.details.get("ABC-1"));
        if(this.model.details.get("ABC-1").summary !== "Fictional native integration") throw new Error("Wrong native issue");
        if(!(this.model.details.get("ABC-1").fetchedAt > 0)) throw new Error("Missing payload freshness timestamp");
        this.model.filter("catalog"); this.syncInput(); this.follow(cx);
        await cx.sleep(200);
        if(!this.model.current.follow || this.model.current.query) throw new Error("Follow was interrupted by native input synchronization");
        // Split keeps the rail open after selecting; normalize to the closed
        // state before checking that the control opens it.
        if(this.issuesExpanded) this.toggleIssues(cx);
        if(this.issuesExpanded) throw new Error("Issue browsing did not close");
        this.toggleIssues(cx);
        if((!this.issuesExpanded)) throw new Error("Issue browsing did not open");
        this.toggleIssues(cx);
        if(this.issuesExpanded) throw new Error("Compact reader did not reopen");
        this.search(cx); this.input.set_value("catalog");
        const selectedBeforeHelp=this.model.current.selected;
        run("jira-peek.options"); await wait(()=>this.moreOpen);
        run("jira-peek.help"); await wait(()=>this.helpTopic === "options" && !this.moreOpen);
        run("jira-peek.back"); await wait(()=>!this.helpTopic);
        if(this.moreOpen || (!this.issuesExpanded) || this.input.value()!=="catalog" || this.model.current.selected!==selectedBeforeHelp)
          throw new Error("Options help did not return to the retained filter and issue");
        run("jira-peek.help"); await wait(()=>this.helpTopic === "peek");
        run("jira-peek.options"); await wait(()=>!this.helpTopic && this.moreOpen);
        run("jira-peek.back"); await wait(()=>!this.moreOpen);
        // Programmatic InputState changes need not emit change. Clear must
        // update the model itself, including after a zero-result query.
        for(const query of ["ABC-1","no fictional match"]) {
          this.input.set_value(query); this.inputChanged(cx); this.issuesExpanded = true;
          await cx.sleep(100);
          if(query === "ABC-1" && this.model.current.selected !== "ABC-1")
            throw new Error("Native filtering did not preview the matching issue");
          // Filtering can deliberately replace an excluded selection. Clearing
          // preserves that preview, not the issue from before the query edit.
          const clearSelection=this.model.current.selected;
          this.clearFilter(cx); await cx.sleep(100);
          if(this.input.value() || this.model.current.query || this.model.rows().length!==this.model.current.keys.length ||
              this.model.current.selected!==clearSelection || this.model.current.follow)
            throw new Error("Native clear did not restore the complete result set: "+JSON.stringify({
              input:this.input.value(),query:this.model.current.query,rows:this.model.rows().length,
              keys:this.model.current.keys.length,selected:this.model.current.selected,expected:clearSelection,
              follow:this.model.current.follow,reader:(!this.issuesExpanded)}));
        }
        // Focus/typing is reviewed through real pointer and keyboard events,
        // not an InputState focus event in this background integration task.
        this.model.metadata.get("ABC-1").summary="NAV-S03: Preserve fictional catalog navigation";
        this.model.filter("NAV-S03"); this.syncInput(); await cx.sleep(100);
        this.submit(cx);
        if(this.model.current.selected!=="ABC-1" || this.lookupError) throw new Error("Native title lookup failed");
        this.model.filter("retained query"); this.syncInput();
        this.model.merge(["ABC-71"]); this.model.merge(["ABC-72"]); this.model.merge(["ABC-1"]);
        this.readNew(cx);
        if(this.model.current.selected!=="ABC-72" || this.model.current.follow || this.model.current.query!=="retained query" ||
            !this.model.current.unseen.has("ABC-71") || this.model.current.unseen.has("ABC-72"))
          throw new Error("Native unread navigation lost an arrival or browsing state");
        await wait(()=>!this.request && !this.backgroundRequest);
        this.model.filter(""); this.syncInput(); this.select("ABC-1",cx);
        await wait(()=>this.fieldFileText && !this.fieldFileError);
        const fieldPath=this.fieldFilePath(), originalFields=await readTextFile(fieldPath);
        const fieldFile=JSON.parse(originalFields), entry=fieldFile.connections[0];
        entry.fields.find(f=>f.id==="summary").label="Agent task brief";
        fieldFile.connections.push({configDir:"/fictional/other-connection",base:"https://other.example.test",fields:[]});
        let fieldText=JSON.stringify(fieldFile);
        await writeTextFile(fieldPath,fieldText,originalFields);
        await wait(()=>this.fieldLayout.fields.some(f=>f.label==="Agent task brief"));
        this.openFields(cx);
        const summaryDraft=this.fieldEditor.fields.find(f=>f.id==="summary");
        await wait(()=>this.fixtureRenderedEditor===this.fieldEditor,"Fields mount");
        this.toggleFieldPlacement(summaryDraft,cx);
        await wait(()=>this.actionFocus["field-place-summary-"+summaryDraft.section].is_focused(),"placement focus");
        this.placeField(summaryDraft,summaryDraft.section,cx);
        await wait(()=>this.actionFocus["field-place-summary"].is_focused(),"placement trigger focus");
        this.fieldEditor.labels.get("summary").set_value("Stale draft");
        entry.fields.find(f=>f.id==="summary").label="New agent edit";
        const agentText=JSON.stringify(fieldFile);
        await writeTextFile(fieldPath,agentText,fieldText);
        await wait(()=>this.fieldLayout.fields.some(f=>f.label==="New agent edit"));
        this.applyFields(cx);
        if(!this.fieldEditor?.error) throw new Error("Stale field draft was not blocked");
        this.closeFields(cx); this.openFields(cx);
        this.fieldEditor.labels.get("summary").set_value("Saved in UI");
        this.addLinkedField(cx);
        if(!this.fieldEditor.fields.some(f=>f.id==="issuelinks" && f.label==="Linked Issues")) throw new Error("Linked Issues missing in Fields");
        this.applyFields(cx); await wait(()=>!this.fieldEditor);
        await wait(()=>this.model.details.get("ABC-1")?.metadata.some(f=>f.id==="issuelinks" && f.value.includes("is blocked by: ABC-2")));
        // Real focus handles must recover when a same-issue replacement
        // removes Show all/fewer. This does not simulate pointer/key input.
        const linkedData=this.model.details.get("ABC-1").metadata.find(f=>f.id==="issuelinks").links;
        const returnedLinks=linkedData.records;
        for(const all of [false,true]) for(const focused of [false,true]) {
          linkedData.records=returnedLinks; this.linkedAll=all; cx.notify(); await cx.sleep(100);
          (focused ? this.actionFocus["linked-more"] : this.readerHandle).focus();
          cx.notify(); await cx.sleep(100);
          if(!(focused ? this.actionFocus["linked-more"] : this.readerHandle).is_focused())
            throw new Error("Linked Issues fixture did not establish initial focus: "+JSON.stringify({all,focused}));
          const rendered=this.fixtureRenderCount;
          linkedData.records=returnedLinks.slice(0,4); cx.notify();
          await wait(()=>this.fixtureRenderCount>rendered, "render after linked count replacement");
          for(let i=0;i<10;i++) {
            await cx.sleep(100);
            if((focused ? this.actionFocus["linked-toggle"] : this.readerHandle).is_focused()) break;
          }
          if(!(focused ? this.actionFocus["linked-toggle"] : this.readerHandle).is_focused())
            throw new Error("Linked Issues count replacement lost or stole native focus: "+JSON.stringify({all,focused,
              pending:!!this.linkedFocusRecovery,more:this.actionFocus["linked-more"].is_focused(),
              toggle:this.actionFocus["linked-toggle"].is_focused(),reader:this.readerHandle.is_focused()}));
          if(this.linkedAll!==all) throw new Error("Count replacement reset the user's preview choice");
        }
        linkedData.records=returnedLinks; this.linkedAll=false; cx.notify();
        fieldText=await readTextFile(fieldPath);
        if(!JSON.parse(fieldText).connections.some(c=>c.configDir==="/fictional/other-connection")) throw new Error("Other connection lost");
        await writeTextFile(fieldPath,"{",fieldText);
        await wait(()=>this.fieldFileError);
        if(!this.fieldLayout.fields.some(f=>f.label==="Saved in UI")) throw new Error("Invalid edit replaced the working layout");
        await writeTextFile(fieldPath,originalFields,"{");
        await wait(()=>!this.fieldFileError && this.fieldFileText===originalFields);
        const preferenceFile=JSON.parse(originalFields);
        preferenceFile.preferences={autoRefresh:true,highlightSource:false};
        await writeTextFile(fieldPath,JSON.stringify(preferenceFile),originalFields);
        await wait(()=>this.live);
        if("highlightSource" in this && this.highlightSource!==undefined) throw new Error("Retired highlight preference still drives the panel");
        this.toggleLive(cx); await wait(()=>!this.preferencesSaving);
        const preferenceSaved=JSON.parse(await readTextFile(fieldPath));
        if(preferenceSaved.preferences.autoRefresh!==false) throw new Error("Options did not save reader preferences");
        if("highlightSource" in preferenceSaved.preferences) throw new Error("Retired highlight preference was written back");
        if(JSON.stringify(preferenceSaved.connections)!==JSON.stringify(preferenceFile.connections)) throw new Error("Preference save changed layouts");
        run("jira-peek.pause"); await wait(()=>!this.model.current.follow);
        run("jira-peek.resume"); await wait(()=>this.model.current.follow);
        run("jira-peek.unpin"); await wait(()=>!this.model.pinned);
        run("jira-peek.pin"); await wait(()=>this.model.pinned);
        run("jira-peek.fields"); await wait(()=>this.fieldEditor);
        this.fieldEditor.labels.get("summary").set_value("Unapplied native draft");
        run("jira-peek.reconnect"); await cx.sleep(100);
        if(!this.fieldEditor || this.fieldEditor.labels.get("summary").value()!=="Unapplied native draft") throw new Error("Command interrupted a field draft");
        run("jira-peek.back"); await wait(()=>!this.fieldEditor);
        run("jira-peek.back"); await wait(()=>!this.moreOpen);
        await writeTextFile(fieldPath,originalFields,await readTextFile(fieldPath));
        await wait(()=>this.fieldFileText===originalFields);
        await wait(()=>!this.request && !this.backgroundRequest);
        const control=appHome()+"/fixture-response.json";
        // Filtered older keys must own the bounded title window, even while
        // their selected body is deferred. Do not silently load every row.
        const titleLimit=this.model.config.limit;
        this.model.config.limit=2;
        this.model.merge(["ABC-910","ABC-911","ABC-901","ABC-902","ABC-903"]);
        this.search(cx); this.input.set_value("ABC-90"); this.inputChanged(cx);
        await wait(()=>this.model.metadata.has("ABC-902"), "older filtered title preload");
        await wait(()=>!this.request && !this.backgroundRequest);
        if(this.model.metadata.has("ABC-903") || this.rowPlaceholder("ABC-903")!=="Select to load")
          throw new Error("Filtered title preload exceeded its candidate window");
        this.input.set_value("ABC-903"); this.inputChanged(cx);
        await wait(()=>this.model.metadata.has("ABC-903"), "narrowed older title preload");
        await wait(()=>!this.request && !this.backgroundRequest);
        this.model.config.limit=titleLimit;
        this.clearFilter(cx); this.select("ABC-1",cx);
        await wait(()=>!this.request && !this.backgroundRequest);
        const writeControl=async value=>writeTextFile(control,JSON.stringify(value),await readTextFile(control));
        const waitFile=async path=>{
          for(let i=0;i<200;i++) { if(await readTextFile(path)) return; await cx.sleep(20); }
          throw new Error("Delayed backend did not start");
        };
        this.model.browse();
        this.model.merge(["ABC-81","ABC-82"]);
        if(this.model.rebuildResults) this.model.rebuildResults();
        await writeControl({metadataDelay:2}); this.pump(cx);
        await waitFile(appHome()+"/fixture-metadata-started");
        const metadataStart=Date.now(); this.select("ABC-81",cx,false);
        await wait(()=>this.model.details.has("ABC-81"));
        const metadataSelectionMs=Date.now()-metadataStart;
        if(this.backgroundRequest?.phase!=="metadata" && this.request?.phase!=="metadata")
          throw new Error("Selected issue waited for background metadata");
        await wait(()=>!this.request && !this.backgroundRequest);
        await writeControl({slowIssue:"ABC-83"});
        this.model.merge(["ABC-83","ABC-84"]);
        if(this.model.rebuildResults) this.model.rebuildResults();
        this.select("ABC-83",cx,false);
        await waitFile(appHome()+"/fixture-issue-started");
        const issueStart=Date.now(); this.select("ABC-84",cx,false);
        await wait(()=>this.model.details.has("ABC-84"));
        const supersededSelectionMs=Date.now()-issueStart;
        if(this.backgroundRequest?.key!=="ABC-83" && this.request?.key!=="ABC-83")
          throw new Error("Selected issue waited for the previous issue");
        await wait(()=>!this.request && !this.backgroundRequest);
        await writeControl({});
        const cachedStart=Date.now(); this.select("ABC-81",cx,false);
        const cachedSelectionMs=Date.now()-cachedStart;
        if(this.request || this.backgroundRequest || !this.model.detail("ABC-81"))
          throw new Error("Revisiting a cached issue started unnecessary work");
        const performance={metadataSelectionMs,supersededSelectionMs,cachedSelectionMs};
        // Clear is source-local and a real asynchronous screen read defines
        // its baseline. Newly printed fixture output must not revive old keys.
        for(const follow of [true,false]) {
          this.model.current.follow=follow; this.clearList(cx);
          await wait(()=>!this.model.current.baselinePending && !this.scanning);
          await cx.sleep(300);
          if(this.model.current.keys.length || this.model.current.follow!==follow || !this.typing)
            throw new Error("Native Clear did not preserve focus/Follow and suppress the baseline");
          const key=follow ? "ABC-90" : "ABC-91", discovery=appHome()+"/fixture-discovery";
          await writeTextFile(discovery,key,await readTextFile(discovery));
          await wait(()=>this.model.current.keys.includes(key));
          if(this.model.current.keys.length!==1 || this.model.current.selected!==(follow ? key : null))
            throw new Error("Native Clear selected an old or Paused issue");
          if(!follow && !this.model.current.unseen.has(key)) throw new Error("Paused Clear lost unread arrival");
          this.input.set_value(key); this.inputChanged(cx);
          await wait(()=>this.model.details.has(key), "details after Clear list/rediscovery (Follow="+follow+")");
        }
        const oldContext=this.model.config.context;
        run("jira-peek.clear-cache");
        await wait(()=>this.model.config && this.model.config.context !== oldContext);
        if(this.model.details.size) throw new Error("Clear retained stale issue details");
        const file=appHome()+"/data/jira-peek/config/config.sh";
        const before=await readTextFile(file);
        await writeTextFile(file,before+"# fictional drift check\\n",before);
        await wait(()=>this.error === "connection_changed");
        if(this.model.details.size) throw new Error("Native watch retained stale detail");
        run("jira-peek.reconnect");
        await wait(()=>this.model.config && this.error===null);
        // Native focus handles and InputState events, with retained drafts.
        for(const target of ["control","input","help","busy-input"]) {
          await wait(()=>!this.loading);
          this.openFields(cx); await cx.sleep(100);
          const draft=this.fieldEditor, input=draft.labels.get("summary");
          input.set_value("Fictional invalidated draft");
          if(target==="input" || target==="busy-input") input.focus();
          else if(target==="help") this.openHelp(cx);
          else this.actionFocus["fields-apply"].focus();
          // InputState focus notifications are asynchronous on the stock host.
          // Establish the precondition before attributing failure to invalidation.
          if(target==="input" || target==="busy-input")
            await wait(()=>this.formInputFocus===input, "Fields input focus before invalidation");
          else await cx.sleep(100);
          if(target==="busy-input") draft.busy=true;
          this.invalidate(cx); await cx.sleep(100);
          if(this.fieldEditor!==draft || input.value()!=="Fictional invalidated draft") throw new Error("Invalidation lost Fields draft");
          if(target==="control" && !this.actionFocus["fields-back"].is_focused()) throw new Error("Invalidation focused an absent Fields control");
          if(target==="input" && this.formInputFocus!==input) throw new Error("Invalidation stole Fields input focus");
          if(target==="busy-input") {
            if(!this.rootFocus.is_focused()) throw new Error("Busy Fields retained disabled input focus");
            draft.busy=false;
          }
          if(target==="help") {
            if(!this.actionFocus["help-back"].is_focused()) throw new Error("Invalidation stole Help focus");
            this.closeHelp(cx);
          }
          this.applyFields(cx);
          if(!draft.error) throw new Error("Invalidated Fields draft was applied");
          this.closeFields(cx); this.connect(cx);
          await wait(()=>this.model.config && !this.loading);
        }
        const leasePath=this.fieldFilePath(), leaseOriginal=await readTextFile(leasePath);
        const leaseFile=JSON.parse(leaseOriginal); leaseFile.preferences.autoRefresh=true;
        await writeTextFile(leasePath,JSON.stringify(leaseFile),leaseOriginal);
        await wait(()=>this.live && this.autoRefreshPreference);
        const leaseSaved=await readTextFile(leasePath);
        this.lastInteraction=this.now()-5*60000;
        // Accelerate only this timer registration; its callback gets native cx.
        this.scheduleLive({timer:{after:(_ms,callback)=>cx.timer.after(1,callback)}});
        await wait(()=>this.idlePaused && !this.live);
        if(await readTextFile(leasePath)!==leaseSaved) throw new Error("Idle pause changed shared preferences");
        await this.loadFieldLayout(cx);
        if(this.live || !this.idlePaused) throw new Error("Preference reload renewed an expired lease");
        this.toggleLive(cx);
        if(!this.live || this.idlePaused || await readTextFile(leasePath)!==leaseSaved) throw new Error("Local resume wrote shared settings");
        this.toggleLive(cx); await wait(()=>!this.preferencesSaving);
        if(JSON.parse(await readTextFile(leasePath)).preferences.autoRefresh!==false) throw new Error("Explicit Off was not shared");
        this.timer?.cancel();
        await wait(()=>!this.request && !this.backgroundRequest && !this.scanning && !this.historyRead);
        this.model.config={...this.model.config,ttl:0};
        this.model.useSource(source); this.model.pinned=true;
        this.model.follow();
        this.model.merge(["ABC-501"]); this.pump(cx); await wait(()=>this.model.details.has("ABC-501"));
        this.model.merge(["ABC-502"]); this.pump(cx);
        if(this.model.details.has("ABC-501")) throw new Error("TTL-zero Follow retained its previous body");
        await wait(()=>this.model.details.has("ABC-502"));
        this.model.filter("no fictional match"); this.issuesExpanded=true; this.syncInput();
        const retainedBody=this.model.details.get("ABC-502");
        this.openHelp(cx); await cx.sleep(100); this.closeHelp(cx);
        if(this.model.details.get("ABC-502")!==retainedBody || this.issueActionKey()) throw new Error("TTL-zero visibility changed logical retention or action eligibility");
        // Fault injection: leave native timers running with no Promise row
        // worker. Queued actions must still settle exactly once.
        this.model.filter(""); this.syncInput(); this.select("ABC-502",cx,false,false);
        this.rowTask?.cancel(); this.rowWake=null;
        for(let cycle=0;cycle<3;cycle++) {
          this.queueRowAction("pin",this.issueContext());
          await wait(()=>this.model.current.pinnedIssueKey==="ABC-502");
          this.queueRowAction("pin",this.issueContext());
          await wait(()=>this.model.current.pinnedIssueKey===null);
        }
        this.queueRowAction("copy-key",this.issueContext());
        await wait(()=>this.rowActions.length===0 && this.copyValue==="ABC-502");
        this.fixtureDiscovery=true;
        const terminalModel=this.model;
        this.switchWorkspace("mine",cx);
        await wait(()=>this.model.status === "ready", "My work native collection");
        if(!this.actionFocus["source-mine"].is_focused()) throw new Error("Source activation lost native focus");
        const sourceGeneration=this.viewGeneration, sourceReads=this.fixtureDiscoveryReads;
        this.switchWorkspace("mine",cx);
        if(this.viewGeneration!==sourceGeneration || this.fixtureDiscoveryReads!==sourceReads) throw new Error("Active source reset or refreshed");
        if(this.model.source !== null || !this.model.current.keys.includes("ABC-701")) throw new Error("Collection used terminal identity");
        this.discover(cx,true);
        await wait(()=>this.model.current.keys.length === 2, "explicit next discovery page");
        this.select("ABC-701",cx);
        await wait(()=>this.model.details.has("ABC-701"), "shared remote reader");
        const readingBody=this.model.details.get("ABC-701");
        this.discover(cx);
        if((this.presentation !== "split" && this.issuesExpanded) || this.issueActionKey()!=="ABC-701") throw new Error("My work refresh closed its reader while loading");
        await wait(()=>this.model.status==="ready", "My work reader refresh");
        if((this.presentation !== "split" && this.issuesExpanded) || this.issueActionKey()!=="ABC-701" || this.model.details.get("ABC-701")!==readingBody)
          throw new Error("My work refresh lost the surviving reader/body");
        this.switchWorkspace("text",cx); this.switchWorkspace("mine",cx);
        if((this.presentation !== "split" && this.issuesExpanded) || this.model.current.selected!=="ABC-701") throw new Error("Source roundtrip lost reader");
        this.discoveryBack(cx);
        if(!this.issuesExpanded || this.model.current.selected !== "ABC-701" || !this.handle.is_focused()) throw new Error("Back lost selection or focus");
        if (typeof this.canRetryMyWorkRefresh === "function") {
          for (const moved of [false,true]) {
            this.select("ABC-701",cx);
            await wait(()=>this.model.details.has("ABC-701"), "reader before removal");
            this.fixtureDiscoveryOmit=true; this.discover(cx);
            if(moved) this.actionFocus["source-mine"].focus();
            await wait(()=>this.model.status==="ready", "refresh omits reader");
            if(!this.issuesExpanded || this.model.current.selected || this.readerHandle.is_focused() ||
                (moved ? !this.actionFocus["source-mine"].is_focused() : !this.handle.is_focused()))
              throw new Error("Removed collection reader lost or stole native focus");
            this.fixtureDiscoveryOmit=false; this.discover(cx);
            await wait(()=>this.model.status==="ready", "restore fictional collection");
          }
        }
        this.switchWorkspace("text",cx);
        const reads=this.fixtureDiscoveryReads;
        this.search(cx);
        await wait(()=>this.formInputFocus===this.discoveryInput,"shared Search field focus");
        this.discoveryInput.set_value("orchard");
        await cx.sleep(200);
        if(this.fixtureDiscoveryReads !== reads) throw new Error("Typing fetched Jira");
        this.discover(cx);
        await wait(()=>this.model.status === "ready", "explicit native search");
        this.discoveryInput.set_value("unsent fictional draft");
        if(this.model.submitted!=="orchard" || this.model.current.query) throw new Error("Search draft filtered or resubmitted results");
        this.select("ABC-701",cx); this.toggleIssues(cx);
        await wait(()=>this.formInputFocus===this.discoveryInput,"Issues restores shared Search field");
        this.openHelp(cx); this.closeHelp(cx);
        await wait(()=>this.formInputFocus===this.discoveryInput,"Help restores shared Search field");
        this.switchWorkspace("terminal",cx);
        if(this.model !== terminalModel) throw new Error("Terminal state replaced");
        this.switchWorkspace("mine",cx);
        await wait(()=>!this.request && !this.backgroundRequest, "collection reader settled before denial fixture");
        const collection=this.model;
        collection.accept({key:"ABC-701",summary:"Old orchard",status:"Open",description:"Fictional retained body",fetchedAt:100},100);
        const fresh=collection.begin();
        collection.acceptPage(fresh,{rows:[{key:"ABC-701",summary:"New orchard",status:"Done"}],nextPageToken:"",isLast:true},200);
        collection.filter("Done");
        if(collection.rows()[0]!=="ABC-701" || collection.metadata.get("ABC-701").summary!=="New orchard") throw new Error("Collection metadata remained stale");
        collection.accept({key:"ABC-701",summary:"Old cache",status:"Open",fetchedAt:150},250);
        if(collection.metadata.get("ABC-701").status!=="Done") throw new Error("Cached detail replaced newer row");
        collection.filter(""); this.fixtureDeniedIssue="ABC-701";
        this.select("ABC-701",cx); this.forceKey="ABC-701"; this.pump(cx);
        this.switchWorkspace("text",cx);
        this.discoveryInput.set_value("changed fictional orchard"); this.discover(cx);
        await wait(()=>collection.denied.has("ABC-701"), "late source issue denial");
        if(collection.details.has("ABC-701") || this.workspaceSource!=="text") throw new Error("Late denial retained body or changed source");
        if(terminalModel.denied.has("ABC-701") || terminalModel.failures.has("ABC-701") || terminalModel.rowStates.has("ABC-701")) throw new Error("Inactive Terminal retained unrelated denial");
        await wait(()=>this.model.status==="ready", "changed search after late denial");
        if(!this.model.denied.has("ABC-701") || this.model.metadata.has("ABC-701")) throw new Error("Changed query lost late denial");
        const deniedPage=collection.begin();
        if(!collection.acceptPage(deniedPage,{rows:[{key:"ABC-701",summary:"Denied stale orchard",status:"Open"}],nextPageToken:"",isLast:true})) throw new Error("Denial fixture page was stale");
        if(collection.metadata.has("ABC-701") || collection.rowStates.get("ABC-701").status!=="denied") throw new Error("Late collection restored denied metadata");
        this.fixtureDeniedIssue=null;
        this.fixtureRateLimit=true;
        this.discover(cx);
        const limitedReads=this.fixtureDiscoveryReads;
        this.switchWorkspace("mine",cx); this.discover(cx);
        await wait(()=>this.model.status==="rate_limited", "late collection cooldown");
        if(this.fixtureDiscoveryReads!==limitedReads || this.model.pending || this.discoveryRetryAfter<=this.now()) throw new Error("Late cooldown failed to block queued search");
        this.fixtureRateLimit=false;
        this.fixtureDiscovery=false;
        if(this.fixtureRenderFailure) throw new Error(this.fixtureRenderFailure);
        await writeTextFile(appHome()+"/native-check.json",JSON.stringify({ok:true,performance,renderLifecycle:true,nativeActionFallback:true,discovery:true,sharedSearchField:true,readerRefresh:true,removedReaderFocus:typeof this.canRetryMyWorkRefresh === "function",iconHeader:true,lateDenial:true,collectionFreshness:true,lateRateLimit:true,deniedPage:true}),null);
      } catch(error) {
        await writeTextFile(appHome()+"/native-check.json",JSON.stringify({ok:false,error:String(error),waitStep,waitLabel,
          invalidation:this.fixtureInvalidation || null, connectionError:this.error,
          selected:this.model.current?.selected, keys:this.model.current?.keys,
          scanning:!!this.scanning, request:this.request?.phase, background:this.backgroundRequest?.phase,
          renderCount:this.fixtureRenderCount, fieldEditorRendered:!!this.fieldEditor && this.fixtureRenderedEditor===this.fieldEditor,
          fieldFocus:this.fieldEditor ? [...this.fieldEditor.labels].find(([,input])=>input===this.formInputFocus)?.[0] : null,
          setup:this.setup ? {loading:this.setup.loading,busy:this.setup.busy,error:this.setup.error,
            pendingFocus:!!this.setup.pendingFocus,baseFocused:this.formInputFocus===this.setup.base} : null}),null);
      }
    });
  }
}
'''.replace("__MENU_CARD_WIDTH__", str(menu_card_width_logical)))
        if diagnostic_without_focus:
            wrapper = mod / "main.js"
            source = wrapper.read_text()
            source = source.replace('for(const all of [false,true]) for(const focused of [false,true]) {',
                                    'for(const all of []) for(const focused of [false,true]) {')
            source = source.replace('for(const target of ["control","input","help","busy-input"]) {',
                                    'for(const target of []) {')
            wrapper.write_text(source)
        (home / "mods/capture-context/mod.json").write_text('{"place":"none"}')
        (home / "mods/capture-context/main.js").write_text('''
import {View,div} from "gpui-kit";
import {v_flex,h_flex} from "gpui-base";
import {theme} from "herdr";
export default class Context extends View {
  render() {
    const t=theme();
    const lines=["$ git log --oneline -4", "", "f1a2b3c  DEMO-1042 Preserve catalog filters", "a2b3c4d  DEMO-1038 Add an empty-results state", "b3c4d5e  DEMO-1026 Cache catalog thumbnails", "c4d5e6f  DEMO-1019 Keyboard navigation", "", "$ "];
    return v_flex().size_full().min_w(0).bg(t.canvas).p(28).gap(24)
      .child(h_flex().gap(10).items_center().child(div().w(8).h(8).rounded(4).bg(t.working)).child(div().font_semibold().child("Catalog / feature/preserve-filters")))
      .child(v_flex().rounded(12).border_1().border_color(t.border).bg(t.background).p(20).gap(8)
        .child(div().text_size(10).text_color(t.dim).child("FICTIONAL TERMINAL TRANSCRIPT"))
        .children(lines.map(line=>div().font_family("Geist Mono").text_size(12).text_color(t.foreground).child(line || " "))))
      .child(v_flex().gap(12).child(div().text_size(26).font_semibold().child("Keep the issue beside the work."))
        .child(div().text_size(14).text_color(t.muted).child("A native companion for Herdr. Follow new issue keys, then pause to read at your own pace.")))
      .child(div().flex_1())
      .child(div().text_size(11).text_color(t.dim).child("OFFLINE DEMO · No Jira account or live terminal is connected."));
  }
}
''')
        for name, appearance, width in (("peek-search-idle", "graphite", 300), ("peek-search-loading", "graphite", 300), ("peek-search-empty", "graphite", 300), ("peek-search-failure", "graphite", 300), ("peek-my-work-refreshing", "graphite", 300), ("peek-my-work-failure", "graphite", 300), ("peek-search", "graphite", 300), ("peek-search-reader", "graphite", 300), ("peek-my-work", "graphite", 300), ("peek-my-work-reader", "graphite", 300), ("peek-demo", "graphite", 420), ("peek-light", "paper", 420), ("peek-narrow", "graphite", 300), ("peek-refreshing", "graphite", 300), ("peek-loading", "graphite", 300), ("peek-paused", "graphite", 300), ("peek-refreshing-large", "graphite", minimum_stack_width(20)), ("peek-reader", "graphite", 360), ("peek-options", "graphite", 300), ("peek-fields-picker", "graphite", 300), ("peek-connection", "paper", 300), ("peek-help", "graphite", 420), ("peek-browse", "graphite", 300), ("peek-alignment", "graphite", 300), ("peek-alignment-wide", "graphite", 420), ("peek-alignment-large", "graphite", minimum_stack_width(20)), ("peek-sticky", "graphite", 420), ("peek-short", "graphite", 300), ("peek-excluded", "graphite", 300), ("peek-lookup", "graphite", 300), ("peek-title-300", "graphite", 300), ("peek-title-360", "graphite", 360), ("peek-title-420", "graphite", 420)):
            panel_props = {"demo": True}
            if name in ("peek-search-idle", "peek-search-loading", "peek-search-empty", "peek-search-failure", "peek-my-work-refreshing", "peek-my-work-failure", "peek-search", "peek-search-reader", "peek-my-work", "peek-my-work-reader", "peek-options", "peek-fields-picker", "peek-connection", "peek-help", "peek-excluded", "peek-lookup", "peek-sticky", "peek-refreshing", "peek-loading", "peek-paused", "peek-refreshing-large"):
                panel_props["captureScreen"] = name.removeprefix("peek-")
            if name == "peek-refreshing-large": panel_props["fixtureUiFontSize"] = 20
            if animated_frame_name(name) in ANIMATED_FRAMES: panel_props["freezeAnimation"] = True
            if name in ("peek-browse", "peek-short"):
                panel_props["captureScreen"] = "browse"
            if name.startswith("peek-alignment"):
                panel_props["captureScreen"] = "alignment"
                if name.endswith("large"): panel_props["fixtureUiFontSize"] = 20
            if name.startswith("peek-title-"):
                panel_props["captureScreen"] = "long-title"
            panel = {"id":"jira", "type":"block", "size":{"px":width}, "content":{"mod":"jira-peek","props":panel_props}}
            if name == "peek-short":
                panel["size"] = {"px":400}
                panel = {"id":"short-column", "type":"column", "size":{"px":width}, "children":[panel]}
            layout = {"id":"demo-root", "type":"row", "theme":appearance, "divider":{"width":1,"color":"border"}, "children":[
                {"id":"context", "type":"block", "content":{"mod":"capture-context"}},
                panel,
            ]}
            (home / f"layouts/{name}.json").write_text(json.dumps(layout))
        for suffix, height, font, headers in (("379",379,16,False),("380",380,16,False),
                                               ("499",499,20,False),("500",500,20,False),
                                               ("headers",TITLE_HEADERS["height"],TITLE_HEADERS["font"],True)):
            # A 300px panel is Card at font 16 with these short heights and
            # Guard at font 20, so keep the Stack minimum width per font.
            width = minimum_stack_width(font)
            if headers and {"width": width, "height": height} != {"width": TITLE_HEADERS["width"],
                                                                 "height": TITLE_HEADERS["height"]}:
                raise RuntimeError("The custom-header layout no longer matches TITLE_HEADERS")
            panel_props={"demo":True,"captureScreen":"long-title","fixtureUiFontSize":font,"fixtureHeaders":headers}
            if headers:
                # The fixture asserts its measured size and header-grid render call.
                panel_props["fixtureExpectedSize"]={"width":width,"height":height}
            panel={"id":"jira","type":"block","size":{"px":height},"content":{"mod":"jira-peek",
                "props":panel_props}}
            (home / f"layouts/peek-title-{suffix}.json").write_text(json.dumps({"id":"font-root","type":"row","theme":"graphite","children":[
                {"id":"context","type":"block","content":{"mod":"capture-context"}},
                {"id":"font-column","type":"column","size":{"px":width},"children":[panel]}]}))
        for suffix, width, font in (("300",300,13),("360",360,13),("420",420,13),
                                    ("font16",minimum_stack_width(16),16),("font20",minimum_stack_width(20),20)):
            name = "peek-key-" + suffix
            panel = {"id":name,"type":"block","size":{"px":width},"content":{"mod":"jira-peek",
                     "props":{"demo":True,"captureScreen":"key-widths","fixtureUiFontSize":font}}}
            (home / f"layouts/{name}.json").write_text(json.dumps({"id":name+"-root","type":"row","theme":"graphite",
                "children":[{"id":"context","type":"block","content":{"mod":"capture-context"}},panel]}))
        if output_dir is not None:
            (home / "themes").mkdir(exist_ok=True)
            (home / "themes/fixture-slate.json").write_text(json.dumps(SLATE_THEME))
            for appearance in MATRIX_THEMES:
                for width in (300, 360, 420):
                    for font in (13, 16, 20):
                        # 300px is Guard at font 20 (below 18u); omit that cell
                        # instead of publishing a second Guard frame.
                        if width == 300 and font == 20: continue
                        name = f"peek-matrix-{appearance}-{width}-{font}"
                        panel = {"id":name,"type":"block","size":{"px":width},"content":{"mod":"jira-peek",
                                 "props":{"demo":True,"captureScreen":"alignment","fixtureUiFontSize":font}}}
                        (home / f"layouts/{name}.json").write_text(json.dumps({"id":name+"-root","type":"row","theme":appearance,
                            "children":[{"id":"context","type":"block","content":{"mod":"capture-context"}},panel]}))
            for state in ("collapsed", "expanded", "nested"):
                for appearance in ("graphite", "paper"):
                    for font in (13, 20):
                        name = f"peek-spacing-{state}-{appearance}-{font}"
                        panel = {"id":name,"type":"block","size":{"px":360 if font == 13 else minimum_stack_width(font)},"content":{"mod":"jira-peek",
                                 "props":{"demo":True,"captureScreen":f"spacing-{state}","fixtureUiFontSize":font}}}
                        (home / f"layouts/{name}.json").write_text(json.dumps({"id":name+"-root","type":"row","theme":appearance,
                            "children":[{"id":"context","type":"block","content":{"mod":"capture-context"}},panel]}))
            for appearance in ("graphite", "paper"):
                for font in (13, 16, 20):
                    for width in ((300, 360, 420) if font < 20 else (360, 420, minimum_stack_width(20))):
                        for state in ("matches", "empty"):
                            name = f"peek-clear-{appearance}-{width}-{font}-{state}"
                            panel = {"id":name,"type":"block","size":{"px":width},"content":{"mod":"jira-peek",
                                     "props":{"demo":True,"captureScreen":"clear-list","fixtureUiFontSize":font,
                                              "fixtureNoMatches":state == "empty"}}}
                            (home / f"layouts/{name}.json").write_text(json.dumps({"id":name+"-root","type":"row","theme":appearance,
                                "children":[{"id":"context","type":"block","content":{"mod":"capture-context"}},panel]}))
                for font in (13, 20):
                    for width in ((300, 360, 420) if font == 13 else (360, 420, minimum_stack_width(20))):
                        name = f"peek-clear-closed-{appearance}-{width}-{font}"
                        panel = {"id":name,"type":"block","size":{"px":width},"content":{"mod":"jira-peek",
                                 "props":{"demo":True,"captureScreen":"clear-list","fixtureUiFontSize":font,
                                          "fixtureMenuClosed":True}}}
                        (home / f"layouts/{name}.json").write_text(json.dumps({"id":name+"-root","type":"row","theme":appearance,
                            "children":[{"id":"context","type":"block","content":{"mod":"capture-context"}},panel]}))
            for item in MODE_EVIDENCE:
                name, layout = mode_layout(item)
                (home / f"layouts/{name}.json").write_text(json.dumps(layout))
            for item in MENU_EVIDENCE:
                name, layout = menu_layout(item)
                (home / f"layouts/{name}.json").write_text(json.dumps(layout))
            for item in ROW_MENU_EVIDENCE:
                name, layout = row_menu_layout(item)
                (home / f"layouts/{name}.json").write_text(json.dumps(layout))
        log = (base / "app.log").open("w")
        process = subprocess.Popen([app], env=env, stdout=log, stderr=log)
        try:
            ready = False
            for _ in range(75):
                result = subprocess.run([app, "status"], env=env, capture_output=True, text=True, timeout=3)
                if result.returncode == 0:
                    ready = True; break
                if process.poll() is not None: break
                time.sleep(.2)
            if not ready:
                if output_dir:
                    log.flush()
                    (output_dir / "native-startup.log").write_bytes((base / "app.log").read_bytes())
                    (output_dir / "native-status-error.txt").write_text(result.stderr)
                raise RuntimeError("Isolated Herdr window did not become ready")
            verify_host_identity(app, env, identity)
            if menu_only:
                menus, menu_failures = capture_menu_evidence(app, env, process, home, output_dir, base)
                verify_host_identity(app, env, identity)
                verification = {"panelRevision": panel_revision or "working-tree",
                                "herdr_app": app_version,
                                "herdr_core": subprocess.check_output([core, "--version"], env=env, text=True).strip(),
                                "host": identity, "menus": menus}
                menu_only_verification(verification, menu_failures)
                (output_dir / "menu-verification.json").write_text(json.dumps(verification, indent=2) + "\n")
                if menu_failures:
                    raise RuntimeError("Native header-menu evidence failed: " + ", ".join(menu_failures))
                print("Passed native header-menu evidence: " + str(output_dir), flush=True)
                return
            if await_activation:
                print("Isolated activation app home: " + str(home), flush=True)
                input("Activate this isolated window, then press Enter to start native checks: ")
            # Use the actual shipped tabs/layout contract and the selected
            # native checker, without replacing the fixture's instrumented mod.
            attach_fixture(home, "main", app, env)
            if output_dir is None:
                require_gallery_sheet((home / "layouts/main-jira-peek.json").read_text())
            # Exercise a real host-created tabs clone, a supporting import and
            # an existing nondefault Peek ID without changing the public gallery.
            subprocess.run([app, "do", "mod.clone", '{"name":"tabs","as":"worktree-tabs"}'],
                           env=env, capture_output=True, timeout=5, check=True)
            personal = home / "mods/worktree-tabs"
            source = (personal / "main.js").read_text()
            source = 'import { customAction } from "./controls.js";\n' + source
            source = source.replace('      .when(w?.buttons,',
                                    '      .child(button("fixture-custom", "Q", customAction))\n      .when(w?.buttons,')
            (personal / "main.js").write_text(source)
            (personal / "controls.js").write_text('import { run } from "herdr";\nexport const customAction = () => run("layout.toggle", { id: "sidebar" });\n')
            custom_layout = json.loads((home / "layouts/main.json").read_text())
            find_layout_node(custom_layout, "tabs")["content"]["mod"] = "worktree-tabs"
            find_layout_node(custom_layout, "work-body")["children"].append({
                "id": "peek-sidebar", "type": "block", "size": {"px": 360},
                "content": {"mod": "jira-peek", "props": {"demo": True}}})
            (home / "layouts/workbench.json").write_text(json.dumps(custom_layout))
            attach_fixture(home, "workbench", app, env)
            attach_fixture(home, "workbench", app, env)
            transcript = base / "fictional-terminal.sh"
            transcript_text = "#!/bin/sh\nprintf 'ABC-1 fictional history\\n'\ni=0\nwhile [ \"$i\" -lt 120 ]; do printf 'fictional filler line\\n'; i=$((i+1)); done\nprintf 'ABC-2 fictional visible issue\\n'\n"
            # A raw receiver can print controlled fictional arrivals in every
            # fixture mode. Any received keys are recorded, never executed.
            transcript_text += f"exec {shlex.quote(sys.executable)} {shlex.quote(str(OUT / 'input-receiver.py'))} {shlex.quote(str(home))}\n"
            transcript.write_text(transcript_text)
            created = subprocess.run([core, "run", "--bg", "--no-parent", "--no-notify", "--name", "fictional-source", "--cwd", str(base), "/bin/sh", str(transcript)], env=env, capture_output=True, text=True, timeout=10, check=True)
            address = json.loads(created.stdout)["address"]
            for _ in range(50):
                screen = subprocess.run([core, "read", address, "--lines", "0"], env=env, capture_output=True, text=True, timeout=5, check=True).stdout
                if "ABC-2" in screen: break
                time.sleep(.1)
            history = subprocess.run([core, "read", address, "--lines", "200"], env=env, capture_output=True, text=True, timeout=5, check=True).stdout
            if "ABC-1" in screen or "ABC-2" not in screen or "ABC-1" not in history:
                raise RuntimeError("Fictional source did not establish separate screen/history fixtures")
            if selection_menu_only:
                subprocess.run([app, "do", "overlay.close", '{"id":"frame-welcome"}'], env=env, capture_output=True, timeout=5)
                selection, selection_failures = capture_selection_menu_evidence(
                    app, env, process, home, output_dir, base, address)
                verify_host_identity(app, env, identity)
                verification = {"panelRevision": panel_revision or "working-tree",
                                "panelSourceSha256": panel_source_sha256,
                                "herdr_app": app_version,
                                "herdr_core": subprocess.check_output([core, "--version"], env=env, text=True).strip(),
                                "host": identity, "selectionMenu": selection}
                selection_menu_only_verification(verification, selection_failures)
                (output_dir / "selection-menu-verification.json").write_text(
                    json.dumps(verification, indent=2) + "\n")
                if selection_failures:
                    raise RuntimeError("Native selection-menu evidence failed: " + str(
                        selection.get("error") or [item["name"] for item in selection["checks"]
                                                   if not item["pass"] and not item.get("advisory")]))
                print("Passed native selection-menu evidence: " + str(output_dir), flush=True)
                return
            if interaction_only:
                subprocess.run([app, "do", "overlay.close", '{"id":"frame-welcome"}'], env=env, capture_output=True, timeout=5)
                interaction, interaction_failures = capture_interaction_evidence(
                    app, env, process, home, output_dir, base, address)
                verify_host_identity(app, env, identity)
                verification = {"panelRevision": panel_revision or "working-tree",
                                "herdr_app": app_version,
                                "herdr_core": subprocess.check_output([core, "--version"], env=env, text=True).strip(),
                                "host": identity, "interaction": interaction}
                interaction_only_verification(verification, interaction_failures)
                (output_dir / "interaction-verification.json").write_text(json.dumps(verification, indent=2) + "\n")
                if interaction_failures:
                    raise RuntimeError("Native interaction evidence failed: " + str(interaction.get("error") or [
                        item["name"] for item in interaction["checks"] if not item["pass"]]))
                print("Passed native interaction evidence: " + str(output_dir), flush=True)
                return
            (home / "layouts/peek-integration.json").write_text(json.dumps({"id":"native-check", "type":"block", "content":{"mod":"jira-peek", "props":{"integration":True,"source":address}}}))
            subprocess.run([app, "do", "overlay.close", '{"id":"frame-welcome"}'], env=env, capture_output=True, timeout=5)
            subprocess.run([app, "do", "layout.switch", '{"name":"peek-integration"}'], env=env, capture_output=True, timeout=5, check=True)
            native_result = home / "native-check.json"
            for _ in range(750):
                if native_result.exists(): break
                time.sleep(.1)
            if not native_result.exists():
                if output_dir:
                    status = subprocess.run([app, "status"], env=env, capture_output=True, text=True, timeout=5)
                    (output_dir / "native-timeout-status.json").write_text(status.stdout)
                    (output_dir / "native-startup.log").write_bytes((base / "app.log").read_bytes())
                    subprocess.run([app, "shot", str(output_dir / "native-timeout.png")], env=env,
                                   capture_output=True, timeout=5)
                raise RuntimeError(native_failure_message("Native async integration check did not complete",
                                                          base, process.pid))
            result = json.loads(native_result.read_text())
            result.update(panelRevision=panel_revision or "working-tree", panelSourceSha256=panel_source_sha256, bridge=bridge_identity or "shell",
                          herdr_app=app_version, host=identity,
                          herdr_core=subprocess.check_output([core, "--version"], env=env, text=True).strip())
            if diagnostic_without_focus:
                result.update(nativeAcceptance=False, omittedChecks=["Linked Issues replacement focus", "Fields invalidation focus"])
            if not result.get("ok"):
                if output_dir:
                    (output_dir / "native-failure.json").write_text(json.dumps(result, indent=2))
                    log.flush()
                    (output_dir / "native-startup.log").write_bytes((base / "app.log").read_bytes())
                    subprocess.run([app, "shot", str(output_dir / "native-failure.png")], env=env,
                                   capture_output=True, timeout=5)
                if not review:
                    raise RuntimeError("Native async integration check failed: " + native_failure_message(
                        result.get("error", "unknown error"), base, process.pid))
                print("FAILED integration; retaining review access for investigation: " + result.get("error", "unknown error"), flush=True)
            else:
                if diagnostic_without_focus:
                    print("Partial diagnostic passed; Linked Issues replacement and Fields invalidation focus excluded. NOT native acceptance.")
                else:
                    print("Passed native setup mount/retry focus, discovery/history, preview/unread, settings/conflicts, cache clear/reconnect, Fields invalidation focus, local idle lease/resume, and TTL-zero logical retention")
                print("Offline native latency (ms; network cases sampled every 100ms): " + json.dumps(result.get("performance", {})))
            if row_stress:
                (home / "layouts/peek-row-stress.json").write_text(json.dumps({"id":"stress", "type":"block",
                    "content":{"mod":"jira-peek", "props":{"demo":True,"rowStress":True}}}))
                subprocess.run([app, "do", "layout.switch", '{"name":"peek-row-stress"}'], env=env,
                               capture_output=True, timeout=5, check=True)
                stress_path = home / "row-stress.json"
                for _ in range(1000):
                    if stress_path.exists() or process.poll() is not None: break
                    time.sleep(.1)
                stress = json.loads(stress_path.read_text()) if stress_path.exists() else {"ok":False,"error":"Native row stress did not complete"}
                if output_dir:
                    (output_dir / "row-stress.json").write_text(json.dumps(stress, indent=2) + "\n")
                if not stress.get("ok"):
                    raise RuntimeError("Native row stress failed: " + stress.get("error", "unknown error"))
                result["rowStress"] = stress
                print("Passed native row allocation stress: " + json.dumps(stress), flush=True)
            gallery_sheets = {name for name, _, _ in GALLERY_SHEET}
            for name, target in capture_targets(output_dir):
                if name in gallery_sheets:
                    continue
                subprocess.run([app, "do", "layout.switch", json.dumps({"name":name})], env=env, capture_output=True, timeout=5, check=True)
                time.sleep(1)
                status = subprocess.run([app, "status"], env=env, capture_output=True, text=True, timeout=5, check=True)
                info = json.loads(status.stdout)
                if info.get("errors"):
                    raise RuntimeError("Native demo reported errors: " + json.dumps(info["errors"]))
                if info.get("overlays"):
                    raise RuntimeError("An overlay obscures the native demo; refusing to publish the frame")
                # Size callbacks can invalidate a second native frame after a
                # layout switch. Publish only a settled fictional frame.
                frame = base / "capture-frame.png"

                def take():
                    subprocess.run([app, "shot", str(frame)], env=env, check=True, stdout=subprocess.DEVNULL, timeout=5)
                    return frame.read_bytes()
                target.write_bytes(settled_frame(take))
                print("Captured native fictional demo: " + target.name)
            if output_dir is None:
                capture_gallery_sheet(app, env, home, base)
            modes, mode_failures, title_headers, menus, menu_failures = {}, [], None, {}, []
            row_menus, row_menu_failures = {}, []
            interaction, interaction_failures = {}, []
            if output_dir:
                modes, mode_failures = capture_mode_evidence(app, env, home, output_dir, base)
                title_headers = capture_title_headers(app, env, home, output_dir, base)
                row_menus, row_menu_failures = capture_row_menus(app, env, home, output_dir, base)
                menus, menu_failures = menu_evidence_or_skip(no_pointer, app, env, process, home, output_dir, base)
                interaction, interaction_failures = interaction_evidence_or_skip(
                    no_pointer, app, env, process, home, output_dir, base, address)
            sheets = capture_sheet_evidence(app, env, home, output_dir, base) if output_dir and not review else []
            verify_host_identity(app, env, identity)
            evidence_failures = list(mode_failures) + [f"menu-{width}" for width in menu_failures]
            evidence_failures += row_menu_failures + interaction_failures
            if title_headers is not None and not title_headers.get("ok"):
                evidence_failures.append("title-headers")
            if output_dir:
                verification = {**result, "panelRevision": panel_revision or "working-tree", "bridge": bridge_identity or "shell", "herdr_app": app_version,
                                "herdr_core": subprocess.check_output([core, "--version"], env=env, text=True).strip(),
                                "host": identity, "sheetFrames": sheets, "modes": modes, "titleHeaders": title_headers,
                                "menus": menus, "rowMenus": row_menus, "interaction": interaction}
                finalize_verification(verification, evidence_failures, no_pointer,
                                      [target.name for _, target in capture_targets(output_dir)
                                       if target.name in ANIMATED_FRAMES])
                (output_dir / "verification.json").write_text(json.dumps(verification, indent=2) + "\n")
            if evidence_failures:
                raise RuntimeError("Native mode evidence failed: " + ", ".join(evidence_failures))
            if no_pointer:
                print("PARTIAL evidence (--no-pointer): header More menu and interaction pointer checks NOT run; "
                      "verification.json has complete:false. Not a release gate.", flush=True)
            if review:
                (home / "fixture-response.json").write_text(json.dumps({"mode":"success", "rich":True}))
                review_mod = home / "mods/capture-review"
                review_mod.mkdir()
                (review_mod / "mod.json").write_text('{"place":"none"}')
                shutil.copy2(OUT / "app-review.js", review_mod / "main.js")
                short_heights = {"peek-review-short": 400, "peek-review-tiny": 300,
                                 "peek-review-499": 499, "peek-review-500": 500,
                                 "peek-review-font16":380,"peek-review-font20":500}
                for name in ("peek-review", "peek-review-light", *short_heights, "peek-review-many", "peek-review-empty", "peek-review-setup", "peek-review-demo"):
                    panel_props = {"review":True, "source":address, "many":name=="peek-review-many"}
                    if name in ("peek-review-font16","peek-review-font20"):
                        panel_props["fixtureUiFontSize"] = 16 if name.endswith("16") else 20
                    if name in ("peek-review-empty", "peek-review-setup"):
                        panel_props["source"] = None
                        panel_props["noTerminal"] = True
                    if name == "peek-review-setup":
                        panel_props["configDir"] = str(base / "missing-fictional-config")
                    if name == "peek-review-demo":
                        panel_props.update(demo=True, source=None)
                    panel = {"id":"review-panel", "type":"block", "content":{"mod":"jira-peek", "props":panel_props}}
                    if name in short_heights:
                        panel["size"] = {"px":short_heights[name]}
                        right = {"id":"review-column", "type":"column", "size":{"px":300}, "children":[panel, {"id":"space", "type":"block", "content":{"mod":"capture-review", "props":{"spacer":True}}}]}
                    else:
                        right = panel
                        right["size"] = {"px":420 if name == "peek-review-light" else 300}
                    layout = {"id":"review-root", "type":"row", "theme":"paper" if name=="peek-review-light" else "graphite",
                              "children":[{"id":"controls", "type":"block", "content":{"mod":"capture-review", "props":{"resizeId":"review-column" if name in short_heights else "review-panel"}}}, right]}
                    (home / f"layouts/{name}.json").write_text(json.dumps(layout))
                # Exercise the installer's real panel + toolbar attachment.
                # Stock keyboard entry uses pane.go over a focusable mod; this
                # fixture cannot drive pane.go, so it captures pointer review only.
                attach_fixture(home, "main", app, env)
                toolbar_layout = json.loads((home / "layouts/main-jira-peek.json").read_text())
                show_one_terminal(toolbar_layout, address)
                panel = find_layout_node(toolbar_layout, "jira-peek")
                panel["hidden"] = True
                view = next(n for n in layout_nodes(panel) if n.get("content", {}).get("mod") == "jira-peek")
                view["content"].setdefault("props", {}).update(review=True, many=True, source=address)
                (home / "layouts/peek-review-toolbar.json").write_text(json.dumps(toolbar_layout))
                # Preserve host actions such as terminal paste while adding
                # Peek's optional bindings, just as a normal install does.
                keys = json.loads((home / "keys.json").read_text())
                for scope, bindings in json.loads((ROOT / "keys.json").read_text()).items():
                    keys.setdefault(scope, {}).update(bindings)
                commands = json.loads(subprocess.run([app, "commands"], env=env,
                                      capture_output=True, text=True, timeout=5, check=True).stdout)
                if not any(command["name"] == "layout.focus" for command in commands):
                    keys["global"].pop("ctrl-shift-j", None)
                    print("Stock host: keyboard entry uses pane.go on a focusable mod; the capture fixture keeps pointer review only.")
                (home / "keys.json").write_text(json.dumps(keys))
                # A real app space/tab lets focus-return checks exercise the
                # normal context even though the displayed terminal is standalone.
                # Both terminals must only record input, including after return.
                subprocess.run([app, "do", "space.new", json.dumps({"name":"Fictional keyboard review",
                                "folder":str(base), "argv":[sys.executable, str(OUT / "input-receiver.py"), str(home)]})],
                               env=env, capture_output=True, timeout=5, check=True)
                for name in ("peek-review-toolbar", "peek-review"):
                    require_review_layout(app, env, name)
                print("Isolated review app home: " + str(home), flush=True)
                input("Isolated fictional app ready for interaction review. Press Enter to close it: ")
        finally:
            subprocess.run([app, "do", "app.quit"], env=env, capture_output=True, timeout=5)
            try: process.wait(timeout=5)
            except subprocess.TimeoutExpired: process.terminate(); process.wait(timeout=5)
            subprocess.run([core, "server", "stop"], env=env, capture_output=True, timeout=10)
            log.close()


if __name__ == "__main__":
    main()
