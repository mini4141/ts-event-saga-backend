// Admin page: OIDC authorization code flow with PKCE against Keycloak (client `admin-ui`), then the saga APIs
// through the gateway. No framework and no build step.
const OIDC = `${location.origin}/auth/realms/saga/protocol/openid-connect`;
const REDIRECT = `${location.origin}${location.pathname}`;
const $ = (s) => document.querySelector(s);
let token = sessionStorage.getItem('access_token');
let selected = null;

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// SHA-256 for the PKCE challenge. crypto.subtle exists only in secure contexts (HTTPS or localhost); the cloud
// showcase is plain HTTP on the load balancer, so a small pure-JS fallback is used there.
function sha256(bytes) {
  const K = [];
  for (let n = 2, c = 0; c < 64; n++) {
    if ([2, 3, 5, 7, 11, 13].every((p) => p === n || n % p) && Array.from({ length: Math.floor(Math.sqrt(n)) - 1 }, (_, i) => i + 2).every((p) => n % p)) {
      K[c++] = (Math.cbrt(n) % 1) * 2 ** 32 | 0;
    }
  }
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(bytes); padded[len] = 0x80;
  new DataView(padded.buffer).setUint32(padded.length - 4, len * 8);
  const W = new Uint32Array(64), rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    const dv = new DataView(padded.buffer, o, 64);
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => (H[i] = (H[i] + v) | 0));
  }
  const out = new Uint8Array(32);
  H.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v));
  return out;
}

async function login() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const data = new TextEncoder().encode(verifier);
  const challenge = b64url(crypto.subtle ? await crypto.subtle.digest('SHA-256', data) : sha256(data));
  sessionStorage.setItem('pkce_verifier', verifier);
  const q = new URLSearchParams({ client_id: 'admin-ui', response_type: 'code', scope: 'openid', redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' });
  location.assign(`${OIDC}/auth?${q}`);
}

async function finishLogin(code) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: 'admin-ui', code, redirect_uri: REDIRECT, code_verifier: sessionStorage.getItem('pkce_verifier') ?? '' });
  const res = await fetch(`${OIDC}/token`, { method: 'POST', body });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const t = await res.json();
  token = t.access_token;
  sessionStorage.setItem('access_token', token);
  sessionStorage.setItem('id_token', t.id_token ?? '');
  history.replaceState(null, '', REDIRECT);
}

