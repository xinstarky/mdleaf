import { describe, expect, it, vi } from 'vitest';
import type { LicenseState } from '../../src/license/license.js';
import { createLicenseGate } from '../../src/license/license-gate.js';
import { t } from '../../src/shared/i18n.js';

function state(status: LicenseState['status']): LicenseState {
  return { status, daysLeft: 0, firstRunAt: 0, deviceId: 'device' };
}

describe('license-gate', () => {
  it('未锁定状态允许继续使用且不提示', () => {
    const panelState: LicenseState | null = state('licensed');
    const promptSettings = vi.fn();
    const gate = createLicenseGate(state('trial'), {
      getPanelState: () => panelState,
      promptSettings,
    });
    expect(gate.currentLicenseState().status).toBe('licensed');
    expect(gate.isLicenseLocked()).toBe(false);
    expect(gate.requireLicense()).toBe(true);
    expect(promptSettings).not.toHaveBeenCalled();
  });

  it('面板未创建时回退到初始状态，过期时提示打开许可设置', () => {
    const promptSettings = vi.fn();
    const gate = createLicenseGate(state('expired'), {
      getPanelState: () => null,
      promptSettings,
    });
    expect(gate.currentLicenseState().status).toBe('expired');
    expect(gate.isLicenseLocked()).toBe(true);
    expect(gate.requireLicense()).toBe(false);
    expect(promptSettings).toHaveBeenLastCalledWith({
      title: t('需要激活许可'),
      message: t('试用已结束，请激活后继续使用'),
      tab: 'license',
    });
  });

  it('pending 与 revoked 使用各自提示文案', () => {
    let panelState = state('pending');
    const promptSettings = vi.fn();
    const gate = createLicenseGate(state('trial'), {
      getPanelState: () => panelState,
      promptSettings,
    });
    expect(gate.requireLicense()).toBe(false);
    expect(promptSettings).toHaveBeenLastCalledWith({
      title: t('需要激活许可'),
      message: t('请先同意试用或激活授权码'),
      tab: 'license',
    });
    panelState = state('revoked');
    expect(gate.requireLicense()).toBe(false);
    expect(promptSettings).toHaveBeenLastCalledWith({
      title: t('需要激活许可'),
      message: t('授权已失效，请重新激活后继续使用'),
      tab: 'license',
    });
  });
});
