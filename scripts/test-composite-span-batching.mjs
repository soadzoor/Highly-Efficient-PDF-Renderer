import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });
try {
  const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
  const { VectorOrderedBatches } = await import("../src/vectorOrderedBatches.ts");
  const { OrderedTextLodSelection } = await import("../src/orderedTextLod.ts");
  const { normalizeScenePaintGraph, planScenePaintPasses, scenePaintSpanSegments, scenePaintNodeBounds } = await import("../src/scenePaintGraph.ts");
  const { compositeScenePaintGraph, isSealedPaintSpan } = await import("../src/scenePaintCompositor.ts");
  const { ScenePaintVisibility } = await import("../src/scenePaintVisibility.ts");
  const { buildCanonicalRunLookup, submitPaintSpan } = await import("../src/scenePaintSpanDraws.ts");

  // Fills and strokes interleaved so source order alone cannot batch them, at
  // disjoint positions so the scheduler is free to regroup them by kind. Groups
  // and a Multiply paint split the page into several spans, and one group
  // carries a soft mask, whose contents are not page paints at all.
  const scene = createEmptyVectorScene();
  scene.pageRects = Float32Array.from([0, 0, 1000, 100]);
  scene.bounds = scene.pageBounds = { minX: 0, minY: 0, maxX: 1000, maxY: 100 };
  scene.maxHalfWidth = 0.5;
  const runs = [];
  const counts = { fill: 0, stroke: 0 };
  let position = 0;
  const add = (kind, extra = {}) => {
    runs.push({ kind, first: counts[kind]++, count: 1, ...extra });
    position += 10;
    return runs.length - 1;
  };
  const group = (children, extra = {}) => ({ kind: "group", children, alpha: 1, isolated: false,
    knockout: false, blendMode: "Normal", ...extra });
  const draw = index => ({ kind: "draw", runIndex: index });
  const stripe = count => Array.from({ length: count }, (_, index) => draw(add(index % 2 ? "stroke" : "fill")));
  const roots = [];
  roots.push(...stripe(8));
  roots.push(group(stripe(8), { alpha: 0.5 }));
  roots.push(...stripe(4));
  roots.push(draw(add("fill", { blendMode: "Multiply" })));
  const masked = stripe(2);
  const maskContents = stripe(2);
  roots.push(group(masked, { softMask: { children: maskContents, subtype: "Alpha" } }));
  roots.push(...stripe(4));
  scene.drawRuns = runs;
  scene.fillPathCount = counts.fill;
  scene.segmentCount = counts.stroke;
  scene.paintGraph = { roots };
  for (const key of ["endpoints", "primitiveMeta", "primitiveBounds", "styles"]) scene[key] = new Float32Array(scene.segmentCount * 4);
  for (const key of ["fillPathMetaA", "fillPathMetaB", "fillPathMetaC"]) scene[key] = new Float32Array(scene.fillPathCount * 4);
  runs.forEach((run, index) => {
    const x = index * 10, offset = run.first * 4;
    if (run.kind === "stroke") {
      scene.endpoints.set([x, 0, x + 1, 1], offset);
      scene.primitiveMeta.set([x + 1, 1, 0, 0], offset);
      scene.primitiveBounds.set([x, 0, x + 1, 1], offset);
    } else {
      scene.fillPathMetaA.set([0, 0, x, 0], offset);
      scene.fillPathMetaB.set([x + 1, 1, 0, 0], offset);
    }
  });
  const maskRuns = maskContents.map(node => node.runIndex);

  const visibility = new ScenePaintVisibility(scene);
  assert.equal(visibility.requiresCompositing, true, "the fixture must exercise the compositing path");
  const visibleRuns = visibility.select(scene.drawRuns);
  const plan = new VectorOrderedBatches(scene, null);
  plan.update(visibleRuns, 0.1);
  const segments = scenePaintSpanSegments(scene);
  assert.equal(segments.length, scene.drawRuns.length);
  assert.equal(plan.spanOrdered, true, "span ids rise along the plan's batches");
  assert(plan.batches.length < visibleRuns.length, "the plan must batch something for this test to mean anything");

  // Soft-mask contents are not page paints, so the plan never speaks for them.
  for (const index of maskRuns) assert.equal(plan.scheduledRuns[index], 0);
  assert.equal(plan.scheduledRuns[0], 1);

  const lookup = buildCanonicalRunLookup(scene);
  const spans = [], handed = [];
  const adapter = { acquire: () => ({}), release() {}, clear() {}, copy() {}, pass() {},
    draw: runs => { handed.push(runs); spans.push(runs.map(run => ({ ...run }))); } };
  compositeScenePaintGraph(scene, adapter, {}, () => true, null);
  assert(spans.length >= 4, "groups and a blend paint must split the document into several spans");
  // Adapters cache by span identity, so a handed-out span never changes.
  for (const runs of handed) {
    assert(isSealedPaintSpan(runs) && Object.isFrozen(runs) && runs.every(run => Object.isFrozen(run)));
    assert(runs.every(run => !scene.drawRuns.includes(run)), "spans hold copies, never the scene's own runs");
  }
  assert(!isSealedPaintSpan([...handed[0]]), "only the graph walk seals a span");
  assert(scene.drawRuns.every(run => !Object.isFrozen(run)));

  const submitted = [];
  let fallbacks = 0;
  for (const span of spans) {
    const before = submitted.length;
    submitPaintSpan(span, plan, segments, lookup, run => submitted.push(run));
    if (submitted.slice(before).some(run => !plan.batches.includes(run))) fallbacks++;
  }
  const planned = submitted.filter(run => plan.batches.includes(run));
  assert.deepEqual(planned, plan.batches,
    "every page batch is submitted exactly once, in the plan's order");
  assert.equal(fallbacks, 1, "only the soft mask's span falls back to submitting its own paints");
  assert.deepEqual({ visible: visibleRuns.length, batches: plan.batches.length, spans: spans.length,
    submitted: submitted.length }, { visible: 27, batches: 11, spans: 7, submitted: 13 },
    "27 interleaved paints across 7 spans reach the GPU as 13 draws, the mask's two included");

  // Symbolic compositor plans retain these immutable arrays while the camera
  // moves. Their canonical coverage must be resolved once, including fallback
  // spans, and invalidated whenever the ordered batch selection changes.
  const cachedPlan = new VectorOrderedBatches(scene, null);
  cachedPlan.update(visibleRuns, 0.1);
  const cachedSpan = spans[0], cachedLookup = buildCanonicalRunLookup(scene);
  const getKind = cachedLookup.get.bind(cachedLookup);
  let lookupReads = 0;
  cachedLookup.get = kind => { lookupReads++; return getKind(kind); };
  const collect = (span = cachedSpan, spanSegments = cachedPlan.segments) => {
    const result = [];
    submitPaintSpan(span, cachedPlan, spanSegments, cachedLookup, run => result.push(run));
    return result;
  };
  const initialCached = collect();
  assert(lookupReads > 0, "the first submission resolves canonical coverage");
  lookupReads = 0;
  assert.deepEqual(collect(), initialCached);
  assert.equal(lookupReads, 0, "camera-only frames reuse the resolved batch interval");
  const unchangedRevision = cachedPlan.revision;
  assert.equal(cachedPlan.update(visibleRuns, 0.1), false);
  assert.equal(cachedPlan.revision, unchangedRevision, "unchanged batches retain their cache revision");
  collect();
  assert.equal(lookupReads, 0);
  collect(cachedSpan, cachedPlan.segments.slice());
  assert(lookupReads > 0, "a replacement span map invalidates cached resolution");
  cachedPlan.update(visibleRuns.filter(run => run !== visibleRuns[0]), 0.1);
  assert(cachedPlan.revision > unchangedRevision);
  lookupReads = 0;
  assert.deepEqual(collect(), cachedSpan, "a changed scheduled selection cannot use a stale interval");
  assert(lookupReads > 0, "changed coverage is resolved again");
  lookupReads = 0;
  assert.deepEqual(collect(), cachedSpan);
  assert.equal(lookupReads, 0, "unchanged fallback spans are cached too");
  cachedPlan.update(visibleRuns, 0.1);
  assert.deepEqual(collect(), initialCached, "restoring the selection restores planned draws");

  const lodLevel = { scene, segmentCount: scene.segmentCount, tolerance: 0,
    visibleSegmentCount: 2, visibleSegmentIds: Uint32Array.of(0, 1) };
  const lodPlan = new VectorOrderedBatches(scene, { levels: [lodLevel] });
  lodPlan.update(visibleRuns, 0.1);
  const collectLod = (span = cachedSpan) => {
    const result = [];
    submitPaintSpan(span, lodPlan, lodPlan.segments, cachedLookup, run => result.push(run));
    return result;
  };
  assert.deepEqual(collectLod().map(run => run.kind).sort(), ["fill", "stroke"]);
  const maskSpan = spans.find(span => span.some(run => maskRuns.some(index =>
    runs[index].kind === run.kind && runs[index].first === run.first)));
  assert.deepEqual(collectLod(maskSpan), maskSpan);
  const lodRevision = lodPlan.revision, lodCoverageRevision = lodPlan.coverageRevision;
  lodLevel.visibleSegmentIds[0] = 4;
  lodLevel.visibleSegmentCount = 1;
  lodPlan.invalidate();
  assert(lodPlan.update(visibleRuns, 0.1));
  assert(lodPlan.revision > lodRevision);
  assert.equal(lodPlan.coverageRevision, lodCoverageRevision, "LOD-only rebuilds retain canonical coverage");
  lookupReads = 0;
  assert.deepEqual(collectLod().map(run => run.kind), ["fill"],
    "moving LOD selection into another span cannot reuse a batch interval that includes its neighbours");
  assert.deepEqual(collectLod(maskSpan), maskSpan, "LOD changes also retain fallback coverage decisions");
  assert.equal(lookupReads, 0, "LOD-only rebuilds refresh batch intervals without revisiting canonical runs");

  const glyphScene = Object.assign(createEmptyVectorScene(), {
    textInstanceCount: 4, textGlyphCount: 1,
    textInstanceA: Float32Array.from({ length: 16 }, (_value, index) => index % 4 === 0 || index % 4 === 3 ? 1 : 0),
    textInstanceB: Float32Array.from({ length: 16 }, (_value, index) => index % 4 === 0 ? index * 5 : 0),
    textInstanceC: Float32Array.from({ length: 16 }, (_value, index) => index % 4 === 3 ? 1 : 0),
    textGlyphMetaA: Float32Array.of(0, 0, 0, 0), textGlyphMetaB: Float32Array.of(1, 1, 0, 0),
    drawRuns: [{ kind: "text", first: 0, count: 2 }, { kind: "text", first: 2, count: 2 }],
    paintGraph: { roots: [draw(0), group([draw(1)], { alpha: 0.5 })] }
  });
  const glyphData = { exactInstanceCount: 4, coarseInstanceCount: 2, runs: [
    { exactStart: 0, exactCount: 2, coarseIndex: 0, bounds: { minX: 0, minY: 0, maxX: 21, maxY: 1 } },
    { exactStart: 2, exactCount: 2, coarseIndex: 1, bounds: { minX: 40, minY: 0, maxX: 61, maxY: 1 } }
  ] };
  const glyphSelection = new OrderedTextLodSelection(glyphScene, glyphData);
  glyphSelection.update({ instanceIds: Uint32Array.of(0, 1, 2, 3), changed: true });
  const glyphPlan = new VectorOrderedBatches(glyphScene, null);
  glyphPlan.setTextSelection(glyphSelection);
  glyphPlan.update(glyphScene.drawRuns, 0.1);
  const glyphSpans = glyphScene.drawRuns.map(run => [{ ...run }]);
  const glyphLookup = buildCanonicalRunLookup(glyphScene), getGlyphKind = glyphLookup.get.bind(glyphLookup);
  let glyphLookupReads = 0;
  glyphLookup.get = kind => { glyphLookupReads++; return getGlyphKind(kind); };
  const collectGlyphIds = span => {
    const ids = [];
    submitPaintSpan(span, glyphPlan, glyphPlan.segments, glyphLookup, run => {
      for (let index = run.first; index < run.first + run.count; index++) ids.push(glyphPlan.uintInstances[index * 2]);
    });
    return ids;
  };
  assert.deepEqual(collectGlyphIds(glyphSpans[0]), [0, 1]);
  assert.deepEqual(collectGlyphIds(glyphSpans[1]), [2, 3]);
  const glyphCoverageRevision = glyphPlan.coverageRevision;
  glyphSelection.update({ instanceIds: Uint32Array.of(5), changed: true });
  glyphPlan.setTextSelection(glyphSelection);
  assert(glyphPlan.update(glyphScene.drawRuns, 0.1));
  assert.equal(glyphPlan.coverageRevision, glyphCoverageRevision);
  glyphLookupReads = 0;
  assert.deepEqual(collectGlyphIds(glyphSpans[0]), [], "an empty glyph LOD span never submits the neighbouring batch");
  assert.deepEqual(collectGlyphIds(glyphSpans[1]), [5], "the following span finds its relocated coarse glyph batch");
  assert.equal(glyphLookupReads, 0, "glyph LOD changes refresh ranges without rescanning source paints");

  // A genuine opacity group anywhere in a document selects the compositor
  // globally. Ordinary layer wrappers elsewhere must still share one span.
  const layerRuns = runs.slice(0, 8).map(run => ({ ...run }));
  layerRuns[2].optionalContent = 1;
  const inheritedChild = Object.freeze(draw(0));
  const sameConditionChild = Object.freeze({ ...draw(2), optionalContent: 0 });
  const layerRoots = [
    group([inheritedChild], { optionalContent: 0 }),
    group([draw(1)], { optionalContent: 0 }),
    group([sameConditionChild], { optionalContent: 0 }),
    draw(3), group([draw(4), draw(5)], { optionalContent: 0 }),
    group([draw(6), draw(7)], { optionalContent: 0, alpha: 0.5 })
  ];
  const freezeNodes = nodes => {
    for (const node of nodes) {
      if (node.kind === "group") freezeNodes(node.children);
      Object.freeze(node);
    }
    return Object.freeze(nodes);
  };
  const layerScene = { ...scene, drawRuns: layerRuns, paintGraph: { roots: freezeNodes(layerRoots) } };
  const normalized = normalizeScenePaintGraph(layerScene);
  assert.equal(normalized.length, 7, "ordinary layer wrappers flatten while the opacity group survives");
  assert.equal(normalized[0].optionalContent, 0);
  assert.notEqual(normalized[0], inheritedChild, "condition inheritance clones the source node");
  assert.equal(inheritedChild.optionalContent, undefined, "the source graph is immutable");
  assert.equal(normalized[2], sameConditionChild, "an identical existing condition needs no replacement");
  assert.equal(normalized[6].alpha, 0.5, "real opacity remains a composite boundary");
  assert.equal(normalizeScenePaintGraph(layerScene), normalized, "normalization is cached independently of visibility");
  const layerSegments = scenePaintSpanSegments(layerScene);
  assert.equal(new Set(layerSegments.slice(0, 6)).size, 1, "ordinary layers share one span");
  assert.notEqual(layerSegments[5], layerSegments[6], "group opacity splits the span");
  const layerPlan = new VectorOrderedBatches(layerScene, null);
  layerPlan.update(layerRuns, 0.1);
  assert.equal(layerPlan.batches.length, 4, "eight paints with an opacity boundary need only four batches");
  const drawIndices = (target, visible) => planScenePaintPasses(target, visible)
    .filter(pass => pass.kind === "draw").map(pass => pass.runIndex);
  for (const layerVisible of [false, true]) for (const runVisible of [false, true]) {
    const visible = id => id === undefined || (id === 0 ? layerVisible : runVisible);
    const expected = drawIndices(layerScene, visible);
    assert.deepEqual(drawIndices({ ...layerScene, paintGraph: { roots: normalized } }, visible), expected,
      "inherited node conditions and run-owned conditions retain their intersection after a layer toggle");
    const layerSpans = [];
    compositeScenePaintGraph(layerScene, { ...adapter, draw: span => layerSpans.push(span) }, {}, visible, null);
    const actual = layerSpans.flatMap(span => span.flatMap(range => layerRuns.flatMap((run, index) =>
      run.kind === range.kind && run.first >= range.first && run.first + run.count <= range.first + range.count ? [index] : [])));
    assert.deepEqual(actual, expected, "the compositor paints exactly the visible source paints");
    assert.equal(layerSpans.length, layerVisible ? 2 : 1, "only the real opacity effect splits visible spans");
  }

  // Technical drawings can wrap every stroke/fill in a singleton Darken
  // group. Equal source colors can share one group without changing a run,
  // clip, optional-content condition, or the canonical source graph.
  const darkenScene = createEmptyVectorScene();
  const darkenCount = 256;
  darkenScene.pageRects = Float32Array.of(0, 0, darkenCount * 3, 10);
  darkenScene.fillPathCount = darkenCount;
  for (const key of ["fillPathMetaA", "fillPathMetaB", "fillPathMetaC"]) darkenScene[key] = new Float32Array(darkenCount * 4);
  darkenScene.drawRuns = Array.from({ length: darkenCount }, (_value, index) => ({ kind: "fill", first: index, count: 1 }));
  for (let index = 0; index < darkenCount; index++) {
    darkenScene.fillPathMetaA.set([0, 0, index * 3, 0], index * 4);
    darkenScene.fillPathMetaB.set([index * 3 + 1, 1, 0.25, 0.5], index * 4);
    darkenScene.fillPathMetaC.set([0, 0, 0.75, 0.5], index * 4);
  }
  darkenScene.paintGraph = { roots: freezeNodes(darkenScene.drawRuns.map((_run, index) =>
    group([{ ...draw(index), optionalContent: index % 2 }], { blendMode: "Darken" }))) };
  const darkenSource = structuredClone(darkenScene);
  const mergedDarken = normalizeScenePaintGraph(darkenScene);
  assert.equal(mergedDarken.length, 1, "long equal-color Darken spans group without a paint-count limit");
  assert.deepEqual(mergedDarken[0].children, darkenScene.paintGraph.roots.map(node => node.children[0]),
    "merged sources retain every child condition and paint in source order");
  const separateDarken = normalizeScenePaintGraph(darkenScene, false);
  assert.equal(separateDarken.length, darkenCount, "disabled color batching retains singleton groups");
  assert.equal(normalizeScenePaintGraph(darkenScene), mergedDarken, "enabled normalization retains its own cached graph");
  assert.equal(normalizeScenePaintGraph(darkenScene, false), separateDarken, "disabled normalization retains its own cached graph");
  assert.equal(new Set(scenePaintSpanSegments(darkenScene)).size, 1, "the merged Darken source has one batchable span");
  assert.equal(new Set(scenePaintSpanSegments(darkenScene, false)).size, darkenCount, "disabled spans keep every blend boundary");
  const mergedBounds = scenePaintNodeBounds(darkenScene), separateBounds = scenePaintNodeBounds(darkenScene, false);
  assert(mergedBounds.nodes.has(mergedDarken[0].children), "bounds address the enabled graph's merged child list");
  assert(separateBounds.nodes.has(separateDarken[0].children), "bounds address the disabled graph's original child lists");
  assert.notEqual(mergedBounds, separateBounds, "group extent caches follow color-batching eligibility");
  assert.deepEqual(darkenScene, darkenSource, "normalization never rewrites canonical paints or metadata");
  for (const change of [
    target => { target.fillPathMetaB[6] = 0.5; },
    target => { target.fillPathMetaC[6] = NaN; },
    target => { target.paintGraph.roots[1].alpha = 0.5; },
    target => { target.paintGraph.roots[1].softMask = { children: [], subtype: "Alpha" }; },
    target => { target.paintGraph.roots[1].knockout = true; },
    target => { target.paintGraph.roots[1].optionalContent = 1; },
    target => { target.paintGraph.roots[1].alphaIsShape = true; },
    target => { target.drawRuns[1].blendMode = "Multiply"; },
    target => { target.fillPathMetaC = new Float32Array(0); },
    target => { target.drawRuns[1].count = 2; target.fillPathMetaB[10] = 0.5; },
    target => {
      target.fillPathMetaB[2] = target.fillPathMetaB[3] = target.fillPathMetaC[2] = 0;
      target.drawRuns[1] = { kind: "text", first: 0, count: 1 };
      target.textInstanceC = Float32Array.of(0, 0, 0, 0.5);
    }
  ]) {
    const barrier = structuredClone(darkenScene);
    barrier.drawRuns = barrier.drawRuns.slice(0, 2);
    barrier.paintGraph.roots = barrier.paintGraph.roots.slice(0, 2);
    change(barrier);
    assert.equal(normalizeScenePaintGraph(barrier).length, 2,
      "color differences, unknown colors, effects and differing group conditions retain boundaries");
  }
  const knockedDarken = structuredClone(darkenScene);
  knockedDarken.paintGraph.roots = [group([group(knockedDarken.paintGraph.roots, { alpha: 0.5 })], { knockout: true })];
  assert.equal(normalizeScenePaintGraph(knockedDarken)[0].children[0].children.length, darkenCount,
    "Darken groups never merge under a knockout ancestor");
  const textDarken = structuredClone(darkenScene);
  textDarken.drawRuns = [0, 1].map(first => ({ kind: "text", first, count: 1 }));
  textDarken.paintGraph.roots = textDarken.paintGraph.roots.slice(0, 2);
  textDarken.textInstanceC = Float32Array.of(0.501, 0.501, 0.501, 0.5, 128 / 255, 128 / 255, 128 / 255, 0.5);
  assert.equal(normalizeScenePaintGraph(textDarken).length, 1,
    "text color equivalence uses the uploaded RGBA8_UNORM values");
  const crossKindDarken = structuredClone(darkenScene);
  crossKindDarken.segmentCount = darkenCount / 2;
  crossKindDarken.fillPathCount = darkenCount / 2;
  for (const key of ["endpoints", "primitiveMeta", "primitiveBounds", "styles"]) crossKindDarken[key] = new Float32Array(crossKindDarken.segmentCount * 4);
  crossKindDarken.drawRuns = Array.from({ length: darkenCount }, (_value, index) =>
    ({ kind: index % 2 ? "stroke" : "fill", first: Math.floor(index / 2), count: 1 }));
  for (let index = 0; index < crossKindDarken.segmentCount; index++) {
    const x = index * 3, offset = index * 4;
    crossKindDarken.endpoints.set([x, 0, x + 1, 1], offset);
    crossKindDarken.primitiveMeta.set([x + 1, 1, 0, 0], offset);
    crossKindDarken.primitiveBounds.set([x, 0, x + 1, 1], offset);
    crossKindDarken.styles.set([0.5, 0.25, 0.5, 0.75], offset);
  }
  const crossKindPlan = new VectorOrderedBatches(crossKindDarken, null);
  crossKindPlan.update(crossKindDarken.drawRuns, 0.1);
  assert.equal(normalizeScenePaintGraph(crossKindDarken).length, 1,
    "equal float RGB stroke/fill sources share one Darken composite");
  assert.equal(crossKindPlan.batches.length, 2, "interleaved stroke/fill sources batch into one draw per program");
  const assertCrossKindInstances = () => {
    for (const kind of ["stroke", "fill"]) {
      const ids = crossKindPlan.batches.filter(batch => batch.kind === kind).flatMap(batch =>
        Array.from({ length: batch.count }, (_value, index) => crossKindPlan.uintInstances[(batch.first + index) * 2]));
      assert.deepEqual(ids, Array.from({ length: darkenCount / 2 }, (_value, index) => index),
        "cross-kind batching draws every canonical primitive exactly once");
    }
  };
  assertCrossKindInstances();
  crossKindPlan.setColorCommutationEnabled(false);
  crossKindPlan.update(crossKindDarken.drawRuns, 0.1);
  assert.equal(crossKindPlan.batches.length, darkenCount, "color overrides restore each stroke/fill Darken effect");
  assertCrossKindInstances();
  crossKindPlan.setColorCommutationEnabled(true);
  crossKindPlan.update(crossKindDarken.drawRuns, 0.1);
  assert.equal(crossKindPlan.batches.length, 2, "restoring source colors regroups cross-kind draws");
  assertCrossKindInstances();

  // Black Darken is Normal source-over even at antialiased edges and over a
  // translucent backdrop. Removing its wrappers retains source indices and
  // joins ordinary paints into the enclosing submission span.
  const blackScene = structuredClone(crossKindDarken);
  for (let index = 0; index < blackScene.segmentCount; index++) blackScene.styles.fill(0, index * 4 + 1, index * 4 + 4);
  for (let index = 0; index < blackScene.fillPathCount; index++) {
    blackScene.fillPathMetaB.fill(0, index * 4 + 2, index * 4 + 4);
    blackScene.fillPathMetaC[index * 4 + 2] = 0;
  }
  const blackSource = structuredClone(blackScene);
  const blackNodes = normalizeScenePaintGraph(blackScene);
  assert.deepEqual(blackNodes, blackScene.paintGraph.roots.map(node => node.children[0]),
    "black Darken wrappers flatten to their own canonical paints");
  assert.equal(new Set(scenePaintSpanSegments(blackScene)).size, 1, "black paint shares one enclosing span");
  const tintedBlackNodes = normalizeScenePaintGraph(blackScene, true, false);
  assert.equal(tintedBlackNodes.length, 1, "tinting black retains the existing equal-RGB batching");
  assert.equal(tintedBlackNodes[0].kind, "group", "tinted source black still requires its Darken composite");
  assert.equal(tintedBlackNodes[0].children.length, darkenCount);
  assert.equal(normalizeScenePaintGraph(blackScene, true, false), tintedBlackNodes, "tint eligibility has its own graph cache");
  assert.notEqual(scenePaintSpanSegments(blackScene), scenePaintSpanSegments(blackScene, true, false),
    "tint eligibility has matching span caches");
  assert(scenePaintNodeBounds(blackScene, true, false).nodes.has(tintedBlackNodes[0].children),
    "tint eligibility has matching group bounds");
  assert.equal(normalizeScenePaintGraph(blackScene, false).length, darkenCount,
    "primitive recoloring disables the black shortcut alongside color batching");
  assert.deepEqual(blackScene, blackSource, "black normalization leaves the canonical graph and colors untouched");
  const blackPlan = new VectorOrderedBatches(blackScene, null);
  blackPlan.update(blackScene.drawRuns, 0.1);
  const flatBlackSegments = blackPlan.segments;
  assert.equal(blackPlan.blackDarkenSourceOverEnabled, true);
  blackPlan.setBlackDarkenSourceOverEnabled(false);
  blackPlan.update(blackScene.drawRuns, 0.1);
  assert.equal(blackPlan.colorBatchingEnabled, true, "global tint retains equal-color batching");
  assert.equal(blackPlan.blackDarkenSourceOverEnabled, false, "global tint disables only the black shortcut");
  assert.notEqual(blackPlan.segments, flatBlackSegments, "global tint rebuilds the plan's span schedule");
  assert.equal(blackPlan.batches.length, 2, "tinted black still batches into one draw per vector program");
  blackPlan.setColorCommutationEnabled(false);
  blackPlan.update(blackScene.drawRuns, 0.1);
  assert.equal(blackPlan.blackDarkenSourceOverEnabled, false, "primitive overrides retain every black group effect");
  assert.equal(blackPlan.batches.length, darkenCount);
  blackPlan.setColorCommutationEnabled(true);
  blackPlan.update(blackScene.drawRuns, 0.1);
  assert.equal(blackPlan.blackDarkenSourceOverEnabled, false, "restoring primitive colors remembers the global tint");
  assert.equal(blackPlan.batches.length, 2);
  blackPlan.setBlackDarkenSourceOverEnabled(true);
  blackPlan.update(blackScene.drawRuns, 0.1);
  assert.equal(blackPlan.segments, flatBlackSegments, "restoring source black reuses the original span graph");
  assert.equal(blackPlan.instanceCount, darkenCount, "tint and recolor transitions retain every canonical primitive");
  const conditionedBlack = structuredClone(blackScene);
  conditionedBlack.paintGraph.roots = [group([draw(0)], { blendMode: "Darken", optionalContent: 0 })];
  assert.equal(normalizeScenePaintGraph(conditionedBlack)[0].optionalContent, 0,
    "a flattened black paint inherits its group visibility condition");
  for (const change of [
    target => { target.paintGraph.roots[0].alpha = 0.5; },
    target => { target.paintGraph.roots[0].softMask = { children: [], subtype: "Alpha" }; },
    target => { target.paintGraph.roots[0].knockout = true; },
    target => { target.paintGraph.roots[0].optionalContent = 1; },
    target => { target.drawRuns[0].blendMode = "Multiply"; },
    target => { target.fillPathMetaB[2] = 0.1; },
    target => { target.fillPathMetaC[2] = NaN; },
    target => { target.paintGraph.roots[0].children = []; },
    target => { target.paintGraph.roots = [group(target.paintGraph.roots, { knockout: true })]; }
  ]) {
    const protectedBlack = structuredClone(blackScene);
    protectedBlack.paintGraph.roots = protectedBlack.paintGraph.roots.slice(0, 1);
    change(protectedBlack);
    assert.equal(normalizeScenePaintGraph(protectedBlack)[0].kind, "group",
      "opacity, masks, knockout, condition intersections, blends, unknown colors and empty groups retain their wrapper");
  }

  // Every surface a group composites through is transparent outside the group's
  // own paints, so all but the root's backdrop copy carry a rectangle, and none
  // of them reaches past the page.
  const operations = [];
  const boundedAdapter = { acquire: () => ({}), release() {}, draw() {},
    clear: (_surface, _color, bounds) => operations.push(["clear", bounds]),
    copy: (_source, _destination, bounds) => operations.push(["copy", bounds]),
    pass: operation => operations.push([`pass${operation.operation}`, operation.bounds]) };
  compositeScenePaintGraph(scene, boundedAdapter, {}, () => true, null);
  const unbounded = operations.filter(([, bounds]) => !bounds);
  assert.deepEqual(unbounded.map(([name]) => name), ["copy"],
    "only the root's backdrop copy, which seeds the whole result, stays unbounded");
  assert(operations.length > 6, "the fixture must exercise several composite operations");
  for (const [name, bounds] of operations) {
    if (!bounds) continue;
    assert([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite), `${name} bounds are finite`);
    assert(bounds.minX >= scene.pageBounds.minX - 1 && bounds.maxX <= scene.pageBounds.maxX + 1,
      `${name} bounds stay on the page`);
  }

  // Profiling must not disable destination blending or lose scissor bounds:
  // either change adds GPU work and makes the diagnostic measure itself.
  const previousDebugStats = globalThis.HEPR_DEBUG_COMPOSITE_STATS;
  const previousConsoleInfo = console.info;
  try {
    console.info = () => {};
    for (const blendsPasses of [false, true]) {
      const traces = [];
      for (const enabled of [false, true]) {
        globalThis.HEPR_DEBUG_COMPOSITE_STATS = enabled;
        const trace = [];
        let nextSurface = 0;
        const tracedAdapter = {
          blendsPasses,
          acquire() { const surface = ++nextSurface; trace.push(["acquire", surface]); return surface; },
          release: surface => trace.push(["release", surface]),
          clear: (surface, color, bounds) => trace.push(["clear", surface, color, bounds]),
          copy: (source, destination, bounds) => trace.push(["copy", source, destination, bounds]),
          draw: (runs, destination, shapeOnly) => trace.push(["draw", runs, destination, shapeOnly]),
          pass: (operation, destination) => trace.push(["pass", operation, destination])
        };
        const result = compositeScenePaintGraph(scene, tracedAdapter, 0, () => true, null);
        tracedAdapter.release(result);
        traces.push(trace);
      }
      assert.deepEqual(traces[1], traces[0],
        `diagnostics preserve every operation, capability and bound with blendsPasses=${blendsPasses}`);
      assert(traces[0].some(([name, operation]) => name === "pass" && operation.operation === (blendsPasses ? 6 : 0)),
        "the fixture must exercise the destination blending decision");
    }
  } finally {
    console.info = previousConsoleInfo;
    if (previousDebugStats === undefined) delete globalThis.HEPR_DEBUG_COMPOSITE_STATS;
    else globalThis.HEPR_DEBUG_COMPOSITE_STATS = previousDebugStats;
  }

  // Without a plan, or with one whose spans do not rise, every paint is its own draw.
  const direct = [];
  submitPaintSpan(spans[0], null, segments, lookup, run => direct.push(run));
  assert.deepEqual(direct, spans[0], "no plan submits the span's own paints");
  const unordered = [];
  plan.spanOrdered = false;
  submitPaintSpan(spans[0], plan, segments, lookup, run => unordered.push(run));
  assert.deepEqual(unordered, spans[0], "an out-of-order plan is not used");
  plan.spanOrdered = true;

  // Sorting by span makes the group come first, but it cannot reverse the
  // two overlapping paints within the group. The graph must still decide.
  const reversed = { ...createEmptyVectorScene(), pageRects: scene.pageRects, drawRuns: [
    { kind: "fill", first: 0, count: 1 }, { kind: "fill", first: 1, count: 1 }, { kind: "fill", first: 2, count: 1 }
  ], fillPathCount: 3, fillPathMetaA: new Float32Array(12), fillPathMetaC: new Float32Array(12),
    fillPathMetaB: Float32Array.of(10, 10, 1, 0, 10, 10, 0, 1, 10, 10, 0, 0),
    paintGraph: { roots: [group([draw(1), draw(0)], { alpha: 0.5 }), draw(2)] } };
  const reversedPlan = new VectorOrderedBatches(reversed, null);
  const reversedLookup = buildCanonicalRunLookup(reversed);
  for (const scale of [null, 0.1]) {
    reversedPlan.update(reversed.drawRuns, scale);
    const draws = [];
    submitPaintSpan([reversed.drawRuns[1], reversed.drawRuns[0]], reversedPlan, reversedPlan.segments, reversedLookup,
      run => draws.push(run));
    assert.deepEqual(draws, [reversed.drawRuns[1], reversed.drawRuns[0]], "a reversed span keeps graph order");
  }

  const singleton = [];
  submitPaintSpan([runs[0]], plan, segments, lookup, run => singleton.push(run));
  assert.deepEqual(singleton, [runs[0]], "one canonical run cannot expand into neighbouring paints");

  const knockout = { ...scene, drawRuns: [
    { kind: "fill", first: 0, count: 2, blendMode: "Multiply" },
    { kind: "fill", first: 2, count: 1 },
    { kind: "stroke", first: 0, count: 1 }
  ], paintGraph: { roots: [group([draw(0), draw(1), draw(2)], { knockout: true })] } };
  const knockoutSegments = scenePaintSpanSegments(knockout);
  assert.equal(new Set(knockoutSegments).size, 3, "each knockout child has an independent span");
  const knockoutPlan = new VectorOrderedBatches(knockout, null);
  knockoutPlan.update(knockout.drawRuns, 0.1);
  const part = { ...knockout.drawRuns[0], first: 1, count: 1, blendMode: undefined };
  const partial = [];
  submitPaintSpan([part], knockoutPlan, knockoutSegments, buildCanonicalRunLookup(knockout), run => partial.push(run));
  assert.deepEqual(partial, [part], "one blended primitive never expands to its multi-object canonical run");

  console.log("Composite span batching: span ids, plan coverage, soft-mask fallback and ordering passed");
} finally { hooks.deregister(); }
