'use strict';

const TOKEN_STORAGE_KEY = 'mdleaf.shop-admin-token';
const EXPANDED_STORAGE_KEY = 'mdleaf.shop-admin-expanded';
const DATA_URL = '/shop/api/admin/data';
const RELEASE_URL = '/shop/api/admin/release';
const AUDIT_URL = '/shop/api/admin/audit';
const SEARCH_DEBOUNCE_MS = 250;
const RELEASE_CONFIRM_MS = 4000;

const loginView = document.getElementById('login-view');
const appView = document.getElementById('app-view');
const tokenInput = document.getElementById('token-input');
const loginBtn = document.getElementById('login-btn');
const loginError = document.getElementById('login-error');

const refreshBtn = document.getElementById('refresh-btn');
const logoutBtn = document.getElementById('logout-btn');
const generatedAtEl = document.getElementById('generated-at');
const appError = document.getElementById('app-error');
const appNotice = document.getElementById('app-notice');
const releaseEmail = document.getElementById('release-email');
const releaseBtn = document.getElementById('release-btn');
const releaseError = document.getElementById('release-error');

const statCustomers = document.getElementById('stat-customers');
const statOrders = document.getElementById('stat-orders');
const statPaidOrders = document.getElementById('stat-paid-orders');
const statPendingOrders = document.getElementById('stat-pending-orders');
const statRevenue = document.getElementById('stat-revenue');
const statActiveDevices = document.getElementById('stat-active-devices');
const statTotalDevices = document.getElementById('stat-total-devices');

const searchInput = document.getElementById('search-input');
const orderStatusFilter = document.getElementById('order-status-filter');
const resultCount = document.getElementById('result-count');
const loadingState = document.getElementById('loading-state');
const emptyState = document.getElementById('empty-state');
const usersList = document.getElementById('users-list');

const auditSearchInput = document.getElementById('audit-search-input');
const auditCount = document.getElementById('audit-count');
const auditLoading = document.getElementById('audit-loading');
const auditEmpty = document.getElementById('audit-empty');
const auditList = document.getElementById('audit-list');

const state = {
  token: '',
  data: null,
  expanded: new Set(),
  controller: null,
  debounceTimer: null,
  releaseConfirmTimer: null,
};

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

function setText(element, value) {
  element.textContent = value === null || value === undefined ? '—' : String(value);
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

function setLoginError(message) {
  setAlert(loginError, message);
}

function setAppError(message) {
  setAlert(appError, message);
}

function setAppNotice(message) {
  setAlert(appNotice, message);
}

function setReleaseError(message) {
  setAlert(releaseError, message);
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function saveExpanded() {
  try {
    sessionStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...state.expanded]));
  } catch {
    // sessionStorage 不可用时忽略
  }
}

function loadExpanded() {
  try {
    const raw = sessionStorage.getItem(EXPANDED_STORAGE_KEY);
    if (typeof raw !== 'string' || raw.length === 0) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item.length > 0) state.expanded.add(item);
      }
    }
  } catch {
    // 忽略读取或解析失败
  }
}

function resetReleaseConfirm() {
  if (state.releaseConfirmTimer !== null) {
    clearTimeout(state.releaseConfirmTimer);
    state.releaseConfirmTimer = null;
  }
  releaseBtn.textContent = '解除绑定';
  releaseBtn.classList.remove('btn-confirm');
}

function setLoading(loading) {
  loadingState.hidden = !loading;
  refreshBtn.disabled = loading;
}

function showLoginView() {
  appView.hidden = true;
  loginView.hidden = false;
}

function showAppView() {
  loginView.hidden = true;
  appView.hidden = false;
}

function clearData() {
  setText(statCustomers, '—');
  setText(statOrders, '—');
  setText(statPaidOrders, '—');
  setText(statPendingOrders, '—');
  setText(statRevenue, '—');
  setText(statActiveDevices, '—');
  setText(statTotalDevices, '—');
  setText(generatedAtEl, '—');
  usersList.replaceChildren();
  resultCount.textContent = '';
  emptyState.hidden = true;
  loadingState.hidden = true;
  auditList.replaceChildren();
  auditCount.textContent = '';
  auditLoading.hidden = true;
  auditEmpty.hidden = true;
  setAppError('');
  setAppNotice('');
  setReleaseError('');
}

function makeBadge(text, className) {
  return createEl('span', `badge ${className}`, text);
}

