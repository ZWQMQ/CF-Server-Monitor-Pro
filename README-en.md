# CF-Server-Monitor-Pro

> **Original Author Notice**: This is an independently maintained Pro edition based on [huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor) (original author: **huilang-me**), maintained by **ZWQMQ**. It is not affiliated with the original author. Thanks to the original author for the open-source work; the original monitoring code, Agent, themes, and documentation remain the original author's work.  
> The WebSSH/SFTP protocol stack is ported from [newbietan/CloudSSH](https://github.com/newbietan/CloudSSH) (Apache-2.0; license and NOTICE are kept under `src/webssh/engine/`).

CF-Server-Monitor-Pro is a lightweight multi-server monitoring dashboard built on Cloudflare Workers (D1 + Durable Objects). It keeps the original monitoring, alerting, theme, REST API, and MCP capabilities, and adds Pro features: **WebSSH terminal, SFTP file manager, Cloudflare Tunnel transport, and MCP SSH execution**.

- This repository: <https://github.com/ZWQMQ/CF-Server-Monitor-Pro>
- Original project: <https://github.com/huilang-me/CF-Server-Monitor>
- Original Go Agent: <https://github.com/huilang-me/cfsm-agent>
- API reference: [API.md](API.md)
- WebSSH details: [docs/WEBSSH.md](docs/WEBSSH.md)

## New in the Pro Edition

### 1. WebSSH terminal (inside the admin panel)

- Click the **🖥️ Terminal** button on any server row (between Edit and Delete) to open a CloudSSH modal for that server
- One SSH login configuration per monitored server (linked via `webssh_hosts.server_id`; saving again updates the same record)
- Supports `password` / `publickey` / `none` authentication, PTY, resize, and keepalive
- Credentials are optional: when "save credentials" is checked, password / private key / Access Client Secret are stored AES-GCM encrypted in D1 (key derived from `WEBSSH_SECRET_KEY` or `API_SECRET`); otherwise they stay in memory for the current session
- Host keys use trust-on-first-use (TOFU): the first fingerprint is stored in `SSH_SESSION` Durable Object storage; later mismatches block the connection
- xterm.js terminal with dark theme; automatically focuses the terminal after connecting, supports paste and multi-line snippet sending
- **Idle sessions automatically disconnect after 10 minutes** (server-side DO timer; terminal input, resize, and SFTP operations reset it), with an on-screen notice; this releases DO resources
- Manual disconnect or closing the modal disconnects immediately; "收起" only hides the terminal panel and keeps the session open

### 2. Direct TCP or Cloudflare Tunnel

- **Direct TCP** via Cloudflare Workers `cloudflare:sockets`
- **Cloudflare Tunnel** via `cfTunnelHost` (cloudflared SSH-over-WebSocket endpoint), with optional Zero Trust Access Service Token (`CF-Access-Client-Id` / `CF-Access-Client-Secret`)
- Both transports use the same SSH engine and are supported by MCP `webssh_exec`
- Security: private/reserved address blocking, restricted port policy, DNS resolution checks, and tunnel hostname validation

### 3. SFTP file manager

Available in the modal after SSH connects:

- Directory browsing and parent navigation
- Upload files up to 20 MB (chunked)
- Download files up to 50 MB (chunked)
- Create directory, rename, delete

### 4. Command snippets (categories + multi-line)

- Save command snippets with an optional category; filter by category and see category badges
- The command field is a resizable multi-line textarea supporting line breaks; snippets are sent to the active terminal line by line
- Send with one click or delete; limit 8192 characters; stored in D1 table `webssh_snippets`

### 5. MCP tools

Added to the existing `/mcp` service (enable MCP on your client first; `webssh_exec` requires full scope):

| Tool | Scope | Description |
| --- | --- | --- |
| `webssh_list_hosts` | read | List saved SSH hosts without credentials (includes `serverId` / `server_id`) |
| `webssh_list_snippets` | read | List command snippets (including categories) |
| `webssh_exec` | full | Run a non-interactive command on a saved host with stored credentials (1–60s timeout; returns stdout/stderr and exit code) |

`webssh_exec` accepts either `hostId` (from `webssh_list_hosts`) or the monitored server UUID as `serverId`; it supports direct TCP and Cloudflare Tunnel. Example:

```json
{
  "name": "webssh_exec",
  "arguments": {
    "serverId": "monitored-server-uuid",
    "command": "uptime",
    "timeout_ms": 30000
  }
}
```

Limitation: MCP only supports non-interactive command execution, not interactive terminal sessions or SFTP transfers.

### 6. Feature flags (enabled by default)

No variables are required—features are enabled when the variables are unset. To disable a feature, add the corresponding variable in the Cloudflare Dashboard or `wrangler.toml` `[vars]` and set it to `"false"`:

| Variable | Description |
| --- | --- |
| `WEBSSH_ENABLED` | Master switch; when `false`, all `/ssh*` routes return 404 |
| `WEBSSH_SFTP_ENABLED` | SFTP manager; when `false`, hides the panel and rejects SFTP requests on the backend |
| `WEBSSH_MCP_ENABLED` | WebSSH MCP tools; when `false`, hides them from `tools/list` and rejects calls |
| `WEBSSH_AI_ENABLED` | Reserved for a future AI assistant (not implemented yet) |

> If you previously set `WEBSSH_* = "false"` manually in the Cloudflare Dashboard, delete those old variables first—an explicit `false` overrides the default-on behavior.

### 7. Other UI changes

- The admin Settings page uses an adaptive two-column masonry-style layout (single column at ≤1024px; stacked form rows at ≤768px), so cards keep natural heights instead of being stretched by the tallest card in a row
- The terminal entry and SSH settings live in the per-server modal; the standalone `/ssh` page and CloudSSH tab were removed

## Deployment

### Option 1: GitHub Actions (recommended)

`.github/workflows/deploy.yml` regenerates `wrangler.toml` on pushes to `main`. Its template includes:

- `DB` D1 binding
- `METRICS_BROADCASTER` Durable Object (`v1` migration)
- `SSH_SESSION` Durable Object (`v2` migration, class `SshSession`)
- `API_SECRET` / `API_USER_NAME` / `CORS_ALLOWED_ORIGINS` placeholders

Configure these repository secrets under **Settings → Secrets and variables → Actions**:

- `CF_ACCOUNT_ID`
- `CF_API_TOKEN` (with Workers deploy permission)
- `D1_DATABASE_ID`
- `API_SECRET`
- `API_USER_NAME`
- `CORS_ALLOWED_ORIGINS`

`deploy-github-page.yml` is optional for static frontend hosting; see its referenced secrets (e.g. `API_BASE`). You can also run **Deploy to Cloudflare Workers** manually via `workflow_dispatch`.

### Option 2: Local build & deploy

```bash
npm install
npm run build:webssh-engine   # only needed after editing TS under src/webssh/engine/
npm run build:frontend        # outputs dist/
npx wrangler deploy           # uses root wrangler.toml; configure database_id etc. yourself
```

- Root `wrangler.toml` already includes the `SSH_SESSION` DO binding and `v2` migration
- D1 tables (`webssh_hosts`, `webssh_snippets`, etc.) are created/migrated automatically on first use
- If previously deployed with `WEBSSH_* = "false"`, remove those old variables (defaults are on)

## Usage

1. Log in to the admin panel and open the server list; click **🖥️ Terminal** on a server row
2. On first use, fill in the SSH login settings for that server (host/IP, port, username, auth method, direct TCP or Cloudflare Tunnel); the host/IP placeholder is `127.0.0.1`
3. Save, then click the inline "Terminal" button (or save-and-connect) to use the terminal; once connected, the SFTP panel and command snippets section become available
4. For MCP usage, first save usable SSH credentials for the server in the terminal modal, then call `webssh_list_hosts` / `webssh_exec`

## Notes

- Original monitoring, alerting, theme, and REST API documentation is preserved in [API.md](API.md), [theme-develop.md](theme-develop.md), docs, etc.; see the original project for its README
- The original README has been replaced by this standalone README with source attribution and Pro feature descriptions
- This repository is independently maintained; it does not send PRs upstream or auto-sync upstream changes
