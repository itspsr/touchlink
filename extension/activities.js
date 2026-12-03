export const reactions = { wave: '👋', sparkle: '✨', 'high-five': '🙌', 'check-in': '●' };
const keyPattern = /^[\w-]{24}$/;
const relayFor = raw => {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash) return null;
    if (url.pathname === '/') url.pathname = '/ws';
    return url;
  } catch { return null; }
};

export function setupActivities({ send, endpoint, canHold }) {
  const el = id => document.getElementById(id);
  const pad = el('pad');
  const status = el('activity-status');
  const trail = el('trail');
  const ctx = trail.getContext('2d');
  const paths = { local: [], peer: [] };
  let local;
  let peer;
  let holding;
  let pulseTimer;
  let playback = [];
  let rhythm = [];
  let started;
  let lastTap;
  let saved;
  let drawing = [];
  try {
    const data = JSON.parse(localStorage.getItem('touchlink-rhythm'));
    if (validRhythm(data)) saved = data;
  } catch {}
  el('rhythm-replay').disabled = !saved;

  function validRhythm(data) {
    return Array.isArray(data) && data.length >= 1 && data.length <= 8 &&
      data[0] === 0 && data.slice(1).every(n => Number.isInteger(n) && n >= 125 && n <= 1000);
  }

  function pulse(mark) {
    const flash = el('activity-pulse');
    clearTimeout(pulseTimer);
    flash.textContent = mark;
    flash.hidden = false;
    pulseTimer = setTimeout(() => { flash.hidden = true; }, 300);
  }

  function play(delays) {
    if (!validRhythm(delays)) return;
    playback.forEach(clearTimeout);
    let offset = 0;
    playback = delays.map(delay => setTimeout(() => pulse('◉'), offset += delay));
  }

  function addTap() {
    if (!started) return;
    const now = performance.now();
    if (!lastTap) rhythm.push(0);
    else {
      const elapsed = now - lastTap;
      if (elapsed < 125) return;
      rhythm.push(Math.min(1000, Math.round(elapsed)));
    }
    lastTap = now;
    status.textContent = `${rhythm.length} of 8 beats recorded`;
    if (rhythm.length === 8) finishRecording();
  }

  function finishRecording() {
    started = false;
    el('rhythm-record').textContent = 'Record';
    el('rhythm-beat').disabled = true;
    el('rhythm-send').disabled = rhythm.length === 0;
    el('rhythm-save').disabled = rhythm.length === 0;
    status.textContent = rhythm.length ? `${rhythm.length} beats ready` : 'No beats recorded';
  }

  el('rhythm-record').onclick = () => {
    if (started) return finishRecording();
    rhythm = [];
    lastTap = 0;
    started = true;
    el('rhythm-record').textContent = 'Stop';
    el('rhythm-beat').disabled = false;
    el('rhythm-send').disabled = true;
    el('rhythm-save').disabled = true;
    status.textContent = 'Use Tap beat or tap the touchpad';
  };
  el('rhythm-beat').onclick = addTap;
  el('rhythm-send').onclick = () => {
    if (send({ type: 'rhythm', delays: rhythm })) play(rhythm);
  };
  el('rhythm-save').onclick = () => {
    try {
      localStorage.setItem('touchlink-rhythm', JSON.stringify(rhythm));
      saved = [...rhythm];
      el('rhythm-replay').disabled = false;
      status.textContent = 'Heartbeat saved on this device';
    } catch { status.textContent = 'This browser blocked local storage'; }
  };
  el('rhythm-replay').onclick = () => {
    if (send({ type: 'rhythm', delays: saved })) play(saved);
  };

  for (const button of document.querySelectorAll('[data-reaction]')) {
    button.onclick = () => {
      if (send({ type: 'reaction', gesture: button.dataset.reaction })) pulse(reactions[button.dataset.reaction]);
    };
  }

  function sample(which, value) {
    const localWasPresent = !!local;
    if (which === 'local') local = value;
    else peer = value;
    if (which === 'local' && value && !localWasPresent) drawing = [];
    if (which === 'local' && value && el('draw-mode').checked) {
      const last = drawing.at(-1);
      if (!last || Math.hypot(last[0] - value.x, last[1] - value.y) > 0.018) {
        drawing.push([Number(value.x.toFixed(3)), Number(value.y.toFixed(3))]);
        if (drawing.length > 240) drawing.shift();
      }
    }
    if (value && el('draw-mode').checked && !el('focus-mode').checked) {
      const points = paths[which];
      const last = points.at(-1);
      if (!last || last.end || Math.hypot(last.x - value.x, last.y - value.y) > 0.008) {
        points.push({ x: value.x, y: value.y, time: performance.now() });
      }
    } else if (!value && paths[which].length && !paths[which].at(-1).end) {
      paths[which].push({ end: true, time: performance.now() });
    }
  }

  function draw(now) {
    const width = pad.clientWidth;
    const height = pad.clientHeight;
    if (trail.width !== width || trail.height !== height) {
      trail.width = width;
      trail.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    for (const [which, color] of [['local', '#bb9cff'], ['peer', '#88f5d3']]) {
      const points = paths[which];
      while (points.length && now - points[0].time > 1700) points.shift();
      if (!el('draw-mode').checked || el('focus-mode').checked) continue;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        if (a.end || b.end) continue;
        ctx.globalAlpha = Math.max(0, 1 - (now - b.time) / 1700);
        ctx.beginPath();
        ctx.moveTo(a.x * width, (1 - a.y) * height);
        ctx.lineTo(b.x * width, (1 - b.y) * height);
        ctx.stroke();
      }
    }
    const together = local && peer && canHold();
    if (!together) holding = undefined;
    else holding ??= now;
    const ring = el('hold-ring');
    ring.hidden = !together || now - holding < 400;
    if (!ring.hidden) {
      ring.style.left = `${(local.x + peer.x) * 50}%`;
      ring.style.top = `${(2 - local.y - peer.y) * 50}%`;
    }
    pad.classList.toggle('holding', !ring.hidden);
    if (together || paths.local.length || paths.peer.length) requestFrame();
  }

  let frame;
  function requestFrame() {
    if (frame) return;
    frame = requestAnimationFrame(now => { frame = undefined; draw(now); });
  }
  for (const id of ['draw-mode', 'focus-mode']) el(id).onchange = () => {
    document.body.classList.toggle('quiet-session', el('focus-mode').checked);
    if (!el('draw-mode').checked || el('focus-mode').checked) {
      paths.local.length = paths.peer.length = 0;
    }
    requestFrame();
  };

  function link(mode, relay, key) {
    const url = new URL('https://itspsr.github.io/touchlink/cloud/');
    url.hash = new URLSearchParams({ mode, relay: relay.href, key });
    return url.href;
  }
  function showLink(id, value) {
    const input = el(id);
    input.hidden = false;
    input.value = value;
  }
  async function offline(relay, action, data) {
    const url = new URL('/hearts/' + action, relay);
    url.protocol = 'https:';
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data), signal: AbortSignal.timeout(8000) });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Offline heart unavailable');
    return result;
  }
  el('offline-create').onclick = async () => {
    const relay = relayFor(endpoint());
    if (!relay) { status.textContent = 'Enter a public WSS relay first'; return; }
    const button = el('offline-create');
    button.disabled = true;
    try {
      const { key } = await offline(relay, 'create', { note: el('offline-note').value });
      if (!keyPattern.test(key)) throw Error('Invalid relay response');
      showLink('offline-link', link('heart', relay, key));
      status.textContent = 'Share your one-time heart link. It expires in 24 hours.';
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  };
  el('stream-create').onclick = () => {
    send({ type: 'stream-create' }, 'Join or create a room first');
  };
  document.querySelectorAll('[data-select-link]').forEach(input => {
    input.onclick = () => input.select();
  });

  function startSpecial(hash) {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const mode = params.get('mode');
    if (!['heart', 'viewer', 'overlay'].includes(mode)) return false;
    const relay = relayFor(params.get('relay'));
    const key = params.get('key');
    history.replaceState(null, '', location.pathname + location.search);
    document.body.classList.add('special-session', mode + '-session');
    el('special-session').hidden = false;
    const title = el('special-title');
    const info = el('special-info');
    const button = el('special-action');
    title.textContent = mode === 'heart' ? 'You received a heart' : mode === 'viewer' ? 'Send a heart' : 'Live hearts';
    if (!relay || !keyPattern.test(key)) {
      info.textContent = 'This link is invalid.';
      return true;
    }
    if (mode === 'heart') {
      button.hidden = false;
      button.textContent = 'Open heart';
      button.onclick = async () => {
        button.disabled = true;
        try {
          const { note } = await offline(relay, 'open', { key });
          title.textContent = '❤️';
          info.textContent = note || 'Someone sent you a heart.';
          button.hidden = true;
        } catch (error) {
          info.textContent = error.message;
          button.disabled = false;
        }
      };
    } else {
      info.textContent = 'Connecting…';
      const connection = new WebSocket(relay);
      const timeout = setTimeout(() => connection.close(), 8000);
      connection.onopen = () => connection.send(JSON.stringify({ type: 'watch', key, viewer: mode === 'viewer' }));
      connection.onclose = () => {
        clearTimeout(timeout);
        info.textContent = 'Stream disconnected';
        button.disabled = true;
      };
      connection.onmessage = ({ data }) => {
        let packet;
        try { packet = JSON.parse(data); } catch { return; }
        if (packet?.type === 'watching') {
          clearTimeout(timeout);
          info.textContent = mode === 'viewer' ? 'Ready to send' : '';
          if (mode === 'viewer') {
            button.hidden = false;
            button.textContent = 'Send ❤️';
            button.onclick = () => {
              if (connection.readyState !== WebSocket.OPEN) return;
              connection.send('{"type":"cheer"}');
              button.disabled = true;
              setTimeout(() => { button.disabled = connection.readyState !== WebSocket.OPEN; }, 2000);
            };
          }
        }
        if (packet?.type === 'stream-heart') {
          el('stream-heart').hidden = false;
          clearTimeout(pulseTimer);
          pulseTimer = setTimeout(() => { el('stream-heart').hidden = true; }, 950);
        }
      };
      window.addEventListener('pagehide', () => connection.close(), { once: true });
    }
    return true;
  }

  return {
    gesture(kind) {
      const pack = el('gesture-pack').value;
      if (pack === 'classic' || started || el('draw-mode').checked || el('focus-mode').checked) return;
      const gesture = kind === 'hold' ? 'sparkle' : pack === 'greetings' ? 'wave' : 'high-five';
      if (send({ type: 'reaction', gesture })) pulse(reactions[gesture]);
    },
    sample(which, value) { sample(which, value); requestFrame(); },
    addTap,
    capture() {
      const size = Math.min(drawing.length, 24);
      const points = Array.from({length: size}, (_, i) => drawing[Math.round(i * (drawing.length - 1) / Math.max(1, size - 1))]);
      return { drawing: points, rhythm: [...rhythm], play };
    },
    reset() {
      paths.local.length = paths.peer.length = 0;
      local = peer = undefined;
      playback.forEach(clearTimeout);
      clearTimeout(pulseTimer);
      el('activity-pulse').hidden = true;
      for (const id of ['viewer-link', 'overlay-link']) {
        el(id).hidden = true;
        el(id).value = '';
      }
      requestFrame();
    },
    receive(packet) {
      if (packet.type === 'rhythm') play(packet.delays);
      if (packet.type === 'reaction' && Object.hasOwn(reactions, packet.gesture)) pulse(reactions[packet.gesture]);
      if (packet.type === 'stream-heart') pulse('❤️');
      if (packet.type === 'stream-ready' && keyPattern.test(packet.key)) {
        const relay = relayFor(endpoint());
        if (!relay) return;
        showLink('viewer-link', link('viewer', relay, packet.key));
        showLink('overlay-link', link('overlay', relay, packet.key));
        status.textContent = 'Viewer link first. Add the second link as a browser source in your stream.';
      }
    },
    startSpecial
  };
}