function makeMetaItem(label, value, mono) {
  const item = createEl('div', 'meta-item');
  item.appendChild(createEl('span', 'meta-label', label));
  item.appendChild(createEl('span', mono ? 'meta-value mono' : 'meta-value', value));
  return item;
}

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
    window.setTimeout(() => {
      button.textContent = button.dataset.originalLabel || '复制';
    }, 1500);
  });
}

function buildDevicesTable(devices) {
  const list = Array.isArray(devices) ? devices : [];
  if (list.length === 0) {
    return createEl('p', 'detail-empty', '暂无设备激活记录');
  }
  const wrap = createEl('div', 'table-wrap');
  const table = createEl('table', 'device-table');
  const thead = createEl('thead');
  const headRow = createEl('tr');
  const headers = ['设备 ID', '设备名称', '激活时间', '最近活跃', '状态', '释放时间'];
  for (const title of headers) {
    headRow.appendChild(createEl('th', null, title));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = createEl('tbody');
  for (const device of list) {
    const row = createEl('tr');
    const rawDeviceId = device && typeof device.deviceId === 'string' ? device.deviceId : '';
    const deviceName =
      device && typeof device.deviceName === 'string' && device.deviceName.length > 0
        ? device.deviceName
        : '—';
    const activatedAt = device ? formatTime(device.activatedAt) : '—';
    const lastSeenAt = device ? formatTime(device.lastSeenAt) : '—';
    const releasedAt = device && device.releasedAt ? device.releasedAt : null;

    const deviceIdCell = createEl('td');
    const deviceIdWrap = createEl('div', 'device-id-cell');
    deviceIdWrap.appendChild(createEl('code', 'device-id-value', rawDeviceId || '—'));
    if (rawDeviceId.length > 0) {
      const copyIdBtn = createEl('button', 'btn btn-small', '复制 ID');
      copyIdBtn.type = 'button';
      bindCopyButton(copyIdBtn, () => rawDeviceId);
      deviceIdWrap.appendChild(copyIdBtn);
    }
    deviceIdCell.appendChild(deviceIdWrap);
    row.appendChild(deviceIdCell);
    row.appendChild(makeCell(deviceName));
    row.appendChild(makeCell(activatedAt, 'nowrap'));
    row.appendChild(makeCell(lastSeenAt, 'nowrap'));
    const statusCell = createEl('td');
    statusCell.appendChild(
      releasedAt === null
        ? makeBadge('有效', 'badge-active')
        : makeBadge('已释放', 'badge-released'),
    );
    row.appendChild(statusCell);
    row.appendChild(makeCell(releasedAt === null ? '—' : formatTime(releasedAt), 'nowrap'));
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function makeCell(text, className) {
  return createEl('td', className || null, text);
}

function buildOrderCard(order) {
  const card = createEl('article', 'order-card');
  const paid = order && order.status === 'paid';

  const head = createEl('div', 'order-head');
  const orderNo = order && typeof order.orderNo === 'string' ? order.orderNo : '—';
  head.appendChild(createEl('strong', 'order-no', orderNo));
  head.appendChild(
    paid ? makeBadge('已支付', 'badge-paid') : makeBadge('待支付', 'badge-pending'),
  );
  head.appendChild(
    createEl(
      'span',
      'order-amount',
      formatPrice(order && typeof order.amountCents === 'number' ? order.amountCents : 0),
    ),
  );
  card.appendChild(head);

  const meta = createEl('div', 'order-meta');
  meta.appendChild(makeMetaItem('创建时间', formatTime(order && order.createdAt)));
  meta.appendChild(makeMetaItem('支付时间', order && order.paidAt ? formatTime(order.paidAt) : '—'));
  meta.appendChild(
    makeMetaItem(
      '授权 ID',
      order && typeof order.licenseId === 'string' && order.licenseId.length > 0
        ? order.licenseId
        : '—',
      true,
    ),
  );
  let licenseStatusText = '—';
  let licenseBadgeClass = '';
  if (order && order.licenseStatus === 'active') {
    licenseStatusText = '有效';
    licenseBadgeClass = 'badge-active';
  } else if (order && order.licenseStatus === 'revoked') {
    licenseStatusText = '已吊销';
    licenseBadgeClass = 'badge-revoked';
  }
  const licenseStatusItem = createEl('div', 'meta-item');
  licenseStatusItem.appendChild(createEl('span', 'meta-label', '授权状态'));
  if (licenseBadgeClass !== '') {
    licenseStatusItem.appendChild(makeBadge(licenseStatusText, licenseBadgeClass));
  } else {
    licenseStatusItem.appendChild(createEl('span', 'meta-value', licenseStatusText));
  }
  meta.appendChild(licenseStatusItem);
  const activeDevices = order && typeof order.activeDevices === 'number' ? order.activeDevices : 0;
  const totalDevices = order && typeof order.totalDevices === 'number' ? order.totalDevices : 0;
  meta.appendChild(makeMetaItem('设备（有效 / 总）', `${activeDevices} / ${totalDevices}`));
  card.appendChild(meta);

  const keyRow = createEl('div', 'key-row');
  keyRow.appendChild(createEl('span', 'key-label', '授权码'));
  const licenseKey =
    paid && order && typeof order.licenseKey === 'string' && order.licenseKey.length > 0
      ? order.licenseKey
      : null;
  if (licenseKey !== null) {
    keyRow.appendChild(createEl('code', 'key-value', licenseKey));
    const copyBtn = createEl('button', 'btn btn-small', '复制授权码');
    copyBtn.type = 'button';
    bindCopyButton(copyBtn, () => licenseKey);
    keyRow.appendChild(copyBtn);
  } else {
    keyRow.appendChild(createEl('span', 'key-empty', '—'));
  }
  card.appendChild(keyRow);

  const devicesBlock = createEl('div', 'order-devices');
  devicesBlock.appendChild(createEl('h4', 'order-devices-title', '设备激活记录'));
  devicesBlock.appendChild(buildDevicesTable(order && order.devices));
  card.appendChild(devicesBlock);

  return card;
}

function buildUserCard(customer) {
  const email = customer && typeof customer.email === 'string' ? customer.email : '';
  const orders = customer && Array.isArray(customer.orders) ? customer.orders : [];
  const paidCount = orders.filter((order) => order && order.status === 'paid').length;
  const activeDevices = orders.reduce(
    (sum, order) =>
      sum + (order && typeof order.activeDevices === 'number' ? order.activeDevices : 0),
    0,
  );
  const expanded = state.expanded.has(email);

  const card = createEl('article', 'user-card');
  const head = createEl('div', 'user-head');

  const main = createEl('div', 'user-main');
  main.appendChild(createEl('strong', 'user-email', email || '—'));
  const metaText = `注册时间：${formatTime(customer && customer.createdAt)} · 订单 ${orders.length}（已支付 ${paidCount}） · 当前有效设备 ${activeDevices}`;
  main.appendChild(createEl('span', 'user-meta', metaText));
  head.appendChild(main);

  const toggle = createEl('button', 'btn btn-small', expanded ? '收起订单' : '展开订单');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  toggle.addEventListener('click', () => {
    if (state.expanded.has(email)) {
      state.expanded.delete(email);
    } else {
      state.expanded.add(email);
    }
    saveExpanded();
    renderUsers();
  });
  head.appendChild(toggle);
  card.appendChild(head);

  if (expanded) {
    const ordersBox = createEl('div', 'user-orders');
    if (orders.length === 0) {
      ordersBox.appendChild(createEl('p', 'detail-empty', '该用户暂无订单'));
    } else {
      for (const order of orders) {
        ordersBox.appendChild(buildOrderCard(order));
      }
    }
    card.appendChild(ordersBox);
  }
  return card;
}

function renderAudit(logs) {
  const list = Array.isArray(logs) ? logs : [];
  auditList.replaceChildren();
  auditCount.textContent = `共 ${list.length} 条`;
  auditEmpty.hidden = list.length > 0;
  if (list.length === 0) {
    auditEmpty.textContent = '暂无审计日志';
    return;
  }
  for (const log of list) {
    const row = createEl('div', 'audit-row');
    const time = createEl('span', 'audit-time', formatTime(log && log.createdAt));
    const action = createEl('span', 'audit-action', log && log.action ? log.action : '—');
    const detail = createEl('div', 'audit-detail');
    const parts = [];
    if (log && typeof log.email === 'string' && log.email.length > 0) parts.push(log.email);
    if (log && typeof log.ip === 'string' && log.ip.length > 0) parts.push(log.ip);
    if (log && typeof log.detail === 'string' && log.detail.length > 0) parts.push(log.detail);
    detail.textContent = parts.length > 0 ? parts.join(' · ') : '—';
    row.append(time, action, detail);
    auditList.appendChild(row);
  }
}

async function loadAudit() {
  if (state.token === '') return;
  const params = new URLSearchParams();
  params.set('limit', '100');
  const q = auditSearchInput.value.trim();
  if (q !== '') params.set('q', q);
  auditLoading.hidden = false;
  try {
    const response = await fetch(`${AUDIT_URL}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${state.token}` },
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 401) {
        await response.text();
        handleAuthError('令牌无效，请重新输入管理员令牌');
        return;
      }
      if (response.status === 503) {
        await response.text();
        handleAuthError('后台未启用，请在服务端设置 SHOP_ADMIN_TOKEN');
        return;
      }
      await response.text();
      auditEmpty.textContent = '审计日志加载失败';
      auditEmpty.hidden = false;
      auditList.replaceChildren();
      auditCount.textContent = '';
      return;
    }
    const data = await response.json();
    renderAudit(data && Array.isArray(data.logs) ? data.logs : []);
  } catch {
    auditEmpty.textContent = '审计日志加载失败';
    auditEmpty.hidden = false;
  } finally {
    auditLoading.hidden = true;
  }
}

function renderUsers() {
  const data = state.data;
  const customers = data && Array.isArray(data.customers) ? data.customers : [];
  usersList.replaceChildren();
  for (const customer of customers) {
    usersList.appendChild(buildUserCard(customer));
  }
  const totalOrders = customers.reduce(
    (sum, customer) => sum + (Array.isArray(customer.orders) ? customer.orders.length : 0),
    0,
  );
  resultCount.textContent = `共 ${customers.length} 位用户 / ${totalOrders} 笔订单`;
  const isEmpty = customers.length === 0;
  emptyState.hidden = !isEmpty;
  usersList.hidden = isEmpty;
}

function render(data) {
  const stats = data && typeof data.stats === 'object' && data.stats !== null ? data.stats : {};
  setText(statCustomers, stats.customers);
  setText(statOrders, stats.orders);
  setText(statPaidOrders, stats.paidOrders);
  setText(statPendingOrders, stats.pendingOrders);
  setText(statRevenue, formatPrice(stats.revenueCents));
  setText(statActiveDevices, stats.activeDevices);
  setText(statTotalDevices, stats.totalDevices);
  setText(generatedAtEl, formatTime(data && data.generatedAt));
  renderUsers();
}

async function readErrorMessage(response) {
  try {
    const data = await response.json();
    if (data && typeof data === 'object') {
      const code = typeof data.code === 'string' ? data.code : '';
      const message = typeof data.message === 'string' ? data.message : '';
      if (message && code) return `${message}（${code}）`;
      if (message) return message;
      if (code) return code;
    }
  } catch {
    // 响应体不是 JSON 时退回状态码描述
  }
  return `HTTP ${response.status}`;
}

function handleAuthError(message) {
  if (state.controller) {
    state.controller.abort();
    state.controller = null;
  }
  resetReleaseConfirm();
  releaseEmail.value = '';
  state.token = '';
  state.data = null;
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // sessionStorage 不可用时忽略
  }
  setLoading(false);
  clearData();
  setLoginError(message);
  showLoginView();
  tokenInput.value = '';
  tokenInput.focus();
}

