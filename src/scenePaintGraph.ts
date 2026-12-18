import type { PdfBlendMode } from "./heprDocumentData";
import type { Bounds, VectorScene } from "./pdfVectorExtractor";
import { VectorDrawRunCuller } from "./vectorDrawRunCulling";
import { groupPagesByExtent, PageTree, paintOrderMarginLimit } from "./vectorPageDrawScheduler";

interface ScenePaintScope {
  optionalContent?: number;
}
export interface ScenePaintDraw extends ScenePaintScope {
  kind: "draw";
  /** Source-ordered range in VectorScene.drawRuns. */
  runIndex: number;
}
export interface ScenePaintMask {
  children: ScenePaintNode[];
  subtype: "Alpha" | "Luminosity";
  /** Sampled transfer function; absent means identity. */
  transfer?: Float32Array;
  backdrop?: [number, number, number];
}
export interface ScenePaintGroup extends ScenePaintScope {
  kind: "group";
  children: ScenePaintNode[];
  alpha: number;
  isolated: boolean;
  knockout: boolean;
  blendMode: PdfBlendMode;
  alphaIsShape?: boolean;
  softMask?: ScenePaintMask;
  bounds?: Bounds;
}
export interface ScenePaintRetained extends ScenePaintScope {
  kind: "retained";
  retainedPage: number;
  firstCommand: number;
  count: number;
  /** Canonical raster slot updated by the view's replay resources. */
  rasterIndex: number;
}
export type ScenePaintNode = ScenePaintDraw | ScenePaintGroup | ScenePaintRetained;
export interface ScenePaintGraph { roots: ScenePaintNode[] }

export const PDF_BLEND_MODES: readonly PdfBlendMode[] = ["Normal", "Multiply", "Screen", "Overlay", "Darken", "Lighten",
  "ColorDodge", "ColorBurn", "HardLight", "SoftLight", "Difference", "Exclusion", "Hue", "Saturation", "Color", "Luminosity"];

/** Reject incomplete or cyclic graphs before allocating render surfaces. */
export function validateScenePaintGraph(scene: VectorScene): void {
  if (scene.paintGraph === undefined) return;
  if (!scene.paintGraph || !Array.isArray(scene.paintGraph.roots) || !scene.drawRuns) throw new TypeError("Invalid PDF paint graph.");
  const seen = new Set<object>();
  const coverage = new Uint8Array(scene.drawRuns.length);
  const retainedSlots = new Set<number>();
  let count = 0;
  const visit = (nodes: readonly ScenePaintNode[], depth: number): void => {
    if (!Array.isArray(nodes)) throw new RangeError("Invalid PDF paint graph nesting.");
    for (const node of nodes) {
      if (!node || typeof node !== "object" || seen.has(node) || ++count > 0xffffffff) throw new TypeError("Invalid cyclic PDF paint graph or Uint32 node index overflow.");
      seen.add(node);
      if (node.optionalContent !== undefined && (!Number.isSafeInteger(node.optionalContent) || node.optionalContent < 0 ||
        node.optionalContent >= (scene.optionalContent?.conditions.length ?? 0))) throw new RangeError("Invalid PDF paint graph visibility condition.");
      if (node.kind === "draw") {
        if (!Number.isSafeInteger(node.runIndex) || node.runIndex < 0 || node.runIndex >= coverage.length || coverage[node.runIndex]) {
          throw new RangeError("PDF paint graph repeats or references an unknown draw run.");
        }
        coverage[node.runIndex] = 1;
      } else if (node.kind === "retained") {
        const page = scene.retainedPages?.[node.retainedPage]?.page;
        const commands = page?.displayProgram.groups[page.displayProgram.rootGroupIndex].commands;
        if (!Number.isSafeInteger(node.retainedPage) || node.retainedPage < 0 || !commands ||
          !Number.isSafeInteger(node.firstCommand) || node.firstCommand < 0 || !Number.isSafeInteger(node.count) || node.count <= 0 ||
          node.firstCommand + node.count > commands.length || !Number.isSafeInteger(node.rasterIndex) || node.rasterIndex < 0 ||
          node.rasterIndex >= scene.rasterLayers.length) throw new RangeError("Invalid retained PDF paint graph reference.");
        const runIndex = scene.drawRuns!.findIndex(run => run.kind === "raster" && run.first === node.rasterIndex && run.count === 1);
        if (runIndex < 0 || coverage[runIndex] || retainedSlots.has(node.rasterIndex)) {
          throw new RangeError("Retained PDF paint must own a unique singleton raster draw run.");
        }
        retainedSlots.add(node.rasterIndex);
        coverage[runIndex] = 1;
      } else if (node.kind === "group") {
        if (!Number.isFinite(node.alpha) || node.alpha < 0 || node.alpha > 1 || typeof node.isolated !== "boolean" ||
          typeof node.knockout !== "boolean" || !PDF_BLEND_MODES.includes(node.blendMode) ||
          (node.alphaIsShape !== undefined && typeof node.alphaIsShape !== "boolean")) throw new TypeError("Invalid PDF composite group.");
        if (node.bounds && (![node.bounds.minX, node.bounds.minY, node.bounds.maxX, node.bounds.maxY].every(Number.isFinite) ||
          node.bounds.minX > node.bounds.maxX || node.bounds.minY > node.bounds.maxY)) throw new RangeError("Invalid PDF group bounds.");
        if (node.softMask) {
          const mask = node.softMask;
          if (mask.subtype !== "Alpha" && mask.subtype !== "Luminosity") throw new TypeError("Invalid PDF mask subtype.");
          if (mask.transfer && (!(mask.transfer instanceof Float32Array) || mask.transfer.length < 2 ||
            !mask.transfer.every((value: number) => Number.isFinite(value) && value >= 0 && value <= 1))) throw new TypeError("Invalid PDF mask transfer function.");
          if (mask.backdrop && (!Array.isArray(mask.backdrop) || mask.backdrop.length !== 3 ||
            !mask.backdrop.every((value: number) => Number.isFinite(value) && value >= 0 && value <= 1))) throw new TypeError("Invalid PDF mask backdrop.");
          visit(mask.children, depth + 1);
        }
        visit(node.children, depth + 1);
      } else throw new TypeError("Unknown PDF paint graph node.");
    }
  };
  visit(scene.paintGraph.roots, 0);
  if (coverage.some(value => value !== 1)) throw new RangeError("PDF paint graph omits a canonical draw run.");
}

