import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const validCode = /^[A-HJ-NP-Z2-9]{6}$/;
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

  relay(socket, message, now) {
    const room = this.rooms.get(socket.code);
    if (!room || room.size !== 2) return;
    const peer = [...room].find(member => member !== socket);
    send(peer, message);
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

export function buildServer() {
  const rooms = new RoomManager();
  const http = createServer((request, response) => {
    const ok = request.url === '/health';
    response.writeHead(ok ? 200 : 404, { 'Content-Type': 'text/plain' });
    response.end(ok ? 'ok' : 'not found');
  });
  const wss = new WebSocketServer({
    server: http, path: '/ws', maxPayload: 512, perMessageDeflate: false
  });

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
      if (!socket.code) {
        if (data.type !== 'create' && data.type !== 'join') return;
        const code = data.type === 'create' ? rooms.create() : data.code;
        const error = typeof code === 'string' && validCode.test(code)
          ? rooms.join(socket, code) : 'Invalid room code';
        if (error) send(socket, { type: 'error', error });
        clearTimeout(joinDeadline);
        if (error) socket.close(1008, error);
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
