'use strict';

const STORAGE_KEY = 'mdleaf.license-test.v1';
const DEFAULT_BASE_URL = 'http://127.0.0.1:8787';
const DEFAULT_DEVICE_NAME = 'Windows · Mdleaf';
const MAX_LOG_ENTRIES = 50;
const REQUEST_TIMEOUT_MS = 10_000;

const ERROR_HINTS = {
  invalid_license: '授权码或邮箱不正确，请检查邮箱与授权码。',
  license_revoked: '该授权已被吊销（退款/撤销），无法继续使用。',
  device_limit: '已达最大设备数，先释放设备或换回已绑定设备。',
  rate_limited: '请求过于频繁，已触发限速，请稍后重试（默认每窗口 30 次）。',
  invalid_request: '请求参数缺失或格式错误，请检查邮箱、授权码与设备 ID。',
  device_inactive: '本设备未激活或已释放，请重新激活或换回已绑定设备。',
  not_found: '接口不存在，请检查 Base URL 是否正确。',
  method_not_allowed: '请求方法不受支持。',
  internal_error: '授权服务内部错误，请查看服务端日志。',
};

const els = {
  baseUrl: document.getElementById('base-url'),
  healthBtn: document.getElementById('health-btn'),
  healthResult: document.getElementById('health-result'),
  cliEmail: document.getElementById('cli-email'),
  cliNote: document.getElementById('cli-note'),
  cliCommand: document.getElementById('cli-command'),
  copyCliBtn: document.getElementById('copy-cli-btn'),
  email: document.getElementById('activate-email'),
  key: document.getElementById('activate-key'),
  deviceId: document.getElementById('activate-device-id'),
  generateDeviceBtn: document.getElementById('generate-device-btn'),
  deviceName: document.getElementById('activate-device-name'),
  activateBtn: document.getElementById('activate-btn'),
  activateResult: document.getElementById('activate-result'),
  validateBtn: document.getElementById('validate-btn'),
  deactivateBtn: document.getElementById('deactivate-btn'),
  actionResult: document.getElementById('action-result'),
  tokenStatus: document.getElementById('token-status'),
  tokenDisplay: document.getElementById('token-display'),
  copyTokenBtn: document.getElementById('copy-token-btn'),
  tokenDecoded: document.getElementById('token-decoded'),
  stateDeviceId: document.getElementById('state-device-id'),
  stateEmail: document.getElementById('state-email'),
  stateKey: document.getElementById('state-key'),
  stateTokenStatus: document.getElementById('state-token-status'),
  clearStateBtn: document.getElementById('clear-state-btn'),
  logList: document.getElementById('log-list'),
  clearLogsBtn: document.getElementById('clear-logs-btn'),
};

const logs = [];
const copyTimers = new WeakMap();
let deactivateArmed = false;
let deactivateTimer = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function normalizeBaseUrl(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\/+$/, '');
}

function normalizeEmail(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

function normalizeKey(raw) {
  return String(raw ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function generateDeviceId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // 回退到 getRandomValues 实现
    }
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function createEmptyState() {
  return {
    baseUrl: DEFAULT_BASE_URL,
    email: '',
    key: '',
    deviceId: generateDeviceId(),
    deviceName: DEFAULT_DEVICE_NAME,
    token: '',
    tokenExpiresAt: null,
    licenseId: '',
    tokenStatus: 'none',
  };
}

function loadState() {
  const base = createEmptyState();
  let parsed;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    parsed = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
  if (typeof parsed.baseUrl === 'string') {
    const normalized = normalizeBaseUrl(parsed.baseUrl);
    if (normalized) base.baseUrl = normalized;
  }
  if (typeof parsed.email === 'string') base.email = parsed.email;
  if (typeof parsed.key === 'string') base.key = parsed.key;
  if (typeof parsed.deviceId === 'string' && parsed.deviceId.trim() !== '') {
    base.deviceId = parsed.deviceId.trim();
  }
  if (typeof parsed.deviceName === 'string' && parsed.deviceName.trim() !== '') {
    base.deviceName = parsed.deviceName;
  }
  if (typeof parsed.token === 'string') base.token = parsed.token;
  if (typeof parsed.tokenExpiresAt === 'number' && Number.isFinite(parsed.tokenExpiresAt)) {
    base.tokenExpiresAt = parsed.tokenExpiresAt;
  }
  if (typeof parsed.licenseId === 'string') base.licenseId = parsed.licenseId;
  if (parsed.tokenStatus === 'released') {
    base.tokenStatus = 'released';
  } else if (parsed.tokenStatus === 'active' && base.token) {
    base.tokenStatus = 'active';
  }
  return base;
}

let state = loadState();

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage 不可用（隐私模式/配额）时静默忽略，页面仍可继续使用
  }
}

