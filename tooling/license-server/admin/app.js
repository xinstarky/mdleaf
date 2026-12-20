'use strict';

const TOKEN_STORAGE_KEY = 'mdleaf.license-admin-token';
const API_URL = '/api/admin/licenses';
const RELEASE_URL = '/api/admin/release';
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

const statTotal = document.getElementById('stat-total');
const statActive = document.getElementById('stat-active');
const statRevoked = document.getElementById('stat-revoked');
const statActiveDevices = document.getElementById('stat-active-devices');
const statTotalDevices = document.getElementById('stat-total-devices');

const searchInput = document.getElementById('search-input');
const statusFilter = document.getElementById('status-filter');
const resultCount = document.getElementById('result-count');
const loadingState = document.getElementById('loading-state');
const emptyState = document.getElementById('empty-state');
const licensesBody = document.getElementById('licenses-body');
const tableWrap = licensesBody.closest('.table-wrap');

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

function setText(element, value) {
  element.textContent = value === null || value === undefined ? '—' : String(value);
}

function setLoginError(message) {
  if (typeof message === 'string' && message.length > 0) {
    loginError.textContent = message;
    loginError.hidden = false;
  } else {
    loginError.textContent = '';
    loginError.hidden = true;
  }
}

function setAppError(message) {
  if (typeof message === 'string' && message.length > 0) {
    appError.textContent = message;
    appError.hidden = false;
  } else {
    appError.textContent = '';
    appError.hidden = true;
  }
}

