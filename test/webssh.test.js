import assert from 'node:assert/strict';
import test from 'node:test';

import { generateToken } from '../src/middleware/auth.js';
import { websshConfig, isWebsshPath, handleWebsshRequest } from '../src/handlers/webssh.js';
import { SshSession } from '../src/durable/SshSession.js';
import { SSHConnection } from '../src/webssh/engine-dist/connection.js';
import { WEBSSH_MCP_TOOLS, executeWebsshMcpTool } from '../src/webssh/mcpTools.js';
import { normalizeWebsshHostInput, encryptWebsshSecret, decryptWebsshSecret } from '../src/webssh/store.js';
import { normalizeServerPermissions, getServerPermission, hasAnyServerPermission, isScopedToken } from '../src/services/serverPermissions.js';
import { renderAiMarkdown } from '../src/frontend/utils/aiMarkdown.js';
import { AI_AUTO_APPROVE_MS, createAutoApprovalState, getAutoApprovalState } from '../src/frontend/utils/aiAutoApproval.js';
import { isBlockedCommand, needsConfirmation } from '../src/webssh/aiSafety.js';
import { createAiState, runAiAgent, resolveAiConfirmation, TerminalContext } from '../src/webssh/aiAgent.js';

const JWT_SECRET = 'webssh-test-secret-0123456789abcdef';
const API_SECRET = 'webssh-test-api-secret';
const SYS = { jwt_secret: JWT_SECRET };

function makeEnv(extra = {}) {
  return {
    WEBSSH_ENABLED: 'true',
    API_SECRET,
    ...extra
  };
}

async function authHeaders(env = makeEnv()) {
  const token = await generateToken(env, SYS);
  return { Authorization: `Bearer ${token}` };
}

test('websshConfig: 默认全部开启，显式 false 关闭', () => {
  assert.deepEqual(websshConfig({}), { enabled: true, sftp: true, ai: true, mcp: true });

  const all = websshConfig({
    WEBSSH_ENABLED: 'true',
    WEBSSH_SFTP_ENABLED: 'true',
    WEBSSH_AI_ENABLED: '1',
    WEBSSH_MCP_ENABLED: 'on'
  });
  assert.deepEqual(all, { enabled: true, sftp: true, ai: true, mcp: true });

  const masterOff = websshConfig({ WEBSSH_ENABLED: 'false' });
  assert.deepEqual(masterOff, { enabled: false, sftp: false, ai: false, mcp: false });

  const partialOff = websshConfig({ WEBSSH_SFTP_ENABLED: 'false', WEBSSH_MCP_ENABLED: 'off' });
  assert.deepEqual(partialOff, { enabled: true, sftp: false, ai: true, mcp: false });
});

test('isWebsshPath: 只匹配 /ssh 及其子路径', () => {
  assert.equal(isWebsshPath('/ssh'), true);
  assert.equal(isWebsshPath('/ssh/'), true);
  assert.equal(isWebsshPath('/ssh/health'), true);
  assert.equal(isWebsshPath('/sshin'), false);
  assert.equal(isWebsshPath('/api/ssh'), false);
});

test('/ssh 关闭时返回 404，不接触数据库', async () => {
  const env = { WEBSSH_ENABLED: 'false' };
  const response = await handleWebsshRequest(new Request('https://example.com/ssh'), env);
  assert.equal(response.status, 404);
});

test('独立 /ssh 页面已移除，未登录访问接口返回 401', async () => {
  const env = makeEnv();
  const page = await handleWebsshRequest(
    new Request('https://example.com/ssh'),
    env,
    {},
    { sys: SYS }
  );
  assert.equal(page.status, 404);

  const headers = await authHeaders(env);
  const authedPage = await handleWebsshRequest(
    new Request('https://example.com/ssh', { headers }),
    env,
    {},
    { sys: SYS }
  );
  assert.equal(authedPage.status, 404);

  const health = await handleWebsshRequest(
    new Request('https://example.com/ssh/health'),
    env,
    {},
    { sys: SYS }
  );
  assert.equal(health.status, 401);
});