async function api(path, init = {}) {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (res.status === 401) { sessionStorage.removeItem('access_token'); location.reload(); }
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}`);
  return res.json();
}

const money = (m, c = 'EUR') => `${(m / 100).toFixed(2)} ${c}`;
const pill = (s) => `<span class="pill ${s}">${s}</span>`;
const short = (id) => id.slice(0, 8);

async function place(cardLast4) {
  const amountMinor = 1000 + Math.floor(Math.random() * 9000);
  return api('/api/orders', { method: 'POST', body: JSON.stringify({ amountMinor, currency: 'EUR', cardLast4 }) });
}

async function loadOrders() {
  const orders = await api('/api/orders?limit=40');
  const counts = orders.reduce((m, o) => ({ ...m, [o.status]: (m[o.status] ?? 0) + 1 }), {});
  $('#counts').textContent = Object.entries(counts).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ');
  $('#orders tbody').innerHTML = orders
    .map((o) => `<tr data-id="${o.id}"><td class="mono">${short(o.id)}</td><td>${money(o.amountMinor, o.currency)}</td><td class="mono">…${o.cardLast4}</td><td>${pill(o.status)}</td><td>${new Date(o.createdAt).toLocaleTimeString()}</td></tr>`)
    .join('');
  document.querySelectorAll('#orders tbody tr').forEach((tr) => tr.addEventListener('click', () => showOrder(tr.dataset.id)));
}

async function showOrder(id) {
  selected = id;
  const o = await api(`/api/orders/${id}?expand=payment`);
  $('#tl-order').textContent = `${short(o.id)} · ${o.status}`;
  const max = Math.max(1, ...o.steps.map((s) => new Date(s.updatedAt) - new Date(s.startedAt)));
  $('#timeline').innerHTML = o.steps
    .map((s) => {
      const ms = new Date(s.updatedAt) - new Date(s.startedAt);
      return `<li><span class="mono">${s.step}</span>${pill(s.status)}<span><span class="bar" style="display:inline-block;width:${Math.max(2, (ms / max) * 100)}%"></span> ${ms} ms</span></li>`;
    })
    .join('');
  $('#hold').innerHTML = o.hold ? `Hold: ${pill(o.hold.status)} ${money(o.hold.amountMinor, o.hold.currency)} on card …${o.hold.cardLast4}` : 'No hold';
  $('#lines tbody').innerHTML = o.ledgerLines.map((l) => `<tr><td class="mono">${l.account}</td><td>${l.debitMinor ? money(l.debitMinor) : ''}</td><td>${l.creditMinor ? money(l.creditMinor) : ''}</td></tr>`).join('');
}

async function loadLedger() {
  const b = await api('/api/ledger/balance');
  $('#balanced').innerHTML = b.balanced ? `<span class="pill DONE">balanced · ${money(b.debitsMinor)}</span>` : `<span class="pill FAILED">OUT OF BALANCE</span>`;
  $('#ledger tbody').innerHTML = b.accounts.map((a) => `<tr><td class="mono">${a.account}</td><td>${money(a.debitsMinor)}</td><td>${money(a.creditsMinor)}</td><td>${a.lines}</td></tr>`).join('');
}

async function loadAnalytics() {
  const [steps, events] = await Promise.all([api('/api/analytics/steps'), api('/api/analytics/events')]);
  $('#steps tbody').innerHTML = steps.map((s) => `<tr><td class="mono">${s.step}</td><td>${pill(s.status)}</td><td>${s.n}</td><td>${s.p50_ms}</td><td>${s.p95_ms}</td><td>${s.max_ms}</td></tr>`).join('');
  $('#events tbody').innerHTML = events.map((e) => `<tr><td>${e.source}</td><td class="mono">${e.type}</td><td>${e.n}</td></tr>`).join('');
}

async function refresh() {
  const results = await Promise.allSettled([loadOrders(), loadLedger(), loadAnalytics(), selected ? showOrder(selected) : null]);
  const failed = results.filter((r) => r.status === 'rejected');
  $('#msg').textContent = failed.length ? failed.map((r) => r.reason.message).join('; ') : `updated ${new Date().toLocaleTimeString()}`;
}

async function main() {
  const code = new URLSearchParams(location.search).get('code');
  if (code) await finishLogin(code);
  if (!token) {
    $('#login').hidden = false;
    $('#login').onclick = login;
    return;
  }
  const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  $('#who').textContent = `${claims.preferred_username} · ${(claims.realm_access?.roles ?? []).filter((r) => r.includes(':')).join(', ')}`;
  $('#logout').hidden = false;
  $('#logout').onclick = () => {
    const idToken = sessionStorage.getItem('id_token');
    sessionStorage.clear();
    location.assign(`${OIDC}/logout?${new URLSearchParams({ client_id: 'admin-ui', post_logout_redirect_uri: REDIRECT, ...(idToken ? { id_token_hint: idToken } : {}) })}`);
  };
  $('#app').hidden = false;
  $('#place10').onclick = async () => {
    $('#msg').textContent = 'placing 10 orders…';
    for (let i = 0; i < 10; i++) await place(String(4000 + i).padStart(4, '0'));
    setTimeout(refresh, 1500);
  };
  $('#placeDecline').onclick = async () => {
    const o = await place('0002');
    selected = o.id;
    setTimeout(refresh, 2000);
  };
  $('#refresh').onclick = refresh;
  await refresh();
  setInterval(refresh, 4000);
}

main().catch((e) => ($('#msg').textContent = e.message));
