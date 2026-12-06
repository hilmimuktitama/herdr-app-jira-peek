"""Unit tests for scripts/doc-lint.py using fictional temporary trees."""
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("doc_lint", ROOT / "scripts/doc-lint.py")
lint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lint)

# Built from parts so this file never trips the scanners it tests.
DICTIONARY = "docs/FEATURE-DICTIONARY.md"
SHA = "a" * 40
ZERO = "0" * 40


def dictionary(*ids):
    return "# Dictionary\n\n" + "".join(f"### JP-{number:03d} — Title {number}\n\nBody.\n\n" for number in ids)


class Tree(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="doc-lint-test-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.write("package.json", '{"version": "1.2.3"}\n')
        self.write("scripts/release.py", 'HERDR_APP_MINIMUM = "0.1.10"\n')
        self.write("README.md", "# Readme\n\n| **herdr-app**, host | **0.1.10 or newer** | check |\n")
        self.write("docs/AGENT-GUIDE.md", "Jira Peek requires\n**herdr-app >= 0.1.10**.\n")
        self.write("RELEASING.md", "Review JP-001 through JP-002 now.\n")
        self.write(DICTIONARY, dictionary(1, 2))

    def write(self, name, text):
        path = self.dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(text, bytes):
            path.write_bytes(text)
        else:
            path.write_text(text, encoding="utf-8")

    def problems(self, rule=None):
        found = lint.lint(self.dir)
        return [item for item in found if rule is None or item[2] == rule]

    def messages(self, rule):
        return [item[3] for item in self.problems(rule)]

    def test_baseline_tree_is_clean(self):
        self.assertEqual(self.problems(), [])


class LinkTests(Tree):
    def test_existing_file_and_anchor_pass(self):
        self.write("docs/a.md", "# Title\n\n## Part two\n\n[x](b.md#section-one) [y](#part-two) [z](../README.md)\n")
        self.write("docs/b.md", "# B\n\n## Section one\n")
        self.assertEqual(self.problems("links"), [])

    def test_missing_file_fails(self):
        self.write("docs/a.md", "[x](missing.md)\n")
        self.assertEqual(len(self.problems("links")), 1)

    def test_missing_anchor_fails(self):
        self.write("docs/a.md", "[x](b.md#nope) [y](#also-nope)\n")
        self.write("docs/b.md", "# B\n")
        self.assertEqual(len(self.problems("links")), 2)

    def test_em_dash_heading_uses_double_hyphen_slug(self):
        self.write("docs/a.md", "## Setup — first run\n\n[ok](#setup--first-run) [bad](#setup-first-run)\n")
        self.assertEqual(len(self.problems("links")), 1)

    def test_duplicate_headings_get_numeric_suffix(self):
        self.write("docs/a.md", "## Same\n\n## Same\n\n[ok](#same-1) [bad](#same-2)\n")
        self.assertEqual(len(self.problems("links")), 1)

    def test_code_formatting_is_removed_from_slug(self):
        self.assertEqual(lint.slug("The `--check` flag, **bold** [link](x.md)"), "the---check-flag-bold-link")

    def test_external_links_and_code_are_ignored(self):
        self.write("docs/a.md", "[x](https://example.com/none.md) [m](mailto:a@example.com)\n\n```\n[y](nope.md)\n```\n`[z](nope.md)`\n")
        self.assertEqual(self.problems("links"), [])

    def test_directory_link_and_escape(self):
        self.write("docs/a.md", "[d](../docs) [e](../../outside.md)\n")
        messages = self.messages("links")
        self.assertEqual(len(messages), 1)
        self.assertIn("leaves the repository", messages[0])

    def test_reference_definitions_are_checked(self):
        self.write("docs/a.md", "[ref]: gone.md\n")
        self.assertEqual(len(self.problems("links")), 1)

    def test_template_paths_and_anchors(self):
        base = "https://github.com/{{REPOSITORY}}/blob/{{TAG}}/"
        self.write("scripts/release-notes-template.md",
                   f"[a]({base}README.md#readme) [b]({base}nope.md) [c]({base}README.md#nope) [d](https://x/{{{{TAG}}}}/y)\n")
        self.assertEqual(len(self.problems("links")), 2)


class LinkExtensionTests(Tree):
    def test_anchor_tag_href_is_checked(self):
        self.write("docs/a.md", '<a href="missing.md">x</a> <a href="../README.md">ok</a>\n')
        self.assertEqual(len(self.problems("links")), 1)

    def test_reference_use_needs_definition(self):
        self.write("docs/a.md", "[good][one] [bad][two] [collapsed][] [Mixed Case][ONE]\n\n[one]: ../README.md\n")
        self.assertEqual(sorted(self.messages("links")), ["reference [collapsed] has no definition",
                                                            "reference [two] has no definition"])


class VersionTests(Tree):
    def test_current_label_matches(self):
        self.write("RECIPE.md", "**Experimental 1.2.3. Careful.** Use the full 1.2.3 source.\n")
        self.assertEqual(self.problems("version"), [])

    def test_stale_labels_fail(self):
        self.write("RECIPE.md", "**Experimental 0.9.0.** Use the complete 0.9.0 source and `--tag v0.9.0`.\n")
        self.assertEqual(len(self.problems("version")), 3)

    def test_release_urls_must_match(self):
        self.write("docs/USAGE.md", "[z](https://github.com/o/r/releases/tag/v0.1.0)\n")
        self.assertEqual(len(self.problems("version")), 1)

    def test_historical_references_are_allowed(self):
        self.write("docs/MAINTENANCE.md", "Since 0.12.0 use Rust. For 0.11.0 and earlier use the helper. Version 0.12.0 uses it.\n")
        self.write("CHANGELOG.md", "## 0.1.0 experimental\n")
        self.assertEqual(self.problems("version"), [])


class HostTests(Tree):
    def test_forbidden_app_version(self):
        self.write("docs/USAGE.md", "Needs herdr-app " + "1.10" + ".0 here.\n")
        self.assertEqual(len(self.problems("host")), 1)

    def test_negated_mention_and_exempt_files_pass(self):
        wrong = "1.10" + ".0"
        self.write("docs/USAGE.md", f"Never report {wrong} for the app.\n")
        self.write("rust-backend/Cargo.lock", f'version = "{wrong}"\n')
        self.write("tests/x_test.py", f'core = "{wrong}"\n')
        self.assertEqual(self.problems("host"), [])

    def test_minimum_must_match_release_script(self):
        self.write("README.md", "| **herdr-app**, host | **0.1.9 or newer** | check |\n")
        self.write("docs/AGENT-GUIDE.md", "Jira Peek requires **herdr-app >= 0.2.0**.\n")
        self.assertEqual(len(self.problems("host")), 2)

    def test_missing_statement_fails(self):
        self.write("README.md", "# Readme\n")
        self.assertEqual(len(self.problems("host")), 1)

    def test_bare_not_or_no_does_not_excuse_the_version(self):
        wrong = "1.10" + ".0"
        self.write("docs/USAGE.md", f"This is not documented; use {wrong} for herdr-app.\nNo one checks {wrong}.\n")
        self.assertEqual(len(self.problems("host")), 2)

    def test_version_must_be_a_whole_number(self):
        self.write("docs/USAGE.md", "Versions 11.10" + ".0 and 1.10" + ".01 and 1.10" + ".0.1 differ.\n")
        self.assertEqual(self.problems("host"), [])

    def test_script_does_not_trip_its_own_rule(self):
        self.assertEqual([item for item in lint.lint(ROOT) if item[0] == "scripts/doc-lint.py"], [])

    def test_feature_threshold_is_not_the_minimum(self):
        self.write("docs/AGENT-GUIDE.md", "Jira Peek requires **herdr-app >= 0.1.10**. Entry needs **herdr-app >= 0.1.12**.\n")
        self.assertEqual(self.problems("host"), [])


class DictionaryTests(Tree):
    def test_duplicate_id_fails(self):
        self.write(DICTIONARY, dictionary(1, 2, 2))
        self.assertEqual(len(self.problems("jp")), 1)

    def test_bad_heading_fails(self):
        self.write(DICTIONARY, dictionary(1, 2) + "### JP-003 - hyphen title\n")
        self.assertEqual(len([m for m in self.messages("jp") if "heading must read" in m]), 1)

    def test_range_must_equal_maximum(self):
        self.write(DICTIONARY, dictionary(1, 2, 3))
        self.assertEqual(len(self.problems("jp")), 1)

    def test_unknown_mention_fails_everywhere(self):
        self.write("tests/some_test.py", "# covers JP-" + "009\n")
        self.write("docs/USAGE.md", "See JP-001 and JP-" + "010.\n")
        self.assertEqual(len(self.problems("jp")), 2)

    def test_known_mentions_pass(self):
        self.write("docs/USAGE.md", "See JP-001 and JP-002.\n")
        self.assertEqual(self.problems("jp"), [])


class PrivateTests(Tree):
    def test_real_looking_email_fails_and_is_redacted(self):
        address = "jane" + "@" + "corp" + ".org"
        self.write("docs/USAGE.md", f"Ask {address}.\n")
        found = self.problems("private")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0][:2], ("docs/USAGE.md", 1))
        self.assertNotIn("jane", found[0][3])
        self.assertNotIn("corp", found[0][3])

    def test_allowed_emails(self):
        text = "\n".join(["a@example.com", "b@x.example.test", "c@host.invalid", "noreply@anthropic.com",
                          "123+dev@users.noreply.github.com", "u:p@example.atlassian.net"]) + "\n"
        self.write("docs/USAGE.md", text)
        self.assertEqual(self.problems("private"), [])

    def test_security_contact_is_allowed_only_as_the_exact_pair(self):
        (_, contact), = lint.EMAIL_PAIRS
        self.write("SECURITY.md", f"Write to {contact} but not " + "owner" + "@" + "mail" + ".org\n")
        self.write("docs/USAGE.md", f"Write to {contact}\n")
        self.assertEqual([item[:2] for item in self.problems("private")], [("SECURITY.md", 1), ("docs/USAGE.md", 1)])

    def test_tenant_must_match_whole_subdomain(self):
        text = "\n".join("https://" + host + ".atlassian" + ".net/" for host in
                         ("example-corp", "acme-example", "notfictional", "a.example", "example"))
        self.write("docs/USAGE.md", text + "\n")
        self.assertEqual([item[1] for item in self.problems("private")], [1, 2, 3, 4])

    def test_untracked_files_are_linted(self):
        repo = Path(tempfile.mkdtemp(prefix="doc-lint-git-"))
        self.addCleanup(shutil.rmtree, repo, True)
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        (repo / ".gitignore").write_text("ignored.md\n")
        (repo / "new.md").write_text("[x](nowhere.md)\n")
        (repo / "ignored.md").write_text("[x](nowhere.md)\n")
        self.assertEqual(lint.tracked_files(repo), [".gitignore", "new.md"])

    def test_gif_and_webp_metadata(self):
        header = b"GIF89a" + (1).to_bytes(2, "little") * 2 + b"\x00\x00\x00"
        clean = header + b"\x21\xf9\x04\x00\x00\x00\x00\x00" + b"\x3b"
        comment = header + b"\x21\xfe\x04note\x00" + b"\x3b"
        xmp = header + b"\x21\xff\x0bXMP DataXMP\x00" + b"\x3b"
        self.assertEqual(lint.gif_metadata(clean), [])
        self.assertEqual(lint.gif_metadata(comment), ["comment extension"])
        self.assertEqual(lint.gif_metadata(xmp), ["XMP application extension"])

        def webp(kind):
            body = b"WEBP" + b"VP8 " + (4).to_bytes(4, "little") + b"\0" * 4 + kind + (4).to_bytes(4, "little") + b"data"
            return b"RIFF" + len(body).to_bytes(4, "little") + body
        self.assertEqual(lint.webp_metadata(webp(b"ICCP")), [])
        self.assertEqual(lint.webp_metadata(webp(b"EXIF")), ["EXIF chunk"])
        self.assertEqual(lint.webp_metadata(webp(b"XMP ")), ["XMP chunk"])
        self.write("meta.webp", webp(b"EXIF"))
        self.write("meta.gif", comment)
        self.assertEqual(sorted(item[0] for item in self.problems("private")), ["meta.gif", "meta.webp"])

    def test_tenant_hosts(self):
        host = "acme" + ".atlassian" + ".net"
        self.write("docs/USAGE.md", f"https://{host}/browse/X-1\nhttps://example.atlassian.net/\n"
                                    "https://fictional-peek.atlassian.net/\nhttps://your-site.atlassian.net/\n")
        found = self.problems("private")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0][1], 1)
        self.assertNotIn("acme", found[0][3])

    @staticmethod
    def png(*chunks):
        import zlib
        out = b"\x89PNG\r\n\x1a\n"
        for kind, body in chunks:
            out += len(body).to_bytes(4, "big") + kind + body + zlib.crc32(kind + body).to_bytes(4, "big")
        return out

    def test_png_metadata(self):
        clean = self.png((b"IHDR", b"\0" * 13), (b"tEXt", b"Software\0Fixture"), (b"IEND", b""))
        path_text = self.png((b"IHDR", b"\0" * 13), (b"tEXt", b"Comment\0/Users/someone/shot.png"), (b"IEND", b""))
        author = self.png((b"IHDR", b"\0" * 13), (b"tEXt", b"Author\0Someone"), (b"IEND", b""))
        exif = self.png((b"IHDR", b"\0" * 13), (b"eXIf", b"MM\0*"), (b"IEND", b""))
        self.write("clean.png", clean)
        self.assertEqual(self.problems("private"), [])
        for name, data in (("path.png", path_text), ("author.png", author), ("exif.png", exif)):
            self.write(name, data)
        self.assertEqual(sorted(item[0] for item in self.problems("private")), ["author.png", "exif.png", "path.png"])


