// 终端弹窗默认 SSH 主机地址：只从服务器 IP 中取。
// 优先 IPv4，其次 IPv6；忽略 0 / 1 / false / true 等占位或可达性标记。
export const normalizeServerIpForHost = (value) => {
  const normalized = String(value ?? '').trim()
  if (!normalized) return ''
  const lower = normalized.toLowerCase()
  if (lower === '0' || lower === '1' || lower === 'false' || lower === 'true') return ''
  return normalized
}

export const getDefaultHostFromServer = (server) => {
  const ipv4 = normalizeServerIpForHost(server?.ip_v4_address) || normalizeServerIpForHost(server?.ip_v4)
  if (ipv4) return ipv4
  return normalizeServerIpForHost(server?.ip_v6_address) || normalizeServerIpForHost(server?.ip_v6)
}
