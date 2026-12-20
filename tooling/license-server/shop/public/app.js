'use strict';

const API = {
  config: '/shop/api/config',
  session: '/shop/api/session',
  logout: '/shop/api/logout',
  me: '/shop/api/me',
  orders: '/shop/api/orders',
  activate: '/shop/api/license/activate',
  validate: '/shop/api/license/validate',
  deactivate: '/shop/api/license/deactivate',
};

const DEVICE_ID_STORAGE_KEY = 'mdleaf.shop.device-id';
const DEFAULT_DEVICE_NAME = 'Web 测试设备';

const ERROR_MESSAGES = {
  invalid_license: '授权码或邮箱不正确，请确认授权码与当前登录账号邮箱一致。',
  device_limit: '该授权已绑定 2 台设备，请先解除其中一台设备的绑定。',
  device_inactive: '本设备未激活或已解绑，请重新激活。',
  license_revoked: '该授权已被吊销，无法继续使用。',
  rate_limited: '请求过于频繁，请稍后重试。',
  invalid_request: '请求参数有误，请检查输入内容。',
  license_service_unavailable: '授权服务暂不可用，请稍后重试。',
  unauthorized: '请先登录。',
  not_found: '请求的内容不存在。',
  method_not_allowed: '请求方法不支持。',
};

// ---------- DOM 引用 ----------
const globalError = document.getElementById('global-error');
const globalSuccess = document.getElementById('global-success');

const productNameEl = document.getElementById('product-name');
const productPriceEl = document.getElementById('product-price');

const authView = document.getElementById('auth-view');
const emailInput = document.getElementById('email-input');
const loginBtn = document.getElementById('login-btn');
const authError = document.getElementById('auth-error');

const appView = document.getElementById('app-view');
const accountEmail = document.getElementById('account-email');
const logoutBtn = document.getElementById('logout-btn');

const purchaseProductName = document.getElementById('purchase-product-name');
const purchasePrice = document.getElementById('purchase-price');
const buyBtn = document.getElementById('buy-btn');
const purchaseOrder = document.getElementById('purchase-order');

const ordersLoading = document.getElementById('orders-loading');
const ordersEmpty = document.getElementById('orders-empty');
const ordersList = document.getElementById('orders-list');

const licenseEmail = document.getElementById('license-email');
const licenseKeyInput = document.getElementById('license-key-input');
const deviceNameInput = document.getElementById('device-name-input');
const deviceIdInput = document.getElementById('device-id-input');
const newDeviceBtn = document.getElementById('new-device-btn');
const activateBtn = document.getElementById('activate-btn');
const validateBtn = document.getElementById('validate-btn');
const deactivateBtn = document.getElementById('deactivate-btn');
const licenseError = document.getElementById('license-error');
const licenseResult = document.getElementById('license-result');
const licenseSuccess = document.getElementById('license-success');
const tokenSection = document.getElementById('token-section');
const tokenCopyBtn = document.getElementById('token-copy-btn');
const tokenDisplay = document.getElementById('token-display');
const payloadList = document.getElementById('payload-list');
const devicesSection = document.getElementById('devices-section');
const devicesSummary = document.getElementById('devices-summary');
const devicesList = document.getElementById('devices-list');

const state = {
  customer: null,
  orders: [],
  currentOrder: null,
  lastToken: '',
  busy: false,
};

