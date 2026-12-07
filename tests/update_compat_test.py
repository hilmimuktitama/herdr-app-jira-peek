"""Guard the source-tree files that already-installed updaters need.

An installed updater downloads the NEW release's source tree and builds it
in-process, using the OLD updater's own logic. Deleting or renaming a file
below therefore breaks updates for users on older releases, and nothing else
would notice:

* Rust updaters (v0.12.0 and later) stage every name in their embedded
  inventory (manifest.rs RUNTIME, MOD, ICONS and fixed extras; install.rs
  copies each through source_path) and fail when one is missing. They also
  read mods/jira-peek/mod.json and package.json (version identity) and copy
  config.example.sh (install.rs).
* Rust updaters compute `source_digest` over Cargo.toml, Cargo.lock, build.rs
  and src/**, and require src/main.rs (management/bundle.rs). That is why
  rust-backend/build.rs stays as an intentionally empty file.
* The Python-era installer (v0.11.0) copies MOD_FILES, ICON_FILES, RUNTIME,
  LICENSE and docs/AGENT-GUIDE.md, compares package.json with mod.json and
  writes config.example.sh. It also runs install-app.py and loads
  runtime-bundle.py from the new tag.

* Rust updaters also require the new source's mods/jira-peek file set to EQUAL their
  own compiled inventory (source.rs validate_current; failure code
  unsupported_source_inventory). Adding or removing any file there strands every
  installed release whose compiled list differs. Adding a file the new release needs
  at runtime beside a generated copy is the safe way: see PEEK_SVG in install-app.py.
  test_current_bundle_inventory_equals_each_updater_inventory enforces this offline.

Each generation's file set is frozen, with a reason per file, in
tests/fixtures/update_compat.json so a shallow checkout without tags still
enforces it. The snapshot is derived from the historical sources of each tag
and cross-checked against them when tags exist. After a release that changes
any list, regenerate with: python3 tests/update_compat_test.py --regenerate
Before the tag exists, add --as-tag vX.Y.Z: the tag is then read from HEAD.
scripts/release.py --preflight runs the same checks with the new tag simulated.
"""
import ast
import json
from pathlib import Path
import re
import subprocess
import sys
from unittest import mock
import unittest
import warnings

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "tests/fixtures/update_compat.json"
MANIFEST = "rust-backend/src/management/manifest.rs"
INSTALL_RS = "rust-backend/src/management/install.rs"
BUNDLE_RS = "rust-backend/src/management/bundle.rs"
BUNDLE_PY = "scripts/runtime-bundle.py"
INSTALLER = "scripts/install-app.py"



def min_update_from():
    """The supported update-from policy: single source is scripts/release.py MIN_UPDATE_FROM."""
    match = re.search(r'^MIN_UPDATE_FROM = "(\d+)\.(\d+)\.(\d+)"',
                      (ROOT / "scripts/release.py").read_text(), re.M)
    if not match:
        raise SystemExit("scripts/release.py has no MIN_UPDATE_FROM")
    return tuple(int(part) for part in match.groups())


# Released updaters that cannot install later releases, by decision. Each entry needs a
# reason and exempts only that tag from the checks below. A new mismatching tag is NOT
# exempt: extend this table only on an explicit user decision.
UPDATER_EXCEPTIONS = {
    "v0.22.0": "Its compiled inventory holds icons/branch.svg and icons/peek.svg, which 0.21.0's "
               "updater rejects, and updater files must equal the running updater's list exactly. "
               "It was public about an hour, every update to it failed safely, so only fresh 0.22.0 "
               "installs exist: they update once with the newer release's executable "
               "(manage install --source-root \"$PWD\" --update --check).",
}
FIRST_RUST_TAG = (0, 12, 0)  # first Rust-era tag; the guarantee floor is MIN_UPDATE_FROM
PYTHON_TAG = "v0.11.0"
DIGEST_INPUTS = ("rust-backend/Cargo.toml", "rust-backend/Cargo.lock",
                 "rust-backend/build.rs", "rust-backend/src/main.rs")
