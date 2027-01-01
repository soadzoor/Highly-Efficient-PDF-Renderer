/**
 * Scene v9 text sections: glyph outlines and glyph instance origins.
 *
 * A text-heavy PDF stores glyph outlines once per font program and places
 * glyphs by advancing along a line with the font's widths plus sparse kerning.
 * Scene v8 stored every outline coordinate as an unrelated uint16 and every
 * origin as a plain delta from the previous glyph, which made a 396-page
 * manual's HEP larger than the PDF itself. v9 chains outline points the way
 * contours are drawn and predicts each origin from the advance last seen most
 * often after the same glyph at the same scale. Decoded values are unchanged:
 * outlines use the uint16 range grid and origins the 1/512 grid.
 *
 * Every integer is an unsigned LEB128 varint unless it is called zigzag.
 */

import { decodeChainedSegments, encodeChainedSegments } from "./hepSegments";
import {
  ByteWriter,
  POSITION_FIXED_SCALE,
  VarintCursor,
  decodeRangeUint16,
  encodeFixed512DeltaColumn,
  encodeRangeUint16,
  quantizePosition
} from "./parsedDataVarint";

export const TEXT_GLYPH_SEGMENTS_PATH = "geometry/text-glyph-segments.cq16";
export const TEXT_INSTANCE_POSITIONS_PATH = "geometry/text-instance-ef.pd512";

const MAX_UINT32 = 0xffffffff;

export interface TextGlyphSegmentsMeta {
  file: string;
  segmentCount: number;
  /** Shared `[x, y]` ranges of every outline point, start, control and end. */
  quantizationMin: number[];
  quantizationMax: number[];
}

function fail(section: string, message: string): never {
  throw new Error(`Invalid HEP ${section} section: ${message}.`);
}

/* ---------------------------------------------------------- glyph outlines */

function axisRange(a: Float32Array, b: Float32Array, count: number, axis: number): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const include = (value: number): void => {
    if (!Number.isFinite(value)) return;
    if (value < min) min = value;
    if (value > max) max = value;
  };
  for (let i = 0; i < count; i += 1) {
    include(a[i * 4 + axis]);
    include(a[i * 4 + 2 + axis]);
    include(b[i * 4 + axis]);
  }
  return Number.isFinite(min) ? [min, max] : [0, 0];
}

/** Outline points use one uint16 range grid per axis. */
export function encodeTextGlyphSegments(
  segmentsA: Float32Array,
  segmentsB: Float32Array,
  count: number
): { bytes: Uint8Array; meta: TextGlyphSegmentsMeta } {
  const ranges = [axisRange(segmentsA, segmentsB, count, 0), axisRange(segmentsA, segmentsB, count, 1)];
  return {
    bytes: encodeChainedSegments("text glyph segments", segmentsA, segmentsB, count,
      (value, axis) => encodeRangeUint16(value, ranges[axis][0], ranges[axis][1])),
    meta: {
      file: TEXT_GLYPH_SEGMENTS_PATH,
      segmentCount: count,
      quantizationMin: ranges.map(range => range[0]),
      quantizationMax: ranges.map(range => range[1])
    }
  };
}

export function decodeTextGlyphSegments(
  bytes: Uint8Array,
  meta: TextGlyphSegmentsMeta
): { segmentsA: Float32Array; segmentsB: Float32Array } {
  return decodeChainedSegments("text glyph segments", bytes, meta.segmentCount, 65_535,
    (quantized, axis) => decodeRangeUint16(quantized, meta.quantizationMin[axis], meta.quantizationMax[axis]));
}

/* ---------------------------------------------------------- glyph origins */

interface AdvanceState {
  best: number;
  bestCount: number;
  counts: Map<number, number>;
}

/**
 * Predicts the next origin's x step as the step seen most often so far after
 * the same glyph at the same horizontal scale; ties keep the earlier leader.
 * That is the glyph's advance plus the line's character spacing, so what
 * remains is kerning and word spacing. Writer and reader update it in the same
 * order from values both have, so predictions agree exactly.
 */
class AdvanceModel {
  private readonly scaleTables = new Map<number, Map<number, AdvanceState>>();

  private lastScale = Number.NaN;

  private lastTable: Map<number, AdvanceState> | null = null;

