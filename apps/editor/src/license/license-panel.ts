/**
 * 许可与激活面板：试用对话框、激活/解绑表单、状态展示与联网复核调度。
 * 从 main.ts 拆出，依赖通过 options 注入，保持与主流程解耦。
 */
import { openExternal } from '../app/bridge.js';
import { t } from '../shared/i18n.js';
import {
  getDeviceName,
  type LicenseController,
  type LicenseState,
  normalizeLicenseKey,
} from './license.js';
import { MAX_DEVICES, PURCHASE_URL, TRIAL_DAYS } from './license-config.js';

interface LicensePanelElements {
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

interface LicensePanelHooks {
  setReadOnly(locked: boolean): void;
  setImageInputDisabled(disabled: boolean): void;
  cancelAutosave(): void;
  isPreviewTranslated(): boolean;
  stopPreviewTranslation(): void;
  hasPendingAutosave(): boolean;
  resumeAutosave(): void;
  onUnlocked(): void;
  openSettings(tab: string): void;
  requestClose(): void;
  toast(message: string, kind?: 'info' | 'success' | 'warning' | 'error', duration?: number): void;
  errorMessage(error: unknown): string;
}

export interface LicensePanelOptions {
  controller: LicenseController;
  initialState: LicenseState;
  elements: LicensePanelElements;
  hooks: LicensePanelHooks;
}

export interface LicensePanel {
  getState(): LicenseState;
  applyState(state: LicenseState): void;
  syncUI(): void;
  revalidate(options?: { force?: boolean }): Promise<void>;
  /** 清除临时操作提示（错误/成功），保留并重新同步状态类提示，用于离开许可设置页时调用 */
  dismissMessage(): void;
}

/** 后台复核间隔：活跃用户定期换取新令牌，过期或吊销能在运行期间被发现 */
export const LICENSE_RECHECK_INTERVAL_MS: number = 6 * 60 * 60 * 1000;
/** 自动触发复核（启动 / 聚焦 / 联网）之间的最小间隔，避免频繁切换焦点把服务端限速打满 */
const MIN_RECHECK_GAP_MS: number = 60 * 1000;
/** 激活成功等成功提示的自动隐藏时间；错误提示保持显示直到新的操作或离开许可页 */
const MESSAGE_AUTO_HIDE_MS: number = 4000;

function isLockedStatus(status: LicenseState['status']): boolean {
  return status === 'expired' || status === 'pending' || status === 'revoked';
}

function revokedNote(state: LicenseState): string {
  if (state.error === 'license_revoked') {
    return t('授权已被吊销，当前为只读模式。请重新激活以恢复使用。');
  }
  if (state.error === 'device_inactive') {
    return t('本设备授权已失效，当前为只读模式。请重新激活以恢复使用。');
  }
  return t('授权无效，当前为只读模式。请重新激活以恢复使用。');
}

function formatActivatedAt(ms: number): string {
  try {
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (value: number): string => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  } catch {
    return '';
  }
}

function maskLicenseKey(key: string): string {
  const normalized = normalizeLicenseKey(key);
  return `MDLF-••••-••••-••••-${normalized.slice(-4)}`;
}

function licenseErrorMessage(code: string, serverMessage?: string): string {
  switch (code) {
    case 'invalid_license':
      return t('授权码或邮箱不正确');
    case 'device_limit':
      return t('该授权已绑定 {max} 台设备，请先解绑其中一台', { max: MAX_DEVICES });
    case 'license_revoked':
      return t('授权已被吊销');
    case 'network_error':
      return t('网络连接失败，请稍后重试');
    case 'invalid_key_format':
      return t('授权码格式不正确');
    case 'invalid_email':
      return t('请输入正确的邮箱');
    case 'invalid_token':
      return t('授权令牌无效，请重新激活');
    case 'invalid_request':
      return t('请求参数有误，请检查邮箱和授权码');
    case 'rate_limited':
      return t('请求过于频繁，请稍后重试');
    case 'device_inactive':
      return t('本设备授权已失效，请重新激活');
    case 'license_server_unconfigured':
      return t('当前版本未配置授权服务地址，请获取正式版本或联系开发者');
    default:
      if (serverMessage !== undefined && serverMessage.trim() !== '') return serverMessage;
      return t('操作失败，请稍后重试');
  }
}

export function createLicensePanel(options: LicensePanelOptions): LicensePanel {
  const { controller, elements } = options;
  const { hooks } = options;
  let state: LicenseState = options.initialState;
  let licenseBusy = false;
  let deactivateBusy = false;
  let deactivateArmed = false;
  let deactivateTimer = 0;
  let validating = false;
  let lastRevalidateAt = 0;
  let messageTimer = 0;

  function stopMessageTimer(): void {
    if (messageTimer !== 0) {
      window.clearTimeout(messageTimer);
      messageTimer = 0;
    }
  }

  function setLicenseMessage(text: string, tone: 'success' | 'error' | 'warning'): void {
    stopMessageTimer();
    elements.licenseMessage.textContent = text;
    elements.licenseMessage.dataset.tone = tone;
    elements.licenseMessage.hidden = text === '';
    delete elements.licenseMessage.dataset.fromState;
    // 只有成功提示自动隐藏；错误提示需要用户看到并修正，直到再次操作或离开许可页才清除
    if (text !== '' && tone === 'success') {
      messageTimer = window.setTimeout(() => {
        messageTimer = 0;
        clearLicenseMessage();
      }, MESSAGE_AUTO_HIDE_MS);
    }
  }

  function clearLicenseMessage(): void {
    stopMessageTimer();
    elements.licenseMessage.textContent = '';
    delete elements.licenseMessage.dataset.tone;
    elements.licenseMessage.hidden = true;
    delete elements.licenseMessage.dataset.fromState;
  }

  function dismissMessage(): void {
    clearLicenseMessage();
    // syncUI 会在 invalid_token / license_expired 等状态下重新显示状态类警告
    syncUI();
  }

  function resetDeactivateConfirm(): void {
    if (deactivateTimer !== 0) {
      window.clearTimeout(deactivateTimer);
      deactivateTimer = 0;
    }
    deactivateArmed = false;
  }

  function syncTrialDialog(): void {
    elements.trialDialogText.textContent = t(
      '本软件提供 {days} 天免费试用。试用期间可使用全部功能；试用结束后将进入只读模式，需要激活授权码才能继续使用。',
      { days: TRIAL_DAYS },
    );
  }

  function syncUI(): void {
    const status = state.status;
    elements.licenseBannerText.textContent =
      status === 'revoked' ? t('授权已失效，当前为只读模式') : t('试用已结束，当前为只读模式');
    elements.licenseStatusText.dataset.state = status;
    if (status === 'licensed') {
      elements.licenseStatusText.textContent = t('已激活 · {email}', { email: state.email ?? '' });
      elements.licenseStatusNote.textContent = t('授权已绑定至本设备，感谢支持。');
    } else if (status === 'trial') {
      elements.licenseStatusText.textContent = t('试用中 · 剩余 {days} 天', {
        days: state.daysLeft,
      });
      elements.licenseStatusNote.textContent = t(
        '试用期结束后进入只读模式，激活后可继续编辑与使用全部功能。',
      );
    } else if (status === 'pending') {
      elements.licenseStatusText.textContent = t('试用未开始');
      elements.licenseStatusNote.textContent = t(
        '同意试用后可开始 {days} 天免费试用，也可以直接输入授权码激活。',
        { days: TRIAL_DAYS },
      );
    } else if (status === 'revoked') {
      elements.licenseStatusText.textContent = t('授权已失效');
      elements.licenseStatusNote.textContent = revokedNote(state);
    } else {
      elements.licenseStatusText.textContent = t('试用已结束');
      elements.licenseStatusNote.textContent = t(
        '试用已结束，当前为只读模式。请购买并激活以继续编辑与使用全部功能。',
      );
    }

    const info = status === 'licensed' ? controller.getStoredLicense() : null;
    if (info !== null) {
      const when = formatActivatedAt(info.activatedAt);
      elements.licenseActivatedMeta.textContent = t('激活时间：{time} · 授权码：{key}', {
        time: when,
        key: maskLicenseKey(info.key),
      });
      elements.licenseActivatedMeta.hidden = false;
    } else {
      elements.licenseActivatedMeta.textContent = '';
      elements.licenseActivatedMeta.hidden = true;
    }

    if (status === 'licensed' && elements.licenseEmail.value.trim() === '') {
      elements.licenseEmail.value = state.email ?? '';
    }
    if (status !== 'licensed') resetDeactivateConfirm();

    const hasPurchaseUrl = PURCHASE_URL.trim() !== '';
    elements.licenseBuyLink.hidden = !hasPurchaseUrl;
    elements.licenseBuyHint.hidden = hasPurchaseUrl;
    elements.licenseBannerBuy.hidden = !hasPurchaseUrl;

    elements.licenseDeviceName.textContent = t('当前设备：{name}', { name: getDeviceName() });
    elements.licenseDevicesNote.textContent = t('同一授权最多可在 {max} 台设备上同时激活', {
      max: MAX_DEVICES,
    });

    elements.licenseDeactivate.hidden = status !== 'licensed';
    elements.licenseActivate.disabled = licenseBusy;
    elements.licenseActivate.textContent = licenseBusy ? t('激活中…') : t('激活');
    elements.licenseDeactivate.disabled = licenseBusy || deactivateBusy;
    if (deactivateBusy) elements.licenseDeactivate.textContent = t('解绑中…');
    else if (deactivateArmed) elements.licenseDeactivate.textContent = t('再次点击确认解绑');
    else elements.licenseDeactivate.textContent = t('解除本设备绑定');

    if (state.error === 'invalid_token') {
      stopMessageTimer();
      elements.licenseMessage.textContent = t('本地授权信息无效，请重新激活');
      elements.licenseMessage.dataset.tone = 'warning';
      elements.licenseMessage.dataset.fromState = 'true';
      elements.licenseMessage.hidden = false;
    } else if (state.error === 'license_expired') {
      stopMessageTimer();
      elements.licenseMessage.textContent = t('授权离线校验已过期，请联网后重新校验');
      elements.licenseMessage.dataset.tone = 'warning';
      elements.licenseMessage.dataset.fromState = 'true';
      elements.licenseMessage.hidden = false;
    } else if (elements.licenseMessage.dataset.fromState === 'true') {
      clearLicenseMessage();
    }
    syncTrialDialog();
  }

  function applyState(next: LicenseState): void {
    const wasLocked = isLockedStatus(state.status);
    const stateChanged = next.status !== state.status || next.error !== state.error;
    state = next;
    const locked = isLockedStatus(next.status);
    hooks.setReadOnly(locked);
    elements.licenseBanner.hidden = next.status !== 'expired' && next.status !== 'revoked';
    document.body.classList.toggle('license-readonly', locked);
    hooks.setImageInputDisabled(locked);
    if (locked) {
      hooks.cancelAutosave();
      if (hooks.isPreviewTranslated()) hooks.stopPreviewTranslation();
    } else if (hooks.hasPendingAutosave()) {
      hooks.resumeAutosave();
    }
    if (next.status === 'pending') {
      if (!elements.trialDialog.open) {
        elements.trialDialog.showModal();
        elements.trialAccept.focus();
      }
    } else if (elements.trialDialog.open) {
      elements.trialDialog.close();
    }
    // 状态或错误变化时先清掉旧的临时消息（如“激活成功”），再由 syncUI 按新状态补充状态类提示；
    // 激活成功路径会在 applyState 之后重新设置成功消息，因此不受影响。
    if (stateChanged) clearLicenseMessage();
    syncUI();
    if (wasLocked && !locked) hooks.onUnlocked();
  }

  async function revalidate(options?: { force?: boolean }): Promise<void> {
    if (validating) return;
    const current = state;
    const needsCheck = current.status === 'licensed' || current.error === 'license_expired';
    if (!needsCheck) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const now = Date.now();
    if (
      options?.force !== true &&
      lastRevalidateAt !== 0 &&
      now - lastRevalidateAt < MIN_RECHECK_GAP_MS
    ) {
      return;
    }
    validating = true;
    try {
      const next = await controller.validate();
      lastRevalidateAt = Date.now();
      if (next.status !== state.status || next.error !== state.error) applyState(next);
    } catch {
      /* 复核失败保持当前状态，等待下次触发 */
    } finally {
      validating = false;
    }
  }

  function openPurchasePage(): void {
    const url = PURCHASE_URL.trim();
    if (url === '') return;
    void openExternal(url).catch((error: unknown) => {
      hooks.toast(
        t('无法打开购买页面：{error}', { error: hooks.errorMessage(error) }),
        'error',
        3600,
      );
    });
  }

  async function handleLicenseActivate(): Promise<void> {
    if (licenseBusy) return;
    licenseBusy = true;
    elements.licenseActivate.disabled = true;
    elements.licenseActivate.textContent = t('激活中…');
    clearLicenseMessage();
    resetDeactivateConfirm();
    try {
      const result = await controller.activate({
        email: elements.licenseEmail.value,
        key: elements.licenseKey.value,
        deviceId: state.deviceId,
        deviceName: getDeviceName(),
      });
      if (result.ok) {
        elements.licenseKey.value = '';
        applyState(result.state);
        setLicenseMessage(t('激活成功'), 'success');
        hooks.toast(t('已激活，感谢支持'), 'success');
      } else {
        setLicenseMessage(licenseErrorMessage(result.code, result.message), 'error');
      }
    } finally {
      licenseBusy = false;
      syncUI();
    }
  }

  async function handleLicenseDeactivate(): Promise<void> {
    if (licenseBusy || deactivateBusy) return;
    deactivateBusy = true;
    elements.licenseDeactivate.disabled = true;
    elements.licenseDeactivate.textContent = t('解绑中…');
    clearLicenseMessage();
    try {
      const result = await controller.deactivate();
      if (result.ok) {
        applyState(result.state);
        hooks.toast(t('解绑成功'), 'success');
      } else {
        setLicenseMessage(licenseErrorMessage(result.code, result.message), 'error');
      }
    } finally {
      deactivateBusy = false;
      syncUI();
    }
  }

  elements.licenseDeactivate.addEventListener('click', () => {
    if (licenseBusy || deactivateBusy) return;
    if (!deactivateArmed) {
      deactivateArmed = true;
      elements.licenseDeactivate.textContent = t('再次点击确认解绑');
      deactivateTimer = window.setTimeout(() => {
        deactivateTimer = 0;
        deactivateArmed = false;
        syncUI();
      }, 3000);
      return;
    }
    resetDeactivateConfirm();
    void handleLicenseDeactivate();
  });

  elements.licenseActivate.addEventListener('click', () => void handleLicenseActivate());
  elements.trialDialog.addEventListener('cancel', (event) => event.preventDefault());
  elements.trialAccept.addEventListener('click', () => {
    void (async () => {
      elements.trialAccept.disabled = true;
      try {
        const next = await controller.startTrial();
        applyState(next);
        if (next.status === 'trial') {
          hooks.toast(t('已开始 {days} 天免费试用', { days: next.daysLeft }), 'success');
        }
      } finally {
        elements.trialAccept.disabled = false;
      }
    })();
  });
  elements.trialActivate.addEventListener('click', () => hooks.openSettings('license'));
  elements.trialQuit.addEventListener('click', () => hooks.requestClose());
  elements.licenseBannerActivate.addEventListener('click', () => hooks.openSettings('license'));
  elements.licenseBannerBuy.addEventListener('click', openPurchasePage);
  elements.licenseBuyLink.addEventListener('click', openPurchasePage);
  elements.licenseKey.addEventListener('input', () => {
    const upper = elements.licenseKey.value.toUpperCase();
    if (upper !== elements.licenseKey.value) elements.licenseKey.value = upper;
  });
  for (const input of [elements.licenseEmail, elements.licenseKey]) {
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      void handleLicenseActivate();
    });
  }

  return {
    getState: () => state,
    applyState,
    syncUI,
    revalidate,
    dismissMessage,
  };
}
