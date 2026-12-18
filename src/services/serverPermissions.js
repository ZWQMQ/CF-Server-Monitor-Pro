// Per-server token permissions (read / write / execute).
// Used by API tokens created with scope="scoped".

export const SERVER_PERMISSIONS = ['read', 'write', 'execute'];

export function normalizeServerPermissions(input) {
  let raw = input;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return {};
    try { raw = JSON.parse(text); } catch (_) { return {}; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const normalized = {};
  for (const [rawId, value] of Object.entries(raw)) {
    const id = String(rawId || '').trim();
    if (!id || id.length > 128) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const perms = {};
    let any = false;
    for (const permission of SERVER_PERMISSIONS) {
      const enabled = value[permission] === true || value[permission] === 'true' || value[permission] === 1;
      perms[permission] = enabled;
      if (enabled) any = true;
    }
    if (any) normalized[id] = perms;
  }
  return normalized;
}

export function serializeServerPermissions(input) {
  const normalized = normalizeServerPermissions(input);
  return Object.keys(normalized).length > 0 ? JSON.stringify(normalized) : '';
}

export function isScopedToken(principal) {
  return Boolean(principal && principal.authenticated && principal.scope === 'scoped');
}

export function getServerPermission(principal, serverId, permission) {
  if (!principal || !principal.authenticated) return false;
  if (principal.scope !== 'scoped') {
    if (permission === 'write' || permission === 'execute') return Boolean(principal.canMutate);
    return Boolean(principal.canRead);
  }
  const entry = principal.serverPermissions && principal.serverPermissions[String(serverId || '')];
  return Boolean(entry && entry[permission] === true);
}

export function hasAnyServerPermission(principal, permission) {
  if (!principal || !principal.authenticated) return false;
  if (principal.scope !== 'scoped') {
    if (permission === 'write' || permission === 'execute') return Boolean(principal.canMutate);
    return Boolean(principal.canRead);
  }
  const perms = principal.serverPermissions || {};
  return Object.values(perms).some((entry) => Boolean(entry && entry[permission] === true));
}

export function filterServersForPermission(servers, principal, permission = 'read') {
  if (!Array.isArray(servers)) return [];
  if (!isScopedToken(principal)) return servers;
  return servers.filter((server) => getServerPermission(principal, server && server.id, permission));
}
