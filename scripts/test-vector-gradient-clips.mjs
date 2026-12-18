import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";
import { TSL, WGSLNodeBuilder } from "three/webgpu";

const hooks = registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)) {
    return next(`${specifier}.ts`, context);
  }
  return next(specifier, context);
} });
const webGpu = await import("../src/threeWebGpuBackend.ts");

try {
  const { validateVectorDrawRuns } = await import("../src/vectorDrawOrder.ts");
  const { VectorOrderedBatches } = await import("../src/vectorOrderedBatches.ts");
  const { WebGlPdfRenderer } = await import("../src/webGlPdfRenderer.ts");
  const { RenderPerformanceProfiler } = await import("../src/renderPerformance.ts");
  const { WebGpuPdfRenderer } = await import("../src/webGpuPdfRenderer.ts");
  const { ThreeMaterialGradientLayer } = await import("../src/threeMaterialGradientLayer.ts");
  const { GRADIENT_FILL_FRAGMENT_SHADER_SOURCE, GRADIENT_STROKE_FRAGMENT_SHADER_SOURCE } =
    await import("../src/nativeGradientWebGlShaders.ts");
  const { GRADIENT_FILL_WGSL, GRADIENT_STROKE_WGSL } = await import("../src/nativeGradientWebGpuShaders.ts");
  const { GRADIENT_FILL_VERTEX_SHADER_SOURCE } = await import("../src/nativeGradientWebGlShaders.ts");
  const { GRADIENT_MESH_VERTEX_GLSL, GRADIENT_MESH_WGSL } = await import("../src/gradientMeshShaders.ts");

  const scene = gradientScene();
  validateVectorDrawRuns(scene);
  assert.throws(() => validateVectorDrawRuns({ ...scene,
    drawRuns: scene.drawRuns.map(run => ({ ...run, blendMode: "Multiply" })) }), /Multiply/);
  const batches = new VectorOrderedBatches(scene, null);
  batches.update(scene.drawRuns);
  assert.deepEqual(batches.batches, scene.drawRuns, "gradient batching retains individual clip roots");

  for (const source of [GRADIENT_FILL_FRAGMENT_SHADER_SOURCE, GRADIENT_STROKE_FRAGMENT_SHADER_SOURCE]) {
    assert.match(source, /uniform float uVectorClipIndex/);
    assert.match(source, /vec4\(color, clamp\(alpha, 0\.0, 1\.0\) \* heprVectorClipAA\(vLocal, (aaWidth|localPerPixel)\)\)/,
      "clip coverage scales alpha without darkening straight-alpha RGB");
    const main = source.slice(source.lastIndexOf("void main() {"));
    assert(main.indexOf("dFdx") < main.indexOf("discard"), "clip derivatives precede divergent discards");
  }
  for (const source of [GRADIENT_FILL_WGSL, GRADIENT_STROKE_WGSL]) {
    assert.match(source, /@group\(1\) @binding\(0\) var uVectorClipTex/);
    assert.match(source, /vec4f\(color, clamp\(alpha, 0\.0, 1\.0\) \* heprVectorClipAA\(inData.local, uVectorClip.index.x, uVectorClipTex, (aaWidth|localPerPixel)\)\)/,
      "native WebGPU preserves straight-alpha RGB along clip boundaries");
    const main = source.slice(source.lastIndexOf("fn fsMain(")).replace(/\/\/[^\n]*/g, "");
    assert(main.indexOf("dpdx") < main.indexOf("discard"), "clip derivatives precede divergent discards");
  }

  // Fill quads clamp to their clip chain's bounds, widened by the one-pixel
  // coverage margin, and a path farther than that from its clip draws nothing.
  // Meshes keep their own positions but share the empty-intersection cull.
  assert.match(GRADIENT_FILL_VERTEX_SHADER_SOURCE, /vec2 low = max\(metaA\.zw, uClipBounds\.xy\) - margin;/);
  assert.match(GRADIENT_FILL_VERTEX_SHADER_SOURCE, /vec2 high = min\(metaB\.xy, uClipBounds\.zw\) \+ margin;/);
  assert.match(GRADIENT_FILL_VERTEX_SHADER_SOURCE, /any\(greaterThan\(low, high\)\)/);
  assert.match(GRADIENT_FILL_VERTEX_SHADER_SOURCE, /vec2 world = mix\(low, high, corner01\);/);
  assert.match(GRADIENT_MESH_VERTEX_GLSL, /vec2 world = aMeshPosition;/);
  assert.match(GRADIENT_FILL_WGSL, /let low = max\(metaA\.zw, uVectorClip\.bounds\.xy\) - margin;/);
  assert.match(GRADIENT_FILL_WGSL, /let high = min\(metaB\.xy, uVectorClip\.bounds\.zw\) \+ margin;/);
  assert.match(GRADIENT_FILL_WGSL, /any\(low > high\)/);
  assert.match(GRADIENT_FILL_WGSL, /let world = mix\(low, high, corner\);/);
  assert.match(GRADIENT_MESH_WGSL, /let world = meshPosition;/);

  // Dispatch real gradient methods against small command recorders. Each draw
  // must use its clip, including restoring the unrestricted second fill.
  const flags = { scene, gradientData: scene, fillRenderingEnabled: true, strokeRenderingEnabled: true,
    textRenderingEnabled: true, rasterRenderingEnabled: true, zoom: 1 };
  const calls = [];
  let program, clip;
  const glApi = new Proxy({
    useProgram(value) { program = value; },
    getParameter() { return 1024; },
    createTexture() { return {}; },
    getUniformLocation(_program, name) { return name; },
    uniform1f(name, value) { if (name === "uVectorClipIndex") clip = value; },
    drawArraysInstanced(_mode, first, _vertices, count) { calls.push([program, first, count, clip]); }
  }, { get(target, key) { return target[key] ?? (() => {}); } });
  const gl = Object.assign(Object.create(WebGlPdfRenderer.prototype), flags, {
    gl: glApi, drawPageBackgrounds() {}, vectorClipUniforms: new Map(),
    paintShapeUniforms: new Map(), orderedUniformPrograms: new Set(), orderedPaintUniformStates: new Map(),
    gradientFillProgram: "fill", gradientStrokeProgram: "stroke",
    gradientFillUniforms: {}, gradientStrokeUniforms: {}, gradientFillTextures: [], gradientStrokeTextures: [],
    gradientMetaTextures: [], vectorOverrideColor: [0, 0, 0], vectorOverrideOpacity: 0,
    strokeCurveEnabled: true
  });
  gl.drawSourceOrderedContent(100, 100, 50, 50, 1);
  assert.deepEqual(calls, [["fill", 0, 1, 1], ["fill", 4, 1, -1], ["stroke", 0, 1, 0]]);
  calls.length = 0;

  // Profile actual draws with a polygon beneath two fused rectangle clips,
  // then another polygon. Headers retain exact GPU clip-parent relationships.
  gl.uploadVectorClips({ ...scene, clipPaths: [...scene.clipPaths,
    { ...scene.clipPaths[1], parent: 1 }, { ...scene.clipPaths[0], parent: 2 }] });
  assert.equal(gl.vectorClipHeaders.length, 16, "retain headers without retaining the edge store");
  assert.equal(gl.vectorClipHeaders[8], 0, "consecutive rectangle ancestors are fused");
  const clipBounds = [];
  glApi.uniform4f = (name, ...value) => { if (name === "uClipBounds") clipBounds.push(value); };
  gl.gradientFillUniforms = { uClipBounds: "uClipBounds" };
  gl.drawSourceOrderedContent(100, 100, 50, 50, 1);
  assert.deepEqual(clipBounds, [[20, 20, 80, 80], [-1e38, -1e38, 1e38, 1e38]],
    "the clipped fill clamps to its nested clip's bounds and the unclipped fill stays unbounded");
  gl.localToClipRenderingEnabled = true;
  gl.vectorClipIndex = 1;
  gl.drawGradientFillPath(0, 100, 100, 50, 50, 1);
  gl.localToClipRenderingEnabled = false;
  assert.deepEqual(clipBounds.at(-1), [-1e38, -1e38, 1e38, 1e38],
    "projected corners have their own margins, so projected quads are never clamped");
  calls.length = 0;
  let time = 0;
  const profile = new RenderPerformanceProfiler({ now: () => time++ });
  gl.performanceProfiler = profile;
  profile.start({ gpu: false, geometryDiagnostics: true });
  profile.beginFrame();
  gl.drawSourceOrderedContent(100, 100, 75, 50, 1);
  profile.endFrame();
  let record = profile.getReport().frameRecords[0];
  assert.equal(record.counters.gradientAnalyticFillDraws, 2);
  assert.equal(record.counters.gradientAnalyticFillSegments, 8);
  assert.equal(record.counters.gradientFillClipPolygonEdges, 3, "rectangle edges do not add polygon work");
  assert.equal(record.counters.gradientStrokeDraws, 1);
  assert.equal(record.counters.gradientStrokeSegments, 1);
  assert.equal(record.counters.gradientStrokeClipPolygonEdges, 3);
  assert.equal(record.counters.gradientFillIndexedClipNodes, 0, "small polygon clips retain full scans");
  assert.equal(record.counters.gradientStrokeIndexedClipNodes, 0);
  assert.equal(record.counters.gradientAnalyticFillBBoxPixelsEstimate, 15000,
    "each 100x100 quad is clipped to 75x100 viewport pixels; overlapping draws count again");
  assert.equal(record.counters.gradientAnalyticFillClipEdgeTestsEstimate, 22500);
  assert.equal(record.counters.gradientAnalyticFillQuadPixelsEstimate, 56 * 62 + 76 * 100,
    "the clipped quad shrinks to its clip bounds and margin; the unclipped quad keeps only its margin");
  assert(record.cpuSectionsMs.gradientFillSubmission > 0);
  assert(record.cpuSectionsMs.gradientStrokeSubmission > 0);

  gl.gradientMeshRanges = new Uint32Array([0, 0, 0, 6]);
  gl.gradientMeshProgram = "mesh"; gl.gradientMeshUniforms = {};
  gl.vectorClipIndex = 3;
  // Header-only fixtures isolate profiling from shader execution: both fill-rule
  // flags mark indexed polygons, while negative rectangle counts remain excluded.
  gl.vectorClipHeaders[3] = 2;
  gl.vectorClipHeaders[15] = 3;
  gl.vectorClipHeaders[7] = gl.vectorClipHeaders[11] = 2;
  profile.beginFrame();
  gl.drawGradientFillPath(0, 100, 100, 75, 50, 1);
  gl.drawGradientFillPath(1, 100, 100, 75, 50, 1);
  gl.drawGradientStrokeRun(0, 100, 100, 75, 50, 1);
  profile.endFrame();
  record = profile.getReport().frameRecords[1];
  assert.equal(record.counters.gradientFillClipPolygonEdges, 12, "indexed nodes retain original polygon edge counts");
  assert.equal(record.counters.gradientFillIndexedClipNodes, 4, "both polygon ancestors count again for each fill draw");
  assert.equal(record.counters.gradientStrokeIndexedClipNodes, 2, "indexed polygon ancestors count for strokes too");
  assert.equal(record.counters.gradientStrokeClipPolygonEdges, 6);
  assert.equal(record.counters.gradientMeshFillDraws, 1);
  assert.equal(record.counters.gradientMeshFillSegments, 4);
  assert.equal(record.counters.gradientMeshTriangles, 2);
  assert.equal(record.counters.gradientAnalyticFillBBoxPixelsEstimate, 7500, "mesh triangles are excluded from quad area");
  assert.equal(record.counters.gradientAnalyticFillClipEdgeTestsEstimate, 45000,
    "edge-test estimates retain the unindexed baseline when polygon bands are active");

  profile.beginFrame();
  gl.localToClipRenderingEnabled = true;
  gl.drawGradientFillPath(0, 100, 100, 50, 50, 1);
  gl.localToClipRenderingEnabled = false;
  gl.drawGradientFillPath(0, 100, 100, 1000, 1000, 1);
  profile.endFrame();
  record = profile.getReport().frameRecords[2];
  assert.equal(record.counters.gradientAnalyticFillDraws, 2);
  assert.equal(record.counters.gradientAnalyticFillBBoxPixelsEstimate, 0,
    "projected views are excluded and fully offscreen quads contribute zero pixels");
  profile.stop();
  assert.equal(profile.getReport().frames, 3);
  gl.gradientData = { ...scene,
    get gradientFillPathMetaB() { throw Error("ordinary captures must not read gradient bounds for diagnostics"); } };
  profile.start({ gpu: false }); profile.beginFrame();
  gl.drawGradientFillPath(0, 100, 100, 50, 50, 1); profile.endFrame();
  const ordinary = profile.getReport().counters;
  assert.equal(ordinary.gradientAnalyticFillDraws.total, 1, "ordinary captures retain draw counters");
  assert.equal(ordinary.gradientAnalyticFillBBoxPixelsEstimate, undefined,
    "ordinary captures omit gradient geometry estimates");
  profile.stop();
  Object.defineProperty(gl, "vectorClipHeaders", { get() { throw Error("disabled profiling must not read clip headers"); } });
  gl.gradientData = { ...scene,
    get gradientFillPathMetaA() { throw Error("disabled profiling must not read path metadata"); } };
  gl.drawGradientFillPath(0, 100, 100, 50, 50, 1);
  gl.drawGradientStrokeRun(0, 100, 100, 50, 50, 1);
  assert.equal(profile.getReport().frames, 1);
  calls.length = 0;
  const gpu = Object.assign(Object.create(WebGpuPdfRenderer.prototype), flags, {
    drawPageBackgroundContentIntoPass() {}, gradientFillPipeline: "fill", gradientStrokePipeline: "stroke",
    primitiveGradientColors: { bindGroup() { return {}; } },
    gradientFillBindGroup: {}, gradientStrokeBindGroup: {}, vectorClipBindGroups: [-2, -1, 0, 1]
  });
  gpu.drawSourceOrderedContentIntoPass({
    setPipeline(value) { program = value; },
    setBindGroup(group, value) { if (group === 1) clip = value; },
    draw(_vertices, count, first) { calls.push([program, first, count, clip]); }
  });
  assert.deepEqual(calls, [["fill", 0, 1, 1], ["fill", 4, 1, -1], ["stroke", 0, 1, 0]]);

  // Native WebGPU carries each clip's chain bounds beside its index.
  const writes = [];
  globalThis.GPUBufferUsage ??= { UNIFORM: 64, COPY_DST: 8 };
  const upload = Object.assign(Object.create(WebGpuPdfRenderer.prototype), {
    vectorClipBuffers: [], vectorClipBindGroups: [], orderedInstanceBuffer: {},
    gpuDevice: { createBuffer: descriptor => ({ size: descriptor.size, destroy() {} }), createBindGroup: value => value,
      queue: { writeBuffer: (buffer, _offset, data) => writes.push([buffer.size, [...data]]) } },
    createFloatTexture: () => ({ createView: () => ({}), destroy() {} }), maxTextureSize: () => 4096
  });
  upload.uploadVectorClips(scene);
  const unbounded = [-1e38, -1e38, 1e38, 1e38].map(Math.fround);
  assert.deepEqual(writes, [[32, [-2, 0, 0, 0, ...unbounded]], [32, [-1, 0, 0, 0, ...unbounded]],
    [32, [0, 0, 0, 0, 0, 0, 100, 100]], [32, [1, 0, 0, 0, 20, 20, 80, 80]]]);

  // Construct Three materials without creating a browser or GPU session.
  for (const materialBackend of ["webgl", "webgpu"]) {
    const layer = new ThreeMaterialGradientLayer(scene, { materialBackend, webGpu,
      strokeCurveEnabled: true, vectorOverride: [0, 0, 0, 0] });
    const entries = layer.getOrderedPaintMeshes();
    const materials = entries.map(entry => entry.mesh.material);
    assert.equal(materials.length, 3);

    // A default-constructed THREE.Vector4 carries w = 1, which would mix every
    // gradient to the unset primitive color (solid black) before any override.
    assert.deepEqual(entries.map(entry => entry.primitiveColor.w), [0, 0, 0],
      "gradients keep their own paint until a primitive color is requested");
    const fill = { kind: "gradient-fill", index: 0 };
    layer.setPrimitiveColorUpdates([{ ref: fill, color: [1, 0, 0] }]);
    assert.deepEqual(entries.map(entry => [...entry.primitiveColor]),
      [[1, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0]], "only the requested paint is recolored");
    layer.setPrimitiveColorUpdates([{ ref: fill, color: null }]);
    assert.deepEqual([...entries[0].primitiveColor], [0, 0, 0, 0], "clearing restores the source paint");
    if (materialBackend === "webgl") {
      assert(entries.every(entry => entry.mesh.material.uniforms.uPrimitiveColor.value === entry.primitiveColor),
        "clipped gradient materials share the entry's live primitive color");
    }
    // Gradient fill quads cover only the paint's part of its clip chain's
    // bounds. Three always projects through local-to-clip, so unlike native it
    // clamps projected quads too, with a margin every corner agrees on.
    if (materialBackend === "webgl") {
      assert.deepEqual([...materials[0].uniforms.uClipBounds.value], [20, 20, 80, 80],
        "the clipped fill clamps to its nested clip's bounds");
      assert.deepEqual([...materials[1].uniforms.uClipBounds.value], [-1e38, -1e38, 1e38, 1e38],
        "the unclipped fill stays unbounded");
      for (const material of materials.slice(0, 2)) {
        assert.match(material.vertexShader, /vFillRule = metaC.x >= 0.5 \? -2.0 : -1.0;/,
          "canonical gradient metadata never opts into the solid-fill signed-area shortcut");
        assert.match(material.vertexShader, /vec4 quad = heprClippedPaintQuad\(minBounds, maxBounds, uClipBounds,/);
        assert.match(material.vertexShader, /if \(any\(greaterThan\(quad\.xy, quad\.zw\)\)\)/,
          "a paint and clip too far apart to share a pixel draw nothing");
        assert.match(material.vertexShader, /vec2 world = mix\(quad\.xy, quad\.zw, corner01\);/);
      }
    } else {
      for (const index of [0, 1]) {
        assert.match(buildNodeShader(entries[index].mesh).vertexShader,
          /heprClippedPaintQuad\(metaA\.zw, metaB\.xy, clipBounds,/, "Three WebGPU clamps gradient quads too");
      }
    }
    if (materialBackend === "webgl") {
      assert.deepEqual(materials.map(m => m.uniforms.uVectorClipIndex.value), [1, -1, 0]);
      assert.equal(materials[0].uniforms.uVectorClipTex.value, materials[2].uniforms.uVectorClipTex.value);
      for (const material of materials) {
        assert(material.fragmentShader.includes("outColor.a *= heprVectorClipAA(vLocal, clipAAWidth)"));
        assert(!material.fragmentShader.includes("outColor *= heprVectorClip(vLocal)"));
        // Foldable paints keep their body in heprUnfoldedPaint; main applies the fold.
        const body = material.fragmentShader.includes("void heprUnfoldedPaint() {") ? "void heprUnfoldedPaint() {" : "void main() {";
        const main = material.fragmentShader.slice(material.fragmentShader.lastIndexOf(body));
        assert(main.includes("float clipAAWidth") && main.indexOf("float clipAAWidth") < main.indexOf("discard"),
          "Three WebGL derives the clip footprint before paint discards");
      }
    } else {
      for (const index of [0, 2]) {
        const shader = buildNodeShader(entries[index].mesh).fragmentShader;
        assert.match(shader, /fn heprVectorClipAA\s*\(/, "clipped gradient nodes use smooth clip coverage");
        assert.match(shader, /vec4<f32>\( heprClipSource\.xyz, \( heprClipSource\.w \* heprVectorClipAA\(/,
          "Three WebGPU scales only alpha at the clip boundary");
        const main = shader.slice(shader.lastIndexOf("@fragment"));
        assert(main.indexOf("heprClipAAWidth = heprClipPixelWidth") < main.search(/= heprGradient\w*Fragment\(/),
          `clip derivatives execute before the paint helper can discard: ${main}`);
      }
      assert(!/fn heprVectorClipAA\s*\(/.test(buildNodeShader(entries[1].mesh).fragmentShader),
        "unclipped gradients do not evaluate clip coverage");
    }
    layer.updateFrame({ zoom: 2, cameraCenterX: 3, cameraCenterY: 4 }, { width: 200, height: 100 });
    layer.dispose();
  }
  console.log("Clipped gradients retain ordered clip roots in both native renderers and both Three material backends");
} finally { hooks.deregister(); }

function gradientScene() {
  const floats = values => new Float32Array(values);
  return {
    fillPathCount: 0, fillSegmentCount: 0, segmentCount: 0, textInstanceCount: 0, rasterLayers: [],
    fillPathMetaA: floats([]), fillPathMetaB: floats([]), fillPathMetaC: floats([]),
    fillSegmentsA: floats([]), fillSegmentsB: floats([]),
    pageRects: floats([0, 0, 100, 100]), endpoints: floats([]), primitiveMeta: floats([]),
    primitiveBounds: floats([]), styles: floats([]),
    clipPaths: [
      { parent: -1, fillRule: 0, edges: floats([0, 0, 100, 0, 100, 0, 0, 100, 0, 100, 0, 0]) },
      { parent: 0, fillRule: 1, edges: floats([20, 20, 80, 20, 80, 20, 80, 80, 80, 80, 20, 80, 20, 80, 20, 20]) }
    ],
    drawRuns: [{ kind: "gradient-fill", first: 0, count: 1, clipIndex: 1 },
      { kind: "gradient-fill", first: 1, count: 1 }, { kind: "gradient-stroke", first: 0, count: 1, clipIndex: 0 }],
    gradientCount: 1, gradientMetaA: floats([0, 0, 0, 0]), gradientMetaB: floats([1, 0, 0, 1]),
    gradientMetaC: floats([0, 0, 0, 0]), gradientMetaD: floats([100, 0, 0, 0]), gradientMetaE: floats([0, 0, 0, 0]),
    gradientLut: new Uint8Array(1024 * 4).fill(255),
    gradientFillPathCount: 2, gradientFillSegmentCount: 4,
    gradientFillPathMetaA: floats([0, 4, 0, 0, 0, 4, 0, 0]),
    gradientFillPathMetaB: floats([100, 100, 0, 0, 100, 100, 0, 0]),
    gradientFillPathMetaC: floats([0, 0, 0, 1, 0, 0, 0, 1]),
    gradientFillPaintMeta: floats([0, -1, 0, 0, 0, -1, 1, 0]),
    gradientFillSegmentsA: floats([0, 0, 0, 0, 100, 0, 0, 0, 100, 100, 0, 0, 0, 100, 0, 0]),
    gradientFillSegmentsB: floats([100, 0, 0, 0, 100, 100, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0]),
    gradientStrokeRunCount: 1, gradientStrokeSegmentCount: 1,
    gradientStrokeRunMetaA: floats([0, 1, 0, -1]), gradientStrokeRunMetaB: floats([2, 0, 0, 0]),
    gradientStrokeEndpoints: floats([0, 50, 100, 50]), gradientStrokePrimitiveMeta: floats([0, 0, 0, 0]),
    gradientStrokePrimitiveBounds: floats([0, 49, 100, 51]), gradientStrokeStyles: floats([1, 0, 0, 0])
  };
}

function buildNodeShader(mesh) {
  // Exercise Three's real TSL/WGSL composition without a GPU device or browser.
  const renderer = {
    contextNode: TSL.context({}), library: { fromMaterial: value => value },
    getRenderTarget: () => null, getMRT: () => null,
    backend: { compatibilityMode: false, utils: { getTextureSampleData: () => ({ primarySamples: 1 }) },
      capabilities: { getUniformBufferLimit: () => 65536 } },
    hasFeature: () => false, hasCompatibility: () => false,
    coordinateSystem: THREE.WebGPUCoordinateSystem,
    debug: { diagnostics: { keywords: false } }
  };
  const builder = new WGSLNodeBuilder(mesh, renderer);
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.PerspectiveCamera();
  return builder.build();
}
