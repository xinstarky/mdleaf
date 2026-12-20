type ToastKind = 'info' | 'success' | 'warning' | 'error';

const MAX_TOASTS = 4;

function container(): HTMLElement {
  let host = document.getElementById('toasts');
  if (host === null) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.className = 'toasts';
    host.setAttribute('aria-live', 'polite');
    document.body.append(host);
  }
  return host;
}

/** 轻量通知：右下角堆叠，自动消失，不打断布局。 */
export function toast(message: string, kind: ToastKind = 'info', duration = 2400): void {
  const host = container();
  while (host.childElementCount >= MAX_TOASTS) host.firstElementChild?.remove();

  const item = document.createElement('div');
  item.className = `toast toast-${kind}`;
  item.setAttribute('role', kind === 'error' ? 'alert' : 'status');

  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  dot.setAttribute('aria-hidden', 'true');

  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;

  item.append(dot, text);
  host.append(item);

  requestAnimationFrame(() => item.classList.add('show'));
  const remove = (): void => {
    item.classList.remove('show');
    setTimeout(() => item.remove(), 180);
  };
  setTimeout(remove, Math.max(900, duration));
  item.addEventListener('click', remove);
}
