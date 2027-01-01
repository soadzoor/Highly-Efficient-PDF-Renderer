import { POSITION_FIXED_SCALE } from "./parsedDataVarint";
import type { VectorScene } from "./pdfVectorExtractor";

/**
 * Scene v17 position grid: `origin + q / scale` per axis. The step is normally
 * 1/512 scene unit at any scene size, and grids with the same step line up, so
 * strokes, fills, clip edges and text origins share positions.
 */
export interface PositionGrid {
  origin: [number, number];
  /** Steps per scene unit, a power of two. */
  scale: number;
}

/** Keeps the sum of two grid integers within int32, for chord midpoints. */
export const POSITION_GRID_LIMIT = 0x3fffffff;

/** Builds the one grid that a scene's strokes and fills share. */
export function createPositionGrid(scene: VectorScene): PositionGrid {
  const min = [Infinity, Infinity];
  const max = [-Infinity, -Infinity];
  const include = (value: number, axis: number): void => {
    if (!Number.isFinite(value)) return;
    min[axis] = Math.min(min[axis], value);
    max[axis] = Math.max(max[axis], value);
  };
  for (const [segmentsA, segmentsB, count] of [
    [scene.endpoints, scene.primitiveMeta, scene.segmentCount],
    [scene.fillSegmentsA, scene.fillSegmentsB, scene.fillSegmentCount]
  ] as const) {
    for (let offset = 0; offset < count * 4; offset += 4) {
      for (let axis = 0; axis < 2; axis += 1) {
        include(segmentsA[offset + axis], axis);
        include(segmentsA[offset + 2 + axis], axis);
        include(segmentsB[offset + axis], axis);
      }
    }
  }
  // Host scenes can use any unit. Small ones need a finer step to keep at least
  // 65,535 steps, and huge ones a coarser step to stay within the limit.
  // The page counts as size, so a small drawing on a normal page stays on 1/512.
  // It does not count across a flat drawing, where buildStrokeScene makes up a height.
  const extents = [max[0] - min[0], max[1] - min[1]];
  const extent = Math.max(...extents);
  const { minX, minY, maxX, maxY } = scene.pageBounds;
  const size = Math.max(extent, extents[0] > 0 ? maxX - minX : 0, extents[1] > 0 ? maxY - minY : 0);
  const scale = extent > 0 ? Math.min(
    Math.max(POSITION_FIXED_SCALE, 2 ** Math.ceil(Math.log2(65_535 / size))),
    2 ** Math.floor(Math.log2((POSITION_GRID_LIMIT - 1) / extent))
  ) : POSITION_FIXED_SCALE;
  const origin = (axis: number): number =>
    Number.isFinite(min[axis]) ? Math.floor(min[axis] * scale) / scale : 0;
  return { origin: [origin(0), origin(1)], scale };
}

export function quantizeToGrid(value: number, grid: PositionGrid, axis: number): number {
  return Number.isFinite(value) ? Math.round((value - grid.origin[axis]) * grid.scale) : 0;
}

export function positionFromGrid(quantized: number, grid: PositionGrid, axis: number): number {
  return grid.origin[axis] + quantized / grid.scale;
}

export function readPositionGrid(value: unknown): PositionGrid | null {
  const { origin, scale } = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
  return Array.isArray(origin) && origin.length === 2 && typeof scale === "number" && Number.isFinite(scale) && scale > 0 &&
    origin.every(start => Number.isFinite(start) && Number.isFinite(Math.fround(start + POSITION_GRID_LIMIT / scale)))
    ? { origin: [origin[0], origin[1]], scale } : null;
}
