<template>
  <div id="tab-api-mcp" class="tab-content" :class="{ active: activeTab === 'apiMcp' }">
    <fieldset class="guest-readonly" :disabled="guest" style="border: 0; margin: 0; padding: 0; min-width: 0;">
    <!-- Card 1: Quick Connect & Endpoints -->
    <div class="settings-section">
      <div class="section-title"><span>▸</span> {{ trans.apiMcpQuickConnectTitle }}</div>
      <p class="api-token-hint">{{ trans.apiTokenDescription }}</p>
      <p v-if="envKeyConfigured" class="api-token-env-badge">✓ {{ trans.apiTokenEnvHint }}</p>

      <div class="api-mcp-endpoints">
        <div class="api-mcp-endpoint-card">
          <div class="api-mcp-endpoint-label">{{ trans.apiMcpOAuthEndpointLabel }}</div>
          <div class="api-mcp-endpoint-row">
            <code class="api-mcp-endpoint-url">{{ mcpEndpointUrl }}</code>
            <button type="button" class="btn btn-sm" @click="copyEndpoint('mcp')">
              {{ copiedKind === 'mcp' ? `✓ ${trans.apiTokenCopied}` : `📋 ${trans.apiMcpCopyUrl}` }}
            </button>
          </div>
        </div>

        <div class="api-mcp-endpoint-card">
          <div class="api-mcp-endpoint-label">OpenAPI 3.1 / REST API v1</div>
          <div class="api-mcp-endpoint-row">
            <code class="api-mcp-endpoint-url">{{ openApiUrl }}</code>
            <button type="button" class="btn btn-sm" @click="copyEndpoint('openapi')">
              {{ copiedKind === 'openapi' ? `✓ ${trans.apiTokenCopied}` : `🔗 ${trans.apiMcpCopyUrl}` }}
            </button>
          </div>
        </div>
      </div>

      <div class="api-token-snippets">
        <button type="button" class="btn btn-sm" @click="copySnippet('http')">
          {{ copiedKind === 'http' ? `✓ ${trans.apiTokenCopied}` : `📋 ${trans.apiTokenCopyHttpMcp}` }}
        </button>
        <button type="button" class="btn btn-sm" @click="copySnippet('stdio')">
          {{ copiedKind === 'stdio' ? `✓ ${trans.apiTokenCopied}` : `📋 ${trans.apiTokenCopyStdioMcp}` }}
        </button>
      </div>
    </div>

    <!-- Card 2: Authorized Tokens & OAuth Connections -->
    <div class="settings-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline"><span>▸</span> {{ trans.apiMcpAuthorizedTokensTitle }}</div>
        <button type="button" class="btn btn-sm" :disabled="loading || busy" @click="loadTokens">
          ↻ {{ trans.apiTokenAuditLogsRefresh }}
        </button>
      </div>

      <p v-if="message" role="status" :class="['api-token-message', messageType === 'error' ? 'is-error' : 'is-success']">
        {{ message }}
      </p>

      <p v-if="!tokens.length && !loading" class="api-token-hint">{{ trans.apiTokenEmpty }}</p>
      <ul v-else class="api-token-list">
        <li v-for="item in tokens" :key="item.id" class="api-token-item">
          <div class="api-token-row">
            <div class="api-token-meta">
              <div class="api-token-title-line">
                <strong>{{ item.name }}</strong>
                <span :class="['api-token-badge', isOAuthToken(item) ? 'is-oauth' : 'is-static']">
                  {{ isOAuthToken(item) ? trans.apiMcpTypeOAuth : trans.apiMcpTypeStatic }}
                </span>
                <span :class="['api-token-badge', item.scope === 'full' ? 'is-full' : (item.scope === 'scoped' ? 'is-scoped' : 'is-read')]">
                  {{ item.scope === 'full' ? trans.apiTokenScopeFull : (item.scope === 'scoped' ? '按服务器授权' : trans.apiTokenScopeRead) }}
                </span>
                <code class="api-token-prefix">{{ item.token_prefix }}</code>
                <div v-if="item.scope === 'scoped'" class="api-token-server-summary">
                  {{ formatServerPermissionSummary(item) }}
                </div>
              </div>
              <small>
                {{ formatTime(item.created_at) }}
                <template v-if="item.expires_at"> · exp: {{ formatTime(item.expires_at) }}</template>
                · {{ trans.apiTokenLastUsed }}: {{ item.last_used_at ? `${formatTime(item.last_used_at)}${item.last_used_ip ? ` (${item.last_used_ip})` : ''}` : trans.apiTokenNeverUsed }}
              </small>
            </div>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="busy"
              @click="revokingId === item.id ? cancelRevoke() : startRevoke(item)"
            >
              {{ revokingId === item.id ? trans.cancel : trans.apiTokenRevoke }}
            </button>
          </div>

          <div v-if="revokingId === item.id" class="api-token-revoke-box">
            <div class="api-token-revoke-tip">⚠️ {{ trans.apiTokenRevokeConfirm }}</div>
            <div class="api-token-revoke-controls">
              <input
                ref="revokePasswordInput"
                v-model="revokePassword"
                class="form-input api-token-revoke-input"
                type="password"
                autocomplete="current-password"
                :disabled="busy"
                :placeholder="trans.apiTokenPassword"
                @keyup.enter="confirmRevoke(item)"
                @keyup.esc="cancelRevoke"
              >
              <button
                type="button"
                class="btn btn-sm btn-danger"
                :disabled="busy || !revokePassword"
                @click="confirmRevoke(item)"
              >
                {{ busy ? '⏳' : trans.apiTokenRevoke }}
              </button>
              <button
                type="button"
                class="btn btn-sm"
                :disabled="busy"
                @click="cancelRevoke"
              >
                {{ trans.cancel }}
              </button>
            </div>
          </div>
        </li>
      </ul>
    </div>

    <!-- Card 3: Create Static API Token -->
    <div class="settings-section">
      <div class="section-title"><span>▸</span> {{ trans.apiMcpCreateTokenTitle }}</div>

      <div v-if="newlyCreatedToken" class="api-token-created-box">
        <div class="api-token-created-tip">⚠️ {{ trans.apiTokenCopyOnceHint }}</div>
        <div class="api-token-created-row">
          <code class="api-token-code">{{ newlyCreatedToken }}</code>
          <button type="button" class="btn btn-sm btn-primary" @click="copyRawToken">
            {{ copiedKind === 'raw' ? `✓ ${trans.apiTokenCopied}` : trans.apiTokenCopyToken }}
          </button>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group flex-1">
          <label class="form-label" for="api-token-name">{{ trans.apiTokenName }}</label>
          <input id="api-token-name" v-model.trim="name" class="form-input" type="text" maxlength="80" :disabled="busy" :placeholder="trans.apiTokenNamePlaceholder">
        </div>
        <div class="form-group flex-1">
          <label class="form-label" for="api-token-scope">{{ trans.apiTokenScope }}</label>
          <select id="api-token-scope" v-model="scope" class="form-select" :disabled="busy">
            <option value="full">{{ trans.apiTokenScopeFull }}</option>
            <option value="read">{{ trans.apiTokenScopeRead }}</option>
            <option value="scoped">按服务器授权（读 / 写 / 执行）</option>
          </select>
        </div>
        <div class="form-group flex-1">
          <label class="form-label" for="api-token-expiry">{{ trans.apiTokenExpiry }}</label>
          <select id="api-token-expiry" v-model="expiresInDays" class="form-select" :disabled="busy">
            <option value="">{{ trans.apiTokenExpiryNever }}</option>
            <option value="30">{{ trans.apiTokenExpiry30d }}</option>
            <option value="90">{{ trans.apiTokenExpiry90d }}</option>
            <option value="365">{{ trans.apiTokenExpiry365d }}</option>
          </select>
        </div>
      </div>

      <div v-if="scope === 'scoped'" class="api-token-server-perms">
        <p class="api-token-hint">按服务器授权：勾选该 Token 可访问的服务器及权限（读取 / 写入 / 执行）。未勾选的服务器不可访问。</p>
        <div v-if="!permissionServers.length" class="api-token-hint">暂无服务器，无法创建按服务器授权的 Token。</div>
        <div v-else class="api-token-server-table">
          <div class="api-token-server-row api-token-server-head">
            <span>服务器</span><span>读取</span><span>写入</span><span>执行</span>
          </div>
          <div v-for="srv in permissionServers" :key="srv.id" class="api-token-server-row">
            <span class="api-token-server-name">{{ srv.name }}<small>{{ srv.id }}</small></span>
            <label><input type="checkbox" v-model="serverPermissions[srv.id].read" :disabled="busy"></label>
            <label><input type="checkbox" v-model="serverPermissions[srv.id].write" :disabled="busy"></label>
            <label><input type="checkbox" v-model="serverPermissions[srv.id].execute" :disabled="busy"></label>
          </div>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="api-token-password">{{ trans.apiTokenPassword }}</label>
        <input id="api-token-password" v-model="password" class="form-input" type="password" autocomplete="current-password" :disabled="busy" :placeholder="trans.apiTokenPassword" @keyup.enter="create">
      </div>

      <button type="button" class="btn btn-primary" :disabled="busy || !name || !password" @click="create">
        {{ busy ? '⏳' : '+' }} {{ trans.apiTokenCreate }}
      </button>
    </div>

    <!-- Card 4: Mutation Audit Logs (expanded by default) -->
    <div class="settings-section">
      <div class="section-header-row">
        <div class="section-title section-title-inline"><span>▸</span> {{ trans.apiTokenAuditLogsTitle }}</div>
        <button type="button" class="btn btn-sm" :disabled="auditLoading" @click="loadAuditLogs">
          ↻ {{ trans.apiTokenAuditLogsRefresh }}
        </button>
      </div>

      <div class="api-audit-filters">
        <button
          v-for="f in auditFilterOptions"
          :key="f.key"
          type="button"
          :class="['btn', 'btn-sm', 'api-audit-filter-btn', { 'is-active': auditFilter === f.key }]"
          @click="auditFilter = f.key"
        >
          {{ f.label }}
        </button>
      </div>

      <p v-if="!filteredAuditLogs.length && !auditLoading" class="api-token-hint api-audit-empty">
        {{ trans.apiTokenAuditLogsEmpty }}
      </p>
      <ul v-else class="api-audit-list">
        <li v-for="log in filteredAuditLogs" :key="log.id" class="api-audit-row">
          <div>
            <code>{{ log.action }}</code>
            <span class="api-audit-summary-text">{{ log.summary }}</span>
          </div>
          <small>{{ formatTime(log.timestamp) }} · {{ log.actor_name || log.actor_type }}<template v-if="log.ip"> · {{ log.ip }}</template></small>
        </li>
      </ul>
    </div>
    </fieldset>
  </div>
