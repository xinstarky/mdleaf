import { t } from '../shared/i18n.js';
import type { Settings } from './settings.js';

export interface SettingsPromptRequest {
  title: string;
  message: string;
  /** 设置分类 tab：'translation' | 'license' */
  tab: string;
  /** 打开设置后需要聚焦的设置键 */
  focus?: keyof Settings;
}

export type SettingsPrompt = (request: SettingsPromptRequest) => void;

export interface SettingsPromptDeps {
  ask(message: string, okText: string, title: string): Promise<boolean>;
  isDialogOpen(): boolean;
  openSettings(tab: string, focus?: keyof Settings): void;
  defer(run: () => void): void;
}

export function createSettingsPrompt(deps: SettingsPromptDeps): SettingsPrompt {
  return (request: SettingsPromptRequest): void => {
    if (deps.isDialogOpen()) return;
    void deps.ask(request.message, t('打开设置'), request.title).then((ok) => {
      if (!ok) return;
      deps.defer(() => deps.openSettings(request.tab, request.focus));
    });
  };
}
