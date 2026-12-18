import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";

// Composited documents have no shared page batch, so a Reader column renders
// every page view independently. Only pages that can reach the view may
// prepare and draw a frame; the others keep their resources out of the scene.
const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });
const previousDocument = globalThis.document;
globalThis.document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => null }) };

try {
  const { buildStrokeScene } = await import("../src/strokeSceneBuilder.ts");
  const { composeVectorScenesInGrid } = await import("../src/pdfVectorExtractor.ts");
  const { createThreePdfObject } = await import("../src/threePdfObject.ts");
  const source = composeVectorScenesInGrid(Array.from({ length: 6 }, () => fixture(buildStrokeScene)), 3);
  let nativeView = { cameraCenterX: 5, cameraCenterY: 5, zoom: 3 };
  const native = new Proxy({
    getViewState: () => nativeView, setViewState: value => { nativeView = value; },
    getPresentedViewState: () => nativeView, getPresentedFrameSerial: () => 0, getTextLodStats: () => null
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const pdf = await createThreePdfObject({ scene: source, sourceLabel: "independent page culling", sourceKind: "scene" },
    { rendererType: "webgl", paintOrdering: "strict", vectorLod: "off", textLod: "off", threeColorCompositing: "display" },
    undefined, undefined, () => native);
  const views = await pdf.getPages();
  const { strictPaintOrdering } = await import("../src/paintOrdering.ts");
  assert(views.every(view => strictPaintOrdering(view.drawPlan.scene)), "each page inherits strict scheduling");
  const outer = new THREE.Scene(); outer.add(pdf);
  const host = makeHost();
  const camera = new THREE.OrthographicCamera(-6, 6, 4.5, -4.5, 0.1, 100);
  camera.position.z = 10; camera.updateProjectionMatrix();
  // A Reader column: 10-unit pages, 4 units apart, centred on x = 0.
  views.forEach((view, index) => view.position.set(0, -index * 14, 0));

  // Shader preparation applies the same test to the first view, instead of
  // preparing every page of a book before it is shown.
  const compiled = [];
  views.forEach((view, index) => { view.compileForThreeRenderer = async () => { compiled.push(index); }; });
  host.compileAsync = async () => {};
  camera.position.set(0, -7, 10); camera.updateMatrixWorld(); outer.updateMatrixWorld(true);
  await pdf.compileForThreeRenderer(host, camera);
  assert.deepEqual(compiled, [0, 1], "shader preparation covers only the pages the first view reaches");
  views.forEach(view => { delete view.compileForThreeRenderer; });
  delete host.compileAsync;

  const prepared = [];
  views.forEach((view, index) => {
    const prepare = view.prepareFrameForThreeRenderer.bind(view);
    view.prepareFrameForThreeRenderer = (...args) => { prepared.push(index); return prepare(...args); };
  });
  const frame = (x, y, message) => {
    camera.position.set(x, y, 10); camera.updateMatrixWorld(); outer.updateMatrixWorld(true);
    prepared.length = 0;
    pdf.prepareFrameForThreeRenderer(host, camera);
    assert.deepEqual(pdf.getPageBatchingStats(), { mode: "pages-separate", pageCount: 6, reason: "pdf-compositing" },
      `${message}: composited pages render independently`);
    return [...prepared];
  };
  // Meshes three.js would reach from a page, pruning invisible subtrees as its projection does.
  const drawn = view => {
    const meshes = [];
    (function walk(object) {
      if (!object.visible) return;
      if (object.isMesh) meshes.push(object);
      object.children.forEach(walk);
    })(view);
    return meshes;
  };

  assert.deepEqual(frame(0, 0, "first page"), [0], "only the page in view prepares a frame");
  assert(views[0].paintCompositor?.mesh.visible, "the visible page presents its composite");
  assert.equal(views[0].pageMesh.parent, views[0], "the visible page keeps its depth rectangle");
  for (const index of [1, 2, 3, 4, 5]) {
    assert.deepEqual(drawn(views[index]), [], `page ${index} outside the view draws nothing`);
    assert.equal(views[index].materialPipelineActive, false, `page ${index} was never prepared`);
  }

  assert.deepEqual(frame(0, -14, "second page"), [1], "scrolling prepares only the newly visible page");
  // Frame statistics describe the pages drawn, not the last frame of pages left behind.
  assert.equal(pdf.getRenderedStrokeSegmentCount(), views[1].getRenderedStrokeSegmentCount(), "stroke statistics count drawn pages");
  assert.equal(pdf.getTextInstanceStats()?.rendered, views[1].getTextInstanceStats()?.rendered, "text statistics count drawn pages");
  assert.deepEqual(drawn(views[0]), [], "the page left behind leaves the host scene");
  assert(views[0].materialPipelineActive && views[0].paintCompositor, "the page left behind keeps its pipeline and compositor");
  assert(drawn(views[1]).includes(views[1].paintCompositor.mesh));

  assert.deepEqual(frame(0, -7, "between pages"), [0, 1], "both partly visible pages prepare");
  assert(drawn(views[0]).includes(views[0].paintCompositor.mesh), "a page returning to the view draws again");
  assert.equal(views[0].pageMesh.parent, views[0]);

  // The fill reaches 4 units past the right page edge, beyond the antialiasing margin.
  assert.deepEqual(frame(12, 0, "off-page paint"), [0], "paint past the page edge keeps its page in the view");
  assert.deepEqual(frame(20, 0, "empty view"), [], "no page reaches an empty view");
  views.forEach((view, index) => assert.deepEqual(drawn(view), [], `page ${index} draws nothing in an empty view`));
  assert.equal(pdf.getRenderedStrokeSegmentCount(), 0, "an empty view draws no strokes");
  // At 64 pixels across 12 units, the left page edge is 5.33 pixels
  // outside this view. A widened stroke can still cover the edge.
  assert.deepEqual(frame(-12, 0, "ordinary width"), []);
  views[0].setMinimumStrokeWidth(32);
  assert.deepEqual(frame(-12, 0, "widened strokes"), [0]);
  views[0].setMinimumStrokeWidth(0);
  assert.deepEqual(frame(-12, 0, "restored width"), []);
  // Parking skips pages already parked, but not content attached to them since.
  const reattached = views[1].fillMaterialLayer.mesh;
  views[1].add(reattached);
  assert.deepEqual(frame(20, 0, "content attached while parked"), []);
  assert.notEqual(reattached.parent, views[1], "content attached to a parked page leaves the scene again");
  // Cached page poses still follow the document's own transform.
  pdf.position.set(-30, 0, 0);
  assert.deepEqual(frame(0, 0, "moved document"), [], "moving the document carries its unmoved pages out of the view");
  assert.deepEqual(frame(-30, 0, "moved document"), [0], "unmoved pages are culled where the document put them");
  pdf.position.set(0, 0, 0);

  // Pages may move anywhere; the test follows each page's own world matrix.
  views[4].position.set(12, 0, 0);
  assert.deepEqual(frame(12, 0, "moved page"), [0, 4], "a page moved into the view prepares there");
  views[4].rotation.z = Math.PI / 2; views[4].position.set(0, 0, 0);
  assert.deepEqual(frame(0, 0, "rotated page"), [0, 4], "rotated pages are tested by their corners");
  // Three updates the scene's matrices before the hook: content a page
  // attaches there must still follow the page in the same frame.
  views[5].position.set(12, 0, 0);
  assert.deepEqual(frame(12, 0, "first appearance"), [0, 5], "a page that never drew prepares where it appears");
  const composite = views[5].paintCompositor.mesh;
  assert.deepEqual(composite.matrixWorld.elements, views[5].matrixWorld.clone().multiply(composite.matrix).elements,
    "content attached during the hook follows its page in the same frame");

  // 64 CSS pixels across 12 PDF units is 400%. Only the smaller page
  // falls below 300%. Doubling DPR alone must not change this.
  views[5].scale.setScalar(0.5);
  frame(12, 0, "independent zoom");
  await pdf.pendingLayerUpdate;
  assert.deepEqual([0, 5].map(index => pdf.layerVisibility.isVisible(index)), [true, false]);
  host.getPixelRatio = () => 2;
  frame(12, 0, "high DPI");
  await pdf.pendingLayerUpdate;
  assert.deepEqual([0, 5].map(index => pdf.layerVisibility.isVisible(index)), [true, false]);
  host.viewport.set(0, 0, 32, 24);
  frame(12, 0, "smaller CSS viewport");
  await pdf.pendingLayerUpdate;
  assert.deepEqual([0, 5].map(index => pdf.layerVisibility.isVisible(index)), [false, false]);

  // Model WebGPU's active depth material using the mock host. One page
  // keeps drawing with it, the other temporarily displays a texture.
  const disposals = [0, 0];
  for (const [index, page] of [views[0], views[5]].entries()) {
    page.pageDepthMaterial = page.pageMesh.material;
    page.pageDepthMaterial.addEventListener("dispose", () => { disposals[index]++; });
  }
  views[5].configureNativeTexturePipeline();
  assert.notEqual(views[5].pageMesh.material, views[5].pageDepthMaterial);
  assert.deepEqual(disposals, [0, 0], "texture fallback retains the cached depth material");
  pdf.dispose();
  assert.deepEqual(disposals, [1, 1], "active and cached depth materials dispose once each");
  console.log("Independent page views outside the view skip their frame and leave the host scene.");
} finally {
  hooks.deregister();
  globalThis.document = previousDocument;
}

function makeHost() {
  return {
    isWebGLRenderer: true, isWebGPURenderer: false, initialized: true,
    outputColorSpace: THREE.LinearSRGBColorSpace, capabilities: { maxTextureSize: 16384 },
    target: null, cube: 0, mip: 0,
    viewport: new THREE.Vector4(0, 0, 64, 48), scissor: new THREE.Vector4(0, 0, 64, 48), scissorTest: false,
    clearColor: new THREE.Color(), clearAlpha: 1, autoClear: true, xr: { enabled: false }, lighting: { enabled: true },
    domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 64, height: 48 }) },
    getRenderTarget() { return this.target; },
    setRenderTarget(target, cube = 0, mip = 0) { this.target = target; this.cube = cube; this.mip = mip; },
    getActiveCubeFace() { return this.cube; }, getActiveMipmapLevel() { return this.mip; },
    getViewport(target) { return target.copy(this.viewport); }, setViewport(value) { this.viewport.copy(value); },
    getScissor(target) { return target.copy(this.scissor); }, setScissor(value) { this.scissor.copy(value); },
    getScissorTest() { return this.scissorTest; }, setScissorTest(value) { this.scissorTest = value; },
    getClearColor(target) { return target.copy(this.clearColor); }, getClearAlpha() { return this.clearAlpha; },
    setClearColor(color, alpha) { this.clearColor.copy(color); this.clearAlpha = alpha; }, clear() {},
    getDrawingBufferSize: target => target.set(64, 48), getPixelRatio: () => 1,
    render(scene, camera) {
      for (const mesh of [...scene.children].sort((a, b) => a.renderOrder - b.renderOrder)) {
        if (!mesh.visible) continue;
        mesh.onBeforeRender(this, scene, camera, mesh.geometry, mesh.material, null);
        mesh.onAfterRender(this, scene, camera, mesh.geometry, mesh.material, null);
      }
    }
  };
}

