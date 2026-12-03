import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { buildServer } from './server.mjs';

test('room capacity, isolation, validation, mutual contact, release and rejoin',
     { timeout: 6000 }, async t => {
  const relay = buildServer();
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const base = '127.0.0.1:' + relay.http.address().port;
  assert.equal(await (await fetch('http://' + base + '/health')).text(), 'ok');

  async function client() {
    const connection = new WebSocket('ws://' + base + '/ws');
    const messages = [];
    const waiters = [];
    connection.on('message', bytes => {
      const message = JSON.parse(bytes);
      if (waiters.length) waiters.shift()(message);
      else messages.push(message);
    });
    await once(connection, 'open');
    return {
      messages,
      send: data => connection.send(JSON.stringify(data)),
      next: () => messages.length ? Promise.resolve(messages.shift())
        : new Promise(resolve => waiters.push(resolve)),
      close: () => connection.close()
    };
  }

  const a = await client();
  const b = await client();
  const c = await client();
  const stranger = await client();
  a.send({ type: 'create' });
  stranger.send({ type: 'create' });
  const first = await a.next();
  const { code } = first;
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(first.peers, 1);
  assert.notEqual((await stranger.next()).code, code);
  b.send({ type: 'join', code });
  assert.equal((await a.next()).peers, 2);
  assert.equal((await b.next()).peers, 2);
  c.send({ type: 'join', code });
  assert.equal((await c.next()).error, 'Room full');

  const sample = { type: 'touch', x: 0.42, y: 0.71, pressure: 0.6, fingers: 1, ts: 42 };
  a.send({ ...sample, x: 5 });
  a.send({ ...sample, hidden: 'stripped' });
  assert.deepEqual(await b.next(), sample);
  b.send(sample);
  assert.deepEqual(await a.next(), sample);
  assert.equal((await a.next()).type, 'mutual');
  assert.equal((await b.next()).type, 'mutual');
  a.send({ type: 'end' });
  assert.deepEqual(await b.next(), { type: 'end' });
  assert.deepEqual(stranger.messages, []);

  a.close();
  assert.equal((await b.next()).peers, 1);
  const reconnect = await client();
  reconnect.send({ type: 'join', code });
  assert.equal((await reconnect.next()).peers, 2);
  assert.equal((await b.next()).peers, 2);
});

test('per-client rate limit caps an immediate burst', { timeout: 4000 }, async t => {
  const relay = buildServer();
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const url = 'ws://127.0.0.1:' + relay.http.address().port + '/ws';
  const a = new WebSocket(url);
  const b = new WebSocket(url);
  await Promise.all([once(a, 'open'), once(b, 'open')]);
  a.send(JSON.stringify({ type: 'create' }));
  const { code } = JSON.parse((await once(a, 'message'))[0]);
  b.send(JSON.stringify({ type: 'join', code }));
  await once(b, 'message');
  let received = 0;
  b.on('message', () => { received++; });
  const frame = JSON.stringify({ type: 'touch', x: 0, y: 0, pressure: 0, fingers: 1, ts: 0 });
  for (let i = 0; i < 120; i++) a.send(frame);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.ok(received > 0 && received < 30, String(received));
});

test('profiles expose coarse distance only with mutual sharing and forward hearts', { timeout: 4000 }, async t => {
  const relay = buildServer();
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const url = 'ws://127.0.0.1:' + relay.http.address().port + '/ws';
  const a = new WebSocket(url);
  const b = new WebSocket(url);
  await Promise.all([once(a, 'open'), once(b, 'open')]);
  const send = (socket, data) => socket.send(JSON.stringify(data));
  const next = async socket => JSON.parse((await once(socket, 'message'))[0]);
  send(a, { type: 'create' });
  const { code } = await next(a);
  const joined = Promise.all([next(a), next(b)]);
  send(b, { type: 'join', code });
  await joined;
  let updates = Promise.all([next(a), next(b)]);
  send(a, { type: 'profile', name: 'Pratik', lat: 28.6139, lon: 77.209 });
  assert.deepEqual(await updates, [
    { type: 'peer', name: 'Guest' }, { type: 'peer', name: 'Pratik' }
  ]);
  updates = Promise.all([next(a), next(b)]);
  send(b, { type: 'profile', name: 'Asha', lat: 25.5941, lon: 85.1376 });
  const distances = await updates;
  assert.deepEqual(distances, [
    { type: 'peer', name: 'Asha', distanceKm: 850 },
    { type: 'peer', name: 'Pratik', distanceKm: 850 }
  ]);
  updates = Promise.all([next(a), next(b)]);
  send(b, { type: 'profile', name: 'Asha' });
  assert.deepEqual(await updates, [
    { type: 'peer', name: 'Asha' }, { type: 'peer', name: 'Pratik' }
  ]);
  const heart = next(b);
  send(a, { type: 'heart', hidden: 'stripped' });
  assert.deepEqual(await heart, { type: 'heart' });
});