/**
 * Marks each draw run whose successor is the very next paint in the same list.
 * Only such a pair can share one submission: anything else has a group
 * boundary or another paint between it, and the graph is free to visit run
 * indices in an order of its own, so merging by index alone could repaint them
 * out of sequence. Absent graph means no constraint, and null says so.
 */
export function scenePaintRunNeighbours(scene: VectorScene): Uint8Array | null {
  if (!scene.paintGraph || !scene.drawRuns) return null;
  const neighbours = new Uint8Array(scene.drawRuns.length);
  const visit = (nodes: readonly ScenePaintNode[]): void => {
    let previous = -1;
    for (const node of nodes) {
      if (node.kind === "draw") {
        if (previous >= 0 && node.runIndex === previous + 1) neighbours[previous] = 1;
        previous = node.runIndex;
        continue;
      }
      previous = -1;
      if (node.kind !== "group") continue;
      if (node.softMask) visit(node.softMask.children);
      visit(node.children);
    }
  };
  visit(scene.paintGraph.roots);
  return neighbours;
}

export type ScenePaintPass =
  | { kind: "draw"; runIndex: number }
  | { kind: "retained"; node: ScenePaintRetained }
  | { kind: "begin-group"; id: number; node: ScenePaintGroup }
  | { kind: "begin-mask"; id: number; mask: ScenePaintMask }
  | { kind: "end-mask"; id: number }
  | { kind: "end-group"; id: number };

/** Shared source-order pass plan. Geometry buffers and canonical indices are not changed. */
export function planScenePaintPasses(scene: VectorScene, visible: (condition?: number) => boolean): ScenePaintPass[] {
  const result: ScenePaintPass[] = [];
  let nextId = 0;
  const visit = (nodes: readonly ScenePaintNode[], depth: number): void => {
    for (const node of nodes) {
      if (!visible(node.optionalContent)) continue;
      if (node.kind === "draw") {
        const run = scene.drawRuns?.[node.runIndex];
        if (!run) throw new RangeError("PDF paint graph references an unknown draw run.");
        if (visible(run.optionalContent)) result.push({ kind: "draw", runIndex: node.runIndex });
      } else if (node.kind === "retained") result.push({ kind: "retained", node });
      else {
        const id = nextId++;
        result.push({ kind: "begin-group", id, node });
        if (node.softMask) {
          result.push({ kind: "begin-mask", id, mask: node.softMask });
          visit(node.softMask.children, depth + 1);
          result.push({ kind: "end-mask", id });
        }
        visit(node.children, depth + 1);
        result.push({ kind: "end-group", id });
      }
    }
  };
  if (scene.paintGraph) visit(scene.paintGraph.roots, 0);
  else scene.drawRuns?.forEach((run, runIndex) => { if (visible(run.optionalContent)) result.push({ kind: "draw", runIndex }); });
  return result;
}