function formatScalar(value) {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function formatBody(value) {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') return value === '' ? '（空）' : value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatTimestamp(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    if (value === undefined || value === null) return '（缺失）';
    return `（无效）${String(value)}`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return `（无效）${String(value)}`;
  return `${date.toLocaleString('zh-CN', { hour12: false })}（毫秒时间戳 ${value}）`;
}

function formatRemaining(exp) {
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return '—';
  const diff = exp - Date.now();
  const days = (Math.abs(diff) / 86_400_000).toFixed(1);
  return diff > 0 ? `剩余约 ${days} 天` : `已过期约 ${days} 天`;
}

function decodeBase64Url(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) {
    throw new Error('invalid base64url');
  }
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function parseToken(token) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3 || parts[0] !== 'mdlf' || !parts[1] || !parts[2]) {
    return { ok: false };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) return { ok: false };
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false };
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

function truncateToken(token) {
  if (token.length <= 44) return token;
  return `${token.slice(0, 24)}…${token.slice(-12)}`;
}

function getTokenStatus() {
  if (state.tokenStatus === 'released') return { label: '已解绑', variant: 'badge-muted' };
  if (!state.token) return { label: '未获取', variant: 'badge-muted' };
  const parsed = parseToken(state.token);
  if (!parsed.ok) return { label: '格式无效', variant: 'badge-warn' };
  const exp = parsed.payload.exp;
  if (typeof exp === 'number' && Number.isFinite(exp) && exp <= Date.now()) {
    return { label: '已过期', variant: 'badge-warn' };
  }
  return { label: '有效', variant: 'badge-ok' };
}

function setBadge(node, text, variant) {
  node.textContent = text;
  node.className = `badge ${variant}`;
}

function setPlaceholder(container, text) {
  container.replaceChildren(el('p', 'placeholder', text));
}

function setButtonBusy(button, busy, busyText) {
  if (busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
    button.disabled = true;
    button.textContent = busyText || '处理中…';
  } else {
    button.disabled = false;
    button.textContent = button.dataset.idleLabel || button.textContent;
    delete button.dataset.idleLabel;
  }
}

function appendKv(list, term, value) {
  const row = el('div', 'kv');
  row.append(el('dt', '', term));
  const dd = document.createElement('dd');
  const text = formatScalar(value);
  if (term === 'email' || term === 'licenseId' || term === 'deviceId') {
    dd.append(el('code', '', text));
  } else {
    dd.textContent = text;
  }
  row.append(dd);
  list.append(row);
}

function appendDevicesTable(container, devices) {
  if (!Array.isArray(devices) || devices.length === 0) {
    container.append(el('p', 'placeholder', '暂无设备。'));
    return;
  }
  const wrap = el('div', 'table-wrap');
  const table = el('table', 'data-table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['deviceId', 'deviceName', 'activatedAt', 'lastSeenAt', 'current']) {
    headRow.append(el('th', '', label));
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const device of devices) {
    if (!device || typeof device !== 'object') continue;
    const row = document.createElement('tr');
    if (device.current === true) row.className = 'row-current';
    const columns = [
      { value: device.deviceId, mono: true },
      { value: device.deviceName },
      { value: device.activatedAt },
      { value: device.lastSeenAt },
    ];
    for (const column of columns) {
      const td = document.createElement('td');
      if (typeof column.value === 'string' && column.value !== '') {
        td.textContent = column.value;
      } else {
        td.textContent = '—';
        td.classList.add('muted-cell');
      }
      if (column.mono) td.classList.add('mono-cell');
      row.append(td);
    }
    const currentTd = document.createElement('td');
    if (device.current === true) {
      currentTd.append(el('span', 'badge badge-ok', '当前设备'));
    } else {
      currentTd.textContent = '—';
      currentTd.classList.add('muted-cell');
    }
    row.append(currentTd);
    tbody.append(row);
  }
  table.append(thead, tbody);
  wrap.append(table);
  container.append(wrap);
}

