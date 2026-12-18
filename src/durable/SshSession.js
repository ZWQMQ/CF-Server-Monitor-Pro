// Durable Object: WebSSH 会话
//
// 每个 WebSocket 连接对应一条 SSH 会话。SSH 协议栈来自 CloudSSH
// （src/webssh/engine，协议实现见 CLOUDSSH-LICENSE / CLOUDSSH-NOTICE）。
//
// 连接流程：
//   1. 浏览器通过 WebSocket 连接 /ssh/ws（Worker 侧已完成管理员鉴权）
//   2. 前端发送 JSON 控制消息 { type: 'connect', host, port, username, authMethod, password, privateKey, cols, rows }
//   3. DO 通过 cloudflare:sockets 直连目标 SSH 服务器并启动 SSH 握手
//   4. 控制/状态消息用 JSON 文本帧；终端输出为二进制帧；终端输入为文本帧或二进制帧
//
// 凭据只在本次会话内存中使用，不写入 D1 / DO storage。
// 主机密钥指纹采用 TOFU：首次连接记录在 DO storage（key = known_host:<host>:<port>），后续不一致即阻断。

import { SSHConnection } from '../webssh/engine-dist/connection.js';
import { runSshExec } from '../webssh/engine-dist/exec.js';
import { checkHostResolved, isReservedHostname } from '../webssh/engine-dist/dns-check.js';
import { isRestrictedTcpPort } from '../webssh/engine-dist/tcp-port-policy.js';
import { isValidTunnelHostname, TunnelWebSocketStream } from '../webssh/engine-dist/tunnel-stream.js';
import { getWebsshHostWithSecret } from '../webssh/store.js';
import { websshConfig } from '../handlers/webssh.js';
import {
  TerminalContext,
  createAiState,
  resetAiState,
  resolveAiConfig,
  resolveAiConfirmation,
  runAiAgent,
  stopAiAgent
} from '../webssh/aiAgent.js';

const MAX_CONTROL_MESSAGE_CHARS = 64 * 1024;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function knownHostKey(host, port) {
  return `known_host:${host}:${port}`;
}

