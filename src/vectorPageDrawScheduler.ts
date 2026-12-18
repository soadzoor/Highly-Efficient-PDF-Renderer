import type { VectorScene } from "./pdfVectorExtractor";
import { strictPaintOrdering } from "./paintOrdering";
import type { TextLodBuildData } from "./textGreekLod";
import { VectorDrawRunCuller } from "./vectorDrawRunCulling";
import type { StrokeRecords } from "./strokeRecords";

const kinds = ["stroke", "fill", "text", "raster", "gradient-fill", "gradient-stroke"] as const;
const PAINT_LOOKAHEAD = 128;
// Dense interleaved drawings otherwise exhaust the search halfway through the
// page. This remains a linear work bound; it is paid only when replanning.
const PAINT_CHECKS_PER_RUN = 128;
// A source-wide schedule avoids replanning whenever a new paint enters the view.
// Small scenes retain subset scheduling, where its cost and draw count are low.
const FULL_SCHEDULE_MIN_RUNS = 1024;
// Large visibility changes should regroup draws instead of retaining a sparse schedule.
const MIN_CACHED_PAINT_FRACTION = 0.875;
// Coverage margins are a screen-space quantity, so minifying grows them without
// bound in page units. Once the largest page is shorter than this on screen,
// every paint's margin spans a noticeable share of it, the dependency graph
// saturates, and the schedule degenerates to one draw per source paint for a
// thumbnail-sized image. Holding the margin where it stands at this size keeps
// the test discriminating: it stays exact above it, and below it only lets
// paints commute that are within a fraction of a pixel of each other anyway.
const MIN_RESOLVED_PAGE_PIXELS = 256;
// Holding the margin trades exact order between those neighbours for draw
// calls, which only pays on a page carrying far more paints than a minified
// view can resolve. Smaller scenes are already cheap to draw in source order.
const MIN_CLAMPED_PAINTS = 1024;
// Pages per page-tree leaf; deeper trees only add node visits for few pages.
const PAGE_TREE_LEAF = 4;

/** Interleave independent paint streams; overlapping streams retain source order. */
export class VectorPageDrawScheduler {
  independentGroups = 1;
  /** True while minification holds the coverage margin at its page-relative bound. */
  paintOrderApproximated = false;
  private readonly bounds: VectorDrawRunCuller;
  private readonly pageForRun: Uint32Array;
  private readonly kindForRun: Uint8Array;
  private readonly colorForRun: Int32Array;
  private readonly components: Int32Array;
  private readonly pageBounds: Float64Array;
  private readonly paintBounds: Float64Array;
  private readonly heads: Int32Array;
  private readonly tails: Int32Array;
  private readonly next: Int32Array;
  private readonly ordered: number[] = [];
  /** Page groups holding paints of the span being interleaved. */
  private readonly touchedGroups: number[] = [];
  /** Per kind, the groups whose next paint has that kind. */
  private readonly kindGroups: number[][] = kinds.map(() => []);
  private readonly compacted: number[] = [];
  private readonly colorGrouped: number[] = [];
  private readonly skipped = new Int32Array(PAINT_LOOKAHEAD);
  private readonly previousPaints: Uint32Array;
  private readonly selectedPaints: Uint8Array;
  private readonly allPaints: readonly number[] | null;
  private readonly filtered: number[] = [];
  private readonly segmentRuns: number[] = [];
  private readonly segments: Uint32Array | null;
  private readonly independentPages: boolean;
  private readonly paddingLimit: number;
  private readonly strict: boolean;
  private previousPaintCount = -1;
  private scheduleDirty = true;
  private padding = NaN;
  private enabled = false;
  private colorCommutationEnabled = true;
  private textLodData: TextLodBuildData | null = null;