async function loadData() {
  if (state.token === '') return;
  if (state.controller) state.controller.abort();
  const controller = new AbortController();
  state.controller = controller;
  setLoading(true);
  setAppError('');
  setAppNotice('');

  const params = new URLSearchParams();
  const q = searchInput.value.trim();
  if (q !== '') params.set('q', q);
  if (orderStatusFilter.value !== '') params.set('orderStatus', orderStatusFilter.value);
  const query = params.toString();
  const url = query === '' ? DATA_URL : `${DATA_URL}?${query}`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${state.token}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (state.controller !== controller) return;
    if (!response.ok) {
      if (response.status === 401) {
        await response.text();
        handleAuthError('令牌无效，请重新输入管理员令牌');
        return;
      }
      if (response.status === 503) {
        await response.text();
        handleAuthError('后台未启用，请在服务端设置 SHOP_ADMIN_TOKEN');
        return;
      }
      const detail = await readErrorMessage(response);
      setAppError(`请求失败（HTTP ${response.status}）：${detail}`);
      return;
    }
    const data = await response.json();
    if (state.controller !== controller) return;
    state.data = data;
    render(data);
    void loadAudit();
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    if (state.controller !== controller) return;
    const message = error instanceof Error ? error.message : String(error);
    setAppError(`请求失败：${message}`);
  } finally {
    if (state.controller === controller) {
      state.controller = null;
      setLoading(false);
    }
  }
}

