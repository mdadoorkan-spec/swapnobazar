const statusLabels = {
  new: 'নতুন',
  confirmed: 'নিশ্চিত',
  packing: 'প্রস্তুত হচ্ছে',
  ready: 'প্রস্তুত',
  completed: 'সম্পন্ন',
  cancelled: 'বাতিল',
};
const statusOrder = ['new', 'confirmed', 'packing', 'ready', 'completed', 'cancelled'];
const ui = {
  login: document.querySelector('#login-panel'),
  dashboard: document.querySelector('#dashboard'),
  loginMessage: document.querySelector('#login-message'),
  loginButton: document.querySelector('#login-button'),
  signedIn: document.querySelector('#signed-in-user'),
  logout: document.querySelector('#logout-button'),
  filters: document.querySelector('#status-filters'),
  search: document.querySelector('#order-search'),
  rows: document.querySelector('#order-rows'),
  empty: document.querySelector('#orders-empty'),
  error: document.querySelector('#orders-error'),
  manualDialog: document.querySelector('#manual-order-dialog'),
  manualForm: document.querySelector('#manual-order-form'),
  manualError: document.querySelector('#manual-order-error'),
  detailDialog: document.querySelector('#order-detail-dialog'),
  toast: document.querySelector('#admin-toast'),
  catalogSummary: document.querySelector('#catalog-summary'),
  catalogMessage: document.querySelector('#catalog-message'),
  catalogListSummary: document.querySelector('#catalog-list-summary'),
  catalogSearch: document.querySelector('#catalog-search'),
  catalogProducts: document.querySelector('#catalog-product-list'),
  productFile: document.querySelector('#product-file'),
  preview: document.querySelector('#import-preview'),
  previewCount: document.querySelector('#import-preview-count'),
  previewRows: document.querySelector('#product-import-preview'),
  confirmImport: document.querySelector('#confirm-import'),
  productForm: document.querySelector('#manual-product-form'),
  newProductImage: document.querySelector('#new-product-image'),
  newProductImagePreview: document.querySelector('#new-product-image-preview'),
  newProductPreviewImage: document.querySelector('#new-product-preview-image'),
  newProductPreviewName: document.querySelector('#new-product-preview-name'),
  newProductMessage: document.querySelector('#new-product-message'),
  publishProduct: document.querySelector('#publish-product'),
  editDialog: document.querySelector('#product-edit-dialog'),
  editForm: document.querySelector('#product-edit-form'),
  editProductId: document.querySelector('#edit-product-id'),
  editProductName: document.querySelector('#edit-product-name'),
  editProductCategory: document.querySelector('#edit-product-category'),
  editProductUnit: document.querySelector('#edit-product-unit'),
  editProductPrice: document.querySelector('#edit-product-price'),
  editProductImage: document.querySelector('#edit-product-image'),
  editProductImagePreview: document.querySelector('#edit-product-image-preview'),
  editProductPreviewImage: document.querySelector('#edit-product-preview-image'),
  editProductPreviewName: document.querySelector('#edit-product-preview-name'),
  editProductMessage: document.querySelector('#edit-product-message'),
  saveProductEdit: document.querySelector('#save-product-edit'),
};
let activeStatus = 'all';
let searchTimer;
let toastTimer;
let ordersCache = [];
let catalogCache = [];
let importRows = [];
let productPhotoPreviewUrl = '';
let editPhotoPreviewUrl = '';
const productPhotoMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxProductPhotoSize = 5 * 1024 * 1024;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function money(value) {
  return `৳ ${Number(value || 0).toLocaleString('bn-BD', { maximumFractionDigits: 2 })}`;
}

function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('bn-BD', { dateStyle: 'medium', timeStyle: 'short' });
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...options,
    headers: { ...(options.headers || {}) },
  });
  let data = {};
  try { data = await response.json(); } catch { /* Keep the HTTP status as the fallback error. */ }
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function showToast(message) {
  ui.toast.textContent = message;
  ui.toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ui.toast.classList.remove('visible'), 2400);
}

function showLogin(message = '') {
  ui.login.hidden = false;
  ui.dashboard.hidden = true;
  ui.signedIn.hidden = true;
  ui.logout.hidden = true;
  ui.loginMessage.textContent = message;
}

function showDashboard(user) {
  ui.login.hidden = true;
  ui.dashboard.hidden = false;
  ui.signedIn.hidden = false;
  ui.logout.hidden = false;
  ui.signedIn.textContent = user.name || user.email;
}

function safeOrderItems(order) {
  return Array.isArray(order.items) ? order.items : [];
}

