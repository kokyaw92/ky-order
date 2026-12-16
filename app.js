import {
  money, ago, statusOf, STATUS,
  getShop, listProducts, listOrders, createOrder, setOrderStatus, deleteOrder,
  openWhatsApp, deviceId, loadCart, saveCart,
  getStoredPin, storePin, isSeller, setSeller, savedCustomer, saveCustomer,
  storagePersistent,
} from './api.js';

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
  checkout: {
    delivery: true,
    payment: 'Cash on delivery',
    name: '', phone: '', address: '', note: '',
  },
  lastOrder: null,
  toast: '',
};

const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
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
  const ids = new Set(S.products.map((p) => p.id));
  let changed = false;
  for (const k of Object.keys(S.cart)) {
    if (!ids.has(k)) {
      delete S.cart[k];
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

/* ============================ cart actions ============================ */

function addToCart(p, qty = 1) {
  S.cart[p.id] = (S.cart[p.id] || 0) + qty;
  saveCart(S.cart);
  paint();
}

function setQty(id, qty) {
  if (qty <= 0) delete S.cart[id];
  else S.cart[id] = qty;
  saveCart(S.cart);
  paint();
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
  return `<div class="card">
    <div class="p-top">
      ${img}
      ${p.available === false ? '<div class="soldout">SOLD OUT</div>' : ''}
      ${qty > 0 ? `<div class="badge-cart">${qty} in cart</div>` : ''}
    </div>
    <div class="p-body">
      <div class="p-name">${esc(p.name)}</div>
      <div class="p-unit">/ ${esc(p.unit || 'pcs')}</div>
      <div class="p-row">
        <span class="p-price">${money(p.price)}</span>
        <button class="add" ${p.available === false ? 'disabled' : ''}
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
      ${lines.map((l) => `<div class="row-card">
        <div class="thumb">${l.p.photo ? `<img src="${l.p.photo}" alt="">` : `<span>${esc(l.p.emoji || '📦')}</span>`}</div>
        <div class="grow">
          <div class="row-name">${esc(l.p.name)}</div>
          <div class="row-sub">${money(l.p.price)} each</div>
          <div class="row-total">${money(l.p.price * l.qty)}</div>
        </div>
        <div class="stepper">
          <button onclick="App.qty('${l.p.id}',${l.qty + 1})">+</button>
          <span>${l.qty}</span>
          <button onclick="App.qty('${l.p.id}',${l.qty - 1})">−</button>
        </div>
      </div>`).join('')}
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

function reportData(kind) {
  const list = reportOrders(kind);
  const total = list.reduce((a, o) => a + Number(o.total || 0), 0);
  const count = list.length;
  const avg = count ? total / count : 0;
  const byDay = {};
  const byItem = {};
  const byPay = {};
  for (const o of list) {
    const d = dayKey(o.createdAt);
    byDay[d] = byDay[d] || { total: 0, count: 0 };
    byDay[d].total += Number(o.total || 0);
    byDay[d].count++;
    const pay = o.payment || 'Unknown';
    byPay[pay] = (byPay[pay] || 0) + Number(o.total || 0);
    for (const it of (o.items || [])) {
      const k = it.name || 'Item';
      byItem[k] = byItem[k] || { qty: 0, total: 0 };
      byItem[k].qty += Number(it.qty || 0);
      byItem[k].total += Number(it.subtotal ?? (it.price * it.qty) ?? 0);
    }
  }
  const days = Object.entries(byDay).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const items = Object.entries(byItem).sort((a, b) => b[1].total - a[1].total);
  const pays = Object.entries(byPay).sort((a, b) => b[1] - a[1]);
  return { list, total, count, avg, days, items, pays };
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
    </div>`).join('') : '<div class="empty-s">No items yet</div>';

  return `<div class="page-head"><h1>Report</h1>
      <button class="refresh" onclick="App.reload()">⟳</button></div>
    <div class="list">
      <div class="seg">
        ${['today', 'week', 'month', 'all'].map((k) => `
          <button class="${kind === k ? 'on' : ''}" onclick="App.setReport('${k}')">${labels[k]}</button>`).join('')}
      </div>
      <div class="money-grid">
        <div class="money-tile"><div class="k">SALES</div><div class="v">${money(r.total)}</div></div>
        <div class="money-tile"><div class="k">ORDERS</div><div class="v">${r.count}</div></div>
        <div class="money-tile"><div class="k">AVG ORDER</div><div class="v">${money(r.avg)}</div></div>
        <div class="money-tile"><div class="k">ITEMS SOLD</div><div class="v">${r.items.reduce((a, [, x]) => a + x.qty, 0)}</div></div>
      </div>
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
  const lines = (o.items || []).map((it) => `
    <div class="r-row">
      <span class="r-n">${esc(it.name)}</span>
      <span class="r-q">${it.qty}</span>
      <span class="r-a">${Number(it.price).toFixed(2)}</span>
      <span class="r-a">${Number(it.subtotal ?? it.price * it.qty).toFixed(2)}</span>
    </div>`).join('');
  const dt = new Date(o.createdAt);
  const ds = isNaN(dt) ? '' : `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  const fee = Math.max(0, Number(o.total || 0) - (o.items || []).reduce((a, it) => a + Number(it.subtotal ?? it.price * it.qty ?? 0), 0));
  return `<div class="receipt">
    <h2>${esc(shop.name || 'KY Enterprise')}</h2>
    <div class="r-sub">${esc(shop.whatsapp || '')}</div>
    <div class="r-hr"></div>
    <div class="r-row"><span>Order</span><span>${esc(o.id)}</span></div>
    <div class="r-row"><span>Date</span><span>${ds}</span></div>
    <div class="r-row"><span>Name</span><span>${esc(o.customerName)}</span></div>
    <div class="r-row"><span>Phone</span><span>${esc(o.phone)}</span></div>
    <div class="r-row"><span>Method</span><span>${o.delivery ? 'Delivery' : 'Self pickup'}</span></div>
    <div class="r-hr"></div>
    <div class="r-row"><span class="r-n">Item</span><span class="r-q">Qty</span>
      <span class="r-a">Price</span><span class="r-a">Total</span></div>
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
  return `<div class="page-head"><h1>Admin</h1></div>
    <div class="list">
      <div class="card-box">
        <div class="box-title">Shop</div>
        <div class="kv"><span>Name</span><b>${esc(S.shop.name)}</b></div>
        <div class="kv"><span>WhatsApp</span><b>${esc(S.shop.whatsapp || '—')}</b></div>
        <div class="kv"><span>Products</span><b>${S.products.length}</b></div>
        <div class="kv"><span>Orders</span><b>${S.orders.length} (${newCount} new)</b></div>
      </div>
      <div class="card-box">
        <div class="box-title">Sales</div>
        <button class="btn-primary" style="margin-bottom:8px" onclick="App.go('report')">📊 View sales report</button>
        <div class="hint-sm">See how much you sold today, this week, this month or all time.
          Also see which products sell best and download the data as a spreadsheet (CSV).</div>
      </div>
      <div class="card-box">
        <div class="box-title">Tip</div>
        <div class="hint-sm">To edit products, photos, prices or the shop name,
          use the Android app on your phone. Everything you change there shows up
          here automatically.</div>
      </div>
      <div class="card-box">
        <div class="box-title">Seller mode</div>
        <button class="btn-ghost" onclick="App.leaveSeller()">Exit seller mode on this device</button>
      </div>
    </div>
    <div style="height:24px"></div>`;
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
      <button class="nav-item ${S.tab === key || (S.tab === 'order' && key === 'orders') || (S.tab === 'checkout' && key === 'cart') || (S.tab === 'success' && key === 'cart') ? 'on' : ''}"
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

  printReceipt(id) {
    const o = S.orders.find((x) => x.id === id);
    if (!o) return toast('Order not found');
    S.printOrder = o;
    const area = el('printArea');
    area.innerHTML = receiptHtml(o);
    window.print();
  },

  exportReport() {
    const kind = S.reportKind || 'today';
    const r = reportData(kind);
    const rows = [['Order ID', 'Date', 'Customer', 'Phone', 'Payment', 'Delivery', 'Items', 'Total']];
    for (const o of r.list) {
      const items = (o.items || []).map((it) => `${it.qty}x ${it.name}`).join('; ');
      rows.push([
        o.id, o.createdAt || '', o.customerName || '', o.phone || '',
        o.payment || '', o.delivery ? 'Delivery' : 'Pickup', items,
        Number(o.total || 0).toFixed(2),
      ]);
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
