/**
 * 通知中继 Worker：给只有 IPv6 出口的节点（如 UT dev）转发 HTTP 通知请求。
 *
 * 用法：POST https://<worker>/<token>/<目标完整 URL 去掉协议后>?...
 * 例：POST https://cfsm-notify-relay.<subdomain>.workers.dev/<token>/https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...
 *
 * 安全约束：
 * - token 放在路径第一段，只存 SHA-256 哈希（env.RELAY_TOKEN_SHA256），不落明文
 * - 只允许 POST
 * - 目标必须是 https，且 host 在 ALLOWED_HOSTS 白名单内
 * - 不转发到内网/回环地址（白名单本身已限制，这里再做一层兜底）
 */

const DEFAULT_ALLOWED_HOSTS = ['qyapi.weixin.qq.com'];
const MAX_BODY_BYTES = 64 * 1024;

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function getAllowedHosts(env) {
  const raw = String(env?.ALLOWED_HOSTS || '').trim();
  if (!raw) return new Set(DEFAULT_ALLOWED_HOSTS);
  return new Set(
    raw.split(',')
      .map(host => host.trim().toLowerCase())
      .filter(Boolean)
  );
}

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return true;
  }
  if (host.includes(':')) return true;
  return false;
}

async function handleRelay(request, env) {
  if (request.method !== 'POST') {
    return new Response('method not allowed', {
      status: 405,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }

  const expected = String(env?.RELAY_TOKEN_SHA256 || '').trim().toLowerCase();
  if (!expected) {
    return new Response('relay not configured', { status: 500 });
  }

  const url = new URL(request.url);
  const match = url.pathname.match(/^\/([A-Za-z0-9_-]{16,128})\/(.+)$/);
  if (!match) {
    return new Response('not found', { status: 404 });
  }

  const token = match[1];
  if ((await sha256Hex(token)) !== expected) {
    return new Response('forbidden', { status: 403 });
  }

  let target;
  try {
    target = new URL(match[2] + url.search);
  } catch (_) {
    return new Response('bad target', { status: 400 });
  }
  if (target.protocol !== 'https:') {
    return new Response('https only', { status: 400 });
  }
  if (target.username || target.password || isPrivateHost(target.hostname)) {
    return new Response('bad target', { status: 400 });
  }
  if (!getAllowedHosts(env).has(target.hostname.toLowerCase())) {
    return new Response('host not allowed', { status: 403 });
  }

  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return new Response('payload too large', { status: 413 });
  }
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) {
    return new Response('payload too large', { status: 413 });
  }

  const headers = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: 'POST',
      headers,
      body
    });
  } catch (error) {
    return new Response(JSON.stringify({
      error: 'upstream_fetch_failed',
      message: String(error?.message || error)
    }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  }

  const responseHeaders = new Headers();
  const upstreamType = upstream.headers.get('content-type');
  if (upstreamType) responseHeaders.set('content-type', upstreamType);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/healthz' && request.method === 'GET') {
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    return handleRelay(request, env);
  }
};
