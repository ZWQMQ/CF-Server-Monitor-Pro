<template>
  <div class="modal-overlay active">
    <div class="modal-dialog server-terminal-dialog">
      <div class="modal-header">
        <div class="modal-title">CloudSSH · {{ server?.name || 'SSH 终端' }}</div>
        <button type="button" class="modal-close" @click="$emit('close')">✕</button>
      </div>
      <div class="server-terminal-body">
    <div class="settings-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline">
          <span>▸</span> SSH 登录信息
        </div>
        <div class="cloudssh-toolbar">
          <button type="button" class="btn btn-sm btn-blue" @click="openCreate">＋ 配置 SSH 主机</button>
          <button type="button" class="btn btn-sm" :disabled="loading" @click="loadHosts">↻ 刷新</button>
        </div>
      </div>
      <p class="cloudssh-hint">
        为这台监控服务器配置 SSH 登录信息。勾选“保存凭据”时密码/私钥以 AES-GCM 密文存于 D1；也可只存主机，连接时手动输入。
      </p>
      <p v-if="message" class="cloudssh-message" :class="{ 'is-error': messageType === 'error' }">{{ message }}</p>

      <div v-if="loading && !serverHosts.length" class="cloudssh-empty">加载中...</div>
      <div v-else-if="!serverHosts.length" class="cloudssh-empty">该服务器尚未配置 SSH 登录信息，请填写下方表单并保存。</div>
      <div v-else class="cloudssh-list">
        <div v-for="host in serverHosts" :key="host.id" class="cloudssh-row">
          <div class="cloudssh-row-main">
            <div class="cloudssh-row-title">
              <strong>{{ host.name || `${host.username}@${host.host}` }}</strong>
              <span v-if="host.has_secret" class="cloudssh-badge is-ok">已存凭据</span>
              <span v-else class="cloudssh-badge is-warn">未存凭据</span>
              <span v-if="host.transport_type === 'cf_tunnel'" class="cloudssh-badge is-ok">CF Tunnel</span>
            </div>
            <div class="cloudssh-row-sub">
              {{ host.username }}@{{ host.host }}:{{ host.port }} · {{ host.auth_method }}
              <template v-if="host.transport_type === 'cf_tunnel'"> · 隧道 → {{ host.cf_tunnel_host }}</template>
            </div>
          </div>
          <div class="cloudssh-row-actions">
            <button type="button" class="btn btn-sm btn-green" @click="openTerminal(host)">🖥️ {{ trans.cloudsshTerminal || '终端' }}</button>
            <button type="button" class="btn btn-sm btn-blue" @click="openEdit(host)">{{ trans.edit || '编辑' }}</button>
            <button type="button" class="btn btn-sm btn-red" :disabled="busy" @click="removeHost(host)">{{ trans.delete || '删除' }}</button>
          </div>
        </div>
      </div>

      <form v-if="showForm" class="cloudssh-form" @submit.prevent="saveHost">
        <div class="cloudssh-form-title">{{ editingId ? '编辑 SSH 主机' : '添加 SSH 主机' }}</div>
        <div class="form-row">
          <div class="form-group flex-1">
            <label class="form-label">名称（可选）</label>
            <input v-model.trim="form.name" class="form-input" type="text" maxlength="80" placeholder="例如 TW 主服务器">
          </div>
          <div class="form-group flex-1">
            <label class="form-label">主机 / IP</label>
            <input v-model.trim="form.host" class="form-input" type="text" required placeholder="例如 127.0.0.1">
          </div>
          <div class="form-group cloudssh-port">
            <label class="form-label">端口</label>
            <input v-model.number="form.port" class="form-input" type="number" min="1" max="65535" required>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group flex-1">
            <label class="form-label">用户名</label>
            <input v-model.trim="form.username" class="form-input" type="text" required placeholder="root">
          </div>
          <div class="form-group flex-1">
            <label class="form-label">认证方式</label>
            <select v-model="form.authMethod" class="form-select">
              <option value="password">密码</option>
              <option value="publickey">私钥</option>
              <option value="none">none</option>
            </select>
          </div>
          <div class="form-group flex-1">
            <label class="form-label">传输方式</label>
            <select v-model="form.transportType" class="form-select">
              <option value="direct">直连 TCP</option>
              <option value="cf_tunnel">Cloudflare Tunnel</option>
            </select>
          </div>
        </div>
        <template v-if="form.transportType === 'cf_tunnel'">
          <div class="form-row">
            <div class="form-group flex-1">
              <label class="form-label">Cloudflare 隧道域名 (cfTunnelHost)</label>
              <input v-model.trim="form.cfTunnelHost" class="form-input" type="text" placeholder="例如 ssh.example.com" spellcheck="false">
            </div>
            <div class="form-group flex-1">
              <label class="form-label">Access Client ID（可选）</label>
              <input v-model.trim="form.cfAccessClientId" class="form-input" type="text" placeholder="Service Token Client ID" spellcheck="false" autocomplete="off">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Access Client Secret（可选）{{ editingId && hasExistingAccessSecret ? '（留空表示保持不变）' : '' }}</label>
            <input v-model="form.cfAccessClientSecret" class="form-input" type="password" autocomplete="new-password" :placeholder="editingId && hasExistingAccessSecret ? '已保存，留空不修改' : 'Service Token Client Secret'">
          </div>
          <p class="cloudssh-hint">
            需先在服务器上运行 cloudflared 并把 SSH 暴露为隧道 WebSocket 服务；若隧道开启 Zero Trust Access，请填写 Service Token。
          </p>
        </template>
        <div v-if="form.authMethod === 'password'" class="form-group">
          <label class="form-label">密码{{ editingId ? '（留空表示保持不变）' : '' }}</label>
          <input v-model="form.password" class="form-input" type="password" autocomplete="new-password" :placeholder="editingId && hasExistingSecret ? '已保存，留空不修改' : ''">
        </div>
        <div v-if="form.authMethod === 'publickey'" class="form-group">
          <label class="form-label">私钥（OpenSSH / PEM）{{ editingId ? '（留空表示保持不变）' : '' }}</label>
          <textarea v-model="form.privateKey" class="form-input" rows="4" spellcheck="false" :placeholder="editingId && hasExistingSecret ? '已保存，留空不修改' : '-----BEGIN OPENSSH PRIVATE KEY-----'"></textarea>
        </div>
        <label class="cloudssh-check">
          <input v-model="form.saveSecret" type="checkbox" :disabled="form.authMethod === 'none'"> 保存凭据（AES-GCM 加密）
        </label>
        <div class="cloudssh-form-actions">
          <button type="submit" class="btn btn-sm btn-green" :disabled="busy">{{ busy ? '保存中...' : '保存' }}</button>
          <button type="button" class="btn btn-sm" :disabled="busy" @click="closeForm">取消</button>
        </div>
      </form>
    </div>

    <div v-show="terminalVisible" class="settings-section cloudssh-terminal-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline">
          <span>▸</span> SSH 终端
          <span class="cloudssh-term-target">{{ termTarget }}</span>
        </div>
        <div class="cloudssh-toolbar">
          <span class="cloudssh-state" :class="`is-${connStateKind}`">{{ connStateLabel }}</span>
          <button type="button" class="btn btn-sm btn-red" :disabled="!wsOpen" @click="disconnect">断开</button>
          <button type="button" class="btn btn-sm" @click="terminalVisible = false">收起</button>
        </div>
      </div>
      <div v-if="needsCredentials" class="cloudssh-term-auth">
        <span class="cloudssh-hint">该主机未保存凭据，请输入密码后连接：</span>
        <input v-model="termPassword" class="form-input cloudssh-term-password" type="password" autocomplete="new-password" placeholder="密码">
        <label class="cloudssh-check"><input v-model="termSaveSecret" type="checkbox"> 保存凭据</label>
        <button type="button" class="btn btn-sm btn-green" @click="connectPendingHost">连接</button>
      </div>
      <p class="cloudssh-hint">连接后请先点击下方终端区域使其获得焦点，再输入命令。</p>
      <div ref="terminalEl" class="cloudssh-xterm" @click="focusTerminal"></div>
      <p v-if="!featureFlags.sftp" class="cloudssh-message is-error">
        SFTP 已关闭（Worker 变量 WEBSSH_SFTP_ENABLED=false），请在 Cloudflare Dashboard 删除该变量或设为 true 后重新部署。
      </p>
    </div>

    <div v-show="sftpVisible" class="settings-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline"><span>▸</span> SFTP 文件</div>
      </div>
      <div class="cloudssh-sftp-toolbar">
        <button type="button" class="btn btn-sm" @click="sftpNavigate(parentPath(currentSftpPath))">↑</button>
        <input v-model="sftpPathInput" class="form-input" type="text" spellcheck="false" autocomplete="off" @keydown.enter.prevent="sftpNavigate(sftpPathInput)">
        <button type="button" class="btn btn-sm" @click="sftpNavigate(sftpPathInput)">打开</button>
        <button type="button" class="btn btn-sm" @click="sftpNavigate(currentSftpPath)">刷新</button>
        <button type="button" class="btn btn-sm" @click="onSftpMkdir">新建目录</button>
        <label class="btn btn-sm file-label">上传<input type="file" multiple hidden @change="onUploadFiles"></label>
      </div>
      <div class="cloudssh-sftp-list">
        <div v-if="!sftpEntries.length" class="cloudssh-empty">目录为空</div>
        <div v-for="entry in sortedSftpEntries" :key="entry.name" class="cloudssh-sftp-row">
          <span class="cloudssh-sftp-name" :class="{ 'is-dir': entry.type === 'dir' }" @click="onSftpEntryClick(entry)">
            {{ entry.type === 'dir' ? '📁' : '📄' }} {{ entry.name }}
          </span>
          <span class="cloudssh-sftp-size">{{ entry.type === 'dir' ? '-' : formatSize(entry.size) }}</span>
          <button v-if="entry.type !== 'dir'" type="button" class="btn btn-sm" @click="downloadSftp(entry)">下载</button>
          <button type="button" class="btn btn-sm" @click="renameSftp(entry)">重命名</button>
          <button type="button" class="btn btn-sm btn-red" @click="deleteSftp(entry)">删除</button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline"><span>▸</span> 命令片段</div>
        <select v-if="snippets.length" v-model="snippetCategoryFilter" class="form-select cloudssh-snippet-filter">
          <option value="">全部分类</option>
          <option v-for="cat in snippetCategories" :key="cat" :value="cat">{{ cat }}</option>
        </select>
      </div>
      <form class="cloudssh-snippet-form" @submit.prevent="saveSnippet">
        <div class="cloudssh-snippet-fields">
          <input v-model.trim="snippetName" class="form-input" type="text" maxlength="80" placeholder="名称（可选）">
          <input v-model.trim="snippetCategory" class="form-input cloudssh-snippet-category" type="text" maxlength="40" list="cloudsshSnippetCategories" placeholder="分类（可选）">
          <datalist id="cloudsshSnippetCategories">
            <option v-for="cat in snippetCategories" :key="cat" :value="cat"></option>
          </datalist>
        </div>
        <textarea v-model="snippetCommand" class="form-input cloudssh-snippet-command" rows="3" maxlength="8192" spellcheck="false" placeholder="命令（支持多行和换行），例如：&#10;df -h&#10;free -m"></textarea>
        <div class="cloudssh-snippet-actions">
          <button type="submit" class="btn btn-sm btn-green">保存片段</button>
        </div>
      </form>
      <div v-if="!filteredSnippets.length" class="cloudssh-empty">{{ snippets.length ? '该分类暂无命令片段' : '暂无命令片段' }}</div>
      <div v-else class="cloudssh-snippet-list">
        <div v-for="snippet in filteredSnippets" :key="snippet.id" class="cloudssh-snippet-row">
          <div class="cloudssh-row-main">
            <div class="cloudssh-row-title">
              {{ snippet.name }}
              <span v-if="snippet.category" class="cloudssh-badge is-ok">{{ snippet.category }}</span>
            </div>
            <div class="cloudssh-row-sub cloudssh-snippet-command-text">{{ snippet.command }}</div>
          </div>
          <div class="cloudssh-row-actions">
            <button type="button" class="btn btn-sm btn-green" @click="sendSnippet(snippet)">发送</button>
            <button type="button" class="btn btn-sm btn-red" @click="removeSnippet(snippet)">删除</button>
          </div>
        </div>
      </div>
    </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import http from '../../../utils/http'
