// WebSSH 对 cfsm 现有 MCP 服务的扩展工具：
//   - webssh_list_hosts     只读：列出已保存 SSH 主机（不返回凭据）
//   - webssh_list_snippets  只读：列出保存的命令片段
//   - webssh_exec           需要 full scope：在已保存主机上执行单条非交互命令
//
// 命令执行通过 SSH_SESSION Durable Object 的 /internal/exec 完成（不经过浏览器），
// 因此必须先在 WebSSH 页面保存主机且保存了凭据。

import { listWebsshHosts, listWebsshSnippets } from './store.js';
import { websshConfig } from '../handlers/webssh.js';
import { getServerPermission, hasAnyServerPermission, isScopedToken } from '../services/serverPermissions.js';

const MAX_EXEC_OUTPUT_CHARS = 200_000;

export const WEBSSH_MCP_TOOLS = [
  {
    name: 'webssh_list_hosts',
    title: 'List Saved SSH Hosts',
    description: 'List SSH hosts saved in WebSSH. Credentials are never returned.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'webssh_list_snippets',
    title: 'List Saved Command Snippets',
    description: 'List command snippets saved in WebSSH.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'webssh_exec',
    title: 'Run Shell Command over SSH',
    description: 'Run a non-interactive shell command on a saved SSH host using its stored encrypted credential. Use hostId from webssh_list_hosts or serverId (the monitored server UUID, whose SSH config was saved from the server terminal dialog). Requires WEBSSH_ENABLED and WEBSSH_MCP_ENABLED not disabled (enabled by default) and a host saved with credentials. Returns combined stdout/stderr and exit code. Timeout 1-60s.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['command'],
      properties: {
        hostId: { type: 'integer', minimum: 1, description: 'ID from webssh_list_hosts (provide hostId or serverId)' },
        serverId: { type: 'string', minLength: 1, description: 'Monitored server UUID whose saved SSH config should be used (alternative to hostId)' },
        command: { type: 'string', maxLength: 8192, description: 'Shell command to execute (non-interactive)' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: 60000, default: 30000 }
      }
    }
  }
];

export async function executeWebsshMcpTool(name, args = {}, { env, ctx, principal } = {}) {
  const flags = websshConfig(env);
  if (!flags.enabled) throw new Error('WebSSH 未启用（WEBSSH_ENABLED=false）');
  if (!flags.mcp) throw new Error('WebSSH 的 MCP 工具已关闭（WEBSSH_MCP_ENABLED=false）');
  switch (name) {
    case 'webssh_list_hosts': {
      let hosts = (await listWebsshHosts(env.DB)).map((host) => ({ ...host, serverId: host.server_id || '' }));
      if (isScopedToken(principal)) {
        hosts = hosts.filter((host) => {
          const serverId = String(host.server_id || host.serverId || '');
          return serverId && getServerPermission(principal, serverId, 'execute');
        });
      }
      return { hosts };
    }
    case 'webssh_list_snippets': {
      if (isScopedToken(principal) && !hasAnyServerPermission(principal, 'execute')) {
        throw new Error('insufficient_scope: 该 Token 没有任意服务器的 execute 权限');
      }
      const snippets = await listWebsshSnippets(env.DB);
      return { snippets };
    }
    case 'webssh_exec': {
      if (!env.SSH_SESSION) throw new Error('SSH_SESSION Durable Object 绑定未配置');
      let hostId = Number(args.hostId);
      const serverId = String(args.serverId ?? '').trim();
      const hosts = await listWebsshHosts(env.DB);
      let matchedHost = null;
      if (serverId) {
        const match = hosts.find((host) => String(host.server_id || '') === serverId);
        if (!match) {
          throw new Error('未找到该监控服务器对应的已保存 SSH 配置，请先在服务器列表的终端弹窗中保存登录信息');
        }
        matchedHost = match;
        hostId = Number(match.id);
      } else if (Number.isInteger(hostId) && hostId > 0) {
        matchedHost = hosts.find((host) => Number(host.id) === hostId) || null;
      }
      const command = String(args.command ?? '').trim();
      if (!Number.isInteger(hostId) || hostId <= 0) throw new Error('hostId 或 serverId 无效');
      if (isScopedToken(principal)) {
        const targetServerId = String(matchedHost?.server_id || '');
        if (!targetServerId || !getServerPermission(principal, targetServerId, 'execute')) {
          throw new Error('insufficient_scope: 该 Token 没有目标服务器的 execute 权限');
        }
      }
      if (!command) throw new Error('command 不能为空');
      if (command.length > 8192) throw new Error('command 过长（最多 8192 字符）');
      const timeoutMs = Math.min(Math.max(Number(args.timeout_ms) || 30_000, 1000), 60_000);
      const stub = env.SSH_SESSION.get(env.SSH_SESSION.idFromName('sessions'));
      const response = await stub.fetch('https://ssh.internal/internal/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostId, command, timeoutMs })
      });
      let data = null;
      try { data = await response.json(); } catch (_) { data = null; }
      if (!data || typeof data !== 'object') {
        throw new Error(`SSH 执行服务返回异常响应 (HTTP ${response.status})`);
      }
      if (typeof data.output === 'string' && data.output.length > MAX_EXEC_OUTPUT_CHARS) {
        data.output = `${data.output.slice(0, MAX_EXEC_OUTPUT_CHARS)}\n...[output truncated]`;
      }
      return data;
    }
    default:
      throw new Error(`Unknown WebSSH MCP tool: ${name}`);
  }
}
