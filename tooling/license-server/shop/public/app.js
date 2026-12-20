'use strict';

const API = {
  config: '/shop/api/config',
  session: '/shop/api/session',
  logout: '/shop/api/logout',
  me: '/shop/api/me',
  orders: '/shop/api/orders',
  devices: '/shop/api/devices',
  unbind: '/shop/api/devices/unbind',
  sendCode: '/shop/api/email/send-code',
  passwordReset: '/shop/api/password/reset',
};

const ACTIVATION_HINT =
  '授权码已签发，请在 Mdleaf 桌面端 设置 → 许可 输入购买邮箱与授权码完成激活。';
const UNBIND_CONFIRM_MS = 4000;

const ERROR_MESSAGES = {
  rate_limited: '请求过于频繁，请稍后重试。',
  invalid_request: '请求参数有误，请检查输入内容。',
  unauthorized: '请先登录。',
  method_not_allowed: '请求方法不支持。',
  invalid_code: '验证码无效或已过期',
  code_rate_limited: '验证码发送过于频繁，请稍后重试',
  email_not_configured: '邮箱服务未配置，暂时无法发送验证码',
  mail_failed: '验证码邮件发送失败，请稍后重试',
  password_setup_required: '该账号需要先通过邮箱验证码设置密码',
  mock_payment_disabled: '当前未开启模拟支付',
};

// ---------- DOM 引用 ----------
const globalError = document.getElementById('global-error');
const globalSuccess = document.getElementById('global-success');

const productNameEl = document.getElementById('product-name');
const productPriceEl = document.getElementById('product-price');
const paymentPill = document.getElementById('payment-pill');
const heroNote = document.getElementById('hero-note');
const purchaseDesc = document.getElementById('purchase-desc');
const ordersDesc = document.getElementById('orders-desc');

const authView = document.getElementById('auth-view');
const authForm = document.getElementById('auth-form');
const tabRegister = document.getElementById('tab-register');
const tabLogin = document.getElementById('tab-login');
const tabReset = document.getElementById('tab-reset');
const emailInput = document.getElementById('email-input');
const emailConfirmField = document.getElementById('email-confirm-field');
const emailConfirmInput = document.getElementById('email-confirm-input');
const codeField = document.getElementById('code-field');
const codeInput = document.getElementById('code-input');
const sendCodeBtn = document.getElementById('send-code-btn');
const codeHint = document.getElementById('code-hint');
const passwordLabel = document.getElementById('password-label');
const passwordInput = document.getElementById('password-input');
const passwordConfirmField = document.getElementById('password-confirm-field');
const passwordConfirmInput = document.getElementById('password-confirm-input');
const authHintRegister = document.getElementById('auth-hint-register');
const authHintLogin = document.getElementById('auth-hint-login');
const authHintReset = document.getElementById('auth-hint-reset');
const authSubmitBtn = document.getElementById('auth-submit-btn');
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
  authMode: 'register',
  emailVerificationRequired: true,
  mockPayment: true,
  codeCooldownUntil: 0,
  codeCooldownTimer: null,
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

// ---------- 邮箱与密码校验（与服务端规则一致） ----------
const EMAIL_LOCAL_RE = /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/;
const EMAIL_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const EMAIL_TLD_RE = /^[A-Za-z]{2,}$/;
const EMAIL_PUNYCODE_TLD_RE = /^xn--[A-Za-z0-9-]+$/;
const EMAIL_WHITESPACE_CONTROL_RE = /[\s\u0000-\u001f\u007f]/;

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isValidEmail(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (EMAIL_WHITESPACE_CONTROL_RE.test(trimmed)) return false;
  const email = normalizeEmail(value);
  if (email.length < 1 || email.length > 254) return false;
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) return false;
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  if (local.length < 1 || local.length > 64) return false;
  if (!EMAIL_LOCAL_RE.test(local)) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return false;
    if (!EMAIL_LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  if (!EMAIL_TLD_RE.test(tld) && !EMAIL_PUNYCODE_TLD_RE.test(tld)) return false;
  return true;
}

