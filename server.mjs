import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const publicRoot = resolve(projectRoot, 'public');
const port = Number(process.env.PORT || 3000);
const sessionCookieName = 'webdev_app_session';
const stateCookieName = 'swapno_oauth_state';
const stateSigningKey = process.env.MANUS_JWT_SECRET || randomBytes(32);
const allowedStatuses = new Set(['new', 'confirmed', 'packing', 'ready', 'completed', 'cancelled']);
const maxProductImageBytes = 5 * 1024 * 1024;
const maxProductMultipartBytes = maxProductImageBytes + 64 * 1024;
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function parseDatabaseUrl(value) {
  if (!value) throw new Error('DATABASE_URL is required');
  const url = new URL(value);
  if (!['mysql:', 'mysql2:'].includes(url.protocol)) throw new Error('Unsupported database URL protocol');
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  if (!database) throw new Error('Database name is missing from DATABASE_URL');
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    charset: 'utf8mb4',
    timezone: 'Z',
    waitForConnections: true,
    connectionLimit: 8,
    maxIdle: 4,
    idleTimeout: 60000,
    enableKeepAlive: true,
    ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  };
}

const pool = mysql.createPool(parseDatabaseUrl(process.env.DATABASE_URL));
const seedProducts = JSON.parse(await readFile(resolve(publicRoot, 'products.json'), 'utf8'));

function json(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  response.end(JSON.stringify(payload));
}