test('room activities deliver rhythms and isolate livestream viewers', { timeout: 5000 }, async t => {
  const relay = buildServer();
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const url = 'ws://127.0.0.1:' + relay.http.address().port + '/ws';
  const [owner, peer, viewer, overlay] = Array.from({ length: 4 }, () => new WebSocket(url));
  await Promise.all([owner, peer, viewer, overlay].map(socket => once(socket, 'open')));
  const send = (socket, data) => socket.send(JSON.stringify(data));
  const next = async socket => JSON.parse((await once(socket, 'message'))[0]);
  send(owner, { type: 'create' });
  const { code } = await next(owner);
  const joined = Promise.all([next(owner), next(peer)]);
  send(peer, { type: 'join', code });
  await joined;

  send(owner, { type: 'rhythm', delays: [0, 10] });
  send(owner, { type: 'rhythm', delays: [0, 200, 350] });
  assert.deepEqual(await next(peer), { type: 'rhythm', delays: [0, 200, 350] });
  send(peer, { type: 'reaction', gesture: 'check-in' });
  assert.deepEqual(await next(owner), { type: 'reaction', gesture: 'check-in' });

  send(owner, { type: 'stream-create' });
  const { key } = await next(owner);
  assert.match(key, /^[\w-]{24}$/);
  send(viewer, { type: 'watch', key, viewer: true });
  send(overlay, { type: 'watch', key });
  assert.equal((await next(viewer)).type, 'watching');
  assert.equal((await next(overlay)).type, 'watching');
  const hearts = Promise.all([next(owner), next(overlay)]);
  send(viewer, { type: 'join', code });
  send(viewer, { type: 'cheer' });
  assert.deepEqual(await hearts, [{ type: 'stream-heart' }, { type: 'stream-heart' }]);
  const closed = Promise.all([once(overlay, 'close'), once(viewer, 'close')]);
  owner.close();
  await closed;
});

test('offline heart survives restart with storage and redeems exactly once', { timeout: 4500 }, async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'touchlink-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const heartStore = join(directory, 'hearts.json');
  let relay;
  t.after(() => relay?.close());
  async function start() {
    relay = buildServer({ heartStore });
    relay.http.listen(0, '127.0.0.1');
    await once(relay.http, 'listening');
  }
  const post = (type, payload) => fetch('http://127.0.0.1:' + relay.http.address().port + '/hearts/' + type, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  await start();
  const created = await post('create', { note: 'For later' });
  assert.equal(created.status, 201);
  const { key } = await created.json();
  await relay.close();
  await start();
  const responses = await Promise.all([post('open', { key }), post('open', { key })]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 404]);
  assert.deepEqual(await responses.find(r => r.ok).json(), { note: 'For later' });
});

test('private invitations require host approval and cannot be bypassed by room code', { timeout: 4500 }, async t => {
  const relay = buildServer();
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const url = 'ws://127.0.0.1:' + relay.http.address().port + '/ws';
  const [host, guest, third] = Array.from({ length: 3 }, () => new WebSocket(url));
  await Promise.all([host, guest, third].map(s => once(s, 'open')));
  const inboxes = new Map();
  for (const socket of [host, guest, third]) {
    const messages = [], waiters = [];
    socket.on('message', data => {
      const packet = JSON.parse(data);
      if (waiters.length) waiters.shift()(packet);
      else messages.push(packet);
    });
    inboxes.set(socket, () => messages.length ? Promise.resolve(messages.shift()) : new Promise(resolve => waiters.push(resolve)));
  }
  const next = socket => inboxes.get(socket)();
  const send = (socket, packet) => socket.send(JSON.stringify(packet));
  send(host, { type: 'create-private' });
  const { code } = await next(host);
  const { key, expiresIn } = await next(host);
  assert.equal(expiresIn, 120);
  send(third, { type: 'join', code });
  assert.equal((await next(third)).type, 'error');
  send(guest, { type: 'invite-join', key, name: 'Guest' });
  assert.equal((await next(guest)).type, 'waiting-approval');
  assert.equal((await next(host)).type, 'admission');
  send(host, { type: 'admit', accept: true });
  assert.equal((await next(guest)).peers, 2);
  assert.equal((await next(host)).peers, 2);
  send(host, { type: 'test-touch' });
  assert.equal((await next(guest)).type, 'test-touch');
  send(guest, { type: 'test-confirmed' });
  assert.equal((await next(host)).type, 'test-confirmed');
  const item = { kind: 'drawing', data: [[0, 0], [1, 1]] };
  send(guest, { type: 'collection-item', item });
  assert.deepEqual(await next(host), { type: 'collection-item', item });
});

test('contact inbox authenticates senders and Do Not Disturb blocks knocks', { timeout: 4500 }, async t => {
  const relay = buildServer();
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const post = (type, body) => fetch('http://127.0.0.1:' + relay.http.address().port + '/contacts/' + type, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const [a, b] = await Promise.all([post('register', {}).then(r => r.json()), post('register', {}).then(r => r.json())]);
  const credentials = { address: b.address, from: a.address, secret: a.secret };
  assert.equal((await post('read', { ...b, quiet: true })).status, 200);
  assert.equal((await post('send', { ...credentials, kind: 'knock', invite: 'a'.repeat(24) })).status, 409);
  assert.equal((await post('send', { ...credentials, secret: b.secret, kind: 'heart' })).status, 400);
  assert.equal((await post('send', { ...credentials, kind: 'heart' })).status, 200);
  const inbox = await post('read', b).then(r => r.json());
  assert.equal(inbox.items[0].kind, 'heart');
  assert.equal((await post('dismiss', { ...b, id: inbox.items[0].id })).status, 200);
  assert.equal((await post('read', b).then(r => r.json())).items.length, 0);
});

test('hosted relay serves the companion modules and health endpoint', async t => {
  const relay = buildServer({ webRoot: new URL('../extension/', import.meta.url).pathname });
  t.after(() => relay.close());
  relay.http.listen(0, '127.0.0.1');
  await once(relay.http, 'listening');
  const origin = 'http://127.0.0.1:' + relay.http.address().port;
  assert.match(await fetch(origin + '/').then(r => r.text()), /Private room/);
  assert.match(await fetch(origin + '/cloud/connections.js').then(r => r.text()), /setupConnections/);
  assert.equal(await fetch(origin + '/health').then(r => r.text()), 'ok');
});
