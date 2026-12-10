import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("release", ROOT / "scripts/release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

GIT = ["git", "-c", "user.name=Fictional Author", "-c", "user.email=author@example.invalid",
       "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.hooksPath=/dev/null"]


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="peek-release-metadata-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        (self.root / "mods/jira-peek").mkdir(parents=True)
        for name in release.MANIFESTS:
            (self.root / name).write_text('{"version":"0.1.0","name":"Fictional package"}\n')
        (self.root / "rust-backend").mkdir()
        (self.root / release.CARGO_TOML).write_text('[package]\nname = "jira-peek-bridge"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nfictional = { version = "9.9.9" }\n')
        (self.root / release.CARGO_LOCK).write_text('[[package]]\nname = "fictional"\nversion = "9.9.9"\n\n[[package]]\nname = "jira-peek-bridge"\nversion = "0.1.0"\ndependencies = [\n "fictional",\n]\n')
        (self.root / "CHANGELOG.md").write_text("# Changelog\n\n## Unreleased\n\n- A fictional fix.\n\n## 0.1.0 experimental — 2026-11-01\n\n- Initial version.\n")
        subprocess.run(["git", "init", "--quiet", str(self.root)], check=True, capture_output=True)

    def test_prepare_updates_versions_and_notes_without_creating_refs(self):
        release.prepare(self.root, "0.1.1")
        self.assertEqual(release.check(self.root, "v0.1.1"), "0.1.1")
        for name in release.MANIFESTS:
            self.assertEqual(json.loads((self.root / name).read_text())["version"], "0.1.1")
        self.assertIn("## Unreleased\n\n## 0.1.1 experimental", (self.root / "CHANGELOG.md").read_text())
        self.assertIn("- A fictional fix.", (self.root / "CHANGELOG.md").read_text())
        result = subprocess.run(["git", "show-ref"], cwd=self.root, capture_output=True)
        self.assertEqual(result.returncode, 1)

    def test_prepare_bumps_cargo_version_and_check_requires_it(self):
        release.prepare(self.root, "0.1.1")
        toml = (self.root / release.CARGO_TOML).read_text()
        lock = (self.root / release.CARGO_LOCK).read_text()
        self.assertIn('version = "0.1.1"\nedition', toml)
        self.assertIn('fictional = { version = "9.9.9" }', toml)
        self.assertIn('name = "fictional"\nversion = "9.9.9"', lock)
        self.assertIn('name = "jira-peek-bridge"\nversion = "0.1.1"', lock)
        self.assertEqual(release.cargo_versions(self.root), ("0.1.1", "0.1.1"))
        for name, old, new in ((release.CARGO_TOML, 'version = "0.1.1"\nedition', 'version = "0.1.0"\nedition'),
                               (release.CARGO_LOCK, 'version = "0.1.1"', 'version = "0.1.0"')):
            path = self.root / name
            good = path.read_text()
            path.write_text(good.replace(old, new))
            with self.assertRaisesRegex(ValueError, "Cargo"):
                release.check(self.root)
            path.write_text(good)
        release.check(self.root)

    def test_repository_crate_version_matches_release_version(self):
        self.assertEqual(release.cargo_versions(release.ROOT), (release.check(release.ROOT),) * 2)

    def test_draft_notes_use_changelog_section_and_template(self):
        (self.root / "scripts").mkdir()
        (self.root / release.NOTES_TEMPLATE).write_text(
            "{{TAG}} {{VERSION}} {{DATE}} herdr-app {{HERDR_APP_MINIMUM}} {{REPOSITORY}}\n{{CHANGELOG}}\n")
        text = release.draft_notes(self.root, "0.1.0", "fictional/repo")
        self.assertIn("v0.1.0 0.1.0 2026-11-01 herdr-app 0.1.10 fictional/repo", text)
        self.assertIn("- Initial version.", text)
        self.assertNotIn("{{", text)
        with self.assertRaisesRegex(ValueError, "no section"):
            release.draft_notes(self.root, "0.9.9")
        for bad in ("Unreleased", "../0.1.0", "0.1"):
            with self.assertRaisesRegex(ValueError, "numbered version"):
                release.draft_notes(self.root, bad)

    def test_write_notes_refuses_repo_paths_and_overwrite(self):
        (self.root / "scripts").mkdir()
        (self.root / release.NOTES_TEMPLATE).write_text("{{CHANGELOG}}\n")
        with self.assertRaisesRegex(ValueError, "outside the repository"):
            release.write_notes(self.root, "0.1.0", self.root / "notes.md")
        output = self.root.parent / (self.root.name + "-notes.md")
        self.addCleanup(lambda: output.unlink(missing_ok=True))
        self.assertEqual(release.write_notes(self.root, "0.1.0", output), output)
        with self.assertRaisesRegex(ValueError, "overwrite"):
            release.write_notes(self.root, "0.1.0", output)

    def test_real_template_renders_current_release(self):
        version = release.check(release.ROOT)
        text = release.draft_notes(release.ROOT, version, "fictional/repo")
        base = "https://github.com/fictional/repo/blob/v" + version + "/"
        for needle in ("Jira Peek " + version + " is an experimental, AI-assisted release. Use with caution.",
                       "## TODO: short headline", "## Install or update", "## Verification and limitations",
                       "**herdr-app 0.1.10 or newer**", "**herdr-core**'s `hc` on PATH",
                       "manage update --check", "TODO (maintainer): write the verification paragraph",
                       "TODO (maintainer): write \"Still unverified natively",
                       "closed for now", "Edit before publishing",
                       base + "CHANGELOG.md", base + "docs/USAGE.md", base + "docs/FEATURE-DICTIONARY.md",
                       base + "README.md#install", base + "docs/MAINTENANCE.md",
                       base + "README.md#known-limitations", base + "CONTRIBUTING.md", base + "SECURITY.md"):
            self.assertIn(needle, text)
        self.assertIn(release.changelog_section(release.ROOT, version)[0], text)
        self.assertNotIn("{{", text)
        self.assertNotIn("1.10.0", text)
        self.assertNotIn("@", text)
        self.assertEqual(text.count("https://github.com/"), text.count("https://github.com/fictional/repo/blob/v" + version))

    def test_consistency_gate_rejects_wrong_tag_version_and_notes(self):
        release.check(self.root, "v0.1.0")
        with self.assertRaisesRegex(ValueError, "tag"):
            release.check(self.root, "v0.1.1")
        (self.root / "mods/jira-peek/mod.json").write_text('{"version":"0.1.1"}')
        with self.assertRaisesRegex(ValueError, "same numbered version"):
            release.check(self.root)
        (self.root / "package.json").write_text('{"version":"0.1.1"}')
        with self.assertRaisesRegex(ValueError, "changelog"):
            release.check(self.root)

    def test_prepare_refuses_reused_version_or_empty_notes_without_writes(self):
        before = (self.root / "package.json").read_bytes()
        for version in ("0.1.0", "0.0.9", "01.1.1", "0.1.1-rc.1"):
            with self.assertRaises(ValueError):
                release.prepare(self.root, version)
        changelog = self.root / "CHANGELOG.md"
        changelog.write_text(changelog.read_text().replace("- A fictional fix.", ""))
        with self.assertRaisesRegex(ValueError, "user-facing notes"):
            release.prepare(self.root, "0.1.1")
        self.assertEqual((self.root / "package.json").read_bytes(), before)

    def test_prepare_refuses_existing_tag_and_historical_version(self):
        command = ["git", "-c", "user.name=Fictional Author", "-c", "user.email=author@example.invalid",
                   "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"]
        subprocess.run([*command, "commit", "--quiet", "--allow-empty", "-m", "Fictional release"],
                       cwd=self.root, check=True, capture_output=True)
        subprocess.run(["git", "-c", "tag.gpgsign=false", "tag", "v0.1.1"], cwd=self.root, check=True)
        before = (self.root / "package.json").read_bytes()
        with self.assertRaisesRegex(ValueError, "tag already exists"):
            release.prepare(self.root, "0.1.1")
        changelog = self.root / "CHANGELOG.md"
        changelog.write_text(changelog.read_text() + "\n## Historical 0.13.0 — 2026-11-01\n\nFictional historical release.\n")
        with self.assertRaisesRegex(ValueError, "already appears"):
            release.prepare(self.root, "0.13.0")
        self.assertEqual((self.root / "package.json").read_bytes(), before)

    def commit_all(self):
        subprocess.run([*GIT, "add", "."], cwd=self.root, check=True, capture_output=True)
        subprocess.run([*GIT, "commit", "--quiet", "-m", "Fictional release"], cwd=self.root,
                       check=True, capture_output=True)

    def test_preflight_requires_clean_tree_and_unused_local_and_remote_tags(self):
        origin = self.root.parent / (self.root.name + "-origin.git")
        subprocess.run(["git", "init", "--bare", "--quiet", str(origin)], check=True, capture_output=True)
        subprocess.run([*GIT, "remote", "add", "origin", str(origin)], cwd=self.root, check=True)
        self.commit_all()
        subprocess.run([*GIT, "push", "--quiet", "origin", "HEAD:main"], cwd=self.root, check=True, capture_output=True)
        self.assertEqual(release.preflight(self.root, "v0.1.0"), "0.1.0")

        changelog = self.root / "CHANGELOG.md"
        original = changelog.read_text()
        changelog.write_text(original + "\nDirty note.\n")
        with self.assertRaisesRegex(ValueError, "clean"):
            release.preflight(self.root, "v0.1.0")
        changelog.write_text(original)

        subprocess.run([*GIT, "tag", "v0.1.0"], cwd=self.root, check=True)
        with self.assertRaisesRegex(ValueError, "locally"):
            release.preflight(self.root, "v0.1.0")
        subprocess.run([*GIT, "tag", "-d", "v0.1.0"], cwd=self.root, check=True, capture_output=True)

        subprocess.run([*GIT, "tag", "v0.1.0"], cwd=self.root, check=True)
        subprocess.run([*GIT, "push", "--quiet", "origin", "v0.1.0"], cwd=self.root, check=True, capture_output=True)
        subprocess.run([*GIT, "tag", "-d", "v0.1.0"], cwd=self.root, check=True, capture_output=True)
        with self.assertRaisesRegex(ValueError, "origin"):
            release.preflight(self.root, "v0.1.0")

    def test_updater_preflight_uses_real_tree_with_simulated_tag(self):
        compat = release.update_compat(ROOT)
        if not compat.rust_tags():
            self.skipTest("no release tags in this checkout (shallow clone)")
        tag = "v0.99.0"
        regenerated = compat.build_snapshot(tag)
        with mock.patch.object(compat, "load_snapshot", return_value=regenerated):
            release.updater_preflight(ROOT, tag)

            real = compat.tag_rust_files

            def stale(tag, as_tag=None):
                files = real(tag, as_tag)
                return {**files, "scripts/fictional-new.sh": "fictional"} if files and tag == as_tag else files

            with mock.patch.object(compat, "tag_rust_files", stale):
                with self.assertRaisesRegex(ValueError, "--regenerate --as-tag v0.99.0"):
                    release.updater_preflight(ROOT, tag)

            extra = compat.source_bundle_files() | {"mods/jira-peek/fictional-new.js"}
            with mock.patch.object(compat, "source_bundle_files", return_value=extra):
                with self.assertRaisesRegex(ValueError, "compiled inventory differs"):
                    release.updater_preflight(ROOT, tag)

    def test_preflight_prints_verify_tag_and_repository(self):
        subprocess.run([*GIT, "remote", "add", "origin", "https://github.com/fictional/repo.git"],
                       cwd=self.root, check=True)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            release.print_preflight("v0.1.0", "0.1.0", self.root)
        printed = output.getvalue()
        self.assertIn("--verify-tag", printed)
        self.assertIn("-R fictional/repo", printed)
        self.assertIn("jira-peek-bridge-macos-aarch64", printed)
        self.assertIn("git push origin HEAD:main v0.1.0", printed)


if __name__ == "__main__":
    unittest.main()
