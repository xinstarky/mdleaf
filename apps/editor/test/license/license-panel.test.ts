// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LicenseController, LicenseState } from '../../src/license/license.js';
import { t } from '../../src/shared/i18n.js';

const { createLicensePanel } = await import('../../src/license/license-panel.js');

const BASE_STATE: LicenseState = {
  status: 'licensed',
  daysLeft: 0,
  firstRunAt: 0,
  deviceId: 'device-1',
  email: 'user@example.com',
};

const TRIAL_STATE: LicenseState = {
  status: 'trial',
  daysLeft: 5,
  firstRunAt: 0,
  deviceId: 'device-1',
};

const STORED_LICENSE = {
  email: 'user@example.com',
  key: 'MDLF-AAAA-BBBB-CCCC-DDDD',
  token: 'token',
  licenseId: 'license-1',
  activatedAt: new Date(2026, 0, 2, 3, 4).getTime(),
};

interface TestElements {
  licenseActivate: HTMLButtonElement;
  licenseActivatedMeta: HTMLParagraphElement;
  licenseBanner: HTMLDivElement;
  licenseBannerActivate: HTMLButtonElement;
  licenseBannerBuy: HTMLButtonElement;
  licenseBannerText: HTMLSpanElement;
  licenseBuyHint: HTMLParagraphElement;
  licenseBuyLink: HTMLButtonElement;
  licenseDeactivate: HTMLButtonElement;
  licenseDeviceName: HTMLParagraphElement;
  licenseDevicesNote: HTMLParagraphElement;
  licenseEmail: HTMLInputElement;
  licenseKey: HTMLInputElement;
  licenseMessage: HTMLParagraphElement;
  licenseStatusNote: HTMLParagraphElement;
  licenseStatusText: HTMLParagraphElement;
  trialAccept: HTMLButtonElement;
  trialActivate: HTMLButtonElement;
  trialDialog: HTMLDialogElement;
  trialDialogText: HTMLParagraphElement;
  trialQuit: HTMLButtonElement;
}

function makeElements(): TestElements {
  const create = <T extends HTMLElement>(tag: string): T => document.createElement(tag) as T;
  const trialDialog = create<HTMLDialogElement>('dialog');
  Object.defineProperty(trialDialog, 'open', { value: false, configurable: true });
  trialDialog.showModal = vi.fn(() => {
    Object.defineProperty(trialDialog, 'open', { value: true, configurable: true });
  });
  trialDialog.close = vi.fn(() => {
    Object.defineProperty(trialDialog, 'open', { value: false, configurable: true });
  });
  return {
    licenseActivate: create<HTMLButtonElement>('button'),
    licenseActivatedMeta: create<HTMLParagraphElement>('p'),
    licenseBanner: create<HTMLDivElement>('div'),
    licenseBannerActivate: create<HTMLButtonElement>('button'),
    licenseBannerBuy: create<HTMLButtonElement>('button'),
    licenseBannerText: create<HTMLSpanElement>('span'),
    licenseBuyHint: create<HTMLParagraphElement>('p'),
    licenseBuyLink: create<HTMLButtonElement>('button'),
    licenseDeactivate: create<HTMLButtonElement>('button'),
    licenseDeviceName: create<HTMLParagraphElement>('p'),
    licenseDevicesNote: create<HTMLParagraphElement>('p'),
    licenseEmail: create<HTMLInputElement>('input'),
    licenseKey: create<HTMLInputElement>('input'),
    licenseMessage: create<HTMLParagraphElement>('p'),
    licenseStatusNote: create<HTMLParagraphElement>('p'),
    licenseStatusText: create<HTMLParagraphElement>('p'),
    trialAccept: create<HTMLButtonElement>('button'),
    trialActivate: create<HTMLButtonElement>('button'),
    trialDialog,
    trialDialogText: create<HTMLParagraphElement>('p'),
    trialQuit: create<HTMLButtonElement>('button'),
  };
}

