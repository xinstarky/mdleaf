/**
 * 端到端测试入口：先以测试更新公钥构建编辑器，再运行 Playwright。
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_UPDATE_PUBLIC_KEY_PEM } from '../e2e/update-signing.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 通过 pnpm 脚本启动时 npm_execpath 指向 pnpm 本体；直接运行脚本时回退到 PATH 中的 pnpm。
const npmExecPath = process.env.npm_execpath;
const viaNode = npmExecPath !== undefined && /\.(?:c?js|mjs)$/iu.test(npmExecPath);
const pnpm = viaNode
  ? process.execPath
  : (npmExecPath ?? (process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'));
const prefix = viaNode && npmExecPath !== undefined ? [npmExecPath] : [];
const shell = npmExecPath === undefined && process.platform === 'win32';

function run(args, env = process.env) {
  const result = spawnSync(pnpm, [...prefix, ...args], { cwd: root, env, shell, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(['--filter', '@mdleaf/editor', 'build'], {
  ...process.env,
  // E2E 更新清单由 e2e/update-signing.ts 中的测试密钥签名
  MDLEAF_UPDATE_API_URL:
    process.env.MDLEAF_UPDATE_API_URL?.trim() || 'https://updates.e2e.invalid/updates/latest.json',
  MDLEAF_E2E: '1',
  MDLEAF_UPDATE_PUBLIC_KEY:
    process.env.MDLEAF_UPDATE_PUBLIC_KEY?.trim() || TEST_UPDATE_PUBLIC_KEY_PEM,
});
let exitCode = 1;
try {
  const result = spawnSync(pnpm, [...prefix, 'exec', 'playwright', 'test'], {
    cwd: root,
    env: process.env,
    shell,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  exitCode = result.status ?? 1;
} finally {
  // 测试构建注入了测试更新公钥，必须还原 dist，避免后续手工打包误用
  const cleanEnv = { ...process.env };
  delete cleanEnv.MDLEAF_E2E;
  delete cleanEnv.MDLEAF_UPDATE_API_URL;
  delete cleanEnv.MDLEAF_UPDATE_PUBLIC_KEY;
  run(['--filter', '@mdleaf/editor', 'build'], cleanEnv);
}
process.exit(exitCode);