</template>

<script setup>
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { http } from '../../../utils/http.js'
import { getApiBases } from '../../../utils/config.js'
import { copyTextToClipboard } from '../../../utils/clipboard.js'

const props = defineProps({
  trans: { type: Object, required: true },
  apiIndex: { type: Number, default: 0 },
  activeTab: { type: String, default: '' },
  servers: { type: Array, default: () => [] },
  guest: { type: Boolean, default: false }
})

const isActive = computed(() => props.activeTab === 'apiMcp')

const tokens = ref([])
const envKeyConfigured = ref(false)
const name = ref('')
const scope = ref('full')
const expiresInDays = ref('')
const password = ref('')
const newlyCreatedToken = ref('')
const copiedKind = ref('')
const message = ref('')
const messageType = ref('success')
const loading = ref(false)
const busy = ref(false)
const revokingId = ref('')
const revokePassword = ref('')
const revokePasswordInput = ref(null)
const serverPermissions = ref({})

const auditLogs = ref([])
const auditLoading = ref(false)
const auditFilter = ref('all')

const permissionServers = computed(() => (Array.isArray(props.servers) ? props.servers : [])
  .filter((server) => server && server.id)
  .map((server) => ({ id: String(server.id), name: String(server.name || server.id) })))

const ensureServerPermissions = () => {
  const next = { ...serverPermissions.value }
  let changed = false
  for (const server of permissionServers.value) {
    if (!next[server.id]) {
      next[server.id] = { read: false, write: false, execute: false }
      changed = true
    }
  }
  if (changed) serverPermissions.value = next
}

