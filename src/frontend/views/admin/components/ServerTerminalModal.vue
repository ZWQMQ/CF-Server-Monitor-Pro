<template>
  <div class="modal-overlay active">
    <div class="modal-dialog server-terminal-dialog">
      <div class="modal-header">
        <div class="modal-title">CloudSSH · {{ server?.name || 'SSH 终端' }}</div>
        <button type="button" class="modal-close" @click="$emit('close')">✕</button>
      </div>
      <div class="server-terminal-body">
    <div v-if="guest" class="settings-section">
      <div class="section-title"><span>▸</span> 访客预览</div>
      <p class="cloudssh-hint">访客模式：仅展示终端页面，不会建立 SSH 连接，也不能配置主机或执行命令。</p>
    </div>
    <div v-if="!guest" class="settings-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline">
          <span>▸</span> SSH 登录信息
        </div>
        <div class="cloudssh-toolbar">
          <button type="button" class="btn btn-sm btn-blue" @click="openCreate">＋ 配置 SSH 主机</button>
          <button type="button" class="btn btn-sm" :disabled="loading" @click="loadHosts()">↻ 刷新</button>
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
              <span v-if="isHostOpen(host.id)" class="cloudssh-badge is-ok">标签已打开</span>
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

    <div class="cloudssh-tabbar">
      <div class="cloudssh-tabbar-scroll" role="tablist" aria-label="SSH 会话标签">
        <div
          v-for="tab in tabs"
          :key="tab.key"
          class="cloudssh-tab"
          :class="{ 'is-active': tab.key === activeTabKey }"
        >
          <button
            type="button"
            class="cloudssh-tab-main"
            role="tab"
            :aria-selected="tab.key === activeTabKey"
            :title="tabLabel(tab.host)"
            @click="activateTab(tab.key)"
          >
            <span class="cloudssh-tab-dot" :class="`is-${tab.state || 'offline'}`"></span>
            <span class="cloudssh-tab-label">{{ tabLabel(tab.host) }}</span>
          </button>
          <button v-if="!guest" type="button" class="cloudssh-tab-close" title="关闭标签" aria-label="关闭标签" @click.stop="closeTab(tab.key)">×</button>
        </div>
        <button v-if="!guest" type="button" class="cloudssh-tab-add" title="打开新标签" aria-label="打开新标签" @click="showHostPicker = !showHostPicker">＋</button>
      </div>
      <p class="cloudssh-tab-hint">
        <template v-if="guest">访客模式：仅展示终端页面，不会自动连接，也不能发送命令。</template>
        <template v-else-if="tabs.length">每个标签保持独立的 SSH 会话、SFTP 与 AI 对话；切换标签不会断开连接或重置各标签自己的 Auto 倒计时。点击 ＋ 可打开其他已保存主机的标签。</template>
        <template v-else>当前没有打开的终端标签。点击上方主机行的「终端」按钮，或点击「＋」选择已保存的 SSH 主机打开第一个标签。</template>
      </p>
      <div v-if="!guest && showHostPicker" class="cloudssh-tab-picker">
        <div class="cloudssh-picker-head">
          <strong>打开 SSH 标签</strong>
          <button type="button" class="btn btn-sm" @click="showHostPicker = false">关闭</button>
        </div>
        <div v-if="!hosts.length" class="cloudssh-empty">暂无已保存的 SSH 主机。请先在对应监控服务器的终端弹窗中配置 SSH 主机。</div>
        <div v-else class="cloudssh-picker-list">
          <button v-for="host in hosts" :key="host.id" type="button" class="cloudssh-picker-row" @click="openTerminal(host)">
            <span class="cloudssh-picker-main">
              <strong>{{ tabLabel(host) }}</strong>
              <span>{{ serverLabelFor(host) }} · {{ host.username }}@{{ host.host }}:{{ host.port }} · {{ host.auth_method }}</span>
            </span>
            <span class="cloudssh-badge" :class="{ 'is-ok': isHostOpen(host.id) }">{{ isHostOpen(host.id) ? '切换到标签' : '打开新标签' }}</span>
          </button>
        </div>
      </div>
    </div>

    <div class="cloudssh-session-host">
      <ServerTerminalSession
        v-for="tab in tabs"
        v-show="tab.key === activeTabKey"
        :key="tab.key"
        :ref="(el) => setSessionRef(tab.key, el)"
        :host="tab.host"
        :api-index="apiIndex"
        :feature-flags="featureFlags"
        :active="tab.key === activeTabKey"
        :ai-config="aiConfig"
        :save-host-payload="saveHostPayload"
        :guest="guest"
        @state="setTabState(tab.key, $event)"
        @host-saved="loadHosts()"
      />
    </div>

    <div class="settings-section cloudssh-collapse-section cloudssh-snippets-panel">
      <div class="section-header-row">
        <button type="button" class="section-title section-title-inline cloudssh-collapse-toggle" :aria-expanded="snippetsOpen" @click="toggleSnippets">
          <span class="cloudssh-collapse-arrow" :class="{ open: snippetsOpen }">▸</span> 命令片段
        </button>
      </div>
      <div v-show="snippetsOpen" class="cloudssh-collapse-body">
      <fieldset :disabled="guest" style="border: 0; margin: 0; padding: 0; min-width: 0;">
      <form class="cloudssh-snippet-form" :class="{ 'is-editing': editingSnippetId }" @submit.prevent="saveSnippet">
        <div class="cloudssh-snippet-fields">
          <input v-model.trim="snippetName" class="form-input" type="text" maxlength="80" placeholder="名称（可选）">
          <input v-model.trim="snippetCategory" class="form-input cloudssh-snippet-category" type="text" maxlength="40" placeholder="分类（可选）">
        </div>
        <div v-if="snippetCategories.length" class="cloudssh-snippet-category-chips">
          <span class="cloudssh-snippet-category-label">快速选择分类：</span>
          <button
            v-for="cat in snippetCategories"
            :key="cat"
            type="button"
            class="cloudssh-category-chip"
            :class="{ active: snippetCategory === cat }"
            @click="snippetCategory = snippetCategory === cat ? '' : cat"
          >{{ cat }}</button>
        </div>
        <textarea v-model="snippetCommand" class="form-input cloudssh-snippet-command" rows="3" maxlength="8192" spellcheck="false" placeholder="命令（支持多行和换行），例如：&#10;df -h&#10;free -m"></textarea>
        <div class="cloudssh-snippet-actions">
          <span v-if="editingSnippetId" class="cloudssh-snippet-editing-hint">正在编辑片段</span>
          <button v-if="editingSnippetId" type="button" class="btn btn-sm" @click="cancelSnippetEdit">取消编辑</button>
          <button type="submit" class="btn btn-sm btn-green">{{ editingSnippetId ? '保存修改' : '保存片段' }}</button>
        </div>
      </form>
      <div v-if="snippets.length" class="cloudssh-snippet-list-toolbar">
        <span class="cloudssh-snippet-category-label">分类筛选：</span>
        <select v-model="snippetCategoryFilter" class="form-select cloudssh-snippet-filter">
          <option value="">全部分类</option>
          <option v-for="cat in snippetCategories" :key="cat" :value="cat">{{ cat }}</option>
        </select>
      </div>
      <div v-if="!filteredSnippets.length" class="cloudssh-empty">{{ snippets.length ? '该分类暂无命令片段' : '暂无命令片段' }}</div>
      <div v-else class="cloudssh-snippet-list">
        <div v-for="snippet in filteredSnippets" :key="snippet.id" class="cloudssh-snippet-row">
          <div class="cloudssh-row-main">
            <div class="cloudssh-row-title">
              {{ snippet.name }}
              <span v-if="snippet.category" class="cloudssh-badge is-ok">{{ snippet.category }}</span>
            </div>
          </div>
          <div class="cloudssh-row-actions">
            <button type="button" class="btn btn-sm" @click="editSnippet(snippet)">编辑</button>
            <button type="button" class="btn btn-sm btn-green" @click="sendSnippet(snippet)">发送</button>
            <button type="button" class="btn btn-sm btn-red" @click="removeSnippet(snippet)">删除</button>
          </div>
        </div>
      </div>
      </fieldset>
      </div>
    </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import http from '../../../utils/http'
