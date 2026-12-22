interface NoticeAction {
  label: string;
  run: () => void;
}

type NoticeTone = 'danger' | 'info';

export interface NoticeElements {
  container: HTMLElement;
  text: HTMLElement;
  action: HTMLButtonElement;
}

export interface NoticeController {
  show(message: string, action?: NoticeAction, tone?: NoticeTone): void;
  getActionHandler(): (() => void) | null;
  setActionHandler(handler: (() => void) | null): void;
}

/** 顶部提示条：显示消息、可选操作按钮及其点击处理函数。 */
export function createNotice(elements: NoticeElements): NoticeController {
  let actionHandler: (() => void) | null = null;

  function setActionHandler(handler: (() => void) | null): void {
    actionHandler = handler;
  }

  function show(message: string, action?: NoticeAction, tone: NoticeTone = 'danger'): void {
    elements.text.textContent = message;
    elements.container.dataset.tone = tone;
    actionHandler = action?.run ?? null;
    if (action === undefined) {
      elements.action.hidden = true;
      elements.action.textContent = '';
    } else {
      elements.action.textContent = action.label;
      elements.action.hidden = false;
    }
    elements.container.hidden = false;
  }

  return {
    show,
    getActionHandler: () => actionHandler,
    setActionHandler,
  };
}
