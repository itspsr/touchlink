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
