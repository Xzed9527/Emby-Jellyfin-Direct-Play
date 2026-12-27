// Load only in the host's own Web UI. Preserve the public reverse-proxy prefix.
const match = location.pathname.match(/^(.*?)\/web(?:\/|$)/i);
export const base = match?.[1] || '';
export function isWeb() {
    return !!match && /^https?:$/.test(location.protocol) &&
        !base.startsWith('//') && !/%(?:2f|5c|00)/i.test(base);
}

export function matchesServer(api, emby = false) {
    if (!api || !isWeb()) return false;
    const address = (typeof api.serverAddress === 'function' ? api.serverAddress() : api.serverAddress) || api._serverAddress;
    if (!address) return false;
    try {
        const url = new URL(address, location.origin);
        const path = url.pathname.replace(/\/+$/, '');
        return url.origin === location.origin && !url.username && !url.password &&
            (path === base || (emby && path === base + '/emby'));
    } catch {
        return false;
    }
}

// The play session ID only correlates media requests. HTTP pages lack randomUUID.
export function newSessionId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
}