import { getApiBases } from '../../../utils/config'

const props = defineProps({
  trans: { type: Object, required: true },
  apiIndex: { type: Number, default: 0 },
  server: { type: Object, required: true },
  show: { type: Boolean, default: true }
})
const emit = defineEmits(['close'])

// ── 主机管理 ────────────────────────────────────────────────────────────────
const hosts = ref([])
const loading = ref(false)
const busy = ref(false)
const message = ref('')
const messageType = ref('info')
const showForm = ref(false)
const editingId = ref(null)
const hasExistingSecret = ref(false)
const hasExistingAccessSecret = ref(false)
const featureFlags = ref({ enabled: true, sftp: true, ai: true, mcp: true })
const serverHosts = computed(() => hosts.value.filter((item) => String(item.server_id || '') === String(props.server?.id || '')))

const defaultForm = () => ({
  name: '',
  host: '',
  port: 22,
  username: 'root',
  authMethod: 'password',
  password: '',
  privateKey: '',
  transportType: 'direct',
  cfTunnelHost: '',
  cfAccessClientId: '',
  cfAccessClientSecret: '',
  saveSecret: true
})
const form = reactive(defaultForm())

const setMessage = (text, type = 'info') => {
  message.value = text || ''
  messageType.value = type
}

async function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase()
  const baseUrl = getApiBases()[props.apiIndex] || getApiBases()[0]
  let result
  if (method === 'GET') {
    result = await http.getByIndex(path, props.apiIndex)
  } else if (method === 'POST') {
    let body = {}
    try { body = options.body ? JSON.parse(options.body) : {} } catch (_) { throw new Error('请求体格式错误') }
    result = await http.postByIndex(path, body, props.apiIndex, { includeTurnstile: false })
  } else if (method === 'DELETE') {
    result = await http.delete(path, { baseUrl, includeTurnstile: false })
  } else {
    throw new Error(`不支持的请求方法: ${method}`)
  }
  if (!result || result.error) throw new Error(result?.error || '请求失败')
  return result.data
}

