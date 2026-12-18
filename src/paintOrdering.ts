import type { VectorScene } from "./pdfVectorExtractor";

/** Auto permits subpixel reordering in large overviews. Strict keeps full coverage margins. */
export type PaintOrdering = "auto" | "strict";

const strictViews = new WeakMap<VectorScene, VectorScene>();

/**
 * Graphs, spans and node bounds are cached by scene identity. Give strict
 * scheduling its own key while sharing every source buffer and draw run.
 * Only the scheduler and compositor use this view. Geometry and LOD caches
 * continue to use the original scene, even with both policies open together.
 */
export function paintScene(scene: VectorScene, ordering: PaintOrdering = "auto"): VectorScene {
  if (ordering === "auto") return scene;
  if (ordering !== "strict") throw new RangeError("paintOrdering must be auto or strict.");
  let view = strictViews.get(scene);
  if (!view) {
    view = Object.defineProperties({}, Object.getOwnPropertyDescriptors(scene)) as VectorScene;
    strictViews.set(scene, view);
    strictViews.set(view, view);
  }
  return view;
}

export function strictPaintOrdering(scene: VectorScene): boolean {
  return strictViews.get(scene) === scene;
}
