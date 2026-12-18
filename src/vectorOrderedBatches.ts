import type { OrderedTextLodSelection } from "./orderedTextLod";
import type { Bounds, VectorDrawRun, VectorScene } from "./pdfVectorExtractor";
import { vectorFillDrawData, VectorFillDrawSelection } from "./vectorFillDrawSelection";
import type { VectorStrokeLodRuntime } from "./vectorStrokeLodCore";
import { explicitStrokePaintOrigins } from "./vectorStrokePaintOrder";
import { scenePaintGraphSpanOrdered, scenePaintSpanSegments } from "./scenePaintGraph";
import { sceneRequiresPaintCompositing } from "./scenePaintVisibility";
import { paintScene, type PaintOrdering } from "./paintOrdering";
import { orderRunsBySpan, VectorPageDrawScheduler } from "./vectorPageDrawScheduler";
import { VectorStrokeRedundancy } from "./vectorStrokeRedundancy";
import { VectorRunClipElision } from "./vectorRunClipElision";
import {
  vectorStrokeLodStorageLayout, vectorStrokeLodStorageOrigins, vectorStrokeLodStorageRecords,
  type VectorStrokeLodStorageLayout
} from "./vectorStrokeLodStorage";
import { sceneStrokeRecords, strokeRecordsMatchSourceColors, type StrokeRecords } from "./strokeRecords";
import { vectorDrawRunsShareSubmission } from "./vectorDrawOrder";
import { VectorDrawRunCuller } from "./vectorDrawRunCulling";

/** Instanced draws retain overlapping paint order; clip roots travel with each instance. */
export class VectorOrderedBatches {
  readonly batches: VectorDrawRun[] = [];
  /** Changes whenever mutable batches are rebuilt. */
  revision = 0;
  /** LOD selection changes batch ranges without changing canonical membership. */
  coverageRevision = 0;
  /**
   * The compositor span each batch belongs to, parallel to `batches`. Batches
   * rise through the spans in graph order, so a caller compositing one span
   * draws the contiguous stretch whose ids fall inside it. Empty without a
   * paint graph, where the whole page is one span.
   */
  readonly batchSegments: number[] = [];
  /**
   * Whether each span follows source order and `batchSegments` rises along `batches`. A consumer walking the spans
   * in graph order can then take each one's batches as a contiguous stretch. A
   * graph that visits its paints out of source order can break this, and such a
   * consumer must fall back to submitting paints one at a time.
   */
  spanOrdered = true;
  /**
   * Which canonical runs this plan was given. Soft-mask contents are not page
   * paints and never reach it, so a caller drawing a span of them has to submit
   * them itself rather than look for batches that do not exist.
   */
  readonly scheduledRuns: Uint8Array;
  private scheduledSpanPrefix = new Uint32Array(0);
  private floatInstanceData = new Float32Array(0);
  private uintInstanceData = new Uint32Array(2);
  private floatInstancesDirty = true;
  /** WebGPU consumes integer IDs directly; create the WebGL copy only on demand. */
  get floatInstances(): Float32Array {
    if (this.floatInstanceData.length < this.uintInstanceData.length) {
      this.floatInstanceData = new Float32Array(this.uintInstanceData.length);
    }
    if (this.floatInstancesDirty) {
      this.floatInstanceData.set(this.uintInstanceData.subarray(0, this.instanceCount * 2));
      this.floatInstancesDirty = false;
    }
    return this.floatInstanceData;
  }
  get uintInstances(): Uint32Array { return this.uintInstanceData; }
  /**
   * Stroke records addressed by instance IDs: canonical strokes, then Vector
   * LOD records that differ from them. Renderers upload both in place; no
   * combined copy is made.
   */
  readonly strokeRecords: StrokeRecords;
  readonly cullingPadding: number;
  instanceCount = 0;
  /** Visible strokes omitted temporarily; canonical scene counts never change. */
  culledSegmentCount = 0;
  /** Renderer fill instances outside the guarded view, including contour groups. */
  culledFillCount = 0;
  /** True while minification relaxes paint order between sub-pixel neighbours. */
  get paintOrderApproximated(): boolean { return this.scheduler?.paintOrderApproximated ?? false; }
  private readonly runtime: VectorStrokeLodRuntime | null;
  private readonly runIndices = new Map<VectorDrawRun, number>();
  private readonly rankToId: Uint32Array;
  private readonly idToRank: Uint32Array;
  private readonly runRankOffsets: Uint32Array;
  /** Storage IDs of every LOD level's records; see vectorStrokeLodStorage. */
  private readonly layout: VectorStrokeLodStorageLayout | null = null;
  /** Levels may select the same stored stroke, so their lists can exceed the store. */
  private readonly selectionLimit: number;
  private selectedRanks = new Uint32Array(0);
  private readonly selectedRankBits: Uint32Array;
  private readonly selectedRankWords: Uint32Array;
  private orderedSelectedCount = 0;
  private previousSelectedIds = new Uint32Array(0);
  private previousSelectedCount = 0;
  private readonly sourceRuns: readonly VectorDrawRun[];
  private readonly runRanges: Uint32Array;
  private readonly visiblePaints: number[] = [];
  private scheduler: VectorPageDrawScheduler | null = null;
  segments: Uint32Array | null = null;
  private readonly scene: VectorScene;
  private readonly strokeSourceRuns: Uint32Array;
  private readonly strokeColorsMatchSource: boolean;
  private readonly clipElision: VectorRunClipElision | null;
  private readonly redundancy: VectorStrokeRedundancy;
  private redundancyIds = new Uint32Array(0);
  private redundancyEnabled = true;
  private blackPreserved = true;
  private previousSelectedRanks = new Uint32Array(0);
  private previousRankCount = 0;
  private previousRuns: VectorDrawRun[] = [];
  private previousRunsAreSource = false;
  private initialized = false;
  private dirty = true;
  private orderDirty = false;
  private textSelection: OrderedTextLodSelection | null = null;
  private textSelectionRevision = 0;
  private readonly fillSelection: VectorFillDrawSelection;

