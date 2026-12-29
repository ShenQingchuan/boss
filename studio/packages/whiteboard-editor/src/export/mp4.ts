/**
 * Board MP4 export stub: `@openartifactsai/motion-export` is pruned from Boss Studio.
 * Keeps the public export surface intact so callers degrade cleanly.
 */

import type { BoardPngInput } from './png.ts';
import type { ImageLoadTally } from './images.ts';

/** A board video and what became of its pictures. */
export interface BoardMp4 {
  blob: Blob;
  tally: ImageLoadTally;
}

/** Whether this build can encode a board video (always false without motion-export). */
export async function canEncodeBoardVideo(): Promise<boolean> {
  return false;
}

/** Rejects because MP4 export is pruned from Boss Studio. */
export async function exportBoardMp4(_input: BoardPngInput): Promise<BoardMp4> {
  throw new Error('MP4 export is not available in this build.');
}
