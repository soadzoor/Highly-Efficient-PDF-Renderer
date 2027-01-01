import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";

// Linking a page's programs takes seconds on a cold Direct3D shader cache. An application can link them before any
// document is chosen: every paint of a page opened afterwards must then find its program already owned.
const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });
const previousDocument = globalThis.document;
globalThis.document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => null }) };
try {
  const { warmUpThreeWebGLPrograms, createThreePdfObject, buildStrokeScene } = await import("../src/index.ts");
  const program = material => JSON.stringify([material.type, material.glslVersion, Object.entries(material.defines ?? {}).sort(),
    material.vertexShader, material.fragmentShader]);
  const paint = mesh => mesh.isMesh && mesh.material.isRawShaderMaterial && mesh.material.vertexShader.length > 300;
  const target = new THREE.RenderTarget(64, 48);
  const host = extra => ({
    isWebGLRenderer: true, capabilities: { maxTextureSize: 16384 }, outputColorSpace: THREE.LinearSRGBColorSpace, target,
    xr: { enabled: false }, lighting: { enabled: false }, domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 64, height: 48 }) },
    compiled: new Set(), live: new Set(), getContext: () => ({}),
    getRenderTarget() { return this.target; }, setRenderTarget(value) { this.target = value; },
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, autoClear: true, clear() {},
    getViewport: v => v.set(0, 0, 64, 48), setViewport() {}, getScissor: v => v.set(0, 0, 64, 48), setScissor() {},
    getScissorTest: () => false, setScissorTest() {}, getClearColor: c => c, getClearAlpha: () => 1, setClearColor() {},
    getDrawingBufferSize: v => v.set(64, 48), getPixelRatio: () => 1,
    async compileAsync(scene) {
      scene.traverse(mesh => {
        if (!paint(mesh)) return;
        const key = program(mesh.material);
        this.compiled.add(key); this.live.add(mesh.material);
        mesh.material.addEventListener("dispose", () => this.live.delete(mesh.material));
      });
    }, ...extra
  });

  const warmed = host();
  await warmUpThreeWebGLPrograms(warmed);
  assert(warmed.compiled.size > 0);
  const owned = new Set([...warmed.live].map(program));
  assert.deepEqual([...warmed.compiled].filter(key => !owned.has(key)), [], "the renderer keeps every warmed program after the kit is gone");

  // Pages as documents bring them: plain, clipped, with images of both kinds and a gradient.
  const f = (...values) => Float32Array.from(values);
  const pages = {
    "strokes only": {}, "clipped color image": { images: ["color"], clip: true }, "clipped monochrome image": { images: ["mono"], clip: true },
    "color image": { images: ["color"] }, "monochrome image": { images: ["mono"] }, "gradient fill": { gradient: true },
    "clipped gradient fill": { gradient: true, clip: true }
  };
  for (const [name, { images = [], clip, gradient }] of Object.entries(pages)) {
    const scene = buildStrokeScene([{ points: [[1, 2], [9, 2]], width: 1, color: "red" }]);
    const clipIndex = clip ? { clipIndex: 0 } : {};
    Object.assign(scene, { bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 }, pageBounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 }, pageRects: f(0, 0, 10, 10),
      clipPaths: clip ? [{ parent: -1, fillRule: 0, edges: f(2, 2, 8, 2, 8, 2, 5, 8, 5, 8, 2, 2) }] : [],
      rasterLayers: images.map(kind => ({ width: 8, height: 8, matrix: f(8, 0, 0, 8, 1, 1), paintOrder: 1, pageIndex: 0,
        ...(kind === "mono" ? { data: new Uint8Array(0), monochrome: { data: new Uint8Array(8).fill(0xa5), colors: Uint8Array.of(0, 0, 0, 255, 255, 255, 255, 255) } }
          : { data: new Uint8Array(256).map((_, i) => i % 4 === 3 ? 255 : (i * 37) % 256) }) })),
      drawRuns: [{ kind: "stroke", first: 0, count: 1, ...clipIndex }, ...images.map((_, first) => ({ kind: "raster", first, count: 1, ...clipIndex })),
        ...(gradient ? [{ kind: "gradient-fill", first: 0, count: 1, ...clipIndex }] : [])] });
    if (gradient) Object.assign(scene, {
      gradientCount: 1, gradientMetaA: f(0, 0, 0, 0), gradientMetaB: f(1, 0, 0, 1), gradientMetaC: f(0, 0, 0, 0), gradientMetaD: f(10, 0, 0, 0),
      gradientMetaE: new Float32Array(4), gradientLut: new Uint8Array(4096).fill(255), gradientFillPathCount: 1, gradientFillSegmentCount: 4,
      gradientFillPathMetaA: f(0, 4, 2, 5), gradientFillPathMetaB: f(7, 8, 1, 0), gradientFillPathMetaC: f(0, 1, 0, 1), gradientFillPaintMeta: f(0, -1, 8, 0),
      gradientFillSegmentsA: f(2, 5, 2, 5, 7, 5, 7, 5, 7, 8, 7, 8, 2, 8, 2, 8), gradientFillSegmentsB: f(7, 5, 0, 0, 7, 8, 0, 0, 2, 8, 0, 0, 2, 5, 0, 0)
    });
    const object = await createThreePdfObject(scene, { pageBackgroundOpacity: 1 });
    const camera = new THREE.OrthographicCamera(-6, 6, 5, -5, 0.1, 100); camera.position.z = 10; camera.updateMatrixWorld(true);
    const asked = host(); await object.compileForThreeRenderer(asked, camera);
    assert(asked.compiled.size > 0, name);
    const absent = [...asked.compiled].filter(key => !owned.has(key)).map(key => { const k = JSON.parse(key); return [k[2], k[3].length, k[4].length]; });
    assert.deepEqual(absent, [], `${name}: every program was linked by the warm-up`);
    object.dispose();
  }

  // Nothing to do, or nothing left to do.
  await warmUpThreeWebGLPrograms(host({ isWebGLRenderer: false, isWebGPURenderer: true, compileAsync: () => assert.fail("WebGL programs only") }));
  const reason = new Error("left"), gone = new AbortController(); gone.abort(reason);
  await assert.rejects(warmUpThreeWebGLPrograms(host({ compileAsync: () => assert.fail("cancelled before it starts") }), { signal: gone.signal }), error => error === reason);
  console.log("three program warm-up ok");
} finally {
  globalThis.document = previousDocument;
  hooks.deregister();
}
