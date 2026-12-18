/** A keyboard-accessible menu button: arrow keys move between items, Escape closes and returns focus.
 *  Items hidden by CSS or disabled are skipped; `onOpen` can update them just before the menu shows. */

export interface MenuOptions {
  onPick: (item: HTMLButtonElement) => void;
  onOpen?: () => void;
}

export function initMenu(trigger: HTMLButtonElement, menu: HTMLElement, { onPick, onOpen }: MenuOptions): void {
  const allItems = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const items = () => allItems.filter((item) => !item.disabled && item.offsetParent !== null);
  const isOpen = () => menu.classList.contains('show');
  const setOpen = (open: boolean, focusFirst = false) => {
    if (open) onOpen?.();
    menu.classList.toggle('show', open);
    trigger.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) items()[0]?.focus();
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    // e.detail is 0 when the button was "clicked" with the keyboard
    setOpen(!isOpen(), e.detail === 0);
  });
  trigger.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown') return;
    e.preventDefault();
    setOpen(true, true);
  });
  menu.addEventListener('keydown', (e) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      setOpen(false);
      trigger.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  });
  window.addEventListener('click', () => {
    if (isOpen()) setOpen(false);
  });
  for (const item of allItems) {
    item.addEventListener('click', () => {
      setOpen(false);
      trigger.focus();
      onPick(item);
    });
  }
}
