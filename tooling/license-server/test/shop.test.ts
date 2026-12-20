import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createShopServer, resolveShopConfig, type ShopServerHandle } from '../shop/server.ts';
import {
  generateLicenseKey,
  hashLicenseKey,
  isValidLicenseKey,
  verifyLicenseToken,
  writeKeyPair,
} from '../src/keys.ts';
import { createServer, type LicenseServerHandle } from '../src/server.ts';
import { LicenseStore } from '../src/store.ts';

const SECRET = 'test-secret-for-shop-1234567890';
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SESSION_COOKIE = 'mdleaf_shop_session';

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

interface LicenseDevice {
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  current: boolean;
}

interface ApiErrorBody {
  code: string;
  message?: string;
  maxDevices?: number;
  devices?: LicenseDevice[];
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

  async login(email: string): Promise<Response> {
    return this.postJson('/shop/api/session', { email });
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
  const login = await client.login(email);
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

async function createShop(
  options: {
    licenseApiUrl?: string;
    secureCookies?: boolean;
    priceCents?: number;
    fetchImpl?: typeof fetch;
    suffix?: string;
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
    now: () => clock,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  });
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-shop-'));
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
    expect(js).not.toContain('innerHTML');
    expect(js).not.toContain('eval(');
    expect(js).not.toContain('document.write');
    expect(js).toContain('localStorage');
    expect(js).toContain('mdleaf.shop.device-id');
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
      ['GET', '/shop/api/license/activate'],
      ['GET', '/shop/api/license/validate'],
      ['GET', '/shop/api/license/deactivate'],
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
      JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(70 * 1024) }),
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
    const firstBody = (await first.json()) as {
      ok: boolean;
      registered: boolean;
      customer: { email: string; createdAt: string };
    };
    expect(firstBody).toEqual({
      ok: true,
      registered: true,
      customer: { email: 'newuser@example.com', createdAt: new Date(clock).toISOString() },
    });
    expect(JSON.stringify(firstBody)).not.toContain(SECRET);
    expect(JSON.stringify(firstBody)).not.toContain(token);

    const secondClient = new ShopClient(shop.url);
    const second = await secondClient.login('NEWUSER@example.com');
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      ok: boolean;
      registered: boolean;
      customer: { email: string };
    };
    expect(secondBody.registered).toBe(false);
    expect(secondBody.customer.email).toBe('newuser@example.com');
    const secondSetCookie = findSessionSetCookie(second);
    expect(secondSetCookie).not.toBeNull();
    expect(secondSetCookie).not.toBe(setCookie);
  });

  it('非法邮箱返回 400 invalid_request', async () => {
    const client = new ShopClient(shop.url);
    for (const body of [
      {},
      { email: '' },
      { email: '   ' },
      { email: 'not-an-email' },
      { email: 'a@b' },
      { email: 'a b@example.com' },
      { email: ['a@example.com'] },
    ]) {
      const response = await client.postJson('/shop/api/session', body);
      expect(response.status).toBe(400);
      expect(((await response.json()) as ApiErrorBody).code).toBe('invalid_request');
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
    await (await client.login('user@example.com')).text();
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
    await (await client.login('expire@example.com')).text();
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
        body: JSON.stringify({ email: 'secure@example.com' }),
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
    await (await client.login('buyer@example.com')).text();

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
    await (await other.login('other@example.com')).text();
    const otherList = await other.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(otherList.body.orders).toEqual([]);
  });

  it('模拟支付签发真实授权并加密落库，重复支付幂等不重复签发', async () => {
    const client = new ShopClient(shop.url);
    await (await client.login('buyer@example.com')).text();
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
    await (await owner.login('owner@example.com')).text();
    const created = await owner.postJson('/shop/api/orders', {});
    const { order } = (await created.json()) as { order: OrderDetail };

    const intruder = new ShopClient(shop.url);
    await (await intruder.login('intruder@example.com')).text();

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
      await (await client.login('price@example.com')).text();
      const created = await client.postJson('/shop/api/orders', {});
      const { order } = (await created.json()) as { order: OrderDetail };
      expect(order.amountCents).toBe(12345);
    } finally {
      await customShop.close();
    }
  });
});

