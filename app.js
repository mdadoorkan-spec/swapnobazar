let products = [];
let cart = {};
const elements = {
  categories: document.querySelector('#category-list'),
  search: document.querySelector('#product-search'),
  products: document.querySelector('#product-grid'),
  empty: document.querySelector('#empty-results'),
  resultCount: document.querySelector('#result-count'),
  cartItems: document.querySelector('#cart-items'),
  cartEmpty: document.querySelector('#cart-empty'),
  cartSummary: document.querySelector('#cart-summary'),
  cartCount: document.querySelector('#cart-count-pill'),
  headerCount: document.querySelector('#header-count'),
  subtotal: document.querySelector('#subtotal'),
  total: document.querySelector('#total'),
  dock: document.querySelector('#mobile-cart-dock'),
  dockCount: document.querySelector('#dock-count'),
  dockTotal: document.querySelector('#dock-total'),
  toast: document.querySelector('#toast'),
  checkout: document.querySelector('#checkout-dialog'),
  checkoutForm: document.querySelector('#checkout-form'),
  checkoutFields: document.querySelector('#checkout-fields'),
  checkoutSuccess: document.querySelector('#checkout-success'),
  checkoutError: document.querySelector('#checkout-error'),
  location: document.querySelector('#delivery-location'),
  latitude: document.querySelector('#customer-latitude'),
  longitude: document.querySelector('#customer-longitude'),
  locationStatus: document.querySelector('#location-status'),
  locationMap: document.querySelector('#location-map'),
  locationMapLink: document.querySelector('#location-map-link'),
  locationButton: document.querySelector('#use-live-location'),
};

const money = (value) => `৳ ${Number(value).toLocaleString('bn-BD', { maximumFractionDigits: 2 })}`;
const number = (value) => Number(value).toLocaleString('bn-BD');
const whatsappRecipient = '8801973372077';
const installAppButton = document.querySelector('#install-app');
const installHelpDialog = document.querySelector('#install-help-dialog');
let activeCategory = 'সব পণ্য';
let toastTimer;
let shareIntent = 'whatsapp';
let submittedOrder = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, window.location.origin);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function safeLoadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem('swapno-bazar-cart') || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    const validEntries = Object.entries(saved).filter(([id, qty]) => products.some((product) => product.id === id && product.price !== null) && Number.isInteger(qty) && qty > 0 && qty <= 999);
    return Object.fromEntries(validEntries.slice(0, 40));
  } catch {
    return {};
  }
}

function saveCart() {
  try { localStorage.setItem('swapno-bazar-cart', JSON.stringify(cart)); } catch { /* Keep the cart usable if storage is unavailable. */ }
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => elements.toast.classList.remove('visible'), 2400);
}

function getCategories() {
  return ['সব পণ্য', ...new Set(products.map((product) => product.category).filter(Boolean))];
}

function renderCategories() {
  const categories = getCategories();
  if (!categories.includes(activeCategory)) activeCategory = 'সব পণ্য';
  elements.categories.innerHTML = categories.map((category) => `
    <button class="category-chip${activeCategory === category ? ' active' : ''}" type="button" data-category="${escapeHtml(category)}" aria-pressed="${activeCategory === category}">${escapeHtml(category)}</button>
  `).join('');
}

