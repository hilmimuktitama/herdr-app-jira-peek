#!/usr/bin/env python3
"""Launch the verified Rust installer for historical Python updaters."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


def main():
    root = Path(__file__).resolve().parents[1]
    spec = importlib.util.spec_from_file_location("runtime_bundle", root / "scripts/runtime-bundle.py")
    bundle = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bundle)
    version = json.loads((root / "package.json").read_text())["version"]
    with TemporaryDirectory(prefix="jira-peek-install-") as directory:
        runtime = Path(directory)
        bundle.stage(root, runtime, version)
        return subprocess.call([runtime / "jira-peek-bridge", "manage", "install",
                                "--source-root", root, *sys.argv[1:]])


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError) as error:
        raise SystemExit(f"Jira Peek: {error}") from None
