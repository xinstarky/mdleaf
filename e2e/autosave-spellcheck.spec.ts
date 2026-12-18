import { expect, type Page, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

interface FakeFsWindow {
  __fakeWrites?: string[];
  __fakeWriteStarts?: number[];
  showOpenFilePicker?: () => Promise<unknown[]>;
}

async function toggleSetting(page: Page, key: string, enabled: boolean): Promise<void> {
  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="editing"]').click();
  const input = dialog.locator(`[data-setting="${key}"]`);
  if ((await input.isChecked()) !== enabled) {
    await dialog.locator(`label.switch-row:has([data-setting="${key}"])`).click();
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

async function installFakePicker(page: Page, slowWriteMs = 0): Promise<void> {
  await page.addInitScript((delay: number) => {
    const target = window as unknown as FakeFsWindow;
    const writes: string[] = [];
    const writeStarts: number[] = [];
    target.__fakeWrites = writes;
    target.__fakeWriteStarts = writeStarts;
    const handle = {
      kind: 'file',
      name: 'note.md',
      getFile: async () => new File(['# seed\n'], 'note.md', { type: 'text/markdown' }),
      createWritable: async () => ({
        write: async (contents: string) => {
          writeStarts.push(Date.now());
          if (delay > 0) {
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
          writes.push(contents);
        },
        close: async () => {},
      }),
    };
    target.showOpenFilePicker = async () => [handle];
  }, slowWriteMs);
}

async function openNoteFile(page: Page): Promise<void> {
  await page.keyboard.press('Control+o');
  await expect(page.locator('#file-name')).toHaveText('note.md');
}

async function fakeWrites(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as FakeFsWindow).__fakeWrites ?? []);
}

test('拼写检查开关可持久化并在标签切换后保持', async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  const editor = page.locator('.cm-content');
  const userModify = () =>
    editor.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-user-modify').trim());
  await expect(editor).toHaveAttribute('spellcheck', 'false');
  expect(await userModify()).toBe('read-write-plaintext-only');

  await toggleSetting(page, 'spellcheck', true);
  await expect(editor).toHaveAttribute('spellcheck', 'true');
  expect(await userModify()).toBe('read-write');

  await page.reload();
  await expect(page.locator('.cm-content')).toHaveAttribute('spellcheck', 'true');
  await expect.poll(userModify).toBe('read-write');

  await page.locator('.cm-content').click();
  await page.keyboard.type('first-tab-doc');
  await page.keyboard.press('Control+t');
  await expect(page.locator('#tabbar .tab')).toHaveCount(2);
  await expect(page.locator('.cm-content')).toHaveAttribute('spellcheck', 'true');
  await expect.poll(userModify).toBe('read-write');

  await page.locator('#tabbar .tab').first().locator('.tab-main').click();
  await expect(page.locator('.cm-content')).toContainText('first-tab-doc');
  await expect(page.locator('.cm-content')).toHaveAttribute('spellcheck', 'true');
  await expect.poll(userModify).toBe('read-write');

  await toggleSetting(page, 'spellcheck', false);
  await expect(page.locator('.cm-content')).toHaveAttribute('spellcheck', 'false');
  await expect.poll(userModify).toBe('read-write-plaintext-only');
});

test('自动保存防抖写入，并在切换标签前补写待保存内容', async ({ page }) => {
  await installFakePicker(page);
  await page.goto('/');
  await ensureTrialStarted(page);
  await openNoteFile(page);
  await toggleSetting(page, 'autosave', true);

  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('ABC');
  await page.waitForTimeout(700);
  await page.keyboard.type('DEF');
  await page.waitForTimeout(500);
  expect(await fakeWrites(page)).toHaveLength(0);

  await expect.poll(async () => (await fakeWrites(page)).length, { timeout: 3000 }).toBe(1);
  const first = await fakeWrites(page);
  expect(first[0]).toContain('ABCDEF');
  await expect(page.locator('#save-state')).toHaveAttribute('data-state', 'saved');

  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('SWITCH');
  await page.keyboard.press('Control+t');
  await expect(page.locator('#tabbar .tab')).toHaveCount(3);
  await expect.poll(async () => (await fakeWrites(page)).length, { timeout: 3000 }).toBe(2);
  const afterSwitch = await fakeWrites(page);
  expect(afterSwitch.at(-1)).toContain('SWITCH');

  await page.locator('#tabbar .tab', { hasText: 'note.md' }).locator('.tab-main').click();
  await expect(page.locator('#file-name')).toHaveText('note.md');
  const noteEditor = page.locator('.cm-content');
  await noteEditor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('TAB');
  await page.locator('#tabbar .tab', { hasText: '未命名.md' }).first().locator('.tab-main').click();
  await expect.poll(async () => (await fakeWrites(page)).length, { timeout: 3000 }).toBe(3);
  const afterTabClick = await fakeWrites(page);
  expect(afterTabClick.at(-1)).toContain('TAB');
});

test('关闭自动保存会取消已排队的写入', async ({ page }) => {
  await installFakePicker(page);
  await page.goto('/');
  await ensureTrialStarted(page);
  await openNoteFile(page);
  await toggleSetting(page, 'autosave', true);

  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('OFF');
  await page.evaluate(() => {
    const box = document.querySelector<HTMLInputElement>('[data-setting="autosave"]');
    if (box === null) throw new Error('missing autosave switch');
    box.checked = false;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
  });

  await page.waitForTimeout(1800);
  expect(await fakeWrites(page)).toHaveLength(0);
});

test('慢速保存期间的修改会在保存结束后补写', async ({ page }) => {
  await installFakePicker(page, 2000);
  await page.goto('/');
  await ensureTrialStarted(page);
  await openNoteFile(page);
  await toggleSetting(page, 'autosave', true);

  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('ONE');
  // 等第一次写入真正开始（而不是固定 sleep 赌防抖已触发），此时仍处于 2000ms 的慢写入窗口内
  await expect
    .poll(
      async () =>
        page.evaluate(() => (window as unknown as FakeFsWindow).__fakeWriteStarts?.length ?? 0),
      { timeout: 5000 },
    )
    .toBe(1);
  await page.keyboard.type('TWO');

  await expect.poll(async () => (await fakeWrites(page)).length, { timeout: 8000 }).toBe(2);
  const writes = await fakeWrites(page);
  expect(writes[0]).toContain('ONE');
  expect(writes[0]).not.toContain('TWO');
  expect(writes[1]).toContain('TWO');
});

test('浏览器刷新后恢复文件句柄并继续自动保存', async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await page.evaluate(async () => {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle('persist.md', { create: true });
    const writable = await handle.createWritable();
    await writable.write('# seed\n');
    await writable.close();
    (window as unknown as FakeFsWindow).showOpenFilePicker = async () => [handle];
  });

  await page.keyboard.press('Control+o');
  await expect(page.locator('#file-name')).toHaveText('persist.md');
  await toggleSetting(page, 'autosave', true);
  await page.waitForTimeout(900);
  await page.reload();

  await expect(page.locator('#file-name')).toHaveText('persist.md');
  await expect(page.locator('.cm-content')).toContainText('# seed');

  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('AFTER');
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const directory = await navigator.storage.getDirectory();
          const handle = await directory.getFileHandle('persist.md');
          const file = await handle.getFile();
          return file.text();
        }),
      { timeout: 4000 },
    )
    .toContain('AFTER');
});
