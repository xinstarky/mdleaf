// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import { createSettingsNav, type SettingsNavController } from '../../src/settings/settings-nav.js';

afterEach(() => {
  document.body.replaceChildren();
});

function miniDom(onActivate?: (id: string) => void): {
  controller: SettingsNavController;
  tabs: HTMLButtonElement[];
  panels: HTMLElement[];
  scroll: HTMLDivElement;
} {
  document.body.innerHTML = `
    <div class="sheet-body">
      <div role="tablist" class="settings-nav">
        <button type="button" class="settings-tab active" role="tab" id="settings-tab-one" aria-selected="false" aria-controls="settings-panel-one" tabindex="0" data-settings-tab="one">One</button>
        <button type="button" class="settings-tab" role="tab" id="settings-tab-two" aria-selected="true" aria-controls="settings-panel-two" tabindex="-1" data-settings-tab="two">Two</button>
        <button type="button" class="settings-tab" role="tab" id="settings-tab-three" aria-selected="false" aria-controls="settings-panel-three" tabindex="-1" data-settings-tab="three">Three</button>
      </div>
      <section role="tabpanel" id="settings-panel-one" aria-labelledby="settings-tab-one" data-settings-panel="one">Panel one</section>
      <section role="tabpanel" id="settings-panel-two" aria-labelledby="settings-tab-two" data-settings-panel="two">Panel two</section>
      <section role="tabpanel" id="settings-panel-three" aria-labelledby="settings-tab-three" data-settings-panel="three" hidden>Panel three</section>
    </div>
  `;
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-settings-tab]')];
  const panels = [...document.querySelectorAll<HTMLElement>('[data-settings-panel]')];
  const scroll = document.querySelector<HTMLDivElement>('.sheet-body')!;
  const controller = createSettingsNav({ tabs, panels, ...(onActivate ? { onActivate } : {}) });
  return { controller, tabs, panels, scroll };
}

