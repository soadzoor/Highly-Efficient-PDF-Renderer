import * as THREE from "three";
import { observeThreeWebGpuWarmup } from "./threeWebGpuPipelines";

export interface ThreeShaderCompileHost {
  compileAsync?: (scene: THREE.Object3D, camera: THREE.Camera, targetScene?: THREE.Scene | null) => Promise<unknown>;
}

export interface ThreeShaderCompileOptions {
  signal?: AbortSignal;
  targetScene?: THREE.Scene;
  verifyMixedPipelines?: boolean;
}

type ProgramMaterials = Map<string, THREE.Material>;
interface WebGLProgramRetention {
  materials: ProgramMaterials;
  probes: WeakMap<object, Set<string>>;
}
const retainedPrograms = new WeakMap<ThreeShaderCompileHost, WebGLProgramRetention>();

/**
 * Reuse successful mixed-vector checks and programs warmed by compileForThreeRenderer
 * across documents. Opt in once per renderer. Pass false before renderer.dispose().
 */
export function setThreeWebGLProgramRetention(renderer: THREE.WebGLRenderer, enabled: boolean): void {
  if (!("isWebGLRenderer" in renderer) || renderer.isWebGLRenderer !== true) return;
  const retained = retainedPrograms.get(renderer);
  if (enabled) {
    if (!retained) retainedPrograms.set(renderer, { materials: new Map(), probes: new WeakMap() });
  } else if (retained) {
    retainedPrograms.delete(renderer);
    for (const material of retained.materials.values()) material.dispose();
  }
}

export function retainedMixedVectorProbes(host: ThreeShaderCompileHost, contextLifetime: object): Set<string> | undefined {
  const retained = retainedPrograms.get(host);
  if (!retained) return;
  let probes = retained.probes.get(contextLifetime);
  if (!probes) retained.probes.set(contextLifetime, probes = new Set());
  return probes;
}

/**
 * Three releases a program and its shader stages with their last material.
 * Give each HEPR variant a second owner in the same compile pass. Construct it
 * from shader inputs only: cloning a paint also clones its texture uniforms.
 */
function addProgramMaterials(scene: THREE.Object3D, retained: ProgramMaterials, pending: ProgramMaterials): void {
  const seen = new Set<string>();
  for (const object of scene.children.slice()) {
    const { material, geometry } = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    if (material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ||
        material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey) continue;
    const shader = material instanceof THREE.ShaderMaterial ? material : null;
    // The invisible page depth mesh is the only built-in material needed by the paints.
    if (!shader && !(material instanceof THREE.MeshBasicMaterial && !material.colorWrite && !material.map)) continue;
    const state = { side: material.side, blending: material.blending, transparent: material.transparent,
      toneMapped: material.toneMapped };
    const raw = shader instanceof THREE.RawShaderMaterial;
    const key = JSON.stringify([material.type, raw ? null : state, shader?.glslVersion, shader?.defines]) +
      (shader ? `\u0000${shader.vertexShader}\u0000${shader.fragmentShader}` : "");
    if (seen.has(key)) continue;
    seen.add(key);
    let owner = retained.get(key);
    if (!owner) {
      if (shader) {
        const Material = raw ? THREE.RawShaderMaterial : THREE.ShaderMaterial;
        owner = new Material({ ...state, glslVersion: shader.glslVersion, defines: { ...shader.defines },
          vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader });
      } else {
        owner = new THREE.MeshBasicMaterial({ ...state, colorWrite: false });
      }
      pending.set(key, owner);
    }
    // Resubmitting an existing owner also acquires a fresh program after context restoration.
    scene.add(new THREE.Mesh(geometry, owner));
  }
}

/**
 * Compile PDF paint materials together before any draw forces a cold program to
 * finish. Hidden layers and compositor-only paints need inert stand-ins: moving
 * their real meshes would disturb scene hooks, and their draw callbacks change
 * shared paint uniforms. The host owns compilation and all borrowed resources.
 */
