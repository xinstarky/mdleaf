/**
 * 重新采样 GFM 语料实测记录（tooling/test-utils/fixtures/MEASURED.json）。
 *
 * **仅本地或发版前使用，禁止进 CI。**这条命令的产物就是门禁的对照物：
 * 一旦让 CI 自动重写记录，「一致率变差」就会被自动抹平成新的基线，
 * MEASURED.json 的约束力归零。采样必须由人执行、随改动一起提交、在评审里显形。
 *
 * 采样必须在 vitest 宿主里做（`@mdleaf/core` 的 src 别名在那里生效），
 * 所以这里不能用普通 node 脚本自己算，只能带环境变量拉起 vitest，
 * 让 gfm-official.test.ts 在正确的宿主里写出记录。
 *
 *   node tooling/sync-gfm-measured.mjs      # 等价于 pnpm gfm:corpus:sync
 *
 * 写完后 `pnpm gfm:corpus` 会断言身份字段逐字相同、结果字段不得比记录差；
 * 改了内核却不跑本命令，门禁就会红——这是有意的绑定。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// 双保险：即使有人把这条命令误写进工作流，CI 环境里也直接拒绝执行
if (process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') {
  console.error('sync-gfm-measured 只允许本地/发版前人工执行，禁止在 CI 中重写 MEASURED.json');
  process.exit(1);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const vitestBin = `${root}node_modules/vitest/vitest.mjs`.replaceAll('\\', '/');
if (!existsSync(vitestBin)) {
  console.error(`找不到 vitest 入口：${vitestBin}（先 pnpm install）`);
  process.exit(1);
}

// 用当前 node 直接拉 vitest：不开 shell，避免 Windows 下 shell:true 的参数拼接告警，
// 也让「采样」与「比对」走完全相同的宿主与别名
const result = spawnSync(
  process.execPath,
  [vitestBin, 'run', 'tooling/test-utils/test/gfm-official.test.ts'],
  {
    cwd: root,
    env: { ...process.env, MDLEAF_MEASURED_WRITE: '1' },
    stdio: 'inherit',
  },
);

if (result.status !== 0) {
  console.error('采样失败：vitest 未通过，MEASURED.json 未更新');
  process.exit(result.status ?? 1);
}
console.log('MEASURED.json 已按本次实测重写');