function addLog(entry) {
  logs.unshift(entry);
  if (logs.length > MAX_LOG_ENTRIES) logs.length = MAX_LOG_ENTRIES;
  renderLogs();
}

function renderLogs() {
  const container = els.logList;
  container.replaceChildren();
  if (logs.length === 0) {
    container.append(el('p', 'placeholder', '暂无请求记录。'));
    return;
  }
  for (const entry of logs) {
    const item = el('article', 'log-item');
    if (entry.status === null) item.classList.add('log-item-error');
    const head = el('div', 'log-head');
    head.append(el('span', 'log-time', entry.time.toLocaleTimeString('zh-CN', { hour12: false })));
    head.append(el('span', 'log-method', entry.method));
    head.append(el('span', 'log-path', entry.path));
    head.append(el('span', 'log-duration', `${entry.durationMs} ms`));
    let statusText = '网络错误';
    let statusClass = 'log-status-net';
    if (entry.status !== null) {
      statusText = `HTTP ${entry.status}`;
      statusClass =
        entry.status >= 200 && entry.status < 300 ? 'log-status-ok' : 'log-status-err';
    }
    head.append(el('span', `log-status ${statusClass}`, statusText));
    item.append(head);
    const requestBlock = el('div', 'log-body');
    requestBlock.append(el('span', 'log-label', '请求体'));
    requestBlock.append(
      el(
        'pre',
        'log-pre',
        entry.requestBody === null || entry.requestBody === undefined
          ? '（无请求体）'
          : formatBody(entry.requestBody),
      ),
    );
    const responseBlock = el('div', 'log-body');
    responseBlock.append(el('span', 'log-label', '响应体'));
    responseBlock.append(el('pre', 'log-pre', formatBody(entry.responseBody)));
    item.append(requestBlock, responseBlock);
    container.append(item);
  }
}