  get colorBatchingEnabled(): boolean { return this.redundancyEnabled && this.strokeColorsMatchSource; }
  get blackDarkenSourceOverEnabled(): boolean { return this.colorBatchingEnabled && this.blackPreserved; }

  constructor(scene: VectorScene, runtime: VectorStrokeLodRuntime | null, fills = vectorFillDrawData(scene),
    ordering: PaintOrdering = "auto") {
    this.scene = paintScene(scene, ordering);
    this.runtime = runtime;
    this.fillSelection = new VectorFillDrawSelection(fills);
    this.cullingPadding = (runtime?.levels.at(-1)?.tolerance ?? 0) * 2;
    const runs = scene.drawRuns!;
    this.sourceRuns = runs;
    this.runRanges = new Uint32Array(runs.length * 2);
    const sourceRun = new Uint32Array(scene.segmentCount);
    runs.forEach((run, index) => {
      this.runIndices.set(run, index);
      if (run.kind === "stroke") sourceRun.fill(index, run.first, run.first + run.count);
    });
    // One texture store lets adjacent strokes from different tile LOD levels
    // share the same draw, in the original paint order. Levels address it by
    // storage ID, so a stroke they share is stored and selected only once.
    this.strokeRecords = sceneStrokeRecords(scene);
    // Needed only while ranking; a canonical scene is its own paint origin.
    let origins = explicitStrokePaintOrigins(scene) ?? identityIds(scene.segmentCount);
    this.selectionLimit = scene.segmentCount;
    if (runtime) {
      this.layout = vectorStrokeLodStorageLayout(scene, runtime.levels);
      this.strokeRecords = vectorStrokeLodStorageRecords(this.layout);
      origins = vectorStrokeLodStorageOrigins(this.layout)!;
      this.selectionLimit = runtime.levels.reduce((sum, level) => sum + level.segmentCount, 0);
    }
    const total = this.strokeRecords.count;
    this.rankToId = new Uint32Array(total);
    this.idToRank = new Uint32Array(total);
    this.runRankOffsets = new Uint32Array(runs.length + 1);
    this.selectedRankBits = new Uint32Array(Math.ceil(total / 32));
    this.selectedRankWords = new Uint32Array(Math.ceil(this.selectedRankBits.length / 32));
    // Stable counting scatter gives the same (paint run, source origin, ID)
    // order as comparison sorting millions of IDs, with bounded typed scratch.
    const originRanks = new Uint32Array(scene.segmentCount);
    for (let id = 0; id < total; id++) originRanks[origins[id]]++;
    for (let origin = 0; origin < originRanks.length; origin++) {
      this.runRankOffsets[sourceRun[origin] + 1] += originRanks[origin];
    }
    for (let index = 1; index < this.runRankOffsets.length; index++) {
      this.runRankOffsets[index] += this.runRankOffsets[index - 1];
    }
    const nextRunRank = this.runRankOffsets.slice(0, -1);
    for (let origin = 0; origin < originRanks.length; origin++) {
      const run = sourceRun[origin], count = originRanks[origin];
      originRanks[origin] = nextRunRank[run];
      nextRunRank[run] += count;
    }
    const strokeSourceRuns = new Uint32Array(total);
    for (let id = 0; id < total; id++) {
      const origin = origins[id], rank = originRanks[origin]++;
      this.rankToId[rank] = id;
      this.idToRank[id] = rank;
      strokeSourceRuns[id] = sourceRun[origin];
    }
    this.strokeSourceRuns = strokeSourceRuns;
    this.strokeColorsMatchSource = !runtime || strokeRecordsMatchSourceColors(scene, this.strokeRecords, origins);
    // Paints reorder only within a compositor span. A page that never reaches
    // the compositor is one span whatever its graph says, so it keeps the whole
    // page to reorder in.
    this.rebuildScheduler();
    this.clipElision = VectorRunClipElision.create(scene, { records: this.strokeRecords, sourceRuns: strokeSourceRuns });
    this.redundancy = new VectorStrokeRedundancy(scene, { records: this.strokeRecords, sourceRuns: strokeSourceRuns });
    this.scheduledRuns = new Uint8Array(runs.length);
  }

