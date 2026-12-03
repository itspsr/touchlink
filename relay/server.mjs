import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { contactRoutes } from './contacts.mjs';
import { webRoutes } from './web.mjs';
import { gestures, offlineMessages, token, validToken } from './messages.mjs';
import { WebSocket, WebSocketServer } from 'ws';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const validCode = /^[A-HJ-NP-Z2-9]{6}$/;
function profileDistance(a, b) {
  if (!a || !b) return undefined;
  const rad = degrees => degrees * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  const km = 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.max(10, Math.round(km / 10) * 10);
}

const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;

export class RoomManager {
  rooms = new Map();

  create() {
    let code;
    do {
      code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
    } while (this.rooms.has(code));
    this.rooms.set(code, new Set());
    return code;
  }

  join(socket, code) {
    const room = this.rooms.get(code);
    if (!room) return 'Room not found';
    if (room.size >= 2) return 'Room full';
    room.add(socket);
    socket.code = code;
    const timestamp = performance.now();
    for (const member of room) {
      send(member, { type: 'joined', code, peers: room.size });
      member.onset = null;
      member.lastTouch = timestamp - 1000;
    }
    this.profiles(room);
  }

  leave(socket) {
    const room = this.rooms.get(socket.code);
    if (!room) return;
    room.delete(socket);
    if (!room.size) this.rooms.delete(socket.code);
    for (const member of room) {
      member.onset = null;
      member.lastTouch = -Infinity;
      send(member, { type: 'joined', code: socket.code, peers: room.size });
    }
  }

  profiles(room) {
    if (room?.size !== 2 || ![...room].some(member => member.profile)) return;
    const [first, second] = room;
    const distanceKm = profileDistance(first.profile?.position, second.profile?.position);
    for (const [member, peer] of [[first, second], [second, first]]) {
      send(member, { type: 'peer', name: peer.profile?.name ?? 'Guest', distanceKm });
    }
  }

  updateProfile(socket, data) {
    const name = typeof data.name === 'string'
      ? [...data.name.replace(/[\p{C}]/gu, '').trim()].slice(0, 24).join('') : '';
    const valid = Number.isFinite(data.lat) && Math.abs(data.lat) <= 90 &&
      Number.isFinite(data.lon) && Math.abs(data.lon) <= 180;
    socket.profile = { name: name || 'Guest', position: valid ? {
      lat: Math.round(data.lat * 10) / 10, lon: Math.round(data.lon * 10) / 10
    } : undefined };
    this.profiles(this.rooms.get(socket.code));
  }

  relay(socket, message, now) {
    const room = this.rooms.get(socket.code);
    if (!room || room.size !== 2) return;
    const peer = [...room].find(member => member !== socket);
    send(peer, message);
    if (message.type !== 'touch' && message.type !== 'end') return;
    if (message.type === 'end') {
      socket.onset = null;
      socket.lastTouch = -Infinity;
      return;
    }
    const started = now - socket.lastTouch > 450;
    socket.lastTouch = now;
    if (!started) return;
    socket.onset = now;
    if (peer.onset === null || now - peer.onset > 300 || now - peer.lastTouch > 450) return;
    socket.onset = peer.onset = null;
    for (const member of room) send(member, { type: 'mutual' });
  }
}

function send(socket, message) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 64 * 1024) {
    socket.terminate();
    return;
  }
  socket.send(JSON.stringify(message));
}

