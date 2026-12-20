import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hashPassword,
  hashPasswordAsync,
  verifyPassword,
  verifyPasswordAsync,
} from '../shop/password.ts';
import { createShopServer, resolveShopConfig, type ShopServerHandle } from '../shop/server.ts';
import {
  generateLicenseKey,
  hashLicenseKey,
  isValidLicenseKey,
  writeKeyPair,
} from '../src/keys.ts';
import { createServer, type LicenseServerHandle } from '../src/server.ts';
import { LicenseStore } from '../src/store.ts';

const SECRET = 'test-secret-for-shop-1234567890';
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SESSION_COOKIE = 'mdleaf_shop_session';
const TEST_PASSWORD = 'shop-test-password-123';

interface SentMail {
  to: string;
  subject: string;
  text: string;
}

let mailbox: SentMail[];
async function fakeSendMail(message: SentMail): Promise<void> {
  mailbox.push({ ...message });
}

function latestMailCode(email: string): string {
  for (let index = mailbox.length - 1; index >= 0; index -= 1) {
    const message = mailbox[index]!;
    if (message.to !== email) continue;
    const match = /(\d{6})/u.exec(message.text);
    if (match !== null) return match[1]!;
  }
  throw new Error(`没有找到 ${email} 的验证码邮件`);
}

interface OrderDetail {
  orderNo: string;
  product: string;
  amountCents: number;
  currency: string;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt: string | null;
  licenseId: string | null;
  licenseKey: string | null;
  maxDevices: number;
  activeDevices: number;
}

interface ApiErrorBody {
  code: string;
  message?: string;
}

interface UserDevice {
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  releasedAt: string | null;
}

interface UserLicenseDevices {
  licenseId: string;
  email: string;
  licenseStatus: 'active' | 'revoked';
  orderNo: string | null;
  activeDevices: number;
  totalDevices: number;
  devices: UserDevice[];
}

interface UserDevicesBody {
  maxDevices: number;
  licenses: UserLicenseDevices[];
}

let tempDir: string;
let privateKeyPath: string;
let licenseDbPath: string;
let shopDbPath: string;
let clock: number;
let licenseServer: LicenseServerHandle;
let shop: ShopServerHandle;

class ShopClient {
  cookie = '';
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers ?? {});
    if (this.cookie !== '') headers.set('Cookie', this.cookie);
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const setCookies = response.headers.getSetCookie();
    for (const cookie of setCookies) {
      if (!cookie.startsWith(`${SESSION_COOKIE}=`)) continue;
      const pair = cookie.split(';')[0]!;
      const value = pair.slice(SESSION_COOKIE.length + 1);
      this.cookie = value === '' ? '' : pair;
    }
    return response;
  }

  async postJson(path: string, body: unknown): Promise<Response> {
    return this.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  async getJson<T>(path: string): Promise<{ response: Response; body: T }> {
    const response = await this.request(path);
    const body = (await response.json()) as T;
    return { response, body };
  }

  async register(email: string, password: string = TEST_PASSWORD): Promise<Response> {
    return this.postJson('/shop/api/session', { email, password, mode: 'register' });
  }

  async login(email: string, password: string = TEST_PASSWORD): Promise<Response> {
    return this.postJson('/shop/api/session', { email, password, mode: 'login' });
  }
}

function findSessionSetCookie(response: Response): string | null {
  for (const cookie of response.headers.getSetCookie()) {
    if (cookie.startsWith(`${SESSION_COOKIE}=`)) return cookie;
  }
  return null;
}

async function createOrderAndPay(
  client: ShopClient,
  email = 'buyer@example.com',
): Promise<OrderDetail> {
  const login = client.cookie === '' ? await client.register(email) : await client.login(email);
  expect(login.status).toBe(200);
  await login.text();
  const created = await client.postJson('/shop/api/orders', {});
  expect(created.status).toBe(200);
  const createdBody = (await created.json()) as { order: OrderDetail };
  const paid = await client.postJson(`/shop/api/orders/${createdBody.order.orderNo}/pay`, {});
  expect(paid.status).toBe(200);
  const paidBody = (await paid.json()) as { order: OrderDetail };
  return paidBody.order;
}

async function requestResetAndSetPassword(
  baseUrl: string,
  email: string,
  newPassword: string,
): Promise<void> {
  const client = new ShopClient(baseUrl);
  const sent = await client.postJson('/shop/api/email/send-code', { email, purpose: 'reset' });
  expect(sent.status).toBe(200);
  await sent.text();
  const code = latestMailCode(email.trim().toLowerCase());
  const reset = await client.postJson('/shop/api/password/reset', {
    email,
    code,
    password: newPassword,
  });
  expect(reset.status).toBe(200);
  await reset.text();
}

