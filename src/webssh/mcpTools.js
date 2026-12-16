// WebSSH 对 cfsm 现有 MCP 服务的扩展工具：
//   - webssh_list_hosts     只读：列出已保存 SSH 主机（不返回凭据）
//   - webssh_list_snippets  只读：列出保存的命令片段
//   - webssh_exec           需要 full scope：在已保存主机上执行单条非交互命令
//
// 命令执行通过 SSH_SESSION Durable Object 的 /internal/exec 完成（不经过浏览器），
// 因此必须先在 WebSSH 页面保存主机且保存了凭据。

import { listWebsshHosts, listWebsshSnippets } from './store.js';
import { websshConfig } from '../handlers/webssh.js';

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
    description: 'Run a non-interactive shell command on a saved SSH host using its stored encrypted credential. Requires WEBSSH_ENABLED and WEBSSH_MCP_ENABLED not disabled (enabled by default) and a host saved with credentials. Returns combined stdout/stderr and exit code. Timeout 1-60s.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['hostId', 'command'],
      properties: {
        hostId: { type: 'integer', minimum: 1, description: 'ID from webssh_list_hosts' },
        command: { type: 'string', maxLength: 8192, description: 'Shell command to execute (non-interactive)' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: 60000, default: 30000 }
      }
    }
  }
];

export async function executeWebsshMcpTool(name, args = {}, { env, ctx } = {}) {
  const flags = websshConfig(env);
  if (!flags.enabled) throw new Error('WebSSH 未启用（WEBSSH_ENABLED=false）');
  if (!flags.mcp) throw new Error('WebSSH 的 MCP 工具已关闭（WEBSSH_MCP_ENABLED=false）');
  switch (name) {
    case 'webssh_list_hosts': {
      const hosts = await listWebsshHosts(env.DB);
      return { hosts };
    }
    case 'webssh_list_snippets': {
      const snippets = await listWebsshSnippets(env.DB);
      return { snippets };
    }
    case 'webssh_exec': {
      if (!env.SSH_SESSION) throw new Error('SSH_SESSION Durable Object 绑定未配置');
      const hostId = Number(args.hostId);
      const command = String(args.command ?? '').trim();
      if (!Number.isInteger(hostId) || hostId <= 0) throw new Error('hostId 无效');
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
