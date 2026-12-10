# Rust runtime

Installations use this process-per-operation runtime. The JavaScript/GPUI panel
stays in place. REST reads use libcurl inside the executable; TWG keeps its CLI.
There is no daemon. A fresh installation stages the executable, verified asset
metadata and notices, and an executable `runtime/app-bridge.sh` forwarding shim.
See `jira-peek-bridge --help` and
`jira-peek-bridge manage --help`. Update, rollback, repair and cache commands
are in [MAINTENANCE.md](../docs/MAINTENANCE.md).

## Installation and distribution

For first installation, download all three files for your platform from the
same release into the source checkout's `.release-runtime` directory. Keep the
original filenames. The executable is your bootstrap; `manage install` verifies
and stages the bundle. Later Rust release updates download and verify assets
automatically.

| Platform | Executable filename |
| --- | --- |
| macOS Apple Silicon | `jira-peek-bridge-macos-aarch64` |
| macOS Intel | `jira-peek-bridge-macos-x86_64` |
| Linux arm64 | `jira-peek-bridge-linux-aarch64` |
| Linux x86_64 | `jira-peek-bridge-linux-x86_64` |

Each executable has a `.json` manifest and a `-NOTICES.txt` file. Staging checks
HTTPS, bounded downloads, SHA-256, source identity, version, architecture,
protocol and production build information. Missing, modified, fixture-enabled
or incompatible assets fail before replacement. These checks give integrity
against the trusted release manifest; assets are not signed or notarized.
`scripts/verify-release-assets.py` checks a downloaded set
([RELEASING.md](../RELEASING.md#runtime-assets)).

Release CI builds on macOS 15 and Ubuntu 22.04 for both architectures. Linux
uses system libcurl/TLS and glibc 2.35 or newer. Local acceptance on one OS does
not establish the compatibility matrix. No binary is committed to Git.

For an unpublished checkout or offline install, build the matching production
package first. You need Rust/Cargo (the pin is `RUST_VERSION` in `.github/workflows/ci.yml`), a C
compiler and libcurl development libraries; Linux also needs pkg-config.

```sh
python3 scripts/package-runtime.py
# Example for Apple Silicon; use the matching platform asset on other systems.
.release-runtime/jira-peek-bridge-macos-aarch64 manage doctor
.release-runtime/jira-peek-bridge-macos-aarch64 manage install --source-root "$PWD" --check --attach
```

The packager remaps source paths, writes `.release-runtime/`, uses the separate
`rust-backend/target/production` directory and never enables fixture features.
`--output /absolute/path` prepares assets for review. Doctor stays offline.

A prebuilt source or package install needs no Python, jq, curl or external SHA
tool. Python stays a developer dependency for packaging and tests. Git stays a
dependency for release updates. The executable links libcurl/TLS and libc.
Release downloads, setup and reader requests honor `CURL_CA_BUNDLE` (or
`SSL_CERT_FILE`) and `SSL_CERT_DIR`, keep certificate verification and allow
HTTPS-only downloads. Lifecycle commands need a 0.12.0 or newer executable.
After a rollback to a shell release, use the retained 0.10.0 or newer helper to
restore a Rust backup; historical helpers do not preserve executable modes.

## Runtime contract

- Directories passed to the bridge must be absolute. Success and errors are JSON
  on stdout. Reported operational errors keep exit status zero, as the shell
  adapter does. Lifecycle commands exit nonzero with sanitized diagnostics.
- Configuration is parsed as literal allowlisted assignments. `KEY_RE` is a
  retired key: accepted and ignored.
- REST uses libcurl in process with system TLS trust, HTTPS destinations, no
  redirects and bounded timeouts. Tokens stay out of subprocess arguments and
  environment. TWG runs its configured executable with argument arrays; REST
  never invokes it. The shell-only `CURL_BIN_PATH` override does not apply.
- `--build-info` reports protocol, version, architecture, libcurl/TLS versions
  and `fixtureTransport`. A production binary must report `false`.
- Connection namespaces, fingerprints, epochs, cache shapes and owner-token
  locks are compatible with the shell backend. Network calls hold no
  publication lock. TTL zero keeps responses in memory only.
- Rust projects fields, issues and metadata through its in-process JSON pipeline. Setup
  (`setup inspect|prepare|save|cancel`) verifies the account before activating
  settings. Coupled contracts: JP-021 to JP-035. Tests claim no native UI or
  live Jira verification.
- `discover` is a REST-only read (POST `/rest/api/3/search/jql`). My work needs an
  empty query. Text takes a literal phrase or an allowlisted key. The code and
  `rust-backend/tests` own the caps (query, token, page, response size). A 429
  returns `rate_limited` with a bounded `retryAfter`; the runtime never retries.
  TWG returns `discovery_unsupported`. Pages write no issue bodies or query caches.

## Testing

Run the whole local set with `python3 scripts/verify.py --release`; its `--list`
prints each stage and command. The suites under `rust-backend/tests` need a
production executable (`JIRA_PEEK_PRODUCTION_BINARY`) and a separate
fixture-enabled build; see the stage list and CI for the exact variables.
Prepare frozen historical sources with `scripts/prepare-lifecycle-fixtures.py`
outside the checkout. Benchmarks: `python3 benchmarks/bridge.py`; keep reports
outside this tree.

`fixture-http` lets `JIRA_PEEK_FIXTURE_HTTP` redirect transport only to an
IP-literal loopback endpoint. **Never use this test build with real
configuration.** Production ignores that variable and `JIRA_PEEK_FIXTURE_CA`.
Keep immutable copies of production and fixture executables; Cargo's default
output path is shared. Never rebuild an executable while a test uses it. All
fixtures use invented identities. Tests do not establish full parity for every
curl, netrc, TWG version or operating system.

## Remaining differences and acceptance gaps

- Native acceptance needs the exact host and backend under test. Current runs do
  not explain earlier host focus or render stalls and do not establish live Jira
  access. Check release CI and assets on the exact publication commit.
- libcurl and the shell's curl may differ in version or TLS provider. The
  netrc/proxy/TLS fixtures do not prove complete configuration compatibility.
- Older configuration files can still use the legacy `COLOR_THEME` values.
- Input files and REST JSON are capped at 64 MiB with serde's nesting limit. The
  shell has no input cap. Both bound projected output.
- TWG launches its CLI with that CLI's process behavior. The runtime adds no TWG
  timeout or output cap.
- The runtime writes only fixed sanitized failure diagnostics, not every shell
  diagnostic string.
- TTL-zero `fetchedAt` is the in-memory receipt time, not a file mtime.