async function loadHosts() {
  loading.value = true
  try {
    const data = await api('/ssh/api/hosts')
    hosts.value = Array.isArray(data.hosts) ? data.hosts : []
    if (!serverHosts.value.length && !showForm.value) {
      openCreate()
    }
  } catch (error) {
    setMessage(`加载失败: ${error.message}`, 'error')
  } finally {
    loading.value = false
  }
}

async function loadFeatureFlags() {
  try {
    const data = await api('/api/config')
    const cfg = data && typeof data === 'object' && data.webssh ? data : (data?.data || {})
    if (cfg && cfg.webssh) {
      featureFlags.value = { enabled: true, sftp: true, ai: true, mcp: true, ...cfg.webssh }
    }
  } catch (_) {}
}

function resetForm() {
  Object.assign(form, defaultForm())
}

function openCreate() {
  editingId.value = null
  hasExistingSecret.value = false
  hasExistingAccessSecret.value = false
  resetForm()
  if (props.server) {
    form.name = props.server.name || ''
    const rawIp = String(props.server.ip_v4 || props.server.ip_v6 || '').trim()
    form.host = rawIp && rawIp !== '1' ? rawIp : '127.0.0.1'
  }
  showForm.value = true
  setMessage('')
}

function openEdit(host) {
  editingId.value = host.id
  hasExistingSecret.value = Boolean(host.has_secret)
  hasExistingAccessSecret.value = Boolean(host.has_access_secret)
  resetForm()
  form.name = host.name || ''
  form.host = host.host || ''
  form.port = Number(host.port) || 22
  form.username = host.username || 'root'
  form.authMethod = host.auth_method || 'password'
  form.transportType = host.transport_type === 'cf_tunnel' ? 'cf_tunnel' : 'direct'
  form.cfTunnelHost = host.cf_tunnel_host || ''
  form.cfAccessClientId = host.cf_access_client_id || ''
  form.saveSecret = Boolean(host.has_secret)
  showForm.value = true
  setMessage('')
}