function setAppNotice(message) {
  if (typeof message === 'string' && message.length > 0) {
    appNotice.textContent = message;
    appNotice.hidden = false;
  } else {
    appNotice.textContent = '';
    appNotice.hidden = true;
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
  setText(statTotal, '—');
  setText(statActive, '—');
  setText(statRevoked, '—');
  setText(statActiveDevices, '—');
  setText(statTotalDevices, '—');
  setText(generatedAtEl, '—');
  licensesBody.replaceChildren();
  resultCount.textContent = '';
  emptyState.hidden = true;
  tableWrap.hidden = false;
  setLoading(false);
  setAppError('');
  setAppNotice('');
}

function makeCell(text, className) {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function makeBadge(text, className) {
  const badge = document.createElement('span');
  badge.className = `badge ${className}`;
  badge.textContent = text;
  return badge;
}

function buildDetailRow(license) {
  const tr = document.createElement('tr');
  tr.className = 'detail-row';
  const td = document.createElement('td');
  td.colSpan = 8;

  const devices = Array.isArray(license.devices) ? license.devices : [];
  if (devices.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'detail-empty';
    empty.textContent = '暂无设备';
    td.appendChild(empty);
    tr.appendChild(td);
    return tr;
  }

  const table = document.createElement('table');
  table.className = 'device-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const headers = ['设备 ID', '设备名称', '激活时间', '最近活跃', '状态', '释放时间'];
  for (const title of headers) {
    const th = document.createElement('th');
    th.textContent = title;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const device of devices) {
    const row = document.createElement('tr');
    row.appendChild(makeCell(device.deviceId, 'mono'));
    row.appendChild(makeCell(device.deviceName === null ? '—' : device.deviceName));
    row.appendChild(makeCell(formatTime(device.activatedAt), 'nowrap'));
    row.appendChild(makeCell(formatTime(device.lastSeenAt), 'nowrap'));

    const statusCell = document.createElement('td');
    const released = device.releasedAt !== null && device.releasedAt !== undefined;
    statusCell.appendChild(
      released ? makeBadge('已释放', 'badge-released') : makeBadge('有效', 'badge-active'),
    );
    row.appendChild(statusCell);
    row.appendChild(makeCell(released ? formatTime(device.releasedAt) : '—', 'nowrap'));
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  td.appendChild(table);
  tr.appendChild(td);
  return tr;
}

function buildLicenseRow(license) {
  const tr = document.createElement('tr');
  tr.appendChild(makeCell(license.id, 'mono'));
  tr.appendChild(makeCell(license.email));
  const statusCell = document.createElement('td');
  const isActive = license.status === 'active';
  statusCell.appendChild(
    isActive ? makeBadge('有效', 'badge-active') : makeBadge('已吊销', 'badge-revoked'),
  );
  tr.appendChild(statusCell);
  tr.appendChild(makeCell(license.note === null ? '—' : license.note));
  tr.appendChild(makeCell(`${license.activeDevices} / ${license.totalDevices}`, 'nowrap'));
  tr.appendChild(makeCell(formatTime(license.createdAt), 'nowrap'));
  tr.appendChild(makeCell(formatTime(license.revokedAt), 'nowrap'));

  const actionCell = document.createElement('td');
  const expanded = state.expanded.has(license.id);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn btn-small';
  toggle.textContent = expanded ? '收起' : '查看设备';
  toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  toggle.addEventListener('click', () => {
    if (state.expanded.has(license.id)) {
      state.expanded.delete(license.id);
    } else {
      state.expanded.add(license.id);
    }
    renderList();
  });
  actionCell.appendChild(toggle);
  tr.appendChild(actionCell);
  return tr;
}

function renderList() {
  const data = state.data;
  const licenses = data && Array.isArray(data.licenses) ? data.licenses : [];
  licensesBody.replaceChildren();
  for (const license of licenses) {
    licensesBody.appendChild(buildLicenseRow(license));
    if (state.expanded.has(license.id)) {
      licensesBody.appendChild(buildDetailRow(license));
    }
  }
  resultCount.textContent = `共 ${licenses.length} 条`;
  const isEmpty = licenses.length === 0;
  emptyState.hidden = !isEmpty;
  tableWrap.hidden = isEmpty;
}

function render(data) {
  const stats = data && typeof data.stats === 'object' && data.stats !== null ? data.stats : {};
  setText(statTotal, stats.totalLicenses);
  setText(statActive, stats.activeLicenses);
  setText(statRevoked, stats.revokedLicenses);
  setText(statActiveDevices, stats.activeDevices);
  setText(statTotalDevices, stats.totalDevices);
  setText(generatedAtEl, formatTime(data.generatedAt));
  setAppError('');
  renderList();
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
  state.expanded.clear();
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
  if (statusFilter.value !== '') params.set('status', statusFilter.value);
  const query = params.toString();
  const url = query === '' ? API_URL : `${API_URL}?${query}`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${state.token}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (state.controller !== controller) return;
    if (!response.ok) {
      const detail = await readErrorMessage(response);
      if (response.status === 401) {
        handleAuthError('管理员令牌无效');
        return;
      }
      if (response.status === 503) {
        handleAuthError('后台未启用，请在服务端设置 LICENSE_ADMIN_TOKEN');
        return;
      }
      setAppError(`请求失败（HTTP ${response.status}）：${detail}`);
      return;
    }
    const data = await response.json();
    if (state.controller !== controller) return;
    state.data = data;
    render(data);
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
        handleAuthError('管理员令牌无效');
        return;
      }
      if (response.status === 503) {
        handleAuthError('后台未启用，请在服务端设置 LICENSE_ADMIN_TOKEN');
        return;
      }
      const detail = await readErrorMessage(response);
      setAppError(`操作失败（HTTP ${response.status}）：${detail}`);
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
    setAppError(`操作失败：${message}`);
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
  state.expanded.clear();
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
  } catch {
    // 忽略存储不可用
  }
  tokenInput.value = '';
  searchInput.value = '';
  statusFilter.value = '';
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
statusFilter.addEventListener('change', () => {
  void loadData();
});

releaseBtn.addEventListener('click', () => {
  if (releaseBtn.disabled) return;
  const email = releaseEmail.value.trim();
  if (email === '') {
    setAppError('请输入要解除设备绑定的邮箱');
    releaseEmail.focus();
    return;
  }
  if (state.releaseConfirmTimer === null) {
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