const normalizedGraphs = new WeakMap<VectorScene, readonly ScenePaintNode[]>();
const normalizedGraphsWithoutColorBatching = new WeakMap<VectorScene, readonly ScenePaintNode[]>();
const normalizedGraphsWithoutBlackSourceOver = new WeakMap<VectorScene, readonly ScenePaintNode[]>();

/** Exact uploaded RGB of a Normal vector paint, or null for mixed/unknown colors. */
function uniformDrawColor(scene: VectorScene, runIndex: number): readonly number[] | null {
  const run = scene.drawRuns?.[runIndex];
  if (!run || run.blendMode || run.count <= 0 ||
      (run.kind !== "stroke" && run.kind !== "fill" && run.kind !== "text")) return null;
  let color: number[] | null = null;
  for (let primitive = run.first; primitive < run.first + run.count; primitive++) {
    const offset = primitive * 4;
    let red: number, green: number, blue: number;
    if (run.kind === "stroke") {
      red = scene.styles?.[offset + 1]; green = scene.styles?.[offset + 2]; blue = scene.styles?.[offset + 3];
    } else if (run.kind === "fill") {
      red = scene.fillPathMetaB?.[offset + 2]; green = scene.fillPathMetaB?.[offset + 3]; blue = scene.fillPathMetaC?.[offset + 2];
    } else {
      red = scene.textInstanceC?.[offset]; green = scene.textInstanceC?.[offset + 1]; blue = scene.textInstanceC?.[offset + 2];
    }
    if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) return null;
    // Glyph colors are uploaded as RGBA8_UNORM; strokes and fills stay float32.
    if (run.kind === "text") {
      red = Math.fround(Math.round(Math.max(0, Math.min(1, red)) * 255) / 255);
      green = Math.fround(Math.round(Math.max(0, Math.min(1, green)) * 255) / 255);
      blue = Math.fround(Math.round(Math.max(0, Math.min(1, blue)) * 255) / 255);
    }
    if (color) {
      if (red !== color[0] || green !== color[1] || blue !== color[2]) return null;
    } else color = [red, green, blue];
  }
  return color;
}

/**
 * Whether every paint under these nodes reaches its backdrop through plain
 * Normal source-over. Isolation only decides which backdrop a blend or a
 * knockout reads, so a subtree without either composites identically whether
 * it starts from a transparent surface or from the enclosing one.
 *
 * A soft mask is always rendered against its own transparent backdrop, so what
 * it contains never affects the isolation of the group carrying it.
 */
function paintsSourceOverOnly(scene: VectorScene, nodes: readonly ScenePaintNode[], depth: number): boolean {
  for (const node of nodes) {
    if (node.kind === "group") {
      if (node.knockout || node.blendMode !== "Normal" || !paintsSourceOverOnly(scene, node.children, depth + 1)) return false;
    } else if (node.kind === "draw" && scene.drawRuns?.[node.runIndex]?.blendMode) return false;
  }
  return true;
}

/**
 * The rendering-equivalent paint graph, cached per scene. Run indices and
 * geometry are untouched; the group structure the compositor has to allocate
 * surfaces for changes, and so can the order of root paints that cannot reach
 * one another (see `hoistPastDistantComposites`):
 *
 * - A group that is fully opaque, unmasked, Normal-blend and non-knockout
 *   paints exactly where its parent would, so it is spliced into the parent.
 *   That leaves the parent one uninterrupted span instead of three, and costs
 *   the frame neither surfaces nor composite passes. Knockout parents are left
 *   alone: their children are the units that knock each other out, so splicing
 *   one would change the picture.
 * - A non-knockout group whose subtree is source-over only is marked isolated.
 *   No pixel moves - its backdrop cancels out of its own extraction either way
 *   - but the compositor can then accumulate it into a single surface whose
 *   own alpha is the group alpha, instead of a backdrop copy plus a separate
 *   alpha accumulator.
 * - Consecutive singleton Darken groups with the same exact vector RGB and
 *   upload format accumulate their paints into one isolated source, then Darken once.
 *   Coverage alpha still aggregates as source-over, including on translucent
 *   backdrops. Color overrides or differing LOD RGB disable this optimization.
 * - A singleton Darken paint whose uploaded RGB is black is plain source-over:
 *   min(backdrop RGB, 0) is zero for every backdrop, including partial alpha.
 *   Its otherwise ordinary wrapper can be spliced into its parent's span.
 *   A global tint that changes black disables this shortcut separately.
 *   A global tint that changes black disables this shortcut independently.
 *
 * A spliced child inherits its group's optional-content condition if it has no
 * condition of its own. A different child condition keeps the group intact:
 * both must hold, and a node has room for only one condition. Run conditions
 * are checked independently, so they do not prevent this inheritance.
 */
