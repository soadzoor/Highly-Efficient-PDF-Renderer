import * as THREE from "three";
import { NodeMaterial, TSL } from "three/webgpu";

/**
 * Depth-only rectangle of an independent page view, projected by the page
 * paints' own data-to-clip matrix. three.js/WebGPU multiplies the model-view
 * matrix in float32 and maps depth to [0, 1], so its own projection of this
 * rectangle can land in front of the paints and hide all of them. With the
 * paints' matrix, the usual polygon offset keeps the rectangle behind them.
 */
export function createThreeWebGpuPageDepthMaterial(options: {
  /** Data-to-clip transform shared with the page paints. */
  clipFromData: THREE.Matrix4;
  /** Inverse of the page's data-to-local transform. */
  dataFromLocal: THREE.Matrix4;
}): THREE.Material {
  const material = new NodeMaterial();
  material.side = THREE.DoubleSide;
  material.depthTest = true;
  material.depthWrite = true;
  material.depthFunc = THREE.LessEqualDepth;
  material.colorWrite = false;
  material.toneMapped = false;
  material.fog = false;
  material.lights = false;
  const data = TSL.mul(TSL.uniform(options.dataFromLocal), TSL.vec4(TSL.positionGeometry, 1));
  material.vertexNode = TSL.mul(TSL.uniform(options.clipFromData), data);
  material.fragmentNode = TSL.vec4(0, 0, 0, 1);
  return material;
}
