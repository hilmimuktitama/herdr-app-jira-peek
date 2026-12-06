#!/usr/bin/env python3
"""Run the local verification loop. Fast by default; --full before handoff.

Cheap checks run first so a broken table or release file fails in well under a
second. --release runs the whole local release-candidate set from RELEASING.md.
No tier replaces CI or the isolated native fixture.
"""
import argparse
import json
import os
import re
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
PYTHON = sys.executable
FAST_SKIPS = ("runtime assets, Python compatibility suites, cargo, "
              "transport/TLS, parity, lifecycle acceptance, native acceptance")
FULL_SKIPS = ("cargo fmt/clippy/test, transport/TLS, parity, lifecycle acceptance, "
              "native acceptance")
SHELLCHECK_VERSION = "0.11.0"
RELEASE_NOT_COVERED = (
    "native fixture checks (isolated Herdr app walkthrough, Pin/Unpin, clipboard, link previews)",
    "CI targets on all four platforms (Linux/macOS, arm64/x86_64) for the exact commit",
    "release assets verification: scripts/verify-release-assets.py on the 12 published assets",
    "publication steps: push, tag, release preflight, draft pre-release, publish, catalog",
    "release notes editing: write the headline and resolve every TODO (release.py --notes)",
    "private data scan of the tree and history, visual screenshot review, documentation link review",
    "fresh app home install: manage install --source-root ABS --app-home PATH --check",
    "the retained Python compatibility installer on a fresh app home",
    "bundle hash comparison of an installed runtime against the packaged assets",
    "managed update paths from the previous release and historical 0.3.0 outside the lifecycle suite",
    "settings preservation and backup restore on a real app home",
)


def node_files():
    patterns = ("tests/*.test.js", "tests/reliability/*.test.js",
                "rust-backend/tests/setup_controller.test.js")
    return sorted(path.relative_to(ROOT).as_posix() for pattern in patterns for path in ROOT.glob(pattern))


def base_revision():
    result = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--verify", "--quiet", "origin/main"],
                            capture_output=True)
    return "origin/main" if result.returncode == 0 else "HEAD"


def stages(full, fixtures=None):
    node = shutil.which("node")
    if not node:
        raise SystemExit("jira-peek: node is required for the verification loop")
    cargo = shutil.which("cargo")
    plan = [
        ("Reliability checklist", [PYTHON, "scripts/verify-plan.py", "--check"]),
        ("Reliability plan", [PYTHON, "scripts/verify-plan.py", "--diff", base_revision()]),
        ("Verifier tests", [PYTHON, "-B", "-m", "unittest", "-q", "tests.verification_test",
                                  "tests.update_compat_test"]),
        ("Release metadata", [PYTHON, "scripts/release.py", "--check"]),
        ("Documentation lint", [PYTHON, "scripts/doc-lint.py"]),
        ("Whitespace", ["git", "diff", "--check", "HEAD"]),
    ]
    if full:
        plan.append(("Runtime assets", [PYTHON, "scripts/package-runtime.py"]))
    plan.append(("Node suite", [node, "--test", *node_files()]))
    if full and fixtures:
        plan.append(("Fixture runtime", [cargo, "build", "--locked", "--release", "--features",
                                        "fixture-http", "--manifest-path",
                                        "rust-backend/Cargo.toml"]))
    if full:
        plan.append(("Python compatibility suites",
                     [PYTHON, "-B", "-m", "unittest", "discover", "-s", "tests", "-p", "*_test.py"]))
    return plan


def package_version():
    return json.loads((ROOT / "package.json").read_text())["version"]


def shell_files():
    files = ["config.example.sh"]
    files += sorted(path.relative_to(ROOT).as_posix() for path in (ROOT / "scripts").glob("*.sh"))
    if (ROOT / ".githooks/pre-push").is_file():
        files.append(".githooks/pre-push")
    return files


def with_env(values, command):
    return ["env", *(f"{key}={value}" for key, value in values.items()), *command]


