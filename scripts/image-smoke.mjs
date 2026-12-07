// Run inside the production image; no external upstream or user data.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const data = await mkdtemp(`${tmpdir()}/wze-smoke-`);
const backend = createServer((req, res) => {
  assert.equal(new URL(req.url, 'http://localhost').pathname, '/search');
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ results: [{ title: 'Synthetic image smoke', url: 'https://example.invalid/smoke', content: 'Offline fixture' }] }));
});
await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
const child = spawn(process.execPath, ['dist/surfaces/mcp/mcp.js', '--http', '3000'], {
  env: { ...process.env, XDG_DATA_HOME: data, SEARXNG_URL: `http://127.0.0.1:${backend.address().port}`, WZE_WEBSEARCH_NO_UPDATE_CHECK: '1' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const client = new Client({ name: 'image-smoke', version: '1.0.0' });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { ready = (await fetch('http://127.0.0.1:3000/mcp')).status === 404; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'HTTP listener readiness');
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3000/mcp')));
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ['search']);
  const result = await client.callTool({ name: 'search', arguments: { query: 'synthetic image smoke' } });
  assert.notEqual(result.isError, true);
  assert.match(JSON.stringify(result), /Synthetic image smoke/);
  console.log('PASS: initialize, tools/list, search against synthetic backend');
} finally {
  await client.close();
  child.kill('SIGTERM');
  await new Promise(resolve => backend.close(resolve));
  await rm(data, { recursive: true, force: true });
}