export function normalizeScenePaintGraph(scene: VectorScene, colorBatchingEnabled = true,
  blackDarkenSourceOverEnabled = true): readonly ScenePaintNode[] {
  if (!scene.paintGraph) return [];
  const cache = !colorBatchingEnabled ? normalizedGraphsWithoutColorBatching
    : blackDarkenSourceOverEnabled ? normalizedGraphs : normalizedGraphsWithoutBlackSourceOver;
  const cached = cache.get(scene);
  if (cached) return cached;
  const colors = new Map<number, readonly number[] | null>();
  const colorOf = (runIndex: number): readonly number[] | null => {
    if (!colors.has(runIndex)) colors.set(runIndex, uniformDrawColor(scene, runIndex));
    return colors.get(runIndex)!;
  };
  const rewrite = (nodes: readonly ScenePaintNode[], depth: number, knockoutParent: boolean,
    knockoutAncestor: boolean): ScenePaintNode[] => {
    const result: ScenePaintNode[] = [];
    let previousBatch: { group: ScenePaintGroup; kind: string; color: readonly number[]; copied: boolean } | null = null;
    const append = (node: ScenePaintNode): void => {
      const child = node.kind === "group" && node.children.length === 1 ? node.children[0] : null;
      const run = child?.kind === "draw" ? scene.drawRuns?.[child.runIndex] : null;
      const color = colorBatchingEnabled && !knockoutAncestor && node.kind === "group" &&
        node.alpha === 1 && !node.softMask && !node.knockout && node.blendMode === "Darken" &&
        child?.kind === "draw" ? colorOf(child.runIndex) : null;
      if (color && run && node.kind === "group") {
        // Stroke/fill shaders share float RGB and vector tint. Text has its
        // own byte upload and appearance controls, so retains its boundaries.
        const kind = run.kind === "text" ? "text" : "vector";
        if (previousBatch && previousBatch.kind === kind &&
            previousBatch.group.optionalContent === node.optionalContent &&
            previousBatch.group.alphaIsShape === node.alphaIsShape &&
            color.every((value, index) => value === previousBatch!.color[index])) {
          // Equal-RGB Darken paints aggregate alpha just like source-over,
          // even over a translucent backdrop. Accumulate their source once,
          // then Darken once, retaining every paint's own clip and visibility.
          if (!previousBatch.copied) {
            previousBatch.group = { ...previousBatch.group, children: [...previousBatch.group.children] };
            result[result.length - 1] = previousBatch.group;
            previousBatch.copied = true;
          }
          previousBatch.group.children.push(child!);
          return;
        }
        previousBatch = { group: node, kind, color, copied: false };
      } else previousBatch = null;
      result.push(node);
    };
    for (const node of nodes) {
      if (node.kind !== "group") { append(node); continue; }
      const sourceOverOnly = !node.knockout && paintsSourceOverOnly(scene, node.children, 0);
      const children = rewrite(node.children, depth + 1, node.knockout, knockoutAncestor || node.knockout);
      const blackSourceOver = colorBatchingEnabled && blackDarkenSourceOverEnabled && !knockoutAncestor &&
        node.blendMode === "Darken" && children.length === 1 && children[0].kind === "draw" &&
        colorOf(children[0].runIndex)?.every(value => value === 0);
      if (!knockoutParent && node.alpha === 1 && !node.softMask &&
          !node.knockout && (node.blendMode === "Normal" || blackSourceOver) && (!node.isolated || sourceOverOnly) &&
          (node.optionalContent === undefined || children.every(child =>
            child.optionalContent === undefined || child.optionalContent === node.optionalContent))) {
        for (const child of children) append(node.optionalContent !== undefined && child.optionalContent === undefined
          ? { ...child, optionalContent: node.optionalContent } : child);
        continue;
      }
      const softMask = node.softMask
        ? { ...node.softMask, children: rewrite(node.softMask.children, depth + 1, false, false) } : undefined;
      append({ ...node, children, softMask, isolated: node.isolated || sourceOverOnly });
    }
    return result;
  };
  const roots = hoistPastDistantComposites(scene, rewrite(scene.paintGraph.roots, 0, false, false));
  cache.set(scene, roots);
  return roots;
}

