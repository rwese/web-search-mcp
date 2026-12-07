# Releases and self-updates

`wze-websearch` is distributed only as signed Forgejo release installs. npm is
**not** a publication channel: `package.json` is private, and the package is not
published. A self-owned release install is a versioned directory tree managed by
`scripts/install.sh` and `wze-websearch update`; only that install kind is
replaced in place. If the updater detects an existing npm installation, it
leaves it untouched and tells the user to reinstall from a signed release.

## Contract

- Version identity: git tag `vX.Y.Z`, package/executable `X.Y.Z`; only stable
  `MAJOR.MINOR.PATCH` releases are eligible.
- Target/asset: one portable `any` archive,
  `wze-websearch_<version>_any.tar.gz`, containing `wze-websearch/` with
  `dist/`, `node_modules/` (production, no optional/native deps), and
  `package.json`. Node.js >= 20 is required at runtime.
- Authentication: the release workflow signs `SHA256SUMS` with the dedicated
  SSH release key in the `file-release` namespace. The updater pins the public
  key in `src/update/trust.ts`, verifies the signature, then the archive
  checksum, then runs the staged executable's `--version`. A checksum alone
  would detect corruption, not a hostile publisher.
- Publication boundary: the release is created as a draft, every asset is
  uploaded, and the draft is published only after all assets verify. Published
  bytes for a version are immutable; a same-named asset with different bytes
  aborts the release. The draft lookup searches the release list by id, not by
  jq's exit status: jq 1.6 (Debian bookworm, the workflow container) exits 0 on
  empty input under `-e`, which made an empty selection look like an existing
  release and sent the script to `/releases/null/assets` (404) on the first
  publish of every version.
- Extraction: only regular files/directories under `wze-websearch/`; absolute
  paths, traversal, backslashes, links, and special files abort.

## Package manager

Development, CI, and every `package.json` script use **pnpm**, pinned to one
version by `packageManager` in `package.json` (`pnpm@11.25.0`); the release
workflow reads that field instead of hardcoding a version, so local, CI, and
release builds cannot drift. `pnpm-workspace.yaml` exists only to hold pnpm 11
settings — there is no `packages:` field and this is not a monorepo — and
`pnpm-lock.yaml` is the dev lockfile. Its `strictDepBuilds: false` keeps
unapproved dependency postinstall scripts a warning instead of the pnpm 11
default hard error (`ERR_PNPM_IGNORED_BUILDS`), which aborted the release
workflow at `pnpm install`; we intentionally do not run those scripts.

Container builds also use the integrity-pinned npm lockfile: `Dockerfile`
uses `npm ci` and `npm run build` without installing a second package manager.
See `docs/docker.md`; container updates require rebuilding the image.

The release staging step in `scripts/release.sh` runs
`npm ci --omit=dev`
inside the staging directory because the archive must contain a flat,
symlink-free `node_modules/`, and pnpm's linked store layout is rejected by the
archive contract. That is why `package-lock.json` is committed and must be
bumped with `package.json` (the pnpm lockfile does not record the project
version). Do not "fix" that `npm ci` to pnpm without changing the archive
layout and the updater's link rejection in the same change.

## Trust root

- Public key and principal: `.forgejo/allowed_signers` and
  `src/update/trust.ts` (`wze-websearch-release`).
- Private key: cold-at vault `wze-websearch/release-signing-key`, and Forgejo
  repository secret `RELEASE_SIGNING_KEY` (multiline private key). Read it with
  `gopass show -n wze-websearch/release-signing-key`; `gopass show -o` returns
  only the first line and stores an unusable secret.
- Publishing token: org secret `RELEASE_TOKEN`; falls back to the workflow
  token (`GITEA_TOKEN`) and fails with a `tea actions secrets create` hint when
  neither exists.

To rotate: add the new public key to both trust files, publish one release
signed with the new key, then remove the old key after installed clients have
had time to update. Never replace a published `SHA256SUMS`/archive with
different bytes.

## Cadence

Ship and publish in one turn; `main` must never carry a version that is not
published. When a change touches what users run (`src/`, `extensions/`,
`scripts/`, `package.json`, shipped docs) bump and release it immediately:

- breaking install/updater/CLI/MCP contract → major (`0.x`: still bump minor
  and say so in the tag notes)
- new capability → minor
- bug fix → patch
- comments, agent docs, tests, and CI-only plumbing do not bump on their own;
  fold them into the next release, or into the current turn's bump when they
  ride along with a shipped change

Steps 1–3 and 4 happen back to back: commit the bump, tag it, push both, and
watch the tag run publish. Do not push a bump and leave the tag for later, and
do not publish from a machine while CI can (a locally built archive fails the
later byte-identity check). Verify the published assets, then reinstall locally
with `scripts/install.sh` so the developer machine matches `main`.

## Release steps

1. Bump `package.json`, `package-lock.json`, and `src/version.ts` together in a
   reviewed commit; update the release notes.
2. Create a signed annotated tag: `git tag -s v0.8.0 -m "v0.8.0: ..."`.
3. Push the commit and tag.
4. The tag push runs `.forgejo/workflows/release.yml`. It checks out the exact
   annotated tag object, verifies its signature against
   `.forgejo/allowed_signers`, runs `pnpm validate`, builds the portable
   bundle, smoke-tests the executable extracted from the archive, writes
   `BUILDINFO.txt`, signs `SHA256SUMS`, uploads a draft, verifies every asset,
   and publishes.
5. A manual dispatch is verify-only by default; set `publish=true` to publish
   an already-verified tag. A publish-only retry must reuse the same tag and
   build, never a different commit.
6. Humans use the same entry point:
   `scripts/release.sh 0.8.0` (verify) or
   `scripts/release.sh 0.8.0 --publish`.