test('/ssh 健康检查在已登录时可用', async () => {
  const env = makeEnv();
  const headers = await authHeaders(env);
  const response = await handleWebsshRequest(
    new Request('https://example.com/ssh/health', { headers }),
    env,
    {},
    { sys: SYS }
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'webssh');
});

test('/ssh/health 返回开关与 DO 状态', async () => {
  const env = makeEnv({
    SSH_SESSION: {
      idFromName: (name) => name,
      get: () => ({
        fetch: async () => new Response(JSON.stringify({
          ok: true,
          service: 'webssh',
          mode: 'skeleton',
          connections: 0,
          sessions: 0
        }), { headers: { 'Content-Type': 'application/json' } })
      })
    }
  });
  const headers = await authHeaders(env);
  const response = await handleWebsshRequest(
    new Request('https://example.com/ssh/health', { headers }),
    env,
    {},
    { sys: SYS }
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.flags.enabled, true);
  assert.equal(body.durable_object.configured, true);
  assert.equal(body.durable_object.ok, true);
});

test('/ssh/ws 非 WebSocket 升级返回 426', async () => {
  const env = makeEnv();
  const headers = await authHeaders(env);
  const response = await handleWebsshRequest(
    new Request('https://example.com/ssh/ws', { headers }),
    env,
    {},
    { sys: SYS }
  );
  assert.equal(response.status, 426);
});

test('SshSession DO 健康检查', async () => {
  const durable = new SshSession({}, {});
  const response = await durable.fetch(new Request('https://ssh.internal/health'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'webssh');
  assert.equal(body.mode, 'ssh');
});

test('SSHConnection 控制消息 ping 回复 pong', async () => {
  const sent = [];
  const connection = new SSHConnection(
    { send: (data) => sent.push(data) },
    { readable: null, writable: null },
    { host: '127.0.0.1', port: 22, username: 'root' }
  );
  await connection.handleWebSocketMessage(JSON.stringify({ type: 'ping', id: 'abc' }));
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0]), { type: 'pong', id: 'abc' });
});

test('SshSession 拒绝无效或受限的 connect 配置', async () => {
  const sent = [];
  const durable = new SshSession({}, {});
  await durable.connect(
    { send: (data) => sent.push(data) },
    { connection: null, connecting: false },
    { host: '', port: 22, username: 'root' }
  );
  assert.match(String(sent[0]), /invalid_connect_config/);

  const sentPort = [];
  await durable.connect(
    { send: (data) => sentPort.push(data) },
    { connection: null, connecting: false },
    { host: '203.0.113.10', port: 80, username: 'root', authMethod: 'password', password: 'x' }
  );
  assert.match(String(sentPort[0]), /invalid_connect_config/);
});

test('凭据加解密与主机输入归一化', async () => {
  const env = { API_SECRET: 'unit-test-secret-for-webssh' };
  const encrypted = await encryptWebsshSecret(env, { password: 'p@ss', privateKey: '' });
  assert.ok(encrypted && encrypted.length > 20);
  const decrypted = await decryptWebsshSecret(env, encrypted);
  assert.equal(decrypted.password, 'p@ss');

  const invalid = normalizeWebsshHostInput({ host: '', port: 22, username: 'root' });
  assert.ok(invalid.error);
  const valid = normalizeWebsshHostInput({
    host: '[2001:db8::1]', port: 22, username: 'root', authMethod: 'password', password: 'x', name: ''
  });
  assert.equal(valid.host, '2001:db8::1');
  assert.equal(valid.name, 'root@2001:db8::1');
});