  /**
   * `segments` restricts reordering to paints that share a compositor span; see
   * scenePaintSpanSegments. Omitting it schedules the document as one span.
   * `independentPageRuns` is only valid when the caller separately proves that
   * pages cannot paint over one another (or supplies an opaque depth pass).
   */
  static create(scene: VectorScene, strokes: StrokeRecords, sourceRuns: Uint32Array,
    segments: Uint32Array | null = null, independentPageRuns: Uint16Array | null = null): VectorPageDrawScheduler | null {
    // Reject invalid layouts and scenes that carry draw runs but no page
    // rectangles. Page lookups use a page tree, so page count needs no bound.
    const pages = (scene.pageRects?.length ?? 0) / 4;
    if (!scene.drawRuns || pages < 1 || !Number.isInteger(pages) ||
        !scene.pageRects.every(Number.isFinite)) return null;
    if (segments && segments.length !== scene.drawRuns.length) return null;
    if (independentPageRuns && (independentPageRuns.length !== scene.drawRuns.length || independentPageRuns.some(page => page >= pages))) return null;
    return new VectorPageDrawScheduler(scene, strokes, sourceRuns, segments, independentPageRuns);
  }

  private constructor(scene: VectorScene, strokes: StrokeRecords, sourceRuns: Uint32Array, segments: Uint32Array | null, independentPageRuns: Uint16Array | null) {
    const runs = scene.drawRuns!;
    const pages = scene.pageRects.length / 4;
    this.segments = segments;
    this.independentPages = independentPageRuns !== null;
    this.bounds = new VectorDrawRunCuller(scene, { records: strokes, sourceRuns });
    this.pageForRun = new Uint32Array(runs.length);
    this.kindForRun = new Uint8Array(runs.length);
    this.colorForRun = uniformPaintColors(scene, strokes, sourceRuns);
    this.components = new Int32Array(pages);
    this.pageBounds = new Float64Array(pages * 4);
    this.paintBounds = new Float64Array(runs.length * 4);
    // Interleaving resets only the groups a span touched.
    this.heads = new Int32Array(pages).fill(-1);
    this.tails = new Int32Array(pages).fill(-1);
    this.next = new Int32Array(runs.length);
    this.previousPaints = new Uint32Array(runs.length);
    this.selectedPaints = new Uint8Array(runs.length);
    this.allPaints = runs.length >= FULL_SCHEDULE_MIN_RUNS
      ? [...orderRunsBySpan(Array.from({ length: runs.length }, (_, index) => index), segments)] : null;
    this.paddingLimit = paintOrderMarginLimit(scene);
    this.strict = strictPaintOrdering(scene);
    const box = [0, 0, 0, 0];
    const pageTree = independentPageRuns ? null : new PageTree(scene.pageRects, identityPages(pages));
    runs.forEach((run, index) => {
      this.kindForRun[index] = kinds.indexOf(run.kind);
      if (independentPageRuns) { this.pageForRun[index] = independentPageRuns[index]; return; }
      this.bounds.getBounds(index, 0, box);
      // Page proximity is only a partitioning hint. Safety comes from the
      // actual paint bounds below, including content outside the page rect.
      this.pageForRun[index] = pageTree!.nearest((box[0] + box[2]) * 0.5, (box[1] + box[3]) * 0.5);
    });
  }

  /** Include dormant coarse coverage so exact/coarse switches share a safe schedule. */
  includeTextLod(data: TextLodBuildData): void {
    if (this.textLodData === data) return;
    this.textLodData = data;
    this.bounds.includeTextLod(data);
    // updateScale must refresh paint/page bounds even in the same AA bucket.
    this.padding = NaN;
    this.scheduleDirty = true;
  }

  /** Temporary primitive colors can invalidate source-color equivalence. */
  setColorCommutationEnabled(enabled: boolean): boolean {
    if (this.colorCommutationEnabled === enabled) return false;
    this.colorCommutationEnabled = enabled;
    this.scheduleDirty = true;
    return true;
  }

