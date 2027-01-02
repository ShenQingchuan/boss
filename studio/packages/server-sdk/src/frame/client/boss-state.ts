/**
 * Declarative HTML state persistence for Boss `page` artifacts (`data-boss-state` + `window.bossState`).
 * Persists user interactions directly into `<artifact>/db/state/default.json` via `window.openArtifacts.use('db')`,
 * so Agents can read the user's selections immediately with `ArtifactData { collection: "state", docId: "default" }`.
 */

type JsonPrimitive = null | boolean | number | string;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
type StateRecord = Record<string, JsonValue>;
type StateSource = 'restore' | 'user' | 'remote';
type StateListener = (state: StateRecord, meta: { key?: string; value?: JsonValue; source: StateSource }) => void;

interface DbDocLike {
  get(): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }>;
  set(data: Record<string, unknown>): Promise<void>;
  onSnapshot(next: (snap: { exists: boolean; data(): Record<string, unknown> | undefined }) => void): () => void;
}

interface DbLike {
  doc(path: string): DbDocLike;
}

interface OpenArtifactsLike {
  use(name: string): Promise<unknown>;
}

export interface BossStateApi {
  readonly docPath: string;
  readonly ready: Promise<StateRecord>;
  get(): StateRecord;
  get<T extends JsonValue = JsonValue>(key: string): T | undefined;
  set(key: string, value: JsonValue): Promise<StateRecord>;
  patch(partial: StateRecord): Promise<StateRecord>;
  remove(key: string): Promise<StateRecord>;
  reset(): Promise<StateRecord>;
  syncDom(): void;
  onChange(listener: StateListener): () => void;
}

const DEFAULT_DOC_PATH = 'state/default';
const DEBOUNCE_MS = 150;

function resolveDocPath(): string {
  try {
    const meta = document.querySelector('meta[name="boss:state-doc" i]');
    const raw = meta?.getAttribute('content')?.trim() || '';
    const segs = raw.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (segs.length >= 2 && segs.length % 2 === 0 && segs.every((s) => /^[A-Za-z0-9._-]+$/.test(s))) {
      return segs.join('/');
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_DOC_PATH;
}

function sanitizeJsonRecord(raw: unknown): StateRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  try {
    return JSON.parse(JSON.stringify(raw)) as StateRecord;
  } catch {
    return {};
  }
}

function equalJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
}