DIGEST_REASON = "source_digest input required by Rust and Python bundle code"
RUST_FIXED = {
    "mods/jira-peek/mod.json": "install.rs reads the new version from mod.json",
    "package.json": "install.rs compares the package version with mod.json",
    "config.example.sh": "install.rs copies it into the user's config directory",
    "rust-backend/src/main.rs": "bundle.rs requires it before computing source_digest",
}
RUST_TEXT_MARKERS = {
    "mods/jira-peek/mod.json": "mods/jira-peek/mod.json",
    "package.json": "package.json",
    "config.example.sh": "config.example.sh",
}
PYTHON_FIXED = {
    "package.json": "v0.11 installer compares package.json with mod.json",
    "config.example.sh": "v0.11 installer writes config.example.sh from the source tree",
    "LICENSE": "v0.11 installer copies LICENSE",
    "docs/AGENT-GUIDE.md": "v0.11 installer copies it as AGENTS.md",
    INSTALLER: "v0.11 updater runs install-app.py from the new tag",
    BUNDLE_PY: "v0.11 updater loads runtime-bundle.py from the new tag",
}
PYTHON_TEXT_MARKERS = ("package.json", "config.example.sh", "LICENSE", "docs/AGENT-GUIDE.md")


def rust_list(text, name):
    block = re.search(rf"pub const {name}:\s*&\[&str\]\s*=\s*&\[(.*?)\];", text, re.S)
    return re.findall(r'"([^"]+)"', block.group(1)) if block else []


def runtime_list(text):
    return rust_list(text, "RUNTIME")


def inventory_extras(text):
    """Fixed names in manifest.rs inventory(); generated runtime assets are excluded."""
    start = text.find("pub fn inventory")
    body = text[start:text.find("collect", start)] if start >= 0 else ""
    names = re.findall(r'"([^"]*)"', body)
    return [n for n in names if n and "{" not in n and n != "AGENTS.md"
            and not n.startswith("runtime/")]


def rust_files(manifest):
    """Source-tree paths a Rust updater stages, mirroring management/source.rs source_path."""
    files = {}
    for name in rust_list(manifest, "MOD"):
        files[f"mods/jira-peek/{name}"] = "manifest.rs MOD: staged into the bundle"
    for name in rust_list(manifest, "ICONS"):
        files[f"mods/jira-peek/icons/{name}.svg"] = "manifest.rs ICONS: staged into the bundle"
    for name in runtime_list(manifest):
        files[f"scripts/{name}"] = "manifest.rs RUNTIME: staged into runtime/"
    files["docs/AGENT-GUIDE.md"] = "inventory(): staged as AGENTS.md"
    for name in inventory_extras(manifest):
        files[name] = "manifest.rs inventory(): staged into the bundle"
    return files


def compiled_bundle_files(manifest):
    """mods/jira-peek names a Rust updater compiled in, as validate_current builds `expected`.

    That is inventory() without runtime/, docs/, AGENTS.md and LICENSE, from MOD, ICONS and
    the fixed extras of the same manifest.rs.
    """
    names = set(rust_list(manifest, "MOD"))
    names |= {f"icons/{name}.svg" for name in rust_list(manifest, "ICONS")}
    names |= {name for name in inventory_extras(manifest)
              if not name.startswith(("docs/", "runtime/")) and name not in ("LICENSE", "AGENTS.md")}
    return {f"mods/jira-peek/{name}" for name in names}


def source_bundle_files():
    """The tree's mods/jira-peek file set; the generated host files are allowed, as in validate_current."""
    root = ROOT / "mods/jira-peek"
    found = {path.relative_to(ROOT).as_posix() for path in root.rglob("*") if path.is_file()}
    return found - {"mods/jira-peek/gpui-kit.d.ts", "mods/jira-peek/jsconfig.json"}


def python_files(text):
    """Source-tree paths the v0.11 Python installer copies, read from its own constants."""
    wanted = {"RUNTIME", "MOD_FILES", "WORKSPACE_ICON_FILES", "ICON_FILES"}
    nodes = [n for n in ast.parse(text).body
             if isinstance(n, ast.Assign) and len(n.targets) == 1
             and isinstance(n.targets[0], ast.Name) and n.targets[0].id in wanted]
    namespace = {}
    exec(compile(ast.Module(body=nodes, type_ignores=[]), "install-app.py", "exec"), namespace)
    files = {}
    for name in namespace["MOD_FILES"]:
        files[f"mods/jira-peek/{name}"] = "v0.11 MOD_FILES: copied by the installer"
    for name in sorted(namespace["ICON_FILES"]):
        files[f"mods/jira-peek/{name}"] = "v0.11 ICON_FILES: copied by the installer"
    for name in namespace["RUNTIME"]:
        files[f"scripts/{name}"] = "v0.11 RUNTIME: copied into runtime/"
    return files


def git(*args):
    try:
        result = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True)
    except OSError:
        return None
    return result.stdout if result.returncode == 0 else None


def version_key(tag):
    return tuple(int(part) for part in tag[1:].split("."))


