import type * as THREE from "three";
import { compileThreeMaterialRoots, type ThreeShaderCompileHost } from "./threeShaderPreparation";

/** Initialize Three's pipeline manager before observing the optional mixed paints. */
export async function compileThreeMixedVectorRoots(host: ThreeShaderCompileHost, camera: THREE.Camera,
  roots: readonly THREE.Object3D[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const inspectable = host as { _pipelines?: object; init?: () => Promise<unknown> };
  if (!inspectable._pipelines && inspectable.init) await inspectable.init();
  signal?.throwIfAborted();
  if (!host.compileAsync) throw new Error("The host cannot verify optional mixed vector pipelines.");
  await compileThreeMaterialRoots(host, camera, roots, { signal, verifyMixedPipelines: true });
}