describe('createSettingsNav', () => {
  it('按 aria-selected="true" 同步初始状态', () => {
    const { controller, tabs, panels } = miniDom();

    expect(controller.activeId).toBe('two');
    expect(tabs[0]?.classList.contains('active')).toBe(false);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs[0]?.tabIndex).toBe(-1);
    expect(tabs[1]?.classList.contains('active')).toBe(true);
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]?.tabIndex).toBe(0);
    expect(tabs[2]?.classList.contains('active')).toBe(false);
    expect(tabs[2]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs[2]?.tabIndex).toBe(-1);
    expect(panels[0]?.hidden).toBe(true);
    expect(panels[1]?.hidden).toBe(false);
    expect(panels[2]?.hidden).toBe(true);
  });

  it('没有选中项时默认激活第一个 tab', () => {
    document.body.innerHTML = `
      <div role="tablist">
        <button type="button" role="tab" data-settings-tab="a" aria-selected="false">A</button>
        <button type="button" role="tab" data-settings-tab="b" aria-selected="false">B</button>
      </div>
      <section role="tabpanel" data-settings-panel="a">A</section>
      <section role="tabpanel" data-settings-panel="b" hidden>B</section>
    `;
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-settings-tab]')];
    const panels = [...document.querySelectorAll<HTMLElement>('[data-settings-panel]')];
    const controller = createSettingsNav({ tabs, panels });

    expect(controller.activeId).toBe('a');
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(panels[0]?.hidden).toBe(false);
    expect(panels[1]?.hidden).toBe(true);
  });

  it('点击 tab 切换面板并重置滚动位置', () => {
    const { controller, tabs, panels, scroll } = miniDom();
    scroll.scrollTop = 120;
    tabs[2]?.click();

    expect(controller.activeId).toBe('three');
    expect(tabs[2]?.classList.contains('active')).toBe(true);
    expect(tabs[2]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[2]?.tabIndex).toBe(0);
    expect(tabs[1]?.classList.contains('active')).toBe(false);
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs[1]?.tabIndex).toBe(-1);
    expect(panels[2]?.hidden).toBe(false);
    expect(panels[0]?.hidden).toBe(true);
    expect(panels[1]?.hidden).toBe(true);
    expect(scroll.scrollTop).toBe(0);

    scroll.scrollTop = 80;
    controller.activate('one');
    expect(controller.activeId).toBe('one');
    expect(panels[0]?.hidden).toBe(false);
    expect(scroll.scrollTop).toBe(0);
  });

  it('忽略不存在的 id', () => {
    const { controller, tabs, panels } = miniDom();
    controller.activate('missing');
    expect(controller.activeId).toBe('two');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(panels[1]?.hidden).toBe(false);
    expect(panels[0]?.hidden).toBe(true);
  });

  it('支持方向键循环、Home/End 以及 focus 选项', () => {
    const { controller, tabs } = miniDom();
    const press = (tab: HTMLButtonElement, key: string): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      tab.dispatchEvent(event);
      return event;
    };

    tabs[1]?.focus();
    const down = press(tabs[1]!, 'ArrowDown');
    expect(down.defaultPrevented).toBe(true);
    expect(controller.activeId).toBe('three');
    expect(document.activeElement).toBe(tabs[2]);

    press(tabs[2]!, 'ArrowDown');
    expect(controller.activeId).toBe('one');
    expect(document.activeElement).toBe(tabs[0]);

    press(tabs[0]!, 'ArrowUp');
    expect(controller.activeId).toBe('three');
    expect(document.activeElement).toBe(tabs[2]);

    press(tabs[2]!, 'ArrowRight');
    expect(controller.activeId).toBe('one');
    press(tabs[0]!, 'ArrowLeft');
    expect(controller.activeId).toBe('three');

    press(tabs[2]!, 'Home');
    expect(controller.activeId).toBe('one');
    expect(document.activeElement).toBe(tabs[0]);

    press(tabs[0]!, 'End');
    expect(controller.activeId).toBe('three');
    expect(document.activeElement).toBe(tabs[2]);

    tabs[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(controller.activeId).toBe('three');

    controller.activate('two', { focus: true });
    expect(document.activeElement).toBe(tabs[1]);
  });

  it('未传 scrollContainer 时重置最近的 .sheet-body', () => {
    const { controller, scroll } = miniDom();
    expect(controller.activeId).toBe('two');
    scroll.scrollTop = 240;
    controller.activate('three');
    expect(scroll.scrollTop).toBe(0);
  });

  it('onActivate 只在用户切换或外部 activate 成功时触发，初始化不触发', () => {
    const calls: string[] = [];
    const { controller, tabs } = miniDom((id) => calls.push(id));
    expect(calls).toEqual([]);

    controller.activate('one');
    expect(calls).toEqual(['one']);

    controller.activate('missing');
    expect(calls).toEqual(['one']);

    tabs[2]?.click();
    expect(calls).toEqual(['one', 'three']);

    // 点击已激活 tab 也会触发
    tabs[1]?.click();
    expect(calls).toEqual(['one', 'three', 'two']);
    tabs[1]?.click();
    expect(calls).toEqual(['one', 'three', 'two', 'two']);

    tabs[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(controller.activeId).toBe('three');
    expect(calls).toEqual(['one', 'three', 'two', 'two', 'three']);
  });
});

