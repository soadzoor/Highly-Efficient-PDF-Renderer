import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "three";

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
    ? `${specifier}.ts` : specifier, context);
} });

try {
  const { pinThreeSharedSamplers } = await import("../src/threeSharedSamplers.ts");
  const { initializeThreeVectorClip, createThreeVectorClipMaterial } = await import("../src/threeVectorClips.ts");
  const { bindRawPageTransform } = await import("../src/threePageTransforms.ts");
  const { VECTOR_CLIP_GLSL } = await import("../src/vectorClipShaders.ts");

  const samplers = source => [...source.matchAll(/uniform\s+(?:\w+\s+)?sampler2D\s+(\w+)\s*;/g)].map(match => match[1]);
  const vertex = "#define A 1\nprecision highp float;\nprecision highp sampler2D;\nuniform sampler2D uData;\nuniform mat4 uLocalToClip;\nvoid main() {}\n";

  // Shared samplers lead every program, in one fixed order, however they arrive.
  let pinned = pinThreeSharedSamplers(vertex, ["uPageParameters", "uVectorClipTex"]);
  assert.deepEqual(samplers(pinned), ["uVectorClipTex", "uPageParameters", "uData"]);
  assert(pinned.startsWith("#define A 1\nprecision highp float;\nprecision highp sampler2D;\n"),
    "directives and default precision stay first");
  pinned = pinThreeSharedSamplers(pinned, ["uPageMatrices"]);
  assert.deepEqual(samplers(pinned), ["uVectorClipTex", "uPageMatrices", "uPageParameters", "uData"]);
  assert.equal(pinThreeSharedSamplers(pinned, ["uVectorClipTex"]), pinned, "pinning is idempotent");

  // An exact declaration elsewhere moves; another form is left alone rather than redeclared.
  const moved = pinThreeSharedSamplers("precision highp float;\nuniform sampler2D uData;\nuniform highp sampler2D uVectorClipTex;\nvoid main() {}",
    ["uVectorClipTex"]);
  assert.deepEqual(samplers(moved), ["uVectorClipTex", "uData"]);
  const other = "precision highp float;\nuniform mediump sampler2D uVectorClipTex;\nvoid main() {}";
  assert.equal(pinThreeSharedSamplers(other, ["uVectorClipTex"]), other);

  // Clip and page-table setup pin their samplers on every raw PDF material, clones included.
  const material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3,
    vertexShader: "precision highp float;\nuniform sampler2D uData;\nuniform mat4 uLocalToClip;\nvoid main() { gl_Position = uLocalToClip * vec4(0.0); }\n",
    fragmentShader: `precision highp float;\nuniform sampler2D uPaint;\n${VECTOR_CLIP_GLSL}\nout vec4 color;\nvoid main() { color = vec4(heprVectorClipAA(vec2(0.0), 1.0)); }\n`,
    uniforms: { uLocalToClip: { value: new THREE.Matrix4() } } });
  const table = { matrices: new THREE.DataTexture(), parameters: new THREE.DataTexture() };
  bindRawPageTransform(material, { table, page: 0 });
  initializeThreeVectorClip(material, new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType));
  assert.deepEqual(samplers(material.vertexShader), ["uVectorClipTex", "uPageMatrices", "uPageParameters", "uData"]);
  assert.equal(material.vertexShader.match(/uPageMatrices;/g).length, 1, "page tables are declared once");
  const clipped = createThreeVectorClipMaterial(material, 3);
  assert.equal(clipped.vertexShader, material.vertexShader);

  // Materials without the shared clip store keep their shaders.
  const plain = new THREE.RawShaderMaterial({ vertexShader: "void main() {}", fragmentShader: "void main() {}" });
  initializeThreeVectorClip(plain, new THREE.DataTexture());
  assert.equal(plain.vertexShader, "void main() {}");
  console.log("Three shared samplers passed: fixed leading order, idempotence, relocation and material setup.");
} finally { hooks.deregister(); }
