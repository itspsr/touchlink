import { setupConnections, secureRelay } from './connections.js';
import { setupActivities } from './activities.js';
import { createInvite, readInvite } from './invite.js';

const byId = id => document.getElementById(id);
const pad = byId('pad');
const share = byId('share');
const code = byId('code');
const relay = byId('relay');
const cloud = /(?:^|\/)cloud\/?(?:index\.html)?$/.test(location.pathname);
const inviteButton = byId('invite');
const inviteField = byId('invite-link');
const inviteNotice = byId('invite-notice');

function refreshInvite() {
  const link = peers > 0 && room && !privateRoom ? createInvite(target, room) : null;
  inviteButton.hidden = !link;
  inviteField.hidden = true;
  inviteField.value = link ?? '';
}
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
let privateRoom = false;
let inviteKey;
let pendingInvite;
let connectionId = 0;
let locationRequest = 0;
let coarsePosition;
let heartTimer;
let tapStart = null;
let doubleTapTimer;
let taps = [];
let lastHeart = -Infinity;
const displayName = byId('name');
const locationToggle = byId('location');
let keyboardSample = { x: 0.5, y: 0.5, pressure: 0.45 };
const directions = new Map([
  ['ArrowLeft', [-0.04, 0]], ['ArrowRight', [0.04, 0]],
  ['ArrowUp', [0, 0.04]], ['ArrowDown', [0, -0.04]]
]);
const setStatus = value => { byId('status').textContent = value; };
const activities = setupActivities({
  endpoint: () => target || relay.value,
  canHold: () => localDemo || (peers === 2 && share.checked),
  send(packet, message = 'Enable Send touch and connect a peer') {
    if (localDemo && packet.type !== 'stream-create') return true;
    if (socket?.readyState === WebSocket.OPEN &&
        (packet.type === 'stream-create' ? peers > 0 : (peers === 2 && share.checked))) {
      socket.send(JSON.stringify(packet));
      return true;
    }
    byId('activity-status').textContent = message;
    return false;
  }
});

const canSend = () => peers === 2 && socket?.readyState === WebSocket.OPEN;
const connections = setupConnections({
  endpoint: () => target || relay.value,
  capture: () => activities.capture(),
  canSend,
  send(packet) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(packet));
  },
  join(url, key) { relay.value = url; return connect(false, key); },
  create() { return connect(true, null, true); }
});
if (cloud && location.protocol === 'https:') {
  if (location.hostname !== 'itspsr.github.io') relay.value = 'wss://' + location.host + '/ws';
  else {
    fetch('./relay-config.json').then(response => response.ok ? response.json() : null).then(config => {
      if (!relay.value && config) relay.value = secureRelay(config.relay) || '';
    }).catch(() => {});
  }
}

function sendProfile() {
  const name = displayName.value.trim() || 'Guest';
  byId('local-tag').textContent = name;
  byId('you-legend').textContent = name + ' · you';
  if (socket?.readyState !== WebSocket.OPEN || !peers) return;
  socket.send(JSON.stringify({ type: 'profile', name, ...coarsePosition }));
}

function peerProfile(name, km) {
  byId('peer-name').textContent = name;
  byId('peer-tag').textContent = name;
  byId('peer-legend').textContent = name;
  byId('distance').textContent = Number.isFinite(km)
    ? (km === 10 ? 'Within about 10 km' : 'About ' + new Intl.NumberFormat().format(km) + ' km apart')
    : 'Distance requires both people to share';
}

function showHeart() {
  const heart = byId('heart');
  clearTimeout(heartTimer);
  heart.hidden = true;
  void heart.offsetWidth;
  heart.hidden = false;
  heartTimer = setTimeout(() => { heart.hidden = true; }, 1200);
}

function registerTap() {
  const now = performance.now();
  const start = tapStart;
  clearTimeout(doubleTapTimer);
  if (start && lastPointer && now - start.at >= 650 &&
      Math.hypot(start.x - lastPointer.x, start.y - lastPointer.y) <= 0.075) {
    taps = [];
    activities.gesture('hold');
    return;
  }
  if (!start || !lastPointer || now - start.at > 220 ||
      Math.hypot(start.x - lastPointer.x, start.y - lastPointer.y) > 0.09) {
    taps = [];
    return;
  }
  taps = taps.filter(time => now - time <= 650);
  taps.push(now);
  if (taps.length === 2) {
    doubleTapTimer = setTimeout(() => {
      taps = [];
      activities.gesture('double');
    }, Math.max(0, 660 - (now - taps[0])));
  }
  if (taps.length < 3) return;
  taps = [];
  if (now - lastHeart < 900) return;
  if (localDemo || (peers === 2 && share.checked && socket?.readyState === WebSocket.OPEN)) {
    lastHeart = now;
    showHeart();
    if (!localDemo) socket.send('{"type":"heart"}');
  }
}

