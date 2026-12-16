// WebSSH 扩展入口（SSH 引擎移植自 CloudSSH，见 src/webssh/engine）。
//
// 该文件属于下游扩展层，不修改上游业务逻辑；上游更新时尽量保持本文件独立。
// 路由：
//   GET /ssh/health     健康检查：功能开关 + SSH_SESSION DO 绑定状态（需管理员登录）
//   GET /ssh/ws         WebSocket 升级，转发给 SshSession Durable Object（需管理员登录）
//
// 开关（Worker vars，默认全部开启；显式设置为 false/0/off 时关闭）：
//   WEBSSH_ENABLED       总开关
//   WEBSSH_SFTP_ENABLED  SFTP 文件管理
//   WEBSSH_AI_ENABLED    AI 运维助手（功能预留）
//   WEBSSH_MCP_ENABLED   WebSSH 相关 MCP 工具

import { checkAuth, simpleAuthResponse } from '../middleware/auth.js';
import { loadSiteSettings } from '../utils/settings.js';
import { createNotFoundResponse, createSuccessResponse } from '../utils/errors.js';
import {
  deleteWebsshHost,
  deleteWebsshSnippet,
  listWebsshHosts,
  listWebsshSnippets,
  saveWebsshHost,
  saveWebsshSnippet
} from '../webssh/store.js';

const DO_NAME = 'sessions';

function isFlagOff(value) {
  if (value === false) return true;
  if (value === 0) return true;
  const text = String(value ?? '').trim().toLowerCase();
  return text === 'false' || text === '0' || text === 'off' || text === 'no' || text === 'disabled';
}

export function websshConfig(env = {}) {
  const enabled = !isFlagOff(env.WEBSSH_ENABLED);
  return {
    enabled,
    sftp: enabled && !isFlagOff(env.WEBSSH_SFTP_ENABLED),
    ai: enabled && !isFlagOff(env.WEBSSH_AI_ENABLED),
    mcp: enabled && !isFlagOff(env.WEBSSH_MCP_ENABLED)
  };
}

export function isWebsshPath(pathname) {
  return pathname === '/ssh' || pathname.startsWith('/ssh/');
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders }
  });
}

async function handleHealthCheck(env, config) {
  let durableObject = { configured: false, ok: false };
  if (env.SSH_SESSION) {
    try {
      const stub = env.SSH_SESSION.get(env.SSH_SESSION.idFromName(DO_NAME));
      const response = await stub.fetch(`https://ssh.internal/health`);
      let body = null;
      try {
        body = await response.json();
      } catch (_) {
        body = null;
      }
      durableObject = { configured: true, ok: response.ok && Boolean(body?.ok), ...(body || {}) };
    } catch (error) {
      durableObject = { configured: true, ok: false, error: String(error?.message || error) };
    }
  }
  return createSuccessResponse({
    ok: true,
    service: 'webssh',
    mode: 'ssh',
    flags: config,
    durable_object: durableObject
  });
}

async function readJsonBody(request) {
  try {
    const data = await request.json();
    return data && typeof data === 'object' ? data : null;
  } catch (_) {
    return null;
  }
}

async function handleWebsshApi(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname;
  if (!env.DB) return jsonResponse({ error: 'DB binding is not available', code: 500 }, 500);
  try {
    if (path === '/ssh/api/hosts' && method === 'GET') {
      return createSuccessResponse({ hosts: await listWebsshHosts(env.DB) });
    }
    if (path === '/ssh/api/hosts' && method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return jsonResponse({ error: '无效的 JSON 请求体', code: 400 }, 400);
      const result = await saveWebsshHost(env.DB, env, body);
      if (result.error) return jsonResponse({ error: result.error, code: 400 }, 400);
      return createSuccessResponse({ success: true, ...result });
    }
    const hostMatch = path.match(/^\/ssh\/api\/hosts\/(\d+)$/);
    if (hostMatch && method === 'DELETE') {
      const deleted = await deleteWebsshHost(env.DB, hostMatch[1]);
      if (!deleted) return jsonResponse({ error: 'not_found', code: 404 }, 404);
      return createSuccessResponse({ success: true });
    }
    if (path === '/ssh/api/snippets' && method === 'GET') {
      return createSuccessResponse({ snippets: await listWebsshSnippets(env.DB) });
    }
    if (path === '/ssh/api/snippets' && method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return jsonResponse({ error: '无效的 JSON 请求体', code: 400 }, 400);
      const result = await saveWebsshSnippet(env.DB, body);
      if (result.error) return jsonResponse({ error: result.error, code: 400 }, 400);
      return createSuccessResponse({ success: true, ...result });
    }
    const snippetMatch = path.match(/^\/ssh\/api\/snippets\/(\d+)$/);
    if (snippetMatch && method === 'DELETE') {
      const deleted = await deleteWebsshSnippet(env.DB, snippetMatch[1]);
      if (!deleted) return jsonResponse({ error: 'not_found', code: 404 }, 404);
      return createSuccessResponse({ success: true });
    }
    return createNotFoundResponse();
  } catch (error) {
    return jsonResponse({ error: String(error?.message || error), code: 400 }, 400);
  }
}

/**
 * 处理所有 /ssh 前缀请求。
 * - 独立的 /ssh 页面已移除，终端 UI 合并进管理后台的 CloudSSH 标签页
 * - /ssh/health 与 /ssh/ws 在 Worker 侧强制管理员鉴权
 * options.sys 仅供单元测试注入站点设置，生产调用可不传。
 */
export async function handleWebsshRequest(request, env, ctx, options = {}) {
  const config = websshConfig(env);
  if (!config.enabled) {
    return createNotFoundResponse();
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/ssh' || path === '/ssh/') {
    return createNotFoundResponse();
  }

  const sys = options.sys || await loadSiteSettings(env.DB);
  const authenticated = await checkAuth(request, env, sys);
  if (!authenticated) {
    return simpleAuthResponse();
  }

  if (path.startsWith('/ssh/api/')) {
    return handleWebsshApi(request, env, url);
  }

  if (path === '/ssh/health' && method === 'GET') {
    return handleHealthCheck(env, config);
  }

  if (path === '/ssh/ws' && method === 'GET') {
    const upgrade = String(request.headers.get('Upgrade') || '').toLowerCase();
    if (upgrade !== 'websocket') {
      return jsonResponse({ error: 'Expected WebSocket upgrade', code: 426 }, 426);
    }
    if (!env.SSH_SESSION) {
      return jsonResponse({ error: 'SSH_SESSION binding is not configured', code: 503 }, 503);
    }
    const stub = env.SSH_SESSION.get(env.SSH_SESSION.idFromName(DO_NAME));
    return stub.fetch(request);
  }

  return createNotFoundResponse();
}