async function apiRequest(method, path, body) {
  const baseUrl = normalizeBaseUrl(els.baseUrl.value);
  els.baseUrl.value = baseUrl;
  if (state.baseUrl !== baseUrl) {
    state.baseUrl = baseUrl;
    saveState();
  }
  const requestBody = body === undefined ? null : body;
  let url;
  let configError = '';
  if (!baseUrl) {
    configError = 'Base URL 不能为空，请填写授权服务地址。';
  } else {
    try {
      url = new URL(`${baseUrl}${path}`);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        configError = 'Base URL 格式无效，需以 http:// 或 https:// 开头。';
      }
    } catch {
      configError = 'Base URL 格式无效，请检查地址是否正确。';
    }
  }
  if (configError) {
    addLog({
      time: new Date(),
      method,
      path,
      durationMs: 0,
      status: null,
      requestBody,
      responseBody: { error: configError },
    });
    return { networkError: configError, durationMs: 0 };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const startedAt = performance.now();
  try {
    const init = { method, signal: controller.signal, headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await fetch(url.toString(), init);
    const rawText = await response.text();
    let responseBody = rawText;
    if (rawText.trim() !== '') {
      try {
        responseBody = JSON.parse(rawText);
      } catch {
        responseBody = rawText;
      }
    } else {
      responseBody = null;
    }
    const durationMs = Math.round(performance.now() - startedAt);
    addLog({
      time: new Date(),
      method,
      path,
      durationMs,
      status: response.status,
      requestBody,
      responseBody,
    });
    return { ok: response.ok, status: response.status, data: responseBody, durationMs };
  } catch (error) {
    const durationMs = Math.round(performance.now() - startedAt);
    const timedOut = Boolean(error && error.name === 'AbortError');
    const message = timedOut
      ? `请求超时（${REQUEST_TIMEOUT_MS / 1000} 秒内未响应），请检查授权服务是否正常运行。`
      : '网络错误：无法连接授权服务（请确认服务已启动、Base URL 正确，且 CORS 允许当前页面来源）。';
    addLog({
      time: new Date(),
      method,
      path,
      durationMs,
      status: null,
      requestBody,
      responseBody: { error: timedOut ? 'timeout' : 'network_error', message },
    });
    return { networkError: message, durationMs };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function renderNetworkError(container, message) {
  container.replaceChildren();
  const box = el('div', 'message message-error');
  box.append(el('p', 'result-title', '网络错误'));
  box.append(el('p', '', message));
  box.append(el('p', 'hint', '服务未启动、地址错误、超时或 CORS 被拦截都会显示此提示。'));
  container.append(box);
}

function renderHttpError(container, status, data) {
  container.replaceChildren();
  const box = el('div', 'message message-error');
  const head = el('div', 'result-head');
  head.append(el('span', 'badge badge-err', `HTTP ${status}`));
  head.append(el('span', 'result-title', '请求失败'));
  box.append(head);
  let code = '';
  let message = '';
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    code = typeof data.code === 'string' ? data.code : '';
    message = typeof data.message === 'string' ? data.message : '';
  } else if (typeof data === 'string' && data.trim() !== '') {
    message = data.trim();
  }
  if (code) box.append(el('p', 'error-code', `错误码：${code}`));
  if (message) box.append(el('p', '', `服务端消息：${message}`));
  const hint = (code && ERROR_HINTS[code]) || '请查看响应详情并检查输入参数。';
  box.append(el('p', 'hint', `提示：${hint}`));
  if (code === 'device_limit' && data && typeof data === 'object') {
    if (data.maxDevices !== undefined) {
      box.append(
        el(
          'p',
          'hint',
          `已达最大设备数（maxDevices = ${String(data.maxDevices)}）。先释放设备或换回已绑定设备。`,
        ),
      );
    }
    box.append(el('p', 'field-caption', '当前已绑定设备：'));
    appendDevicesTable(box, data.devices);
  }
  box.append(el('p', 'field-caption', '响应 JSON：'));
  box.append(el('pre', 'code-block', formatBody(data)));
  container.append(box);
}

function renderHealthResult(result) {
  if (result.networkError) {
    renderNetworkError(els.healthResult, result.networkError);
    return;
  }
  const container = els.healthResult;
  container.replaceChildren();
  const data = result.data;
  const okFlag = Boolean(
    result.ok && data && typeof data === 'object' && !Array.isArray(data) && data.ok === true,
  );
  const box = el('div', okFlag ? 'message message-success' : 'message message-error');
  const head = el('div', 'result-head');
  head.append(el('span', okFlag ? 'badge badge-ok' : 'badge badge-err', `HTTP ${result.status}`));
  let title = '健康检查失败';
  if (okFlag) title = '服务正常（ok: true）';
  else if (result.ok) title = '服务已响应，但响应不是 { ok: true }';
  head.append(el('span', 'result-title', title));
  box.append(head);
  box.append(el('p', 'field-caption', '响应 JSON：'));
  box.append(el('pre', 'code-block', formatBody(data)));
  container.append(box);
}

function renderActivateSuccess(status, data) {
  const container = els.activateResult;
  container.replaceChildren();
  const box = el('div', 'message message-success');
  const head = el('div', 'result-head');
  head.append(el('span', 'badge badge-ok', `HTTP ${status}`));
  head.append(el('span', 'result-title', '激活成功'));
  box.append(head);
  const list = el('dl', 'kv-list');
  appendKv(list, 'email', data.email);
  appendKv(list, 'licenseId', data.licenseId);
  appendKv(list, 'maxDevices', data.maxDevices);
  box.append(list);
  box.append(el('p', 'field-caption', 'token：'));
  box.append(
    el('pre', 'code-block token-pre', typeof data.token === 'string' ? data.token : formatBody(data.token)),
  );
  box.append(el('p', 'field-caption', '设备列表：'));
  appendDevicesTable(box, data.devices);
  container.append(box);
}

function renderValidateSuccess(status, data) {
  const container = els.actionResult;
  container.replaceChildren();
  const box = el('div', 'message message-success');
  const head = el('div', 'result-head');
  head.append(el('span', 'badge badge-ok', `HTTP ${status}`));
  head.append(el('span', 'result-title', '校验成功，令牌已刷新'));
  box.append(head);
  const list = el('dl', 'kv-list');
  appendKv(list, 'valid', data.valid);
  appendKv(list, 'email', data.email);
  appendKv(list, 'licenseId', data.licenseId);
  appendKv(list, 'maxDevices', data.maxDevices);
  let expiresText = '—';
  if (typeof data.tokenExpiresAt === 'number' && Number.isFinite(data.tokenExpiresAt)) {
    expiresText = `${new Date(data.tokenExpiresAt).toLocaleString('zh-CN', { hour12: false })}（毫秒时间戳 ${data.tokenExpiresAt}）`;
  } else if (data.tokenExpiresAt !== undefined && data.tokenExpiresAt !== null) {
    expiresText = String(data.tokenExpiresAt);
  }
  appendKv(list, 'tokenExpiresAt', expiresText);
  box.append(list);
  box.append(el('p', 'field-caption', '新 token：'));
  box.append(
    el('pre', 'code-block token-pre', typeof data.token === 'string' ? data.token : formatBody(data.token)),
  );
  box.append(el('p', 'field-caption', '设备列表：'));
  appendDevicesTable(box, data.devices);
  container.append(box);
}

function renderDeactivateSuccess(status, data) {
  const container = els.actionResult;
  container.replaceChildren();
  const box = el('div', 'message message-success');
  const head = el('div', 'result-head');
  head.append(el('span', 'badge badge-ok', `HTTP ${status}`));
  head.append(el('span', 'result-title', '解绑成功'));
  box.append(head);
  box.append(el('p', '', `released: ${String(data.released)}`));
  box.append(el('p', 'hint', '本设备名额已释放，可再次激活本设备或激活其他设备。'));
  box.append(el('pre', 'code-block', formatBody(data)));
  container.append(box);
}

function renderTokenDecoded(payload) {
  const container = els.tokenDecoded;
  container.replaceChildren();
  const list = el('dl', 'kv-list');
  appendKv(list, 'v', payload.v);
  appendKv(list, 'licenseId', payload.licenseId);
  appendKv(list, 'email', payload.email);
  appendKv(list, 'deviceId', payload.deviceId);
  appendKv(list, 'iat', formatTimestamp(payload.iat));
  appendKv(list, 'exp', formatTimestamp(payload.exp));
  appendKv(list, '剩余有效期', formatRemaining(payload.exp));
  container.append(list);
  container.append(
    el('p', 'hint', '仅本地 base64url 解码展示 payload，未做验签；验签由客户端完成。'),
  );
}

function renderToken() {
  const status = getTokenStatus();
  setBadge(els.tokenStatus, status.label, status.variant);
  if (state.tokenStatus === 'released' && !state.token) {
    els.tokenDisplay.textContent = '已解绑（本地令牌已清除）';
    els.copyTokenBtn.disabled = true;
    setPlaceholder(els.tokenDecoded, '本设备已解绑，名额已释放；重新激活后会获得新令牌。');
    return;
  }
  if (!state.token) {
    els.tokenDisplay.textContent = '—';
    els.copyTokenBtn.disabled = true;
    setPlaceholder(els.tokenDecoded, '尚无令牌，请先激活。');
    return;
  }
  els.tokenDisplay.textContent = truncateToken(state.token);
  els.copyTokenBtn.disabled = false;
  const parsed = parseToken(state.token);
  if (!parsed.ok) {
    setPlaceholder(els.tokenDecoded, '令牌格式无效');
    return;
  }
  renderTokenDecoded(parsed.payload);
}

function renderStatePanel() {
  els.stateDeviceId.textContent = state.deviceId || '—';
  els.stateEmail.textContent = state.email || '—';
  els.stateKey.textContent = state.key || '—';
  const status = getTokenStatus();
  setBadge(els.stateTokenStatus, status.label, status.variant);
}

function shellQuote(value) {
  return `"${String(value).replace(/(["\\$`])/g, '\\$1')}"`;
}