async function activateDirectDevice(
  email: string,
  key: string,
  deviceId: string,
  deviceName?: string,
): Promise<Response> {
  return fetch(`${licenseServer.url}/api/license/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      key,
      deviceId,
      ...(deviceName === undefined ? {} : { deviceName }),
    }),
  });
}

async function getUserDevices(client: ShopClient): Promise<{
  response: Response;
  raw: string;
  body: UserDevicesBody;
}> {
  const response = await client.request('/shop/api/devices');
  const raw = await response.text();
  return {
    response,
    raw,
    body: raw === '' ? ({} as UserDevicesBody) : (JSON.parse(raw) as UserDevicesBody),
  };
}

async function createShop(
  options: {
    licenseApiUrl?: string;
    secureCookies?: boolean;
    priceCents?: number;
    suffix?: string;
    trustProxy?: boolean;
    sessionRateLimitMax?: number;
    sessionRateLimitWindowMs?: number;
    apiRateLimitMax?: number;
    apiRateLimitWindowMs?: number;
    emailVerificationRequired?: boolean;
    paymentMode?: 'mock' | 'webhook';
    paymentWebhookSecret?: string;
  } = {},
): Promise<ShopServerHandle> {
  const suffix = options.suffix ?? 'extra';
  return createShopServer({
    shopDbPath: join(tempDir, `data-${suffix}`, 'shop.db'),
    licenseDbPath: join(tempDir, `data-${suffix}`, 'licenses.db'),
    licenseApiUrl: options.licenseApiUrl ?? licenseServer.url,
    secret: SECRET,
    priceCents: options.priceCents ?? 2990,
    host: '127.0.0.1',
    port: 0,
    secureCookies: options.secureCookies ?? false,
    trustProxy: options.trustProxy ?? false,
    sessionRateLimitMax: options.sessionRateLimitMax ?? 0,
    ...(options.sessionRateLimitWindowMs === undefined
      ? {}
      : { sessionRateLimitWindowMs: options.sessionRateLimitWindowMs }),
    apiRateLimitMax: options.apiRateLimitMax ?? 0,
    ...(options.apiRateLimitWindowMs === undefined
      ? {}
      : { apiRateLimitWindowMs: options.apiRateLimitWindowMs }),
    sendMail: fakeSendMail,
    emailVerificationRequired: options.emailVerificationRequired ?? false,
    ...(options.paymentMode === undefined ? {} : { paymentMode: options.paymentMode }),
    ...(options.paymentWebhookSecret === undefined
      ? {}
      : { paymentWebhookSecret: options.paymentWebhookSecret }),
    now: () => clock,
  });
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-shop-'));
  mailbox = [];
  clock = Date.parse('2026-12-17T08:00:00.000Z');
  privateKeyPath = join(tempDir, 'keys', 'private.pem');
  licenseDbPath = join(tempDir, 'data', 'licenses.db');
  shopDbPath = join(tempDir, 'data', 'shop.db');
  writeKeyPair(privateKeyPath);
  licenseServer = await createServer({
    dbPath: licenseDbPath,
    privateKeyPath,
    host: '127.0.0.1',
    port: 0,
    rateLimitMax: 0,
    now: () => clock,
  });
  shop = await createShopServer({
    shopDbPath,
    licenseDbPath,
    licenseApiUrl: licenseServer.url,
    secret: SECRET,
    priceCents: 2990,
    host: '127.0.0.1',
    port: 0,
    secureCookies: false,
    sessionRateLimitMax: 0,
    apiRateLimitMax: 0,
    sendMail: fakeSendMail,
    emailVerificationRequired: false,
    now: () => clock,
  });
});

afterEach(async () => {
  await shop.close();
  await licenseServer.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('配置、静态页面与安全头', () => {
  it('GET /shop/api/config 返回商品配置与安全头', async () => {
    const response = await fetch(`${shop.url}/shop/api/config`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('content-security-policy')).toBe(EXPECTED_CSP);
    const raw = await response.text();
    expect(raw).not.toContain(SECRET);
    expect(JSON.parse(raw)).toEqual({
      productName: 'Mdleaf 永久授权',
      priceCents: 2990,
      currency: 'CNY',
      mockPayment: true,
      paymentMode: 'mock',
      emailVerificationRequired: false,
      testEnvironment: false,
    });
  });

  it('/shop 301 到 /shop/，静态资源返回正确类型与安全头', async () => {
    const redirect = await fetch(`${shop.url}/shop`, { redirect: 'manual' });
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('location')).toBe('/shop/');
    await redirect.text();

    const expectations: Array<[string, string, string]> = [
      ['/shop/', 'text/html; charset=utf-8', 'Mdleaf 授权商店'],
      ['/shop/app.js', 'application/javascript; charset=utf-8', '/shop/api/session'],
      ['/shop/styles.css', 'text/css; charset=utf-8', '.order-card'],
    ];
    for (const [path, contentType, marker] of expectations) {
      const response = await fetch(`${shop.url}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(contentType);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('content-security-policy')).toBe(EXPECTED_CSP);
      expect(await response.text()).toContain(marker);
    }
  });

  it('页面使用同源脚本、无内联脚本/事件处理器/内联样式，脚本不使用危险 API', async () => {
    const html = await (await fetch(`${shop.url}/shop/`)).text();
    const js = await (await fetch(`${shop.url}/shop/app.js`)).text();
    expect(html).toContain('src="./app.js"');
    expect(html).toContain('href="./styles.css"');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).not.toMatch(/https?:\/\//i);
    // 前台不再提供网页设备激活区域
    expect(html).not.toContain('license-key-input');
    expect(html).not.toContain('activate-btn');
    expect(html).not.toContain('去激活设备');
    expect(html).not.toContain('设备激活');
    expect(html).toContain('设置 → 许可');
    expect(js).not.toContain('innerHTML');
    expect(js).not.toContain('eval(');
    expect(js).not.toContain('document.write');
    expect(js).not.toContain('/shop/api/license/');
    expect(js).not.toContain('localStorage');
    expect(js).toContain(
      '授权码已签发，请在 Mdleaf 桌面端 设置 → 许可 输入购买邮箱与授权码完成激活',
    );
  });

  it('未知路径 404、方法不匹配 405、未匹配 API 返回 JSON 404', async () => {
    for (const path of ['/shop/index.html', '/shop/unknown.js', '/shop/sub/page', '/nope']) {
      const response = await fetch(`${shop.url}${path}`);
      expect(response.status).toBe(404);
      await response.text();
    }
    const unknownApi = await fetch(`${shop.url}/shop/api/nope`);
    expect(unknownApi.status).toBe(404);
    expect(unknownApi.headers.get('content-type')).toContain('application/json');
    expect(((await unknownApi.json()) as ApiErrorBody).code).toBe('not_found');

    const postUnknownApi = await fetch(`${shop.url}/shop/api/orders/abc/unknown`, {
      method: 'POST',
    });
    expect(postUnknownApi.status).toBe(404);
    expect(((await postUnknownApi.json()) as ApiErrorBody).code).toBe('not_found');

    for (const path of ['/shop', '/shop/', '/shop/app.js', '/shop/styles.css']) {
      for (const method of ['POST', 'PUT', 'DELETE']) {
        const response = await fetch(`${shop.url}${path}`, {
          method,
          redirect: 'manual',
        });
        expect(response.status).toBe(405);
        expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
      }
    }

    const methodCases: Array<[string, string]> = [
      ['GET', '/shop/api/session'],
      ['POST', '/shop/api/config'],
      ['GET', '/shop/api/logout'],
      ['POST', '/shop/api/me'],
      ['PUT', '/shop/api/orders'],
      ['GET', '/shop/api/orders/whatever/pay'],
    ];
    for (const [method, path] of methodCases) {
      const response = await fetch(`${shop.url}${path}`, { method });
      expect(response.status).toBe(405);
      expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
    }
  });

  it('畸形 JSON、空请求体、非对象 JSON、超大请求体返回 400 invalid_request', async () => {
    const badBodies = [
      '',
      '{',
      '[]',
      '"a@example.com"',
      'null',
      JSON.stringify({ email: 123 }),
      JSON.stringify({
        email: 'a@example.com',
        password: TEST_PASSWORD,
        mode: 'register',
        pad: 'x'.repeat(70 * 1024),
      }),
    ];
    for (const body of badBodies) {
      const response = await fetch(`${shop.url}/shop/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(typeof errorBody.message).toBe('string');
    }
  });
});

describe('注册、登录与会话', () => {
  it('新邮箱注册 registered:true，同邮箱再次登录 registered:false，Cookie 属性正确', async () => {
    const client = new ShopClient(shop.url);
    const first = await client.postJson('/shop/api/session', {
      email: '  NewUser@Example.com ',
      password: TEST_PASSWORD,
      mode: 'register',
    });
    expect(first.status).toBe(200);
    const setCookie = findSessionSetCookie(first);
    expect(setCookie).not.toBeNull();
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/shop');
    expect(setCookie).toContain('Max-Age=604800');
    expect(setCookie).not.toContain('Secure');
    const token = setCookie!.split(';')[0]!.slice(SESSION_COOKIE.length + 1);
    expect(token.length).toBeGreaterThanOrEqual(40);
    const firstRaw = await first.text();
    const firstBody = JSON.parse(firstRaw) as {
      ok: boolean;
      mode: string;
      registered: boolean;
      customer: { email: string; createdAt: string };
    };
    expect(firstBody).toEqual({
      ok: true,
      mode: 'register',
      registered: true,
      customer: { email: 'newuser@example.com', createdAt: new Date(clock).toISOString() },
    });
    expect(JSON.stringify(firstBody)).not.toContain(SECRET);
    expect(JSON.stringify(firstBody)).not.toContain(token);
    expect(firstRaw).not.toContain(TEST_PASSWORD);
    expect(firstRaw).not.toContain('scrypt$');
    expect(firstRaw).not.toContain('password_hash');
    expect(firstRaw).not.toContain('passwordHash');

    const secondClient = new ShopClient(shop.url);
    const second = await secondClient.login('NEWUSER@example.com');
    expect(second.status).toBe(200);
    const secondRaw = await second.text();
    const secondBody = JSON.parse(secondRaw) as {
      ok: boolean;
      mode: string;
      registered: boolean;
      passwordSet: boolean;
      customer: { email: string; createdAt: string };
    };
    expect(secondBody).toEqual({
      ok: true,
      mode: 'login',
      registered: false,
      passwordSet: false,
      customer: { email: 'newuser@example.com', createdAt: new Date(clock).toISOString() },
    });
    expect(secondRaw).not.toContain(TEST_PASSWORD);
    expect(secondRaw).not.toContain('scrypt$');
    const secondSetCookie = findSessionSetCookie(second);
    expect(secondSetCookie).not.toBeNull();
    expect(secondSetCookie).not.toBe(setCookie);
  });

  it('非法邮箱返回 400 invalid_request，合法大小写/前后空白邮箱规范化后注册', async () => {
    const client = new ShopClient(shop.url);
    const invalidEmails: unknown[] = [
      '',
      '   ',
      'not-an-email',
      'plainaddress',
      'a@b',
      'a@localhost',
      'a b@example.com',
      'user@exa mple.com',
      'a\tb@example.com',
      'a\u0000b@example.com',
      'a@@example.com',
      'a..b@example.com',
      '.abc@example.com',
      'abc.@example.com',
      'a@-example.com',
      'a@example-.com',
      'a@exa_mple.com',
      'a@example..com',
      'a@example.c',
      'a@example.12',
      `${'a'.repeat(65)}@example.com`,
      `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`,
      ['a@example.com'],
      123,
      null,
      undefined,
    ];
    for (const email of invalidEmails) {
      const response = await client.postJson('/shop/api/session', {
        email,
        password: TEST_PASSWORD,
        mode: 'register',
      });
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(errorBody.message).toBe('邮箱格式不正确');
      expect(findSessionSetCookie(response)).toBeNull();
    }

    const validEmails: Array<[string, string]> = [
      ['  Mixed.Case+Tag@Example.COM  ', 'mixed.case+tag@example.com'],
      ['a@b.io', 'a@b.io'],
      ['user@example.xn--p1ai', 'user@example.xn--p1ai'],
    ];
    let index = 0;
    for (const [input, normalized] of validEmails) {
      const response = await client.postJson('/shop/api/session', {
        email: input,
        password: TEST_PASSWORD,
        mode: 'register',
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { customer: { email: string } };
      expect(body.customer.email).toBe(normalized);
      index += 1;
    }
    expect(index).toBe(validEmails.length);
  });

  it('密码缺失、非字符串、过短或过长返回 400；8 位与 128 位可注册；不 trim 密码', async () => {
    const client = new ShopClient(shop.url);
    const badPasswords: unknown[] = [
      undefined,
      null,
      12345678,
      ['12345678'],
      { value: '12345678' },
      '1234567',
      'x'.repeat(129),
      '密'.repeat(7),
    ];
    for (const password of badPasswords) {
      const body: Record<string, unknown> = { email: 'pw@example.com', mode: 'register' };
      if (password !== undefined) body.password = password;
      const response = await client.postJson('/shop/api/session', body);
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(errorBody.message).toBe('密码长度需为 8–128 个字符');
      expect(findSessionSetCookie(response)).toBeNull();
    }

    const boundaryCases: Array<[string, string]> = [
      ['pw8@example.com', 'abcdefgh'],
      ['pw128@example.com', 'x'.repeat(128)],
      ['pw-unicode@example.com', '密码密码密码密码'],
      ['pw-spaces@example.com', '        '],
    ];
    for (const [email, password] of boundaryCases) {
      const response = await client.register(email, password);
      expect(response.status).toBe(200);
      await response.text();
      const loginClient = new ShopClient(shop.url);
      const ok = await loginClient.login(email, password);
      expect(ok.status).toBe(200);
      await ok.text();
    }

    // 首尾空格保留：去掉首尾空格后的密码不能登录，原样密码可登录
    const spaced = await new ShopClient(shop.url).register(
      'pw-trim@example.com',
      '  spaced-pass  ',
    );
    expect(spaced.status).toBe(200);
    await spaced.text();
    const trimmedLogin = await new ShopClient(shop.url).login('pw-trim@example.com', 'spaced-pass');
    expect(trimmedLogin.status).toBe(401);
    expect(((await trimmedLogin.json()) as ApiErrorBody).code).toBe('invalid_credentials');
    const exactLogin = await new ShopClient(shop.url).login(
      'pw-trim@example.com',
      '  spaced-pass  ',
    );
    expect(exactLogin.status).toBe(200);
    await exactLogin.text();
  });

  it('mode 缺失或非法返回 400 invalid_request', async () => {
    const client = new ShopClient(shop.url);
    for (const mode of [undefined, '', 'signup', 'REGISTER', 'LOGIN', 1, null, ['login']]) {
      const body: Record<string, unknown> = { email: 'mode@example.com', password: TEST_PASSWORD };
      if (mode !== undefined) body.mode = mode;
      const response = await client.postJson('/shop/api/session', body);
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(typeof errorBody.message).toBe('string');
    }
  });

  it('register 已存在邮箱返回 409 email_taken，不覆盖原密码且不创建会话', async () => {
    const client = new ShopClient(shop.url);
    const first = await client.register('duplicate@example.com', 'first-password-1');
    expect(first.status).toBe(200);
    await first.text();

    const duplicate = await new ShopClient(shop.url).register(
      '  DUPLICATE@Example.com ',
      'second-password-2',
    );
    expect(duplicate.status).toBe(409);
    const duplicateRaw = await duplicate.text();
    expect(JSON.parse(duplicateRaw)).toEqual({
      code: 'email_taken',
      message: '该邮箱已注册，请直接登录',
    });
    expect(findSessionSetCookie(duplicate)).toBeNull();
    expect(duplicateRaw).not.toContain('second-password-2');

    // 原密码仍可登录，新密码无效
    const okOld = await new ShopClient(shop.url).login('duplicate@example.com', 'first-password-1');
    expect(okOld.status).toBe(200);
    await okOld.text();
    const failNew = await new ShopClient(shop.url).login(
      'duplicate@example.com',
      'second-password-2',
    );
    expect(failNew.status).toBe(401);
    expect(((await failNew.json()) as ApiErrorBody).code).toBe('invalid_credentials');
  });

  it('login 未注册邮箱与错误密码均返回 401 invalid_credentials，正确密码登录成功', async () => {
    const unknown = await new ShopClient(shop.url).login('nobody@example.com');
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual({
      code: 'invalid_credentials',
      message: '邮箱或密码不正确',
    });
    expect(findSessionSetCookie(unknown)).toBeNull();

    const registered = await new ShopClient(shop.url).register(
      'login-case@example.com',
      'correct-password',
    );
    expect(registered.status).toBe(200);
    await registered.text();

    const wrong = await new ShopClient(shop.url).login('login-case@example.com', 'wrong-password');
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({
      code: 'invalid_credentials',
      message: '邮箱或密码不正确',
    });
    expect(findSessionSetCookie(wrong)).toBeNull();

    const ok = await new ShopClient(shop.url).login(
      '  LOGIN-CASE@Example.COM ',
      'correct-password',
    );
    expect(ok.status).toBe(200);
    const okRaw = await ok.text();
    expect(okRaw).not.toContain('correct-password');
    expect(okRaw).not.toContain('scrypt$');
    const okBody = JSON.parse(okRaw) as {
      ok: boolean;
      mode: string;
      registered: boolean;
      passwordSet: boolean;
      customer: { email: string };
    };
    expect(okBody).toEqual({
      ok: true,
      mode: 'login',
      registered: false,
      passwordSet: false,
      customer: { email: 'login-case@example.com', createdAt: new Date(clock).toISOString() },
    });
    expect(findSessionSetCookie(ok)).not.toBeNull();
  });

  it('老账号（password_hash 为 NULL）禁止首次登录直接设置密码，必须通过邮箱验证码重置', async () => {
    const legacyEmail = 'legacy@example.com';
    const legacyCreatedAt = new Date(clock - 60_000).toISOString();
    const db = new DatabaseSync(shopDbPath);
    try {
      db.prepare('INSERT INTO shop_customers (id, email, created_at) VALUES (?, ?, ?)').run(
        'cus_legacy0001',
        legacyEmail,
        legacyCreatedAt,
      );
    } finally {
      db.close();
    }

    const firstPassword = 'legacy-first-password';
    const first = await new ShopClient(shop.url).login('  LEGACY@Example.com ', firstPassword);
    expect(first.status).toBe(403);
    expect(findSessionSetCookie(first)).toBeNull();
    expect(await first.json()).toEqual({
      code: 'password_setup_required',
      message: '该账号尚未设置密码，请使用“找回密码”通过邮箱验证码设置密码',
    });
    const beforeResetDb = new DatabaseSync(shopDbPath);
    try {
      const row = beforeResetDb
        .prepare('SELECT password_hash FROM shop_customers WHERE email = ?')
        .get(legacyEmail) as { password_hash: string | null } | undefined;
      expect(row?.password_hash).toBeNull();
    } finally {
      beforeResetDb.close();
    }

    await requestResetAndSetPassword(shop.url, '  LEGACY@Example.com ', firstPassword);
    const verifyDb = new DatabaseSync(shopDbPath);
    try {
      const row = verifyDb
        .prepare('SELECT password_hash FROM shop_customers WHERE email = ?')
        .get(legacyEmail) as { password_hash: string | null } | undefined;
      expect(row?.password_hash).toBeTruthy();
      expect(row!.password_hash).not.toBe(firstPassword);
      expect(row!.password_hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
      expect(verifyPassword(firstPassword, row!.password_hash!)).toBe(true);
    } finally {
      verifyDb.close();
    }

    const wrong = await new ShopClient(shop.url).login(legacyEmail, 'legacy-second-password');
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({
      code: 'invalid_credentials',
      message: '邮箱或密码不正确',
    });

    const again = await new ShopClient(shop.url).login(legacyEmail, firstPassword);
    expect(again.status).toBe(200);
    const againBody = (await again.json()) as { passwordSet: boolean; mode: string };
    expect(againBody.passwordSet).toBe(false);
    expect(againBody.mode).toBe('login');
  });

  it('数据库密码哈希使用 scrypt+随机盐，不含明文，相同密码产生不同盐/哈希', async () => {
    const password = 'shared-password-123';
    for (const email of ['hash-a@example.com', 'hash-b@example.com']) {
      const response = await new ShopClient(shop.url).register(email, password);
      expect(response.status).toBe(200);
      await response.text();
    }
    const db = new DatabaseSync(shopDbPath);
    try {
      const rows = db
        .prepare('SELECT email, password_hash FROM shop_customers ORDER BY email')
        .all() as unknown as Array<{ email: string; password_hash: string | null }>;
      expect(rows).toHaveLength(2);
      const hashes: string[] = [];
      for (const row of rows) {
        expect(row.password_hash).toBeTruthy();
        expect(row.password_hash).not.toContain(password);
        expect(row.password_hash).not.toBe(password);
        expect(row.password_hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
        expect(verifyPassword(password, row.password_hash!)).toBe(true);
        expect(verifyPassword('another-password', row.password_hash!)).toBe(false);
        hashes.push(row.password_hash!);
      }
      expect(hashes[0]).not.toBe(hashes[1]);
      const salts = hashes.map((hash) => hash.split('$')[4]);
      expect(salts[0]).not.toBe(salts[1]);
    } finally {
      db.close();
    }
  });

  it('旧库（无 password_hash 列）启动时自动迁移加列，保留原有账号与订单', async () => {
    const legacyDbPath = join(tempDir, 'legacy-schema', 'shop.db');
    mkdirSync(join(tempDir, 'legacy-schema'), { recursive: true });
    const oldDb = new DatabaseSync(legacyDbPath);
    const createdAt = new Date(clock - 120_000).toISOString();
    try {
      oldDb.exec(`
        CREATE TABLE shop_customers (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE shop_orders (
          id TEXT PRIMARY KEY,
          order_no TEXT UNIQUE NOT NULL,
          customer_id TEXT NOT NULL,
          email TEXT NOT NULL,
          product TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          paid_at TEXT,
          license_id TEXT,
          license_key_cipher TEXT
        );
      `);
      oldDb
        .prepare('INSERT INTO shop_customers (id, email, created_at) VALUES (?, ?, ?)')
        .run('cus_old1', 'old1@example.com', createdAt);
      oldDb
        .prepare('INSERT INTO shop_customers (id, email, created_at) VALUES (?, ?, ?)')
        .run('cus_old2', 'old2@example.com', createdAt);
      oldDb
        .prepare(
          `INSERT INTO shop_orders
            (id, order_no, customer_id, email, product, amount_cents, status, created_at, paid_at, license_id, license_key_cipher)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL, NULL)`,
        )
        .run(
          'ord_old1',
          'MD-20261217-OLD001',
          'cus_old1',
          'old1@example.com',
          'Mdleaf 永久授权',
          2990,
          createdAt,
        );
    } finally {
      oldDb.close();
    }

    const legacyShop = await createShopServer({
      shopDbPath: legacyDbPath,
      licenseDbPath: join(tempDir, 'legacy-schema', 'licenses.db'),
      licenseApiUrl: licenseServer.url,
      secret: SECRET,
      priceCents: 2990,
      host: '127.0.0.1',
      port: 0,
      sessionRateLimitMax: 0,
      apiRateLimitMax: 0,
      sendMail: fakeSendMail,
      emailVerificationRequired: false,
      now: () => clock,
    });
    try {
      const columnsDb = new DatabaseSync(legacyDbPath);
      try {
        const columns = columnsDb
          .prepare('PRAGMA table_info(shop_customers)')
          .all() as unknown as Array<{
          name: string;
        }>;
        expect(columns.some((column) => column.name === 'password_hash')).toBe(true);
        const rows = columnsDb
          .prepare('SELECT id, email, created_at, password_hash FROM shop_customers ORDER BY id')
          .all() as unknown as Array<{
          id: string;
          email: string;
          created_at: string;
          password_hash: string | null;
        }>;
        expect(rows.map((row) => row.email)).toEqual(['old1@example.com', 'old2@example.com']);
        expect(rows.every((row) => row.password_hash === null)).toBe(true);
        const order = columnsDb
          .prepare('SELECT order_no, email, status FROM shop_orders WHERE id = ?')
          .get('ord_old1') as { order_no: string; email: string; status: string } | undefined;
        expect(order).toEqual({
          order_no: 'MD-20261217-OLD001',
          email: 'old1@example.com',
          status: 'pending',
        });
      } finally {
        columnsDb.close();
      }

      const oldBlocked = await new ShopClient(legacyShop.url).login(
        'old1@example.com',
        'old-account-pass',
      );
      expect(oldBlocked.status).toBe(403);
      expect(((await oldBlocked.json()) as ApiErrorBody).code).toBe('password_setup_required');

      await requestResetAndSetPassword(legacyShop.url, 'old1@example.com', 'old-account-pass');
      const oldClient = new ShopClient(legacyShop.url);
      const firstLogin = await oldClient.login('old1@example.com', 'old-account-pass');
      expect(firstLogin.status).toBe(200);
      const firstBody = (await firstLogin.json()) as { passwordSet: boolean };
      expect(firstBody.passwordSet).toBe(false);
      const orders = await oldClient.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
      expect(orders.response.status).toBe(200);
      expect(orders.body.orders.map((order) => order.orderNo)).toEqual(['MD-20261217-OLD001']);
      expect(orders.body.orders[0]!.status).toBe('pending');

      await requestResetAndSetPassword(legacyShop.url, 'old2@example.com', 'old-account-pass-2');
      const secondLogin = await new ShopClient(legacyShop.url).login(
        'old2@example.com',
        'old-account-pass-2',
      );
      expect(secondLogin.status).toBe(200);
      expect(((await secondLogin.json()) as { passwordSet: boolean }).passwordSet).toBe(false);
    } finally {
      await legacyShop.close();
    }
  });

  it('/me 无 Cookie 401、有 Cookie 200；logout 删除会话并清 Cookie', async () => {
    const anonymous = new ShopClient(shop.url);
    const unauthorized = await anonymous.request('/shop/api/me');
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ code: 'unauthorized', message: '请先登录' });

    const forged = await fetch(`${shop.url}/shop/api/me`, {
      headers: { Cookie: `${SESSION_COOKIE}=not-a-real-token` },
    });
    expect(forged.status).toBe(401);
    await forged.text();

    const client = new ShopClient(shop.url);
    await (await client.register('user@example.com')).text();
    const me = await client.getJson<{ customer: { email: string; createdAt: string } }>(
      '/shop/api/me',
    );
    expect(me.response.status).toBe(200);
    expect(me.body.customer.email).toBe('user@example.com');
    expect(me.body.customer.createdAt).toBe(new Date(clock).toISOString());

    const oldCookie = client.cookie;
    const logout = await client.request('/shop/api/logout', { method: 'POST' });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    const clearCookie = findSessionSetCookie(logout);
    expect(clearCookie).toContain('Max-Age=0');
    expect(clearCookie).toContain('Path=/shop');
    expect(client.cookie).toBe('');

    // 旧 Cookie 对应的会话已从数据库删除
    const reuse = await fetch(`${shop.url}/shop/api/me`, {
      headers: { Cookie: oldCookie },
    });
    expect(reuse.status).toBe(401);
    await reuse.text();

    // 无会话调用 logout 也返回 ok
    const anonymousLogout = await anonymous.request('/shop/api/logout', { method: 'POST' });
    expect(anonymousLogout.status).toBe(200);
    expect(await anonymousLogout.json()).toEqual({ ok: true });
    const anonymousClear = findSessionSetCookie(anonymousLogout);
    expect(anonymousClear).toContain('Max-Age=0');
  });

  it('会话 7 天后过期，/me 返回 401', async () => {
    const client = new ShopClient(shop.url);
    await (await client.register('expire@example.com')).text();
    clock += 7 * 24 * 60 * 60 * 1000 - 1000;
    const alive = await client.request('/shop/api/me');
    expect(alive.status).toBe(200);
    await alive.text();
    clock += 2000;
    const expired = await client.request('/shop/api/me');
    expect(expired.status).toBe(401);
    expect(((await expired.json()) as ApiErrorBody).code).toBe('unauthorized');
  });

  it('secureCookies:true 时会话 Cookie 带 Secure', async () => {
    const secureShop = await createShop({ secureCookies: true, suffix: 'secure' });
    try {
      const response = await fetch(`${secureShop.url}/shop/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'secure@example.com',
          password: TEST_PASSWORD,
          mode: 'register',
        }),
      });
      expect(response.status).toBe(200);
      const setCookie = findSessionSetCookie(response);
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      await response.text();

      const logout = await fetch(`${secureShop.url}/shop/api/logout`, {
        method: 'POST',
      });
      const cleared = findSessionSetCookie(logout);
      expect(cleared).toContain('Secure');
      expect(cleared).toContain('Max-Age=0');
      await logout.text();
    } finally {
      await secureShop.close();
    }
  });
});