// ---------- 基础工具 ----------
function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatTime(iso) {
  if (typeof iso !== 'string' || iso.trim() === '') return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function formatMillis(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  return formatTime(new Date(ms).toISOString());
}

function formatPrice(cents) {
  const value = typeof cents === 'number' && Number.isFinite(cents) ? cents : 0;
  return `¥${(value / 100).toFixed(2)}`;
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function truncateToken(token) {
  if (typeof token !== 'string') return '';
  if (token.length <= 64) return token;
  return `${token.slice(0, 36)}…${token.slice(-16)}`;
}

function setGlobalError(message) {
  if (typeof message === 'string' && message.length > 0) {
    globalError.textContent = message;
    globalError.hidden = false;
  } else {
    globalError.textContent = '';
    globalError.hidden = true;
  }
}

function setGlobalSuccess(message) {
  if (typeof message === 'string' && message.length > 0) {
    globalSuccess.textContent = message;
    globalSuccess.hidden = false;
  } else {
    globalSuccess.textContent = '';
    globalSuccess.hidden = true;
  }
}

function setAuthError(message) {
  if (typeof message === 'string' && message.length > 0) {
    authError.textContent = message;
    authError.hidden = false;
  } else {
    authError.textContent = '';
    authError.hidden = true;
  }
}

function setLicenseError(message) {
  if (typeof message === 'string' && message.length > 0) {
    licenseError.textContent = message;
    licenseError.hidden = false;
  } else {
    licenseError.textContent = '';
    licenseError.hidden = true;
  }
}

function describeError(err, fallback) {
  if (err && typeof err.code === 'string' && Object.hasOwn(ERROR_MESSAGES, err.code)) {
    let message = ERROR_MESSAGES[err.code];
    if (
      err.code === 'device_limit' &&
      err.data &&
      typeof err.data.maxDevices === 'number'
    ) {
      message = `该授权已绑定最多 ${err.data.maxDevices} 台设备，请先解除其中一台设备的绑定。`;
    }
    return message;
  }
  if (err && typeof err.message === 'string' && err.message.length > 0) return err.message;
  return fallback;
}

// ---------- API 请求 ----------
async function api(path, options) {
  const opts = options || {};
  const init = {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    headers: {},
  };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  let response;
  try {
    response = await fetch(path, init);
  } catch {
    const error = new Error('网络请求失败，请检查网络后重试。');
    error.code = 'network_error';
    error.status = 0;
    throw error;
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = new Error(
      data && typeof data.message === 'string' && data.message.length > 0
        ? data.message
        : `请求失败（HTTP ${response.status}）`,
    );
    error.code = data && typeof data.code === 'string' ? data.code : 'http_error';
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

// ---------- 复制 ----------
async function copyText(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续尝试兼容方案
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'copy-helper';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function bindCopyButton(button, getText) {
  button.addEventListener('click', async () => {
    if (!button.dataset.originalLabel) {
      button.dataset.originalLabel = button.textContent || '复制';
    }
    const ok = await copyText(getText());
    button.textContent = ok ? '已复制' : '复制失败';
    if (!ok) setGlobalError('复制失败，请手动选择文本复制。');
    window.setTimeout(() => {
      button.textContent = button.dataset.originalLabel || '复制';
    }, 1500);
  });
}

// ---------- 设备 ID ----------
function generateDeviceId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function saveDeviceId(id) {
  try {
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
  } catch {
    // 隐私模式等场景下无法写入 localStorage，忽略即可
  }
}

function loadOrCreateDeviceId() {
  try {
    const saved = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (typeof saved === 'string' && saved.trim().length > 0) return saved.trim();
  } catch {
    // 忽略读取失败
  }
  const id = generateDeviceId();
  saveDeviceId(id);
  return id;
}

// ---------- 登录态与视图切换 ----------
function showAuthView() {
  appView.hidden = true;
  authView.hidden = false;
}

function showAppView() {
  authView.hidden = true;
  appView.hidden = false;
}

function clearOrdersUi() {
  ordersList.replaceChildren();
  ordersEmpty.hidden = true;
  ordersLoading.hidden = true;
}

function clearLicenseResult() {
  state.lastToken = '';
  tokenSection.hidden = true;
  devicesSection.hidden = true;
  licenseSuccess.hidden = true;
  licenseSuccess.textContent = '';
  tokenDisplay.textContent = '';
  payloadList.replaceChildren();
  devicesList.replaceChildren();
  devicesSummary.textContent = '';
  licenseResult.hidden = true;
  setLicenseError('');
}

function handleSessionExpired(message) {
  state.customer = null;
  state.orders = [];
  state.currentOrder = null;
  accountEmail.textContent = '—';
  licenseEmail.value = '';
  clearOrdersUi();
  renderPurchaseOrder(null);
  clearLicenseResult();
  showAuthView();
  if (typeof message === 'string' && message.length > 0) setGlobalError(message);
}

function enterApp(customer) {
  state.customer = customer;
  accountEmail.textContent = customer.email;
  licenseEmail.value = customer.email;
  showAppView();
  void loadOrders();
}

async function restoreSession() {
  try {
    const data = await api(API.me);
    if (data && data.customer) {
      enterApp(data.customer);
      return;
    }
    showAuthView();
  } catch (err) {
    if (err && err.status === 401) {
      showAuthView();
      return;
    }
    showAuthView();
    setGlobalError(describeError(err, '初始化失败，请刷新重试。'));
  }
}

async function handleLogin() {
  const email = emailInput.value.trim();
  setAuthError('');
  if (email.length === 0) {
    setAuthError('请输入邮箱。');
    return;
  }
  loginBtn.disabled = true;
  try {
    const data = await api(API.session, { method: 'POST', body: { email } });
    emailInput.value = data.customer.email;
    setGlobalError('');
    setGlobalSuccess(
      data.registered
        ? `注册成功，已自动登录：${data.customer.email}`
        : `登录成功，欢迎回来：${data.customer.email}`,
    );
    enterApp(data.customer);
  } catch (err) {
    setAuthError(describeError(err, '登录失败，请稍后重试。'));
  } finally {
    loginBtn.disabled = false;
  }
}

async function handleLogout() {
  logoutBtn.disabled = true;
  try {
    await api(API.logout, { method: 'POST' });
  } catch {
    // 即使网络失败也在前端回到登录视图
  } finally {
    logoutBtn.disabled = false;
  }
  const previousEmail = state.customer ? state.customer.email : emailInput.value;
  handleSessionExpired('');
  emailInput.value = previousEmail || '';
  licenseKeyInput.value = '';
  setGlobalError('');
  setGlobalSuccess('已退出登录。');
}

// ---------- 订单 ----------
function addMetaItem(container, label, value) {
  const item = createEl('div', 'meta-item');
  item.append(createEl('span', 'meta-label', label), createEl('span', 'meta-value', value));
  container.appendChild(item);
}

function buildKeyRow(order, includeGoActivate) {
  const row = createEl('div', 'key-row');
  row.appendChild(createEl('span', 'key-label', '授权码'));
  const code = createEl('code', 'key-value', order.licenseKey);
  row.appendChild(code);
  const copyBtn = createEl('button', 'btn btn-small', '复制授权码');
  copyBtn.type = 'button';
  bindCopyButton(copyBtn, () => order.licenseKey);
  row.appendChild(copyBtn);
  if (includeGoActivate) {
    const goBtn = createEl('button', 'btn btn-small btn-primary', '去激活设备');
    goBtn.type = 'button';
    goBtn.addEventListener('click', () => fillLicenseKey(order.licenseKey));
    row.appendChild(goBtn);
  }
  return row;
}

function renderOrderCard(order) {
  const card = createEl('article', 'order-card');
  const head = createEl('div', 'order-head');
  head.appendChild(createEl('strong', 'order-no', order.orderNo));
  const paid = order.status === 'paid';
  const badge = createEl('span', `badge ${paid ? 'badge-paid' : 'badge-pending'}`);
  badge.textContent = paid ? '已支付' : '待支付';
  head.appendChild(badge);
  card.appendChild(head);

  const meta = createEl('div', 'order-meta');
  addMetaItem(meta, '金额', formatPrice(order.amountCents));
  addMetaItem(meta, '创建时间', formatTime(order.createdAt));
  addMetaItem(meta, '支付时间', order.paidAt ? formatTime(order.paidAt) : '—');
  addMetaItem(meta, '已绑定设备', `${order.activeDevices} / ${order.maxDevices}`);
  if (order.licenseId) addMetaItem(meta, '授权 ID', order.licenseId);
  card.appendChild(meta);

  if (paid && order.licenseKey) {
    card.appendChild(buildKeyRow(order, true));
  }

  const actions = createEl('div', 'order-actions');
  if (paid) {
    const refreshBtn = createEl('button', 'btn btn-small', '刷新订单状态');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => {
      refreshBtn.disabled = true;
      void loadOrders().finally(() => {
        refreshBtn.disabled = false;
      });
    });
    actions.appendChild(refreshBtn);
  } else {
    const payBtn = createEl('button', 'btn btn-small btn-primary', '继续模拟支付');
    payBtn.type = 'button';
    payBtn.addEventListener('click', () => {
      void payOrder(order.orderNo, payBtn);
    });
    actions.appendChild(payBtn);
  }
  card.appendChild(actions);
  return card;
}

function renderOrders() {
  ordersList.replaceChildren();
  if (state.orders.length === 0) {
    ordersEmpty.hidden = false;
    return;
  }
  ordersEmpty.hidden = true;
  for (const order of state.orders) {
    ordersList.appendChild(renderOrderCard(order));
  }
}

async function loadOrders() {
  if (!state.customer) return;
  ordersLoading.hidden = false;
  try {
    const data = await api(API.orders);
    state.orders = Array.isArray(data.orders) ? data.orders : [];
    renderOrders();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    setGlobalError(describeError(err, '加载订单失败，请稍后重试。'));
  } finally {
    ordersLoading.hidden = true;
  }
}

function renderPurchaseOrder(order) {
  state.currentOrder = order || null;
  purchaseOrder.replaceChildren();
  if (!order) {
    purchaseOrder.hidden = true;
    purchaseOrder.classList.remove('order-highlight-paid');
    return;
  }
  const paid = order.status === 'paid';
  purchaseOrder.hidden = false;
  purchaseOrder.classList.toggle('order-highlight-paid', paid);

  const head = createEl('div', 'order-head');
  head.appendChild(createEl('strong', 'order-no', order.orderNo));
  const badge = createEl('span', `badge ${paid ? 'badge-paid' : 'badge-pending'}`);
  badge.textContent = paid ? '已支付' : '待支付';
  head.appendChild(badge);
  purchaseOrder.appendChild(head);

  if (paid) {
    purchaseOrder.appendChild(
      createEl('p', 'card-desc', `模拟支付成功，授权码已签发（${formatPrice(order.amountCents)}）。`),
    );
    purchaseOrder.appendChild(buildKeyRow(order, true));
  } else {
    purchaseOrder.appendChild(
      createEl(
        'p',
        'card-desc',
        `订单已创建，金额 ${formatPrice(order.amountCents)}。点击下方按钮完成模拟支付，支付后自动签发授权码。`,
      ),
    );
    const payBtn = createEl('button', 'btn btn-primary', '模拟支付并获取授权码');
    payBtn.type = 'button';
    payBtn.addEventListener('click', () => {
      void payOrder(order.orderNo, payBtn);
    });
    purchaseOrder.appendChild(payBtn);
  }
}

async function handleBuy() {
  if (!state.customer) return;
  buyBtn.disabled = true;
  try {
    const data = await api(API.orders, { method: 'POST' });
    renderPurchaseOrder(data.order);
    setGlobalError('');
    setGlobalSuccess(`订单已创建：${data.order.orderNo}，请完成模拟支付。`);
    await loadOrders();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    setGlobalError(describeError(err, '创建订单失败，请稍后重试。'));
  } finally {
    buyBtn.disabled = false;
  }
}

async function payOrder(orderNo, triggerButton) {
  if (triggerButton) triggerButton.disabled = true;
  try {
    const data = await api(`${API.orders}/${encodeURIComponent(orderNo)}/pay`, {
      method: 'POST',
    });
    const order = data.order;
    renderPurchaseOrder(order);
    setGlobalError('');
    setGlobalSuccess(`模拟支付成功，授权码已签发（订单 ${order.orderNo}）。`);
    await loadOrders();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    setGlobalError(describeError(err, '模拟支付失败，请稍后重试。'));
  } finally {
    if (triggerButton) triggerButton.disabled = false;
  }
}

// ---------- 设备激活 ----------
function fillLicenseKey(key) {
  if (typeof key !== 'string' || key.length === 0) return;
  licenseKeyInput.value = key;
  setLicenseError('');
  licenseKeyInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
  licenseKeyInput.focus();
  setGlobalError('');
  setGlobalSuccess('已填入授权码，点击「激活设备」继续。');
}

function decodeTokenPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = window.atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function renderPayload(payload) {
  payloadList.replaceChildren();
  if (!payload || typeof payload !== 'object') return;
  const rows = [
    ['版本 (v)', String(payload.v)],
    ['授权 ID', String(payload.licenseId)],
    ['邮箱', String(payload.email)],
    ['设备 ID', String(payload.deviceId)],
    ['签发时间 (iat)', formatMillis(payload.iat)],
    ['过期时间 (exp)', formatMillis(payload.exp)],
  ];
  for (const [label, value] of rows) {
    payloadList.appendChild(createEl('dt', null, label));
    payloadList.appendChild(createEl('dd', null, value));
  }
}

function renderDevices(devices, maxDevices) {
  devicesList.replaceChildren();
  const list = Array.isArray(devices) ? devices : [];
  const activeCount = list.length;
  const max = typeof maxDevices === 'number' ? maxDevices : 2;
  devicesSummary.textContent = `当前有效设备：${activeCount} / ${max}`;
  if (list.length === 0) {
    devicesList.appendChild(createEl('div', 'state-box', '暂无已激活设备。'));
    return;
  }
  for (const device of list) {
    const current = device.current === true;
    const card = createEl('div', `device-card${current ? ' device-card-current' : ''}`);
    const head = createEl('div', 'device-head');
    head.appendChild(createEl('span', 'device-name', device.deviceName || '未命名设备'));
    if (current) {
      const badge = createEl('span', 'badge badge-current', '当前设备');
      head.appendChild(badge);
    }
    card.appendChild(head);
    const meta = createEl('div', 'device-meta');
    meta.appendChild(createEl('span', null, `设备 ID：${device.deviceId}`));
    meta.appendChild(createEl('span', null, `激活时间：${formatTime(device.activatedAt)}`));
    meta.appendChild(createEl('span', null, `最近活跃：${formatTime(device.lastSeenAt)}`));
    card.appendChild(meta);
    devicesList.appendChild(card);
  }
}

function applyLicenseSuccess(data, message) {
  setLicenseError('');
  licenseResult.hidden = false;
  licenseSuccess.textContent = message;
  licenseSuccess.hidden = false;
  if (data && typeof data.token === 'string' && data.token.length > 0) {
    state.lastToken = data.token;
    tokenSection.hidden = false;
    tokenDisplay.textContent = truncateToken(data.token);
    renderPayload(decodeTokenPayload(data.token));
  } else {
    state.lastToken = '';
    tokenSection.hidden = true;
  }
  if (data && Array.isArray(data.devices)) {
    devicesSection.hidden = false;
    renderDevices(data.devices, data.maxDevices);
  } else {
    devicesSection.hidden = true;
  }
}

function applyLicenseError(err) {
  const message = describeError(err, '操作失败，请稍后重试。');
  setLicenseError(message);
  state.lastToken = '';
  tokenSection.hidden = true;
  licenseSuccess.hidden = true;
  licenseSuccess.textContent = '';
  if (err && err.data && Array.isArray(err.data.devices)) {
    licenseResult.hidden = false;
    devicesSection.hidden = false;
    renderDevices(err.data.devices, err.data.maxDevices);
  } else {
    devicesSection.hidden = true;
    devicesList.replaceChildren();
    licenseResult.hidden = true;
  }
}

function setLicenseBusy(busy) {
  state.busy = busy;
  activateBtn.disabled = busy;
  validateBtn.disabled = busy;
  deactivateBtn.disabled = busy;
}

function readLicenseForm() {
  const licenseKey = licenseKeyInput.value.trim();
  const deviceId = deviceIdInput.value.trim();
  const deviceName = deviceNameInput.value.trim() || DEFAULT_DEVICE_NAME;
  if (licenseKey.length === 0) {
    setLicenseError('请输入授权码。');
    return null;
  }
  if (deviceId.length === 0) {
    setLicenseError('请输入设备 ID。');
    return null;
  }
  return { licenseKey, deviceId, deviceName };
}

async function runLicenseActivate() {
  if (state.busy) return;
  const form = readLicenseForm();
  if (!form) return;
  setLicenseBusy(true);
  setLicenseError('');
  try {
    const data = await api(API.activate, {
      method: 'POST',
      body: {
        licenseKey: form.licenseKey,
        deviceId: form.deviceId,
        deviceName: form.deviceName,
      },
    });
    applyLicenseSuccess(data, '激活成功，已签发授权令牌。');
    setGlobalError('');
    void loadOrders();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    applyLicenseError(err);
  } finally {
    setLicenseBusy(false);
  }
}

async function runLicenseValidate() {
  if (state.busy) return;
  const form = readLicenseForm();
  if (!form) return;
  setLicenseBusy(true);
  setLicenseError('');
  try {
    const data = await api(API.validate, {
      method: 'POST',
      body: { licenseKey: form.licenseKey, deviceId: form.deviceId },
    });
    applyLicenseSuccess(data, '校验成功，授权有效并已换发新令牌。');
    setGlobalError('');
    void loadOrders();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    applyLicenseError(err);
  } finally {
    setLicenseBusy(false);
  }
}

async function runLicenseDeactivate() {
  if (state.busy) return;
  const form = readLicenseForm();
  if (!form) return;
  setLicenseBusy(true);
  setLicenseError('');
  try {
    await api(API.deactivate, {
      method: 'POST',
      body: { licenseKey: form.licenseKey, deviceId: form.deviceId },
    });
    state.lastToken = '';
    tokenSection.hidden = true;
    devicesSection.hidden = true;
    devicesList.replaceChildren();
    payloadList.replaceChildren();
    licenseResult.hidden = false;
    licenseSuccess.textContent = '已解除本设备绑定，设备名额已释放，可重新激活或激活其他设备。';
    licenseSuccess.hidden = false;
    setGlobalError('');
    void loadOrders();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    applyLicenseError(err);
  } finally {
    setLicenseBusy(false);
  }
}

// ---------- 配置与初始化 ----------
async function loadConfig() {
  try {
    const config = await api(API.config);
    const name = config && typeof config.productName === 'string' ? config.productName : '';
    const price = config && typeof config.priceCents === 'number' ? config.priceCents : 9900;
    if (name) {
      productNameEl.textContent = name;
      purchaseProductName.textContent = name;
    }
    productPriceEl.textContent = formatPrice(price);
    purchasePrice.textContent = formatPrice(price);
  } catch {
    // 配置加载失败时保留页面默认文案
  }
}

function bindEvents() {
  loginBtn.addEventListener('click', () => {
    void handleLogin();
  });
  emailInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void handleLogin();
    }
  });

  logoutBtn.addEventListener('click', () => {
    void handleLogout();
  });

  buyBtn.addEventListener('click', () => {
    void handleBuy();
  });

  newDeviceBtn.addEventListener('click', () => {
    const id = generateDeviceId();
    saveDeviceId(id);
    deviceIdInput.value = id;
    setLicenseError('');
    setGlobalError('');
    setGlobalSuccess('已生成新的设备 ID，可用于模拟多设备激活。');
  });

  activateBtn.addEventListener('click', () => {
    void runLicenseActivate();
  });
  validateBtn.addEventListener('click', () => {
    void runLicenseValidate();
  });
  deactivateBtn.addEventListener('click', () => {
    void runLicenseDeactivate();
  });

  bindCopyButton(tokenCopyBtn, () => state.lastToken);
}

function init() {
  deviceIdInput.value = loadOrCreateDeviceId();
  bindEvents();
  void loadConfig();
  void restoreSession();
}

init();