def release_stages(scratch):
    """The local release-candidate plan: RELEASING.md steps 2 and 3 as one fail-closed list.

    Every --full stage is kept, in order. Extra stages wrap them. Outputs go under
    ``scratch``. Build products use the gitignored repository directories RELEASING
    prescribes (target/release, target/production, .release-runtime); the suites need them.
    """
    history = scratch / "history"
    assets = scratch / "assets"
    manifest = "rust-backend/Cargo.toml"
    release_dir = str(ROOT / "rust-backend/target/release/jira-peek-bridge")
    production = str(ROOT / "rust-backend/target/production/release/jira-peek-bridge")
    # Lint and unit tests use their own target directory so a default-feature
    # test build can never replace the fixture executable that parity runs.
    lint_target = {"CARGO_TARGET_DIR": str(scratch / "lint-target")}
    files = shell_files()
    # The Python suites read the default gitignored .release-runtime, as --full does.
    full = [(name, [*command, "-v"] if name == "Python compatibility suites" else command)
            for name, command in stages(True, history)]
    head = [
        ("Rust format", ["cargo", "fmt", "--manifest-path", manifest, "--check"]),
        ("Rust clippy", with_env(lint_target, ["cargo", "clippy", "--locked", "--release", "--all-targets",
                                               "--manifest-path", manifest, "--", "-D", "warnings"])),
        ("Rust unit tests", with_env(lint_target, ["cargo", "test", "--locked", "--release",
                                                   "--manifest-path", manifest])),
        ("Shell syntax", ["sh", "-c", 'for file in "$@"; do sh -n "$file" || exit; done', "sh", *files]),
        ("ShellCheck", ["shellcheck", "-s", "sh", "-e", "SC1090", *files]),
        ("Lifecycle fixtures", [PYTHON, "-B", "scripts/prepare-lifecycle-fixtures.py", "--output", str(history)]),
    ]
    tail = [
        ("Runtime assets (temp output)", [PYTHON, "scripts/package-runtime.py", "--output", str(assets)]),
        ("Release tag metadata", [PYTHON, "scripts/release.py", "--check", "--tag", "v" + package_version()]),
        ("Transport and setup protocol", with_env({"JIRA_PEEK_PRODUCTION_BINARY": production}, [
            "sh", "-c", " && ".join(f"{shlex.quote(PYTHON)} {test}" for test in (
                "rust-backend/tests/transport_test.py -v", "-B rust-backend/tests/setup_transport_test.py -v",
                "-B rust-backend/tests/setup_test.py -v", "rust-backend/tests/clear_cache_test.py -v"))])),
        ("Parity", [PYTHON, "scripts/ci_parity.py", "--count", "2"]),
        ("Lifecycle acceptance", with_env({
            "JIRA_PEEK_MANAGEMENT_BINARY": production,
            "JIRA_PEEK_SOURCE_FIXTURE": str(ROOT),
            "JIRA_PEEK_FIXTURE_BINARY": release_dir,
            "JIRA_PEEK_LEGACY_SOURCE_FIXTURE": str(history / "v0.9.1"),
            "PYTHONDONTWRITEBYTECODE": "1",
        }, [PYTHON, "rust-backend/tests/lifecycle_acceptance_test.py", "-v"])),
        ("Mutation check", [PYTHON, "scripts/mutation-check.py"]),
    ]
    return head + full + tail


# Skips --release accepts, as (test-name fragment, reason). Any other skip fails.
# Parity skips are the static EXCLUDED table in rust-backend/tests/parity_test.py;
# they are compared by count, because ci_parity.py runs its shards without -v.
RELEASE_ALLOWED_SKIPS = {}
SKIP_CHECKED = ("Verifier tests", "Python compatibility suites", "Transport and setup protocol",
                "Parity", "Lifecycle acceptance", "Node suite")
SKIP_LINE = re.compile(r"^(?P<test>\S+ \(\S+\)|\S+) \.\.\. skipped '(?P<reason>.*)'$", re.M)
SKIP_SUMMARY = re.compile(r"\bskipped=(\d+)")
NODE_SKIPPED = re.compile(r"^(?:\u2139|#) (skipped|todo) (\d+)$", re.M)


def parity_excluded_count():
    text = (ROOT / "rust-backend/tests/parity_test.py").read_text()
    block = text.split("EXCLUDED={", 1)[1].split("\n}", 1)[0]
    return len(re.findall(r'^\s*"test_\w+":', block, re.M))