describe('订单、模拟支付与发码', () => {
  it('未登录访问订单接口返回 401', async () => {
    const client = new ShopClient(shop.url);
    for (const [method, path] of [
      ['GET', '/shop/api/orders'],
      ['POST', '/shop/api/orders'],
      ['POST', '/shop/api/orders/MD-20261217-ABC123/pay'],
    ] as const) {
      const response = await client.request(path, { method });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ code: 'unauthorized', message: '请先登录' });
    }
  });

  it('创建 pending 订单、订单号格式与金额正确，列表按创建时间倒序且仅含本人订单', async () => {
    const client = new ShopClient(shop.url);
    await (await client.register('buyer@example.com')).text();

    const first = await client.postJson('/shop/api/orders', {});
    expect(first.status).toBe(200);
    const firstRaw = await first.text();
    expect(firstRaw).not.toContain(SECRET);
    const firstOrder = (JSON.parse(firstRaw) as { order: OrderDetail }).order;
    expect(firstOrder.orderNo).toMatch(/^MD-20261217-[A-Z0-9]{6}$/);
    expect(firstOrder).toEqual({
      orderNo: firstOrder.orderNo,
      product: 'Mdleaf 永久授权',
      amountCents: 2990,
      currency: 'CNY',
      status: 'pending',
      createdAt: new Date(clock).toISOString(),
      paidAt: null,
      licenseId: null,
      licenseKey: null,
      maxDevices: 2,
      activeDevices: 0,
    });

    clock += 1000;
    const second = await client.postJson('/shop/api/orders', {});
    expect(second.status).toBe(200);
    const secondOrder = ((await second.json()) as { order: OrderDetail }).order;
    expect(secondOrder.orderNo).not.toBe(firstOrder.orderNo);

    const list = await client.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(list.response.status).toBe(200);
    expect(list.body.orders.map((item) => item.orderNo)).toEqual([
      secondOrder.orderNo,
      firstOrder.orderNo,
    ]);
    expect(list.body.orders[0]!.status).toBe('pending');
    expect(list.body.orders[0]!.licenseKey).toBeNull();

    // 另一用户看不到该用户订单
    const other = new ShopClient(shop.url);
    await (await other.register('other@example.com')).text();
    const otherList = await other.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(otherList.body.orders).toEqual([]);
  });

  it('模拟支付签发真实授权并加密落库，重复支付幂等不重复签发', async () => {
    const client = new ShopClient(shop.url);
    await (await client.register('buyer@example.com')).text();
    const created = await client.postJson('/shop/api/orders', {});
    const { order } = (await created.json()) as { order: OrderDetail };

    clock += 5000;
    const paid = await client.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
    expect(paid.status).toBe(200);
    const paidRaw = await paid.text();
    expect(paidRaw).not.toContain(SECRET);
    const paidOrder = (JSON.parse(paidRaw) as { order: OrderDetail }).order;
    expect(paidOrder.status).toBe('paid');
    expect(paidOrder.paidAt).toBe(new Date(clock).toISOString());
    expect(paidOrder.licenseId).toMatch(/^lic_[0-9a-f]+$/);
    expect(paidOrder.licenseKey).not.toBeNull();
    const licenseKey = paidOrder.licenseKey!;
    expect(licenseKey).toMatch(/^MDLF(?:-[A-Z0-9]{4}){4}$/);
    expect(isValidLicenseKey(licenseKey)).toBe(true);
    expect(paidOrder.maxDevices).toBe(2);
    expect(paidOrder.activeDevices).toBe(0);
    expect(paidOrder.amountCents).toBe(2990);

    // 授权库里出现真实记录，note 为订单号，哈希匹配
    const licenses = licenseServer.store.listLicenses({ email: 'buyer@example.com' });
    expect(licenses).toHaveLength(1);
    expect(licenses[0]!.id).toBe(paidOrder.licenseId);
    expect(licenses[0]!.note).toBe(order.orderNo);
    expect(licenses[0]!.keyHash).toBe(hashLicenseKey(licenseKey));
    expect(licenses[0]!.status).toBe('active');
    expect(licenses[0]!.email).toBe('buyer@example.com');

    // 独立连接授权库也能读到（WAL 并发）
    const independent = new LicenseStore(licenseDbPath);
    try {
      const found = independent.findLicenseByKeyHash(hashLicenseKey(licenseKey));
      expect(found?.id).toBe(paidOrder.licenseId);
      expect(found?.note).toBe(order.orderNo);
    } finally {
      independent.close();
    }

    // 重复支付幂等：返回同一授权码，授权数量不增加
    clock += 5000;
    const again = await client.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
    expect(again.status).toBe(200);
    const againOrder = ((await again.json()) as { order: OrderDetail }).order;
    expect(againOrder.licenseKey).toBe(licenseKey);
    expect(againOrder.licenseId).toBe(paidOrder.licenseId);
    expect(againOrder.paidAt).toBe(paidOrder.paidAt);
    expect(licenseServer.store.listLicenses({ email: 'buyer@example.com' })).toHaveLength(1);

    // 订单列表返回同一明文授权码
    const list = await client.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(list.body.orders).toHaveLength(1);
    expect(list.body.orders[0]!.licenseKey).toBe(licenseKey);

    // 商店库中授权码为密文，不含明文
    const db = new DatabaseSync(shopDbPath);
    try {
      const row = db
        .prepare(
          'SELECT license_key_cipher, license_id, status FROM shop_orders WHERE order_no = ?',
        )
        .get(order.orderNo) as
        | { license_key_cipher: string; license_id: string; status: string }
        | undefined;
      expect(row).toBeDefined();
      expect(row!.status).toBe('paid');
      expect(row!.license_id).toBe(paidOrder.licenseId);
      expect(row!.license_key_cipher).not.toContain(licenseKey);
      expect(row!.license_key_cipher).not.toContain(SECRET);
      expect(row!.license_key_cipher).not.toBe(licenseKey);
      const parts = row!.license_key_cipher.split('.');
      expect(parts).toHaveLength(3);
      for (const part of parts) expect(part).toMatch(/^[A-Za-z0-9_-]+$/);
    } finally {
      db.close();
    }
    const licenseDb = new DatabaseSync(licenseDbPath);
    try {
      const raw = JSON.stringify(licenseDb.prepare('SELECT * FROM licenses').all());
      expect(raw).not.toContain(licenseKey);
    } finally {
      licenseDb.close();
    }
  });

  it('另一用户不能查看或支付他人订单（404），未知订单也返回 404', async () => {
    const owner = new ShopClient(shop.url);
    await (await owner.register('owner@example.com')).text();
    const created = await owner.postJson('/shop/api/orders', {});
    const { order } = (await created.json()) as { order: OrderDetail };

    const intruder = new ShopClient(shop.url);
    await (await intruder.register('intruder@example.com')).text();

    const payForeign = await intruder.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
    expect(payForeign.status).toBe(404);
    expect(((await payForeign.json()) as ApiErrorBody).code).toBe('not_found');

    const payUnknown = await intruder.postJson('/shop/api/orders/MD-20261217-ZZZZZZ/pay', {});
    expect(payUnknown.status).toBe(404);
    expect(((await payUnknown.json()) as ApiErrorBody).code).toBe('not_found');

    // 越权支付失败后原订单仍为 pending，且只能由拥有者支付
    const list = await owner.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(list.body.orders[0]!.status).toBe('pending');
    const ownerPaid = await owner.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
    expect(ownerPaid.status).toBe(200);
    const ownerOrder = ((await ownerPaid.json()) as { order: OrderDetail }).order;
    expect(ownerOrder.status).toBe('paid');

    // 支付后另一用户仍无法操作该订单
    const payPaidForeign = await intruder.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
    expect(payPaidForeign.status).toBe(404);
    await payPaidForeign.text();
    const intruderList = await intruder.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(intruderList.body.orders).toEqual([]);
  });

  it('可配置价格：priceCents 选项影响 config 与订单金额', async () => {
    const customShop = await createShop({ priceCents: 12345, suffix: 'price' });
    try {
      const config = await fetch(`${customShop.url}/shop/api/config`);
      const configBody = (await config.json()) as { priceCents: number };
      expect(configBody.priceCents).toBe(12345);

      const client = new ShopClient(customShop.url);
      await (await client.register('price@example.com')).text();
      const created = await client.postJson('/shop/api/orders', {});
      const { order } = (await created.json()) as { order: OrderDetail };
      expect(order.amountCents).toBe(12345);
    } finally {
      await customShop.close();
    }
  });
});

