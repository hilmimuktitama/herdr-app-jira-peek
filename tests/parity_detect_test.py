"""The parity harness must stop once, clearly, for a non-fixture binary."""
import importlib.util
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parents[1] / "rust-backend" / "tests"
sys.path.insert(0, str(HERE))
SPEC = importlib.util.spec_from_file_location("parity_test", HERE / "parity_test.py")
parity = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parity)


class FixtureDetection(unittest.TestCase):
    def fake(self, body):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "bridge"
        path.write_text("#!/bin/sh\n" + body)
        path.chmod(path.stat().st_mode | stat.S_IXUSR)
        return path

    def info(self, flag):
        document = json.dumps({"protocol": 1, "fixtureTransport": flag})
        return self.fake("printf '%s\\n' '" + document + "'\n")

    def test_fixture_build_is_accepted(self):
        self.assertIsNone(parity.fixture_build_error(self.info(True)))

    def test_production_build_gets_one_actionable_message(self):
        error = parity.fixture_build_error(self.info(False))
        self.assertIn("--features fixture-http", error)
        self.assertIn("binary at", error)

    def test_missing_flag_and_broken_binaries_are_rejected(self):
        for binary in (self.fake("echo '{\"protocol\":1}'\n"), self.fake("echo nope\n"),
                       self.fake("exit 3\n"), Path("/nonexistent/fictional-bridge")):
            with self.subTest(binary=str(binary)):
                self.assertIn("--features fixture-http", parity.fixture_build_error(binary))


if __name__ == "__main__":
    unittest.main()
