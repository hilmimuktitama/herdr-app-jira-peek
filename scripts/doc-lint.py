#!/usr/bin/env python3
"""Lint tracked documentation and text for rules that a machine can enforce.

Rules (each failure prints `path:line: rule: message`):
  links    relative Markdown links and #anchors resolve (GitHub slug rules)
  version  current-version labels in the docs equal the package.json version
  host     no transposed herdr-app version; the app minimum equals scripts/release.py
  jp       dictionary headings, unique IDs, the RELEASING range, known JP IDs
  private  no real-looking email address, Atlassian tenant or image metadata

Standard library only. `--pre-push-refs` reads git pre-push stdin and enforces
the tag policy from AGENTS.md "Publication scope". Private values are never
printed in full.
"""
import argparse
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess
import sys
import urllib.parse

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = "scripts/release-notes-template.md"
DICTIONARY = "docs/FEATURE-DICTIONARY.md"
BINARY_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".zip", ".gz", ".pdf", ".woff", ".woff2")


def tracked_files(root):
    """Tracked paths (posix, relative). Outside a git checkout, walk the tree."""
    # Untracked files that are not ignored are linted too: they are about to be added.
    result = subprocess.run(["git", "-C", str(root), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                            capture_output=True)
    if result.returncode == 0 and result.stdout:
        return sorted({name for name in result.stdout.decode().split("\0") if name and (root / name).is_file()})
    found = []
    for base, dirs, names in os.walk(root):
        dirs[:] = [name for name in dirs if name != ".git"]
        found += [(Path(base) / name).relative_to(root).as_posix() for name in names]
    return sorted(found)


def read_text(root, name):
    path = root / name
    if name.lower().endswith(BINARY_SUFFIXES):
        return None
    data = path.read_bytes()
    if b"\0" in data[:8192]:
        return None
    return data.decode("utf-8", errors="replace")


# ---- links -------------------------------------------------------------

FENCE = re.compile(r"^\s{0,3}(`{3,}|~{3,})")
HEADING = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
INLINE_LINK = re.compile(r"\]\(\s*<?([^)\s>]+)")
REFERENCE_LINK = re.compile(r"^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s|$)")
REFERENCE_USE = re.compile(r"\]\[([^\]]*)\]")
ANCHOR_HREF = re.compile(r"<a\b[^>]*?\bhref\s*=\s*[\"']([^\"']+)[\"']", re.I)
HTML_ID = re.compile(r"""\b(?:id|name)\s*=\s*["']([^"']+)["']""")
TEMPLATE_TARGET = re.compile(r"^https://github\.com/\{\{REPOSITORY\}\}/blob/\{\{TAG\}\}/([^#]*)(?:#(.*))?$")


def prose_lines(text):
    """Yield (number, line) outside fenced code blocks."""
    fence = None
    for number, line in enumerate(text.splitlines(), 1):
        match = FENCE.match(line)
        if match:
            marker = match.group(1)
            if fence is None:
                fence = marker[0]
            elif marker[0] == fence:
                fence = None
            continue
        if fence is None:
            yield number, line


def slug(heading):
    """GitHub heading slug: an em dash is dropped and leaves two hyphens."""
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    text = re.sub(r"<[^>]+>", "", text).replace("`", "").replace("*", "")
    text = re.sub(r"[^\w\s-]", "", text.lower())
    return text.replace(" ", "-")


def anchors(text):
    found, seen = set(), {}
    for _, line in prose_lines(text):
        match = HEADING.match(line)
        if match:
            base = slug(match.group(2).strip())
            count = seen.get(base, 0)
            seen[base] = count + 1
            found.add(base if count == 0 else f"{base}-{count}")
        found.update(HTML_ID.findall(line))
    return found


def link_targets(text):
    for number, line in prose_lines(text):
        clean = re.sub(r"`[^`]*`", "", line)
        for url in INLINE_LINK.findall(clean) + ANCHOR_HREF.findall(clean):
            yield number, url
        match = REFERENCE_LINK.match(clean)
        if match:
            yield number, match.group(2)


def undefined_references(text):
    """Yield (line, label) for `[text][label]` uses with no `[label]: url` definition."""
    labels = {match.group(1).lower() for _, line in prose_lines(text) for match in [REFERENCE_LINK.match(line)] if match}
    for number, line in prose_lines(text):
        if REFERENCE_LINK.match(line):
            continue
        clean = re.sub(r"`[^`]*`", "", line)
        for match in REFERENCE_USE.finditer(clean):
            label = match.group(1).strip().lower()
            if label and label not in labels:
                yield number, match.group(1)
        # Collapsed `[label][]` form: the text before the brackets names the label.
        for match in re.finditer(r"\[([^\]]+)\]\[\]", clean):
            if match.group(1).strip().lower() not in labels:
                yield number, match.group(1)


def exists(tree, path):
    return path in tree or any(name.startswith(path + "/") for name in tree)


def check_links(root, files, texts):
    problems, tree = [], set(files)
    markdown = [name for name in files if name.endswith(".md")]
    if TEMPLATE in tree and TEMPLATE not in markdown:
        markdown.append(TEMPLATE)
    cache = {}

    def anchors_of(name):
        if name not in cache:
            cache[name] = anchors(texts[name])
        return cache[name]

    for name in markdown:
        for number, label in undefined_references(texts[name]):
            problems.append((name, number, "links", f"reference [{label}] has no definition"))
        for number, url in link_targets(texts[name]):
            if "{{" in url:
                match = TEMPLATE_TARGET.match(url)
                if not match:
                    continue
                path, fragment = match.group(1), match.group(2)
                where = path.rstrip("/")
            elif re.match(r"^([a-z][a-z0-9+.-]*:|//)", url, re.I):
                continue
            else:
                path, _, fragment = url.partition("#")
                path = urllib.parse.unquote(path.partition("?")[0])
                if not path:
                    where = name
                elif path.startswith("/"):
                    where = posixpath.normpath(path.lstrip("/"))
                else:
                    where = posixpath.normpath(posixpath.join(posixpath.dirname(name), path))
                if where.startswith(".."):
                    problems.append((name, number, "links", f"link leaves the repository: {url}"))
                    continue
            if where != name and not exists(tree, where):
                problems.append((name, number, "links", f"target does not exist: {url}"))
                continue
            if fragment and where.endswith(".md") and where in texts:
                if urllib.parse.unquote(fragment).lower() not in anchors_of(where):
                    problems.append((name, number, "links", f"anchor does not exist: {url}"))
    return problems


# ---- current-version labels ---------------------------------------------

VERSION_SCOPE = ("README.md", "RECIPE.md", "RELEASING.md")
SEMVER = r"v?(\d+\.\d+\.\d+)"
# Narrow on purpose: only phrases that name the current release. Historical
# wording such as "since 0.12.0" or "0.11.0 and earlier" never matches.
LABEL_PATTERNS = (
    re.compile(r"\bExperimental\s+" + SEMVER),
    re.compile(SEMVER + r"\s+experimental\b", re.I),
    re.compile(SEMVER + r"\s+source\b"),
    re.compile(r"\bJira Peek\s+" + SEMVER + r"\s+(?:experimental|source)\b", re.I),
    re.compile(r"(?:archive/refs/tags|releases/tag)/" + SEMVER),
    re.compile(r"--tag\s+" + SEMVER),
    re.compile(r"\bcheck out\s+`" + SEMVER + r"`"),
)


def package_version(root):
    return json.loads((root / "package.json").read_text())["version"]


def check_versions(root, files, texts):
    problems, current = [], package_version(root)
    scope = [name for name in files if name in VERSION_SCOPE or (name.startswith("docs/") and name.count("/") == 1 and name.endswith(".md"))]
    for name in scope:
        for number, line in enumerate(texts[name].splitlines(), 1):
            for pattern in LABEL_PATTERNS:
                for match in pattern.finditer(line):
                    if match.group(1) != current:
                        problems.append((name, number, "version",
                                         f"current-version label {match.group(1)} is not {current}; "
                                         "drop the number or use the package version"))
    return problems


# ---- host naming ------------------------------------------------------------

WRONG_APP_VERSION = "1.10" + ".0"  # built from parts: this file must not trip its own rule
WRONG_APP_PATTERN = re.compile(r"(?<!\d)(?<!\d\.)" + re.escape(WRONG_APP_VERSION) + r"(?!\d)(?!\.\d)")
HOST_EXEMPT = ("rust-backend/Cargo.lock", "THIRD_PARTY_NOTICES.md")
# Explicit prohibition wording only; bare "no" and "not" would excuse almost any sentence.
NEGATION = re.compile(r"\b(?:never|do not|don't|not the|rather than|instead of|transpose|substitute|wrong)\b", re.I)
# Only the requirement sentence; "needs herdr-app >= 0.1.12" is a feature threshold.
APP_MINIMUM = re.compile(r"requires\s+\*\*herdr-app\s*>=\s*(\d+\.\d+\.\d+)")
README_MINIMUM = re.compile(r"\*\*herdr-app\*\*[^|\n]*\|\s*\*\*(\d+\.\d+\.\d+) or newer\*\*")


def app_minimum(root):
    match = re.search(r'^HERDR_APP_MINIMUM = "(\d+\.\d+\.\d+)"', (root / "scripts/release.py").read_text(), re.M)
    return match.group(1) if match else None


def check_host(root, files, texts):
    problems = []
    for name in files:
        if name in texts and name not in HOST_EXEMPT and not name.startswith("tests/") \
                and not name.startswith("rust-backend/tests/"):
            lines = texts[name].splitlines()
            for index, line in enumerate(lines):
                if WRONG_APP_PATTERN.search(line):
                    context = lines[index - 1] + " " + line if index else line
                    if not NEGATION.search(context):
                        problems.append((name, index + 1, "host",
                                         f"{WRONG_APP_VERSION} is not the herdr-app version; the minimum is "
                                         "in scripts/release.py HERDR_APP_MINIMUM"))
    minimum = app_minimum(root)
    if not minimum:
        return problems + [("scripts/release.py", 1, "host", "HERDR_APP_MINIMUM not found")]
    for name, pattern in (("README.md", README_MINIMUM), ("docs/AGENT-GUIDE.md", APP_MINIMUM)):
        text = texts.get(name, "")
        found = [(text.count("\n", 0, match.start()) + 1, match.group(1)) for match in pattern.finditer(text)]
        if not found:
            problems.append((name, 1, "host", "herdr-app minimum statement not found"))
        for number, value in found:
            if value != minimum:
                problems.append((name, number, "host", f"herdr-app minimum {value} is not {minimum} (scripts/release.py)"))
    return problems


# ---- feature dictionary ---------------------------------------------------------

JP_HEADING = re.compile(r"^### (JP-\d{3}) — \S.*$")
JP_MENTION = re.compile(r"\bJP-(\d{3,})\b")
JP_RANGE = re.compile(r"JP-001 through JP-(\d+)")


def check_dictionary(root, files, texts):
    problems, ids = [], {}
    text = texts.get(DICTIONARY)
    if text is None:
        return [(DICTIONARY, 1, "jp", "feature dictionary not found")]
    for number, line in prose_lines(text):
        if line.startswith("### JP-"):
            match = JP_HEADING.match(line)
            if not match:
                problems.append((DICTIONARY, number, "jp", "heading must read `### JP-NNN — Title`"))
            elif match.group(1) in ids:
                problems.append((DICTIONARY, number, "jp", f"duplicate ID {match.group(1)} (first at line {ids[match.group(1)]})"))
            else:
                ids[match.group(1)] = number
    if not ids:
        return problems + [(DICTIONARY, 1, "jp", "no JP headings found")]
    top = max(int(name[3:]) for name in ids)
    for number, line in enumerate(texts.get("RELEASING.md", "").splitlines(), 1):
        for match in JP_RANGE.finditer(line):
            if int(match.group(1)) != top:
                problems.append(("RELEASING.md", number, "jp", f"range ends at JP-{match.group(1)}; the dictionary ends at JP-{top:03d}"))
    for name in files:
        for number, line in enumerate(texts.get(name, "").splitlines(), 1):
            for match in JP_MENTION.finditer(line):
                if "JP-" + match.group(1).zfill(3) not in ids:
                    problems.append((name, number, "jp", f"JP-{match.group(1)} is not in the dictionary"))
    return problems


# ---- private data -------------------------------------------------------------------

EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
ATLASSIAN = re.compile(r"([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)\.atlassian\.net\b", re.I)
EMAIL_DOMAINS = ("example.com", "example.org", "example.net")
EMAIL_SUFFIXES = (".test", ".invalid", ".example")
NOREPLY = re.compile(r"^(?:\d+\+)?[A-Za-z0-9-]+@users\.noreply\.github\.com$")
EMAIL_EXACT = ("noreply@anthropic.com",)
# Exact (file, address) pairs that are published on purpose: SECURITY.md lists the
# maintainer's security contact. Built from parts so the script does not hold the literal.
EMAIL_PAIRS = {("SECURITY.md", "hilmimukti" + "@" + "gmail.com")}
# Tenant hosts that are fictional or placeholders ("example", "fictional-*", "your-site").
FICTIONAL_TENANT = re.compile(r"(?:example|fictional(?:-[a-z0-9]+)*|your-site)", re.I)


def email_allowed(address, name):
    domain = address.rsplit("@", 1)[1].lower()
    tenant = ATLASSIAN.fullmatch(domain)
    if tenant and FICTIONAL_TENANT.fullmatch(tenant.group(1)):
        return True  # user:password@tenant URL userinfo on a fictional tenant
    return (address.lower() in EMAIL_EXACT or domain in EMAIL_DOMAINS or domain.endswith(EMAIL_SUFFIXES)
            or any(domain.endswith("." + item) for item in EMAIL_DOMAINS) or bool(NOREPLY.match(address))
            or (name, address.lower()) in EMAIL_PAIRS)


def redact(value):
    return value[:1] + "***" if value else "***"


def png_metadata(data):
    """Return problem descriptions for PNG chunks that can carry personal metadata."""
    problems, offset = [], 8
    while offset + 8 <= len(data):
        length = int.from_bytes(data[offset:offset + 4], "big")
        kind = data[offset + 4:offset + 8]
        body = data[offset + 8:offset + 8 + length]
        if kind == b"eXIf":
            problems.append("EXIF chunk")
        elif kind in (b"tEXt", b"iTXt", b"zTXt"):
            key = body.split(b"\0", 1)[0].decode("latin-1")
            lowered = key.lower()
            if kind == b"zTXt":
                problems.append(f"compressed text chunk `{key[:20]}` (cannot be inspected)")
            elif lowered in ("author", "artist", "creator", "copyright", "location") or lowered.startswith("gps"):
                problems.append(f"text chunk `{key[:20]}` carries personal metadata")
            elif re.search(rb"/Users/|/home/|[A-Za-z]:\\\\Users", body):
                problems.append(f"text chunk `{key[:20]}` contains a local path")
            elif key == "XML:com.adobe.xmp" and re.search(rb"creator|GPS|author", body, re.I):
                problems.append("XMP packet with creator/GPS fields")
        if kind == b"IEND":
            break
        offset += 12 + length
    return problems


def gif_metadata(data):
    """Walk GIF blocks; flag comment extensions and XMP application extensions."""
    problems = []
    if len(data) < 13:
        return problems
    pos = 13 + (3 * 2 ** ((data[10] & 7) + 1) if data[10] & 0x80 else 0)

    def skip_sub_blocks(at):
        while at < len(data) and data[at]:
            at += data[at] + 1
        return at + 1

    while pos < len(data):
        marker = data[pos]
        if marker == 0x3B:
            break
        if marker == 0x21 and pos + 2 < len(data):
            label = data[pos + 1]
            if label == 0xFE:
                problems.append("comment extension")
            elif label == 0xFF and data[pos + 3:pos + 11] == b"XMP Data":
                problems.append("XMP application extension")
            pos = skip_sub_blocks(pos + 2)
        elif marker == 0x2C and pos + 10 <= len(data):
            flags = data[pos + 9]
            pos += 10 + (3 * 2 ** ((flags & 7) + 1) if flags & 0x80 else 0) + 1
            pos = skip_sub_blocks(pos)
        else:
            break
    return problems


def webp_metadata(data):
    problems, pos = [], 12
    while pos + 8 <= len(data):
        kind = data[pos:pos + 4]
        if kind in (b"EXIF", b"XMP "):
            problems.append(kind.decode().strip() + " chunk")
        pos += 8 + int.from_bytes(data[pos + 4:pos + 8], "little") + (int.from_bytes(data[pos + 4:pos + 8], "little") & 1)
    return problems


def jpeg_metadata(data):
    return ["EXIF/XMP segment"] if b"Exif\0\0" in data[:65536] or b"http://ns.adobe.com/xap" in data[:65536] else []


def check_private(root, files, texts):
    problems = []
    for name in files:
        lower = name.lower()
        if lower.endswith((".png", ".jpg", ".jpeg", ".gif", ".webp")):
            data = (root / name).read_bytes()
            if lower.endswith(".png"):
                found = png_metadata(data) if data.startswith(b"\x89PNG") else []
            elif lower.endswith(".gif"):
                found = gif_metadata(data) if data[:3] == b"GIF" else []
            elif lower.endswith(".webp"):
                found = webp_metadata(data) if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else []
            else:
                found = jpeg_metadata(data)
            problems += [(name, 0, "private", "image metadata: " + item) for item in found]
            continue
        text = texts.get(name)
        if text is None:
            continue
        for number, line in enumerate(text.splitlines(), 1):
            for match in EMAIL.finditer(line):
                address = match.group(0)
                if not email_allowed(address, name):
                    problems.append((name, number, "private",
                                     f"email address {redact(address)}@***.{address.rsplit('.', 1)[1]}; use an example.invalid address"))
            for match in ATLASSIAN.finditer(line):
                if not FICTIONAL_TENANT.fullmatch(match.group(1)):
                    problems.append((name, number, "private",
                                     f"Atlassian tenant {redact(match.group(1))}***.atlassian.net; use a fictional tenant such as example"))
    return problems


# ---- driver ---------------------------------------------------------------------------

CHECKS = (check_links, check_versions, check_host, check_dictionary, check_private)


def lint(root):
    root = Path(root)
    files = tracked_files(root)
    texts = {name: text for name in files for text in [read_text(root, name)] if text is not None}
    problems = []
    for check in CHECKS:
        problems += check(root, files, texts)
    return problems


# ---- pre-push tag policy -----------------------------------------------------------------

TAG_PREFIX = "refs/tags/"
NUMBERED_TAG = re.compile(r"v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)")
POLICY = "AGENTS.md, Publication scope: push only numbered tags vMAJOR.MINOR.PATCH; never move or delete an existing tag"


def zero(sha):
    return not sha.strip("0")


def push_ref_problems(lines):
    """Check pre-push stdin lines `<local ref> <local sha> <remote ref> <remote sha>`."""
    problems = []
    for line in lines:
        fields = line.split()
        if len(fields) != 4 or not fields[2].startswith(TAG_PREFIX):
            continue
        _, local_sha, remote_ref, remote_sha = fields
        tag = remote_ref[len(TAG_PREFIX):]
        if zero(local_sha):
            problems.append(f"refusing to delete remote tag {tag}")
        elif not zero(remote_sha) and remote_sha != local_sha:
            problems.append(f"refusing to move existing remote tag {tag}")
        elif not NUMBERED_TAG.fullmatch(tag):
            problems.append(f"refusing tag {tag}: not a numbered vMAJOR.MINOR.PATCH tag")
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root (default: this checkout)")
    parser.add_argument("--pre-push-refs", action="store_true",
                        help="Check git pre-push stdin for tag deletes, moves and non-numbered tags")
    parser.add_argument("remote", nargs="*", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.pre_push_refs:
        problems = push_ref_problems(sys.stdin.read().splitlines())
        for problem in problems:
            print(f"pre-push: {problem}", file=sys.stderr)
        if problems:
            print(f"pre-push: {POLICY}", file=sys.stderr)
            return 1
        return 0
    problems = lint(args.root)
    for name, number, rule, message in problems:
        print(f"{name}:{number}: {rule}: {message}")
    if problems:
        print(f"\ndoc-lint: {len(problems)} problem(s)")
        return 1
    print("doc-lint: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
