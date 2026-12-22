# 通知中继 Worker（relay）

给只有 IPv6 出口的节点（例如 UT dev / wrangler dev）转发通知请求。

## 背景

UT 服务器只有 IPv6 出口。企业微信 API `qyapi.weixin.qq.com` 没有可用的 IPv6 通道，
从 UT 直接访问会在 TLS 握手阶段失败（`sslv3 alert handshake failure`），
而 cfsmp 的「企业微信通知」直接 POST 到该域名，于是报：

```text
企业微信通知发送失败: internal error
```

Cloudflare Workers 的出口可以正常访问企业微信，所以用一个独立的小 Worker 做中继：

```text
UT (IPv6) → Cloudflare Workers（IPv4/IPv6 双栈）→ qyapi.weixin.qq.com
```

## 部署

任选一种方式：

1. 配置 GitHub 仓库 secrets `CF_API_TOKEN`（需 Workers Scripts:Edit 权限）和
   `CF_ACCOUNT_ID` 后，推送 `relay/**` 到 `dev` / `guest`，由
   `.github/workflows/deploy-notify-relay.yml` 自动部署（缺少 secrets 时任务会安全跳过）。
2. 本机登录 Cloudflare 后手动部署：

   ```bash
   cd relay
   npx wrangler@4 login
   npx wrangler@4 deploy
   ```

3. 在 Cloudflare Dashboard 新建 Worker，粘贴 `relay/worker.js` 代码，并在 Settings → Variables
   中配置 `wrangler.toml` 里的 `ALLOWED_HOSTS` 和 `RELAY_TOKEN_SHA256`。

部署后 URL 形如 `https://cfsm-notify-relay.<你的 workers.dev 子域>.workers.dev`。

## 使用（无需改 cfsmp 代码）

cfsmp 通过 `tg_bot_token` 是否包含 `https://qyapi.weixin.qq.com` 来识别企业微信渠道，
并把通知 POST 到这个完整 URL。所以把「企业微信 Webhook」配置改成中继 URL 即可：

```text
https://<worker 域名>/<token>/https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<你的key>
```

`<token>` 在 UT 上执行 `cat /opt/cf-server-monitor-pro/.relay-token` 获取（文件权限 600）。
Worker 只校验 token 的 SHA-256，不保存明文 token。

请求处理流程：

1. 校验路径第一段 token 的 SHA-256 是否等于 `RELAY_TOKEN_SHA256`
2. 只允许 POST，目标必须是 `https://`，host 必须在 `ALLOWED_HOSTS` 内
3. 转发请求体到目标 URL，原样返回上游状态码与响应体

## 安全

- token 不写入仓库明文，只存哈希；明文只保存在 UT 的 `.relay-token` 和 cfsmp 通知配置里
- 白名单外域名一律 403，避免变成开放代理
- 仅支持 POST，请求体最大 64 KB
- 只用于通知转发，不记录通知内容或 webhook key
