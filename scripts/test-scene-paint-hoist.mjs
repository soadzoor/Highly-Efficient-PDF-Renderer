import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });
try {
  const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
  const { normalizeScenePaintGraph, scenePaintGraphSpanOrdered, scenePaintSpanSegments } = await import("../src/scenePaintGraph.ts");
  const { strokeLodOverviewAllowed, strokePaintGroups } = await import("../src/vectorStrokePaintOrder.ts");
  const { compositeScenePaintGraph } = await import("../src/scenePaintCompositor.ts");
  const { buildCanonicalRunLookup, submitPaintSpan } = await import("../src/scenePaintSpanDraws.ts");
  const { VectorOrderedBatches } = await import("../src/vectorOrderedBatches.ts");
  const { ThreeVectorDrawPlan } = await import("../src/threeVectorDrawPlan.ts");
  const { paintScene } = await import("../src/paintOrdering.ts");

  // Four 100-unit pages in a row, 50 units apart. Each paint is a unit box
  // well inside its page, apart from the others; fills and strokes alternate,
  // so no two neighbouring plain roots are consecutive strokes unless a test
  // asks for it. Over 1024 runs, the scheduler holds a minification margin,
  // so the graph may move root paints ahead of composites on other pages.
  const PAGE = 100, PITCH = 150;
  const build = (layout, { pages = 4 } = {}) => {
    const scene = createEmptyVectorScene();
    scene.pageRects = Float32Array.from({ length: pages * 4 }, (_, index) =>
      [Math.floor(index / 4) * PITCH, 0, Math.floor(index / 4) * PITCH + PAGE, PAGE][index % 4]);
    scene.bounds = scene.pageBounds = { minX: 0, minY: 0, maxX: (pages - 1) * PITCH + PAGE, maxY: PAGE };
    scene.maxHalfWidth = 0.5;
    const runs = [], boxes = [];
    const counts = { fill: 0, stroke: 0 };
    const add = (kind, box, extra = {}) => {
      runs.push({ kind, first: counts[kind]++, count: 1, ...extra });
      boxes.push(box);
      return { kind: "draw", runIndex: runs.length - 1 };
    };
    const slot = (page, index) => {
      const x = page * PITCH + 5 + (index % 40) * 2, y = 5 + Math.floor(index / 40) * 2;
      return [x, y, x + 1, y + 1];
    };
    const plain = (page, count, start = 0) => Array.from({ length: count }, (_, index) =>
      add((start + index) % 2 ? "stroke" : "fill", slot(page, start + index)));
    const roots = layout({ add, slot, plain });
    scene.drawRuns = runs;
    scene.fillPathCount = counts.fill;
    scene.segmentCount = counts.stroke;
    scene.paintGraph = { roots };
    for (const key of ["endpoints", "primitiveMeta", "primitiveBounds", "styles"]) scene[key] = new Float32Array(scene.segmentCount * 4);
    for (const key of ["fillPathMetaA", "fillPathMetaB", "fillPathMetaC"]) scene[key] = new Float32Array(scene.fillPathCount * 4);
    runs.forEach((run, index) => {
      const [minX, minY, maxX, maxY] = boxes[index], offset = run.first * 4;
      if (run.kind === "stroke") {
        scene.endpoints.set([minX, minY, maxX, maxY], offset);
        scene.primitiveMeta.set([maxX, maxY, 0, 0], offset);
        scene.primitiveBounds.set([minX, minY, maxX, maxY], offset);
      } else {
        scene.fillPathMetaA.set([0, 0, minX, minY], offset);
        scene.fillPathMetaB.set([maxX, maxY, 0, 0], offset);
      }
    });
    return scene;
  };
  const group = (children, extra = {}) => ({ kind: "group", children, alpha: 0.5, isolated: false,
    knockout: false, blendMode: "Normal", ...extra });
  const runsOf = nodes => nodes.flatMap(node => node.kind === "group" ? runsOf(node.children) : [node.runIndex]);
  // Normalization copies groups, so lists compare by what each node paints.
  const shape = nodes => nodes.map(node => node.kind === "group" ? `group ${runsOf(node.children)}` : node.runIndex);

  // Page 1 has a Multiply paint in the middle; page 2 opens with a translucent
  // group. Pages 0 and 3 never meet either composite.
  const parts = {};
  const scene = build(({ add, slot, plain }) => {
    parts.p0 = plain(0, 260);
    parts.p1a = plain(1, 100);
    parts.multiply = add("fill", slot(1, 100), { blendMode: "Multiply" });
    parts.p1b = plain(1, 159, 101);
    parts.group = group(plain(2, 2));
    parts.p2 = plain(2, 258, 2);
    parts.p3 = plain(3, 260);
    return [...parts.p0, ...parts.p1a, parts.multiply, ...parts.p1b, parts.group, ...parts.p2, ...parts.p3];
  });
  assert(scene.drawRuns.length >= 1024, "the fixture must be large enough for the scheduler's margin");
  const roots = normalizeScenePaintGraph(scene);
  assert.deepEqual(shape(roots), shape([...parts.p0, ...parts.p1a, ...parts.p3, parts.multiply, ...parts.p1b, parts.group, ...parts.p2]),
    "paints on pages no composite reaches join the first span; paints after a composite on their page stay after it");
  assert.equal(normalizeScenePaintGraph(scene), roots, "the moved graph is cached like any other");

  // Two viewers of the same source can request different policies without
  // changing their common geometry or invalidating each other's cached spans.
  const strict = paintScene(scene, "strict");
  assert.equal(paintScene(scene, "strict"), strict);
  assert.equal(strict.endpoints, scene.endpoints);
  assert.deepEqual(shape(normalizeScenePaintGraph(strict)), shape(scene.paintGraph.roots));
  const strictPlan = new VectorOrderedBatches(scene, null, undefined, "strict");
  const strictThree = new ThreeVectorDrawPlan(scene, null, false, "strict");
  strictPlan.update(scene.drawRuns, 32);
  strictThree.update(32);
  assert.deepEqual(strictPlan.segments, scenePaintSpanSegments(strict));
  assert.deepEqual(strictThree.segments, strictPlan.segments);
  assert(!strictPlan.paintOrderApproximated && !strictThree.paintOrderApproximated);
  assert.equal(strictPlan.update(scene.drawRuns, 31), false, "same coverage bucket reuses the strict plan");
  assert.equal(normalizeScenePaintGraph(scene), roots);
  assert.throws(() => paintScene(scene, "unknown"), /paintOrdering/);

  const segments = scenePaintSpanSegments(scene);
  const span = nodes => new Set(nodes.map(node => segments[node.runIndex]));
  assert.deepEqual([...span([...parts.p0, ...parts.p1a, ...parts.p3])], [segments[parts.p0[0].runIndex]],
    "pages 0 and 3 and the start of page 1 share one span");
  assert(segments[parts.p3[0].runIndex] < segments[parts.multiply.runIndex]);
  assert(segments[parts.p1b[0].runIndex] > segments[parts.multiply.runIndex]);
  assert(segments[parts.p2[0].runIndex] > segments[parts.group.children[1].runIndex]);
  assert.equal(scenePaintGraphSpanOrdered(scene), true, "each span still lists its paints in source order");
  assert.equal(scenePaintGraphSpanOrdered(scene, true), true, "every run is still visited exactly once");
  assert.equal(strokeLodOverviewAllowed(scene), false, "a Multiply paint never admits overview levels");

  // The native plan takes paints in span order, so its batches stay in span
  // order and one batched submission draws pages 0 and 3 together.
  const plan = new VectorOrderedBatches(scene, null);
  plan.update(scene.drawRuns, 32);
  assert(plan.paintOrderApproximated);
  assert.notDeepEqual(strictPlan.segments, plan.segments);
  plan.update(scene.drawRuns, 0.01);
  assert.equal(plan.spanOrdered, true, "batches stay in span order");
  const lookup = buildCanonicalRunLookup(scene);
  const spans = [];
  compositeScenePaintGraph(scene, {
    acquire: () => ({}), release() {}, clear() {}, copy() {}, pass() {},
    draw(spanRuns) {
      const draws = [];
      submitPaintSpan(spanRuns, plan, segments, lookup, run => draws.push(run));
      spans.push({ runs: spanRuns.reduce((sum, run) => sum + run.count, 0), draws: draws.length });
    }
  }, {}, () => true, null, false);
  assert.equal(spans[0].runs, parts.p0.length + parts.p1a.length + parts.p3.length, "the first span covers all three stretches");
  assert(spans[0].draws * 10 < spans[0].runs, `the first span is batched (${spans[0].draws} draws)`);

  // Three takes the same span order, with or without a pixel scale.
  const threePlan = new ThreeVectorDrawPlan(scene);
  assert.equal(threePlan.spanOrdered, true);
  const rising = order => order.every((run, index) => index === 0 || segments[order[index - 1]] <= segments[run]);
  assert(rising(threePlan.order), "the canonical submission order follows the spans");
  threePlan.update(0.01);
  assert(rising(threePlan.order), "the scheduled submission order follows the spans");
  for (const node of parts.p3) assert(threePlan.positions[node.runIndex] < threePlan.positions[parts.multiply.runIndex]);

  // A paint whose extent reaches page 1 from page 3 links pages 1 to 3 into
  // one page group: it, and everything after it there, stays in place.
  const linked = {};
  const linkedScene = build(({ add, slot, plain }) => {
    linked.p0 = plain(0, 260);
    linked.multiply = add("fill", slot(1, 0), { blendMode: "Multiply" });
    linked.p1 = plain(1, 259, 1);
    linked.p3 = plain(3, 259);
    linked.wide = add("fill", [PITCH + 10, 10, 3 * PITCH + 10, 20]);
    linked.p2 = plain(2, 260);
    return [...linked.p0, linked.multiply, ...linked.p1, ...linked.p3, linked.wide, ...linked.p2];
  });
  assert.deepEqual(shape(normalizeScenePaintGraph(linkedScene)),
    shape([...linked.p0, linked.multiply, ...linked.p1, ...linked.p3, linked.wide, ...linked.p2]),
    "pages linked through an overlapping paint keep their order around the composite");

  // The hairline's center misses its clip by 0.1 units, but its coverage
  // can still reach the Multiply paint inside the clip.
  const clipped = build(({ add, plain }) => [
    ...plain(0, 1024),
    add("fill", [155, 5, 160, 10], { blendMode: "Multiply" }),
    add("stroke", [160.1, 5, 160.1, 10], { clipIndex: 0 })
  ]);
  clipped.clipPaths = [{ parent: -1, edges: new Float32Array([150, 0, 160, 0, 160, 10, 150, 10, 150, 0]) }];
  assert.deepEqual(shape(normalizeScenePaintGraph(clipped)).slice(-2), [1024, 1025],
    "clipping before applying the coverage margin must not move a hairline across a composite");

  // Vector LOD may merge consecutive strokes of adjacent runs, so such runs
  // move together: the page-3 stroke follows the page-1 stroke after the
  // composite, and the rest of page 3 follows it.
  const glued = {};
  const gluedScene = build(({ add, slot, plain }) => {
    glued.p0 = plain(0, 260);
    glued.multiply = add("fill", slot(1, 0), { blendMode: "Multiply" });
    glued.p1 = plain(1, 258, 2);
    glued.stroke1 = add("stroke", slot(1, 300));
    glued.stroke3 = add("stroke", slot(3, 0));
    glued.p3 = plain(3, 258, 2);
    glued.p2 = plain(2, 260);
    return [...glued.p0, glued.multiply, ...glued.p1, glued.stroke1, glued.stroke3, ...glued.p3, ...glued.p2];
  });
  assert.equal(gluedScene.drawRuns[glued.stroke1.runIndex].first + 1, gluedScene.drawRuns[glued.stroke3.runIndex].first);
  assert.deepEqual(shape(normalizeScenePaintGraph(gluedScene)),
    shape([...glued.p0, ...glued.p2, glued.multiply, ...glued.p1, glued.stroke1, glued.stroke3, ...glued.p3]),
    "a stroke run never leaves the span of the stroke run before it");
  const strokeGroups = strokePaintGroups(gluedScene);
  const segmentsGlued = scenePaintSpanSegments(gluedScene, true, false);
  assert.equal(segmentsGlued[glued.stroke1.runIndex], segmentsGlued[glued.stroke3.runIndex]);
  assert(strokeGroups, "the moved graph still admits paint groups");

  // A paint whose extent cannot be measured keeps everything after it in place.
  const unmeasured = {};
  const unmeasuredScene = build(({ add, slot, plain }) => {
    unmeasured.p0 = plain(0, 520);
    unmeasured.multiply = add("fill", slot(1, 0), { blendMode: "Multiply" });
    unmeasured.p1 = plain(1, 259, 1);
    unmeasured.nan = add("fill", [NaN, NaN, NaN, NaN]);
    unmeasured.p3 = plain(3, 520);
    return [...unmeasured.p0, unmeasured.multiply, ...unmeasured.p1, unmeasured.nan, ...unmeasured.p3];
  });
  assert.deepEqual(shape(normalizeScenePaintGraph(unmeasuredScene)),
    shape([...unmeasured.p0, unmeasured.multiply, ...unmeasured.p1, unmeasured.nan, ...unmeasured.p3]));

  // Below the scheduler's paint count, and where overview levels may merge
  // strokes across paints, the graph keeps source order.
  const small = {};
  const smallScene = build(({ add, slot, plain }) => {
    small.p0 = plain(0, 20);
    small.multiply = add("fill", slot(1, 0), { blendMode: "Multiply" });
    small.p3 = plain(3, 20);
    return [...small.p0, small.multiply, ...small.p3];
  });
  assert.deepEqual(shape(normalizeScenePaintGraph(smallScene)), shape([...small.p0, small.multiply, ...small.p3]));
  const darken = {};
  const darkenScene = build(({ plain }) => {
    darken.p0 = plain(0, 400);
    darken.group = group(plain(1, 2), { alpha: 1, blendMode: "Darken", isolated: true });
    darken.p3 = plain(3, 400);
    darken.p2 = plain(2, 400);
    return [...darken.p0, darken.group, ...darken.p3, ...darken.p2];
  });
  const darkenRoots = normalizeScenePaintGraph(darkenScene);
  assert.deepEqual(shape(darkenRoots), shape([...darken.p0, darken.group, ...darken.p3, ...darken.p2]),
    "a scene admitting overview levels keeps source order");
  assert.equal(strokeLodOverviewAllowed(darkenScene), true);

  console.log("scene paint hoist tests passed");
} finally {
  hooks.deregister();
}