function makePanel(initial: LicenseState) {
  const elements = makeElements();
  const state = { current: initial };
  const validate = vi.fn(async () => state.current);
  const activate = vi.fn(
    async (): Promise<
      | { ok: true; state: LicenseState; devices: [] }
      | { ok: false; code: string; state: LicenseState }
    > => ({ ok: true, state: state.current, devices: [] }),
  );
  const deactivate = vi.fn(async () => ({ ok: true as const, state: state.current }));
  const controller: LicenseController = {
    init: vi.fn(async () => state.current),
    startTrial: vi.fn(async () => state.current),
    getState: () => state.current,
    subscribe: () => () => undefined,
    activate,
    deactivate,
    validate,
    getStoredLicense: () =>
      state.current.status === 'licensed'
        ? { ...STORED_LICENSE, key: 'MDLF-AAAA-BBBB-CCCC-DDDD' }
        : null,
  };
  const hooks = {
    setReadOnly: vi.fn(),
    setImageInputDisabled: vi.fn(),
    cancelAutosave: vi.fn(),
    isPreviewTranslated: vi.fn(() => false),
    stopPreviewTranslation: vi.fn(),
    hasPendingAutosave: vi.fn(() => false),
    resumeAutosave: vi.fn(),
    onUnlocked: vi.fn(),
    openSettings: vi.fn(),
    requestClose: vi.fn(),
    toast: vi.fn(),
    errorMessage: vi.fn((error: unknown) => String(error)),
  };
  const panel = createLicensePanel({
    controller,
    initialState: initial,
    elements: elements as never,
    hooks,
  });
  return { panel, elements, hooks, controller, state, validate, activate, deactivate };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

async function activateSuccessfully(elements: TestElements): Promise<void> {
  elements.licenseEmail.value = 'user@example.com';
  elements.licenseKey.value = 'MDLF-AAAA-BBBB-CCCC-DDDD';
  elements.licenseActivate.click();
  await flush();
  expect(elements.licenseMessage.textContent).toBe(t('激活成功'));
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
  document.body.classList.remove('license-readonly');
});

