import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";
import { TSL, WGSLNodeBuilder } from "three/webgpu";

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });

try {
  const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
  const { ThreeMaterialRasterLayer } = await import("../src/threeMaterialRasterLayer.ts");
  const { ThreeVectorDrawPlan } = await import("../src/threeVectorDrawPlan.ts");
  const { ThreePaintCompositor } = await import("../src/threePaintCompositor.ts");
  const { applyThreePdfOverlayPaintOrder } = await import("../src/threePdfPaintOrder.ts");
  const { vectorDrawRunRenderOrder } = await import("../src/threeVectorDrawRuns.ts");
  const webGpu = await import("../src/threeWebGpuBackend.ts");
  const { RASTER_BATCH_INSTANCES, RASTER_BATCH_TEXTURES } = await import("../src/rasterTextureBatchWebGlShaders.ts");
  const batches = await import("../src/threeRasterTextureBatches.ts");

  // Shader adaptation: the shared native program, with whole-image inputs.
  const vertex = batches.threeRasterTextureBatchVertexGlsl();
  assert(!vertex.includes("#version"), "Three supplies the GLSL version");
  assert.match(vertex, /in float aRasterTextureSlot;/);
  for (const name of ["aRasterUvBounds", "aRasterSeamBounds", "aRasterSeamGaps", "aRasterSeamMaxFootprint"]) {
    assert.match(vertex, new RegExp(`#define ${name} vec`), `${name} is a constant, not an unbound attribute`);
    assert(!new RegExp(`in vec\\d ${name};`).test(vertex));
  }
  assert.equal(batches.threeRasterTextureBatchLimit(false), RASTER_BATCH_TEXTURES);
  assert.equal(batches.threeRasterTextureBatchLimit(true), 13, "page tables take two of the 16 guaranteed units");
  const reduced = batches.threeRasterTextureBatchFragmentGlsl(13);
  assert.match(reduced, /uniform sampler2D uRasterBatchTex12;/);
  assert.match(reduced, /#define uRasterBatchTex13 uRasterBatchTex0/);
  assert(!/uniform sampler2D uRasterBatchTex13;/.test(reduced));
  // Small batches declare (and bind) fewer samplers, from a few program sizes.
  assert.deepEqual([1, 2, 3, 5, 8, 9, 14].map(count => batches.threeRasterTextureBatchSlots(count, 14)), [1, 2, 4, 8, 8, 14, 14]);
  assert.equal(batches.threeRasterTextureBatchSlots(9, 13), 13);
  assert.match(batches.threeRasterTextureBatchFragmentGlsl(1), /#define uRasterBatchTex1 uRasterBatchTex0/);

  // Splitting follows native queueRaster: instance and distinct-texture limits.
  const shared = new THREE.Texture();
  const textures = Array.from({ length: 16 }, () => new THREE.Texture());
  const split = batches.splitThreeRasterTextureBatches([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    item => textures[item], 14);
  assert.deepEqual(split.map(batch => batch.items.length), [14, 2]);
  assert.deepEqual(split[1].slots, [0, 1]);
  const repeated = batches.splitThreeRasterTextureBatches(Array.from({ length: RASTER_BATCH_INSTANCES + 3 }, (_, i) => i),
    () => shared, 14);
  assert.deepEqual(repeated.map(batch => batch.items.length), [RASTER_BATCH_INSTANCES, 3]);
  assert.deepEqual(repeated.map(batch => batch.textures.length), [1, 1], "a shared image occupies one slot");

  const view = { cameraCenterX: 40, cameraCenterY: 30, zoom: 2 }, viewport = { width: 320, height: 200 };

  // Plain (uncomposited) scene.
  {
    const scene = plainScene(createEmptyVectorScene);
    const plan = new ThreeVectorDrawPlan(scene);
    const layer = new ThreeMaterialRasterLayer(scene, { materialBackend: "webgl", drawPlan: plan, pageBackground: [1, 1, 1, 1] });
    const gradient = new THREE.Mesh();
    applyThreePdfOverlayPaintOrder(scene, layer.group, [{ mesh: gradient, pageIndex: 0, paintOrder: 0 }]);
    const originals = [...layer.rasterEntries];
    const orders = originals.map(entry => entry.mesh.renderOrder);
    layer.updateFrame(view, viewport);
    assert.equal(textureBatches(layer).length, 0, "dormant textures are not batched");

    layer.setVisible(true);
    layer.setTextureResidency(true);
    layer.updateFrame(view, viewport);
    let meshes = textureBatches(layer);
    assert.deepEqual(meshes.map(mesh => instanceValues(mesh, "aRasterIndex")),
      [[0, 1, 2, 3, 4], range(6, 14), [20, 21]],
      "consecutive images merge across clips; gradients, blends, monochrome images and limits end a batch");
    for (const mesh of meshes) {
      const first = mesh.userData.heprDrawRanges[0].first;
      assert.equal(mesh.renderOrder, orders[first], "a batch paints at its first image's place");
      assert.equal(mesh.frustumCulled, false);
      assert.deepEqual([...mesh.geometry.index.array], [0, 1, 2, 2, 1, 3]);
      assert.equal(mesh.userData.heprInstanceAttribute, "aRasterIndex");
      assert.deepEqual(mesh.userData.heprDrawRanges, instanceValues(mesh, "aRasterIndex").map(item => ({ first: item, count: 1 })));
      for (const item of instanceValues(mesh, "aRasterIndex")) {
        assert.equal(originals[item].mesh.parent, null, "batched images leave the frame traversal");
        assert.equal(originals[item].textureBatched, true);
      }
    }
    for (const item of [5, 22, 23]) assert.equal(originals[item].mesh.parent, layer.group);
    assert(meshes[0].renderOrder < gradient.renderOrder && gradient.renderOrder < meshes[1].renderOrder);
    assert.deepEqual(meshes[0].userData.heprDrawRunIndices, [0, 1]);
    assert.deepEqual(instanceValues(meshes[0], "aRasterEFOpacityClip", 4).map(value => value[3]), [0, 0, 0, 1, 1],
      "each image keeps its own clip root");
    const matrices = instanceValues(meshes[1], "aRasterMatrixABCD", 4);
    const placement = instanceValues(meshes[1], "aRasterEFOpacityClip", 4);
    for (let row = 0; row < 14; row++) {
      const source = scene.rasterLayers[6 + row];
      assert.deepEqual(matrices[row], [...source.matrix.slice(0, 4)]);
      assert.deepEqual(placement[row].slice(0, 3), [source.matrix[4], source.matrix[5], source.opacity]);
      assert.equal(placement[row][3], -1);
    }
    const slots = instanceValues(meshes[1], "aRasterTextureSlot");
    for (let row = 0; row < 14; row++) {
      assert.equal(meshes[1].material.uniforms[`uRasterBatchTex${slots[row]}`].value, originals[6 + row].texture);
    }
    assert.deepEqual(meshes.map(samplerCount), [8, 14, 2], "each batch declares the samplers its images need");
    assert.equal(meshes[0].material.uniforms.uRasterBatchTex7.value, originals[0].texture,
      "unused samplers still name a complete texture");
    assert.equal(meshes[0].material.uniforms.uVectorClipTex.value.isDataTexture, true);
    assert.equal(meshes[0].material.uniforms.uPdfShapeOnly.value, 0);
    assert.equal(new Set(meshes.map(mesh => mesh.material.vertexShader)).size, 1, "every batch shares one vertex shader");
    assert.equal(new Set(meshes.map(mesh => mesh.material.fragmentShader)).size, 3);

    // Unchanged frames keep their meshes and buffers.
    layer.updateFrame(view, viewport);
    assert.deepEqual(textureBatches(layer), meshes);

    // Optional content: hidden images neither draw nor end a plain batch.
    const materials = meshes.map(mesh => mesh.material);
    const releases = materials.map(countDisposals);
    layer.setOptionalContentVisibility({ revision: 1, layers: [], conditions: new Uint8Array([0]) });
    assert.equal(textureBatches(layer).length, 0, "visibility changes restore the canonical images at once");
    assert.equal(originals[0].mesh.parent, layer.group);
    assert.equal(originals[3].mesh.visible, false);
    assert.equal(originals[0].mesh.visible, true);
    layer.updateFrame(view, viewport);
    meshes = textureBatches(layer);
    assert.deepEqual(meshes.map(mesh => instanceValues(mesh, "aRasterIndex")), [[0, 1, 2], range(6, 14), [20, 21]]);
    assert.deepEqual(meshes.slice(1).map(mesh => mesh.material), materials.slice(1),
      "rebuilt batches reuse their materials and program");
    assert.equal(samplerCount(meshes[0]), 4, "a smaller batch takes a smaller program");
    assert.deepEqual(releases.map(count => count()), [0, 0, 0]);
    layer.setOptionalContentVisibility({ revision: 2, layers: [], conditions: new Uint8Array([1]) });

    // A replanned order moves each batch with its images.
    const reordered = [2, 0, 1, 3, 4, 5, 6];
    plan.ordered = reordered;
    reordered.forEach((run, position) => { plan.positions[run] = position; });
    plan.version++;
    applyThreePdfOverlayPaintOrder(scene, layer.group, [{ mesh: gradient, pageIndex: 0, paintOrder: 0 }], plan.positions);
    layer.updateFrame(view, viewport);
    meshes = textureBatches(layer);
    assert.deepEqual(meshes.map(mesh => instanceValues(mesh, "aRasterIndex")), [[0, 1, 2, 3, 4], range(6, 14), [20, 21]]);
    assert.equal(meshes[0].renderOrder, vectorDrawRunRenderOrder(1, scene.drawRuns.length));
    assert(gradient.renderOrder < meshes[0].renderOrder);
    assert.equal(meshes[0].userData.heprScheduled, true);

    // Replaced pixels: the batch must sample the new texture.
    const replacement = image(30);
    const update = layer.prepareRasterLayerUpdates(new Map([[7, replacement]]));
    update.commit(); update.dispose();
    assert.equal(textureBatches(layer).length, 0);
    layer.updateFrame(view, viewport);
    meshes = textureBatches(layer);
    const replacedSlot = instanceValues(meshes[1], "aRasterTextureSlot")[1];
    assert.equal(meshes[1].material.uniforms[`uRasterBatchTex${replacedSlot}`].value, originals[7].texture);
    assert.deepEqual(instanceValues(meshes[1], "aRasterMatrixABCD", 4)[1], [...replacement.matrix.slice(0, 4)]);

    // Compositor spans draw only the images they hold, from the batch's own streams.
    const compositor = new ThreePaintCompositor("webgl", webGpu);
    const host = { autoClear: false, draws: [], setRenderTarget() {}, setScissorTest() {},
      render(internal, camera) {
        for (const mesh of [...internal.children].sort((a, b) => a.renderOrder - b.renderOrder)) {
          mesh.onBeforeRender(this, internal, camera, mesh.geometry, mesh.material, null);
          this.draws.push({ material: mesh.material, ids: instanceValues(mesh, "aRasterIndex"),
            slots: instanceValues(mesh, "aRasterTextureSlot") });
          mesh.onAfterRender(this, internal, camera, mesh.geometry, mesh.material, null);
        }
      } };
    compositor.renderer = host;
    const target = new THREE.RenderTarget(8, 8);
    compositor.collect([layer.group]);
    compositor.draw([{ kind: "raster", first: 3, count: 2 }], target, false);
    compositor.flush(target);
    assert.deepEqual(host.draws.map(draw => draw.ids), [[3, 4]]);
    assert.equal(host.draws[0].material, meshes[0].material);
    assert.deepEqual(host.draws[0].slots, instanceValues(meshes[0], "aRasterTextureSlot").slice(3));
    host.draws.length = 0;
    compositor.draw([{ kind: "raster", first: 0, count: 3 }, { kind: "raster", first: 3, count: 2 }], target, false);
    compositor.flush(target);
    assert.deepEqual(host.draws.map(draw => draw.ids), [[0, 1, 2, 3, 4]], "a whole batch draws once");
    compositor.dispose();

    // Refined pixels at the same place retarget the batch's sampler and keep
    // every mesh, including the unused slots that repeat the first image.
    meshes = textureBatches(layer);
    const refinedSource = originals[0].texture;
    const refined = { ...scene.rasterLayers[0], data: image(40).data };
    const refinement = layer.prepareRasterLayerUpdates(new Map([[0, refined]]));
    refinement.commit(); refinement.dispose();
    assert.deepEqual(textureBatches(layer), meshes, "a refinement keeps the batches");
    assert.notEqual(originals[0].texture, refinedSource);
    for (const slot of [0, 5, 6, 7]) assert.equal(meshes[0].material.uniforms[`uRasterBatchTex${slot}`].value, originals[0].texture);
    assert.equal(originals[0].textureBatched, true);
    assert.equal(originals[0].mesh.parent, null);
    layer.updateFrame(view, viewport);
    assert.deepEqual(textureBatches(layer), meshes);

    // Dormancy restores the canonical images without exposing them.
    layer.setTextureResidency(false);
    assert.equal(textureBatches(layer).length, 0);
    assert(originals.every(entry => entry.mesh.parent === layer.group && !entry.mesh.visible && !entry.textureBatched));
    layer.updateFrame(view, viewport);
    assert.equal(textureBatches(layer).length, 0);
    layer.setTextureResidency(true);
    layer.updateFrame(view, viewport);
    assert.equal(textureBatches(layer).length, 3);
    layer.dispose();
    assert.deepEqual(releases.map(count => count()), [1, 1, 1], "teardown releases each pooled material once");
    assert.equal(layer.group.children.length, 0);
  }

  // Composited scene: batches never cross an effect boundary.
  {
    const scene = createEmptyVectorScene();
    scene.pageCount = 1;
    scene.pageRects = new Float32Array([0, 0, 400, 400]);
    scene.rasterLayers = Array.from({ length: 5 }, (_, index) => image(index));
    scene.drawRuns = scene.rasterLayers.map((_, index) => ({ kind: "raster", first: index, count: 1 }));
    scene.paintGraph = { roots: [
      { kind: "draw", runIndex: 0 }, { kind: "draw", runIndex: 1 },
      { kind: "group", alpha: 0.5, isolated: false, knockout: false, blendMode: "Normal",
        children: [{ kind: "draw", runIndex: 2 }, { kind: "draw", runIndex: 3 }] },
      { kind: "draw", runIndex: 4 }
    ] };
    const plan = new ThreeVectorDrawPlan(scene);
    assert(plan.segments && plan.spanOrdered);
    const layer = new ThreeMaterialRasterLayer(scene, { materialBackend: "webgl", drawPlan: plan, pageBackground: [1, 1, 1, 1] });
    layer.setVisible(true);
    layer.setTextureResidency(true);
    layer.updateFrame(view, viewport);
    assert.deepEqual(textureBatches(layer).map(mesh => instanceValues(mesh, "aRasterIndex")), [[0, 1], [2, 3]]);
    layer.dispose();
  }

  // WebGPU batches the same images with node materials. Page tables read in
  // the vertex stage, so the 16 guaranteed fragment textures hold 14 images.
  assert.equal(batches.threeRasterTextureBatchLimit(true, true), RASTER_BATCH_TEXTURES);
  {
    const scene = plainScene(createEmptyVectorScene);
    const layer = new ThreeMaterialRasterLayer(scene, { materialBackend: "webgpu", webGpu,
      drawPlan: new ThreeVectorDrawPlan(scene), pageBackground: [1, 1, 1, 1] });
    const originals = [...layer.rasterEntries];
    layer.setVisible(true);
    layer.setTextureResidency(true);
    layer.updateFrame(view, viewport);
    let meshes = textureBatches(layer);
    assert.deepEqual(meshes.map(mesh => instanceValues(mesh, "aRasterIndex")), [[0, 1, 2, 3, 4], range(6, 14), [20, 21]],
      "WebGPU batches exactly the images WebGL does");
    assert(meshes.every(mesh => mesh.material.isNodeMaterial));
    for (const item of [0, 6, 20]) assert.equal(originals[item].mesh.parent, null);
    assert.deepEqual(instanceValues(meshes[0], "aVectorClipIndex"), [1, 1, 1, 2, 2],
      "the node clip stream carries each image's clip root, offset by one");
    assert.deepEqual(instanceValues(meshes[1], "aVectorClipIndex"), Array(14).fill(0), "unclipped images read zero");
    const entries = layer.textureBatches;
    const slots = instanceValues(meshes[1], "aRasterTextureSlot");
    const sampled = entries[1].material.webGpuState.textures();
    assert.equal(sampled.length, 14);
    for (let row = 0; row < 14; row++) assert.equal(sampled[slots[row]], originals[6 + row].texture);
    assert.deepEqual(entries.map(entry => entry.material.webGpuState.textures().length), [8, 14, 2],
      "small batches take smaller programs");
    assert.equal(entries[0].material.webGpuState.textures()[7], originals[0].texture, "unused slots repeat the first image");
    assert.deepEqual(entries.map(entry => entry.material.webGpuState.zoomUniform.value), [2, 2, 2]);
    layer.setLocalToClipTransform(new THREE.Matrix4());
    assert(entries.every(entry => entry.material.webGpuState.useLocalToClipUniform.value === 1));
    layer.setScreenSpaceTransform();
    assert(entries.every(entry => entry.material.webGpuState.useLocalToClipUniform.value === 0));
    layer.updateFrame({ ...view, zoom: 3 }, viewport);
    assert.deepEqual(entries.map(entry => entry.material.webGpuState.zoomUniform.value), [3, 3, 3]);

    // Real NodeBuilder output: one binding per slot, explicit derivatives and the instance clip.
    const built = buildWgsl(meshes[1]);
    assert.match(built.vertexShader, /aRasterMatrixABCD/);
    assert.match(built.vertexShader, /aRasterEFOpacityClip/);
    assert.match(built.vertexShader, /1\.0 - corner01\.y/, "the single-image placement");
    const fragment = built.fragmentShader;
    assert.equal((fragment.match(/: texture_2d<f32>;/g) ?? []).length, 15, "fourteen images and the clip store");
    assert.equal((fragment.match(/: sampler;/g) ?? []).length, 14);
    assert.match(fragment, /let dx = dpdx\(uv\); let dy = dpdy\(uv\);/);
    assert.equal((fragment.match(/textureSampleGrad\(t\d+, s\d+, uv, dx, dy\)/g) ?? []).length, 14);
    assert.match(fragment, /heprRasterFragment\w*\(\s*heprThreeRasterBatchSample\(/,
      "sampling runs before the shared paint helper can discard");
    assert.match(fragment, /fn heprVectorClipAA\s*\(/);
    assert.match(fragment, /heprRasterClipRectSamples\(/, "tile/page clips stay solid, as for single images");
    assert.match(built.vertexShader, /aVectorClipIndex/, "each instance's clip root reaches the fragment stage");
    assert.match(fragment, /@interpolate\(\s*flat\s*\)/);
    const single = buildWgsl(meshes[2]).fragmentShader;
    assert.equal((single.match(/textureSampleGrad\(t\d+, s\d+, uv, dx, dy\)/g) ?? []).length, 2);

    // Compositor spans copy the clip stream with the rest of the instance data.
    const compositor = new ThreePaintCompositor("webgpu", webGpu);
    const host = { autoClear: false, draws: [], setRenderTarget() {}, setScissorTest() {},
      render(internal, camera) {
        for (const mesh of [...internal.children].sort((a, b) => a.renderOrder - b.renderOrder)) {
          mesh.onBeforeRender(this, internal, camera, mesh.geometry, mesh.material, null);
          this.draws.push({ ids: instanceValues(mesh, "aRasterIndex"), clips: instanceValues(mesh, "aVectorClipIndex") });
          mesh.onAfterRender(this, internal, camera, mesh.geometry, mesh.material, null);
        }
      } };
    compositor.renderer = host;
    const target = new THREE.RenderTarget(8, 8);
    compositor.collect([layer.group]);
    compositor.draw([{ kind: "raster", first: 2, count: 1 }, { kind: "raster", first: 3, count: 2 }], target, false);
    compositor.flush(target);
    assert.deepEqual(host.draws, [{ ids: [2, 3, 4], clips: [1, 2, 2] }]);
    compositor.dispose();

    // Refinement retargets the slot; teardown releases the images and each program once.
    const refined = { ...scene.rasterLayers[6], data: image(41).data };
    const refinement = layer.prepareRasterLayerUpdates(new Map([[6, refined]]));
    refinement.commit(); refinement.dispose();
    meshes = textureBatches(layer);
    assert.equal(entries[1].material.webGpuState.textures()[slots[0]], originals[6].texture);
    const releases = meshes.map(mesh => countDisposals(mesh.material));
    layer.setTextureResidency(false);
    assert.equal(textureBatches(layer).length, 0);
    assert(entries.every(entry => entry.material.webGpuState.textures().every(texture => !originals.some(image => image.texture === texture))),
      "kept materials hold no image");
    layer.dispose();
    assert.deepEqual(releases.map(count => count()), [1, 1, 1]);
  }

  // The host may reject a pipeline without rejecting compileAsync. Until
  // validation succeeds, a page must keep every original mesh attached.
  for (const backend of ["webgl", "webgpu"]) {
    const scene = createEmptyVectorScene();
    scene.pageCount = 1;
    scene.pageRects = new Float32Array([0, 0, 400, 400]);
    scene.rasterLayers = Array.from({ length: 14 }, (_, index) => image(index));
    scene.drawRuns = [{ kind: "raster", first: 0, count: 14 }];
    const make = () => new ThreeMaterialRasterLayer(scene, { materialBackend: backend, webGpu,
      drawPlan: new ThreeVectorDrawPlan(scene), pageBackground: [1, 1, 1, 1] });
    const layer = make(), sibling = make();
    let attempts = 0, failures = 1;
    const gl = { canvas: new EventTarget(), createShader: () => ({}), createProgram: () => ({}),
      shaderSource() {}, compileShader() {}, attachShader() {}, linkProgram() { attempts++; },
      getShaderParameter: () => true, getProgramParameter: () => attempts > failures,
      getProgramInfoLog: () => "rejected link", deleteShader() {}, deleteProgram() {} };
    const host = { getContext: () => gl, _pipelines: { getForRender: () => ({}) },
      backend: { get: () => attempts > failures ? { pipeline: {} } : { error: true } },
      async compileAsync(scene) { attempts++; this._pipelines.getForRender(scene.children[0]); } };
    const warnings = [], warn = console.warn;
    console.warn = message => warnings.push(message);
    try {
      for (const page of [sibling, layer]) {
        page.setHostRenderer(host);
        page.setVisible(true);
        page.setTextureResidency(true);
        page.updateFrame(view, viewport);
        assert(page.rasterEntries.every(entry => entry.mesh.parent === page.group));
      }
      sibling.dispose();
      const settle = async () => {
        while (layer.pendingBatchChecks.size) {
          await Promise.all(layer.pendingBatchChecks);
          layer.updateFrame(view, viewport);
        }
      };
      await settle();
      assert.equal(attempts, 2, "one shared rejection, one smaller successful variant");
      assert.deepEqual(layer.textureBatches.map(batch => batch.items.length), [8, 6]);
      assert.equal(warnings.length, 1);
      failures = Infinity;
      if (backend === "webgl") {
        gl.isContextLost = () => true;
        gl.canvas.dispatchEvent(new Event("webglcontextlost"));
        layer.updateFrame(view, viewport);
        assert.equal(layer.pendingBatchChecks.size, 0, "a lost context never queues shader retries");
        gl.isContextLost = () => false;
      }
      else host.backend.device = {};
      layer.updateFrame(view, viewport);
      await settle();
      assert.equal(attempts, 6, "a new lifetime tries 14, 8, 4 and 2 slots");
      assert(layer.rasterEntries.every(entry => entry.mesh.parent === layer.group));
      assert.equal(layer.textureBatches.length, 0);
      layer.updateFrame(view, viewport);
      assert.equal(layer.pendingBatchChecks.size, 0, "a failed variant stays disabled");
    } finally { console.warn = warn; layer.dispose(); }
  }

  // Plan-less layers keep one draw per image.
  {
    const scene = createEmptyVectorScene();
    scene.pageCount = 1;
    scene.pageRects = new Float32Array([0, 0, 400, 400]);
    scene.rasterLayers = Array.from({ length: 4 }, (_, index) => image(index));
    scene.drawRuns = [{ kind: "raster", first: 0, count: 4 }];
    const layer = new ThreeMaterialRasterLayer(scene, { materialBackend: "webgl", pageBackground: [1, 1, 1, 1] });
    layer.setVisible(true);
    layer.setTextureResidency(true);
    layer.updateFrame(view, viewport);
    assert.equal(textureBatches(layer).length, 0);
    layer.dispose();
  }
  console.log("Three raster texture batches passed: grouping, limits, paint order, visibility, replanning, replacements, compositor subsets, residency and WebGPU node batches.");
} finally { hooks.deregister(); }

function plainScene(createEmptyVectorScene) {
  const scene = createEmptyVectorScene();
  scene.pageCount = 1;
  scene.pageRects = new Float32Array([0, 0, 400, 400]);
  scene.gradientFillPathCount = 1;
  scene.clipPaths = [rectangle(0, 0, 400, 400), rectangle(10, 10, 300, 300)];
  scene.optionalContent = { groups: [], conditions: [{ kind: "constant", value: true }], order: [], radioGroups: [] };
  scene.rasterLayers = Array.from({ length: 24 }, (_, index) => index === 22 ? monochrome(index) : image(index));
  scene.drawRuns = [
    { kind: "raster", first: 0, count: 3, clipIndex: 0 },
    { kind: "raster", first: 3, count: 2, clipIndex: 1, optionalContent: 0 },
    { kind: "gradient-fill", first: 0, count: 1 },
    { kind: "raster", first: 5, count: 1, blendMode: "Multiply" },
    { kind: "raster", first: 6, count: 16 },
    { kind: "raster", first: 22, count: 1 },
    { kind: "raster", first: 23, count: 1 }
  ];
  return scene;
}

function buildWgsl(mesh) {
  // Shader generation needs neither a GPU device nor a browser.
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

function samplerCount(mesh) {
  return Object.keys(mesh.material.uniforms).filter(name => name.startsWith("uRasterBatchTex")).length;
}

function image(index) {
  // Four colours keep the image out of monochrome storage.
  const data = new Uint8Array([
    200, 10 + index, 10, 255, 10, 200, 10 + index, 255,
    10, 10, 200, 255, 100 + index, 100, 100, 255
  ]);
  return { width: 2, height: 2, data, opacity: index % 2 ? 0.5 : 1,
    matrix: new Float32Array([index % 3 ? -10 : 10, 1, 2, 12, index * 10, index * 4]) };
}

function monochrome(index) {
  const width = 16, height = 16, data = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) data.set(pixel % 3 ? [0, 0, 0, 255] : [255, 255, 255, 255], pixel * 4);
  return { width, height, data, matrix: new Float32Array([10, 0, 0, 10, index * 10, 0]) };
}

function rectangle(x0, y0, x1, y1) {
  return { parent: -1, fillRule: 0, edges: new Float32Array([
    x0, y0, x1, y0, x1, y0, x1, y1, x1, y1, x0, y1, x0, y1, x0, y0
  ]) };
}

function textureBatches(layer) {
  return layer.group.children.filter(mesh => mesh.userData.heprRasterTextureBatch);
}

function instanceValues(mesh, name, size = 1) {
  const attribute = mesh.geometry.getAttribute(name);
  return Array.from({ length: mesh.geometry.instanceCount }, (_, item) => size === 1
    ? attribute.getX(item) : Array.from({ length: size }, (_, component) => attribute.getComponent(item, component)));
}

function range(first, count) {
  return Array.from({ length: count }, (_, index) => first + index);
}

function countDisposals(resource) {
  let count = 0;
  resource.addEventListener("dispose", () => count++);
  return () => count;
}