const serverNameById = (id) => {
  const match = permissionServers.value.find((server) => server.id === String(id))
  return match ? match.name : String(id)
}

const formatServerPermissionSummary = (item) => {
  const permissions = item?.server_permissions || {}
  return Object.entries(permissions)
    .filter(([, value]) => value && (value.read || value.write || value.execute))
    .map(([id, value]) => {
      const labels = []
      if (value.read) labels.push('读')
      if (value.write) labels.push('写')
      if (value.execute) labels.push('执行')
      return `${serverNameById(id)}: ${labels.join('/')}`
    })
    .join('；')
}

let contextVersion = 0
let copyTimer = null

const currentBaseUrl = computed(() => {
  const bases = getApiBases()
  return (bases[props.apiIndex] || bases[0] || window.location.origin).replace(/\/+$/, '')
})

const mcpEndpointUrl = computed(() => `${currentBaseUrl.value}/mcp`)
const openApiUrl = computed(() => `${currentBaseUrl.value}/api/v1/openapi.json`)

const auditFilterOptions = computed(() => [
  { key: 'all', label: props.trans.apiMcpAuditFilterAll },
  { key: 'server', label: props.trans.apiMcpAuditFilterServer },
  { key: 'api_token', label: props.trans.apiMcpAuditFilterToken },
  { key: 'system', label: props.trans.apiMcpAuditFilterSystem }
])

