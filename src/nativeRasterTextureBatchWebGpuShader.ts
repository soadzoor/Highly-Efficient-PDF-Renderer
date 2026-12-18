import { RASTER_CLIP_WGSL } from "./rasterClipShaders";

/** Floats per image of a native WebGPU texture batch; see RasterBatchInstance. */
export const RASTER_TEXTURE_BATCH_WGPU_INSTANCE_FLOATS = 20;
/** Bindings before the first image texture: camera, instances and two samplers. */
export const RASTER_TEXTURE_BATCH_WGPU_FIRST_TEXTURE_BINDING = 4;

/**
 * Whole images that draw consecutively share one draw, as in native WebGL.
 * Each instance carries its own placement, opacity, clip root, tile corners
 * and texture slot, so neither clips nor textures split the draw.
 */
export function createRasterTextureBatchWgsl(textureCount: number): string {
  if (!Number.isInteger(textureCount) || textureCount < 1) throw new RangeError("A texture batch needs at least one texture.");
  const first = RASTER_TEXTURE_BATCH_WGPU_FIRST_TEXTURE_BINDING;
  const textures = Array.from({ length: textureCount }, (_, slot) =>
    `@group(0) @binding(${first + slot}) var uRasterBatchTex${slot} : texture_2d<f32>;`).join("\n");
  // A balanced if-tree keeps every slot within a few comparisons.
  const choose = (low: number, high: number, sampler: string): string => {
    if (low === high) return `return textureSampleGrad(uRasterBatchTex${low}, ${sampler}, uv, dx, dy);`;
    const middle = (low + high) >> 1;
    return `if (slot <= ${middle}) { ${choose(low, middle, sampler)} } else { ${choose(middle + 1, high, sampler)} }`;
  };
  return /* wgsl */ `
struct CameraUniforms {
  viewport : vec2f,
  cameraCenter : vec2f,
  zoom : f32,
  strokeAAScreenPx : f32,
  strokeCurveEnabled : f32,
  textAAScreenPx : f32,
  textCurveEnabled : f32,
  fillAAScreenPx : f32,
  textVectorOnly : f32,
  pad0 : f32,
  vectorOverride : vec4f,
};

struct RasterBatchInstance {
  matrixA : vec4f,
  // e, f, opacity, clip root (-1 when unclipped)
  matrixB : vec4f,
  // The tile's part of the image's unit square, and the same corners in its texture.
  quad : vec4f,
  uv : vec4f,
  // texture slot, nearest filtering
  slot : vec4f,
};

@group(0) @binding(0) var<uniform> uCamera : CameraUniforms;
@group(0) @binding(1) var<storage, read> uInstances : array<RasterBatchInstance>;
@group(0) @binding(2) var uRasterSampler : sampler;
@group(0) @binding(3) var uRasterNearestSampler : sampler;
${textures}
@group(1) @binding(0) var uVectorClipTex : texture_2d<f32>;
${RASTER_CLIP_WGSL}

struct VsOut {
  @builtin(position) position : vec4f,
  @location(0) uv : vec2f,
  @location(1) world : vec2f,
  @location(2) @interpolate(flat) rasterOpacity : f32,
  @location(3) @interpolate(flat) clip : f32,
  @location(4) @interpolate(flat) slot : u32,
  @location(5) @interpolate(flat) nearest : u32,
};

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32, @builtin(instance_index) instanceIndex : u32) -> VsOut {
  let instance = uInstances[instanceIndex];
  let localTopDown = vec2f(f32(vertexIndex & 1u), 1.0 - f32(vertexIndex >> 1u));
  // Corners select, never interpolate, so neighboring tiles share exact edges.
  let farCorner = localTopDown > vec2f(0.5);
  let tileCorner = select(instance.quad.xy, instance.quad.zw, farCorner);
  let world = vec2f(
    instance.matrixA.x * tileCorner.x + instance.matrixA.z * tileCorner.y + instance.matrixB.x,
    instance.matrixA.y * tileCorner.x + instance.matrixA.w * tileCorner.y + instance.matrixB.y
  );
  let screen = (world - uCamera.cameraCenter) * uCamera.zoom + 0.5 * uCamera.viewport;
  var out : VsOut;
  out.position = vec4f(screen / (0.5 * uCamera.viewport) - 1.0, 0.0, 1.0);
  out.uv = select(instance.uv.xy, instance.uv.zw, farCorner);
  out.world = world;
  out.rasterOpacity = instance.matrixB.z;
  out.clip = instance.matrixB.w;
  out.slot = u32(instance.slot.x + 0.5);
  out.nearest = u32(instance.slot.y > 0.5);
  return out;
}

fn heprRasterBatchSample(slot : u32, nearest : u32, uv : vec2f, dx : vec2f, dy : vec2f) -> vec4f {
  if (nearest != 0u) { ${choose(0, textureCount - 1, "uRasterNearestSampler")} }
  ${choose(0, textureCount - 1, "uRasterSampler")}
}

@fragment
fn fsMain(inData : VsOut) -> @location(0) vec4f {
  // Measure footprints before any discard; explicit gradients keep mip
  // filtering identical whichever texture an instance selects.
  let clipAAWidth = max(max(length(vec2f(dpdx(inData.world.x), dpdy(inData.world.x))),
    length(vec2f(dpdx(inData.world.y), dpdy(inData.world.y)))), 1e-4);
  let dx = dpdx(inData.uv);
  let dy = dpdy(inData.uv);
  let color = heprRasterBatchSample(inData.slot, inData.nearest, inData.uv, dx, dy) * inData.rasterOpacity;
  if (color.a <= 0.001) {
    discard;
  }
  return color * heprVectorClipAA(inData.world, inData.clip, uVectorClipTex, clipAAWidth);
}
`;
}