  /** null disables reordering for projections without a conservative pixel scale. */
  updateScale(unitsPerPixel: number | null): boolean {
    if (unitsPerPixel === null || !Number.isFinite(unitsPerPixel) || unitsPerPixel <= 0) {
      const changed = this.enabled;
      this.enabled = false;
      this.independentGroups = 1;
      this.paintOrderApproximated = false;
      return changed;
    }
    // A power-of-two upper bound avoids rebuilding the dependency partition
    // on every animated zoom step. Keep four pixels for the fallback kinds;
    // ordinary vector paints use their shader-specific coverage bounds below.
    const pixelPadding = Math.max(0.001, 4 * 2 ** Math.ceil(Math.log2(Math.max(1e-6, unitsPerPixel))));
    // Minification past a thumbnail otherwise fences every paint against every
    // other one, which costs a draw call per source paint and buys ordering
    // the page no longer has the pixels to show.
    const padding = Math.min(pixelPadding, this.paddingLimit);
    this.paintOrderApproximated = padding < pixelPadding;
    if (this.enabled && padding === this.padding) return false;
    this.enabled = true;
    this.padding = padding;
    this.scheduleDirty = true;
    const pages = this.components.length;
    for (let page = 0; page < pages; page++) this.pageBounds.set([Infinity, Infinity, -Infinity, -Infinity], page * 4);
    const box = [0, 0, 0, 0];
    for (let run = 0; run < this.pageForRun.length; run++) {
      const kind = this.kindForRun[run];
      // Stroke bounds already include source widths. Native fragment coverage
      // reaches another 1px, or 1.5px for device hairlines; 2px contains both.
      // Fill/text vertices stay within their source/transformed-glyph quads:
      // retain an extra half pixel instead of expanding them by stroke AA.
      // This changes dependency tests only, never rendered geometry or AA.
      const coveragePadding = Math.max(0.001, padding * (kind === 0 ? 0.5 : kind < 3 ? 0.125 : 1));
      // Strokes, fills and text sample clips at the pixel centre even when
      // their geometry is antialiased. Images use a 4x4 grid within the
      // pixel. Gradients retain the conservative fallback margin.
      const clipPadding = !this.strict || kind < 3 ? 0 : kind === 3 ? padding * 0.125 : coveragePadding;
      this.bounds.getBounds(run, coveragePadding, box, clipPadding);
      if (box.some(Number.isNaN)) box.splice(0, 4, -Infinity, -Infinity, Infinity, Infinity);
      this.paintBounds.set(box, run * 4);
      if (box[0] > box[2] || box[1] > box[3]) continue;
      const offset = this.pageForRun[run] * 4;
      this.pageBounds[offset] = Math.min(this.pageBounds[offset], box[0]);
      this.pageBounds[offset + 1] = Math.min(this.pageBounds[offset + 1], box[1]);
      this.pageBounds[offset + 2] = Math.max(this.pageBounds[offset + 2], box[2]);
      this.pageBounds[offset + 3] = Math.max(this.pageBounds[offset + 3], box[3]);
    }
    this.independentGroups = groupPagesByExtent(this.pageBounds, this.components, !this.independentPages);
    // Within-page swaps depend on paint extents even when page groups stay
    // unchanged. Replan once per AA bucket, including when zooming back in.
    return true;
  }