describe('设置弹窗结构', () => {
  function loadPage(): void {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
  }

  it('tab 与 panel 一一对应且默认激活通用分类', () => {
    loadPage();
    const dialog = document.getElementById('settings-dialog');
    expect(dialog).not.toBeNull();
    const tablist = dialog?.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    expect(tablist?.getAttribute('aria-label')).toBe('设置分类');
    expect(tablist?.getAttribute('aria-orientation')).toBe('vertical');

    const tabs = [...(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
    const panels = [...(dialog?.querySelectorAll<HTMLElement>('[role="tabpanel"]') ?? [])];
    expect(tabs.map((tab) => tab.dataset.settingsTab)).toEqual([
      'general',
      'appearance',
      'editing',
      'markdown',
      'translation',
      'license',
      'update',
    ]);
    expect(tabs).toHaveLength(7);
    expect(panels).toHaveLength(7);
    for (const tab of tabs) {
      expect(tab.getAttribute('type')).toBe('button');
      expect(tab.querySelector('[data-icon]')).not.toBeNull();
      expect(tab.querySelector('.settings-tab-label')?.textContent).not.toBe('');
      const controls = tab.getAttribute('aria-controls');
      const panel = controls === null ? null : document.getElementById(controls);
      expect(panel).not.toBeNull();
      expect(panel?.getAttribute('role')).toBe('tabpanel');
      expect(panel?.dataset.settingsPanel).toBe(tab.dataset.settingsTab);
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(tab.id).toBe(`settings-tab-${tab.dataset.settingsTab}`);
      expect(panel?.id).toBe(`settings-panel-${tab.dataset.settingsTab}`);
    }
    for (const panel of panels) {
      const labelledBy = panel.getAttribute('aria-labelledby');
      const tab = labelledBy === null ? null : document.getElementById(labelledBy);
      expect(tab).not.toBeNull();
      expect(tab?.getAttribute('aria-controls')).toBe(panel.id);
    }

    const visiblePanels = panels.filter((panel) => !panel.hasAttribute('hidden'));
    expect(visiblePanels).toHaveLength(1);
    expect(visiblePanels[0]?.dataset.settingsPanel).toBe('general');
    const activeTabs = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true');
    expect(activeTabs).toHaveLength(1);
    expect(activeTabs[0]?.dataset.settingsTab).toBe('general');
    expect(activeTabs[0]?.classList.contains('active')).toBe(true);
    expect(activeTabs[0]?.getAttribute('tabindex')).toBe('0');
    for (const tab of tabs) {
      if (tab === activeTabs[0]) continue;
      expect(tab.getAttribute('aria-selected')).toBe('false');
      expect(tab.getAttribute('tabindex')).toBe('-1');
    }
  });

  it('所有设置控件都位于某个设置面板内', () => {
    loadPage();
    const dialog = document.getElementById('settings-dialog');
    const controls = [
      ...(dialog?.querySelectorAll(
        'input[data-setting], textarea[data-setting], input[data-translate-setting], textarea[data-translate-setting], [data-theme-choice]',
      ) ?? []),
    ];
    expect(controls.length).toBeGreaterThan(30);
    for (const control of controls) {
      expect(control.closest('[data-settings-panel]')).not.toBeNull();
    }
    for (const id of ['language-switch', 'custom-css-input', 'translate-base-url']) {
      const element = document.getElementById(id);
      expect(element, id).not.toBeNull();
      expect(element?.closest('[data-settings-panel]'), id).not.toBeNull();
    }
    const groups: Record<string, string[]> = {
      general: ['#language-switch'],
      appearance: ['#custom-css-input', '[data-theme-choice="system"]'],
      editing: ['#writing-goal', '[data-setting="spellcheck"]', '[data-setting="autosave"]'],
      markdown: ['[data-setting="allowHtml"]', '[data-setting="gfm"]'],
      translation: ['#translate-base-url', '#translate-model'],
      license: [
        '#license-status-text',
        '#license-status-note',
        '#license-email',
        '#license-key',
        '#license-activate',
        '#license-deactivate',
        '#license-message',
        '#license-buy-link',
        '#license-buy-hint',
      ],
      update: [
        '#update-current-version',
        '#update-status-note',
        '#update-check',
        '#update-download',
        '#update-notes',
        '[data-setting="checkUpdates"]',
      ],
    };
    for (const [key, selectors] of Object.entries(groups)) {
      const panel = dialog?.querySelector(`[data-settings-panel="${key}"]`);
      for (const selector of selectors) {
        expect(panel?.querySelector(selector), `${key}:${selector}`).not.toBeNull();
      }
    }
  });

  it('许可与更新分类位于最后，tab 与 panel 对应且控件位于许可面板内', () => {
    loadPage();
    const dialog = document.getElementById('settings-dialog');
    const tabs = [...(dialog?.querySelectorAll<HTMLButtonElement>('[data-settings-tab]') ?? [])];
    expect(tabs.at(-2)?.dataset.settingsTab).toBe('license');
    const licenseTab = tabs.at(-2);
    expect(licenseTab?.id).toBe('settings-tab-license');
    expect(licenseTab?.getAttribute('aria-controls')).toBe('settings-panel-license');
    expect(licenseTab?.getAttribute('aria-selected')).toBe('false');
    expect(licenseTab?.querySelector('[data-icon="key"]')).not.toBeNull();
    expect(licenseTab?.querySelector('.settings-tab-label')?.textContent).toBe('许可');

    const updateTab = tabs.at(-1);
    expect(updateTab?.dataset.settingsTab).toBe('update');
    expect(updateTab?.id).toBe('settings-tab-update');
    expect(updateTab?.getAttribute('aria-controls')).toBe('settings-panel-update');
    expect(updateTab?.querySelector('[data-icon="refresh"]')).not.toBeNull();
    expect(updateTab?.querySelector('.settings-tab-label')?.textContent).toBe('更新');

    const licensePanel = document.getElementById('settings-panel-license');
    expect(licensePanel?.getAttribute('role')).toBe('tabpanel');
    expect(licensePanel?.dataset.settingsPanel).toBe('license');
    expect(licensePanel?.getAttribute('aria-labelledby')).toBe('settings-tab-license');
    expect(licensePanel?.hasAttribute('hidden')).toBe(true);
    expect(licensePanel?.querySelector('h3')?.textContent).toBe('许可与激活');
    expect(licensePanel?.querySelector('#license-email')?.getAttribute('type')).toBe('text');
    expect(licensePanel?.querySelector('#license-email')?.getAttribute('inputmode')).toBe('email');
    expect(licensePanel?.querySelector('#license-email')?.getAttribute('autocomplete')).toBe('off');
    expect(licensePanel?.querySelector('#license-key')?.getAttribute('placeholder')).toBe(
      'MDLF-XXXX-XXXX-XXXX-XXXX',
    );
    expect(licensePanel?.querySelector('#license-key')?.getAttribute('autocomplete')).toBe('off');
    expect(licensePanel?.querySelector('#license-message')?.getAttribute('role')).toBe('status');
  });

  it('外观面板包含排版小标题，编辑面板顺序正确，桌面窗口仍在通用分类', () => {
    loadPage();
    const appearance = document.querySelector('[data-settings-panel="appearance"]');
    const subheads = [...(appearance?.querySelectorAll('h4.setting-subhead') ?? [])].map(
      (node) => node.textContent,
    );
    expect(subheads).toEqual(['编辑器排版', '阅读排版']);
    expect(appearance?.querySelector('[data-theme-choice="system"]')).not.toBeNull();

    const editing = document.querySelector('[data-settings-panel="editing"]');
    const editingSettings = [
      ...(editing?.querySelectorAll<HTMLElement>('[data-setting]') ?? []),
    ].map((node) => node.dataset.setting);
    expect(editingSettings).toEqual([
      'lineNumbers',
      'spellcheck',
      'snippets',
      'lintHints',
      'autosave',
      'writingGoal',
      'docTemplates',
    ]);

    const general = document.querySelector('[data-settings-panel="general"]');
    expect(general?.querySelector('.desktop-only')).not.toBeNull();
    expect(general?.querySelector('#language-switch')).not.toBeNull();

    const markdown = document.querySelector('[data-settings-panel="markdown"]');
    expect(markdown?.querySelector('[data-setting="allowHtml"]')).not.toBeNull();
    expect(markdown?.querySelector('[data-setting="outline"]')).toBeNull();
    expect(markdown?.querySelector('[data-setting="focusMode"]')).toBeNull();
    expect(markdown?.querySelector('h3')?.textContent).toBe('Markdown 与预览');
  });
});
