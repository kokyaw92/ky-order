(function(){
"use strict";
const PROJECT = 'ky-enterprise';
const API_KEY = 'AIzaSyBTR-gkzL9FrGRyAflqYxo0uRwDK9dDly4';
const SHOP_ID = 'my-minimarket-main';

const BASE =
  `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

/* ---------------- value encoding / decoding ---------------- */

function toVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
  if (v && typeof v === 'object' && v.__ts) {
    return { timestampValue: new Date(v.__ts).toISOString() };
  }
  if (v && typeof v === 'object') {
    const fields = {};
    for (const [k, x] of Object.entries(v)) fields[k] = toVal(x);
    return { mapValue: { fields } };
  }
  return { nullValue: null };
}

function fromVal(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromVal);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
}

function fromFields(fields) {
  const o = {};
  for (const [k, v] of Object.entries(fields || {})) o[k] = fromVal(v);
  return o;
}

function toFields(obj) {
  const f = {};
  for (const [k, v] of Object.entries(obj)) f[k] = toVal(v);
  return f;
}

/* ---------------- helpers ---------------- */

function money(v) {
  return 'RM ' + Number(v || 0).toFixed(2);
}

function ago(iso) {
  const t = new Date(iso).getTime();
  if (!t) return '';
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' hr ago';
  return Math.floor(s / 86400) + ' day ago';
}

const STATUS = [
  { key: 'NEW', label: 'NEW', color: '#E65100', idx: 0 },
  { key: 'PACKED', label: 'PACKED', color: '#1565C0', idx: 1 },
  { key: 'DELIVERED', label: 'DELIVERED', color: '#2E7D32', idx: 2 },
  { key: 'CANCELLED', label: 'CANCELLED', color: '#757575', idx: 3 },
];

function statusOf(idx) {
  return STATUS[idx] || STATUS[0];
}

/* ---------------- REST calls ---------------- */

async function req(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Firestore ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function getShop() {
  const j = await req(`${BASE}/shops/${SHOP_ID}?key=${API_KEY}`);
  return fromFields(j.fields);
}

async function updateShopField(field, value) {
  const body = { fields: { [field]: toVal(value) } };
  await req(`${BASE}/shops/${SHOP_ID}?key=${API_KEY}&updateMask.fieldPaths=${field}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function listProducts() {
  const out = [];
  let pageToken = '';
  do {
    const url = `${BASE}/shops/${SHOP_ID}/products?key=${API_KEY}&pageSize=300` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const j = await req(url);
    for (const d of j.documents || []) {
      const id = d.name.split('/').pop();
      out.push({ ...fromFields(d.fields), id });
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  out.sort((a, b) => {
    const c = (a.category || '').localeCompare(b.category || '');
    return c !== 0 ? c : (a.name || '').localeCompare(b.name || '');
  });
  return out;
}

async function updateProductStock(id, stock) {
  await req(`${BASE}/shops/${SHOP_ID}/products/${id}?key=${API_KEY}&updateMask.fieldPaths=stock`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { stock: toVal(Math.max(-1, Math.trunc(stock))) } }),
  });
}

async function updateProductCost(id, cost) {
  const v = cost < 0 ? -1 : Number(cost);
  await req(`${BASE}/shops/${SHOP_ID}/products/${id}?key=${API_KEY}&updateMask.fieldPaths=cost`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { cost: { doubleValue: v } } }),
  });
}

async function updateProductAvailable(id, available) {
  await req(`${BASE}/shops/${SHOP_ID}/products/${id}?key=${API_KEY}&updateMask.fieldPaths=available`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { available: toVal(!!available) } }),
  });
}

