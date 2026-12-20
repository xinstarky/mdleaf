import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { isDirectRun } from '../src/direct-run.ts';
import { isValidEmail, normalizeEmail } from '../src/keys.ts';
import { hashPasswordAsync, isValidPassword } from './password.ts';

const USAGE = `Mdleaf 商店管理 CLI

用法:
  node tooling/license-server/shop/cli.ts reset-password --email <email> [--db <shop.db>]

  reset-password  为指定邮箱账号设置新密码（用于历史免密账号或未配置 SMTP 时的
                  管理员人工重置），同时清除该账号全部登录会话并写入审计日志。
                  新密码从环境变量 SHOP_RESET_PASSWORD 或标准输入读取（不会打印）。

选项:
  --db <path>     商店 SQLite 数据库路径（默认取 SHOP_DB_PATH，否则 license-data/shop.db）
  -h, --help      显示此帮助
`;

async function readPasswordFromStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new Error('请通过环境变量 SHOP_RESET_PASSWORD 或标准输入提供新密码');
  }
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += String(chunk);
  return data.split(/\r?\n/u)[0] ?? '';
}

async function main(): Promise<number> {
  let parsed: { values: { db?: string; email?: string; help?: boolean }; positionals: string[] };
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        db: { type: 'string' },
        email: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }) as typeof parsed;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`错误: ${message}\n\n${USAGE}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (positionals[0] !== 'reset-password' || positionals.length > 1) {
    process.stderr.write(USAGE);
    return 1;
  }
  const emailRaw = (values.email ?? '').trim();
  if (!isValidEmail(emailRaw)) {
    process.stderr.write('错误: --email 缺失或格式不正确\n');
    return 1;
  }
  const email = normalizeEmail(emailRaw);
  const password = process.env.SHOP_RESET_PASSWORD ?? (await readPasswordFromStdin());
  if (!isValidPassword(password)) {
    process.stderr.write('错误: 新密码长度需为 8–128 个字符\n');
    return 1;
  }
  const dbPath = resolve(
    process.cwd(),
    values.db ?? process.env.SHOP_DB_PATH ?? 'license-data/shop.db',
  );
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath, { timeout: 5000 });
  } catch (error) {
    process.stderr.write(
      `错误: 无法打开商店数据库 ${dbPath}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 1;
  }
  try {
    const customer = db
      .prepare('SELECT id, email, password_hash FROM shop_customers WHERE email = ?')
      .get(email) as { id: string; email: string; password_hash: string | null } | undefined;
    if (customer === undefined) {
      process.stderr.write(`错误: 未找到邮箱账号 ${email}\n`);
      return 1;
    }
    const passwordHash = await hashPasswordAsync(password);
    db.prepare('UPDATE shop_customers SET password_hash = ? WHERE id = ?').run(
      passwordHash,
      customer.id,
    );
    db.prepare('DELETE FROM shop_sessions WHERE customer_id = ?').run(customer.id);
    db.exec(`CREATE TABLE IF NOT EXISTS shop_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      action TEXT NOT NULL,
      email TEXT,
      ip TEXT,
      detail TEXT
    )`);
    db.prepare(
      'INSERT INTO shop_audit_logs (created_at, action, email, ip, detail) VALUES (?, ?, ?, ?, ?)',
    ).run(
      new Date().toISOString(),
      'admin.cli_password_reset',
      email,
      'cli',
      customer.password_hash === null ? 'legacy_setup' : 'reset',
    );
    process.stdout.write(`已重置 ${email} 的密码并清除其全部登录会话。\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`错误: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    db.close();
  }
}

if (isDirectRun(import.meta.url)) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
