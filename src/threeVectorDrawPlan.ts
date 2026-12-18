import { normalizeMinimumStrokeWidth } from "./minimumStrokeWidth";
import { scenePaintGraphSpanOrdered, scenePaintSpanSegments } from "./scenePaintGraph";
import { sceneRequiresPaintCompositing } from "./scenePaintVisibility";
import { paintScene, type PaintOrdering } from "./paintOrdering";
import { orderRunsBySpan, VectorPageDrawScheduler } from "./vectorPageDrawScheduler";
import { sceneStrokeRecords, strokeRecordsMatchSourceColors, type StrokeRecords } from "./strokeRecords";
import type { TextLodBuildData } from "./textLodCore";
import type { VectorScene } from "./pdfVectorExtractor";

const plans = new WeakMap<VectorScene, ThreeVectorDrawPlan>();

/**
 * Scene-level paint schedule shared by the three.js material layers.
 *
 * The native backends collapse thousands of canonical paints into a handful of
 * instanced draws by reordering commuting paints with {@link VectorPageDrawScheduler}
 * before batching them. The three.js layers build one mesh per batch, so they
 * need the same order, and they need it to be the *same* order across the
 * stroke, fill, text, raster and gradient layers: `renderOrder` is global, and
 * a paint may only move relative to paints it provably commutes with.
 *
 * Each PDF object owns one plan shared by its material layers. Compositing
 * constrains reordering to source-over spans, preserving every effect boundary.
 */
export class ThreeVectorDrawPlan {
  /** Bumped when submission order or effect spans change, so layers rebuild their batches. */
  version = 0;
  private scheduler: VectorPageDrawScheduler | null;
  segments: Uint32Array | null;
  /** Public graphs that visit runs backwards keep their graph-neighbour batching. */
  spanOrdered: boolean;
  private readonly scene: VectorScene;
  private readonly independentPageRuns: Uint16Array | null;
  private unitsPerPixel: number | null = null;
  private minimumStrokeWidthPx = 0;

  private colorCommutationEnabled = true;
  private geometryPreview = false;
  private blackPreserved = true;
  private strokeColorsMatchSource = true;
  private strokes: StrokeRecords;
  private sourceRuns: Uint32Array;
  private textLodEnabled = false;
  private textLodData: TextLodBuildData | null = null;
  /** Canonical runs in span order: the order submissions take without a pixel scale. */
  private all: readonly number[];
  private ordered: number[];
  private readonly positionOfRun: Int32Array;
  /** Material layers can wait for the first camera schedule before allocating batches. */
  readonly deferInitialBatches: boolean;

  constructor(scene: VectorScene, independentPageRuns: Uint16Array | null = null, deferInitialBatches = false,
    ordering: PaintOrdering = "auto") {
    this.scene = paintScene(scene, ordering);
    this.independentPageRuns = independentPageRuns;
    this.deferInitialBatches = deferInitialBatches;
    const runs = scene.drawRuns ?? [];
    this.segments = sceneRequiresPaintCompositing(this.scene) ? scenePaintSpanSegments(this.scene) : null;
    this.spanOrdered = !this.segments || scenePaintGraphSpanOrdered(this.scene);
    this.all = this.spanOrder();
    this.ordered = [...this.all];
    this.positionOfRun = new Int32Array(runs.length);
    for (let position = 0; position < runs.length; position++) this.positionOfRun[this.ordered[position]] = position;
    this.strokes = sceneStrokeRecords(scene);
    this.sourceRuns = strokeSourceRuns(scene);
    this.scheduler = this.createScheduler();
  }

  private get coverageUnitsPerPixel(): number | null {
    return this.unitsPerPixel === null ? null : this.unitsPerPixel * Math.max(1, this.minimumStrokeWidthPx);
  }

  /** Include display widening in paint-order overlap proofs. */
  setMinimumStrokeWidth(width: number | boolean): void {
    const next = normalizeMinimumStrokeWidth(width);
    if (next === this.minimumStrokeWidthPx) return;
    this.minimumStrokeWidthPx = next;
    this.scheduler?.updateScale(this.coverageUnitsPerPixel);
    this.reschedule();
  }

  /** Scheduled run indices; canonical order until a pixel scale is supplied. */
  get order(): readonly number[] { return this.ordered; }

  /** Submission position of each canonical run, for `renderOrder` assignment. */
  get positions(): Int32Array { return this.positionOfRun; }

  get colorBatchingEnabled(): boolean { return !this.geometryPreview && this.colorCommutationEnabled && this.strokeColorsMatchSource; }
  get blackDarkenSourceOverEnabled(): boolean { return this.colorBatchingEnabled && this.blackPreserved; }

  /** Moving geometry invalidates the source-bound overlap proofs for every run. */
  setGeometryPreviewEnabled(enabled: boolean): void {
    if (this.geometryPreview === enabled) return;
    this.geometryPreview = enabled; this.rebuildScheduler();
  }

  /** True while minification holds the scheduler's coverage margin. */
  get paintOrderApproximated(): boolean { return (!this.textLodEnabled || !!this.textLodData) && (this.scheduler?.paintOrderApproximated ?? false); }

  /** Coarse text can fill glyph gaps, invalidating exact-geometry commutation. */
  setTextLodEnabled(enabled: boolean): boolean {
    if (this.textLodEnabled === enabled) return false;
    this.textLodEnabled = enabled;
    return this.reschedule();
  }

