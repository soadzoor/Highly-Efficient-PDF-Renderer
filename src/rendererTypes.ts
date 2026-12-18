import type { Bounds, RasterLayer, VectorScene } from "./pdfVectorExtractor";
import type { PreparedRasterLayerUpdates } from "./rasterLayerUpdates";
import type { SearchHighlightSet } from "./searchHighlights";
import type { PrimitiveColorUpdate, PrimitiveHighlightSet } from "./primitiveAppearance";
import type { TextLodMode, TextLodStats } from "./textLodCore";
import type { DrawStats, ProjectedFrameOptions, SceneStats, ViewState } from "./webGlPdfRenderer";
import type { VectorLodMode, VectorStrokeLodStats } from "./vectorStrokeLodCore";
import type { OptionalContentSnapshot } from "./optionalContent";

export type { SearchHighlightSet } from "./searchHighlights";

/** Native HEPR renderer backend identifier. */
export type RendererBackend = "webgl" | "webgpu";

/** Options for setting HEPR native view state. */
export interface ViewStateUpdateOptions {
  /**
   * Whether the renderer should schedule a frame of its own. Hosts that drive
   * the camera but present through their own pipeline set this to false: the
   * view state still has to stay current for hit testing and pipeline switches,
   * but rendering it would draw a second copy of the document nobody sees.
   */
  scheduleFrame?: boolean;
}

export interface SceneUpdateOptions {
  /** Keep the current zoom tiers when replacing a progressive document window. */
  preserveRasterResolution?: boolean;
}

/**
 * Advanced native renderer interface used internally by `HeprThreePdfObject`.
 *
 * Most three.js applications should use `pdfObjectGenerator` and
 * `HeprThreePdfObject` methods instead of calling this interface directly.
 */
export interface RendererApi {
  /** Reuse optional shader programs or pipelines when the scene changes. */
  setProgramRetention?(enabled: boolean): void;
  /** Select already prepared page alternatives without replacing document geometry. */
  setPageRasterVisibility?(pages: ReadonlySet<number>): void;
  /** Lifecycle timing outside the frame loop, retained in performance captures. */
  recordPerformanceTransition?(name: string, durationMs: number): void;
  prepareRasterLayerUpdatesAsync?(updates: ReadonlyMap<number, RasterLayer>): Promise<PreparedRasterLayerUpdates>;
  prepareRasterLayerUpdates?(updates: ReadonlyMap<number, RasterLayer>): PreparedRasterLayerUpdates;
  getRasterLayerUpdates?(): ReadonlyMap<number, RasterLayer>;
  /** Apply a prepared, immutable visibility revision without uploading geometry again. */
  setOptionalContentVisibility?(snapshot: OptionalContentSnapshot): void;
  getOptionalContentVisibility?(): OptionalContentSnapshot | null;
  /** PDF magnification for the viewer's automatic layer controller. */
  setMagnificationListener?(listener: ((scale: number) => void) | null): void;
  /** Subscribe to per-frame draw diagnostics. */
  setFrameListener(listener: ((stats: DrawStats) => void) | null): void;
  /** Schedule a native draw without changing its scene or camera. */
  requestFrame?(): void;

  /** Switch native rendering to an externally driven frame loop. */
  setExternalFrameDriver?(enabled: boolean): void;

  /** Render one native frame when external frame driving is enabled. */
  renderExternalFrame?(timestamp?: number): void;

  /** Render using a supplied local-to-clip projection. */
  renderProjectedFrame?(options: ProjectedFrameOptions): DrawStats;

  /** Enable or disable native raster rendering. */
  setRasterRenderingEnabled?(enabled: boolean): void;

  /** Allocate or release native raster GPU textures without losing scene data. */
  setRasterTextureResidency?(resident: boolean): void;

  /** Enable or disable native fill rendering. */
  setFillRenderingEnabled?(enabled: boolean): void;
  getFillRenderingEnabled?(): boolean;

  /** Enable or disable native stroke rendering. */
  setStrokeRenderingEnabled?(enabled: boolean): void;
  getStrokeRenderingEnabled?(): boolean;