async function listOrders() {
  const out = [];
  let pageToken = '';
  do {
    const url = `${BASE}/shops/${SHOP_ID}/orders?key=${API_KEY}&pageSize=300` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const j = await req(url);
    for (const d of j.documents || []) {
      const id = d.name.split('/').pop();
      const o = fromFields(d.fields);
      out.push({ ...o, id, status: Number(o.status || 0) });
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  out.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return out;
}

async function createOrder(order) {
  const id = 'ORD' + String(Date.now()).slice(5);
  const body = {
    fields: toFields({
      customerName: order.customerName,
      phone: order.phone,
      address: order.address,
      note: order.note,
      payment: order.payment,
      delivery: order.delivery,
      items: order.items,
      total: order.total,
      status: 0,
      deviceId: order.deviceId,
      createdAt: { __ts: Date.now() },
    }),
  };
  await req(
    `${BASE}/shops/${SHOP_ID}/orders?key=${API_KEY}&documentId=${id}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  return { ...order, id, status: 0, createdAt: new Date().toISOString() };
}

async function setOrderStatus(id, idx) {
  const fields = ['status'];
  const body = { fields: { status: toVal(idx) } };
  await req(
    `${BASE}/shops/${SHOP_ID}/orders/${id}?key=${API_KEY}&updateMask.fieldPaths=status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

async function deleteOrder(id) {
  await req(`${BASE}/shops/${SHOP_ID}/orders/${id}?key=${API_KEY}`, {
    method: 'DELETE',
  });
}

/* ---------------- whatsapp text ---------------- */

function whatsappText(shop, order) {
  const lines = [];
  lines.push(`*NEW ORDER - ${shop.name || 'Shop'}*`);
  lines.push(`Order ID: ${order.id}`);
  lines.push('');
  lines.push('*Items*');
  for (const it of order.items) {
    lines.push(`• ${it.qty} x ${it.name} = ${money(it.subtotal)}`);
  }
  lines.push('');
  lines.push(`*Total: ${money(order.total)}*`);
  lines.push('');
  lines.push(`Name: ${order.customerName}`);
  lines.push(`Phone: ${order.phone}`);
  lines.push(`Method: ${order.delivery ? 'Delivery' : 'Self pickup'}`);
  if (order.delivery) lines.push(`Address: ${order.address}`);
  lines.push(`Payment: ${order.payment}`);
  if (order.note) lines.push(`Note: ${order.note}`);
  return lines.join('\n');
}

function openWhatsApp(shop, order) {
  const num = String(shop.whatsapp || '').replace(/\D/g, '');
  const text = encodeURIComponent(whatsappText(shop, order));
  window.open(`https://wa.me/${num}?text=${text}`, '_blank');
}

/* ---------------- storage (works even in WhatsApp / iOS blob preview) ---------------- */

const DEVICE_KEY = 'ky_device_id';
const CART_KEY = 'ky_cart';
const PIN_KEY = 'ky_pin';
const SELLER_KEY = 'ky_seller';
const CUST_KEY = 'ky_customer';

/*
 * iOS opens .html attachments in a sandboxed preview where touching
 * localStorage throws a SecurityError and kills the whole script.
 * Fall back to an in-memory store so the app still works.
 */
const mem = {};
let ls = null;
try {
  const t = '__ky_test__';
  window.localStorage.setItem(t, '1');
  window.localStorage.removeItem(t);
  ls = window.localStorage;
} catch (e) {
  ls = null;
}

function getItem(k) {
  if (ls) {
    try { return ls.getItem(k); } catch (e) { /* ignore */ }
  }
  return k in mem ? mem[k] : null;
}

function setItem(k, v) {
  mem[k] = String(v);
  if (ls) {
    try { ls.setItem(k, String(v)); } catch (e) { /* ignore */ }
  }
}

function removeItem(k) {
  delete mem[k];
  if (ls) {
    try { ls.removeItem(k); } catch (e) { /* ignore */ }
  }
}

const storagePersistent = () => !!ls;

function deviceId() {
  let v = getItem(DEVICE_KEY);
  if (!v) {
    v = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    setItem(DEVICE_KEY, v);
  }
  return v;
}

function loadCart() {
  try {
    return JSON.parse(getItem(CART_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveCart(cart) {
  setItem(CART_KEY, JSON.stringify(cart));
}

function getStoredPin() {
  return getItem(PIN_KEY) || '';
}

function storePin(pin) {
  setItem(PIN_KEY, pin);
}

function isSeller() {
  return getItem(SELLER_KEY) === '1';
}

function setSeller(v) {
  if (v) setItem(SELLER_KEY, '1');
  else removeItem(SELLER_KEY);
}

function savedCustomer() {
  try {
    return JSON.parse(getItem(CUST_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveCustomer(c) {
  setItem(CUST_KEY, JSON.stringify(c));
}

/* ============================ state ============================ */

const S = {
  shop: { name: 'Loading…', whatsapp: '', greeting: '', deliveryFee: 3 },
  products: [],
  orders: [],
  cart: loadCart(),
  cat: 'All',
  q: '',
  tab: 'shop',
  loading: true,
  error: '',
  seller: isSeller(),
  orderFilter: null,
  reportKind: 'today',
  stockFilter: 'all',
  invEdit: null,
  // 暂时隐藏「库存 / 利润」模块（数据仍在，随时可以打开）
  feat: { stock: false, profit: false },
  // 小票纸张：58mm 为默认（热敏小票机），可选 80mm
  paper: (() => { try { return localStorage.getItem('ky_paper') || '58'; } catch { return '58'; } })(),
  checkout: {
    delivery: true,
    payment: 'Cash on delivery',
    name: '', phone: '', address: '', note: '',
  },
  lastOrder: null,
  toast: '',
};

const el = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function toast(msg) {
  S.toast = msg;
  renderToast();
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    S.toast = '';
    renderToast();
  }, 2200);
}

/* ============================ data ============================ */

async function loadAll() {
  S.loading = true;
  S.error = '';
  paint();
  try {
    const [shop, products, orders] = await Promise.all([
      getShop(), listProducts(), listOrders(),
    ]);
    S.shop = shop;
    S.products = products;
    S.orders = orders;
    _retryCount = 0;
    pruneCart();
    // keep the shop's cloud pin as a fallback for offline unlocking
    if (shop.pin) storePin(shop.pin);
    if (!storagePersistent() && !S._warnedSandbox) {
      S._warnedSandbox = true;
      toast('Preview mode: cart is kept only until you close this page. Open in Safari to save it.');
    }
  } catch (e) {
    S.error = e.message || String(e);
    S.loading = false;
    paint();
    scheduleRetry();
    return;
  }
  S.loading = false;
  paint();
}

let _retryTimer = null;
let _retryCount = 0;
function scheduleRetry() {
  clearTimeout(_retryTimer);
  const wait = Math.min(30000, 3000 * Math.pow(2, _retryCount));
  _retryCount++;
  _retryTimer = setTimeout(() => {
    if (document.hidden) return scheduleRetry();
    loadAll();
  }, wait);
}

function pruneCart() {
  let changed = false;
  for (const k of Object.keys(S.cart)) {
    const p = productById(k);
    if (!p || !canBuy(p)) {
      delete S.cart[k];
      changed = true;
      continue;
    }
    const lim = maxFor(p);
    if (lim >= 0 && S.cart[k] > lim) {
      S.cart[k] = lim;
      changed = true;
    }
  }
  if (changed) saveCart(S.cart);
}

function productById(id) {
  return S.products.find((p) => p.id === id);
}

function cartLines() {
  return Object.entries(S.cart)
    .map(([id, qty]) => ({ p: productById(id), qty }))
    .filter((l) => l.p && l.qty > 0);
}

function cartTotal() {
  return cartLines().reduce((t, l) => t + l.p.price * l.qty, 0);
}

function cartCount() {
  return Object.values(S.cart).reduce((a, b) => a + b, 0);
}

function visibleOrders() {
  return S.seller
    ? S.orders
    : S.orders.filter((o) => o.deviceId === deviceId());
}

/* ---------- stock & cost helpers (库存 / 成本) ---------- */

// -1 means "not tracked" (same convention as the Android app)
const isTracked = (p) => p && typeof p.stock === 'number' && p.stock >= 0;
const stockOf = (p) => (isTracked(p) ? p.stock : -1);
const costOf = (p) => (p && typeof p.cost === 'number' && p.cost >= 0 ? p.cost : null);
const unitOf = (p) => (p && p.unit) || 'pcs';

function stockState(p) {
  if (!isTracked(p)) return 'untracked';       // 未设置 / 不限量
  const a = availStock(p);
  if (a <= 0) return 'out';                    // 缺货
  if (a <= 5) return 'low';                    // 快没了
  return 'ok';
}

// a product can be ordered only when it is marked available and (if tracked) has stock
function canBuy(p) {
  if (!p) return false;
  if (p.available === false) return false;
  if (isTracked(p) && p.stock <= 0) return false;
  return true;
}

function soldOut(p) {
  return p.available === false || (isTracked(p) && p.stock <= 0) || !canBuy(p);
}

function lowStockList() {
  return S.products.filter((p) => {
    const st = stockState(p);
    return st === 'out' || st === 'low';
  }).sort((a, b) => availStock(a) - availStock(b));
}

// products that are already out of stock, or will be after pending orders
function deficitsList() {
  return S.products
    .map((p) => ({ p, stock: availStock(p) }))
    .filter((x) => isTracked(x.p) && x.stock <= 0)
    .sort((a, b) => a.stock - b.stock);
}

function toStockStr(v) {
  const n = Number(v);
  return Number.isFinite(n) ? String(Math.trunc(n)) : '';
}

function stockLabel(p) {
  if (!isTracked(p)) return '不限量';
  const a = availStock(p);
  const unit = unitOf(p);
  if (a <= 0) return `缺货 (${p.stock} ${unit})`;
  return `${a} ${unit}`;
}

// qty of this product sitting in orders that have not been delivered yet (NEW / PACKED).
// Stock is deducted when the order is placed, so the on-hand number already excludes
// them — this is only used to show the seller "pending" context in the stock page.
function pendingQty(id) {
  let n = 0;
  for (const o of S.orders) {
    if (o.status !== 0 && o.status !== 1) continue;
    for (const it of (o.items || [])) {
      const p = findProductByName(it.name);
      if (p && p.id === id) n += Number(it.qty || 0);
    }
  }
  return n;
}

// what the seller sees as "available": on-hand stock, never negative
function availStock(p) {
  if (!isTracked(p)) return -1;
  return Math.max(0, p.stock);
}

function findProductByName(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  return S.products.find((p) => String(p.name || '').trim().toLowerCase() === n) || null;
}

function itemLine(it) {
  const qty = Number(it.qty || 0);
  const subtotal = Number((it.subtotal != null ? it.subtotal : it.price * qty));
  const p = findProductByName(it.name);
  const c = p ? costOf(p) : null;
  return {
    qty,
    subtotal,
    cost: c == null ? null : c * qty,
    hasCost: c != null,
  };
}

// order profit: sales − (unit cost × qty). Delivery fee stays in sales, not a cost.
function orderProfit(o) {
  let cost = 0;
  let missing = false;
  for (const it of (o.items || [])) {
    const l = itemLine(it);
    if (l.hasCost) cost += l.cost;
    else missing = true;
  }
  const total = Number(o.total || 0);
  return {
    sales: total,
    cost,
    profit: total - cost,
    missing,
    full: !missing,
  };
}

/* ============================ cart actions ============================ */

function maxFor(p) {
  // -1 = unlimited
  return isTracked(p) ? Math.max(0, p.stock) : -1;
}

function addToCart(p, qty = 1) {
  if (!canBuy(p)) { toast('Sorry, this item is sold out'); return; }
  const cur = S.cart[p.id] || 0;
  const lim = maxFor(p);
  let next = cur + qty;
  if (lim >= 0 && next > lim) {
    next = lim;
    if (cur >= lim) { toast(`Only ${lim} ${unitOf(p)} left`); return; }
    toast(`Only ${lim} ${unitOf(p)} left`);
  }
  S.cart[p.id] = next;
  saveCart(S.cart);
  paint();
}

function setQty(id, qty) {
  const p = productById(id);
  if (qty <= 0) delete S.cart[id];
  else {
    const lim = p ? maxFor(p) : -1;
    S.cart[id] = lim >= 0 ? Math.min(qty, lim) : qty;
  }
  saveCart(S.cart);
  paint();
}

// after a successful order, reduce stock for every tracked product that was bought
async function deductStock(lines) {
  const jobs = [];
  for (const l of lines) {
    if (!isTracked(l.p)) continue;
    const before = l.p.stock;
    const after = Math.max(0, before - l.qty);
    l.p.stock = after;
    jobs.push(updateProductStock(l.p.id, after).catch((e) => {
      console.warn('stock sync failed', l.p.id, e);
      l.p.stock = before; // put back if the write failed
    }));
  }
  if (jobs.length) {
    await Promise.all(jobs);
    paint();
  }
}

/* ============================ views ============================ */

function paint() {
  if (S.loading) {
    el('app').innerHTML = splash('Connecting to your shop…');
    renderToast();
    return;
  }
  if (S.error) {
    el('app').innerHTML = errorView(S.error);
    renderToast();
    return;
  }
  let body = '';
  switch (S.tab) {
    case 'shop': body = shopView(); break;
    case 'cart': body = cartView(); break;
    case 'checkout': body = checkoutView(); break;
    case 'success': body = successView(); break;
    case 'orders': body = ordersView(); break;
    case 'order': body = orderDetailView(); break;
    case 'admin': body = adminView(); break;
    case 'report': body = reportsView(); break;
    case 'stock': body = S.feat.stock ? stockView() : adminView(); break;
    default: body = shopView();
  }
  el('app').innerHTML = body + navBar();
  renderToast();
  if (S.tab === 'shop') restoreScroll();
}

/* ---------- splash / error ---------- */

function splash(msg) {
  return `<div class="splash">
    <div class="logo">🛒</div>
    <div class="splash-txt">${esc(msg)}</div>
  </div>`;
}

function errorView(msg) {
  const offline = !navigator.onLine;
  const sandbox = /Failed to fetch|NetworkError|Load failed|not allowed|blocked/i.test(msg || '');
  let icon = '⚠️', title = "Can't reach the shop", why =
    'The shop server did not answer. This is usually a slow connection. Tap Retry in a moment.';
  if (offline) {
    icon = '📵';
    title = 'No internet connection';
    why = 'Your phone has no internet right now. Turn on Wi-Fi or mobile data, then tap Retry.';
  } else if (sandbox) {
    icon = '🔒';
    title = "Can't connect from this viewer";
    why = 'This preview window does not allow the shop to reach the internet. '
        + 'Tap the ⋯ / share icon and choose <b>Open in Safari</b>, then reload.';
  }
  return `<div class="splash">
    <div class="logo">${icon}</div>
    <div class="err-title">${title}</div>
    <div class="err-body">${why}</div>
    <button class="btn-primary" style="max-width:220px;margin-top:20px" onclick="App.reload()">Retry</button>
    <div class="err-detail">${esc(msg)}</div>
  </div>`;
}

/* ---------- shop ---------- */

function shopView() {
  const cats = ['All', ...Array.from(new Set(S.products.map((p) => p.category || 'Others')))];
  const q = S.q.toLowerCase();
  const list = S.products.filter((p) => {
    const okCat = S.cat === 'All' || (p.category || 'Others') === S.cat;
    const okQ = !q || (p.name || '').toLowerCase().includes(q);
    return okCat && okQ;
  });

  const cards = list.length
    ? list.map(productCard).join('')
    : `<div class="empty"><div class="empty-ico">🔍</div>No products found</div>`;

  return `<header class="hero">
      <div class="hero-row"><span class="hero-emoji">🛒</span><span class="hero-name">${esc(S.shop.name)}</span></div>
      <div class="hero-sub">${esc(S.shop.greeting || '')}</div>
    </header>
    <div class="search-wrap">
      <input class="search" id="q" placeholder="Search products…" value="${esc(S.q)}"
        oninput="App.onSearch(this.value)">
    </div>
    <div class="cats">
      ${cats.map((c) => `<button class="chip ${c === S.cat ? 'on' : ''}"
        onclick="App.setCat('${esc(c).replace(/'/g, "\\'")}')">${esc(c)}</button>`).join('')}
    </div>
    <div class="grid">${cards}</div>
    <div style="height:24px"></div>`;
}

function productCard(p) {
  const qty = S.cart[p.id] || 0;
  const img = p.photo
    ? `<img class="p-img" src="${p.photo}" alt="">`
    : `<div class="p-emoji">${esc(p.emoji || '📦')}</div>`;
  const st = stockState(p);
  const off = soldOut(p);
  const left = (S.feat.stock && isTracked(p))
    ? (st === 'out'
      ? `<div class="stock-pill out">Out of stock</div>`
      : `<div class="stock-pill ${st === 'low' ? 'low' : ''}">Left ${p.stock} ${esc(unitOf(p))}</div>`)
    : '';
  return `<div class="card${off ? ' is-off' : ''}">
    <div class="p-top">
      ${img}
      ${off ? '<div class="soldout">SOLD OUT</div>' : ''}
      ${qty > 0 ? `<div class="badge-cart">${qty} in cart</div>` : ''}
    </div>
    <div class="p-body">
      <div class="p-name">${esc(p.name)}</div>
      <div class="p-unit">/ ${esc(p.unit || 'pcs')}</div>
      ${left}
      <div class="p-row">
        <span class="p-price">${money(p.price)}</span>
        <button class="add" ${off ? 'disabled' : ''}
          onclick="App.add('${p.id}')">+</button>
      </div>
    </div>
  </div>`;
}

let _scrollY = 0;
function restoreScroll() {
  window.scrollTo(0, _scrollY);
  window.addEventListener('scroll', () => { _scrollY = window.scrollY; }, { passive: true, once: true });
}

/* ---------- cart ---------- */

function cartView() {
  const lines = cartLines();
  if (!lines.length) {
    return `<div class="page-head"><h1>My Cart</h1></div>
      <div class="empty"><div class="empty-ico">🛍️</div>
        <div class="empty-t">Your cart is empty</div>
        <div class="empty-s">Browse the shop and add items</div></div>`;
  }
  return `<div class="page-head"><h1>My Cart</h1></div>
    <div class="list">
      ${lines.map((l) => {
        const lim = maxFor(l.p);
        const maxed = lim >= 0 && l.qty >= lim;
        const stockTxt = (S.feat.stock && isTracked(l.p)) ? ` · only ${lim} ${esc(unitOf(l.p))} left` : '';
        return `<div class="row-card">
        <div class="thumb">${l.p.photo ? `<img src="${l.p.photo}" alt="">` : `<span>${esc(l.p.emoji || '📦')}</span>`}</div>
        <div class="grow">
          <div class="row-name">${esc(l.p.name)}</div>
          <div class="row-sub">${money(l.p.price)} each${stockTxt}</div>
          <div class="row-total">${money(l.p.price * l.qty)}</div>
        </div>
        <div class="stepper">
          <button ${maxed ? 'disabled' : ''} onclick="App.qty('${l.p.id}',${l.qty + 1})">+</button>
          <span>${l.qty}</span>
          <button onclick="App.qty('${l.p.id}',${l.qty - 1})">−</button>
        </div>
      </div>`;
      }).join('')}
    </div>
    <div class="sticky-bottom">
      <div class="sub-row"><span>Subtotal</span><b>${money(cartTotal())}</b></div>
      <button class="btn-primary" onclick="App.go('checkout')">PLACE ORDER</button>
    </div>
    <div style="height:150px"></div>`;
}

/* ---------- checkout ---------- */

function checkoutView() {
  const c = S.checkout;
  const radios = (name, opts, cur, fn) => opts.map((o) => `
    <label class="radio" onclick="App.${fn}('${o.replace(/'/g, "\\'")}')">
      <span class="dot ${o === cur ? 'on' : ''}"></span>${esc(o)}
    </label>`).join('');

  return `<div class="page-head"><button class="back" onclick="App.go('cart')">‹</button><h1>Checkout</h1></div>
    <div class="list">
      <div class="card-box">
        <div class="box-title">Delivery method</div>
        ${radios('delivery', ['Delivery to my address', 'Self pickup at shop'],
          c.delivery ? 'Delivery to my address' : 'Self pickup at shop', 'setDelivery')}
      </div>
      <div class="card-box">
        <div class="box-title">Your details</div>
        <input class="field" placeholder="Name" value="${esc(c.name)}" oninput="App.setField('name',this.value)">
        <input class="field" placeholder="Phone number" inputmode="tel" value="${esc(c.phone)}" oninput="App.setField('phone',this.value)">
        ${c.delivery ? `<textarea class="field" rows="2" placeholder="Delivery address" oninput="App.setField('address',this.value)">${esc(c.address)}</textarea>` : ''}
        <textarea class="field" rows="2" placeholder="Note for seller (optional)" oninput="App.setField('note',this.value)">${esc(c.note)}</textarea>
      </div>
      <div class="card-box">
        <div class="box-title">Payment method</div>
        ${radios('payment', ['Cash on delivery', 'Bank transfer', 'DuitNow / QR', 'E-wallet'], c.payment, 'setPayment')}
      </div>
      <div class="card-box">
        <div class="box-title">Order summary</div>
        ${cartLines().map((l) => `<div class="sum-row"><span>${l.qty} × ${esc(l.p.name)}</span><b>${money(l.p.price * l.qty)}</b></div>`).join('')}
        <div class="divider"></div>
        <div class="sum-row total"><span>Total</span><b>${money(cartTotal())}</b></div>
      </div>
    </div>
    <div class="sticky-bottom">
      <button class="btn-wa" onclick="App.submitOrder()">✓ CONFIRM &amp; SEND ORDER</button>
    </div>
    <div style="height:150px"></div>`;
}

/* ---------- success ---------- */

function successView() {
  const o = S.lastOrder;
  if (!o) return shopView();
  return `<div class="success">
    <div class="tick">✓</div>
    <div class="ok-title">Order placed!</div>
    <div class="ok-sub">Order ID: ${esc(o.id)}</div>
    <div class="ok-total">${money(o.total)}</div>
    <div class="hint">
      <span>💬</span>
      <span>Your order is already saved and the shop has been notified in their app.
      Tap below if you also want to send it on WhatsApp.</span>
    </div>
    <button class="btn-wa" style="width:100%" onclick="App.sendWa()">SEND VIA WHATSAPP</button>
    <button class="link" onclick="App.backToShop()">Back to shop</button>
  </div>`;
}

/* ---------- orders (customer + seller) ---------- */

function ordersView() {
  const src = visibleOrders();
  const list = S.orderFilter == null
    ? src
    : src.filter((o) => o.status === S.orderFilter);
  const chips = `<div class="filters">
    ${[['All', null], ['New', 0], ['Packed', 1], ['Delivered', 2]].map(([lb, v]) => `
      <button class="chip ${S.orderFilter === v ? 'on' : ''}"
        onclick="App.setFilter(${v === null ? 'null' : v})">${lb}</button>`).join('')}
  </div>`;

  const cards = list.length ? list.map(orderCard).join('')
    : `<div class="empty"><div class="empty-ico">📋</div>No orders yet</div>`;

  return `<div class="page-head"><h1>Orders</h1>
      <button class="refresh" onclick="App.reload()">⟳</button></div>
    ${chips}
    <div class="list">${cards}</div>
    <div style="height:24px"></div>`;
}

function orderCard(o) {
  const st = statusOf(o.status);
  const items = (o.items || []).map((it) => `${it.qty}× ${it.name}`).join(', ');
  return `<div class="row-card click" onclick="App.openOrder('${o.id}')">
    <div class="grow">
      <div class="ord-top">
        <span class="ord-id">${esc(o.id)}</span>
        <span class="pill" style="color:${st.color};background:${st.color}1f">${st.label}</span>
      </div>
      <div class="row-sub">${esc(o.customerName)} · ${esc(o.phone)}</div>
      <div class="ord-items">${esc(items)}</div>
      <div class="ord-foot">
        <span class="muted">${ago(o.createdAt)}</span>
        <b>${money(o.total)}</b>
      </div>
    </div>
  </div>`;
}

function orderDetailView() {
  const o = S.orders.find((x) => x.id === S.currentOrder);
  if (!o) return ordersView();
  const st = statusOf(o.status);
  return `<div class="page-head"><button class="back" onclick="App.go('orders')">‹</button>
      <h1>${esc(o.id)}</h1></div>
    <div class="list">
      <div class="card-box">
        <div class="od-name">👤 ${esc(o.customerName)}</div>
        <div class="od-line">📞 ${esc(o.phone)}</div>
        <div class="od-line">${o.delivery ? '🚚 Delivery: ' + esc(o.address) : '🏪 Self pickup at shop'}</div>
        <div class="od-line">💳 ${esc(o.payment)}</div>
        ${o.note ? `<div class="od-line">📝 ${esc(o.note)}</div>` : ''}
      </div>
      <div class="card-box">
        ${(o.items || []).map((it) => `<div class="sum-row"><span>${it.qty} × ${esc(it.name)}</span><b>${money(it.subtotal)}</b></div>`).join('')}
        <div class="divider"></div>
        <div class="sum-row total"><span>Total</span><b>${money(o.total)}</b></div>
        ${S.seller && S.feat.profit ? orderProfitBlock(o) : ''}
      </div>
      ${S.seller ? `<div class="card-box">
        <div class="box-title">Status</div>
        <div class="status-btns">
          ${STATUS.filter((x) => x.idx < 3).map((x) => `
            <button class="st-btn ${o.status === x.idx ? 'on' : ''}"
              style="--c:${x.color}" onclick="App.setStatus('${o.id}',${x.idx})">${x.label}</button>`).join('')}
        </div>
        <button class="btn-ghost" onclick="App.printReceipt('${o.id}')">🖨️ Print receipt (小票)</button>
        <button class="btn-ghost danger" onclick="App.delOrder('${o.id}')">Delete order</button>
      </div>` : `<div class="card-box"><div class="box-title">Status</div>
        <div class="pill" style="color:${st.color};background:${st.color}1f">${st.label}</div></div>`}
    </div>
    <div style="height:24px"></div>`;
}


/* ============================ reports ============================ */

function pad2(n) { return String(n).padStart(2, '0'); }
function dayKey(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
}
function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function rangeStart(kind) {
  const now = new Date();
  const t = startOfDay(now);
  if (kind === 'today') return t;
  if (kind === 'week') { const y = new Date(t); y.setDate(y.getDate() - 6); return y; }
  if (kind === 'month') return new Date(now.getFullYear(), now.getMonth(), 1);
  return null; // all
}

function reportOrders(kind) {
  const from = rangeStart(kind);
  return S.orders.filter((o) => {
    if (o.status === 3) return false; // cancelled
    const t = new Date(o.createdAt).getTime();
    return from ? t >= from.getTime() : true;
  });
}

function orderProfitBlock(o) {
  const pr = orderProfit(o);
  return `<div class="divider"></div>
    <div class="order-profit"><span>Cost 成本</span><b>${money(pr.cost)}</b></div>
    <div class="order-profit"><span>Profit 利润</span><b>${money(pr.profit)}</b></div>
    ${pr.missing ? `<div class="hint-sm red">⚠ 有商品没填进货价，利润只扣了已填成本的部分。</div>` : ''}`;
}

function reportData(kind) {
  const list = reportOrders(kind);
  const total = list.reduce((a, o) => a + Number(o.total || 0), 0);
  const count = list.length;
  const avg = count ? total / count : 0;
  const byDay = {};
  const byItem = {};
  const byPay = {};
  let cost = 0;
  let costMissing = 0;   // items without a cost set (profit not counted for them)
  let costComplete = true;
  for (const o of list) {
    const d = dayKey(o.createdAt);
    byDay[d] = byDay[d] || { total: 0, count: 0, cost: 0 };
    byDay[d].total += Number(o.total || 0);
    byDay[d].count++;
    const pay = o.payment || 'Unknown';
    byPay[pay] = (byPay[pay] || 0) + Number(o.total || 0);
    for (const it of (o.items || [])) {
      const k = it.name || 'Item';
      const l = itemLine(it);
      byItem[k] = byItem[k] || { qty: 0, total: 0, cost: 0, missing: false };
      byItem[k].qty += l.qty;
      byItem[k].total += l.subtotal;
      if (l.hasCost) {
        byItem[k].cost += l.cost;
        cost += l.cost;
        byDay[d].cost += l.cost;
      } else {
        byItem[k].missing = true;
        costMissing++;
        costComplete = false;
      }
    }
  }
  const profit = total - cost;
  const margin = total > 0 ? (profit / total) * 100 : 0;
  const days = Object.entries(byDay).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const items = Object.entries(byItem).sort((a, b) => b[1].total - a[1].total);
  const pays = Object.entries(byPay).sort((a, b) => b[1] - a[1]);
  return { list, total, count, avg, days, items, pays, cost, profit, margin, costMissing, costComplete };
}

function reportsView() {
  const kind = S.reportKind || 'today';
  const r = reportData(kind);
  const maxDay = Math.max(1, ...r.days.map(([, d]) => d.total));
  const topItems = r.items.slice(0, 8);
  const maxItem = Math.max(1, ...topItems.map(([, x]) => x.total));
  const labels = { today: 'Today', week: '7 days', month: 'This month', all: 'All time' };

  const dayBars = r.days.length ? r.days.slice(-7).map(([d, x]) => `
    <div class="bar-row">
      <span class="bl">${d.slice(5)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round(x.total / maxDay * 100)}%"></div></div>
      <span class="bv">${money(x.total)}</span>
    </div>`).join('') : '<div class="empty-s">No sales yet</div>';

  const itemRows = topItems.length ? topItems.map(([name, x]) => `
    <div class="bar-row">
      <span class="bl" title="${esc(name)}">${esc(name)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round(x.total / maxItem * 100)}%"></div></div>
      <span class="bv">${x.qty} ×</span>
    </div>
    ${S.feat.profit && !x.missing ? `<div class="bar-sub">成本 ${money(x.cost)} · 利润 ${money(x.total - x.cost)}</div>` : ''}`).join('') : '<div class="empty-s">No items yet</div>';

  return `<div class="page-head"><h1>Report</h1>
      <button class="refresh" onclick="App.reload()">⟳</button></div>
    <div class="list">
      <div class="seg">
        ${['today', 'week', 'month', 'all'].map((k) => `
          <button class="${kind === k ? 'on' : ''}" onclick="App.setReport('${k}')">${labels[k]}</button>`).join('')}
      </div>
      <div class="money-grid">
        <div class="money-tile"><div class="k">SALES 销售额</div><div class="v">${money(r.total)}</div></div>
        ${S.feat.profit ? `<div class="money-tile"><div class="k">COST 成本</div><div class="v">${money(r.cost)}</div></div>
        <div class="money-tile profit-tile"><div class="k">PROFIT 利润</div><div class="v">${money(r.profit)}</div></div>
        <div class="money-tile"><div class="k">MARGIN 毛利率</div><div class="v">${r.total > 0 ? r.margin.toFixed(1) + '%' : '—'}</div></div>` : ''}
        <div class="money-tile"><div class="k">ORDERS 订单数</div><div class="v">${r.count}</div></div>
        <div class="money-tile"><div class="k">AVG ORDER 客单价</div><div class="v">${money(r.avg)}</div></div>
        <div class="money-tile"><div class="k">ITEMS SOLD 售出件数</div><div class="v">${r.items.reduce((a, [, x]) => a + x.qty, 0)}</div></div>
      </div>
      ${S.feat.profit && !r.costComplete ? `<div class="warn-box">⚠️ ${r.costMissing} 项商品还没填成本（进货价）。
        PROFIT 只扣了已填成本的商品，会偏大。到 Admin → 库存管理 补上进货价就准确了。</div>` : ''}
      <div class="card-box">
        <div class="box-title">Sales by day</div>
        ${dayBars}
      </div>
      <div class="card-box">
        <div class="box-title">Top products</div>
        ${itemRows}
      </div>
      <div class="card-box">
        <div class="box-title">Payment</div>
        ${r.pays.length ? r.pays.map(([k, v]) => `
          <div class="kv"><span>${esc(k)}</span><b>${money(v)}</b></div>`).join('') : '<div class="empty-s">—</div>'}
      </div>
      <div class="card-box">
        <div class="box-title">Export</div>
        <button class="btn-ghost" onclick="App.exportReport()">⬇ Download CSV (${labels[kind]})</button>
      </div>
    </div>
    <div style="height:24px"></div>`;
}

/* ============================ receipt ============================ */

function receiptHtml(o) {
  const shop = S.shop || {};
  // 58mm thermal receipts are ~32 characters wide — keep each item to 3 short lines.
  const lines = (o.items || []).map((it) => `
    <div class="r-item">
      <div class="r-iname">${esc(it.name)}</div>
      <div class="r-irow">
        <span class="r-iq">${it.qty} × ${Number(it.price).toFixed(2)}</span>
        <span class="r-ia">${Number(it.subtotal != null ? it.subtotal : it.price * it.qty).toFixed(2)}</span>
      </div>
    </div>`).join('');
  const dt = new Date(o.createdAt);
  const ds = isNaN(dt) ? '' : `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  const fee = Math.max(0, Number(o.total || 0) - (o.items || []).reduce((a, it) => a + Number(it.subtotal != null ? it.subtotal : (it.price * it.qty != null ? it.price * it.qty : 0)), 0));
  // 固定注册号码（如需更改，到 Admin 的 NO. PENDAFTARAN 修改）
  const reg = String(shop.ssm || '').trim() || '202603334888 (003919056-H)';
  return `<div class="receipt">
    <h2>KY TRADING</h2>
    <div class="r-reg">NO. PENDAFTARAN: ${esc(reg)}</div>
    ${shop.whatsapp ? `<div class="r-sub">Tel: ${esc(shop.whatsapp)}</div>` : ''}
    <div class="r-hr"></div>
    <div class="r-row"><span>Order</span><span>${esc(o.id)}</span></div>
    <div class="r-row"><span>Date</span><span>${ds}</span></div>
    <div class="r-row"><span>Name</span><span>${esc(o.customerName)}</span></div>
    <div class="r-row"><span>Phone</span><span>${esc(o.phone)}</span></div>
    <div class="r-row"><span>Method</span><span>${o.delivery ? 'Delivery' : 'Self pickup'}</span></div>
    <div class="r-hr"></div>
    <div class="r-row r-head"><span class="r-n">Item</span><span>Qty × Price</span><span>Amount</span></div>
    <div class="r-hr"></div>
    ${lines}
    <div class="r-hr"></div>
    ${fee > 0.001 ? `<div class="r-row"><span>Delivery fee</span><span>${fee.toFixed(2)}</span></div>` : ''}
    <div class="r-row r-big"><span>TOTAL</span><span>RM ${Number(o.total || 0).toFixed(2)}</span></div>
    <div class="r-row"><span>Payment</span><span>${esc(o.payment || '')}</span></div>
    ${o.note ? `<div class="r-hr"></div><div class="r-small">Note: ${esc(o.note)}</div>` : ''}
    ${o.delivery ? `<div class="r-small">Address: ${esc(o.address)}</div>` : ''}
    <div class="r-hr"></div>
    <div class="r-c r-small">Thank you for your order!</div>
  </div>`;
}

/* ---------- admin ---------- */

function adminView() {
  const newCount = S.orders.filter((o) => o.status === 0).length;
  const ssm = String(S.shop.ssm || '').trim();
  return `<div class="page-head"><h1>Admin</h1></div>
    <div class="list">
      <div class="card-box">
        <div class="box-title">Shop</div>
        <div class="kv"><span>Name</span><b>${esc(S.shop.name)}</b></div>
        <div class="kv"><span>NO. PENDAFTARAN</span><b>202603334888 (003919056-H)
          <button class="mini-btn" style="margin-left:6px" onclick="App.editSsm()">✎ 编辑</button></b></div>
        <div class="kv"><span>WhatsApp</span><b>${esc(S.shop.whatsapp || '—')}</b></div>
        <div class="kv"><span>Products</span><b>${S.products.length}</b></div>
        <div class="kv"><span>Orders</span><b>${S.orders.length} (${newCount} new)</b></div>
      </div>
      <div class="card-box">
        <div class="box-title">Sales 销售</div>
        <button class="btn-primary" style="margin-bottom:8px" onclick="App.go('report')">📊 Report — sales report</button>
        <div class="hint-sm">See how much you sold today, this week, this month or all time.
          Download the data as a spreadsheet (CSV).</div>
      </div>
      <div class="card-box">
        <div class="box-title">Receipt 小票</div>
        <div class="kv"><span>Paper size 纸张</span><b>${S.paper === '80' ? '80mm' : '58mm'} 小票</b></div>
        <div class="hint-sm">默认 58mm 热敏小票纸（蓝牙小票机）。如果你的打印机用 80mm 纸，
          点下面切换。</div>
        <button class="btn-ghost" onclick="App.togglePaper()">切换为 ${S.paper === '80' ? '58mm' : '80mm'}</button>
      </div>
      <div class="card-box">
        <div class="box-title">Tip</div>
        <div class="hint-sm">To edit product names, photos or prices, use the Android app.
          Everything you change there shows up here automatically.</div>
      </div>
      <div class="card-box">
        <div class="box-title">Seller mode</div>
        <button class="btn-ghost" onclick="App.leaveSeller()">Exit seller mode on this device</button>
      </div>
    </div>
    <div style="height:24px"></div>`;
}

/* ---------- stock management (库存管理) ---------- */

async function saveStock(p, n) {
  const before = p.stock;
  p.stock = n;
  paint();
  try {
    await updateProductStock(p.id, n);
    toast('库存已保存');
    if (n > 0 && p.available === false) {
      // restocking a product that the seller had switched off brings it back on sale
      await updateProductAvailable(p.id, true).then(() => { p.available = true; toast('库存已保存，已恢复上架'); }).catch(() => {});
      paint();
    }
  } catch (e) {
    p.stock = before;
    paint();
    toast('保存失败，请检查网络');
    console.error(e);
  }
  pruneCart();
}

async function saveCost(p, raw) {
  const txt = String(raw || '').trim();
  if (txt === '') {
    const before = p.cost;
    p.cost = -1;
    paint();
    try {
      await updateProductCost(p.id, -1);
      toast('成本已清除');
    } catch (e) {
      p.cost = before;
      paint();
      toast('保存失败，请检查网络');
    }
    return;
  }
  const n = Number(txt);
  if (!Number.isFinite(n) || n < 0) { toast('请输入正确的价格'); return; }
  const before = p.cost;
  p.cost = Math.round(n * 100) / 100;
  paint();
  try {
    await updateProductCost(p.id, p.cost);
    toast('成本已保存');
  } catch (e) {
    p.cost = before;
    paint();
    toast('保存失败，请检查网络');
    console.error(e);
  }
}

async function toggleAvailable(p) {
  const before = p.available;
  const next = before === false;
  p.available = next;
  paint();
  try {
    await updateProductAvailable(p.id, next);
    toast(next ? '已恢复上架' : '已下架');
  } catch (e) {
    p.available = before;
    paint();
    toast('保存失败，请检查网络');
  }
}



function stockView() {
  const filter = S.stockFilter || 'all';
  const all = S.products;
  const list = all.filter((p) => {
    if (filter === 'tracked') return isTracked(p);
    if (filter === 'untracked') return !isTracked(p);
    if (filter === 'low') return isTracked(p) && availStock(p) <= 5;
    if (filter === 'nocost') return costOf(p) == null;
    return true;
  });
  const counts = {
    all: all.length,
    tracked: all.filter(isTracked).length,
    untracked: all.filter((p) => !isTracked(p)).length,
    low: all.filter((p) => isTracked(p) && availStock(p) <= 5).length,
    nocost: all.filter((p) => costOf(p) == null).length,
  };
  const tabs = [
    ['all', 'All', counts.all],
    ['low', 'Low / Out', counts.low],
    ['tracked', 'Tracked', counts.tracked],
    ['untracked', 'Not tracked', counts.untracked],
    ['nocost', 'No cost', counts.nocost],
  ];
  const rows = list.length ? list.map(stockRow).join('')
    : '<div class="empty"><div class="empty-ico">📦</div>No products</div>';

  return `<div class="page-head"><button class="back" onclick="App.go('admin')">‹</button>
      <h1>Stock 库存</h1>
      <button class="refresh" onclick="App.reload()">⟳</button></div>
    <div class="list">
      <div class="filters" style="padding:0 0 2px">
        ${tabs.map(([k, lb, n]) => `
          <button class="chip ${filter === k ? 'on' : ''}"
            onclick="App.setStockFilter('${k}')">${lb} ${n}</button>`).join('')}
      </div>
      <div class="hint-sm" style="padding:0 2px 2px">
        设了数字才追踪库存（按商品单位，如 ctn 箱 / pcs 个）。填 0 = 显示 SOLD OUT 不能下单。
        右下角 − / + 调库存，点「⚙」改进货价。
      </div>
      ${rows}
    </div>
    <div style="height:24px"></div>`;
}

function stockRow(p) {
  const tracked = isTracked(p);
  const st = stockState(p);
  const cost = costOf(p);
  const pending = pendingQty(p.id);
  const marg = cost != null && Number(p.price) > 0
    ? (((Number(p.price) - cost) / Number(p.price)) * 100).toFixed(0) + '%' : null;
  const badgeCls = st === 'out' ? 'red' : st === 'low' ? 'amber' : tracked ? 'green' : 'grey';
  const badgeTxt = st === 'out' ? 'OUT 缺货' : st === 'low' ? 'LOW 快没了' : tracked ? 'IN STOCK' : '不限量';
  return `<div class="stock-card ${st === 'out' ? 'is-out' : ''}">
    <div class="stock-head">
      <div class="grow">
        <div class="row-name">${esc(p.name)}</div>
        <div class="row-sub">${money(p.price)} / ${esc(unitOf(p))} ·
          ${cost != null ? `cost ${money(cost)}` : '<span class="red">cost 未填</span>'}
          ${marg ? ` · profit ${marg}` : ''}</div>
      </div>
      <span class="st-badge ${badgeCls}">${badgeTxt}</span>
    </div>
    <div class="stock-ctrl">
      ${tracked
        ? `<button class="mini-btn sq" onclick="App.stockAdj('${p.id}',-1)">−</button>
           <input class="stock-input" type="number" inputmode="numeric" value="${p.stock}"
             onchange="App.setStock('${p.id}', this.value)">
           <button class="mini-btn sq" onclick="App.stockAdj('${p.id}',1)">+</button>
           <span class="stock-unit">${esc(unitOf(p))}</span>
           <button class="mini-btn sq" onclick="App.stockAdj('${p.id}',10)" title="+10">+10</button>`
        : `<button class="mini-btn red" onclick="App.startTracking('${p.id}')">开始追踪库存</button>`}
      <button class="mini-btn" style="margin-left:auto" onclick="App.editCost('${p.id}')">⚙ 进货价</button>
      ${tracked ? `<button class="mini-btn" onclick="App.stopTracking('${p.id}')" title="停止追踪">🚫</button>` : ''}
    </div>
    ${tracked ? `<div class="stock-foot">
      ${pending ? `有待处理订单 ${pending} ${esc(unitOf(p))} · ` : ''}
      ${cost != null ? `库存值 ${money(Math.max(0, p.stock) * cost)}` : ''}
    </div>` : ''}
  </div>`;
}

/* ---------- bottom nav ---------- */

function navBar() {
  const items = [
    ['shop', '🛒', 'Shop'],
    ['cart', '🛍️', 'Cart', cartCount()],
    ['orders', '🧾', 'Orders'],
  ];
  if (S.seller) items.push(['admin', '⚙️', 'Admin']);
  return `<nav class="nav">
    ${items.map(([key, ico, lb, badge]) => `
      <button class="nav-item ${S.tab === key || (S.tab === 'order' && key === 'orders') || (S.tab === 'checkout' && key === 'cart') || (S.tab === 'success' && key === 'cart') || ((S.tab === 'stock' || S.tab === 'report') && key === 'admin') || key === S.tab ? 'on' : ''}"
        onclick="App.go('${key}')">
        <span class="nav-ico">${ico}${badge ? `<i class="nav-badge">${badge}</i>` : ''}</span>
        <span class="nav-lb">${lb}</span>
      </button>`).join('')}
  </nav>`;
}

function renderToast() {
  const t = el('toast');
  if (!t) return;
  t.textContent = S.toast;
  t.className = 'toast' + (S.toast ? ' show' : '');
}

/* apply paper size class on boot (58mm default, 80mm optional) */
if (typeof document !== 'undefined') {
  document.body.classList.toggle('paper-80', S.paper === '80');
}

/* ============================ seller unlock ============================ */

function askSellerPin() {
  if (S.seller) {
    S.tab = 'admin';
    paint();
    return;
  }
  const cloudPin = String(S.shop.pin || '');
  const localPin = getStoredPin();
  const html = `<div class="modal-bg" onclick="if(event.target===this)App.closeModal()">
    <div class="modal">
      <div class="modal-title">商家模式 / Seller mode</div>
      <div class="modal-body">This is the shop owner's device?<br>
        You will see all customer orders. Customers don't need this.</div>
      <input class="field" id="pinInput" type="password" inputmode="numeric"
        placeholder="商家密码 / Password" onkeydown="if(event.key==='Enter')App.tryPin()">
      <div class="modal-err" id="pinErr"></div>
      <div class="modal-actions">
        <button class="btn-text" onclick="App.closeModal()">取消</button>
        <button class="btn-text bold" onclick="App.tryPin()">开启</button>
      </div>
    </div>
  </div>`;
  el('modal').innerHTML = html;
  setTimeout(() => el('pinInput')?.focus(), 50);
}

/* ============================ public API ============================ */

window.App = {
  reload: loadAll,

  go(tab) {
    if (tab === 'stock' && !S.feat.stock) tab = 'admin';
    S.tab = tab;
    if (tab === 'checkout') {
      const c = savedCustomer();
      S.checkout.name = c.name || '';
      S.checkout.phone = c.phone || '';
      S.checkout.address = c.address || '';
    }
    window.scrollTo(0, 0);
    paint();
  },

  onSearch(v) {
    S.q = v;
    const cards = el('app').querySelector('.grid');
    if (!cards) return paint();
    // light re-render of just the grid to keep focus in the input
    const q = v.toLowerCase();
    const list = S.products.filter((p) => {
      const okCat = S.cat === 'All' || (p.category || 'Others') === S.cat;
      return okCat && (!q || (p.name || '').toLowerCase().includes(q));
    });
    cards.innerHTML = list.length ? list.map(productCard).join('')
      : `<div class="empty"><div class="empty-ico">🔍</div>No products found</div>`;
  },

  setCat(c) { S.cat = c; S.q = ''; paint(); },
  add(id) {
    const p = productById(id);
    if (p) addToCart(p);
  },
  qty(id, n) { setQty(id, n); },
  setFilter(v) { S.orderFilter = v; paint(); },

  setDelivery(label) {
    S.checkout.delivery = label === 'Delivery to my address';
    paint();
  },
  setPayment(label) { S.checkout.payment = label; paint(); },
  setField(k, v) { S.checkout[k] = v; },

  async submitOrder() {
    const c = S.checkout;
    if (!c.name.trim()) return toast('Please enter your name');
    if (!c.phone.trim()) return toast('Please enter your phone number');
    if (c.delivery && !c.address.trim()) return toast('Please enter delivery address');
    const lines = cartLines();
    if (!lines.length) return toast('Your cart is empty');

    // re-check stock with the latest data before sending
    for (const l of lines) {
      if (!canBuy(l.p)) return toast(`${l.p.name} is sold out`);
      const lim = maxFor(l.p);
      if (lim >= 0 && l.qty > lim) return toast(`Only ${lim} ${unitOf(l.p)} of ${l.p.name} left`);
    }

    const btn = document.querySelector('.btn-wa');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }

    const payload = {
      customerName: c.name.trim(),
      phone: c.phone.trim(),
      address: c.delivery ? c.address.trim() : '',
      note: c.note.trim(),
      payment: c.payment,
      delivery: c.delivery,
      items: lines.map((l) => ({
        name: l.p.name, qty: l.qty, price: l.p.price, subtotal: l.p.price * l.qty,
      })),
      total: cartTotal(),
      deviceId: deviceId(),
    };

    try {
      const saved = await createOrder(payload);
      S.lastOrder = saved;
      S.orders.unshift({ ...saved, status: 0 });
      await deductStock(lines);
      S.cart = {};
      saveCart(S.cart);
      saveCustomer({ name: c.name.trim(), phone: c.phone.trim(), address: c.address.trim() });
      S.tab = 'success';
      window.scrollTo(0, 0);
      paint();
      // Nudge the shop owner on WhatsApp (customer still taps Send themselves)
      setTimeout(() => {
        if (S.tab === 'success' && !S._waOpened) {
          S._waOpened = true;
        }
      }, 400);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = '✓ CONFIRM & SEND ORDER'; }
      toast('Could not send order. Please check your connection.');
      console.error(e);
    }
  },

  sendWa() {
    if (S.lastOrder) openWhatsApp(S.shop, S.lastOrder);
  },

  backToShop() {
    S.tab = 'shop';
    S.lastOrder = null;
    window.scrollTo(0, 0);
    paint();
  },

  openOrder(id) {
    S.currentOrder = id;
    S.tab = 'order';
    window.scrollTo(0, 0);
    paint();
  },

  async setStatus(id, idx) {
    try {
      await setOrderStatus(id, idx);
      const o = S.orders.find((x) => x.id === id);
      if (o) o.status = idx;
      paint();
      toast('Status updated');
    } catch (e) {
      toast('Could not update status');
      console.error(e);
    }
  },

  async delOrder(id) {
    if (!confirm('Delete this order?')) return;
    try {
      await deleteOrder(id);
      S.orders = S.orders.filter((x) => x.id !== id);
      S.tab = 'orders';
      paint();
      toast('Order deleted');
    } catch (e) {
      toast('Could not delete order');
      console.error(e);
    }
  },

  /* seller unlock: long-press Orders tab */
  askSellerPin,

  tryPin() {
    const v = (el('pinInput')?.value || '').trim();
    const cloudPin = String(S.shop.pin || '');
    const localPin = getStoredPin();
    if ((cloudPin && v === cloudPin) || (localPin && v === localPin)) {
      setSeller(true);
      storePin(v);
      S.seller = true;
      this.closeModal();
      S.tab = 'admin';
      paint();
      toast('Seller mode on');
    } else {
      const e = el('pinErr');
      if (e) e.textContent = '密码不对 / Wrong password';
    }
  },

  setReport(k) { S.reportKind = k; paint(); },

  editSsm() {
    const cur = String(S.shop.ssm || '202603334888 (003919056-H)');
    const ask = prompt('NO. PENDAFTARAN（SSM 注册号码）：\n留空 = 恢复默认', cur);
    if (ask == null) return;
    const v = String(ask).trim();
    S.shop.ssm = v;
    paint();
    updateShopField('ssm', v).then(() => {
      toast(v ? 'SSM 号码已保存' : 'SSM 号码已清除');
    }).catch((e) => {
      toast('保存失败，请检查网络');
      console.error(e);
    });
  },

  togglePaper() {
    S.paper = S.paper === '80' ? '58' : '80';
    try { localStorage.setItem('ky_paper', S.paper); } catch {}
    document.body.classList.toggle('paper-80', S.paper === '80');
    paint();
    toast(S.paper === '80' ? '小票已切换为 80mm' : '小票已切换为 58mm');
  },

  printReceipt2(id) { this.printReceipt(id); },


  printReceipt(id) {
    const o = S.orders.find((x) => x.id === id);
    if (!o) return toast('Order not found');
    S.printOrder = o;
    const area = el('printArea');
    area.innerHTML = receiptHtml(o);
    // Ensure print area inherits current paper size before printing
    document.body.classList.toggle('paper-80', S.paper === '80');
    // Small delay so the printer dialog picks up the layout change
    setTimeout(() => window.print(), 50);
  },

  exportReport() {
    const kind = S.reportKind || 'today';
    const r = reportData(kind);
    const rows = S.feat.profit
      ? [['Order ID', 'Date', 'Customer', 'Phone', 'Payment', 'Delivery', 'Items', 'Total', 'Cost', 'Profit']]
      : [['Order ID', 'Date', 'Customer', 'Phone', 'Payment', 'Delivery', 'Items', 'Total']];
    for (const o of r.list) {
      const items = (o.items || []).map((it) => `${it.qty}x ${it.name}`).join('; ');
      const row = [
        o.id, o.createdAt || '', o.customerName || '', o.phone || '',
        o.payment || '', o.delivery ? 'Delivery' : 'Pickup', items,
        Number(o.total || 0).toFixed(2),
      ];
      if (S.feat.profit) {
        const pr = orderProfit(o);
        row.push(pr.cost.toFixed(2), pr.profit.toFixed(2));
      }
      rows.push(row);
    }
    const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ky-report-${kind}-${dayKey(new Date())}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('CSV downloaded');
  },

  /* ---------- stock management ---------- */

  setStockFilter(k) { S.stockFilter = k; paint(); },

  async setStock(id, val) {
    const p = productById(id);
    if (!p) return;
    const n = Math.trunc(Number(val));
    if (!Number.isFinite(n)) { toast('请输入数字'); return; }
    if (n < 0) { toast('库存不能小于 0'); return; }
    await saveStock(p, n);
  },

  async stockAdj(id, delta) {
    const p = productById(id);
    if (!p) return;
    const next = Math.max(0, (isTracked(p) ? p.stock : 0) + delta);
    await saveStock(p, next);
  },

  async startTracking(id) {
    const p = productById(id);
    if (!p) return;
    const ask = prompt(`开始追踪「${p.name}」的库存。\n现在有多少 ${unitOf(p)}？`, '0');
    if (ask == null) return;
    const n = Math.trunc(Number(ask));
    if (!Number.isFinite(n) || n < 0) { toast('请输入 0 或更大的数字'); return; }
    await saveStock(p, n);
  },

  async stopTracking(id) {
    const p = productById(id);
    if (!p) return;
    if (!confirm(`停止追踪「${p.name}」的库存？\n之后这个商品会变成「不限量」，不再扣库存。`)) return;
    await saveStock(p, -1);
  },

  editCost(id) {
    const p = productById(id);
    if (!p) return;
    const cur = costOf(p);
    const ask = prompt(`「${p.name}」的进货价（每 ${unitOf(p)}，RM）\n留空 = 清除成本`, cur == null ? '' : String(cur));
    if (ask == null) return;
    saveCost(p, ask);
  },

  markAvailable(id) {
    const p = productById(id);
    if (!p) return;
    toggleAvailable(p);
  },

  closeModal() { el('modal').innerHTML = ''; },

  leaveSeller() {
    if (!confirm('Exit seller mode on this device?')) return;
    setSeller(false);
    S.seller = false;
    S.tab = 'shop';
    paint();
  },
};

/* ============================ long-press orders tab ============================ */

document.addEventListener('pointerdown', (ev) => {
  const nav = ev.target.closest?.('.nav-item');
  if (!nav) return;
  const label = nav.querySelector('.nav-lb')?.textContent || '';
  if (label !== 'Orders') return;
  clearTimeout(longPress._t);
  longPress._t = setTimeout(() => askSellerPin(), 650);
});
['pointerup', 'pointercancel', 'pointermove', 'scroll'].forEach((e) =>
  document.addEventListener(e, () => clearTimeout(longPress._t), { passive: true }));
const longPress = { _t: null };

/* ============================ boot ============================ */

loadAll();

window.addEventListener('online', () => {
  if (S.error) loadAll();
});
window.addEventListener('offline', () => {
  if (!S.loading) toast('Offline — check your connection');
});

setInterval(() => {
  if (document.hidden) return;
  if (['shop', 'orders', 'admin'].includes(S.tab)) loadAll();
}, 45000);

})();
