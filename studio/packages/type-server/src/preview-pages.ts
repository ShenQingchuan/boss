/**
 * What a chat card's preview turns through, for each type the server draws: which places of the artifact are its pages,
 * and how the camera takes each one. Slides are told apart in `preview-slides.ts`.
 *
 * - design: the whole canvas, then each framed artboard alone, page by page in reading order;
 * - whiteboard: the board's pages;
 * - docs: the tabs, or the screens of a doc with one.
 */
import {
  boardsOnPage, normalizeCanvas, parseCanvas, readingOrder, type Canvas,
} from '@openartifactsai/design-core';
import { BOARD_COLLECTIONS, boardPages, composeBoard, parseBoardContent, type DocumentMap } from '@openartifactsai/whiteboard-core';
import type { SnapshotRequest } from '@openartifactsai/server-sdk/snapshot';
import type { DbHost } from './db-host.ts';
import type { DocStore } from './docs/store.ts';
import { HttpError } from './http.ts';
import type { ArtifactStore } from './store.ts';

/** One page of a preview. */
export interface PreviewPlace {
  title?: string;
  /** Its fragment on the artifact's address, for the person's browser. */
  place?: string;
  /** How the camera takes it, beyond the page's address. */
  shot?: { hash?: string } & Pick<SnapshotRequest, 'width' | 'height'> & Partial<Pick<SnapshotRequest, 'ready' | 'area' | 'settleMs'>>;
}

const inScript = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

/** An artboard's picture: the editor draws the one asked for alone, scaled to the window (its Thumbnail). */
const artboard = (board: string): string => `(() => {
  const canvas = document.querySelector('[data-design-cover]');
  if (canvas?.dataset.designCover === 'ready') return canvas.getBoundingClientRect().toJSON();
  if (canvas?.dataset.designCover === 'available') canvas.dispatchEvent(new CustomEvent('showthumbnailframe', { detail: { board: ${inScript(board)} } }));
  return null;
})()`;

export function designPages(canvas: Canvas): PreviewPlace[] {
  const pages: (string | null)[] = canvas.pages.length ? canvas.pages.map((page) => page.id) : [null];
  const boards = pages.flatMap((page) => readingOrder(canvas, boardsOnPage(canvas, page).filter((path) => !canvas.boards[path]!.frameless)));
  if (boards.length < 2) return [{}];
  return [{}, ...boards.map((path): PreviewPlace => {
    const board = canvas.boards[path]!;
    // No larger than it is drawn, no taller than a card shows well.
    const scale = Math.min(1, 1100 / board.w, 900 / board.h);
    return {
      title: board.title || path.replace(/^.*\//, '').replace(/\.dc\.html$/, ''),
      place: `#artboard-${encodeURIComponent(path)}`,
      shot: { width: Math.max(320, Math.round(board.w * scale)), height: Math.max(200, Math.round(board.h * scale)), area: artboard(path), settleMs: 600 },
    };
  })];
}

export function whiteboardPages(documents: DocumentMap): PreviewPlace[] {
  const pages = boardPages(parseBoardContent(composeBoard(documents).content));
  return pages.map(({ id, name }) => ({ title: name, place: `#page-${id}`, shot: { hash: `#page-${id}`, width: 1100, height: 680 } }));
}

export function docPages(store: Pick<DocStore, 'tabIds' | 'tab'>): PreviewPlace[] {
  return store.tabIds().map((id) => ({ title: store.tab(id).name, place: `#${id}`, shot: { hash: `#${id}`, width: 1100, height: 680 } }));
}

/** Every document of a db-backed artifact's `collections`. */
function documentsOf(db: DbHost, collections: readonly string[]): Map<string, Record<string, unknown>> {
  return new Map(collections.flatMap((name) => db.list(name)).map((doc) => [doc.path, doc.data as Record<string, unknown>]));
}

/** What a preview of the artifact pages through; one place alone is drawn whole, without a pager. */
export async function previewPlaces(artifact: {
  type: string;
  store: ArtifactStore;
  db: DbHost | null;
  doc: { store: DocStore } | null;
}): Promise<PreviewPlace[]> {
  const { type, store, db, doc } = artifact;
  if (type === 'design') {
    const text = await store.read('project/canvas.json').then((file) => file.bytes.toString('utf8'), () => '');
    return designPages(text ? parseCanvas(text).canvas : normalizeCanvas({}));
  }
  if (type === 'whiteboard' && db) return whiteboardPages(documentsOf(db, BOARD_COLLECTIONS) as unknown as DocumentMap);
  if (type === 'docs' && doc) return docPages(doc.store);
  return [{}];
}

/** The place page `page` (from 1) shows. */
export function placeAt(places: readonly PreviewPlace[], page: number): PreviewPlace {
  const place = places[page - 1];
  if (!place) throw new HttpError(400, 'no_page', `No page ${page}: there are ${places.length}.`);
  return place;
}