/**
 * Whether every group among these nodes admits Vector LOD overview levels:
 * opaque, unmasked, non-knockout Normal or isolated Darken, in a scene whose
 * paints carry no blend mode of their own. Overview levels merge strokes by
 * source adjacency across paints, so they also need the graph in source order
 * (see `strokeLodOverviewAllowed`).
 */
export function paintsAdmitStrokeOverview(scene: VectorScene, nodes: readonly ScenePaintNode[]): boolean {
  if (scene.drawRuns?.some(run => run.blendMode)) return false;
  const visit = (list: readonly ScenePaintNode[]): boolean => list.every(node => node.kind !== "group" ||
    (node.alpha === 1 && !node.knockout && !node.softMask &&
      (node.blendMode === "Normal" || (node.blendMode === "Darken" && node.isolated)) && visit(node.children)));
  return visit(nodes);
}

const runExtents = new WeakMap<VectorScene, Float64Array | null>();

/**
 * Four bounds per canonical draw run, from the geometry the culler tests, and
 * NaN for a paint whose extent cannot be measured. null when the scene cannot
 * be measured at all - a synthetic one without the geometry stores, above all.
 */
function sceneRunExtents(scene: VectorScene): Float64Array | null {
  if (runExtents.has(scene)) return runExtents.get(scene)!;
  const runs = scene.drawRuns ?? [];
  let result: Float64Array | null;
  try {
    const culler = new VectorDrawRunCuller(scene);
    const box = [0, 0, 0, 0];
    result = new Float64Array(runs.length * 4);
    for (let index = 0; index < runs.length; index++) {
      try { culler.getBounds(index, 0, box); } catch { box.fill(NaN); }
      if (box.some(value => Number.isNaN(value))) box.fill(NaN);
      result.set(box, index * 4);
    }
  } catch { result = null; }
  runExtents.set(scene, result);
  return result;
}

/**
 * Moves root paints of a multi-page document ahead of the root composites they
 * cannot reach, so the source-over paints between composites on different
 * pages share one span and one set of batched draws instead of a set per span.
 *
 * Every root group and every paint with its own blend mode is a composite: it
 * ends the compositor's span, and nothing before or after it may cross it.
 * Composites keep their order, and so do the plain paints, each of which goes
 * to the earliest span after every composite and every plain paint of its page
 * group that came before it in the source. A page group is the scheduler's:
 * pages whose paint extents, padded by its minification margin, meet. A paint
 * therefore only moves ahead of composites whose padded extents it cannot
 * meet, which leaves every pixel as it was while the largest page is at least
 * MIN_RESOLVED_PAGE_PIXELS long; below that, the paints that commute are those
 * the scheduler itself already lets commute (see `paintOrderMarginLimit`). An
 * extent that cannot be measured keeps everything after it in place.
 *
 * Adjacent stroke runs with consecutive strokes stay together, since Vector
 * LOD may have merged strokes across them (see `strokePaintGroups`). Scenes
 * that admit Vector LOD overview levels keep their order, since those levels
 * merge strokes regardless of paint (see `paintsAdmitStrokeOverview`).
 */