  state(scale: number, glyph: number): AdvanceState {
    // Neighbouring glyphs usually share a scale. NaN never equals the cached
    // scale, so it takes the Map path, whose SameValueZero still matches it.
    if (this.lastTable === null || scale !== this.lastScale) {
      let table = this.scaleTables.get(scale);
      if (!table) {
        table = new Map();
        this.scaleTables.set(scale, table);
      }
      this.lastScale = scale;
      this.lastTable = table;
    }
    let state = this.lastTable.get(glyph);
    if (!state) {
      state = { best: 0, bestCount: 0, counts: new Map() };
      this.lastTable.set(glyph, state);
    }
    return state;
  }

  static observe(state: AdvanceState, step: number): void {
    const count = (state.counts.get(step) ?? 0) + 1;
    state.counts.set(step, count);
    if (count > state.bestCount) {
      state.best = step;
      state.bestCount = count;
    }
  }
}

/**
 * Glyph origins `e, f` on the 1/512 grid, as three zigzag streams whose byte
 * lengths the manifest lists: `f` delta-coded against the previous origin;
 * then, for an origin on the previous origin's baseline (equal quantized `f`),
 * its `e` step minus the predicted advance, wrapped to int32; and otherwise
 * its plain `e` step. The advance model keys on the previous instance's glyph
 * index and its matrix `a` (from `text-instance-a`).
 */
export function encodeTextInstancePositions(
  instanceA: Float32Array,
  instanceB: Float32Array,
  glyphs: ArrayLike<number>,
  count: number
): { bytes: Uint8Array; columnByteLengths: number[] } {
  const fColumn = encodeFixed512DeltaColumn(instanceB, count, 4, 1);
  const advances = new ByteWriter(count + 16);
  const jumps = new ByteWriter(count / 8 + 16);
  const model = new AdvanceModel();
  let previousE = 0;
  let previousF = 0;
  for (let i = 0; i < count; i += 1) {
    const e = quantizePosition(instanceB[i * 4]);
    const f = quantizePosition(instanceB[i * 4 + 1]);
    const step = e - previousE;
    if (i > 0 && f === previousF) {
      const state = model.state(instanceA[(i - 1) * 4], glyphs[i - 1]);
      advances.writeZigzagVarint((step - state.best) | 0);
      AdvanceModel.observe(state, step);
    } else {
      jumps.writeZigzagVarint(step);
    }
    previousE = e;
    previousF = f;
  }
  const advanceBytes = advances.toUint8Array();
  const jumpBytes = jumps.toUint8Array();
  const bytes = new Uint8Array(fColumn.length + advanceBytes.length + jumpBytes.length);
  bytes.set(fColumn, 0);
  bytes.set(advanceBytes, fColumn.length);
  bytes.set(jumpBytes, fColumn.length + advanceBytes.length);
  return { bytes, columnByteLengths: [fColumn.length, advanceBytes.length, jumpBytes.length] };
}

/** Fills `instanceB` channels 0 and 1; `instanceA` and `glyphs` must be decoded. */
export function decodeTextInstancePositionsInto(
  bytes: Uint8Array,
  columnByteLengths: readonly number[],
  instanceA: Float32Array,
  glyphs: ArrayLike<number>,
  instanceB: Float32Array,
  count: number
): void {
  const section = "text instance positions";
  const [fLength, advanceLength, jumpLength] = columnByteLengths;
  if (columnByteLengths.length !== 3 || fLength + advanceLength + jumpLength !== bytes.length) {
    fail(section, "column lengths do not fill the section");
  }
  if (instanceA.length < count * 4 || glyphs.length < count) fail(section, "instance data is incomplete");
  const fColumn = new VarintCursor(bytes, 0, fLength);
  const advances = new VarintCursor(bytes, fLength, fLength + advanceLength);
  const jumps = new VarintCursor(bytes, fLength + advanceLength, bytes.length);
  const model = new AdvanceModel();
  let e = 0;
  let f = 0;
  for (let i = 0; i < count; i += 1) {
    const nextF = f + fColumn.readZigzagVarint();
    if (i > 0 && nextF === f) {
      const state = model.state(instanceA[(i - 1) * 4], glyphs[i - 1]);
      const step = (advances.readZigzagVarint() + state.best) | 0;
      AdvanceModel.observe(state, step);
      e += step;
    } else {
      e += jumps.readZigzagVarint();
    }
    f = nextF;
    instanceB[i * 4] = e / POSITION_FIXED_SCALE;
    instanceB[i * 4 + 1] = f / POSITION_FIXED_SCALE;
  }
  fColumn.expectEnd(`${section} f column`);
  advances.expectEnd(`${section} advance stream`);
  jumps.expectEnd(`${section} jump stream`);
}
