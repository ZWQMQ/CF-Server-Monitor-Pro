# WebSSH 扩展

本仓库是 [huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor) 的下游 fork（基于 2.8.8 Beta3）。
在保留上游监控/告警/MCP 等功能的基础上新增 WebSSH 能力；SSH 协议栈移植自
[newbietan/CloudSSH](https://github.com/newbietan/CloudSSH)（Apache-2.0，见 `src/webssh/engine/CLOUDSSH-LICENSE` / `CLOUDSSH-NOTICE`）。
所有新增逻辑尽量收敛在独立文件，不改动上游监控、通知、MCP 等业务逻辑。

## 功能现状

- [x] 管理后台服务器列表行 **🖥️ 终端** 按钮（编辑与删除之间）打开 CloudSSH 弹窗：每台服务器独立的 SSH 登录配置、内嵌终端（xterm.js）、命令片段、SFTP 文件管理
- [x] 路由 `/ssh/health`、`/ssh/ws`（独立的 `/ssh` 页面已移除）
- [x] 功能开关（默认全开，显式设为 `false` 时关闭）
- [x] `SshSession` Durable Object 绑定与迁移（`v2`）
- [x] SSH 终端：password / publickey / none 认证、PTY、shell、resize、keepalive
- [x] 主机密钥 TOFU（首次连接记录到 DO storage，后续指纹不一致阻断）
- [x] SSRF / DNS 防重绑定检查（CloudSSH `dns-check.ts`）与受限端口策略
- [x] 终端前端（xterm.js），视觉沿用 CF-Server-Monitor 暗色主题
- [x] 保存 SSH 主机（`webssh_hosts`）与加密凭据（AES-GCM，密钥由 `WEBSSH_SECRET_KEY` 或 `API_SECRET` 派生）
- [x] 命令片段（`webssh_snippets`）：分类（`category`）保存 / 按分类筛选 / 列表 / 删除 / 一键发送
- [x] SFTP 文件管理：目录浏览、下载（≤50MB，分块）、上传（≤20MB，分块）、新建目录、重命名、删除
- [x] 连接方式：直连 TCP 或 **Cloudflare Tunnel**（`cfTunnelHost` + 可选 Zero Trust Access Service Token，WebSocket SSH 通道，16KiB 分帧）
- [x] 闲置 10 分钟自动断开（DO 侧计时，接收任意终端输入/SFTP 操作会重置）
- [x] MCP 工具：`webssh_list_hosts`、`webssh_list_snippets`、`webssh_exec`（需 full scope）
- [ ] AI 运维助手（开关预留）
- [ ] keyboard-interactive 认证、跳板机、服务端发起 rekey（暂不支持，遇到会安全断开并提示）

## 开关（默认不配置即开启；需要关闭时再添加变量并设为 `false`）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `WEBSSH_ENABLED` | `true`（未设置也视为开启） | 总开关；设为 `false` 后 `/ssh*` 一律 404 |
| `WEBSSH_SFTP_ENABLED` | `true` | SFTP 文件管理；设为 `false` 后隐藏面板并由后端拒绝 SFTP 请求 |
| `WEBSSH_AI_ENABLED` | `true` | AI 运维助手（功能预留，尚未实现） |
| `WEBSSH_MCP_ENABLED` | `true` | WebSSH 的 MCP 工具（`webssh_*`）；设为 `false` 后工具列表隐藏且调用被拒绝 |

子开关只有总开关开启时才生效；修改后需要重新部署 Worker。`/api/config` 会返回 `webssh: { enabled, sftp, ai, mcp }`。

## 路由

| 路由 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /ssh/health` | 管理员登录态 / Bearer JWT | 返回开关与 `SSH_SESSION` DO 健康信息 |
| `GET /ssh/ws` | 管理员登录态 / Bearer JWT | WebSocket，转发到 `SshSession` DO |

`/ssh/ws` 的 Token 也支持 Cookie 或 `Authorization: Bearer <admin JWT>`；不支持公开看板或 App 口令。

## WebSocket 协议（`/ssh/ws`）

浏览器 → Worker（JSON 文本帧）：

```json
{ "type": "connect", "host": "1.2.3.4", "port": 22, "username": "root",
  "authMethod": "password", "password": "...", "privateKey": "",
  "cols": 100, "rows": 30 }
{ "type": "resize", "cols": 120, "rows": 40 }
{ "type": "ping", "id": "optional" }
```

连接就绪后，终端输入用文本帧（或二进制帧）；Worker → 浏览器：

- 二进制帧：终端输出（UTF-8）
- 文本帧（JSON）：`status` / `error` / `host_key_verified` / `host_key_changed` / `pong`
- 只有收到 `status` 且 `event = "shell_ready"` 后终端输入才会下发

凭据只存在于本次会话内存（Worker/DO），**不写入 D1 / DO storage / 日志**。

> 例外：只有在页面勾选“同时保存凭据”并点击“保存主机”时，凭据才会以 AES-GCM 密文写入 D1 的 `webssh_hosts.secret_cipher`。
> 不勾选时只保存主机信息，连接时需手动输入密码/私钥。`WEBSSH_SECRET_KEY` 未设置时回退到 `API_SECRET`，轮换 `API_SECRET` 会导致旧密文无法解密（需重新保存主机）。

## 额外 HTTP API（需管理员登录态，与 `/api/config` 共用 Cookie/Bearer）

| 路由 | 说明 |
| --- | --- |
| `GET /ssh/api/hosts` | 列出已保存主机（不返回凭据） |
| `POST /ssh/api/hosts` | 保存主机；`saveSecret=false` 则不保存密码/私钥 |
| `DELETE /ssh/api/hosts/:id` | 删除主机与凭据 |
| `GET /ssh/api/snippets` | 列出命令片段 |
| `POST /ssh/api/snippets` | 保存命令片段（`name` / `category` / `command`） |
| `DELETE /ssh/api/snippets/:id` | 删除命令片段 |

## MCP 工具（通过 cfsm 内置 `/mcp` 提供）

| 工具 | scope | 说明 |
| --- | --- | --- |
| `webssh_list_hosts` | read | 列出已保存 SSH 主机（不含凭据） |
| `webssh_list_snippets` | read | 列出命令片段 |
| `webssh_exec` | full | 在已保存且保存了凭据的主机上执行非交互命令（1–60s 超时，输出上限约 200KB）；`hostId` 或监控服务器 UUID `serverId` 二选一指定目标 |

`webssh_exec` 通过 `SSH_SESSION` DO 的 `/internal/exec` 执行（Worker 内部调用，不暴露公网路由），
返回 `{ ok, output, exitCode, error? }`；需 `WEBSSH_ENABLED` 与 `WEBSSH_MCP_ENABLED` 均未关闭（默认开启）。MCP 的执行仍受 SSRF 检查、主机指纹 TOFU、受限端口策略约束。

## 本地开发与构建

```bash
npm ci
npm run build:webssh-engine   # TS 引擎 -> src/webssh/engine-dist（修改 engine/ 下 TS 后务必执行并提交生成物）
npm run build:frontend        # 生成 dist/（主 Vue 应用已包含云服务器终端弹窗）
npm test                      # 上游测试 + test/webssh.test.js
npx wrangler dev
```

> 说明：`src/webssh/engine-dist` 是由 `scripts/build-webssh-engine.mjs` 用 TypeScript API 转译生成并提交的 ESM 文件；
> `src/webssh/engine/` 下的 TS 是源码。`npm test` 直接跑 JS 生成物，不依赖 esbuild。

## 安全边界

- 总开关默认开启；设为 `WEBSSH_ENABLED=false` 后 `/ssh*` 不暴露任何信息（404）
- `/ssh/health`、`/ssh/ws` 强制管理员鉴权
- 禁止连接内网/保留地址（SSRF 防护、DNS 防重绑定）与受限端口（如 80/443/3306 等）
- 主机密钥首次信任后持久化于 DO storage（key：`known_host:<host>:<port>`），指纹变化即阻断
- 终端内嵌在管理后台的服务器终端弹窗，沿用后台鉴权（Cookie / JWT）与同源 WebSocket
- 部署时需新增 `SSH_SESSION` DO 绑定与 `v2` migration（见 `wrangler.toml`）

## ⚠️ GitHub Actions 部署注意

本仓库的 `.github/workflows/deploy.yml` 在 CI 中会**重新生成** `wrangler.toml`，其模板已包含本扩展的 `SSH_SESSION` DO 绑定与 `v2` migration。
若从旧版本 fork 升级，请确认 CI 生成的 `wrangler.toml` 模板里包含：

```toml
[[durable_objects.bindings]]
name = "SSH_SESSION"
class_name = "SshSession"

[[migrations]]
tag = "v2"
new_sqlite_classes = ["SshSession"]

# ...保留原有 API_SECRET / API_USER_NAME / CORS_ALLOWED_ORIGINS
# 默认无需配置 WEBSSH_* 变量（未设置即开启）；需要关闭时再添加，例如：
# WEBSSH_ENABLED = "false"
```

或者在本地构建后直接 `wrangler deploy`（使用仓库根目录的 `wrangler.toml`，已包含所需绑定与迁移）。