function renderOrders(orders) {
  ordersCache = orders;
  ui.rows.innerHTML = orders.map((order) => {
    const items = safeOrderItems(order);
    const summary = order.source === 'social'
      ? (order.note || 'ম্যানুয়ালি যোগ করা অর্ডার')
      : items.map((item) => `${item.name} × ${item.quantity}`).join(' · ');
    const source = order.source === 'social' ? 'সোশ্যাল মিডিয়া' : 'ওয়েবসাইট';
    const options = statusOrder.map((status) => `<option value="${status}"${order.status === status ? ' selected' : ''}>${statusLabels[status]}</option>`).join('');
    return `<tr>
      <td><button class="order-code-link" type="button" data-details="${escapeHtml(order.id)}">${escapeHtml(order.orderCode)}</button></td>
      <td><span class="customer-name">${escapeHtml(order.customerName)}</span><small class="customer-phone">${escapeHtml(order.customerPhone)}</small></td>
      <td><span class="source-badge ${order.source === 'social' ? 'social' : ''}">${source}</span></td>
      <td class="order-summary-cell">${escapeHtml(summary)}</td>
      <td class="amount-cell">${money(order.subtotal)}</td>
      <td class="date-cell">${dateLabel(order.createdAt)}</td>
      <td><select class="status-select status-${escapeHtml(order.status)}" data-order-status="${escapeHtml(order.id)}" aria-label="${escapeHtml(order.orderCode)} অর্ডারের অবস্থা">${options}</select></td>
    </tr>`;
  }).join('');
  ui.empty.hidden = orders.length > 0;
}

function renderCounts(counts = {}) {
  const total = Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0);
  document.querySelector('[data-count="all"]').textContent = total.toLocaleString('bn-BD');
  for (const status of statusOrder) {
    const element = document.querySelector(`[data-count="${status}"]`);
    element.textContent = Number(counts[status] || 0).toLocaleString('bn-BD');
  }
}

async function loadOrders() {
  ui.error.textContent = '';
  ui.rows.innerHTML = '<tr><td colspan="7" class="loading-cell">অর্ডার লোড হচ্ছে…</td></tr>';
  const params = new URLSearchParams({ status: activeStatus, q: ui.search.value.trim() });
  try {
    const data = await api(`/api/admin/orders?${params}`);
    renderCounts(data.counts);
    renderOrders(data.orders);
  } catch (error) {
    ui.rows.innerHTML = '';
    ui.empty.hidden = true;
    ui.error.textContent = error.message || 'অর্ডার লোড করা যায়নি। আবার চেষ্টা করুন।';
  }
}