  schedule(runs: readonly number[]): readonly number[] {
    if (!this.enabled) return runs;
    if (this.allPaints) {
      // Removing paints from a valid order preserves every dependency, including
      // when hidden layers or previously culled paints become visible again.
      // Bounds include all LOD levels, so only AA scale and color overrides
      // invalidate this template, not viewport membership or selected stroke IDs.
      if (this.scheduleDirty) {
        this.scheduleDirty = false;
        this.schedulePaints(this.allPaints);
      }
      return runs.length === this.allPaints.length ? this.compacted : this.filterSchedule(runs);
    }
    // Dependency bounds include every LOD level, so changing primitive IDs
    // within the same paints does not invalidate this order.
    if (!this.scheduleDirty && runs.length <= this.previousPaintCount &&
        runs.length >= this.previousPaintCount * MIN_CACHED_PAINT_FRACTION) {
      let cursor = 0;
      for (let index = 0; index < this.previousPaintCount && cursor < runs.length; index++) {
        if (runs[cursor] === this.previousPaints[index]) cursor++;
      }
      // Removing paints from a valid schedule preserves every overlap dependency
      // and cannot increase its draw count. Keep the original template so paints
      // that reenter the view can reuse it too; new paints still require scheduling.
      if (cursor === runs.length) {
        if (runs.length === this.previousPaintCount) return this.compacted;
        return this.filterSchedule(runs);
      }
    }
    this.previousPaints.set(runs);
    this.previousPaintCount = runs.length;
    this.scheduleDirty = false;
    return this.schedulePaints(runs);
  }

  private filterSchedule(runs: readonly number[]): readonly number[] {
    this.selectedPaints.fill(0);
    for (const run of runs) this.selectedPaints[run] = 1;
    this.filtered.length = 0;
    for (const run of this.compacted) if (this.selectedPaints[run]) this.filtered.push(run);
    return this.filtered;
  }

  private schedulePaints(paints: readonly number[]): readonly number[] {
    this.compacted.length = 0;
    if (!this.segments) { this.appendSchedule(paints); return this.compacted; }
    // Paints in different spans have a composite between them, so only paints
    // sharing one may be reordered. Segment ids rise along the graph, which
    // visits each span's paints in source order; a paint the graph moved ahead
    // of a composite it cannot reach sits in an earlier span than source order
    // implies, so the list is taken in span order, where equal ids are adjacent.
    const runs = orderRunsBySpan(paints, this.segments);
    for (let first = 0; first < runs.length;) {
      const segment = this.segments[runs[first]];
      this.segmentRuns.length = 0;
      while (first < runs.length && this.segments[runs[first]] === segment) this.segmentRuns.push(runs[first++]);
      this.appendSchedule(this.segmentRuns);
    }
    return this.compacted;
  }

  private appendSchedule(runs: readonly number[]): void {
    this.appendCompacted(this.independentGroups <= 1 ? runs : this.interleave(runs));
  }

  /**
   * Each round takes the kind that the most groups' next paints share, the
   * lowest kind on a tie, and drains those groups in group order up to their
   * next paint of another kind. Groups wait in a list per kind of their next
   * paint, so a round visits only the groups it drains, and a span resets only
   * the groups it touched: the work follows the span, not the page count.
   */
  private interleave(runs: readonly number[]): readonly number[] {
    const touched = this.touchedGroups, waiting = this.kindGroups;
    this.ordered.length = touched.length = 0;
    for (const run of runs) {
      const group = this.components[this.pageForRun[run]];
      if (this.tails[group] < 0) { this.heads[group] = run; touched.push(group); }
      else this.next[this.tails[group]] = run;
      this.tails[group] = run;
      this.next[run] = -1;
    }
    for (const group of touched) waiting[this.kindForRun[this.heads[group]]].push(group);
    while (this.ordered.length < runs.length) {
      let kind = 0;
      for (let index = 1; index < waiting.length; index++) if (waiting[index].length > waiting[kind].length) kind = index;
      // Drained groups move to another kind's list, never back onto this one.
      const draining = waiting[kind].sort((a, b) => a - b);
      for (const group of draining) {
        let head = this.heads[group];
        while (head >= 0 && this.kindForRun[head] === kind) {
          this.ordered.push(head); head = this.next[head];
        }
        this.heads[group] = head;
        if (head >= 0) waiting[this.kindForRun[head]].push(group);
      }
      draining.length = 0;
    }
    for (const group of touched) this.heads[group] = this.tails[group] = -1;
    return this.ordered;
  }

