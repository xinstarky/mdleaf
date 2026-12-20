'use strict';

const API = {
  config: '/shop/api/config',
  session: '/shop/api/session',
  logout: '/shop/api/logout',
  me: '/shop/api/me',
  orders: '/shop/api/orders',
  devices: '/shop/api/devices',
  unbind: '/shop/api/devices/unbind',
};

const ACTIVATION_HINT =
  '授权码已签发，请在 Mdleaf 桌面端 设置 → 许可 输入购买邮箱与授权码完成激活。';
const UNBIND_CONFIRM_MS = 4000;

const ERROR_MESSAGES = {
  rate_limited: '请求过于频繁，请稍后重试。',
  invalid_request: '请求参数有误，请检查输入内容。',
  unauthorized: '请先登录。',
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

const devicesLoading = document.getElementById('devices-loading');
const devicesError = document.getElementById('devices-error');
const devicesSuccess = document.getElementById('devices-success');
const devicesEmpty = document.getElementById('devices-empty');
const devicesList = document.getElementById('devices-list');

const state = {
  customer: null,
  orders: [],
  currentOrder: null,
  maxDevices: 2,
  licenses: [],
  unbindConfirmButton: null,
  unbindConfirmTimer: null,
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

function setAlert(element, message) {
  if (typeof message === 'string' && message.length > 0) {
    element.textContent = message;
    element.hidden = false;
  } else {
    element.textContent = '';
    element.hidden = true;
  }
}

function setGlobalError(message) {
  setAlert(globalError, message);
}

function setGlobalSuccess(message) {
  setAlert(globalSuccess, message);
}

function setAuthError(message) {
  setAlert(authError, message);
}

function setDevicesError(message) {
  setAlert(devicesError, message);
}

function setDevicesSuccess(message) {
  setAlert(devicesSuccess, message);
}

function describeError(err, fallback) {
  if (err && typeof err.code === 'string' && Object.hasOwn(ERROR_MESSAGES, err.code)) {
    return ERROR_MESSAGES[err.code];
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

function resetUnbindConfirm() {
  if (state.unbindConfirmTimer !== null) {
    clearTimeout(state.unbindConfirmTimer);
    state.unbindConfirmTimer = null;
  }
  if (state.unbindConfirmButton) {
    state.unbindConfirmButton.textContent = '解除绑定';
    state.unbindConfirmButton.classList.remove('btn-confirm');
    state.unbindConfirmButton = null;
  }
}

function clearDevicesUi() {
  resetUnbindConfirm();
  devicesList.replaceChildren();
  devicesEmpty.hidden = true;
  devicesLoading.hidden = true;
  setDevicesError('');
  setDevicesSuccess('');
}

function handleSessionExpired(message) {
  state.customer = null;
  state.orders = [];
  state.currentOrder = null;
  state.licenses = [];
  accountEmail.textContent = '—';
  clearOrdersUi();
  clearDevicesUi();
  renderPurchaseOrder(null);
  showAuthView();
  if (typeof message === 'string' && message.length > 0) setGlobalError(message);
}

function enterApp(customer) {
  state.customer = customer;
  accountEmail.textContent = customer.email;
  showAppView();
  void loadOrders();
  void loadDevices();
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
  setGlobalError('');
  setGlobalSuccess('已退出登录。');
}

// ---------- 订单 ----------
function addMetaItem(container, label, value) {
  const item = createEl('div', 'meta-item');
  item.append(createEl('span', 'meta-label', label), createEl('span', 'meta-value', value));
  container.appendChild(item);
}

function buildKeyRow(order) {
  const row = createEl('div', 'key-row');
  row.appendChild(createEl('span', 'key-label', '授权码'));
  row.appendChild(createEl('code', 'key-value', order.licenseKey));
  const copyBtn = createEl('button', 'btn btn-small', '复制授权码');
  copyBtn.type = 'button';
  bindCopyButton(copyBtn, () => order.licenseKey);
  row.appendChild(copyBtn);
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
  if (order.licenseId) addMetaItem(meta, '授权 ID', order.licenseId);
  card.appendChild(meta);

  if (paid && order.licenseKey) {
    card.appendChild(buildKeyRow(order));
    card.appendChild(createEl('p', 'card-desc', ACTIVATION_HINT));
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
    purchaseOrder.appendChild(buildKeyRow(order));
    purchaseOrder.appendChild(createEl('p', 'card-desc', ACTIVATION_HINT));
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

// ---------- 我的设备 ----------
function buildDeviceItem(license, device) {
  const item = createEl('article', 'device-item');
  const released = device.releasedAt !== null && device.releasedAt !== undefined;
  const deviceName =
    typeof device.deviceName === 'string' && device.deviceName.length > 0
      ? device.deviceName
      : '未命名设备';
  const rawDeviceId = typeof device.deviceId === 'string' ? device.deviceId : '';
  const licenseId = typeof license.licenseId === 'string' ? license.licenseId : '';

  const head = createEl('div', 'device-item-head');
  head.appendChild(createEl('span', 'device-name', deviceName));
  head.appendChild(
    createEl('span', `badge ${released ? 'badge-released' : 'badge-active'}`, released ? '已释放' : '有效'),
  );
  item.appendChild(head);

  const idRow = createEl('div', 'device-id-row');
  idRow.appendChild(createEl('span', 'device-id-label', '设备 ID'));
  idRow.appendChild(createEl('code', 'device-id-value', rawDeviceId || '—'));
  if (rawDeviceId.length > 0) {
    const copyBtn = createEl('button', 'btn btn-small device-copy-btn', '复制');
    copyBtn.type = 'button';
    bindCopyButton(copyBtn, () => rawDeviceId);
    idRow.appendChild(copyBtn);
  }
  item.appendChild(idRow);

  const meta = createEl('div', 'device-meta-grid');
  meta.appendChild(
    createEl('span', 'device-meta-item', `激活时间：${formatTime(device.activatedAt)}`),
  );
  meta.appendChild(
    createEl('span', 'device-meta-item', `最近活跃：${formatTime(device.lastSeenAt)}`),
  );
  meta.appendChild(
    createEl(
      'span',
      'device-meta-item',
      `释放时间：${released ? formatTime(device.releasedAt) : '—'}`,
    ),
  );
  item.appendChild(meta);

  if (!released && rawDeviceId.length > 0 && licenseId.length > 0) {
    const actions = createEl('div', 'device-actions');
    const unbindBtn = createEl('button', 'btn btn-small btn-danger unbind-btn', '解除绑定');
    unbindBtn.type = 'button';
    unbindBtn.addEventListener('click', () => {
      handleUnbindClick(licenseId, rawDeviceId, unbindBtn);
    });
    actions.appendChild(unbindBtn);
    item.appendChild(actions);
  }
  return item;
}

function buildDeviceLicenseCard(license) {
  const card = createEl('article', 'device-license-card');
  const orderNo = typeof license.orderNo === 'string' && license.orderNo.length > 0 ? license.orderNo : null;
  const licenseId = typeof license.licenseId === 'string' ? license.licenseId : '';
  const identifier = orderNo !== null ? orderNo : licenseId || '—';

  const head = createEl('div', 'device-license-head');
  head.appendChild(createEl('strong', 'license-title', identifier));
  let statusText = '—';
  let statusClass = 'badge-muted';
  if (license.licenseStatus === 'active') {
    statusText = '有效';
    statusClass = 'badge-active';
  } else if (license.licenseStatus === 'revoked') {
    statusText = '已吊销';
    statusClass = 'badge-revoked';
  }
  head.appendChild(createEl('span', `badge ${statusClass}`, statusText));
  const maxDevices =
    typeof state.maxDevices === 'number' && state.maxDevices > 0 ? state.maxDevices : 2;
  const activeDevices = typeof license.activeDevices === 'number' ? license.activeDevices : 0;
  head.appendChild(
    createEl('span', 'license-device-count', `有效设备 ${activeDevices} / ${maxDevices}`),
  );
  card.appendChild(head);

  if (orderNo !== null && licenseId.length > 0) {
    card.appendChild(createEl('p', 'license-meta', `授权 ID：${licenseId}`));
  }

  const devices = Array.isArray(license.devices) ? license.devices : [];
  if (devices.length === 0) {
    card.appendChild(createEl('p', 'state-box', '该授权暂无设备记录'));
    return card;
  }
  const devicesBox = createEl('div', 'device-items');
  for (const device of devices) {
    devicesBox.appendChild(buildDeviceItem(license, device));
  }
  card.appendChild(devicesBox);
  return card;
}

function renderDevices() {
  resetUnbindConfirm();
  devicesList.replaceChildren();
  const licenses = Array.isArray(state.licenses) ? state.licenses : [];
  const totalDevices = licenses.reduce(
    (sum, license) => sum + (Array.isArray(license.devices) ? license.devices.length : 0),
    0,
  );
  if (totalDevices === 0) {
    devicesEmpty.hidden = false;
    devicesList.hidden = true;
    return;
  }
  devicesEmpty.hidden = true;
  devicesList.hidden = false;
  for (const license of licenses) {
    devicesList.appendChild(buildDeviceLicenseCard(license));
  }
}

async function loadDevices() {
  if (!state.customer) return;
  devicesLoading.hidden = false;
  setDevicesError('');
  try {
    const data = await api(API.devices);
    state.maxDevices =
      data && typeof data.maxDevices === 'number' && data.maxDevices > 0 ? data.maxDevices : 2;
    state.licenses = data && Array.isArray(data.licenses) ? data.licenses : [];
    renderDevices();
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    setDevicesError(describeError(err, '加载设备失败，请稍后重试。'));
  } finally {
    devicesLoading.hidden = true;
  }
}

async function submitUnbind(licenseId, deviceId, button) {
  if (button) button.disabled = true;
  setDevicesError('');
  setDevicesSuccess('');
  try {
    const data = await api(API.unbind, { method: 'POST', body: { licenseId, deviceId } });
    const released = data && data.released === true;
    await loadDevices();
    await loadOrders();
    if (state.customer) {
      setDevicesSuccess(released ? '已解除设备绑定，名额已释放' : '该设备已处于解绑状态');
    }
  } catch (err) {
    if (err && err.status === 401) {
      handleSessionExpired('登录已过期，请重新登录。');
      return;
    }
    setDevicesError(describeError(err, '解除设备绑定失败，请稍后重试。'));
  } finally {
    if (button) button.disabled = false;
    resetUnbindConfirm();
  }
}

function handleUnbindClick(licenseId, deviceId, button) {
  if (button.disabled) return;
  if (state.unbindConfirmButton === button) {
    resetUnbindConfirm();
    void submitUnbind(licenseId, deviceId, button);
    return;
  }
  resetUnbindConfirm();
  state.unbindConfirmButton = button;
  button.textContent = '确认解除绑定';
  button.classList.add('btn-confirm');
  state.unbindConfirmTimer = setTimeout(() => {
    resetUnbindConfirm();
  }, UNBIND_CONFIRM_MS);
}

// ---------- 配置与初始化 ----------
async function loadConfig() {
  try {
    const config = await api(API.config);
    const name = config && typeof config.productName === 'string' ? config.productName : '';
    const price = config && typeof config.priceCents === 'number' ? config.priceCents : 2990;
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
}

function init() {
  bindEvents();
  void loadConfig();
  void restoreSession();
}

init();