describe('公开网页激活代理已移除', () => {
  it('未登录与已登录访问 /shop/api/license/* 均返回 404 not_found', async () => {
    const anonymous = new ShopClient(shop.url);
    const client = new ShopClient(shop.url);
    const order = await createOrderAndPay(client, 'no-proxy@example.com');
    const paths = [
      '/shop/api/license/activate',
      '/shop/api/license/validate',
      '/shop/api/license/deactivate',
    ];
    for (const path of paths) {
      for (const actor of [anonymous, client]) {
        const post = await actor.postJson(path, {
          licenseKey: order.licenseKey,
          deviceId: 'd1',
        });
        expect(post.status).toBe(404);
        const postBody = (await post.json()) as ApiErrorBody;
        expect(postBody.code).toBe('not_found');
        expect(JSON.stringify(postBody)).not.toContain(SECRET);

        const get = await actor.request(path);
        expect(get.status).toBe(404);
        expect(((await get.json()) as ApiErrorBody).code).toBe('not_found');
      }
    }
  });

  it('直接在授权服务激活设备后，用户订单接口仍反映有效设备数', async () => {
    const client = new ShopClient(shop.url);
    const order = await createOrderAndPay(client, 'direct@example.com');
    const activated = await fetch(`${licenseServer.url}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'direct@example.com',
        key: order.licenseKey,
        deviceId: 'dev-1',
      }),
    });
    expect(activated.status).toBe(200);
    await activated.text();

    const list = await client.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(list.body.orders[0]!.activeDevices).toBe(1);
    expect(list.body.orders[0]!.maxDevices).toBe(2);
  });
});

describe('我的设备：查看与自助解绑', () => {
  it('未登录访问 GET /shop/api/devices 与 POST /shop/api/devices/unbind 均返回 401', async () => {
    const anonymous = new ShopClient(shop.url);
    const devices = await anonymous.request('/shop/api/devices');
    expect(devices.status).toBe(401);
    expect(await devices.json()).toEqual({ code: 'unauthorized', message: '请先登录' });

    const unbind = await anonymous.postJson('/shop/api/devices/unbind', {
      licenseId: 'lic_x',
      deviceId: 'dev-1',
    });
    expect(unbind.status).toBe(401);
    expect(await unbind.json()).toEqual({ code: 'unauthorized', message: '请先登录' });
  });

  it('只返回当前用户自己的授权与设备，字段完整且不泄露敏感字段', async () => {
    const clientA = new ShopClient(shop.url);
    const order = await createOrderAndPay(clientA, 'owner-a@example.com');
    const key = order.licenseKey!;

    clock += 1000;
    const firstAt = new Date(clock).toISOString();
    const first = await activateDirectDevice('owner-a@example.com', key, 'dev-1', 'A Laptop');
    expect(first.status).toBe(200);
    await first.text();
    clock += 1000;
    const secondAt = new Date(clock).toISOString();
    const second = await activateDirectDevice('owner-a@example.com', key, 'dev-2', 'A Phone');
    expect(second.status).toBe(200);
    await second.text();

    const got = await getUserDevices(clientA);
    expect(got.response.status).toBe(200);
    expect(got.response.headers.get('content-security-policy')).toBe(EXPECTED_CSP);
    expect(got.response.headers.get('cache-control')).toBe('no-store');
    expect(got.body).toEqual({
      maxDevices: 2,
      licenses: [
        {
          licenseId: order.licenseId,
          email: 'owner-a@example.com',
          licenseStatus: 'active',
          orderNo: order.orderNo,
          activeDevices: 2,
          totalDevices: 2,
          devices: [
            {
              deviceId: 'dev-1',
              deviceName: 'A Laptop',
              activatedAt: firstAt,
              lastSeenAt: firstAt,
              releasedAt: null,
            },
            {
              deviceId: 'dev-2',
              deviceName: 'A Phone',
              activatedAt: secondAt,
              lastSeenAt: secondAt,
              releasedAt: null,
            },
          ],
        },
      ],
    });
    expect(Object.keys(got.body).sort()).toEqual(['licenses', 'maxDevices']);
    expect(Object.keys(got.body.licenses[0]!).sort()).toEqual([
      'activeDevices',
      'devices',
      'email',
      'licenseId',
      'licenseStatus',
      'orderNo',
      'totalDevices',
    ]);
    for (const device of got.body.licenses[0]!.devices) {
      expect(Object.keys(device).sort()).toEqual([
        'activatedAt',
        'deviceId',
        'deviceName',
        'lastSeenAt',
        'releasedAt',
      ]);
    }
    expect(got.raw).not.toContain(key);
    expect(got.raw).not.toContain(SECRET);
    expect(got.raw).not.toContain('keyHash');
    expect(got.raw).not.toContain('key_hash');
    expect(got.raw).not.toContain('licenseKey');

    // 用户 B 看不到 A 的授权与设备，解绑 A 的设备返回 404 且不泄露授权信息
    const clientB = new ShopClient(shop.url);
    await (await clientB.register('owner-b@example.com')).text();
    const bDevices = await getUserDevices(clientB);
    expect(bDevices.response.status).toBe(200);
    expect(bDevices.body).toEqual({ maxDevices: 2, licenses: [] });

    const bUnbindA = await clientB.postJson('/shop/api/devices/unbind', {
      licenseId: order.licenseId,
      deviceId: 'dev-1',
    });
    expect(bUnbindA.status).toBe(404);
    expect(await bUnbindA.json()).toEqual({
      code: 'not_found',
      message: '设备不存在或不属于当前账号',
    });

    // A 的设备仍未受影响
    const aAfter = await getUserDevices(clientA);
    expect(aAfter.body.licenses[0]!.activeDevices).toBe(2);
    expect(aAfter.body.licenses[0]!.devices[0]!.releasedAt).toBeNull();
  });

  it('用户解绑自己的设备后 releasedAt 非空、名额释放可激活第 3 台，重复解绑幂等', async () => {
    const client = new ShopClient(shop.url);
    const order = await createOrderAndPay(client, 'release-me@example.com');
    const key = order.licenseKey!;
    for (const deviceId of ['dev-1', 'dev-2']) {
      clock += 1000;
      const activated = await activateDirectDevice('release-me@example.com', key, deviceId);
      expect(activated.status).toBe(200);
      await activated.text();
    }

    clock += 1000;
    const releasedAt = new Date(clock).toISOString();
    const unbind = await client.postJson('/shop/api/devices/unbind', {
      licenseId: `  ${order.licenseId}  `,
      deviceId: '  dev-1  ',
    });
    expect(unbind.status).toBe(200);
    expect(await unbind.json()).toEqual({
      released: true,
      licenseId: order.licenseId,
      deviceId: 'dev-1',
    });

    const after = await getUserDevices(client);
    expect(after.response.status).toBe(200);
    expect(after.body.licenses[0]!.activeDevices).toBe(1);
    expect(after.body.licenses[0]!.totalDevices).toBe(2);
    expect(after.body.licenses[0]!.devices.map((device) => device.deviceId)).toEqual([
      'dev-1',
      'dev-2',
    ]);
    expect(after.body.licenses[0]!.devices[0]!.releasedAt).toBe(releasedAt);
    expect(after.body.licenses[0]!.devices[1]!.releasedAt).toBeNull();

    // 释放名额后可激活第 3 台设备
    clock += 1000;
    const third = await activateDirectDevice('release-me@example.com', key, 'dev-3', 'New Device');
    expect(third.status).toBe(200);
    await third.text();
    const afterThird = await getUserDevices(client);
    expect(afterThird.body.licenses[0]!.activeDevices).toBe(2);
    expect(afterThird.body.licenses[0]!.totalDevices).toBe(3);
    expect(afterThird.body.licenses[0]!.devices.map((device) => device.deviceId)).toEqual([
      'dev-1',
      'dev-2',
      'dev-3',
    ]);

    // 重复解绑幂等，不影响其他有效设备
    const repeat = await client.postJson('/shop/api/devices/unbind', {
      licenseId: order.licenseId,
      deviceId: 'dev-1',
    });
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual({
      released: false,
      licenseId: order.licenseId,
      deviceId: 'dev-1',
    });
    const missingDevice = await client.postJson('/shop/api/devices/unbind', {
      licenseId: order.licenseId,
      deviceId: 'dev-not-exist',
    });
    expect(missingDevice.status).toBe(200);
    expect(await missingDevice.json()).toEqual({
      released: false,
      licenseId: order.licenseId,
      deviceId: 'dev-not-exist',
    });
    const finalState = await getUserDevices(client);
    expect(finalState.body.licenses[0]!.activeDevices).toBe(2);
  });

  it('同一邮箱多个授权时只解绑指定授权的设备；支持吊销状态与无订单授权', async () => {
    const client = new ShopClient(shop.url);
    const order1 = await createOrderAndPay(client, 'multi@example.com');
    clock += 1000;
    const order2 = await createOrderAndPay(client, 'multi@example.com');
    expect(order1.licenseId).not.toBe(order2.licenseId);
    expect(order1.orderNo).not.toBe(order2.orderNo);

    clock += 1000;
    const activate1 = await activateDirectDevice('multi@example.com', order1.licenseKey!, 'dev-1');
    expect(activate1.status).toBe(200);
    await activate1.text();
    clock += 1000;
    const activate2 = await activateDirectDevice('multi@example.com', order2.licenseKey!, 'dev-2');
    expect(activate2.status).toBe(200);
    await activate2.text();

    const before = await getUserDevices(client);
    expect(before.body.licenses.map((license) => license.licenseId)).toEqual([
      order2.licenseId,
      order1.licenseId,
    ]);
    expect(before.body.licenses[0]!.orderNo).toBe(order2.orderNo);
    expect(before.body.licenses[1]!.orderNo).toBe(order1.orderNo);

    const unbind1 = await client.postJson('/shop/api/devices/unbind', {
      licenseId: order1.licenseId,
      deviceId: 'dev-1',
    });
    expect(unbind1.status).toBe(200);
    expect((await unbind1.json()) as { released: boolean }).toEqual({
      released: true,
      licenseId: order1.licenseId,
      deviceId: 'dev-1',
    });

    const after = await getUserDevices(client);
    const license1 = after.body.licenses.find((license) => license.licenseId === order1.licenseId)!;
    const license2 = after.body.licenses.find((license) => license.licenseId === order2.licenseId)!;
    expect(license1.activeDevices).toBe(0);
    expect(license1.devices[0]!.releasedAt).not.toBeNull();
    expect(license2.activeDevices).toBe(1);
    expect(license2.devices[0]!.releasedAt).toBeNull();

    // 吊销其中一个授权后 licenseStatus 为 revoked，有效设备数按 0 返回
    licenseServer.store.revokeLicenses({ email: 'multi@example.com', now: clock });
    const revoked = await getUserDevices(client);
    expect(revoked.body.licenses.every((license) => license.licenseStatus === 'revoked')).toBe(
      true,
    );
    expect(revoked.body.licenses.every((license) => license.activeDevices === 0)).toBe(true);
    const revokedLicense2 = revoked.body.licenses.find(
      (license) => license.licenseId === order2.licenseId,
    )!;
    expect(revokedLicense2.totalDevices).toBe(1);
    expect(revokedLicense2.devices[0]!.releasedAt).toBeNull();

    // 没有对应订单的授权 orderNo 为 null
    const directLicense = licenseServer.store.issueLicense({
      email: 'direct-license@example.com',
      keyHash: hashLicenseKey(generateLicenseKey()),
      now: clock,
    });
    const directClient = new ShopClient(shop.url);
    await (await directClient.register('direct-license@example.com')).text();
    const direct = await getUserDevices(directClient);
    expect(direct.response.status).toBe(200);
    expect(direct.body.licenses).toHaveLength(1);
    expect(direct.body.licenses[0]).toEqual({
      licenseId: directLicense.id,
      email: 'direct-license@example.com',
      licenseStatus: 'active',
      orderNo: null,
      activeDevices: 0,
      totalDevices: 0,
      devices: [],
    });
  });

  it('参数校验失败 400、畸形/超大 JSON 400、方法不匹配 405', async () => {
    const client = new ShopClient(shop.url);
    const order = await createOrderAndPay(client, 'validate-device@example.com');

    const badBodies: unknown[] = [
      '',
      '{',
      '[]',
      'null',
      '{}',
      JSON.stringify({ licenseId: order.licenseId }),
      JSON.stringify({ deviceId: 'dev-1' }),
      JSON.stringify({ licenseId: '', deviceId: 'dev-1' }),
      JSON.stringify({ licenseId: '   ', deviceId: 'dev-1' }),
      JSON.stringify({ licenseId: 123, deviceId: 'dev-1' }),
      JSON.stringify({ licenseId: order.licenseId, deviceId: '' }),
      JSON.stringify({ licenseId: order.licenseId, deviceId: '   ' }),
      JSON.stringify({ licenseId: order.licenseId, deviceId: 456 }),
      JSON.stringify({ licenseId: 'a'.repeat(129), deviceId: 'dev-1' }),
      JSON.stringify({ licenseId: order.licenseId, deviceId: 'd'.repeat(129) }),
      JSON.stringify({ licenseId: order.licenseId, deviceId: 'dev-1', pad: 'x'.repeat(70 * 1024) }),
    ];
    for (const body of badBodies) {
      const response = await client.postJson('/shop/api/devices/unbind', body);
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(JSON.stringify(errorBody)).not.toContain(SECRET);
    }

    // 128 字符边界可通过参数校验（之后因授权不存在返回 404）
    const boundary = await client.postJson('/shop/api/devices/unbind', {
      licenseId: 'a'.repeat(128),
      deviceId: 'b'.repeat(128),
    });
    expect(boundary.status).toBe(404);
    expect(((await boundary.json()) as ApiErrorBody).code).toBe('not_found');

    for (const [method, path] of [
      ['POST', '/shop/api/devices'],
      ['PUT', '/shop/api/devices'],
      ['GET', '/shop/api/devices/unbind'],
      ['PUT', '/shop/api/devices/unbind'],
      ['DELETE', '/shop/api/devices/unbind'],
    ] as const) {
      const response = await client.request(path, { method });
      expect(response.status).toBe(405);
      expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
    }
  });
});

describe('邮件与支付配置校验', () => {
  it('resolveShopConfig 拒绝非法支付模式/缺失 webhook 密钥与不完整 SMTP 配置', () => {
    const fakeCwd = tempDir;
    expect(() =>
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_PAYMENT_MODE: 'alipay' }, fakeCwd),
    ).toThrow(/SHOP_PAYMENT_MODE/);
    expect(() =>
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_PAYMENT_MODE: 'webhook' }, fakeCwd),
    ).toThrow(/SHOP_PAYMENT_WEBHOOK_SECRET/);
    expect(() =>
      resolveShopConfig(
        {
          SHOP_SECRET: SECRET,
          SHOP_PAYMENT_MODE: 'webhook',
          SHOP_PAYMENT_WEBHOOK_SECRET: 'short',
        },
        fakeCwd,
      ),
    ).toThrow(/SHOP_PAYMENT_WEBHOOK_SECRET/);
    expect(() =>
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_SMTP_USER: 'user@example.com' }, fakeCwd),
    ).toThrow(/SHOP_SMTP_HOST/);
    expect(() =>
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_SMTP_HOST: 'smtp.example.com' }, fakeCwd),
    ).toThrow(/SHOP_SMTP_FROM/);
    expect(() =>
      resolveShopConfig(
        {
          SHOP_SECRET: SECRET,
          SHOP_SMTP_HOST: 'smtp.example.com',
          SHOP_SMTP_USER: 'user@example.com',
        },
        fakeCwd,
      ),
    ).toThrow(/SHOP_SMTP_PASS/);
    expect(() =>
      resolveShopConfig(
        {
          SHOP_SECRET: SECRET,
          SHOP_SMTP_HOST: 'smtp.example.com',
          SHOP_SMTP_PORT: '70000',
          SHOP_SMTP_USER: 'user@example.com',
          SHOP_SMTP_PASS: 'pass',
        },
        fakeCwd,
      ),
    ).toThrow(/SHOP_SMTP_PORT/);
    expect(() =>
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_EMAIL_CODE_TTL_MS: '0' }, fakeCwd),
    ).toThrow(/SHOP_EMAIL_CODE_TTL_MS/);
  });

  it('createShopServer 校验 paymentMode 与 webhook 密钥', async () => {
    await expect(
      createShopServer({
        shopDbPath: join(tempDir, 'bad-payment-mode', 'shop.db'),
        licenseDbPath: join(tempDir, 'bad-payment-mode', 'licenses.db'),
        licenseApiUrl: licenseServer.url,
        secret: SECRET,
        port: 0,
        paymentMode: 'alipay' as 'mock',
      }),
    ).rejects.toThrow(/paymentMode/);
    await expect(
      createShopServer({
        shopDbPath: join(tempDir, 'missing-webhook-secret', 'shop.db'),
        licenseDbPath: join(tempDir, 'missing-webhook-secret', 'licenses.db'),
        licenseApiUrl: licenseServer.url,
        secret: SECRET,
        port: 0,
        paymentMode: 'webhook',
      }),
    ).rejects.toThrow(/SHOP_PAYMENT_WEBHOOK_SECRET/);
  });
});

describe('限流与跨站请求防护', () => {
  it('会话接口按 IP 限流并返回 429，窗口过后恢复；限速先于请求体校验', async () => {
    const limited = await createShop({
      suffix: 'session-rate',
      sessionRateLimitMax: 2,
      sessionRateLimitWindowMs: 60_000,
    });
    try {
      for (let index = 0; index < 2; index += 1) {
        const response = await fetch(`${limited.url}/shop/api/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: `rate-${index}@example.com`,
            password: TEST_PASSWORD,
            mode: 'register',
          }),
        });
        expect(response.status).toBe(200);
        await response.text();
      }
      for (const badBody of ['{', '']) {
        const blocked = await fetch(`${limited.url}/shop/api/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: badBody,
        });
        expect(blocked.status).toBe(429);
        expect(((await blocked.json()) as ApiErrorBody).code).toBe('rate_limited');
      }
      clock += 60_001;
      const recovered = await fetch(`${limited.url}/shop/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'rate-recovered@example.com',
          password: TEST_PASSWORD,
          mode: 'register',
        }),
      });
      expect(recovered.status).toBe(200);
      await recovered.text();
    } finally {
      await limited.close();
    }
  });

  it('公开 API 限速独立于会话限速：超限返回 429，窗口过后恢复', async () => {
    const limited = await createShop({
      suffix: 'api-rate',
      sessionRateLimitMax: 0,
      apiRateLimitMax: 2,
      apiRateLimitWindowMs: 60_000,
    });
    try {
      for (let index = 0; index < 2; index += 1) {
        const response = await fetch(`${limited.url}/shop/api/config`);
        expect(response.status).toBe(200);
        await response.text();
      }
      const blocked = await fetch(`${limited.url}/shop/api/config`);
      expect(blocked.status).toBe(429);
      expect(((await blocked.json()) as ApiErrorBody).code).toBe('rate_limited');
      clock += 60_001;
      const recovered = await fetch(`${limited.url}/shop/api/config`);
      expect(recovered.status).toBe(200);
      await recovered.text();
    } finally {
      await limited.close();
    }
  });

  it('跨站写请求按 Origin 与 Sec-Fetch-Site 拒绝，同源与无 Origin 请求放行', async () => {
    const body = JSON.stringify({
      email: 'origin@example.com',
      password: TEST_PASSWORD,
      mode: 'register',
    });
    const crossOrigin = await fetch(`${shop.url}/shop/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body,
    });
    expect(crossOrigin.status).toBe(403);
    expect(((await crossOrigin.json()) as ApiErrorBody).code).toBe('forbidden_origin');
    expect(findSessionSetCookie(crossOrigin)).toBeNull();

    const crossSite = await fetch(`${shop.url}/shop/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body,
    });
    expect(crossSite.status).toBe(403);
    await crossSite.text();

    const sameOrigin = await fetch(`${shop.url}/shop/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: shop.url },
      body,
    });
    expect(sameOrigin.status).toBe(200);
    expect(findSessionSetCookie(sameOrigin)).not.toBeNull();
    await sameOrigin.text();

    // 只读 GET 不做 Origin 拦截，且无 Origin 的非浏览器客户端照常放行
    const read = await fetch(`${shop.url}/shop/api/config`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(read.status).toBe(200);
    await read.text();
    const noOrigin = await fetch(`${shop.url}/shop/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'origin@example.com',
        password: TEST_PASSWORD,
        mode: 'login',
      }),
    });
    expect(noOrigin.status).toBe(200);
    await noOrigin.text();
  });

  it('JSON 接口拒绝非 application/json 的 Content-Type', async () => {
    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', '']) {
      const headers: Record<string, string> = {};
      if (contentType !== '') headers['Content-Type'] = contentType;
      const response = await fetch(`${shop.url}/shop/api/session`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'ctype@example.com',
          password: TEST_PASSWORD,
          mode: 'register',
        }),
      });
      expect(response.status).toBe(400);
      expect(((await response.json()) as ApiErrorBody).code).toBe('invalid_request');
    }
  });

  it('trustProxy 开启时按 X-Forwarded-For 最后一个合法地址分桶，无法用前缀伪造绕过', async () => {
    const proxied = await createShop({
      suffix: 'proxy-rate',
      trustProxy: true,
      sessionRateLimitMax: 1,
      sessionRateLimitWindowMs: 60_000,
    });
    try {
      const post = (forwarded: string): Promise<Response> =>
        fetch(`${proxied.url}/shop/api/session`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': forwarded,
          },
          body: JSON.stringify({ mode: 'invalid' }),
        });
      const first = await post('203.0.113.1, 198.51.100.10');
      expect(first.status).toBe(400);
      await first.text();
      // 前缀换一个伪造地址，但最后一个地址不变 → 仍命中同一配额
      const spoofed = await post('203.0.113.2, 198.51.100.10');
      expect(spoofed.status).toBe(429);
      await spoofed.text();
      const otherClient = await post('198.51.100.11');
      expect(otherClient.status).toBe(400);
      await otherClient.text();
    } finally {
      await proxied.close();
    }
  });
});

