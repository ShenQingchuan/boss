/**
 * Board GIF export stub: `@openartifactsai/wasm-motion` is pruned from Boss Studio.
 * Keeps the public export surface intact so callers degrade cleanly.
 */

import type { BoardPngInput } from './png.ts';
import type { ImageLoadTally } from './images.ts';

/** What a board GIF is made from: a picture's input, plus a size cap. */
export interface BoardGifInput extends BoardPngInput {
  /** Largest file, bytes: past it the GIF is given up (`blob` undefined). */
  maxBytes?: number;
}

/** A board GIF (none when it passed `maxBytes`) and what became of its pictures. */
export interface BoardGif {
  blob: Blob | undefined;
  tally: ImageLoadTally;
}

/** Rejects because GIF export is pruned from Boss Studio. */
export async function exportBoardGif(_input: BoardGifInput): Promise<BoardGif> {
  throw new Error('GIF export is not available in this build.');
}
