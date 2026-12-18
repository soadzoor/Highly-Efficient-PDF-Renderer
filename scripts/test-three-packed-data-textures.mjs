import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });

try {
  const { ThreePackedDataTextures, bindThreePackedData, copyThreePackedData, getThreePackedData, isThreePackedDataStore } =
    await import("../src/threePackedDataTextures.ts");
  const { describeThreeLoadMemory } = await import("../src/threeLoadMemory.ts");
  const { createThreeVectorClipMaterial } = await import("../src/threeVectorClips.ts");
  const { createThreeMultiplyMaterial } = await import("../src/threeVectorMultiply.ts");
  const { ThreeMaterialFillLayer } = await import("../src/threeMaterialFillLayer.ts");
  const { ThreeMaterialStrokeLayer } = await import("../src/threeMaterialStrokeLayer.ts");
  const { ThreeMaterialTextLayer } = await import("../src/threeMaterialTextLayer.ts");
  const { buildStrokeScene } = await import("../src/strokeSceneBuilder.ts");
  const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");

  let seed = 1;
  function store(name, width, height) {
    const data = new Float32Array(width * height * 4);
    for (let index = 0; index < data.length; index++) data[index] = seed++;
    const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    return { name, texture };
  }

  /** Emulates WebGL texSubImage2D from CPU data into the packed textures, as copyTextureToTexture issues it. */
  function fakeRenderer(maxTextureSize = 1 << 14) {
    const gpu = new Map(), copies = [];
    return {
      isWebGLRenderer: true, properties: {}, capabilities: { maxTextureSize }, gpu, copies,
      copyTextureToTexture(source, target, region, position) {
        const image = source.image;
        assert(image.data, "the proxy carries the store's CPU data while copying");
        const minX = region?.min.x ?? 0, minY = region?.min.y ?? 0;
        const width = region ? region.max.x - region.min.x : image.width, height = region ? region.max.y - region.min.y : image.height;
        let pixels = gpu.get(target);
        if (!pixels) gpu.set(target, pixels = new Float32Array(target.image.width * target.image.height * 4).fill(NaN));
        assert(position.x + width <= target.image.width && position.y + height <= target.image.height, "copies stay inside the packed texture");
        for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
          const from = ((minY + row) * image.width + minX + column) * 4;
          const to = ((position.y + row) * target.image.width + position.x + column) * 4;
          pixels.set(image.data.subarray(from, from + 4), to);
        }
        copies.push({ target, width, height, x: position.x, y: position.y });
      }
    };
  }

  /** Every texel a shader reads through `texelFetch(name, coord, 0)` equals the store's own texel. */
  function assertPackedReads(pack, renderer, stores) {
    for (const { name, texture } of stores) {
      const { texture: packed, x, y } = pack.placement(name);
      const pixels = renderer.gpu.get(packed), { width, height, data } = texture.image;
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
        const from = (row * width + column) * 4, to = ((y + row) * packed.image.width + x + column) * 4;
        assert.deepEqual(pixels.subarray(to, to + 4), data.subarray(from, from + 4), `${name} texel ${column},${row}`);
      }
    }
  }

  // Layout: one texture, no overlaps, offsets in the stores' given order.
  const stores = [store("uMetaA", 3, 3), store("uSegmentsA", 7, 6), store("uMetaB", 3, 3), store("uSegmentsB", 7, 6), store("uTail", 2, 1)];
  const pack = new ThreePackedDataTextures("Kind", stores);
  assert.equal(pack.textures.length, 1, "stores that fit together share one texture");
  assert.deepEqual(Object.keys(pack.uniforms),
    ["uKindDataOffset0", "uKindDataOffset1", "uKindDataOffset2", "uKindDataOffset3", "uKindDataOffset4", "uKindData0"]);
  const rectangles = stores.map(({ name, texture }, slot) => {
    const placement = pack.placement(name);
    assert.equal(placement.slot, slot);
    assert.equal(pack.offsetName(slot), `uKindDataOffset${slot}`);
    // A vector, not an array: Three caches vector uniforms and skips
    // re-sending an unchanged one, but re-sends arrays on every switch.
    const offset = pack.uniforms[pack.offsetName(slot)].value;
    assert(offset instanceof THREE.Vector2, "each offset is its own cached ivec2 uniform");
    assert.deepEqual([offset.x, offset.y], [placement.x, placement.y]);
    assert.equal(pack.store(name), texture);
    return { ...placement, width: texture.image.width, height: texture.image.height };
  });
  for (const a of rectangles) for (const b of rectangles) if (a !== b) {
    assert(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, "stores never overlap");
  }
  const packed = pack.textures[0];
  assert(packed.image.width * packed.image.height <= 2 * stores.reduce((sum, { texture }) => sum + texture.image.width * texture.image.height, 0),
    "shelf packing keeps the texture compact");
  assert.equal(packed.minFilter, THREE.NearestFilter);
  assert.equal(packed.generateMipmaps, false);
  assert.equal(packed.source.dataReady, false, "Three allocates the packed texture; stores arrive by copies");
  assert.equal(pack.placement("uMissing"), null);

  // Small stores must not widen the texture beside large ones: 75 texels of
  // stores fit in 6x13, where near-square shelves would take 9x12.
  const squares = new ThreePackedDataTextures("Squares", [store("uA", 6, 6), store("uB", 6, 6),
    store("uC", 1, 1), store("uD", 1, 1), store("uE", 1, 1)]);
  assert.deepEqual([squares.textures[0].image.width, squares.textures[0].image.height], [6, 13]);

  // A dimension smaller than the stores together splits them across textures,
  // but never splits a store that alone exceeds it.
  const split = new ThreePackedDataTextures("Split", [store("uA", 4, 4), store("uB", 4, 4), store("uC", 2, 2)], 5);
  assert.equal(split.textures.length, 3);
  assert(split.textures.every(texture => texture.image.width <= 5 && texture.image.height <= 5));
  const wide = new ThreePackedDataTextures("Wide", [store("uA", 4, 4), store("uB", 9, 2)], 5);
  assert.equal(wide.textures.length, 1, "a store larger than the dimension raises the limit it already requires");
  assert.equal(wide.textures[0].image.width, 9);
  assert.throws(() => new ThreePackedDataTextures("Bad", [{ name: "uByte",
    texture: new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType) }]), /complete RGBA float/);
  assert.throws(() => new ThreePackedDataTextures("Bad", [{ name: "uShort",
    texture: new THREE.DataTexture(new Float32Array(4), 2, 1, THREE.RGBAFormat, THREE.FloatType) }]), /complete RGBA float/);

  // Rewrite: reads keep their store coordinates and gain the store's offset.
  const source = [
    "#define HEPR 1",
    "precision highp float;",
    "precision highp sampler2D;",
    "uniform highp sampler2D uSegmentsA;",
    "uniform sampler2D uMetaB;",
    "uniform sampler2D uOther;",
    "// uSegmentsA in a comment is fine",
    "void main() {",
    "  vec4 a = texelFetch(uSegmentsA, ivec2(1, 2), 0) + texelFetch( uMetaB , ivec2(0), 0);",
    "  gl_Position = a + texture(uOther, vec2(0.0));",
    "}"
  ].join("\n");
  const rewritten = pack.rewrite(source);
  assert(rewritten.startsWith("#define HEPR 1\nprecision highp float;\nprecision highp sampler2D;\n" +
    "uniform highp ivec2 uKindDataOffset1;\nuniform highp ivec2 uKindDataOffset2;\nuniform highp sampler2D uKindData0;"),
    "declarations follow the directives and default precision, with only the read stores' offsets");
  assert.doesNotMatch(rewritten, /DataOffset\d*\[|uKindDataOffset[034]\b/, "no offset array, and no unread store's offset");
  assert.match(rewritten, /uniform highp sampler2D uKindData0;/);
  assert.match(rewritten, /highp vec4 heprFetchKindData0\(highp ivec2 offset, highp ivec2 coord, int lod\) \{\n  return texelFetch\(uKindData0, coord \+ offset, lod\);/);
  assert.match(rewritten, /heprFetchKindData0\(uKindDataOffset1, ivec2\(1, 2\), 0\) \+ heprFetchKindData0\(uKindDataOffset2, ivec2\(0\), 0\)/);
  assert.doesNotMatch(rewritten, /sampler2D uSegmentsA|sampler2D uMetaB|texelFetch\(uSegmentsA/);
  assert.match(rewritten, /uniform sampler2D uOther;[\s\S]*texture\(uOther/, "other samplers stay as they are");
  assert.equal(pack.rewrite("void main() { gl_Position = vec4(0.0); }"), "void main() { gl_Position = vec4(0.0); }",
    "a shader without the stores is unchanged");
  assert.throws(() => pack.rewrite("uniform sampler2D uMetaA;\nvoid main() { gl_Position = texture(uMetaA, vec2(0.0)); }"),
    /read other than by texelFetch/);
  const conditional = pack.rewrite("#ifdef A\nuniform sampler2D uMetaA;\n#endif\nvoid main() { texelFetch(uMetaA, ivec2(0), 0); }");
  assert(conditional.startsWith("uniform highp ivec2 uKindDataOffset0;"), "the block never lands inside a conditional");
  const splitShader = split.rewrite("uniform sampler2D uA;\nuniform sampler2D uC;\nvoid main() { texelFetch(uA, ivec2(0), 0); texelFetch(uC, ivec2(0), 0); }");
  const groupOf = name => split.textures.indexOf(split.placement(name).texture);
  assert.match(splitShader, new RegExp(`heprFetchSplitData${groupOf("uA")}\\(uSplitDataOffset0,`));
  assert.match(splitShader, new RegExp(`heprFetchSplitData${groupOf("uC")}\\(uSplitDataOffset2,`));
  assert.doesNotMatch(splitShader, new RegExp(`uSplitData${groupOf("uB")};`), "only textures a shader reads are declared");

  // Sync: everything once per renderer, then only stores whose version moved.
  const renderer = fakeRenderer();
  pack.sync(renderer);
  assert.equal(renderer.copies.length, stores.length);
  assertPackedReads(pack, renderer, stores);
  renderer.copies.length = 0;
  pack.sync(renderer);
  assert.equal(renderer.copies.length, 0, "unchanged stores are not uploaded again");

  // Partial updates upload only their rows, in Three's element units.
  const segments = stores[1].texture;
  segments.image.data[(1 * 7 + 5) * 4 + 2] = -1;
  segments.image.data[(2 * 7 + 1) * 4] = -2;
  segments.addUpdateRange((1 * 7 + 5) * 4, 4 * 4);
  segments.needsUpdate = true;
  pack.sync(renderer);
  assert.deepEqual(renderer.copies.map(({ width, height }) => [width, height]), [[2, 1], [2, 1]],
    "a range spanning a row end splits into row copies");
  assert.equal(segments.updateRanges.length, 0, "consumed ranges are cleared");
  assertPackedReads(pack, renderer, stores);

  // Whole-store updates, including replaced arrays, upload the whole store.
  renderer.copies.length = 0;
  stores[0].texture.image.data = stores[0].texture.image.data.map(value => -value);
  stores[0].texture.needsUpdate = true;
  pack.sync(renderer);
  assert.deepEqual(renderer.copies.map(({ width, height }) => [width, height]), [[3, 3]]);
  assertPackedReads(pack, renderer, stores);

  // A restored context replaces renderer.properties: upload everything again.
  renderer.properties = {};
  renderer.copies.length = 0;
  renderer.gpu.clear();
  pack.sync(renderer);
  assert.equal(renderer.copies.length, stores.length);
  assertPackedReads(pack, renderer, stores);
  // So does another renderer, while each keeps its own record.
  const other = fakeRenderer();
  pack.sync(other);
  assert.equal(other.copies.length, stores.length);
  renderer.copies.length = 0;
  pack.sync(renderer);
  assert.equal(renderer.copies.length, 0);

  // An idle renderer can miss an entire edit. The latest range alone
  // cannot bring its older copy up to date.
  segments.image.data[0] = -3;
  segments.addUpdateRange(0, 4);
  segments.needsUpdate = true;
  pack.sync(renderer);
  segments.image.data[4] = -4;
  segments.addUpdateRange(4, 4);
  segments.needsUpdate = true;
  pack.sync(other);
  assertPackedReads(pack, other, stores);
  pack.sync(renderer);
  assertPackedReads(pack, renderer, stores);

  // Texture update ranges are optional on older Three.js releases.
  const legacy = store("uLegacy", 2, 1);
  legacy.texture.updateRanges = legacy.texture.clearUpdateRanges = undefined;
  const legacyPack = new ThreePackedDataTextures("Legacy", [legacy]);
  legacyPack.sync(renderer);
  legacy.texture.image.data[1] = -5;
  legacy.texture.needsUpdate = true;
  legacyPack.sync(renderer);
  assertPackedReads(legacyPack, renderer, [legacy]);
  legacyPack.dispose();

  // A store that changed size keeps its earlier data and warns once.
  const warnings = [], warn = console.warn;
  console.warn = message => warnings.push(String(message));
  try {
    stores[4].texture.image = { data: new Float32Array(16), width: 2, height: 2 };
    stores[4].texture.needsUpdate = true;
    renderer.copies.length = 0;
    pack.sync(renderer);
    assert.equal(renderer.copies.length, 0);
    assert.match(warnings.join("\n"), /\[HEPR\] Packed data store "uTail" changed size/);
    const small = new ThreePackedDataTextures("Small", [store("uWide", 6, 1), store("uTall", 1, 6)], 4);
    small.sync(fakeRenderer(4));
    assert.match(warnings.at(-1), /exceeds this WebGL context's 4 texel limit/);
  } finally {
    console.warn = warn;
  }

  // Materials upload their packs before drawing, on WebGL renderers only;
  // clones made for clips and Multiply keep doing so.
  const material = new THREE.RawShaderMaterial({ uniforms: { ...pack.uniforms }, vertexShader: "", fragmentShader: "" });
  bindThreePackedData(material, [pack]);
  assert.deepEqual(getThreePackedData(material), [pack]);
  const third = fakeRenderer();
  material.onBeforeRender({ isWebGPURenderer: true });
  material.onBeforeRender(third);
  assert.equal(third.copies.length, stores.length - 1, "the resized store stays skipped");
  const clone = material.clone();
  assert.deepEqual(getThreePackedData(clone), [], "Three's clone does not copy onBeforeRender");
  copyThreePackedData(material, clone);
  assert.deepEqual(getThreePackedData(clone), [pack]);
  assert.deepEqual(getThreePackedData(createThreeMultiplyMaterial(material, 0)), [pack]);

  // Layers: WebGL fills, strokes and text read packed stores; text layers share their glyph pack.
  const scene = buildStrokeScene([{ points: [[1, 1], [9, 9]], width: .25, color: "red" }, { points: [[1, 9], [9, 1]], width: .5, color: "blue" }]);
  scene.fillPathCount = 1; scene.fillSegmentCount = 4;
  scene.fillPathMetaA = Float32Array.of(0, 4, 2, 2); scene.fillPathMetaB = Float32Array.of(8, 8, .3, .7);
  scene.fillPathMetaC = Float32Array.of(0, 0, .2, 1);
  const corners = [[2, 2], [8, 2], [8, 8], [2, 8]];
  scene.fillSegmentsA = Float32Array.from(corners.flatMap(p => [...p, ...p]));
  scene.fillSegmentsB = Float32Array.from(corners.flatMap((_, j) => [...corners[(j + 1) % 4], 0, 0]));
  Object.assign(scene, {
    textInstanceCount: 2, textGlyphCount: 1, textGlyphSegmentCount: 4,
    textInstanceA: Float32Array.of(1, 0, 0, 1, 1, 0, 0, 1), textInstanceB: Float32Array.of(1, 1, 0, 0, 3, 1, 0, 0),
    textInstanceC: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1),
    textGlyphMetaA: Float32Array.of(0, 4, 0, 0), textGlyphMetaB: Float32Array.of(.7, 1, 0, 0),
    textGlyphSegmentsA: Float32Array.of(0, 0, 0, 0, .7, 0, .7, 0, .7, 1, .7, 1, 0, 1, 0, 1),
    textGlyphSegmentsB: Float32Array.of(.7, 0, 0, 0, .7, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0)
  });
  scene.bounds = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  const options = { vectorOverride: [0, 0, 0, 0], strokeCurveEnabled: true, textVectorOnly: true };
  const storeNames = /\bu(?:FillPathMetaTex[ABC]|FillSegmentTex[AB]|SegmentTex[AB]|SegmentStyleTex|SegmentBoundsTex|SegmentTail(?:Tex[AB]|StyleTex|BoundsTex)|TextInstanceTex[AB]|TextGlyphMetaTex[AB]|TextGlyphRasterMetaTex|TextGlyphSegmentTex[AB])\b/;
  const layers = [new ThreeMaterialFillLayer(scene, options), new ThreeMaterialStrokeLayer(scene, options),
    new ThreeMaterialTextLayer({ ...createEmptyVectorScene(), ...scene }, options),
    new ThreeMaterialTextLayer({ ...createEmptyVectorScene(), ...scene }, options)];
  const packCounts = [1, 1, 2, 2];
  layers.forEach((layer, index) => {
    const layerMaterial = layer.mesh.material, packs = getThreePackedData(layerMaterial);
    assert.equal(packs.length, packCounts[index]);
    for (const shader of [layerMaterial.vertexShader, layerMaterial.fragmentShader]) {
      assert.doesNotMatch(shader, storeNames, "no packed store is declared or read on its own");
    }
    for (const layerPack of packs) for (const [name, uniform] of Object.entries(layerPack.uniforms)) {
      assert.equal(layerMaterial.uniforms[name], uniform);
    }
    const target = fakeRenderer();
    layerMaterial.onBeforeRender(target);
    assert(target.copies.length > 0);
    assert.deepEqual(getThreePackedData(createThreeVectorClipMaterial(layerMaterial, 0)), packs, "clip clones keep the uploads");
  });
  assert.equal(layers[2].mesh.material.uniforms.uTextInstanceTexC.value.type, THREE.UnsignedByteType, "byte colors stay unpacked");
  const [, , text, sharedText] = layers;
  assert.notEqual(getThreePackedData(text.mesh.material)[0], getThreePackedData(sharedText.mesh.material)[0]);
  const glyphs = getThreePackedData(text.mesh.material)[1];
  assert.equal(getThreePackedData(sharedText.mesh.material)[1], glyphs, "text layers of one glyph store share its packed outlines");
  let disposed = 0;
  glyphs.textures[0].addEventListener("dispose", () => disposed++);
  text.dispose();
  assert.equal(disposed, 0, "the glyph pack outlives a layer that shares it");
  sharedText.dispose();
  assert.equal(disposed, 1, "the last text layer disposes the glyph pack");
  layers[0].dispose(); layers[1].dispose();

  // An unpacked material keeps the per-store samplers.
  const plain = new ThreeMaterialFillLayer(scene, { ...options, packDataTextures: false });
  assert.deepEqual(getThreePackedData(plain.mesh.material), []);
  assert.equal(plain.mesh.material.uniforms.uFillSegmentTexA.value.image.width, 2);
  assert(!isThreePackedDataStore(plain.mesh.material.uniforms.uFillSegmentTexA.value));

  // Load-memory diagnostics estimate the packed texture, not the stores it replaces.
  const packedFill = new ThreeMaterialFillLayer(scene, options), fillPack = getThreePackedData(packedFill.mesh.material)[0];
  const gpuBytes = layer => {
    const root = new THREE.Object3D();
    root.fillMaterialLayer = layer;
    return describeThreeLoadMemory(root, scene).estimatedGpuTextureBytes;
  };
  const textureBytes = texture => texture.image.width * texture.image.height * 16;
  const fillStores = ["uFillPathMetaTexA", "uFillPathMetaTexB", "uFillPathMetaTexC", "uFillSegmentTexA", "uFillSegmentTexB"];
  assert(fillStores.every(name => isThreePackedDataStore(fillPack.store(name))));
  assert.equal(gpuBytes(packedFill), gpuBytes(plain) - fillStores.reduce((sum, name) => sum + textureBytes(fillPack.store(name)), 0) +
    fillPack.textures.reduce((sum, texture) => sum + textureBytes(texture), 0));
  packedFill.dispose(); plain.dispose();

  console.log("Three packed data textures: layout, split groups, shader rewrite, partial and restored uploads, clones, layer packs and memory estimates passed");
} finally {
  hooks.deregister();
}
