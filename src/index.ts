export interface ScrollLock {
  readonly isLocked: boolean;
  lock(owner: object, area?: HTMLElement | null): void;
  unlock(owner: object): void;
  dispose(): void;
}

const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Spacebar',
]);
const STYLE_PROPERTIES = new Set([
  'overflow-x',
  'overflow-y',
  'overflow-inline',
  'overflow-block',
  'overscroll-behavior-x',
  'overscroll-behavior-y',
  'overscroll-behavior-inline',
  'overscroll-behavior-block',
]);

function assertOwner(owner: object): void {
  if (owner === null || (typeof owner !== 'object' && typeof owner !== 'function')) {
    throw new TypeError('Expected an object or function owner');
  }
}

export function createScrollLock(document: Document): ScrollLock {
  const realm = document?.defaultView;
  if (
    !realm ||
    !(document instanceof realm.Document) ||
    document.contentType !== 'text/html' ||
    !(document.documentElement instanceof realm.HTMLElement)
  ) {
    throw new TypeError('Expected a browser HTML Document with a document element');
  }

  const view = realm;
  const root = document.documentElement;
  const owners = new Map<object, HTMLElement | null>();
  let cleanup: (() => void) | undefined;
  let disposed = false;

  function allowsScroll(target: EventTarget | null): boolean {
    if (!(target instanceof view.Element)) return false;
    for (const area of owners.values()) {
      if (
        !area ||
        area.ownerDocument !== document ||
        area.getRootNode() !== document ||
        !area.contains(target)
      )
        return false;
    }
    return true;
  }

  function preventWheel(event: WheelEvent): void {
    // Trackpad pinch zoom is represented by Ctrl+wheel.
    if (event.cancelable && !event.ctrlKey && !allowsScroll(event.target)) event.preventDefault();
  }

  function preventTouchMove(event: TouchEvent): void {
    if (event.cancelable && event.touches.length < 2 && !allowsScroll(event.target)) {
      event.preventDefault();
    }
  }

  function usesKey(target: Element, key: string): boolean {
    if (target.closest<HTMLElement>('[contenteditable]')?.isContentEditable) return true;
    const control = target.closest('input, textarea, select, button');
    const space = key === ' ' || key === 'Spacebar';
    if (control instanceof view.HTMLTextAreaElement || control instanceof view.HTMLSelectElement) {
      return true;
    }
    if (control instanceof view.HTMLInputElement) {
      if (control.type === 'radio') return space || key.startsWith('Arrow');
      if (control.type === 'range') return !space;
      if (
        ['button', 'submit', 'reset', 'image', 'checkbox', 'file', 'color'].includes(control.type)
      ) {
        return space;
      }
      return key !== 'PageUp' && key !== 'PageDown';
    }
    return control instanceof view.HTMLButtonElement && space;
  }

  function preventScrollKey(event: KeyboardEvent): void {
    if (
      !event.cancelable ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !SCROLL_KEYS.has(event.key) ||
      allowsScroll(event.target)
    )
      return;
    if (event.target instanceof view.Element && usesKey(event.target, event.key)) return;
    event.preventDefault();
  }

  function activate(): void {
    const style = root.style;
    // Physical and logical declarations compete in their CSSOM order.
    const saved = Array.from(style)
      .filter((name) => STYLE_PROPERTIES.has(name))
      .map(
        (name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)] as const,
      );
    const abort = new view.AbortController();
    const restoreStyle = (): void => {
      for (const name of STYLE_PROPERTIES) style.removeProperty(name);
      for (const [name, value, priority] of saved) style.setProperty(name, value, priority);
    };

    try {
      for (const name of STYLE_PROPERTIES) style.removeProperty(name);
      style.setProperty('overflow', 'hidden', 'important');
      style.setProperty('overscroll-behavior', 'none', 'important');
      const options = { capture: true, passive: false, signal: abort.signal };
      document.addEventListener('wheel', preventWheel, options);
      document.addEventListener('touchmove', preventTouchMove, options);
      document.addEventListener('keydown', preventScrollKey, options);
    } catch (error) {
      abort.abort();
      restoreStyle();
      throw error;
    }
    cleanup = () => {
      abort.abort();
      restoreStyle();
    };
  }

  function release(): void {
    cleanup?.();
    cleanup = undefined;
  }

  return {
    get isLocked() {
      return owners.size > 0;
    },
    lock(owner, area = null) {
      assertOwner(owner);
      if (disposed) throw new Error('ScrollLock has been disposed');
      if (
        area !== null &&
        (!(area instanceof view.HTMLElement) ||
          area.ownerDocument !== document ||
          area.getRootNode() !== document ||
          area === root ||
          area === document.body)
      ) {
        throw new TypeError(
          'Expected a connected HTML area in this Document, excluding html and body',
        );
      }
      if (!owners.size) activate();
      owners.set(owner, area);
    },
    unlock(owner) {
      assertOwner(owner);
      if (!owners.delete(owner) || owners.size) return;
      release();
    },
    dispose() {
      owners.clear();
      disposed = true;
      release();
    },
  };
}

export function lockPageScroll(): () => void {
  const style = document.documentElement.style;
  const previous = ['overflow-x', 'overflow-y'].map(
    (name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)] as const,
  );

  style.setProperty('overflow', 'hidden', 'important');

  return () => {
    for (const [name, value, priority] of previous) {
      style.setProperty(name, value, priority);
    }
  };
}
