import assert from "node:assert/strict";
import { registerHooks } from "node:module";

import { HepArchive } from "./lib/hepContainer.mjs";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) &&
        !/\.[a-z0-9]+(?:[?#]|$)/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  }
});

try {
  const { composeVectorScenesInGrid } = await import("../src/pdfVectorExtractor.ts");
  const { buildHep } = await import("../src/hepBuilder.ts");
  const { packVectorClips } = await import("../src/vectorClips.ts");
  const { loadSceneFromHep, prepareSceneForHepRendering } = await import("../src/hep.ts");
  const { buildVectorStrokeLodScenes, getStoredVectorStrokeLod,
    VectorStrokeLodRuntime } = await import("../src/vectorStrokeLodCore.ts");

  // A floorplan-sized extent with closely spaced hatch lines. Tiny coordinate
  // shifts change LOD merge buckets even when the movement is subpixel.
  const segmentCount = 802;
  const scene = {
    ...composeVectorScenesInGrid([], 1),
    pageCount: 1,
    segmentCount,
    sourceSegmentCount: segmentCount,
    mergedSegmentCount: segmentCount,
    endpoints: new Float32Array(segmentCount * 4),
    primitiveMeta: new Float32Array(segmentCount * 4),
    primitiveBounds: new Float32Array(segmentCount * 4),
    styles: new Float32Array(segmentCount * 4),
    bounds: { minX: 0, minY: 0, maxX: 3024, maxY: 2160 },
    pageBounds: { minX: 0, minY: 0, maxX: 3024, maxY: 2160 },
    pageRects: new Float32Array([0, 0, 3024, 2160]),
    maxHalfWidth: 0.125
  };
  for (let index = 0; index < segmentCount; index += 1) {
    const offset = index * 4;
    const x = index < 800 ? 300.123 + Math.floor(index / 2) * 1.13 : 0;
    const y = index < 800 ? 100.249 + (index % 2) * 0.002 : 2160;
    const endX = index < 800 ? x + 1.125 : 3024;
    scene.endpoints.set([x, y, endX, y], offset);
    scene.primitiveMeta.set([endX, y, 0, 0.731], offset);
    scene.primitiveBounds.set([x, y, endX, y], offset);
    scene.styles.set([0.125, 0.2, 0.3, 0.4], offset);
  }

  // Preserve quadratic controls, clip bounds, hairline/round-cap flags, and
  // fractional opacity too. The last primitive is intentionally clipped.
  scene.endpoints.set([10.123, 20.456, 25.789, 60.123], 800 * 4);
  scene.primitiveMeta.set([30.456, 40.789, 1, 6.731], 800 * 4);
  scene.primitiveBounds.set([10.123, 20.456, 30.456, 60.123], 800 * 4);
  scene.primitiveMeta[801 * 4 + 3] = 8.731;
  scene.primitiveBounds.set([11.123, 2159, 29.456, 2160], 801 * 4);

  // Include fill and text rounding, plus two glyphs which become identical
  // after quantization and therefore deduplicate on HEP load.
  scene.fillSegmentCount = 2;
  scene.fillSegmentsA = new Float32Array([10.123, 20.456, 30.789, 40.123, 0, 0, 3024, 2160]);
  scene.fillSegmentsB = new Float32Array([30.789, 40.123, 0, 1, 3024, 2160, 0, 1]);
  scene.textInstanceCount = 2;
  scene.pageTextRanges = new Uint32Array([0, 2]);
  scene.textInstanceA = new Float32Array([1, 0, 0, 1, 1, 0, 0, 1]);
  scene.textInstanceB = new Float32Array([11.123, 22.456, 0, 0, 33.789, 44.123, 1, 0]);
  scene.textInstanceC = new Float32Array([0.123, 0.456, 0.789, 0.731, 0.123, 0.456, 0.789, 0.731]);
  scene.textGlyphCount = 2;
  scene.textGlyphSegmentCount = 4;
  scene.textGlyphMetaA = new Float32Array([0, 2, 0, 0, 2, 2, 0, 0]);
  scene.textGlyphMetaB = new Float32Array([10, 10, 0, 0, 10, 10, 0, 0]);
  scene.textGlyphSegmentsA = new Float32Array([0, 0, 5.123, 5, 10, 10, 0, 0, 0, 0, 5.123001, 5, 10, 10, 0, 0]);
  scene.textGlyphSegmentsB = new Float32Array([5.123, 5, 0, 0, 0, 0, 0, 0, 5.123001, 5, 0, 0, 0, 0, 0, 0]);
  scene.textIndex = { version: 2, pages: [{
    text: "abc", charInstance: new Int32Array([0, 1, -2]),
    fallbackQuads: new Float32Array([55.123, 66.456, 77.789, 88.123])
  }] };

  const snapshot = structuredClone(scene);
  const prepared = prepareSceneForHepRendering(scene);
  assert.deepEqual(scene, snapshot, "preparation must leave cached parser page buffers untouched");
  assert.equal(prepareSceneForHepRendering(prepared), prepared, "preparation must be idempotent");
  assert.notDeepEqual(prepared.endpoints, scene.endpoints, "PDF strokes must adopt HEP precision");
  assert.equal(prepared.textGlyphCount, 1, "PDF preparation must match post-quantization glyph deduplication");

  const strokeFields = ["endpoints", "primitiveMeta", "primitiveBounds", "styles"];
  const visualFields = [...strokeFields, "fillSegmentsA", "fillSegmentsB", "textInstanceA",
    "textInstanceB", "textInstanceC", "textGlyphMetaA", "textGlyphMetaB",
    "textGlyphSegmentsA", "textGlyphSegmentsB", "pageRects", "pageTextRanges"];
  function assertBuffersEqual(actual, expected, fields, context) {
    for (const field of fields) {
      const a = actual[field];
      const b = expected[field];
      assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(
        Buffer.from(b.buffer, b.byteOffset, b.byteLength)
      ), `${context}: ${field} must match bit-exactly`);
    }
  }
  function assertLodEqual(actual, expected) {
    const expectedLevels = buildVectorStrokeLodScenes(expected);
    const actualLevels = buildVectorStrokeLodScenes(actual);
    assert.ok(expectedLevels.length > 1, "fixture must exercise stroke simplification");
    assert.deepEqual(actualLevels.map(l => [l.tolerance, l.scene.segmentCount]),
      expectedLevels.map(l => [l.tolerance, l.scene.segmentCount]));
    for (let index = 0; index < expectedLevels.length; index += 1) {
      assertBuffersEqual(actualLevels[index].scene, expectedLevels[index].scene,
        strokeFields, `LOD ${expectedLevels[index].tolerance}`);
    }
    const a = new VectorStrokeLodRuntime(actual);
    const b = new VectorStrokeLodRuntime(expected);
    for (const zoom of [0.38, 2, 0.38]) {
      const view = { cameraCenterX: 1512, cameraCenterY: 1080, zoom };
      a.update(view, { width: 1400, height: 1000 });
      b.update(view, { width: 1400, height: 1000 });
      assert.deepEqual(a.getStats(), b.getStats(), `tile selection must match at zoom ${zoom}`);
    }
  }

  // Exact runtime parity requires lossless derived geometry. Default compact
  // caches add their coordinate-rounding allowance to selection tolerances.
  const options = { sourceLabel: "fixture.pdf", compression: "store", vectorLodPrecision: "lossless" };
  const blob = await buildHep(scene, options);
  const rawZip = await HepArchive.loadAsync(await blob.arrayBuffer());
  const rawManifest = JSON.parse(await rawZip.file("manifest.json").async("string"));
  assert.equal(rawManifest.formatVersion, 17);
  assert.equal(rawManifest.lod.vector.precision, "lossless");
  assert.equal(rawManifest.strokeGeometry.encoding, "grid-v1");
  assert.equal(rawManifest.fillSegments.segmentCount, 2);
  assert.ok(!rawManifest.textures.some(texture => texture.name.startsWith("fill-primitives")), "store fills once");
  assert.equal(rawManifest.strokeGeometry.boundsFile, undefined, "do not add full float32 bounds");
  const loaded = await loadSceneFromHep(await blob.arrayBuffer());
  assertBuffersEqual(prepared, loaded, visualFields, "PDF vs original HEP");
  assert.deepEqual(prepared.textIndex, loaded.textIndex);
  assertLodEqual(prepared, loaded);

  for (const compression of ["store", "deflate"]) {
    let exportedScene = prepared;
    for (let round = 0; round < 2; round += 1) {
      const exported = await buildHep(exportedScene, { ...options, compression });
      if (compression === "store") assert.ok(exported.size <= blob.size, "HEPs must not grow");
      const zip = await HepArchive.loadAsync(await exported.arrayBuffer());
      const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
      assert.deepEqual(manifest.strokeGeometry, rawManifest.strokeGeometry);
      for (const path of [manifest.strokeGeometry.endpointsFile, manifest.strokeGeometry.metaFile,
        manifest.strokeGeometry.clipBoundsFile]) {
        assert.deepEqual(await zip.file(path).async("uint8array"),
          await rawZip.file(path).async("uint8array"), "reuse the original compact stroke encoding");
      }
      exportedScene = await loadSceneFromHep(await exported.arrayBuffer());
      assertBuffersEqual(exportedScene, prepared, visualFields, `round ${round}, ${compression}`);
      assert.deepEqual(exportedScene.textIndex, prepared.textIndex);
      assertLodEqual(exportedScene, prepared);
    }
  }

  // Default compact caches preserve canonical geometry and retain the same
  // rounding allowance, derived geometry and tile selection on re-export.
  const compactBlob = await buildHep(prepared, { sourceLabel: "fixture.pdf", compression: "store" });
  const compactZip = await HepArchive.loadAsync(await compactBlob.arrayBuffer());
  const compactManifest = JSON.parse(await compactZip.file("manifest.json").async("string"));
  assert.equal(compactManifest.lod.vector.precision, "compact");
  const compactScene = await loadSceneFromHep(await compactBlob.arrayBuffer());
  assertBuffersEqual(compactScene, prepared, visualFields, "default compact HEP");
  assert.deepEqual(compactScene.textIndex, prepared.textIndex);
  const compactLod = getStoredVectorStrokeLod(compactScene);
  assert.ok(compactLod?.positionQuanta instanceof Float32Array, "compact cache must be adopted");
  assert.ok(compactLod.levels[1].tolerance > getStoredVectorStrokeLod(loaded).levels[1].tolerance,
    "compact selection tolerance must include the coordinate-rounding allowance");
  for (const compression of ["store", "deflate"]) {
    let exportedScene = compactScene;
    for (let round = 0; round < 2; round += 1) {
      const exported = await buildHep(exportedScene, { compression });
      exportedScene = await loadSceneFromHep(await exported.arrayBuffer());
      assertBuffersEqual(exportedScene, prepared, visualFields, `compact round ${round}, ${compression}`);
      assert.deepEqual(exportedScene.textIndex, prepared.textIndex);
      assert.deepEqual(getStoredVectorStrokeLod(exportedScene), compactLod,
        "compact re-export must not accumulate coordinate, tolerance or bounds rounding");
      assertLodEqual(exportedScene, compactScene);
    }
  }

  // Quantize the composed document, not its cached pages: changing the grid
  // changes coordinate ranges. Repeated rearrangements must start from raw pages.
  for (const columns of [1, 2, 1]) {
    const composed = composeVectorScenesInGrid([scene, scene], columns);
    const expected = await loadSceneFromHep(await (await buildHep(composed, options)).arrayBuffer());
    const actual = prepareSceneForHepRendering(composed);
    assertBuffersEqual(actual, expected, visualFields, `page columns ${columns}`);
  }
  assert.deepEqual(scene, snapshot, "rearranging pages must not accumulate rounding");

  async function mutateArchive(mutate) {
    const zip = await HepArchive.loadAsync(await blob.arrayBuffer());
    const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
    await mutate(zip, manifest);
    zip.file("manifest.json", JSON.stringify(manifest));
    return zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
  }

  for (const [mutate, expectedError] of [
    [(_zip, manifest) => { delete manifest.strokeGeometry.clippedSegmentCount; }, /invalid strokeGeometry/],
    [(zip, manifest) => { zip.remove(manifest.strokeGeometry.endpointsFile); }, /missing v5 stroke geometry/],
    [(zip, manifest) => { zip.file(manifest.strokeGeometry.metaFile, new Uint8Array(4)); }, /truncated/],
    [(_zip, manifest) => { manifest.strokeGeometry.grid.scale = 0; }, /invalid strokeGeometry/],
    [(_zip, manifest) => { manifest.formatVersion = 16; }, /stroke geometry encoding requires HEP v17/],
    [(_zip, manifest) => { manifest.formatVersion = 16; delete manifest.strokeGeometry; }, /Fill segments require HEP scene format v17/],
    [(_zip, manifest) => { manifest.fillSegments.grid.scale = 1e-40; }, /invalid fillSegments/],
    [(_zip, manifest) => { delete manifest.fillSegments.grid; }, /invalid fillSegments/],
    [(_zip, manifest) => { manifest.scene.fillSegmentCount = 1; }, /fill segment count does not match/],
    [(zip, manifest) => { zip.file(manifest.fillSegments.file, new Uint8Array([2, 0])); }, /Invalid HEP fill segments section/],
    [(zip, manifest) => { zip.remove(manifest.strokeGeometry.clipBoundsFile); }, /missing clipped stroke bounds/]
  ]) {
    await assert.rejects(loadSceneFromHep(await mutateArchive(mutate)), expectedError);
  }

  // Hand-authored v9 payload: one clipped quadratic stroke and one fill line,
  // with integer coordinates on a [0, 65535] grid in zigzag-varint columns.
  const legacyBytes = await mutateArchive((zip, manifest) => {
    manifest.formatVersion = 9;
    delete manifest.fillSegments;
    manifest.scene.fillSegmentCount = 1;
    for (const [name, bytes] of [["a", [14, 18, 22, 26]], ["b", [22, 26, 0, 0]]]) {
      manifest.textures.push({
        name: `fill-primitives-${name}`, file: `textures/fill-primitives-${name}.q16dc`,
        width: 1, height: 1, logicalItemCount: 1, logicalFloatCount: 4,
        componentType: "uint16-range-delta-columns", layout: "interleaved",
        quantizationMin: [0, 0, 0, 0], quantizationMax: [65535, 65535, 65535, 65535],
        columnByteLengths: [1, 1, 1, 1]
      });
      zip.file(`textures/fill-primitives-${name}.q16dc`, new Uint8Array(bytes));
    }
    manifest.strokeGeometry = {
      endpointsFile: "geometry/legacy.csq16",
      metaFile: "geometry/legacy.bin",
      clipBoundsFile: "geometry/legacy-clip.f32",
      clippedSegmentCount: 1,
      segmentCount: 1,
      curveCount: 1,
      quantizationMin: [0, 0, 0, 0],
      quantizationMax: [65535, 65535, 65535, 65535],
      ctrlQuantizationMin: [0, 0],
      ctrlQuantizationMax: [65535, 65535],
      endpointColumnByteLengths: [1, 1, 1, 1]
    };
    manifest.scene.segmentCount = 1;
    zip.file("geometry/legacy.csq16", new Uint8Array([20, 40, 40, 40]));
    zip.file("geometry/legacy.bin", new Uint8Array([1, 255, 79, 10, 60]));
    zip.file("geometry/legacy-clip.f32", new Float32Array([11, 22, 29, 50]).buffer);
  });
  const legacy = await loadSceneFromHep(legacyBytes);
  assert.deepEqual([...legacy.endpoints], [10, 20, 25, 60]);
  assert.deepEqual([...legacy.primitiveMeta], [30, 40, 1, 9]);
  assert.deepEqual([...legacy.primitiveBounds], [11, 22, 29, 50]);
  assert.deepEqual([...legacy.fillSegmentsA], [7, 9, 11, 13]);
  assert.deepEqual([...legacy.fillSegmentsB], [11, 13, 0, 0]);
  const legacyReexportBytes = await (await buildHep(legacy, options)).arrayBuffer();
  const legacyReexportManifest = JSON.parse(await (await HepArchive.loadAsync(legacyReexportBytes))
    .file("manifest.json").async("string"));
  assert.equal(legacyReexportManifest.strokeGeometry.endpointsFile, "geometry/legacy.csq16",
    "re-export older strokes unchanged so their stored LODs still match");
  assert.equal(legacyReexportManifest.formatVersion, 17, "fills use the position grid");
  const legacyReexport = await loadSceneFromHep(legacyReexportBytes);
  assertBuffersEqual(legacyReexport, legacy, [...strokeFields, "fillSegmentsA", "fillSegmentsB"],
    "legacy paths after re-export");
  const invalidLegacy = await HepArchive.loadAsync(legacyBytes);
  const invalidLegacyManifest = JSON.parse(await invalidLegacy.file("manifest.json").async("string"));
  delete invalidLegacyManifest.strokeGeometry.clippedSegmentCount;
  invalidLegacy.file("manifest.json", JSON.stringify(invalidLegacyManifest));
  await assert.rejects(loadSceneFromHep(await invalidLegacy.generateAsync({
    type: "arraybuffer", compression: "STORE"
  })), /invalid strokeGeometry/);

  // Scene schema v8 stores clip coordinates on the fixed 1/512 grid too.
  // Exercise both fill rules, a parent chain and actual clipped draw references.
  const clippedScene = { ...scene, clipPaths: [
    { parent: -1, fillRule: 0, edges: Float32Array.from([
      -0.123, 0.456, 3024.789, 0.456, 3024.789, 0.456, 3024.789, 2160.123,
      3024.789, 2160.123, -0.123, 2160.123, -0.123, 2160.123, -0.123, 0.456
    ]) },
    { parent: 0, fillRule: 1, edges: Float32Array.from([
      1 / 3, -0.7, 2999.123, 100.456, 2999.123, 100.456, 44.789, 2100.123,
      44.789, 2100.123, 1 / 3, -0.7
    ]) }
  ], drawRuns: [
    { kind: "stroke", first: 0, count: segmentCount, clipIndex: 0 },
    { kind: "text", first: 0, count: 2, clipIndex: 1 }
  ] };
  const clipSnapshot = structuredClone(clippedScene);
  const preparedClips = prepareSceneForHepRendering(clippedScene);
  assert.notDeepEqual(preparedClips.clipPaths, clippedScene.clipPaths,
    "PDF preparation must adopt HEP's clip coordinate precision");
  assert.equal(prepareSceneForHepRendering(preparedClips), preparedClips);
  for (const columns of [1, 2]) {
    const composed = composeVectorScenesInGrid([clippedScene, clippedScene], columns);
    const actual = prepareSceneForHepRendering(composed);
    for (const compression of ["store", "deflate"]) {
      const expected = await loadSceneFromHep(await (await buildHep(composed, { ...options, compression })).arrayBuffer());
      assert.deepEqual(actual.clipPaths, expected.clipPaths, `clip geometry, parents and fill rules: ${columns}, ${compression}`);
      assert.deepEqual(actual.drawRuns, expected.drawRuns, "clip references and paint order are unchanged");
      assert.deepEqual(packVectorClips(actual.clipPaths), packVectorClips(expected.clipPaths),
        "PDF and HEP upload identical polygon edges and rectangle fast paths");
      const reloaded = await loadSceneFromHep(await (await buildHep(actual, { ...options, compression })).arrayBuffer());
      assert.deepEqual(reloaded.clipPaths, actual.clipPaths, "re-export must not accumulate clip rounding");
    }
  }
  assert.deepEqual(clippedScene, clipSnapshot, "preparation and page layout leave cached clip buffers untouched");

  const emptyBlob = await buildHep(composeVectorScenesInGrid([], 1), { compression: "store" });
  assert.equal((await loadSceneFromHep(await emptyBlob.arrayBuffer())).segmentCount, 0);
  console.log("PDF/HEP scene parity regression tests passed.");
} finally {
  hooks.deregister();
}