displayName.addEventListener('change', sendProfile);
locationToggle.addEventListener('change', async () => {
  const id = ++locationRequest;
  const status = byId('location-status');
  coarsePosition = undefined;
  if (!locationToggle.checked) { status.textContent = ''; sendProfile(); return; }
  if (!navigator.geolocation) {
    locationToggle.checked = false;
    status.textContent = 'Location unavailable here';
    return;
  }
  status.textContent = 'Waiting for location permission…';
  if (location.protocol === 'chrome-extension:' && globalThis.chrome?.permissions) {
    const allowed = await chrome.permissions.request({ permissions: ['geolocation'] }).catch(() => false);
    if (id !== locationRequest || !locationToggle.checked) return;
    if (!allowed) {
      locationToggle.checked = false;
      status.textContent = 'Location permission unavailable';
      return;
    }
  }
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (id !== locationRequest || !locationToggle.checked) return;
    coarsePosition = { lat: Math.round(coords.latitude * 10) / 10, lon: Math.round(coords.longitude * 10) / 10 };
    status.textContent = 'Approximate location ready';
    sendProfile();
  }, () => {
    if (id !== locationRequest) return;
    locationToggle.checked = false;
    status.textContent = 'Location unavailable';
  }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
});

const unit = value => Math.max(0, Math.min(1, value));

function dot(id, sample) {
  activities.sample(id, sample);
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
  tapStart = null;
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
  activities.addTap();
  lastPointer = sample;
  byId('hint').hidden = true;
  dot('local', sample);
  transmit();
  ticker = setInterval(transmit, 17);
}

pad.addEventListener('pointerdown', event => {
  if (active !== null || event.button !== 0) return;
  pad.setPointerCapture(event.pointerId);
  const sample = samplePointer(event);
  tapStart = { ...sample, at: performance.now() };
  startContact(event.pointerId, sample);
});
pad.addEventListener('pointermove', event => {
  if (active !== event.pointerId) return;
  lastPointer = samplePointer(event);
  dot('local', lastPointer);
  transmit();
});
for (const eventType of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  pad.addEventListener(eventType, event => {
    if (active !== event.pointerId) return;
    if (eventType === 'pointerup') registerTap();
    else taps = [];
    stopContact();
  });
}
pad.addEventListener('keydown', event => {
  const offset = directions.get(event.key);
  if (!offset || (active !== null && active !== 'keyboard')) return;
  event.preventDefault();
  keyboardSample = { ...keyboardSample, x: unit(keyboardSample.x + offset[0]),
    y: unit(keyboardSample.y + offset[1]) };
  if (active === null) {
    tapStart = { ...keyboardSample, at: performance.now() };
    startContact('keyboard', keyboardSample);
  }
  else {
    lastPointer = keyboardSample;
    dot('local', lastPointer);
    transmit();
  }
});
pad.addEventListener('keyup', event => {
  if (active === 'keyboard' && directions.has(event.key)) { registerTap(); stopContact(); }
});
window.addEventListener('blur', stopContact);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopContact();
});
share.addEventListener('change', () => { if (!share.checked) stopContact(); });