import { getApiBases } from '../../../utils/config'
import { getDefaultHostFromServer } from '../../../utils/serverIp'
import ServerTerminalSession from './ServerTerminalSession.vue'

const props = defineProps({
  trans: { type: Object, required: true },
  apiIndex: { type: Number, default: 0 },
  server: { type: Object, required: true },
  show: { type: Boolean, default: true },
  servers: { type: Array, default: () => [] },
  guest: { type: Boolean, default: false }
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
const aiConfig = ref({ loaded: false, enabled: true, configured: false, model: '', error: '' })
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

async function loadHosts(initialStart = false) {
  loading.value = true
  try {
    const data = await api('/ssh/api/hosts')
    hosts.value = Array.isArray(data.hosts) ? data.hosts : []
    // 同步已打开标签的主机元数据（例如保存凭据后的 has_secret），不重建会话。
    for (const tab of tabs.value) {
      const fresh = hosts.value.find((item) => String(item.id) === String(tab.host.id))
      if (fresh) Object.assign(tab.host, fresh)
    }
    if (initialStart) {
      if (!serverHosts.value.length && !showForm.value) {
        openCreate()
      } else if (serverHosts.value.length === 1 && !showForm.value && !tabs.value.length) {
        // 已保存且唯一的 SSH 配置：打开弹窗后直接进入终端标签
        openTerminal(serverHosts.value[0])
      }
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

async function loadAiStatus() {
  try {
    const data = await api('/ssh/api/ai/status')
    aiConfig.value = {
      loaded: true,
      enabled: data?.enabled !== false,
      configured: data?.configured === true,
      model: data?.model || '',
      error: data?.error || ''
    }
  } catch (error) {
    aiConfig.value = { loaded: true, enabled: false, configured: false, model: '', error: error?.message || 'AI 状态不可用' }
  }
}

// ── 多标签会话 ──────────────────────────────────────────────────────────────
const tabs = ref([])
const activeTabKey = ref('')
const showHostPicker = ref(false)
const sessionRefs = new Map()
let tabSeq = 0

function tabLabel(host) {
  return host?.name || `${host?.username || ''}@${host?.host || ''}:${host?.port || 22}`
}

function serverLabelFor(host) {
  const found = (props.servers || []).find((item) => String(item.id) === String(host?.server_id || ''))
  if (found) return found.name || found.id || '监控服务器'
  return host?.server_id ? `服务器 ${host.server_id}` : '未绑定监控服务器'
}

function isHostOpen(hostId) {
  return tabs.value.some((tab) => String(tab.host.id) === String(hostId))
}

function openTerminal(host) {
  if (!host) return
  showHostPicker.value = false
  const existing = tabs.value.find((tab) => String(tab.host.id) === String(host.id))
  if (existing) {
    Object.assign(existing.host, host)
    activeTabKey.value = existing.key
    return
  }
  const hasCredential = Boolean(host.has_secret) || host.auth_method === 'none'
  const tab = {
    key: `tab-${++tabSeq}-${Date.now()}`,
    host: { ...host },
    state: hasCredential ? 'connecting' : 'offline'
  }
  tabs.value.push(tab)
  activeTabKey.value = tab.key
}

function activateTab(key) {
  if (!key) return
  activeTabKey.value = key
  showHostPicker.value = false
}

function closeTab(key) {
  const index = tabs.value.findIndex((tab) => tab.key === key)
  if (index < 0) return
  const wasActive = activeTabKey.value === key
  tabs.value.splice(index, 1)
  sessionRefs.delete(key)
  if (wasActive) {
    activeTabKey.value = tabs.value[index]?.key || tabs.value[index - 1]?.key || ''
  }
}

function setSessionRef(key, instance) {
  if (instance) sessionRefs.set(key, instance)
  else sessionRefs.delete(key)
}

function setTabState(key, state) {
  const tab = tabs.value.find((item) => item.key === key)
  if (!tab || !state) return
  tab.state = state.kind || 'offline'
}

// ── 主机表单 ────────────────────────────────────────────────────────────────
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
    form.host = getDefaultHostFromServer(props.server)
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

// ── 命令片段（全局列表，发送到当前活动标签）──────────────────────────────────
const snippets = ref([])
const snippetsOpen = ref(false)
const snippetName = ref('')
const snippetCategory = ref('')
const snippetCommand = ref('')
const snippetCategoryFilter = ref('')
const editingSnippetId = ref(null)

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

function toggleSnippets() {
  snippetsOpen.value = !snippetsOpen.value
}

async function loadSnippets() {
  try {
    const data = await api('/ssh/api/snippets')
    snippets.value = Array.isArray(data.snippets) ? data.snippets : []
    if (snippetCategoryFilter.value && !snippetCategories.value.includes(snippetCategoryFilter.value)) {
      snippetCategoryFilter.value = ''
    }
    if (editingSnippetId.value && !snippets.value.some((snippet) => snippet.id === editingSnippetId.value)) {
      cancelSnippetEdit()
    }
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
      body: JSON.stringify({
        id: editingSnippetId.value || undefined,
        name: snippetName.value,
        category: snippetCategory.value,
        command: snippetCommand.value
      })
    })
    const wasEditing = Boolean(editingSnippetId.value)
    cancelSnippetEdit()
    await loadSnippets()
    setMessage(wasEditing ? '命令片段已修改' : '命令片段已保存')
  } catch (error) {
    setMessage(`保存片段失败: ${error.message}`, 'error')
  }
}

function editSnippet(snippet) {
  editingSnippetId.value = snippet.id
  snippetName.value = snippet.name || ''
  snippetCategory.value = snippet.category || ''
  snippetCommand.value = snippet.command || ''
  setMessage('')
}

function cancelSnippetEdit() {
  editingSnippetId.value = null
  snippetName.value = ''
  snippetCategory.value = ''
  snippetCommand.value = ''
}

function sendSnippet(snippet) {
  const session = sessionRefs.get(activeTabKey.value)
  const text = String(snippet.command || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r')
  if (!session || !session.sendText(text.endsWith('\r') ? text : text + '\r')) {
    setMessage('当前标签的终端尚未连接，无法发送命令片段', 'error')
    return
  }
  setMessage(`已向当前标签发送片段: ${snippet.name}`)
}

async function removeSnippet(snippet) {
  if (!confirm(`删除命令片段“${snippet.name}”？`)) return
  try {
    await api(`/ssh/api/snippets/${snippet.id}`, { method: 'DELETE' })
    if (editingSnippetId.value === snippet.id) cancelSnippetEdit()
    await loadSnippets()
  } catch (error) {
    setMessage(`删除失败: ${error.message}`, 'error')
  }
}

function openGuestPreview() {
  if (tabs.value.length) return
  const ip = props.server?.ip_v6 && props.server.ip_v6 !== '0'
    ? props.server.ip_v6
    : (props.server?.ip_v4 && props.server.ip_v4 !== '0' ? props.server.ip_v4 : '***')
  openTerminal({
    id: 'guest-preview',
    server_id: props.server?.id || '',
    name: `${props.server?.name || '服务器'} · 访客预览`,
    host: ip,
    port: 22,
    username: 'guest',
    auth_method: 'password',
    has_secret: false,
    transport_type: 'direct'
  })
}

onMounted(() => {
  if (props.guest) {
    featureFlags.value = { enabled: true, sftp: true, ai: true, mcp: true }
    snippetsOpen.value = true
    setMessage('访客模式：仅展示终端页面，不会建立 SSH 连接')
    openGuestPreview()
    return
  }
  loadFeatureFlags().then(async () => {
    if (!featureFlags.value.enabled) {
      setMessage('WebSSH 已在 Worker 变量中被关闭（WEBSSH_ENABLED=false），请在 Cloudflare Dashboard 将其改为 true 或删除该变量（默认开启）后重试。', 'error')
      return
    }
    if (featureFlags.value.ai) loadAiStatus()
    loadSnippets()
    await loadHosts(true)
  })
})
</script>
