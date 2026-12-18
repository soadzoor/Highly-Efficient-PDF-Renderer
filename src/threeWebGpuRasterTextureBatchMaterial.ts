import { pageProjectionNode } from "./threeWebGpuPageTransforms";
import type { ThreePageBinding } from "./threePageTransforms";
import * as THREE from "three";
import { NodeMaterial, TSL } from "three/webgpu";
import { registerThreePdfShapeUniform } from "./threePdfShape";
import { registerThreeNodeClipPosition } from "./threeWebGpuVectorClips";
import type { ThreeColorCompositing } from "./threeWebGpuColorSpace";
import { rasterPackFn, rasterClipFn, rasterFragmentFns } from "./threeWebGpuRasterMaterial";

interface MutableUniform<T> { value: T; }

export interface ThreeWebGpuRasterTextureBatchMaterialState {
  material: THREE.Material;
  zoomUniform: MutableUniform<number>;
  useLocalToClipUniform: MutableUniform<number>;
  /**
   * Point every slot at its image; unused slots repeat the first. `null`
   * releases the images of a material kept for reuse.
   */
  setTextures(textures: readonly THREE.Texture[] | null): void;
  /** The image each slot samples now. */
  textures(): THREE.Texture[];
}

interface ThreeWebGpuRasterTextureBatchMaterialOptions {
  /** Sampled image slots. */
  textureSlots: number;
  colorCompositing: ThreeColorCompositing;
  viewport: THREE.Vector2;
  cameraCenter: THREE.Vector2;
  localToClip: THREE.Matrix4;
  pageBinding?: ThreePageBinding;
}

// Keep TSL proxies opaque to avoid instantiating recursive @types/three types.
function callNode(fn: unknown, params: Record<string, unknown>): never {
  return (fn as (...args: unknown[]) => unknown)(params) as never;
}

function varyingNode(node: unknown, flat = false): never {
  const varying = (TSL.varying as unknown as (node: unknown) => { setInterpolation(type: string): unknown })(node);
  return (flat ? varying.setInterpolation("flat") : varying) as never;
}

/**
 * WGSL for `slots` images: a balanced choice by slot, as in the native batch
 * shaders. Derivatives come first, in uniform control flow, so each branch
 * keeps the image's own mip filtering.
 */
export function threeWebGpuRasterTextureBatchSampleWgsl(slots: number): string {
  const choose = (first: number, end: number): string => {
    if (end - first === 1) return `return textureSampleGrad(t${first}, s${first}, uv, dx, dy);`;
    const middle = (first + end) >> 1;
    return `if (slot < ${middle}u) { ${choose(first, middle)} } ${choose(middle, end)}`;
  };
  const params = Array.from({ length: slots }, (_, slot) => `t${slot}: texture_2d<f32>, s${slot}: sampler`).join(", ");
  return `
fn heprThreeRasterBatchSample(slotValue: f32, uv: vec2<f32>, ${params}) -> vec4<f32> {
  let dx = dpdx(uv); let dy = dpdy(uv);
  let slot = u32(max(slotValue, 0.0) + 0.5);
  ${choose(0, slots)}
}
`;
}

const sampleFns = new Map<number, unknown>();
// A 1x1 transparent stand-in, so released materials hold no image.
let releasedTexture: THREE.DataTexture | null = null;

/**
 * Consecutive whole images in one instanced draw, for Three's WebGPU backend.
 * Placement, opacity and output color match the single-image material; each
 * instance's clip root arrives through the instance clip stream once the
 * material is clipped with `createThreeInstanceVectorClipMaterial`.
 */
export function createThreeWebGpuRasterTextureBatchMaterial(
  options: ThreeWebGpuRasterTextureBatchMaterialOptions
): ThreeWebGpuRasterTextureBatchMaterialState {
  const slots = Math.max(1, Math.floor(options.textureSlots));
  const material = new NodeMaterial();
  const pageProjection = pageProjectionNode(options.localToClip, options.pageBinding);
  material.transparent = false;
  material.depthTest = false;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.toneMapped = false;
  material.fog = false;
  material.lights = false;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;

  const shapeOnlyUniform = TSL.uniform(0);
  registerThreePdfShapeUniform(material, shapeOnlyUniform);
  const zoomUniform = TSL.uniform(1);
  const useLocalToClipUniform = TSL.uniform(0);
  const placement = TSL.attribute("aRasterEFOpacityClip", "vec4") as unknown as { xy: unknown; z: unknown };
  const position = TSL.attribute("position", "vec3") as unknown as { xy: unknown };
  const wholeImage = TSL.vec4(0, 0, 1, 1);
  // Vertex IDs 0..3 sit at (0,0), (1,0), (0,1), (1,1): the native strip order.
  const rasterPack = varyingNode(callNode(rasterPackFn, {
    corner: TSL.sub(TSL.mul(position.xy as never, 2), 1),
    matrixABCD: TSL.attribute("aRasterMatrixABCD", "vec4"),
    matrixEF: placement.xy,
    tileQuad: wholeImage,
    tileUv: wholeImage
  }));
  const packed = rasterPack as { xy: unknown; zw: unknown };
  material.vertexNode = callNode(rasterClipFn, {
    rasterPack,
    viewport: TSL.uniform(options.viewport),
    cameraCenter: TSL.uniform(options.cameraCenter),
    zoom: zoomUniform,
    useLocalToClip: useLocalToClipUniform,
    localToClip: pageProjection.matrix
  });
  pageProjection.finish(material);

  const placeholder = releasedTexture ??= createReleasedTexture();
  const textureNodes = Array.from({ length: slots }, () => {
    const node = TSL.texture(placeholder);
    // Unused slots repeat an image: keep one binding per slot instead of
    // letting Three merge slots that happen to share a texture at build time.
    node.getUniformHash = () => node.uuid;
    return node;
  });
  let sampleFn = sampleFns.get(slots);
  if (!sampleFn) sampleFns.set(slots, sampleFn = TSL.wgslFn(threeWebGpuRasterTextureBatchSampleWgsl(slots)));
  const sampleParams: Record<string, unknown> = {
    slotValue: varyingNode(TSL.attribute("aRasterTextureSlot", "float"), true),
    uv: packed.zw
  };
  textureNodes.forEach((node, slot) => {
    sampleParams[`t${slot}`] = node;
    sampleParams[`s${slot}`] = TSL.sampler(node);
  });
  material.fragmentNode = callNode(rasterFragmentFns[options.colorCompositing], {
    inputColor: callNode(sampleFn, sampleParams),
    opacity: varyingNode(placement.z, true),
    shapeOnly: shapeOnlyUniform
  });
  // As for single images: polygon outlines are antialiased; rectangular tile/page clips stay solid.
  registerThreeNodeClipPosition(material, packed.xy, "premultiplied", true);

  return {
    material,
    zoomUniform: zoomUniform as MutableUniform<number>,
    useLocalToClipUniform: useLocalToClipUniform as MutableUniform<number>,
    setTextures(textures) {
      textureNodes.forEach((node, slot) => {
        node.value = textures ? textures[slot] ?? textures[0] ?? placeholder : placeholder;
      });
    },
    textures: () => textureNodes.map(node => node.value as THREE.Texture)
  };
}

function createReleasedTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
