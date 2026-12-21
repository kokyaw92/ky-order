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

export function money(v) {
  return 'RM ' + Number(v || 0).toFixed(2);
}

export function ago(iso) {
  const t = new Date(iso).getTime();
  if (!t) return '';
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' hr ago';
  return Math.floor(s / 86400) + ' day ago';
}

export const STATUS = [
  { key: 'NEW', label: 'NEW', color: '#E65100', idx: 0 },
  { key: 'PACKED', label: 'PACKED', color: '#1565C0', idx: 1 },
  { key: 'DELIVERED', label: 'DELIVERED', color: '#2E7D32', idx: 2 },
  { key: 'CANCELLED', label: 'CANCELLED', color: '#757575', idx: 3 },
];

export function statusOf(idx) {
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

export async function getShop() {
  const j = await req(`${BASE}/shops/${SHOP_ID}?key=${API_KEY}`);
  return fromFields(j.fields);
}

export async function updateShopField(field, value) {
  const body = { fields: { [field]: toVal(value) } };
  await req(`${BASE}/shops/${SHOP_ID}?key=${API_KEY}&updateMask.fieldPaths=${field}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function listProducts() {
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

export async function updateProductStock(id, stock) {
  await req(`${BASE}/shops/${SHOP_ID}/products/${id}?key=${API_KEY}&updateMask.fieldPaths=stock`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { stock: toVal(Math.max(-1, Math.trunc(stock))) } }),
  });
}

export async function updateProductCost(id, cost) {
  const v = cost < 0 ? -1 : Number(cost);
  await req(`${BASE}/shops/${SHOP_ID}/products/${id}?key=${API_KEY}&updateMask.fieldPaths=cost`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { cost: { doubleValue: v } } }),
  });
}

export async function updateProductAvailable(id, available) {
  await req(`${BASE}/shops/${SHOP_ID}/products/${id}?key=${API_KEY}&updateMask.fieldPaths=available`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { available: toVal(!!available) } }),
  });
}

export async function listOrders() {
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

export async function createOrder(order) {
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

export async function setOrderStatus(id, idx) {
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

export async function deleteOrder(id) {
  await req(`${BASE}/shops/${SHOP_ID}/orders/${id}?key=${API_KEY}`, {
    method: 'DELETE',
  });
}

/* ---------------- whatsapp text ---------------- */

export function whatsappText(shop, order) {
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

export function openWhatsApp(shop, order) {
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

export const storagePersistent = () => !!ls;

export function deviceId() {
  let v = getItem(DEVICE_KEY);
  if (!v) {
    v = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    setItem(DEVICE_KEY, v);
  }
  return v;
}

export function loadCart() {
  try {
    return JSON.parse(getItem(CART_KEY) || '{}');
  } catch {
    return {};
  }
}

export function saveCart(cart) {
  setItem(CART_KEY, JSON.stringify(cart));
}

export function getStoredPin() {
  return getItem(PIN_KEY) || '';
}

export function storePin(pin) {
  setItem(PIN_KEY, pin);
}

export function isSeller() {
  return getItem(SELLER_KEY) === '1';
}

export function setSeller(v) {
  if (v) setItem(SELLER_KEY, '1');
  else removeItem(SELLER_KEY);
}

export function savedCustomer() {
  try {
    return JSON.parse(getItem(CUST_KEY) || '{}');
  } catch {
    return {};
  }
}

export function saveCustomer(c) {
  setItem(CUST_KEY, JSON.stringify(c));
}
