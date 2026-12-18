import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFile } from "node:fs/promises";
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";

const hooks = registerHooks({ resolve(s, c, next) {
  return next(c.parentURL?.includes("/src/") && /^\.\.?\//.test(s) && !/\.[a-z0-9]+$/i.test(s) ? `${s}.ts` : s, c);
} });
const webGpu = await import("../src/threeWebGpuBackend.ts");

try {
  const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
  const { HeprThreePdfObject } = await import("../src/threePdfObject.ts");
  const { ThreeTextLodLayer } = await import("../src/textLodLayer.ts");
  const { ThreeMaterialTextLayer } = await import("../src/threeMaterialTextLayer.ts");
  const { ThreeMaterialStrokeLayer } = await import("../src/threeMaterialStrokeLayer.ts");
  const { ThreeMaterialFillLayer } = await import("../src/threeMaterialFillLayer.ts");
  const { ThreeMaterialRasterLayer } = await import("../src/threeMaterialRasterLayer.ts");
  const { ThreeMaterialGradientLayer } = await import("../src/threeMaterialGradientLayer.ts");
  const { ThreeVectorDrawPlan } = await import("../src/threeVectorDrawPlan.ts");
  const { VectorOrderedBatches } = await import("../src/vectorOrderedBatches.ts");
  const { OrderedTextLodSelection } = await import("../src/orderedTextLod.ts");
  const { getOrBuildTextLod, TextLodRuntime } = await import("../src/textLodCore.ts");
  const { sceneStrokeRecords } = await import("../src/strokeRecords.ts");
  const { RenderPerformanceProfiler } = await import("../src/renderPerformance.ts");
  const { withThreeRenderPerformance } = await import("../src/threeRenderPerformance.ts");
  const { sceneRequiresPaintCompositing } = await import("../src/scenePaintVisibility.ts");
  const count = 60_000, viewport = { width: 1000, height: 600 };
  const rectangle = (x0, y0, x1, y1) => ({ parent: -1, fillRule: 0,
    edges: Float32Array.of(x0,y0,x1,y0, x1,y0,x1,y1, x1,y1,x0,y1, x0,y1,x0,y0) });
  const scene = { ...createEmptyVectorScene(), textInstanceCount: count, textGlyphCount: 1, textGlyphSegmentCount: 4,
    textInstanceA: new Float32Array(count * 4), textInstanceB: new Float32Array(count * 4), textInstanceC: new Float32Array(count * 4),
    textGlyphMetaA: Float32Array.of(0,4,0,0), textGlyphMetaB: Float32Array.of(.7,1,0,0),
    textGlyphSegmentsA: Float32Array.of(0,0,0,0, .7,0,.7,0, .7,1,.7,1, 0,1,0,1),
    textGlyphSegmentsB: Float32Array.of(.7,0,0,0, .7,1,0,0, 0,1,0,0, 0,0,0,0),
    pageCount: 1, pageRects: Float32Array.of(-1,-1,501,241), pageTextRanges: Uint32Array.of(0,count),
    bounds: { minX: -1,minY: -1,maxX: 501,maxY: 241 },
    fillPathCount: 1, fillPathMetaA: Float32Array.of(0,0,5,0), fillPathMetaB: Float32Array.of(6,1,0,1), fillPathMetaC: Float32Array.of(1,0,0,1),
    clipPaths: [rectangle(-1,-1,9,241), rectangle(0,-1,501,241)],
    optionalContent: { groups: ["a", "b"].map(id => ({ id,name: id,defaultVisible: true,locked: false,usedInView: true })),
      conditions: ["a", "b"].map(groupId => ({ kind: "group",groupId })),order: [],radioGroups: [] },
    drawRuns: [{ kind: "text",first: 0,count: 17,clipIndex: 0,optionalContent: 0 },
      { kind: "fill",first: 0,count: 1 },
      { kind: "text",first: 17,count: 483,clipIndex: 0,optionalContent: 0 },
      { kind: "text",first: 500,count: count - 500,clipIndex: 1,optionalContent: 1 }] };
  scene.pageBounds = scene.bounds;
  for (let i = 0; i < count; i++) {
    scene.textInstanceA.set([1,0,0,1], i * 4);
    scene.textInstanceB.set([i % 500,Math.floor(i / 500) * 2,0,0], i * 4);
    scene.textInstanceC.set([0,0,0,1], i * 4);
  }
  const canonical = structuredClone(scene);
  function create(backend, mode, data = scene) {
    const plan = new ThreeVectorDrawPlan(data);
    const options = { sourceScene: data,drawPlan: plan,materialBackend: backend, webGpu,colorCompositing: "display",strokeCurveEnabled: true,
      textVectorOnly: true,vectorOverride: [0,0,0,0],pageBackground: [1,1,1,1],rasterAtlasGlyphCount: data.textGlyphCount };
    const lod = ThreeTextLodLayer.create(data, mode);
    const payload = lod.getRenderScene();
    const text = new ThreeMaterialTextLayer(payload, options);
    lod.releaseRenderSceneReference();
    assert.equal(text.orderedRuns.scene,data,"paint batches must retain canonical metadata instead of temporary combined Text LOD instance arrays");
    assert.equal(text.orderedRuns.visibility.scene,data,"paint visibility must not retain the combined payload either");
    if (payload !== data) {
      assert.notEqual(payload.textInstanceA,data.textInstanceA,"the residency regression must exercise an allocated combined payload");
      assert.equal(lod.renderScene,null,"the LOD adapter must release its own temporary payload reference");
    }
    let viewState = { zoom: .02,cameraCenterX: 250,cameraCenterY: 120 };
    const native = new Proxy({ getViewState: () => viewState,getPresentedViewState: () => viewState,hasUploadedScene: () => false,
      setViewState: value => { viewState = value; },getPresentedFrameSerial: () => 0,
      renderExternalFrame: () => assert.fail("the test must use Three material rendering") },
    { get: (target, key) => target[key] ?? (() => {}) });
    const uv = new Float32Array(8);
    const object = new HeprThreePdfObject({ sourceLabel: "ordered-text",sourceKind: "hep",scene: data }, backend,
      native,{ ...viewport },null,
      { vectorLodMode: "off",textLodMode: mode,strokeCurveEnabled: true,textVectorOnly: true,
        threeColorCompositing: "display",pageBackground: [1,1,1,1],vectorOverride: [0,0,0,0] },
      0,new ThreeMaterialRasterLayer(data,options),new ThreeMaterialGradientLayer(data,options),
      new ThreeMaterialFillLayer(data,options),new ThreeMaterialStrokeLayer(data,options),null,null,null,text,lod,
      new THREE.Mesh(new THREE.PlaneGeometry(502,242),new THREE.MeshBasicMaterial()),uv,new THREE.BufferAttribute(uv,2),plan,undefined,webGpu);
    const host = { isWebGLRenderer: backend === "webgl",isWebGPURenderer: backend === "webgpu",
      backend: { device: { limits: { maxTextureDimension2D: 16384 } } },
      outputColorSpace: THREE.LinearSRGBColorSpace,capabilities: { maxTextureSize: 16384 },
      getDrawingBufferSize: target => target.set(viewport.width,viewport.height),getPixelRatio: () => 1 };
    const camera = new THREE.PerspectiveCamera(45,viewport.width / viewport.height,.1,1_000_000);
    const distance = viewport.height / (2 * .02 * Math.tan(Math.PI / 8));
    camera.position.set(0,0,distance); camera.lookAt(0,0,0);
    const controls = new MapControls(camera,null); controls.enableDamping = false;
    const frame = profile => {
      controls.update(); camera.updateMatrixWorld(true); object.updateMatrixWorld(true);
      withThreeRenderPerformance(profile ?? null, () => object.prepareFrameForThreeRenderer(host,camera));
    };
    return { object,plan,lod,host,camera,controls,distance,frame };
  }
  const textMeshes = object => object.textMaterialLayer.mesh.children.filter(mesh => mesh.visible && mesh.geometry.instanceCount > 0)
    .sort((a,b) => a.renderOrder - b.renderOrder);
  const drawn = object => textMeshes(object).flatMap(mesh => {
    const ids = mesh.geometry.getAttribute("aTextInstanceIndex"), clips = mesh.geometry.getAttribute("aVectorClipIndex");
    const constantClip = (mesh.userData.heprDrawRun.clipIndex ?? -1) + 1;
    return Array.from({ length: mesh.geometry.instanceCount }, (_,i) => [ids.getX(i),clips?.getX(i) ?? constantClip]);
  });
  const profileFrame = (profile, frame) => { profile.beginFrame(); frame(profile); profile.endFrame(); };
  const schedule = new ThreeVectorDrawPlan(scene);
  schedule.update(.01);
  assert.notDeepEqual(schedule.order,[0,1,2,3],"the fixture permits exact-geometry paint reordering");
  schedule.setTextLodEnabled(true);
  assert.deepEqual(schedule.order,[0,1,2,3],"enabling LOD restores canonical order before any layer updates");
  schedule.setStrokeSource(sceneStrokeRecords(scene),new Uint32Array());
  assert.deepEqual(schedule.order,[0,1,2,3],"replacing the stroke hierarchy keeps the text ordering constraint");
  schedule.setTextLodEnabled(false);
  assert.notDeepEqual(schedule.order,[0,1,2,3],"exact text restores the ordinary shared scheduler");
  let reference;
  for (const backend of ["webgl", "webgpu"]) for (const mode of ["auto", "off"]) {
    const { object,plan,lod,host,camera,controls,distance,frame } = create(backend,mode);
    const profile = new RenderPerformanceProfiler();
    try {
      frame();
      if (mode === "off") {
        assert.equal(object.getTextInstanceStats().rendered,count);
        assert.equal(lod.hasCombinedPayload(),false);
        const previous = object.textMaterialLayer;
        object.setTextLodMode("auto"); frame();
        assert.notEqual(object.textMaterialLayer,previous,"Off-to-Auto installs the combined material lazily");
        assert.equal(object.textMaterialLayer.orderedRuns.scene,scene,"lazy materials also release the combined payload through canonical paint metadata");
        assert.equal(object.textMaterialLayer.orderedRuns.visibility.scene,scene);
      }
      const selected = object.getTextInstanceStats().rendered;
      assert(selected > 0 && selected < count / 10, `${backend}/${mode}: ordered text uses LOD`);
      assert.equal(selected,lod.getStats().selectedInstances);
      assert.equal(object.textMaterialLayer.mesh.geometry.instanceCount,0,"the parent does not also draw all glyphs");
      assert.deepEqual(plan.order,[0,1,2,3],"coarse text preserves canonical paint order across layers");
      const paints = [...textMeshes(object),...object.fillMaterialLayer.mesh.children.filter(m => m.visible)]
        .sort((a,b) => a.renderOrder - b.renderOrder);
      assert.deepEqual(paints.map(m => m.userData.heprDrawRun.kind),["text","fill","text"]);
      const ids = drawn(object);
      assert(ids.some(([id]) => id >= count),"coarse IDs reach actual draw attributes");
      assert(ids.some(([,clip]) => clip === 1) && ids.some(([,clip]) => clip === 2));
      assert(textMeshes(object).some(mesh => mesh.geometry.hasAttribute("aVectorClipIndex")),"a batch carries multiple source clips");
      if (reference) assert.deepEqual(ids,reference,"both backends and lazy setup select identical IDs and clips"); else reference = ids;
      const versions = textMeshes(object).map(mesh => mesh.geometry.getAttribute("aTextInstanceIndex").version);
      profile.start({ gpu: false,maxFrames: 65 });
      for (let i = 0; i < 60; i++) {
        camera.position.x += .1; controls.target.x += .1;
        camera.near = 1 + i; camera.far = 900_000 + i; camera.updateProjectionMatrix();
        profileFrame(profile,frame);
      }
      const capture = profile.stop();
      assert.equal(capture.frames,60);
      assert.equal(capture.counters["three.instanceUploadBytes"]?.total ?? 0,0,"60 MapControls pans do not upload instance buffers");
      assert.equal(capture.counters["three.batchCandidateInstances"]?.total ?? 0,0,"unchanged selections do not scan source glyphs");
      assert.deepEqual(textMeshes(object).map(mesh => mesh.geometry.getAttribute("aTextInstanceIndex").version),versions);
      await object.setLayerVisibility("b",false); frame();
      assert(drawn(object).every(([,clip]) => clip === 1),"hidden layers remove their selected coarse text");
      await object.setLayerVisibility("b",true); frame();
      assert.deepEqual(drawn(object),ids,"layer restoration keeps the chosen representation");
      object.setTextLodMode("off"); frame();
      assert.equal(object.getTextInstanceStats().rendered,count);
      assert(drawn(object).every(([id]) => id < count),"Off restores exact glyphs");
      object.setTextLodMode("auto"); frame();
      assert.equal(object.getTextInstanceStats().rendered,selected);
      object.setPrimitiveOverrides([{ kind: "text",index: 0 }],{ color: [1,0,0] }); frame();
      assert.equal(lod.getStats().renderedRuns,0,"primitive text colors force exact glyphs");
      object.clearPrimitiveOverrides(); frame();
      assert.equal(object.getTextInstanceStats().rendered,selected);
      // The same adapter must update a tilted perspective projection without
      // falling back to original IDs or drawing stale offscreen text.
      profile.start({ gpu: false,maxFrames: 1 });
      camera.position.set(0,distance * .7,distance);
      controls.target.set(0,0,0); profileFrame(profile,frame);
      assert(object.getTextInstanceStats().rendered > 0 && object.getTextInstanceStats().rendered < count / 10);
      const tilted = profile.stop();
      assert((tilted.counters["three.batchCandidateInstances"]?.total ?? 0) <= lod.getStats().selectedInstances,
        "selection updates visit selected instances only");
      camera.position.set(0,-200,20); controls.target.set(0,0,0); frame();
      assert(lod.getStats().coarseClusters > 0 && lod.getStats().renderedGlyphs > 0,
        `${backend}: a grazing camera keeps nearby readable glyphs and simplifies distant compressed text`);
      assert(object.getTextInstanceStats().rendered < count,
        `${backend}: foreshortening reaches the material instance buffers`);
      camera.position.set(0,0,300); frame();
      assert.equal(lod.getStats().renderedRuns,0,"close zoom restores readable exact glyphs");
      camera.position.set(1_000_000,0,distance); controls.target.set(1_000_000,0,0); frame();
      assert.equal(object.getTextInstanceStats().rendered,0,"offscreen selection clears all batches");
      camera.position.set(0,0,distance); controls.target.set(0,0,0);
      profile.start({ gpu: false,maxFrames: 1 }); profileFrame(profile,frame);
      const restored = profile.stop();
      assert.equal(object.getTextInstanceStats().rendered,selected,"text returns after an empty selection");
      assert.equal(restored.counters["three.batchCandidateInstances"].total,selected + scene.fillPathCount,
        "a changed coarse selection visits its selected IDs, never the complete glyph store");
      // Resource support is checked before a material reaches the host GPU.
      host.capabilities.maxTextureSize = host.backend.device.limits.maxTextureDimension2D = Math.ceil(Math.sqrt(count)); frame();
      assert.equal(lod.hasCombinedPayload(),false);
      assert.equal(lod.getStats().fallbackReason,"resource-capacity");
      assert.equal(object.getTextInstanceStats().rendered,count,"resource fallback draws exact source text");
      console.log(`Three ${backend}/${mode}: ${count}→${selected} text instances; pan reuse, tilt, clips, layers, exact zoom and fallback passed.`);
    } finally { profile.dispose(); object.dispose(); }
  }
  // Ordinary document objects have no shared page transforms. Their Auto LOD
  // must still include coarse coverage in the native scheduler's overlap proof,
  // so a guide's thousands of alternating paints can share a few meshes.
  const glyphsPerPaint = 50, paintCount = count / glyphsPerPaint;
  const batchScene = { ...scene, clipPaths: [],optionalContent: undefined,
    bounds: { minX: -1,minY: -1,maxX: 701,maxY: 241 },pageRects: Float32Array.of(-1,-1,701,241),
    fillPathCount: paintCount,fillSegmentCount: paintCount * 4,
    fillPathMetaA: new Float32Array(paintCount * 4),fillPathMetaB: new Float32Array(paintCount * 4),
    fillPathMetaC: new Float32Array(paintCount * 4),fillSegmentsA: new Float32Array(paintCount * 16),
    fillSegmentsB: new Float32Array(paintCount * 16),drawRuns: [] };
  batchScene.pageBounds = batchScene.bounds;
  for (let paint = 0; paint < paintCount; paint++) {
    const y = Math.floor(paint * glyphsPerPaint / 500) * 2;
    batchScene.drawRuns.push({ kind: "text",first: paint * glyphsPerPaint,count: glyphsPerPaint },
      { kind: "fill",first: paint,count: 1 });
    batchScene.fillPathMetaA.set([paint * 4,4,600,y],paint * 4);
    batchScene.fillPathMetaB.set([601,y + 1,0,0],paint * 4);
    batchScene.fillPathMetaC.set([0,0,0,1],paint * 4);
    const edges = rectangle(600,y,601,y + 1).edges;
    for (let edge = 0; edge < 4; edge++) {
      const offset = paint * 16 + edge * 4;
      batchScene.fillSegmentsA.set([edges[edge * 4],edges[edge * 4 + 1],edges[edge * 4],edges[edge * 4 + 1]],offset);
      batchScene.fillSegmentsB.set([edges[edge * 4 + 2],edges[edge * 4 + 3],0,0],offset);
    }
  }
  const batchCanonical = structuredClone(batchScene);
  for (const backend of ["webgl", "webgpu"]) for (const mode of ["auto", "off"]) {
    const { object,plan,lod,camera,controls,distance,frame } = create(backend,mode,batchScene);
    const profile = new RenderPerformanceProfiler();
    try {
      frame();
      if (mode === "off") { object.setTextLodMode("auto"); frame(); }
      const build = getOrBuildTextLod(batchScene), runtime = new TextLodRuntime(build);
      const selection = new OrderedTextLodSelection(batchScene,build.data);
      const native = new VectorOrderedBatches(batchScene,null);
      const paintMeshes = () => [...textMeshes(object),...object.fillMaterialLayer.mesh.children.filter(m => m.visible && m.geometry.instanceCount > 0)]
        .sort((a,b) => a.renderOrder - b.renderOrder);
      for (const zoom of [.02, 1, .02]) {
        camera.position.z = distance * .02 / zoom; frame();
        const localToClip = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).multiply(object.matrixWorld)
          .multiply(new THREE.Matrix4().makeTranslation(-350,-120,0)).elements;
        const selected = runtime.update({ localToClip,viewportWidth: viewport.width,viewportHeight: viewport.height,pixelRatio: 1 });
        selection.update(selected); native.setTextSelection(selection); native.update(batchScene.drawRuns,1 / zoom);
        assert.equal(native.batches.length,2,"the dense guide permits two native content draws including coarse coverage");
        assert.equal(paintMeshes().length,native.batches.length,`${backend}/${mode}: Auto batches ordinary documents like native`);
        assert.deepEqual(paintMeshes().map(m => m.userData.heprDrawRun.kind),native.batches.map(b => b.kind));
        assert.notDeepEqual(plan.order,Array.from({ length: batchScene.drawRuns.length }, (_,i) => i),
          "Auto LOD does not disable the ordinary document scheduler");
        const textBatch = native.batches.find(b => b.kind === "text");
        assert.deepEqual(drawn(object),Array.from({ length: textBatch.count }, (_,i) =>
          Array.from(native.uintInstances.subarray((textBatch.first + i) * 2,(textBatch.first + i + 1) * 2))),
        "Three preserves the native selected exact/coarse IDs and clips");
        const fillBatch = native.batches.find(b => b.kind === "fill");
        const fillMesh = paintMeshes().find(m => m.userData.heprDrawRun.kind === "fill");
        assert.deepEqual(Array.from({ length: fillMesh.geometry.instanceCount }, (_,i) => fillMesh.geometry.getAttribute("aFillPathIndex").getX(i)),
          Array.from({ length: fillBatch.count }, (_,i) => native.uintInstances[(fillBatch.first + i) * 2]),
          "batching keeps every native fill instance");
        assert.equal(zoom === 1 ? lod.getStats().coarseClusters : lod.getStats().renderedGlyphs,0);
        const attributes = paintMeshes().map(m => m.geometry.getAttribute(m.userData.heprDrawRun.kind === "text" ? "aTextInstanceIndex" : "aFillPathIndex"));
        const versions = attributes.map(attribute => attribute.version), uploads = lod.getStats().selectionUploads;
        profile.start({ gpu: false,maxFrames: 11 });
        profileFrame(profile,frame);
        for (let i = 0; i < 10; i++) {
          camera.position.x += .01; controls.target.x += .01; profileFrame(profile,frame);
        }
        const capture = profile.stop();
        assert.equal(capture.counters["three.instanceUploadBytes"]?.total ?? 0,0,"stationary frames and pans reuse batched instance buffers");
        assert.equal(capture.counters["three.batchCandidateInstances"]?.total ?? 0,0,"stationary frames and pans do not scan dense paints");
        assert.deepEqual(attributes.map(attribute => attribute.version),versions);
        assert.equal(lod.getStats().selectionUploads,uploads);
      }
      runtime.dispose();
      console.log(`Three ${backend}/${mode}: ${batchScene.drawRuns.length} guide paints share ${paintMeshes().length} native-equivalent meshes.`);
    } finally { profile.dispose(); object.dispose(); }
  }
  assert.deepEqual(batchScene,batchCanonical,"dense batching preserves canonical PDF geometry and paints");
  for (const backend of ["webgl", "webgpu"]) {
    const { object,lod,host,camera,frame } = create(backend,"auto");
    try {
      camera.position.z = viewport.height / (2 * .4 * Math.tan(Math.PI / 8));
      frame();
      const reference = drawn(object);
      assert(reference.length < count / 10);
      host.getDrawingBufferSize = target => target.set(viewport.width * 3,viewport.height * 3);
      host.getPixelRatio = () => 3;
      frame();
      assert.deepEqual(drawn(object),reference, `${backend}: host DPR preserves the selected glyphs and clips`);
      const uploads = lod.getStats().selectionUploads;
      frame();
      assert.equal(lod.getStats().selectionUploads,uploads);
      host.getRenderTarget = () => ({ viewport: new THREE.Vector4(0,0,viewport.width * 3,viewport.height * 3) });
      frame();
      assert.equal(lod.getStats().coarseClusters,0, `${backend}: offscreen targets select detail in their own pixels`);
      host.getRenderTarget = () => null;
      frame();
      assert.deepEqual(drawn(object),reference, `${backend}: returning to the canvas restores presentation scale`);
      camera.position.z /= 3;
      frame();
      assert.equal(lod.getStats().coarseClusters,0, `${backend}: readable Retina text returns to exact glyphs`);
    } finally { object.dispose(); }
  }
  for (const backend of ["webgl", "webgpu"]) {
    const multiply = { ...scene,drawRuns: scene.drawRuns.map((run,i) => i === 0 ? { ...run,blendMode: "Multiply" } : run) };
    const { object,frame } = create(backend,"auto",multiply);
    try {
      frame();
      const firstPaint = textMeshes(object).filter(mesh => mesh.userData.heprDrawRunIndices[0] === 0);
      assert.equal(firstPaint.length,34);
      assert.deepEqual(firstPaint.map(mesh => mesh.geometry.getAttribute("aTextInstanceIndex").getX(0)),
        Array.from({ length: 34 }, (_,i) => Math.floor(i / 2)),"Multiply keeps both exact per-glyph passes");
    } finally { object.dispose(); }
  }
  // A transparency group no longer forces exact glyphs. Compositor spans draw
  // the batches' selected exact/coarse IDs, and a span covering only some of a
  // batch's paints keeps the coarse runs standing for those paints' glyphs.
  // The mock host cannot composite; a standalone compositor reads the batches.
  globalThis.HEPR_DEBUG_DISABLE_COMPOSITOR = true;
  const { ThreePaintCompositor } = await import("../src/threePaintCompositor.ts");
  const effects = { ...scene,paintGraph: { roots: [{ kind: "draw",runIndex: 0 },{ kind: "draw",runIndex: 1 },
    { kind: "group",isolated: true,knockout: false,alpha: .5,blendMode: "Normal",
      children: [2, 3].map(runIndex => ({ kind: "draw",runIndex })) }] } };
  assert(sceneRequiresPaintCompositing(effects));
  const textIds = geometry => Array.from({ length: geometry.instanceCount },
    (_,i) => geometry.getAttribute("aTextInstanceIndex").getX(i));
  for (const backend of ["webgl", "webgpu"]) for (const mode of ["auto", "off"]) {
    const { object,lod,frame } = create(backend,mode,effects);
    const compositor = new ThreePaintCompositor(backend,webGpu);
    try {
      frame();
      if (mode === "off") { object.setTextLodMode("auto"); frame(); }
      assert(lod.hasCombinedPayload(),`${backend}/${mode}: effect scenes build the combined text payload`);
      const selected = object.getTextInstanceStats().rendered;
      assert(selected > 0 && selected < count / 10,`${backend}/${mode}: effect scenes use text LOD`);
      assert.deepEqual(drawn(object),reference,`${backend}/${mode}: effect scenes select the same IDs and clips`);
      const grouped = textMeshes(object).find(mesh => mesh.userData.heprDrawRunIndices.includes(2));
      assert.deepEqual(grouped.userData.heprDrawRunIndices,[2, 3],"the group's two text paints share one batch");
      const origins = grouped.userData.heprCanonicalOrigins;
      assert(origins,"text batches of effect scenes map coarse IDs to their glyphs");
      compositor.collect([object.textMaterialLayer.mesh]);
      const proxy = compositor.proxies.get(grouped), all = textIds(grouped.geometry);
      for (const runIndex of [2, 3]) {
        const run = effects.drawRuns[runIndex];
        const ids = textIds(compositor.geometryForRuns(proxy,[run],0));
        assert.deepEqual(ids,all.filter(id => origins[id] >= run.first && origins[id] < run.first + run.count),
          `${backend}/${mode}: a partial span selects by canonical glyph`);
        assert(ids.some(id => id >= count),`${backend}/${mode}: paint ${runIndex} keeps its coarse text in a partial span`);
      }
      object.setTextLodMode("off"); frame();
      assert.equal(object.getTextInstanceStats().rendered,count);
      compositor.collect([object.textMaterialLayer.mesh]);
      const exact = textMeshes(object).find(mesh => mesh.userData.heprDrawRunIndices.includes(2));
      assert.deepEqual(textIds(compositor.geometryForRuns(compositor.proxies.get(exact),[effects.drawRuns[2]],0)),
        Array.from({ length: 483 }, (_,i) => 17 + i),`${backend}/${mode}: exact IDs keep their own glyphs in a partial span`);
      console.log(`Three ${backend}/${mode}: a transparency group keeps ${count}→${selected} text instances and partial-span coarse text.`);
    } finally { compositor.dispose(); object.dispose(); }
  }
  delete globalThis.HEPR_DEBUG_DISABLE_COMPOSITOR;
  const source = await readFile(new URL("../src/threePdfObject.ts",import.meta.url),"utf8");
  assert.doesNotMatch(source,/ThreeTextLodLayer.create\([^\n]*(?:drawRuns|Compositing)[^\n]*\? "off"|nextMode[^\n]*(?:sceneData.drawRuns|requiresCompositing)/,
    "public construction and mode changes must allow ordered text LOD, also with effects");
  assert.deepEqual(scene,canonical,"LOD never modifies canonical PDF metadata or geometry");
} finally { hooks.deregister(); }