  /** Combine compatible ordered fills and strokes in one draw. */
  setMixedVectorBatchingEnabled?(enabled: boolean): void;
  getMixedVectorBatchingEnabled?(): boolean;

  /** Enable or disable native text rendering. */
  setTextRenderingEnabled?(enabled: boolean): void;

  /** Change Vector LOD mode. */
  setVectorLodMode?(mode: VectorLodMode): void;

  /** Change clustered text LOD mode. */
  setTextLodMode?(mode: TextLodMode): void;

  /** Enable or disable curve-aware stroke rendering. */
  setStrokeCurveEnabled(enabled: boolean): void;

  /** Minimum vector stroke width in device pixels; 0 disables it. Booleans map to 0/1. */
  setMinimumStrokeWidth?(width: number | boolean): void;

  /** Force text to render as vector geometry only. */
  setTextVectorOnly(enabled: boolean): void;

  /** Set page background color with normalized RGBA channels. */
  setPageBackgroundColor(red: number, green: number, blue: number, alpha: number): void;

  /** Set vector color override with normalized RGBA-style channels. */
  setVectorColorOverride(red: number, green: number, blue: number, opacity: number): void;
  getVectorColorOverride?(): readonly [number, number, number, number];

  /** Runtime-only colors; null entries restore original scene colors. */
  setPrimitiveColorUpdates?(updates: readonly PrimitiveColorUpdate[]): void;

  /** Independent canonical hover/selection traces, painted above the document. */
  setPrimitiveHighlights?(highlights: PrimitiveHighlightSet | null): void;

  /** Return the view state used for the last presented native frame. */
  getPresentedViewState(): ViewState;

  /** Monotonic serial for the last presented native frame. */
  getPresentedFrameSerial(): number;

  /** Provide a DOM viewport for pointer interaction coordinate mapping. */
  setInteractionViewportProvider(
    provider: (() => DOMRect | DOMRectReadOnly | null) | null
  ): void;

  /** Begin a native pan interaction. */
  beginPanInteraction(): void;

  /** End a native pan interaction. */
  endPanInteraction(): void;

  /** Resize native GPU resources to the backing canvas. */
  resize(): void;

  /** Upload a parsed scene and return GPU/resource stats. */
  setScene(scene: VectorScene, options?: SceneUpdateOptions): SceneStats;
  /** Apply a proven stable editor translation without reallocating scene resources. */
  updateEditorPreviewScene?(scene: VectorScene): boolean;

  /** Return stats for the uploaded scene, if available. */
  getSceneStats(): SceneStats | null;

  /** Return Vector LOD diagnostics, if active. */
  getVectorStrokeLodStats?(): VectorStrokeLodStats | null;

  /** Return clustered text LOD diagnostics, if available. */
  getTextLodStats?(): TextLodStats | null;

  /** Draw search-highlight rectangles as part of every rendered frame. */
  setSearchHighlights?(highlights: SearchHighlightSet | null): void;

  /**
   * Draw text-selection rectangles (scene space, 4 floats per rect as
   * minX, minY, maxX, maxY) as part of every rendered frame; null clears.
   */
  setTextSelectionHighlights?(rects: Float32Array | null): void;

  /** Map a client-space (CSS px) point to PDF scene coordinates. */
  clientToScenePoint?(clientX: number, clientY: number): { x: number; y: number } | null;

  /** Map PDF scene coordinates to a client-space (CSS px) point. */
  sceneToClientPoint?(sceneX: number, sceneY: number): { x: number; y: number } | null;

  /** Fit native view state to bounds with optional pixel padding. */
  fitToBounds(bounds: Bounds, paddingPixels?: number): void;

  /** Pan native view state by screen pixels. */
  panByPixels(deltaX: number, deltaY: number): void;

  /** Zoom native view state around a client-space point. */
  zoomAtClientPoint(clientX: number, clientY: number, zoomFactor: number): void;

  /** Return current native HEPR view state. */
  getViewState(): ViewState;

  /** Set current native HEPR view state. */
  setViewState(viewState: ViewState, options?: ViewStateUpdateOptions): void;

  /** Dispose renderer-owned GPU resources. */
  dispose(): void;
}