async function submitRelease(email) {
  releaseBtn.disabled = true;
  setAppError('');
  setAppNotice('');
  setReleaseError('');
  try {
    const response = await fetch(RELEASE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${state.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email }),
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 401) {
        await response.text();
        handleAuthError('令牌无效，请重新输入管理员令牌');
        return;
      }
      if (response.status === 503) {
        await response.text();
        handleAuthError('后台未启用，请在服务端设置 SHOP_ADMIN_TOKEN');
        return;
      }
      const detail = await readErrorMessage(response);
      setReleaseError(`操作失败（HTTP ${response.status}）：${detail}`);
      return;
    }
    const result = await response.json();
    const released =
      result && typeof result.released === 'number' && Number.isFinite(result.released)
        ? result.released
        : 0;
    const notice = `已解除该邮箱下 ${released} 台设备的绑定`;
    await loadData();
    if (state.token !== '') {
      setAppNotice(notice);
      releaseEmail.value = '';
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setReleaseError(`操作失败：${message}`);
  } finally {
    releaseBtn.disabled = false;
    resetReleaseConfirm();
  }
}

function attemptLogin() {
  const value = tokenInput.value.trim();
  if (value === '') {
    setLoginError('请输入管理员令牌');
    tokenInput.focus();
    return;
  }
  state.token = value;
  state.data = null;
  try {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, value);
  } catch {
    // sessionStorage 不可用时仍允许本次使用
  }
  setLoginError('');
  clearData();
  showAppView();
  void loadData();
}

