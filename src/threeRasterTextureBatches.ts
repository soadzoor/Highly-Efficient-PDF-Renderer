import * as THREE from "three";
import {
  RASTER_BATCH_INSTANCES,
  RASTER_BATCH_TEXTURES,
  RASTER_TEXTURE_BATCH_FRAGMENT_GLSL,
  RASTER_TEXTURE_BATCH_VERTEX_GLSL
} from "./rasterTextureBatchWebGlShaders";
import { VECTOR_CLIP_INSTANCE_ATTRIBUTE } from "./threeVectorClips";

/** Each image's canonical raster index, which the paint compositor selects subsets by. */
export const THREE_RASTER_TEXTURE_BATCH_INDEX_ATTRIBUTE = "aRasterIndex";

// WebGL 2 guarantees 16 units, and Three warns past MAX_TEXTURE_IMAGE_UNITS
// counting vertex samplers too: the clip store takes one, page tables two.
const WEBGL2_MIN_TEXTURE_UNITS = 16;
// WebGPU guarantees 16 sampled textures and samplers per shader stage. Page
// tables are read in the vertex stage, so only the clip store shares the
// fragment stage's textures with the images.
const WEBGPU_MIN_SAMPLED_TEXTURES = 16;

/** Image textures one Three batch can sample. */
export function threeRasterTextureBatchLimit(pageTransforms: boolean, webGpu = false): number {
  if (webGpu) return Math.min(RASTER_BATCH_TEXTURES, WEBGPU_MIN_SAMPLED_TEXTURES - 1);
  return Math.min(RASTER_BATCH_TEXTURES, WEBGL2_MIN_TEXTURE_UNITS - 1 - (pageTransforms ? 2 : 0));
}

/**
 * Samplers a batch of `textures` distinct images declares. Every declared
 * sampler binds a texture unit on each draw, so small batches use a smaller
 * program instead of repeating their first image in all `limit` slots.
 */
export function threeRasterTextureBatchSlots(textures: number, limit: number): number {
  for (const slots of [1, 2, 4, 8]) if (textures <= slots && slots < limit) return slots;
  return limit;
}

export interface ThreeRasterTextureBatch<T> {
  items: T[];
  textures: THREE.Texture[];
  /** Each item's texture slot. */
  slots: number[];
}

/**
 * Split images that draw consecutively into batches in their order, exactly
 * as native WebGL queues them: a batch ends at its instance limit, or when
 * another distinct texture would exceed its sampler limit.
 */
export function splitThreeRasterTextureBatches<T>(items: readonly T[], texture: (item: T) => THREE.Texture,
  textureLimit: number): ThreeRasterTextureBatch<T>[] {
  const batches: ThreeRasterTextureBatch<T>[] = [];
  let current: ThreeRasterTextureBatch<T> = { items: [], textures: [], slots: [] };
  for (const item of items) {
    const image = texture(item);
    let slot = current.textures.indexOf(image);
    if (current.items.length === RASTER_BATCH_INSTANCES || slot < 0 && current.textures.length === textureLimit) {
      batches.push(current);
      current = { items: [], textures: [], slots: [] };
      slot = -1;
    }
    if (slot < 0) { slot = current.textures.length; current.textures.push(image); }
    current.items.push(item);
    current.slots.push(slot);
  }
  if (current.items.length) batches.push(current);
  return batches;
}

function replaceOnce(source: string, search: string, replacement: string): string {
  const index = source.indexOf(search);
  if (index < 0 || source.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Raster texture batch shader no longer declares "${search}" once.`);
  }
  return source.slice(0, index) + replacement + source.slice(index + search.length);
}

function stripVersion(source: string): string {
  return source.replace(/^\s*#version\s+300\s+es\s*/m, "");
}

/**
 * The native batch shader for whole Three images. Three's own image draws have
 * neither clip-restricted quads nor tile seam coverage, so those inputs are
 * constants that leave the original quad unchanged.
 */
export function threeRasterTextureBatchVertexGlsl(): string {
  let source = stripVersion(RASTER_TEXTURE_BATCH_VERTEX_GLSL);
  source = replaceOnce(source, "layout(location = 2) in vec3 aTextureSlotUvMargin;",
    "in float aRasterTextureSlot;\n#define aTextureSlotUvMargin vec3(aRasterTextureSlot, 0.0, 0.0)");
  source = replaceOnce(source, "layout(location = 3) in vec4 aRasterUvBounds;", "#define aRasterUvBounds vec4(0.0, 0.0, 1.0, 1.0)");
  source = replaceOnce(source, "layout(location = 4) in vec4 aRasterSeamBounds;", "#define aRasterSeamBounds vec4(0.0)");
  source = replaceOnce(source, "layout(location = 5) in vec4 aRasterSeamGaps;", "#define aRasterSeamGaps vec4(0.0)");
  return replaceOnce(source, "layout(location = 6) in vec2 aRasterSeamMaxFootprint;", "#define aRasterSeamMaxFootprint vec2(0.0)");
}

/** Slots past `textureLimit` alias slot 0 and are never selected. */
export function threeRasterTextureBatchFragmentGlsl(textureLimit: number): string {
  let source = stripVersion(RASTER_TEXTURE_BATCH_FRAGMENT_GLSL);
  for (let slot = textureLimit; slot < RASTER_BATCH_TEXTURES; slot++) {
    source = replaceOnce(source, `uniform sampler2D uRasterBatchTex${slot};`, `#define uRasterBatchTex${slot} uRasterBatchTex0`);
  }
  return source;
}

