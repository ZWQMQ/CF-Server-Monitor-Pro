<template>
  <div class="cloudssh-session-pane">
    <fieldset :disabled="guest" style="border: 0; margin: 0; padding: 0; min-width: 0;">
    <div class="cloudssh-main-grid is-terminal-visible" :class="{ 'has-ai': featureFlags.ai }">
      <div ref="terminalSectionEl" class="settings-section cloudssh-terminal-section">
        <div class="section-header-row">
          <div class="section-title section-title-inline">
            <span>▸</span> SSH 终端
            <span class="cloudssh-term-target">{{ termTarget }}</span>
          </div>
          <div class="cloudssh-toolbar">
            <span class="cloudssh-state" :class="`is-${connStateKind}`">{{ connStateLabel }}</span>
            <button v-if="!wsOpen && lastConnectPayload" type="button" class="btn btn-sm btn-green" @click="reconnect">重连</button>
            <button type="button" class="btn btn-sm btn-red" :disabled="!wsOpen" @click="disconnect">断开</button>
          </div>
        </div>
        <div v-if="needsCredentials" class="cloudssh-term-auth">
          <span class="cloudssh-hint">该主机未保存凭据，请输入密码后连接：</span>
          <input v-model="termPassword" class="form-input cloudssh-term-password" type="password" autocomplete="new-password" placeholder="密码">
          <label class="cloudssh-check"><input v-model="termSaveSecret" type="checkbox"> 保存凭据</label>
          <button type="button" class="btn btn-sm btn-green" @click="connectPendingHost">连接</button>
        </div>
        <p v-if="message" class="cloudssh-message" :class="{ 'is-error': messageType === 'error' }">{{ message }}</p>
        <p v-if="guest" class="cloudssh-hint">访客模式：仅展示终端页面，不会建立 SSH 连接。</p>
        <p v-else class="cloudssh-hint">连接后请先点击下方终端区域使其获得焦点，再输入命令。</p>
        <div ref="terminalEl" class="cloudssh-xterm" @click="focusTerminal"></div>
        <p v-if="!featureFlags.sftp" class="cloudssh-message is-error">
          SFTP 已关闭（Worker 变量 WEBSSH_SFTP_ENABLED=false），请在 Cloudflare Dashboard 删除该变量或设为 true 后重新部署。
        </p>
      </div>

      <div v-if="featureFlags.ai" class="settings-section cloudssh-ai-section">
        <div class="section-header-row">
          <div class="section-title section-title-inline">
            <span>▸</span> AI 运维助手
            <span class="cloudssh-state" :class="aiBusy ? 'is-connecting' : 'is-online'">{{ aiBusy ? '处理中...' : '就绪' }}</span>
          </div>
          <div class="cloudssh-toolbar">
            <select v-model="aiMode" class="form-select cloudssh-ai-mode" aria-label="AI 运行模式">
              <option value="confirm_risky">普通模式</option>
              <option value="autonomous">Auto 模式</option>
            </select>
            <button type="button" class="btn btn-sm" :disabled="aiBusy || (!aiMessages.length && !aiConfirmations.length)" @click="resetAi">清空对话</button>
          </div>
        </div>
        <p class="cloudssh-hint">
          AI 运维助手会读取当前终端最近输出并自动执行命令。「普通模式」下高危命令会暂停并等待你明确授权；「Auto 模式」下高危命令会显示 5 秒确认倒计时，倒计时结束自动批准（也可立即允许或拒绝）。切换 SSH 标签不会中断各标签自己的倒计时。
        </p>
        <p v-if="!terminalConnected" class="cloudssh-hint">
          当前尚未连接 SSH 终端；连接后 AI 助手才能读取终端输出并执行命令。
        </p>
        <p v-if="aiConfig.loaded && !aiConfig.configured" class="cloudssh-message is-error">
          {{ aiConfig.error || 'AI 运维助手尚未配置：请在 Worker 变量设置 AI_API_BASE、AI_API_KEY、AI_MODEL。' }}
        </p>
        <div v-if="aiMessages.length" ref="aiMessagesEl" class="cloudssh-ai-messages">
          <div v-for="item in aiMessages" :key="item.id" class="cloudssh-ai-message" :class="`is-${item.role}`">
            <div class="cloudssh-ai-role">{{ item.role === 'user' ? '你' : (item.role === 'assistant' ? 'AI 助手' : (item.role === 'tool' ? '执行记录' : '提示')) }}</div>
            <div v-if="item.role === 'assistant'" class="cloudssh-ai-text cloudssh-ai-markdown" v-html="renderAiMarkdown(item.content)"></div>
            <div v-else class="cloudssh-ai-text">{{ item.content }}</div>
          </div>
        </div>
        <div v-else-if="aiConfig.loaded && aiConfig.configured && !aiConfirmations.length" class="cloudssh-empty">
          向 AI 描述问题，例如“检查磁盘和内存使用并给出排查命令”。
        </div>
        <div v-if="aiConfirmations.length" class="cloudssh-ai-confirmations">
          <div v-for="confirm in aiConfirmations" :key="confirm.id" class="cloudssh-ai-confirmation" :class="{ 'is-resolved': confirm.resolved, 'is-auto': confirm.auto }">
            <div class="cloudssh-ai-suggestion-head">
              <strong>高危命令待授权</strong>
              <span v-if="confirm.auto" class="cloudssh-badge is-warn">Auto · {{ confirm.remainingSeconds }} 秒后自动批准</span>
              <span v-else class="cloudssh-badge is-high">需要授权</span>
            </div>
            <pre class="cloudssh-ai-command">{{ confirm.command }}</pre>
            <div v-if="confirm.reason" class="cloudssh-ai-reason">{{ confirm.reason }}</div>
            <div v-if="confirm.auto && !confirm.resolved" class="cloudssh-ai-countdown-track" role="progressbar" aria-label="Auto 自动批准倒计时">
              <div class="cloudssh-ai-countdown-fill" :style="{ width: confirm.progress + '%' }"></div>
            </div>
            <div v-if="!confirm.resolved" class="cloudssh-ai-suggestion-actions">
              <button type="button" class="btn btn-sm btn-green" @click="respondAiConfirmation(confirm, true)">{{ confirm.auto ? '立即允许（' + confirm.remainingSeconds + 's）' : '允许执行' }}</button>
              <button type="button" class="btn btn-sm btn-red" @click="respondAiConfirmation(confirm, false)">拒绝</button>
            </div>
            <div v-else class="cloudssh-ai-confirm-result">{{ confirm.approved ? '已允许执行' : '已拒绝执行' }}</div>
          </div>
        </div>
        <form class="cloudssh-ai-form" @submit.prevent="sendAiMessage">
          <textarea
            v-model="aiInput"
            class="form-input cloudssh-ai-input"
            rows="2"
            maxlength="4000"
            placeholder="向 AI 运维助手描述问题，Enter 发送，Shift+Enter 换行"
            :disabled="aiBusy"
            @keydown.enter.exact.prevent="sendAiMessage"
          ></textarea>
          <div class="cloudssh-ai-actions">
            <button v-if="aiBusy" type="button" class="btn btn-sm btn-red" @click="stopAi">停止</button>
            <button type="submit" class="btn btn-sm btn-green" :disabled="aiBusy || !aiInput.trim()">发送</button>
          </div>
        </form>
      </div>
    </div>

    <div v-if="terminalConnected && sftpVisible" class="cloudssh-secondary-grid is-sftp-visible">
      <div class="settings-section cloudssh-collapse-section">
        <div class="section-header-row">
          <button type="button" class="section-title section-title-inline cloudssh-collapse-toggle" :aria-expanded="sftpOpen" @click="toggleSftp">
            <span class="cloudssh-collapse-arrow" :class="{ open: sftpOpen }">▸</span> SFTP 文件
          </button>
        </div>
        <div v-show="sftpOpen" class="cloudssh-collapse-body">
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
      </div>
    </div>
  </fieldset>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { getApiBases } from '../../../utils/config'