describe('license-panel', () => {
  it('激活成功后复核发现 device_inactive 时同步失效状态并清除残留“激活成功”', async () => {
    const { panel, elements, hooks, state } = makePanel(TRIAL_STATE);
    panel.applyState(TRIAL_STATE);
    state.current = BASE_STATE;
    await activateSuccessfully(elements);
    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.dataset.tone).toBe('success');
    expect(elements.licenseDeactivate!.hidden).toBe(false);
    expect(elements.licenseActivatedMeta!.hidden).toBe(false);
    expect(hooks.setReadOnly).toHaveBeenLastCalledWith(false);

    const revokedState: LicenseState = {
      ...BASE_STATE,
      status: 'revoked',
      error: 'device_inactive',
    };
    state.current = revokedState;
    await panel.revalidate({ force: true });

    expect(panel.getState()).toEqual(revokedState);
    expect(elements.licenseStatusText!.textContent).toBe(t('授权已失效'));
    expect(elements.licenseStatusNote!.textContent).toBe(
      t('本设备授权已失效，当前为只读模式。请重新激活以恢复使用。'),
    );
    expect(elements.licenseBanner!.hidden).toBe(false);
    expect(elements.licenseBannerText!.textContent).toBe(t('授权已失效，当前为只读模式'));
    expect(hooks.setReadOnly).toHaveBeenLastCalledWith(true);
    expect(hooks.setImageInputDisabled).toHaveBeenLastCalledWith(true);
    expect(document.body.classList.contains('license-readonly')).toBe(true);
    expect(elements.licenseMessage!.hidden).toBe(true);
    expect(elements.licenseMessage!.textContent).toBe('');
    expect(elements.licenseDeactivate!.hidden).toBe(true);
    expect(elements.licenseActivatedMeta!.hidden).toBe(true);
  });

  it('license_revoked 时显示吊销说明并清除残留提示', async () => {
    const { panel, elements, hooks, state } = makePanel(TRIAL_STATE);
    panel.applyState(TRIAL_STATE);
    state.current = BASE_STATE;
    await activateSuccessfully(elements);

    const revokedState: LicenseState = {
      ...BASE_STATE,
      status: 'revoked',
      error: 'license_revoked',
    };
    state.current = revokedState;
    await panel.revalidate({ force: true });

    expect(elements.licenseStatusText!.textContent).toBe(t('授权已失效'));
    expect(elements.licenseStatusNote!.textContent).toBe(
      t('授权已被吊销，当前为只读模式。请重新激活以恢复使用。'),
    );
    expect(elements.licenseBanner!.hidden).toBe(false);
    expect(hooks.setReadOnly).toHaveBeenLastCalledWith(true);
    expect(elements.licenseMessage!.hidden).toBe(true);
    expect(elements.licenseMessage!.textContent).toBe('');
    expect(elements.licenseDeactivate!.hidden).toBe(true);
    expect(elements.licenseActivatedMeta!.hidden).toBe(true);
  });

  it('revalidate 默认在 60 秒内被节流，force 可跳过且仍避免并发重复请求', async () => {
    const { panel, validate, state } = makePanel(BASE_STATE);
    panel.syncUI();

    await panel.revalidate();
    expect(validate).toHaveBeenCalledTimes(1);
    await panel.revalidate();
    expect(validate).toHaveBeenCalledTimes(1);

    await panel.revalidate({ force: true });
    expect(validate).toHaveBeenCalledTimes(2);

    const pending: { release?: (next: LicenseState) => void } = {};
    validate.mockImplementationOnce(
      () =>
        new Promise<LicenseState>((resolve) => {
          pending.release = resolve;
        }),
    );
    const first = panel.revalidate({ force: true });
    const second = panel.revalidate({ force: true });
    expect(validate).toHaveBeenCalledTimes(3);
    pending.release?.(state.current);
    await Promise.all([first, second]);
    expect(validate).toHaveBeenCalledTimes(3);
  });

  it('license_expired 保留原有 warning 状态提示且不自动隐藏', async () => {
    vi.useFakeTimers();
    const expiredState: LicenseState = {
      status: 'expired',
      daysLeft: 0,
      firstRunAt: 0,
      deviceId: 'device-1',
      email: 'user@example.com',
      error: 'license_expired',
    };
    const { panel, elements } = makePanel(expiredState);
    panel.applyState(expiredState);

    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.dataset.tone).toBe('warning');
    expect(elements.licenseMessage!.dataset.fromState).toBe('true');
    expect(elements.licenseMessage!.textContent).toBe(t('授权离线校验已过期，请联网后重新校验'));

    vi.advanceTimersByTime(10_000);
    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.textContent).toBe(t('授权离线校验已过期，请联网后重新校验'));

    // dismissMessage 保留状态类警告
    panel.dismissMessage();
    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.dataset.fromState).toBe('true');
    expect(elements.licenseMessage!.textContent).toBe(t('授权离线校验已过期，请联网后重新校验'));
  });

  it('激活成功提示约 4 秒后自动隐藏', async () => {
    vi.useFakeTimers();
    const { panel, elements, state } = makePanel(TRIAL_STATE);
    panel.applyState(TRIAL_STATE);
    state.current = BASE_STATE;
    elements.licenseEmail!.value = 'user@example.com';
    elements.licenseKey!.value = 'MDLF-AAAA-BBBB-CCCC-DDDD';
    elements.licenseActivate!.click();
    await flush();

    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.dataset.tone).toBe('success');
    expect(elements.licenseMessage!.textContent).toBe(t('激活成功'));

    vi.advanceTimersByTime(3999);
    expect(elements.licenseMessage!.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(elements.licenseMessage!.hidden).toBe(true);
    expect(elements.licenseMessage!.textContent).toBe('');
  });

  it('激活失败等错误提示不自动隐藏，dismissMessage 清除临时提示', async () => {
    vi.useFakeTimers();
    const { panel, elements, activate } = makePanel(TRIAL_STATE);
    panel.applyState(TRIAL_STATE);
    activate.mockResolvedValueOnce({
      ok: false,
      code: 'invalid_license',
      state: TRIAL_STATE,
    });
    elements.licenseEmail!.value = 'user@example.com';
    elements.licenseKey!.value = 'MDLF-AAAA-BBBB-CCCC-DDDD';
    (elements.licenseActivate as HTMLButtonElement).click();
    await flush();

    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.dataset.tone).toBe('error');
    expect(elements.licenseMessage!.textContent).toBe(t('授权码或邮箱不正确'));

    vi.advanceTimersByTime(10_000);
    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.textContent).toBe(t('授权码或邮箱不正确'));

    panel.dismissMessage();
    expect(elements.licenseMessage!.hidden).toBe(true);
    expect(elements.licenseMessage!.textContent).toBe('');
    expect(elements.licenseMessage!.dataset.tone).toBeUndefined();
    expect(elements.licenseMessage!.dataset.fromState).toBeUndefined();
  });

  it('再次激活失败替换旧错误，且新错误会取消之前的成功提示计时', async () => {
    vi.useFakeTimers();
    const { panel, elements, activate, state } = makePanel(TRIAL_STATE);
    panel.applyState(TRIAL_STATE);
    elements.licenseEmail!.value = 'user@example.com';
    elements.licenseKey!.value = 'MDLF-AAAA-BBBB-CCCC-DDDD';
    const activateButton = elements.licenseActivate as HTMLButtonElement;

    activate.mockResolvedValueOnce({
      ok: false,
      code: 'invalid_license',
      state: TRIAL_STATE,
    });
    activateButton.click();
    await flush();
    expect(elements.licenseMessage!.textContent).toBe(t('授权码或邮箱不正确'));
    vi.advanceTimersByTime(5000);
    expect(elements.licenseMessage!.textContent).toBe(t('授权码或邮箱不正确'));

    activate.mockResolvedValueOnce({
      ok: false,
      code: 'invalid_email',
      state: TRIAL_STATE,
    });
    activateButton.click();
    await flush();
    expect(elements.licenseMessage!.textContent).toBe(t('请输入正确的邮箱'));

    // 先成功（启动 4 秒计时），再被新的错误替换，旧计时器不能误清新错误
    state.current = BASE_STATE;
    activateButton.click();
    await flush();
    expect(elements.licenseMessage!.textContent).toBe(t('激活成功'));
    vi.advanceTimersByTime(2000);
    state.current = TRIAL_STATE;
    activate.mockResolvedValueOnce({
      ok: false,
      code: 'invalid_license',
      state: TRIAL_STATE,
    });
    activateButton.click();
    await flush();
    expect(elements.licenseMessage!.textContent).toBe(t('授权码或邮箱不正确'));
    vi.advanceTimersByTime(10_000);
    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.textContent).toBe(t('授权码或邮箱不正确'));
  });

  it('状态切换会清除旧的成功提示计时并保留新的状态类提示', async () => {
    vi.useFakeTimers();
    const { panel, elements, state } = makePanel(TRIAL_STATE);
    panel.applyState(TRIAL_STATE);
    state.current = BASE_STATE;
    elements.licenseEmail!.value = 'user@example.com';
    elements.licenseKey!.value = 'MDLF-AAAA-BBBB-CCCC-DDDD';
    elements.licenseActivate!.click();
    await flush();
    expect(elements.licenseMessage!.textContent).toBe(t('激活成功'));

    vi.advanceTimersByTime(2000);
    panel.applyState({
      status: 'expired',
      daysLeft: 0,
      firstRunAt: 0,
      deviceId: 'device-1',
      error: 'license_expired',
    });
    expect(elements.licenseMessage!.dataset.fromState).toBe('true');
    expect(elements.licenseMessage!.textContent).toBe(t('授权离线校验已过期，请联网后重新校验'));

    vi.advanceTimersByTime(5000);
    expect(elements.licenseMessage!.hidden).toBe(false);
    expect(elements.licenseMessage!.dataset.fromState).toBe('true');
  });
});