class PushRefTests(unittest.TestCase):
    def refs(self, ref, local, remote):
        return lint.push_ref_problems([f"refs/heads/x {local} {ref} {remote}"])

    def test_new_numbered_tag_is_allowed(self):
        self.assertEqual(self.refs("refs/tags/v1.2.3", SHA, ZERO), [])

    def test_same_sha_tag_is_allowed(self):
        self.assertEqual(self.refs("refs/tags/v1.2.3", SHA, SHA), [])

    def test_delete_is_rejected(self):
        self.assertEqual(len(self.refs("refs/tags/v1.2.3", ZERO, SHA)), 1)

    def test_move_is_rejected(self):
        self.assertEqual(len(self.refs("refs/tags/v1.2.3", SHA, "b" * 40)), 1)

    def test_unnumbered_tags_are_rejected(self):
        for tag in ("latest", "v1.2", "1.2.3", "v1.2.3-rc1", "v01.2.3", "v1.2.3.4"):
            self.assertEqual(len(self.refs("refs/tags/" + tag, SHA, ZERO)), 1, tag)

    def test_branches_are_ignored(self):
        self.assertEqual(self.refs("refs/heads/main", SHA, "b" * 40), [])
        self.assertEqual(self.refs("refs/heads/gone", ZERO, SHA), [])

    def test_hook_rejects_tag_delete_before_running_checks(self):
        repo = Path(tempfile.mkdtemp(prefix="doc-lint-hook-"))
        self.addCleanup(shutil.rmtree, repo, True)
        (repo / "scripts").mkdir()
        (repo / ".githooks").mkdir()
        shutil.copy(ROOT / "scripts/doc-lint.py", repo / "scripts/doc-lint.py")
        shutil.copy(ROOT / ".githooks/pre-push", repo / ".githooks/pre-push")
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        stdin = f"(delete) {ZERO} refs/tags/v1.2.3 {SHA}\n"
        result = subprocess.run(["sh", ".githooks/pre-push", "origin", "https://example.invalid/r.git"],
                                cwd=repo, input=stdin, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("refusing to delete remote tag v1.2.3", result.stderr)
        self.assertIn("AGENTS.md", result.stderr)

    def test_hook_runs_tag_check_before_verify(self):
        text = (ROOT / ".githooks/pre-push").read_text()
        self.assertLess(text.index("--pre-push-refs"), text.index("scripts/verify.py"))


class RepositoryTests(unittest.TestCase):
    def test_this_repository_is_clean(self):
        self.assertEqual(lint.lint(ROOT), [])


if __name__ == "__main__":
    unittest.main()