function hoistPastDistantComposites(scene: VectorScene, roots: ScenePaintNode[]): ScenePaintNode[] {
  const runs = scene.drawRuns, rects = scene.pageRects;
  const pages = (rects?.length ?? 0) / 4;
  if (!runs || pages < 2 || !Number.isInteger(pages) || !rects.every(Number.isFinite)) return roots;
  const margin = paintOrderMarginLimit(scene);
  if (!Number.isFinite(margin)) return roots;
  const retainedRuns = new Map<number, number>();
  runs.forEach((run, index) => { if (run.kind === "raster" && run.count === 1) retainedRuns.set(run.first, index); });
  const leafRun = (node: ScenePaintNode): number | undefined =>
    node.kind === "draw" ? node.runIndex : node.kind === "retained" ? retainedRuns.get(node.rasterIndex) : undefined;
  const composite = (node: ScenePaintNode): boolean => node.kind === "group" || !!runs[leafRun(node) ?? -1]?.blendMode;
  if (!roots.some(composite) || paintsAdmitStrokeOverview(scene, roots)) return roots;
  const extents = sceneRunExtents(scene);
  if (!extents) return roots;
  // Each root's page, by the center of its padded extent, as the scheduler
  // assigns paints; UNMEASURED and EMPTY otherwise. The page is only a
  // partitioning hint: its group's extent includes every root assigned to it.
  const UNMEASURED = -1, EMPTY = -2;
  const pageOf = new Int32Array(roots.length);
  const pageBounds = new Float64Array(pages * 4);
  for (let page = 0; page < pages; page++) pageBounds.set([Infinity, Infinity, -Infinity, -Infinity], page * 4);
  const tree = new PageTree(rects, Uint32Array.from({ length: pages }, (_, page) => page));
  const box = [0, 0, 0, 0];
  roots.forEach((node, index) => {
    box[0] = box[1] = Infinity; box[2] = box[3] = -Infinity;
    let measured = true;
    const include = (run: number | undefined): void => {
      if (run === undefined || run >= runs.length) return;
      const offset = run * 4;
      if (Number.isNaN(extents[offset])) { measured = false; return; }
      box[0] = Math.min(box[0], extents[offset]); box[1] = Math.min(box[1], extents[offset + 1]);
      box[2] = Math.max(box[2], extents[offset + 2]); box[3] = Math.max(box[3], extents[offset + 3]);
    };
    // A group composites within its own paints' extent; its soft mask can
    // only take coverage away, as in scenePaintNodeBounds.
    const visit = (nodes: readonly ScenePaintNode[]): void => {
      for (const child of nodes) { if (child.kind === "group") visit(child.children); else include(leafRun(child)); }
    };
    if (node.kind === "group") visit(node.children); else include(leafRun(node));
    if (!measured) { pageOf[index] = UNMEASURED; return; }
    // Test for emptiness after padding. A hairline just outside its clip
    // can still cover pixels inside it and must respect nearby composites.
    box[0] -= margin; box[1] -= margin;
    box[2] += margin; box[3] += margin;
    if (!(box[0] <= box[2] && box[1] <= box[3])) { pageOf[index] = EMPTY; return; }
    const page = tree.nearest((box[0] + box[2]) * 0.5, (box[1] + box[3]) * 0.5), offset = page * 4;
    pageOf[index] = page;
    pageBounds[offset] = Math.min(pageBounds[offset], box[0]);
    pageBounds[offset + 1] = Math.min(pageBounds[offset + 1], box[1]);
    pageBounds[offset + 2] = Math.max(pageBounds[offset + 2], box[2]);
    pageBounds[offset + 3] = Math.max(pageBounds[offset + 3], box[3]);
  });
  const groups = new Int32Array(pages);
  groupPagesByExtent(pageBounds, groups);
  // spans[i] holds the plain roots painted after composites[i - 1].
  const spans: ScenePaintNode[][] = [[]], composites: ScenePaintNode[] = [];
  // The earliest span each page group's next plain root may join, and the one
  // every root must join once a root without a measurable extent was placed.
  const earliest = new Int32Array(pages);
  let floor = 0;
  let unit: number[] = [];
  const place = (): void => {
    if (!unit.length) return;
    let span = floor;
    for (const index of unit) {
      const page = pageOf[index];
      span = Math.max(span, page === UNMEASURED ? spans.length - 1 : page >= 0 ? earliest[groups[page]] : 0);
    }
    for (const index of unit) {
      spans[span].push(roots[index]);
      const page = pageOf[index];
      if (page === UNMEASURED) floor = span;
      else if (page >= 0) earliest[groups[page]] = span;
    }
    unit = [];
  };
  const glued = (previous: ScenePaintNode, next: ScenePaintNode): boolean => {
    if (previous.kind !== "draw" || next.kind !== "draw" || next.runIndex !== previous.runIndex + 1) return false;
    const first = runs[previous.runIndex], second = runs[next.runIndex];
    return first.kind === "stroke" && second.kind === "stroke" && first.first + first.count === second.first;
  };
  roots.forEach((node, index) => {
    if (composite(node)) {
      place();
      composites.push(node);
      spans.push([]);
      const page = pageOf[index];
      if (page === UNMEASURED) floor = spans.length - 1;
      else if (page >= 0) earliest[groups[page]] = spans.length - 1;
      return;
    }
    if (unit.length && !glued(roots[unit[unit.length - 1]], node)) place();
    unit.push(index);
  });
  place();
  const result: ScenePaintNode[] = [];
  spans.forEach((span, index) => {
    for (const node of span) result.push(node);
    if (index < composites.length) result.push(composites[index]);
  });
  return result.every((node, index) => node === roots[index]) ? roots : result;
}