function isValidPasswordLength(value) {
  if (typeof value !== 'string') return false;
  const length = Array.from(value).length;
  return length >= 8 && length <= 128;
}

function setAuthInvalid(input, invalid) {
  if (invalid) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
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
  setAuthMode('login');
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

let sendCodeBusy = false;

function updateSendCodeButton() {
  if (sendCodeBusy) {
    sendCodeBtn.disabled = true;
    sendCodeBtn.textContent = '发送中…';
    return;
  }
  const remaining = Math.ceil((state.codeCooldownUntil - Date.now()) / 1000);
  if (remaining > 0) {
    sendCodeBtn.disabled = true;
    sendCodeBtn.textContent = `重新发送(${remaining}s)`;
    if (state.codeCooldownTimer === null) {
      state.codeCooldownTimer = window.setInterval(() => {
        updateSendCodeButton();
      }, 500);
    }
    return;
  }
  if (state.codeCooldownTimer !== null) {
    window.clearInterval(state.codeCooldownTimer);
    state.codeCooldownTimer = null;
  }
  sendCodeBtn.disabled = false;
  sendCodeBtn.textContent = '发送验证码';
}

function setAuthMode(mode) {
  const nextMode = mode === 'login' ? 'login' : mode === 'reset' ? 'reset' : 'register';
  const previous = state.authMode;
  state.authMode = nextMode;
  const isRegister = nextMode === 'register';
  const isLogin = nextMode === 'login';
  const isReset = nextMode === 'reset';
  tabRegister.setAttribute('aria-selected', isRegister ? 'true' : 'false');
  tabLogin.setAttribute('aria-selected', isLogin ? 'true' : 'false');
  tabReset.setAttribute('aria-selected', isReset ? 'true' : 'false');
  tabRegister.tabIndex = isRegister ? 0 : -1;
  tabLogin.tabIndex = isLogin ? 0 : -1;
  tabReset.tabIndex = isReset ? 0 : -1;
  emailConfirmField.hidden = !isRegister;
  codeField.hidden = isLogin || (isRegister && !state.emailVerificationRequired);
  passwordConfirmField.hidden = isLogin;
  authHintRegister.hidden = !isRegister;
  authHintLogin.hidden = !isLogin;
  authHintReset.hidden = !isReset;
  passwordLabel.textContent = isReset ? '新密码' : '密码';
  passwordInput.placeholder = isReset ? '8–128 位新密码' : '8–128 位密码';
  passwordInput.autocomplete = isLogin ? 'current-password' : 'new-password';
  authSubmitBtn.textContent = isRegister ? '注册并登录' : isReset ? '重置密码' : '登录';
  setAuthError('');
  for (const input of [emailInput, emailConfirmInput, codeInput, passwordInput, passwordConfirmInput]) {
    setAuthInvalid(input, false);
  }
  if (previous !== nextMode) {
    emailConfirmInput.value = '';
    codeInput.value = '';
    passwordInput.value = '';
    passwordConfirmInput.value = '';
    codeHint.hidden = true;
  }
  updateSendCodeButton();
}

function validateAuthInputs() {
  for (const input of [emailInput, emailConfirmInput, codeInput, passwordInput, passwordConfirmInput]) {
    setAuthInvalid(input, false);
  }
  const mode = state.authMode;
  const rawEmail = emailInput.value.trim();
  if (rawEmail.length === 0) {
    setAuthInvalid(emailInput, true);
    return { message: '请输入邮箱', input: emailInput };
  }
  if (!isValidEmail(rawEmail)) {
    setAuthInvalid(emailInput, true);
    return { message: '请输入正确的邮箱格式', input: emailInput };
  }
  if (mode === 'register') {
    const confirmRaw = emailConfirmInput.value.trim();
    if (confirmRaw.length === 0) {
      setAuthInvalid(emailConfirmInput, true);
      return { message: '请再次输入邮箱', input: emailConfirmInput };
    }
    if (normalizeEmail(confirmRaw) !== normalizeEmail(rawEmail)) {
      setAuthInvalid(emailConfirmInput, true);
      return { message: '两次输入的邮箱不一致', input: emailConfirmInput };
    }
  }
  const needCode = mode === 'reset' || (mode === 'register' && state.emailVerificationRequired);
  const code = codeInput.value.trim();
  if (needCode) {
    if (code.length === 0) {
      setAuthInvalid(codeInput, true);
      return { message: '请输入邮箱验证码', input: codeInput };
    }
    if (!/^\d{6}$/u.test(code)) {
      setAuthInvalid(codeInput, true);
      return { message: '请输入 6 位数字邮箱验证码', input: codeInput };
    }
  }
  const password = passwordInput.value;
  if (password.length === 0) {
    setAuthInvalid(passwordInput, true);
    return { message: '请输入密码', input: passwordInput };
  }
  if (!isValidPasswordLength(password)) {
    setAuthInvalid(passwordInput, true);
    return { message: '密码长度需为 8–128 个字符', input: passwordInput };
  }
  if (mode !== 'login') {
    const confirmPassword = passwordConfirmInput.value;
    if (confirmPassword.length === 0) {
      setAuthInvalid(passwordConfirmInput, true);
      return { message: '请再次输入密码', input: passwordConfirmInput };
    }
    if (confirmPassword !== password) {
      setAuthInvalid(passwordConfirmInput, true);
      return { message: '两次输入的密码不一致', input: passwordConfirmInput };
    }
  }
  return { message: '', email: normalizeEmail(rawEmail), password, code };
}

async function handleSendCode() {
  if (sendCodeBusy || state.codeCooldownUntil > Date.now()) return;
  setAuthError('');
  const rawEmail = emailInput.value.trim();
  if (rawEmail.length === 0) {
    setAuthInvalid(emailInput, true);
    setAuthError('请输入邮箱');
    emailInput.focus();
    return;
  }
  if (!isValidEmail(rawEmail)) {
    setAuthInvalid(emailInput, true);
    setAuthError('请输入正确的邮箱格式');
    emailInput.focus();
    return;
  }
  if (state.authMode === 'register') {
    const confirmRaw = emailConfirmInput.value.trim();
    if (confirmRaw.length > 0 && normalizeEmail(confirmRaw) !== normalizeEmail(rawEmail)) {
      setAuthInvalid(emailConfirmInput, true);
      setAuthError('两次输入的邮箱不一致');
      emailConfirmInput.focus();
      return;
    }
  }
  const purpose = state.authMode === 'reset' ? 'reset' : 'register';
  const email = normalizeEmail(rawEmail);
  sendCodeBusy = true;
  updateSendCodeButton();
  try {
    await api(API.sendCode, { method: 'POST', body: { email, purpose } });
    state.codeCooldownUntil = Date.now() + 60_000;
    codeHint.hidden = false;
    setGlobalError('');
    setGlobalSuccess(`验证码已发送至 ${email}，请在 10 分钟内输入。`);
    codeInput.focus();
  } catch (err) {
    if (err && err.code === 'email_taken') {
      setAuthMode('login');
      emailInput.value = email;
      setAuthError('该邮箱已注册，请直接登录');
      return;
    }
    if (err && err.code === 'email_not_configured') {
      setAuthError('邮箱服务未配置，暂时无法发送验证码，请联系管理员');
      return;
    }
    if (err && err.code === 'code_rate_limited') {
      setAuthError('验证码发送过于频繁，请稍后重试');
      return;
    }
    if (err && err.code === 'mail_failed') {
      setAuthError('验证码邮件发送失败，请稍后重试');
      return;
    }
    if (err && err.code === 'invalid_request') {
      setAuthError(err.message || ERROR_MESSAGES.invalid_request);
      return;
    }
    setAuthError(describeError(err, '发送验证码失败，请稍后重试。'));
  } finally {
    sendCodeBusy = false;
    updateSendCodeButton();
  }
}

async function handleAuthSubmit() {
  setAuthError('');
  const validation = validateAuthInputs();
  if (validation.message.length > 0) {
    setAuthError(validation.message);
    if (validation.input) validation.input.focus();
    return;
  }
  const mode = state.authMode;
  const email = validation.email;
  const password = validation.password;
  authSubmitBtn.disabled = true;
  try {
    if (mode === 'reset') {
      await api(API.passwordReset, {
        method: 'POST',
        body: { email, code: validation.code, password },
      });
      setAuthMode('login');
      emailInput.value = email;
      setGlobalError('');
      setGlobalSuccess('密码已重置，请使用新密码登录。');
      passwordInput.focus();
      return;
    }
    const body = { email, password, mode };
    if (mode === 'register' && state.emailVerificationRequired) body.code = validation.code;
    const data = await api(API.session, { method: 'POST', body });
    emailInput.value = data.customer.email;
    emailConfirmInput.value = '';
    codeInput.value = '';
    codeHint.hidden = true;
    passwordInput.value = '';
    passwordConfirmInput.value = '';
    setGlobalError('');
    const successMessage =
      data.mode === 'register' || data.registered === true
        ? `注册成功，已自动登录：${data.customer.email}`
        : `登录成功，欢迎回来：${data.customer.email}`;
    setGlobalSuccess(successMessage);
    enterApp(data.customer);
  } catch (err) {
    if (err && err.code === 'email_taken') {
      setAuthMode('login');
      emailInput.value = email;
      setAuthError('该邮箱已注册，请直接登录');
      return;
    }
    if (err && err.code === 'invalid_credentials') {
      setAuthError('邮箱或密码不正确');
      return;
    }
    if (err && err.code === 'password_setup_required') {
      setAuthMode('reset');
      emailInput.value = email;
      setAuthError('该账号尚未设置密码，请先发送邮箱验证码设置密码');
      return;
    }
    if (err && err.code === 'invalid_code') {
      setAuthError('验证码无效或已过期，请重新获取');
      return;
    }
    if (err && err.code === 'invalid_request') {
      const message =
        typeof err.message === 'string' && err.message.length > 0
          ? err.message
          : ERROR_MESSAGES.invalid_request;
      setAuthError(message);
      return;
    }
    setAuthError(
      describeError(err, mode === 'register' ? '注册失败，请稍后重试。' : '登录失败，请稍后重试。'),
    );
  } finally {
    authSubmitBtn.disabled = false;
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
  passwordInput.value = '';
  emailConfirmInput.value = '';
  passwordConfirmInput.value = '';
  codeInput.value = '';
  codeHint.hidden = true;
  setAuthMode('login');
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
  } else if (state.mockPayment) {
    const payBtn = createEl('button', 'btn btn-small btn-primary', '继续模拟支付');
    payBtn.type = 'button';
    payBtn.addEventListener('click', () => {
      void payOrder(order.orderNo, payBtn);
    });
    actions.appendChild(payBtn);
  } else {
    const refreshBtn = createEl('button', 'btn btn-small', '刷新支付状态');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => {
      refreshBtn.disabled = true;
      void loadOrders().finally(() => {
        refreshBtn.disabled = false;
      });
    });
    actions.appendChild(refreshBtn);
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
      createEl(
        'p',
        'card-desc',
        `${state.mockPayment ? '模拟支付成功' : '支付成功'}，授权码已签发（${formatPrice(order.amountCents)}）。`,
      ),
    );
    purchaseOrder.appendChild(buildKeyRow(order));
    purchaseOrder.appendChild(createEl('p', 'card-desc', ACTIVATION_HINT));
  } else if (state.mockPayment) {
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
  } else {
    purchaseOrder.appendChild(
      createEl(
        'p',
        'card-desc',
        `订单已创建，金额 ${formatPrice(order.amountCents)}。请通过支付渠道完成支付，支付成功后自动签发授权码。`,
      ),
    );
    const refreshBtn = createEl('button', 'btn btn-primary', '刷新支付状态');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => {
      refreshBtn.disabled = true;
      void loadOrders()
        .then(async () => {
          if (!state.customer) return;
          const data = await api(API.orders);
          const orders = Array.isArray(data.orders) ? data.orders : [];
          state.orders = orders;
          renderOrders();
          const latest = orders.find((item) => item.orderNo === order.orderNo) ?? null;
          renderPurchaseOrder(latest);
        })
        .catch(() => undefined)
        .finally(() => {
          refreshBtn.disabled = false;
        });
    });
    purchaseOrder.appendChild(refreshBtn);
  }
}