function redirect(response, url) {
  response.writeHead(302, {
    Location: url,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  response.end();
}

function cookieValue(request, name) {
  const cookies = (request.headers.cookie || '').split(';');
  for (const cookie of cookies) {
    const separator = cookie.indexOf('=');
    if (separator < 0) continue;
    if (cookie.slice(0, separator).trim() === name) {
      try { return decodeURIComponent(cookie.slice(separator + 1).trim()); } catch { return ''; }
    }
  }
  return '';
}

function setCookie(response, name, value, maxAge, origin = '') {
  const isLocalHttp = origin.startsWith('http://') && ['localhost', '127.0.0.1', '[::1]'].some((host) => origin.startsWith(`http://${host}`));
  const security = isLocalHttp ? 'SameSite=Lax' : 'Secure; SameSite=None';
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; ${security}`;
  const existing = response.getHeader('Set-Cookie');
  const cookies = Array.isArray(existing) ? existing : existing ? [existing] : [];
  response.setHeader('Set-Cookie', [...cookies, cookie]);
}

function clearCookie(response, name, origin = '') {
  setCookie(response, name, '', 0, origin);
}

function hmac(value, secret) {
  return createHmac('sha256', secret).update(value).digest();
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function signedState(payload) {
  const encoded = base64url(JSON.stringify(payload));
  const signature = hmac(encoded, stateSigningKey).toString('base64url');
  return `${encoded}.${signature}`;
}

function verifyState(value) {
  const [encoded, signatureText, extra] = String(value || '').split('.');
  if (!encoded || !signatureText || extra) return null;
  const expected = hmac(encoded, stateSigningKey);
  let supplied;
  try { supplied = Buffer.from(signatureText, 'base64url'); } catch { return null; }
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (parsed.expiresAt < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function issueSession(identity) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({
    appId: process.env.MANUS_PROJECT_ID,
    openId: identity.openId,
    email: identity.email,
    name: identity.name || identity.email,
    iat: now,
    exp: now + 8 * 60 * 60,
  }));
  const unsigned = `${header}.${payload}`;
  const signature = hmac(unsigned, process.env.MANUS_JWT_SECRET).toString('base64url');
  return `${unsigned}.${signature}`;
}

function verifySession(token) {
  if (!token || !process.env.MANUS_JWT_SECRET || !process.env.MANUS_PROJECT_ID) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerText, payloadText, signatureText] = parts;
  let header;
  let payload;
  let signature;
  try {
    header = JSON.parse(Buffer.from(headerText, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadText, 'base64url').toString('utf8'));
    signature = Buffer.from(signatureText, 'base64url');
  } catch { return null; }
  if (header.alg !== 'HS256' || !headerText || !payloadText) return null;
  const expected = hmac(`${headerText}.${payloadText}`, process.env.MANUS_JWT_SECRET);
  if (expected.length !== signature.length || !timingSafeEqual(expected, signature)) return null;
  if (payload.appId !== process.env.MANUS_PROJECT_ID || !payload.openId || !payload.exp || payload.exp <= Date.now() / 1000) return null;
  return payload;
}

function allowedEmails() {
  const configured = [process.env.ADMIN_EMAILS, process.env.ADMIN_EMAILS_EXTRA].filter(Boolean).join(',');
  return new Set(configured.split(/[\s,;]+/).map((email) => email.trim().toLowerCase()).filter(Boolean));
}

function authorizedUser(request) {
  const user = verifySession(cookieValue(request, sessionCookieName));
  if (!user || !user.email || !allowedEmails().has(String(user.email).toLowerCase())) return null;
  return { email: user.email, name: user.name || user.email, openId: user.openId };
}

async function readJson(request, maxBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

async function readBoundedRequest(request, maxBytes) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    if (!tooLarge) chunks.push(chunk);
  }
  if (tooLarge) throw Object.assign(new Error('ছবির আপলোড সীমার চেয়ে বড়।'), { status: 413 });
  return Buffer.concat(chunks, size);
}

async function readProductForm(request) {
  const contentType = String(request.headers['content-type'] || '');
  if (!/^multipart\/form-data\s*;/i.test(contentType) || !/\bboundary=/i.test(contentType)) {
    throw Object.assign(new Error('পণ্যের তথ্য ও ছবিটি আবার পাঠান।'), { status: 415 });
  }
  const body = await readBoundedRequest(request, maxProductMultipartBytes);
  try {
    return await new Request('http://localhost/api/admin/products', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
    }).formData();
  } catch {
    throw Object.assign(new Error('পণ্যের ফর্ম পড়া যায়নি। আবার চেষ্টা করুন।'), { status: 400 });
  }
}

function text(value, maxLength, required = false) {
  if (typeof value !== 'string') {
    if (required) throw Object.assign(new Error('Required field missing'), { status: 400 });
    return '';
  }
  const cleaned = value.trim();
  if (required && !cleaned) throw Object.assign(new Error('Required field missing'), { status: 400 });
  if (cleaned.length > maxLength) throw Object.assign(new Error('Field is too long'), { status: 400 });
  return cleaned;
}

function normalizePhone(value) {
  const original = text(value, 40, true);
  const digits = original.replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit))).replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 16) throw Object.assign(new Error('Enter a valid phone number'), { status: 400 });
  return original;
}

function serializeProduct(row) {
  return {
    id: row.product_id,
    name: row.name,
    unit: row.unit,
    price: row.price === null ? null : Number(row.price),
    category: row.category,
    emoji: row.emoji || '🛒',
    tint: row.tint || 'mint',
    badge: row.badge || '',
    imageUrl: row.image_url || '',
    imageCredit: row.image_credit || '',
    imageSource: row.image_source || '',
  };
}

function normalizeCatalogImageUrl(value, allowStoragePath = false) {
  if (!value) return '';
  if (allowStoragePath && /^\/manus-storage\/[A-Za-z0-9._-]+$/.test(value) && !value.includes('..')) return value;
  let parsed;
  try { parsed = new URL(value); } catch { throw Object.assign(new Error('Enter a valid HTTPS image or source URL.'), { status: 400 }); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw Object.assign(new Error('Product image and source links must use HTTPS.'), { status: 400 });
  return value;
}

function normalizeCatalogProduct(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('Invalid product row'), { status: 400 });
  const id = text(value.id, 120, true);
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,119}$/u.test(id)) throw Object.assign(new Error('Product IDs may use letters, numbers, hyphens and underscores.'), { status: 400 });
  const name = text(value.name, 120, true);
  const unit = text(value.unit, 100, true);
  const category = text(value.category, 100, true);
  const rawPrice = value.price === '' || value.price === null || value.price === undefined ? null : Number(value.price);
  if (rawPrice !== null && (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 1000000000)) throw Object.assign(new Error('Enter a valid product price.'), { status: 400 });
  const imageUrl = normalizeCatalogImageUrl(text(value.imageUrl, 2048), true);
  const imageCredit = text(value.imageCredit, 120);
  const imageSource = normalizeCatalogImageUrl(text(value.imageSource, 2048));
  const tints = new Set(['mint', 'peach', 'lilac', 'blue', 'rose', 'gold']);
  return {
    id,
    name,
    unit,
    price: rawPrice === null ? null : Math.round(rawPrice * 100) / 100,
    category,
    emoji: text(value.emoji, 32) || '🛒',
    tint: tints.has(value.tint) ? value.tint : 'mint',
    badge: text(value.badge, 80),
    imageUrl,
    imageCredit,
    imageSource,
  };
}

async function normalizeProductItems(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 40) {
    throw Object.assign(new Error('Select at least one product'), { status: 400 });
  }
  const quantities = new Map();
  for (const item of value) {
    if (!item || typeof item.id !== 'string' || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 999) {
      throw Object.assign(new Error('Invalid product selection'), { status: 400 });
    }
    quantities.set(item.id, (quantities.get(item.id) || 0) + item.quantity);
    if (quantities.get(item.id) > 999) throw Object.assign(new Error('Too many of one product'), { status: 400 });
  }
  const ids = [...quantities.keys()];
  const [rows] = await pool.execute(`SELECT product_id, name, unit, price, image_url FROM catalog_products WHERE product_id IN (${ids.map(() => '?').join(',')})`, ids);
  const productById = new Map(rows.map((row) => [row.product_id, row]));
  if (productById.size !== ids.length) throw Object.assign(new Error('A selected product is no longer available.'), { status: 400 });
  const normalized = [...quantities.entries()].map(([id, quantity]) => {
    const product = productById.get(id);
    if (product.price === null) throw Object.assign(new Error('This product is waiting for a confirmed price.'), { status: 400 });
    return { id, name: product.name, unit: product.unit, quantity, price: Number(product.price), imageUrl: product.image_url || '', lineTotal: Number(product.price) * quantity };
  });
  const subtotal = normalized.reduce((sum, item) => sum + item.lineTotal, 0);
  return { items: normalized, subtotal };
}

function newOrderCode() {
  const date = new Date().toISOString().slice(2, 10).replaceAll('-', '');
  return `SB-${date}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function parseItems(value) {
  if (Array.isArray(value)) return value;
  try { return JSON.parse(value || '[]'); } catch { return []; }
}

function serializeOrder(row) {
  return {
    id: String(row.id),
    orderCode: row.order_code,
    source: row.source,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    address: row.delivery_address || '',
    note: row.note || '',
    items: parseItems(row.items),
    subtotal: Number(row.subtotal || 0),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function insertOrder({ source, customerName, customerPhone, address = '', note = '', items, subtotal }) {
  const orderCode = newOrderCode();
  const [result] = await pool.execute(
    `INSERT INTO orders (order_code, source, customer_name, customer_phone, delivery_address, note, items, subtotal, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new')`,
    [orderCode, source, customerName, customerPhone, address || null, note || null, JSON.stringify(items), subtotal],
  );
  return { id: String(result.insertId), orderCode, subtotal };
}

function safePublicOrigin(value) {
  try {
    const url = new URL(value);
    const isLocalHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.origin !== value || (url.protocol !== 'https:' && !isLocalHttp) || url.username || url.password) return null;
    return url.origin;
  } catch { return null; }
}

async function beginLogin(request, response) {
  const body = await readJson(request, 8 * 1024);
  const origin = safePublicOrigin(body.origin);
  const requestOrigin = safePublicOrigin(request.headers.origin || '');
  let refererOrigin = '';
  try { refererOrigin = safePublicOrigin(new URL(request.headers.referer || '').origin); } catch { /* No usable browser referrer. */ }
  if (!origin || (origin !== requestOrigin && origin !== refererOrigin)) return json(response, 400, { error: 'Secure login origin check failed. Reload the page and try again.' });
  if (!process.env.MANUS_PROJECT_ID || !process.env.MANUS_OAUTH_PORTAL_URL || !process.env.MANUS_OAUTH_API_URL || !process.env.MANUS_JWT_SECRET) {
    return json(response, 503, { error: 'Administrator sign-in is not configured yet.' });
  }
  const nonce = randomBytes(24).toString('hex');
  const redirectUri = `${origin}/api/auth/callback`;
  const state = Buffer.from(JSON.stringify({ redirectUri, nonce })).toString('base64');
  setCookie(response, stateCookieName, signedState({ state, redirectUri, nonce, origin, expiresAt: Date.now() + 10 * 60 * 1000 }), 600, origin);
  const authUrl = new URL(`${process.env.MANUS_OAUTH_PORTAL_URL.replace(/\/+$/, '')}/app-auth`);
  authUrl.searchParams.set('appId', process.env.MANUS_PROJECT_ID);
  authUrl.searchParams.set('redirectUri', redirectUri);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('responseType', 'code');
  return json(response, 200, { url: authUrl.toString() });
}

async function exchangeOAuthCode(code, redirectUri) {
  const base = process.env.MANUS_OAUTH_API_URL.replace(/\/+$/, '');
  const exchangeResponse = await fetch(`${base}/webdev.v1.WebDevAuthPublicService/ExchangeToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: process.env.MANUS_PROJECT_ID, grantType: 'authorization_code', code, redirectUri }),
  });
  const exchange = await exchangeResponse.json();
  if (!exchangeResponse.ok || exchange.error || !exchange.accessToken) throw new Error('OAuth token exchange failed');
  const identityResponse = await fetch(`${base}/webdev.v1.WebDevAuthPublicService/GetUserInfo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken: exchange.accessToken }),
  });
  const identity = await identityResponse.json();
  if (!identityResponse.ok || identity.error || !identity.openId || !identity.email) throw new Error('OAuth identity lookup failed');
  return identity;
}

async function finishLogin(request, response, url) {
  const stateRecord = verifyState(cookieValue(request, stateCookieName));
  clearCookie(response, stateCookieName, stateRecord?.origin || '');
  const returnedState = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  if (!stateRecord || !code || !returnedState || returnedState !== stateRecord.state) {
    return redirect(response, stateRecord?.origin ? `${stateRecord.origin}/admin?auth=failed` : '/admin?auth=failed');
  }
  let providerState;
  try { providerState = JSON.parse(Buffer.from(returnedState, 'base64').toString('utf8')); } catch { providerState = null; }
  if (!providerState || providerState.nonce !== stateRecord.nonce || providerState.redirectUri !== stateRecord.redirectUri) {
    return redirect(response, `${stateRecord.origin}/admin?auth=failed`);
  }
  try {
    const identity = await exchangeOAuthCode(code, stateRecord.redirectUri);
    if (!allowedEmails().has(String(identity.email).toLowerCase())) {
      clearCookie(response, sessionCookieName, stateRecord.origin);
      return redirect(response, `${stateRecord.origin}/admin?auth=denied`);
    }
    setCookie(response, sessionCookieName, issueSession(identity), 8 * 60 * 60, stateRecord.origin);
    return redirect(response, `${stateRecord.origin}/admin?auth=success`);
  } catch {
    clearCookie(response, sessionCookieName, stateRecord.origin);
    return redirect(response, `${stateRecord.origin}/admin?auth=failed`);
  }
}

async function listOrders(url) {
  const status = url.searchParams.get('status') || 'all';
  const search = (url.searchParams.get('q') || '').trim().slice(0, 100);
  if (status !== 'all' && !allowedStatuses.has(status)) throw Object.assign(new Error('Invalid order filter'), { status: 400 });
  const clauses = [];
  const parameters = [];
  if (status !== 'all' && allowedStatuses.has(status)) {
    clauses.push('status = ?');
    parameters.push(status);
  }
  if (search) {
    clauses.push('(order_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)');
    const term = `%${search}%`;
    parameters.push(term, term, term);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const [[rows], [counts]] = await Promise.all([
    pool.execute(`SELECT id, order_code, source, customer_name, customer_phone, delivery_address, note, items, subtotal, status, created_at, updated_at FROM orders ${where} ORDER BY created_at DESC LIMIT 200`, parameters),
    pool.query('SELECT status, COUNT(*) AS total FROM orders GROUP BY status'),
  ]);
  const countMap = Object.fromEntries([...allowedStatuses].map((key) => [key, 0]));
  for (const row of counts) countMap[row.status] = Number(row.total);
  return { orders: rows.map(serializeOrder), counts: countMap };
}

async function listCatalogProducts() {
  const [rows] = await pool.query('SELECT product_id, name, unit, price, category, emoji, tint, badge, image_url, image_credit, image_source FROM catalog_products ORDER BY category, name');
  return rows.map(serializeProduct);
}

async function importCatalogProducts(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 500) {
    throw Object.assign(new Error('Upload a product list containing 1–500 rows.'), { status: 400 });
  }
  const products = value.map(normalizeCatalogProduct);
  const ids = new Set();
  for (const product of products) {
    if (ids.has(product.id)) throw Object.assign(new Error(`Duplicate product ID: ${product.id}`), { status: 400 });
    ids.add(product.id);
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const product of products) {
      await connection.execute(
        `INSERT INTO catalog_products (product_id, name, unit, price, category, emoji, tint, badge, image_url, image_credit, image_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), unit = VALUES(unit), price = VALUES(price), category = VALUES(category), emoji = VALUES(emoji), tint = VALUES(tint), badge = VALUES(badge), image_url = VALUES(image_url), image_credit = VALUES(image_credit), image_source = VALUES(image_source)`,
        [product.id, product.name, product.unit, product.price, product.category, product.emoji, product.tint, product.badge, product.imageUrl || null, product.imageCredit, product.imageSource || null],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return products.length;
}

function productImageExtension(type, bytes) {
  if (type === 'image/jpeg' && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (type === 'image/png' && bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (type === 'image/webp' && bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

async function prepareProductImage(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw Object.assign(new Error('একটি পণ্যের ছবি বেছে নিন।'), { status: 400 });
  if (file.size < 1 || file.size > maxProductImageBytes) throw Object.assign(new Error('ছবিটি ৫ MB-এর মধ্যে হতে হবে।'), { status: 413 });
  const type = String(file.type || '').toLowerCase();
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = productImageExtension(type, bytes);
  if (!extension) throw Object.assign(new Error('শুধু বৈধ JPG, PNG বা WebP ছবি আপলোড করা যাবে।'), { status: 400 });
  return { type, bytes, extension };
}

async function uploadProductImage(image) {
  if (!process.env.MANUS_API_URL || !process.env.MANUS_API_KEY) throw Object.assign(new Error('ছবি সংরক্ষণ সেবা এখন অনুপলব্ধ।'), { status: 503 });

  const storageKey = `product-${randomBytes(18).toString('hex')}.${image.extension}`;
  try {
    const presignUrl = new URL(`${process.env.MANUS_API_URL.replace(/\/+$/, '')}/v1/storage/presign/put`);
    presignUrl.searchParams.set('path', storageKey);
    const presignResponse = await fetch(presignUrl, {
      headers: { Authorization: `Bearer ${process.env.MANUS_API_KEY}` },
      signal: AbortSignal.timeout(20000),
    });
    let presignData = {};
    try { presignData = await presignResponse.json(); } catch { /* A missing response URL is reported below. */ }
    if (!presignResponse.ok || typeof presignData.url !== 'string') throw new Error('presign_failed');
    const uploadUrl = new URL(presignData.url);
    if (uploadUrl.protocol !== 'https:' || uploadUrl.username || uploadUrl.password) throw new Error('invalid_upload_url');
    const uploadResponse = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': image.type },
      body: image.bytes,
      signal: AbortSignal.timeout(30000),
    });
    if (!uploadResponse.ok) throw new Error('storage_put_failed');
  } catch {
    throw Object.assign(new Error('ছবি সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।'), { status: 502 });
  }
  return `/manus-storage/${storageKey}`;
}

async function createCatalogProduct(request) {
  const form = await readProductForm(request);
  const getText = (key, maxLength, required = false) => {
    const values = form.getAll(key);
    if (values.length > 1 || values.some((value) => typeof value !== 'string')) throw Object.assign(new Error('পণ্যের তথ্য সঠিক নয়।'), { status: 400 });
    return text(values[0] || '', maxLength, required);
  };
  const imageFiles = form.getAll('image');
  if (imageFiles.length !== 1) throw Object.assign(new Error('একটি পণ্যের ছবি বেছে নিন।'), { status: 400 });
  const product = normalizeCatalogProduct({
    id: `new-${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`,
    name: getText('name', 120, true),
    category: getText('category', 100, true),
    unit: getText('unit', 100, true),
    price: getText('price', 32),
    emoji: '🛒',
    tint: 'mint',
  });
  const image = await prepareProductImage(imageFiles[0]);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `INSERT INTO catalog_products (product_id, name, unit, price, category, emoji, tint, badge, image_url, image_credit, image_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [product.id, product.name, product.unit, product.price, product.category, product.emoji, product.tint, product.badge, product.imageCredit, product.imageSource || null],
    );
    product.imageUrl = await uploadProductImage(image);
    await connection.execute('UPDATE catalog_products SET image_url = ? WHERE product_id = ?', [product.imageUrl, product.id]);
    await connection.commit();
  } catch (error) {
    try { await connection.rollback(); } catch { /* Preserve the original failure if the connection has closed. */ }
    if (error?.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('এই পণ্যটি ইতিমধ্যে আছে। আবার পোস্ট করার চেষ্টা করুন।'), { status: 409 });
    throw error;
  } finally {
    connection.release();
  }
  return product;
}

async function updateCatalogProduct(request, id) {
  const form = await readProductForm(request);
  const getText = (key, maxLength, required = false) => {
    const values = form.getAll(key);
    if (values.length > 1 || values.some((value) => typeof value !== 'string')) throw Object.assign(new Error('পণ্যের তথ্য সঠিক নয়।'), { status: 400 });
    return text(values[0] || '', maxLength, required);
  };
  const imageFields = form.getAll('image');
  if (imageFields.length > 1 || imageFields.some((value) => typeof value === 'string')) {
    throw Object.assign(new Error('পণ্যের ছবি সঠিক নয়।'), { status: 400 });
  }
  const imageFile = imageFields[0];
  if (imageFile?.name && imageFile.size === 0) throw Object.assign(new Error('ছবিটি খালি হতে পারবে না।'), { status: 400 });

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT product_id, name, unit, price, category, emoji, tint, badge, image_url, image_credit, image_source FROM catalog_products WHERE product_id = ? FOR UPDATE',
      [id],
    );
    if (!rows.length) throw Object.assign(new Error('পণ্যটি ক্যাটালগে পাওয়া যায়নি।'), { status: 404 });

    const current = serializeProduct(rows[0]);
    const product = normalizeCatalogProduct({
      ...current,
      name: getText('name', 120, true),
      category: getText('category', 100, true),
      unit: getText('unit', 100, true),
      price: getText('price', 32),
    });
    if (imageFile?.size > 0) {
      const image = await prepareProductImage(imageFile);
      product.imageUrl = await uploadProductImage(image);
    }
    await connection.execute(
      `UPDATE catalog_products SET name = ?, unit = ?, price = ?, category = ?, emoji = ?, tint = ?, badge = ?, image_url = ?, image_credit = ?, image_source = ? WHERE product_id = ?`,
      [product.name, product.unit, product.price, product.category, product.emoji, product.tint, product.badge, product.imageUrl || null, product.imageCredit, product.imageSource || null, id],
    );
    await connection.commit();
    return product;
  } catch (error) {
    try { await connection.rollback(); } catch { /* Preserve the original failure if the connection has closed. */ }
    throw error;
  } finally {
    connection.release();
  }
}

async function deleteCatalogProduct(id) {
  const [result] = await pool.execute('DELETE FROM catalog_products WHERE product_id = ?', [id]);
  if (!result.affectedRows) throw Object.assign(new Error('পণ্যটি ক্যাটালগে পাওয়া যায়নি।'), { status: 404 });
}

async function api(request, response, url) {
  const pathname = url.pathname;
  const method = request.method || 'GET';
  if (pathname === '/api/products' && method === 'GET') return json(response, 200, { products: await listCatalogProducts() });
  if (pathname === '/api/health' && method === 'GET') {
    try {
      await pool.query('SELECT 1');
      return json(response, 200, { ok: true });
    } catch {
      return json(response, 503, { ok: false });
    }
  }
  if (pathname === '/api/auth/login' && method === 'POST') return beginLogin(request, response);
  if (pathname === '/api/auth/callback' && method === 'GET') return finishLogin(request, response, url);
  if (pathname === '/api/auth/logout' && method === 'POST') {
    clearCookie(response, sessionCookieName, safePublicOrigin(request.headers.origin || ''));
    return json(response, 200, { ok: true });
  }
  if (pathname === '/api/orders' && method === 'POST') {
    const body = await readJson(request);
    const customerName = text(body.customerName, 120, true);
    const customerPhone = normalizePhone(body.customerPhone);
    const address = text(body.address, 500, true);
    const note = text(body.note, 1000);
    const { items, subtotal } = await normalizeProductItems(body.items);
    const created = await insertOrder({ source: 'website', customerName, customerPhone, address, note, items, subtotal });
    return json(response, 201, { ok: true, orderCode: created.orderCode, subtotal: created.subtotal });
  }

  if (pathname.startsWith('/api/admin/')) {
    const user = authorizedUser(request);
    if (!user) return json(response, 401, { error: 'Admin sign-in required.' });
    if (pathname === '/api/admin/me' && method === 'GET') return json(response, 200, { user: { name: user.name, email: user.email } });
    if (pathname === '/api/admin/products' && method === 'GET') return json(response, 200, { products: await listCatalogProducts() });
    if (pathname === '/api/admin/products' && method === 'POST') {
      const product = await createCatalogProduct(request);
      return json(response, 201, { ok: true, product });
    }
    if (pathname === '/api/admin/products/import' && method === 'POST') {
      const body = await readJson(request, 2 * 1024 * 1024);
      const count = await importCatalogProducts(body.products);
      return json(response, 200, { ok: true, imported: count, products: await listCatalogProducts() });
    }
    const productMatch = pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
    if (productMatch && ['PATCH', 'DELETE'].includes(method)) {
      let productId;
      try { productId = decodeURIComponent(productMatch[1]); } catch {
        return json(response, 400, { error: 'পণ্যের ID সঠিক নয়।' });
      }
      if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,119}$/u.test(productId)) return json(response, 400, { error: 'পণ্যের ID সঠিক নয়।' });
      if (method === 'PATCH') {
        const product = await updateCatalogProduct(request, productId);
        return json(response, 200, { ok: true, product });
      }
      await deleteCatalogProduct(productId);
      return json(response, 200, { ok: true });
    }
    if (pathname === '/api/admin/orders' && method === 'GET') return json(response, 200, await listOrders(url));
    if (pathname === '/api/admin/orders' && method === 'POST') {
      const body = await readJson(request);
      const customerName = text(body.customerName, 120, true);
      const customerPhone = normalizePhone(body.customerPhone);
      const address = text(body.address, 500);
      const note = text(body.note, 1500, true);
      const rawAmount = body.subtotal === '' || body.subtotal === null || body.subtotal === undefined ? 0 : Number(body.subtotal);
      if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 10000000) throw Object.assign(new Error('Invalid order amount'), { status: 400 });
      const amount = Math.round(rawAmount * 100) / 100;
      const items = [{ id: null, name: 'সোশ্যাল মিডিয়া অর্ডার', unit: 'ম্যানুয়াল এন্ট্রি', quantity: 1, price: amount, lineTotal: amount }];
      const created = await insertOrder({ source: 'social', customerName, customerPhone, address, note, items, subtotal: amount });
      return json(response, 201, { ok: true, orderCode: created.orderCode });
    }
    const statusMatch = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (statusMatch && method === 'PATCH') {
      const body = await readJson(request, 8 * 1024);
      if (!allowedStatuses.has(body.status)) throw Object.assign(new Error('Invalid order status'), { status: 400 });
      const [result] = await pool.execute('UPDATE orders SET status = ? WHERE id = ?', [body.status, statusMatch[1]]);
      if (!result.affectedRows) return json(response, 404, { error: 'Order not found.' });
      return json(response, 200, { ok: true });
    }
    return json(response, 404, { error: 'Not found.' });
  }
  return json(response, 404, { error: 'Not found.' });
}

async function serveStatic(request, response, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch {
    response.writeHead(400).end('Bad request');
    return;
  }
  let relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (pathname === '/admin' || pathname === '/admin/') relativePath = 'admin.html';
  const filePath = resolve(publicRoot, relativePath);
  if (!filePath.startsWith(`${publicRoot}${sep}`)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const content = await readFile(filePath);
    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    response.end(content);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end('Not found');
  }
}

async function runMigrations() {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(120) NOT NULL PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  for (const version of ['001_orders', '002_catalog_products']) {
    const [[applied]] = await pool.execute('SELECT version FROM schema_migrations WHERE version = ?', [version]);
    if (applied) continue;
    const migration = await readFile(resolve(projectRoot, `migrations/${version}.sql`), 'utf8');
    await pool.query(migration);
    await pool.execute('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
  }
}

async function seedInitialCatalog() {
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM catalog_products');
  if (Number(total) > 0) return;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const product of seedProducts) {
      await connection.execute(
        'INSERT IGNORE INTO catalog_products (product_id, name, unit, price, category, emoji, tint, badge, image_url, image_credit, image_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [product.id, product.name, product.unit, product.price ?? null, product.category, product.emoji || '🛒', product.tint || 'mint', product.badge || '', product.imageUrl || null, product.imageCredit || '', product.imageSource || null],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

await runMigrations();
await seedInitialCatalog();
await pool.query('SELECT 1');

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(request, response, url);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
      return;
    }
    return await serveStatic(request, response, url);
  } catch (error) {
    if (!response.headersSent) {
      const status = Number(error?.status) || 500;
      json(response, status, { error: status === 500 ? 'The request could not be completed.' : error.message });
    } else {
      response.destroy();
    }
    if (!error?.status) console.error('Application request failed:', String(error?.code || 'unexpected_error'));
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`স্বপ্নের বাজার API and storefront listening on port ${port}`);
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