import { renderAiMarkdown } from '../../../utils/aiMarkdown'
import { AI_AUTO_APPROVE_MS, createAutoApprovalState, getAutoApprovalState } from '../../../utils/aiAutoApproval'

const props = defineProps({
  host: { type: Object, required: true },
  apiIndex: { type: Number, default: 0 },
  featureFlags: { type: Object, required: true },
  active: { type: Boolean, default: false },
  aiConfig: { type: Object, default: () => ({ loaded: false, enabled: true, configured: false, model: '', error: '' }) },
  saveHostPayload: { type: Function, required: true },
  guest: { type: Boolean, default: false }
})
const emit = defineEmits(['state', 'host-saved'])

// ── 终端状态 ────────────────────────────────────────────────────────────────
const terminalEl = ref(null)
const terminalSectionEl = ref(null)
const message = ref('')
const messageType = ref('info')
const termTarget = ref('')
const termPassword = ref('')
const termSaveSecret = ref(false)
const needsCredentials = ref(false)
const wsOpen = ref(false)
const terminalConnected = ref(false)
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
let lastConnectPayload = null
let lastConnectLabel = ''
let disposed = false

function setMessage(text, type = 'info') {
  message.value = text || ''
  messageType.value = type
}

function emitState() {
  emit('state', {
    kind: connStateKind.value,
    label: connStateLabel.value,
    connected: terminalConnected.value,
    wsOpen: wsOpen.value
  })
}

