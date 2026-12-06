#!/usr/bin/env python3
"""Update a fresh install of an older release to a candidate with that release's own updater.

An installed updater builds the NEW source with ITS OWN compiled rules (for example the
exact mods/jira-peek file set), and a published binary cannot change. This script installs
release --from into a temporary app home, then runs that installed binary's
`manage install --source-root CANDIDATE --update --check` and asserts the installed version
is the candidate's. Run it for the previous release (RELEASING.md step 3):

    python3 scripts/package-runtime.py
    python3 scripts/check-old-updater.py --from v0.21.0

The candidate root needs its own .release-runtime (package-runtime.py). The old release's
runtime assets and source are downloaded from the public repository only when not given:
--asset-dir holds jira-peek-bridge-<host>{,.json,-NOTICES.txt}; --source-dir holds the
old tag's source; a tag that exists in the candidate's git repository is read locally.
With both options and a local tag the run is offline. It needs `herdr-app` on PATH
(the native check). It never touches the real app home.
"""
import argparse
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = "hilmimuktitama/herdr-app-jira-peek"
spec = importlib.util.spec_from_file_location("runtime_bundle", ROOT / "scripts/runtime-bundle.py")
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)


def fail(message):
    raise SystemExit("check-old-updater: " + message)


def version_of(root):
    return json.loads((root / "package.json").read_text())["version"]


def runtime_assets(directory, tag, repository):
    """Yield (name, bytes) of the three host assets of the old release, given or downloaded."""
    deadline = time.monotonic() + 300
    for name in bundle.asset_names():
        if directory is not None:
            source = Path(directory) / name
            if not source.is_file():
                fail(f"{source} is missing")
            yield name, source.read_bytes()
            continue
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / name
            url = f"https://github.com/{repository}/releases/download/{tag}/{name}"
            try:
                bundle.download(url, path, 256 * 1024 * 1024, deadline)
            except ValueError as error:
                fail(f"could not download {url}: {error}")
            yield name, path.read_bytes()


def extract(data, destination, strip):
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        for member in tar.getmembers():
            parts = Path(member.name).parts[strip:]
            if (member.issym() or member.islnk() or member.isdev() or not parts
                    or ".." in parts or Path(member.name).is_absolute()):
                continue
            member.name = "/".join(parts)
            tar.extract(member, destination, **({"filter": "data"} if sys.version_info >= (3, 12) else {}))


def old_source(directory, tag, candidate, repository, destination):
    if directory is not None:
        shutil.copytree(directory, destination, symlinks=True, ignore=shutil.ignore_patterns(".release-runtime", "target"))
        return "directory"
    local = subprocess.run(["git", "-C", str(candidate), "archive", "--format=tar", f"{tag}^{{commit}}"],
                           capture_output=True)
    if local.returncode == 0:
        destination.mkdir()
        extract(local.stdout, destination, 0)
        return "local tag"
    url = f"https://codeload.github.com/{repository}/tar.gz/refs/tags/{tag}"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "jira-peek-check"}),
                                    timeout=120) as response:
            data = response.read(256 * 1024 * 1024)
    except OSError as error:
        fail(f"could not download {url}: {error}")
    destination.mkdir()
    extract(data, destination, 1)
    return "download"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--from", dest="old", required=True, metavar="vX.Y.Z", help="Previous release tag to install first")
    parser.add_argument("--candidate", type=Path, default=ROOT, help="Candidate source root (default: this repository)")
    parser.add_argument("--asset-dir", type=Path, help="Directory with the old release's host runtime assets (no download)")
    parser.add_argument("--source-dir", type=Path, help="The old tag's source tree (no download)")
    parser.add_argument("--repository", default=REPOSITORY, help="OWNER/REPO for downloads")
    args = parser.parse_args()
    if not re.fullmatch(r"v\d+\.\d+\.\d+", args.old):
        fail("--from must look like v0.21.0")
    candidate = args.candidate.resolve()
    new_version = version_of(candidate)
    if args.old == "v" + new_version:
        fail(f"--from {args.old} equals the candidate version; pick an earlier release")
    host = "-".join(bundle.target())
    binary_name = bundle.asset_names()[0]
    if not (candidate / ".release-runtime" / binary_name).is_file():
        fail("candidate has no .release-runtime for this host; run scripts/package-runtime.py first")
    if shutil.which("herdr-app") is None:
        fail("herdr-app must be on PATH for the native check")
    with tempfile.TemporaryDirectory(prefix="jira-peek-old-updater-") as scratch:
        work = Path(scratch).resolve()  # macOS /var -> /private/var; the installer rejects symlinked parents
        source = work / "old-source"
        origin = old_source(args.source_dir, args.old, candidate, args.repository, source)
        runtime = source / ".release-runtime"
        runtime.mkdir()
        for name, data in runtime_assets(args.asset_dir, args.old, args.repository):
            (runtime / name).write_bytes(data)
            (runtime / name).chmod(0o700 if name == binary_name else 0o600)
        manifest = json.loads((runtime / (binary_name + ".json")).read_text())
        if manifest.get("releaseVersion") != args.old[1:]:
            fail(f"the runtime assets are for {manifest.get('releaseVersion')}, not {args.old[1:]}")
        home = work / "app"
        environment = dict(os.environ, HOME=str(work / "home"))
        environment.pop("HERDR_APP_HOME", None)

        def run(command, label):
            result = subprocess.run(command, capture_output=True, text=True, timeout=600, env=environment)
            for line in (result.stdout + result.stderr).splitlines():
                print(f"  [{label}] {line}")
            return result

        print(f"Installing {args.old} ({host}, source from {origin}) into a fresh app home")
        old = run([str(runtime / binary_name), "manage", "install", "--source-root", str(source),
                   "--app-home", str(home), "--check"], "old install")
        if old.returncode != 0:
            fail(f"could not install {args.old}")
        installed = home / "mods/jira-peek/runtime/jira-peek-bridge"
        if not installed.is_file():
            fail("the old release did not install its runtime binary")
        print(f"Updating to candidate {new_version} with the installed {args.old} updater")
        update = run([str(installed), "manage", "install", "--source-root", str(candidate),
                      "--app-home", str(home), "--update", "--check"], "old updater")
        if update.returncode != 0:
            fail(f"FAIL: the {args.old} updater cannot install candidate {new_version}; the install stayed on {args.old}")
        found = json.loads((home / "mods/jira-peek/mod.json").read_text()).get("version")
        recorded = json.loads((home / "mods/jira-peek/install.json").read_text()).get("version")
        if found != new_version or recorded != new_version:
            fail(f"FAIL: installed version is {found} (install.json {recorded}), expected {new_version}")
        print(f"ok: {args.old} -> {new_version} with the {args.old} updater")


if __name__ == "__main__":
    main()