  /** Disjoint paints and equal-RGB Normal paints commute under source-over. */
  private appendCompacted(runs: readonly number[]): void {
    if (this.colorCommutationEnabled) runs = this.groupUniformColors(runs);
    for (let index = 0; index < runs.length; index++) this.next[runs[index]] = runs[index + 1] ?? -1;
    let head = runs[0] ?? -1;
    // Bound rebuild work when a document has many mutually overlapping paints.
    let checksLeft = Math.max(8192, runs.length * PAINT_CHECKS_PER_RUN);
    while (head >= 0) {
      const kind = this.kindForRun[head];
      this.compacted.push(head);
      head = this.next[head];
      // Images/gradients use separate GPU resources and cannot share a draw.
      if (kind >= 3) continue;
      let cursor = head, previous = -1, skippedCount = 0;
      while (cursor >= 0 && skippedCount < PAINT_LOOKAHEAD && checksLeft > 0) {
        const following = this.next[cursor];
        let movable = this.kindForRun[cursor] === kind;
        if (movable) {
          for (let index = 0; index < skippedCount; index++) {
            if (checksLeft-- <= 0 || this.dependsOn(cursor, this.skipped[index])) { movable = false; break; }
          }
        }
        if (movable) {
          this.compacted.push(cursor);
          if (previous < 0) head = following;
          else this.next[previous] = following;
        } else {
          this.skipped[skippedCount++] = cursor;
          previous = cursor;
        }
        cursor = following;
      }
    }
  }

  /** Long monochrome drawing spans need linear grouping, not bounded swaps. */
  private groupUniformColors(runs: readonly number[]): readonly number[] {
    this.colorGrouped.length = 0;
    for (let first = 0; first < runs.length;) {
      const color = this.colorForRun[runs[first]];
      let end = first + 1;
      if (color > 0) while (end < runs.length && this.colorForRun[runs[end]] === color) end++;
      if (end === first + 1) this.colorGrouped.push(runs[first]);
      else {
        // At most three passes through a span. Keep each kind's canonical
        // order and leave different colors, blends and images as barriers.
        for (let kind = 0; kind < 3; kind++) {
          for (let index = first; index < end; index++) {
            const run = runs[index];
            if (this.kindForRun[run] === kind) this.colorGrouped.push(run);
          }
        }
      }
      first = end;
    }
    return this.colorGrouped;
  }

  private dependsOn(first: number, second: number): boolean {
    // The Three page-table caller proves screen-space/depth independence every
    // frame. Original-layout proximity and AA margins cannot invalidate it.
    if (this.independentPages && this.pageForRun[first] !== this.pageForRun[second]) return false;
    // Alpha, antialiasing, and clipping change coverage, but equal RGB still
    // gives C * (a + b - a*b) over the same backdrop in either paint order.
    const color = this.colorForRun[first];
    if (this.colorCommutationEnabled && color > 0 && color === this.colorForRun[second]) return false;
    return this.overlaps(first, second);
  }

  private overlaps(first: number, second: number): boolean {
    const a = first * 4, b = second * 4, bounds = this.paintBounds;
    return !(bounds[a] > bounds[a + 2] || bounds[a + 1] > bounds[a + 3] ||
      bounds[b] > bounds[b + 2] || bounds[b + 1] > bounds[b + 3] ||
      bounds[a + 2] < bounds[b] || bounds[b + 2] < bounds[a] ||
      bounds[a + 3] < bounds[b + 1] || bounds[b + 3] < bounds[a + 1]);
  }
}

/**
 * A bounding volume hierarchy over page rectangles (four values per page).
 * Nearest-page and overlap queries descend only into nodes that can still
 * matter, so a book with thousands of pages costs about log(pages) per query
 * in a grid, a column or any other layout, instead of a scan over every page.
 */