function renderCliCommand() {
  const email = els.cliEmail.value.trim();
  const note = els.cliNote.value.trim();
  const emailArg = email || '<email>';
  const noteArg = shellQuote(note || '<note>');
  els.cliCommand.textContent = `node tooling/license-server/src/cli.ts issue --email ${emailArg} --note ${noteArg}`;
}

function collectCredentials() {
  return {
    email: normalizeEmail(els.email.value),
    key: normalizeKey(els.key.value),
    deviceId: els.deviceId.value.trim(),
  };
}

function resetDeactivateConfirm() {
  deactivateArmed = false;
  if (deactivateTimer !== null) {
    window.clearTimeout(deactivateTimer);
    deactivateTimer = null;
  }
  els.deactivateBtn.classList.remove('danger-confirm');
  if (!els.deactivateBtn.dataset.idleLabel) {
    els.deactivateBtn.textContent = '解除本设备绑定';
  }
}

async function copyText(text, button) {
  if (!text) return;
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    try {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.className = 'copy-helper';
      document.body.append(helper);
      helper.select();
      ok = document.execCommand('copy');
      helper.remove();
    } catch {
      ok = false;
    }
  }
  const original = button.dataset.copyLabel || button.textContent;
  button.dataset.copyLabel = original;
  button.textContent = ok ? '已复制' : '复制失败';
  const existingTimer = copyTimers.get(button);
  if (existingTimer) window.clearTimeout(existingTimer);
  copyTimers.set(
    button,
    window.setTimeout(() => {
      button.textContent = button.dataset.copyLabel || original;
      delete button.dataset.copyLabel;
    }, 1500),
  );
}