function setConnState(kind, label) {
  connStateKind.value = kind
  connStateLabel.value = label
  emitState()
}

// ── AI 运维助手 ────────────────────────────────────────────────────────────
const aiMessages = ref([])
const aiConfirmations = ref([])
const aiInput = ref('')
const aiBusy = ref(false)
const aiMode = ref('confirm_risky')
const aiMessagesEl = ref(null)
const aiConfirmTimers = new Map()
let aiMessageSeq = 0

async function scrollAiToBottom() {
  await nextTick()
  const el = aiMessagesEl.value
  if (el) el.scrollTop = el.scrollHeight
}

function pushAiMessage(role, content) {
  const text = String(content ?? '').trim()
  if (!text) return
  aiMessages.value.push({ id: ++aiMessageSeq, role, content: text })
  scrollAiToBottom()
}

function clearConfirmTimer(id) {
  const key = String(id || '')
  const timer = aiConfirmTimers.get(key)
  if (timer !== undefined) {
    window.clearInterval(timer)
    aiConfirmTimers.delete(key)
  }
}

function settlePendingConfirmations() {
  for (const id of [...aiConfirmTimers.keys()]) clearConfirmTimer(id)
  aiConfirmations.value = []
}

function respondAiConfirmation(confirm, approved) {
  if (!confirm || confirm.resolved) return
  confirm.resolved = true
  confirm.approved = Boolean(approved)
  clearConfirmTimer(confirm.id)
  aiConfirmations.value = aiConfirmations.value.filter((item) => item.id !== confirm.id)
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'ai_confirm', id: confirm.id, approved: Boolean(approved) }))
  }
}

function startAutoConfirm(confirm) {
  if (!confirm?.auto || confirm.resolved) return
  clearConfirmTimer(confirm.id)
  const initial = createAutoApprovalState()
  confirm.deadline = initial.deadline
  confirm.remainingSeconds = initial.remainingSeconds
  confirm.progress = initial.progress
  const id = confirm.id
  const timer = window.setInterval(() => {
    const current = aiConfirmations.value.find((item) => item.id === id)
    if (!current || current.resolved || !current.auto) {
      clearConfirmTimer(id)
      return
    }
    const state = getAutoApprovalState(current.deadline)
    if (state.expired) {
      clearConfirmTimer(id)
      respondAiConfirmation(current, true)
      return
    }
    current.remainingSeconds = state.remainingSeconds
    current.progress = state.progress
  }, 100)
  aiConfirmTimers.set(id, timer)
}