function closeForm() {
  showForm.value = false
  editingId.value = null
  hasExistingSecret.value = false
  hasExistingAccessSecret.value = false
  resetForm()
}

async function saveHostPayload(payload) {
  return api('/ssh/api/hosts', { method: 'POST', body: JSON.stringify(payload) })
}

async function saveHost() {
  if (!form.host || !form.username) {
    setMessage('请填写主机和用户名', 'error')
    return
  }
  const payload = {
    id: editingId.value || undefined,
    serverId: props.server?.id || '',
    name: form.name,
    host: form.host,
    port: Number(form.port) || 22,
    username: form.username,
    authMethod: form.authMethod,
    password: form.authMethod === 'password' ? form.password : '',
    privateKey: form.authMethod === 'publickey' ? form.privateKey : '',
    transportType: form.transportType,
    cfTunnelHost: form.transportType === 'cf_tunnel' ? form.cfTunnelHost : '',
    cfAccessClientId: form.transportType === 'cf_tunnel' ? form.cfAccessClientId : '',
    cfAccessClientSecret: form.transportType === 'cf_tunnel' ? form.cfAccessClientSecret : '',
    saveSecret: form.saveSecret
  }
  busy.value = true
  try {
    await saveHostPayload(payload)
    setMessage(editingId.value ? '主机已更新' : '主机已添加')
    closeForm()
    await loadHosts()
  } catch (error) {
    setMessage(`保存失败: ${error.message}`, 'error')
  } finally {
    busy.value = false
  }
}

async function removeHost(host) {
  if (!confirm(`删除已保存主机“${host.name || `${host.username}@${host.host}`}”及其凭据？`)) return
  busy.value = true
  try {
    await api(`/ssh/api/hosts/${host.id}`, { method: 'DELETE' })
    setMessage('主机已删除')
    if (editingId.value === host.id) closeForm()
    await loadHosts()
  } catch (error) {
    setMessage(`删除失败: ${error.message}`, 'error')
  } finally {
    busy.value = false
  }
}

