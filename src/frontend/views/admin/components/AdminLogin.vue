<template>
  <div id="login-overlay" class="login-overlay">
    <div class="login-container">
      <button
        type="button"
        class="login-theme-toggle"
        :title="themeToggleLabel"
        :aria-label="themeToggleLabel"
        @click="toggleTheme"
      >
        {{ currentTheme === 'light' ? '☀️' : (currentTheme === 'dark' ? '🌙' : '◐') }}
      </button>
      <div class="login-header">
        <div class="login-icon">🔐</div>
      </div>
      <form @submit.prevent="$emit('login')">
        <div v-if="isMultipleMode" class="login-form-group">
          <label class="login-label">{{ trans.apiEndpoint }}</label>
          <select :value="selectedApiIndex" class="login-input" :disabled="loginLoading" @change="$emit('api-index-change', Number($event.target.value))">
            <option
              v-for="(base, index) in apiBases"
              :key="index"
              :value="index"
            >
              [{{ index }}] {{ base }}
            </option>
          </select>
        </div>
        <div class="login-form-group">
          <label class="login-label">{{ trans.username }}</label>
          <input type="text" name="username" autocomplete="username" v-model="loginForm.username" required class="login-input" placeholder="admin">
        </div>
        <div class="login-form-group last">
          <label class="login-label">{{ trans.password }}</label>
          <div class="password-input-wrapper">
            <input :type="passwordVisible.login ? 'text' : 'password'" name="password" autocomplete="current-password" v-model="loginForm.password" required class="login-input">
            <button type="button" class="password-toggle" @click="$emit('toggle-password', 'login')">
              {{ passwordVisible.login ? '🙈' : '👁️' }}
            </button>
          </div>
        </div>
        <div v-if="guestCredentials && guestCredentials.enabled" class="guest-login-box">
          <div class="guest-login-title">访客模式（仅查看）</div>
          <div class="guest-login-row">
            <span>访客账号</span>
            <code>{{ guestCredentials.username }}</code>
          </div>
          <div class="guest-login-row">
            <span>访客密码</span>
            <code>{{ guestCredentials.password }}</code>
          </div>
          <button type="button" class="guest-login-fill-btn" @click="$emit('use-guest')">填入访客账号</button>
        </div>
        <div v-if="turnstileSiteKey && (turnstileLoginEnabled || (turnstileEnabled && !turnstileVerified))" class="login-form-group">
          <div id="admin-turnstile-container"></div>
        </div>
        <div v-if="loginError" id="login-error" class="login-error">{{ loginError }}</div>
        <button type="submit" class="login-btn" :disabled="loginLoading">{{ loginLoading ? '⏳' : trans.login }}</button>
        <button type="button" class="login-btn passkey-login-btn" :aria-busy="!!passkeyStatus" :disabled="loginLoading || !passkeyAvailable" @click="$emit('passkey-login')">{{ passkeyStatus === 'preparing' ? trans.passkeyPreparing : passkeyStatus ? trans.passkeyVerifying : trans.passkeyLogin }}</button>
        <p v-if="passkeyStatus === 'browser'" class="passkey-login-hint" role="status" aria-live="polite">{{ trans.passkeyBrowserPrompt }}</p>
      </form>
    </div>
    <Footer />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import Footer from '../../../components/Footer.vue'
import { useTheme } from '../../../composables/useTheme'

const { currentTheme, toggleTheme } = useTheme()
const themeToggleLabel = computed(() => {
  if (currentTheme.value === 'light') return 'Light'
  if (currentTheme.value === 'dark') return 'Dark'
  return 'Auto'
})

defineProps({
  trans: { type: Object, required: true },
  isMultipleMode: { type: Boolean, default: false },
  apiBases: { type: Array, default: () => [] },
  selectedApiIndex: { type: Number, default: 0 },
  loginForm: { type: Object, required: true },
  passwordVisible: { type: Object, required: true },
  loginError: { type: String, default: '' },
  loginLoading: { type: Boolean, default: false },
  passkeyAvailable: { type: Boolean, default: false },
  passkeyStatus: { type: String, default: '' },
  turnstileSiteKey: { type: String, default: '' },
  turnstileLoginEnabled: { type: Boolean, default: false },
  turnstileEnabled: { type: Boolean, default: false },
  turnstileVerified: { type: Boolean, default: false },
  guestCredentials: { type: Object, default: null }
})

defineEmits(['login', 'passkey-login', 'toggle-password', 'api-index-change', 'use-guest'])
</script>

<style scoped>
.login-container { position: relative; }
.passkey-login-btn { margin-top: 10px; background: transparent; color: inherit; border: 1px solid currentColor; }
.passkey-login-hint { margin: 8px 0 0; font-size: 0.85em; opacity: 0.75; }
.guest-login-box { margin: 14px 0 10px; padding: 10px 12px; border: 1px dashed var(--border-color); border-radius: 8px; background: rgba(127, 127, 127, 0.06); font-size: 0.88em; }
.guest-login-title { margin-bottom: 8px; font-weight: 600; color: var(--accent-green); }
.guest-login-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 4px 0; }
.guest-login-row code { padding: 1px 6px; border-radius: 4px; background: rgba(127, 127, 127, 0.14); font-family: monospace; }
.guest-login-fill-btn { margin-top: 8px; width: 100%; padding: 6px 10px; border: 1px solid var(--border-color); border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
.guest-login-fill-btn:hover { border-color: var(--accent-green); color: var(--accent-green); }
.login-theme-toggle {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
}
.login-theme-toggle:hover {
  border-color: var(--accent-green);
  color: var(--accent-green);
}
</style>
