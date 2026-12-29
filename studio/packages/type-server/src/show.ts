/**
 * `show`: the agent asks open pages to bring a place into view (artboards, a page, an area of the
 * canvas, a few words inside one artboard, or the elements and sections of a whiteboard). The request lives on the open artifact, not on disk, and is part of
 * the agent status for {@link SHOW_HOLD_MS}: a page acts on it once, when it arrives.
 */

import type { AgentView } from '@openartifactsai/runtime/capabilities';
import type { TypeAction } from './server.ts';

/** How long a request stays in the agent status, ms. */
export const SHOW_HOLD_MS = 60_000;

const MAX_BOARDS = 64;
const MAX_TEXTS = 3;
const MAX_NAME = 512;
const MAX_TEXT = 200;
/** The canvas reaches this far from its origin, px. */
const MAX_COORDINATE = 10_000_000;

/** What the agent asked to show, before it gets its number. */
export type ShowPlace = Omit<AgentView, 'n'>;

/** A request that names nothing to show, or names it wrongly; its message says how to fix it. */
export class ShowArgsError extends Error {}

/** The design's own operations the agent can `call`. */
export const DESIGN_ACTIONS = [
  {
    name: 'show',
    title:
      'Bring a place into view on the open pages while they follow you: artboards, a page, an area, or words inside one artboard (the view zooms to the smallest element showing them). args.done: true takes it back',
    effect: 'read',
    schema: {
      type: 'object',
      properties: {
        boards: { type: 'array', items: { type: 'string' }, description: 'Artboard paths under project/ (Main.dc.html).' },
        page: { type: 'string', description: 'A page id or name.' },
        area: { type: 'object', description: '{x, y, w, h} in canvas px.' },
        text: { type: 'array', items: { type: 'string' }, description: 'With one artboard: up to three pieces of its text.' },
        present: { type: 'boolean', description: 'With one artboard: open it on its own.' },
        done: { type: 'boolean', description: 'true: nothing is shown any more.' },
      },
    },
  },
] satisfies readonly TypeAction[];

const boardProperties = {
  at: { type: 'array', items: { type: 'string' }, maxItems: 64, description: 'Element ids: their page opens and the view frames them.' },
  text: { type: 'array', items: { type: 'string' }, maxItems: MAX_TEXTS, description: 'Up to three section titles or words to find; each that names its own section brings that section in.' },
  page: { type: 'string', description: 'A page id or name; alone, or with text or area.' },
  area: { type: 'object', description: '{x, y, w, h} in board units.' },
};
const boardTitle =
  'Bring a place on the board into view on the open pages while they follow you: elements by id, sections by title or words, a page, or an area. args.done: true takes it back';

/** The `show` operation as the editors served here take it; none for a type that has no `show`. */
export function showActions(design: boolean, whiteboard = false): readonly TypeAction[] {
  if (!whiteboard) return design ? DESIGN_ACTIONS : [];
  const base = DESIGN_ACTIONS[0]!;
  const { done, ...canvasProperties } = base.schema.properties;
  const kinds: { title: string; on: string; properties: Record<string, { description: string }> }[] = [
    ...(design ? [{ title: base.title, on: 'On a design', properties: canvasProperties }] : []),
    ...(whiteboard ? [{ title: boardTitle, on: 'On a whiteboard', properties: boardProperties }] : []),
  ];
  const properties: Record<string, { description: string }> = {};
  for (const { on, properties: own } of kinds) {
    for (const [name, property] of Object.entries(own)) {
      const known = properties[name];
      properties[name] = known ? { ...known, description: `${known.description} ${on}: ${property.description}` } : property;
    }
  }
  const title = kinds.map((kind, i) => (i < kinds.length - 1 ? `${kind.title.replace(/\.$/, '')}. ` : kind.title)).join('');
  return [{ ...base, title, schema: { type: 'object', properties: { ...properties, done } } }];
}

/** Element ids given as one id or, for `at`, a list. */
function elementIds(args: Record<string, unknown>, name: 'at' | 'in'): string[] {
  const input = args[name];
  if (input === undefined) return [];
  const values = Array.isArray(input) && name === 'at' ? input : [input];
  if (values.length > 64) throw new ShowArgsError('at takes at most 64 ids.');
  const names = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\s\p{Cc}]/u.test(value))
      throw new ShowArgsError(`${name} needs an element id of 1 to 256 characters without spaces.`);
    names.add(value);
  }
  return [...names];
}

/** Strings given as one string or a list, each with its runs of white space made one space. */
function strings(value: unknown, what: string, max: number, longest: number): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') throw new ShowArgsError(`${what}: strings only.`);
    const clean = item.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (clean.length > longest) throw new ShowArgsError(`${what}: "${clean.slice(0, 40)}…" is longer than ${longest} characters.`);
    if (!out.includes(clean)) out.push(clean);
  }
  if (out.length > max) throw new ShowArgsError(`${what}: at most ${max}.`);
  return out;
}

