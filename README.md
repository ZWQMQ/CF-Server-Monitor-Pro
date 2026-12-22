<div align="center">

# CF-Server-Monitor-Pro

基于 Cloudflare Workers、D1 和 Durable Objects 的轻量级多服务器监控面板（Pro 版）。

<p>
  <a href="README.md">简体中文</a>
  |
  <a href="README-en.md">English</a>
</p>

[![Workers](https://img.shields.io/badge/Workers-3.0.2--dev--2-f38020?style=flat-square&logo=cloudflare&logoColor=white)](version.json)
[![GitHub Stars](https://img.shields.io/github/stars/ZWQMQ/CF-Server-Monitor-Pro?style=flat-square&logo=github)](https://github.com/ZWQMQ/CF-Server-Monitor-Pro/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/ZWQMQ/CF-Server-Monitor-Pro?style=flat-square&logo=github)](https://github.com/ZWQMQ/CF-Server-Monitor-Pro/forks)
[![License](https://img.shields.io/badge/License-MIT-16a34a?style=flat-square)](#原作者与许可)

[API 文档](API.md) · [WebSSH 文档](docs/WEBSSH.md) · [Go 探针](https://github.com/huilang-me/cfsm-agent) · [主题开发](theme-develop.md) · [在线演示](https://dev.yourip.eu.org/) 


</div>

> 基于 [huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor) 二次开发，原作者 huilang-me。本仓库是独立维护的 Pro 版，与原项目不互相同步；WebSSH/SFTP 协议栈移植自 [newbietan/CloudSSH](https://github.com/newbietan/CloudSSH)（原作者 TanXin [@newbietan](https://github.com/newbietan)，Apache-2.0）。

## 项目简介

在 Cloudflare Workers 上运行的服务器监控面板：Agent 单向上报指标到 D1，再通过 Durable Objects + WebSocket 推送到前端。保留原项目的监控、告警、主题、API 与 MCP，并增加 WebSSH、SFTP、Cloudflare Tunnel 和 AI 运维助手。

## Pro 版新增

| 模块 | 说明 |
| --- | --- |
| WebSSH 终端 | 服务器列表「🖥️ 终端」打开；支持多标签独立 SSH 会话（切换标签不断开、保留终端/SFTP/AI 状态）；支持密码/私钥/none 与 Cloudflare Tunnel；连接后终端与 AI 按 7:3 并排 |
| 凭据管理 | SSH 密码、私钥与 Access Client Secret 可选保存（AES-GCM 加密存 D1），不保存仅本次使用 |
| SFTP 文件管理 | 浏览、上传（≤20 MB）、下载（≤50 MB）、新建目录、重命名、删除；默认折叠 |
| 命令片段 | 分类、多行编辑、一键发送；列表只显示名称与分类，完整命令在编辑框查看 |
| AI 运维助手 | 读取终端输出并自动执行命令；支持「普通模式」与「Auto 模式」：普通模式的高危命令等待人工授权；Auto 模式下高危命令显示 5 秒倒计时，结束后自动批准（可立即允许或拒绝），每个标签独立计时 |
| 资源告警 AI 分析 | 资源负载告警触发时，调用已配置的 AI（`AI_API_BASE` / `AI_API_KEY` / `AI_MODEL`）分析原因与排查建议，并把简短结论并入同一条告警通知；仅分析新告警，单批最多 3 台服务器，15 秒超时，失败不影响原告警；可用 `RESOURCE_ALERT_AI_ENABLED=false` 关闭 |
| 通知中继 Worker | `relay/` 提供可选的 Cloudflare Worker，供只有 IPv6 出口的节点转发通知（如企业微信 Webhook）；由 `ALLOWED_HOSTS` 白名单与路径 token 保护，详见 [relay/README.md](relay/README.md) |
| 按服务器 Token | 创建 API/MCP Token 时可为每台服务器授予读、写、执行权限；MCP 与 REST API v1 共用校验 |
| 其他 | 默认主机 IPv4 → IPv6；唯一 SSH 配置自动连接；设置页布局修复 |

## 使用

1. 按原项目方式添加服务器并安装 Agent。
2. 在服务器列表点击「🖥️ 终端」：只有一份 SSH 配置时自动创建第一个标签，多份配置时手动选择；首次使用填写 SSH 信息并保存。
3. 弹窗顶部是 SSH 会话标签栏：点击主机行的「终端」或标签栏「＋」选择已保存主机即可打开新标签；每个标签拥有独立 SSH 连接、终端、SFTP 与 AI 对话，切换标签不会断开连接。关闭标签即断开该会话；关闭整个弹窗会断开全部会话。SFTP 与命令片段在下方默认折叠，点击标题展开；命令片段发送到当前活动标签。
4. 在「API / MCP」页面创建 Token；按服务器授权需在创建时勾选服务器的读/写/执行权限。
5. AI 助手需要配置 `AI_API_BASE`、`AI_API_KEY`、`AI_MODEL`。
6. 资源告警 AI 分析在配置上述 AI 变量后自动生效；如需关闭，设置 `RESOURCE_ALERT_AI_ENABLED=false`。仅新的资源负载告警会调用一次 AI，分析结果附在对应服务器的告警通知后面。

## 部署

### 前置要求

- Cloudflare 账户
- Node.js 20+ 与 npm
- 足够复杂的 `API_SECRET`（Agent 上报密钥和管理员初始密码）

### 方式一：一键部署（Deploy to Cloudflare）

<div align="center">

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ZWQMQ/CF-Server-Monitor-Pro)

</div>

点击上方按钮并按 Cloudflare 控制台提示操作，首次部署注意：

- 构建命令填 `npm run build:frontend`
- 在 Variables and Secrets 添加 `API_SECRET`；AI 助手另配 `AI_API_BASE`、`AI_API_KEY`、`AI_MODEL`
- `wrangler.toml` 已含 `DB`、`METRICS_BROADCASTER`、`SSH_SESSION` 及 `v2` migration；控制台提示未绑定 D1 时手动绑定 `DB`

> 之前手动设置过 `WEBSSH_*=false` 的，请删除或改为 `true`。

### 方式二：Wrangler 命令行部署

```bash
npm install
npm run build:webssh-engine   # 修改 src/webssh/engine/ 下 TS 后运行
npm run build:frontend
npx wrangler login
npx wrangler deploy
```

部署前确认 `wrangler.toml` 的 Worker 名称、D1 `database_id`、两个 DO 绑定与 `v1`/`v2` migration，并在 `[vars]` 或 Dashboard 配置环境变量。域名在 Worker → Settings → Domains & Routes 绑定；`webssh_hosts`、`webssh_snippets` 等表会自动创建。

### 方式三：cloudflared 隧道访问（可选）

```bash
npx wrangler dev --port 8787 --ip 127.0.0.1
cloudflared tunnel --url http://127.0.0.1:8787
```

把 Agent 的 `-Url` 指向 cloudflared 输出的 HTTPS 地址并保持 `API_SECRET` 一致。固定域名请用命名隧道；生产环境建议直接部署 Worker，避免本机离线导致中断。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `API_SECRET` | 是 | Agent 上报密钥与管理员初始密码 |
| `API_USER_NAME` | 否 | 管理员用户名 |
| `CORS_ALLOWED_ORIGINS` | 否 | 允许跨域访问的来源，逗号分隔 |
| `AI_API_BASE` | AI 助手需要 | Responses API 根地址，如 `https://api.openai.com/v1` |
| `AI_API_KEY` | AI 助手需要 | 模型服务 API Key（Secret） |
| `AI_MODEL` | AI 助手需要 | 模型名称，如 `gpt-4.1-mini` |
| `RESOURCE_ALERT_AI_ENABLED` | 否 | 默认开启；`false` 时资源告警不调用 AI（复用 `AI_API_BASE` / `AI_API_KEY` / `AI_MODEL`） |
| `WEBSSH_ENABLED` | 否 | 默认开启；`false` 时关闭 WebSSH（`/ssh*` 返回 404） |
| `WEBSSH_SFTP_ENABLED` | 否 | 默认开启；`false` 时关闭 SFTP |
| `WEBSSH_AI_ENABLED` | 否 | 默认开启；`false` 时隐藏 AI 面板并拒绝 AI 请求 |
| `WEBSSH_MCP_ENABLED` | 否 | 默认开启；`false` 时关闭 WebSSH MCP 工具 |

## 资源告警 AI 分析

配置了 `AI_API_BASE`、`AI_API_KEY`、`AI_MODEL` 后，资源负载告警（CPU、内存、磁盘、网络、连接数）触发时，cfsmp 会把以下信息发给 AI，生成简短原因分析与排查建议，并直接附在同一条告警通知中：

- 服务器名称、系统、CPU 核心、最近负载、内存/磁盘概况
- 触发的规则、指标、阈值、当前值/触发值、最小/最大/平均值
- 窗口长度与采样次数

限制与降级：

- 只在出现**新的**资源告警时调用；告警恢复或重复触发不会再次调用
- 同一服务器一次批量告警合并为一次请求；单次最多分析 3 台服务器
- AI 请求超时 15 秒；失败、超时或未配置 AI 时只记录日志，原告警照常发送
- AI 仅返回文本分析，不执行任何 SSH/终端命令，也不注册工具调用
- 设置 `RESOURCE_ALERT_AI_ENABLED=false` 可整体关闭

## 通知中继（IPv6-only 节点）

cfsmp 运行在只有 IPv6 出口的机器上（例如本地 `wrangler dev`）时，部分通知目标可能无法直连（典型如企业微信 `qyapi.weixin.qq.com`）。仓库内的 [relay](relay/README.md) 提供了一个可选的 Cloudflare Worker 中继：

```text
IPv6 节点 → Cloudflare Workers（双栈出口）→ 通知目标
```

部署后把通知目标地址改为：

```text
https://<relay-worker>/<token>/https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<原 webhook key>
```

- Worker 只校验路径第一段 token 的 SHA-256，不保存明文 token
- 只允许 `POST`，目标必须是 `https://` 且在 `ALLOWED_HOSTS` 白名单内
- 无需修改 cfsmp 代码：cfsmp 通过 URL 中是否包含厂商域名识别通知渠道
- 部署方式与完整说明见 [relay/README.md](relay/README.md)

## 安全说明

- Agent 只单向上报指标；WebSSH 是独立 SSH 会话，不经过监控 Agent。
- WebSSH 路由与 API 要求管理员 JWT；WebSSH MCP 工具需要 full scope 或目标服务器的 `execute` Token。`/ssh/api/*` 写请求校验 Origin/Content-Type，WebSocket 校验同源 Origin，并共用管理 API 的 Turnstile 配置。
- SSH 凭据使用 AES-GCM 加密；主机列表不返回密文或明文。首次连接采用 TOFU，指纹变化即阻断；直连与 Tunnel 均有 SSRF/DNS 检查与受限端口策略。
- AI 通过独立 SSH exec 通道自动执行命令：删除、重启/关机、修改密码/权限、文件写入、网络访问、软件包管理、系统服务、容器、防火墙、用户/定时任务、动态代码执行等高危操作都会先暂停并发出确认卡片。「普通模式」等待人工授权；「Auto 模式」显示 5 秒倒计时，结束后自动批准，用户也可立即允许或拒绝。切换标签不会取消或重置后台标签的 Auto 倒计时；关闭标签或主动切回普通模式会取消该标签的自动批准并转为人工处理。`rm -rf /`、`mkfs` 等灾难命令两种模式都禁止。
- 高危识别基于规则，不是完整沙箱；使用 Auto 模式前确认终端输出可信。终端上下文会发送给 `AI_API_BASE` 对应的模型服务，仅保存在当前标签连接的 Durable Object 内存中，断开该 SSH 会话或关闭弹窗后清空。
- 开启资源告警 AI 分析后，服务器名称、系统与资源指标会发送给 `AI_API_BASE` 对应的模型服务；AI 只返回文本分析，不执行任何命令。不需要时设 `RESOURCE_ALERT_AI_ENABLED=false`。
- 通知中继 Worker 的 token 在 URL 路径中传输，请像密码一样保管；Worker 只保存其 SHA-256 哈希，且目标域名受白名单限制。
- 旧版闲置自动断开逻辑已回退；会话在手动断开或关闭弹窗时结束。

## 开发

```bash
npm install
npm run build:webssh-engine
npm run build:frontend
npm test
```

`src/webssh/engine/` 是 TypeScript 源码，修改后运行 `npm run build:webssh-engine` 并提交 `src/webssh/engine-dist/`。更多细节见 [docs/WEBSSH.md](docs/WEBSSH.md)、[API.md](API.md)、[theme-develop.md](theme-develop.md)。

## 原作者与许可

原项目：[huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor)，作者 huilang-me，原项目相关版权归原作者所有。

本项目使用 MIT 许可（[LICENSE](LICENSE)）。

从 CloudSSH 移植或改写的代码遵循 Apache License 2.0：

- 原项目：[newbietan/CloudSSH](https://github.com/newbietan/CloudSSH)
- 原作者：TanXin（[@newbietan](https://github.com/newbietan)），CloudSSH 由其发起并完成核心架构设计
- 许可与归属声明：`src/webssh/engine/CLOUDSSH-LICENSE`（Apache-2.0 全文）与 `src/webssh/engine/CLOUDSSH-NOTICE`（版权、原作者及原项目链接）
- 任何基于 CloudSSH 的二次修改、衍生开发或再发布，均须按 Apache-2.0 保留上述 LICENSE、NOTICE、版权和归属声明，并明确注明原作者及原项目链接；商业使用、修改与再分发以 Apache-2.0 条款为准。
