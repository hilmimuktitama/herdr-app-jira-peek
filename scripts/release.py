#!/usr/bin/env python3
"""Check release metadata, run a publication preflight, draft release notes, or prepare a version locally."""
import argparse
from datetime import date
import json
import os
from pathlib import Path
import importlib.util
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
MANIFESTS = ("package.json", "mods/jira-peek/mod.json")
CARGO_TOML = "rust-backend/Cargo.toml"
CARGO_LOCK = "rust-backend/Cargo.lock"
CRATE = "jira-peek-bridge"
NOTES_TEMPLATE = "scripts/release-notes-template.md"
# Exact herdr-app minimum (the desktop UI/mod host). Not herdr-core's `hc`.
HERDR_APP_MINIMUM = "0.1.10"
# Oldest installed version whose updater is guaranteed to reach a new release.
# Raising it is a breaking change: say so in the release notes.
MIN_UPDATE_FROM = "0.13.6"
DEFAULT_REPOSITORY = "hilmimuktitama/herdr-app-jira-peek"  # public; used without a GitHub origin remote
TOML_VERSION = re.compile(r'^(\[package\].*?^version = ")([^"]*)(")', re.M | re.S)
LOCK_VERSION = re.compile(r'(^name = "' + re.escape(CRATE) + r'"\nversion = ")([^"]*)(")', re.M)


def cargo_versions(root):
    """Return the crate version from Cargo.toml and from the Cargo.lock package entry."""
    toml = TOML_VERSION.search((root / CARGO_TOML).read_text())
    lock = LOCK_VERSION.search((root / CARGO_LOCK).read_text())
    if not toml or not lock:
        raise ValueError("Could not read the " + CRATE + " version from Cargo.toml and Cargo.lock")
    return toml.group(2), lock.group(2)


def check(root, tag=None):
    versions = [json.loads((root / name).read_text()).get("version") for name in MANIFESTS]
    version = versions[0]
    if not isinstance(version, str) or not VERSION.fullmatch(version) or versions != [version, version]:
        raise ValueError("Package and mod must have the same numbered version")
    headings = re.findall(r"^## (\d+\.\d+\.\d+)(?:\s|$)", (root / "CHANGELOG.md").read_text(), re.M)
    if not headings or headings[0] != version or headings.count(version) != 1:
        raise ValueError("The newest changelog release must match the package version exactly once")
    if cargo_versions(root) != (version, version):
        raise ValueError("Cargo.toml and Cargo.lock must carry the release version (--build-info reports it)")
    if tag is not None and tag != "v" + version:
        raise ValueError("Release tag must match v" + version)
    return version


def prepare(root, version):
    current = check(root)
    if not VERSION.fullmatch(version) or tuple(map(int, version.split("."))) <= tuple(map(int, current.split("."))):
        raise ValueError("Choose a numbered version newer than the current version")
    # A local tag must never be repurposed. The publication checklist also
    # checks remote tags; preparation itself does not access the network.
    result = subprocess.run(["git", "show-ref", "--verify", "--quiet", "refs/tags/v" + version],
                            cwd=root, capture_output=True)
    if result.returncode != 1:
        raise ValueError("The target tag already exists, or Git could not verify it")
    changelog = root / "CHANGELOG.md"
    original = changelog.read_text()
    if re.search(r"^## (?:Historical )?" + re.escape(version) + r"(?:\s|$)", original, re.M):
        raise ValueError("That version already appears in the changelog; choose an unused version")
    pending = re.search(r"^## Unreleased\n(.*?)(?=^## |\Z)", original, re.M | re.S)
    if not pending or not pending.group(1).strip():
        raise ValueError("Add user-facing notes under '## Unreleased' before preparing a release")
    label = " experimental" if version.startswith("0.") else ""
    heading = "## Unreleased\n\n## " + version + label + " — " + date.today().isoformat() + "\n"
    updated = original[:pending.start()] + heading + original[pending.start() + len("## Unreleased\n"):]
    payloads = {}
    for name in MANIFESTS:
        path = root / name
        data = json.loads(path.read_text())
        data["version"] = version
        payloads[path] = json.dumps(data, indent=2) + "\n"
    for name, pattern in ((CARGO_TOML, TOML_VERSION), (CARGO_LOCK, LOCK_VERSION)):
        payloads[root / name] = pattern.sub(lambda m: m.group(1) + version + m.group(3),
                                            (root / name).read_text(), count=1)
    payloads[changelog] = updated
    for path, content in payloads.items():
        path.write_text(content)
    check(root, "v" + version)


def changelog_section(root, version):
    if not VERSION.fullmatch(version):
        raise ValueError("Release notes need a numbered version such as 0.5.5")
    text = (root / "CHANGELOG.md").read_text()
    heading = re.search(r"^## " + re.escape(version) + r"(?:[ \t][^\n]*)?$", text, re.M)
    if not heading:
        raise ValueError("CHANGELOG.md has no section for " + version)
    rest = text[heading.end():]
    following = re.search(r"^## ", rest, re.M)
    body = (rest[:following.start()] if following else rest).strip()
    if not body:
        raise ValueError("CHANGELOG.md has no notes for " + version)
    released = re.search(r"\d{4}-\d{2}-\d{2}", heading.group(0))
    return body, released.group(0) if released else "DATE"