function areaOf(value: unknown): ShowPlace['area'] {
  if (value === undefined) return undefined;
  const box = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const within = (n: unknown, low: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= low && n <= MAX_COORDINATE;
  const { x, y, w, h } = box;
  if (!within(x, -MAX_COORDINATE) || !within(y, -MAX_COORDINATE) || !within(w, 1) || !within(h, 1)) {
    throw new ShowArgsError('area: {x, y, w, h} in canvas px, with w and h at least 1.');
  }
  return { x, y, w, h };
}

/** Reads the `show` arguments; throws {@link ShowArgsError} with what to change. */
export function showPlaceOf(args: Record<string, unknown>): ShowPlace {
  const boards = strings(args.boards, 'boards', MAX_BOARDS, MAX_NAME);
  const page = strings(args.page, 'page', 1, MAX_NAME)[0];
  const area = areaOf(args.area);
  const text = strings(args.text, 'text', MAX_TEXTS, MAX_TEXT);
  const present = args.present === true;
  if ((text.length || present) && boards.length !== 1) throw new ShowArgsError('text and present need exactly one artboard in boards.');
  if (text.length && present) throw new ShowArgsError('Give text or present, not both.');
  if (!boards.length && page === undefined && !area) throw new ShowArgsError('Name what to show: boards, a page or an area.');
  return {
    ...(boards.length ? { boards } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(area ? { area } : {}),
    ...(text.length ? { text } : {}),
    ...(present ? { present: true as const } : {}),
  };
}

/** Reads the `show` arguments for a whiteboard. */
export function whiteboardPlaceOf(args: Record<string, unknown>): ShowPlace {
  if (['boards', 'present', 'in', 'filters'].some((key) => Object.hasOwn(args, key))) throw new ShowArgsError('Use at, text, page or area for a whiteboard.');
  const at = elementIds(args, 'at');
  const text = strings(args.text, 'text', MAX_TEXTS, MAX_TEXT);
  const page = strings(args.page, 'page', 1, MAX_NAME)[0];
  const area = areaOf(args.area);
  if ([at.length > 0, text.length > 0, area !== undefined].filter(Boolean).length > 1) throw new ShowArgsError('Give one of at, text and area.');
  if (at.length && page !== undefined) throw new ShowArgsError('An element id finds its own page: leave page out.');
  if (!at.length && !text.length && !area && page === undefined) throw new ShowArgsError('Name what to show: at (element ids), text, a page or an area.');
  return {
    ...(at.length ? { at } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(area ? { area } : {}),
    ...(text.length ? { text } : {}),
  };
}

/** The open artifact's request, numbered so each one differs from the last. */
export class ShownPlace {
  private view: AgentView | null = null;
  private until = 0;
  private last = 0;

  /** Records a request (`null`: nothing is shown any more). */
  set(place: ShowPlace | null, now = Date.now()): void {
    if (!place) {
      this.view = null;
      return;
    }
    this.last = Math.max(now, this.last + 1);
    this.view = { n: this.last, ...place };
    this.until = now + SHOW_HOLD_MS;
  }

  /** The request while it holds. */
  current(now = Date.now()): AgentView | undefined {
    if (this.view && now >= this.until) this.view = null;
    return this.view ?? undefined;
  }

  /** When the request stops holding (ms since the epoch), or null with none. */
  endsAt(): number | null {
    return this.view ? this.until : null;
  }
}

/** Read the options for either kind of page before looking up the open folder. */
export function showArgsOf(argv: readonly string[]): { dir: string; args: Record<string, unknown> } {
  const boards: string[] = [];
  const at: string[] = [];
  const text: string[] = [];
  const args: Record<string, unknown> = {};
  let dir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = (): string => {
      const next = argv[++i];
      if (next === undefined) throw new ShowArgsError(`${arg} needs a value.`);
      return next;
    };
    if (arg === '--json') continue;
    if (arg === '--at') at.push(value());
    else if (arg === '--page') args.page = value();
    else if (arg === '--text') text.push(value());
    else if (arg === '--area') {
      const numbers = value().split(',').map(Number);
      if (numbers.length !== 4) throw new ShowArgsError('--area takes x,y,w,h.');
      const [x, y, w, h] = numbers;
      args.area = { x, y, w, h };
    } else if (arg === '--present') args.present = true;
    else if (arg === '--done') args.done = true;
    else if (arg.startsWith('--')) throw new ShowArgsError(`Unknown option ${arg}.`);
    else if (dir === undefined) dir = arg;
    else boards.push(arg);
  }
  if (dir === undefined) throw new ShowArgsError('Pass the artifact folder: show <dir> [artboard…].');
  if (at.length) args.at = at;
  if (boards.length) args.boards = boards;
  if (text.length) args.text = text;
  return { dir, args };
}