def rust_tags(as_tag=None):
    """Released Rust-era tags; `as_tag` is simulated as a tag pointing at HEAD."""
    out = git("for-each-ref", "refs/tags", "--format=%(refname:short)") or ""
    tags = {tag for tag in out.split() if re.fullmatch(r"v\d+\.\d+\.\d+", tag)}
    if as_tag:
        if not re.fullmatch(r"v\d+\.\d+\.\d+", as_tag):
            raise ValueError(f"not a release tag: {as_tag}")
        tags.add(as_tag)
    return sorted((tag for tag in tags if version_key(tag) >= max(FIRST_RUST_TAG, min_update_from())), key=version_key)


def tag_ref(tag, as_tag=None):
    return "HEAD" if tag == as_tag else tag


def tag_rust_files(tag, as_tag=None):
    text = git("show", f"{tag_ref(tag, as_tag)}:{MANIFEST}")
    if text is None or not runtime_list(text):
        return None
    files = rust_files(text)
    files.update({name: DIGEST_REASON for name in DIGEST_INPUTS})
    files.update(RUST_FIXED)
    return files


def tag_python_files(tag=PYTHON_TAG):
    text = git("show", f"{tag}:{INSTALLER}")
    if text is None:
        return None
    files = python_files(text)
    files.update({name: DIGEST_REASON for name in DIGEST_INPUTS})
    files.update(PYTHON_FIXED)
    return files


def build_snapshot(as_tag=None):
    groups = {}
    for tag in rust_tags(as_tag):
        files = tag_rust_files(tag, as_tag)
        if files:
            groups.setdefault(tuple(sorted(files.items())), []).append(tag)
    generations = [{"updater": "rust", "guaranteed": True, "tags": tags, "files": dict(items)}
                   for items, tags in groups.items()]
    python = tag_python_files()
    if python:
        generations.append({"updater": "python", "guaranteed": False, "tags": [PYTHON_TAG],
                            "files": python})
    return {"note": "Generated by: python3 tests/update_compat_test.py --regenerate",
            "generations": generations}


def load_snapshot():
    return json.loads(SNAPSHOT.read_text())


def frozen_files(snapshot, guaranteed=True):
    """Files of the guaranteed generations (tags >= MIN_UPDATE_FROM), or of the others."""
    return sorted({name for gen in snapshot["generations"]
                   if gen["guaranteed"] == guaranteed for name in gen["files"]})


def snapshot_problems(as_tag=None):
    """Messages for every released file set missing from, or differing from, the snapshot."""
    problems = []
    tags = rust_tags(as_tag)
    generations = load_snapshot()["generations"]
    rust = [gen for gen in generations if gen["updater"] == "rust"]
    frozen = {tag: gen["files"] for gen in rust for tag in gen["tags"]}
    known = [gen["files"] for gen in rust]
    fix = ("run python3 tests/update_compat_test.py --regenerate"
           + (f" --as-tag {as_tag}" if as_tag else "") + " and commit tests/fixtures/update_compat.json")
    for tag in tags:
        files = tag_rust_files(tag, as_tag)
        if files is None:
            continue
        if tag in frozen:
            if files != frozen[tag]:
                problems.append(f"{tag} file set differs from the snapshot; {fix}")
        elif files not in known:
            # A new release may reuse a frozen set; a new set must be frozen.
            problems.append(f"{tag} has a new file set; {fix}")
        text = git("show", f"{tag_ref(tag, as_tag)}:{INSTALL_RS}") or ""
        for name, marker in RUST_TEXT_MARKERS.items():
            if marker not in text:
                problems.append(f"{tag} install.rs no longer references {name}")
    python = next(gen for gen in generations if gen["updater"] == "python")
    if git("cat-file", "-e", f"{PYTHON_TAG}:{INSTALLER}") is None:
        return problems
    if tag_python_files() != python["files"]:
        problems.append(f"{PYTHON_TAG} differs from the snapshot")
    text = git("show", f"{PYTHON_TAG}:{INSTALLER}") or ""
    problems += [f"{PYTHON_TAG} installer no longer references {marker}"
                 for marker in PYTHON_TEXT_MARKERS if marker not in text]
    return problems


