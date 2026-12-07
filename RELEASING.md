# Releasing Jira Peek

This source targets the experimental version in `package.json`. Package and mod versions must match.
Never reuse an existing release tag, including `v0.4.0`. Keep mod ID `jira-peek`, installation owner `herdr-jira-peek`, and
installed runtime paths stable.

## Scope and publication

Preparation, committing, pushing, changing visibility, publishing a tag/release,
and catalog submission are separate actions. Follow the user's authorized
scope. Do not move or delete an existing tag or release as routine cleanup.
The published `v0.1.0` tag identifies the first public experimental release.
Leave it intact; choose an unused numbered tag for the next release. Never
silently publish old source under new release notes. Never run
`git push --mirror`; push only reviewed branch commits and numbered tags.

A public repository with the `herdr-mod` topic is eligible for automatic Herdr
catalog discovery. Check tags, releases, visibility and topics before publication,
and verify the public result afterward. Do not confuse eligibility with indexing.
No Pages site or separately distributed host binary is needed.

Keep AI-assisted/use-with-caution notices in the README, recipe and release notes.
Collaboration, pull requests, issue reports, feature requests and support are
closed for now. Disable **Issues**, **Pull requests** and **Discussions** in
GitHub repository settings before making it public, then read the settings back.
GitHub supports [disabling Issues](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/disabling-issues)
and [Pull requests](https://github.blog/changelog/2026-02-13-new-repository-settings-for-configuring-pull-request-access/).
Verify the private vulnerability-reporting route separately; retain the email
fallback in [SECURITY.md](SECURITY.md).

## Candidate checks

Review JP-001 through JP-046 in the [product dictionary](docs/FEATURE-DICTIONARY.md).
Keep the evidence matrix outside the published tree, reconcile implementation
and documentation in both directions, and record native/platform gaps.

1. Inspect the complete tree and reachable history for private data, including
   untracked files, images and metadata. Visually review screenshots. Use only
   entirely fictional fixtures; never ship configuration, credentials or caches.
   Retain the scanned commit/ref IDs and timestamp with QA evidence; local
   checkpoint refs can grow later. Recheck the exact publication commit.
2. Review scripts and hooks before running checks. From the repository root,
   run the whole local candidate set with one command:

   ```sh
   python3 scripts/verify.py --release
   ```

   `python3 scripts/verify.py --release --list` prints the stages and the
   `Not covered:` list; `--help` explains `--keep-going` and the tool
   requirements. A missing tool, a failed stage or a skipped test fails the
   run. It does not cover step 3 and does not replace the native fixture or CI.

   Run the complete CI sequence in `.github/workflows/ci.yml` on the exact
   candidate commit; a skipped prerequisite is not a pass. Keep the production
   target separate from fixture builds. Match CI's ShellCheck version. Check
   local documentation links and notices. The metadata check does not prove an
   existing tag points at this candidate.
3. Install into a fresh canonical absolute temporary app home with the matching
   production executable and `manage install --source-root ABS --app-home PATH --check`.
   Also exercise the retained Python compatibility installer. Verify bundle hashes and
   run the fictional runtime outside the source checkout. Exercise managed
   updates from the previous release: run `python3 scripts/package-runtime.py`, then
   `python3 scripts/check-old-updater.py --from vX.Y.Z` with the previous tag. It
   installs that release into a fresh temporary app home and updates it to this
   tree with that release's own, already published updater, which accepts only the
   `mods/jira-peek` file set it compiled in. Add or remove no file there; run it also
   for every older supported tag a change could touch. It needs network only to fetch
   the old runtime assets (`--asset-dir`, `--source-dir` and a local tag keep it offline).
   Also exercise historical 0.3.0, repeated updates,
   settings preservation and backup restore, including shell → Rust → shell → Rust.
   Retain the new helper when restoring old bundles: historical helpers copy files
   without executable modes and cannot safely restore a Rust backup. Verify separate configuration
   folders retain independent caches/epochs, same-folder aliases share state,
   and an update leaves old shared caches and unrelated settings untouched.
   Confirm the key example has no global or custom-host commands, and that
   conflicting layout IDs/toolbar targets are refused. Do not change the user's app.
4. Re-run affected native interactions after UI changes using the
   [isolated fixture](docs/screenshots/README.md). Unit tests and the native
   checker do not establish visual behavior, live Jira access, Linux GUI, or
   full accessibility. Verify repeated Pin → Unpin → Pin with native pointer
   interactions and a Copy issue as Markdown paste before release. Regenerate
   and inspect the fictional gallery after UI changes. Retain
   [known limitations](README.md#known-limitations).
   For terminal link previews, check the exact issue opens, Escape returns
   keyboard input to the source terminal, and the dock preserves its state.
   Check normal link handling before enable, for an unavailable route, and
   after disable. Record native coverage for local and remote terminals and
   for Cmd-click on macOS and Ctrl-click on Linux.
5. Commit only reviewed paths. Push the authorized branch commit, check visibility,
   and wait for all four CI targets (Linux/macOS, arm64/x86_64) on that exact commit.
   Only then run `python3 scripts/release.py --preflight --tag vX.Y.Z` from a
   clean worktree. It refuses an existing local or remote tag and prints the
   manual tag, push and draft-release commands. It also checks, offline and
   with `vX.Y.Z` simulated at HEAD, the updater snapshot and inventories; if
   it reports a stale snapshot, run `python3 tests/update_compat_test.py
   --regenerate --as-tag vX.Y.Z` and commit the result. Create the authorized numbered
   tag only after that preflight; the updater can distribute it immediately.
   Confirm the local tag resolves to that commit before pushing it
   (`test "$(git rev-parse HEAD)" = "$(git rev-parse 'vX.Y.Z^{commit}')"`).
   The tag push runs CI again and is the run that retains release assets.
6. Prepare a GitHub **draft pre-release** at the verified commit with the complete
   three-file runtime asset set from each of the four passing tag-run CI jobs. Use
   `gh release create --verify-tag --draft -R OWNER/REPO`; without `--verify-tag`,
   GitHub can create the tag from the default branch HEAD. Download and verify
   the assets with `scripts/verify-release-assets.py` before publishing. Inspect
   manifests, dependency notices, build type and checksums. Only publish after
   all twelve assets are present. Numbered tags become visible to the updater
   immediately; during any tag/assets visibility gap, installation fails safely
   and preserves the previous bundle. Do not replace already published assets.
   Enable **immutable releases** and a tag ruleset restricting updates and
   deletions on `v*` before the next release. Immutability applies only to
   future releases; the tag ruleset also protects existing `v*` tags.
   Immutability means a bad published asset cannot be replaced: publish a new
   patch and accept that the burnt version number stays unused.
   Create the GitHub **pre-release** from the verified tag. Include the changelog,
   requirements, installation/update commands, limitations, and AI-assisted and
   closed-intake notices. Link documents to the released source. Verify public
   links, source archive contents, installation from that archive, and settings.

## Later releases

Keep pending notes under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md). Select
an unused version and prepare it locally with
`python3 scripts/release.py --version X.Y.Z`; see `release.py --help` for what
it changes. Documents do not pin the current version; `scripts/doc-lint.py`
(part of `verify.py`) fails on a stale label. Repeat the checks above. Use
patches for compatible fixes and minors for new features or breaking changes
during 0.x; explain migrations. Never move a published tag to fix a mistake:
publish a new version.

Draft the GitHub release notes after the checks pass with
`python3 scripts/release.py --notes [VERSION]`. It never writes inside the
repository and never publishes. Write the headline and resolve every TODO line
with the checks you actually ran before you paste the text into the draft
pre-release.

Update-from policy: installed versions from `MIN_UPDATE_FROM` in
`scripts/release.py` (now 0.13.6) and later must update to a new release.
`tests/update_compat_test.py` enforces this. Older installs reinstall with the
install command. Do not remove legacy files for this reason. Raising
`MIN_UPDATE_FROM` is a breaking change: put it in the release notes.

The updater selects numbered `vMAJOR.MINOR.PATCH` tags, including pre-releases;
suffixed tags and branch tips are excluded. Version-only checks cannot identify
a private preview that shares a public version; its first public upgrade uses
the source installer explicitly, even if the reported versions already match.
Keep rollback compatible with retained user settings. CI stays read-only and
`package.json` stays `private: true`; this mod is not an npm package.

## Runtime assets

CI is read-only with respect to repository contents and releases. It retains
production runtime artifacts for review; it never tags or publishes. A tag run
always retains the four artifact sets. A `workflow_dispatch` run also retains
them, so the 12 files can be verified before a tag exists. Build locally with
`python3 scripts/package-runtime.py --output /absolute/evidence/assets`.
The installer consumes the exact numbered release’s binary, JSON manifest and
third-party notices for its platform. Download the four artifact sets with
`gh run download <run-id> -D /absolute/evidence/raw`, flatten them into one
directory, then run:

```sh
python3 scripts/verify-release-assets.py /absolute/evidence/assets
python3 scripts/verify-release-assets.py /absolute/evidence/assets --install-check
```

The verifier is offline: it checks all 12 manifests, sizes, checksums and the
shared source digest, and `--install-check` installs only the host platform
from `HEAD` with `manage install --check`. Verify published HTTPS downloads
after authorized publication. Assets are not independently signed or notarized.

The four runner labels follow the [GitHub runner matrix](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
The macOS 15 and Ubuntu 22.04 build baselines are deliberate; a successful newer
local host run alone cannot establish those minimum-platform builds.
