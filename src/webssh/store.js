// WebSSH 扩展的数据存储（D1）：
//   - webssh_hosts     保存的 SSH 主机与加密凭据（AES-GCM，密钥由 Worker secret 派生）
//   - webssh_snippets  保存的命令片段
//
// 该文件属于下游扩展层；表结构在首次使用时按需创建，不改动上游的数据库迁移脚本。

const readyDbs = new WeakMap();

export async function ensureWebsshTables(db) {
  if (!db || typeof db.prepare !== 'function') {
    throw new Error('Database binding (DB) is not available');
  }
  let pending = readyDbs.get(db);
  if (!pending) {
    pending = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS webssh_hosts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL DEFAULT '',
          host TEXT NOT NULL,
          port INTEGER NOT NULL DEFAULT 22,
          username TEXT NOT NULL,
          auth_method TEXT NOT NULL DEFAULT 'password',
          secret_cipher TEXT,
          transport_type TEXT NOT NULL DEFAULT 'direct',
          cf_tunnel_host TEXT,
          cf_access_client_id TEXT,
          cf_access_client_secret_cipher TEXT,
          server_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `).run();
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS webssh_snippets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL DEFAULT '',
          command TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `).run();
      // 兼容旧库：为 webssh_hosts 补齐 Cloudflare Tunnel 相关列
      const columnMigrations = [
        "ALTER TABLE webssh_hosts ADD COLUMN transport_type TEXT NOT NULL DEFAULT 'direct'",
        'ALTER TABLE webssh_hosts ADD COLUMN cf_tunnel_host TEXT',
        'ALTER TABLE webssh_hosts ADD COLUMN cf_access_client_id TEXT',
        'ALTER TABLE webssh_hosts ADD COLUMN cf_access_client_secret_cipher TEXT',
        'ALTER TABLE webssh_hosts ADD COLUMN server_id TEXT',
        "ALTER TABLE webssh_snippets ADD COLUMN category TEXT NOT NULL DEFAULT ''"
      ];
      for (const sql of columnMigrations) {
        try { await db.prepare(sql).run(); } catch (_) { /* 列已存在 */ }
      }
    })();
    readyDbs.set(db, pending);
    pending.catch(() => readyDbs.delete(db));
  }
  await pending;
}

function toBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function getWebsshSecretKey(env) {
  const material = String(env?.WEBSSH_SECRET_KEY || env?.API_SECRET || '');
  if (!material) throw new Error('API_SECRET is required to protect saved SSH credentials');
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${material}:webssh-credentials`)
  );
  return crypto.subtle.importKey('raw', new Uint8Array(hash), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptWebsshSecret(env, secret) {
  const key = await getWebsshSecretKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(secret ?? {}));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.length);
  return toBase64(combined);
}

export async function decryptWebsshSecret(env, encoded) {
  if (!encoded) return {};
  const key = await getWebsshSecretKey(env);
  const combined = fromBase64(encoded);
  if (combined.length < 13) throw new Error('Invalid stored credential blob');
  const iv = combined.subarray(0, 12);
  const ciphertext = combined.subarray(12);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  const parsed = JSON.parse(new TextDecoder().decode(plaintext));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export function normalizeWebsshHostInput(raw = {}) {
  const host = String(raw.host ?? '').trim().replace(/^\[|\]$/g, '');
  if (!host || host.length > 255) return { error: '主机名无效' };
  const port = Number(raw.port ?? 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: '端口必须是 1-65535 的整数' };
  const username = String(raw.username ?? '').trim();
  if (!username || username.length > 128) return { error: '用户名无效' };
  const authMethod = raw.authMethod === 'publickey' || raw.authMethod === 'none' ? raw.authMethod : 'password';
  const name = String(raw.name ?? '').trim().slice(0, 80) || `${username}@${host}`;
  const password = typeof raw.password === 'string' ? raw.password : '';
  const privateKey = typeof raw.privateKey === 'string' ? raw.privateKey : '';
  const transportType = raw.transportType === 'cf_tunnel' ? 'cf_tunnel' : 'direct';
  const cfTunnelHost = String(raw.cfTunnelHost ?? '').trim()
    .replace(/^(https?|wss?):\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .toLowerCase();
  const cfAccessClientId = String(raw.cfAccessClientId ?? '').trim();
  const cfAccessClientSecret = typeof raw.cfAccessClientSecret === 'string' ? raw.cfAccessClientSecret : '';
  const serverId = String(raw.serverId ?? '').trim();
  if (serverId.length > 64) return { error: 'serverId 过长' };
  if (transportType === 'cf_tunnel') {
    if (!cfTunnelHost || cfTunnelHost.length > 253 || /[\s/:\\]/.test(cfTunnelHost) || !cfTunnelHost.includes('.')) {
      return { error: 'Cloudflare 隧道域名格式不正确（例如 ssh.example.com）' };
    }
  }
  if (cfAccessClientId.length > 256) return { error: 'Access Client ID 过长' };
  if (cfAccessClientSecret.length > 4096) return { error: 'Access Client Secret 过长' };
  if (password.length > 4096) return { error: '密码过长' };
  if (privateKey.length > 64 * 1024) return { error: '私钥内容过大' };
  return {
    host, port, username, authMethod, name, password, privateKey,
    transportType,
    cfTunnelHost: transportType === 'cf_tunnel' ? cfTunnelHost : '',
    cfAccessClientId: transportType === 'cf_tunnel' ? cfAccessClientId : '',
    cfAccessClientSecret: transportType === 'cf_tunnel' ? cfAccessClientSecret : '',
    serverId
  };
}

export async function listWebsshHosts(db) {
  await ensureWebsshTables(db);
  const result = await db.prepare(
    `SELECT id, name, host, port, username, auth_method,
            transport_type, cf_tunnel_host, cf_access_client_id, server_id,
            CASE WHEN secret_cipher IS NULL OR secret_cipher = '' THEN 0 ELSE 1 END AS has_secret,
            CASE WHEN cf_access_client_secret_cipher IS NULL OR cf_access_client_secret_cipher = '' THEN 0 ELSE 1 END AS has_access_secret,
            created_at, updated_at
     FROM webssh_hosts ORDER BY id DESC`
  ).all();
  return result?.results || [];
}

export async function getWebsshHostRow(db, id) {
  await ensureWebsshTables(db);
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  return await db.prepare('SELECT * FROM webssh_hosts WHERE id = ?').bind(numericId).first();
}

export async function saveWebsshHost(db, env, input) {
  await ensureWebsshTables(db);
  const data = normalizeWebsshHostInput(input);
  if (data.error) throw new Error(data.error);
  const now = Date.now();
  const saveSecret = input.saveSecret !== false;
  const hasSecretInput = data.authMethod !== 'none' && (data.password.length > 0 || data.privateKey.length > 0);
  let secretCipher = null;
  let updateSecret = false;
  if (hasSecretInput) {
    if (saveSecret) {
      secretCipher = await encryptWebsshSecret(env, {
        password: data.authMethod === 'password' ? data.password : '',
        privateKey: data.authMethod === 'publickey' ? data.privateKey : ''
      });
      updateSecret = true;
    }
  }
  let accessSecretCipher = null;
  let updateAccessSecret = false;
  if (saveSecret && data.transportType === 'cf_tunnel' && data.cfAccessClientSecret.length > 0) {
    accessSecretCipher = await encryptWebsshSecret(env, { clientSecret: data.cfAccessClientSecret });
    updateAccessSecret = true;
  }
  let id = Number(input.id);
  if (!(Number.isInteger(id) && id > 0) && data.serverId) {
    // 同一台监控服务器只保留一份 SSH 配置：若已存在则更新该记录
    const existingByServer = await db.prepare('SELECT id FROM webssh_hosts WHERE server_id = ? ORDER BY id DESC LIMIT 1')
      .bind(data.serverId).first();
    if (existingByServer?.id) id = Number(existingByServer.id);
  }
  if (Number.isInteger(id) && id > 0) {
    const existing = await getWebsshHostRow(db, id);
    if (!existing) return { error: 'not_found' };
    const setParts = [
      'name = ?', 'host = ?', 'port = ?', 'username = ?', 'auth_method = ?',
      'transport_type = ?', 'cf_tunnel_host = ?', 'cf_access_client_id = ?',
      'server_id = ?', 'updated_at = ?'
    ];
    const values = [
      data.name, data.host, data.port, data.username, data.authMethod,
      data.transportType, data.cfTunnelHost || null, data.cfAccessClientId || null,
      data.serverId || null, now
    ];
    // 不勾选“保存凭据”时，同时清除旧的 SSH 凭据与 Access Client Secret，
    // 避免界面上显示“不保存”但旧密文仍留在 D1。
    const clearAllSecrets = saveSecret === false;
    if (updateSecret) { setParts.push('secret_cipher = ?'); values.push(secretCipher); }
    else if (input.clearSecret === true || clearAllSecrets) { setParts.push('secret_cipher = NULL'); }
    if (updateAccessSecret) { setParts.push('cf_access_client_secret_cipher = ?'); values.push(accessSecretCipher); }
    else if (input.clearAccessSecret === true || clearAllSecrets) { setParts.push('cf_access_client_secret_cipher = NULL'); }
    values.push(id);
    await db.prepare(`UPDATE webssh_hosts SET ${setParts.join(', ')} WHERE id = ?`).bind(...values).run();
    return { id };
  }
  const result = await db.prepare(
    `INSERT INTO webssh_hosts (name, host, port, username, auth_method, secret_cipher,
       transport_type, cf_tunnel_host, cf_access_client_id, cf_access_client_secret_cipher, server_id,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    data.name, data.host, data.port, data.username, data.authMethod,
    updateSecret ? secretCipher : null,
    data.transportType, data.cfTunnelHost || null, data.cfAccessClientId || null,
    updateAccessSecret ? accessSecretCipher : null, data.serverId || null,
    now, now
  ).run();
  const newId = Number(result?.meta?.last_row_id ?? result?.meta?.lastRowId ?? 0) || null;
  return { id: newId };
}

