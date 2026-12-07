import { afterEach, describe, expect, it, vi } from 'vitest';

const registry = vi.hoisted(() => ({
  immutable: false, latest: '', failure: false, architecture: 'amd64', calls: [] as string[][],
}));
vi.mock('node:child_process', () => ({
  spawnSync: (_cmd: string, args: string[]) => {
    if (registry.failure) return { status: 1, stderr: 'unauthorized' };
    const present = args.at(-1)?.endsWith(':latest') ? !!registry.latest : registry.immutable;
    return { status: present ? 0 : 1, stderr: present ? '' : 'manifest unknown' };
  },
  execFileSync: (_cmd: string, args: string[]) => {
    registry.calls.push(args);
    const format = args.at(-1) ?? '';
    if (args[0] === 'manifest') return JSON.stringify({ Descriptor: { digest: `sha256:${'b'.repeat(64)}` } });
    const values: Record<string, string> = {
      Architecture: registry.architecture,
      'image.version': args.includes('wze-websearch:candidate') ? '0.9.1' : registry.latest,
      'image.source': 'https://git.void.cold.at/ai-factory/wze-websearch',
      'image.revision': 'a'.repeat(40),
      RepoDigests: `git.void.cold.at/ai-factory/wze-websearch@sha256:${'b'.repeat(64)}`,
      '.Id': 'image-id',
    };
    return Object.entries(values).find(([key]) => format.includes(key))?.[1] ?? '';
  },
}));
afterEach(() => {
  vi.unstubAllEnvs(); vi.resetModules();
  Object.assign(registry, { immutable: false, latest: '', failure: false, architecture: 'amd64', calls: [] });
});
async function publish() {
  vi.stubEnv('VERSION', '0.9.1'); vi.stubEnv('REVISION', 'a'.repeat(40));
  // Executable workflow entry point, deliberately exercised as a subprocess module.
  // @ts-expect-error JavaScript executable has no declaration file.
  return import('../../scripts/publish-image.mjs');
}
describe('stable image publication', () => {
  it('publishes the immutable version before latest', async () => {
    await publish();
    expect(registry.calls.filter(a => a[0] === 'push').map(a => a[1])).toEqual([
      'git.void.cold.at/ai-factory/wze-websearch:v0.9.1',
      'git.void.cold.at/ai-factory/wze-websearch:latest',
    ]);
  });
  it.each(['0.9.1', '0.10.0', '1.0.0'])('rejects repeat or downgrade from %s', async old => {
    registry.latest = old;
    await expect(publish()).rejects.toThrow('refusing stable channel downgrade or repeat');
    expect(registry.calls.some(a => a[0] === 'push')).toBe(false);
  });
  it('refuses immutable overwrite', async () => {
    registry.immutable = true;
    await expect(publish()).rejects.toThrow('immutable version already exists');
  });
  it('fails closed on registry errors', async () => {
    registry.failure = true;
    await expect(publish()).rejects.toThrow('Cannot establish registry state');
  });
  it('rejects the wrong platform', async () => {
    registry.architecture = 'arm64';
    await expect(publish()).rejects.toThrow();
    expect(registry.calls.some(a => a[0] === 'push')).toBe(false);
  });
});