function renderProducts() {
  const term = elements.search.value.trim().toLocaleLowerCase('bn');
  const filtered = products.filter((product) => {
    const matchesCategory = activeCategory === 'সব পণ্য' || product.category === activeCategory;
    const matchesTerm = `${product.name} ${product.unit} ${product.category}`.toLocaleLowerCase('bn').includes(term);
    return matchesCategory && matchesTerm;
  });
  elements.products.innerHTML = filtered.map((product) => {
    const imageUrl = safeImageUrl(product.imageUrl);
    const imageSource = safeImageUrl(product.imageSource);
    const priceMarkup = product.price === null
      ? '<strong class="product-price price-pending">দাম জানতে</strong>'
      : `<strong class="product-price">${money(product.price)}</strong>`;
    const actionMarkup = product.price === null
      ? '<button class="add-button price-unavailable" type="button" disabled title="দোকান দাম নিশ্চিত করলে অর্ডার করা যাবে">দাম আপডেট হয়নি</button>'
      : `<button class="add-button" type="button" data-add="${escapeHtml(product.id)}" aria-label="${escapeHtml(product.name)} কার্টে যোগ করুন"><span aria-hidden="true">＋</span> কার্টে যোগ</button>`;
    return `
      <article class="product-card">
        <div class="product-art ${escapeHtml(product.tint || 'mint')}">
          <span class="product-emoji" aria-hidden="true">${escapeHtml(product.emoji || '🛒')}</span>
          ${imageUrl ? `<img class="product-photo" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" />` : ''}
          ${product.badge ? `<span class="art-label">${escapeHtml(product.badge)}</span>` : ''}
        </div>
        <div class="product-info">
          <h3>${escapeHtml(product.name)}</h3>
          <span class="product-unit">${escapeHtml(product.unit || 'একক নিশ্চিত করুন')}</span>
          ${product.imageCredit && imageSource ? `<small class="image-attribution">ছবি: <a href="${escapeHtml(imageSource)}" target="_blank" rel="noopener noreferrer">${escapeHtml(product.imageCredit)}</a></small>` : ''}
          <div class="product-bottom">
            ${priceMarkup}
            ${actionMarkup}
          </div>
        </div>
      </article>
    `;
  }).join('');
  elements.empty.hidden = filtered.length > 0;
  elements.products.hidden = filtered.length === 0;
  elements.resultCount.textContent = `${number(filtered.length)}টি পণ্য`;
}

function renderCart() {
  const entries = products.filter((product) => product.price !== null && cart[product.id]);
  const itemCount = entries.reduce((sum, product) => sum + cart[product.id], 0);
  const total = entries.reduce((sum, product) => sum + product.price * cart[product.id], 0);
  elements.cartItems.innerHTML = entries.map((product) => `
    <div class="cart-line">
      <span class="cart-line-art" aria-hidden="true">${escapeHtml(product.emoji || '🛒')}</span>
      <span class="cart-line-copy"><b>${escapeHtml(product.name)}</b><small>${money(product.price)} / ${escapeHtml(product.unit)}</small></span>
      <span class="cart-line-end">
        <b class="cart-line-price">${money(product.price * cart[product.id])}</b>
        <span class="quantity-control" aria-label="${escapeHtml(product.name)} পরিমাণ">
          <button type="button" data-change="${escapeHtml(product.id)}" data-delta="-1" aria-label="একটি কমান">−</button>
          <input type="number" min="1" max="999" step="1" inputmode="numeric" value="${cart[product.id]}" data-quantity="${escapeHtml(product.id)}" aria-label="${escapeHtml(product.name)}-এর কাস্টম পরিমাণ" />
          <button type="button" data-change="${escapeHtml(product.id)}" data-delta="1" aria-label="একটি বাড়ান">＋</button>
        </span>
      </span>
    </div>
  `).join('');
  elements.cartEmpty.hidden = entries.length > 0;
  elements.cartSummary.hidden = entries.length === 0;
  elements.cartCount.textContent = number(itemCount);
  elements.headerCount.textContent = number(itemCount);
  elements.subtotal.textContent = money(total);
  elements.total.textContent = money(total);
  elements.dock.hidden = itemCount === 0;
  elements.dockCount.textContent = `${number(itemCount)}টি পণ্য`;
  elements.dockTotal.textContent = money(total);
  saveCart();
}

function changeQuantity(id, delta) {
  const next = (cart[id] || 0) + delta;
  if (next <= 0) delete cart[id];
  else cart[id] = Math.min(next, 999);
  renderCart();
}

function setQuantity(id, value) {
  if (!Number.isInteger(value) || value < 1 || value > 999) {
    showToast('পরিমাণ ১ থেকে ৯৯৯-এর মধ্যে লিখুন');
    renderCart();
    return;
  }
  cart[id] = value;
  renderCart();
}

function currentCartItems() {
  return products.filter((product) => product.price !== null && cart[product.id]).map((product) => ({ id: product.id, quantity: cart[product.id] }));
}

function buildOrderMessage(order) {
  const lines = order.items.map((item) => `• ${item.name} (${item.unit}) — ${number(item.quantity)} × ${money(item.price)} = ${money(item.price * item.quantity)}`);
  return [
    `স্বপ্নের বাজারে অর্ডার · ${order.orderCode}`,
    '',
    ...lines,
    '',
    `আনুমানিক পণ্যমূল্য: ${money(order.subtotal)}`,
    `নাম: ${order.customerName}`,
    `মোবাইল: ${order.customerPhone}`,
    `ডেলিভারির লোকেশন: ${order.address}`,
    order.note ? `নোট: ${order.note}` : '',
    'দাম ও ডেলিভারির তথ্য নিশ্চিত করে জানাবেন।',
  ].filter(Boolean).join('\n');
}

function resetLocationPreview() {
  elements.latitude.value = '';
  elements.longitude.value = '';
  elements.locationStatus.textContent = 'লাইভ লোকেশন নিতে বোতাম চাপুন; ব্রাউজার অনুমতি চাইবে।';
  elements.locationMap.hidden = true;
  elements.locationMap.removeAttribute('src');
  elements.locationMapLink.hidden = true;
  elements.locationMapLink.removeAttribute('href');
}

function locationPermalink(latitude, longitude) {
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`;
}

function requestLiveLocation() {
  if (!('geolocation' in navigator)) {
    elements.locationStatus.textContent = 'এই ব্রাউজারে লাইভ লোকেশন পাওয়া যাচ্ছে না। ঠিকানা লিখে দিন।';
    return;
  }
  if (!window.isSecureContext) {
    elements.locationStatus.textContent = 'লাইভ লোকেশনের জন্য নিরাপদ HTTPS সংযোগ দরকার। ঠিকানা লিখে দিন।';
    return;
  }
  elements.locationButton.disabled = true;
  elements.locationStatus.textContent = 'ব্রাউজারের লোকেশন অনুমতির অপেক্ষায়…';
  navigator.geolocation.getCurrentPosition((position) => {
    const latitude = position.coords.latitude.toFixed(6);
    const longitude = position.coords.longitude.toFixed(6);
    const mapUrl = locationPermalink(latitude, longitude);
    const margin = 0.008;
    const bbox = `${Number(longitude) - margin},${Number(latitude) - margin},${Number(longitude) + margin},${Number(latitude) + margin}`;
    const mapEmbed = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${latitude},${longitude}`;
    elements.latitude.value = latitude;
    elements.longitude.value = longitude;
    elements.location.value = `আমার বর্তমান অবস্থান (${latitude}, ${longitude})`;
    elements.locationMap.src = mapEmbed;
    elements.locationMap.hidden = false;
    elements.locationMapLink.href = mapUrl;
    elements.locationMapLink.hidden = false;
    elements.locationStatus.textContent = 'লোকেশন নেওয়া হয়েছে। প্রয়োজনে ঠিকানাটি আরও বিস্তারিত লিখুন।';
    elements.locationButton.disabled = false;
  }, (error) => {
    const messages = {
      1: 'লোকেশন অনুমতি দেওয়া হয়নি। ঠিকানা লিখে দিন অথবা ব্রাউজার সেটিংসে অনুমতি দিন।',
      2: 'এখন লোকেশন পাওয়া যাচ্ছে না। ঠিকানা লিখে দিন বা আবার চেষ্টা করুন।',
      3: 'লোকেশন পেতে সময় বেশি লাগছে। আবার চেষ্টা করুন।',
    };
    elements.locationStatus.textContent = messages[error.code] || 'লোকেশন পাওয়া যায়নি। ঠিকানা লিখে দিন।';
    elements.locationButton.disabled = false;
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
}

function openCheckout(intent) {
  if (!Object.keys(cart).length) return;
  shareIntent = intent;
  submittedOrder = null;
  elements.checkoutForm.reset();
  resetLocationPreview();
  elements.checkoutFields.hidden = false;
  elements.checkoutSuccess.hidden = true;
  elements.checkoutError.textContent = '';
  elements.checkout.showModal();
  document.querySelector('#customer-name').focus();
}

async function submitWebsiteOrder(event) {
  event.preventDefault();
  const submitButton = document.querySelector('#submit-order');
  const formData = new FormData(elements.checkoutForm);
  const locationText = String(formData.get('address') || '').trim();
  const latitude = String(formData.get('latitude') || '').trim();
  const longitude = String(formData.get('longitude') || '').trim();
  const mapUrl = latitude && longitude ? locationPermalink(latitude, longitude) : '';
  const address = [locationText, mapUrl ? `Map: ${mapUrl}` : ''].filter(Boolean).join('\n');
  const body = {
    customerName: String(formData.get('customerName') || '').trim(),
    customerPhone: String(formData.get('customerPhone') || '').trim(),
    address,
    note: String(formData.get('note') || '').trim(),
    items: currentCartItems(),
  };
  submitButton.disabled = true;
  submitButton.textContent = 'অর্ডার জমা হচ্ছে…';
  elements.checkoutError.textContent = '';
  try {
    const response = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'অর্ডার জমা করা যায়নি। আবার চেষ্টা করুন।');
    const quantities = new Map(body.items.map((item) => [item.id, item.quantity]));
    const savedItems = products.filter((product) => quantities.has(product.id)).map((product) => ({ ...product, quantity: quantities.get(product.id) }));
    submittedOrder = {
      ...body,
      items: savedItems,
      orderCode: result.orderCode,
      subtotal: Number(result.subtotal),
    };
    cart = {};
    renderCart();
    document.querySelector('#submitted-order-code').textContent = result.orderCode;
    elements.checkoutFields.hidden = true;
    elements.checkoutSuccess.hidden = false;
    document.querySelector('#share-success-whatsapp').focus();
  } catch (error) {
    elements.checkoutError.textContent = error.message || 'অর্ডার জমা করা যায়নি। আবার চেষ্টা করুন।';
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = 'অর্ডার জমা দিন';
  }
}

function sendWhatsApp(order) {
  if (!order) return;
  const url = `https://wa.me/${whatsappRecipient}?text=${encodeURIComponent(buildOrderMessage(order))}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

async function sendOtherShare(order) {
  if (!order) return;
  const message = buildOrderMessage(order);
  if (navigator.share) {
    try {
      await navigator.share({ title: 'স্বপ্নের বাজারে আমার অর্ডার', text: message });
    } catch (error) {
      if (error.name !== 'AbortError') showToast('শেয়ার করা যায়নি—WhatsApp বেছে দেখুন');
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(message);
    showToast('অর্ডারের বার্তা কপি হয়েছে—চ্যাটে পেস্ট করুন');
  } catch {
    showToast('WhatsApp বোতাম ব্যবহার করে অর্ডার পাঠান');
  }
}

async function initializeStorefront() {
  try {
    const response = await fetch('/api/products', { cache: 'no-store' });
    if (!response.ok) throw new Error('catalog_unavailable');
    const result = await response.json();
    products = Array.isArray(result.products) ? result.products : [];
    cart = safeLoadCart();
    renderCategories();
    renderProducts();
    renderCart();
  } catch {
    elements.products.hidden = true;
    elements.empty.hidden = false;
    elements.empty.innerHTML = '<span>!</span><b>পণ্য তালিকা লোড করা যায়নি</b><small>কিছুক্ষণ পর আবার চেষ্টা করুন।</small>';
  }
}

function isAppInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

let deferredInstallPrompt = null;
if (isAppInstalled()) installAppButton.hidden = true;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
});

installAppButton.addEventListener('click', async () => {
  if (!deferredInstallPrompt) {
    installHelpDialog.showModal();
    return;
  }
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  installAppButton.disabled = true;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') installAppButton.hidden = true;
  } catch {
    installHelpDialog.showModal();
  } finally {
    installAppButton.disabled = false;
  }
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installAppButton.hidden = true;
});

document.querySelector('#install-help-close').addEventListener('click', () => installHelpDialog.close());
document.querySelector('#install-help-done').addEventListener('click', () => installHelpDialog.close());

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js', { scope: '/' }).catch(() => {});
  }, { once: true });
}