function normalizeHost(value) {
  let host = String(value ?? '').trim();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(text) {
  const binary = atob(String(text ?? ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function validateConnectPayload(raw) {
  if (!raw || typeof raw !== 'object') return { error: '无效的 connect 配置' };
  const host = normalizeHost(raw.host);
  if (!host || host.length > 255) return { error: '主机名无效' };
  const port = Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: '端口必须是 1-65535 的整数' };
  if (isRestrictedTcpPort(port)) return { error: `端口 ${port} 存在安全风险，已被禁止连接` };
  const username = String(raw.username ?? '').trim();
  if (!username || username.length > 128) return { error: '用户名无效' };
  const authMethod = raw.authMethod === 'publickey' || raw.authMethod === 'none' ? raw.authMethod : 'password';
  const password = typeof raw.password === 'string' ? raw.password : '';
  const privateKey = typeof raw.privateKey === 'string' ? raw.privateKey : '';
  if (authMethod === 'publickey' && !privateKey.trim()) return { error: 'publickey 认证缺少私钥' };
  if (authMethod === 'publickey' && privateKey.length > 64 * 1024) return { error: '私钥内容过大' };
  if (password.length > 4 * 1024) return { error: '密码过长' };
  const cols = Number.isInteger(raw.cols) && raw.cols >= 10 && raw.cols <= 2000 ? raw.cols : 100;
  const rows = Number.isInteger(raw.rows) && raw.rows >= 5 && raw.rows <= 2000 ? raw.rows : 30;
  const transportType = raw.transportType === 'cf_tunnel' ? 'cf_tunnel' : 'direct';
  const cfTunnelHost = String(raw.cfTunnelHost ?? '').trim()
    .replace(/^(https?|wss?):\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .toLowerCase();
  if (transportType === 'cf_tunnel' && !isValidTunnelHostname(cfTunnelHost)) {
    return { error: 'Cloudflare 隧道域名格式不正确，必须为有效的公开域名（例如 ssh.example.com）' };
  }
  const cfAccessClientId = String(raw.cfAccessClientId ?? '').trim();
  const cfAccessClientSecret = typeof raw.cfAccessClientSecret === 'string' ? raw.cfAccessClientSecret : '';
  return {
    config: {
      host, port, username, authMethod, password, privateKey, cols, rows,
      transportType, cfTunnelHost, cfAccessClientId, cfAccessClientSecret
    }
  };
}

export class SshSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.clients = new Map();
    this.connectedTotal = 0;
  }

  async fetch(request) {
    let url;
    try {
      url = new URL(request.url);
    } catch (_) {
      return jsonResponse({ error: 'Invalid request URL', code: 400 }, 400);
    }

    if (url.pathname === '/health' || url.pathname === '/ssh/health') {
      return jsonResponse({
        ok: true,
        service: 'webssh',
        mode: 'ssh',
        connections: this.clients.size,
        sessions: this.connectedTotal
      });
    }

    if (url.pathname === '/internal/exec' && request.method === 'POST') {
      return this.handleInternalExec(request);
    }

    const upgrade = String(request.headers.get('Upgrade') || '').toLowerCase();
    if (url.pathname === '/ssh/ws' && request.method === 'GET' && upgrade === 'websocket') {
      if (typeof WebSocketPair === 'undefined' || !this.state?.acceptWebSocket) {
        return jsonResponse({ error: 'WebSocket unavailable in this runtime', code: 501 }, 501);
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      this.clients.set(server, {
        connection: null,
        connecting: false,
        terminalContext: new TerminalContext(),
        terminalDecoder: new TextDecoder(),
        ai: createAiState(),
        aiRunSeq: 0,
        aiServer: null
      });
      this.sendJson(server, {
        type: 'status',
        event: 'ws_connected',
        message: 'WebSocket 已连接，请发送 connect 指令'
      });
      return new Response(null, { status: 101, webSocket: client });
    }

    return jsonResponse({ error: 'Not Found', code: 404 }, 404);
  }

  async webSocketMessage(ws, message) {
    const ctx = this.clients.get(ws);
    if (!ctx) return;

    if (typeof message === 'string' && message.length <= MAX_CONTROL_MESSAGE_CHARS && message.startsWith('{')) {
      let parsed = null;
      try { parsed = JSON.parse(message); } catch (_) {}
      if (parsed && typeof parsed === 'object' && parsed.type === 'connect') {
        if (ctx.connection || ctx.connecting) {
          this.sendError(ws, '已连接，请先断开再重新连接', 'already_connected');
          return;
        }
        await this.connect(ws, ctx, parsed);
        return;
      }
      if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string' && parsed.type.startsWith('sftp_')) {
        await this.handleSftpMessage(ws, ctx, parsed);
        return;
      }
      if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string' && parsed.type.startsWith('ai_')) {
        await this.handleAiMessage(ws, ctx, parsed);
        return;
      }
    }

    if (!ctx.connection) {
      this.sendError(ws, '尚未连接 SSH，请先发送 connect 指令', 'not_connected');
      return;
    }
    try {
      await ctx.connection.handleWebSocketMessage(message);
    } catch (error) {
      this.sendError(ws, `处理消息失败: ${error?.message || error}`, 'message_error');
    }
  }

  async connect(ws, ctx, raw) {
    if (!websshConfig(this.env).enabled) {
      this.sendError(ws, 'WebSSH 已关闭（WEBSSH_ENABLED=false）', 'webssh_disabled');
      return;
    }
    let source = raw;
    try {
      if (raw && raw.hostId !== undefined && raw.hostId !== null && raw.hostId !== '') {
        const hostId = Number(raw.hostId);
        if (!Number.isInteger(hostId) || hostId <= 0) throw new Error('hostId 无效');
        if (!this.env?.DB) throw new Error('DB binding is unavailable');
        const saved = await getWebsshHostWithSecret(this.env.DB, this.env, hostId);
        if (!saved) throw new Error('保存的主机不存在');
        if (saved.authMethod === 'password' && !saved.password) {
          throw new Error('该主机未保存密码，请手动填写凭据后连接');
        }
        if (saved.authMethod === 'publickey' && !saved.privateKey) {
          throw new Error('该主机未保存私钥，请手动填写私钥后连接');
        }
        source = { ...saved, cols: raw.cols, rows: raw.rows };
      }
    } catch (error) {
      this.sendError(ws, error?.message || String(error), 'host_lookup_failed');
      return;
    }
    const validated = validateConnectPayload(source);
    if (validated.error) {
      this.sendError(ws, validated.error, 'invalid_connect_config');
      return;
    }
    const config = validated.config;
    // 新的 SSH 连接重置 AI 对话上下文
    resetAiState(ctx);
    ctx.terminalContext.clear();
    ctx.terminalDecoder = new TextDecoder();
    ctx.ai = createAiState();
    ctx.aiServer = {
      name: raw.name || raw.hostName || raw.serverName || '',
      host: config.host,
      port: config.port,
      username: config.username,
      transport: config.transportType
    };
    // 仅供 AI execute_command 在 Worker 内存中创建新的 SSH exec 通道，不写入 D1/日志
    ctx.aiConfig = { ...config };
    ctx.connecting = true;
    try {
      this.sendJson(ws, {
        type: 'status',
        event: 'connecting',
        message: config.transportType === 'cf_tunnel'
          ? `正在通过 Cloudflare Tunnel 连接 ${config.cfTunnelHost} ...`
          : `正在连接 ${config.host}:${config.port}...`
      });

      let expectedFingerprint = null;
      try {
        const stored = await this.state?.storage?.get?.(knownHostKey(config.host, config.port));
        if (typeof stored === 'string' && stored.length > 0) expectedFingerprint = stored;
      } catch (_) {}

      const socket = await this.openTransport(config);

      const sink = {
        readyState: 1,
        send: (data) => {
          try {
            if (typeof data === 'string') {
              ctx.terminalContext.appendOutput(data);
            } else if (data instanceof ArrayBuffer) {
              ctx.terminalContext.appendOutput(ctx.terminalDecoder.decode(new Uint8Array(data), { stream: true }));
            } else if (ArrayBuffer.isView(data)) {
              ctx.terminalContext.appendOutput(ctx.terminalDecoder.decode(data, { stream: true }));
            }
          } catch (_) {}
          this.sendRaw(ws, data);
        },
        close: (code, reason) => {
          try { ws.close(code, reason); } catch (_) {}
        }
      };

      const connection = new SSHConnection(sink, socket, {
        ...config,
        expectedFingerprint,
        onHostKey: (info) => {
          try {
            const pending = this.state?.storage?.put?.(
              knownHostKey(config.host, config.port),
              info.fingerprint
            );
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
          } catch (_) {}
        }
      });
      ctx.connection = connection;
      this.connectedTotal += 1;
      connection.start();
    } catch (error) {
      ctx.connection = null;
      const message = error?.message || String(error);
      this.sendError(ws, `连接失败: ${message}`, 'connect_failed');
    } finally {
      ctx.connecting = false;
    }
  }

  async handleAiMessage(ws, ctx, msg) {
    const flags = websshConfig(this.env);
    if (msg.type === 'ai_start') {
      if (!ctx.connection) {
        this.sendJson(ws, { type: 'ai_error', message: 'SSH 终端尚未连接，请先连接后再使用 AI 助手' });
        this.sendJson(ws, { type: 'ai_done' });
        return;
      }
      void runAiAgent({
        ctx,
        env: this.env,
        ws,
        message: msg.message,
        mode: msg.mode,
        getFeatureFlags: () => flags,
        sendJson: (socket, payload) => this.sendJson(socket, payload),
        executeCommand: (command, timeoutMs, signal) => this.executeAiCommand(ctx, command, timeoutMs, signal)
      });
      return;
    }
    if (msg.type === 'ai_confirm') {
      resolveAiConfirmation(ctx, msg.id, msg.approved === true);
      return;
    }
    if (msg.type === 'ai_stop') {
      stopAiAgent(ctx);
      this.sendJson(ws, { type: 'ai_status', status: 'idle' });
      this.sendJson(ws, { type: 'ai_done' });
      return;
    }
    if (msg.type === 'ai_reset') {
      resetAiState(ctx);
      this.sendJson(ws, { type: 'ai_reset_done' });
      return;
    }
    if (msg.type === 'ai_status') {
      const config = resolveAiConfig(this.env);
      this.sendJson(ws, {
        type: 'ai_config_status',
        enabled: flags.ai,
        configured: config.configured,
        model: config.model || '',
        error: config.configured ? '' : (config.error || 'AI 运维助手尚未配置')
      });
    }
  }

  async executeAiCommand(ctx, command, timeoutMs, signal) {
    if (signal?.aborted) return { ok: false, output: '', exitCode: null, error: '任务已停止' };
    const config = ctx.aiConfig;
    if (!config) return { ok: false, output: '', exitCode: null, error: 'SSH 连接配置不可用' };
    if (!websshConfig(this.env).enabled) {
      return { ok: false, output: '', exitCode: null, error: 'WebSSH 已关闭' };
    }
    try {
      const socket = await this.openTransport(config);
      if (signal?.aborted) {
        try { socket.close?.(); } catch (_) {}
        return { ok: false, output: '', exitCode: null, error: '任务已停止' };
      }
      let expectedFingerprint = null;
      try {
        const stored = await this.state?.storage?.get?.(knownHostKey(config.host, config.port));
        if (typeof stored === 'string' && stored.length > 0) expectedFingerprint = stored;
      } catch (_) {}
      return await runSshExec(socket, {
        host: config.host,
        port: config.port,
        username: config.username,
        authMethod: config.authMethod,
        password: config.password,
        privateKey: config.privateKey,
        expectedFingerprint,
        execCommand: command,
        onHostKey: (info) => {
          try {
            const pending = this.state?.storage?.put?.(knownHostKey(config.host, config.port), info.fingerprint);
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
          } catch (_) {}
        }
      }, timeoutMs, signal);
    } catch (error) {
      return { ok: false, output: '', exitCode: null, error: error?.message || String(error) };
    }
  }

  async openTransport(config) {
    if (config.transportType === 'cf_tunnel') {
      const tunnelHost = String(config.cfTunnelHost || '').trim().toLowerCase()
        .replace(/^(https?|wss?):\/\//i, '')
        .replace(/\/.*$/, '')
        .replace(/:\d+$/, '');
      if (!tunnelHost) throw new Error('Cloudflare 隧道域名不能为空');
      if (!isValidTunnelHostname(tunnelHost)) {
        throw new Error('Cloudflare 隧道域名格式不正确，必须为有效的公开域名（例如 ssh.example.com）');
      }
      if (isReservedHostname(tunnelHost)) throw new Error('禁止连接内网或保留地址 (SSRF 防护)');
      const dnsCheck = await checkHostResolved(tunnelHost);
      if (dnsCheck.blocked) throw new Error(dnsCheck.reason || '目标主机解析到内网或保留地址');

      const headers = {
        Upgrade: 'websocket',
        Connection: 'Upgrade',
        'Sec-WebSocket-Version': '13'
      };
      if (config.cfAccessClientId) headers['CF-Access-Client-Id'] = config.cfAccessClientId;
      if (config.cfAccessClientSecret) headers['CF-Access-Client-Secret'] = config.cfAccessClientSecret;

      let response;
      try {
        response = await fetch(`https://${tunnelHost}/`, { headers, redirect: 'manual' });
      } catch (error) {
        throw new Error(`Cloudflare 隧道连接失败 (${tunnelHost}): ${error?.message || error}`);
      }
      if (response.status === 401 || response.status === 403) {
        const hasCredentials = Boolean(config.cfAccessClientId && config.cfAccessClientSecret);
        const detail = hasCredentials
          ? '已携带 Service Token，但访问被拒绝'
          : '未配置完整的 Service Token（CF Access Client ID / Client Secret）';
        throw new Error(`Cloudflare Zero Trust 访问被拒绝 (${response.status})：${detail}。请确认 Access 策略允许该 Service Token (Action: Service Auth)`);
      }
      if (response.status === 301 || response.status === 302) {
        throw new Error(`Cloudflare 隧道被重定向到认证页面 (${response.status})，请检查 Zero Trust Access 的 Service Token 配置`);
      }
      const tunnelWs = response.webSocket;
      if (!tunnelWs) {
        throw new Error(`Cloudflare 隧道未能升级为 WebSocket (HTTP ${response.status} ${response.statusText})`);
      }
      tunnelWs.accept();
      return new TunnelWebSocketStream(tunnelWs);
    }

    if (isReservedHostname(config.host)) throw new Error('禁止连接内网或保留地址 (SSRF 防护)');
    const dnsCheck = await checkHostResolved(config.host);
    if (dnsCheck.blocked) throw new Error(dnsCheck.reason || '目标主机解析到内网或保留地址');
    const { connect } = await import('cloudflare:sockets');
    const hostname = config.host.includes(':') ? `[${config.host}]` : config.host;
    const socket = connect({ hostname, port: config.port });
    await socket.opened;
    return socket;
  }

  async handleSftpMessage(ws, ctx, msg) {
    const id = msg.id;
    const connection = ctx.connection;
    if (!connection) {
      this.sendJson(ws, { type: 'sftp_error', id, message: '尚未连接 SSH' });
      return;
    }
    if (!websshConfig(this.env).sftp) {
      this.sendJson(ws, { type: 'sftp_error', id, message: 'SFTP 已关闭（WEBSSH_SFTP_ENABLED=false）' });
      return;
    }
    try {
      let result;
      switch (msg.type) {
        case 'sftp_list':
          result = await connection.sftpList(msg.path || '.');
          break;
        case 'sftp_stat':
          result = await connection.sftpStat(msg.path);
          break;
        case 'sftp_read': {
          const length = Math.min(Math.max(Number(msg.length) || 131072, 1), 262144);
          const offset = Math.max(Number(msg.offset) || 0, 0);
          const bytes = await connection.sftpRead(msg.path, offset, length);
          result = { data: bytesToBase64(bytes), length: bytes.length };
          break;
        }
        case 'sftp_write': {
          const bytes = base64ToBytes(msg.data || '');
          if (bytes.length > 262144) throw new Error('单次写入块过大（最大 256 KiB）');
          const offset = Math.max(Number(msg.offset) || 0, 0);
          result = await connection.sftpWrite(msg.path, offset, bytes);
          break;
        }
        case 'sftp_mkdir':
          result = await connection.sftpMkdir(msg.path);
          break;
        case 'sftp_delete':
          result = await connection.sftpRemove(msg.path);
          break;
        case 'sftp_rename':
          result = await connection.sftpRename(msg.from, msg.to);
          break;
        default:
          throw new Error(`未知的 SFTP 操作: ${msg.type}`);
      }
      this.sendJson(ws, { type: 'sftp_result', id, ...(result && typeof result === 'object' ? result : {}) });
    } catch (error) {
      this.sendJson(ws, { type: 'sftp_error', id, message: error?.message || String(error) });
    }
  }

  async handleInternalExec(request) {
    try {
      const flags = websshConfig(this.env);
      if (!flags.enabled || !flags.mcp) {
        return jsonResponse({ ok: false, error: 'WebSSH MCP 执行已被关闭' }, 403);
      }
      const body = await request.json();
      const hostId = Number(body?.hostId);
      const command = String(body?.command ?? '').trim();
      const timeoutMs = Math.min(Math.max(Number(body?.timeoutMs) || 30_000, 1000), 60_000);
      if (!Number.isInteger(hostId) || hostId <= 0) return jsonResponse({ ok: false, error: 'hostId 无效' }, 400);
      if (!command) return jsonResponse({ ok: false, error: 'command 不能为空' }, 400);
      if (command.length > 8192) return jsonResponse({ ok: false, error: 'command 过长（最多 8192 字符）' }, 400);
      if (!this.env?.DB) return jsonResponse({ ok: false, error: 'DB binding is unavailable' }, 500);
      const saved = await getWebsshHostWithSecret(this.env.DB, this.env, hostId);
      if (!saved) return jsonResponse({ ok: false, error: '主机不存在' }, 404);
      const validated = validateConnectPayload(saved);
      if (validated.error) return jsonResponse({ ok: false, error: validated.error }, 400);
      const config = validated.config;
      if (config.authMethod === 'password' && !config.password) {
        return jsonResponse({ ok: false, error: '该主机未保存密码，无法由 MCP 执行' }, 400);
      }
      if (config.authMethod === 'publickey' && !config.privateKey) {
        return jsonResponse({ ok: false, error: '该主机未保存私钥，无法由 MCP 执行' }, 400);
      }
      let expectedFingerprint = null;
      try {
        const stored = await this.state?.storage?.get?.(knownHostKey(config.host, config.port));
        if (typeof stored === 'string' && stored.length > 0) expectedFingerprint = stored;
      } catch (_) {}
      const socket = await this.openTransport(config);
      const result = await runSshExec(socket, {
        host: config.host,
        port: config.port,
        username: config.username,
        authMethod: config.authMethod,
        password: config.password,
        privateKey: config.privateKey,
        expectedFingerprint,
        execCommand: command,
        onHostKey: (info) => {
          try {
            const pending = this.state?.storage?.put?.(knownHostKey(config.host, config.port), info.fingerprint);
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
          } catch (_) {}
        }
      }, timeoutMs);
      return jsonResponse(result);
    } catch (error) {
      return jsonResponse({ ok: false, error: error?.message || String(error) }, 500);
    }
  }

  webSocketClose(ws) {
    const ctx = this.clients.get(ws);
    if (ctx) stopAiAgent(ctx);
    if (ctx?.connection) {
      try { ctx.connection.close(); } catch (_) {}
    }
    this.clients.delete(ws);
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }

  sendRaw(ws, data) {
    try { ws.send(data); } catch (_) {}
  }

  sendJson(ws, payload) {
    this.sendRaw(ws, JSON.stringify(payload));
  }

  sendError(ws, message, event) {
    this.sendJson(ws, { type: 'error', message, event });
  }
}