/** A 10-unit page in an alpha group, whose unclipped fill reaches 4 units past its right edge. */
function fixture(buildStrokeScene) {
  const scene = buildStrokeScene([{ points: [[1, 2], [9, 2]], width: 1, color: "red" }]);
  const f = values => Float32Array.from(values);
  const corners = [[2, 5], [14, 5], [14, 8], [2, 8]];
  const glyphA = f([2, 5, 2, 5, 7, 5, 7, 5, 7, 8, 7, 8, 2, 8, 2, 8]);
  const glyphB = f([7, 5, 0, 0, 7, 8, 0, 0, 2, 8, 0, 0, 2, 5, 0, 0]);
  return Object.assign(scene, {
    bounds: { minX: 0, minY: 0, maxX: 14, maxY: 10 }, pageBounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    pageRects: f([0, 0, 10, 10]), pageTextRanges: Uint32Array.of(0, 1),
    fillPathCount: 1, fillSegmentCount: 4, fillPathMetaA: f([0, 4, 2, 5]), fillPathMetaB: f([14, 8, 1, 0]),
    fillPathMetaC: f([0, 1, 0, 1]),
    fillSegmentsA: f(corners.flatMap(([x, y]) => [x, y, x, y])),
    fillSegmentsB: f(corners.flatMap((_, index) => [...corners[(index + 1) % 4], 0, 0])),
    textInstanceCount: 1, textGlyphCount: 1, textGlyphSegmentCount: 4,
    textInstanceA: f([0.1, 0, 0, 0.1]), textInstanceB: f([4, 4, 0, 0]), textInstanceC: f([0, 0, 0, 1]),
    textGlyphMetaA: f([0, 4, 2, 5]), textGlyphMetaB: f([7, 8, 0, 0]),
    textGlyphSegmentsA: glyphA, textGlyphSegmentsB: glyphB,
    clipPaths: [{ parent: -1, fillRule: 0, edges: f([0, 0, 10, 0, 10, 0, 10, 10, 10, 10, 0, 10, 0, 10, 0, 0]) }],
    optionalContent: {
      groups: [{ id: "detail", name: "Detail", usedInView: true, locked: false, defaultVisible: true, zoom: { min: 3, max: 6 } }],
      conditions: [{ kind: "group", groupId: "detail" }], order: [], radioGroups: []
    },
    drawRuns: [
      { kind: "stroke", first: 0, count: 1, optionalContent: 0 },
      { kind: "fill", first: 0, count: 1 },
      { kind: "text", first: 0, count: 1, clipIndex: 0 }
    ],
    paintGraph: { roots: [{ kind: "group", isolated: true, knockout: false, alpha: 0.5, blendMode: "Normal",
      children: Array.from({ length: 3 }, (_, runIndex) => ({ kind: "draw", runIndex })) }] }
  });
}