function parseAttrValue(raw: string): JsonValue {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

export function installBossState(): void {
  const win = window as Window & {
    openArtifacts?: OpenArtifactsLike;
    bossState?: BossStateApi;
  };
  if (win.bossState) return;

  const docPath = resolveDocPath();
  const fallbackKey = `boss:state:${location.pathname}:${docPath}`;
  let current: StateRecord = {};
  let docRef: DbDocLike | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let writeChain: Promise<void> = Promise.resolve();
  let lastSavedJson = '';
  const listeners = new Set<StateListener>();

  const readFallback = (): StateRecord => {
    try {
      const raw = localStorage.getItem(fallbackKey);
      return raw ? sanitizeJsonRecord(JSON.parse(raw)) : {};
    } catch {
      return {};
    }
  };

  const writeFallback = (next: StateRecord): void => {
    try {
      localStorage.setItem(fallbackKey, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const notify = (source: StateSource, key?: string, value?: JsonValue): void => {
    const snapshot = sanitizeJsonRecord(current);
    for (const fn of listeners) {
      try {
        fn(snapshot, { key, value, source });
      } catch {
        /* isolate listener error */
      }
    }
    try {
      window.dispatchEvent(
        new CustomEvent('boss:statechange', {
          detail: { key, value, state: snapshot, source },
        }),
      );
    } catch {
      /* ignore */
    }
  };

  const syncElement = (el: Element): void => {
    const key = el.getAttribute('data-boss-state');
    if (!key) return;
    const hasKey = Object.prototype.hasOwnProperty.call(current, key);
    const val = current[key];

    if (el instanceof HTMLInputElement) {
      if (el.type === 'checkbox') {
        const attrVal = el.getAttribute('data-boss-value');
        if (attrVal != null) {
          const parsed = parseAttrValue(attrVal);
          el.checked = Array.isArray(val) ? val.some((item) => equalJson(item, parsed)) : equalJson(val, parsed);
        } else if (hasKey) {
          el.checked = Boolean(val);
        }
        return;
      }
      if (el.type === 'radio') {
        if (hasKey) el.checked = String(val ?? '') === el.value;
        return;
      }
      if (hasKey && document.activeElement !== el) {
        const nextStr = val == null ? '' : String(val);
        if (el.value !== nextStr) el.value = nextStr;
      }
      return;
    }

    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (hasKey && document.activeElement !== el) {
        const nextStr = val == null ? '' : String(val);
        if (el.value !== nextStr) el.value = nextStr;
      }
      return;
    }

    const attrVal = el.getAttribute('data-boss-value');
    if (attrVal != null) {
      const targetVal = parseAttrValue(attrVal);
      const selected = hasKey && equalJson(val, targetVal);
      el.setAttribute('data-boss-selected', selected ? 'true' : 'false');
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.getAttribute('role') === 'radio') {
        el.setAttribute('aria-pressed', selected ? 'true' : 'false');
      }
      el.classList.toggle('is-boss-selected', selected);
    }
  };

  const syncDom = (): void => {
    try {
      document.querySelectorAll('[data-boss-state]').forEach(syncElement);
      document.querySelectorAll('[data-boss-bind]').forEach((el) => {
        const key = el.getAttribute('data-boss-bind');
        if (!key || !Object.prototype.hasOwnProperty.call(current, key)) return;
        const val = current[key];
        el.textContent = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
      });
    } catch {
      /* ignore */
    }
  };

  const persistNow = (): Promise<void> => {
    const payload: StateRecord = { ...current, _updatedAt: new Date().toISOString() };
    writeFallback(payload);
    const json = JSON.stringify(payload);
    lastSavedJson = json;
    if (!docRef) return Promise.resolve();
    const ref = docRef;
    writeChain = writeChain
      .then(() => ref.set(payload))
      .catch(() => {
        /* fallback already saved */
      });
    return writeChain;
  };

  const schedulePersist = (immediate: boolean): Promise<void> => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (immediate) return persistNow();
    return new Promise((resolve) => {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void persistNow().finally(resolve);
      }, DEBOUNCE_MS);
    });
  };

  const applyPatch = (partial: StateRecord, source: StateSource, immediate = true): Promise<StateRecord> => {
    const next: StateRecord = { ...current };
    let changedKey: string | undefined;
    let changedVal: JsonValue | undefined;
    for (const [k, v] of Object.entries(partial)) {
      if (k === '_updatedAt') continue;
      next[k] = v;
      changedKey = k;
      changedVal = v;
    }
    current = next;
    syncDom();
    notify(source, changedKey, changedVal);
    return schedulePersist(immediate).then(() => sanitizeJsonRecord(current));
  };

  // Delegated click handler for declarative `[data-boss-state][data-boss-value]` buttons/cards/tabs
  document.addEventListener(
    'click',
    (ev) => {
      const target = ev.target instanceof Element ? ev.target.closest('[data-boss-state][data-boss-value]') : null;
      if (!target) return;
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = target.getAttribute('data-boss-state');
      const rawVal = target.getAttribute('data-boss-value');
      if (!key || rawVal == null) return;
      void applyPatch({ [key]: parseAttrValue(rawVal) }, 'user', true);
    },
    true,
  );

  // Delegated input/change handlers for native form elements with `[data-boss-state]`
  const handleFormEvent = (ev: Event, immediate: boolean): void => {
    const el = ev.target;
    if (!(el instanceof Element)) return;
    const key = el.getAttribute('data-boss-state');
    if (!key) return;
    if (el instanceof HTMLInputElement) {
      if (el.type === 'checkbox') {
        const attrVal = el.getAttribute('data-boss-value');
        if (attrVal != null) {
          const parsed = parseAttrValue(attrVal);
          const list = Array.isArray(current[key]) ? [...(current[key] as JsonValue[])] : [];
          const idx = list.findIndex((item) => equalJson(item, parsed));
          if (el.checked && idx === -1) list.push(parsed);
          if (!el.checked && idx !== -1) list.splice(idx, 1);
          void applyPatch({ [key]: list }, 'user', true);
        } else {
          void applyPatch({ [key]: el.checked }, 'user', true);
        }
        return;
      }
      if (el.type === 'radio') {
        if (el.checked) void applyPatch({ [key]: parseAttrValue(el.value) }, 'user', true);
        return;
      }
      void applyPatch({ [key]: el.type === 'number' || el.type === 'range' ? Number(el.value) : el.value }, 'user', immediate);
      return;
    }
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      void applyPatch({ [key]: el.value }, 'user', immediate);
    }
  };

  document.addEventListener('input', (ev) => handleFormEvent(ev, false), true);
  document.addEventListener('change', (ev) => handleFormEvent(ev, true), true);

  // Keep dynamically rendered `[data-boss-state]` elements in sync
  const startObserver = (): void => {
    if (typeof MutationObserver !== 'function' || !document.body) return;
    const mo = new MutationObserver((records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.hasAttribute('data-boss-state')) syncElement(node);
          node.querySelectorAll?.('[data-boss-state]').forEach(syncElement);
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  };

  const ready: Promise<StateRecord> = (async () => {
    if (document.readyState === 'loading') {
      await new Promise<void>((r) => document.addEventListener('DOMContentLoaded', () => r(), { once: true }));
    }
    startObserver();

    let hydrated: StateRecord = {};
    try {
      const db = (await win.openArtifacts?.use('db')) as DbLike | null;
      if (db && typeof db.doc === 'function') {
        docRef = db.doc(docPath);
        const snap = await docRef.get();
        if (snap.exists) {
          hydrated = sanitizeJsonRecord(snap.data());
        }
        docRef.onSnapshot((liveSnap) => {
          if (!liveSnap.exists) return;
          const incoming = sanitizeJsonRecord(liveSnap.data());
          const incomingJson = JSON.stringify(incoming);
          if (incomingJson === lastSavedJson) return;
          const { _updatedAt: _drop, ...clean } = incoming;
          if (equalJson(clean, current)) return;
          current = clean;
          syncDom();
          notify('remote');
        });
      } else {
        hydrated = readFallback();
      }
    } catch {
      hydrated = readFallback();
    }

    const { _updatedAt: _drop, ...clean } = hydrated;
    // Merge: keep any user clicks that happened before db finished hydrating
    current = { ...clean, ...current };
    syncDom();
    notify('restore');
    return sanitizeJsonRecord(current);
  })();

  const api: BossStateApi = Object.freeze({
    docPath,
    ready,
    get(key?: string) {
      if (typeof key === 'string') return current[key];
      return sanitizeJsonRecord(current);
    },
    set(key: string, value: JsonValue) {
      return applyPatch({ [key]: value }, 'user', true);
    },
    patch(partial: StateRecord) {
      return applyPatch(partial, 'user', true);
    },
    remove(key: string) {
      const next = { ...current };
      delete next[key];
      current = next;
      syncDom();
      notify('user', key, undefined);
      return schedulePersist(true).then(() => sanitizeJsonRecord(current));
    },
    reset() {
      current = {};
      syncDom();
      notify('user');
      return schedulePersist(true).then(() => ({}));
    },
    syncDom,
    onChange(listener: StateListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  }) as BossStateApi;

  Object.defineProperty(win, 'bossState', {
    value: api,
    configurable: false,
    enumerable: true,
    writable: false,
  });
}
