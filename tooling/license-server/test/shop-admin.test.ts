import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createShopServer,
  resolveShopConfig,
  type ShopServerHandle,
  type ShopServerOptions,
} from '../shop/server.ts';
import { writeKeyPair } from '../src/keys.ts';
import { createServer, type LicenseServerHandle } from '../src/server.ts';

const SECRET = 'shop-secret-for-admin-tests-123456';
const ADMIN_TOKEN = 'shop-admin-token-for-tests-123456';
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SESSION_COOKIE = 'mdleaf_shop_session';
const TEST_PASSWORD = '{{SECRET_3m4bq7pf}}';
// 桌面端提交的 deviceId 为 64 位十六进制本机硬件派生标识，后台应原样返回
const HARDWARE_DEVICE_ID = '0123456789abcdef'.repeat(4);

interface ShopOrderDetail {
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

interface AdminDevice {
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  releasedAt: string | null;
}

interface AdminOrder {
  orderNo: string;
  product: string;
  amountCents: number;
  currency: string;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt: string | null;
  licenseId: string | null;
  licenseKey: string | null;
  licenseStatus: 'active' | 'revoked' | null;
  activeDevices: number;
  totalDevices: number;
  devices: AdminDevice[];
}

interface AdminCustomer {
  email: string;
  createdAt: string;
  orders: AdminOrder[];
}

interface AdminStats {
  customers: number;
  orders: number;
  paidOrders: number;
  pendingOrders: number;
  revenueCents: number;
  activeDevices: number;
  totalDevices: number;
}

interface AdminDataBody {
  stats: AdminStats;
  priceCents: number;
  generatedAt: string;
  customers: AdminCustomer[];
}

interface ApiErrorBody {
  code: string;
  message?: string;
}

let tempDir: string;
let clock: number;
let licenseServer: LicenseServerHandle;
let shop: ShopServerHandle;
let priceShop: ShopServerHandle;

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
    for (const cookie of response.headers.getSetCookie()) {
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
}

function adminHeaders(token: string = ADMIN_TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function loginClient(baseUrl: string, email: string): Promise<ShopClient> {
  const client = new ShopClient(baseUrl);
  let response = await client.postJson('/shop/api/session', {
    email,
    password: TEST_PASSWORD,
    mode: 'register',
  });
  if (response.status === 409) {
    // 同一邮箱已注册（例如两个商店服务共享同一测试库时）：改用登录
    await response.text();
    response = await client.postJson('/shop/api/session', {
      email,
      password: TEST_PASSWORD,
      mode: 'login',
    });
  }
  expect(response.status).toBe(200);
  await response.text();
  return client;
}

async function createOrder(
  client: ShopClient,
  pay: boolean,
): Promise<{ orderNo: string; licenseId: string | null; licenseKey: string | null }> {
  const created = await client.postJson('/shop/api/orders', {});
  expect(created.status).toBe(200);
  const createdBody = (await created.json()) as { order: ShopOrderDetail };
  if (!pay) {
    return { orderNo: createdBody.order.orderNo, licenseId: null, licenseKey: null };
  }
  const paid = await client.postJson(`/shop/api/orders/${createdBody.order.orderNo}/pay`, {});
  expect(paid.status).toBe(200);
  const paidBody = (await paid.json()) as { order: ShopOrderDetail };
  return {
    orderNo: paidBody.order.orderNo,
    licenseId: paidBody.order.licenseId,
    licenseKey: paidBody.order.licenseKey,
  };
}

async function activateDevice(
  email: string,
  licenseKey: string,
  deviceId: string,
  deviceName: string,
): Promise<void> {
  const response = await fetch(`${licenseServer.url}/api/license/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, key: licenseKey, deviceId, deviceName }),
  });
  expect(response.status).toBe(200);
  await response.text();
}

interface SeedResult {
  alice: { order1: string; order2: string; key1: string; key2: string; license1: string };
  bob: { paidOrder: string; pendingOrder: string; key: string; license: string };
  dave: { order: string; key: string; license: string };
}

async function seedShopData(): Promise<SeedResult> {
  const aliceClient = await loginClient(shop.url, 'alice@example.com');

  clock += 1000;
  const aliceOrder1 = await createOrder(aliceClient, true);
  clock += 1000;
  const aliceOrder2 = await createOrder(aliceClient, true);

  clock += 1000;
  await activateDevice(
    'alice@example.com',
    aliceOrder1.licenseKey!,
    HARDWARE_DEVICE_ID,
    'Alice Laptop',
  );
  clock += 1000;
  await activateDevice('alice@example.com', aliceOrder1.licenseKey!, 'dev-a2', 'Alice Phone');
  clock += 1000;
  const released = licenseServer.store.releaseDevice(aliceOrder1.licenseId!, 'dev-a2', clock);
  expect(released).toBe(true);

  clock += 1000;
  const bobClient = await loginClient(shop.url, 'bob@example.com');
  clock += 1000;
  const bobPending = await createOrder(bobClient, false);

  clock += 1000;
  const priceClient = await loginClient(priceShop.url, 'bob@example.com');
  clock += 1000;
  const bobPaid = await createOrder(priceClient, true);
  expect(bobPaid.orderNo).not.toBe(bobPending.orderNo);

  clock += 1000;
  await activateDevice('bob@example.com', bobPaid.licenseKey!, 'dev-b1', 'Bob Desktop');

  clock += 1000;
  await loginClient(shop.url, 'carol@example.com');

  clock += 1000;
  const daveClient = await loginClient(shop.url, 'dave@example.com');
  clock += 1000;
  const davePaid = await createOrder(daveClient, true);
  clock += 1000;
  await activateDevice('dave@example.com', davePaid.licenseKey!, 'dev-d1', 'Dave Laptop');
  clock += 1000;
  licenseServer.store.revokeLicenses({ email: 'dave@example.com', now: clock });

  return {
    alice: {
      order1: aliceOrder1.orderNo,
      order2: aliceOrder2.orderNo,
      key1: aliceOrder1.licenseKey!,
      key2: aliceOrder2.licenseKey!,
      license1: aliceOrder1.licenseId!,
    },
    bob: {
      paidOrder: bobPaid.orderNo,
      pendingOrder: bobPending.orderNo,
      key: bobPaid.licenseKey!,
      license: bobPaid.licenseId!,
    },
    dave: {
      order: davePaid.orderNo,
      key: davePaid.licenseKey!,
      license: davePaid.licenseId!,
    },
  };
}

async function createTempShop(
  overrides: Partial<ShopServerOptions> = {},
): Promise<ShopServerHandle> {
  return createShopServer({
    shopDbPath: join(tempDir, 'data', 'shop.db'),
    licenseDbPath: join(tempDir, 'data', 'licenses.db'),
    licenseApiUrl: licenseServer.url,
    secret: SECRET,
    adminToken: ADMIN_TOKEN,
    adminRateLimitMax: 0,
    sessionRateLimitMax: 0,
    apiRateLimitMax: 0,
    emailVerificationRequired: false,
    priceCents: 2990,
    host: '127.0.0.1',
    port: 0,
    secureCookies: false,
    now: () => clock,
    ...overrides,
  });
}

async function getAdminData(
  query = '',
  token: string = ADMIN_TOKEN,
): Promise<{ response: Response; raw: string; body: AdminDataBody }> {
  const response = await fetch(`${shop.url}/shop/api/admin/data${query}`, {
    headers: adminHeaders(token),
  });
  const raw = await response.text();
  return {
    response,
    raw,
    body: raw === '' ? ({} as AdminDataBody) : (JSON.parse(raw) as AdminDataBody),
  };
}

function findCustomer(body: AdminDataBody, email: string): AdminCustomer | undefined {
  return body.customers.find((customer) => customer.email === email);
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-shop-admin-'));
  clock = Date.parse('2026-12-18T08:00:00.000Z');
  const privateKeyPath = join(tempDir, 'keys', 'private.pem');
  writeKeyPair(privateKeyPath);
  licenseServer = await createServer({
    dbPath: join(tempDir, 'data', 'licenses.db'),
    privateKeyPath,
    host: '127.0.0.1',
    port: 0,
    rateLimitMax: 0,
    now: () => clock,
  });
  shop = await createTempShop();
  priceShop = await createTempShop({ priceCents: 5990 });
});

afterEach(async () => {
  await priceShop.close();
  await shop.close();
  await licenseServer.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('管理后台鉴权与启用开关', () => {
  it('未配置 SHOP_ADMIN_TOKEN（含纯空白）时管理 API 返回 503 admin_disabled，静态页仍可访问', async () => {
    for (const adminToken of [undefined, '', '   ']) {
      const disabled = await createShopServer({
        shopDbPath: join(tempDir, 'disabled-shop.db'),
        licenseDbPath: join(tempDir, 'disabled-licenses.db'),
        licenseApiUrl: licenseServer.url,
        secret: SECRET,
        adminRateLimitMax: 0,
        sessionRateLimitMax: 0,
        apiRateLimitMax: 0,
        emailVerificationRequired: false,
        priceCents: 2990,
        host: '127.0.0.1',
        port: 0,
        now: () => clock,
        ...(adminToken === undefined ? {} : { adminToken }),
      });
      try {
        const cases: Array<[string, string, string | undefined]> = [
          ['GET', '/shop/api/admin/data', undefined],
          ['POST', '/shop/api/admin/release', JSON.stringify({ email: 'user@example.com' })],
        ];
        for (const [method, path, body] of cases) {
          const init: RequestInit = { method };
          if (body !== undefined) {
            init.headers = { 'Content-Type': 'application/json' };
            init.body = body;
          }
          const response = await fetch(`${disabled.url}${path}`, init);
          expect(response.status).toBe(503);
          const errorBody = (await response.json()) as ApiErrorBody;
          expect(errorBody.code).toBe('admin_disabled');
          expect(typeof errorBody.message).toBe('string');
          expect(JSON.stringify(errorBody)).not.toContain(SECRET);
        }
        const page = await fetch(`${disabled.url}/shop/admin/`);
        expect(page.status).toBe(200);
        expect(await page.text()).toContain('SHOP_ADMIN_TOKEN');
      } finally {
        await disabled.close();
      }
    }
  });

  it('缺失或错误 Bearer 令牌返回 401 unauthorized，正确令牌返回 200，响应不泄露令牌或密钥', async () => {
    await seedShopData();
    const invalidHeaders: Array<Record<string, string>> = [
      {},
      { Authorization: 'Bearer wrong-token' },
      { Authorization: `Basic ${ADMIN_TOKEN}` },
      { Authorization: 'Bearer    ' },
      { Authorization: `Bearer ${ADMIN_TOKEN}x` },
    ];
    for (const headers of invalidHeaders) {
      const response = await fetch(`${shop.url}/shop/api/admin/data`, { headers });
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe('Bearer');
      const raw = await response.text();
      expect(raw).not.toContain(ADMIN_TOKEN);
      expect(raw).not.toContain(SECRET);
      const errorBody = JSON.parse(raw) as ApiErrorBody;
      expect(errorBody.code).toBe('unauthorized');
      expect(typeof errorBody.message).toBe('string');
    }

    const ok = await getAdminData();
    expect(ok.response.status).toBe(200);
    expect(ok.response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(ok.response.headers.get('cache-control')).toBe('no-store');
    expect(ok.raw).not.toContain(ADMIN_TOKEN);
    expect(ok.raw).not.toContain(SECRET);
  });

  it('管理 API 方法不匹配 405、未知路径 404，均需先通过鉴权', async () => {
    const postData = await fetch(`${shop.url}/shop/api/admin/data`, {
      method: 'POST',
      headers: adminHeaders(),
    });
    expect(postData.status).toBe(405);
    expect(((await postData.json()) as ApiErrorBody).code).toBe('method_not_allowed');

    for (const method of ['GET', 'PUT', 'DELETE']) {
      const response = await fetch(`${shop.url}/shop/api/admin/release`, {
        method,
        headers: adminHeaders(),
      });
      expect(response.status).toBe(405);
      expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
    }

    const unknown = await fetch(`${shop.url}/shop/api/admin/unknown`, {
      headers: adminHeaders(),
    });
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as ApiErrorBody).code).toBe('not_found');

    const unknownNoToken = await fetch(`${shop.url}/shop/api/admin/unknown`);
    expect(unknownNoToken.status).toBe(401);
    await unknownNoToken.text();
  });
});

describe('GET /shop/api/admin/data 数据与过滤', () => {
  it('返回统计、价格、生成时间与完整用户/订单/授权/设备数据，且不泄露敏感字段', async () => {
    const seed = await seedShopData();
    const generatedAt = new Date(clock).toISOString();
    const { response, raw, body } = await getAdminData();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toBe(EXPECTED_CSP);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');

    expect(body.stats).toEqual({
      customers: 4,
      orders: 5,
      paidOrders: 4,
      pendingOrders: 1,
      revenueCents: 14960,
      activeDevices: 2,
      totalDevices: 4,
    });
    expect(body.priceCents).toBe(2990);
    expect(body.generatedAt).toBe(generatedAt);

    // 用户按注册时间倒序：dave > carol > bob > alice；包含 0 订单用户 carol
    expect(body.customers.map((customer) => customer.email)).toEqual([
      'dave@example.com',
      'carol@example.com',
      'bob@example.com',
      'alice@example.com',
    ]);
    const carol = findCustomer(body, 'carol@example.com')!;
    expect(carol.orders).toEqual([]);

    // alice：订单按创建时间倒序；A1 有 2 台设备（1 有效 1 已释放）
    const alice = findCustomer(body, 'alice@example.com')!;
    expect(alice.orders.map((order) => order.orderNo)).toEqual([
      seed.alice.order2,
      seed.alice.order1,
    ]);
    const aliceOrder1 = alice.orders[1]!;
    expect(aliceOrder1).toMatchObject({
      orderNo: seed.alice.order1,
      product: 'Mdleaf 永久授权',
      amountCents: 2990,
      currency: 'CNY',
      status: 'paid',
      licenseId: seed.alice.license1,
      licenseKey: seed.alice.key1,
      licenseStatus: 'active',
      activeDevices: 1,
      totalDevices: 2,
    });
    expect(aliceOrder1.paidAt).toBe(aliceOrder1.createdAt);
    expect(aliceOrder1.devices).toHaveLength(2);
    expect(aliceOrder1.devices.map((device) => device.deviceId)).toEqual([
      HARDWARE_DEVICE_ID,
      'dev-a2',
    ]);
    expect(aliceOrder1.devices[0]!.deviceId).toHaveLength(64);
    expect(raw).toContain(HARDWARE_DEVICE_ID);
    expect(aliceOrder1.devices[0]).toEqual({
      deviceId: HARDWARE_DEVICE_ID,
      deviceName: 'Alice Laptop',
      activatedAt: aliceOrder1.devices[0]!.activatedAt,
      lastSeenAt: aliceOrder1.devices[0]!.lastSeenAt,
      releasedAt: null,
    });
    expect(aliceOrder1.devices[1]!.deviceName).toBe('Alice Phone');
    expect(aliceOrder1.devices[1]!.releasedAt).not.toBeNull();
    expect(aliceOrder1.devices[0]!.activatedAt <= aliceOrder1.devices[0]!.lastSeenAt).toBe(true);
    expect(alice.orders[0]!.licenseKey).toBe(seed.alice.key2);
    expect(alice.orders[0]!.activeDevices).toBe(0);
    expect(alice.orders[0]!.totalDevices).toBe(0);
    expect(alice.orders[0]!.devices).toEqual([]);

    // bob：paid 订单 5990 分，pending 订单 licenseKey 为 null
    const bob = findCustomer(body, 'bob@example.com')!;
    expect(bob.orders.map((order) => order.orderNo)).toEqual([
      seed.bob.paidOrder,
      seed.bob.pendingOrder,
    ]);
    const bobPaid = bob.orders[0]!;
    expect(bobPaid).toMatchObject({
      orderNo: seed.bob.paidOrder,
      amountCents: 5990,
      status: 'paid',
      licenseId: seed.bob.license,
      licenseKey: seed.bob.key,
      licenseStatus: 'active',
      activeDevices: 1,
      totalDevices: 1,
    });
    expect(bobPaid.devices.map((device) => device.deviceId)).toEqual(['dev-b1']);
    const bobPending = bob.orders[1]!;
    expect(bobPending).toMatchObject({
      orderNo: seed.bob.pendingOrder,
      amountCents: 2990,
      status: 'pending',
      paidAt: null,
      licenseId: null,
      licenseKey: null,
      licenseStatus: null,
      activeDevices: 0,
      totalDevices: 0,
      devices: [],
    });

    // dave：授权已吊销，设备记录保留但 activeDevices 为 0
    const dave = findCustomer(body, 'dave@example.com')!;
    const daveOrder = dave.orders[0]!;
    expect(daveOrder).toMatchObject({
      orderNo: seed.dave.order,
      licenseId: seed.dave.license,
      licenseKey: seed.dave.key,
      licenseStatus: 'revoked',
      activeDevices: 0,
      totalDevices: 1,
    });
    expect(daveOrder.devices).toHaveLength(1);
    expect(daveOrder.devices[0]!.deviceId).toBe('dev-d1');
    expect(daveOrder.devices[0]!.releasedAt).toBeNull();

    // 不返回 keyHash / SHOP_SECRET / SHOP_ADMIN_TOKEN 等敏感字段
    expect(raw).not.toContain('keyHash');
    expect(raw).not.toContain('key_hash');
    expect(raw).not.toContain('license_key_cipher');
    expect(raw).not.toContain('cipher');
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(ADMIN_TOKEN);
    expect(raw).not.toContain(TEST_PASSWORD);
    expect(raw).not.toContain('scrypt$');
    expect(raw).not.toContain('password_hash');
    expect(raw).not.toContain('passwordHash');
    expect(raw).not.toContain('"id":');
    for (const customer of body.customers) {
      expect(Object.keys(customer).sort()).toEqual(['createdAt', 'email', 'orders']);
      for (const order of customer.orders) {
        expect(Object.keys(order).sort()).toEqual([
          'activeDevices',
          'amountCents',
          'createdAt',
          'currency',
          'devices',
          'licenseId',
          'licenseKey',
          'licenseStatus',
          'orderNo',
          'paidAt',
          'product',
          'status',
          'totalDevices',
        ]);
        for (const device of order.devices) {
          expect(Object.keys(device).sort()).toEqual([
            'activatedAt',
            'deviceId',
            'deviceName',
            'lastSeenAt',
            'releasedAt',
          ]);
        }
      }
    }
  });

  it('支持按邮箱/订单号搜索（大小写不敏感、子串）与订单状态筛选', async () => {
    const seed = await seedShopData();

    const byEmail = await getAdminData('?q=ALICE');
    expect(byEmail.response.status).toBe(200);
    expect(byEmail.body.customers.map((customer) => customer.email)).toEqual(['alice@example.com']);
    expect(byEmail.body.customers[0]!.orders).toHaveLength(2);
    expect(byEmail.body.stats.customers).toBe(4);

    // 邮箱匹配但 0 订单用户也返回
    const carol = await getAdminData('?q=carol');
    expect(carol.body.customers.map((customer) => customer.email)).toEqual(['carol@example.com']);
    expect(carol.body.customers[0]!.orders).toEqual([]);

    // 订单号子串匹配：仅保留匹配的订单
    const orderFragment = seed.bob.pendingOrder.toLowerCase();
    const byOrderNo = await getAdminData(`?q=${encodeURIComponent(orderFragment)}`);
    expect(byOrderNo.response.status).toBe(200);
    expect(byOrderNo.body.customers).toHaveLength(1);
    expect(byOrderNo.body.customers[0]!.email).toBe('bob@example.com');
    expect(byOrderNo.body.customers[0]!.orders.map((order) => order.orderNo)).toEqual([
      seed.bob.pendingOrder,
    ]);

    const paid = await getAdminData('?orderStatus=paid');
    expect(paid.body.customers.map((customer) => customer.email)).toEqual([
      'dave@example.com',
      'bob@example.com',
      'alice@example.com',
    ]);
    expect(paid.body.customers.every((c) => c.orders.every((o) => o.status === 'paid'))).toBe(true);
    expect(paid.body.stats).toEqual({
      customers: 4,
      orders: 5,
      paidOrders: 4,
      pendingOrders: 1,
      revenueCents: 14960,
      activeDevices: 2,
      totalDevices: 4,
    });

    const pending = await getAdminData('?orderStatus=pending');
    expect(pending.body.customers.map((customer) => customer.email)).toEqual(['bob@example.com']);
    expect(pending.body.customers[0]!.orders.map((order) => order.orderNo)).toEqual([
      seed.bob.pendingOrder,
    ]);

    // 组合过滤：邮箱匹配 + 状态无匹配订单时用户不返回
    const alicePending = await getAdminData('?q=alice&orderStatus=pending');
    expect(alicePending.body.customers).toEqual([]);
    const carolPaid = await getAdminData('?q=carol&orderStatus=paid');
    expect(carolPaid.body.customers).toEqual([]);
    const alicePaid = await getAdminData('?q=alice&orderStatus=paid');
    expect(alicePaid.body.customers).toHaveLength(1);
    expect(alicePaid.body.customers[0]!.orders).toHaveLength(2);
    const bobPaidFilter = await getAdminData('?q=bob&orderStatus=paid');
    expect(bobPaidFilter.body.customers[0]!.orders.map((order) => order.orderNo)).toEqual([
      seed.bob.paidOrder,
    ]);

    // 无匹配
    const none = await getAdminData('?q=no-such-user-or-order');
    expect(none.response.status).toBe(200);
    expect(none.body.customers).toEqual([]);
  });

  it('q 超长 200 字符与非法 orderStatus 返回 400 invalid_request', async () => {
    await seedShopData();
    for (const query of [
      `?q=${'a'.repeat(201)}`,
      `?orderStatus=cancelled`,
      `?orderStatus=PAID`,
      `?orderStatus=refunded`,
    ]) {
      const response = await fetch(`${shop.url}/shop/api/admin/data${query}`, {
        headers: adminHeaders(),
      });
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(JSON.stringify(errorBody)).not.toContain(ADMIN_TOKEN);
    }
    const boundary = await getAdminData(`?q=${'a'.repeat(200)}`);
    expect(boundary.response.status).toBe(200);
    // 首尾空白 trim 后不超长
    const padded = await getAdminData(`?q=${encodeURIComponent(`  ${'a'.repeat(200)}  `)}`);
    expect(padded.response.status).toBe(200);
  });
});

describe('POST /shop/api/admin/release 按邮箱解除设备绑定', () => {
  it('释放该邮箱下全部有效设备并反映在数据中，重复调用幂等', async () => {
    await seedShopData();

    const first = await fetch(`${shop.url}/shop/api/admin/release`, {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: '  ALICE@Example.com ' }),
    });
    expect(first.status).toBe(200);
    const firstRaw = await first.text();
    expect(firstRaw).not.toContain(ADMIN_TOKEN);
    expect(firstRaw).not.toContain(SECRET);
    expect(JSON.parse(firstRaw)).toEqual({
      email: 'alice@example.com',
      released: 1,
      deviceIds: [HARDWARE_DEVICE_ID],
    });

    const after = await getAdminData();
    expect(after.body.stats.activeDevices).toBe(1);
    expect(after.body.stats.totalDevices).toBe(4);
    const aliceOrder1 = findCustomer(after.body, 'alice@example.com')!.orders[1]!;
    expect(aliceOrder1.activeDevices).toBe(0);
    expect(aliceOrder1.totalDevices).toBe(2);
    const devA1 = aliceOrder1.devices.find((device) => device.deviceId === HARDWARE_DEVICE_ID)!;
    expect(devA1.releasedAt).toBe(new Date(clock).toISOString());
    const devA2 = aliceOrder1.devices.find((device) => device.deviceId === 'dev-a2')!;
    expect(devA2.releasedAt).not.toBeNull();

    const second = await fetch(`${shop.url}/shop/api/admin/release`, {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      email: 'alice@example.com',
      released: 0,
      deviceIds: [],
    });
  });

  it('未知邮箱返回 404 not_found，非法参数与畸形/超大 JSON 返回 400', async () => {
    await seedShopData();
    const notFound = await fetch(`${shop.url}/shop/api/admin/release`, {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com' }),
    });
    expect(notFound.status).toBe(404);
    expect(await notFound.json()).toEqual({
      code: 'not_found',
      message: '该邮箱没有授权记录',
    });

    const badBodies: unknown[] = [
      '',
      '{',
      '[]',
      'null',
      '{}',
      JSON.stringify({ email: '' }),
      JSON.stringify({ email: '   ' }),
      JSON.stringify({ email: 123 }),
      JSON.stringify({ email: 'not-an-email' }),
      JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(70 * 1024) }),
    ];
    for (const body of badBodies) {
      const response = await fetch(`${shop.url}/shop/api/admin/release`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(JSON.stringify(errorBody)).not.toContain(ADMIN_TOKEN);
    }
  });

  it('未带令牌 401、后台未启用 503、GET 405', async () => {
    const noToken = await fetch(`${shop.url}/shop/api/admin/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    expect(noToken.status).toBe(401);
    expect(((await noToken.json()) as ApiErrorBody).code).toBe('unauthorized');

    const get = await fetch(`${shop.url}/shop/api/admin/release`, {
      headers: adminHeaders(),
    });
    expect(get.status).toBe(405);
    expect(((await get.json()) as ApiErrorBody).code).toBe('method_not_allowed');

    const disabled = await createTempShop({
      adminToken: '',
      shopDbPath: join(tempDir, 'disabled-release-shop.db'),
      licenseDbPath: join(tempDir, 'disabled-release-licenses.db'),
    });
    try {
      const response = await fetch(`${disabled.url}/shop/api/admin/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com' }),
      });
      expect(response.status).toBe(503);
      expect(((await response.json()) as ApiErrorBody).code).toBe('admin_disabled');
    } finally {
      await disabled.close();
    }
  });
});

describe('GET /shop/api/admin/audit 审计日志', () => {
  it('返回最新审计日志、支持 limit/q 过滤，且日志不包含授权码或管理员令牌', async () => {
    const seed = await seedShopData();
    const release = await fetch(`${shop.url}/shop/api/admin/release`, {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    expect(release.status).toBe(200);
    await release.text();

    const response = await fetch(`${shop.url}/shop/api/admin/audit?limit=200`, {
      headers: adminHeaders(),
    });
    expect(response.status).toBe(200);
    const raw = await response.text();
    expect(raw).not.toContain(ADMIN_TOKEN);
    expect(raw).not.toContain(seed.alice.key1);
    expect(raw).not.toContain(TEST_PASSWORD);
    interface AuditLog {
      id: number;
      createdAt: string;
      action: string;
      email: string | null;
      ip: string | null;
      detail: string | null;
    }
    const body = JSON.parse(raw) as { logs: AuditLog[] };
    const actions = body.logs.map((log) => log.action);
    expect(actions).toContain('auth.register');
    expect(actions).toContain('order.created');
    expect(actions).toContain('order.mock_paid');
    expect(actions).toContain('admin.release_devices');
    expect(body.logs.every((log) => typeof log.createdAt === 'string' && log.id > 0)).toBe(true);

    const filtered = await fetch(`${shop.url}/shop/api/admin/audit?q=admin.release`, {
      headers: adminHeaders(),
    });
    expect(filtered.status).toBe(200);
    const filteredBody = (await filtered.json()) as { logs: AuditLog[] };
    expect(filteredBody.logs.length).toBeGreaterThan(0);
    expect(filteredBody.logs.every((log) => log.action.includes('admin.release'))).toBe(true);

    const limited = await fetch(`${shop.url}/shop/api/admin/audit?limit=1`, {
      headers: adminHeaders(),
    });
    expect(limited.status).toBe(200);
    expect(((await limited.json()) as { logs: AuditLog[] }).logs).toHaveLength(1);

    const badLimit = await fetch(`${shop.url}/shop/api/admin/audit?limit=999`, {
      headers: adminHeaders(),
    });
    expect(badLimit.status).toBe(400);
    await badLimit.text();

    const unauthorized = await fetch(`${shop.url}/shop/api/admin/audit`);
    expect(unauthorized.status).toBe(401);
    await unauthorized.text();

    const post = await fetch(`${shop.url}/shop/api/admin/audit`, {
      method: 'POST',
      headers: adminHeaders(),
    });
    expect(post.status).toBe(405);
    await post.text();
  });
});

describe('管理后台静态页面与安全头', () => {
  it('/shop/admin 301 到 /shop/admin/，静态资源返回正确类型与安全头', async () => {
    const redirect = await fetch(`${shop.url}/shop/admin`, { redirect: 'manual' });
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('location')).toBe('/shop/admin/');
    await redirect.text();

    const expectations: Array<[string, string, string]> = [
      ['/shop/admin/', 'text/html; charset=utf-8', '商店概览'],
      ['/shop/admin/app.js', 'application/javascript; charset=utf-8', 'mdleaf.shop-admin-token'],
      ['/shop/admin/styles.css', 'text/css; charset=utf-8', '.user-card'],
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

  it('页面使用同源脚本与样式，无内联脚本/事件处理器/内联样式/外链，脚本不使用危险 API', async () => {
    const html = await (await fetch(`${shop.url}/shop/admin/`)).text();
    const js = await (await fetch(`${shop.url}/shop/admin/app.js`)).text();
    expect(html).toContain('src="./app.js"');
    expect(html).toContain('href="./styles.css"');
    expect(html).toContain('SHOP_ADMIN_TOKEN');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain('innerHTML');

    expect(js).not.toContain('innerHTML');
    expect(js).not.toContain('eval(');
    expect(js).not.toContain('document.write');
    expect(js).not.toContain('localStorage');
    expect(js).toContain('sessionStorage');
    expect(js).toContain('/shop/api/admin/data');
    expect(js).toContain('/shop/api/admin/release');
    expect(js).toContain('AbortController');
    expect(js).toContain('textContent');
    expect(js).toContain('复制 ID');
    expect(js).toContain('device-id-value');
  });

  it('未知管理静态路径 404、非 GET 方法 405', async () => {
    for (const path of [
      '/shop/admin/index.html',
      '/shop/admin/unknown.js',
      '/shop/admin/sub/page',
    ]) {
      const response = await fetch(`${shop.url}${path}`);
      expect(response.status).toBe(404);
      await response.text();
    }
    for (const path of [
      '/shop/admin',
      '/shop/admin/',
      '/shop/admin/app.js',
      '/shop/admin/styles.css',
    ]) {
      for (const method of ['POST', 'PUT', 'DELETE']) {
        const response = await fetch(`${shop.url}${path}`, { method, redirect: 'manual' });
        expect(response.status).toBe(405);
        expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
      }
    }
  });
});

describe('管理接口独立限速', () => {
  it('超限返回 429，且限速先于鉴权判定；窗口过后恢复', async () => {
    const rateShop = await createTempShop({
      adminRateLimitMax: 2,
      adminRateLimitWindowMs: 60_000,
      shopDbPath: join(tempDir, 'rate', 'shop.db'),
      licenseDbPath: join(tempDir, 'rate', 'licenses.db'),
    });
    try {
      // 未带令牌也消耗配额
      for (let i = 0; i < 2; i += 1) {
        const response = await fetch(`${rateShop.url}/shop/api/admin/data`);
        expect(response.status).toBe(401);
        await response.text();
      }
      // 第 3 次即使带正确令牌也被限速（证明限速先于鉴权）
      const limited = await fetch(`${rateShop.url}/shop/api/admin/data`, {
        headers: adminHeaders(),
      });
      expect(limited.status).toBe(429);
      const limitedRaw = await limited.text();
      expect(limitedRaw).not.toContain(ADMIN_TOKEN);
      expect((JSON.parse(limitedRaw) as ApiErrorBody).code).toBe('rate_limited');

      const limitedRelease = await fetch(`${rateShop.url}/shop/api/admin/release`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com' }),
      });
      expect(limitedRelease.status).toBe(429);
      await limitedRelease.text();

      clock += 60_001;
      const recovered = await fetch(`${rateShop.url}/shop/api/admin/data`, {
        headers: adminHeaders(),
      });
      expect(recovered.status).toBe(200);
      await recovered.text();
    } finally {
      await rateShop.close();
    }
  });
});

describe('配置解析 SHOP_ADMIN_TOKEN', () => {
  it('未设置或空白时为空串，设置后 trim', () => {
    const fakeCwd = join(tempDir, 'config-cwd');
    expect(resolveShopConfig({ SHOP_SECRET: SECRET }, fakeCwd).adminToken).toBe('');
    expect(
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_ADMIN_TOKEN: '   ' }, fakeCwd).adminToken,
    ).toBe('');
    expect(
      resolveShopConfig({ SHOP_SECRET: SECRET, SHOP_ADMIN_TOKEN: `  ${ADMIN_TOKEN}  ` }, fakeCwd)
        .adminToken,
    ).toBe(ADMIN_TOKEN);
  });
});