initializeStorefront();

elements.categories.addEventListener('click', (event) => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  activeCategory = button.dataset.category;
  renderCategories();
  renderProducts();
});
elements.search.addEventListener('input', renderProducts);
elements.products.addEventListener('click', (event) => {
  const button = event.target.closest('[data-add]');
  if (!button) return;
  const product = products.find((item) => item.id === button.dataset.add);
  if (!product || product.price === null) return;
  if (!cart[product.id] && Object.keys(cart).length >= 40) {
    showToast('একটি অর্ডারে সর্বোচ্চ ৪০ ধরনের পণ্য নেওয়া যাবে');
    return;
  }
  changeQuantity(product.id, 1);
  showToast(`${product.name} কার্টে যোগ হয়েছে`);
});
elements.products.addEventListener('error', (event) => {
  const image = event.target.closest('.product-photo');
  if (image) image.hidden = true;
}, true);
elements.cartItems.addEventListener('click', (event) => {
  const button = event.target.closest('[data-change]');
  if (button) changeQuantity(button.dataset.change, Number(button.dataset.delta));
});
elements.cartItems.addEventListener('change', (event) => {
  const input = event.target.closest('[data-quantity]');
  if (!input) return;
  setQuantity(input.dataset.quantity, Number(input.value));
});
document.querySelector('#clear-cart').addEventListener('click', () => {
  cart = {};
  renderCart();
  showToast('কার্ট খালি করা হয়েছে');
});
document.querySelector('#whatsapp-order').addEventListener('click', () => openCheckout('whatsapp'));
document.querySelector('#share-order').addEventListener('click', () => openCheckout('share'));
elements.checkoutForm.addEventListener('submit', submitWebsiteOrder);
elements.locationButton.addEventListener('click', requestLiveLocation);
document.querySelector('#checkout-close').addEventListener('click', () => elements.checkout.close());
document.querySelector('#share-success-whatsapp').addEventListener('click', () => sendWhatsApp(submittedOrder));
document.querySelector('#share-success-more').addEventListener('click', () => sendOtherShare(submittedOrder));
document.querySelector('#jump-to-cart').addEventListener('click', () => document.querySelector('#cart').scrollIntoView({ behavior: 'smooth', block: 'start' }));
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    elements.search.focus();
  }
});