const spanSegments = new WeakMap<VectorScene, Uint32Array>();
const spanSegmentsWithoutColorBatching = new WeakMap<VectorScene, Uint32Array>();
const spanSegmentsWithoutBlackSourceOver = new WeakMap<VectorScene, Uint32Array>();

/**
 * The span each canonical draw run paints in, numbered in graph order.
 *
 * The compositor submits an uninterrupted stretch of Normal source-over paints
 * as one span, onto one surface, and breaks that stretch at every group
 * boundary and at every paint carrying its own blend mode. Within a span the
 * paints compose onto the same surface with nothing in between, so reordering
 * them is exactly as safe as reordering paints on a page without transparency
 * groups at all; across spans it is not, because a composite intervenes.
 *
 * Numbering is monotonic in graph order, so the spans the compositor actually
 * submits - which can be coarser, where an empty group left no composite
 * between two stretches - always cover a contiguous range of these ids. Extra
 * boundaries only cost batching, never correctness, so list starts and group
 * edges each take one rather than being computed exactly.
 */
export function scenePaintSpanSegments(scene: VectorScene, colorBatchingEnabled = true,
  blackDarkenSourceOverEnabled = true): Uint32Array | null {
  if (!scene.paintGraph || !scene.drawRuns) return null;
  const cache = !colorBatchingEnabled ? spanSegmentsWithoutColorBatching
    : blackDarkenSourceOverEnabled ? spanSegments : spanSegmentsWithoutBlackSourceOver;
  const cached = cache.get(scene);
  if (cached) return cached;
  const runs = scene.drawRuns;
  const segments = new Uint32Array(runs.length);
  const retainedRuns = new Map<number, number>();
  runs.forEach((run, index) => { if (run.kind === "raster" && run.count === 1) retainedRuns.set(run.first, index); });
  let current = 0;
  const visit = (nodes: readonly ScenePaintNode[], depth: number, knockout = false): void => {
    current++;
    for (const node of nodes) {
      if (node.kind === "group") {
        current++;
        // A soft mask renders into a surface of its own, so where it falls
        // relative to the group's paints is free; both this walk and the
        // compositor take it first, which is also its place in the source.
        if (node.softMask) visit(node.softMask.children, depth + 1);
        visit(node.children, depth + 1, node.knockout);
        current++;
        continue;
      }
      const index = node.kind === "draw" ? node.runIndex : retainedRuns.get(node.rasterIndex);
      if (index === undefined || index >= runs.length) continue;
      // A blend mode composites each object on its own, so such a paint shares
      // its span with nothing either side of it.
      if (knockout || runs[index].blendMode) { current++; segments[index] = current; current++; }
      else segments[index] = current;
    }
    current++;
  };
  visit(normalizeScenePaintGraph(scene, colorBatchingEnabled, blackDarkenSourceOverEnabled), 0);
  cache.set(scene, segments);
  return segments;
}

/**
 * Whether the normalized graph visits each run at most once, and the runs of
 * each span in source order: the order batch builders and the scheduler take
 * paints in (see `orderRunsBySpan`). A moved root paint only changes which span
 * a paint joins, never the order within one, so two runs that are adjacent in
 * source order and share a span are also adjacent in the graph. With
 * `complete`, every run must be visited. Public graphs may visit runs in any
 * order and fail this.
 */
export function scenePaintGraphSpanOrdered(scene: VectorScene, complete = false, colorBatchingEnabled = true,
  blackDarkenSourceOverEnabled = true): boolean {
  const segments = scenePaintSpanSegments(scene, colorBatchingEnabled, blackDarkenSourceOverEnabled);
  if (!segments) return false;
  const runs = scene.drawRuns!;
  const retainedRuns = new Map<number, number>();
  runs.forEach((run, index) => { if (run.kind === "raster" && run.count === 1) retainedRuns.set(run.first, index); });
  const seen = new Uint8Array(runs.length);
  let previous = -1, visited = 0;
  const visit = (nodes: readonly ScenePaintNode[]): boolean => {
    for (const node of nodes) {
      if (node.kind === "group") {
        if ((node.softMask && !visit(node.softMask.children)) || !visit(node.children)) return false;
        continue;
      }
      const index = node.kind === "draw" ? node.runIndex : retainedRuns.get(node.rasterIndex);
      if (index === undefined || index >= runs.length || seen[index]) return false;
      // Span ids never fall along the walk, so equal ids are one stretch.
      if (previous >= 0 && segments[index] === segments[previous] && index < previous) return false;
      seen[index] = 1; previous = index; visited++;
    }
    return true;
  };
  return visit(normalizeScenePaintGraph(scene, colorBatchingEnabled, blackDarkenSourceOverEnabled)) &&
    (!complete || visited === runs.length);
}