def skip_violations(name, output, allowed=None, excluded=None):
    """Return reasons why the skips in one stage's output are not acceptable."""
    allowed = RELEASE_ALLOWED_SKIPS.get(name, ()) if allowed is None else allowed
    if name == "Node suite":
        counts = NODE_SKIPPED.findall(output)
        if sorted(kind for kind, _ in counts) != ["skipped", "todo"]:
            return ["Node summary has no single skipped/todo count; cannot prove nothing was skipped"]
        return [f"{count} {kind} Node test(s)" for kind, count in counts if int(count)]
    total = sum(int(count) for count in SKIP_SUMMARY.findall(output))
    if name == "Parity":
        excluded = parity_excluded_count() if excluded is None else excluded
        if total != excluded:
            return [f"parity skipped {total} tests but the static EXCLUDED table lists {excluded}"]
        return []
    problems = []
    named = SKIP_LINE.findall(output)
    for test, reason in named:
        if not any(fragment in test for fragment, _ in allowed):
            problems.append(f"unexpected skip {test}: {reason}")
    if total > len(named):
        problems.append(f"{total - len(named)} skip(s) not identified by test ID (run with -v)")
    return problems


def release_tool_errors():
    errors = []
    for tool in ("cargo", "rustc", "node", "git", "sh", "jq", "shellcheck"):
        if not shutil.which(tool):
            errors.append(f"{tool} is required for --release but is not on PATH"
                          + (f" (install ShellCheck {SHELLCHECK_VERSION}, the CI version)" if tool == "shellcheck" else ""))
    if shutil.which("git"):
        tags = subprocess.run(["git", "-C", str(ROOT), "for-each-ref", "--count=1", "refs/tags"],
                              capture_output=True, text=True).stdout.strip()
        if not tags:
            errors.append("--release needs release tags in this checkout (the tag cross-check in "
                          "tests/update_compat_test.py skips without them); fetch them with "
                          "`git fetch origin --tags`")
    if shutil.which("shellcheck"):
        out = subprocess.run(["shellcheck", "--version"], capture_output=True, text=True).stdout
        found = next((line.split(": ", 1)[1] for line in out.splitlines() if line.startswith("version: ")), "unknown")
        if found != SHELLCHECK_VERSION:
            errors.append(f"--release needs ShellCheck {SHELLCHECK_VERSION} (the CI version), found {found}")
    return errors


def environment(fixtures=None, scrub=False):
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    if scrub:
        # Release checks must not inherit a developer's fixture or binary overrides.
        env = {key: value for key, value in env.items() if not key.startswith("JIRA_PEEK_")}
        env["PYTHONDONTWRITEBYTECODE"] = "1"
    if fixtures:
        env.update({
            "JIRA_PEEK_MANAGEMENT_FIXTURE_BINARY": str(ROOT / "rust-backend/target/release/jira-peek-bridge"),
            "JIRA_PEEK_LEGACY_SOURCE": str(fixtures / "v0.9.1"),
            "JIRA_PEEK_HISTORICAL_SOURCES": str(fixtures),
        })
    return env


def notes(full, fixtures=None):
    if not full or fixtures:
        return
    if not os.environ.get("JIRA_PEEK_MANAGEMENT_FIXTURE_BINARY"):
        print("note: fixture-backed management tests skip; set "
              "JIRA_PEEK_MANAGEMENT_FIXTURE_BINARY to a fixture-http build to run them")
    if not os.environ.get("JIRA_PEEK_LEGACY_SOURCE") or not os.environ.get("JIRA_PEEK_HISTORICAL_SOURCES"):
        print("note: historical lifecycle tests skip; set JIRA_PEEK_LEGACY_SOURCE and "
              "JIRA_PEEK_HISTORICAL_SOURCES from scripts/prepare-lifecycle-fixtures.py to run them")


def run_plan(parser, plan, keep_going, fixtures=None, scrub=False, skip_check=()):
    failed, timings, started = [], [], time.monotonic()
    for name, command in plan:
        print(f"\n== {name} ==", flush=True)
        print("   " + shlex.join(command), flush=True)
        step = time.monotonic()
        env = environment(fixtures, scrub)
        code, problems = 0, []
        if name in skip_check:
            process = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE,
                                       stderr=subprocess.STDOUT, text=True, errors="replace")
            lines = []
            for line in process.stdout:
                print(line, end="", flush=True)
                lines.append(line)
            code = process.wait()
            if not code:
                problems = skip_violations(name, "".join(lines))
                for problem in problems:
                    print(f"SKIP POLICY: {problem}", flush=True)
        else:
            code = subprocess.run(command, cwd=ROOT, env=env).returncode
        code = code or (1 if problems else 0)
        elapsed = time.monotonic() - step
        timings.append((name, code, elapsed))
        if code:
            print(f"FAILED {name} ({elapsed:.1f}s)", flush=True)
            print("rerun: " + shlex.join(command), flush=True)
            failed.append(name)
            if not keep_going:
                break
        else:
            print(f"ok {name} ({elapsed:.1f}s)", flush=True)
    return failed, timings, time.monotonic() - started