// ── 终端 ────────────────────────────────────────────────────────────────────
const terminalEl = ref(null)
const terminalVisible = ref(false)
const termTarget = ref('')
const termPassword = ref('')
const termSaveSecret = ref(false)
const needsCredentials = ref(false)
const wsOpen = ref(false)
const connStateKind = ref('offline')
const connStateLabel = ref('未连接')
const pendingHost = ref(null)

let term = null
let fitAddon = null
let ws = null
let decoder = new TextDecoder()
let shellReady = false
let pendingInput = ''
let resizeTimer = null

const setConnState = (kind, label) => {
  connStateKind.value = kind
  connStateLabel.value = label
}

function ensureTerminal() {
  if (term) return
  term = new Terminal({
    fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace",
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    convertEol: false,
    theme: {
      background: '#0a0e14',
      foreground: '#d3dae3',
      cursor: '#00d4aa',
      cursorAccent: '#0a0e14',
      selectionBackground: 'rgba(77, 166, 255, 0.35)',
      black: '#0a0e14', red: '#f85149', green: '#00d4aa', yellow: '#ffb870',
      blue: '#4da6ff', magenta: '#b392f0', cyan: '#39d2c0', white: '#d3dae3',
      brightBlack: '#8999af', brightRed: '#ff7b72', brightGreen: '#3fe0c0',
      brightYellow: '#ffd08a', brightBlue: '#79b8ff', brightMagenta: '#d2a8ff',
      brightCyan: '#56d4dd', brightWhite: '#ffffff'
    }
  })
  fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  term.onData((data) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    if (shellReady) {
      ws.send(data)
    } else {
      pendingInput += data
      if (pendingInput.length > 8192) pendingInput = pendingInput.slice(-8192)
    }
  })
  term.onResize(({ cols, rows }) => {
    if (ws && ws.readyState === WebSocket.OPEN && shellReady) {
      ws.send(JSON.stringify({ type: 'resize', cols, rows }))
    }
  })
  term.open(terminalEl.value)
  fitTerminal()
  term.focus()
  term.writeln('\x1b[36m[CF-Server-Monitor] WebSSH 终端\x1b[0m')
}

function fitTerminal() {
  if (!fitAddon || !terminalVisible.value) return
  try { fitAddon.fit() } catch (_) {}
}

function focusTerminal() {
  if (term) term.focus()
}

function writeLine(text, color = '90') {
  if (term) term.writeln(`\r\n\x1b[${color}m${text}\x1b[0m`)
}

function closeSocket() {
  if (!ws) return
  const old = ws
  ws = null
  wsOpen.value = false
  shellReady = false
  pendingInput = ''
  try { old.close(1000, 'reconnect') } catch (_) {}
}