async function handleBuy() {
  if (!state.customer) return;
  buyBtn.disabled = true;
  try {
    const data = await api(API.orders, { method: 'POST' });
    renderPurchaseOrder(data.order);
    setGlobalError('');
    setGlobalSuccess(
      state.mockPayment
        ? `订单已创建：${data.order.orderNo}，请完成模拟支付。`
        : `订单已创建：${data.order.orderNo}，请完成支付后刷新订单状态。`,
    );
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
function applyPaymentConfigUi() {
  if (state.mockPayment) {
    paymentPill.textContent = '模拟支付（不产生真实扣款）';
    heroNote.textContent =
      '购买后自动签发正式授权码，请在 Mdleaf 桌面端「设置 → 许可」输入购买邮箱与授权码完成激活；当前为模拟支付内测阶段，不产生真实扣款。';
    purchaseDesc.textContent =
      '创建订单后点击「模拟支付并获取授权码」，授权码会自动签发到正式授权库，随后在 Mdleaf 桌面端「设置 → 许可」完成激活。';
    ordersDesc.textContent = '按创建时间倒序显示；待支付订单可继续模拟支付。';
    buyBtn.textContent = '立即购买（模拟支付）';
  } else {
    paymentPill.textContent = '在线支付';
    heroNote.textContent =
      '购买后自动签发正式授权码，请在 Mdleaf 桌面端「设置 → 许可」输入购买邮箱与授权码完成激活；支付成功后订单状态会自动更新并签发授权码。';
    purchaseDesc.textContent =
      '创建订单后请通过支付渠道完成支付，支付成功后授权码会自动签发到正式授权库，随后在 Mdleaf 桌面端「设置 → 许可」完成激活。';
    ordersDesc.textContent = '按创建时间倒序显示；待支付订单支付成功后自动发码，可点击刷新支付状态。';
    buyBtn.textContent = '立即购买';
  }
}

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
    state.mockPayment = !(config && config.mockPayment === false);
    state.emailVerificationRequired = !(config && config.emailVerificationRequired === false);
    applyPaymentConfigUi();
    setAuthMode(state.authMode);
  } catch {
    // 配置加载失败时保留页面默认文案
  }
}

function bindEvents() {
  authForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void handleAuthSubmit();
  });

  const tabs = [
    [tabRegister, 'register'],
    [tabLogin, 'login'],
    [tabReset, 'reset'],
  ];
  const tabForMode = (mode) =>
    mode === 'login' ? tabLogin : mode === 'reset' ? tabReset : tabRegister;
  const switchTab = (mode) => {
    setAuthMode(mode);
    tabForMode(mode).focus();
  };
  tabRegister.addEventListener('click', () => setAuthMode('register'));
  tabLogin.addEventListener('click', () => setAuthMode('login'));
  tabReset.addEventListener('click', () => setAuthMode('reset'));
  for (const [tab, mode] of tabs) {
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const currentIndex = tabs.findIndex(([item]) => item === tab);
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const nextMode = tabs[(currentIndex + delta + tabs.length) % tabs.length][1];
      switchTab(nextMode);
    });
  }
  sendCodeBtn.addEventListener('click', () => {
    void handleSendCode();
  });

  logoutBtn.addEventListener('click', () => {
    void handleLogout();
  });

  buyBtn.addEventListener('click', () => {
    void handleBuy();
  });
}

function init() {
  setAuthMode('register');
  bindEvents();
  void loadConfig();
  void restoreSession();
}

init();