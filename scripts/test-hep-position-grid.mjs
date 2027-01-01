import assert from "node:assert/strict";
import { registerHooks } from "node:module";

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
  const { loadSceneFromHep, prepareSceneForHepRendering } = await import("../src/hep.ts");
  const { buildStrokeScene } = await import("../src/strokeSceneBuilder.ts");

  /** Each segment is [x0, y0, x1, y1], or [x0, y0, cx, cy, x1, y1] for a quadratic. */
  function segmentScene(segments) {
    const xs = segments.flatMap(points => points.filter((_, index) => index % 2 === 0));
    const ys = segments.flatMap(points => points.filter((_, index) => index % 2 === 1));
    const scene = {
      ...composeVectorScenesInGrid([], 1),
      pageBounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
      segmentCount: segments.length,
      endpoints: new Float32Array(segments.length * 4),
      primitiveMeta: new Float32Array(segments.length * 4),
      primitiveBounds: new Float32Array(segments.length * 4),
      styles: new Float32Array(segments.length * 4),
      fillSegmentCount: segments.length,
      fillSegmentsA: new Float32Array(segments.length * 4),
      fillSegmentsB: new Float32Array(segments.length * 4)
    };
    segments.forEach((points, index) => {
      const curve = points.length === 6;
      const end = points.slice(-2);
      scene.endpoints.set([...points.slice(0, 2), ...(curve ? points.slice(2, 4) : end)], index * 4);
      scene.primitiveMeta.set([...end, curve ? 1 : 0, 1], index * 4);
    });
    // The same segments as fills, which must land on the same positions.
    scene.fillSegmentsA.set(scene.endpoints);
    scene.fillSegmentsB.set(scene.primitiveMeta.map((value, index) => index % 4 === 3 ? 0 : value));
    return scene;
  }

  function prepare(scene) {
    const prepared = prepareSceneForHepRendering(scene);
    let error = 0;
    for (let index = 0; index < scene.segmentCount * 4; index += 1) {
      error = Math.max(error, Math.abs(prepared.endpoints[index] - scene.endpoints[index]));
      if (index % 4 < 2) error = Math.max(error, Math.abs(prepared.primitiveMeta[index] - scene.primitiveMeta[index]));
    }
    assert.deepEqual(prepared.fillSegmentsA, prepared.endpoints);
    assert.deepEqual(prepared.fillSegmentsB.filter((_, index) => index % 4 < 3),
      prepared.primitiveMeta.filter((_, index) => index % 4 < 3));
    return { prepared, error };
  }

  // Lines and curves whose starts, ends and controls span different ranges.
  const sheet = (width, height, x = 0, y = 0) => Array.from({ length: 40 }, (_, i) => {
    const u = x + width * (i + 0.37) / 41, v = y + height * (i + 0.61) / 41;
    return [
      [u, y + height * 0.013, u, y + height * 0.97],
      [x + width * 0.021, v, x + width * 0.99, v],
      [u, v, u + width * 0.02, v, u + width * 0.02, v + height * 0.02]
    ];
  }).flat();

  for (const [name, segments] of [
    ["A4 page", sheet(595, 842)],
    ["large sheet", sheet(5952, 4209)],
    ["page grid below the origin", sheet(13_000, 18_000, 0, -18_000)]
  ]) {
    const { prepared, error } = prepare(segmentScene(segments));
    assert.ok(error <= 1 / 1024, `${name}: ${error} exceeds half a 1/512 step`);
    segments.forEach((points, index) => {
      if (points.length !== 4) return;
      const [x, y] = prepared.endpoints.subarray(index * 4);
      const [endX, endY] = prepared.primitiveMeta.subarray(index * 4);
      assert.ok(x === endX || y === endY, `${name}: straight line ${index} is tilted`);
    });
    for (const value of prepared.endpoints) {
      assert.ok(Number.isInteger(value * 512), `${name}: ${value} is off the shared position grid`);
    }
  }

  // A stroke along a clip edge must stay on it after both are rounded.
  const edge = [1234.567, 89.123, 1234.567, 3210.987];
  const clipped = prepareSceneForHepRendering({
    ...segmentScene([edge, [0, 0, 5952, 4209]]),
    clipPaths: [{ parent: -1, fillRule: 0, edges: new Float32Array(edge) }],
    drawRuns: [{ kind: "stroke", first: 0, count: 2, clipIndex: 0 }]
  });
  assert.deepEqual([...clipped.endpoints.subarray(0, 4)], [...clipped.clipPaths[0].edges]);

  // A small fill on a normal page must stay on the same grid as everything else.
  const box = segmentScene(sheet(90, 40, 100.3, 100.7));
  const offGrid = values => values.some(value => !Number.isInteger(value * 512));
  assert.ok(offGrid(prepareSceneForHepRendering(box).fillSegmentsA), "a small scene has a finer grid");
  const smallFill = { ...segmentScene(sheet(595, 842)), fillSegmentsA: box.fillSegmentsA, fillSegmentsB: box.fillSegmentsB };
  assert.ok(!offGrid(prepareSceneForHepRendering(smallFill).fillSegmentsA), "strokes set the grid");
  const page = { minX: 0, minY: 0, maxX: 595, maxY: 842 };
  assert.ok(!offGrid(prepareSceneForHepRendering({ ...box, pageBounds: page }).fillSegmentsA), "the page sets the grid");

  // Rounding makes this scene wide enough for a coarser grid. Exporting it, twice,
  // must write the positions that were prepared instead of rounding them again.
  const prepared = prepareSceneForHepRendering(segmentScene([[0.0004, 0.0004, 127.99835, 5], [3.0009765625, 1, 50, 2]]));
  let exported = prepared;
  for (let round = 0; round < 2; round += 1) {
    exported = await loadSceneFromHep(await (await buildHep(exported)).arrayBuffer());
    assert.deepEqual(exported.endpoints, prepared.endpoints);
    assert.deepEqual(exported.fillSegmentsA, prepared.fillSegmentsA);
  }

  // Host scenes can use any unit and origin, so small ones need a finer grid,
  // and ones far from zero or very large must not reach an integer limit.
  for (const [width, height, x, y] of [[60, 40, 0, 0], [0.5, 0.2, -3, 7], [1e-6, 1e-6, 0, 0]]) {
    const { error } = prepare(segmentScene(sheet(width, height, x, y)));
    const float32Error = Math.max(Math.abs(x), Math.abs(y), width) * 2 ** -23;
    assert.ok(error <= width / 65535 / 2 + float32Error, `${width} wide scene: ${error}`);
  }
  assert.ok(prepare(segmentScene(sheet(4096, 4096, 6_700_000, 6_700_000))).error <= 1);
  for (const size of [5e6, 1e12, 1e30]) {
    assert.ok(prepare(segmentScene(sheet(size, size, -size / 2))).error <= size * 2 ** -22, `${size} wide scene`);
  }

  // buildStrokeScene gives a flat hairline scene a page one unit high.
  for (const points of [[[0, 0], [1e-6, 0]], [[0, 0], [0, 1e-6]]]) {
    const flat = prepareSceneForHepRendering(buildStrokeScene([{ points, width: 0 }]));
    const loaded = await loadSceneFromHep(await (await buildHep(flat)).arrayBuffer());
    for (const { endpoints } of [flat, loaded]) {
      assert.ok(Math.abs(Math.hypot(endpoints[2], endpoints[3]) - 1e-6) < 1e-10, "a tiny hairline keeps its length");
    }
  }

  assert.equal(prepare(segmentScene([[7, 9, 7, 9]])).error, 0, "a scene without extent");
} finally {
  hooks.deregister();
}

console.log("HEP position grid tests passed");