export class PageTree {
  private readonly rects: ArrayLike<number>;
  private readonly order: Uint32Array;
  /** Four bounds per node, the union of every page below it. */
  private readonly boxes: number[] = [];
  /** Leaf pages are `order[starts[node]..ends[node])`. */
  private readonly starts: number[] = [];
  private readonly ends: number[] = [];
  /** Child nodes, or -1 for a leaf. */
  private readonly lefts: number[] = [];
  private readonly rights: number[] = [];
  private readonly stack: number[] = [];

  /** `pages` lists the rectangles to index; any others are ignored. */
  constructor(rects: ArrayLike<number>, pages: ArrayLike<number>) {
    this.rects = rects;
    this.order = Uint32Array.from(pages);
    const centers = new Float64Array(rects.length / 2);
    for (let index = 0; index < this.order.length; index++) {
      const page = this.order[index], offset = page * 4;
      const x = (rects[offset] + rects[offset + 2]) * 0.5, y = (rects[offset + 1] + rects[offset + 3]) * 0.5;
      // Infinite extents only steer the split, never the query results.
      centers[page * 2] = Number.isFinite(x) ? x : 0;
      centers[page * 2 + 1] = Number.isFinite(y) ? y : 0;
    }
    if (this.order.length) this.build(0, this.order.length, centers);
  }

  /**
   * The page a linear scan would pick: least squared distance from the point
   * to its rectangle, the lowest page on a tie, and page 0 when no distance
   * is finite. Node distances never exceed those of the pages below them, so
   * pruning a node that is strictly farther than the best page loses nothing.
   */
  nearest(x: number, y: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !this.order.length) return 0;
    let best = Infinity, found = 0;
    const stack = this.stack;
    stack.length = 0;
    stack.push(0);
    while (stack.length) {
      const node = stack.pop()!;
      if (squaredDistance(this.boxes, node * 4, x, y) > best) continue;
      const left = this.lefts[node];
      if (left < 0) {
        for (let index = this.starts[node]; index < this.ends[node]; index++) {
          const page = this.order[index], distance = squaredDistance(this.rects, page * 4, x, y);
          if (distance < best || distance === best && page < found) { best = distance; found = page; }
        }
        continue;
      }
      // The nearer child goes on top, so the farther one is usually pruned.
      const right = this.rights[node];
      if (squaredDistance(this.boxes, left * 4, x, y) <= squaredDistance(this.boxes, right * 4, x, y)) stack.push(right, left);
      else stack.push(left, right);
    }
    return found;
  }

  /** Visits every indexed page whose rectangle meets the box, edges included. */
  forEachOverlap(minX: number, minY: number, maxX: number, maxY: number, visit: (page: number) => void): void {
    if (!this.order.length) return;
    const stack = this.stack;
    stack.length = 0;
    stack.push(0);
    while (stack.length) {
      const node = stack.pop()!;
      if (!meets(this.boxes, node * 4, minX, minY, maxX, maxY)) continue;
      const left = this.lefts[node];
      if (left >= 0) { stack.push(this.rights[node], left); continue; }
      for (let index = this.starts[node]; index < this.ends[node]; index++) {
        const page = this.order[index];
        if (meets(this.rects, page * 4, minX, minY, maxX, maxY)) visit(page);
      }
    }
  }

  /** Splits at the median center along the wider spread of centers. */
  private build(start: number, end: number, centers: Float64Array): number {
    const node = this.starts.length;
    this.starts.push(start); this.ends.push(end); this.lefts.push(-1); this.rights.push(-1);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let lowX = Infinity, lowY = Infinity, highX = -Infinity, highY = -Infinity;
    for (let index = start; index < end; index++) {
      const page = this.order[index], offset = page * 4, rects = this.rects;
      minX = Math.min(minX, rects[offset]); minY = Math.min(minY, rects[offset + 1]);
      maxX = Math.max(maxX, rects[offset + 2]); maxY = Math.max(maxY, rects[offset + 3]);
      const x = centers[page * 2], y = centers[page * 2 + 1];
      lowX = Math.min(lowX, x); lowY = Math.min(lowY, y); highX = Math.max(highX, x); highY = Math.max(highY, y);
    }
    this.boxes.push(minX, minY, maxX, maxY);
    if (end - start <= PAGE_TREE_LEAF) return node;
    const axis = highX - lowX >= highY - lowY ? 0 : 1;
    this.order.subarray(start, end).sort((a, b) => centers[a * 2 + axis] - centers[b * 2 + axis]);
    const middle = (start + end) >>> 1;
    this.lefts[node] = this.build(start, middle, centers);
    this.rights[node] = this.build(middle, end, centers);
    return node;
  }
}