  /** Number of complete canonical runs represented by a span interval. */
  scheduledSpanRunCount(first: number, last: number): number {
    return this.scheduledSpanPrefix[last + 1] - this.scheduledSpanPrefix[first];
  }

  /** A merged LOD stroke can reach beyond the canonical run owning its origin. */
  createRunCuller(): VectorDrawRunCuller {
    return new VectorDrawRunCuller(this.scene, this.runtime
      ? { records: this.strokeRecords, sourceRuns: this.strokeSourceRuns } : undefined);
  }

  invalidate(): void { this.dirty = true; }

  setTextSelection(selection: OrderedTextLodSelection | null): void {
    const revision = selection?.revision ?? 0;
    if (this.textSelection === selection && this.textSelectionRevision === revision) return;
    if (selection) this.scheduler?.includeTextLod(selection.data);
    this.textSelection = selection;
    this.textSelectionRevision = revision;
    this.orderDirty = true;
  }

  setColorCommutationEnabled(enabled: boolean): void {
    if (this.redundancyEnabled === enabled) return;
    this.redundancyEnabled = enabled;
    const segments = sceneRequiresPaintCompositing(this.scene)
      ? scenePaintSpanSegments(this.scene, this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled) : null;
    if (segments !== this.segments) this.rebuildScheduler();
    else this.scheduler?.setColorCommutationEnabled(enabled);
    this.orderDirty = true;
    this.dirty = true;
  }

  /** Global tint may change black while still preserving equal-color batching. */
  setBlackDarkenSourceOverEnabled(enabled: boolean): void {
    if (this.blackPreserved === enabled) return;
    this.blackPreserved = enabled;
    const segments = sceneRequiresPaintCompositing(this.scene)
      ? scenePaintSpanSegments(this.scene, this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled) : null;
    if (segments === this.segments) return;
    this.rebuildScheduler();
    this.orderDirty = true;
    this.dirty = true;
  }

  private rebuildScheduler(): void {
    this.segments = sceneRequiresPaintCompositing(this.scene)
      ? scenePaintSpanSegments(this.scene, this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled) : null;
    // Ordering by span cannot repair a graph that reverses paints inside
    // a span. Submit those graphs directly in the compositor's own order.
    this.spanOrdered = !this.segments || scenePaintGraphSpanOrdered(this.scene, false,
      this.colorBatchingEnabled, this.blackDarkenSourceOverEnabled);
    let maxSpan = 0;
    for (const span of this.segments ?? []) maxSpan = Math.max(maxSpan, span);
    this.scheduledSpanPrefix = new Uint32Array(maxSpan + 2);
    this.scheduler = VectorPageDrawScheduler.create(this.scene, this.strokeRecords, this.strokeSourceRuns, this.segments);
    this.scheduler?.setColorCommutationEnabled(this.redundancyEnabled);
    if (this.textSelection) this.scheduler?.includeTextLod(this.textSelection.data);
  }