describe('邮箱验证码、找回密码与旧账号保护', () => {
  it('注册必须校验邮箱验证码：缺失/错误/重复使用均失败，正确验证码注册成功', async () => {
    const verified = await createShop({
      suffix: 'verify-register',
      emailVerificationRequired: true,
    });
    try {
      const client = new ShopClient(verified.url);
      const email = 'verify@example.com';
      const noCode = await client.postJson('/shop/api/session', {
        email,
        password: TEST_PASSWORD,
        mode: 'register',
      });
      expect(noCode.status).toBe(400);
      expect(((await noCode.json()) as ApiErrorBody).code).toBe('invalid_code');
      expect(mailbox).toHaveLength(0);

      const sent = await client.postJson('/shop/api/email/send-code', {
        email,
        purpose: 'register',
      });
      expect(sent.status).toBe(200);
      expect(await sent.json()).toEqual({ ok: true, expiresInSeconds: 600 });
      expect(mailbox).toHaveLength(1);
      expect(mailbox[0]!.to).toBe(email);
      const code = latestMailCode(email);
      expect(code).toMatch(/^\d{6}$/u);
      expect(mailbox[0]!.text).not.toContain(TEST_PASSWORD);

      const wrong = await client.postJson('/shop/api/session', {
        email,
        password: TEST_PASSWORD,
        mode: 'register',
        code: code === '000000' ? '111111' : '000000',
      });
      expect(wrong.status).toBe(400);
      expect(((await wrong.json()) as ApiErrorBody).code).toBe('invalid_code');

      const ok = await client.postJson('/shop/api/session', {
        email,
        password: TEST_PASSWORD,
        mode: 'register',
        code,
      });
      expect(ok.status).toBe(200);
      expect(findSessionSetCookie(ok)).not.toBeNull();
      await ok.text();

      const reuse = await new ShopClient(verified.url).postJson('/shop/api/session', {
        email: 'another@example.com',
        password: TEST_PASSWORD,
        mode: 'register',
        code,
      });
      expect(reuse.status).toBe(400);
      expect(((await reuse.json()) as ApiErrorBody).code).toBe('invalid_code');
    } finally {
      await verified.close();
    }
  });

  it('发送验证码有冷却与小时上限，已注册邮箱注册用途返回 409，未知邮箱重置用途返回 200 且不发信', async () => {
    const verified = await createShop({
      suffix: 'verify-limit',
      emailVerificationRequired: true,
    });
    try {
      const client = new ShopClient(verified.url);
      const email = 'limits@example.com';
      const first = await client.postJson('/shop/api/email/send-code', {
        email,
        purpose: 'register',
      });
      expect(first.status).toBe(200);
      await first.text();
      const cooldown = await client.postJson('/shop/api/email/send-code', {
        email,
        purpose: 'register',
      });
      expect(cooldown.status).toBe(429);
      expect(((await cooldown.json()) as ApiErrorBody).code).toBe('code_rate_limited');

      // 推进到冷却结束，重复发送直到触发每小时上限（默认 5 次）
      for (let index = 0; index < 4; index += 1) {
        clock += 60_001;
        const sent = await client.postJson('/shop/api/email/send-code', {
          email,
          purpose: 'register',
        });
        expect(sent.status).toBe(200);
        await sent.text();
      }
      clock += 60_001;
      const hourly = await client.postJson('/shop/api/email/send-code', {
        email,
        purpose: 'register',
      });
      expect(hourly.status).toBe(429);
      await hourly.text();

      const resetUnknown = await client.postJson('/shop/api/email/send-code', {
        email: 'nobody@example.com',
        purpose: 'reset',
      });
      expect(resetUnknown.status).toBe(200);
      await resetUnknown.text();
      expect(mailbox.some((message) => message.to === 'nobody@example.com')).toBe(false);

      const code = latestMailCode(email);
      const reg = await client.postJson('/shop/api/session', {
        email,
        password: TEST_PASSWORD,
        mode: 'register',
        code,
      });
      expect(reg.status).toBe(200);
      await reg.text();
      const taken = await new ShopClient(verified.url).postJson('/shop/api/email/send-code', {
        email: 'LIMITS@example.com',
        purpose: 'register',
      });
      expect(taken.status).toBe(409);
      expect(((await taken.json()) as ApiErrorBody).code).toBe('email_taken');
    } finally {
      await verified.close();
    }
  });

  it('找回密码：错误/过期/超次数/重复使用验证码失败，成功后旧密码失效且旧会话被清除', async () => {
    const client = new ShopClient(shop.url);
    await (await client.register('reset@example.com', 'old-password-1')).text();
    const oldCookie = client.cookie;
    const loginOld = await new ShopClient(shop.url).login('reset@example.com', 'old-password-1');
    expect(loginOld.status).toBe(200);
    await loginOld.text();

    const sent = await client.postJson('/shop/api/email/send-code', {
      email: 'Reset@Example.com',
      purpose: 'reset',
    });
    expect(sent.status).toBe(200);
    await sent.text();
    const code = latestMailCode('reset@example.com');
    const wrongCode = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const bad = await client.postJson('/shop/api/password/reset', {
        email: 'reset@example.com',
        code: wrongCode,
        password: 'new-password-1',
      });
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as ApiErrorBody).code).toBe('invalid_code');
    }
    // 超过尝试上限后正确验证码也失效
    const locked = await client.postJson('/shop/api/password/reset', {
      email: 'reset@example.com',
      code,
      password: 'new-password-1',
    });
    expect(locked.status).toBe(400);
    await locked.text();
    // 清除已用尽的验证码，重新发送
    clock += 60_001;
    const resent = await client.postJson('/shop/api/email/send-code', {
      email: 'reset@example.com',
      purpose: 'reset',
    });
    expect(resent.status).toBe(200);
    await resent.text();
    const freshCode = latestMailCode('reset@example.com');
    const reset = await client.postJson('/shop/api/password/reset', {
      email: 'reset@example.com',
      code: freshCode,
      password: 'new-password-1',
    });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ ok: true });

    // 旧会话已被清除
    const me = await fetch(`${shop.url}/shop/api/me`, { headers: { Cookie: oldCookie } });
    expect(me.status).toBe(401);
    await me.text();

    const oldLogin = await new ShopClient(shop.url).login('reset@example.com', 'old-password-1');
    expect(oldLogin.status).toBe(401);
    await oldLogin.text();
    const newLogin = await new ShopClient(shop.url).login('reset@example.com', 'new-password-1');
    expect(newLogin.status).toBe(200);
    await newLogin.text();

    const reuse = await client.postJson('/shop/api/password/reset', {
      email: 'reset@example.com',
      code: freshCode,
      password: 'another-password-2',
    });
    expect(reuse.status).toBe(400);
    await reuse.text();

    // 过期验证码
    clock += 60_001;
    const expiredSent = await client.postJson('/shop/api/email/send-code', {
      email: 'reset@example.com',
      purpose: 'reset',
    });
    expect(expiredSent.status).toBe(200);
    await expiredSent.text();
    const expiredCode = latestMailCode('reset@example.com');
    clock += 10 * 60_000;
    const expired = await client.postJson('/shop/api/password/reset', {
      email: 'reset@example.com',
      code: expiredCode,
      password: 'new-password-3',
    });
    expect(expired.status).toBe(400);
    await expired.text();
  });

  it('未配置 SMTP/邮件发送器时发送验证码返回 503 email_not_configured', async () => {
    const noMail = await createShopServer({
      shopDbPath: join(tempDir, 'no-mail', 'shop.db'),
      licenseDbPath: join(tempDir, 'no-mail', 'licenses.db'),
      licenseApiUrl: licenseServer.url,
      secret: SECRET,
      priceCents: 2990,
      host: '127.0.0.1',
      port: 0,
      sessionRateLimitMax: 0,
      apiRateLimitMax: 0,
      emailVerificationRequired: true,
      now: () => clock,
    });
    try {
      const response = await fetch(`${noMail.url}/shop/api/email/send-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nomail@example.com', purpose: 'register' }),
      });
      expect(response.status).toBe(503);
      expect(((await response.json()) as ApiErrorBody).code).toBe('email_not_configured');
    } finally {
      await noMail.close();
    }
  });
});

describe('支付回调签名校验与模拟支付开关', () => {
  const WEBHOOK_SECRET = 'webhook-test-secret-123456';

  function signWebhook(
    body: Record<string, unknown>,
    options: { secret?: string; timestamp?: number } = {},
  ): { raw: string; headers: Record<string, string> } {
    const raw = JSON.stringify(body);
    const timestamp = options.timestamp ?? Math.floor(clock / 1000);
    const signature = createHmac('sha256', options.secret ?? WEBHOOK_SECRET)
      .update(`${timestamp}.${raw}`, 'utf8')
      .digest('hex');
    return {
      raw,
      headers: {
        'Content-Type': 'application/json',
        'X-Mdleaf-Timestamp': String(timestamp),
        'X-Mdleaf-Signature': `sha256=${signature}`,
      },
    };
  }

  async function postWebhook(
    baseUrl: string,
    body: Record<string, unknown>,
    options: { secret?: string; timestamp?: number; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const signed = signWebhook(body, options);
    return fetch(`${baseUrl}/shop/api/payments/webhook`, {
      method: 'POST',
      headers: { ...signed.headers, ...(options.headers ?? {}) },
      body: signed.raw,
    });
  }

  it('webhook 模式关闭模拟支付；签名错误/过期/金额不符被拒绝，合法回调发码且幂等', async () => {
    const webhookShop = await createShop({
      suffix: 'webhook',
      paymentMode: 'webhook',
      paymentWebhookSecret: WEBHOOK_SECRET,
    });
    try {
      const config = await (await fetch(`${webhookShop.url}/shop/api/config`)).json();
      expect(config).toMatchObject({ mockPayment: false, paymentMode: 'webhook' });
      const client = new ShopClient(webhookShop.url);
      expect((await client.register('pay@example.com')).status).toBe(200);
      const created = await client.postJson('/shop/api/orders', {});
      const order = ((await created.json()) as { order: OrderDetail }).order;
      const mockPay = await client.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
      expect(mockPay.status).toBe(403);
      expect(((await mockPay.json()) as ApiErrorBody).code).toBe('mock_payment_disabled');

      const eventBody = {
        eventId: 'evt_1',
        type: 'payment.succeeded',
        orderNo: order.orderNo,
        amountCents: order.amountCents,
        transactionId: 'tx_1',
      };
      const unsigned = await fetch(`${webhookShop.url}/shop/api/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventBody),
      });
      expect(unsigned.status).toBe(401);
      await unsigned.text();

      const badSecret = await postWebhook(webhookShop.url, eventBody, {
        secret: 'wrong-secret-123456',
      });
      expect(badSecret.status).toBe(401);
      await badSecret.text();

      const expired = await postWebhook(webhookShop.url, eventBody, {
        timestamp: Math.floor(clock / 1000) - 10 * 60,
      });
      expect(expired.status).toBe(401);
      await expired.text();

      const mismatch = await postWebhook(webhookShop.url, {
        ...eventBody,
        amountCents: order.amountCents - 1,
      });
      expect(mismatch.status).toBe(400);
      expect(((await mismatch.json()) as ApiErrorBody).code).toBe('amount_mismatch');

      const unknown = await postWebhook(webhookShop.url, {
        ...eventBody,
        eventId: 'evt_unknown',
        orderNo: 'MD-20261217-ZZZZZZ',
      });
      expect(unknown.status).toBe(404);
      await unknown.text();

      const ok = await postWebhook(webhookShop.url, eventBody);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ ok: true, orderNo: order.orderNo, status: 'paid' });
      const orders = await client.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
      const paid = orders.body.orders.find((item) => item.orderNo === order.orderNo);
      expect(paid?.status).toBe('paid');
      expect(paid?.licenseKey).toMatch(/^MDLF-/u);

      // 重复 eventId 幂等
      const replay = await postWebhook(webhookShop.url, eventBody);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual({ ok: true, duplicate: true });

      // 新 eventId 但订单已支付：不重复签发授权
      const second = await postWebhook(webhookShop.url, { ...eventBody, eventId: 'evt_2' });
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual({
        ok: true,
        orderNo: order.orderNo,
        status: 'paid',
        alreadyPaid: true,
      });
      const after = await client.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
      expect(after.body.orders.filter((item) => item.orderNo === order.orderNo)).toHaveLength(1);
    } finally {
      await webhookShop.close();
    }
  });

  it('未配置 webhook 密钥时回调接口返回 503 payment_not_configured', async () => {
    const response = await fetch(`${shop.url}/shop/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(503);
    expect(((await response.json()) as ApiErrorBody).code).toBe('payment_not_configured');
  });
});

describe('审计日志', () => {
  it('记录注册/登录失败/登录成功/订单/模拟支付等事件，且不含密码与授权码明文', async () => {
    const client = new ShopClient(shop.url);
    await (await client.register('audit@example.com', 'audit-password-1')).text();
    await (await new ShopClient(shop.url).login('audit@example.com', 'wrong-password')).text();
    await (await new ShopClient(shop.url).login('audit@example.com', 'audit-password-1')).text();
    const created = await client.postJson('/shop/api/orders', {});
    const order = ((await created.json()) as { order: OrderDetail }).order;
    const paid = await client.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
    const paidBody = (await paid.json()) as { order: OrderDetail };
    const db = new DatabaseSync(shopDbPath);
    try {
      const rows = db
        .prepare('SELECT action, email, ip, detail FROM shop_audit_logs ORDER BY id ASC')
        .all() as unknown as Array<{
        action: string;
        email: string | null;
        ip: string | null;
        detail: string | null;
      }>;
      const actions = rows.map((row) => row.action);
      expect(actions).toContain('auth.register');
      expect(actions).toContain('auth.login_failed');
      expect(actions).toContain('auth.login_ok');
      expect(actions).toContain('order.created');
      expect(actions).toContain('order.mock_paid');
      const raw = JSON.stringify(rows);
      expect(raw).not.toContain('audit-password-1');
      expect(raw).not.toContain('wrong-password');
      expect(raw).not.toContain(paidBody.order.licenseKey ?? '');
      expect(raw).not.toContain('scrypt$');
    } finally {
      db.close();
    }
  });
});

describe('密码哈希模块 password.ts', () => {
  it('hashPassword 生成 scrypt 格式且随机盐，verifyPassword 正确校验', () => {
    const password = 'p@ssword-测试-123';
    const hashA = hashPassword(password);
    const hashB = hashPassword(password);
    expect(hashA).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(hashA).not.toBe(hashB);
    expect(hashA).not.toContain(password);
    expect(verifyPassword(password, hashA)).toBe(true);
    expect(verifyPassword(password, hashB)).toBe(true);
    expect(verifyPassword('wrong-password', hashA)).toBe(false);
    expect(verifyPassword(`${password} `, hashA)).toBe(false);
  });

  it('异步 hashPasswordAsync / verifyPasswordAsync 与同步版本互验且失败语义一致', async () => {
    const password = '{{SECRET_xr7k2m9p}}';
    const hash = await hashPasswordAsync(password);
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(hash).not.toContain(password);
    expect(verifyPassword(password, hash)).toBe(true);
    expect(await verifyPasswordAsync(password, hash)).toBe(true);
    expect(await verifyPasswordAsync('wrong-password', hash)).toBe(false);
    expect(await verifyPasswordAsync(password, 'not-a-hash')).toBe(false);
    const syncHash = hashPassword(password);
    expect(await verifyPasswordAsync(password, syncHash)).toBe(true);
  });

  it('verifyPassword 对非法格式、篡改哈希与越界参数返回 false', () => {
    const password = 'valid-password-123';
    const valid = hashPassword(password);
    const parts = valid.split('$');
    const tampered = `${parts.slice(0, 5).join('$')}$${'A'.repeat(43)}`;
    const malformed = [
      '',
      'plain-text',
      'bcrypt$16384$8$1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo',
      'scrypt$16384$8$1$c2FsdHNhbHRzYWx0',
      'scrypt$abc$8$1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo',
      `scrypt$${2 ** 20 + 1}$8$1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo`,
      'scrypt$10000$8$1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo',
      'scrypt$16384$99$1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo',
      'scrypt$16384$8$99$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo',
      'scrypt$16384$8$1$bad$chars$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNo',
      `scrypt$16384$8$1$!!!!$*${'A'.repeat(43)}`,
      `${valid}x`,
    ];
    for (const stored of malformed) {
      expect(verifyPassword(password, stored)).toBe(false);
    }
    expect(verifyPassword(password, tampered)).toBe(false);
  });
});

describe('环境变量解析 resolveShopConfig', () => {
  it('默认值与自定义环境变量解析正确', () => {
    const fakeCwd = join(tempDir, 'fake-cwd');
    const defaults = resolveShopConfig({ SHOP_SECRET: SECRET }, fakeCwd);
    expect(defaults).toEqual({
      host: '127.0.0.1',
      port: 8791,
      shopDbPath: resolve(fakeCwd, 'license-data/shop.db'),
      licenseDbPath: resolve(fakeCwd, 'license-data/licenses.db'),
      licenseApiUrl: 'http://127.0.0.1:8789',
      secret: SECRET,
      adminToken: '',
      priceCents: 2990,
      secureCookies: false,
      trustProxy: false,
      sessionRateLimitMax: 20,
      sessionRateLimitWindowMs: 60_000,
      apiRateLimitMax: 120,
      apiRateLimitWindowMs: 60_000,
      emailVerificationRequired: true,
      emailCodeTtlMs: 600_000,
      emailCodeCooldownMs: 60_000,
      emailCodeHourlyMax: 5,
      smtp: null,
      paymentMode: 'mock',
      paymentWebhookSecret: '',
      paymentWebhookToleranceMs: 300_000,
      auditRetentionDays: 90,
    });

    const customSecret = `  ${SECRET}  `;
    const customLicenseDbPath = join(fakeCwd, 'other', 'test-licenses.db');
    const custom = resolveShopConfig(
      {
        SHOP_HOST: '0.0.0.0',
        SHOP_PORT: '0',
        SHOP_DB_PATH: 'custom/shop.db',
        SHOP_LICENSE_DB_PATH: customLicenseDbPath,
        SHOP_LICENSE_API_URL: 'https://license-test.example.com/',
        SHOP_SECRET: customSecret,
        SHOP_ADMIN_TOKEN: '  admin-token-for-test-123456  ',
        SHOP_PRICE_CENTS: '0',
        SHOP_SECURE_COOKIES: '1',
        SHOP_TRUST_PROXY: '1',
        SHOP_SESSION_RATE_LIMIT_MAX: '5',
        SHOP_SESSION_RATE_LIMIT_WINDOW_MS: '30000',
        SHOP_API_RATE_LIMIT_MAX: '0',
        SHOP_API_RATE_LIMIT_WINDOW_MS: '15000',
        SHOP_EMAIL_VERIFICATION: '0',
        SHOP_EMAIL_CODE_TTL_MS: '120000',
        SHOP_EMAIL_CODE_COOLDOWN_MS: '0',
        SHOP_EMAIL_CODE_HOURLY_MAX: '3',
        SHOP_SMTP_HOST: 'smtp.example.com',
        SHOP_SMTP_PORT: '2525',
        SHOP_SMTP_SECURE: '0',
        SHOP_SMTP_USER: 'mailer@example.com',
        SHOP_SMTP_PASS: 'smtp-pass',
        SHOP_SMTP_FROM: 'noreply@example.com',
        SHOP_SMTP_FROM_NAME: 'Mdleaf Test',
        SHOP_SMTP_ALLOW_INSECURE: '1',
        SHOP_PAYMENT_MODE: 'webhook',
        SHOP_PAYMENT_WEBHOOK_SECRET: 'webhook-secret-1234',
        SHOP_PAYMENT_WEBHOOK_TOLERANCE_MS: '60000',
        SHOP_AUDIT_RETENTION_DAYS: '30',
      },
      fakeCwd,
    );
    expect(custom).toEqual({
      host: '0.0.0.0',
      port: 0,
      shopDbPath: resolve(fakeCwd, 'custom/shop.db'),
      licenseDbPath: customLicenseDbPath,
      licenseApiUrl: 'https://license-test.example.com',
      secret: SECRET,
      adminToken: 'admin-token-for-test-123456',
      priceCents: 0,
      secureCookies: true,
      trustProxy: true,
      sessionRateLimitMax: 5,
      sessionRateLimitWindowMs: 30_000,
      apiRateLimitMax: 0,
      apiRateLimitWindowMs: 15_000,
      emailVerificationRequired: false,
      emailCodeTtlMs: 120_000,
      emailCodeCooldownMs: 0,
      emailCodeHourlyMax: 3,
      smtp: {
        host: 'smtp.example.com',
        port: 2525,
        secure: false,
        user: 'mailer@example.com',
        pass: 'smtp-pass',
        from: 'noreply@example.com',
        fromName: 'Mdleaf Test',
        allowInsecure: true,
      },
      paymentMode: 'webhook',
      paymentWebhookSecret: 'webhook-secret-1234',
      paymentWebhookToleranceMs: 60_000,
      auditRetentionDays: 30,
    });

    // 只有 '1' 才启用 Secure Cookie
    expect(
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_SECURE_COOKIES: 'true' }, fakeCwd)
        .secureCookies,
    ).toBe(false);
  });

  it('缺少 secret、secret 过短或端口/价格/上游地址非法时抛出清晰错误', () => {
    const fakeCwd = tempDir;
    expect(() => resolveShopConfig({}, fakeCwd)).toThrow(/SHOP_SECRET/);
    expect(() => resolveShopConfig({ SHOP_SECRET: '   ' }, fakeCwd)).toThrow(/SHOP_SECRET/);
    expect(() => resolveShopConfig({ SHOP_SECRET: 'short-secret' }, fakeCwd)).toThrow(
      /SHOP_SECRET/,
    );
    expect(() => resolveShopConfig({ SHOP_SECRET: '  123456789012345  ' }, fakeCwd)).toThrow(
      /SHOP_SECRET/,
    );
    for (const badPort of ['70000', '-1', 'abc', '1.5']) {
      expect(() => resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_PORT: badPort }, fakeCwd)).toThrow(
        /SHOP_PORT/,
      );
    }
    for (const badPrice of ['-1', '1.5', 'abc']) {
      expect(() =>
        resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_PRICE_CENTS: badPrice }, fakeCwd),
      ).toThrow(/SHOP_PRICE_CENTS/);
    }
    for (const badUrl of ['not a url', 'ftp://license.example.com', 'http://u:p@host']) {
      expect(() =>
        resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_LICENSE_API_URL: badUrl }, fakeCwd),
      ).toThrow(/SHOP_LICENSE_API_URL/);
    }
    for (const badMax of ['-1', '1.5', 'abc']) {
      expect(() =>
        resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_SESSION_RATE_LIMIT_MAX: badMax }, fakeCwd),
      ).toThrow(/SHOP_SESSION_RATE_LIMIT_MAX/);
      expect(() =>
        resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_API_RATE_LIMIT_MAX: badMax }, fakeCwd),
      ).toThrow(/SHOP_API_RATE_LIMIT_MAX/);
    }
    for (const badWindow of ['0', '-1', '1.5', 'abc']) {
      expect(() =>
        resolveShopConfig(
          { SHOP_SECRET: SECRET, SHOP_SESSION_RATE_LIMIT_WINDOW_MS: badWindow },
          fakeCwd,
        ),
      ).toThrow(/SHOP_SESSION_RATE_LIMIT_WINDOW_MS/);
      expect(() =>
        resolveShopConfig(
          { SHOP_SECRET: SECRET, SHOP_API_RATE_LIMIT_WINDOW_MS: badWindow },
          fakeCwd,
        ),
      ).toThrow(/SHOP_API_RATE_LIMIT_WINDOW_MS/);
    }
    // 错误信息不包含 secret 值
    try {
      resolveShopConfig({ SHOP_SECRET: 'tiny' }, fakeCwd);
    } catch (error) {
      expect(String(error)).not.toContain('tiny');
    }
  });

  it('createShopServer 校验 secret 与价格', async () => {
    await expect(
      createShopServer({
        shopDbPath: join(tempDir, 'bad-secret-shop.db'),
        licenseDbPath: join(tempDir, 'bad-secret-licenses.db'),
        licenseApiUrl: licenseServer.url,
        secret: 'too-short',
        port: 0,
      }),
    ).rejects.toThrow(/SHOP_SECRET/);
    await expect(
      createShopServer({
        shopDbPath: join(tempDir, 'bad-price-shop.db'),
        licenseDbPath: join(tempDir, 'bad-price-licenses.db'),
        licenseApiUrl: licenseServer.url,
        secret: SECRET,
        priceCents: -1,
        port: 0,
      }),
    ).rejects.toThrow(/priceCents/);
    expect(existsSync(privateKeyPath)).toBe(true);
  });
});
