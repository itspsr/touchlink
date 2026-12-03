const byId = id => document.getElementById(id);
const pad = byId('pad');
const share = byId('share');
const code = byId('code');
const relay = byId('relay');
let socket;
let peers = 0;
let localDemo = true;
let active = null;
let sent = false;
let lastSent = -Infinity;
let remoteTimer;
let mutualTimer;
let ticker;
let lastPointer;
let retry;
let retryDelay = 500;
let target;
let room;
let connectionId = 0;
let keyboardSample = { x: 0.5, y: 0.5, pressure: 0.45 };
const directions = new Map([
  ['ArrowLeft', [-0.04, 0]], ['ArrowRight', [0.04, 0]],
  ['ArrowUp', [0, 0.04]], ['ArrowDown', [0, -0.04]]
]);
const setStatus = value => { byId('status').textContent = value; };
const unit = value => Math.max(0, Math.min(1, value));

function dot(id, sample) {
  const marker = byId(id);
  marker.hidden = !sample;
  if (sample) {
    marker.style.left = (100 * sample.x) + '%';
    marker.style.top = (100 * (1 - sample.y)) + '%';
  }
}

function showPeer(sample) {
  clearTimeout(remoteTimer);
  dot('peer', sample);
  if (sample) remoteTimer = setTimeout(() => dot('peer', null), 450);
}

function stopContact() {
  clearInterval(ticker);
  dot('local', null);
  if (localDemo) showPeer(null);
  if (sent && socket?.readyState === WebSocket.OPEN) socket.send('{"type":"end"}');
  sent = false;
  active = null;
  lastPointer = null;
  byId('hint').hidden = false;
}

function transmit() {
  if (!lastPointer) return;
  if (localDemo) {
    showPeer(lastPointer);
    return;
  }
  const now = performance.now();
  if (!share.checked || peers !== 2 || socket?.readyState !== WebSocket.OPEN ||
      socket.bufferedAmount > 1024 || now - lastSent < 1000 / 60) return;
  socket.send(JSON.stringify({ type: 'touch', ...lastPointer, fingers: 1, ts: Date.now() }));
  lastSent = now;
  sent = true;
}

function samplePointer(event) {
  const rect = pad.getBoundingClientRect();
  return {
    x: unit((event.clientX - rect.left) / rect.width),
    y: unit(1 - (event.clientY - rect.top) / rect.height),
    pressure: event.pointerType === 'mouse' ? 0.45 : unit(event.pressure)
  };
}

function startContact(id, sample) {
  active = id;
  lastPointer = sample;
  byId('hint').hidden = true;
  dot('local', sample);
  transmit();
  ticker = setInterval(transmit, 17);
}

pad.addEventListener('pointerdown', event => {
  if (active !== null || event.button !== 0) return;
  pad.setPointerCapture(event.pointerId);
  startContact(event.pointerId, samplePointer(event));
});
pad.addEventListener('pointermove', event => {
  if (active !== event.pointerId) return;
  lastPointer = samplePointer(event);
  dot('local', lastPointer);
  transmit();
});
for (const eventType of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  pad.addEventListener(eventType, event => {
    if (active === event.pointerId) stopContact();
  });
}
pad.addEventListener('keydown', event => {
  const offset = directions.get(event.key);
  if (!offset || (active !== null && active !== 'keyboard')) return;
  event.preventDefault();
  keyboardSample = { ...keyboardSample, x: unit(keyboardSample.x + offset[0]),
    y: unit(keyboardSample.y + offset[1]) };
  if (active === null) startContact('keyboard', keyboardSample);
  else {
    lastPointer = keyboardSample;
    dot('local', lastPointer);
    transmit();
  }
});
pad.addEventListener('keyup', event => {
  if (active === 'keyboard' && directions.has(event.key)) stopContact();
});
window.addEventListener('blur', stopContact);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopContact();
});
share.addEventListener('change', () => { if (!share.checked) stopContact(); });

function disconnect() {
  stopContact();
  clearTimeout(retry);
  clearTimeout(mutualTimer);
  byId('mutual').hidden = true;
  connectionId++;
  socket?.close();
  socket = undefined;
  peers = 0;
  showPeer(null);
}

function showDemo() {
  disconnect();
  localDemo = true;
  setStatus('Local demo');
  byId('demo').disabled = true;
}

function openSocket(id) {
  if (id !== connectionId) return;
  const client = new WebSocket(target);
  socket = client;
  const timeout = setTimeout(() => client.close(), 10000);
  client.addEventListener('open', () => {
    if (id === connectionId) client.send(JSON.stringify(room ? { type: 'join', code: room } : { type: 'create' }));
  });
  client.addEventListener('message', event => {
    if (id !== connectionId || typeof event.data !== 'string' || event.data.length > 1024) return;
    let packet;
    try { packet = JSON.parse(event.data); } catch { return; }
    if (!packet || typeof packet !== 'object') return;
    if (packet.type === 'joined' && /^[A-HJ-NP-Z2-9]{6}$/.test(packet.code) && [1, 2].includes(packet.peers)) {
      clearTimeout(timeout);
      retryDelay = 500;
      room = packet.code;
      code.value = room;
      byId('copy').disabled = false;
      peers = packet.peers;
      if (peers === 1) showPeer(null);
      setStatus(peers === 2 ? 'Peer connected' : 'Waiting for peer');
    }
    if (packet.type === 'touch' && peers === 2 &&
        [packet.x, packet.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) showPeer(packet);
    if (packet.type === 'end') showPeer(null);
    if (packet.type === 'mutual' && peers === 2 && active !== null && share.checked) {
      clearTimeout(mutualTimer);
      byId('mutual').hidden = false;
      mutualTimer = setTimeout(() => { byId('mutual').hidden = true; }, 650);
    }
    if (packet.type === 'error') {
      disconnect();
      setStatus(typeof packet.error === 'string' ? packet.error.slice(0, 80) : 'Room unavailable');
    }
  });
  client.addEventListener('close', () => {
    clearTimeout(timeout);
    if (id !== connectionId) return;
    peers = 0;
    sent = false;
    showPeer(null);
    setStatus('Reconnecting…');
    retry = setTimeout(() => openSocket(id), retryDelay);
    retryDelay = Math.min(8000, retryDelay * 2);
  });
}

function connect(create) {
  let url;
  try { url = new URL(relay.value.trim()); } catch { setStatus('Enter a relay URL'); return; }
  const loopback = url.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.hash || (url.protocol !== 'wss:' && !loopback)) {
    setStatus('Use wss:// or localhost ws://');
    return;
  }
  if (url.pathname === '/') url.pathname = '/ws';
  const key = code.value.trim().toUpperCase();
  if (!create && !/^[A-HJ-NP-Z2-9]{6}$/.test(key)) { setStatus('Enter a valid room code'); return; }
  disconnect();
  localDemo = false;
  target = url.href;
  room = create ? null : key;
  retryDelay = 500;
  byId('demo').disabled = false;
  setStatus('Connecting…');
  openSocket(connectionId);
}

byId('create').addEventListener('click', () => connect(true));
byId('join').addEventListener('click', () => connect(false));
byId('demo').addEventListener('click', showDemo);
byId('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(code.value);
    byId('copy').textContent = 'Copied';
    setTimeout(() => { byId('copy').textContent = 'Copy'; }, 1200);
  } catch {
    code.focus();
    code.select();
  }
});
window.addEventListener('pagehide', disconnect);
