import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const token = () => randomBytes(18).toString('base64url');
export const validToken = value => typeof value === 'string' && /^[\w-]{24}$/.test(value);
export const gestures = new Set(['wave', 'sparkle', 'high-five', 'check-in']);

export function offlineMessages(file) {
  let records = new Map();
  if (file) {
    try { records = new Map(JSON.parse(readFileSync(file, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const save = () => {
    if (!file) return;
    writeFileSync(file + '.tmp', JSON.stringify([...records]), { mode: 0o600 });
    renameSync(file + '.tmp', file);
  };
  return async function route(req, res) {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json'
    };
    const reply = (status, body) => res.writeHead(status, headers).end(JSON.stringify(body));
    if (req.method === 'OPTIONS') return res.writeHead(204, headers).end();
    if (req.method !== 'POST') return reply(405, { error: 'Use POST' });
    let body = Buffer.alloc(0);
    try {
      for await (const chunk of req) {
        if (body.length + chunk.length > 1024) {
          reply(413, { error: 'Note too large' });
          return;
        }
        body = Buffer.concat([body, chunk]);
      }
      const data = JSON.parse(body);
      const now = Date.now();
      for (const [key, record] of records) if (record.expires <= now) records.delete(key);
      if (req.url === '/hearts/create') {
        if (typeof data?.note !== 'string' || [...data.note].length > 160) {
          return reply(400, { error: 'Use a note with up to 160 characters' });
        }
        if (records.size >= 500) return reply(429, { error: 'Offline inbox is full' });
        const key = token();
        records.set(key, { note: data.note, expires: now + 86400000 });
        try { save(); } catch (error) { records.delete(key); throw error; }
        return reply(201, { key });
      }
      const record = validToken(data?.key) ? records.get(data.key) : undefined;
      if (!record) return reply(404, { error: 'Heart is unavailable or expired' });
      records.delete(data.key);
      try { save(); } catch (error) { records.set(data.key, record); throw error; }
      return reply(200, { note: record.note });
    } catch (error) {
      if (error instanceof SyntaxError) return reply(400, { error: 'Invalid JSON' });
      return reply(503, { error: 'Offline hearts are unavailable' });
    }
  };
}