function disconnect() {
  stopContact();
  activities.reset();
  connections.reset();
  clearTimeout(doubleTapTimer);
  clearTimeout(retry);
  clearTimeout(mutualTimer);
  clearTimeout(heartTimer);
  byId('heart').hidden = true;
  taps = [];
  peerProfile('No peer connected');
  byId('mutual').hidden = true;
  connectionId++;
  socket?.close();
  socket = undefined;
  peers = 0;
  refreshInvite();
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
    if (id !== connectionId) return;
    const request = inviteKey ? { type: 'invite-join', key: inviteKey, name: displayName.value.slice(0, 24) }
      : privateRoom ? { type: 'create-private' } : room ? { type: 'join', code: room } : { type: 'create' };
    client.send(JSON.stringify(request));
  });
  client.addEventListener('message', event => {
    if (id !== connectionId || typeof event.data !== 'string' || event.data.length > 1024) return;
    let packet;
    try { packet = JSON.parse(event.data); } catch { return; }
    if (!packet || typeof packet !== 'object') return;
    if (packet.type === 'waiting-approval') {
      clearTimeout(timeout);
      setStatus('Waiting for host approval');
    }
    connections.receive(packet);
    if (packet.type === 'joined' && /^[A-HJ-NP-Z2-9]{6}$/.test(packet.code) && [1, 2].includes(packet.peers)) {
      clearTimeout(timeout);
      retryDelay = 500;
      room = packet.code;
      code.value = room;
      byId('copy').disabled = false;
      peers = packet.peers;
      refreshInvite();
      if (peers === 1) { showPeer(null); peerProfile('No peer connected'); }
      else if (byId('peer-name').textContent === 'No peer connected') peerProfile('Guest');
      sendProfile();
      setStatus(peers === 2 ? 'Peer connected' : 'Waiting for peer');
    }
    if (packet.type === 'touch' && peers === 2 &&
        [packet.x, packet.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) showPeer(packet);
    if (packet.type === 'end') showPeer(null);
    if (packet.type === 'peer' && peers === 2) peerProfile(packet.name || 'Guest', packet.distanceKm);
    if (packet.type === 'stream-ready' || packet.type === 'stream-heart' || peers === 2) activities.receive(packet);
    if (packet.type === 'heart' && peers === 2) showHeart();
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
    refreshInvite();
    peerProfile('No peer connected');
    sent = false;
    showPeer(null);
    if (privateRoom) {
      connections.reset();
      setStatus('Private room closed. Open a new invite to reconnect.');
      return;
    }
    setStatus('Reconnecting…');
    retry = setTimeout(() => openSocket(id), retryDelay);
    retryDelay = Math.min(8000, retryDelay * 2);
  });
}

function connect(create, capability = null, createPrivate = false) {
  let url;
  try { url = new URL(relay.value.trim()); } catch { setStatus('Enter a relay URL'); return; }
  const loopback = url.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (cloud && url.protocol !== 'wss:') {
    setStatus('Cloud rooms need a wss:// relay');
    return;
  }
  if (url.username || url.password || url.hash || (url.protocol !== 'wss:' && !loopback)) {
    setStatus('Use wss:// or localhost ws://');
    return;
  }
  if (url.pathname === '/') url.pathname = '/ws';
  const key = code.value.trim().toUpperCase();
  if (!create && !capability && !/^[A-HJ-NP-Z2-9]{6}$/.test(key)) { setStatus('Enter a valid room code'); return; }
  disconnect();
  inviteNotice.hidden = true;
  localDemo = false;
  target = url.href;
  privateRoom = createPrivate || !!capability;
  inviteKey = capability;
  room = create || capability ? null : key;
  retryDelay = 500;
  byId('demo').disabled = false;
  setStatus('Connecting…');
  openSocket(connectionId);
  return true;
}

byId('create').addEventListener('click', () => connect(true));
byId('private-create').addEventListener('click', () => connect(true, null, true));
byId('join').addEventListener('click', () => {
  if (connect(false, pendingInvite)) pendingInvite = undefined;
});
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
inviteButton.addEventListener('click', async () => {
  const link = inviteField.value;
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    inviteNotice.textContent = 'Invite copied. Share it privately.';
    inviteNotice.hidden = false;
  } catch {
    inviteField.hidden = false;
    inviteField.focus();
    inviteField.select();
  }
});
if (cloud) {
  document.title = 'TouchLink Cloud · Remote touch room';
  byId('page-title').textContent = 'TouchLink Cloud';
  function applyRoomLink() {
    if (!location.hash || activities.startSpecial(location.hash)) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const privateEndpoint = secureRelay(params.get('relay'));
    const capability = params.get('invite');
    const privateValid = privateEndpoint && typeof capability === 'string' && /^[\w-]{24}$/.test(capability);
    const invitation = readInvite(location.hash);
    history.replaceState(null, '', location.pathname + location.search);
    pendingInvite = undefined;
    inviteNotice.hidden = false;
    if (privateValid) {
      relay.value = privateEndpoint;
      pendingInvite = capability;
      inviteNotice.textContent = 'Private invite ready. Select Join room to ask the host.';
    } else if (params.has('add') && privateEndpoint) {
      relay.value = privateEndpoint;
      inviteNotice.hidden = true;
      void connections.pairing(params);
    } else if (invitation) {
      relay.value = invitation.relay;
      code.value = invitation.code;
      inviteNotice.textContent = 'Invite ready. Check the relay URL, then choose Join room.';
      setStatus('Invite ready');
    } else {
      inviteNotice.textContent = 'Invalid invite. Enter a relay URL and room code to continue.';
    }
  }
  window.addEventListener('hashchange', applyRoomLink);
  applyRoomLink();
}
window.addEventListener('pagehide', disconnect);