export interface ScenePaintExtents {
  /** Per node list the compositor renders as a unit. */
  nodes: Map<readonly ScenePaintNode[], Bounds>;
  /** Four values per canonical draw run, or null when the scene cannot be measured. */
  runs: Float64Array | null;
}
const nodeBounds = new WeakMap<VectorScene, ScenePaintExtents>();
const nodeBoundsWithoutColorBatching = new WeakMap<VectorScene, ScenePaintExtents>();
const nodeBoundsWithoutBlackSourceOver = new WeakMap<VectorScene, ScenePaintExtents>();
const UNBOUNDED: Bounds = { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };

/**
 * The world extent each node list paints into, for every list the compositor
 * renders as a unit: the normalized roots, each group's children and each soft
 * mask's contents.
 *
 * A group composites onto its parent through a surface that is transparent
 * everywhere its own paints do not reach, so every pass that carries it only
 * has to touch this rectangle. Transparency groups in ordinary documents cover
 * a logo or a shadow, not a page, which is what makes bounding them worth the
 * lookup. A paint whose extent is unknown reports an unbounded rectangle, so a
 * group containing one is never restricted.
 */
export function scenePaintNodeBounds(scene: VectorScene, colorBatchingEnabled = true,
  blackDarkenSourceOverEnabled = true): ScenePaintExtents {
  const cache = !colorBatchingEnabled ? nodeBoundsWithoutColorBatching
    : blackDarkenSourceOverEnabled ? nodeBounds : nodeBoundsWithoutBlackSourceOver;
  const cached = cache.get(scene);
  if (cached) return cached;
  const result: ScenePaintExtents = { nodes: new Map<readonly ScenePaintNode[], Bounds>(), runs: null };
  const runs = scene.drawRuns;
  if (!runs || !scene.paintGraph) { cache.set(scene, result); return result; }
  // Bounds are only ever an optimization, so a scene this cannot measure -
  // a synthetic one without the geometry stores, above all - simply reports
  // nothing and every pass covers its whole surface, as it always did.
  const measured = sceneRunExtents(scene);
  if (!measured) { cache.set(scene, result); return result; }
  const perRun = new Float64Array(runs.length * 4);
  const retainedRuns = new Map<number, number>();
  runs.forEach((run, index) => { if (run.kind === "raster" && run.count === 1) retainedRuns.set(run.first, index); });
  const visit = (nodes: readonly ScenePaintNode[], depth: number): Bounds => {
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const include = (other: Bounds): void => {
      bounds.minX = Math.min(bounds.minX, other.minX); bounds.minY = Math.min(bounds.minY, other.minY);
      bounds.maxX = Math.max(bounds.maxX, other.maxX); bounds.maxY = Math.max(bounds.maxY, other.maxY);
    };
    for (const node of nodes) {
      if (node.kind === "group") {
        // A mask is its own surface with its own extent, and never widens the
        // group: it can only take coverage away.
        if (node.softMask) visit(node.softMask.children, depth + 1);
        include(visit(node.children, depth + 1));
        continue;
      }
      const index = node.kind === "draw" ? node.runIndex : retainedRuns.get(node.rasterIndex);
      if (index === undefined || index >= runs.length) continue;
      const box = measured.subarray(index * 4, index * 4 + 4);
      if (Number.isNaN(box[0])) { include(UNBOUNDED); continue; }
      perRun.set(box, index * 4);
      include({ minX: box[0], minY: box[1], maxX: box[2], maxY: box[3] });
    }
    result.nodes.set(nodes, bounds);
    return bounds;
  };
  perRun.fill(Infinity);
  visit(normalizeScenePaintGraph(scene, colorBatchingEnabled, blackDarkenSourceOverEnabled), 0);
  result.runs = perRun;
  cache.set(scene, result);
  return result;
}
