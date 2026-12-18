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
    const look = (x, y, zoom) => Object.assign(renderer, { cameraCenterX: x, cameraCenterY: y, zoom,
      targetCameraCenterX: x, targetCameraCenterY: y, targetZoom: zoom });
    const uploads = buffer => device.writes.filter(write => write.buffer === buffer);
    renderer.scene.pageRects = Float32Array.from({ length: 396 * 4 }, (_, i) =>
      [Math.floor(i / 4) * 20, 0, Math.floor(i / 4) * 20 + 10, 10][i % 4]);
    renderer.scene.pendingPagePreviews = Uint8Array.from({ length: 396 }, (_, i) => i === 0 ? 1 : 0);
    renderer.configurePageBackgroundResources(renderer.scene);
    const [batch] = renderer.pageBackgroundResources;
    assert.equal(renderer.pageBackgroundResources.length, 1);
    assert.equal(batch.instanceBuffer.descriptor.size, 396 * 32, "one chunk can hold every page of the document");
    assert.equal(uploads(batch.instanceBuffer).length, 0, "rectangles upload with the first frame that sees them");
    look(3955, 5, 100 / 7910);
    assert.equal(frame(), 5, "396 backgrounds batch into one draw alongside four content draws");
    assert.equal(batch.count, 396, "a fit-all view draws every page");
    const [upload] = uploads(batch.instanceBuffer);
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
    assert.equal(uploads(renderer.pagePlaceholderUniformBuffer).length, 1,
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

    // Zoomed in, like native WebGL: only the pages near the view are instanced.
    look(0, 0, 1);
    assert.equal(frame(), 5);
    assert.equal(batch.count, 4, "the 100 px view with its 16 px margin reaches four pages");
    assert.deepEqual(uploads(batch.instanceBuffer).at(-1).values,
      [0,0,10,10,1,0,0,0, 20,0,10,10,0,0,0,0, 40,0,10,10,0,0,0,0, 60,0,10,10,0,0,0,0]);
    const profiler = renderer.getPerformanceProfiler();
    profiler.start({ gpu: false });
    for (let i = 0; i < 3; i++) { look(renderer.cameraCenterX + 1, 0, renderer.zoom * 1.01); assert.equal(frame(), 5); }
    const report = profiler.stop();
    assert.equal(report.counters.pageBackgroundBatches.average, 1);
    assert.equal(report.counters.pageBackgroundInstances.average, 4, "statistics count the drawn pages");
    assert.equal(uploads(batch.instanceBuffer).length, 2, "camera motion over the same pages reuses their upload");
    look(200, 0, 1); frame();
    assert.equal(batch.count, 7);
    assert.deepEqual(uploads(batch.instanceBuffer).at(-1).values.filter((_, i) => i % 8 === 0), [140,160,180,200,220,240,260],
      "a different page set refreshes the rectangles");
    look(200, 1000, 1);
    assert.equal(frame(), 4, "a view without pages issues no background draw");
    assert.equal(uploads(batch.instanceBuffer).length, 3, "an empty set needs no upload");
    look(200, 0, 1); frame();
    assert.equal(batch.count, 7);
    renderer.setPageBackgroundColor(.2,.4,.6,.5);
    assert.equal(frame(), 5);
    assert.equal(uploads(batch.instanceBuffer).length, 4, "color changes retain instance data");
    renderer.rasterRenderingEnabled = false;
    assert.equal(frame(), 3, "disabling raster rendering hides both backgrounds and images");
    renderer.rasterRenderingEnabled = true;

    // Device buffer limits split only oversized page sets into bounded batches.
    device.limits.maxStorageBufferBindingSize = 64;
    device.limits.maxBufferSize = 64;
    renderer.scene.pageRects = Float32Array.of(0,0,1,1, 2,0,3,1, 4,0,5,1, 6,0,7,1, 8,0,9,1);
    renderer.configurePageBackgroundResources(renderer.scene);
    assert(batch.instanceBuffer.destroyed, "replacing the document releases previous geometry");
    assert.equal(renderer.pageBackgroundResources.length, 3);
    assert(renderer.pageBackgroundResources.every(resource => resource.instanceBuffer.descriptor.size <= 64));
    look(4.5, .5, 1);
    assert.equal(frame(), 7, "frame metrics count the bounded batches");
    assert.deepEqual(renderer.pageBackgroundResources.map(resource => resource.count), [2,2,1]);
    // At 10 px per unit the view spans x 6.4..19.6 with its margin: the last two pages.
    look(13, .5, 10);
    assert.equal(frame(), 5, "visible pages fill the first chunk; the others draw nothing");
    assert.deepEqual(renderer.pageBackgroundResources.map(resource => resource.count), [2,0,0]);
    assert.deepEqual(uploads(renderer.pageBackgroundResources[0].instanceBuffer).at(-1).values.filter((_, i) => i % 8 === 0), [6,8]);
    const chunks = [...renderer.pageBackgroundResources];
    renderer.scene.pageRects = Float32Array.of(NaN,0,1,1, -5,-6,-5,-8);
    renderer.configurePageBackgroundResources(renderer.scene);
    assert(chunks.every(resource => resource.instanceBuffer.destroyed));
    assert.equal(renderer.pageBackgroundResources.length, 1, "invalid rectangles are skipped");
    look(-5, -6, 1); frame();
    assert.equal(renderer.pageBackgroundResources[0].count, 1);
    assert.deepEqual(uploads(renderer.pageBackgroundResources[0].instanceBuffer).at(-1).values,
      [-5,-6,Math.fround(1e-6),Math.fround(1e-6),0,0,0,0], "degenerate rectangle handling is preserved");
    const finalBuffer = renderer.pageBackgroundResources[0].instanceBuffer;
    const texture = renderer.pageBackgroundTexture;
    const animationUniform = renderer.pagePlaceholderUniformBuffer;
    renderer.dispose(); renderer.dispose();
    assert(finalBuffer.destroyed); assert(texture.destroyed);
    assert(animationUniform.destroyed, "disposing a viewer releases its animation uniform");
  }

  {
    // Consecutive whole images share one multi-texture draw, as in native WebGL.
    const { renderer, device } = create();
    const textures = Array.from({ length: 4 }, () => device.createTexture({}));
    const image = (texture, x, { clip, monochrome = false, nearest = false } = {}) => {
      const uniforms = new Float32Array(24);
      uniforms.set([10, 0, 0, -10, x, 10, .5, monochrome ? 3 : 0, 0, 0, 1, 1, 0, 0, 1, 1]);
      return { texture, uniforms, nearest, bindGroup: { image: x }, clip };
    };
    const images = [image(textures[0], 0), image(textures[1], 1, { nearest: true }), image(textures[0], 2),
      image(textures[2], 3), image(textures[3], 4, { monochrome: true }), image(textures[3], 5), image(textures[2], 6)];
    renderer.rasterLayerResources = images;
    renderer.scene.drawRuns = [{ kind: "raster", first: 0, count: 2 }, { kind: "raster", first: 2, count: 2, clipIndex: 0 },
      { kind: "raster", first: 4, count: 3 }, { kind: "fill", first: 0, count: 1 }, { kind: "raster", first: 0, count: 1, blendMode: "Multiply" }];
    renderer.pageBackgroundResources = [];
    const record = () => {
      const draws = []; let pipeline; const groups = [];
      renderer.drawSourceOrderedContentIntoPass({ setPipeline(value) { pipeline = value; }, setBindGroup(index, value) { groups[index] = value; },
        setVertexBuffer() {}, draw(_vertices, instances) { draws.push({ pipeline, instances, group: groups[0] }); } });
      return draws;
    };
    let draws = record();
    const batch = renderer.rasterTextureBatchPipeline;
    assert(batch, "the batch pipeline is created when two images can share a draw");
    assert.deepEqual(draws.map(d => d.pipeline === batch ? `batch${d.instances}` : d.pipeline === renderer.rasterPipeline ? `image${d.group.image}` : "other"),
      ["batch4", "image4", "batch2", "other", "other", "other"],
      "clips and samplers do not split a batch; a monochrome image draws alone; fills and blend modes end it");
    const [first, second] = renderer.rasterTextureBatchSlots;
    assert.equal(first.buffer.descriptor.size, 4 * 20 * 4, "four images need only four instance records");
    assert.equal(second.data.byteLength, 2 * 20 * 4, "the CPU cache grows with the batch too");
    const upload = buffer => device.writes.filter(write => write.buffer === buffer);
    assert.deepEqual(upload(first.buffer).at(-1).values.slice(0, 40),
      [10,0,0,-10, 0,10,.5,-1, 0,0,1,1, 0,0,1,1, 0,0,0,0, 10,0,0,-10, 1,10,.5,-1, 0,0,1,1, 0,0,1,1, 1,1,0,0],
      "instances carry the matrix, opacity, clip root, tile corners, texture slot and nearest filtering");
    assert.deepEqual(upload(first.buffer).at(-1).values.filter((_, i) => i % 20 === 7), [-1, -1, 0, 0], "each image keeps its own clip");
    assert.deepEqual(upload(first.buffer).at(-1).values.filter((_, i) => i % 20 === 16), [0, 1, 0, 2], "a repeated texture reuses its slot");
    const limit = renderer.rasterTextureBatchTextureLimit;
    assert.equal(limit, 14, "14 textures leave room for the clip store within 16 sampled textures");
    assert.equal(first.bindGroup.entries.length, 4 + limit);
    assert.deepEqual(first.bindGroup.entries.slice(4, 8).map(entry => entry.resource.texture),
      [textures[0], textures[1], textures[2], textures[0]], "unused slots repeat the first texture");
    assert.equal(first.bindGroup.entries[1].resource.buffer, first.buffer);
    assert.equal(renderer.rasterTextureBatchPipeline.descriptor.fragment.targets[0].blend.color.srcFactor, "one");
    assert.match(renderer.rasterTextureBatchPipeline.descriptor.fragment.module.code, /heprVectorClipAA\(inData\.world, inData\.clip,/);
    const writes = device.writes.length, bindGroups = [first.bindGroup, second.bindGroup];
    draws = record();
    assert.equal(draws.filter(d => d.pipeline === batch).length, 2);
    assert.equal(device.writes.length, writes, "unchanged batches upload nothing");
    assert.deepEqual([first.bindGroup, second.bindGroup], bindGroups, "and keep their bindings");
    images[3] = image(textures[1], 3);
    record();
    assert.notEqual(first.bindGroup, bindGroups[0], "a new texture rebinds its batch");
    assert.equal(upload(first.buffer).at(-1).values[3 * 20 + 16], 1, "and finds its slot");
    images[4].uniforms[7] = 0;
    assert.equal(record()[0].instances, 7);
    const grown = renderer.rasterTextureBatchSlots[0];
    assert(first.buffer.destroyed, "a growing batch releases the smaller buffer");
    assert.equal(grown.buffer.descriptor.size, 8 * 20 * 4);
    images[4].uniforms[7] = 3;
    assert.equal(record()[0].instances, 4);
    assert.equal(renderer.rasterTextureBatchSlots[0], grown, "a smaller batch reuses the grown slot");
    // A shape pass compiles the batch without paint opacity.
    assert.doesNotMatch(renderer.getPaintShapePipeline(batch).descriptor.fragment.module.code, /\* inData\.rasterOpacity/);
    assert.match(batch.descriptor.fragment.module.code, /\* inData\.rasterOpacity/);
    renderer.destroyRasterLayerResources();
    assert(grown.buffer.destroyed && second.buffer.destroyed, "scene replacement releases batch buffers");
    assert.equal(renderer.rasterTextureBatchSlots.length, 0);

    const small = create();
    small.device.limits.maxSampledTexturesPerShaderStage = 4;
    small.renderer.rasterLayerResources = [0, 1, 0, 2].map((texture, x) => image(textures[texture], x));
    small.renderer.scene.drawRuns = [{ kind: "raster", first: 0, count: 4 }];
    small.renderer.pageBackgroundResources = [];
    const counts = [];
    small.renderer.drawSourceOrderedContentIntoPass({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {},
      draw(_vertices, instances) { counts.push(instances); } });
    assert.equal(small.renderer.rasterTextureBatchTextureLimit, 2, "a smaller device limit keeps room for the clip store");
    assert.deepEqual(counts, [3, 1], "a third distinct texture starts a new batch; a lone image draws as before");
    const failing = create();
    failing.device.limits.maxSampledTexturesPerShaderStage = 3;
    failing.renderer.rasterLayerResources = images.slice(0, 2);
    failing.renderer.scene.drawRuns = [{ kind: "raster", first: 0, count: 2 }];
    failing.renderer.pageBackgroundResources = [];
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(message);
    let singles = 0;
    try {
      failing.renderer.drawSourceOrderedContentIntoPass({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() { singles++; } });
    } finally { console.warn = warn; }
    assert.equal(singles, 2, "without batching, images keep their own draws");
    assert.match(warnings[0], /texture batching unavailable/);

    // WebGPU can return an invalid pipeline without throwing. Never submit
    // that pipeline, even for one frame, while waiting for the error scope.
    for (const error of [null, new Error("invalid batch pipeline")]) {
      const { renderer, device } = create();
      renderer.rasterLayerResources = images.slice(0, 2);
      renderer.scene.drawRuns = [{ kind: "raster", first: 0, count: 1 }];
      renderer.pageBackgroundResources = [];
      let finish, scopes = 0, frames = 0;
      device.pushErrorScope = type => { assert.equal(type, "validation"); scopes++; };
      device.popErrorScope = () => new Promise(resolve => { finish = resolve; });
      renderer.requestFrame = () => { frames++; };
      const draw = () => {
        const counts = [];
        renderer.drawSourceOrderedContentIntoPass({ setPipeline() {}, setBindGroup() {},
          draw(_vertices, count) { counts.push(count); } });
        return counts;
      };
      assert.deepEqual(draw(), [1]);
      assert.equal(scopes, 0, "a lone image does not need the optional pipeline");
      renderer.scene.drawRuns[0].count = 2;
      assert.deepEqual(draw(), [1, 1]);
      assert.deepEqual(draw(), [1, 1]);
      assert.equal(scopes, 1, "pending validation is shared between frames");
      warnings.length = 0;
      console.warn = message => warnings.push(message);
      try {
        finish(error);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(draw(), error ? [1, 1] : [2]);
        assert.equal(scopes, 1);
        assert.equal(frames, error ? 0 : 1);
        assert.equal(warnings.length, error ? 1 : 0);
      } finally { console.warn = warn; }
    }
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

  console.log("WebGPU draw calls: direct, ordered, culled, multiply, raster strips, image batches, gradients, LOD, minify, highlights, compositing and empty frames passed.");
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
