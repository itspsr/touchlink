import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { token, validToken } from './messages.mjs';

const day = 86400000;
export function contactRoutes(file) {
  let boxes = new Map();
  if (file) {
    try { boxes = new Map(JSON.parse(readFileSync(file, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const save = next => {
    if (file) {
      writeFileSync(file + '.tmp', JSON.stringify([...next]), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    }
    boxes = next;
  };
  return async (req, res) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
    const reply = (status, payload) => res.writeHead(status, headers).end(JSON.stringify(payload));
    if (req.method === 'OPTIONS') return res.writeHead(204, headers).end();
    if (req.method !== 'POST') return reply(405, { error: 'Use POST' });
    try {
      let bytes = Buffer.alloc(0);
      for await (const chunk of req) {
        if (bytes.length + chunk.length > 2048) return reply(413, { error: 'Message too large' });
        bytes = Buffer.concat([bytes, chunk]);
      }
      const data = JSON.parse(bytes);
      const now = Date.now();
      const next = new Map([...boxes].filter(([, box]) => now - box.active < 90 * day));
      const action = req.url.split('/').at(-1);
      if (action === 'register') {
        if (next.size >= 500) return reply(429, { error: 'Relay contact capacity reached' });
        const address = token(), secret = token();
        next.set(address, { secret, active: now, quiet: false, items: [] });
        save(next);
        return reply(201, { address, secret });
      }
      const box = validToken(data?.address) && next.get(data.address);
      if (!box) return reply(404, { error: 'Contact unavailable' });
      const items = box.items.filter(item => item.expires > now);
      if (action === 'send') {
        if (!validToken(data.from) || !next.has(data.from) || next.get(data.from).secret !== data.secret ||
            !['hello', 'heart', 'knock'].includes(data.kind) ||
            (data.kind === 'knock' && !validToken(data.invite))) {
          return reply(400, { error: 'Invalid contact message' });
        }
        if (box.quiet && data.kind === 'knock') return reply(409, { error: 'Contact has Do Not Disturb enabled' });
        if (items.length >= 24) return reply(429, { error: 'Inbox is full' });
        const name = typeof data.name === 'string' ? [...data.name.trim()].slice(0, 24).join('') : '';
        next.set(data.address, { ...box, items: [...items, { id: token(), from: data.from, name,
          kind: data.kind, invite: data.invite, expires: now + (data.kind === 'knock' ? 120000 : 7 * day) }] });
        save(next);
        return reply(200, { ok: true });
      }
      if (data.secret !== box.secret) return reply(403, { error: 'Invalid inbox credentials' });
      if (action === 'read') {
        const quiet = typeof data.quiet === 'boolean' ? data.quiet : box.quiet;
        if (quiet !== box.quiet || items.length !== box.items.length || now - box.active > day) {
          next.set(data.address, { ...box, quiet, active: now, items });
          save(next);
        }
        return reply(200, { items, quiet });
      }
      if (action === 'dismiss' && validToken(data.id)) {
        next.set(data.address, { ...box, active: now, items: items.filter(x => x.id !== data.id) });
        save(next);
        return reply(200, { ok: true });
      }
      return reply(404, { error: 'Unknown action' });
    } catch (error) {
      return reply(error instanceof SyntaxError ? 400 : 503, { error: 'Contact service unavailable or invalid request' });
    }
  };
}