test('Cloudflare Tunnel 主机配置归一化与校验', () => {
  const missingTunnel = normalizeWebsshHostInput({
    host: '10.0.0.5', port: 22, username: 'root', transportType: 'cf_tunnel', cfTunnelHost: ''
  });
  assert.ok(missingTunnel.error);

  const tunnel = normalizeWebsshHostInput({
    host: '10.0.0.5', port: 22, username: 'root', transportType: 'cf_tunnel',
    cfTunnelHost: 'https://SSH.Example.com/some/path', cfAccessClientId: 'cid', cfAccessClientSecret: 'sec'
  });
  assert.equal(tunnel.transportType, 'cf_tunnel');
  assert.equal(tunnel.cfTunnelHost, 'ssh.example.com');
  assert.equal(tunnel.cfAccessClientId, 'cid');
  assert.equal(tunnel.cfAccessClientSecret, 'sec');

  const direct = normalizeWebsshHostInput({
    host: '203.0.113.10', port: 22, username: 'root', cfTunnelHost: 'ssh.example.com'
  });
  assert.equal(direct.transportType, 'direct');
  assert.equal(direct.cfTunnelHost, '');
});

test('WebSSH MCP 工具定义与开关检查', async () => {
  const execTool = WEBSSH_MCP_TOOLS.find((tool) => tool.name === 'webssh_exec' && tool.requiresFullScope === true);
  assert.ok(execTool);
  assert.deepEqual(execTool.inputSchema.required, ['command']);
  assert.ok(execTool.inputSchema.properties.serverId);
  assert.ok(WEBSSH_MCP_TOOLS.find((tool) => tool.name === 'webssh_list_hosts' && tool.requiresFullScope === false));
  await assert.rejects(
    () => executeWebsshMcpTool('webssh_exec', { hostId: 1, command: 'uptime' }, { env: { WEBSSH_ENABLED: 'false' } }),
    /未启用/
  );
  await assert.rejects(
    () => executeWebsshMcpTool('webssh_exec', { hostId: 1, command: 'uptime' }, { env: { WEBSSH_MCP_ENABLED: 'false' } }),
    /MCP 工具已关闭/
  );
});

test('DO internal exec 拒绝无效参数', async () => {
  const durable = new SshSession({}, {});
  const response = await durable.handleInternalExec(new Request('https://ssh.internal/internal/exec', {
    method: 'POST',
    body: JSON.stringify({ hostId: 0, command: 'id' })
  }));
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.ok, false);
});