  /** Returns true only when instance data needs uploading again. */
  update(runs: readonly VectorDrawRun[], unitsPerPixel: number | null = null, view: Readonly<Bounds> | null = null,
    fillUnitsPerPixel = unitsPerPixel): boolean {
    const clipChanged = this.clipElision?.update(unitsPerPixel) ?? false;
    const fillsChanged = this.fillSelection.update(fillUnitsPerPixel, view);
    const orderChanged = (this.scheduler?.updateScale(unitsPerPixel) ?? false) || this.orderDirty || clipChanged || fillsChanged;
    this.orderDirty = false;
    let sameRuns = this.initialized && runs.length === this.previousRuns.length;
    if (sameRuns && !(runs === this.sourceRuns && this.previousRunsAreSource)) {
      for (let index = 0; index < runs.length; index++) {
        if (runs[index] !== this.previousRuns[index]) { sameRuns = false; break; }
      }
    }
    if (sameRuns) this.previousRunsAreSource = runs === this.sourceRuns;
    if (!this.dirty && sameRuns && !orderChanged) return false;
    this.dirty = false;
    let selectedCount = 0;
    let sameIds = this.initialized;
    if (this.runtime) {
      const layout = this.layout!;
      const capacity = this.runtime.levels.reduce((sum, level) => sum + level.visibleSegmentCount, 0);
      this.previousSelectedIds = growUint32(this.previousSelectedIds, capacity, this.selectionLimit, true);
      this.selectedRanks = growUint32(this.selectedRanks, capacity, this.idToRank.length);
      this.runtime.levels.forEach((level, index) => {
        const records = layout.records[index], base = layout.bases[index];
        for (let i = 0; i < level.visibleSegmentCount; i++) {
          const local = level.visibleSegmentIds[i];
          const id = records ? records[local] : base + local;
          if (this.previousSelectedIds[selectedCount] !== id) sameIds = false;
          this.previousSelectedIds[selectedCount++] = id;
        }
      });
    }
    sameIds &&= selectedCount === this.previousSelectedCount;
    this.previousSelectedCount = selectedCount;
    // Camera movement changes selection, never the PDF's paint order.
    if (sameIds && sameRuns && !orderChanged) return false;
    if (!sameIds) {
      for (let index = 0; index < selectedCount; index++) {
        const rank = this.idToRank[this.previousSelectedIds[index]];
        const word = rank >>> 5;
        this.selectedRankBits[word] |= 1 << (rank & 31);
        this.selectedRankWords[word >>> 5] |= 1 << (word & 31);
      }
      // Filter the order computed at scene setup. Scanning selected bits in
      // rank order replaces comparison sorting after every LOD/culling change.
      let count = 0;
      // The second bitset skips empty words when only a small detail is visible.
      for (let group = 0; group < this.selectedRankWords.length; group++) {
        let words = this.selectedRankWords[group];
        this.selectedRankWords[group] = 0;
        while (words !== 0) {
          const word = group * 32 + 31 - Math.clz32(words & -words);
          let bits = this.selectedRankBits[word];
          this.selectedRankBits[word] = 0;
          while (bits !== 0) {
            this.selectedRanks[count++] = word * 32 + 31 - Math.clz32(bits & -bits);
            bits = (bits & (bits - 1)) >>> 0;
          }
          words = (words & (words - 1)) >>> 0;
        }
      }
      this.orderedSelectedCount = count;
    }
    selectedCount = this.orderedSelectedCount;
    let sameSelection = sameRuns && selectedCount === this.previousRankCount;
    if (sameSelection) {
      for (let index = 0; index < selectedCount; index++) {
        if (this.previousSelectedRanks[index] !== this.selectedRanks[index]) { sameSelection = false; break; }
      }
    }
    if (sameSelection && !orderChanged) return false;
    this.initialized = true;
    if (!sameRuns) {
      this.previousRuns.length = runs.length;
      for (let index = 0; index < runs.length; index++) this.previousRuns[index] = runs[index];
    }
    this.previousRunsAreSource = runs === this.sourceRuns;
    if (this.previousSelectedRanks.length < selectedCount) {
      this.previousSelectedRanks = new Uint32Array(Math.min(this.selectedRanks.length,
        Math.max(selectedCount, this.previousSelectedRanks.length * 2)));
    }
    this.previousSelectedRanks.set(this.selectedRanks.subarray(0, selectedCount));
    this.previousRankCount = selectedCount;
    this.revision++;
    if (!sameRuns) this.coverageRevision++;
    this.batches.length = 0;
    this.batchSegments.length = 0;
    this.instanceCount = 0;
    this.culledSegmentCount = 0;
    this.culledFillCount = 0;
    this.visiblePaints.length = 0;
    this.scheduledRuns.fill(0);
    this.scheduledSpanPrefix.fill(0);
    let cursor = 0;
    for (const run of runs) {
      const runIndex = this.runIndices.get(run)!;
      // Marked whether or not it survives LOD selection: a run culled down to
      // nothing is still one this plan speaks for, and contributes no batch.
      this.scheduledRuns[runIndex] = 1;
      this.scheduledSpanPrefix[(this.segments?.[runIndex] ?? 0) + 1]++;
      let first = run.first, count = run.count;
      if (run.kind === "stroke" && this.runtime) {
        while (cursor < selectedCount && this.selectedRanks[cursor] < this.runRankOffsets[runIndex]) cursor++;
        first = cursor;
        while (cursor < selectedCount && this.selectedRanks[cursor] < this.runRankOffsets[runIndex + 1]) cursor++;
        count = cursor - first;
      }
      if (run.kind === "text" && this.textSelection) {
        first = this.textSelection.ranges[runIndex * 2];
        count = this.textSelection.ranges[runIndex * 2 + 1];
      }
      if (count === 0) continue;
      this.runRanges[runIndex * 2] = first;
      this.runRanges[runIndex * 2 + 1] = count;
      this.visiblePaints.push(runIndex);
    }
    for (let span = 1; span < this.scheduledSpanPrefix.length; span++) {
      this.scheduledSpanPrefix[span] += this.scheduledSpanPrefix[span - 1];
    }
    let strokeCount = 0, instanceCapacity = 0;
    for (const runIndex of this.visiblePaints) {
      const kind = this.sourceRuns[runIndex].kind;
      const count = this.runRanges[runIndex * 2 + 1];
      if (kind === "stroke") strokeCount += count;
      if (kind === "stroke" || kind === "fill" || kind === "text") instanceCapacity += count;
    }
    // Additional contour groups replace a canonical fill only when their AA
    // bounds are disjoint. Reserve their possible expansion without changing
    // canonical run ranges or compositor membership.
    instanceCapacity += this.fillSelection.data.pathCount - this.fillSelection.data.canonicalCount;
    this.uintInstanceData = growUint32(this.uintInstanceData, instanceCapacity * 2);
    if (this.redundancyEnabled) {
      // Only strokes that share a line with another stroke can be culled.
      this.redundancyIds = growUint32(this.redundancyIds, Math.min(strokeCount, this.redundancy.candidateCount),
        this.rankToId.length);
      let count = 0;
      for (const runIndex of this.visiblePaints) {
        const run = this.sourceRuns[runIndex];
        if (run.kind !== "stroke") continue;
        const start = this.runRanges[runIndex * 2], end = start + this.runRanges[runIndex * 2 + 1];
        for (let index = start; index < end; index++) {
          const id = this.runtime ? this.rankToId[this.selectedRanks[index]] : index;
          if (!this.redundancy.isCandidate(id)) continue;
          // Overlapping source runs can list an ID twice; update() counts it once.
          if (count === this.redundancyIds.length) this.redundancyIds = growUint32(this.redundancyIds, count + 1, Infinity, true);
          this.redundancyIds[count++] = id;
        }
      }
      this.redundancy.update(this.redundancyIds, count);
      this.culledSegmentCount = this.redundancy.culledCount;
    }
    // Schedule paint ranges first, then write selected instances directly in
    // final order. No intermediate instance copy or per-run array views.
    // The scheduler includes coarse text bounds; LOD retains the same safe
    // batching as exact glyphs without moving overlapping paints out of order.
    // Paints are taken in span order, so batches stay in span order even where
    // the graph moved a root paint ahead of a composite, or nothing schedules.
    const paints = orderRunsBySpan(this.visiblePaints, this.segments);
    const order = this.scheduler?.schedule(paints) ?? paints;
    for (const runIndex of order) {
      const run = this.sourceRuns[runIndex];
      const segment = this.segments ? this.segments[runIndex] : 0;
      const start = this.runRanges[runIndex * 2], count = this.runRanges[runIndex * 2 + 1];
      if (run.kind !== "stroke" && run.kind !== "fill" && run.kind !== "text") {
        this.pushBatch({ ...run }, segment);
        continue;
      }
      const first = this.instanceCount;
      const clipCode = run.kind === "text" && this.textSelection
        ? (run.clipIndex ?? -1) + 1 : this.clipElision?.clipCodes[runIndex] ?? (run.clipIndex ?? -1) + 1;
      if (run.kind === "text" && this.textSelection) {
        for (let index = start; index < start + count; index++) this.appendInstance(this.textSelection.instanceIds[index], clipCode);
      } else if (run.kind === "stroke" && this.runtime) {
        for (let index = start; index < start + count; index++) {
          const id = this.rankToId[this.selectedRanks[index]];
          if (!this.redundancyEnabled || this.redundancy.isRetained(id)) this.appendInstance(id, clipCode);
        }
      } else if (run.kind === "fill") {
        const visible = this.fillSelection.visible;
        for (let id = start; id < start + count; id++) {
          const parts = this.fillSelection.splitPaths.get(id);
          if (parts) {
            for (let part = parts.first; part < parts.first + parts.count; part++) {
              if (!visible || visible[part]) this.appendInstance(part, clipCode);
              else this.culledFillCount++;
            }
          } else if (!visible || visible[id]) this.appendInstance(id, clipCode);
          else this.culledFillCount++;
        }
      } else {
        for (let id = start; id < start + count; id++) {
          if (run.kind !== "stroke" || !this.redundancyEnabled || this.redundancy.isRetained(id)) this.appendInstance(id, clipCode);
        }
      }
      const retainedCount = this.instanceCount - first;
      if (!retainedCount) continue;
      const previous = this.batches[this.batches.length - 1];
      if (previous?.kind === run.kind && previous.clipIndex === -2 && previous.blendMode === run.blendMode &&
          this.batchSegments[this.batches.length - 1] === segment) previous.count += retainedCount;
      else this.pushBatch({ kind: run.kind, first, count: retainedCount, clipIndex: -2, ...(run.blendMode ? { blendMode: run.blendMode } : {}) }, segment);
    }
    this.floatInstancesDirty = true;
    return true;
  }