export function buildServer({ heartStore = process.env.TOUCHLINK_HEART_STORE, contactStore = process.env.TOUCHLINK_CONTACT_STORE, webRoot = process.env.TOUCHLINK_WEB_ROOT } = {}) {
  const rooms = new RoomManager();
  const streams = new Map();
  const invites = new Map();
  const contacts = contactRoutes(contactStore);
  const web = webRoutes(webRoot);
  const offline = offlineMessages(heartStore);
  const http = createServer((request, response) => {
    if (['/hearts/create', '/hearts/open'].includes(request.url)) return void offline(request, response);
    if (/^\/contacts\/(register|read|send|dismiss)$/.test(request.url)) return void contacts(request, response);
    if (web(request, response)) return;
    const ok = request.url === '/health';
    response.writeHead(ok ? 200 : 404, { 'Content-Type': 'text/plain' });
    response.end(ok ? 'ok' : 'not found');
  });
  const wss = new WebSocketServer({
    server: http, path: '/ws', maxPayload: 512, perMessageDeflate: false
  });

  function issueInvite(socket, now) {
    if (socket.waiting) {
      send(socket, { type: 'admission', name: 'Guest awaiting approval' });
      return;
    }
    if (socket.inviteKey) invites.delete(socket.inviteKey);
    socket.inviteKey = token();
    socket.inviteIssued = now;
    socket.inviteUntil = now + 120000;
    invites.set(socket.inviteKey, socket);
    send(socket, { type: 'private-invite', key: socket.inviteKey, expiresIn: 120 });
  }

  wss.on('connection', socket => {
    socket.on('error', () => socket.terminate());
    if (wss.clients.size > 512) {
      socket.close(1013, 'Relay busy');
      return;
    }
    socket.alive = true;
    socket.onset = null;
    socket.lastTouch = -Infinity;
    let tokens = 12;
    let updated = performance.now();
    const joinDeadline = setTimeout(() => socket.close(1008, 'Join timeout'), 5000);
    socket.on('pong', () => { socket.alive = true; });
    socket.on('close', () => {
      clearTimeout(joinDeadline);
      rooms.leave(socket);
      if (socket.privateOwner) {
        if (socket.inviteKey) invites.delete(socket.inviteKey);
        socket.waiting?.close(1008, 'Host disconnected');
      }
      if (socket.host?.waiting === socket) socket.host.waiting = null;
      if (socket.stream) {
        const stream = streams.get(socket.stream);
        streams.delete(socket.stream);
        for (const member of stream?.members ?? []) member.close(1000, 'Stream ended');
      }
      if (socket.audience) streams.get(socket.audience)?.members.delete(socket);
    });
    socket.on('message', (bytes, binary) => {
      const now = performance.now();
      tokens = Math.min(12, tokens + (now - updated) * 0.060);
      updated = now;
      if (tokens < 1 || binary) return;
      tokens--;
      let data;
      try { data = JSON.parse(bytes.toString()); } catch { return; }
      if (!data || typeof data !== 'object') return;
      if (socket.audience) {
        const stream = streams.get(socket.audience);
        if (socket.viewer && stream && data.type === 'cheer' &&
            now - (stream.last ?? -Infinity) >= 450 &&
            now - (socket.lastCheer ?? -Infinity) >= 2000) {
          socket.lastCheer = stream.last = now;
          send(stream.owner, { type: 'stream-heart' });
          for (const member of stream.members) if (!member.viewer) send(member, { type: 'stream-heart' });
        }
        return;
      }
      if (socket.host) return;
      if (!socket.code) {
        if (data.type === 'invite-join') {
          const host = validToken(data.key) && invites.get(data.key);
          if (!host || host.inviteUntil < now || host.waiting || rooms.rooms.get(host.code)?.size !== 1) {
            send(socket, { type: 'error', error: 'Invite expired or unavailable' });
            socket.close(1008);
            return;
          }
          clearTimeout(joinDeadline);
          socket.host = host;
          host.waiting = socket;
          send(socket, { type: 'waiting-approval' });
          send(host, { type: 'admission', name: typeof data.name === 'string' ? data.name.slice(0, 24) : 'Guest' });
          setTimeout(() => {
            if (host.waiting === socket && socket.host) socket.close(1008, 'Approval expired');
          }, 120000).unref();
          return;
        }
        if (data.type === 'watch' && validToken(data.key)) {
          const stream = streams.get(data.key);
          if (!stream || stream.members.size >= 100) {
            send(socket, { type: 'error', error: 'Stream unavailable' });
            socket.close(1008);
            return;
          }
          clearTimeout(joinDeadline);
          socket.audience = data.key;
          socket.viewer = data.viewer === true;
          stream.members.add(socket);
          send(socket, { type: 'watching' });
          return;
        }
        if (!['create', 'create-private', 'join'].includes(data.type)) return;
        const code = data.type !== 'join' ? rooms.create() : data.code;
        const current = rooms.rooms.get(code);
        const blocked = data.type === 'join' && current?.private;
        if (data.type === 'create-private') { socket.privateOwner = true; current.private = true; }
        const error = blocked ? 'Use the private invite link' :
          typeof code === 'string' && validCode.test(code) ? rooms.join(socket, code) : 'Invalid room code';
        if (error) send(socket, { type: 'error', error });
        clearTimeout(joinDeadline);
        if (error) socket.close(1008, error);
        else if (socket.privateOwner) issueInvite(socket, now);
        return;
      }
      if (socket.privateOwner && data.type === 'refresh-invite') {
        if (now - (socket.inviteIssued ?? -Infinity) >= 1000) issueInvite(socket, now);
        return;
      }
      if (socket.privateOwner && data.type === 'admit') {
        const guest = socket.waiting;
        if (!guest) return;
        socket.waiting = null;
        guest.host = null;
        if (socket.inviteKey) invites.delete(socket.inviteKey);
        socket.inviteKey = null;
        if (data.accept === true && guest.readyState === WebSocket.OPEN &&
            now <= socket.inviteUntil && !rooms.join(guest, socket.code)) return;
        send(guest, { type: 'error', error: 'Invite declined or expired' });
        guest.close(1008);
        return;
      }
      if (['test-touch', 'test-confirmed', 'test-missed'].includes(data.type)) {
        if (now - (socket.lastTest ?? -Infinity) >= 700) {
          socket.lastTest = now;
          rooms.relay(socket, { type: data.type }, now);
        }
        return;
      }
      if (data.type === 'collection-item') {
        if (now - (socket.lastCollection ?? -Infinity) < 900) return;
        const item = data.item;
        const point = p => Array.isArray(p) && p.length === 2 && p.every(unit);
        const valid = Array.isArray(item?.data) && (item.kind === 'drawing'
          ? item.data.length >= 2 && item.data.length <= 24 && item.data.every(point)
          : item.kind === 'rhythm' && item.data.length >= 1 && item.data.length <= 8 &&
            item.data[0] === 0 && item.data.slice(1).every(n => Number.isInteger(n) && n >= 125 && n <= 1000));
        if (valid) {
          socket.lastCollection = now;
          rooms.relay(socket, { type: 'collection-item', item: { kind: item.kind, data: item.data } }, now);
        }
        return;
      }
      if (data.type === 'stream-create') {
        if (!socket.stream) {
          socket.stream = token();
          streams.set(socket.stream, { owner: socket, members: new Set() });
        }
        send(socket, { type: 'stream-ready', key: socket.stream });
        return;
      }
      if (data.type === 'reaction' || data.type === 'rhythm') {
        if (now - (socket.lastExtra ?? -Infinity) < 900) return;
        const delays = data.delays;
        const validRhythm = Array.isArray(delays) && delays.length >= 1 && delays.length <= 8 &&
          delays[0] === 0 && delays.slice(1).every(n => Number.isInteger(n) && n >= 125 && n <= 1000);
        if (data.type === 'reaction' ? gestures.has(data.gesture) : validRhythm) {
          socket.lastExtra = now;
          rooms.relay(socket, data.type === 'reaction'
            ? { type: 'reaction', gesture: data.gesture } : { type: 'rhythm', delays }, now);
        }
        return;
      }
      if (data.type === 'profile') {
        rooms.updateProfile(socket, data);
        return;
      }
      if (data.type === 'heart') {
        if (now - (socket.lastHeart ?? -Infinity) >= 900) {
          socket.lastHeart = now;
          rooms.relay(socket, { type: 'heart' }, now);
        }
        return;
      }
      if (data.type === 'end') {
        rooms.relay(socket, { type: 'end' }, now);
        return;
      }
      const { type, x, y, pressure, fingers, ts } = data;
      if (type === 'touch' && unit(x) && unit(y) && unit(pressure) &&
          Number.isInteger(fingers) && fingers >= 1 && fingers <= 32 &&
          Number.isSafeInteger(ts) && ts >= 0) {
        rooms.relay(socket, { type, x, y, pressure, fingers, ts }, now);
      }
    });
  });

  const ping = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.alive) {
        socket.terminate();
      } else {
        socket.alive = false;
        if (socket.readyState === WebSocket.OPEN) socket.ping();
      }
    }
  }, 15000);
  ping.unref();
  return {
    http,
    close() {
      clearInterval(ping);
      for (const socket of wss.clients) socket.terminate();
      wss.close();
      return new Promise(resolve => http.close(resolve));
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const relay = buildServer();
  relay.http.listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => relay.close());
}