test('/ssh/api 状态变更接口的 CSRF 防护', async () => {
  const env = makeEnv();
  const token = await generateToken(env, SYS);
  const cookieHeaders = { Cookie: `cfsm_auth=${token}` };
  const body = JSON.stringify({ name: 'x', host: '127.0.0.1', port: 22, username: 'root' });

  // 跨站 Origin 仅凭 Cookie -> 403
  const crossSite = await handleWebsshRequest(new Request('https://example.com/ssh/api/hosts', {
    method: 'POST',
    headers: { ...cookieHeaders, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body
  }), env, {}, { sys: SYS });
  assert.equal(crossSite.status, 403);

  // 同源但非 JSON Content-Type -> 415
  const badType = await handleWebsshRequest(new Request('https://example.com/ssh/api/hosts', {
    method: 'POST',
    headers: { ...cookieHeaders, Origin: 'https://example.com', 'Content-Type': 'text/plain' },
    body
  }), env, {}, { sys: SYS });
  assert.equal(badType.status, 415);

  // 跨站但携带有效 Bearer JWT -> 允许进入业务处理（无 DB 时返回 500 而不是 403）
  const bearer = await authHeaders(env);
  const crossSiteBearer = await handleWebsshRequest(new Request('https://example.com/ssh/api/hosts', {
    method: 'POST',
    headers: { ...bearer, Origin: 'https://admin.example', 'Content-Type': 'application/json' },
    body
  }), env, {}, { sys: SYS });
  assert.equal(crossSiteBearer.status, 500);
});

test('/ssh/ws 拒绝跨站 Origin', async () => {
  const env = makeEnv();
  const headers = await authHeaders(env);
  const response = await handleWebsshRequest(new Request('https://example.com/ssh/ws', {
    method: 'GET',
    headers: { ...headers, Origin: 'https://evil.example', Upgrade: 'websocket' }
  }), env, {}, { sys: SYS });
  assert.equal(response.status, 403);
});

test('按服务器权限矩阵：read / write / execute 严格区分', () => {
  const normalized = normalizeServerPermissions({
    'srv-a': { read: true, write: true, execute: false },
    'srv-b': { read: true, write: false, execute: 'true' },
    'srv-c': { read: false, write: false, execute: false },
    'srv-d': { read: true, write: false, execute: false }
  });
  assert.deepEqual(Object.keys(normalized).sort(), ['srv-a', 'srv-b', 'srv-d']);

  const scoped = { authenticated: true, scope: 'scoped', canRead: false, canMutate: false, serverPermissions: normalized };
  assert.equal(isScopedToken(scoped), true);
  assert.equal(getServerPermission(scoped, 'srv-a', 'read'), true);
  assert.equal(getServerPermission(scoped, 'srv-a', 'write'), true);
  assert.equal(getServerPermission(scoped, 'srv-a', 'execute'), false);
  assert.equal(getServerPermission(scoped, 'srv-b', 'execute'), true);
  assert.equal(getServerPermission(scoped, 'srv-b', 'write'), false);
  assert.equal(getServerPermission(scoped, 'srv-c', 'read'), false);
  assert.equal(hasAnyServerPermission(scoped, 'write'), true);
  assert.equal(hasAnyServerPermission(scoped, 'execute'), true);

  const full = { authenticated: true, scope: 'full', canRead: true, canMutate: true };
  assert.equal(getServerPermission(full, 'anything', 'write'), true);
  assert.equal(getServerPermission(full, 'anything', 'execute'), true);
  const read = { authenticated: true, scope: 'read', canRead: true, canMutate: false };
  assert.equal(getServerPermission(read, 'anything', 'read'), true);
  assert.equal(getServerPermission(read, 'anything', 'write'), false);
  assert.equal(getServerPermission(read, 'anything', 'execute'), false);
});

test('AI Markdown 渲染支持常见语法且转义原始 HTML', () => {
  const md = [
    '## 诊断结果',
    '**磁盘占用偏高**，请执行 `df -h` 查看。',
    '',
    '- 查看磁盘：`df -h`',
    '- 查看内存：`free -m`',
    '',
    '```bash',
    'df -h',
    '```',
    '',
    '[文档](https://example.com/docs)'
  ].join('\n');
  const html = renderAiMarkdown(md);
  assert.match(html, /<h2>诊断结果<\/h2>/);
  assert.match(html, /<strong>磁盘占用偏高<\/strong>/);
  assert.match(html, /<code>df -h<\/code>/);
  assert.match(html, /<ul><li>查看磁盘：<code>df -h<\/code><\/li>/);
  assert.match(html, /<pre class="ai-md-code"><code class="language-bash">df -h<\/code><\/pre>/);
  assert.match(html, /<a href="https:\/\/example.com\/docs" target="_blank" rel="noopener noreferrer">文档<\/a>/);

  const xss = renderAiMarkdown('<script>alert(1)</script><img src=x onerror=alert(2)> [x](javascript:alert(1))');
  assert.equal(xss.includes('<script>'), false);
  assert.equal(xss.includes('<img'), false);
  assert.equal(xss.includes('href="javascript:'), false);
  assert.match(xss, /&lt;script&gt;/);
});

test('AI 命令安全策略：高危操作需确认，灾难命令始终拦截', () => {
  assert.equal(needsConfirmation('df -h 2>/dev/null').required, false);
  assert.equal(needsConfirmation('systemctl status docker').required, false);
  assert.equal(needsConfirmation('docker ps -a').required, false);
  for (const command of ['rm -rf /tmp/test', 'systemctl restart docker', 'echo x > /etc/hosts', 'curl https://example.com', 'chmod 777 /tmp/a', 'docker rm abc', 'python -c "print(1)"', 'echo $(cat /etc/hosts)']) {
    assert.equal(needsConfirmation(command).required, true, command);
  }
  assert.equal(isBlockedCommand('rm -rf /').blocked, true);
  assert.equal(isBlockedCommand('mkfs.ext4 /dev/sda1').blocked, true);
});

test('AI Auto 审批倒计时为 5 秒且进度计算正确', () => {
  assert.equal(AI_AUTO_APPROVE_MS, 5000);
  const initial = createAutoApprovalState(1000);
  assert.equal(initial.deadline, 6000);
  assert.equal(initial.remainingSeconds, 5);
  assert.equal(initial.progress, 100);
  assert.equal(initial.expired, false);

  const halfway = getAutoApprovalState(6000, 3500);
  assert.equal(halfway.remainingMs, 2500);
  assert.equal(halfway.remainingSeconds, 3);
  assert.equal(halfway.progress, 50);
  assert.equal(halfway.expired, false);

  const done = getAutoApprovalState(6000, 6000);
  assert.equal(done.remainingMs, 0);
  assert.equal(done.progress, 0);
  assert.equal(done.expired, true);
});

test('AI 运维助手：两种模式的高危命令都先发确认，等待前端 ai_confirm 后才继续', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  for (const scenario of [
    { mode: 'autonomous', approved: true },
    { mode: 'confirm_risky', approved: false }
  ]) {
    let calls = 0;
    const executed = [];
    globalThis.fetch = async () => {
      calls += 1;
      const payload = calls === 1
        ? {
            output: [{
              type: 'function_call', id: 'fc-1', call_id: 'call-1', name: 'execute_command',
              arguments: JSON.stringify({ command: 'rm -rf /tmp/webssh-ai-demo', reason: '清理临时目录' })
            }]
          }
        : {
            output: [{
              type: 'message', role: 'assistant',
              content: [{ type: 'output_text', text: '处理完成' }]
            }]
          };
      return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const frames = [];
    const ctx = { ai: createAiState(), terminalContext: new TerminalContext(), aiRunSeq: 0 };
    const pending = runAiAgent({
      ctx,
      env: { AI_API_BASE: 'https://api.example.com/v1', AI_API_KEY: 'test-key', AI_MODEL: 'test-model' },
      ws: {},
      message: '清理测试目录',
      mode: scenario.mode,
      getFeatureFlags: () => ({ ai: true }),
      sendJson: (_ws, payload) => frames.push(payload),
      executeCommand: async (command) => {
        executed.push(command);
        return { ok: true, output: 'done', exitCode: 0 };
      }
    });

    let confirmation = null;
    for (let i = 0; i < 200; i += 1) {
      confirmation = frames.find((frame) => frame.type === 'ai_confirmation');
      if (confirmation) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(confirmation, `${scenario.mode} 模式应先发出 ai_confirmation`);
    assert.equal(confirmation.command, 'rm -rf /tmp/webssh-ai-demo');
    assert.equal(executed.length, 0, '确认前不得执行高危命令');

    assert.equal(resolveAiConfirmation(ctx, confirmation.id, scenario.approved), true);
    await pending;
    assert.equal(resolveAiConfirmation(ctx, confirmation.id, true), false, '同一确认 ID 只能结算一次');

    const resultFrame = frames.find((frame) => frame.type === 'ai_confirmation_result');
    assert.equal(resultFrame?.approved, scenario.approved);
    if (scenario.approved) {
      assert.deepEqual(executed, ['rm -rf /tmp/webssh-ai-demo']);
    } else {
      assert.equal(executed.length, 0);
    }
    assert.ok(frames.some((frame) => frame.type === 'ai_executed'));
    assert.ok(frames.some((frame) => frame.type === 'ai_done'));
  }
});

test('AI agent retries 429 after tool call', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({
        output: [{
          type: 'function_call', id: 'fc-429', call_id: 'call-429', name: 'execute_command',
          arguments: JSON.stringify({ command: 'docker ps', reason: 'check docker status' })
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (calls === 2) {
      return new Response(JSON.stringify({
        error: { message: 'model temporarily unavailable (request id: test-429)' }
      }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '0.001' }
      });
    }
    return new Response(JSON.stringify({
      output: [{
        type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: 'docker is running' }]
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const frames = [];
  const executed = [];
  const ctx = { ai: createAiState(), terminalContext: new TerminalContext(), aiRunSeq: 0 };
  await runAiAgent({
    ctx,
    env: { AI_API_BASE: 'https://api.example.com/v1', AI_API_KEY: 'test-key', AI_MODEL: 'test-model' },
    ws: {},
    message: 'check docker status',
    mode: 'confirm_risky',
    getFeatureFlags: () => ({ ai: true }),
    sendJson: (_ws, payload) => frames.push(payload),
    executeCommand: async (command) => {
      executed.push(command);
      return { ok: true, output: 'CONTAINER ID', exitCode: 0 };
    }
  });

  assert.equal(calls, 3);
  assert.deepEqual(executed, ['docker ps']);
  assert.ok(frames.some((frame) => frame.type === 'ai_message' && frame.content === 'docker is running'));
  assert.ok(!frames.some((frame) => frame.type === 'ai_error'));
});

test('AI agent reports retries after persistent 429', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      error: { message: 'model temporarily unavailable (request id: test-429)' }
    }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '0.001' }
    });
  };

  const frames = [];
  const ctx = { ai: createAiState(), terminalContext: new TerminalContext(), aiRunSeq: 0 };
  await runAiAgent({
    ctx,
    env: { AI_API_BASE: 'https://api.example.com/v1', AI_API_KEY: 'test-key', AI_MODEL: 'test-model' },
    ws: {},
    message: 'hello',
    mode: 'confirm_risky',
    getFeatureFlags: () => ({ ai: true }),
    sendJson: (_ws, payload) => frames.push(payload),
    executeCommand: async () => ({ ok: true, output: '', exitCode: 0 })
  });

  assert.equal(calls, 4);
  const errorFrame = frames.find((frame) => frame.type === 'ai_error');
  assert.ok(errorFrame);
  assert.match(errorFrame.message, /HTTP 429/);
  assert.match(errorFrame.message, /已重试 3 次/);
});

test('Pro WebSSH 前端提供多标签独立会话、普通模式/Auto 模式与 5 秒倒计时', async () => {
  const fs = await import('node:fs');
  const parent = fs.readFileSync(new URL('../src/frontend/views/admin/components/ServerTerminalModal.vue', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('../src/frontend/views/admin/components/ServerTerminalSession.vue', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/frontend/styles/main.css', import.meta.url), 'utf8');

  assert.match(parent, /ServerTerminalSession/);
  assert.match(parent, /class="cloudssh-tabbar"/);
  assert.match(parent, /openTerminal\(host\)/);
  assert.match(parent, /v-show="tab\.key === activeTabKey"/);
  assert.match(parent, /showHostPicker/);
  assert.doesNotMatch(parent, /全权托管|高危命令需授权/);

  assert.match(session, /<option value="confirm_risky">普通模式<\/option>/);
  assert.match(session, /<option value="autonomous">Auto 模式<\/option>/);
  assert.match(session, /AI_AUTO_APPROVE_MS/);
  assert.match(session, /startAutoConfirm/);
  assert.match(session, /getAutoApprovalState/);
  assert.match(session, /切换 SSH 标签不会中断各标签自己的倒计时/);
  assert.match(session, /watch\(aiMode/);
  assert.doesNotMatch(session, /全权托管|高危命令需授权/);
  assert.match(css, /\.cloudssh-tabbar-scroll/);
  assert.match(css, /\.cloudssh-ai-countdown-track/);
});
