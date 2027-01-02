/**
 * Open-Artifacts postMessage protocol bridge for ArtifactHost.
 * Supports BOTH:
 *  - Host <-> Shell protocol: shell_hello / host_hello / shell_ready / place / saved / close
 *  - Shell <-> Editor Chrome protocol: chrome_hello / chrome_report / chrome_cmd / chrome_exports / chrome_export
 */

export type SavedState = 'saved' | 'saving' | 'unsaved' | 'reconnecting' | 'readonly' | 'waiting';

export interface ExportFormatItem {
  format: string;
  label?: string;
  description?: string;
  disabled?: boolean;
  variants?: Array<{ id: string; label?: string; description?: string; disabled?: boolean }>;
}

export interface CommentsReport {
  available?: boolean;
  on?: boolean;
  open?: boolean;
  count?: number;
}

export interface InspectedElement {
  selector: string;
  tag: string;
  text: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StudioBridgeCallbacks {
  onReady?: () => void;
  onPlace?: (hash: string) => void;
  onSaved?: (state: SavedState, leaveLosesWork: boolean) => void;
  onTitle?: (title: string) => void;
  onFormats?: (formats: ExportFormatItem[]) => void;
  onCommentsReport?: (comments: CommentsReport) => void;
  onCommentMode?: (on: boolean, anchor?: string) => void;
  onCommentSummon?: (text?: string) => void;
  onElementPicked?: (element: InspectedElement) => void;
  onInspectCancelled?: () => void;
  onClose?: () => void;
  onExportState?: (request: string, state: string, reason?: string) => void;
}

const CHROME_DRAWS = ['saved', 'actions', 'formats', 'shareNotice', 'peers'] as const;

function makeRequestId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function readEnvelope(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  const tag =
    typeof obj.openArtifacts === 'string'
      ? obj.openArtifacts
      : typeof obj.openArtifact === 'string'
        ? obj.openArtifact
        : null;
  if (!tag) return null;
  return { ...obj, openArtifacts: tag };
}

function withLegacy(msg: Record<string, unknown>): Record<string, unknown> {
  return { ...msg, openArtifact: msg.openArtifacts };
}

export function createStudioBridge(
  getIframe: () => HTMLIFrameElement | null,
  getTargetOrigin: () => string,
  getTheme: () => 'light' | 'dark',
  getLang: () => 'zh' | 'en',
  callbacks: StudioBridgeCallbacks,
) {
  let hostHelloSent = false;

  const post = (message: Record<string, unknown>) => {
    const win = getIframe()?.contentWindow;
    if (!win) return;
    const origin = getTargetOrigin() || '*';
    win.postMessage(withLegacy(message), origin);
  };

  const studioLangTag = () => (getLang() === 'zh' ? 'zh-Hans' : 'en');

  const sendHostHello = () => {
    hostHelloSent = true;
    post({
      openArtifacts: 'host_hello',
      theme: { scheme: getTheme() },
      language: studioLangTag(),
      sidebar: false,
    });
  };

  const sendChromeHello = () => {
    post({
      openArtifacts: 'chrome_hello',
      draws: [...CHROME_DRAWS],
      clipboard: true,
      theme: { scheme: getTheme() },
      language: studioLangTag(),
      sidebar: false,
    });
  };

  const sendGoto = (hash: string) => {
    post({ openArtifacts: 'goto', hash });
  };

  const gotoDoc = (hash: string) => {
    post({ openArtifacts: 'chrome_cmd', cmd: 'goto_doc', hash });
  };

  const toggleHistory = () => {
    post({ openArtifacts: 'chrome_cmd', cmd: 'history' });
  };

  const sendCommentMode = (on: boolean, anchor?: string) => {
    post({
      openArtifacts: 'chrome_cmd',
      cmd: 'comments_mode',
      on,
      ...(anchor ? { anchor } : {}),
    });
  };

  const setElementInspect = (active: boolean) => {
    post({
      openArtifacts: 'boss_inspect',
      active,
    });
  };

  const sendCommentsList = (open?: boolean) => {
    post({
      openArtifacts: 'chrome_cmd',
      cmd: 'comments_list',
      ...(typeof open === 'boolean' ? { open } : {}),
    });
  };

  const requestExport = (format: string, variant?: string): string => {
    const request = makeRequestId();
    post({
      openArtifacts: 'chrome_cmd',
      cmd: 'export_format',
      request,
      format,
      ...(variant ? { variant } : {}),
    });
    return request;
  };

  const notifyFilesChanged = (paths: string[]) => {
    post({ openArtifacts: 'files_changed', paths });
  };

  const syncTheme = () => {
    if (hostHelloSent) sendHostHello();
    sendChromeHello();
  };

  const handleLoad = () => {
    sendChromeHello();
    sendHostHello();
  };

  const handleMessage = (event: MessageEvent) => {
    const iframe = getIframe();
    if (!iframe || event.source !== iframe.contentWindow) return;
    const expected = getTargetOrigin();
    if (expected && expected !== '*' && event.origin !== expected && event.origin !== location.origin) {
      return;
    }
    const msg = readEnvelope(event.data);
    if (!msg) return;

    switch (msg.openArtifacts) {
      case 'shell_hello':
        sendHostHello();
        sendChromeHello();
        break;
      case 'shell_ready':
        callbacks.onReady?.();
        break;
      case 'place':
        if (typeof msg.hash === 'string') callbacks.onPlace?.(msg.hash);
        break;
      case 'saved':
        if (typeof msg.state === 'string') {
          callbacks.onSaved?.(msg.state as SavedState, msg.leaveLosesWork === true);
        }
        break;
      case 'close':
        callbacks.onClose?.();
        break;
      case 'request_comment_mode': {
        if (typeof msg.on === 'boolean') {
          const anchor = msg.on && typeof msg.anchor === 'string' && msg.anchor ? msg.anchor : undefined;
          // Echo the Shell's comments_mode command so design/whiteboard/slides enter inline pin-comment mode.
          sendCommentMode(msg.on, anchor);
          callbacks.onCommentMode?.(msg.on, anchor);
        }
        break;
      }
      case 'comment_summon':
        callbacks.onCommentSummon?.(typeof msg.text === 'string' ? msg.text : undefined);
        break;
      case 'boss_inspected': {
        const el = msg.element as InspectedElement | undefined;
        if (el && typeof el === 'object' && typeof el.selector === 'string') {
          callbacks.onElementPicked?.(el);
        }
        break;
      }
      case 'boss_inspect_cancelled':
        callbacks.onInspectCancelled?.();
        break;
      case 'chrome_report': {
        const report = msg.report as Record<string, unknown> | undefined;
        if (report && typeof report === 'object') {
          if (report.ready !== false) callbacks.onReady?.();
          if (typeof report.title === 'string') callbacks.onTitle?.(report.title);
          if (typeof report.saved === 'string') {
            callbacks.onSaved?.(report.saved as SavedState, report.leaveLosesWork === true);
          }
          if (Array.isArray(report.formats)) {
            callbacks.onFormats?.(report.formats as ExportFormatItem[]);
          }
          if (report.comments && typeof report.comments === 'object') {
            const c = report.comments as Record<string, unknown>;
            callbacks.onCommentsReport?.({
              available: typeof c.available === 'boolean' ? c.available : undefined,
              on: typeof c.on === 'boolean' ? c.on : undefined,
              open: typeof c.open === 'boolean' ? c.open : undefined,
              count: typeof c.count === 'number' ? c.count : undefined,
            });
          }
        }
        break;
      }
      case 'chrome_export':
        if (typeof msg.request === 'string' && typeof msg.state === 'string') {
          callbacks.onExportState?.(
            msg.request,
            msg.state,
            typeof msg.reason === 'string' ? msg.reason : undefined,
          );
        }
        break;
      case 'current_slide':
      case 'doc_place':
      case 'page_anchor':
        if (typeof msg.hash === 'string') callbacks.onPlace?.(msg.hash);
        break;
      case 'design_page':
        if (typeof msg.hash === 'string') callbacks.onPlace?.(msg.hash);
        else if (typeof msg.page === 'string') callbacks.onPlace?.(`#page-${msg.page}`);
        break;
      default:
        break;
    }
  };

  const attach = () => {
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  };

  return {
    attach,
    handleLoad,
    sendHostHello,
    sendChromeHello,
    sendGoto,
    gotoDoc,
    toggleHistory,
    sendCommentMode,
    setElementInspect,
    sendCommentsList,
    requestExport,
    notifyFilesChanged,
    syncTheme,
  };
}