function renderCatalogSummary() {
  const pending = catalogCache.filter((product) => product.price === null).length;
  const priced = catalogCache.length - pending;
  ui.catalogSummary.textContent = `${catalogCache.length.toLocaleString('bn-BD')}টি পণ্য · ${priced.toLocaleString('bn-BD')}টির দাম আছে · ${pending.toLocaleString('bn-BD')}টির দাম বাকি`;
  const categories = [...new Set(catalogCache.map((product) => product.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'bn'));
  document.querySelector('#catalog-categories').innerHTML = categories.map((category) => `<option value="${escapeHtml(category)}"></option>`).join('');
  renderCatalogProducts();
}

function catalogImageSource(value) {
  const candidate = String(value || '').trim();
  if (/^\/manus-storage\/[A-Za-z0-9._-]+$/.test(candidate) && !candidate.includes('..')) return candidate;
  return safeHttpsUrl(candidate);
}

function renderCatalogProducts() {
  const query = ui.catalogSearch.value.trim().toLocaleLowerCase();
  const filtered = catalogCache.filter((product) => [product.name, product.category, product.unit].some((value) => String(value || '').toLocaleLowerCase().includes(query)));
  ui.catalogListSummary.textContent = query
    ? `${filtered.length.toLocaleString('bn-BD')}টি পণ্য পাওয়া গেছে · মোট ${catalogCache.length.toLocaleString('bn-BD')}টি`
    : `${catalogCache.length.toLocaleString('bn-BD')}টি পণ্য · নাম, শ্রেণি বা একক দিয়ে খুঁজুন`;
  if (!filtered.length) {
    ui.catalogProducts.innerHTML = `<p class="catalog-products-empty">${catalogCache.length ? 'এই অনুসন্ধানে কোনো পণ্য পাওয়া যায়নি।' : 'ক্যাটালগে এখনো কোনো পণ্য নেই।'}</p>`;
    return;
  }
  ui.catalogProducts.innerHTML = filtered.map((product) => {
    const imageUrl = catalogImageSource(product.imageUrl);
    const image = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" />`
      : `<span aria-hidden="true">${escapeHtml(product.emoji || '🛒')}</span>`;
    const price = product.price === null ? 'দাম জানতে' : money(product.price);
    return `<article class="catalog-product-card">
      <div class="catalog-product-photo">${image}</div>
      <div class="catalog-product-copy"><b>${escapeHtml(product.name)}</b><small>${escapeHtml(product.category)} · ${escapeHtml(product.unit)}</small><small>${escapeHtml(price)}</small></div>
      <div class="catalog-product-actions"><button class="catalog-action" type="button" data-catalog-edit="${escapeHtml(product.id)}" aria-label="${escapeHtml(product.name)} সম্পাদনা">সম্পাদনা</button><button class="catalog-delete" type="button" data-catalog-delete="${escapeHtml(product.id)}" aria-label="${escapeHtml(product.name)} মুছুন">মুছুন</button></div>
    </article>`;
  }).join('');
}

async function loadCatalog() {
  ui.catalogSummary.textContent = 'ক্যাটালগ লোড হচ্ছে…';
  try {
    const data = await api('/api/admin/products');
    catalogCache = Array.isArray(data.products) ? data.products : [];
    renderCatalogSummary();
  } catch (error) {
    ui.catalogSummary.textContent = 'ক্যাটালগ লোড হয়নি';
    setCatalogMessage(error.message || 'ক্যাটালগ লোড করা যায়নি।', true);
  }
}

function clearEditPhotoPreview() {
  if (editPhotoPreviewUrl) URL.revokeObjectURL(editPhotoPreviewUrl);
  editPhotoPreviewUrl = '';
  ui.editProductImagePreview.hidden = true;
  ui.editProductPreviewImage.removeAttribute('src');
  ui.editProductPreviewImage.alt = '';
  ui.editProductPreviewName.textContent = '';
}

function setEditProductMessage(message, isError = false) {
  ui.editProductMessage.textContent = message;
  ui.editProductMessage.classList.toggle('error', isError);
}

function showEditPhotoPreview(file = null, currentUrl = '') {
  clearEditPhotoPreview();
  if (file) {
    if (!productPhotoMimeTypes.has(file.type)) {
      ui.editProductImage.value = '';
      setEditProductMessage('শুধু JPG, PNG বা WebP ছবি দিন।', true);
      return;
    }
    if (file.size < 1 || file.size > maxProductPhotoSize) {
      ui.editProductImage.value = '';
      setEditProductMessage('ছবিটি খালি হতে পারবে না এবং ৫ MB-এর মধ্যে হতে হবে।', true);
      return;
    }
    editPhotoPreviewUrl = URL.createObjectURL(file);
    ui.editProductPreviewImage.src = editPhotoPreviewUrl;
    ui.editProductPreviewImage.alt = 'নতুন পণ্যের ছবির পূর্বরূপ';
    ui.editProductPreviewName.textContent = `${file.name} · ${Math.max(1, Math.round(file.size / 1024)).toLocaleString('bn-BD')} KB`;
    ui.editProductImagePreview.hidden = false;
    return;
  }
  const imageUrl = catalogImageSource(currentUrl);
  if (!imageUrl) return;
  ui.editProductPreviewImage.src = imageUrl;
  ui.editProductPreviewImage.alt = 'বর্তমান পণ্যের ছবি';
  ui.editProductPreviewName.textContent = 'বর্তমান ছবি · বদলাতে নতুন ছবি বেছে নিন';
  ui.editProductImagePreview.hidden = false;
}

function openProductEditor(id) {
  const product = catalogCache.find((item) => item.id === id);
  if (!product) return;
  ui.editForm.reset();
  ui.editProductId.value = product.id;
  ui.editProductName.value = product.name;
  ui.editProductCategory.value = product.category;
  ui.editProductUnit.value = product.unit;
  ui.editProductPrice.value = product.price === null ? '' : String(product.price);
  setEditProductMessage('');
  showEditPhotoPreview(null, product.imageUrl);
  ui.editDialog.showModal();
  ui.editProductName.focus();
}

async function deleteCatalogProduct(id, button) {
  const product = catalogCache.find((item) => item.id === id);
  if (!product) return;
  const confirmed = window.confirm(`“${product.name}” পণ্যটি দোকানের ক্যাটালগ থেকে মুছে যাবে। আগের অর্ডারের বিবরণ থাকবে। এই পণ্যটি মুছবেন?`);
  if (!confirmed) return;
  button.disabled = true;
  try {
    await api(`/api/admin/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
    catalogCache = catalogCache.filter((item) => item.id !== product.id);
    renderCatalogSummary();
    setCatalogMessage(`“${product.name}” পণ্যটি ক্যাটালগ থেকে মুছে ফেলা হয়েছে। আগের অর্ডারের বিবরণ অক্ষত আছে।`);
    showToast('পণ্যটি ক্যাটালগ থেকে মুছে ফেলা হয়েছে');
  } catch (error) {
    setCatalogMessage(error.message || 'পণ্যটি মুছে ফেলা যায়নি।', true);
    button.disabled = false;
  }
}

function setCatalogMessage(message, isError = false) {
  ui.catalogMessage.textContent = message;
  ui.catalogMessage.classList.toggle('error', isError);
}

function setNewProductMessage(message, isError = false) {
  ui.newProductMessage.textContent = message;
  ui.newProductMessage.classList.toggle('error', isError);
}

function clearProductPhotoPreview() {
  if (productPhotoPreviewUrl) URL.revokeObjectURL(productPhotoPreviewUrl);
  productPhotoPreviewUrl = '';
  ui.newProductImagePreview.hidden = true;
  ui.newProductPreviewImage.removeAttribute('src');
  ui.newProductPreviewImage.alt = '';
  ui.newProductPreviewName.textContent = '';
}

function previewProductPhoto(file) {
  clearProductPhotoPreview();
  if (!file) return;
  if (!productPhotoMimeTypes.has(file.type)) {
    ui.newProductImage.value = '';
    setNewProductMessage('শুধু JPG, PNG বা WebP ছবি দিন।', true);
    return;
  }
  if (file.size < 1 || file.size > maxProductPhotoSize) {
    ui.newProductImage.value = '';
    setNewProductMessage('ছবিটি খালি হতে পারবে না এবং ৫ MB-এর মধ্যে হতে হবে।', true);
    return;
  }
  productPhotoPreviewUrl = URL.createObjectURL(file);
  ui.newProductPreviewImage.src = productPhotoPreviewUrl;
  ui.newProductPreviewImage.alt = 'নতুন পণ্যের ছবির পূর্বরূপ';
  ui.newProductPreviewName.textContent = `${file.name} · ${Math.max(1, Math.round(file.size / 1024)).toLocaleString('bn-BD')} KB`;
  ui.newProductImagePreview.hidden = false;
}

function stableProductId(name) {
  let hash = 2166136261;
  for (const character of String(name || 'product')) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `import-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function toImportRow(source) {
  const row = Object.fromEntries(Object.entries(source || {}).map(([key, value]) => [key.toLowerCase().replace(/[_\s-]/g, ''), value]));
  const get = (...keys) => {
    for (const key of keys) {
      const normalized = key.toLowerCase().replace(/[_\s-]/g, '');
      if (Object.hasOwn(row, normalized)) return row[normalized];
    }
    return '';
  };
  const name = String(get('name', 'productName') ?? '').trim();
  const priceValue = get('price');
  return {
    id: String(get('id', 'productId') ?? '').trim() || stableProductId(name),
    name,
    unit: String(get('unit', 'packSize') ?? '').trim(),
    price: priceValue === null || priceValue === undefined ? '' : String(priceValue).trim(),
    category: String(get('category', 'group') ?? '').trim(),
    emoji: String(get('emoji') || '🛒'),
    tint: String(get('tint') || 'mint'),
    badge: String(get('badge') || ''),
    imageUrl: String(get('imageUrl', 'image') || ''),
    imageCredit: String(get('imageCredit', 'credit') || ''),
    imageSource: String(get('imageSource', 'sourceUrl') || ''),
  };
}

function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = content.replace(/^\uFEFF/, '');
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  if (!rows.length) return [];
  const headers = rows.shift().map((header) => header.trim());
  return rows.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] || ''])));
}

