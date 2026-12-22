<div align="center">

# CF-Server-Monitor-Pro

A lightweight multi-server monitoring dashboard built on Cloudflare Workers, D1, and Durable Objects (Pro edition).

<p>
  <a href="README.md">简体中文</a>
  |
  <a href="README-en.md">English</a>
</p>

[![Workers](https://img.shields.io/badge/Workers-3.0.2--dev--2-f38020?style=flat-square&logo=cloudflare&logoColor=white)](version.json)
[![GitHub Stars](https://img.shields.io/github/stars/ZWQMQ/CF-Server-Monitor-Pro?style=flat-square&logo=github)](https://github.com/ZWQMQ/CF-Server-Monitor-Pro/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/ZWQMQ/CF-Server-Monitor-Pro?style=flat-square&logo=github)](https://github.com/ZWQMQ/CF-Server-Monitor-Pro/forks)
[![License](https://img.shields.io/badge/License-MIT-16a34a?style=flat-square)](#original-author-and-license)

[API Reference](API.md) · [WebSSH Docs](docs/WEBSSH.md) · [Go Agent](https://github.com/huilang-me/cfsm-agent) · [Theme Development](theme-develop.md)

</div>

> Based on [huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor) by huilang-me. This repository is an independently maintained Pro edition and does not sync with the original project. The WebSSH/SFTP stack is ported from [newbietan/CloudSSH](https://github.com/newbietan/CloudSSH) (created and architected by TanXin [@newbietan](https://github.com/newbietan); Apache-2.0).

## Overview

A server monitoring dashboard on Cloudflare Workers: Agents report metrics one way into D1, pushed to the frontend via Durable Objects + WebSocket. Keeps the original monitoring, alerting, themes, API, and MCP, and adds WebSSH, SFTP, Cloudflare Tunnel, and the AI Ops Assistant.

## What's new in Pro

| Area | Description |
| --- | --- |
| WebSSH terminal | Open from **🖥️ Terminal** in the server list; supports multiple independent SSH tabs (switching tabs keeps connections, terminals, SFTP and AI state alive); password/private key/none auth and Cloudflare Tunnel; terminal and AI shown at 7:3 after connecting |
| Credential storage | Password, private key, and Access Client Secret optionally saved AES-GCM encrypted in D1; otherwise used for the current session only |
| SFTP file manager | Browse, upload (≤20 MB), download (≤50 MB), create directory, rename, delete; collapsed by default |
| Command snippets | Categories, multi-line editing, one-click send; the list shows name and category only, the full command is visible when editing |
| AI Ops Assistant | Reads terminal output and executes commands automatically; supports Normal mode (high-risk commands wait for explicit approval) and Auto mode (a 5-second countdown auto-approves high-risk commands, with immediate allow/deny), with independent timers per tab |
| Resource alert AI analysis | When a resource alert fires, calls the configured AI (`AI_API_BASE` / `AI_API_KEY` / `AI_MODEL`) for a short cause analysis and troubleshooting tips, and appends it to the same alert notification; only new alerts are analyzed, at most 3 servers per batch, 15 s timeout, failures never block alerts; disable with `RESOURCE_ALERT_AI_ENABLED=false` |
| Notification relay Worker | `relay/` provides an optional Cloudflare Worker for nodes with IPv6-only egress to relay notifications (e.g. WeCom webhooks); protected by an `ALLOWED_HOSTS` allowlist and a path token; see [relay/README.md](relay/README.md) |
| Per-server tokens | API/MCP tokens can grant read, write, and execute per server; enforced for both MCP and REST API v1 |
| Other | Default host prefers IPv4 then IPv6; single SSH config auto-connects; Settings layout fix |

## Usage

1. Add servers and install Agents as in the original project.
2. Click **🖥️ Terminal** on a server row: a single saved SSH config connects automatically; multiple configs are chosen manually; first use requires filling in SSH settings and saving.
3. After connecting, terminal and AI Assistant are shown; SFTP and command snippets appear side by side below, collapsed by default (click the title to expand).
4. Create tokens on the **API / MCP** page; per-server tokens require ticking read/write/execute when created.
5. The AI Assistant requires `AI_API_BASE`, `AI_API_KEY`, and `AI_MODEL`.
6. Resource alert AI analysis works automatically once the AI variables above are configured; set `RESOURCE_ALERT_AI_ENABLED=false` to disable it. AI is called once per new resource alert and the analysis is appended to that server's alert notification.

## Deployment

### Requirements

- Cloudflare account
- Node.js 20+ and npm
- A strong `API_SECRET` (Agent reporting secret and initial admin password)

### Option 1: One-click deploy (Deploy to Cloudflare)

<div align="center">

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ZWQMQ/CF-Server-Monitor-Pro)

</div>

Click the button above and follow the Cloudflare prompts. For the first deployment:

- Set the build command to `npm run build:frontend`
- Add `API_SECRET` in Variables and Secrets; for the AI Assistant also add `AI_API_BASE`, `AI_API_KEY`, `AI_MODEL`
- `wrangler.toml` already declares `DB`, `METRICS_BROADCASTER`, `SSH_SESSION`, and the `v2` migration; bind `DB` manually if prompted

> If `WEBSSH_*=false` was set manually before, delete it or set it to `true`.

### Option 2: Wrangler CLI deployment

```bash
npm install
npm run build:webssh-engine   # after editing TS under src/webssh/engine/
npm run build:frontend
npx wrangler login
npx wrangler deploy
```

Check the Worker name, D1 `database_id`, both Durable Object bindings, and the `v1`/`v2` migrations in `wrangler.toml`; set environment variables in `[vars]` or the Dashboard. Bind a custom domain under Worker → Settings → Domains & Routes; tables such as `webssh_hosts` and `webssh_snippets` are created automatically.

### Option 3: cloudflared tunnel (optional)

```bash
npx wrangler dev --port 8787 --ip 127.0.0.1
cloudflared tunnel --url http://127.0.0.1:8787
```

Point the Agent `-Url` at the HTTPS URL printed by cloudflared and use the same `API_SECRET`. Use a named tunnel for a persistent domain; for production, deploy the Worker directly so monitoring does not depend on your local machine.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `API_SECRET` | Yes | Agent reporting secret and initial admin password |
| `API_USER_NAME` | No | Admin username |
| `CORS_ALLOWED_ORIGINS` | No | Allowed cross-origin origins, comma-separated |
| `AI_API_BASE` | For AI Assistant | Responses API root, e.g. `https://api.openai.com/v1` |
| `AI_API_KEY` | For AI Assistant | Model provider API key (Secret) |
| `AI_MODEL` | For AI Assistant | Model name, e.g. `gpt-4.1-mini` |
| `RESOURCE_ALERT_AI_ENABLED` | No | Enabled by default; `false` disables AI analysis for resource alerts (reuses `AI_API_BASE` / `AI_API_KEY` / `AI_MODEL`) |
| `WEBSSH_ENABLED` | No | Enabled by default; `false` disables WebSSH (`/ssh*` returns 404) |
| `WEBSSH_SFTP_ENABLED` | No | Enabled by default; `false` disables SFTP |
| `WEBSSH_AI_ENABLED` | No | Enabled by default; `false` hides the AI panel and rejects AI requests |
| `WEBSSH_MCP_ENABLED` | No | Enabled by default; `false` disables WebSSH MCP tools |

## Resource alert AI analysis

Once `AI_API_BASE`, `AI_API_KEY`, and `AI_MODEL` are configured, when a resource alert (CPU, RAM, disk, network, or connections) triggers, cfsmp sends the following to the AI to produce a short cause analysis and troubleshooting tips, appended to the same alert notification:

- Server name, OS, CPU cores, load average, and RAM/disk summary
- Triggered rules, metrics, thresholds, current/trigger values, min/max/average
- Window length and sample count

Limits and fallback:

- Only called for **new** resource alerts; recovery or repeated triggers do not call AI again
- Multiple alerts for the same server in one batch are merged into one request; at most 3 servers are analyzed per batch
- AI request timeout is 15 seconds; on failure, timeout, or missing AI config only a log is written and the original alert is still sent
- The AI only returns text analysis; it never executes SSH/terminal commands and registers no tool calls
- Set `RESOURCE_ALERT_AI_ENABLED=false` to disable it entirely

## Notification relay (IPv6-only nodes)

When cfsmp runs on a node with IPv6-only egress (e.g. local `wrangler dev`), some notification targets may be unreachable (typically WeCom `qyapi.weixin.qq.com`). The optional Cloudflare Worker in [relay](relay/README.md) relays them:

```text
IPv6 node → Cloudflare Workers (dual-stack egress) → notification target
```

After deployment, change the notification target URL to:

```text
https://<relay-worker>/<token>/https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<original webhook key>
```

- The Worker only verifies the SHA-256 of the token in the first path segment and stores no plaintext token
- Only `POST` is accepted; the target must be `https://` and its host must be in `ALLOWED_HOSTS`
- No cfsmp code change is needed: cfsmp detects notification channels from the vendor domain in the URL
- See [relay/README.md](relay/README.md) for deployment and full details

## Security

- Agents only report metrics one way; WebSSH is a separate SSH session, not through the monitoring Agent.
- WebSSH routes and APIs require an admin JWT; WebSSH MCP tools require a full-scope token or a per-server `execute` token. `/ssh/api/*` write requests check Origin/Content-Type, WebSocket upgrades require a same-origin Origin, and Turnstile follows the admin API configuration.
- SSH credentials are AES-GCM encrypted; the host list never returns ciphertext or plaintext. Host keys use TOFU and fingerprint changes block the connection; direct TCP and Tunnel both enforce SSRF/DNS checks and restricted-port policy.
- The AI executes commands through a separate SSH exec channel. High-risk operations (deleting, rebooting/shutting down, changing passwords/permissions, writing files, network access, package management, system services, containers, firewalls, user/cron changes, or dynamic code) pause and show a confirmation card. Normal mode waits for explicit approval; Auto mode shows a 5-second countdown and approves automatically when it expires, while allowing immediate allow/deny. Switching tabs does not cancel or reset another tab's Auto countdown; closing the tab or switching back to Normal mode cancels Auto approval for that tab and leaves the request for manual decision. Catastrophic commands such as `rm -rf /` and `mkfs` are blocked in both modes.
- High-risk detection is pattern-based, not a full sandbox; use Auto mode only when terminal output is trusted. Terminal context is sent to the model service at `AI_API_BASE` and stays only in the Durable Object memory of the current tab connection, cleared when that SSH session disconnects or the modal closes.
- With resource alert AI analysis enabled, server names, OS, and resource metrics are sent to the model service at `AI_API_BASE`; the AI only returns text analysis and runs no commands. Set `RESOURCE_ALERT_AI_ENABLED=false` if not needed.
- The notification relay Worker token travels in the URL path, so treat it like a password; the Worker stores only its SHA-256 hash and restricts target hosts via the allowlist.
- The old idle auto-disconnect was reverted; sessions end on manual disconnect or closing the modal.

## Development

```bash
npm install
npm run build:webssh-engine
npm run build:frontend
npm test
```

The TypeScript source of the WebSSH stack lives under `src/webssh/engine/`; after editing, run `npm run build:webssh-engine` and commit `src/webssh/engine-dist/`. See [docs/WEBSSH.md](docs/WEBSSH.md), [API.md](API.md), and [theme-develop.md](theme-develop.md) for details.

## Original author and license

Original project: [huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor) by huilang-me; copyright for the original project remains with its author.

This project is MIT licensed ([LICENSE](LICENSE)).

Code ported or adapted from CloudSSH is licensed under the Apache License 2.0:

- Original project: [newbietan/CloudSSH](https://github.com/newbietan/CloudSSH)
- Original author: TanXin ([@newbietan](https://github.com/newbietan)), who initiated CloudSSH and completed its core architecture design
- License and attribution files: `src/webssh/engine/CLOUDSSH-LICENSE` (full Apache-2.0 text) and `src/webssh/engine/CLOUDSSH-NOTICE` (copyright, original author, and original project link)
- Any modification, derivative work, or redistribution based on CloudSSH must retain the LICENSE, NOTICE, copyright and attribution notices under Apache-2.0, and clearly credit the original author and link to the original project. Commercial use, modification, and redistribution remain subject to the Apache License 2.0.
