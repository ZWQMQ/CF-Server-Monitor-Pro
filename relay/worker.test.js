import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import worker from './worker.js';

const TOKEN = 'test-token-0123456789abcdef';
const HASH = crypto.createHash('sha256').update(TOKEN).digest('hex');
const env = { RELAY_TOKEN_SHA256: HASH, ALLOWED_HOSTS: 'qyapi.weixin.qq.com' };
const base = 'https://relay.workers.dev';

test('health check responds ok', async () => {
  const res = await worker.fetch(new Request(`${base}/healthz`), env);
  assert.equal(res.status, 200);
});

test('forwards allowed POST target and keeps query', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let called = null;
  globalThis.fetch = async (url, init) => {
    called = { url, init };
    return new Response(JSON.stringify({ errcode: 0 }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };

  const body = JSON.stringify({ msgtype: 'text', text: { content: 'hello' } });
  const res = await worker.fetch(new Request(
    `${base}/${TOKEN}/https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body }
  ), env);

  assert.equal(res.status, 200);
  assert.equal(called.url, 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc');
  assert.equal(called.init.method, 'POST');
  assert.equal(new TextDecoder().decode(called.init.body), body);
  assert.equal(called.init.headers.get('content-type'), 'application/json');
});

test('rejects invalid token, non-POST, non-https and non-allowlisted hosts', async () => {
  const post = (path) => worker.fetch(new Request(`${base}${path}`, { method: 'POST', body: '{}' }), env);

  assert.equal((await post(`/wrong-token-0123456789/https://qyapi.weixin.qq.com/x`)).status, 403);
  assert.equal((await worker.fetch(new Request(`${base}/${TOKEN}/https://qyapi.weixin.qq.com/x`), env)).status, 405);
  assert.equal((await post(`/${TOKEN}/http://qyapi.weixin.qq.com/x`)).status, 400);
  assert.equal((await post(`/${TOKEN}/https://evil.example.com/x`)).status, 403);
  assert.equal((await post(`/${TOKEN}/https://127.0.0.1/x`)).status, 400);
});

test('rejects oversized payloads', async () => {
  const big = 'x'.repeat(65 * 1024);
  const res = await worker.fetch(new Request(
    `${base}/${TOKEN}/https://qyapi.weixin.qq.com/x`,
    { method: 'POST', body: big }
  ), env);
  assert.equal(res.status, 413);
});

test('returns 502 when upstream fetch fails', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => { throw new Error('network down'); };

  const res = await worker.fetch(new Request(
    `${base}/${TOKEN}/https://qyapi.weixin.qq.com/x`,
    { method: 'POST', body: '{}' }
  ), env);
  assert.equal(res.status, 502);
});