## OCI stable release channel

Story: operators can track the newest passing stable MCP image without deploying
untested main commits. `.forgejo/workflows/release.yml` serializes every stable
release in one concurrency group. The image job requires successful signed-tag
verification, all quality gates, and portable release publication first. It
builds `linux/amd64`, embeds OCI source/version/revision labels, then executes
`scripts/image-smoke.mjs` inside the actual hardened image: HTTP initialization,
`tools/list`, and `search` against an isolated synthetic backend.

Only after those gates does `scripts/publish-image.mjs` authenticate registry
readback, publish `git.void.cold.at/ai-factory/wze-websearch:vX.Y.Z`, and promote
that exact digest to `latest`. Existing version tags are never overwritten;
reruns fail closed. Existing latest version must be strictly older, preventing
old-tag reruns from rolling the channel backward. Registry errors fail closed.
The workflow mutex is required: do not run the publisher outside that workflow.
Only this workflow may write this package's version/channel refs.

The org `RELEASE_TOKEN` is the established ai-factory-bot release/package writer;
it is injected only into the publication step. No deployment credentials belong
in the image. Package visibility remains the existing org/repository policy.
Deployment readers need only anonymous public pull or a package-read-only token.

If publication fails after the immutable version push, do not delete the version
or move its source tag. Inspect the failed run and registry digest. Promotion
recovery requires a reviewed forward workflow change that verifies the existing
version digest/source/platform and all original gates before moving latest;
a normal rebuild/rerun intentionally cannot overwrite it. Until then the previous
latest remains the supported channel. Record the run, version and digest in the
operator rollout evidence. Never promote a release whose required job failed.

The signed source allowlist includes the existing MacBook signing identity
(`wese@nope.at`); this fixes the v0.9.0 verification failure without moving its
historical tag. Container self-updates remain disabled; the host watcher owns
pull/recreate and must preserve sessions. See `docs/docker.md`.

## Install layout

```
${XDG_DATA_HOME:-~/.local/share}/wze-websearch/install/
  install.json          self-owned marker (ownership evidence)
  current               active version (text, swapped atomically)
  previous              rollback version
  update.lock           exclusive updater lock
  update-check.stamp    last background check (throttles to one per 24 h)
  versions/<version>/   dist/, node_modules/, package.json
~/.local/bin/wze-websearch      wrapper, reads `current`
~/.local/bin/wze-websearch-mcp  wrapper, reads `current`
```

Wrappers avoid symlinks so Windows needs no elevation. `WZE_WEBSEARCH_INSTALL_ROOT`
and `WZE_WEBSEARCH_BIN_DIR` override the paths. The updater refuses containers,
read-only installs, unmarked paths, and npm installs; it never uses sudo.

## Updater surface

- `wze-websearch update --check` — 0 current, 10 update available, 1 error;
  `--json` emits the structured check.
- `wze-websearch update` — lock, re-read current version, refuse downgrades
  (unless `--allow-downgrade`), verify, stage, probe, swap, probe again, prune.
- `wze-websearch update --rollback` — swap to the recorded `previous` version
  after probing it.
- Background check — after CLI searches and `--doctor`, and once at MCP
  startup. TTY-independent: a headless host (MCP over stdio, CI) has no
  terminal to read a notice, so the helper applies a verified release itself
  under the same lock/signature/checksum/probe ordering as `update`. The
  running process keeps its old version until restart. Throttled to one check
  per 24 h per install root by `update-check.stamp` (the marker is written
  before the spawn, so a burst of MCP starts cannot race the release API).
  Silent on a failed check; one stderr line after an applied update, and one
  when an available update could not be applied. `WZE_WEBSEARCH_NO_UPDATE_CHECK=1`
  disables it, and the detached helper sets `WZE_WEBSEARCH_UPDATE_BACKGROUND=1`
  to avoid recursion.

## Recovering a stuck install

An install whose network budget is too strict cannot download its own fix: the
release client in that version aborts the archive transfer and `wze-websearch
update` fails before it can install the release that relaxes the budget. Do not
hand-edit the install root; run the release installer, which never consults the
installed updater:

```
WZE_WEBSEARCH_VERSION=0.8.2 bash scripts/install.sh
```

It fetches the assets with `curl`, verifies the pinned SSH signature and
`SHA256SUMS`, probes the extracted executable's version, and swaps `current`.
Confirm with `wze-websearch --version` and then `wze-websearch update` (which
reports `current`). A symlinked or stale `~/.local/bin` wrapper is not involved:
the wrapper reads `current` on every launch.

## Network budgets

- The release list keeps a 10 s budget; that is an API call, not a body.
- One asset download gets `max(60 s, size / 128 KiB/s)`, so the ~22 MB
  portable archive is not held to an API-call wall clock. Budgets live in
  `src/update/release.ts` (`downloadBudgetMs`).
- `fetchWithTimeout` (`src/infra/fetch-timeout.ts`) runs the response handler
  under the same abort signal as the request. An abort while streaming the
  body maps to the caller's timeout error, e.g.
  `timed out trying to download wze-websearch_0.8.1_any.tar.gz after 172712ms;
  retry the update, or reinstall from a signed release`, instead of escaping
  as a raw `AbortError` (`unexpected error: This operation was aborted`).
  Errors the handler raises itself pass through unchanged.

## Tests

`test/update/` covers SSHSIG verification, version ordering, archive traversal,
checksum failures, untrusted keys, lock contention, successful update,
downgrade refusal, and rollback. Updater tests build fixture tar archives and
sign them with a throwaway Ed25519 key; no network or external signer is used.
`test/update/release.test.ts` and `test/infra/fetch-timeout.test.ts` pin the
download budgets and the timeout mapping for both the request and the body-read
phase, using injected `fetch` fakes.