  private pushBatch(batch: VectorDrawRun, segment: number): void {
    const previous = this.batches[this.batches.length - 1];
    // Atlas-backed images may share a draw only inside the same compositor
    // span. Keep their source order and every clip/blend boundary intact.
    if (batch.kind === "raster" && !batch.blendMode && vectorDrawRunsShareSubmission(previous, batch) &&
        this.batchSegments[this.batchSegments.length - 1] === segment) {
      previous!.count += batch.count;
      return;
    }
    if (segment < (this.batchSegments[this.batchSegments.length - 1] ?? 0)) this.spanOrdered = false;
    this.batches.push(batch);
    this.batchSegments.push(segment);
  }

  private appendInstance(id: number, clipCode: number): void {
    const offset = this.instanceCount * 2;
    this.uintInstances[offset] = id;
    this.uintInstances[offset + 1] = clipCode;
    this.instanceCount++;
  }
}

function identityIds(count: number): Uint32Array {
  const ids = new Uint32Array(count);
  for (let id = 0; id < count; id++) ids[id] = id;
  return ids;
}

/** Selection buffers follow the visible set instead of every dormant LOD level. */
function growUint32(values: Uint32Array<ArrayBuffer>, count: number, limit = Infinity, preserve = false): Uint32Array<ArrayBuffer> {
  if (values.length >= count) return values;
  const grown = new Uint32Array(Math.min(limit, Math.max(count, values.length * 2, 256)));
  if (preserve) grown.set(values);
  return grown;
}
