/**
 * Textures that every PDF program of one Three object samples. Three assigns
 * a program's texture units in its active-uniform order, from unit 0 for
 * every program, and rebinds only a unit whose texture changed. Text, fill,
 * stroke and image programs alternate throughout a document, so a sampler
 * they all share still moves between units, and is rebound, at each switch.
 *
 * ANGLE (Chrome, Edge, and Firefox on Windows) lists uniforms in declaration
 * order, vertex shader first, including samplers only the fragment shader
 * uses. Declaring the shared samplers first, in one order, gives them the
 * same units in every program. Other drivers may order uniforms differently;
 * the declarations then change nothing.
 */
const SHARED_SAMPLERS = ["uVectorClipTex", "uPageMatrices", "uPageParameters"] as const;
export type ThreeSharedSampler = typeof SHARED_SAMPLERS[number];

const BLOCK_MARKER = "/* hepr shared samplers */";

function declaration(name: ThreeSharedSampler): string {
  return `uniform highp sampler2D ${name};`;
}

/** Where declarations may start: after directives and default precision statements. */
function headerEnd(source: string): number {
  const header = /^(?:\s*(?:#[^\n]*|precision\s+\w+\s+\w+\s*;))*\s*/.exec(source);
  return header ? header[0].length : 0;
}

/**
 * Declare `names` among the vertex shader's leading shared samplers, in their
 * fixed order. Exact declarations elsewhere in the shader move into the block;
 * any other mention of a name (a different precision, say) leaves it unpinned.
 */
export function pinThreeSharedSamplers(vertexShader: string, names: readonly ThreeSharedSampler[]): string {
  const blockStart = vertexShader.indexOf(BLOCK_MARKER);
  const blockEnd = blockStart < 0 ? -1 : vertexShader.indexOf("\n", blockStart);
  const block = blockStart < 0 ? "" : vertexShader.slice(blockStart, blockEnd < 0 ? undefined : blockEnd + 1);
  let rest = blockStart < 0 ? vertexShader : vertexShader.slice(0, blockStart) + vertexShader.slice(block.length + blockStart);
  const declared = SHARED_SAMPLERS.filter(name => {
    if (!block.includes(declaration(name)) && !names.includes(name)) return false;
    const remaining = rest.split(declaration(name)).join("");
    // Redeclaring a uniform is a compile error, so leave other forms alone.
    if (new RegExp(`\\buniform\\b[^;]*\\b${name}\\b`).test(remaining)) return false;
    rest = remaining;
    return true;
  });
  if (!declared.length) return vertexShader;
  const insertAt = headerEnd(rest);
  return rest.slice(0, insertAt) + `${BLOCK_MARKER} ${declared.map(declaration).join(" ")}\n` + rest.slice(insertAt);
}