function sendAiMessage() {
  if (aiBusy.value) return
  const text = aiInput.value.trim()
  if (!text) return
  if (!ws || ws.readyState !== WebSocket.OPEN || !shellReady) {
    pushAiMessage('error', '请先连接 SSH 终端后再使用 AI 助手。')
    return
  }
  if (props.aiConfig.loaded && !props.aiConfig.configured) {
    pushAiMessage('error', props.aiConfig.error || 'AI 运维助手尚未配置：请在 Worker 变量设置 AI_API_BASE、AI_API_KEY、AI_MODEL。')
    return
  }
  pushAiMessage('user', text)
  aiInput.value = ''
  aiBusy.value = true
  ws.send(JSON.stringify({ type: 'ai_start', message: text, mode: aiMode.value }))
}

function stopAi() {
  aiBusy.value = false
  settlePendingConfirmations()
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'ai_stop' }))
  }
}

function resetAi() {
  aiBusy.value = false
  aiMessages.value = []
  settlePendingConfirmations()
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'ai_reset' }))
  }
}

function handleAiFrame(msg) {
  if (msg.type === 'ai_status') {
    if (msg.status === 'thinking' || msg.status === 'responding') aiBusy.value = true
    if (msg.status === 'idle') aiBusy.value = false
    return
  }
  if (msg.type === 'ai_message') {
    pushAiMessage('assistant', msg.content)
    return
  }
  if (msg.type === 'ai_confirmation') {
    const isAuto = aiMode.value === 'autonomous' && Boolean(ws) && ws.readyState === WebSocket.OPEN && shellReady
    const confirm = reactive({
      id: String(msg.id || `conf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      command: String(msg.command || ''),
      reason: String(msg.reason || ''),
      approved: false,
      resolved: false,
      auto: isAuto,
      deadline: 0,
      remainingSeconds: isAuto ? Math.ceil(AI_AUTO_APPROVE_MS / 1000) : 0,
      progress: isAuto ? 100 : 0
    })
    aiConfirmations.value.push(confirm)
    aiBusy.value = true
    scrollAiToBottom()
    if (confirm.auto) startAutoConfirm(confirm)
    return
  }
  if (msg.type === 'ai_confirmation_result') {
    const id = String(msg.id || '')
    clearConfirmTimer(id)
    aiConfirmations.value = aiConfirmations.value.filter((item) => item.id !== id)
    return
  }
  if (msg.type === 'ai_executed') {
    const lines = [`命令：${String(msg.command || '')}`]
    if (msg.blocked) lines.push(`结果：已被安全策略禁止（${msg.error || '高危命令'}）`)
    else if (msg.denied) lines.push(`结果：用户拒绝执行（${msg.error || ''}）`)
    else {
      lines.push(`结果：${msg.ok ? '执行成功' : '执行失败'}${msg.exitCode !== undefined && msg.exitCode !== null ? `（exit ${msg.exitCode}）` : ''}`)
      if (msg.error) lines.push(`错误：${msg.error}`)
    }
    if (msg.output) lines.push(`输出：\n${String(msg.output).slice(0, 1200)}`)
    pushAiMessage('tool', lines.join('\n'))
    return
  }
  if (msg.type === 'ai_error') {
    pushAiMessage('error', msg.message || 'AI 请求失败')
    aiBusy.value = false
    settlePendingConfirmations()
    return
  }
  if (msg.type === 'ai_done') {
    aiBusy.value = false
    settlePendingConfirmations()
    return
  }
  if (msg.type === 'ai_config_status') {
    // 配置状态由父组件统一加载并传入；保留此分支兼容旧帧。
  }
}

watch(aiMode, (nextMode) => {
  if (nextMode === 'autonomous') return
  // 倒计时期间切回普通模式：取消自动批准，保留同一确认卡片等待人工决定。
  for (const confirm of aiConfirmations.value) {
    if (confirm.auto && !confirm.resolved) {
      clearConfirmTimer(confirm.id)
      confirm.auto = false
      confirm.remainingSeconds = 0
      confirm.progress = 0
    }
  }
})

// ── 终端连接与渲染 ──────────────────────────────────────────────────────────
function ensureTerminal() {
  if (term) return
  if (!terminalEl.value) return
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
    if (shellReady) ws.send(data)
    else {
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
  if (props.active) {
    fitTerminal()
    term.focus()
  }
  term.writeln('\x1b[36m[CF-Server-Monitor-Pro] WebSSH 终端\x1b[0m')
}

function fitTerminal() {
  if (!fitAddon || !terminalEl.value) return
  if (!props.active) return
  try { fitAddon.fit() } catch (_) {}
}

function focusTerminal() {
  if (term && props.active) term.focus()
}

async function scrollToTerminalInput() {
  if (!props.active) return
  await nextTick()
  try {
    terminalSectionEl.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  } catch (_) {}
  try {
    term?.scrollToBottom?.()
    term?.focus?.()
  } catch (_) {}
}

function writeLine(text, color = '90') {
  if (term) term.writeln(`\r\n\x1b[${color}m${text}\x1b[0m`)
}

function rejectAllSftp(reason = '连接已断开') {
  for (const [, pending] of sftpPending) {
    clearTimeout(pending.timer)
    pending.reject(new Error(reason))
  }
  sftpPending.clear()
}

function closeSocket() {
  const old = ws
  wsOpen.value = false
  shellReady = false
  pendingInput = ''
  aiBusy.value = false
  settlePendingConfirmations()
  rejectAllSftp()
  if (!old) return
  ws = null
  try { old.close(1000, 'reconnect') } catch (_) {}
}

function labelForHost(host) {
  return `${host.username}@${host.host}:${host.port}`
}

function startConnection(payload, label) {
  if (props.guest) return
  lastConnectPayload = payload
  lastConnectLabel = label || ''
  terminalConnected.value = false
  sftpVisible.value = false
  sftpOpen.value = false
  termTarget.value = label || ''
  needsCredentials.value = false
  closeSocket()
  nextTick(() => {
    if (disposed) return
    ensureTerminal()
    if (props.active) {
      fitTerminal()
      term?.focus()
    }
    if (term) term.reset()
    scrollToTerminalInput()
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
      if (props.active) fitTerminal()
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
      aiBusy.value = false
      settlePendingConfirmations()
      terminalConnected.value = false
      sftpVisible.value = false
      sftpOpen.value = false
      rejectAllSftp()
      setConnState('offline', '已断开')
    }
    socket.onerror = () => {
      if (ws !== socket) return
      setMessage('WebSocket 连接错误（可能未登录、WebSSH 未启用或连接被拒绝）', 'error')
      writeLine('[ssh error] WebSocket 连接错误', '31')
    }
  })
}

function beginCredentialPrompt(host) {
  const label = labelForHost(host)
  pendingHost.value = host
  needsCredentials.value = true
  termTarget.value = label
  termPassword.value = ''
  termSaveSecret.value = false
  nextTick(() => {
    if (disposed) return
    ensureTerminal()
    if (props.active) {
      fitTerminal()
      term?.focus()
    }
    if (term) term.reset()
    scrollToTerminalInput()
    term?.writeln(`\x1b[33m主机 ${host.name || label} 未保存凭据，请在上方输入密码后点击连接。\x1b[0m`)
  })
}

function startInitialSession() {
  const host = props.host
  if (!host) return
  termTarget.value = labelForHost(host)
  if (props.guest) {
    terminalConnected.value = true
    sftpVisible.value = true
    sftpOpen.value = true
    setConnState('offline', '访客只读')
    nextTick(() => {
      if (disposed) return
      ensureTerminal()
      if (term) term.options.disableStdin = true
      if (props.active) fitTerminal()
      if (term) term.writeln('\r\n\x1b[33m访客模式：仅展示终端页面，不会建立 SSH 连接。\x1b[0m')
    })
    return
  }
  if (host.has_secret || host.auth_method === 'none') {
    startConnection({ hostId: host.id }, labelForHost(host))
    return
  }
  if (host.auth_method === 'publickey') {
    setMessage('该主机使用私钥认证且未保存私钥，请先在主机列表点击“编辑”保存私钥。', 'error')
    nextTick(() => {
      ensureTerminal()
      if (props.active) { fitTerminal(); term?.focus() }
    })
    return
  }
  beginCredentialPrompt(host)
}

async function connectPendingHost() {
  if (props.guest) return
  const host = pendingHost.value || props.host
  if (!host) return
  if (!termPassword.value) {
    setMessage('请输入密码', 'error')
    return
  }
  if (termSaveSecret.value) {
    try {
      await props.saveHostPayload({
        id: host.id,
        serverId: host.server_id || '',
        name: host.name,
        host: host.host,
        port: host.port,
        username: host.username,
        authMethod: 'password',
        password: termPassword.value,
        privateKey: '',
        saveSecret: true,
        transportType: host.transport_type === 'cf_tunnel' ? 'cf_tunnel' : 'direct',
        cfTunnelHost: host.cf_tunnel_host || '',
        cfAccessClientId: host.cf_access_client_id || '',
        cfAccessClientSecret: ''
      })
      emit('host-saved', host)
      pendingHost.value = null
      startConnection({ hostId: host.id }, labelForHost(host))
      return
    } catch (error) {
      setMessage(`保存凭据失败: ${error.message}`, 'error')
      return
    }
  }
  const payload = {
    host: host.host,
    port: host.port,
    username: host.username,
    authMethod: 'password',
    password: termPassword.value,
    privateKey: '',
    transportType: host.transport_type === 'cf_tunnel' ? 'cf_tunnel' : 'direct',
    cfTunnelHost: host.cf_tunnel_host || '',
    cfAccessClientId: host.cf_access_client_id || '',
    cfAccessClientSecret: ''
  }
  pendingHost.value = null
  startConnection(payload, labelForHost(host))
}

function reconnect() {
  if (props.guest) return
  if (!lastConnectPayload) return
  startConnection(lastConnectPayload, lastConnectLabel || termTarget.value)
}

function disconnect() {
  closeSocket()
  terminalConnected.value = false
  sftpVisible.value = false
  sftpOpen.value = false
  setConnState('offline', '已断开')
}

function sendText(text) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !shellReady) return false
  ws.send(text)
  return true
}

defineExpose({ sendText, reconnect })

function handleServerMessage(msg) {
  if (typeof msg.type === 'string' && msg.type.startsWith('ai_')) {
    handleAiFrame(msg)
    return
  }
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
      terminalConnected.value = true
      shellReady = true
      setConnState('online', '已连接')
      if (props.active) {
        fitTerminal()
        nextTick(() => {
          fitTerminal()
          term?.focus()
          term?.scrollToBottom?.()
          scrollToTerminalInput()
        })
      }
      if (pendingInput && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(pendingInput)
        pendingInput = ''
      }
      if (props.featureFlags.sftp) {
        setMessage('连接已建立（WebSSH 已就绪；SFTP 面板可在下方展开）')
        sftpVisible.value = true
        sftpOpen.value = false
      } else {
        setMessage('连接已建立（SFTP 已通过 WEBSSH_SFTP_ENABLED=false 关闭）')
        sftpVisible.value = false
      }
    } else if (msg.message) {
      setMessage(msg.message)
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
const sftpOpen = ref(false)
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

function toggleSftp() {
  if (!sftpVisible.value) return
  sftpOpen.value = !sftpOpen.value
  if (sftpOpen.value) sftpNavigate(currentSftpPath.value || '.')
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

// ── 生命周期 ────────────────────────────────────────────────────────────────
function handleWindowResize() {
  if (!props.active) return
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(fitTerminal, 120)
}

onMounted(() => {
  window.addEventListener('resize', handleWindowResize)
  startInitialSession()
})

onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('resize', handleWindowResize)
  clearTimeout(resizeTimer)
  closeSocket()
  rejectAllSftp()
  if (term) {
    try { term.dispose() } catch (_) {}
    term = null
  }
})

watch(() => props.active, (active) => {
  if (!active) return
  nextTick(() => {
    fitTerminal()
    term?.focus()
    scrollAiToBottom()
  })
})
</script>
