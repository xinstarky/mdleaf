import type { SettingsPrompt } from '../settings/settings-prompt.js';
import { t } from '../shared/i18n.js';
import type { LicenseState } from './license.js';

export interface LicenseGateDeps {
  getPanelState(): LicenseState | null;
  promptSettings: SettingsPrompt;
}

export interface LicenseGate {
  currentLicenseState(): LicenseState;
  isLicenseLocked(): boolean;
  showLicenseRequired(): void;
  requireLicense(): boolean;
}

export function createLicenseGate(initialState: LicenseState, deps: LicenseGateDeps): LicenseGate {
  function currentLicenseState(): LicenseState {
    return deps.getPanelState() ?? initialState;
  }

  function isLicenseLocked(): boolean {
    const status = currentLicenseState().status;
    return status === 'expired' || status === 'pending' || status === 'revoked';
  }

  function showLicenseRequired(): void {
    const status = currentLicenseState().status;
    let message: string;
    if (status === 'pending') {
      message = t('请先同意试用或激活授权码');
    } else if (status === 'revoked') {
      message = t('授权已失效，请重新激活后继续使用');
    } else {
      message = t('试用已结束，请激活后继续使用');
    }
    deps.promptSettings({ title: t('需要激活许可'), message, tab: 'license' });
  }

  function requireLicense(): boolean {
    if (!isLicenseLocked()) return true;
    showLicenseRequired();
    return false;
  }

  return { currentLicenseState, isLicenseLocked, showLicenseRequired, requireLicense };
}
