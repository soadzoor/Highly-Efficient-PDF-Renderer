import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) &&
    !/\.[a-z0-9]+$/i.test(specifier) ? `${specifier}.ts` : specifier, context);
} });
const globals = Object.fromEntries(["GPUBufferUsage", "GPUTextureUsage", "GPUShaderStage"]
  .map(key => [key, globalThis[key]]));
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, STORAGE: 4 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 };
globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };

try {
  const { WebGpuPdfRenderer } = await import("../src/webGpuPdfRenderer.ts");
  const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
  const create = () => {
    const device = makeDevice();
    const canvas = { width: 100, height: 100,
      getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 }) };
    const renderer = new WebGpuPdfRenderer(canvas, device,
      { configure() {}, getCurrentTexture: () => device.createTexture({}) }, "rgba8unorm");
    device.cameraBuffer = renderer.cameraUniformBuffer;
    Object.assign(renderer, {
      scene: createEmptyVectorScene(), fillPathCount: 5, segmentCount: 10, textInstanceCount: 3,
      fillBindGroup: {}, strokeBindGroupAll: {}, textBindGroup: {},
      vectorClipBindGroups: [{}, {}], usingAllSegments: true,
      rasterLayerResources: [{ bindGroup: {} }],
      orderedGradientPaintCommands: [{ kind: "raster", index: 0 }],
      needsVisibleSetUpdate: false,
      requestFrame() {}, updateStrokeVisibleSet() {},
      resolveClientToPixelScale: () => ({ x: 1, y: 1 }),
      shouldUseVectorMinifyPath: () => false
    });
    renderer.configurePageBackgroundResources(renderer.scene);
    let report;
    renderer.setFrameListener(stats => { report = stats; });
    const frame = () => {
      const start = device.draws;
      report = undefined;
      renderer.render(1);
      assert(report, "every completed render reports its statistics");
      assert.equal(report.drawCalls, device.draws - start, "statistics count actual commands across all frame passes");
      return report.drawCalls;
    };
    return { renderer, device, frame };
  };

  {
    const { renderer, device, frame } = create();
    assert.deepEqual(renderer.fillBindGroupLayout.entries.slice(1).map(entry => entry.visibility), [1, 1, 1, 2, 2],
      "solid fills read both segment stores only in the fragment stage");
    const banded = device.shaders.filter(source => source.includes("heprFillIndexedWinding") || source.includes("heprFillBandInfo"));
    assert.equal(banded.length, 2, "solid and gradient native pipelines include the shared band lookup");
    for (const source of banded) {
      assert.match(source, /heprBandRows\(bandInfo, band, bandCount, box\)/, "each band integrates only its own rows, so neighbouring bands cannot duplicate winding");
      assert.match(source, /packedIndex & 3/, "band entries use packed component addressing");
      if (source.includes("heprFillIndexedWinding")) {
        assert.match(source, /let header = i32\(uCamera.fillCells.x\) - 1 \+ pathIndex;/,
          "partial solid-fill pixels preserve integer path addresses when loading a cell header");
        assert.match(source, /heprCellWinding\(cells, origin, box, footprint/,
          "an indexed solid fill reads only the cells under the pixel");
      } else {
        assert.match(source, /heprFillCellInfo\(f32\(pathIndex\), uCamera\.fillCells\.[xy]/,
          "gradient paths retain their cell-header lookup");
        assert.match(source, /heprCellWinding\(inData\.cells, inData\.origin, box, footprint/,
          "an indexed gradient fill reads only the cells under the pixel");
      }
      assert.match(source, /fn heprUnfoldedPaint\(inData: \w+\) -> vec4f/, "a folded group chain scales the paint itself");
    }
    assert.deepEqual(banded.map(source => /@group\((\d)\) @binding\(0\) var<uniform> uPaintFold/.exec(source)?.[1]), ["2", "3"],
      "fills take their fold in group 2, gradient fills after their colour override in group 3");
    const text = device.shaders.find(source => source.includes("uTextGlyphSegmentTexA"));
    assert(text, "the actual native text pipeline is generated");
    assert.doesNotMatch(text, /i < 2048/, "valid long outlines have no fixed shader ceiling");
    assert.match(text, /i < inData.segmentCount/, "native text traverses the complete glyph");
    frame();
    assert.deepEqual(device.cameraData.slice(16, 22), [-1, 0, -1, 0, 0, 0], "unindexed fill bindings are disabled");
    assert.deepEqual(device.cameraData.slice(22, 24), [1, 1], "mixed vectors enable both kinds by default");
    assert.equal(device.cameraData[24], 0, "the native stroke width floor defaults to disabled");
    Object.assign(renderer, { fillBandBase: 41, fillBandEntries: 87, gradientFillBandBase: 91, gradientFillBandEntries: 125,
      fillCellBase: 140, gradientFillCellBase: 170 });
    frame();
    // Cell headers are uploaded plus one, so zero disables them.
    assert.deepEqual(device.cameraData.slice(16, 22), [41, 87, 91, 125, 141, 171],
      "both fill stores upload distinct band and cell addresses");
    renderer.setFillRenderingEnabled(false); frame();
    assert.deepEqual(device.cameraData.slice(22, 24), [1, 0], "stroke-only comparisons reject fills in the mixed vertex stage");
    renderer.setFillRenderingEnabled(true); renderer.setStrokeRenderingEnabled(false); frame();
    assert.deepEqual(device.cameraData.slice(22, 24), [0, 1], "fill-only comparisons reject strokes in the mixed vertex stage");
    renderer.setMinimumStrokeWidth(.5); frame();
    assert.equal(device.cameraData[24], .5, "the width opt-in reaches subsequent native frames");
    renderer.setMinimumStrokeWidth(false); frame();
    assert.equal(device.cameraData[24], 0, "the width opt-out reaches subsequent native frames");
    assert.deepEqual(device.cameraData.slice(22, 24), [0, 1], "width changes preserve independent fill/stroke visibility");
  }

  {
    const { renderer, frame } = create();
    assert.equal(frame(), 5, "background, raster, fill, stroke and text each submit one command");
    assert.equal(frame(), 5, "draw-call statistics reset each frame");
    // heprPerf captures native WebGPU too; this device cannot time the GPU.
    const profiler = renderer.getPerformanceProfiler();
    assert.equal(renderer.getPerformanceProfiler(), profiler);
    profiler.start({ maxFrames: 3 });
    frame(); frame();
    const captured = profiler.stop();
    assert.equal(captured.frames, 2);
    assert.equal(captured.counters.drawCalls.p50, 5);
    assert.ok(captured.cpuSections.drawSubmission, "frames record their draw submission");
    assert.equal(captured.gpu.status, "unavailable");
    assert.match(captured.gpu.reason, /timestamp-query/);
    renderer.setPrimitiveHighlights({ count: 2, selectionCount: 1, clipPaths: [],
      segments: new Float32Array(16) });
    Object.assign(renderer, {
      highlightSelectionCount: 2, highlightSelectionBindGroups: [{}],
      highlightOthersCount: 8, highlightOthersBindGroups: [{}],
      highlightCurrentCount: 1, highlightCurrentBindGroups: [{}]
    });
    assert.equal(frame(), 9, "instanced primitive, selection and search highlights each count once");
    renderer.shouldUseVectorMinifyPath = () => true;
    assert.equal(frame(), 10, "offscreen vector draws and final minify composite belong to the same frame");
    renderer.shouldUseVectorMinifyPath = () => false;
    renderer.setPrimitiveHighlights(null);
    renderer.highlightSelectionCount = renderer.highlightOthersCount = renderer.highlightCurrentCount = 0;
    assert.equal(frame(), 5, "direct rendering without highlights submits the scene each frame");
    renderer.rasterRenderingEnabled = renderer.fillRenderingEnabled =
      renderer.strokeRenderingEnabled = renderer.textRenderingEnabled = false;
    assert.equal(frame(), 0, "disabled rendering clears the previous count");
    renderer.scene = null;
    assert.equal(frame(), 0, "clear-only rendering submits no draw calls");
  }

  {
    const { renderer, frame } = create();
    renderer.scene.drawRuns = [
      { kind: "fill", first: 0, count: 5 },
      { kind: "stroke", first: 0, count: 3, blendMode: "Multiply" },
      { kind: "raster", first: 0, count: 3 }
    ];
    renderer.rasterStripResources = new Map([[0, { first: 0, count: 3, bindGroup: {} }]]);
    renderer.rasterStripPipeline = {};
    assert.equal(frame(), 9, "ordered fill, two multiply passes per stroke and one raster strip include the background");
    renderer.orderedRunCuller = { select: () => [] };
    assert.equal(frame(), 1, "culled runs issue no commands");
  }

  {
    const { renderer, device, frame } = create();
    renderer.scene.pageRects = Float32Array.from({ length: 396 * 4 }, (_, i) =>
      [Math.floor(i / 4) * 20, 0, Math.floor(i / 4) * 20 + 10, 10][i % 4]);
    renderer.scene.pendingPagePreviews = Uint8Array.from({ length: 396 }, (_, i) => i === 0 ? 1 : 0);
    renderer.configurePageBackgroundResources(renderer.scene);
    assert.equal(frame(), 5, "396 backgrounds batch into one draw alongside four content draws");
    const [batch] = renderer.pageBackgroundResources;
    assert.equal(renderer.pageBackgroundResources.length, 1);
    assert.equal(batch.count, 396);
    const upload = device.writes.find(write => write.buffer === batch.instanceBuffer);
    assert.equal(upload.values.length, 396 * 8);
    assert.deepEqual(upload.values.slice(0,16), [0,0,10,10,1,0,0,0, 20,0,10,10,0,0,0,0]);
    assert.deepEqual(upload.values.slice(-8), [7900,0,10,10,0,0,0,0]);
    assert.equal(batch.instanceBuffer.descriptor.usage, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const shader = renderer.pageBackgroundPipeline.descriptor.vertex.module.code;
    assert.match(shader, /var<storage, read> uPageRects/);
    assert.match(shader, /uPageRects\[instanceIndex\]/);
    assert.match(shader, /heprPagePlaceholder\(textureSample/);
    assert.match(shader, /@interpolate\(flat\) pending/);
    assert.equal(batch.bindGroup.entries[4].resource.buffer, renderer.pagePlaceholderUniformBuffer);
    assert.equal(device.writes.filter(write => write.buffer === renderer.pagePlaceholderUniformBuffer).length, 1,
      "one small uniform update animates every pending background");
    assert.doesNotMatch(shader, /uRaster\./, "background shader cannot read a per-image uniform buffer");
    assert.equal(renderer.pageBackgroundPipeline.descriptor.fragment.targets[0].blend.color.srcFactor, "one");
    // A clip is often an image's visible outline: images antialias it, with the
    // footprint taken before any discard, scaling their premultiplied color.
    const raster = renderer.rasterPipeline.descriptor.fragment.module.code;
    const rasterMain = raster.slice(raster.lastIndexOf("@fragment")).replace(/\/\/.*$/gm, "");
    assert(rasterMain.indexOf("let clipAAWidth") >= 0 && rasterMain.indexOf("let clipAAWidth") < rasterMain.indexOf("discard;"));
    assert.match(rasterMain, /return color \* heprVectorClipAA\(inData\.world, uVectorClip\.x, uVectorClipTex, clipAAWidth\)/);
    assert.equal(renderer.rasterPipeline.descriptor.fragment.targets[0].blend.color.srcFactor, "one");
    assert.equal(batch.bindGroup.entries[1].resource.buffer, batch.instanceBuffer);
    const profiler = renderer.getPerformanceProfiler();
    profiler.start({ gpu: false });
    for (let i = 0; i < 3; i++) { renderer.cameraCenterX += 1; renderer.zoom *= 1.1; assert.equal(frame(), 5); }
    const report = profiler.stop();
    assert.equal(report.counters.pageBackgroundBatches.average, 1);
    assert.equal(report.counters.pageBackgroundInstances.average, 396);
    assert.equal(device.writes.filter(write => write.buffer === batch.instanceBuffer).length, 1,
      "camera motion reuses background instance data");
    renderer.setPageBackgroundColor(.2,.4,.6,.5);
    assert.equal(device.writes.filter(write => write.buffer === batch.instanceBuffer).length, 1);
    assert.equal(frame(), 5);
    renderer.rasterRenderingEnabled = false;
    assert.equal(frame(), 3, "disabling raster rendering hides both backgrounds and images");
    renderer.rasterRenderingEnabled = true;

    // Device buffer limits split only oversized page sets into bounded batches.
    device.limits.maxStorageBufferBindingSize = 64;
    device.limits.maxBufferSize = 64;
    renderer.scene.pageRects = Float32Array.of(0,0,1,1, 2,0,3,1, 4,0,5,1, 6,0,7,1, 8,0,9,1);
    renderer.configurePageBackgroundResources(renderer.scene);
    assert(batch.instanceBuffer.destroyed, "replacing the document releases previous geometry");
    assert.deepEqual(renderer.pageBackgroundResources.map(resource => resource.count), [2,2,1]);
    assert(renderer.pageBackgroundResources.every(resource => resource.instanceBuffer.descriptor.size <= 64));
    assert.equal(frame(), 7, "frame metrics count the bounded batches");
    const chunks = [...renderer.pageBackgroundResources];
    renderer.scene.pageRects = Float32Array.of(NaN,0,1,1, -5,-6,-5,-8);
    renderer.configurePageBackgroundResources(renderer.scene);
    assert(chunks.every(resource => resource.instanceBuffer.destroyed));
    assert.equal(renderer.pageBackgroundResources[0].count, 1, "invalid rectangles are skipped");
    assert.deepEqual(device.writes.at(-1).values, [-5,-6,Math.fround(1e-6),Math.fround(1e-6),0,0,0,0],
      "degenerate rectangle handling is preserved");
    const finalBuffer = renderer.pageBackgroundResources[0].instanceBuffer;
    const texture = renderer.pageBackgroundTexture;
    const animationUniform = renderer.pagePlaceholderUniformBuffer;
    renderer.dispose(); renderer.dispose();
    assert(finalBuffer.destroyed); assert(texture.destroyed);
    assert(animationUniform.destroyed, "disposing a viewer releases its animation uniform");
  }

  {
    const { renderer, device, frame } = create();
    renderer.rasterLayerResources = [];
    const drawDocument = () => {
      renderer.setScene({ ...createEmptyVectorScene(), fillPathCount: 2,
        fillPathMetaA: new Float32Array(8), fillPathMetaB: new Float32Array(8), fillPathMetaC: new Float32Array(8),
        drawRuns: [{ kind: "fill", first: 0, count: 2 }],
        paintGraph: { roots: [{ kind: "group", isolated: true, knockout: false, alpha: 0.5,
          blendMode: "Multiply", children: [{ kind: "draw", runIndex: 0 }] }] } });
      renderer.setPrimitiveHighlights({ count: 1, selectionCount: 1, clipPaths: [], segments: new Float32Array(8) });
      frame();
      return [renderer.paintCompositor.pipelines.normal, renderer.paintCompositor.pipelines.blend, renderer.primitiveHighlights.pipeline];
    };
    const initial = drawDocument();
    const second = drawDocument();
    assert(second.every((pipeline, index) => pipeline !== initial[index]), "optional WebGPU pipelines default to off");
    const { camera, clips, segments } = renderer.primitiveHighlights;
    const { zero, one, uniforms } = renderer.paintCompositor;
    const buffers = [...uniforms, camera, clips, segments, zero.texture, one.texture];
    renderer.setProgramRetention(true);
    renderer.setPrimitiveHighlights(null);
    renderer.setScene(createEmptyVectorScene());
    assert(buffers.every(buffer => buffer.destroyed), "caching releases the document's GPU buffers and textures");
    const shaderCount = device.shaders.length;
    const reused = drawDocument();
    assert(reused.every((pipeline, index) => pipeline === second[index]));
    assert.equal(device.shaders.length, shaderCount, "a different document with matching pipelines needs no new modules");
    renderer.setProgramRetention(false);
    frame();
    assert(drawDocument().every((pipeline, index) => pipeline !== reused[index]), "disabled caching restores per-scene lifetimes");
    renderer.setProgramRetention(true);
    renderer.setScene(createEmptyVectorScene());
    renderer.dispose();
    assert.equal(renderer.retainedPipelines, null);
  }

  for (const blendMode of ["Normal", "Multiply"]) {
    const { renderer, device, frame } = create();
    renderer.scene.drawRuns = [{ kind: "fill", first: 0, count: 5 }];
    renderer.scene.paintGraph = { roots: [{ kind: "group", isolated: true, knockout: false,
      alpha: 0.5, blendMode, children: [{ kind: "draw", runIndex: 0 }] }] };
    const count = frame();
    assert(count > 3, "transparency adds intermediate compositor commands beyond the background and fill");
    assert.equal(device.copies > 0, blendMode === "Multiply",
      "only Multiply needs a backdrop snapshot; copies remain excluded from the draw-call count");
    assert.equal(frame(), count, "reusing the compositor still reports a fresh frame total");
  }

  {
    const { renderer, frame } = create();
    renderer.gradientData = { gradientFillPathCount: 2, gradientStrokeRunCount: 1,
      gradientStrokeRunMetaA: Float32Array.of(0, 10, 0, 0) };
    renderer.gradientFillBindGroup = {};
    renderer.gradientStrokeBindGroup = {};
    renderer.gradientMeshRanges = Uint32Array.of(0, 0, 0, 6);
    renderer.gradientMeshPipeline = {};
    renderer.gradientMeshBuffer = {};
    renderer.orderedGradientPaintCommands.push({ kind: "gradient-fill", index: 0 },
      { kind: "gradient-fill", index: 1 }, { kind: "gradient-stroke", index: 0 });
    assert.equal(frame(), 8, "analytic gradient, gradient mesh and instanced gradient stroke each count once");
    renderer.vectorLodRuntime = { levels: [{ visibleSegmentCount: 7 }, { visibleSegmentCount: 4 }, { visibleSegmentCount: 0 }] };
    renderer.vectorLodLevelResources = [{ bindGroup: {} }, { bindGroup: {} }, { bindGroup: {} }];
    assert.equal(frame(), 9, "each visible LOD batch adds one call, and empty batches add none");
  }
  {
    // Minified pages hold the paint scheduler's coverage margin. Every path
    // that reports stats forwards that, because neighbour order is relaxed.
    const { renderer } = create();
    let report;
    renderer.setFrameListener(stats => { report = stats; });
    renderer.render(1);
    assert.equal(report.paintOrderApproximated, false, "an exact schedule reports exact paint order");
    renderer.orderedBatches = { paintOrderApproximated: true, culledSegmentCount: 0 };
    renderer.render(1);
    assert.equal(report.paintOrderApproximated, true, "a held margin reaches the frame listener");
    renderer.shouldUseVectorMinifyPath = () => true;
    renderer.render(1);
    assert.equal(report.paintOrderApproximated, true, "including a minified composite");
  }

  console.log("WebGPU draw calls: direct, ordered, culled, multiply, raster strips, gradients, LOD, minify, highlights, compositing and empty frames passed.");
} finally {
  for (const [key, value] of Object.entries(globals)) {
    if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
  hooks.deregister();
}

function makeDevice() {
  const device = {
    draws: 0, copies: 0, shaders: [], writes: [], cameraData: null,
    limits: { maxTextureDimension2D: 2048 },
    queue: { writeBuffer(buffer, _offset, data) {
      device.writes.push({ buffer, values: Array.from(data) });
      if (buffer === device.cameraBuffer) device.cameraData = [...data];
    }, writeTexture() {}, submit() {} },
    createShaderModule: descriptor => { device.shaders.push(descriptor.code); return descriptor; },
    createBindGroupLayout: descriptor => descriptor,
    createPipelineLayout: descriptor => descriptor,
    createSampler: descriptor => descriptor,
    createBindGroup: descriptor => descriptor,
    createRenderPipeline: descriptor => ({ descriptor, getBindGroupLayout: index => descriptor.layout.bindGroupLayouts[index] }),
    createBuffer: descriptor => ({ descriptor, destroy() { this.destroyed = true; } }),
    createTexture: () => ({ createView() { return { texture: this }; }, destroy() { this.destroyed = true; } }),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setScissorRect() {},
        draw() { device.draws++; }, end() {} }),
      copyTextureToTexture() { device.copies++; }, finish() { return {}; }
    })
  };
  return device;
}
