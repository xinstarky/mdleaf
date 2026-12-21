import { expect, type Page } from '@playwright/test';

export async function ensureEditorReady(page: Page): Promise<void> {
  await expect(page.locator('.cm-content')).toBeVisible();
}