export async function deleteWebsshHost(db, id) {
  await ensureWebsshTables(db);
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return false;
  const result = await db.prepare('DELETE FROM webssh_hosts WHERE id = ?').bind(numericId).run();
  return Number(result?.meta?.changes ?? 0) > 0;
}

export async function getWebsshHostWithSecret(db, env, id) {
  const row = await getWebsshHostRow(db, id);
  if (!row) return null;
  const secret = row.secret_cipher ? await decryptWebsshSecret(env, row.secret_cipher) : {};
  const accessSecret = row.cf_access_client_secret_cipher
    ? await decryptWebsshSecret(env, row.cf_access_client_secret_cipher) : {};
  return {
    id: row.id,
    name: row.name,
    host: row.host,
    port: row.port,
    username: row.username,
    authMethod: row.auth_method,
    password: typeof secret.password === 'string' ? secret.password : '',
    privateKey: typeof secret.privateKey === 'string' ? secret.privateKey : '',
    transportType: row.transport_type === 'cf_tunnel' ? 'cf_tunnel' : 'direct',
    cfTunnelHost: row.cf_tunnel_host || '',
    cfAccessClientId: row.cf_access_client_id || '',
    cfAccessClientSecret: typeof accessSecret.clientSecret === 'string' ? accessSecret.clientSecret : '',
    serverId: row.server_id || ''
  };
}

export async function listWebsshSnippets(db) {
  await ensureWebsshTables(db);
  const result = await db.prepare(
    'SELECT id, name, command, category, created_at, updated_at FROM webssh_snippets ORDER BY id DESC'
  ).all();
  return result?.results || [];
}

export async function saveWebsshSnippet(db, raw = {}) {
  await ensureWebsshTables(db);
  const name = String(raw.name ?? '').trim().slice(0, 80);
  const command = String(raw.command ?? '').trim();
  const category = String(raw.category ?? '').trim().slice(0, 40);
  if (!command) throw new Error('命令不能为空');
  if (command.length > 8192) throw new Error('命令过长（最多 8192 字符）');
  const now = Date.now();
  const id = Number(raw.id);
  if (Number.isInteger(id) && id > 0) {
    const existing = await db.prepare('SELECT id FROM webssh_snippets WHERE id = ?').bind(id).first();
    if (!existing) return { error: 'not_found' };
    await db.prepare('UPDATE webssh_snippets SET name = ?, command = ?, category = ?, updated_at = ? WHERE id = ?')
      .bind(name || command.slice(0, 40), command, category, now, id).run();
    return { id };
  }
  const result = await db.prepare(
    'INSERT INTO webssh_snippets (name, command, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(name || command.slice(0, 40), command, category, now, now).run();
  return { id: Number(result?.meta?.last_row_id ?? result?.meta?.lastRowId ?? 0) || null };
}

export async function deleteWebsshSnippet(db, id) {
  await ensureWebsshTables(db);
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return false;
  const result = await db.prepare('DELETE FROM webssh_snippets WHERE id = ?').bind(numericId).run();
  return Number(result?.meta?.changes ?? 0) > 0;
}
