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
