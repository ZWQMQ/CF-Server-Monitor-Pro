# CF-Server-Monitor-Pro

> 基于 [huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor)（原作者：**huilang-me**）二次开发的独立维护版本，由 **ZWQMQ** 维护，与原作者无关。感谢原作者的开源工作；原项目的监控、Agent、主题、文档等版权归原作者所有。  
> WebSSH / SFTP 协议栈移植自 [newbietan/CloudSSH](https://github.com/newbietan/CloudSSH)（Apache-2.0，许可与 NOTICE 保留在 `src/webssh/engine/`）。

CF-Server-Monitor-Pro 是一款部署在 Cloudflare Workers 上的轻量级多服务器监控面板（D1 + Durable Objects），在保留原项目监控、告警、主题、REST API 与 MCP 能力的基础上，增加了 **WebSSH / SFTP / Cloudflare Tunnel / MCP 远程执行** 等 Pro 功能。

- 当前仓库：<https://github.com/ZWQMQ/CF-Server-Monitor-Pro>
- 原项目：<https://github.com/huilang-me/CF-Server-Monitor>
- 原项目 Agent（Go 探针）：<https://github.com/huilang-me/cfsm-agent>
- API 文档：[API.md](API.md)
- WebSSH 详细说明：[docs/WEBSSH.md](docs/WEBSSH.md)

## Pro 版新增功能

### 1. WebSSH 终端（内嵌管理后台）

- 在管理后台的**服务器列表每一行**，点击 `编辑` 与 `删除` 之间的 **🖥️ 终端** 按钮，打开该服务器专属的 CloudSSH 弹窗
- 每台监控服务器对应一份独立的 SSH 登录配置（`webssh_hosts.server_id` 关联；同一台服务器重复保存会更新原记录）
- 支持 `password` / `publickey` / `none` 认证，以及 PTY、resize、keepalive
- 凭据可选择保存或仅临时输入：
  - 勾选保存时，密码 / 私钥 / Access Client Secret 使用 **AES-GCM** 加密后存入 D1（密钥由 `WEBSSH_SECRET_KEY` 或 `API_SECRET` 派生）
  - 不勾选时只在本次连接内存中使用，不落库
- 主机密钥采用 TOFU（首次信任）：首次连接记录指纹到 `SSH_SESSION` Durable Object storage，后续指纹不一致会阻断并提示
- 终端使用 xterm.js，视觉沿用后台暗色主题；连接后自动聚焦终端区域，支持粘贴和命令片段多行发送
- **闲置超过 10 分钟自动断开**（服务端 DO 计时；终端输入、resize、SFTP 操作会重置计时），超时会给出提示并关闭连接，释放 DO 资源
- 也支持手动点击「断开」或关闭弹窗立即断开；「收起」只是隐藏终端面板，不会断开连接

### 2. 连接方式：直连 TCP / Cloudflare Tunnel

- **直连 TCP**：使用 Cloudflare Workers `cloudflare:sockets` 连接目标 SSH 服务器
- **Cloudflare Tunnel**：通过 `cfTunnelHost`（cloudflared 暴露的 WebSocket SSH 入口）连接，可配置 Zero Trust Access Service Token（`CF-Access-Client-Id` / `CF-Access-Client-Secret`）
- 两种方式共用同一套 SSH 引擎；MCP 的 `webssh_exec` 同样支持两种方式
- 安全防护：拒绝内网 / 保留地址与受限端口；DNS 解析校验；Cloudflare Tunnel 域名校验

### 3. SFTP 文件管理

连接 SSH 后弹窗内自动加载 SFTP 面板，支持：

- 目录浏览、进入目录、返回上级
- 文件上传（≤ 20 MB，分块上传）
- 文件下载（≤ 50 MB，分块下载）
- 新建目录、重命名、删除

### 4. 命令片段（分类 + 多行）

- 保存常用命令片段，支持「分类」字段，可按分类筛选、显示分类标签
- 命令输入框为**多行可调整大小**的文本框，支持换行；发送到终端时按行依次回车执行
- 支持一键发送到当前终端会话、删除片段
- 上限 8192 字符；数据存于 D1 `webssh_snippets` 表

### 5. MCP 工具

在原有 `/mcp` 服务上新增以下工具（需先启用 MCP 客户端配置；`webssh_exec` 需 full scope）：

| 工具 | scope | 说明 |
| --- | --- | --- |
| `webssh_list_hosts` | read | 列出已保存的 SSH 主机（不返回凭据；含 `serverId` / `server_id`） |
| `webssh_list_snippets` | read | 列出命令片段（含分类） |
| `webssh_exec` | full | 在已保存凭据的主机上执行非交互命令，1–60 秒超时，返回 stdout/stderr 与退出码 |

`webssh_exec` 可用 `hostId`（来自 `webssh_list_hosts`）或监控服务器 UUID `serverId` 指定目标；支持直连 TCP 与 Cloudflare Tunnel。示例：

```json
{
  "name": "webssh_exec",
  "arguments": {
    "serverId": "监控服务器的UUID",
    "command": "uptime",
    "timeout_ms": 30000
  }
}
```

限制：MCP 只支持非交互式命令执行，不支持交互式终端会话或 SFTP 传输。

### 6. 功能开关（默认全部开启）

以下开关**无需配置**（未设置即开启）；只有需要关闭功能时，才在 Cloudflare Dashboard 或 `wrangler.toml` 的 `[vars]` 中添加同名变量并设为 `"false"`：

| 变量 | 说明 |
| --- | --- |
| `WEBSSH_ENABLED` | 总开关；设为 `false` 后 `/ssh*` 路由一律返回 404 |
| `WEBSSH_SFTP_ENABLED` | SFTP 文件管理；设为 `false` 后隐藏 SFTP 面板并由后端拒绝 SFTP 请求 |
| `WEBSSH_MCP_ENABLED` | WebSSH 的 MCP 工具（`webssh_*`）；设为 `false` 后工具列表隐藏且调用被拒绝 |
| `WEBSSH_AI_ENABLED` | AI 运维助手预留开关（AI 功能尚未实现） |

> 如果之前在 Cloudflare Dashboard 设置过 `WEBSSH_* = "false"`，请先删除这些旧变量，否则显式的 `false` 会覆盖默认开启。

### 7. 其他界面调整

- 管理后台设置页改为自适应双列瀑布流布局（窗口 ≤ 1024px 自动切换单列，≤ 768px 表单行纵向堆叠），各设置卡片保持自身高度，不再被同行最高卡片拉伸
- 服务器列表「终端」入口与 SSH 配置全部收进对应服务器的弹窗内，不再有独立 `/ssh` 页面或 CloudSSH 标签页

## 部署

### 方式一：GitHub Actions（推荐）

本仓库 `.github/workflows/deploy.yml` 会在 `main` 分支推送时自动重新生成并部署 Worker；其模板已包含：

- `DB` D1 绑定
- `METRICS_BROADCASTER` Durable Object（`v1` migration）
- `SSH_SESSION` Durable Object（`v2` migration，类名 `SshSession`）
- `API_SECRET` / `API_USER_NAME` / `CORS_ALLOWED_ORIGINS` 变量占位

使用前请在本仓库 **Settings → Secrets and variables → Actions** 配置：

- `CF_ACCOUNT_ID`
- `CF_API_TOKEN`（需有 Workers 部署权限）
- `D1_DATABASE_ID`
- `API_SECRET`
- `API_USER_NAME`
- `CORS_ALLOWED_ORIGINS`

`deploy-github-page.yml` 用于静态前端部署（可选），需要的 secrets 以该 workflow 内部引用为准（如 `API_BASE` 等）。

也可以在 Actions 页面手动触发 **Deploy to Cloudflare Workers** 的 `workflow_dispatch`。

### 方式二：本地构建部署

```bash
npm install
npm run build:webssh-engine   # 仅修改 src/webssh/engine/ 下 TS 时需要重新生成 engine-dist
npm run build:frontend        # 生成 dist/
npx wrangler deploy           # 使用仓库根 wrangler.toml（需自行配置 database_id 等）
```

- 仓库根 `wrangler.toml` 已包含 `SSH_SESSION` DO 绑定与 `v2` migration
- 首次使用 D1 表（`webssh_hosts`、`webssh_snippets` 等）会在请求时自动创建 / 迁移，无需手动执行 SQL
- 如之前部署过旧版并设置过 `WEBSSH_* = "false"`，记得删除旧变量（默认开启）

## 使用

1. 登录管理后台，进入服务器列表；点击某台服务器的 **🖥️ 终端** 按钮
2. 首次使用填写该服务器的 SSH 登录信息（主机/IP、端口、用户名、认证方式、直连或 Cloudflare Tunnel）；主机/IP 输入框示例为 `127.0.0.1`
3. 保存后点击行内「终端」按钮（或保存并连接）即可在弹窗中使用终端；连接成功后下方会加载 SFTP 面板和命令片段
4. 若需 MCP 使用：先在终端弹窗中为对应服务器保存可用的 SSH 凭据，再通过 MCP 调用 `webssh_list_hosts` / `webssh_exec`

## 说明

- 原有的监控、告警、主题、REST API 等文档请参考原项目仓库与本仓库保留的 [API.md](API.md)、[theme-develop.md](theme-develop.md)、docs 等文件
- 原项目 README 已被本独立版 README 替换，仅保留来源声明与 Pro 功能说明
- 该仓库为独立维护版本，不向上游提交 PR，也不自动同步上游更改