export interface ThreeRasterTextureBatchView {
  viewport: THREE.Vector2;
  cameraCenter: THREE.Vector2;
  zoom: { value: number };
  useLocalToClip: { value: number };
  localToClip: THREE.Matrix4;
}

/** `textureLimit` sampler slots; see threeRasterTextureBatchSlots. */
export function createThreeRasterTextureBatchMaterial(textureLimit: number, view: ThreeRasterTextureBatchView): THREE.RawShaderMaterial {
  const uniforms: Record<string, THREE.IUniform> = {
    uViewport: { value: view.viewport }, uCameraCenter: { value: view.cameraCenter },
    uZoom: view.zoom, uUseLocalToClip: view.useLocalToClip, uLocalToClip: { value: view.localToClip }
  };
  for (let slot = 0; slot < textureLimit; slot++) uniforms[`uRasterBatchTex${slot}`] = { value: null };
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: threeRasterTextureBatchVertexGlsl(),
    fragmentShader: threeRasterTextureBatchFragmentGlsl(textureLimit),
    transparent: false, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms
  });
}

/**
 * Point a batch material at its textures. Every sampler the program declares
 * needs a complete texture, so unused slots repeat the first. `null` releases
 * the references of a material kept for reuse.
 */
export function setThreeRasterTextureBatchTextures(material: THREE.RawShaderMaterial, textures: readonly THREE.Texture[] | null): void {
  for (let slot = 0; ; slot++) {
    const uniform = material.uniforms[`uRasterBatchTex${slot}`];
    if (!uniform) break;
    uniform.value = textures ? textures[slot] ?? textures[0] : null;
  }
}

export interface ThreeRasterTextureBatchInstance {
  rasterIndex: number;
  /** a, b, c, d, e, f */
  matrix: ArrayLike<number>;
  opacity: number;
  clipIndex: number;
  slot: number;
  pageIndex?: number;
}

/**
 * One quad per image. Separate instance streams, not an interleaved buffer,
 * let the paint compositor copy any subset of the images a span still draws.
 * `clipCodes` adds the node materials' clip stream (`clipIndex + 1`).
 */
export function createThreeRasterTextureBatchGeometry(instances: readonly ThreeRasterTextureBatchInstance[],
  pageIndices: boolean, clipCodes = false): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  // Match the native triangle strip's vertex IDs in an indexed Three mesh.
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1));
  const count = instances.length;
  const matrixABCD = new Float32Array(count * 4), matrixEFOpacityClip = new Float32Array(count * 4);
  const slots = new Float32Array(count), indices = new Float32Array(count);
  const pages = pageIndices ? new Float32Array(count) : null;
  const clips = clipCodes ? new Float32Array(count) : null;
  instances.forEach((instance, item) => {
    const { matrix } = instance;
    matrixABCD.set([matrix[0], matrix[1], matrix[2], matrix[3]], item * 4);
    matrixEFOpacityClip.set([matrix[4], matrix[5], instance.opacity, instance.clipIndex], item * 4);
    slots[item] = instance.slot;
    indices[item] = instance.rasterIndex;
    if (pages) pages[item] = instance.pageIndex ?? 0;
    if (clips) clips[item] = Math.max(-1, instance.clipIndex) + 1;
  });
  geometry.setAttribute("aRasterMatrixABCD", new THREE.InstancedBufferAttribute(matrixABCD, 4));
  geometry.setAttribute("aRasterEFOpacityClip", new THREE.InstancedBufferAttribute(matrixEFOpacityClip, 4));
  geometry.setAttribute("aRasterTextureSlot", new THREE.InstancedBufferAttribute(slots, 1));
  geometry.setAttribute(THREE_RASTER_TEXTURE_BATCH_INDEX_ATTRIBUTE, new THREE.InstancedBufferAttribute(indices, 1));
  if (pages) geometry.setAttribute("aPageIndex", new THREE.InstancedBufferAttribute(pages, 1));
  if (clips) geometry.setAttribute(VECTOR_CLIP_INSTANCE_ATTRIBUTE, new THREE.InstancedBufferAttribute(clips, 1));
  geometry.instanceCount = count;
  return geometry;
}