def release(parser, args):
    if args.list:
        for name, command in release_stages(Path("<temp>")):
            print(f"{name}: {shlex.join(command)}")
        return
    if not (ROOT / "docs/RELIABILITY.md").is_file():
        parser.exit(1, "jira-peek: run from the source checkout\n")
    errors = release_tool_errors()
    if errors:
        parser.exit(1, "".join(f"jira-peek: {error}\n" for error in errors))
    scratch = Path(tempfile.mkdtemp(prefix="jira-peek-release-")).resolve()
    if scratch == ROOT or ROOT in scratch.parents:
        parser.exit(1, "jira-peek: the temporary directory must be outside the repository\n")
    plan = release_stages(scratch)
    print(f"temporary outputs: {scratch}", flush=True)
    failed, timings, total = run_plan(parser, plan, args.keep_going, scratch / "history",
                                      scrub=True, skip_check=SKIP_CHECKED)
    print("\nStage summary:")
    ran = {name for name, _, _ in timings}
    for name, code, elapsed in timings:
        print(f"  {'FAILED' if code else 'ok    '} {name} ({elapsed:.1f}s)")
    for name, _ in plan:
        if name not in ran:
            print(f"  NOT RUN {name}")
    print("\nNot covered:")
    for item in RELEASE_NOT_COVERED:
        print(f"  - {item}")
    if failed or len(ran) != len(plan):
        print(f"\nkept temporary outputs: {scratch}")
        parser.exit(1, f"\nRELEASE CANDIDATE CHECKS FAILED: {len(failed)} stage(s) in {total:.1f}s: {', '.join(failed)}\n")
    shutil.rmtree(scratch, ignore_errors=True)
    print(f"\nPASS release candidate set in {total:.1f}s ({len(plan)} stages). "
          "This is not a substitute for native checks or CI.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    tier = parser.add_mutually_exclusive_group()
    tier.add_argument("--fast", action="store_true", help="Cheap local loop while iterating (default)")
    tier.add_argument("--full", action="store_true", help="Complete local loop before handoff")
    tier.add_argument("--release", action="store_true",
                      help="Whole local release-candidate set from RELEASING.md; stops at the first failure")
    parser.add_argument("--keep-going", action="store_true", help="Run later stages after a failure")
    parser.add_argument("--list", action="store_true", help="Print the stages without running them")
    parser.add_argument("--fixtures", type=Path, metavar="DIRECTORY",
                        help="Use prepare-lifecycle-fixtures.py output with --full to run fixture-backed tests")
    args = parser.parse_args()
    if args.release:
        if args.fixtures:
            parser.error("--release prepares its own fixtures; do not pass --fixtures")
        return release(parser, args)
    full = bool(args.full)
    fixtures = args.fixtures.resolve() if args.fixtures else None
    if fixtures and not full:
        parser.error("--fixtures requires --full")
    if fixtures and not ((fixtures / "complete.json").is_file() and (fixtures / "v0.9.1").is_dir()):
        parser.exit(1, "jira-peek: --fixtures needs a complete prepare-lifecycle-fixtures.py directory\n")
    plan = stages(full, fixtures)
    if args.list:
        for name, command in plan:
            print(f"{name}: {shlex.join(command)}")
        return
    if not (ROOT / "docs/RELIABILITY.md").is_file():
        parser.exit(1, "jira-peek: run from the source checkout\n")
    if full and not shutil.which("cargo"):
        parser.exit(1, "jira-peek: cargo is required for --full to build runtime assets\n")
    notes(full, fixtures)
    failed, _, total = run_plan(parser, plan, args.keep_going, fixtures)
    if failed:
        parser.exit(1, f"\nFAILED {len(failed)} stage(s) in {total:.1f}s: {', '.join(failed)}\n")
    print(f"\nPASS {'full local' if full else 'fast'} loop in {total:.1f}s ({len(plan)} stages)")
    print("Not covered: " + (FULL_SKIPS if full else FAST_SKIPS) + ".")


if __name__ == "__main__":
    main()