describe('授权激活、校验与解绑代理', () => {
  it('激活 2 台成功、第 3 台 409 device_limit、校验与解绑后恢复名额', async () => {
    const client = new ShopClient(shop.url);
    const order = await createOrderAndPay(client, 'proxy@example.com');
    const key = order.licenseKey!;

    clock += 1000;
    const first = await client.postJson('/shop/api/license/activate', {
      licenseKey: key,
      deviceId: 'device-1',
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      token: string;
      email: string;
      licenseId: string;
      maxDevices: number;
      devices: LicenseDevice[];
    };
    expect(firstBody.email).toBe('proxy@example.com');
    expect(firstBody.licenseId).toBe(order.licenseId);
    expect(firstBody.maxDevices).toBe(2);
    expect(firstBody.token.startsWith('mdlf.')).toBe(true);
    expect(verifyLicenseToken(licenseServer.publicKeyPem, firstBody.token, clock)).toBe(true);
    expect(firstBody.devices).toEqual([
      {
        deviceId: 'device-1',
        deviceName: 'Web 测试设备',
        activatedAt: new Date(clock).toISOString(),
        lastSeenAt: new Date(clock).toISOString(),
        current: true,
      },
    ]);
    expect(licenseServer.store.countActiveDevices(order.licenseId!)).toBe(1);

    clock += 1000;
    const second = await client.postJson('/shop/api/license/activate', {
      licenseKey: key,
      deviceId: 'device-2',
      deviceName: 'Windows · Mdleaf',
    });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { devices: LicenseDevice[]; token: string };
    expect(secondBody.devices).toHaveLength(2);
    expect(secondBody.devices.map((device) => device.deviceId)).toEqual(['device-1', 'device-2']);
    expect(secondBody.devices.find((device) => device.deviceId === 'device-2')?.current).toBe(true);
    expect(secondBody.devices.find((device) => device.deviceId === 'device-1')?.current).toBe(
      false,
    );

    clock += 1000;
    const third = await client.postJson('/shop/api/license/activate', {
      licenseKey: key,
      deviceId: 'device-3',
    });
    expect(third.status).toBe(409);
    const thirdRaw = await third.text();
    const thirdBody = JSON.parse(thirdRaw) as ApiErrorBody;
    expect(thirdBody.code).toBe('device_limit');
    expect(thirdBody.maxDevices).toBe(2);
    expect(thirdBody.devices).toHaveLength(2);
    expect(thirdBody.devices!.map((device) => device.deviceId)).toEqual(['device-1', 'device-2']);
    expect(thirdRaw).not.toContain(key);
    expect(thirdRaw).not.toContain(SECRET);
    expect(licenseServer.store.countActiveDevices(order.licenseId!)).toBe(2);

    // 订单详情可反映已绑定设备数
    const list = await client.getJson<{ orders: OrderDetail[] }>('/shop/api/orders');
    expect(list.body.orders[0]!.activeDevices).toBe(2);
    expect(list.body.orders[0]!.maxDevices).toBe(2);

    // 校验成功并换发新令牌
    clock += 2000;
    const validated = await client.postJson('/shop/api/license/validate', {
      licenseKey: key,
      deviceId: 'device-1',
    });
    expect(validated.status).toBe(200);
    const validatedBody = (await validated.json()) as {
      valid: boolean;
      token: string;
      tokenExpiresAt: number;
      email: string;
      licenseId: string;
      maxDevices: number;
      devices: LicenseDevice[];
    };
    expect(validatedBody.valid).toBe(true);
    expect(validatedBody.email).toBe('proxy@example.com');
    expect(validatedBody.licenseId).toBe(order.licenseId);
    expect(validatedBody.maxDevices).toBe(2);
    expect(validatedBody.token.startsWith('mdlf.')).toBe(true);
    expect(validatedBody.tokenExpiresAt).toBeGreaterThan(clock);
    expect(verifiedOrFalse(validatedBody.token)).toBe(true);
    expect(validatedBody.devices).toHaveLength(2);
    expect(validatedBody.devices.find((device) => device.deviceId === 'device-1')?.current).toBe(
      true,
    );
    expect(validatedBody.devices.find((device) => device.deviceId === 'device-1')?.lastSeenAt).toBe(
      new Date(clock).toISOString(),
    );

    // 解绑 device-1 后可校验失败，但可激活新设备
    clock += 1000;
    const deactivated = await client.postJson('/shop/api/license/deactivate', {
      licenseKey: key,
      deviceId: 'device-1',
    });
    expect(deactivated.status).toBe(200);
    expect(await deactivated.json()).toEqual({ released: true });

    const validateReleased = await client.postJson('/shop/api/license/validate', {
      licenseKey: key,
      deviceId: 'device-1',
    });
    expect(validateReleased.status).toBe(403);
    expect(((await validateReleased.json()) as ApiErrorBody).code).toBe('device_inactive');

    clock += 1000;
    const thirdRetry = await client.postJson('/shop/api/license/activate', {
      licenseKey: key,
      deviceId: 'device-3',
      deviceName: 'Linux · Mdleaf',
    });
    expect(thirdRetry.status).toBe(200);
    const thirdRetryBody = (await thirdRetry.json()) as { devices: LicenseDevice[] };
    expect(thirdRetryBody.devices.map((device) => device.deviceId)).toEqual([
      'device-2',
      'device-3',
    ]);

    // 已释放设备可再次激活（先释放 device-2）
    const deactivateTwo = await client.postJson('/shop/api/license/deactivate', {
      licenseKey: key,
      deviceId: 'device-2',
    });
    expect(deactivateTwo.status).toBe(200);
    await deactivateTwo.text();
    const reactivateOne = await client.postJson('/shop/api/license/activate', {
      licenseKey: key,
      deviceId: 'device-1',
    });
    expect(reactivateOne.status).toBe(200);
    await reactivateOne.text();
  });

  it('不同邮箱会话使用同一授权码激活返回 403 invalid_license', async () => {
    const owner = new ShopClient(shop.url);
    const order = await createOrderAndPay(owner, 'owner@example.com');
    const key = order.licenseKey!;

    const other = new ShopClient(shop.url);
    await (await other.login('other@example.com')).text();
    const activate = await other.postJson('/shop/api/license/activate', {
      licenseKey: key,
      deviceId: 'other-device',
    });
    expect(activate.status).toBe(403);
    const activateRaw = await activate.text();
    expect(activateRaw).not.toContain(key);
    expect(activateRaw).not.toContain(SECRET);
    expect((JSON.parse(activateRaw) as ApiErrorBody).code).toBe('invalid_license');

    const validate = await other.postJson('/shop/api/license/validate', {
      licenseKey: key,
      deviceId: 'other-device',
    });
    expect(validate.status).toBe(403);
    expect(((await validate.json()) as ApiErrorBody).code).toBe('invalid_license');

    const deactivate = await other.postJson('/shop/api/license/deactivate', {
      licenseKey: key,
      deviceId: 'other-device',
    });
    expect(deactivate.status).toBe(403);
    expect(((await deactivate.json()) as ApiErrorBody).code).toBe('invalid_license');

    const unknownKey = generateLicenseKey();
    const unknown = await owner.postJson('/shop/api/license/activate', {
      licenseKey: unknownKey,
      deviceId: 'device-x',
    });
    expect(unknown.status).toBe(403);
    await unknown.text();
  });

  it('授权接口未登录 401，参数校验失败 400 invalid_request', async () => {
    const anonymous = new ShopClient(shop.url);
    for (const path of [
      '/shop/api/license/activate',
      '/shop/api/license/validate',
      '/shop/api/license/deactivate',
    ]) {
      const response = await anonymous.postJson(path, {
        licenseKey: generateLicenseKey(),
        deviceId: 'd1',
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ code: 'unauthorized', message: '请先登录' });
    }

    const client = new ShopClient(shop.url);
    await (await client.login('validate@example.com')).text();
    const key = generateLicenseKey();
    const badActivate: unknown[] = [
      {},
      { deviceId: 'd1' },
      { licenseKey: '', deviceId: 'd1' },
      { licenseKey: 123, deviceId: 'd1' },
      { licenseKey: key },
      { licenseKey: key, deviceId: '   ' },
      { licenseKey: key, deviceId: 'd'.repeat(129) },
      { licenseKey: key, deviceId: 'd1', deviceName: 123 },
      { licenseKey: key, deviceId: 'd1', deviceName: 'n'.repeat(129) },
    ];
    for (const body of badActivate) {
      const response = await client.postJson('/shop/api/license/activate', body);
      expect(response.status).toBe(400);
      expect(((await response.json()) as ApiErrorBody).code).toBe('invalid_request');
    }
    for (const path of ['/shop/api/license/validate', '/shop/api/license/deactivate']) {
      for (const body of [
        {},
        { licenseKey: key },
        { deviceId: 'd1' },
        { licenseKey: key, deviceId: 'd'.repeat(129) },
      ]) {
        const response = await client.postJson(path, body);
        expect(response.status).toBe(400);
        expect(((await response.json()) as ApiErrorBody).code).toBe('invalid_request');
      }
      const malformed = await client.postJson(path, '{');
      expect(malformed.status).toBe(400);
      expect(((await malformed.json()) as ApiErrorBody).code).toBe('invalid_request');
    }
  });

  it('上游授权服务不可达（关闭端口或 fetch 抛错）返回 502 license_service_unavailable', async () => {
    // 取得一个当前空闲的端口后立即关闭，模拟上游不可达
    const probe = createNetServer();
    const closedPort = await new Promise<number>((resolvePort, rejectPort) => {
      probe.once('error', rejectPort);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        const port = typeof address === 'object' && address !== null ? address.port : 0;
        probe.close((error) => {
          if (error) rejectPort(error);
          else resolvePort(port);
        });
      });
    });

    const unreachableShop = await createShop({
      licenseApiUrl: `http://127.0.0.1:${closedPort}`,
      suffix: 'unreachable',
    });
    try {
      const client = new ShopClient(unreachableShop.url);
      await (await client.login('offline@example.com')).text();
      const created = await client.postJson('/shop/api/orders', {});
      const { order } = (await created.json()) as { order: OrderDetail };
      const paid = await client.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
      const paidOrder = ((await paid.json()) as { order: OrderDetail }).order;
      expect(paidOrder.licenseKey).not.toBeNull();

      for (const [path, body] of [
        ['/shop/api/license/activate', { licenseKey: paidOrder.licenseKey, deviceId: 'd1' }],
        ['/shop/api/license/validate', { licenseKey: paidOrder.licenseKey, deviceId: 'd1' }],
        ['/shop/api/license/deactivate', { licenseKey: paidOrder.licenseKey, deviceId: 'd1' }],
      ] as const) {
        const response = await client.postJson(path, body);
        expect(response.status).toBe(502);
        const raw = await response.text();
        expect(raw).not.toContain(SECRET);
        expect(raw).not.toContain(paidOrder.licenseKey!);
        expect(JSON.parse(raw)).toEqual({
          code: 'license_service_unavailable',
          message: '授权服务暂不可用',
        });
      }
    } finally {
      await unreachableShop.close();
    }

    // 注入的 fetch 直接抛错
    const failingShop = await createShop({
      suffix: 'failfetch',
      fetchImpl: async () => {
        throw new Error('simulated network failure');
      },
    });
    try {
      const client = new ShopClient(failingShop.url);
      await (await client.login('failfetch@example.com')).text();
      const created = await client.postJson('/shop/api/orders', {});
      const { order } = (await created.json()) as { order: OrderDetail };
      const paid = await client.postJson(`/shop/api/orders/${order.orderNo}/pay`, {});
      const paidOrder = ((await paid.json()) as { order: OrderDetail }).order;
      const response = await client.postJson('/shop/api/license/activate', {
        licenseKey: paidOrder.licenseKey,
        deviceId: 'd1',
      });
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({
        code: 'license_service_unavailable',
        message: '授权服务暂不可用',
      });
    } finally {
      await failingShop.close();
    }
  });
});

/** 辅助：使用临时授权服务的公钥验证令牌（不依赖测试内部时钟）。 */
function verifiedOrFalse(token: string): boolean {
  return verifyLicenseToken(licenseServer.publicKeyPem, token, clock);
}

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
      priceCents: 2990,
      secureCookies: false,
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
        SHOP_PRICE_CENTS: '0',
        SHOP_SECURE_COOKIES: '1',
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
      priceCents: 0,
      secureCookies: true,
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