function safeHttpsUrl(value, allowStorage = false) {
  const candidate = String(value || '').trim();
  if (!candidate) return '';
  if (allowStorage && /^\/manus-storage\/[A-Za-z0-9._-]+$/.test(candidate) && !candidate.includes('..')) return new URL(candidate, window.location.origin).href;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function updateImportRowPreview(rowElement, index) {
  const row = importRows[index];
  if (!row || !rowElement) return;
  const image = rowElement.querySelector('[data-image-preview]');
  const source = safeHttpsUrl(row.imageUrl, true);
  image.hidden = !source;
  if (source) {
    image.src = source;
    image.alt = `${row.name || 'পণ্য'} ছবির পূর্বরূপ`;
  } else {
    image.removeAttribute('src');
  }
  rowElement.querySelector('[data-preview-name]').textContent = row.name || 'পণ্যের নাম লিখুন';
  const existing = catalogCache.some((product) => product.id === row.id);
  rowElement.querySelector('[data-preview-kind]').textContent = `${row.id ? `ID: ${row.id}` : 'ID দিন'} · ${existing ? 'বিদ্যমান পণ্য আপডেট হবে' : 'নতুন পণ্য যোগ হবে'}`;
  const query = encodeURIComponent(`${row.name} ${row.category} product photo`);
  rowElement.querySelector('[data-image-search]').href = `https://www.google.com/search?tbm=isch&q=${query}`;
}

function renderImportPreview() {
  ui.preview.hidden = false;
  ui.previewCount.textContent = `${importRows.length.toLocaleString('bn-BD')}টি পণ্য — আমদানির পূর্বরূপ`;
  ui.previewRows.innerHTML = importRows.map((row, index) => `
    <article class="import-product-row" data-import-row="${index}">
      <div class="import-row-head"><div><b data-preview-name>${escapeHtml(row.name || 'পণ্যের নাম লিখুন')}</b><small data-preview-kind></small></div><a class="image-search-link" data-image-search href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${row.name} ${row.category} product photo`)}" target="_blank" rel="noopener noreferrer">ছবি খুঁজুন ↗</a></div>
      <div class="import-fields">
        <label>পণ্য ID<input type="text" data-import-field="id" maxlength="120" value="${escapeHtml(row.id)}" /></label>
        <label>পণ্যের নাম<input type="text" data-import-field="name" maxlength="120" value="${escapeHtml(row.name)}" /></label>
        <label>একক / প্যাক সাইজ<input type="text" data-import-field="unit" maxlength="100" value="${escapeHtml(row.unit)}" placeholder="যাচাই করা একক লিখুন" /></label>
        <label>দাম (৳)<input type="number" data-import-field="price" min="0" max="1000000000" step="0.01" value="${escapeHtml(row.price)}" placeholder="দাম অজানা হলে খালি রাখুন" /></label>
        <label>শ্রেণি<input type="text" data-import-field="category" maxlength="100" list="catalog-categories" value="${escapeHtml(row.category)}" placeholder="শ্রেণি লিখুন" /></label>
        <label>ছবির HTTPS URL<input type="text" data-import-field="imageUrl" maxlength="2048" value="${escapeHtml(row.imageUrl)}" placeholder="ছবির লিংক পেস্ট করুন" /></label>
        <label>ছবির কৃতিত্ব<input type="text" data-import-field="imageCredit" maxlength="120" value="${escapeHtml(row.imageCredit)}" placeholder="নিজস্ব ছবি হলে খালি রাখতে পারেন" /></label>
        <label>ছবির উৎস URL<input type="text" data-import-field="imageSource" maxlength="2048" value="${escapeHtml(row.imageSource)}" placeholder="https://…" /></label>
      </div>
      <div class="image-preview-line"><img data-image-preview alt="" hidden /><span>ছবির পূর্বরূপ; ফাঁকা থাকলে দোকানের ডিফল্ট আইকন দেখাবে।</span></div>
      <p class="import-row-problem" data-row-problem role="status"></p>
    </article>
  `).join('');
  for (const rowElement of ui.previewRows.querySelectorAll('[data-import-row]')) updateImportRowPreview(rowElement, Number(rowElement.dataset.importRow));
  updateImportValidation();
}

function validateImportRows() {
  const seen = new Set();
  const errors = [];
  importRows.forEach((row, index) => {
    const problems = [];
    if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,119}$/u.test(row.id)) problems.push('ID-তে অক্ষর, সংখ্যা, হাইফেন বা আন্ডারস্কোর ব্যবহার করুন');
    if (!row.name.trim()) problems.push('পণ্যের নাম দিন');
    if (!row.unit.trim()) problems.push('একক নিশ্চিত করে লিখুন');
    if (!row.category.trim()) problems.push('শ্রেণি লিখুন');
    if (row.price.trim() && (!Number.isFinite(Number(row.price)) || Number(row.price) < 0 || Number(row.price) > 1000000000)) problems.push('দাম সঠিক নয়');
    if (row.imageUrl.trim() && !safeHttpsUrl(row.imageUrl, true)) problems.push('ছবির URL অবশ্যই HTTPS বা সাইটের storage path হতে হবে');
    if (row.imageSource.trim() && !safeHttpsUrl(row.imageSource)) problems.push('ছবির উৎস URL অবশ্যই HTTPS হতে হবে');
    if (seen.has(row.id)) problems.push('এই ফাইলে একই ID একাধিকবার আছে');
    seen.add(row.id);
    if (problems.length) errors.push({ index, problems });
  });
  return errors;
}

function updateImportValidation() {
  const errors = validateImportRows();
  const errorByIndex = new Map(errors.map((item) => [item.index, item.problems]));
  ui.previewRows.querySelectorAll('[data-import-row]').forEach((rowElement) => {
    const problems = errorByIndex.get(Number(rowElement.dataset.importRow)) || [];
    const label = rowElement.querySelector('[data-row-problem]');
    label.textContent = problems.join(' · ');
    label.classList.toggle('error', problems.length > 0);
  });
  ui.confirmImport.disabled = importRows.length === 0 || errors.length > 0;
  if (errors.length) setCatalogMessage(`${errors.length.toLocaleString('bn-BD')}টি সারিতে তথ্য ঠিক করতে হবে। লাল বার্তাগুলো দেখুন।`, true);
  else setCatalogMessage('সব সারি যাচাইয়ের জন্য প্রস্তুত। আমদানি করলে শুধু এই ফাইলের ID-গুলো যোগ বা আপডেট হবে।');
  return errors.length === 0;
}

async function readProductFile(file) {
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    setCatalogMessage('ফাইলটি ২ MB-এর মধ্যে হতে হবে।', true);
    ui.productFile.value = '';
    return;
  }
  try {
    const content = await file.text();
    let sourceRows;
    if (file.name.toLowerCase().endsWith('.json') || file.type.includes('json')) {
      const parsed = JSON.parse(content);
      sourceRows = Array.isArray(parsed) ? parsed : parsed.products;
    } else {
      sourceRows = parseCsv(content);
    }
    if (!Array.isArray(sourceRows) || sourceRows.length < 1) throw new Error('ফাইলে আমদানিযোগ্য কোনো পণ্যের সারি নেই।');
    if (sourceRows.length > 500) throw new Error('একটি আমদানিতে সর্বোচ্চ ৫০০টি পণ্য রাখা যাবে।');
    importRows = sourceRows.map(toImportRow);
    renderImportPreview();
    ui.preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    ui.preview.hidden = true;
    setCatalogMessage(error.message || 'ফাইল পড়া যায়নি। CSV বা JSON ফাইল দিন।', true);
  } finally {
    ui.productFile.value = '';
  }
}

async function importCatalog() {
  if (!updateImportValidation()) return;
  ui.confirmImport.disabled = true;
  ui.confirmImport.textContent = 'আমদানি হচ্ছে…';
  setCatalogMessage('পণ্যগুলো নিরাপদে সংরক্ষণ করা হচ্ছে…');
  const products = importRows.map((row) => ({
    id: row.id.trim(),
    name: row.name.trim(),
    unit: row.unit.trim(),
    price: row.price.trim() ? Number(row.price) : null,
    category: row.category.trim(),
    emoji: row.emoji || '🛒',
    tint: row.tint || 'mint',
    badge: row.badge || '',
    imageUrl: row.imageUrl.trim(),
    imageCredit: row.imageCredit.trim(),
    imageSource: row.imageSource.trim(),
  }));
  try {
    const data = await api('/api/admin/products/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ products }),
    });
    catalogCache = Array.isArray(data.products) ? data.products : catalogCache;
    renderCatalogSummary();
    ui.preview.hidden = true;
    importRows = [];
    setCatalogMessage(`${Number(data.imported).toLocaleString('bn-BD')}টি পণ্য ক্যাটালগে সংরক্ষিত হয়েছে। বাদ দেওয়া পণ্য অপরিবর্তিত আছে।`);
    showToast('পণ্যের তালিকা আমদানি হয়েছে');
  } catch (error) {
    setCatalogMessage(error.message || 'পণ্য আমদানি করা যায়নি।', true);
  } finally {
    ui.confirmImport.textContent = 'ক্যাটালগে যোগ করুন';
    ui.confirmImport.disabled = false;
    if (!ui.preview.hidden) updateImportValidation();
  }
}

function downloadCatalogJson() {
  const payload = JSON.stringify({ products: catalogCache }, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'swapno-bazar-catalog.json';
  link.click();
  URL.revokeObjectURL(url);
}

function openOrderDetails(id) {
  const order = ordersCache.find((item) => String(item.id) === String(id));
  if (!order) return;
  document.querySelector('#detail-code').textContent = order.orderCode;
  document.querySelector('#detail-customer').textContent = order.customerName;
  document.querySelector('#detail-phone').textContent = order.customerPhone;
  const addressElement = document.querySelector('#detail-address');
  const address = order.address || 'দেওয়া হয়নি';
  const mapMatch = address.match(/https:\/\/www\.openstreetmap\.org\/\?[^\s]+/);
  addressElement.replaceChildren();
  if (mapMatch) {
    const readableAddress = address.replace(mapMatch[0], '').replace(/\bMap:\s*/g, '').trim();
    if (readableAddress) addressElement.append(document.createTextNode(readableAddress), document.createElement('br'));
    const mapLink = document.createElement('a');
    mapLink.href = mapMatch[0];
    mapLink.target = '_blank';
    mapLink.rel = 'noopener noreferrer';
    mapLink.textContent = 'মানচিত্রে লোকেশন খুলুন ↗';
    addressElement.append(mapLink);
  } else {
    addressElement.textContent = address;
  }
  document.querySelector('#detail-source').textContent = order.source === 'social' ? 'সোশ্যাল মিডিয়া (হাতে যোগ)' : 'ওয়েবসাইট';
  document.querySelector('#detail-date').textContent = dateLabel(order.createdAt);
  document.querySelector('#detail-total').textContent = money(order.subtotal);
  const list = document.querySelector('#detail-items');
  list.replaceChildren();
  for (const item of safeOrderItems(order)) {
    const row = document.createElement('li');
    row.textContent = `${item.name} · ${item.quantity} × ${money(item.price)}${item.unit ? ` (${item.unit})` : ''} = ${money(item.lineTotal ?? item.price * item.quantity)}`;
    list.append(row);
  }
  const note = document.querySelector('#detail-note');
  note.textContent = order.note || '';
  note.hidden = !order.note;
  ui.detailDialog.showModal();
}

async function initialize() {
  const params = new URLSearchParams(window.location.search);
  let message = '';
  if (params.get('auth') === 'denied') message = 'এই Manus অ্যাকাউন্টটি অর্ডার ড্যাশবোর্ডের অনুমোদিত তালিকায় নেই।';
  else if (params.get('auth') === 'failed') message = 'সাইন-ইন সম্পন্ন হয়নি। আবার চেষ্টা করুন।';
  if (params.has('auth')) window.history.replaceState({}, '', '/admin');
  let user;
  try {
    ({ user } = await api('/api/admin/me'));
  } catch {
    showLogin(message);
    return;
  }
  showDashboard(user);
  await Promise.all([loadOrders(), loadCatalog()]);
}

ui.loginButton.addEventListener('click', async () => {
  ui.loginButton.disabled = true;
  ui.loginMessage.textContent = 'সাইন-ইন পেজ খোলা হচ্ছে…';
  try {
    const origin = window.location.origin;
    const data = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin }),
    });
    window.location.assign(data.url);
  } catch (error) {
    ui.loginButton.disabled = false;
    ui.loginMessage.textContent = error.message || 'সাইন-ইন শুরু করা যায়নি।';
  }
});

ui.logout.addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* Expired cookie will also be rejected by the server. */ }
  window.location.assign('/admin');
});

ui.filters.addEventListener('click', (event) => {
  const button = event.target.closest('[data-status]');
  if (!button) return;
  activeStatus = button.dataset.status;
  ui.filters.querySelectorAll('.stat-card').forEach((card) => card.classList.toggle('active', card === button));
  loadOrders();
});

ui.search.addEventListener('input', () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadOrders, 250);
});
document.querySelector('#refresh-orders').addEventListener('click', loadOrders);
document.querySelector('#refresh-catalog').addEventListener('click', loadCatalog);
document.querySelector('#download-catalog').addEventListener('click', downloadCatalogJson);
ui.catalogSearch.addEventListener('input', renderCatalogProducts);
ui.productFile.addEventListener('change', (event) => readProductFile(event.target.files?.[0]));
ui.confirmImport.addEventListener('click', importCatalog);
ui.newProductImage.addEventListener('change', () => {
  setNewProductMessage('');
  previewProductPhoto(ui.newProductImage.files?.[0]);
});
ui.editProductImage.addEventListener('change', () => {
  setEditProductMessage('');
  showEditPhotoPreview(ui.editProductImage.files?.[0]);
});
ui.productForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ui.newProductImage.files?.[0]) {
    setNewProductMessage('পণ্যের ছবি বেছে নিন।', true);
    return;
  }
  ui.publishProduct.disabled = true;
  ui.publishProduct.textContent = 'পোস্ট হচ্ছে…';
  setNewProductMessage('পণ্য ও ছবি সংরক্ষণ করা হচ্ছে…');
  try {
    const data = await api('/api/admin/products', {
      method: 'POST',
      body: new FormData(ui.productForm),
    });
    catalogCache = Array.isArray(data.products) ? data.products : [...catalogCache, data.product].filter(Boolean);
    renderCatalogSummary();
    ui.productForm.reset();
    clearProductPhotoPreview();
    setNewProductMessage('নতুন পণ্যটি ক্যাটালগে পোস্ট হয়েছে এবং দোকানে দেখা যাবে।');
    showToast('নতুন পণ্য পোস্ট হয়েছে');
  } catch (error) {
    setNewProductMessage(error.message || 'পণ্য পোস্ট করা যায়নি। আবার চেষ্টা করুন।', true);
  } finally {
    ui.publishProduct.disabled = false;
    ui.publishProduct.textContent = 'নতুন পণ্য পোস্ট করুন';
  }
});
ui.editForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const productId = ui.editProductId.value;
  ui.saveProductEdit.disabled = true;
  ui.saveProductEdit.textContent = 'সংরক্ষণ হচ্ছে…';
  setEditProductMessage('পণ্যের পরিবর্তন সংরক্ষণ করা হচ্ছে…');
  try {
    const data = await api(`/api/admin/products/${encodeURIComponent(productId)}`, {
      method: 'PATCH',
      body: new FormData(ui.editForm),
    });
    catalogCache = catalogCache.map((product) => product.id === data.product.id ? data.product : product);
    renderCatalogSummary();
    ui.editDialog.close();
    setCatalogMessage(`“${data.product.name}” পণ্যের তথ্য আপডেট হয়েছে।`);
    showToast('পণ্যের তথ্য আপডেট হয়েছে');
  } catch (error) {
    setEditProductMessage(error.message || 'পণ্যের তথ্য আপডেট করা যায়নি।', true);
  } finally {
    ui.saveProductEdit.disabled = false;
    ui.saveProductEdit.textContent = 'পরিবর্তন সংরক্ষণ করুন';
  }
});
document.querySelector('#cancel-import').addEventListener('click', () => {
  ui.preview.hidden = true;
  importRows = [];
  setCatalogMessage('আমদানি বাতিল করা হয়েছে।');
});
ui.previewRows.addEventListener('input', (event) => {
  const input = event.target.closest('[data-import-field]');
  const rowElement = event.target.closest('[data-import-row]');
  if (!input || !rowElement) return;
  const index = Number(rowElement.dataset.importRow);
  importRows[index][input.dataset.importField] = input.value;
  updateImportRowPreview(rowElement, index);
  updateImportValidation();
});
ui.previewRows.addEventListener('error', (event) => {
  if (event.target.matches('[data-image-preview]')) event.target.hidden = true;
}, true);
ui.previewRows.addEventListener('click', (event) => {
  const link = event.target.closest('[data-image-search]');
  if (!link) return;
  event.preventDefault();
  window.open(link.href, '_blank', 'noopener,noreferrer');
});
ui.catalogProducts.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-catalog-edit]');
  if (editButton) {
    openProductEditor(editButton.dataset.catalogEdit);
    return;
  }
  const deleteButton = event.target.closest('[data-catalog-delete]');
  if (deleteButton) deleteCatalogProduct(deleteButton.dataset.catalogDelete, deleteButton);
});
document.querySelector('#close-product-edit').addEventListener('click', () => ui.editDialog.close());
document.querySelector('#cancel-product-edit').addEventListener('click', () => ui.editDialog.close());
ui.editDialog.addEventListener('close', () => {
  clearEditPhotoPreview();
  ui.editProductImage.value = '';
});
ui.rows.addEventListener('click', (event) => {
  const button = event.target.closest('[data-details]');
  if (button) openOrderDetails(button.dataset.details);
});
ui.rows.addEventListener('change', async (event) => {
  const select = event.target.closest('[data-order-status]');
  if (!select) return;
  select.disabled = true;
  try {
    await api(`/api/admin/orders/${encodeURIComponent(select.dataset.orderStatus)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: select.value }),
    });
    showToast('অর্ডারের অবস্থা আপডেট হয়েছে');
    await loadOrders();
  } catch (error) {
    showToast(error.message || 'অবস্থা আপডেট করা যায়নি');
    await loadOrders();
  }
});

