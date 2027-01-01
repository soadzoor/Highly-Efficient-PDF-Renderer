import type { VectorScene } from "./pdfVectorExtractor";

const f = (...values: number[]): Float32Array => Float32Array.from(values);
const SQUARE_A = [2, 5, 2, 5, 7, 5, 7, 5, 7, 8, 7, 8, 2, 8, 2, 8];
const SQUARE_B = [7, 5, 0, 0, 7, 8, 0, 0, 2, 8, 0, 0, 2, 5, 0, 0];

/**
 * The smallest pages that ask for every ordinary paint program. Which programs a
 * page needs depends on what it holds, not on its size: strokes, fills, text,
 * images of both kinds, gradients, each alone and under a clip, and a
 * transparency group for the compositor.
 */
export function warmUpScenes(strokes: () => VectorScene): VectorScene[] {
  return [page(strokes(), false), page(strokes(), true)];
}

function page(scene: VectorScene, grouped: boolean): VectorScene {
  const bounds = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  const runs: VectorScene["drawRuns"] = [
    { kind: "stroke", first: 0, count: 1 },
    { kind: "fill", first: 0, count: 1 },
    { kind: "text", first: 0, count: 1 },
    { kind: "raster", first: 0, count: 1 },
    { kind: "raster", first: 1, count: 1 },
    { kind: "raster", first: 2, count: 1, clipIndex: 0 },
    { kind: "raster", first: 3, count: 1, clipIndex: 0 },
    { kind: "gradient-fill", first: 0, count: 1 },
    { kind: "stroke", first: 1, count: 1, clipIndex: 0 }
  ];
  const color = () => ({ data: new Uint8Array(256).map((_, i) => i % 4 === 3 ? 255 : (i * 37) % 256) });
  const monochrome = () => ({ data: new Uint8Array(0), monochrome: {
    data: new Uint8Array(8).fill(0xa5), colors: Uint8Array.of(0, 0, 0, 255, 255, 255, 255, 255) } });
  return Object.assign(scene, {
    bounds, pageBounds: bounds, pageRects: f(0, 0, 10, 10), pageTextRanges: Uint32Array.of(0, 1),
    fillPathCount: 1, fillSegmentCount: 4, fillPathMetaA: f(0, 4, 2, 5), fillPathMetaB: f(7, 8, 1, 0), fillPathMetaC: f(0, 1, 0, 1),
    fillSegmentsA: f(...SQUARE_A), fillSegmentsB: f(...SQUARE_B),
    textInstanceCount: 1, textGlyphCount: 1, textGlyphSegmentCount: 4,
    textInstanceA: f(1, 0, 0, 1), textInstanceB: f(4, 4, 0, 0), textInstanceC: f(0, 0, 0, 1),
    textGlyphMetaA: f(0, 4, 2, 5), textGlyphMetaB: f(7, 8, 0, 0), textGlyphSegmentsA: f(...SQUARE_A), textGlyphSegmentsB: f(...SQUARE_B),
    clipPaths: [{ parent: -1, fillRule: 0, edges: f(2, 2, 8, 2, 8, 2, 5, 8, 5, 8, 2, 2) }],
    rasterLayers: [color(), monochrome(), color(), monochrome()].map((pixels, index) => ({
      width: 8, height: 8, matrix: f(8, 0, 0, 8, 1, 1), paintOrder: index, pageIndex: 0, ...pixels })),
    gradientCount: 1, gradientMetaA: f(0, 0, 0, 0), gradientMetaB: f(1, 0, 0, 1), gradientMetaC: f(0, 0, 0, 0), gradientMetaD: f(10, 0, 0, 0),
    gradientMetaE: new Float32Array(4), gradientLut: new Uint8Array(4096).fill(255),
    gradientFillPathCount: 1, gradientFillSegmentCount: 4, gradientFillPathMetaA: f(0, 4, 2, 5), gradientFillPathMetaB: f(7, 8, 1, 0),
    gradientFillPathMetaC: f(0, 1, 0, 1), gradientFillPaintMeta: f(0, -1, 8, 0), gradientFillSegmentsA: f(...SQUARE_A), gradientFillSegmentsB: f(...SQUARE_B),
    drawRuns: runs,
    ...(grouped ? { paintGraph: { roots: [{ kind: "group", isolated: true, knockout: false, alpha: 0.5, blendMode: "Normal",
      children: runs!.map((_, runIndex) => ({ kind: "draw", runIndex })) }] } } : {})
  } as Partial<VectorScene>);
}