/**
 * The coverage margin the scheduler holds once minification reaches
 * MIN_RESOLVED_PAGE_PIXELS, in scene units, or Infinity where it never holds
 * one. Margins are four pixels wide, so this is the one the largest page
 * reaches at that size; a degenerate rect keeps exact margins. A margin this
 * wide is exact while the largest page is at least that many pixels long, and
 * below it only lets paints commute that a fraction of a pixel separates.
 */
export function paintOrderMarginLimit(scene: VectorScene): number {
  // The graph is shared across scales. Without a finite upper bound it
  // cannot move a root past a composite safely at every possible zoom.
  if (strictPaintOrdering(scene)) return Infinity;
  const rects = scene.pageRects ?? [], pages = rects.length / 4;
  let longestPage = 0;
  for (let page = 0; page < pages; page++) {
    const offset = page * 4;
    longestPage = Math.max(longestPage, rects[offset + 2] - rects[offset], rects[offset + 3] - rects[offset + 1]);
  }
  return longestPage > 0 && (scene.drawRuns?.length ?? 0) >= MIN_CLAMPED_PAINTS
    ? 4 * longestPage / MIN_RESOLVED_PAGE_PIXELS : Infinity;
}

/**
 * Partitions pages by paint extent, four bounds per page: with `link`, pages
 * whose extents meet, edges included, share a group, otherwise each page is
 * its own. Each group is named by its lowest page, whatever the union order,
 * and a page without an extent stays alone. Returns the number of groups.
 */
export function groupPagesByExtent(bounds: Float64Array, components: Int32Array, link = true): number {
  const pages = components.length;
  const parents = Int32Array.from({ length: pages }, (_, index) => index);
  const root = (index: number): number => {
    while (parents[index] !== index) { parents[index] = parents[parents[index]]; index = parents[index]; }
    return index;
  };
  if (link) {
    const painted: number[] = [];
    for (let page = 0; page < pages; page++) {
      const a = page * 4;
      if (bounds[a] <= bounds[a + 2] && bounds[a + 1] <= bounds[a + 3]) painted.push(page);
    }
    const tree = new PageTree(bounds, painted);
    for (const page of painted) {
      const a = page * 4;
      tree.forEachOverlap(bounds[a], bounds[a + 1], bounds[a + 2], bounds[a + 3], other => {
        if (other >= page) return;
        const first = root(page), second = root(other);
        parents[Math.max(first, second)] = Math.min(first, second);
      });
    }
  }
  const groups = new Set<number>();
  for (let page = 0; page < pages; page++) {
    const group = root(page);
    components[page] = group;
    groups.add(group);
  }
  return groups.size;
}

/**
 * The run indices in compositor span order: by span id, and in their given
 * order within a span. The list itself comes back while it is already in that
 * order, as it is unless the graph moved a paint ahead of a composite (see
 * normalizeScenePaintGraph).
 */
