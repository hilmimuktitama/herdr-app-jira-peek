"""The reliability checklist and its selector must stay truthful."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("verify_plan", ROOT / "scripts/verify-plan.py")
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)

ROW = "| RC-{id} | Risk {id} | `mods/jira-peek/main.js` `~rowActions` | Keep it true. | {cases} |"


class ChecklistTests(unittest.TestCase):
    def test_repository_table_is_complete_and_linked(self):
        rows = planner.parse(planner.CHECKLIST.read_text())
        planner.validate(rows, planner.scenarios_text())
        self.assertGreaterEqual(len(rows), 8)
        self.assertLessEqual(len(rows), 14, "checklist is capped at 14 rows; prune before adding more")

    def test_parsing_requires_five_columns(self):
        with self.assertRaisesRegex(planner.ChecklistError, "expected 5 columns"):
            planner.parse("| RC-01 | Risk | `mods/a.js` | Check it. |")

    def test_matching_requires_a_path_and_a_symbol(self):
        rows = planner.parse(ROW.format(id="01", cases="HC-01"))
        sections = {"mods/jira-peek/main.js": ["+ rowActions"]}
        self.assertEqual(len(planner.match(rows, ["mods/jira-peek/main.js"], sections)), 1)
        self.assertEqual(planner.match(rows, ["mods/jira-peek/main.js"],
                                       {"mods/jira-peek/main.js": ["+ unrelated"]}), [])
        self.assertEqual(planner.match(rows, ["docs/README.md"],
                                       {"docs/README.md": ["+ rowActions"]}), [])

    def test_symbols_only_match_the_rows_own_files(self):
        rows = planner.parse(ROW.format(id="01", cases="HC-01"))
        files = ["mods/jira-peek/main.js", "docs/README.md"]
        self.assertEqual(planner.match(rows, files, {
            "mods/jira-peek/main.js": ["+ unrelated"],
            "docs/README.md": ["+ rowActions"],
        }), [])

    def test_parse_diff_separates_files_and_keeps_content_lines(self):
        diff = (
            "diff --git a/mods/jira-peek/main.js b/mods/jira-peek/main.js\n"
            "--- a/mods/jira-peek/main.js\n"
            "+++ b/mods/jira-peek/main.js\n"
            "@@ -1 +1,2 @@\n"
            "-old\n"
            "+rowActions\n"
            "+++ literal content\n"
            "diff --git a/docs/README.md b/docs/README.md\n"
            "--- a/docs/README.md\n"
            "+++ b/docs/README.md\n"
            "@@ -1 +1 @@\n"
            "+docs\n"
            "diff --git a/docs/new name.md b/docs/new name.md\n"
            "--- a/docs/new name.md\n"
            "+++ b/docs/new name.md\t\n"
            "@@ -0,0 +1 @@\n"
            "+new\n"
        )
        self.assertEqual(planner.parse_diff(diff), {
            "mods/jira-peek/main.js": ["-old", "+rowActions", "+++ literal content"],
            "docs/README.md": ["+docs"],
            "docs/new name.md": ["+new"],
        })

    def test_untracked_file_content_is_parsed(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "new.js"
            path.write_text("rowActions\nsecond\n")
            self.assertEqual(planner.file_sections(path), ["+rowActions", "+second"])
            self.assertIsNone(planner.file_sections(Path(temporary) / "missing.js"))

    def test_path_only_rows_match_changes_without_a_symbol(self):
        rows = planner.parse("| RC-01 | Risk | `rust-backend/src/clear_cache.rs` | Keep it true. | HC-01 |")
        self.assertEqual(len(planner.match(rows, ["rust-backend/src/clear_cache.rs"], {})), 1)
        self.assertEqual(planner.match(rows, ["rust-backend/src/main.rs"], {}), [])

    def test_config_and_update_compatibility_paths_are_flagged(self):
        rows = planner.parse(planner.CHECKLIST.read_text())
        expected = {
            "RC-13": ("rust-backend/src/config.rs", "scripts/common.sh", "config.example.sh"),
            "RC-14": ("rust-backend/build.rs", "rust-backend/Cargo.toml", "rust-backend/Cargo.lock",
                      "rust-backend/src/main.rs", "rust-backend/src/management/bundle.rs",
                      "rust-backend/src/management/manifest.rs", "rust-backend/src/management/install.rs",
                      "scripts/runtime-bundle.py", "scripts/install-app.py", "scripts/update-app.py",
                      "scripts/jira-rest.sh", "scripts/clear-cache.sh", "scripts/common.sh"),
        }
        for rid, files in expected.items():
            for name in files:
                hits = [row["id"] for row in planner.match(rows, [name], {})]
                self.assertIn(rid, hits, f"{name} must trigger {rid}")

    def test_update_compatibility_row_cites_its_guards(self):
        row = next(r for r in planner.parse(planner.CHECKLIST.read_text()) if r["id"] == "RC-14")
        self.assertIn("tests/update_compat_test.py", row["evidence"])
        self.assertIn("rust-backend/tests/lifecycle_acceptance_test.py", row["evidence"])
        self.assertIn("scripts/prepare-lifecycle-fixtures.py", row["evidence"])
        self.assertTrue((ROOT / "tests/update_compat_test.py").is_file())

    def test_missing_or_extra_cases_are_rejected(self):
        rows = planner.parse(ROW.format(id="01", cases="HC-01"))
        with self.assertRaisesRegex(planner.ChecklistError, "missing cases"):
            planner.validate(rows, "test('HC-02 other', () => {});")
        with self.assertRaisesRegex(planner.ChecklistError, "absent from the checklist"):
            planner.validate(rows, "test('HC-01 mine', () => {}); test('HC-02 extra', () => {});")

    def test_duplicate_ids_are_rejected(self):
        rows = planner.parse(ROW.format(id="01", cases="HC-01")) * 2
        with self.assertRaisesRegex(planner.ChecklistError, "duplicate checklist ids"):
            planner.validate(rows, "test('HC-01 mine', () => {});")


class VerifyTierTests(unittest.TestCase):
    """The tier plans are data; check them without running cargo or any stage."""

    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("verify_script", ROOT / "scripts/verify.py")
        cls.verify = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.verify)
        cls.scratch = Path(tempfile.gettempdir()) / "jira-peek-plan-test"

    def names(self, plan):
        return [name for name, _ in plan]

    def test_fast_and_full_stage_lists_are_unchanged(self):
        self.assertEqual(self.names(self.verify.stages(False)), [
            "Reliability checklist", "Reliability plan", "Verifier tests", "Release metadata",
            "Documentation lint",
            "Whitespace", "Node suite"])
        self.assertEqual(self.names(self.verify.stages(True)), [
            "Reliability checklist", "Reliability plan", "Verifier tests", "Release metadata",
            "Documentation lint",
            "Whitespace", "Runtime assets", "Node suite", "Python compatibility suites"])
        self.assertEqual(self.names(self.verify.stages(True, self.scratch)), [
            "Reliability checklist", "Reliability plan", "Verifier tests", "Release metadata",
            "Documentation lint",
            "Whitespace", "Runtime assets", "Node suite", "Fixture runtime",
            "Python compatibility suites"])

    def test_release_keeps_every_full_stage_in_order(self):
        release = self.names(self.verify.release_stages(self.scratch))
        full = self.names(self.verify.stages(True, self.scratch))
        self.assertEqual([name for name in release if name in full], full)
        self.assertEqual(len(release), len(set(release)))

    def test_release_adds_the_candidate_stages(self):
        release = self.names(self.verify.release_stages(self.scratch))
        for name in ("Rust format", "Rust clippy", "Rust unit tests", "Shell syntax", "ShellCheck",
                     "Lifecycle fixtures", "Runtime assets (temp output)", "Release tag metadata", "Transport and setup protocol",
                     "Parity", "Lifecycle acceptance", "Mutation check"):
            self.assertIn(name, release)
        order = {name: release.index(name) for name in release}
        self.assertLess(order["Lifecycle fixtures"], order["Python compatibility suites"])
        self.assertLess(order["Fixture runtime"], order["Parity"])
        self.assertLess(order["Runtime assets"], order["Lifecycle acceptance"])

    def test_release_commands_follow_releasing_md(self):
        plan = dict(self.verify.release_stages(self.scratch))
        joined = {name: " ".join(command) for name, command in plan.items()}
        self.assertIn("--locked", joined["Rust unit tests"])
        self.assertIn("-D warnings", joined["Rust clippy"])
        self.assertIn("--all-targets", joined["Rust clippy"])
        self.assertIn("fmt", joined["Rust format"])
        self.assertIn("--check", joined["Rust format"])
        self.assertIn("--features fixture-http", joined["Fixture runtime"])
        self.assertIn("shellcheck -s sh -e SC1090", joined["ShellCheck"])
        self.assertIn("--tag v" + self.verify.package_version(), joined["Release tag metadata"])
        self.assertIn("target/production/release/jira-peek-bridge",
                      joined["Lifecycle acceptance"].split("JIRA_PEEK_MANAGEMENT_BINARY=")[1].split()[0])
        self.assertIn("target/release/jira-peek-bridge",
                      joined["Lifecycle acceptance"].split("JIRA_PEEK_FIXTURE_BINARY=")[1].split()[0])

    def test_release_outputs_stay_in_the_scratch_directory(self):
        plan = self.verify.release_stages(self.scratch)
        commands = dict(plan)
        self.assertEqual(commands["Runtime assets (temp output)"][-2:], ["--output", str(self.scratch / "assets")])
        self.assertIn(str(self.scratch / "history"), commands["Lifecycle fixtures"])
        self.assertIn("CARGO_TARGET_DIR=" + str(self.scratch / "lint-target"), commands["Rust clippy"])
        self.assertNotIn(str(self.verify.ROOT / "rust-backend/target/release"),
                         " ".join(commands["Rust unit tests"]))

    def test_release_tier_is_exclusive_and_needs_shellcheck(self):
        text = (ROOT / "scripts/verify.py").read_text()
        self.assertIn('tier.add_argument("--release"', text)
        self.assertIn(self.verify.SHELLCHECK_VERSION, "0.11.0")
        self.assertTrue(self.verify.RELEASE_NOT_COVERED)


    def test_release_environment_is_scrubbed_and_sets_fixtures(self):
        import os
        os.environ["JIRA_PEEK_LEGACY_SOURCE"] = "/inherited"
        os.environ["JIRA_PEEK_UNRELATED"] = "x"
        try:
            env = self.verify.environment(self.scratch / "history", scrub=True)
            loose = self.verify.environment(self.scratch / "history")
        finally:
            del os.environ["JIRA_PEEK_LEGACY_SOURCE"], os.environ["JIRA_PEEK_UNRELATED"]
        self.assertNotIn("JIRA_PEEK_UNRELATED", env)
        self.assertEqual(env["JIRA_PEEK_LEGACY_SOURCE"], str(self.scratch / "history" / "v0.9.1"))
        self.assertEqual(env["JIRA_PEEK_HISTORICAL_SOURCES"], str(self.scratch / "history"))
        self.assertTrue(env["JIRA_PEEK_MANAGEMENT_FIXTURE_BINARY"].endswith("target/release/jira-peek-bridge"))
        self.assertEqual(env["PYTHONDONTWRITEBYTECODE"], "1")
        self.assertIn("JIRA_PEEK_UNRELATED", loose)

    def test_release_checks_skips_in_every_test_running_stage(self):
        plan = self.names(self.verify.release_stages(self.scratch))
        for name in self.verify.SKIP_CHECKED:
            self.assertIn(name, plan)
        self.assertIn("-v", dict(self.verify.release_stages(self.scratch))["Python compatibility suites"])

    def test_skip_policy_rejects_unexpected_skips(self):
        check = self.verify.skip_violations
        clean = "Ran 3 tests in 0.1s\n\nOK\n"
        self.assertEqual(check("Python compatibility suites", clean), [])
        verbose = ("test_a (management_test.ManagementTests) ... skipped 'Set JIRA_PEEK_LEGACY_SOURCE'\n"
                   "Ran 3 tests in 0.1s\n\nOK (skipped=1)\n")
        self.assertEqual(len(check("Python compatibility suites", verbose)), 1)
        self.assertEqual(check("Python compatibility suites", verbose,
                               allowed=[("test_a", "reason")]), [])
        self.assertEqual(len(check("Python compatibility suites", "OK (skipped=2)\n", allowed=[])), 1)
        self.assertEqual(len(check("Verifier tests", "OK (skipped=1)\n")), 1)

    def test_parity_skips_must_match_the_static_excluded_table(self):
        check = self.verify.skip_violations
        count = self.verify.parity_excluded_count()
        self.assertGreater(count, 0)
        output = f"OK (skipped={count - 1})\nOK (skipped=1)\n"
        self.assertEqual(check("Parity", output), [])
        self.assertEqual(len(check("Parity", f"OK (skipped={count + 1})\n")), 1)
        self.assertEqual(len(check("Parity", "OK\n")), 1)

    def test_node_skips_fail(self):
        self.assertEqual(self.verify.skip_violations("Node suite", "\u2139 skipped 0\n\u2139 todo 0\n"), [])
        self.assertEqual(len(self.verify.skip_violations("Node suite", "\u2139 skipped 2\n\u2139 todo 0\n")), 1)
        self.assertEqual(len(self.verify.skip_violations("Node suite", "# skipped 0\n# todo 1\n")), 1)
        self.assertEqual(self.verify.skip_violations("Node suite", "\u2139 skipped 0\n\u2139 todo 0\n"), [])
        self.assertEqual(len(self.verify.skip_violations("Node suite", "no summary\n")), 1)


if __name__ == "__main__":
    unittest.main()