const filteredAuditLogs = computed(() => {
  if (auditFilter.value === 'all') return auditLogs.value
  if (auditFilter.value === 'server') {
    return auditLogs.value.filter(log => log.target_type === 'server')
  }
  if (auditFilter.value === 'api_token') {
    return auditLogs.value.filter(log => log.target_type === 'api_token' || String(log.action || '').startsWith('oauth.'))
  }
  return auditLogs.value.filter(log => log.target_type !== 'server' && log.target_type !== 'api_token' && !String(log.action || '').startsWith('oauth.'))
})

const isOAuthToken = (item) => String(item?.name || '').startsWith('OAuth:')

const resetState = () => {
  contextVersion++
  if (copyTimer) clearTimeout(copyTimer)
  busy.value = false
  loading.value = false
  tokens.value = []
  envKeyConfigured.value = false
  name.value = ''
  password.value = ''
  newlyCreatedToken.value = ''
  message.value = ''
  messageType.value = 'success'
  revokingId.value = ''
  revokePassword.value = ''
  auditLogs.value = []
  auditFilter.value = 'all'
  serverPermissions.value = {}
  ensureServerPermissions()
}

watch(() => props.servers, ensureServerPermissions, { immediate: true })
watch(scope, (value) => { if (value === 'scoped') ensureServerPermissions() })

onScopeDispose(resetState)

const request = (data, index = props.apiIndex) => http.postByIndex('/admin/api', data, index, { autoRedirect: false })

const formatTime = (value) => {
  if (!value) return ''
  const date = new Date(Number(value))
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}

const loadTokens = async () => {
  if (!isActive.value) return
  loading.value = true
  const ver = contextVersion
  try {
    const res = await request({ action: 'api_token_list' })
    if (ver !== contextVersion) return
    if (!res.error && res.data) {
      tokens.value = Array.isArray(res.data.tokens) ? res.data.tokens : []
      envKeyConfigured.value = Boolean(res.data.env_key_configured)
    }
  } finally {
    if (ver === contextVersion) loading.value = false
  }
}

const loadAuditLogs = async () => {
  if (!isActive.value) return
  auditLoading.value = true
  const ver = contextVersion
  try {
    const res = await request({ action: 'audit_log_list', limit: 50 })
    if (ver !== contextVersion) return
    if (!res.error && Array.isArray(res.data?.logs)) {
      auditLogs.value = res.data.logs
    }
  } finally {
    if (ver === contextVersion) auditLoading.value = false
  }
}

watch(() => [isActive.value, props.apiIndex], ([active]) => {
  resetState()
  if (active) {
    loadTokens()
    loadAuditLogs()
  }
}, { immediate: true })

const markCopied = (kind) => {
  copiedKind.value = kind
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => { copiedKind.value = '' }, 1800)
}

const copyRawToken = async () => {
  if (!newlyCreatedToken.value) return
  if (await copyTextToClipboard(newlyCreatedToken.value)) markCopied('raw')
}

const copyEndpoint = async (kind) => {
  const url = kind === 'mcp' ? mcpEndpointUrl.value : openApiUrl.value
  if (url && await copyTextToClipboard(url)) {
    markCopied(kind)
  }
}

