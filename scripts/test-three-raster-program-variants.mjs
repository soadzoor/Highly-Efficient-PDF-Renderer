import assert from "node:assert/strict";
import { createServer } from "vite";

// The cold link of the whole raster program takes about three seconds on Direct3D (the monochrome readers and the clip
// walk). A material must ask only for what its image can use, and ask for the rest when its image changes.
const server = await createServer({ configFile: false, appType: "custom", logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
try {
  const { ThreeMaterialRasterLayer } = await server.ssrLoadModule("/src/threeMaterialRasterLayer.ts");
  const { RASTER_FRAGMENT_SHADER_SOURCE } = await server.ssrLoadModule("/src/nativeWebGlCoreShaders.ts");
  const { monochromeRasterFragmentGlsl } = await server.ssrLoadModule("/src/monochromeRasterWebGlShader.ts");

  // What a fragment stage runs under a set of defines: both readers sit under one-level conditionals.
  const compiled = (source, defines) => {
    const out = [], stack = [];
    for (const line of source.split("\n")) {
      const open = /^\s*#(ifdef|ifndef)\s+(\w+)/.exec(line);
      if (open) stack.push((open[1] === "ifdef") === (open[2] in defines));
      else if (/^\s*#else/.test(line)) stack.push(!stack.pop());
      else if (/^\s*#endif/.test(line)) stack.pop();
      else if (stack.every(Boolean)) out.push(line);
    }
    assert.equal(stack.length, 0);
    return out.join("\n");
  };
  const readsMonochrome = text => /heprCompactSample\(uRasterTex/.test(text);
  const readsClips = text => /outColor \*= heprVectorClipAA\(/.test(text);

  // Without defines (the native renderer) the program stays whole.
  const whole = compiled(monochromeRasterFragmentGlsl(RASTER_FRAGMENT_SHADER_SOURCE), {});
  assert(readsMonochrome(whole) && readsClips(whole));

  const color = new Uint8Array(4 * 4 * 4).map((_, i) => (i * 37) % 256).map((v, i) => i % 4 === 3 ? 255 : v);
  const bits = { width: 16, height: 16, data: new Uint8Array(0), matrix: new Float32Array([16, 0, 0, 16, 40, 0]),
    monochrome: { data: new Uint8Array(32).fill(0xa5), colors: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) } };
  const image = x => ({ width: 4, height: 4, data: color, matrix: new Float32Array([10, 0, 0, 10, x, 0]), paintOrder: 0, pageIndex: 0 });
  const scene = {
    pageRects: new Float32Array([0, 0, 100, 100]), pageBounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    rasterLayers: [image(0), image(20)],
    clipPaths: [{ parent: -1, fillRule: 0, edges: new Float32Array([0, 0, 5, 0, 5, 0, 5, 5, 5, 5, 0, 0]) }],
    drawRuns: [{ kind: "raster", first: 0, count: 1 }, { kind: "raster", first: 1, count: 1, clipIndex: 0 }],
    rasterLayerWidth: 0, rasterLayerHeight: 0, rasterLayerData: new Uint8Array(0), rasterLayerMatrix: new Float32Array([1, 0, 0, 1, 0, 0])
  };
  const layer = new ThreeMaterialRasterLayer(scene, { materialBackend: "webgl", pageBackground: [1, 1, 1, 1] });
  const program = mesh => compiled(mesh.material.fragmentShader, mesh.material.defines ?? {});
  const background = layer.entries.find(entry => entry.mesh.geometry.hasAttribute("aPageRect"));
  assert(background, "the page background is an entry of the layer");
  assert.equal(readsMonochrome(program(background.mesh)), false, "a page background reads no monochrome image");
  assert.equal(readsClips(program(background.mesh)), false, "a page background is under no clip");

  const [plain, clipped] = layer.rasterEntries;
  assert.equal(readsMonochrome(program(plain.mesh)), false);
  assert.equal(readsClips(program(plain.mesh)), false);
  assert.equal(readsMonochrome(program(clipped.mesh)), false);
  assert.equal(readsClips(program(clipped.mesh)), true, "a clipped image keeps its clip");

  // An image replaced by a monochrome one needs the readers back, in a new program.
  const version = plain.mesh.material.version;
  assert.equal(typeof layer.specializeRasterPrograms, "function");
  plain.mesh.material.uniforms.uRasterMonochrome.value = 3;
  layer.specializeRasterPrograms(plain);
  assert.equal(readsMonochrome(program(plain.mesh)), true);
  assert(plain.mesh.material.version > version, "the program is built again");
  const settled = plain.mesh.material.version;
  layer.specializeRasterPrograms(plain);
  assert.equal(plain.mesh.material.version, settled, "an unchanged image keeps its program");

  const mono = new ThreeMaterialRasterLayer({ ...scene, rasterLayers: [{ ...image(0), ...bits }], drawRuns: undefined },
    { materialBackend: "webgl", pageBackground: [1, 1, 1, 1] });
  if (mono.rasterEntries[0].mesh.material.uniforms.uRasterMonochrome.value > 0.5) {
    assert.equal(readsMonochrome(program(mono.rasterEntries[0].mesh)), true);
  } else throw new Error("the monochrome fixture is not read as monochrome");
  layer.dispose(); mono.dispose();
} finally { await server.close(); }
console.log("three raster program variants ok");
