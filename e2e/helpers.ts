import { expect, type Page } from '@playwright/test';

export async function ensureTrialStarted(page: Page): Promise<void> {
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.locator('#license-status-text')).not.toHaveText('');
  const accept = page.locator('#trial-accept');
  if (await accept.isVisible().catch(() => false)) {
    await accept.click();
    await expect(page.locator('#trial-dialog')).toBeHidden();
  }
}
