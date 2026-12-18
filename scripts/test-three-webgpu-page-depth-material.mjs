import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";
// The builder must come from the same three/webgpu module as the material:
// a second copy keeps its own TSL stack.
import { TSL, WGSLNodeBuilder } from "three/webgpu";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (error) {
      if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw error;
    }
  }
});

// An independent page view's depth-only rectangle must be projected by its
// paints' data-to-clip matrix, not by three.js's float32 model-view product,
// which can land it in front of the paints and hide the whole page.
try {
  const { createThreeWebGpuPageDepthMaterial } = await import("../src/threeWebGpuPageDepthMaterial.ts");
  const clipFromData = new THREE.Matrix4().makeTranslation(0.25, -0.5, 0.75);
  const dataFromLocal = new THREE.Matrix4().makeTranslation(297.625, -421, 0);
  const material = createThreeWebGpuPageDepthMaterial({ clipFromData, dataFromLocal });
  assert.equal(material.colorWrite, false);
  assert.equal(material.depthTest, true);
  assert.equal(material.depthWrite, true);
  assert.equal(material.depthFunc, THREE.LessEqualDepth);
  assert.equal(material.side, THREE.DoubleSide);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const builder = build(material, geometry);
  const vertex = builder.vertexShader;
  // Both uniforms read the caller's matrices, which the page updates each frame.
  const uniformName = matrix => {
    const uniform = builder.uniforms.vertex.find(entry => entry.node?.value === matrix);
    assert(uniform, "the vertex stage binds the page matrix itself");
    return uniform.name;
  };
  const clip = uniformName(clipFromData), data = uniformName(dataFromLocal);
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(vertex, new RegExp(`\\w+\\.${escape(clip)} \\* \\( \\w+\\.${escape(data)} \\* vec4<f32>\\( position, 1\\.0 \\) \\)`),
    "clip position = clipFromData * dataFromLocal * local position");
  assert.equal(builder.uniforms.vertex.length, 2, "no three.js camera or model matrices take part");
  material.dispose(); geometry.dispose();
  console.log("Three WebGPU page depth material: projected by the page paints' matrices, depth only.");
} finally { hooks.deregister(); }

function build(material, geometry) {
  // Shader generation needs neither a GPU device nor a browser.
  const renderer = {
    contextNode: TSL.context({}), library: { fromMaterial: value => value },
    getRenderTarget: () => null, getMRT: () => null,
    backend: { compatibilityMode: false, utils: { getTextureSampleData: () => ({ primarySamples: 1 }) },
      capabilities: { getUniformBufferLimit: () => 65536 } },
    hasFeature: () => false, hasCompatibility: () => false,
    coordinateSystem: THREE.WebGPUCoordinateSystem,
    debug: { diagnostics: { keywords: false } }
  };
  const builder = new WGSLNodeBuilder(new THREE.Mesh(geometry, material), renderer);
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.PerspectiveCamera();
  builder.build();
  return builder;
}
