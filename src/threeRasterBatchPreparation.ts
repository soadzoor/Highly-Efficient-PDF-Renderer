import * as THREE from "three";
import { compileThreeMaterialRoots, type ThreeShaderCompileHost } from "./threeShaderPreparation";
import { isCurrentWebGlContext, linkThreeRawProgram, webGlContextLifetime } from "./threeRawProgram";
import { createThreeRasterTextureBatchGeometry } from "./threeRasterTextureBatches";

interface Host extends ThreeShaderCompileHost {
  getContext?: () => unknown;
  backend?: { device?: unknown };
}
type Result = "ready" | "failed" | Promise<void>;
const checks = new WeakMap<object, Map<string, Result>>();

/** Canvas restoration can keep the same context object. A new device also needs a fresh check. */
export function rasterBatchContext(host: Host, webGpu: boolean): object {
  if (webGpu) {
    const device = host.backend?.device;
    return device && typeof device === "object" ? device : host;
  }
  const gl = host.getContext?.() as WebGL2RenderingContext | undefined;
  return gl && !gl.isContextLost?.() ? webGlContextLifetime(gl) : host;
}

/** Share one check across all page views. Never borrow live image textures for asynchronous work. */
export function checkRasterBatch(host: Host, context: object, slots: number, pages: boolean,
  webGpu: boolean, color: string, createMaterial: () => THREE.Material | undefined): Result {
  const gl = webGpu ? null : host.getContext?.() as WebGL2RenderingContext | undefined;
  if (gl?.isContextLost?.()) return "failed";
  let variants = checks.get(context);
  if (!variants) checks.set(context, variants = new Map());
  const key = `${webGpu}:${pages}:${color}:${slots}`;
  const known = variants.get(key);
  if (known) return known;
  const current = () => gl ? isCurrentWebGlContext(gl, context) : rasterBatchContext(host, webGpu) === context;
  // Start outside the host's render hook. Three can resolve compileAsync on a
  // failed pipeline, so verify WebGPU's result and probe WebGL linkage directly.
  const pending = Promise.resolve().then(async () => {
    if (!current()) return;
    const material = createMaterial();
    if (!material) return; // The originating page was disposed. A live page can retry.
    try {
      if (!webGpu) {
        if (!gl?.createShader) throw new Error("Cannot verify WebGL raster batches on this host.");
        const shader = material as THREE.RawShaderMaterial;
        const prefix = "#version 300 es\n";
        await linkThreeRawProgram(gl, context, prefix + shader.vertexShader, prefix + shader.fragmentShader);
      } else {
        if (!host.compileAsync) throw new Error("Cannot verify WebGPU raster batches on this host.");
        const geometry = createThreeRasterTextureBatchGeometry([{
          rasterIndex: 0, matrix: [1, 0, 0, 1, 0, 0], opacity: 1, clipIndex: -1, slot: 0, pageIndex: 0
        }], pages, true);
        try {
          await compileThreeMaterialRoots(host, new THREE.OrthographicCamera(),
            [new THREE.Mesh(geometry, material)], { verifyPipelines: true });
        } finally { geometry.dispose(); }
      }
    } finally { material.dispose(); }
    return true;
  }).then(verified => {
    if (verified && current()) variants.set(key, "ready");
    else variants.delete(key);
  }, error => {
    if (!current()) { variants.delete(key); return; }
    variants.set(key, "failed");
    console.warn(`[HEPR] Raster batch with ${slots} texture slots unavailable. Using smaller batches or individual images.`, error);
  });
  variants.set(key, pending);
  return pending;
}
