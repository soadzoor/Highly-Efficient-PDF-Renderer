import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";
import { RenderPerformanceProfiler } from "../src/renderPerformance.ts";
import { withThreeRenderPerformance } from "../src/threeRenderPerformance.ts";

const hooks = registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)) {
    return next(`${specifier}.ts`, context);
  }
  return next(specifier, context);
} });

try {
  const { ThreePaintCompositor } = await import("../src/threePaintCompositor.ts");
  const webGpu = await import("../src/threeWebGpuBackend.ts");
  for (const backend of ["webgl", "webgpu"]) {
    const compositor = new ThreePaintCompositor(backend, webGpu);
    const material = new THREE.RawShaderMaterial();
    const geometry = makeGeometry([10, 5, 12], [1, 2, 3]);
    const source = new THREE.Mesh(geometry, material);
    const origins = new Uint32Array(13);
    origins[10] = 3; origins[5] = 7; origins[12] = 9;
    Object.assign(source.userData, {
      heprDrawRun: { kind: "stroke", first: 3, count: 7 },
      heprDrawRanges: [{ first: 3, count: 1 }, { first: 7, count: 1 }, { first: 9, count: 1 }],
      heprCanonicalOrigins: origins, heprInstanceAttribute: "aSegmentIndex"
    });
    const targetA = new THREE.RenderTarget(8, 8), targetB = new THREE.RenderTarget(8, 8);
    const host = { autoClear: false, draws: [],
      setRenderTarget() {}, setScissorTest() {},
      render(scene, camera) {
        for (const mesh of [...scene.children].sort((a, b) => a.renderOrder - b.renderOrder)) {
          mesh.onBeforeRender(this, scene, camera, mesh.geometry, mesh.material, null);
          this.draws.push({ mesh, geometry: mesh.geometry, ids: values(mesh.geometry, "aSegmentIndex"),
            clips: values(mesh.geometry, "aVectorClipIndex") });
          mesh.onAfterRender(this, scene, camera, mesh.geometry, mesh.material, null);
        }
      }
    };
    compositor.renderer = host;
    const frame = () => {
      host.draws.length = 0;
      compositor.collect([source]);
      compositor.draw([{ kind: "stroke", first: 3, count: 1 }], targetA, false);
      compositor.flush(targetA);
      compositor.draw([{ kind: "stroke", first: 9, count: 1 }], targetB, false);
      compositor.flush(targetB);
      return [...host.draws];
    };
    const initial = frame();
    assert.deepEqual(initial.map(draw => draw.ids), [[10], [12]]);
    assert.deepEqual(initial.map(draw => draw.clips), [[1], [3]]);
    assert.notEqual(initial[0].mesh, initial[1].mesh,
      "the same source paint in different host batches has separate frame slots");
    assert.notEqual(initial[0].geometry, initial[1].geometry);
    const versions = initial.map(draw => draw.geometry.getAttribute("aSegmentIndex").version);
    const profiler = new RenderPerformanceProfiler();
    profiler.start({ gpu: false, maxFrames: 1 });
    profiler.beginFrame();
    const repeated = withThreeRenderPerformance(profiler, frame);
    profiler.endFrame();
    const report = profiler.getReport();
    profiler.dispose();
    assert.equal(report.counters["three.cachedSubsets"].total, 2);
    assert.equal(report.counters["three.instanceUploadBytes"]?.total ?? 0, 0,
      "unchanged frames do not upload subset instance data");
    for (let index = 0; index < initial.length; index++) {
      assert.equal(repeated[index].mesh, initial[index].mesh);
      assert.equal(repeated[index].geometry, initial[index].geometry);
      assert.equal(repeated[index].geometry.getAttribute("aSegmentIndex").version, versions[index],
        "unchanged frame slots retain Three's uploaded attribute version");
    }

    const clips = geometry.getAttribute("aVectorClipIndex");
    clips.setX(2, 8); clips.needsUpdate = true;
    assert.deepEqual(frame().map(draw => draw.clips), [[1], [8]],
      "a changed companion attribute invalidates the cached subset");
    const ids = geometry.getAttribute("aSegmentIndex");
    ids.setX(0, 12); ids.setX(2, 10); ids.needsUpdate = true;
    assert.deepEqual(frame().map(draw => draw.clips), [[8], [1]],
      "repacking source IDs at the same count invalidates each paint's selected rows");
    ids.setX(0, 10); ids.setX(2, 12); ids.needsUpdate = true;
    geometry.instanceCount = 2;
    assert.deepEqual(frame().map(draw => draw.ids), [[10]],
      "culling invalidates a subset even when attribute versions did not change");
    geometry.instanceCount = 3;
    assert.deepEqual(frame().map(draw => draw.ids), [[10], [12]], "revealed instances return to their own slots");

    const proxy = compositor.proxies.get(source);
    // A scheduled mesh's LOD origins are immutable, but replacing the mapping
    // (as a text batch does when text LOD selects into it) must still reach
    // the existing proxy and invalidate selected rows and companion attributes.
    const replacementOrigins = origins.slice(); replacementOrigins[5] = 3;
    source.userData.heprCanonicalOrigins = replacementOrigins;
    assert.deepEqual(frame().map(draw => draw.ids), [[10, 5], [12]]);
    assert.equal(proxy.origins, replacementOrigins, "collection refreshes an existing proxy's origins");
    assert.deepEqual(frame().map(draw => draw.clips), [[1, 2], [8]]);
    source.userData.heprCanonicalOrigins = origins;
    frame();
    assert.equal(proxy.origins, origins);

    const mutableRun = [{ kind: "stroke", first: 3, count: 1 }];
    compositor.geometryForRuns(proxy, mutableRun, 0);
    mutableRun[0].first = 7;
    assert.deepEqual(values(compositor.geometryForRuns(proxy, mutableRun, 0), "aSegmentIndex"), [5],
      "editing the same requested run object cannot reuse its previous selection");
    geometry.setAttribute("aVectorClipIndex", new THREE.InstancedBufferAttribute(Float32Array.of(4, 5, 6), 1));
    assert.deepEqual(frame().map(draw => draw.clips), [[4], [6]],
      "replacing an attribute at the same capacity invalidates its snapshot");

    const changedIndex = new THREE.Uint16BufferAttribute([0, 0], 1);
    geometry.setIndex(changedIndex);
    assert.ok(frame().every(draw => draw.geometry.index === changedIndex),
      "replacing a borrowed index updates each subset geometry");

    const previousPartial = proxy.partialGeometries[0];
    const previousIds = previousPartial.getAttribute("aSegmentIndex");
    let disposals = 0;
    previousPartial.addEventListener("dispose", () => {
      disposals++;
      assert.equal(previousPartial.getAttribute("aSegmentIndex"), previousIds);
      assert.equal(previousPartial.getAttribute("position"), undefined,
        "retiring a subset detaches borrowed vertex buffers first");
      assert.equal(previousPartial.index, null);
    });
    const replacement = makeGeometry([5, 12, 10], [9, 10, 11]);
    source.geometry = replacement;
    assert.deepEqual(frame().map(draw => draw.ids), [[10], [12]]);
    assert.deepEqual(frame().map(draw => draw.clips), [[11], [10]]);
    assert.equal(disposals, 1, "replacing source geometry retires the subset's owned GPU buffers");
    assert.notEqual(proxy.partialGeometries[0], previousPartial);

    const fullRun = [{ kind: "stroke", first: 3, count: 7 }];
    assert.equal(compositor.geometryForRuns(proxy, fullRun, 0), replacement);
    const fullSnapshot = proxy.partialSelections[0];
    assert.equal(compositor.geometryForRuns(proxy, fullRun, 0), replacement);
    assert.equal(proxy.partialSelections[0], fullSnapshot,
      "unchanged full-source selections skip range sorting and membership work");
    replacement.getAttribute("aVectorClipIndex").needsUpdate = true;
    replacement.instanceCount = 2;
    assert.equal(compositor.geometryForRuns(proxy, fullRun, 0), replacement);
    assert.equal(proxy.partialSelections[0], fullSnapshot,
      "a whole mesh stays whole when its instance data changes, without rechecking its attributes");
    replacement.instanceCount = 3;
    fullRun[0].first = 9; fullRun[0].count = 1;
    assert.deepEqual(values(compositor.geometryForRuns(proxy, fullRun, 0), "aSegmentIndex"), [12],
      "a full selection that becomes a subset never reuses the full source");

    const lookupRun = [{ kind: "stroke", first: 3, count: 1 }];
    const lookup = compositor.proxiesForRuns(lookupRun);
    assert.equal(compositor.proxiesForRuns(lookupRun), lookup);
    lookupRun[0].first = 7;
    assert.notEqual(compositor.proxiesForRuns(lookupRun), lookup,
      "mutable requested runs invalidate proxy membership");
    const rescheduled = new THREE.Mesh(replacement, material);
    Object.assign(rescheduled.userData, source.userData);
    compositor.collect([rescheduled]);
    assert.equal(compositor.proxiesForRuns(lookupRun).ordered[0].source, rescheduled,
      "mesh replacement invalidates every retained proxy lookup");
    compositor.dispose();
    assert.equal(proxy.partialSelections, undefined);
    assert.equal(disposals, 1);
    geometry.dispose(); replacement.dispose(); material.dispose(); targetA.dispose(); targetB.dispose();
  }

  // Sealed graph spans: reused by identity, still reordered by collect().
  {
    const { compositeScenePaintGraph } = await import("../src/scenePaintCompositor.ts");
    const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
    const scene = createEmptyVectorScene();
    scene.drawRuns = [{ kind: "stroke", first: 3, count: 1 }, { kind: "stroke", first: 9, count: 1 }];
    scene.paintGraph = { roots: [{ kind: "draw", runIndex: 0 }, { kind: "draw", runIndex: 1 }] };
    const spans = [];
    compositeScenePaintGraph(scene, { acquire: () => ({}), release() {}, clear() {}, copy() {}, pass() {},
      draw: runs => spans.push(runs) }, {}, () => true, null);
    assert.equal(spans.length, 1);
    const [span] = spans;
    assert.equal(span.length, 2, "non-contiguous strokes stay separate runs of one span");
    const compositor = new ThreePaintCompositor("webgl", webGpu);
    const material = new THREE.RawShaderMaterial();
    const make = (first, renderOrder) => {
      const mesh = new THREE.Mesh(makeGeometry([first], [0]), material);
      mesh.renderOrder = renderOrder;
      Object.assign(mesh.userData, { heprDrawRun: { kind: "stroke", first, count: 1 }, heprScheduled: true,
        heprInstanceAttribute: "aSegmentIndex" });
      return mesh;
    };
    const late = make(3, 2), early = make(9, 1);
    compositor.collect([late, early]);
    const lookup = compositor.proxiesForRuns(span);
    assert.deepEqual(lookup.ordered.map(proxy => proxy.source), [early, late], "scheduled proxies follow render order");
    assert(Object.isFrozen(lookup.byProxy.get(lookup.ordered[0])));
    const profiler = new RenderPerformanceProfiler();
    profiler.start({ gpu: false, maxFrames: 1 });
    profiler.beginFrame();
    withThreeRenderPerformance(profiler, () => {
      compositor.collect([late, early]);
      assert.equal(compositor.proxiesForRuns(span), lookup);
      const proxy = lookup.ordered[0];
      const runs = lookup.byProxy.get(proxy);
      const selected = compositor.geometryForRuns(proxy, runs, 0);
      assert.equal(proxy.partialSelections[0].sealedRuns, runs, "a sealed run list identifies its selection");
      assert.equal(compositor.geometryForRuns(proxy, runs, 0), selected);
    });
    profiler.endFrame();
    const counters = profiler.getReport().counters;
    profiler.dispose();
    assert.equal(counters["three.cachedProxyLookups"].total, 1);
    assert.equal(counters["three.cachedGeometrySelections"].total, 1);
    // A changed batch set rebuilds every lookup with new sealed lists for the
    // same runs. The cached selection adopts the new list, so later frames
    // recognise it by identity instead of comparing every run again.
    const extra = make(20, 3);
    compositor.collect([late, early, extra]);
    const rebuilt = compositor.proxiesForRuns(span);
    assert.notEqual(rebuilt, lookup, "a changed batch set rebuilds sealed lookups");
    {
      const proxy = rebuilt.ordered[0];
      const runs = rebuilt.byProxy.get(proxy);
      const selected = proxy.selectionGeometries[0];
      assert.notEqual(proxy.partialSelections[0].sealedRuns, runs);
      assert.equal(compositor.geometryForRuns(proxy, runs, 0), selected, "a rebuilt lookup keeps the cached selection");
      assert.equal(proxy.partialSelections[0].sealedRuns, runs, "the cached selection adopts the rebuilt sealed list");
    }
    late.renderOrder = 0;
    compositor.collect([late, early]);
    assert.deepEqual(compositor.proxiesForRuns(span).ordered.map(proxy => proxy.source), [late, early],
      "a collected render-order change invalidates sealed lookups");
    compositor.dispose();
    late.geometry.dispose(); early.geometry.dispose(); extra.geometry.dispose(); material.dispose();
  }
  // An empty batch spanning several paint spans (exact text that coarse text
  // replaces) is skipped before selection, so it neither draws nor churns a
  // slot's cached selection from one span to the next.
  {
    const compositor = new ThreePaintCompositor("webgl", webGpu);
    const material = new THREE.RawShaderMaterial();
    const make = (ids, ranges) => {
      const mesh = new THREE.Mesh(makeGeometry(ids, ids.map(() => 0)), material);
      Object.assign(mesh.userData, { heprDrawRun: { kind: "stroke", ...ranges[0] }, heprDrawRanges: ranges,
        heprInstanceAttribute: "aSegmentIndex" });
      return mesh;
    };
    const empty = make([3, 9], [{ first: 3, count: 1 }, { first: 9, count: 1 }]);
    empty.geometry.instanceCount = 0;
    const first = make([3], [{ first: 3, count: 1 }]), second = make([9], [{ first: 9, count: 1 }]);
    const spanA = [Object.freeze({ kind: "stroke", first: 3, count: 1 })];
    const spanB = [Object.freeze({ kind: "stroke", first: 9, count: 1 })];
    const targetA = new THREE.RenderTarget(8, 8), targetB = new THREE.RenderTarget(8, 8);
    const host = { autoClear: false, draws: [], setRenderTarget() {}, setScissorTest() {},
      render(scene) { for (const mesh of scene.children) this.draws.push(values(mesh.geometry, "aSegmentIndex")); } };
    compositor.renderer = host;
    const frame = () => {
      host.draws.length = 0;
      compositor.collect([empty, first, second]);
      compositor.draw(spanA, targetA, false); compositor.flush(targetA);
      compositor.draw(spanB, targetB, false); compositor.flush(targetB);
      return [...host.draws];
    };
    assert.deepEqual(frame(), [[3], [9]]);
    const profiler = new RenderPerformanceProfiler();
    profiler.start({ gpu: false, maxFrames: 1 });
    profiler.beginFrame();
    assert.deepEqual(withThreeRenderPerformance(profiler, frame), [[3], [9]]);
    profiler.endFrame();
    const counters = profiler.getReport().counters;
    profiler.dispose();
    assert.equal(counters["three.geometrySelections"]?.total ?? 0, 0, "warm frames recompute no selection");
    assert.equal(counters["three.cachedGeometrySelections"].total, 2);
    assert.equal(compositor.proxies.get(empty).partialSelections, undefined, "an empty batch is never selected from");
    compositor.dispose();
    for (const mesh of [empty, first, second]) mesh.geometry.dispose();
    material.dispose(); targetA.dispose(); targetB.dispose();
  }
  console.log("Three compositor frame slots, subset reuse, empty batches, and cache invalidation passed");
} finally { hooks.deregister(); }

function makeGeometry(ids, clips) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0], 3));
  geometry.setIndex([0]);
  geometry.setAttribute("aSegmentIndex", new THREE.InstancedBufferAttribute(Float32Array.from(ids), 1));
  geometry.setAttribute("aVectorClipIndex", new THREE.InstancedBufferAttribute(Float32Array.from(clips), 1));
  geometry.instanceCount = ids.length;
  return geometry;
}

function values(geometry, name) {
  const attribute = geometry.getAttribute(name);
  return Array.from({ length: geometry.instanceCount }, (_, index) => attribute.getX(index));
}
