import { ByteWriter, VarintCursor } from "./parsedDataVarint";

const MAX_UINT32 = 0xffffffff;

function fail(section: string, message: string): never {
  throw new Error(`Invalid HEP ${section} section: ${message}.`);
}

/**
 * Chained segment codec shared by glyph outlines (scene v9), strokes and fills (v17).
 *
 * Segments are `A = [x0, y0, cx, cy]` and `B = [x1, y1, type, 0]`, where a
 * line's control point is its end point and `type` is 1 for a quadratic. All
 * points share one grid per axis, so a contour's start equals the previous end
 * exactly.
 *
 * `varint segmentCount`, a quadratic bitset and a control bitset of
 * `ceil(segmentCount / 8)` bytes each (bit `i & 7` of byte `floor(i / 8)`), then six
 * `varint` column byte lengths and the zigzag columns: start x/y against the
 * previous end, end x/y against the start, and, for segments whose control bit
 * is set, control x/y against the rounded-down chord midpoint. Quadratics
 * always store a control point; a line stores one only if it differs from its
 * end. `B.w` is reserved and decodes as zero.
 */
export function encodeChainedSegments(
  section: string,
  segmentsA: Float32Array,
  segmentsB: Float32Array,
  count: number,
  quantize: (value: number, axis: number) => number
): Uint8Array {
  if (!Number.isSafeInteger(count) || count < 0 || count > MAX_UINT32) {
    fail(section, "segment count exceeds its uint32 range");
  }
  if (segmentsA.length < count * 4 || segmentsB.length < count * 4) {
    fail(section, `insufficient data for ${count} segments`);
  }
  const bitsetBytes = Math.ceil(count / 8);
  const quadratic = new Uint8Array(bitsetBytes);
  const control = new Uint8Array(bitsetBytes);
  const columns = Array.from({ length: 6 }, () => new ByteWriter(count + 16));
  let previousX = 0;
  let previousY = 0;
  for (let i = 0; i < count; i += 1) {
    const offset = i * 4;
    const sx = quantize(segmentsA[offset], 0);
    const sy = quantize(segmentsA[offset + 1], 1);
    const cx = quantize(segmentsA[offset + 2], 0);
    const cy = quantize(segmentsA[offset + 3], 1);
    const ex = quantize(segmentsB[offset], 0);
    const ey = quantize(segmentsB[offset + 1], 1);
    const isQuadratic = segmentsB[offset + 2] >= 0.5;
    columns[0].writeZigzagVarint(sx - previousX);
    columns[1].writeZigzagVarint(sy - previousY);
    columns[2].writeZigzagVarint(ex - sx);
    columns[3].writeZigzagVarint(ey - sy);
    if (isQuadratic) quadratic[Math.floor(i / 8)] |= 1 << (i & 7);
    if (isQuadratic || cx !== ex || cy !== ey) {
      control[Math.floor(i / 8)] |= 1 << (i & 7);
      columns[4].writeZigzagVarint(cx - ((sx + ex) >> 1));
      columns[5].writeZigzagVarint(cy - ((sy + ey) >> 1));
    }
    previousX = ex;
    previousY = ey;
  }
  const writer = new ByteWriter(bitsetBytes * 2 + count * 4 + 32);
  writer.writeVarUint32(count);
  writer.writeBytes(quadratic);
  writer.writeBytes(control);
  const columnBytes = columns.map(column => column.toUint8Array());
  for (const column of columnBytes) {
    if (column.length > MAX_UINT32) fail(section, "column length exceeds its uint32 range");
    writer.writeVarUint32(column.length);
  }
  for (const column of columnBytes) writer.writeBytes(column);
  return writer.toUint8Array();
}

/** `maximum` is the largest valid grid integer. */
export function decodeChainedSegments(
  section: string,
  bytes: Uint8Array,
  segmentCount: number,
  maximum: number,
  dequantize: (quantized: number, axis: number) => number
): { segmentsA: Float32Array; segmentsB: Float32Array } {
  const header = new VarintCursor(bytes);
  const count = header.readVarUint32();
  if (count !== segmentCount) {
    fail(section, "segment count does not match its manifest entry");
  }
  const bitsetBytes = Math.ceil(count / 8);
  const bitsetStart = header.byteOffset;
  if (bitsetStart + bitsetBytes * 2 > bytes.length) fail(section, "bitsets are truncated");
  const lengths = new VarintCursor(bytes, bitsetStart + bitsetBytes * 2);
  const columnLengths = Array.from({ length: 6 }, () => lengths.readVarUint32());
  let columnStart = lengths.byteOffset;
  if (columnStart + columnLengths.reduce((sum, length) => sum + length, 0) !== bytes.length) {
    fail(section, "column lengths do not fill the section");
  }
  if (columnLengths.slice(0, 4).some(length => length < count)) fail(section, "point columns are truncated");
  const columns = columnLengths.map((length) => {
    const cursor = new VarintCursor(bytes, columnStart, columnStart + length);
    columnStart += length;
    return cursor;
  });
  const segmentsA = new Float32Array(count * 4);
  const segmentsB = new Float32Array(count * 4);
  const requireGrid = (value: number): number => {
    if (value < 0 || value > maximum) fail(section, "a point leaves the quantization grid");
    return value;
  };
  let previousX = 0;
  let previousY = 0;
  for (let i = 0; i < count; i += 1) {
    const bit = 1 << (i & 7);
    const bitsetOffset = Math.floor(i / 8);
    const isQuadratic = (bytes[bitsetStart + bitsetOffset] & bit) !== 0;
    const hasControl = (bytes[bitsetStart + bitsetBytes + bitsetOffset] & bit) !== 0;
    if (isQuadratic && !hasControl) fail(section, "a quadratic has no control point");
    const sx = requireGrid(previousX + columns[0].readZigzagVarint());
    const sy = requireGrid(previousY + columns[1].readZigzagVarint());
    const ex = requireGrid(sx + columns[2].readZigzagVarint());
    const ey = requireGrid(sy + columns[3].readZigzagVarint());
    const cx = hasControl ? requireGrid(((sx + ex) >> 1) + columns[4].readZigzagVarint()) : ex;
    const cy = hasControl ? requireGrid(((sy + ey) >> 1) + columns[5].readZigzagVarint()) : ey;
    const offset = i * 4;
    segmentsA[offset] = dequantize(sx, 0);
    segmentsA[offset + 1] = dequantize(sy, 1);
    segmentsA[offset + 2] = dequantize(cx, 0);
    segmentsA[offset + 3] = dequantize(cy, 1);
    segmentsB[offset] = dequantize(ex, 0);
    segmentsB[offset + 1] = dequantize(ey, 1);
    segmentsB[offset + 2] = isQuadratic ? 1 : 0;
    previousX = ex;
    previousY = ey;
  }
  columns.forEach((cursor, index) => cursor.expectEnd(`${section} column ${index}`));
  return { segmentsA, segmentsB };
}