export function orderRunsBySpan(runs: readonly number[], segments: Uint32Array | null): readonly number[] {
  if (!segments) return runs;
  let ordered = true, highest = 0;
  for (let index = 0; index < runs.length; index++) {
    const segment = segments[runs[index]];
    if (segment < highest) ordered = false;
    else highest = segment;
  }
  if (ordered) return runs;
  // A stable counting scatter: span ids are bounded by the graph's size.
  const starts = new Uint32Array(highest + 2);
  for (const run of runs) starts[segments[run] + 1]++;
  for (let span = 1; span < starts.length; span++) starts[span] += starts[span - 1];
  const result = new Array<number>(runs.length);
  for (const run of runs) result[starts[segments[run]]++] = run;
  return result;
}

function identityPages(count: number): Uint32Array {
  const pages = new Uint32Array(count);
  for (let page = 0; page < count; page++) pages[page] = page;
  return pages;
}

/** Squared distance from a point to a rectangle, zero inside it. */
function squaredDistance(rects: ArrayLike<number>, offset: number, x: number, y: number): number {
  const dx = Math.max(rects[offset] - x, 0, x - rects[offset + 2]);
  const dy = Math.max(rects[offset + 1] - y, 0, y - rects[offset + 3]);
  return dx * dx + dy * dy;
}

function meets(rects: ArrayLike<number>, offset: number, minX: number, minY: number, maxX: number, maxY: number): boolean {
  return !(rects[offset + 2] < minX || maxX < rects[offset] || rects[offset + 3] < minY || maxY < rects[offset + 1]);
}

/** Exact uploaded RGB only; blending modes and images retain overlap order. */
function uniformPaintColors(scene: VectorScene, strokes: StrokeRecords, sourceRuns: Uint32Array): Int32Array {
  const runs = scene.drawRuns!;
  const ids = new Int32Array(runs.length);
  const colors = new Float32Array(runs.length * 3);
  const palette = new Map<string, number>();
  const include = (run: number, red: number, green: number, blue: number): void => {
    if (ids[run] < 0) return;
    const offset = run * 3;
    if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) { ids[run] = -1; return; }
    if (ids[run] > 0) {
      if (colors[offset] !== red || colors[offset + 1] !== green || colors[offset + 2] !== blue) ids[run] = -1;
      return;
    }
    colors[offset] = red; colors[offset + 1] = green; colors[offset + 2] = blue;
    const key = `${red},${green},${blue}`;
    let id = palette.get(key);
    if (id === undefined) { id = palette.size + 1; palette.set(key, id); }
    ids[run] = id;
  };
  runs.forEach((run, index) => {
    if (run.blendMode || (run.kind !== "stroke" && run.kind !== "fill" && run.kind !== "text")) { ids[index] = -1; return; }
    if (run.kind === "stroke") return;
    for (let primitive = run.first; primitive < run.first + run.count && ids[index] >= 0; primitive++) {
      const offset = primitive * 4;
      if (run.kind === "fill") include(index, scene.fillPathMetaB[offset + 2], scene.fillPathMetaB[offset + 3], scene.fillPathMetaC[offset + 2]);
      // Text colors use RGBA8_UNORM, while fills/strokes retain float32 RGB.
      // Equal source numbers alone do not establish equal shader colors.
      else include(index, textColor(scene.textInstanceC[offset]), textColor(scene.textInstanceC[offset + 1]), textColor(scene.textInstanceC[offset + 2]));
    }
  });
  // Include all LOD levels, even dormant ones, so tile/zoom changes can reuse
  // the schedule without assuming simplification preserves the original RGB.
  for (const segment of strokes.segments) {
    const styles = segment.scene.styles;
    for (let index = 0; index < segment.count; index++) {
      const offset = index * 4;
      include(sourceRuns[segment.first + index], styles[offset + 1], styles[offset + 2], styles[offset + 3]);
    }
  }
  return ids;
}

function textColor(value: number): number {
  return Number.isFinite(value) ? Math.fround(Math.round(Math.max(0, Math.min(1, value)) * 255) / 255) : NaN;
}
