const keyPattern = /^[\w-]{24}$/;
const cloudPage = 'https://itspsr.github.io/touchlink/cloud/';
const el = id => document.getElementById(id);

export function connectionLink(relay, values) {
  const url = new URL(cloudPage);
  url.hash = new URLSearchParams({ relay, ...values });
  return url.href;
}

export function secureRelay(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash) return null;
    if (url.pathname === '/') url.pathname = '/ws';
    return url.href;
  } catch { return null; }
}

function storage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
const put = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export function setupConnections({ endpoint, join, create, send, canSend, capture }) {
  let relay;
  let identity;
  let items = [];
  let contacts = storage('touchlink-trusted', {});
  let collection = storage('touchlink-collection', []);
  let poll;
  let generation = 0;
  let privateKey;
  let pendingKnock;
  let testTimer;
  const status = (text) => { el('connection-status').textContent = text; };

  async function api(action, data) {
    const url = new URL('/contacts/' + action, relay);
    url.protocol = 'https:';
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data), signal: AbortSignal.timeout(8000) });
    const packet = await response.json();
    if (!response.ok) throw Error(packet.error || 'Contact relay unavailable');
    return packet;
  }

  function contactMessage(address, kind, invite) {
    return api('send', { address, from: identity.address, secret: identity.secret,
      name: el('name').value.trim().slice(0, 24), kind, invite });
  }

  function makeButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = label;
    button.onclick = async () => {
      try { await action(); } catch (error) { status(error.message); }
    };
    return button;
  }

  function renderContacts() {
    const list = el('contacts-list');
    list.replaceChildren();
    for (const [address, name] of Object.entries(contacts[relay] ?? {})) {
      const row = document.createElement('div');
      row.className = 'activity-options';
      const label = document.createElement('span');
      label.textContent = name;
      row.append(label,
        makeButton('❤️', async () => {
          await contactMessage(address, 'heart');
          status('Heart sent to ' + name);
        }),
        makeButton('Knock', async () => {
          pendingKnock = address;
          if (!create()) pendingKnock = undefined;
        }),
        makeButton('Remove', () => {
          delete contacts[relay][address];
          put('touchlink-trusted', contacts);
          renderContacts();
        }));
      list.append(row);
    }
    const inbox = el('inbox-list');
    inbox.replaceChildren();
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'activity-options';
      const label = document.createElement('span');
      const known = contacts[relay]?.[item.from];
      label.textContent = (known || item.name || 'Guest') + (item.kind === 'heart' ? ' sent ❤️' :
        item.kind === 'knock' ? ' knocked' : ' wants to pair');
      row.append(label);
      const dismiss = async () => {
        await api('dismiss', { ...identity, id: item.id });
        await refresh();
      };
      if (item.kind === 'hello' && !known) row.append(makeButton('Trust contact', async () => {
        saveContact(item.from, item.name);
        await dismiss();
      }));
      if (item.kind === 'knock' && known) row.append(makeButton('Accept knock', async () => {
        join(relay, item.invite);
        await dismiss();
      }));
      row.append(makeButton(item.kind === 'knock' ? 'Decline' : 'Dismiss', dismiss));
      inbox.append(row);
    }
  }

  function saveContact(address, name) {
    contacts[relay] ??= {};
    contacts[relay][address] = name.trim().slice(0, 24) || 'TouchLink contact';
    put('touchlink-trusted', contacts);
    renderContacts();
  }

  async function refresh(quiet) {
    if (!identity) return;
    const revision = generation;
    const packet = await api('read', { ...identity, quiet });
    if (revision !== generation) return;
    items = packet.items;
    el('knock-quiet').checked = packet.quiet;
    renderContacts();
  }

  async function enable(raw) {
    const next = secureRelay(raw);
    if (!next) throw Error('Enter a secure WSS relay first');
    clearInterval(poll);
    const revision = ++generation;
    relay = next;
    const all = storage('touchlink-inboxes', {});
    identity = undefined;
    const account = all[relay] ?? await api('register', {});
    if (revision !== generation) return false;
    put('touchlink-inboxes', { ...all, [relay]: account });
    identity = account;
    const link = el('contact-link');
    link.value = connectionLink(relay, { add: identity.address, name: el('name').value.trim().slice(0, 24) });
    link.hidden = false;
    el('knock-quiet').disabled = false;
    await refresh();
    if (revision !== generation) return false;
    poll = setInterval(() => { void refresh().catch(error => status(error.message)); }, 5000);
    return true;
  }

  el('contacts-enable').onclick = async () => {
    const button = el('contacts-enable');
    button.disabled = true;
    try { if (await enable(endpoint())) status('Contacts ready. Share your pairing link privately.'); }
    catch (error) { status(error.message); }
    finally { button.disabled = false; }
  };
  el('knock-quiet').onchange = async event => {
    try { await refresh(event.target.checked); } catch (error) { status(error.message); }
  };
  for (const id of ['contact-link', 'private-link']) el(id).onclick = () => el(id).select();
  el('private-refresh').onclick = () => send({ type: 'refresh-invite' });
  for (const [id, accept] of [['admit-yes', true], ['admit-no', false]]) el(id).onclick = () => {
    send({ type: 'admit', accept });
    el('admission').hidden = true;
    el('private-link').hidden = true;
  };
  el('test-send').onclick = () => {
    if (canSend()) {
      send({ type: 'test-touch' });
      status('Test sent. Waiting for the receiver.');
    } else status('Connect to a peer first.');
  };
  for (const [id, type] of [['test-yes', 'test-confirmed'], ['test-no', 'test-missed']]) el(id).onclick = () => {
    send({ type });
    el('test-receipt').hidden = true;
    clearTimeout(testTimer);
  };

  function renderCollection() {
    const list = el('collection-list');
    list.replaceChildren();
    collection.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'activity-options';
      const title = document.createElement('span');
      title.textContent = item.kind === 'drawing' ? 'Drawing' : 'Rhythm · ' + item.data.length + ' beats';
      row.append(title);
      if (item.kind === 'drawing') {
        const canvas = document.createElement('canvas');
        canvas.width = 90; canvas.height = 55;
        const ctx = canvas.getContext('2d');
        ctx.strokeStyle = '#88f5d3'; ctx.lineWidth = 2; ctx.beginPath();
        item.data.forEach(([x,y], i) => i ? ctx.lineTo(x * 90, (1-y) * 55) : ctx.moveTo(x * 90, (1-y) * 55));
        ctx.stroke();
        row.append(canvas);
      } else row.append(makeButton('Play here', () => capture().play(item.data)));
      row.append(makeButton('Delete my copy', () => {
        collection.splice(index, 1);
        put('touchlink-collection', collection);
        renderCollection();
      }));
      list.append(row);
    });
  }
  function collect(item) {
    if (!['rhythm', 'drawing'].includes(item?.kind) || !Array.isArray(item.data)) return;
    collection = [item, ...collection].slice(0, 24);
    put('touchlink-collection', collection);
    renderCollection();
  }
  for (const kind of ['drawing', 'rhythm']) el('collection-' + kind).onclick = () => {
    const data = capture()[kind];
    if (!data?.length || (kind === 'drawing' && data.length < 2)) { status('Record a rhythm or draw a stroke first.'); return; }
    const item = { kind, data };
    collect(item);
    if (canSend()) send({ type: 'collection-item', item });
    status(canSend() ? 'Saved a copy for each peer' : 'Saved on this device');
  };
  renderCollection();

  const surface = document.querySelector('.surface');
  el('float-pad').onclick = async () => {
    if (!window.documentPictureInPicture) {
      document.body.classList.toggle('call-pad');
      el('float-pad').textContent = document.body.classList.contains('call-pad') ? 'Restore layout' : 'Call pad';
      return;
    }
    try {
      const floating = await window.documentPictureInPicture.requestWindow({ width: 380, height: 360 });
      const marker = document.createComment('TouchLink pad');
      surface.before(marker);
      const css = floating.document.createElement('link');
      css.rel = 'stylesheet';
      css.href = new URL('style.css', location.href);
      floating.document.head.append(css);
      floating.document.body.append(surface);
      floating.addEventListener('pagehide', () => marker.replaceWith(surface), { once: true });
    } catch { status('Could not open floating pad'); }
  };

  return {
    async pairing(params) {
      if (!keyPattern.test(params.get('add'))) return false;
      const address = params.get('add');
      el('pair-contact').hidden = false;
      el('pair-contact').textContent = 'Trust ' + (params.get('name') || 'contact');
      el('pair-contact').onclick = async () => {
        try {
          if (!await enable(params.get('relay'))) return;
          await contactMessage(address, 'hello');
          saveContact(address, params.get('name') || '');
          el('pair-contact').hidden = true;
          status('Contact added. They can accept you from their inbox.');
        } catch (error) { status(error.message); }
      };
      return true;
    },
    reset() {
      el('admission').hidden = true;
      el('private-link').hidden = true;
      el('private-refresh').hidden = true;
      el('test-receipt').hidden = true;
      clearTimeout(testTimer);
      privateKey = undefined;
    },
    receive(event) {
      if (event.type === 'private-invite' && keyPattern.test(event.key)) {
        privateKey = event.key;
        const url = el('private-link');
        url.value = connectionLink(endpoint(), { invite: privateKey });
        url.hidden = false;
        el('private-refresh').hidden = false;
        if (pendingKnock) {
          const person = pendingKnock;
          pendingKnock = undefined;
          void contactMessage(person, 'knock', privateKey).then(() => status('Knock sent'), error => status(error.message));
        }
      }
      if (event.type === 'admission') {
        el('admission-name').textContent = (event.name || 'Guest') + ' wants to join';
        el('admission').hidden = false;
      }
      if (event.type === 'test-touch') {
        capture().play([0, 180]);
        el('test-receipt').hidden = false;
        clearTimeout(testTimer);
        testTimer = setTimeout(() => { el('test-receipt').hidden = true; }, 20000);
      }
      if (event.type === 'test-confirmed') status('First touch confirmed by your peer.');
      if (event.type === 'test-missed') status('Your peer missed it. Try again when they are ready.');
      if (event.type === 'collection-item') collect(event.item);
    }
  };
}