function syncFormFromState() {
  els.baseUrl.value = state.baseUrl;
  els.email.value = state.email;
  els.key.value = state.key;
  els.deviceId.value = state.deviceId;
  els.deviceName.value = state.deviceName;
}

function bindEvents() {
  els.baseUrl.addEventListener('change', () => {
    const normalized = normalizeBaseUrl(els.baseUrl.value);
    els.baseUrl.value = normalized;
    state.baseUrl = normalized;
    saveState();
  });

  els.healthBtn.addEventListener('click', async () => {
    const normalized = normalizeBaseUrl(els.baseUrl.value);
    els.baseUrl.value = normalized;
    state.baseUrl = normalized;
    saveState();
    setButtonBusy(els.healthBtn, true, '检查中…');
    try {
      const result = await apiRequest('GET', '/health');
      renderHealthResult(result);
    } finally {
      setButtonBusy(els.healthBtn, false);
    }
  });

  els.cliEmail.addEventListener('input', renderCliCommand);
  els.cliNote.addEventListener('input', renderCliCommand);
  els.copyCliBtn.addEventListener('click', () => {
    void copyText(els.cliCommand.textContent || '', els.copyCliBtn);
  });

  els.email.addEventListener('input', () => {
    state.email = els.email.value;
    saveState();
    renderStatePanel();
  });
  els.key.addEventListener('input', () => {
    state.key = els.key.value;
    saveState();
    renderStatePanel();
  });
  els.deviceId.addEventListener('input', () => {
    state.deviceId = els.deviceId.value;
    saveState();
    renderStatePanel();
  });
  els.deviceName.addEventListener('input', () => {
    state.deviceName = els.deviceName.value;
    saveState();
  });

  els.generateDeviceBtn.addEventListener('click', () => {
    const nextId = generateDeviceId();
    els.deviceId.value = nextId;
    state.deviceId = nextId;
    saveState();
    renderStatePanel();
  });

  els.activateBtn.addEventListener('click', async () => {
    const body = {
      email: normalizeEmail(els.email.value),
      key: normalizeKey(els.key.value),
      deviceId: els.deviceId.value.trim(),
      deviceName: els.deviceName.value.trim(),
    };
    setButtonBusy(els.activateBtn, true, '激活中…');
    try {
      const result = await apiRequest('POST', '/api/license/activate', body);
      if (result.networkError) {
        renderNetworkError(els.activateResult, result.networkError);
        return;
      }
      const data = result.data;
      if (!result.ok || !data || typeof data !== 'object' || typeof data.token !== 'string') {
        renderHttpError(els.activateResult, result.status, data);
        return;
      }
      state.email = typeof data.email === 'string' && data.email !== '' ? data.email : body.email;
      state.key = body.key;
      state.deviceId = body.deviceId;
      state.deviceName = body.deviceName;
      state.token = data.token;
      state.tokenExpiresAt = null;
      state.licenseId = typeof data.licenseId === 'string' ? data.licenseId : '';
      state.tokenStatus = 'active';
      els.email.value = state.email;
      els.key.value = state.key;
      els.deviceId.value = state.deviceId;
      saveState();
      renderToken();
      renderStatePanel();
      renderActivateSuccess(result.status, data);
    } finally {
      setButtonBusy(els.activateBtn, false);
    }
  });

  els.validateBtn.addEventListener('click', async () => {
    const body = collectCredentials();
    setButtonBusy(els.validateBtn, true, '校验中…');
    try {
      const result = await apiRequest('POST', '/api/license/validate', body);
      if (result.networkError) {
        renderNetworkError(els.actionResult, result.networkError);
        return;
      }
      const data = result.data;
      if (!result.ok || !data || typeof data !== 'object' || data.valid !== true) {
        renderHttpError(els.actionResult, result.status, data);
        return;
      }
      state.email = typeof data.email === 'string' && data.email !== '' ? data.email : body.email;
      state.key = body.key;
      state.deviceId = body.deviceId;
      state.licenseId =
        typeof data.licenseId === 'string' ? data.licenseId : state.licenseId;
      if (typeof data.token === 'string' && data.token !== '') {
        state.token = data.token;
        state.tokenStatus = 'active';
      }
      state.tokenExpiresAt =
        typeof data.tokenExpiresAt === 'number' && Number.isFinite(data.tokenExpiresAt)
          ? data.tokenExpiresAt
          : null;
      els.email.value = state.email;
      els.key.value = state.key;
      els.deviceId.value = state.deviceId;
      saveState();
      renderToken();
      renderStatePanel();
      renderValidateSuccess(result.status, data);
    } finally {
      setButtonBusy(els.validateBtn, false);
    }
  });

  els.deactivateBtn.addEventListener('click', async () => {
    if (els.deactivateBtn.dataset.idleLabel) return;
    if (!deactivateArmed) {
      deactivateArmed = true;
      els.deactivateBtn.textContent = '再次点击确认解绑';
      els.deactivateBtn.classList.add('danger-confirm');
      deactivateTimer = window.setTimeout(() => {
        deactivateTimer = null;
        resetDeactivateConfirm();
      }, 3000);
      return;
    }
    resetDeactivateConfirm();
    const body = collectCredentials();
    setButtonBusy(els.deactivateBtn, true, '解绑中…');
    try {
      const result = await apiRequest('POST', '/api/license/deactivate', body);
      if (result.networkError) {
        renderNetworkError(els.actionResult, result.networkError);
        return;
      }
      const data = result.data;
      if (!result.ok || !data || typeof data !== 'object' || data.released !== true) {
        renderHttpError(els.actionResult, result.status, data);
        return;
      }
      state.email = body.email;
      state.key = body.key;
      state.deviceId = body.deviceId;
      state.token = '';
      state.tokenStatus = 'released';
      state.tokenExpiresAt = null;
      els.email.value = state.email;
      els.key.value = state.key;
      els.deviceId.value = state.deviceId;
      saveState();
      renderToken();
      renderStatePanel();
      renderDeactivateSuccess(result.status, data);
    } finally {
      setButtonBusy(els.deactivateBtn, false);
    }
  });

  els.copyTokenBtn.addEventListener('click', () => {
    if (state.token) void copyText(state.token, els.copyTokenBtn);
  });

  els.clearStateBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 忽略存储不可用
    }
    resetDeactivateConfirm();
    state = createEmptyState();
    syncFormFromState();
    setPlaceholder(els.healthResult, '尚未检查。启动授权服务后点击“健康检查”。');
    setPlaceholder(els.activateResult, '尚未激活。');
    setPlaceholder(els.actionResult, '尚未执行校验或解绑。');
    renderToken();
    renderStatePanel();
  });

  els.clearLogsBtn.addEventListener('click', () => {
    logs.length = 0;
    renderLogs();
  });
}

function init() {
  syncFormFromState();
  renderCliCommand();
  renderToken();
  renderStatePanel();
  renderLogs();
  bindEvents();
  window.setInterval(() => {
    if (state.token && state.tokenStatus !== 'released') {
      if (els.tokenStatus.textContent !== getTokenStatus().label) renderToken();
    }
  }, 60_000);
}

init();