def draft_notes(root, version, repository=None):
    """Render draft release notes from the changelog section and the shared template."""
    body, released = changelog_section(root, version)
    values = {"VERSION": version, "TAG": "v" + version, "DATE": released, "CHANGELOG": body,
              "HERDR_APP_MINIMUM": HERDR_APP_MINIMUM,
              "MIN_UPDATE_FROM": MIN_UPDATE_FROM, "REPOSITORY": repository or DEFAULT_REPOSITORY}
    text = (root / NOTES_TEMPLATE).read_text()
    for key, value in values.items():
        text = text.replace("{{" + key + "}}", value)
    return text


def write_notes(root, version, output):
    output = Path(output).resolve()
    if output == root or root in output.parents:
        raise ValueError("Write draft notes outside the repository tree so they are never committed by accident")
    if output.exists():
        raise ValueError("Refusing to overwrite " + str(output) + "; it may hold edited notes")
    text = draft_notes(root, version, remote_repository(root))
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(text)
    return output


def git(root, *args):
    result = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True)
    if result.returncode:
        raise ValueError("Git could not verify the release state: " + (result.stderr.strip() or "unknown error"))
    return result.stdout


def preflight(root, tag):
    version = check(root, tag)
    if git(root, "status", "--porcelain").strip():
        raise ValueError("Worktree must be clean before creating the release tag")
    local = subprocess.run(["git", "show-ref", "--verify", "--quiet", "refs/tags/" + tag],
                           cwd=root, capture_output=True)
    if local.returncode == 0:
        raise ValueError("The target tag already exists locally")
    if local.returncode != 1:
        raise ValueError("Git could not verify the local tag state")
    if git(root, "ls-remote", "--tags", "origin", "refs/tags/" + tag).strip():
        raise ValueError("The target tag already exists on origin")
    return version


_COMPAT = {}


def update_compat(root):
    """Load tests/update_compat_test.py, the single source of the updater snapshot logic."""
    path = root / "tests/update_compat_test.py"
    if path not in _COMPAT:
        spec = importlib.util.spec_from_file_location("update_compat_test", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _COMPAT[path] = module
    return _COMPAT[path]


def updater_preflight(root, tag):
    """Offline: check the updater snapshot and inventories as if `tag` already pointed at HEAD."""
    compat = update_compat(root)
    problems = compat.snapshot_problems(tag) + compat.inventory_problems(tag)
    if problems:
        raise ValueError(f"Updater compatibility would fail once {tag} exists (the pre-push hook "
                         "would refuse the tag push). Fix before tagging; for a stale snapshot run "
                         f"python3 tests/update_compat_test.py --regenerate --as-tag {tag} and commit it:\n  "
                         + "\n  ".join(problems))


def remote_repository(root):
    try:
        url = git(root, "remote", "get-url", "origin").strip()
    except ValueError:
        return None
    match = re.search(r"github\.com[:/]+([^/]+/[^/]+?)(?:\.git)?$", url)
    return match.group(1) if match else None


def print_preflight(tag, version, root):
    print(f"Preflight OK for {tag} ({version}). Push and publish remain manual.")
    print("Next:")
    print(f"  git tag {tag}")
    print(f"  git push origin HEAD:main {tag}")
    repository = remote_repository(root)
    target = " -R " + repository if repository else ""
    names = [f"jira-peek-bridge-{platform}{suffix}"
             for platform in ("linux-aarch64", "linux-x86_64", "macos-aarch64", "macos-x86_64")
             for suffix in ("", "-NOTICES.txt", ".json")]
    print(f"  gh release create {tag} --verify-tag --draft{target} \\")
    for index, name in enumerate(names):
        print("    " + name + (" \\" if index < len(names) - 1 else ""))
    print("Verify the tagged CI run, all 12 assets, and the source archive before publishing the draft.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--check", action="store_true", help="Check versions and release notes (the default)")
    actions.add_argument("--preflight", action="store_true", help="Check the clean tree, unused tag and updater snapshot (tag simulated at HEAD), then print the manual commands")
    actions.add_argument("--version", help="Bump both manifests and the bridge crate version, then promote Unreleased notes")
    actions.add_argument("--notes", nargs="?", const="", metavar="VERSION",
                         help="Write draft GitHub release notes for VERSION (default: current version); never publishes")
    parser.add_argument("--output", type=Path, help="With --notes: draft path outside the repo (default: system temp folder)")
    parser.add_argument("--tag", help="Also require this exact tag to match the version")
    args = parser.parse_args()
    try:
        if args.version:
            if args.tag:
                raise ValueError("--tag is only supported when checking a release")
            prepare(ROOT, args.version)
            print("Prepared " + args.version + " locally. Review the diff and follow RELEASING.md.")
        elif args.notes is not None:
            if args.tag:
                raise ValueError("--tag is not supported with --notes")
            version = args.notes or check(ROOT)
            output = args.output or Path(tempfile.gettempdir()) / ("jira-peek-release-notes-" + version + ".md")
            print("Wrote draft notes: " + str(write_notes(ROOT, version, output)))
            print("Edit them before publishing; nothing was published.")
        elif args.output:
            raise ValueError("--output is only supported with --notes")
        elif args.preflight:
            if not args.tag:
                raise ValueError("--preflight requires --tag")
            version = preflight(ROOT, args.tag)
            updater_preflight(ROOT, args.tag)
            print_preflight(args.tag, version, ROOT)
        else:
            tag = args.tag or (os.environ.get("GITHUB_REF_NAME") if os.environ.get("GITHUB_REF_TYPE") == "tag" else None)
            print("Release metadata OK: " + check(ROOT, tag))
    except (ValueError, OSError) as error:
        parser.exit(1, f"jira-peek: {error}\n")


if __name__ == "__main__":
    main()
