<template>
  <footer class="footer status-bar">
    <span
      class="footer-version"
      :aria-label="updateTitle || undefined"
      :tabindex="hasWorkersUpdate ? 0 : undefined"
    >
      <span>V{{ VERSION }}</span>
      <span
        v-if="hasWorkersUpdate"
        class="version-update-dot"
        aria-hidden="true"
      ></span>
      <span
        v-if="hasWorkersUpdate"
        class="version-update-tooltip"
        role="tooltip"
      >{{ updateTitle }}</span>
    </span>
    <span>Powered by <a href="https://github.com/ZWQMQ/CF-Server-Monitor-Pro" target="_blank">CF-Server-Monitor-Pro</a></span>
  </footer>
</template>

<script setup>
import { computed } from 'vue'
import { LAST_WORKERS_VERSION, VERSION } from '../utils/api'
import { useTranslation } from '../utils/i18n'

const trans = useTranslation()
const currentVersion = computed(() => String(VERSION.value || '').trim())
const latestWorkersVersion = computed(() => String(LAST_WORKERS_VERSION.value || '').trim())
function versionParts(value) {
  const match = String(value || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  return match ? [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)] : null
}
const hasWorkersUpdate = computed(() => {
  const latest = versionParts(latestWorkersVersion.value)
  const current = versionParts(currentVersion.value)
  if (!latest || !current) return false
  for (let i = 0; i < 3; i += 1) {
    if (latest[i] !== current[i]) return latest[i] > current[i]
  }
  return false
})
const updateTitle = computed(() => {
  if (!hasWorkersUpdate.value) return ''
  return `${trans.value.workersUpdateAvailable || 'New version'} V${latestWorkersVersion.value}`
})
</script>