export async function compileThreeMaterialRoots(host: ThreeShaderCompileHost, camera: THREE.Camera,
  roots: readonly THREE.Object3D[], options: ThreeShaderCompileOptions = {}): Promise<void> {
  options.signal?.throwIfAborted();
  if (!host.compileAsync) return;
  const scene = options.targetScene ? new THREE.Group() : new THREE.Scene();
  const layouts = new Map<THREE.Material, Set<string>>();
  for (const root of roots) root.traverse(object => {
    if (!(object as THREE.Mesh).isMesh) return;
    const source = object as THREE.Mesh;
    const layout = geometryLayout(source.geometry);
    for (const material of Array.isArray(source.material) ? source.material : [source.material]) {
      let known = layouts.get(material);
      if (!known) layouts.set(material, known = new Set());
      if (known.has(layout)) continue;
      known.add(layout);
      const mesh = new THREE.Mesh(source.geometry, material);
      mesh.name = source.name;
      mesh.frustumCulled = false;
      mesh.layers.mask = camera.layers.mask;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(source.matrixWorld);
      scene.add(mesh);
    }
  });
  if (!scene.children.length && !options.verifyMixedPipelines) return;
  const retained = retainedPrograms.get(host);
  const pending = retained && new Map<string, THREE.Material>();
  const pipelines = observeThreeWebGpuWarmup(host, scene.children, options.verifyMixedPipelines === true);
  try {
    if (retained && pending) addProgramMaterials(scene, retained.materials, pending);
    // Keep the receiver: both renderer implementations read their own state.
    // WebGL queues links without uniform discovery; WebGPU also prepares the
    // bindings and geometry that its pipeline compilation requires.
    // GPU compilation cannot be cancelled. Drain its queued work before an
    // aborted caller can dispose the document or the renderer underneath it.
    await host.compileAsync(scene, camera, options.targetScene);
    options.signal?.throwIfAborted();
    pipelines?.complete();
    // Another warm-up may have finished, or the host may have disabled retention.
    if (retained && pending && retainedPrograms.get(host) === retained) {
      for (const [key, material] of pending) {
        if (retained.materials.has(key)) continue;
        retained.materials.set(key, material);
        pending.delete(key);
      }
    }
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    throw error;
  } finally {
    pipelines?.release();
    if (pending) for (const material of pending.values()) material.dispose();
    // Do not dispose the stand-ins: on WebGPU that would evict the pipelines
    // just compiled. Their borrowed materials release the host's caches later.
    scene.clear();
  }
}

function geometryLayout(geometry: THREE.BufferGeometry): string {
  const buffers = new Map<THREE.BufferAttribute | THREE.InterleavedBuffer, number>();
  const attributes = Object.keys(geometry.attributes).sort().map(name => {
    const attribute = geometry.getAttribute(name);
    const interleaved = attribute instanceof THREE.InterleavedBufferAttribute;
    const buffer = interleaved ? attribute.data : attribute;
    if (!buffers.has(buffer)) buffers.set(buffer, buffers.size);
    const instances = interleaved && buffer instanceof THREE.InstancedInterleavedBuffer
      ? buffer.meshPerAttribute : attribute instanceof THREE.InstancedBufferAttribute ? attribute.meshPerAttribute : 0;
    return [name, buffers.get(buffer), attribute.itemSize, attribute.normalized, attribute.array.constructor.name,
      interleaved ? attribute.data.stride : attribute.itemSize, interleaved ? attribute.offset : 0,
      interleaved ? undefined : attribute.gpuType, instances];
  });
  // Morph targets are object-specific shader inputs, unlike PDF instance IDs.
  const morph = Object.values(geometry.morphAttributes).some(attributes => attributes?.length) ? geometry.id : 0;
  return JSON.stringify([geometry instanceof THREE.InstancedBufferGeometry, geometry.index?.array.constructor.name,
    attributes, morph]);
}
