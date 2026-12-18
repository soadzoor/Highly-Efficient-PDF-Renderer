const contextLifetimes = new WeakMap<WebGL2RenderingContext, object>();

/** A restored canvas can return the same context object with new capabilities. */
export function webGlContextLifetime(gl: WebGL2RenderingContext): object {
  let lifetime = contextLifetimes.get(gl);
  if (!lifetime) {
    lifetime = {};
    contextLifetimes.set(gl, lifetime);
    gl.canvas?.addEventListener?.("webglcontextlost", () => contextLifetimes.delete(gl), { once: true });
  }
  return lifetime;
}

export function isCurrentWebGlContext(gl: WebGL2RenderingContext, lifetime: object): boolean {
  return contextLifetimes.get(gl) === lifetime && !gl.isContextLost?.();
}

/** Probe a WebGL 2 program without blocking on link status when parallel compilation is available. */
export function linkThreeRawProgram(gl: WebGL2RenderingContext, context: object,
  vertex: string, fragment: string): true | Promise<void> {
  const shaders: WebGLShader[] = [];
  let program: WebGLProgram | null = null;
  const release = () => {
    if (program) gl.deleteProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
  };
  const verify = () => {
    for (const shader of shaders) {
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader compilation failed.");
    }
    if (!gl.getProgramParameter(program!, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program!) ?? "Shader linking failed.");
  };
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) throw new Error("Unable to create optional PDF shader.");
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
    }
    program = gl.createProgram();
    if (!program) throw new Error("Unable to create optional PDF program.");
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
  } catch (error) {
    release();
    throw error;
  }
  const parallel = gl.getExtension?.("KHR_parallel_shader_compile") as { COMPLETION_STATUS_KHR: number } | null | undefined;
  if (!parallel) {
    try { verify(); } finally { release(); }
    return true;
  }
  return new Promise<void>((resolve, reject) => {
    const poll = () => {
      try {
        if (!isCurrentWebGlContext(gl, context)) {
          throw new Error("The WebGL context was lost while preparing PDF shaders.");
        }
        if (!gl.getProgramParameter(program!, parallel.COMPLETION_STATUS_KHR)) { setTimeout(poll, 10); return; }
        verify();
        release();
        resolve();
      } catch (error) {
        release();
        reject(error);
      }
    };
    poll();
  });
}
