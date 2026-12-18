import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";

interface PipelineManager {
  getForRender: (renderObject: { object?: object }, promises?: unknown) => unknown;
}
interface PipelineData { pipeline?: unknown; error?: boolean; }
interface PipelineHost {
  _pipelines?: PipelineManager;
  backend?: { isWebGPUBackend?: boolean; get: (pipeline: object) => PipelineData };
  _isDeviceLost?: boolean;
}
interface PipelineObserver {
  meshes: Set<object>;
  pipelines: Set<object>;
}
interface PipelineObservation {
  original: PipelineManager["getForRender"];
  wrapper: PipelineManager["getForRender"];
  observers: Set<PipelineObserver>;
  inherited: boolean;
}

const observations = new WeakMap<PipelineManager, PipelineObservation>();

// In r186 Pipelines.delete releases one reference each to the pipeline and
// both shader stages. Give it a plain owner with no render object, material,
// geometry, textures, uniforms or bindings attached.
interface RenderPipeline {
  cacheKey: string;
  usedTimes: number;
  vertexProgram: { usedTimes: number };
  fragmentProgram: { usedTimes: number };
}
interface RetainableManager extends PipelineManager {
  caches: Map<string, object>;
  get(owner: object): { pipeline?: RenderPipeline };
  delete(owner: object): void;
}
interface PipelineRetention {
  manager?: RetainableManager;
  owners: Map<object, object>;
}
const retained = new WeakMap<object, PipelineRetention>();

function releaseOwners(cache: PipelineRetention): void {
  if (!cache.manager) return;
  for (const owner of cache.owners.values()) cache.manager.delete(owner);
  cache.owners.clear();
  cache.manager = undefined;
}

/**
 * Keep successfully warmed HEPR pipelines on a shared Three.js WebGPU renderer.
 * Pass false before renderer.dispose(). Unrecognized Three versions use their
 * normal pipeline lifetime.
 */
export function setThreeWebGPUPipelineRetention(renderer: WebGPURenderer, enabled: boolean): void {
  const cache = retained.get(renderer);
  if (!enabled) {
    if (cache) {
      retained.delete(renderer);
      releaseOwners(cache);
    }
  } else if (!cache && THREE.REVISION === "186" && renderer.isWebGPURenderer) {
    retained.set(renderer, { owners: new Map() });
  }
}

function retainPipeline(cache: PipelineRetention, manager: RetainableManager, raw: object): void {
  if (cache.owners.has(raw)) return;
  const pipeline = raw as RenderPipeline;
  if (manager.caches.get(pipeline.cacheKey) !== pipeline || !(pipeline.usedTimes > 0) ||
      !(pipeline.vertexProgram?.usedTimes > 0) || !(pipeline.fragmentProgram?.usedTimes > 0)) return;
  const owner = {};
  manager.get(owner).pipeline = pipeline;
  pipeline.usedTimes++;
  pipeline.vertexProgram.usedTimes++;
  pipeline.fragmentProgram.usedTimes++;
  cache.owners.set(pipeline, owner);
}

/**
 * Three may resolve compileAsync even if WebGPU rejected a pipeline. Verify
 * optional draws before they replace ordinary paints, and only retain successful
 * pipelines belonging to the stand-ins from this particular warm-up.
 */
export function observeThreeWebGpuWarmup(renderer: object, meshes: readonly THREE.Object3D[], verifyPipelines: boolean) {
  const cache = retained.get(renderer);
  if (!cache && !verifyPipelines) return;
  const host = renderer as PipelineHost;
  const manager = host._pipelines, backend = host.backend;
  if (!manager || typeof manager.getForRender !== "function" || typeof backend?.get !== "function" ||
      !Object.isExtensible(manager) || Object.getOwnPropertyDescriptor(manager, "getForRender")?.writable === false) {
    if (verifyPipelines) throw new Error("The host cannot verify optional PDF pipelines.");
    return;
  }
  const store = manager as RetainableManager;
  const canRetain = cache && backend.isWebGPUBackend === true && store.caches instanceof Map &&
    typeof store.get === "function" && typeof store.delete === "function";
  if (!canRetain && !verifyPipelines) return;
  const observer: PipelineObserver = { meshes: new Set(meshes), pipelines: new Set() };
  const release = observePipelines(manager, observer);
  return {
    release,
    complete() {
      if (verifyPipelines && !observer.pipelines.size) throw new Error("The host did not prepare a verifiable PDF pipeline.");
      const save = canRetain && retained.get(renderer) === cache && !host._isDeviceLost &&
        host._pipelines === manager && host.backend === backend;
      if (!save && !verifyPipelines) return;
      if (save && cache.manager !== store) {
        releaseOwners(cache);
        cache.manager = store;
      }
      for (const pipeline of observer.pipelines) {
        const data = backend.get(pipeline);
        if (data.error || data.pipeline == null) {
          if (verifyPipelines) throw new Error("The optional PDF pipeline did not compile successfully.");
        } else if (save) retainPipeline(cache, store, pipeline);
      }
    }
  };
}

function observePipelines(manager: PipelineManager, observer: PipelineObserver): () => void {
  let observation = observations.get(manager);
  if (!observation) {
    const original = manager.getForRender, observers = new Set<PipelineObserver>();
    const wrapper: PipelineManager["getForRender"] = function(this: PipelineManager, object, promises) {
      const pipeline = original.call(this, object, promises);
      if (pipeline && typeof pipeline === "object") for (const active of observers) {
        if (active.meshes.has(object.object ?? object)) active.pipelines.add(pipeline);
      }
      return pipeline;
    };
    observation = { original, wrapper, observers, inherited: !Object.hasOwn(manager, "getForRender") };
    manager.getForRender = wrapper;
    observations.set(manager, observation);
  }
  observation.observers.add(observer);
  return () => {
    observation.observers.delete(observer);
    if (observation.observers.size) return;
    if (manager.getForRender === observation.wrapper) {
      if (observation.inherited) Reflect.deleteProperty(manager, "getForRender");
      else manager.getForRender = observation.original;
    }
    observations.delete(manager);
  };
}
