/**
 * Chrome DevTools-style HTML element picker for Boss `page` artifacts.
 * Activated via `__boss_inspect` from the Boss Web shell; reports picked element selector,
 * visible text snippet, and bounding box back via `__boss_inspected`.
 */

export interface BossInspectedElement {
  selector: string;
  tag: string;
  text: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const OVERLAY_ATTR = 'data-boss-inspector-ui';

function isInspectorNode(node: EventTarget | null): boolean {
  return node instanceof Element && Boolean(node.closest(`[${OVERLAY_ATTR}]`));
}

function squash(raw: string | null | undefined, max = 120): string {
  const flat = (raw ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function buildSelector(el: Element): string {
  const steps: string[] = [];
  for (let cur: Element | null = el; cur && cur !== document.documentElement && steps.length < 8; cur = cur.parentElement) {
    if (cur.id && /^[A-Za-z][\w-]*$/.test(cur.id)) {
      steps.unshift(`#${cur.id}`);
      break;
    }
    const tag = cur.tagName.toLowerCase();
    if (tag === 'body') {
      steps.unshift('body');
      break;
    }
    let nth = 1;
    let sameTagCount = 1;
    for (let sib = cur.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.tagName === cur.tagName) {
        nth += 1;
        sameTagCount += 1;
      }
    }
    for (let sib = cur.nextElementSibling; sib; sib = sib.nextElementSibling) {
      if (sib.tagName === cur.tagName) sameTagCount += 1;
    }
    steps.unshift(sameTagCount > 1 ? `${tag}:nth-of-type(${nth})` : tag);
  }
  return steps.join(' > ') || 'body';
}

function shortTagBadge(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) return `${tag}#${el.id}`;
  const cls = [...el.classList].filter((c) => !c.startsWith('is-boss-')).slice(0, 2);
  return cls.length > 0 ? `${tag}.${cls.join('.')}` : tag;
}

export function createBossElementInspector(send: (msg: Record<string, unknown>) => void): {
  setActive: (next: boolean) => void;
} {
  let active = false;
  let hovered: Element | null = null;
  let boxEl: HTMLDivElement | null = null;
  let tipEl: HTMLDivElement | null = null;
  let prevCursor = '';

  function ensureOverlay(): void {
    if (!boxEl) {
      boxEl = document.createElement('div');
      boxEl.setAttribute(OVERLAY_ATTR, 'box');
      boxEl.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483646;display:none;' +
        'background:rgba(59,130,246,0.16);border:1.5px solid #3b82f6;border-radius:3px;' +
        'box-sizing:border-box;transition:all 40ms linear;';
      document.documentElement.appendChild(boxEl);
    }
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.setAttribute(OVERLAY_ATTR, 'tip');
      tipEl.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483647;display:none;' +
        'padding:3px 7px;border-radius:5px;background:#18181b;color:#f4f4f5;' +
        'border:1px solid rgba(255,255,255,0.14);box-shadow:0 4px 12px rgba(0,0,0,0.35);' +
        'font:500 11px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;max-width:80vw;overflow:hidden;text-overflow:ellipsis;';
      document.documentElement.appendChild(tipEl);
    }
  }

  function hideOverlay(): void {
    if (boxEl) boxEl.style.display = 'none';
    if (tipEl) tipEl.style.display = 'none';
  }

  function highlight(el: Element | null): void {
    hovered = el;
    if (!el || !boxEl || !tipEl) {
      hideOverlay();
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      hideOverlay();
      return;
    }
    boxEl.style.display = 'block';
    boxEl.style.left = `${rect.left}px`;
    boxEl.style.top = `${rect.top}px`;
    boxEl.style.width = `${rect.width}px`;
    boxEl.style.height = `${rect.height}px`;

    tipEl.textContent = `${shortTagBadge(el)}  ${Math.round(rect.width)}×${Math.round(rect.height)}`;
    tipEl.style.display = 'block';
    const tipHeight = 24;
    const top = rect.top >= tipHeight + 6 ? rect.top - tipHeight - 4 : Math.min(window.innerHeight - tipHeight - 4, rect.bottom + 6);
    const left = Math.max(6, Math.min(rect.left, window.innerWidth - 220));
    tipEl.style.top = `${top}px`;
    tipEl.style.left = `${left}px`;
  }

  function pickAtPoint(x: number, y: number): Element | null {
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      if (isInspectorNode(el)) continue;
      if (el === document.documentElement) continue;
      return el;
    }
    return null;
  }

  const onMove = (ev: MouseEvent): void => {
    if (!active) return;
    highlight(pickAtPoint(ev.clientX, ev.clientY));
  };

  const onClick = (ev: MouseEvent): void => {
    if (!active) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    const target = pickAtPoint(ev.clientX, ev.clientY) ?? hovered;
    setActive(false);
    if (!target) {
      send({ __boss_inspect_cancelled: true });
      return;
    }
    const rect = target.getBoundingClientRect();
    const selector = buildSelector(target);
    const tag = target.tagName.toLowerCase();
    const text = squash(
      target.getAttribute('aria-label') ||
        target.getAttribute('alt') ||
        (target instanceof HTMLElement ? target.innerText : target.textContent),
      120,
    );
    const label = text ? `[Element: ${selector}] ${text}` : `[Element: ${selector}]`;
    const payload: BossInspectedElement = {
      selector,
      tag,
      text,
      label,
      x: Math.round(rect.left + window.scrollX),
      y: Math.round(rect.top + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    send({ __boss_inspected: payload });
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (!active) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      setActive(false);
      send({ __boss_inspect_cancelled: true });
    }
  };

  const onScroll = (): void => {
    if (active && hovered) highlight(hovered);
  };

  function setActive(next: boolean): void {
    if (next === active) return;
    active = next;
    if (active) {
      ensureOverlay();
      prevCursor = document.documentElement.style.cursor;
      document.documentElement.style.cursor = 'crosshair';
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('scroll', onScroll, true);
    } else {
      hovered = null;
      hideOverlay();
      document.documentElement.style.cursor = prevCursor;
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
    }
  }

  return { setActive };
}
