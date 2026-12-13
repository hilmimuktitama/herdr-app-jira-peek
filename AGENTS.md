# Agent rules

## Public data policy

- Never commit or push real Jira, company, customer or private personal data:
  issue keys and content, tenant URLs, identities, terminal output, logs,
  caches, configuration, credentials, screenshot metadata.
- Use entirely fictional data; never rename or blur a real record.
- Capture screenshots only with `docs/screenshots/capture.py` fixtures.
- Inspect the diff and new assets before you commit, and look at every new
  screenshot. `scripts/doc-lint.py` scans emails, tenants and image metadata;
  it does not replace your review.
- Never print credentials. Keep real local state outside the tree.

## Host names

This mod needs **herdr-app >= 0.1.10** (desktop host). **herdr-core** provides
`hc` and has an independent version; the installer needs `hc` on PATH with no
numeric minimum. Check `herdr-app --version` and `hc --version`, and name the
component with each version. Never report the minimum as 1.10.0, and never use
a core or TUI version to meet the app minimum.

## Publication scope

Preparing or committing a release does not authorize a push, a visibility
change, a GitHub release or a catalog submission. Follow the user's explicit
scope and [RELEASING.md](RELEASING.md). A public repository with the
`herdr-mod` topic is indexed automatically, so a visibility change can publish
the mod. Check existing releases, tags and topics before an authorized
publication. Push only reviewed branch commits and numbered tags. Never mirror-push.
Never move or delete an existing tag or release. The pre-push hook refuses tag
deletes, tag moves and unnumbered tags.

## Product direction

Keep Jira Peek simple, polished and helpful. Improve existing flows, reduce
choices, keep interactions consistent. Add complexity only for clear user
benefit. Keep council and delegates in scope. Deferred work stays stopped until
the user resumes it.

- Follow Herdr's theme, spacing and focus conventions. Keep familiar header
  actions compact. The three source icons keep 32px targets, tooltips and
  accessible names at every width where they appear. Keep **Filter** and
  **Search** visible because they distinguish local filtering from a Jira request.
- Prefer one reversible control for a two-way action. Keep focus on it and
  preserve unrelated draft edits. Put shortcut reminders in **More shortcuts**
  before adding another Help topic.
- Keep routine success local to the action: an inline checkmark for Copy key and
  Copy link, a pressed state while a copy runs, one compact footer cue for other
  copies, history and cache, and no pin confirmation. Reserve the bottom alert for
  errors, warnings and an actionable **Undo**; a plain text selection and
  Cmd/Ctrl+C stay silent, and the list's stale note stays in the collection strip.
  Alerts use the host theme, a short readable message and a clear **Dismiss**.

## How to work

- Keep testing off the user's active desktop. Use headless tests, mocked
  input and saved fixture images. Run interactive checks only in a separate
  desktop session or VM with independent input and clipboard. An isolated app
  home or PID-targeted event alone is insufficient. Do not move the pointer,
  send keys, activate windows or access the user's clipboard during QA.
  Apply this to delegates too. Report any native checks left unverified.

- Read [README.md](README.md), [RECIPE.md](RECIPE.md) and
  [docs/AGENT-GUIDE.md](docs/AGENT-GUIDE.md) before native changes. Keep
  uncommitted changes and revalidate the environment. Native checks: the
  [screenshot fixture](docs/screenshots/README.md); keep QA evidence outside
  the tree.
- Read [docs/FEATURE-DICTIONARY.md](docs/FEATURE-DICTIONARY.md) before behavior
  changes. Name the affected JP IDs. Update the dictionary and usage guidance in
  the same change.
- Before editing, run `python3 scripts/verify-plan.py --diff origin/main...HEAD`
  (or `--diff`) and read the matching rows in
  [RELIABILITY.md](docs/RELIABILITY.md#diff-triggered-reliability-checks).
- Run `python3 scripts/verify.py --fast` while iterating (not a release gate),
  `--full` before handoff, `--release` for release candidates.
- Rerun `scripts/mutation-check.py` when you add or remove a guard it lists.
  Add the missing regression; do not accept a survivor.
- Run `scripts/install-hooks.sh` once per clone; the hook is the only pre-push
  check. Read [CI.md](docs/CI.md) before you change CI. Never narrow the full
  gate.
- Unit tests and command dispatch do not prove native interaction or live Jira
  access. Report affected IDs, evidence and remaining gaps.
