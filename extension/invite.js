const roomCode = /^[A-HJ-NP-Z2-9]{6}$/;
const publicRoomPage = 'https://itspsr.github.io/touchlink/cloud/';

function publicRelay(value) {
  if (!value || value.length > 240) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'wss:' || url.username || url.password || url.search ||
        url.hash || !url.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    if (url.pathname === '/') url.pathname = '/ws';
    return url.href;
  } catch {
    return null;
  }
}

export function createInvite(relay, code) {
  const endpoint = publicRelay(relay);
  if (!endpoint || !roomCode.test(code)) return null;
  const url = new URL(publicRoomPage);
  url.hash = new URLSearchParams({ relay: endpoint, room: code }).toString();
  return url.href;
}

export function readInvite(hash) {
  if (!hash || hash.length > 650) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (params.getAll('relay').length !== 1 || params.getAll('room').length !== 1) return null;
  const relay = publicRelay(params.get('relay'));
  const code = params.get('room');
  return relay && roomCode.test(code) ? { relay, code } : null;
}
