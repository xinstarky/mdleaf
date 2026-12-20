import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { LicenseState } from './license.js';

export interface LicenseGateDeps {
  getPanelState(): LicenseState | null;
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
    if (status === 'pending') {
      toast(t('请先同意试用或激活授权码'), 'warning', 2600);
      return;
    }
    if (status === 'revoked') {
      toast(t('授权已失效，请重新激活后继续使用'), 'warning', 2600);
      return;
    }
    toast(t('试用已结束，请激活后继续使用'), 'warning', 2600);
  }

  function requireLicense(): boolean {
    if (!isLicenseLocked()) return true;
    showLicenseRequired();
    return false;
  }

  return { currentLicenseState, isLicenseLocked, showLicenseRequired, requireLicense };
}