  /** Shared page batches include coarse coverage in the same commutation proof. */
  setTextLodSource(data: TextLodBuildData): void {
    if (this.textLodData === data) return;
    this.textLodData = data;
    this.scheduler?.includeTextLod(data);
    this.scheduler?.updateScale(this.coverageUnitsPerPixel);
    this.reschedule();
  }

  /** Temporary primitive colors invalidate the source-color commutation proof. */
  setColorCommutationEnabled(enabled: boolean): boolean {
    if (this.colorCommutationEnabled === enabled) return false;
    this.colorCommutationEnabled = enabled;
    const segments = sceneRequiresPaintCompositing(this.scene)
      ? scenePaintSpanSegments(this.scene, this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled) : null;
    if (segments === this.segments) {
      this.scheduler?.setColorCommutationEnabled(enabled);
      return this.reschedule();
    }
    this.rebuildScheduler();
    return true;
  }

  /** Keep equal-color batches when a global tint prevents black from staying black. */
  setBlackDarkenSourceOverEnabled(enabled: boolean): boolean {
    if (this.blackPreserved === enabled) return false;
    this.blackPreserved = enabled;
    const segments = sceneRequiresPaintCompositing(this.scene)
      ? scenePaintSpanSegments(this.scene, this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled) : null;
    if (segments === this.segments) return false;
    this.rebuildScheduler();
    return true;
  }

  /**
   * Replan for a conservative scene-units-per-pixel estimate. `null` keeps the
   * canonical order, for projections without a usable uniform pixel scale.
   */
  update(unitsPerPixel: number | null): boolean {
    const scale = Number.isFinite(unitsPerPixel) && (unitsPerPixel ?? 0) > 0 ? unitsPerPixel : null;
    this.unitsPerPixel = scale;
    if (!(this.scheduler?.updateScale(this.coverageUnitsPerPixel) ?? false)) return false;
    return this.reschedule();
  }

  /** Include every LOD level in the commutation proof, even while it is dormant. */
  setStrokeSource(strokes: StrokeRecords, origins: Uint32Array): void {
    const canonical = strokeSourceRuns(this.scene);
    this.strokes = strokes;
    this.sourceRuns = Uint32Array.from(origins, origin => canonical[origin]);
    this.strokeColorsMatchSource = strokeRecordsMatchSourceColors(this.scene, strokes, origins);
    this.rebuildScheduler();
  }

  private rebuildScheduler(): void {
    this.segments = sceneRequiresPaintCompositing(this.scene)
      ? scenePaintSpanSegments(this.scene, this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled) : null;
    this.spanOrdered = !this.segments || scenePaintGraphSpanOrdered(this.scene, false,
      this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled);
    this.all = this.spanOrder();
    this.scheduler = this.createScheduler();
    if (this.textLodData) this.scheduler?.includeTextLod(this.textLodData);
    this.scheduler?.setColorCommutationEnabled(this.colorCommutationEnabled);
    this.scheduler?.updateScale(this.coverageUnitsPerPixel);
    // Even unchanged run order needs new meshes when effect boundaries change.
    this.version++;
    this.reschedule();
  }

  /**
   * Source order within each span, spans in graph order. A graph that moved
   * root paints ahead of a composite lists some in an earlier span than their
   * source position; one that visits runs out of order keeps source order.
   */
  private spanOrder(): readonly number[] {
    const canonical = Array.from({ length: this.scene.drawRuns?.length ?? 0 }, (_, index) => index);
    return this.spanOrdered ? orderRunsBySpan(canonical, this.segments) : canonical;
  }

  private createScheduler(): VectorPageDrawScheduler | null {
    // Arbitrary public graphs can visit canonical runs backwards. Such graphs
    // retain their source submissions rather than feeding a non-monotonic span
    // sequence to the scheduler.
    if (this.geometryPreview || !this.spanOrdered) return null;
    return VectorPageDrawScheduler.create(this.scene, this.strokes, this.sourceRuns, this.segments, this.independentPageRuns);
  }

  private reschedule(): boolean {
    // The scheduler returns its input untouched while no scale is set.
    const next = this.textLodEnabled && !this.textLodData ? this.all : this.scheduler?.schedule(this.all) ?? this.all;
    let same = next.length === this.ordered.length;
    for (let index = 0; same && index < next.length; index++) same = next[index] === this.ordered[index];
    if (same) return false;
    // The scheduler reuses its output buffers, so keep a private copy.
    this.ordered = [...next];
    for (let position = 0; position < this.ordered.length; position++) {
      this.positionOfRun[this.ordered[position]] = position;
    }
    this.version++;
    return true;
  }
}

/** One plan per scene keeps every layer on the same submission order. */
export function getThreeVectorDrawPlan(scene: VectorScene): ThreeVectorDrawPlan {
  let plan = plans.get(scene);
  if (!plan) plans.set(scene, plan = new ThreeVectorDrawPlan(scene));
  return plan;
}

function strokeSourceRuns(scene: VectorScene): Uint32Array {
  const sourceRuns = new Uint32Array(Math.max(0, scene.segmentCount | 0));
  const runs = scene.drawRuns ?? [];
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index];
    if (run.kind === "stroke") sourceRuns.fill(index, run.first, run.first + run.count);
  }
  return sourceRuns;
}