def inventory_problems(as_tag=None):
    """Messages for every supported updater whose compiled inventory differs from this tree's."""
    actual = source_bundle_files()
    failures = []
    for tag in rust_tags(as_tag):
        if tag in UPDATER_EXCEPTIONS:
            continue
        text = git("show", f"{tag_ref(tag, as_tag)}:{MANIFEST}")
        if text is None or not runtime_list(text):
            continue
        compiled = compiled_bundle_files(text)
        if compiled != actual:
            failures.append(f"{tag} compiled inventory differs: needs {sorted(compiled - actual) or '-'}, "
                            f"source has extra {sorted(actual - compiled) or '-'}")
    return failures


class UpdateCompatTests(unittest.TestCase):
    def read(self, relative):
        path = ROOT / relative
        if not path.is_file():
            self.fail(f"{relative} is missing; installed updaters need it to build or digest this tree")
        return path.read_text()

    def test_policy_constant_matches_fixture(self):
        """MIN_UPDATE_FROM parses and the guaranteed set starts exactly at it."""
        floor = min_update_from()
        guaranteed = [gen for gen in load_snapshot()["generations"] if gen["guaranteed"]]
        self.assertTrue(guaranteed, "no guaranteed generation in the snapshot")
        tags = sorted((version_key(tag) for gen in guaranteed for tag in gen["tags"]))
        self.assertEqual(floor, tags[0], "guaranteed tags must start at MIN_UPDATE_FROM")
        for gen in load_snapshot()["generations"]:
            if not gen["guaranteed"]:
                self.assertTrue(all(version_key(tag) < floor for tag in gen["tags"]),
                                "an informational generation is at or above MIN_UPDATE_FROM")

    def test_legacy_files_exist_informational(self):
        """Python-era files are kept but no longer guaranteed; a gap only warns."""
        missing = [name for name in frozen_files(load_snapshot(), guaranteed=False)
                   if not (ROOT / name).is_file()]
        if missing:
            warnings.warn("Python-era (not guaranteed) files missing: " + ", ".join(missing))

    def test_kept_legacy_files_exist(self):
        """Policy keeps these files even below MIN_UPDATE_FROM; deleting one needs a user decision."""
        kept = ("rust-backend/build.rs", "scripts/install-app.py",
                "scripts/runtime-bundle.py", "scripts/update-app.py")
        self.assertEqual([], [name for name in kept if not (ROOT / name).is_file()])

    def test_updater_exceptions_are_minimal_and_explained(self):
        """Only the decided tag is exempt; every exception is a real tag with a reason."""
        self.assertEqual({"v0.22.0"}, set(UPDATER_EXCEPTIONS))
        for tag, reason in UPDATER_EXCEPTIONS.items():
            self.assertGreaterEqual(version_key(tag), min_update_from())
            self.assertGreater(len(reason), 40)
        # An unknown tag is never exempt, even when it mismatches.
        self.assertNotIn("v0.22.1", UPDATER_EXCEPTIONS)
        self.assertEqual(["v0.99.0"], [tag for tag in ["v0.99.0"] if tag not in UPDATER_EXCEPTIONS])

    def test_frozen_files_exist(self):
        """Every file a guaranteed updater (>= MIN_UPDATE_FROM) reads must exist in this tree."""
        missing = sorted({name for gen in load_snapshot()["generations"] if gen["guaranteed"]
                          and not set(gen["tags"]) <= set(UPDATER_EXCEPTIONS)
                          for name in gen["files"] if not (ROOT / name).is_file()})
        self.assertEqual([], missing,
                         "installed updaters would fail on the new release: " + ", ".join(missing))

    def test_snapshot_covers_expected_files(self):
        """The snapshot itself must not be emptied or trimmed."""
        snapshot = load_snapshot()
        self.assertEqual({"rust", "python"}, {gen["updater"] for gen in snapshot["generations"]})
        names = set(frozen_files(snapshot))
        self.assertTrue(set(PYTHON_FIXED) <= set(frozen_files(snapshot, guaranteed=False)))
        required = {*DIGEST_INPUTS, *RUST_FIXED, "LICENSE", "docs/AGENT-GUIDE.md",
                    "docs/PANEL-INTEGRATION.md", "mods/jira-peek/main.js", "mods/jira-peek/model.js",
                    "mods/jira-peek/demo.js", "mods/jira-peek/fields.schema.json",
                    "scripts/update-app.py", "scripts/common.sh"}
        self.assertEqual([], sorted(required - names))
        self.assertTrue(any(n.startswith("mods/jira-peek/icons/") and n.endswith(".svg") for n in names))
        for gen in snapshot["generations"]:
            self.assertTrue(gen["tags"] and gen["files"])
            self.assertTrue(all(gen["files"].values()), "every frozen file needs a reason")

    def test_current_runtime_list_keeps_legacy_scripts(self):
        """The current RUNTIME list may grow but must keep every legacy script."""
        current = runtime_list(self.read(MANIFEST))
        legacy = [n.removeprefix("scripts/") for n in frozen_files(load_snapshot())
                  if n.startswith("scripts/")]
        missing = [name for name in legacy if name not in current]
        self.assertEqual([], missing, "current RUNTIME dropped legacy scripts: " + ", ".join(missing))
        absent = [name for name in current if not (ROOT / "scripts" / name).is_file()]
        self.assertEqual([], absent, "current RUNTIME names a missing script: " + ", ".join(absent))
        install = self.read(INSTALL_RS)
        self.assertIn("manifest::inventory", install, "install.rs no longer stages manifest inventory")
        self.assertIn("source_path(root, name)", install, "install.rs no longer copies via source_path")

    def test_source_digest_inputs_stay_required(self):
        """Both source_digest implementations must still require the digest inputs."""
        bundle_rs = self.read(BUNDLE_RS)
        bundle_py = self.read(BUNDLE_PY)
        for name in DIGEST_INPUTS:
            relative = name.removeprefix("rust-backend/")
            self.assertIn(f'"{relative}"', bundle_rs, f"bundle.rs no longer reads {relative}")
            self.assertIn(f'"{relative}"', bundle_py, f"runtime-bundle.py no longer reads {relative}")

    def test_snapshot_matches_tags_when_available(self):
        """With tags present, every released file set must be in the snapshot."""
        if not rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        self.assertEqual([], snapshot_problems())

    def test_current_bundle_inventory_equals_each_updater_inventory(self):
        """A released Rust updater only installs a source whose bundle files equal its own list."""
        if not rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        self.assertEqual([], inventory_problems(), "these installed updaters would fail with "
                         "unsupported_source_inventory on this tree; see tests/update_compat_test.py")

    def test_preflight_simulated_tag_passes_for_unchanged_file_set(self):
        """A hypothetical next tag at HEAD is covered by the current snapshot and inventories."""
        if not rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        self.assertEqual([], snapshot_problems("v0.99.0"))
        self.assertEqual([], inventory_problems("v0.99.0"))

    def test_simulated_tag_with_new_file_set_needs_regenerate(self):
        """A stale snapshot is reported for the simulated tag, with the exact fix command."""
        if not rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        real = tag_rust_files

        def changed(tag, as_tag=None):
            files = real(tag, as_tag)
            if files is not None and tag == as_tag:
                files = {**files, "scripts/fictional-new.sh": "fictional"}
            return files

        with mock.patch.object(sys.modules[__name__], "tag_rust_files", changed):
            problems = snapshot_problems("v0.99.0")
        self.assertEqual(1, len(problems), problems)
        self.assertIn("v0.99.0 has a new file set", problems[0])
        self.assertIn("--regenerate --as-tag v0.99.0", problems[0])

    def test_simulated_tag_inventory_mismatch_is_reported(self):
        """A tree whose bundle files differ from a supported updater's list fails."""
        if not rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        extra = source_bundle_files() | {"mods/jira-peek/fictional-new.js"}
        with mock.patch.object(sys.modules[__name__], "source_bundle_files", lambda: extra):
            problems = inventory_problems("v0.99.0")
        self.assertTrue(problems)
        self.assertTrue(all("fictional-new.js" in problem for problem in problems))
        self.assertTrue(any(problem.startswith("v0.99.0 ") for problem in problems))

    def test_build_snapshot_with_simulated_tag_reads_head(self):
        """Regenerating with a simulated tag adds it to the generation HEAD matches."""
        if not rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        tags = [tag for gen in build_snapshot("v0.99.0")["generations"] for tag in gen["tags"]]
        self.assertIn("v0.99.0", tags)
        head = tag_rust_files("v0.99.0", "v0.99.0")
        owner = [gen for gen in build_snapshot("v0.99.0")["generations"] if "v0.99.0" in gen["tags"]]
        self.assertEqual([head], [gen["files"] for gen in owner])


if __name__ == "__main__":
    if "--regenerate" in sys.argv:
        as_tag = sys.argv[sys.argv.index("--as-tag") + 1] if "--as-tag" in sys.argv[:-1] else None
        if not rust_tags():
            raise SystemExit("jira-peek: no release tags available; fetch tags first")
        SNAPSHOT.write_text(json.dumps(build_snapshot(as_tag), indent=2) + "\n")
        print(f"wrote {SNAPSHOT.relative_to(ROOT)}")
    else:
        unittest.main()