function startConnection(payload, label) {
  terminalVisible.value = true
  termTarget.value = label || ''
  needsCredentials.value = false
  closeSocket()
  rejectAllSftp()
  nextTick(() => {
    ensureTerminal()
    fitTerminal()
    term.focus()
    if (term) term.reset()
    pendingInput = ''
    decoder = new TextDecoder()
    setConnState('connecting', '连接中')
    setMessage('')
    const bases = getApiBases()
    const apiBase = bases[props.apiIndex] || bases[0] || location.origin
    let wsBase = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`
    try {
      const parsed = new URL(apiBase)
      wsBase = `${parsed.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsed.host}`
    } catch (_) {}
    const socket = new WebSocket(`${wsBase}/ssh/ws`)
    socket.binaryType = 'arraybuffer'
    ws = socket
    wsOpen.value = true
    socket.onopen = () => {
      if (ws !== socket) return
      fitTerminal()
      socket.send(JSON.stringify({
        type: 'connect',
        ...payload,
        cols: term ? term.cols : 100,
        rows: term ? term.rows : 30
      }))
    }
    socket.onmessage = (event) => {
      if (ws !== socket) return
      if (event.data instanceof ArrayBuffer) {
        if (term) term.write(decoder.decode(new Uint8Array(event.data), { stream: true }))
        return
      }
      if (typeof event.data === 'string') {
        let parsed = null
        if (event.data.startsWith('{')) {
          try { parsed = JSON.parse(event.data) } catch (_) {}
        }
        if (parsed && typeof parsed === 'object') handleServerMessage(parsed)
        else if (term) term.write(event.data)
      }
    }
    socket.onclose = () => {
      if (ws !== socket) return
      ws = null
      wsOpen.value = false
      shellReady = false
      setConnState('offline', '已断开')
      sftpVisible.value = false
      rejectAllSftp()
    }
    socket.onerror = () => {
      if (ws !== socket) return
      setMessage('WebSocket 连接错误（可能未登录、WebSSH 未启用或连接被拒绝）', 'error')
      writeLine('[ssh error] WebSocket 连接错误', '31')
    }
  })
}

function openTerminal(host) {
  const label = `${host.username}@${host.host}:${host.port}`
  if (host.has_secret || host.auth_method === 'none') {
    startConnection({ hostId: host.id }, label)
    return
  }
  if (host.auth_method === 'publickey') {
    setMessage('该主机使用私钥认证且未保存私钥，请先点击“编辑”保存私钥', 'error')
    return
  }
  pendingHost.value = host
  needsCredentials.value = true
  termTarget.value = label
  termPassword.value = ''
  termSaveSecret.value = false
  terminalVisible.value = true
  nextTick(() => {
    ensureTerminal()
    fitTerminal()
    term.reset()
    term.writeln(`\x1b[33m主机 ${host.name} 未保存凭据，请在上方输入密码后点击连接。\x1b[0m`)
  })
}

async function connectPendingHost() {
  const host = pendingHost.value
  if (!host) return
  if (!termPassword.value) {
    setMessage('请输入密码', 'error')
    return
  }
  if (termSaveSecret.value) {
    try {
      await saveHostPayload({
        id: host.id, name: host.name, host: host.host, port: host.port,
        username: host.username, authMethod: 'password', password: termPassword.value,
        privateKey: '', saveSecret: true,
        transportType: host.transport_type === 'cf_tunnel' ? 'cf_tunnel' : 'direct',
        cfTunnelHost: host.cf_tunnel_host || '',
        cfAccessClientId: host.cf_access_client_id || '',
        cfAccessClientSecret: ''
      })
      await loadHosts()
      pendingHost.value = null
      startConnection({ hostId: host.id }, `${host.username}@${host.host}:${host.port}`)
      return
    } catch (error) {
      setMessage(`保存凭据失败: ${error.message}`, 'error')
      return
    }
  }
  const payload = {
    host: host.host, port: host.port, username: host.username, authMethod: 'password',
    password: termPassword.value, privateKey: '',
    transportType: host.transport_type === 'cf_tunnel' ? 'cf_tunnel' : 'direct',
    cfTunnelHost: host.cf_tunnel_host || '',
    cfAccessClientId: host.cf_access_client_id || '',
    cfAccessClientSecret: ''
  }
  pendingHost.value = null
  startConnection(payload, `${host.username}@${host.host}:${host.port}`)
}

function disconnect() {
  closeSocket()
  setConnState('offline', '已断开')
  sftpVisible.value = false
  rejectAllSftp()
}

function handleServerMessage(msg) {
  if (msg.type === 'sftp_result' || msg.type === 'sftp_error') {
    const pending = sftpPending.get(msg.id)
    if (pending) {
      clearTimeout(pending.timer)
      sftpPending.delete(msg.id)
      if (msg.type === 'sftp_error') pending.reject(new Error(msg.message || 'SFTP 操作失败'))
      else pending.resolve(msg)
    }
    return
  }
  if (msg.type === 'status') {
    if (msg.event === 'shell_ready') {
      shellReady = true
      setConnState('online', '已连接')
      fitTerminal()
      if (pendingInput && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(pendingInput)
        pendingInput = ''
      }
      nextTick(() => {
        fitTerminal()
        term?.focus()
      })
      if (featureFlags.value.sftp) {
        setMessage('连接已建立（WebSSH / SFTP 已就绪）')
        sftpVisible.value = true
        sftpNavigate('.')
      } else {
        setMessage('连接已建立（SFTP 已通过 WEBSSH_SFTP_ENABLED=false 关闭）')
        sftpVisible.value = false
      }
    } else if (msg.message) {
      setMessage(msg.message)
      if (msg.event === 'idle_timeout') {
        setMessage(msg.message, 'error')
        setConnState('offline', '已断开')
        writeLine(`[ssh] ${msg.message}`, '33')
      }
    }
    return
  }
  if (msg.type === 'host_key_verified') {
    writeLine(`[ssh] 首次连接，已记录主机指纹 (${msg.keyType}): ${msg.fingerprint}`, '33')
    return
  }
  if (msg.type === 'host_key_changed') {
    writeLine('[ssh] 主机密钥指纹不一致！', '31')
    writeLine(`      期望: ${msg.expectedFingerprint}`, '31')
    writeLine(`      实际: ${msg.fingerprint} (${msg.keyType})`, '31')
    return
  }
  if (msg.type === 'error') {
    const text = msg.message || '连接出错'
    setMessage(text, 'error')
    setConnState('error', '出错')
    writeLine(`[ssh error] ${text}${msg.event ? ` (${msg.event})` : ''}`, '31')
  }
}

// ── SFTP ────────────────────────────────────────────────────────────────────
const sftpVisible = ref(false)
const currentSftpPath = ref('.')
const sftpPathInput = ref('.')
const sftpEntries = ref([])
const sftpPending = new Map()
let sftpSeq = 0

const sortedSftpEntries = computed(() => [...sftpEntries.value].sort((a, b) => {
  const aDir = a.type === 'dir' ? 0 : 1
  const bDir = b.type === 'dir' ? 0 : 1
  if (aDir !== bDir) return aDir - bDir
  return String(a.name).localeCompare(String(b.name))
}))

function rejectAllSftp(reason = '连接已断开') {
  for (const [, pending] of sftpPending) {
    clearTimeout(pending.timer)
    pending.reject(new Error(reason))
  }
  sftpPending.clear()
}

function sftpRequest(type, payload = {}) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      reject(new Error('连接已断开'))
      return
    }
    const id = `s${++sftpSeq}`
    const timer = setTimeout(() => {
      sftpPending.delete(id)
      reject(new Error('SFTP 请求超时'))
    }, 30000)
    sftpPending.set(id, { resolve, reject, timer })
    ws.send(JSON.stringify({ type, id, ...payload }))
  })
}

function joinPath(base, name) {
  if (String(name).startsWith('/')) return name
  if (!base || base === '.') return name
  return `${String(base).replace(/\/+$/, '')}/${name}`
}

function parentPath(path) {
  const clean = String(path || '/').replace(/\/+$/, '')
  if (!clean || clean === '/') return '/'
  const index = clean.lastIndexOf('/')
  return index <= 0 ? '/' : clean.slice(0, index)
}

function formatSize(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(text) {
  const binary = atob(String(text || ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function sftpNavigate(path) {
  const target = String(path || '.').trim() || '.'
  try {
    const result = await sftpRequest('sftp_list', { path: target })
    currentSftpPath.value = result.path || target
    sftpPathInput.value = currentSftpPath.value
    sftpEntries.value = Array.isArray(result.entries) ? result.entries : []
  } catch (error) {
    setMessage(`SFTP: ${error.message}`, 'error')
  }
}

function onSftpEntryClick(entry) {
  if (entry.type === 'dir') sftpNavigate(joinPath(currentSftpPath.value, entry.name))
  else downloadSftp(entry)
}

async function downloadSftp(entry) {
  const path = joinPath(currentSftpPath.value, entry.name)
  const total = Number(entry.size) || 0
  if (total > 50 * 1024 * 1024) {
    setMessage(`文件过大（${formatSize(total)}），当前仅支持下载 50 MB 以内的文件`, 'error')
    return
  }
  try {
    setMessage(`正在下载 ${entry.name} ...`)
    const parts = []
    const chunkSize = 262144
    if (total === 0) {
      await sftpRequest('sftp_read', { path, offset: 0, length: 1 })
    } else {
      let offset = 0
      while (offset < total) {
        const length = Math.min(chunkSize, total - offset)
        const result = await sftpRequest('sftp_read', { path, offset, length })
        const bytes = base64ToBytes(result.data)
        if (!bytes.length) break
        parts.push(bytes)
        offset += bytes.length
      }
    }
    const blob = new Blob(parts)
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = entry.name
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    setMessage(`已下载 ${entry.name}`)
  } catch (error) {
    setMessage(`下载失败: ${error.message}`, 'error')
  }
}

async function onUploadFiles(event) {
  const files = Array.from(event.target.files || [])
  const MAX_UPLOAD = 20 * 1024 * 1024
  for (const file of files) {
    if (file.size > MAX_UPLOAD) {
      setMessage(`跳过 ${file.name}: 超过 20 MB 上限`, 'error')
      continue
    }
    try {
      setMessage(`正在上传 ${file.name} (${formatSize(file.size)}) ...`)
      const bytes = new Uint8Array(await file.arrayBuffer())
      const targetPath = joinPath(currentSftpPath.value, file.name)
      const chunkSize = 196608
      let offset = 0
      if (bytes.length === 0) {
        await sftpRequest('sftp_write', { path: targetPath, offset: 0, data: '' })
      }
      while (offset < bytes.length) {
        const part = bytes.subarray(offset, offset + chunkSize)
        await sftpRequest('sftp_write', { path: targetPath, offset, data: bytesToBase64(part) })
        offset += part.length
      }
      setMessage(`已上传 ${file.name}`)
    } catch (error) {
      setMessage(`上传 ${file.name} 失败: ${error.message}`, 'error')
    }
  }
  event.target.value = ''
  await sftpNavigate(currentSftpPath.value)
}

async function onSftpMkdir() {
  const name = prompt('新目录名称')
  if (!name) return
  try {
    await sftpRequest('sftp_mkdir', { path: joinPath(currentSftpPath.value, name) })
    await sftpNavigate(currentSftpPath.value)
  } catch (error) {
    setMessage(`创建目录失败: ${error.message}`, 'error')
  }
}

async function renameSftp(entry) {
  const next = prompt('新名称', entry.name)
  if (!next || next === entry.name) return
  try {
    await sftpRequest('sftp_rename', {
      from: joinPath(currentSftpPath.value, entry.name),
      to: joinPath(currentSftpPath.value, next)
    })
    await sftpNavigate(currentSftpPath.value)
  } catch (error) {
    setMessage(`重命名失败: ${error.message}`, 'error')
  }
}

async function deleteSftp(entry) {
  if (!confirm(`删除 ${entry.name}？`)) return
  try {
    await sftpRequest('sftp_delete', { path: joinPath(currentSftpPath.value, entry.name) })
    await sftpNavigate(currentSftpPath.value)
  } catch (error) {
    setMessage(`删除失败: ${error.message}`, 'error')
  }
}

// ── 命令片段 ────────────────────────────────────────────────────────────────
const snippets = ref([])
const snippetName = ref('')
const snippetCategory = ref('')
const snippetCommand = ref('')
const snippetCategoryFilter = ref('')

const snippetCategories = computed(() => {
  const seen = new Set()
  for (const snippet of snippets.value) {
    const category = String(snippet.category || '').trim()
    if (category) seen.add(category)
  }
  return [...seen].sort((a, b) => a.localeCompare(b))
})

const filteredSnippets = computed(() => {
  if (!snippetCategoryFilter.value) return snippets.value
  return snippets.value.filter((snippet) => String(snippet.category || '').trim() === snippetCategoryFilter.value)
})

async function loadSnippets() {
  try {
    const data = await api('/ssh/api/snippets')
    snippets.value = Array.isArray(data.snippets) ? data.snippets : []
  } catch (error) {
    setMessage(`加载命令片段失败: ${error.message}`, 'error')
  }
}

async function saveSnippet() {
  if (!snippetCommand.value.trim()) {
    setMessage('命令不能为空', 'error')
    return
  }
  try {
    await api('/ssh/api/snippets', {
      method: 'POST',
      body: JSON.stringify({ name: snippetName.value, category: snippetCategory.value, command: snippetCommand.value })
    })
    snippetName.value = ''
    snippetCategory.value = ''
    snippetCommand.value = ''
    await loadSnippets()
    setMessage('命令片段已保存')
  } catch (error) {
    setMessage(`保存片段失败: ${error.message}`, 'error')
  }
}

function sendSnippet(snippet) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !shellReady) {
    setMessage('终端尚未连接，无法发送命令片段', 'error')
    return
  }
  const text = String(snippet.command || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r')
  ws.send(text.endsWith('\r') ? text : text + '\r')
  setMessage(`已发送片段: ${snippet.name}`)
}

async function removeSnippet(snippet) {
  if (!confirm(`删除命令片段“${snippet.name}”？`)) return
  try {
    await api(`/ssh/api/snippets/${snippet.id}`, { method: 'DELETE' })
    await loadSnippets()
  } catch (error) {
    setMessage(`删除失败: ${error.message}`, 'error')
  }
}

// ── 生命周期 ────────────────────────────────────────────────────────────────
function handleWindowResize() {
  if (!terminalVisible.value) return
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(fitTerminal, 120)
}

onMounted(() => {
  window.addEventListener('resize', handleWindowResize)
  loadFeatureFlags().then(() => {
    if (!featureFlags.value.enabled) {
      setMessage('WebSSH 已在 Worker 变量中被关闭（WEBSSH_ENABLED=false），请在 Cloudflare Dashboard 将其改为 true 或删除该变量（默认开启）后重试。', 'error')
      return
    }
    loadHosts()
    loadSnippets()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleWindowResize)
  clearTimeout(resizeTimer)
  closeSocket()
  rejectAllSftp()
  if (term) {
    try { term.dispose() } catch (_) {}
    term = null
  }
})

watch(terminalVisible, (visible) => {
  if (visible) nextTick(() => { fitTerminal(); term?.focus() })
})
</script>
