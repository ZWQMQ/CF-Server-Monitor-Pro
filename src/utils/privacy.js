const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function maskIpAddress(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower === '0' || lower === '1' || lower === 'false' || lower === 'true') return raw;
  if (IPV4_RE.test(raw)) {
    const parts = raw.split('.');
    return `${parts[0]}.***.***.***`;
  }
  if (raw.includes(':')) {
    const parts = raw.split(':');
    if (parts.length >= 2) {
      return `${parts[0]}:${parts[1]}:****:****:****:****:****:****`;
    }
    return '****';
  }
  return raw;
}
