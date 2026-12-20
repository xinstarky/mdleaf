import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const scriptPath = resolve(dirname(fileURLToPath(import.meta.url)), '../scripts/generate-keys.mjs');

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-genkeys-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function runScript(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    cwd: tempDir,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const CONFIG_WITH_KEY = [
  "export const LICENSE_API_URL = 'http://127.0.0.1:8787';",
  '/** 生产授权公钥 */',
  'const PRODUCTION_LICENSE_PUBLIC_KEY =',
  "  '-----BEGIN PUBLIC KEY-----\\nOLD\\n-----END PUBLIC KEY-----\\n';",
  "const LICENSE_PUBLIC_KEY_OVERRIDE: string = '';",
  'export const LICENSE_PUBLIC_KEY: string = PRODUCTION_LICENSE_PUBLIC_KEY;',
  'export const TRIAL_DAYS = 14;',
  '',
].join('\n');

const LEGACY_CONFIG_WITH_KEY = [
  "export const LICENSE_API_URL = 'http://127.0.0.1:8787';",
  "export const LICENSE_PUBLIC_KEY = '';",
  'export const TRIAL_DAYS = 14;',
  '',
].join('\n');

const realLicenseConfigPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../apps/editor/src/license/license-config.ts',
);

describe('generate-keys.mjs', () => {
  it('生成密钥到指定目录并打印 SPKI 公钥 PEM', () => {
    const keysDir = join(tempDir, 'keys');
    const result = runScript(['--keys-dir', keysDir]);
    expect(result.status).toBe(0);
    const privatePath = join(keysDir, 'private.pem');
    const publicPath = join(keysDir, 'public.pem');
    expect(existsSync(privatePath)).toBe(true);
    expect(existsSync(publicPath)).toBe(true);
    const privatePem = readFileSync(privatePath, 'utf8');
    const publicPem = readFileSync(publicPath, 'utf8');
    expect(privatePem).toContain('-----BEGIN PRIVATE KEY-----');
    expect(publicPem).toContain('-----BEGIN PUBLIC KEY-----');
    expect(result.stdout).toContain('-----BEGIN PUBLIC KEY-----');
    expect(result.stdout).toContain(publicPem.trim().split('\n')[0]!);
    if (process.platform !== 'win32') {
      expect(statSync(privatePath).mode & 0o777).toBe(0o600);
    }
  });

  it('拒绝把私钥写入仓库目录内', () => {
    const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
    const result = runScript(['--keys-dir', join(repoDir, 'tooling', 'license-server', 'keys')]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('禁止写入仓库目录内');
    expect(existsSync(join(repoDir, 'tooling', 'license-server', 'keys', 'private.pem'))).toBe(
      false,
    );
  });

  it('私钥已存在时默认拒绝覆盖，--force 可重新生成', () => {
    const keysDir = join(tempDir, 'keys');
    expect(runScript(['--keys-dir', keysDir]).status).toBe(0);
    const original = readFileSync(join(keysDir, 'private.pem'), 'utf8');
    const refused = runScript(['--keys-dir', keysDir]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('拒绝覆盖');
    expect(readFileSync(join(keysDir, 'private.pem'), 'utf8')).toBe(original);

    const forced = runScript(['--keys-dir', keysDir, '--force']);
    expect(forced.status).toBe(0);
    const regenerated = readFileSync(join(keysDir, 'private.pem'), 'utf8');
    expect(regenerated).not.toBe(original);
    expect(forced.stdout).toContain('已重新生成密钥对');
  });

  it('--sync-client 将公钥写入 PRODUCTION_LICENSE_PUBLIC_KEY 常量并保持幂等', () => {
    const keysDir = join(tempDir, 'keys');
    const configPath = join(tempDir, 'license-config.ts');
    writeFileSync(configPath, CONFIG_WITH_KEY, 'utf8');

    const result = runScript(['--keys-dir', keysDir, '--sync-client', '--config', configPath]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('已同步公钥');
    const publicPem = readFileSync(join(keysDir, 'public.pem'), 'utf8');
    const updated = readFileSync(configPath, 'utf8');
    expect(updated).toContain("export const LICENSE_API_URL = 'http://127.0.0.1:8787';");
    expect(updated).toContain('/** 生产授权公钥 */');
    expect(updated).toContain("const LICENSE_PUBLIC_KEY_OVERRIDE: string = '';");
    expect(updated).toContain(
      'export const LICENSE_PUBLIC_KEY: string = PRODUCTION_LICENSE_PUBLIC_KEY;',
    );
    expect(updated).toContain('export const TRIAL_DAYS = 14;');
    expect(updated).not.toContain('OLD');
    expect(updated).not.toContain('\n-----BEGIN'); // 应为 JSON 字符串化后的单行常量
    const match = updated.match(/^const PRODUCTION_LICENSE_PUBLIC_KEY = (".*");$/m);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!)).toBe(publicPem);

    // 再次运行使用现有私钥并保持幂等
    const again = runScript(['--keys-dir', keysDir, '--sync-client', '--config', configPath]);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('使用现有密钥');
    expect(readFileSync(configPath, 'utf8')).toBe(updated);
  });

  it('--sync-client 兼容旧版 export const LICENSE_PUBLIC_KEY 常量', () => {
    const keysDir = join(tempDir, 'keys');
    const configPath = join(tempDir, 'license-config.ts');
    writeFileSync(configPath, LEGACY_CONFIG_WITH_KEY, 'utf8');

    const result = runScript(['--keys-dir', keysDir, '--sync-client', '--config', configPath]);
    expect(result.status).toBe(0);
    const publicPem = readFileSync(join(keysDir, 'public.pem'), 'utf8');
    const updated = readFileSync(configPath, 'utf8');
    expect(updated).not.toContain("LICENSE_PUBLIC_KEY = '';");
    const match = updated.match(/^export const LICENSE_PUBLIC_KEY = (".*");$/m);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!)).toBe(publicPem);
    expect(updated).toContain('export const TRIAL_DAYS = 14;');
  });

  it('--sync-client 可对真实 license-config.ts 的临时拷贝幂等写入', () => {
    const keysDir = join(tempDir, 'keys');
    const configPath = join(tempDir, 'license-config.ts');
    const realSource = readFileSync(realLicenseConfigPath, 'utf8');
    writeFileSync(configPath, realSource, 'utf8');

    const result = runScript(['--keys-dir', keysDir, '--sync-client', '--config', configPath]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('已同步公钥');
    const publicPem = readFileSync(join(keysDir, 'public.pem'), 'utf8');
    const updated = readFileSync(configPath, 'utf8');
    const match = updated.match(/^const PRODUCTION_LICENSE_PUBLIC_KEY = (".*");$/m);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!)).toBe(publicPem);
    expect(updated).not.toContain('\n-----BEGIN');
    expect(updated).toContain('declare const __MDLEAF_LICENSE_PUBLIC_KEY__: string | undefined;');
    expect(updated).toContain(
      'export const LICENSE_PUBLIC_KEY: string = BUILD_LICENSE_PUBLIC_KEY;',
    );
    expect(updated).toContain('export const TRIAL_DAYS = 14;');
    expect(updated).toContain('export const MAX_DEVICES = 2;');

    const again = runScript(['--keys-dir', keysDir, '--sync-client', '--config', configPath]);
    expect(again.status).toBe(0);
    expect(readFileSync(configPath, 'utf8')).toBe(updated);
    // 真实仓库文件保持未修改
    expect(readFileSync(realLicenseConfigPath, 'utf8')).toBe(realSource);
  });

  it('配置文件不存在时 --sync-client 只提示不报错', () => {
    const keysDir = join(tempDir, 'keys');
    const missingConfig = join(tempDir, 'nope', 'license-config.ts');
    const result = runScript(['--keys-dir', keysDir, '--sync-client', '--config', missingConfig]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('未找到客户端配置文件');
    expect(result.stdout).toContain('-----BEGIN PUBLIC KEY-----');
    expect(existsSync(missingConfig)).toBe(false);
  });

  it('配置文件缺少公钥常量行时报错且不修改文件', () => {
    const keysDir = join(tempDir, 'keys');
    const configPath = join(tempDir, 'license-config.ts');
    const original = "export const LICENSE_API_URL = 'http://127.0.0.1:8787';\n";
    writeFileSync(configPath, original, 'utf8');
    const result = runScript(['--keys-dir', keysDir, '--sync-client', '--config', configPath]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('未找到');
    expect(result.stderr).toContain('const PRODUCTION_LICENSE_PUBLIC_KEY = <字符串字面量>;');
    expect(result.stderr).toContain('export const LICENSE_PUBLIC_KEY = <字符串字面量>;');
    expect(readFileSync(configPath, 'utf8')).toBe(original);
  });
});
