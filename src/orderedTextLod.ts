import type { VectorScene } from "./pdfVectorExtractor";
import type { TextLodBuildData, TextLodSelectionResult } from "./textLodCore";

/** Route selected exact/coarse glyphs back to their canonical PDF paint. */
export class OrderedTextLodSelection {
  readonly ranges: Uint32Array;
  readonly data: TextLodBuildData;
  instanceIds = new Uint32Array(0);
  revision = 0;
  private readonly paints: { first: number; end: number; index: number }[];
  private readonly coarsePaints: Uint32Array;
  private readonly exactCount: number;
  private readonly counts: Uint32Array;
  private readonly cursors: Uint32Array;
  private selectedPaints = new Uint32Array(0);
  /** A coarse ID's canonical glyph: the first one its run replaces. */
  private readonly coarseOrigins: Uint32Array;
  /** The selection in canonical glyph order, valid after canonicalRange; built on demand. */
  canonicalIds = new Uint32Array(0);
  private canonicalStorage = new Uint32Array(0);
  private canonicalOrigins = new Uint32Array(0);
  private canonicalCount = 0;
  private selectedCount = 0;
  private canonicalRevision = -1;

  constructor(scene: VectorScene, data: TextLodBuildData) {
    this.data = data;
    const runs = scene.drawRuns ?? [];
    this.paints = runs.flatMap((run, index) => run.kind === "text"
      ? [{ first: run.first, end: run.first + run.count, index }] : []).sort((a, b) => a.first - b.first);
    this.exactCount = data.exactInstanceCount;
    this.ranges = new Uint32Array(runs.length * 2);
    this.counts = new Uint32Array(runs.length);
    this.cursors = new Uint32Array(runs.length);
    this.coarsePaints = new Uint32Array(data.coarseInstanceCount);
    this.coarseOrigins = new Uint32Array(data.coarseInstanceCount);
    for (const run of data.runs) {
      if (run.coarseIndex < 0) continue;
      const paint = this.paintAt(run.exactStart);
      if (run.exactStart + run.exactCount > paint.end) throw new Error("Text LOD crosses a PDF paint boundary.");
      this.coarsePaints[run.coarseIndex] = paint.index;
      this.coarseOrigins[run.coarseIndex] = run.exactStart;
    }
  }

  /**
   * The selected exact and coarse IDs standing for canonical glyphs
   * [first, first + count), as a range of `canonicalIds`. Renderers draw
   * canonical requests with it, such as soft-mask contents or one object of a
   * knockout group, so those simplify like the batched paints. As in
   * Three.js, a coarse run belongs to the request holding its first glyph.
   * Glyphs whose clusters the selection left out as off-screen stay out here too.
   */
  canonicalRange(first: number, count: number): { start: number; count: number } {
    if (this.canonicalRevision !== this.revision) this.buildCanonicalOrder();
    const start = this.lowerCanonicalBound(first);
    return { start, count: this.lowerCanonicalBound(first + count) - start };
  }

  /** Clusters usually emit IDs in glyph order already; otherwise sort them. */
  private buildCanonicalOrder(): void {
    const total = this.selectedCount;
    if (this.canonicalStorage.length < total) {
      this.canonicalStorage = new Uint32Array(this.instanceIds.length);
      this.canonicalOrigins = new Uint32Array(this.instanceIds.length);
    }
    const ids = this.canonicalStorage, origins = this.canonicalOrigins;
    let sorted = true;
    for (let i = 0; i < total; i++) {
      const id = this.instanceIds[i];
      origins[i] = id < this.exactCount ? id : this.coarseOrigins[id - this.exactCount];
      ids[i] = id;
      sorted &&= i === 0 || origins[i - 1] <= origins[i];
    }
    if (!sorted) {
      const order = Array.from({ length: total }, (_, i) => i).sort((a, b) => origins[a] - origins[b]);
      const sortedIds = Uint32Array.from(order, i => ids[i]), sortedOrigins = Uint32Array.from(order, i => origins[i]);
      ids.set(sortedIds); origins.set(sortedOrigins);
    }
    this.canonicalIds = ids.subarray(0, total);
    this.canonicalCount = total;
    this.canonicalRevision = this.revision;
  }

  private lowerCanonicalBound(origin: number): number {
    let low = 0, high = this.canonicalCount;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.canonicalOrigins[middle] < origin) low = middle + 1; else high = middle;
    }
    return low;
  }

  /** Selection is rebuilt only when the shared LOD selector changes its IDs. */
  update(selection: TextLodSelectionResult): void {
    if (this.revision && !selection.changed) return;
    const ids = selection.instanceIds;
    if (this.instanceIds.length < ids.length) {
      this.instanceIds = new Uint32Array(ids.length);
      this.selectedPaints = new Uint32Array(ids.length);
    }
    this.counts.fill(0);
    // Exact IDs arrive in source order, usually thousands from one paint.
    // Search only when leaving that paint, rather than once per glyph.
    let exactPaint = this.paints[0];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (id < this.exactCount && (!exactPaint || id < exactPaint.first || id >= exactPaint.end)) {
        exactPaint = this.paintAt(id);
      }
      const paint = id < this.exactCount ? exactPaint.index : this.coarsePaints[id - this.exactCount];
      this.selectedPaints[i] = paint;
      this.counts[paint]++;
    }
    let offset = 0;
    for (let paint = 0; paint < this.counts.length; paint++) {
      this.ranges[paint * 2] = this.cursors[paint] = offset;
      this.ranges[paint * 2 + 1] = this.counts[paint];
      offset += this.counts[paint];
    }
    for (let i = 0; i < ids.length; i++) this.instanceIds[this.cursors[this.selectedPaints[i]]++] = ids[i];
    this.selectedCount = ids.length;
    this.revision++;
  }

  private paintAt(id: number) {
    let low = 0, high = this.paints.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.paints[middle].end <= id) low = middle + 1; else high = middle;
    }
    const paint = this.paints[low];
    if (!paint || id < paint.first) throw new Error("Text LOD glyph has no PDF paint.");
    return paint;
  }
}
