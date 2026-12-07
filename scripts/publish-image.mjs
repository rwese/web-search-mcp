// Called only after signed release publication and image smoke gates, under the
// workflow-wide stable-release mutex. Never overwrite an immutable version tag.
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const image = 'git.void.cold.at/ai-factory/wze-websearch';
const version = process.env.VERSION;
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const revision = process.env.REVISION;
assert.match(revision, /^[a-f0-9]{40}$/);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
function exists(ref) {
  const r = spawnSync('docker', ['manifest', 'inspect', ref], { encoding: 'utf8' });
  if (r.status === 0) return true;
  if (/manifest unknown|no such manifest|manifest not found/i.test(r.stderr)) return false;
  throw new Error(`Cannot establish registry state for ${ref}: ${r.stderr}`);
}
assert.ok(!exists(`${image}:v${version}`), 'immutable version already exists; refusing rebuild/overwrite');
if (exists(`${image}:latest`)) {
  docker('pull', `${image}:latest`);
  const old = docker('image', 'inspect', `${image}:latest`, '--format', '{{index .Config.Labels "org.opencontainers.image.version"}}');
  assert.match(old, /^\d+\.\d+\.\d+$/);
  const a = version.split('.').map(Number), b = old.split('.').map(Number);
  const difference = a.map((n, i) => n - b[i]).find(n => n !== 0) ?? 0;
  assert.ok(difference > 0, `refusing stable channel downgrade or repeat: ${old} -> ${version}`);
}
const candidate = 'wze-websearch:candidate';
assert.equal(docker('image', 'inspect', candidate, '--format', '{{.Architecture}}'), 'amd64');
assert.equal(docker('image', 'inspect', candidate, '--format', '{{index .Config.Labels "org.opencontainers.image.version"}}'), version);
assert.equal(docker('image', 'inspect', candidate, '--format', '{{index .Config.Labels "org.opencontainers.image.source"}}'), 'https://git.void.cold.at/ai-factory/wze-websearch');
assert.equal(docker('image', 'inspect', candidate, '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}'), revision);
docker('tag', candidate, `${image}:v${version}`);
console.log(docker('push', `${image}:v${version}`));
// Resolve the authenticated registry readback, not a local tag or push log.
docker('pull', `${image}:v${version}`);
const digest = docker('image', 'inspect', `${image}:v${version}`, '--format', '{{index .RepoDigests 0}}');
assert.match(digest, /@sha256:[a-f0-9]{64}$/);
assert.equal(docker('image', 'inspect', `${image}:v${version}`, '--format', '{{.Id}}'), docker('image', 'inspect', candidate, '--format', '{{.Id}}'));
docker('tag', digest, `${image}:latest`);
console.log(docker('push', `${image}:latest`));
docker('pull', `${image}:latest`);
assert.equal(docker('image', 'inspect', `${image}:latest`, '--format', '{{.Id}}'), docker('image', 'inspect', candidate, '--format', '{{.Id}}'));
const remote = JSON.parse(docker('manifest', 'inspect', '--verbose', `${image}:latest`));
assert.equal(remote.Descriptor.digest, digest.split('@')[1], 'latest remote manifest differs from immutable version');
console.log(JSON.stringify({ image, version, revision, digest, platform: 'linux/amd64', channel: 'latest' }));