function logout() {
  if (state.controller) {
    state.controller.abort();
    state.controller = null;
  }
  if (state.debounceTimer !== null) {
    clearTimeout(state.debounceTimer);
    state.debounceTimer = null;
  }
  resetReleaseConfirm();
  releaseEmail.value = '';
  state.token = '';
  state.data = null;
  state.expanded.clear();
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(EXPANDED_STORAGE_KEY);
  } catch {
    // 忽略存储不可用
  }
  tokenInput.value = '';
  searchInput.value = '';
  orderStatusFilter.value = '';
  auditSearchInput.value = '';
  setLoginError('');
  clearData();
  showLoginView();
  tokenInput.focus();
}

loginBtn.addEventListener('click', attemptLogin);
tokenInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    attemptLogin();
  }
});
refreshBtn.addEventListener('click', () => {
  void loadData();
});
logoutBtn.addEventListener('click', logout);

searchInput.addEventListener('input', () => {
  if (state.debounceTimer !== null) clearTimeout(state.debounceTimer);
  state.debounceTimer = setTimeout(() => {
    state.debounceTimer = null;
    void loadData();
  }, SEARCH_DEBOUNCE_MS);
});
searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (state.debounceTimer !== null) {
      clearTimeout(state.debounceTimer);
      state.debounceTimer = null;
    }
    void loadData();
  }
});
orderStatusFilter.addEventListener('change', () => {
  void loadData();
});
auditSearchInput.addEventListener('change', () => {
  void loadAudit();
});
auditSearchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void loadAudit();
  }
});

releaseBtn.addEventListener('click', () => {
  if (releaseBtn.disabled) return;
  const email = releaseEmail.value.trim();
  if (email === '') {
    setReleaseError('请输入要解除设备绑定的邮箱');
    releaseEmail.focus();
    return;
  }
  if (state.releaseConfirmTimer === null) {
    setReleaseError('');
    releaseBtn.textContent = '确认解除绑定';
    releaseBtn.classList.add('btn-confirm');
    state.releaseConfirmTimer = setTimeout(() => {
      resetReleaseConfirm();
    }, RELEASE_CONFIRM_MS);
    return;
  }
  resetReleaseConfirm();
  void submitRelease(email);
});
releaseEmail.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    releaseBtn.click();
  }
});

function init() {
  loadExpanded();
  let saved = '';
  try {
    saved = sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    saved = '';
  }
  saved = saved.trim();
  if (saved !== '') {
    state.token = saved;
    showAppView();
    void loadData();
  } else {
    showLoginView();
  }
}

init();