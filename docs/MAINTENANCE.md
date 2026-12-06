# Maintaining Jira Peek

This page holds the update, rollback, repair, cache, and uninstall details kept
out of the main README. The [README](../README.md) covers installation and daily
use.

## Update

Version 0.13.6 and newer use the bundled executable and update in place. For
0.13.5 and earlier, see [older installations](#older-installations). From the
installed `mods/jira-peek` directory:

```sh
runtime/jira-peek-bridge manage update --check  # report availability
runtime/jira-peek-bridge manage update          # install newest numbered release
```

`update --check` also records the newest numbered release in
`data/jira-peek/latest-release.json` (`latest`, `checked`). The Options footer
reads this file to show `Update available: <version>`. Nothing checks
automatically, and a failed write does not fail the command. The line may be
stale until you run `--check` again.

Without changing directories:

```sh
"${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/jira-peek/runtime/jira-peek-bridge" manage update
```

The installed executable targets its own app home; `--app-home` overrides it.
`manage --help` lists the lifecycle commands and options.

- The updater needs Git. It selects the highest numbered release tag
  (including GitHub prereleases), validates the source and assets, and runs the
  native checker before replacement. These checks are not a release signature
  or a security audit.
- `--version VERSION` selects a numbered release. A downgrade also needs
  `--allow-downgrade`. Keep a compatible newer executable or source package
  before restoring a bundle that lacks these commands.
- A release update may prepare `main-jira-peek` without switching to it; select
  the printed layout once.
- REST lifecycle commands and in-app setup need no Python, jq, curl CLI or
  external SHA tooling. Rollback and repair work offline.

**Same-version private preview?** Availability checks cannot distinguish it.
Use the complete new release package and its Rust
`manage install --source-root ABS --update --check` command once.

Managed updates replace only `mods/jira-peek`; `data/jira-peek` settings,
credentials, and caches are preserved. Updates refuse symlinks and edited or
unmanaged files, apart from Herdr's generated editor files. If an interrupted
replacement leaves the active bundle missing, rerunning the source installer
with `--update` can restore the recorded backup when it validates. If recovery
fails, inspect the reported state before retrying. Availability checks do not
perform recovery. No background updater is installed. Runtime internals are in
the [runtime guide](../rust-backend/README.md).

## Rollback

Use the exact backup name printed by the installer:

```sh
runtime/jira-peek-bridge manage rollback .jira-peek-backup-012345abcdef --check
```

Rollback works offline and does not need Git. It restores only the mod bundle and
preserves current settings, credentials, and caches; it does not restore personal
toolbar or layout files. Keep the source checkout if the older bundle lacks the
helper.

## Repair the toolbar

`manage integration diagnose` reports the bundle, layout, toolbar, panel ID and
next action; it does not prove rendering. From the installed mod directory:

```sh
runtime/jira-peek-bridge manage integration diagnose
runtime/jira-peek-bridge manage integration diagnose --layout YOUR_LAYOUT
runtime/jira-peek-bridge manage integration repair --layout YOUR_LAYOUT
```

Diagnosis without a layout inspects the active layout; repair defaults to `main`.
Pass the original source layout, not its generated copy. Output reports managed,
personal or missing configuration, and names a generated copy's recorded stock
origin beside the current `herdr-app` version. Repair replaces a generated
toolbar that is byte-identical to an earlier Jira Peek's output for the current
stock toolbar (`LEGACY_TOGGLES`; prints `Updated`). It preserves every other
conflicting personal file, changes nothing and returns `personal_integration_detected`.
Select the printed layout when repair succeeds. Manual steps, compatible
toolbars and the Python-era flags for 0.11.0 and earlier are in the
[toolbar guide](PANEL-INTEGRATION.md). The installed copy is at
`mods/jira-peek/docs/PANEL-INTEGRATION.md`; a Rust update run by a lifecycle that
predates it may omit that file, so use the online copy.

## Cache

Each configuration folder has its own disk cache and connection epoch.
**Options → Connection → Clear cache** clears that folder's cache and panel
memory, then reconnects; credentials and preferences remain. Low-level
maintenance can run `runtime/jira-peek-bridge manage clear-cache --state-dir
ABSOLUTE_NAMESPACE` for one initialized directory below `state/connections`;
it refuses the shared state root. The former shared
cache under `data/jira-peek/state/cache` may retain issue data and is not removed
automatically; close all copies before removing it. See
[SECURITY.md](../SECURITY.md).

## Older installations

Updating from 0.13.5 and earlier is no longer guaranteed (0.12.0 to 0.13.5 stopped
updating once `eraser.svg` joined the file set). Reinstall with the install command
from a newer release, adding `--update`. Reinstall with the
install steps in the [usage guide](USAGE.md). The Python helpers remain and may
still work. From the old
installed mod directory, use `python3 runtime/update-app.py --check`, then
`python3 runtime/update-app.py` when ready. From an old source checkout, use
`python3 scripts/update-app.py`. This transition retains the old helper's Python,
Git and validation dependencies; it downloads the new release's compatibility
installer. Once on 0.12.0, use the Rust commands above.

The legacy Python **setup** helper needs curl/libcurl 7.84.0+ to read its quoted
credential files. The 0.12.0 Rust setup and reader support the older system
libcurl on Ubuntu 22.04; upgrading does not require rerunning legacy setup.

You can instead download the full source and assets and use the Rust
`manage install --source-root ABS --update --check` command. Retain the new
executable or source package before downgrading: older bundles may not contain
Rust lifecycle commands. For a shell-era rollback, use a retained 0.10.0+ helper
to restore a Rust backup so executable permissions survive.

## Terminal link previews

On **herdr-app 0.1.17 or newer**, enable Cmd/Ctrl-click previews for one existing
Jira Peek connection. Use the installed `jira-peek-bridge` and the absolute
folder that contains the connection's `config.sh`.

```sh
jira_peek_app_home=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
jira_peek_bridge="$jira_peek_app_home/mods/jira-peek/runtime/jira-peek-bridge"
"$jira_peek_bridge" manage terminal-links enable --config-dir /absolute/path/to/connection
```

Cmd-click on macOS or Ctrl-click on Linux opens an allowlisted Jira browse URL
in a separate Peek reader. Escape returns to the terminal. The dock keeps its
selection, filter, and pin. This integration uses the selected local connection
even for URLs printed by a remote terminal. Other sites, disallowed projects,
and unavailable routes use Herdr's usual link behavior.

Herdr adds the companion `jira-peek-terminal-links` to a personal layout when
it discovers it. Use a personal layout for this feature. Edit its root
`link_handlers` list to manage the order or remove it from that layout.

```sh
"$jira_peek_bridge" manage terminal-links disable
```

Disable before binding a different connection or removing Jira Peek. Normal
Peek upgrades keep the binding. The companion requires a Peek version that
supports preview routing. The disable command validates ownership and preserves
personal layouts and edited or unrelated files. A remaining companion name in
a layout has no effect after removal.

## Uninstall

To uninstall:

1. Disable any terminal link preview integration, then switch to the original
   layout and close all Peek copies.
2. Review the generated `<layout>-jira-peek` layout and generated toolbar
   (`tabs-jira-peek` for stock `tabs`; `<source-layout>-tabs-jira-peek` for a
   personal toolbar clone). Preserve personal edits and check whether other
   layouts reference the toolbar; delete only files you no longer need.
3. Remove any shortcut you added, `mods/jira-peek`, and review
   `.jira-peek-backup-*`.
4. For a manual integration, retarget the tabs block back to `tabs` or its
   original toolbar, then remove the Peek block.
5. Remove `HERDR_APP_HOME/data/jira-peek` only to delete locally saved setup
   credentials, configuration, preferences, and caches; external configuration,
   TWG state, terminal history, clipboard, and backups need separate handling.
   Deletion is not secure erasure. See [SECURITY.md](../SECURITY.md) and the
   [toolbar guide](PANEL-INTEGRATION.md).
