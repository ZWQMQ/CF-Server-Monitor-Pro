import assert from 'node:assert/strict';
import test from 'node:test';

import { generateToken } from '../src/middleware/auth.js';
import { websshConfig, isWebsshPath, handleWebsshRequest } from '../src/handlers/webssh.js';
import { SshSession } from '../src/durable/SshSession.js';
import { SSHConnection } from '../src/webssh/engine-dist/connection.js';
import { WEBSSH_MCP_TOOLS, executeWebsshMcpTool } from '../src/webssh/mcpTools.js';
import { normalizeWebsshHostInput, encryptWebsshSecret, decryptWebsshSecret } from '../src/webssh/store.js';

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