document.querySelector('#open-manual-order').addEventListener('click', () => {
  ui.manualForm.reset();
  ui.manualError.textContent = '';
  ui.manualDialog.showModal();
  ui.manualForm.elements.customerName.focus();
});
document.querySelector('#close-manual-order').addEventListener('click', () => ui.manualDialog.close());
document.querySelector('#close-order-detail').addEventListener('click', () => ui.detailDialog.close());
ui.manualForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = document.querySelector('#save-manual-order');
  const form = new FormData(ui.manualForm);
  const body = Object.fromEntries(['customerName', 'customerPhone', 'note', 'address', 'subtotal'].map((key) => [key, String(form.get(key) || '').trim()]));
  submit.disabled = true;
  ui.manualError.textContent = '';
  try {
    const result = await api('/api/admin/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    ui.manualDialog.close();
    activeStatus = 'all';
    ui.filters.querySelectorAll('.stat-card').forEach((card) => card.classList.toggle('active', card.dataset.status === 'all'));
    ui.search.value = '';
    await loadOrders();
    showToast(`অর্ডার ${result.orderCode} সংরক্ষিত হয়েছে`);
  } catch (error) {
    ui.manualError.textContent = error.message || 'অর্ডার সংরক্ষণ করা যায়নি।';
  } finally {
    submit.disabled = false;
  }
});

initialize();