const copySnippet = async (kind) => {
  const tokenPlaceholder = newlyCreatedToken.value || 'cfsm_YOUR_API_TOKEN'
  let text = ''
  if (kind === 'http') {
    text = JSON.stringify({
      mcpServers: {
        'cf-server-monitor-pro': {
          url: mcpEndpointUrl.value,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`
          }
        }
      }
    }, null, 2)
  } else if (kind === 'stdio') {
    text = JSON.stringify({
      mcpServers: {
        'cf-server-monitor-pro': {
          command: 'node',
          args: ['scripts/mcp-stdio-bridge.mjs'],
          env: {
            CFSM_URL: currentBaseUrl.value,
            CFSM_TOKEN: tokenPlaceholder
          }
        }
      }
    }, null, 2)
  }
  if (text && await copyTextToClipboard(text)) {
    markCopied(kind)
  }
}

const resolveErrorMessage = (res) => {
  const key = res?.error || res?.message || ''
  if (key === 'invalidCredentials' || key === 'Unauthorized') {
    return props.trans.passkeyPasswordInvalid || props.trans.invalidCredentials || key
  }
  return props.trans[key] || key || 'Failed'
}

const create = async () => {
  if (busy.value || !name.value || !password.value) return
  let selectedPermissions = null
  if (scope.value === 'scoped') {
    selectedPermissions = {}
    for (const [id, perm] of Object.entries(serverPermissions.value)) {
      if (perm && (perm.read || perm.write || perm.execute)) {
        selectedPermissions[id] = {
          read: Boolean(perm.read),
          write: Boolean(perm.write),
          execute: Boolean(perm.execute)
        }
      }
    }
    if (Object.keys(selectedPermissions).length === 0) {
      messageType.value = 'error'
      message.value = '按服务器授权时请至少为一台服务器勾选一种权限'
      return
    }
  }
  busy.value = true
  message.value = ''
  const ver = contextVersion
  try {
    const res = await request({
      action: 'api_token_create',
      name: name.value,
      scope: scope.value,
      ...(selectedPermissions ? { server_permissions: selectedPermissions } : {}),
      expires_in_days: expiresInDays.value ? Number(expiresInDays.value) : null,
      password: password.value
    })
    if (ver !== contextVersion) return
    password.value = ''
    if (res.error || !res.data?.token) {
      messageType.value = 'error'
      message.value = resolveErrorMessage(res)
      return
    }
    newlyCreatedToken.value = res.data.token
    name.value = ''
    messageType.value = 'success'
    message.value = props.trans.apiTokenCreated
    await Promise.all([loadTokens(), loadAuditLogs()])
  } finally {
    if (ver === contextVersion) {
      password.value = ''
      busy.value = false
    }
  }
}

const startRevoke = async (item) => {
  if (busy.value) return
  message.value = ''
  revokingId.value = item.id
  revokePassword.value = password.value || ''
  await nextTick()
  const el = Array.isArray(revokePasswordInput.value) ? revokePasswordInput.value[0] : revokePasswordInput.value
  if (el && typeof el.focus === 'function') {
    el.focus()
  }
}

const cancelRevoke = () => {
  revokingId.value = ''
  revokePassword.value = ''
}

const confirmRevoke = async (item) => {
  if (busy.value) return
  if (!revokePassword.value) {
    messageType.value = 'error'
    message.value = props.trans.passkeyPasswordRequired
    return
  }
  busy.value = true
  message.value = ''
  const ver = contextVersion
  try {
    const res = await request({
      action: 'api_token_delete',
      id: item.id,
      password: revokePassword.value
    })
    if (ver !== contextVersion) return
    revokePassword.value = ''
    password.value = ''
    if (res.error) {
      messageType.value = 'error'
      message.value = resolveErrorMessage(res)
      return
    }
    revokingId.value = ''
    messageType.value = 'success'
    message.value = props.trans.apiTokenDeleted
    await Promise.all([loadTokens(), loadAuditLogs()])
  } finally {
    if (ver === contextVersion) {
      revokePassword.value = ''
      busy.value = false
    }
  }
}
</script>

<style scoped>
.section-header-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.section-title-inline { margin-bottom: 0 !important; }
.api-token-hint { margin: 0 0 12px; font-size: 0.86em; opacity: 0.78; line-height: 1.5; }
.api-token-env-badge { margin: 0 0 12px; font-size: 0.84em; color: #10b981; }
.api-mcp-endpoints { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; margin-bottom: 14px; }
.api-mcp-endpoint-card { padding: 10px 12px; border: 1px solid var(--border-color, #444); border-radius: 8px; background: rgba(128, 128, 128, 0.06); }
.api-mcp-endpoint-label { font-size: 0.82em; opacity: 0.8; margin-bottom: 6px; }
.api-mcp-endpoint-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.api-mcp-endpoint-url { font-size: 0.84em; word-break: break-all; user-select: all; }
.api-token-snippets { display: flex; flex-wrap: wrap; gap: 8px; }
.api-token-created-box { padding: 10px 12px; margin-bottom: 14px; border: 1px solid rgba(16, 185, 129, 0.45); border-radius: 6px; background: rgba(16, 185, 129, 0.08); }
.api-token-created-tip { font-size: 0.84em; margin-bottom: 6px; font-weight: 600; }
.api-token-created-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.api-token-code { word-break: break-all; font-size: 0.88em; user-select: all; }
.api-token-list { list-style: none; padding: 0; margin: 0; }
.api-token-item { border-bottom: 1px solid var(--border-color, #444); padding: 10px 0; }
.api-token-item:last-child { border-bottom: none; }
.api-token-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.api-token-revoke-box { margin-top: 8px; padding: 10px 12px; border-radius: 6px; border: 1px solid rgba(239, 68, 68, 0.4); background: rgba(239, 68, 68, 0.08); }
.api-token-revoke-tip { font-size: 0.84em; margin-bottom: 8px; color: #f87171; }
.api-token-revoke-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.api-token-revoke-input { flex: 1; min-width: 180px; }
.api-token-title-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.api-token-meta small { display: block; opacity: 0.72; margin-top: 3px; }
.api-token-badge { font-size: 0.72em; padding: 1px 6px; border-radius: 4px; font-weight: 600; }
.api-token-badge.is-full { background: rgba(16, 185, 129, 0.18); color: #10b981; }
.api-token-badge.is-read { background: rgba(59, 130, 246, 0.18); color: #60a5fa; }
.api-token-badge.is-scoped { background: rgba(245, 158, 11, 0.18); color: #fbbf24; }
.api-token-badge.is-oauth { background: rgba(168, 85, 247, 0.18); color: #c084fc; }
.api-token-badge.is-static { background: rgba(148, 163, 184, 0.18); color: #94a3b8; }
.api-token-prefix { font-size: 0.8em; opacity: 0.75; }
.api-token-server-summary { font-size: 0.8em; opacity: 0.8; margin-top: 4px; line-height: 1.5; }
.api-token-server-perms { margin: 10px 0 14px; padding: 10px 12px; border: 1px solid var(--border-color, #444); border-radius: 8px; }
.api-token-server-table { display: flex; flex-direction: column; gap: 4px; max-height: 280px; overflow-y: auto; }
.api-token-server-row { display: grid; grid-template-columns: minmax(0, 1fr) 54px 54px 54px; align-items: center; gap: 6px; font-size: 0.86em; padding: 4px 0; }
.api-token-server-row.api-token-server-head { font-weight: 600; opacity: 0.8; border-bottom: 1px solid var(--border-color, #444); padding-bottom: 6px; }
.api-token-server-row label { display: inline-flex; align-items: center; justify-content: center; margin: 0; cursor: pointer; }
.api-token-server-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.api-token-server-name small { display: block; opacity: 0.55; font-size: 0.78em; word-break: break-all; }
.api-token-message { margin: 0 0 12px; padding: 8px 12px; border-radius: 6px; font-size: 0.88em; }
.api-token-message.is-success { background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); color: #10b981; }
.api-token-message.is-error { background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); color: #f87171; }
.api-audit-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.api-audit-filter-btn.is-active { background: var(--accent-green, #10b981); color: #022c22; border-color: transparent; font-weight: 600; }
.api-audit-empty { margin-top: 4px; }
.api-audit-list { list-style: none; padding: 0; margin: 0; max-height: 360px; overflow-y: auto; }
.api-audit-row { padding: 8px 0; border-bottom: 1px solid var(--border-color, #333); font-size: 0.86em; }
.api-audit-row:last-child { border-bottom: none; }
.api-audit-summary-text { margin-left: 8px; }
.api-audit-row small { display: block; opacity: 0.68; margin-top: 3px; }
</style>
