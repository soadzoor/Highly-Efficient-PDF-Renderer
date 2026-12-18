import { paintScene, type PaintOrdering } from "./paintOrdering";
import { canvasMagnification } from "./readerGeometry";
import { normalizeMinimumStrokeWidth } from "./minimumStrokeWidth";
import { buildCompactMonochromeAtlas, type CompactMonochromeAtlas } from "./compactMonochromeRaster";
import {
  VERTEX_SHADER_SOURCE,
  FRAGMENT_SHADER_SOURCE,
  FILL_VERTEX_SHADER_SOURCE,
  FILL_FRAGMENT_SHADER_SOURCE,
  TEXT_VERTEX_SHADER_SOURCE,
  TEXT_FRAGMENT_SHADER_SOURCE,
  BLIT_VERTEX_SHADER_SOURCE,
  VECTOR_COMPOSITE_FRAGMENT_SHADER_SOURCE,
  RASTER_VERTEX_SHADER_SOURCE,
  RASTER_FRAGMENT_SHADER_SOURCE,
  HIGHLIGHT_VERTEX_SHADER_SOURCE,
  HIGHLIGHT_FRAGMENT_SHADER_SOURCE
} from "./nativeWebGlCoreShaders";
import { vectorIndexedPathStore } from "./vectorCellIndex";
import { vectorFillCoverageMetadata } from "./vectorFillCoverage";
import { getEditorSceneTranslationHint } from "./editorScenePreview";
import { prepareEditorPreviewSceneUpdate, editorPreviewFillCoverage, editorPreviewFillDrawData, editorPreviewRectangleClipTexels,
  editorPreviewSceneTexels, coalesceEditorPreviewTexels, type EditorPreviewTexture } from "./editorPreviewSceneUpdate";
import { vectorFillDrawData, fillDrawColorTexels, type VectorFillDrawData } from "./vectorFillDrawSelection";
import { validateRasterLayerUpdates, type PreparedRasterLayerUpdates } from "./rasterLayerUpdates";
import { buildRasterStripBatches } from "./rasterStripBatches";
import { planRasterTiles, rasterTilePixels, reportRasterTileDownscale, sameRasterTilePlan, type RasterTilePlan } from "./rasterTiles";
import { prepareRasterPixels, finishRasterUpdateSteps, finishRasterUpdateStepsAsync, type RasterPreparationJob, type PreparedRasterPixels } from "./rasterPreparation";
import { RasterResourceCache } from "./rasterResourceCache";
import { buildRasterRepeatInstances, rasterRepeatCount, type RasterRepeat } from "./rasterRepeat";
import { rasterRepeatVertexGlsl } from "./rasterRepeatShaders";
import { buildRasterTileSeams, type RasterTileSeamDescriptor } from "./rasterTileSeams";
import { rasterTileSeamVertexGlsl, rasterTileSeamFragmentGlsl } from "./rasterTileSeamShaders";
import { buildPackedCoverageMipAtlas, type PackedMonochromeCoverageAtlas } from "./packedMonochromeCoverage";
import { automaticRasterMemoryBudget, estimateRasterTilePlanBytes, planSceneRasterMemory,
  estimateRasterSourcePlanBytes, estimateRasterTextureBytes, rememberMonochromePlanBytes, reportRasterMemoryBudget,
  type SceneRasterMemoryPlan } from "./rasterMemoryBudget";
import { RasterResolutionPlanner, type RasterResolutionView } from "./rasterResolution";
import type { SceneUpdateOptions } from "./rendererTypes";
import { buildPackedMonochromeMipAtlas, detectMonochromeRaster,
  monochromeRasterTile, monochromeCoverageTilePixels, type MonochromeRaster } from "./monochromeRaster";
import { monochromeRasterFragmentGlsl } from "./monochromeRasterWebGlShader";
import { pagePlaceholderVertexGlsl, pagePlaceholderFragmentGlsl, pagePlaceholderTime,
  pagePlaceholderAnimationEnabled, hasVisiblePagePlaceholders } from "./pageLoadingPlaceholder";
import { assessRasterCompression, selectRasterCompressionFormat, type PreparedRasterCompression, type RasterCompressionFormat } from "./rasterCompression";
import { WebGlRasterCompression, MAX_WEBGL_RASTER_COMPRESSION_WORKSPACE_BYTES } from "./webGlRasterCompression";
import { RASTER_STRIP_VERTEX_GLSL, RASTER_STRIP_FRAGMENT_GLSL } from "./rasterStripWebGlShaders";
import { buildRasterAtlasBatches } from "./rasterAtlasBatches";
import { rasterClipInstanceBounds } from "./rasterClipBounds";
import { RASTER_ATLAS_VERTEX_GLSL, RASTER_ATLAS_FRAGMENT_GLSL } from "./rasterAtlasWebGlShaders";
import { RASTER_BATCH_TEXTURES, RASTER_BATCH_INSTANCES, RASTER_BATCH_INSTANCE_FLOATS, RASTER_TEXTURE_BATCH_VERTEX_GLSL,
  RASTER_TEXTURE_BATCH_FRAGMENT_GLSL } from "./rasterTextureBatchWebGlShaders";
import { buildGradientMeshRenderData } from "./gradientMesh";
import { GRADIENT_MESH_VERTEX_GLSL, GRADIENT_MESH_FRAGMENT_GLSL } from "./gradientMeshShaders";
import { WebGlPaintCompositor, type WebGlPaintFolding } from "./webGlPaintCompositor";
import { PAINT_FOLD_MASK_UNIT, paintFoldFragmentGlsl, paintFoldMaskWeights } from "./nativePaintFold";
import { pdfShapeCoverageGlsl } from "./pdfShapeCoverage";
import { createDefaultOptionalContentSnapshot, type OptionalContentSnapshot } from "./optionalContent";
import { ScenePaintVisibility } from "./scenePaintVisibility";
import { scenePaintSpanSegments } from "./scenePaintGraph";
import { buildCanonicalRunLookup, submitPaintSpan, type CanonicalRunLookup } from "./scenePaintSpanDraws";
import { RenderPerformanceProfiler, type GpuOperationSource } from "./renderPerformance";
import { estimateHighlightLocalUnitsPerPixel } from "./primitiveHighlightProjection";
import type { PrimitiveColorUpdate, PrimitiveHighlightSet } from "./primitiveAppearance";
import { coalescePrimitiveColorTexels, NativePrimitiveColors } from "./nativePrimitiveColors";
import { WebGlPrimitiveHighlights } from "./nativePrimitiveHighlights";
import { multiplyFragmentGlsl } from "./vectorMultiply";
import { VectorOrderedBatches } from "./vectorOrderedBatches";
import { MixedVectorBatches, type MixedVectorDrawRun } from "./mixedVectorBatches";
import { MIXED_VECTOR_VERTEX_SHADER_SOURCE, MIXED_VECTOR_FRAGMENT_SHADER_SOURCE,
  MIXED_VECTOR_KIND_ATTRIBUTE, MIXED_VECTOR_VARYING_VECTORS } from "./nativeWebGlMixedVectorShaders";
import { OrderedTextLodSelection } from "./orderedTextLod";
import { buildVectorFillBandIndex, vectorFillBandIndex } from "./vectorFillBands";
import { VectorDrawRunCuller, vectorViewBounds } from "./vectorDrawRunCulling";
import { MAX_VECTOR_CLIP_TEXELS, packVectorClips, UNBOUNDED_VECTOR_CLIP_BOUNDS, vectorClipChainBounds,
  type VectorClipPackingStats } from "./vectorClips";
import { validateVectorDrawRuns } from "./vectorDrawOrder";
import type { Bounds, RasterLayer, VectorDrawRun, VectorScene } from "./pdfVectorExtractor";
import {
  buildOrderedGradientPaintCommands,
  GRADIENT_LUT_WIDTH,
  orderedGradientPaintNeedsDirectRendering,
  planOrderedGradientMinify,
  readGradientSceneData,
  type GradientSceneData,
  type OrderedGradientPaintCommand
} from "./orderedGradientPaint";
import {
  GRADIENT_FILL_FRAGMENT_SHADER_SOURCE,
  GRADIENT_FILL_VERTEX_SHADER_SOURCE,
  GRADIENT_STROKE_FRAGMENT_SHADER_SOURCE,
  GRADIENT_STROKE_VERTEX_SHADER_SOURCE
} from "./nativeGradientWebGlShaders";
import {
  isNativeTextHeavyStrokeFreeScene,
  NATIVE_VECTOR_MINIFY_ENABLED
} from "./nativeRenderPolicy";
import { buildSpatialGrid, type SpatialGrid } from "./spatialGrid";
import {
  appendTextLodCombinedPayload,
  TEXT_LOD_SOLID_GLYPH_SEGMENT_COUNT,
  writeTextGlyphInkDensities,
  type TextLodBuildData
} from "./textGreekLod";
import { createOrthographicLocalToClip } from "./planarProjection";
import {
  getCachedTextLod,
  getOrBuildTextLod,
  TextLodRuntime,
  type TextLodMode,
  type TextLodStats
} from "./textLodCore";
import { buildSingleChannelUint8MipChain } from "./singleChannelMipChain";
import { prepareSearchHighlights, type SearchHighlightSet } from "./searchHighlights";
import { buildTextRasterAtlas } from "./textRasterAtlas";
import {
  shouldUseVectorStrokeLod,
  takePrebuiltVectorStrokeLodRuntime,
  VectorStrokeLodRuntime,
  type VectorLodMode,
  type VectorStrokeLodStats
} from "./vectorStrokeLodCore";
import { vectorStrokeLodLevelUploadScene } from "./vectorStrokeLodStorage";
import { sceneStrokeRecords, strokeTextureRows, type StrokeRecords } from "./strokeRecords";

/** Browser-find style: semi-transparent fill with a solid outline ring. */
const HIGHLIGHT_OTHER_FILL: readonly number[] = [1, 0.921, 0.231, 0.35];
const HIGHLIGHT_OTHER_BORDER: readonly number[] = [0.792, 0.541, 0.016, 1];
const HIGHLIGHT_OTHER_BORDER_PX = 1;
const HIGHLIGHT_CURRENT_FILL: readonly number[] = [1, 0.596, 0, 0.45];
const HIGHLIGHT_CURRENT_BORDER: readonly number[] = [0.918, 0.345, 0.047, 1];
const HIGHLIGHT_CURRENT_BORDER_PX = 2;
/** Text-selection style: browser-selection blue, same fill+ring treatment. */
const HIGHLIGHT_SELECTION_FILL: readonly number[] = [0.259, 0.522, 0.957, 0.35];
const HIGHLIGHT_SELECTION_BORDER: readonly number[] = [0.106, 0.365, 0.788, 1];
const HIGHLIGHT_SELECTION_BORDER_PX = 1;
const HIGHLIGHT_MIN_SIZE_PX = 2;

const VECTOR_MINIFY_SUPERSAMPLE = 2;
const VECTOR_MINIFY_MAX_ZOOM = 2.25;
const CAMERA_DAMPING_POSITION_RATE = 24;
const CAMERA_DAMPING_ZOOM_RATE = 24;
const CAMERA_DAMPING_POSITION_EPSILON = 1e-4;
const CAMERA_DAMPING_ZOOM_EPSILON = 1e-5;
const CAMERA_DAMPING_MAX_DT_MS = 64;
const PAN_INERTIA_MIN_SPEED_WORLD_PER_SEC = 5;
const PAN_MAX_SPEED_WORLD_PER_SEC = 20_000;
const PAN_INERTIA_VELOCITY_STALE_MS = 120;
/** Main paint slots; the spare bounds unit 26 does not overlap compositor slots 19-25. */
const ORDERED_PAINT_LAST_UNIT = 18;
const CLEAR_COLOR_R = 160 / 255;
const CLEAR_COLOR_G = 169 / 255;
const CLEAR_COLOR_B = 175 / 255;

export {
  CORE_STROKE_VERTEX_SHADER_SOURCE,
  CORE_STROKE_FRAGMENT_SHADER_SOURCE,
  CORE_FILL_VERTEX_SHADER_SOURCE,
  CORE_FILL_FRAGMENT_SHADER_SOURCE,
  CORE_TEXT_VERTEX_SHADER_SOURCE,
  CORE_TEXT_FRAGMENT_SHADER_SOURCE,
  CORE_BLIT_VERTEX_SHADER_SOURCE,
  CORE_VECTOR_COMPOSITE_FRAGMENT_SHADER_SOURCE,
  CORE_RASTER_VERTEX_SHADER_SOURCE,
  CORE_RASTER_FRAGMENT_SHADER_SOURCE
} from "./coreShaders";

/** Per-frame draw diagnostics from HEPR's native renderer. */
export interface DrawStats {
  /** GPU draw commands submitted for this frame, including offscreen passes,
   * cache presentation, page backgrounds, and overlays. Native renderers always
   * provide this; other integrations may omit it when unavailable. */
  drawCalls?: number;

  /** Number of vector stroke segments rendered in the frame. */
  renderedSegments: number;

  /** Total stroke segment count in the loaded scene. */
  totalSegments: number;

  /** Redundant visible strokes temporarily omitted; separate from extraction-time removals. */
  redundantSegments?: number;

  /**
   * Whether minification is holding the paint scheduler's coverage margin at
   * its page-relative bound. Every paint is still drawn; paints within a
   * fraction of a pixel of each other may swap order to keep the draw count
   * bounded on a thumbnail-sized page.
   */
  paintOrderApproximated?: boolean;

  /** Whether renderer-side culling reduced the frame workload. */
  usedCulling: boolean;

  /** HEPR view zoom in screen pixels per PDF scene unit. */
  zoom: number;
}

/** GPU resource and spatial-index diagnostics for the loaded scene. */
export interface SceneStats {
  /** Spatial grid column count. */
  gridWidth: number;

  /** Spatial grid row count. */
  gridHeight: number;

  /** Number of segment index entries stored in the spatial grid. */
  gridIndexCount: number;

  /** Largest number of segments assigned to one spatial grid cell. */
  maxCellPopulation: number;

  /** Fill path metadata texture width. */
  fillPathTextureWidth: number;

  /** Fill path metadata texture height. */
  fillPathTextureHeight: number;

  /** Fill segment texture width. */
  fillSegmentTextureWidth: number;

  /** Fill segment texture height. */
  fillSegmentTextureHeight: number;

  /** Stroke segment texture width. */
  textureWidth: number;

  /** Stroke segment texture height. */
  textureHeight: number;

  /** Maximum texture size reported by the active renderer. */
  maxTextureSize: number;

  /** Text instance texture width. */
  textInstanceTextureWidth: number;

  /** Text instance texture height. */
  textInstanceTextureHeight: number;

  /** Text glyph metadata texture width. */
  textGlyphTextureWidth: number;

  /** Text glyph metadata texture height. */
  textGlyphTextureHeight: number;

  /** Text glyph segment texture width. */
  textSegmentTextureWidth: number;

  /** Text glyph segment texture height. */
  textSegmentTextureHeight: number;
}

/** HEPR's native 2D view state in PDF scene coordinates. */
export interface ViewState {
  /** X coordinate at the center of the HEPR view. */
  cameraCenterX: number;

  /** Y coordinate at the center of the HEPR view. */
  cameraCenterY: number;

  /** Screen pixels per PDF scene unit. */
  zoom: number;
}

export type { SearchHighlightSet } from "./searchHighlights";

/** Parameters for rendering a native frame through an external projection. */
export interface ProjectedFrameOptions {
  /** Render viewport width in device pixels. */
  viewportWidth: number;

  /** Render viewport height in device pixels. */
  viewportHeight: number;

  /** Column-major local-to-clip transform matrix. */
  localToClip: ArrayLike<number>;

  /** Approximate PDF local units per screen pixel. */
  localUnitsPerPixel: number;

  /** Optional PDF-scene culling bounds for the projected frame. */
  cullingBounds?: Bounds | null;
}

/** Options for native view-state updates. */
export interface ViewStateUpdateOptions {
  /**
   * Whether the renderer should schedule a frame of its own. Hosts that drive
   * the camera but present through their own pipeline set this to false: the
   * view state still has to stay current for hit testing and pipeline switches,
   * but rendering it would draw a second copy of the document nobody sees.
   */
  scheduleFrame?: boolean;
}

/** WebGL native renderer construction options. */
export interface WebGlPdfRendererOptions {
  paintOrdering?: PaintOrdering;
  /** Preserve the WebGL drawing buffer after presentation. */
  preserveDrawingBuffer?: boolean;
  /** Minimum vector stroke width in final device pixels; 0 disables it. Booleans map to 0/1. */
  minimumStrokeWidth?: number | boolean;
  /** Combine compatible ordered fill/stroke draws; defaults to true. */
  mixedVectorBatching?: boolean;
  /** @internal Static offscreen rendering without interactive preparation. */
  thumbnail?: boolean;
  /** @internal Source snapshots bypass viewing-only raster compression and memory tiers. */
  rasterQuality?: "display" | "source";
}

/** @deprecated Use WebGlPdfRendererOptions. */
export type WebGlFloorplanRendererOptions = WebGlPdfRendererOptions;

type FrameListener = (stats: DrawStats) => void;

interface RasterTileGpu {
  texture: WebGLTexture;
  interpolate?: boolean;
  compressionFormat?: RasterCompressionFormat;
  monochrome?: { mipTexture: WebGLTexture; width: number; height: number; colors: Float32Array; coverage?: boolean; compact?: boolean; estimatedBytes?: number };
  /** This tile's part of the image's unit square and its texture coordinates; absent for a whole image. */
  quad?: Float32Array;
  uv?: Float32Array;
}

interface RasterLayerGpu extends RasterTileGpu {
  repeat?: RasterRepeatGpu;
  rasterPlan: RasterTilePlan;
  /** Estimated logical texture bytes, including every tile and mip level. */
  estimatedBytes: number;
  opacity: number;
  matrix: Float32Array;
  paintOrder: number;
  pageIndex: number;
  /** Further tiles of an image larger than one texture; the layer's own fields draw the first. */
  extraTiles?: RasterTileGpu[];
}

interface RasterRepeatGpu {
  buffer: WebGLBuffer;
  vao: WebGLVertexArrayObject;
  count: number;
  bytes: number;
}

interface SharedRasterTextures {
  tiles: RasterTileGpu[];
  estimatedBytes: number;
  references: number;
  entries: Map<string, SharedRasterTextures>;
  key: string;
}

interface RasterLayerSource {
  repeat?: RasterRepeat;
  opacity?: number;
  interpolate?: boolean;
  width: number;
  height: number;
  data: Uint8Array<ArrayBufferLike>;
  monochrome?: MonochromeRaster;
  compressionEligible?: boolean;
  preferCompression?: boolean;
  compressionHint?: "scan";
  gpuCompression?: PreparedRasterCompression;
  gpuPreparation?: PreparedRasterPixels;
  matrix: Float32Array;
  paintOrder?: number;
  pageIndex?: number;
}

function hasPreparedRasterCompression(source: RasterLayerSource, plan: RasterTilePlan,
  format?: RasterCompressionFormat | null): boolean {
  return !source.monochrome && !!source.gpuCompression && source.gpuCompression.format === format &&
    sameRasterTilePlan(source.gpuCompression.plan, plan) && source.gpuCompression.tiles.length === plan.tiles.length;
}

function hasPreparedRasterPixels(source: RasterLayerSource, plan: RasterTilePlan): boolean {
  return !!source.gpuPreparation && sameRasterTilePlan(source.gpuPreparation.plan, plan);
}

const WHOLE_RASTER_RECT = Float32Array.of(0, 0, 1, 1);
const ZERO_RASTER_SEAM = Float32Array.of(0, 0, 0, 0);

interface RasterStripBatchGpu {
  count: number;
  width: number;
  height: number;
  texture: WebGLTexture;
  buffer: WebGLBuffer;
  vao: WebGLVertexArrayObject;
}

interface RasterAtlasBatchGpu extends RasterStripBatchGpu {
  first: number;
}

interface RasterTextureBatchGeometryGpu {
  buffer: WebGLBuffer;
  vao: WebGLVertexArrayObject;
  instances: Float32Array;
}

const MAX_RASTER_TEXTURE_BATCH_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_RASTER_TEXTURE_BATCH_CACHE_ENTRIES = 512;

interface StrokeTextureSet {
  textureA: WebGLTexture;
  textureB: WebGLTexture;
  textureC: WebGLTexture;
  textureD: WebGLTexture;
  textureWidth: number;
  textureHeight: number;
  ownsTextures: boolean;
}

interface VectorLodGpuLevel extends StrokeTextureSet {
  visibleSegmentIdBuffer: WebGLBuffer;
  visibleSegmentIdsFloat: Float32Array;
}

interface InstanceRange {
  start: number;
  count: number;
}

/** @deprecated Use WebGlPdfRenderer. */
export { WebGlPdfRenderer as WebGlFloorplanRenderer };

export class WebGlPdfRenderer {
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly thumbnailMode: boolean;

  private readonly gl: WebGL2RenderingContext;

  private readonly segmentProgram: WebGLProgram;

  private readonly fillProgram: WebGLProgram;

  private readonly gradientFillProgram: WebGLProgram;

  private readonly gradientStrokeProgram: WebGLProgram;

  private readonly textProgram: WebGLProgram;

  private readonly vectorCompositeProgram: WebGLProgram | null;

  private readonly rasterProgram: WebGLProgram;

  private readonly pageBackgroundProgram: WebGLProgram;
  private readonly pageBackgroundUniforms: Readonly<Record<string, WebGLUniformLocation>>;
  private readonly pageBackgroundVao: WebGLVertexArrayObject;
  private readonly pageBackgroundBuffer: WebGLBuffer;

  private readonly highlightProgram: WebGLProgram | null;

  private readonly segmentVao: WebGLVertexArrayObject;

  private readonly fillVao: WebGLVertexArrayObject;

  private readonly gradientPaintVao: WebGLVertexArrayObject;

  private readonly textVao: WebGLVertexArrayObject;

  private readonly blitVao: WebGLVertexArrayObject;

  private readonly highlightOthersVao: WebGLVertexArrayObject | null;

  private readonly highlightCurrentVao: WebGLVertexArrayObject | null;

  private readonly highlightSelectionVao: WebGLVertexArrayObject | null;

  private readonly cornerBuffer: WebGLBuffer;

  private readonly allSegmentIdBuffer: WebGLBuffer;

  private readonly visibleSegmentIdBuffer: WebGLBuffer;

  private readonly allFillPathIdBuffer: WebGLBuffer;

  private readonly allTextInstanceIdBuffer: WebGLBuffer;

  /** Source-ordered exact/coarse selection used only while text LOD is active. */
  private readonly selectedTextInstanceIdBuffer: WebGLBuffer | null;

  private readonly highlightOthersBuffer: WebGLBuffer | null;

  private readonly highlightCurrentBuffer: WebGLBuffer | null;

  private readonly highlightSelectionBuffer: WebGLBuffer | null;

  private highlightOthersCount = 0;

  private highlightCurrentCount = 0;

  private highlightSelectionCount = 0;

  private readonly segmentTextureA: WebGLTexture;

  private readonly segmentTextureB: WebGLTexture;

  private readonly segmentTextureC: WebGLTexture;

  private readonly segmentTextureD: WebGLTexture;

  private readonly fillPathMetaTextureA: WebGLTexture;

  private readonly fillPathMetaTextureB: WebGLTexture;

  private readonly fillPathMetaTextureC: WebGLTexture;

  private readonly fillSegmentTextureA: WebGLTexture;

  private readonly fillSegmentTextureB: WebGLTexture;

  private readonly textInstanceTextureA: WebGLTexture;

  private readonly textInstanceTextureB: WebGLTexture;

  private readonly textInstanceTextureC: WebGLTexture;

  private readonly textGlyphMetaTextureA: WebGLTexture;

  private readonly textGlyphMetaTextureB: WebGLTexture;

  private readonly textGlyphRasterMetaTexture: WebGLTexture;

  private readonly textGlyphSegmentTextureA: WebGLTexture;

  private readonly textGlyphSegmentTextureB: WebGLTexture;

  private readonly textRasterAtlasTexture: WebGLTexture;

  private readonly pageBackgroundTexture: WebGLTexture;

  private readonly gradientMetaTextures: readonly WebGLTexture[];

  private readonly gradientLutTexture: WebGLTexture;

  private readonly gradientFillTextures: readonly WebGLTexture[];

  private readonly gradientStrokeTextures: readonly WebGLTexture[];

  private readonly gradientFillUniforms: Readonly<Record<string, WebGLUniformLocation>>;
  private gradientMeshProgram: WebGLProgram | null = null;
  private gradientMeshUniforms: Readonly<Record<string, WebGLUniformLocation>> = {};
  private gradientMeshBuffer: WebGLBuffer | null = null;
  private gradientMeshVao: WebGLVertexArrayObject | null = null;
  private gradientMeshRanges: Uint32Array = new Uint32Array(0);

  private readonly gradientStrokeUniforms: Readonly<Record<string, WebGLUniformLocation>>;

  private readonly uSegmentTexA: WebGLUniformLocation;

  private readonly uSegmentTexB: WebGLUniformLocation;

  private readonly uSegmentStyleTex: WebGLUniformLocation;

  private readonly uSegmentBoundsTex: WebGLUniformLocation;

  private readonly uSegmentTexSize: WebGLUniformLocation;

  private readonly uViewport: WebGLUniformLocation;

  private readonly uCameraCenter: WebGLUniformLocation;

  private readonly uZoom: WebGLUniformLocation;

  private readonly uAAScreenPx: WebGLUniformLocation;
  private readonly uMinimumStrokeWidthPx: WebGLUniformLocation;

  private readonly uUseLocalToClip: WebGLUniformLocation;

  private readonly uLocalToClip: WebGLUniformLocation;

  private readonly uLocalUnitsPerPixel: WebGLUniformLocation;

  private readonly uStrokeCurveEnabled: WebGLUniformLocation;

  private readonly uStrokeVectorOverride: WebGLUniformLocation;

  private readonly uFillPathMetaTexA: WebGLUniformLocation;

  private readonly uFillPathMetaTexB: WebGLUniformLocation;

  private readonly uFillPathMetaTexC: WebGLUniformLocation;

  private readonly uFillSegmentTexA: WebGLUniformLocation;

  private readonly uFillSegmentTexB: WebGLUniformLocation;

  private readonly uFillPathMetaTexSize: WebGLUniformLocation;

  private readonly uFillSegmentTexSize: WebGLUniformLocation;

  private readonly uFillViewport: WebGLUniformLocation;

  private readonly uFillCameraCenter: WebGLUniformLocation;

  private readonly uFillZoom: WebGLUniformLocation;

  private readonly uFillAAScreenPx: WebGLUniformLocation;
  private readonly uFillBandBase: WebGLUniformLocation;
  private readonly uFillCellHeaders: WebGLUniformLocation;
  private readonly uFillClipBoundsEnabled: WebGLUniformLocation;
  private readonly uFillClipBoundsTex: WebGLUniformLocation;
  private readonly uFillBandEntries: WebGLUniformLocation;
  /** Texel offsets of the band index inside the fill segment store; -1 when absent. */
  private fillBandBase = -1;
  private fillBandEntries = 0;
  /** Texel of path 0's cell header, or -1; the shaders take it plus one. */
  private fillCellBase = -1;

  private readonly uFillUseLocalToClip: WebGLUniformLocation;

  private readonly uFillLocalToClip: WebGLUniformLocation;

  private readonly uFillVectorOverride: WebGLUniformLocation;

  private readonly uTextInstanceTexA: WebGLUniformLocation;

  private readonly uTextInstanceTexB: WebGLUniformLocation;

  private readonly uTextInstanceTexC: WebGLUniformLocation;

  private readonly uTextGlyphMetaTexA: WebGLUniformLocation;

  private readonly uTextGlyphMetaTexB: WebGLUniformLocation;

  private readonly uTextGlyphRasterMetaTex: WebGLUniformLocation;

  private readonly uTextGlyphSegmentTexA: WebGLUniformLocation;

  private readonly uTextGlyphSegmentTexB: WebGLUniformLocation;

  private readonly uTextInstanceTexSize: WebGLUniformLocation;

  private readonly uTextGlyphMetaTexSize: WebGLUniformLocation;

  private readonly uTextGlyphSegmentTexSize: WebGLUniformLocation;

  private readonly uTextViewport: WebGLUniformLocation;

  private readonly uTextCameraCenter: WebGLUniformLocation;

  private readonly uTextZoom: WebGLUniformLocation;

  private readonly uTextAAScreenPx: WebGLUniformLocation;

  private readonly uTextUseLocalToClip: WebGLUniformLocation;

  private readonly uTextLocalToClip: WebGLUniformLocation;

  private readonly uTextCurveEnabled: WebGLUniformLocation;

  private readonly uTextRasterAtlasTex: WebGLUniformLocation;

  private readonly uTextRasterAtlasSize: WebGLUniformLocation;

  private readonly uTextVectorOnly: WebGLUniformLocation;

  private readonly uTextVectorOverride: WebGLUniformLocation;

  private readonly uVectorLayerTex: WebGLUniformLocation | null;

  private readonly uVectorLayerViewportPx: WebGLUniformLocation | null;

  private readonly uRasterTex: WebGLUniformLocation;
  private readonly uRasterMonoMips: WebGLUniformLocation;
  private readonly uRasterMonochrome: WebGLUniformLocation;
  private readonly uRasterOpaque: WebGLUniformLocation;
  private readonly uRasterMonoSize: WebGLUniformLocation;
  private readonly uRasterMonoColor0: WebGLUniformLocation;
  private readonly uRasterMonoColor1: WebGLUniformLocation;

  private readonly uRasterOpacity: WebGLUniformLocation;

  private readonly uRasterMatrixABCD: WebGLUniformLocation;

  private readonly uRasterMatrixEF: WebGLUniformLocation;
  private readonly uRasterQuad: WebGLUniformLocation;
  private readonly uRasterUv: WebGLUniformLocation;
  private readonly uRasterSeamBounds: WebGLUniformLocation;
  private readonly uRasterSeamGaps: WebGLUniformLocation;
  private readonly uRasterSeamMaxFootprint: WebGLUniformLocation;
  private rasterTileSeams = new Map<number, RasterTileSeamDescriptor>();

  private readonly uRasterViewport: WebGLUniformLocation;

  private readonly uRasterCameraCenter: WebGLUniformLocation;

  private readonly uRasterZoom: WebGLUniformLocation;

  private readonly uRasterUseLocalToClip: WebGLUniformLocation;

  private readonly uRasterLocalToClip: WebGLUniformLocation;

  private readonly uHighlightViewport: WebGLUniformLocation | null;

  private readonly uHighlightCameraCenter: WebGLUniformLocation | null;

  private readonly uHighlightZoom: WebGLUniformLocation | null;

  private readonly uHighlightUseLocalToClip: WebGLUniformLocation | null;

  private readonly uHighlightLocalToClip: WebGLUniformLocation | null;

  private readonly uHighlightBorderPx: WebGLUniformLocation | null;

  private readonly uHighlightMinSizePx: WebGLUniformLocation | null;

  private readonly uHighlightFillColor: WebGLUniformLocation | null;

  private readonly uHighlightBorderColor: WebGLUniformLocation | null;

  private multiplyPass: 0 | 1 | null = null;
  private readonly multiplyUniforms = new Map<WebGLProgram, WebGLUniformLocation | null>();
  private orderedRunCuller: VectorDrawRunCuller | null = null;
  private orderedCullingBounds: Bounds | null = null;
  private orderedRunsCulled = false;
  private vectorClipTexture: WebGLTexture | null = null;
  /** Compact uploaded headers for opt-in clip-work diagnostics; no edge copy. */
  private vectorClipHeaders: Float32Array | null = null;
  /** Per clip [minX, minY, maxX, maxY] intersected with its ancestors. */
  private vectorClipBounds: Float32Array = new Float32Array(0);
  private vectorClipBoundsTexture: WebGLTexture | null = null;
  private vectorClipStoreTexels = 0;
  private vectorClipTextureWidth = 1;
  private vectorClipPackingStats: VectorClipPackingStats | null = null;
  private vectorClipIndex = -1;
  private orderedBatches: VectorOrderedBatches | null = null;
  /** Per kind, canonical run indices sorted by their first primitive. */
  private runLookup: CanonicalRunLookup | null = null;
  private orderedInstanceBuffer: WebGLBuffer | null = null;
  private readonly paintOrdering: PaintOrdering;
  private mixedVectorBatchingEnabled = true;
  private mixedVectorBatchingUnavailable = false;
  private mixedVectorBatches: MixedVectorBatches | null = null;
  private fillCoverageMetadata: ReturnType<typeof vectorFillCoverageMetadata> | null = null;
  private fillDrawData: VectorFillDrawData | null = null;
  private mixedVectorGpu: { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation>;
    buffer: WebGLBuffer; vao: WebGLVertexArrayObject; revision: number } | null = null;
  private lastMixedVectorDrawFirst = 0;
  private readonly orderedUniformPrograms = new Set<WebGLProgram>();
  private readonly orderedTextureBindings: (WebGLTexture | null | undefined)[] = [];
  private readonly orderedDedicatedTextureUnits: boolean;
  private readonly fillClipBoundsUnit: number;
  private readonly orderedPaintUniformStates = new Map<WebGLProgram, number>();
  /** Per program, the clip sampler unit and clip index its uniforms hold. */
  private orderedClipStates?: Map<WebGLProgram, number>;
  /**
   * Set while a source-ordered frame draws. Every texture bound on the paint
   * units then goes through the binding cache, and uniforms that hold for the
   * whole frame are set once per program rather than once per draw.
   */
  private orderedStateActive = false;
  /** The unit folded paints read their soft mask from; -1 disables folding. */
  private readonly paintFoldUnit: number;
  /** Bound on the fold unit whenever no folded paint is drawing, so no surface stays there. */
  private paintFoldNeutralTexture: WebGLTexture | null = null;
  /**
   * The opacity, soft mask and mask weights (see `paintFoldMaskWeights`) of
   * the folded paint being drawn, if any.
   */
  private paintFold: { opacity: number; mask: WebGLTexture | null; weights: readonly number[]; gradient?: Float32Array } | null = null;
  /** Per program, the fold its uniforms hold; null is the neutral fold. */
  private paintFoldStates?: Map<WebGLProgram, WebGlPdfRenderer["paintFold"]>;
  private readonly paintFoldUniforms = new Map<WebGLProgram, [WebGLUniformLocation | null, WebGLUniformLocation | null, WebGLUniformLocation | null]>();
  private readonly orderedInstanceVaos = new Set<number>();
  private readonly vectorClipUniforms = new Map<WebGLProgram, [WebGLUniformLocation | null, WebGLUniformLocation | null]>();
  private scene: VectorScene | null = null;
  private readonly rasterLayerUpdates = new Map<number, RasterLayer>();
  private paintCompositor: WebGlPaintCompositor | null = null;
  private paintShapeOnly = false;
  private readonly paintShapeUniforms = new Map<WebGLProgram, WebGLUniformLocation | null>();
  private optionalContentVisibility: OptionalContentSnapshot | null = null;
  private scenePaintVisibility: ScenePaintVisibility | null = null;
  private primitiveColors: NativePrimitiveColors | null = null;
  private primitiveHighlights: WebGlPrimitiveHighlights | null = null;
  // Core programs already live on the renderer. These two normally belong to
  // scene resources, so keep only their idle programs between uses if requested.
  private retainPrograms = false;
  private retainedCompositorProgram: WebGLProgram | null = null;
  private retainedHighlightProgram: WebGLProgram | null = null;

  private grid: SpatialGrid | null = null;

  private sceneStats: SceneStats | null = null;

  private vectorLodMode: VectorLodMode = "auto";

  private vectorLodRuntime: VectorStrokeLodRuntime | null = null;

  private vectorLodLevels: VectorLodGpuLevel[] = [];

  private vectorLodStats: VectorStrokeLodStats | null = null;

  private allSegmentIds = new Float32Array(0);

  private visibleSegmentIds = new Float32Array(0);

  private allFillPathIds = new Float32Array(0);

  private allTextInstanceIds = new Float32Array(0);

  private textLodMode: TextLodMode = "auto";

  private textLodRuntime: TextLodRuntime | null = null;

  private orderedTextLod: OrderedTextLodSelection | null = null;
  /** Whether this frame's ordered text uses the LOD selection rather than exact glyphs. */
  private orderedTextLodActive = false;
  /** The canonical-order selection in selectedTextInstanceIdBuffer, by revision. */
  private canonicalTextLodUpload: { selection: OrderedTextLodSelection; revision: number } | null = null;

  private textLodGpuActive = false;

  private selectedTextInstanceIds = new Float32Array(0);

  private selectedTextInstanceCount = 0;

  private segmentMarks = new Uint32Array(0);

  private segmentMinX = new Float32Array(0);

  private segmentMinY = new Float32Array(0);

  private segmentMaxX = new Float32Array(0);

  private segmentMaxY = new Float32Array(0);

  private markToken = 1;

  private segmentCount = 0;

  private fillPathCount = 0;

  private textInstanceCount = 0;

  private rasterLayers: RasterLayerGpu[] = [];
  private rasterResolutionPlanner: RasterResolutionPlanner | null = null;
  private rasterResolutionView: RasterResolutionView | null = null;
  private rasterResolutionSources: RasterLayerSource[] | null = null;
  private rasterStagedBytes = 0;
  private rasterCompression: WebGlRasterCompression | null = null;
  private readonly rasterQuality: "display" | "source";

  private readonly rasterStripBatches = new Map<number, RasterStripBatchGpu>();

  private rasterStripProgram: { program: WebGLProgram; uniforms: Readonly<Record<string, WebGLUniformLocation>> } | null = null;

  private readonly rasterAtlasBatches = new Map<number, RasterAtlasBatchGpu>();

  private rasterAtlasProgram: { program: WebGLProgram; uniforms: Readonly<Record<string, WebGLUniformLocation>> } | null = null;

  private rasterTextureBatch: { program: WebGLProgram; uniforms: Readonly<Record<string, WebGLUniformLocation>>;
    buffer: WebGLBuffer; vao: WebGLVertexArrayObject } | null = null;

  private rasterTextureBatchUnavailable = false;

  private rasterTextureBatchInstances: Float32Array | null = null;
  /** Paint-position slots retain geometry only; textures and paint state stay live. */
  private rasterTextureBatchCache: (RasterTextureBatchGeometryGpu | undefined)[] = [];
  private rasterTextureBatchCacheBytes = 0;
  private rasterTextureBatchCacheCursor = 0;
  private rasterTextureBatchCacheUnavailable = false;
  /** Layer replacement drops its cached bounds; clip upload resets the cache. */
  private rasterTextureClipBounds = new WeakMap<RasterLayerGpu, Map<number, Float32Array>>();

  private rasterTextureResidencyEnabled = true;

  private gradientData: GradientSceneData | null = null;

  private orderedGradientPaintCommands: OrderedGradientPaintCommand[] = [];

  private gradientPaintRequiresDirectRendering = false;

  private gradientTextureWidth = 1;

  private gradientTextureHeight = 1;

  private gradientFillPathTextureWidth = 1;

  private gradientFillPathTextureHeight = 1;

  /** Texel offsets of the band index inside the gradient segment store; -1 when absent. */
  private gradientFillBandBase = -1;
  private gradientFillBandEntries = 0;
  /** Texel of path 0's cell header, or -1; the shader takes it plus one. */
  private gradientFillCellBase = -1;
  private gradientFillSegmentTextureWidth = 1;

  private gradientFillSegmentTextureHeight = 1;

  private gradientStrokeRunTextureWidth = 1;

  private gradientStrokeRunTextureHeight = 1;

  private gradientStrokeSegmentTextureWidth = 1;

  private gradientStrokeSegmentTextureHeight = 1;

  private pageRects: Float32Array<ArrayBufferLike> = new Float32Array(0);

  private pageTextRanges: Uint32Array<ArrayBufferLike> = new Uint32Array(0);

  private visiblePageRectIndices: Uint32Array<ArrayBufferLike> = new Uint32Array(0);

  private visiblePageRectCount = 0;
  private pageBackgroundSourceRects: Float32Array<ArrayBufferLike> | null = null;
  private pageBackgroundPageIndices = new Uint32Array(0);
  private pageBackgroundInstanceRects = new Float32Array(0);
  private pageBackgroundInstanceCount = 0;

  private visibleTextRanges: InstanceRange[] = [];

  private visibleSegmentCount = 0;

  private usingAllSegments = true;

  private segmentTextureWidth = 1;

  private segmentTextureHeight = 1;

  private fillPathMetaTextureWidth = 1;

  private fillPathMetaTextureHeight = 1;

  private fillSegmentTextureWidth = 1;

  private fillSegmentTextureHeight = 1;

  private textInstanceTextureWidth = 1;

  private textInstanceTextureHeight = 1;

  private textGlyphMetaTextureWidth = 1;

  private textGlyphMetaTextureHeight = 1;

  private textRasterAtlasWidth = 1;

  private textRasterAtlasHeight = 1;

  private textGlyphSegmentTextureWidth = 1;

  private textGlyphSegmentTextureHeight = 1;

  private needsVisibleSetUpdate = false;

  private rafHandle = 0;

  private frameListener: FrameListener | null = null;
  private magnificationListener: ((scale: number) => void) | null = null;
  setMagnificationListener(listener: ((scale: number) => void) | null): void {
    this.magnificationListener = listener;
  }

  private notifyMagnification(zoom: number): void {
    this.magnificationListener?.(canvasMagnification(this.canvas, zoom));
  }

  private frameDrawCalls = 0;

  private lastFillDrawFirst = 0;

  private lastGradientFillDrawIndex = 0;
  private performanceProfiler: RenderPerformanceProfiler | null = null;
  private interactionViewportProvider: (() => DOMRect | DOMRectReadOnly | null) | null = null;
  private externalFrameDriver = false;
  private presentedCameraCenterX = 0;
  private presentedCameraCenterY = 0;
  private presentedZoom = 1;
  private presentedFrameSerial = 0;

  private cameraCenterX = 0;

  private cameraCenterY = 0;

  private zoom = 1;

  private targetCameraCenterX = 0;

  private targetCameraCenterY = 0;

  private targetZoom = 1;

  private lastCameraAnimationTimeMs = 0;

  private hasZoomAnchor = false;

  private zoomAnchorClientX = 0;

  private zoomAnchorClientY = 0;

  private zoomAnchorWorldX = 0;

  private zoomAnchorWorldY = 0;

  private panVelocityWorldX = 0;

  private panVelocityWorldY = 0;

  private lastPanVelocityUpdateTimeMs = 0;

  private lastPanFrameCameraX = 0;

  private lastPanFrameCameraY = 0;

  private lastPanFrameTimeMs = 0;

  private minZoom = 0.01;

  private maxZoom = 4_096;

  private isPanInteracting = false;

  private vectorMinifyTexture: WebGLTexture | null = null;

  private vectorMinifyFramebuffer: WebGLFramebuffer | null = null;

  private vectorMinifyWidth = 0;

  private vectorMinifyHeight = 0;

  private vectorMinifyWarmupPending = false;

  private rasterRenderingEnabled = true;

  private fillRenderingEnabled = true;

  private strokeRenderingEnabled = true;

  private textRenderingEnabled = true;

  private strokeCurveEnabled = true;
  private minimumStrokeWidthPx = 0;

  private textVectorOnly = false;

  // Keep first loaded frame complete; enable culling once user actually pans/zooms.
  private hasCameraInteractionSinceSceneLoad = false;

  private pageBackgroundColor: [number, number, number, number] = [1, 1, 1, 1];

  private vectorOverrideColor: [number, number, number] = [0, 0, 0];

  private vectorOverrideOpacity = 0;
  private localToClipRenderingEnabled = false;
  private readonly localToClipMatrix = new Float32Array(16);
  private localUnitsPerPixel = 1;
  private isDisposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options: WebGlPdfRendererOptions = {}) {
    this.canvas = canvas;
    this.minimumStrokeWidthPx = normalizeMinimumStrokeWidth(options.minimumStrokeWidth);
    this.thumbnailMode = options.thumbnail === true;
    this.rasterQuality = options.rasterQuality ?? "display";
    if (this.thumbnailMode) {
      this.externalFrameDriver = true;
      this.vectorLodMode = "off";
      this.textLodMode = "off";
      this.textVectorOnly = true;
    }

    const context = canvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      stencil: false,
      alpha: this.thumbnailMode,
      premultipliedAlpha: this.thumbnailMode,
      powerPreference: "high-performance",
      preserveDrawingBuffer: options.preserveDrawingBuffer === true
    }) as WebGL2RenderingContext | null;

    if (!context) {
      throw new Error("WebGL2 is required for this proof-of-concept renderer.");
    }

    this.gl = context as WebGL2RenderingContext;
    this.paintOrdering = options.paintOrdering ?? "auto";
    this.mixedVectorBatchingEnabled = options.mixedVectorBatching !== false;
    // Separate sampler slots prevent stroke/fill/text switches from rebinding
    // one another's textures. Other rendering paths retain their existing slots.
    const textureUnits = context.getParameter(context.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number;
    this.orderedDedicatedTextureUnits = textureUnits >= 19;
    // Unit 26 sits above compositor units 19-25 and below the folded mask.
    // Smaller contexts share unit 14 with text, through the binding cache.
    this.fillClipBoundsUnit = textureUnits >= 27 ? 26 : 14;
    // Folded group chains need a mask unit that nothing else binds a surface to.
    this.paintFoldUnit = textureUnits > PAINT_FOLD_MASK_UNIT ? PAINT_FOLD_MASK_UNIT : -1;
    const foldable = (source: string, premultiplied: boolean): string =>
      this.paintFoldUnit >= 0 ? paintFoldFragmentGlsl(source, premultiplied) : source;

    this.segmentProgram = this.createProgram(VERTEX_SHADER_SOURCE, multiplyFragmentGlsl(FRAGMENT_SHADER_SOURCE, true));
    this.fillProgram = this.createProgram(FILL_VERTEX_SHADER_SOURCE,
      multiplyFragmentGlsl(foldable(FILL_FRAGMENT_SHADER_SOURCE, false), true));
    this.gradientFillProgram = this.createProgram(
      GRADIENT_FILL_VERTEX_SHADER_SOURCE,
      foldable(GRADIENT_FILL_FRAGMENT_SHADER_SOURCE, false)
    );
    this.gradientStrokeProgram = this.createProgram(
      GRADIENT_STROKE_VERTEX_SHADER_SOURCE,
      GRADIENT_STROKE_FRAGMENT_SHADER_SOURCE
    );
    this.textProgram = this.createProgram(TEXT_VERTEX_SHADER_SOURCE, multiplyFragmentGlsl(TEXT_FRAGMENT_SHADER_SOURCE, true));
    this.vectorCompositeProgram = this.thumbnailMode ? null : this.createProgram(BLIT_VERTEX_SHADER_SOURCE, VECTOR_COMPOSITE_FRAGMENT_SHADER_SOURCE);
    this.rasterProgram = this.createProgram(rasterTileSeamVertexGlsl(RASTER_VERTEX_SHADER_SOURCE),
      foldable(monochromeRasterFragmentGlsl(rasterTileSeamFragmentGlsl(RASTER_FRAGMENT_SHADER_SOURCE)), true));
    this.pageBackgroundProgram = this.createProgram(
      pagePlaceholderVertexGlsl(RASTER_VERTEX_SHADER_SOURCE).replace("#version 300 es", "#version 300 es\n#define INSTANCED_PAGE_BACKGROUNDS"),
      foldable(pagePlaceholderFragmentGlsl(RASTER_FRAGMENT_SHADER_SOURCE), true));
    this.pageBackgroundUniforms = this.mustGetUniformMap(this.pageBackgroundProgram, [
      "uRasterTex", "uRasterOpacity", "uViewport", "uCameraCenter", "uZoom", "uUseLocalToClip", "uLocalToClip", "uPagePlaceholderTime"
    ]);
    this.highlightProgram = this.thumbnailMode ? null : this.createProgram(HIGHLIGHT_VERTEX_SHADER_SOURCE, HIGHLIGHT_FRAGMENT_SHADER_SOURCE);

    this.segmentVao = this.createVertexArray();
    this.fillVao = this.createVertexArray();
    this.gradientPaintVao = this.createVertexArray();
    this.textVao = this.createVertexArray();
    this.blitVao = this.createVertexArray();
    this.pageBackgroundVao = this.createVertexArray();
    this.highlightOthersVao = this.thumbnailMode ? null : this.createVertexArray();
    this.highlightCurrentVao = this.thumbnailMode ? null : this.createVertexArray();
    this.highlightSelectionVao = this.thumbnailMode ? null : this.createVertexArray();

    this.cornerBuffer = this.mustCreateBuffer();
    this.pageBackgroundBuffer = this.mustCreateBuffer();
    this.allSegmentIdBuffer = this.mustCreateBuffer();
    this.visibleSegmentIdBuffer = this.mustCreateBuffer();
    this.allFillPathIdBuffer = this.mustCreateBuffer();
    this.allTextInstanceIdBuffer = this.mustCreateBuffer();
    this.selectedTextInstanceIdBuffer = this.thumbnailMode ? null : this.mustCreateBuffer();
    this.highlightOthersBuffer = this.thumbnailMode ? null : this.mustCreateBuffer();
    this.highlightCurrentBuffer = this.thumbnailMode ? null : this.mustCreateBuffer();
    this.highlightSelectionBuffer = this.thumbnailMode ? null : this.mustCreateBuffer();

    this.segmentTextureA = this.mustCreateTexture();
    this.segmentTextureB = this.mustCreateTexture();
    this.segmentTextureC = this.mustCreateTexture();
    this.segmentTextureD = this.mustCreateTexture();
    this.fillPathMetaTextureA = this.mustCreateTexture();
    this.fillPathMetaTextureB = this.mustCreateTexture();
    this.fillPathMetaTextureC = this.mustCreateTexture();
    this.fillSegmentTextureA = this.mustCreateTexture();
    this.fillSegmentTextureB = this.mustCreateTexture();
    this.textInstanceTextureA = this.mustCreateTexture();
    this.textInstanceTextureB = this.mustCreateTexture();
    this.textInstanceTextureC = this.mustCreateTexture();
    this.textGlyphMetaTextureA = this.mustCreateTexture();
    this.textGlyphMetaTextureB = this.mustCreateTexture();
    this.textGlyphRasterMetaTexture = this.mustCreateTexture();
    this.textGlyphSegmentTextureA = this.mustCreateTexture();
    this.textGlyphSegmentTextureB = this.mustCreateTexture();
    this.textRasterAtlasTexture = this.mustCreateTexture();
    this.pageBackgroundTexture = this.mustCreateTexture();
    this.gradientMetaTextures = Array.from({ length: 5 }, () => this.mustCreateTexture());
    this.gradientLutTexture = this.mustCreateTexture();
    this.gradientFillTextures = Array.from({ length: 6 }, () => this.mustCreateTexture());
    this.gradientStrokeTextures = Array.from({ length: 5 }, () => this.mustCreateTexture());

    this.gradientFillUniforms = this.mustGetUniformMap(this.gradientFillProgram, [
      "uPathMetaTexA",
      "uPathMetaTexB",
      "uPathMetaTexC",
      "uPaintMetaTex",
      "uPathMetaTexSize",
      "uSegmentTexA",
      "uSegmentTexB",
      "uSegmentTexSize",
      "uGradientMetaTexA",
      "uGradientMetaTexB",
      "uGradientMetaTexC",
      "uGradientMetaTexD",
      "uGradientMetaTexE",
      "uGradientLutTex",
      "uGradientMetaTexSize",
      "uGradientCount",
      "uViewport",
      "uCameraCenter",
      "uZoom",
      "uAAScreenPx",
      "uUseLocalToClip",
      "uLocalToClip",
      "uVectorOverride",
      "uPrimitiveOverride",
      "uBandBase",
      "uBandEntries",
      "uCellHeaders",
      "uClipBounds"
    ]);
    this.gradientStrokeUniforms = this.mustGetUniformMap(this.gradientStrokeProgram, [
      "uRunMetaTexA",
      "uEndpointsTex",
      "uPrimitiveMetaTex",
      "uPrimitiveBoundsTex",
      "uStylesTex",
      "uRunMetaTexSize",
      "uSegmentTexSize",
      "uGradientMetaTexA",
      "uGradientMetaTexB",
      "uGradientMetaTexC",
      "uGradientMetaTexD",
      "uGradientMetaTexE",
      "uGradientLutTex",
      "uGradientMetaTexSize",
      "uGradientCount",
      "uViewport",
      "uCameraCenter",
      "uZoom",
      "uAAScreenPx",
      "uUseLocalToClip",
      "uLocalToClip",
      "uLocalUnitsPerPixel",
      "uStrokeCurveEnabled",
      "uMinimumStrokeWidthPx",
      "uVectorOverride",
      "uPrimitiveOverride"
    ]);

    this.uSegmentTexA = this.mustGetUniformLocation(this.segmentProgram, "uSegmentTexA");
    this.uSegmentTexB = this.mustGetUniformLocation(this.segmentProgram, "uSegmentTexB");
    this.uSegmentStyleTex = this.mustGetUniformLocation(this.segmentProgram, "uSegmentStyleTex");
    this.uSegmentBoundsTex = this.mustGetUniformLocation(this.segmentProgram, "uSegmentBoundsTex");
    this.uSegmentTexSize = this.mustGetUniformLocation(this.segmentProgram, "uSegmentTexSize");
    this.uViewport = this.mustGetUniformLocation(this.segmentProgram, "uViewport");
    this.uCameraCenter = this.mustGetUniformLocation(this.segmentProgram, "uCameraCenter");
    this.uZoom = this.mustGetUniformLocation(this.segmentProgram, "uZoom");
    this.uAAScreenPx = this.mustGetUniformLocation(this.segmentProgram, "uAAScreenPx");
    this.uMinimumStrokeWidthPx = this.mustGetUniformLocation(this.segmentProgram, "uMinimumStrokeWidthPx");
    this.uUseLocalToClip = this.mustGetUniformLocation(this.segmentProgram, "uUseLocalToClip");
    this.uLocalToClip = this.mustGetUniformLocation(this.segmentProgram, "uLocalToClip");
    this.uLocalUnitsPerPixel = this.mustGetUniformLocation(this.segmentProgram, "uLocalUnitsPerPixel");
    this.uStrokeCurveEnabled = this.mustGetUniformLocation(this.segmentProgram, "uStrokeCurveEnabled");
    this.uStrokeVectorOverride = this.mustGetUniformLocation(this.segmentProgram, "uVectorOverride");

    this.uFillPathMetaTexA = this.mustGetUniformLocation(this.fillProgram, "uFillPathMetaTexA");
    this.uFillPathMetaTexB = this.mustGetUniformLocation(this.fillProgram, "uFillPathMetaTexB");
    this.uFillPathMetaTexC = this.mustGetUniformLocation(this.fillProgram, "uFillPathMetaTexC");
    this.uFillSegmentTexA = this.mustGetUniformLocation(this.fillProgram, "uFillSegmentTexA");
    this.uFillSegmentTexB = this.mustGetUniformLocation(this.fillProgram, "uFillSegmentTexB");
    this.uFillPathMetaTexSize = this.mustGetUniformLocation(this.fillProgram, "uFillPathMetaTexSize");
    this.uFillSegmentTexSize = this.mustGetUniformLocation(this.fillProgram, "uFillSegmentTexSize");
    this.uFillViewport = this.mustGetUniformLocation(this.fillProgram, "uViewport");
    this.uFillCameraCenter = this.mustGetUniformLocation(this.fillProgram, "uCameraCenter");
    this.uFillZoom = this.mustGetUniformLocation(this.fillProgram, "uZoom");
    this.uFillAAScreenPx = this.mustGetUniformLocation(this.fillProgram, "uFillAAScreenPx");
    this.uFillBandBase = this.mustGetUniformLocation(this.fillProgram, "uFillBandBase");
    this.uFillCellHeaders = this.mustGetUniformLocation(this.fillProgram, "uFillCellHeaders");
    this.uFillClipBoundsEnabled = this.mustGetUniformLocation(this.fillProgram, "uFillClipBoundsEnabled");
    this.uFillClipBoundsTex = this.mustGetUniformLocation(this.fillProgram, "uFillClipBoundsTex");
    this.uFillBandEntries = this.mustGetUniformLocation(this.fillProgram, "uFillBandEntries");
    this.uFillUseLocalToClip = this.mustGetUniformLocation(this.fillProgram, "uUseLocalToClip");
    this.uFillLocalToClip = this.mustGetUniformLocation(this.fillProgram, "uLocalToClip");
    this.uFillVectorOverride = this.mustGetUniformLocation(this.fillProgram, "uVectorOverride");

    this.uTextInstanceTexA = this.mustGetUniformLocation(this.textProgram, "uTextInstanceTexA");
    this.uTextInstanceTexB = this.mustGetUniformLocation(this.textProgram, "uTextInstanceTexB");
    this.uTextInstanceTexC = this.mustGetUniformLocation(this.textProgram, "uTextInstanceTexC");
    this.uTextGlyphMetaTexA = this.mustGetUniformLocation(this.textProgram, "uTextGlyphMetaTexA");
    this.uTextGlyphMetaTexB = this.mustGetUniformLocation(this.textProgram, "uTextGlyphMetaTexB");
    this.uTextGlyphRasterMetaTex = this.mustGetUniformLocation(this.textProgram, "uTextGlyphRasterMetaTex");
    this.uTextGlyphSegmentTexA = this.mustGetUniformLocation(this.textProgram, "uTextGlyphSegmentTexA");
    this.uTextGlyphSegmentTexB = this.mustGetUniformLocation(this.textProgram, "uTextGlyphSegmentTexB");
    this.uTextInstanceTexSize = this.mustGetUniformLocation(this.textProgram, "uTextInstanceTexSize");
    this.uTextGlyphMetaTexSize = this.mustGetUniformLocation(this.textProgram, "uTextGlyphMetaTexSize");
    this.uTextGlyphSegmentTexSize = this.mustGetUniformLocation(this.textProgram, "uTextGlyphSegmentTexSize");
    this.uTextViewport = this.mustGetUniformLocation(this.textProgram, "uViewport");
    this.uTextCameraCenter = this.mustGetUniformLocation(this.textProgram, "uCameraCenter");
    this.uTextZoom = this.mustGetUniformLocation(this.textProgram, "uZoom");
    this.uTextAAScreenPx = this.mustGetUniformLocation(this.textProgram, "uTextAAScreenPx");
    this.uTextUseLocalToClip = this.mustGetUniformLocation(this.textProgram, "uUseLocalToClip");
    this.uTextLocalToClip = this.mustGetUniformLocation(this.textProgram, "uLocalToClip");
    this.uTextCurveEnabled = this.mustGetUniformLocation(this.textProgram, "uTextCurveEnabled");
    this.uTextRasterAtlasTex = this.mustGetUniformLocation(this.textProgram, "uTextRasterAtlasTex");
    this.uTextRasterAtlasSize = this.mustGetUniformLocation(this.textProgram, "uTextRasterAtlasSize");
    this.uTextVectorOnly = this.mustGetUniformLocation(this.textProgram, "uTextVectorOnly");
    this.uTextVectorOverride = this.mustGetUniformLocation(this.textProgram, "uVectorOverride");


    this.uVectorLayerTex = this.vectorCompositeProgram ? this.mustGetUniformLocation(this.vectorCompositeProgram, "uVectorLayerTex") : null;
    this.uVectorLayerViewportPx = this.vectorCompositeProgram ? this.mustGetUniformLocation(this.vectorCompositeProgram, "uViewportPx") : null;

    this.uRasterTex = this.mustGetUniformLocation(this.rasterProgram, "uRasterTex");
    this.uRasterMonoMips = this.mustGetUniformLocation(this.rasterProgram, "uRasterMonoMips");
    this.uRasterMonochrome = this.mustGetUniformLocation(this.rasterProgram, "uRasterMonochrome");
    this.uRasterOpaque = this.mustGetUniformLocation(this.rasterProgram, "uRasterOpaque");
    this.uRasterMonoSize = this.mustGetUniformLocation(this.rasterProgram, "uRasterMonoSize");
    this.uRasterMonoColor0 = this.mustGetUniformLocation(this.rasterProgram, "uRasterMonoColor0");
    this.uRasterMonoColor1 = this.mustGetUniformLocation(this.rasterProgram, "uRasterMonoColor1");
    this.uRasterOpacity = this.mustGetUniformLocation(this.rasterProgram, "uRasterOpacity");
    this.uRasterMatrixABCD = this.mustGetUniformLocation(this.rasterProgram, "uRasterMatrixABCD");
    this.uRasterMatrixEF = this.mustGetUniformLocation(this.rasterProgram, "uRasterMatrixEF");
    this.uRasterQuad = this.mustGetUniformLocation(this.rasterProgram, "uRasterQuad");
    this.uRasterUv = this.mustGetUniformLocation(this.rasterProgram, "uRasterUv");
    this.uRasterSeamBounds = this.mustGetUniformLocation(this.rasterProgram, "uRasterSeamBounds");
    this.uRasterSeamGaps = this.mustGetUniformLocation(this.rasterProgram, "uRasterSeamGaps");
    this.uRasterSeamMaxFootprint = this.mustGetUniformLocation(this.rasterProgram, "uRasterSeamMaxFootprint");
    this.uRasterViewport = this.mustGetUniformLocation(this.rasterProgram, "uViewport");
    this.uRasterCameraCenter = this.mustGetUniformLocation(this.rasterProgram, "uCameraCenter");
    this.uRasterZoom = this.mustGetUniformLocation(this.rasterProgram, "uZoom");
    this.uRasterUseLocalToClip = this.mustGetUniformLocation(this.rasterProgram, "uUseLocalToClip");
    this.uRasterLocalToClip = this.mustGetUniformLocation(this.rasterProgram, "uLocalToClip");

    this.uHighlightViewport = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uViewport") : null;
    this.uHighlightCameraCenter = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uCameraCenter") : null;
    this.uHighlightZoom = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uZoom") : null;
    this.uHighlightUseLocalToClip = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uUseLocalToClip") : null;
    this.uHighlightLocalToClip = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uLocalToClip") : null;
    this.uHighlightBorderPx = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uBorderPx") : null;
    this.uHighlightMinSizePx = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uMinSizePx") : null;
    this.uHighlightFillColor = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uFillColor") : null;
    this.uHighlightBorderColor = this.highlightProgram ? this.mustGetUniformLocation(this.highlightProgram, "uBorderColor") : null;

    if (this.paintFoldUnit >= 0) this.initializePaintFold();
    this.initializeGeometry();
    this.initializeState();
    this.uploadPageBackgroundTexture();
  }

  setFrameListener(listener: FrameListener | null): void {
    this.frameListener = listener;
  }

  /** Opt-in diagnostics; allocates nothing until requested by the host. */
  getPerformanceProfiler(): RenderPerformanceProfiler {
    if (this.isDisposed) throw new Error("Cannot profile a disposed renderer.");
    return this.performanceProfiler ??= new RenderPerformanceProfiler({ gl: this.gl,
      describeProgram: program => this.describeProgram(program),
      describeDraw: (program, instances) => this.describeDrawSource(program, instances) });
  }

  /** Canonical IDs are copied only for individually timed GPU draws. */
  private describeDrawSource(program: WebGLProgram | null, instances: number): GpuOperationSource | undefined {
    if (!program) return undefined;
    if (program === this.mixedVectorGpu?.program && this.mixedVectorBatches) {
      const first = this.lastMixedVectorDrawFirst, data = this.mixedVectorBatches.floatInstances;
      const ids: number[] = [], clips: number[] = [], kinds: ("stroke" | "fill")[] = [];
      for (let index = first; index < first + Math.min(instances, 32); index++) {
        const id = data[index * 3], fill = data[index * 3 + 2] === 1;
        ids.push(fill && this.fillDrawData && id >= this.fillDrawData.canonicalCount
          ? this.fillDrawData.origins[id - this.fillDrawData.canonicalCount] : id);
        clips.push(data[index * 3 + 1] - 1);
        kinds.push(fill ? "fill" : "stroke");
      }
      return { kind: "mixed-vector", first, indirect: true, ids, clips, kinds, truncated: instances > ids.length };
    }
    if (program === this.gradientFillProgram || program === this.gradientMeshProgram) {
      return { kind: "gradient-fill", first: this.lastGradientFillDrawIndex, indirect: false,
        ids: [this.lastGradientFillDrawIndex], clips: [this.vectorClipIndex], truncated: false };
    }
    if (program !== this.fillProgram) return undefined;
    const first = this.lastFillDrawFirst, indirect = this.vectorClipIndex === -2;
    const ids: number[] = [], clips: number[] = [], selected = this.orderedBatches?.uintInstances;
    if (indirect && !selected) return undefined;
    for (let index = 0; index < Math.min(instances, 32); index++) {
      const id = indirect ? selected![(first + index) * 2] : first + index;
      ids.push(this.fillDrawData && id >= this.fillDrawData.canonicalCount
        ? this.fillDrawData.origins[id - this.fillDrawData.canonicalCount] : id);
      clips.push(indirect ? selected![(first + index) * 2 + 1] - 1 : this.vectorClipIndex);
    }
    return { kind: "fill", first, indirect, ids, clips, truncated: instances > ids.length };
  }

  /** Names a program in GPU operation timings; composite passes by their kind. */
  private describeProgram(program: WebGLProgram | null): string | null {
    if (!program) return null;
    const compositor = this.paintCompositor;
    if (compositor && program === compositor.program) return `composite:${compositor.lastPassName}`;
    const names: [WebGLProgram | null | undefined, string][] = [
      [this.segmentProgram, "stroke"], [this.fillProgram, "fill"], [this.gradientFillProgram, "gradientFill"],
      [this.mixedVectorGpu?.program, "mixedVector"],
      [this.gradientMeshProgram, "gradientMesh"], [this.gradientStrokeProgram, "gradientStroke"],
      [this.textProgram, "text"], [this.rasterProgram, "raster"], [this.rasterStripProgram?.program, "rasterStrip"],
      [this.rasterAtlasProgram?.program, "rasterAtlas"],
      [this.rasterRepeatProgram?.program, "rasterRepeat"],
      [this.rasterTextureBatch?.program, "rasterTextureBatch"],
      [this.pageBackgroundProgram, "pageBackground"], [this.vectorCompositeProgram, "vectorComposite"], [this.highlightProgram, "highlight"]];
    return names.find(([candidate]) => candidate === program)?.[1] ?? null;
  }

  private emitFrameStats(stats: DrawStats): void {
    stats.drawCalls = this.frameDrawCalls;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    profile?.beginSection("viewerCallback");
    try { this.frameListener?.(stats); }
    finally { profile?.endSection("viewerCallback"); }
  }

  setExternalFrameDriver(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.externalFrameDriver === nextEnabled) {
      return;
    }

    this.externalFrameDriver = nextEnabled;
    if (this.externalFrameDriver && this.rafHandle !== 0) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
  }

  renderExternalFrame(timestamp: number = performance.now()): void {
    this.render(timestamp);
  }

  /** @internal One static page, without camera animation, LOD selection or overlays. */
  renderThumbnailFrame(bounds: Bounds, width: number, height: number, signal?: AbortSignal,
    onTiming?: (stage: "draw" | "readback", durationMs: number) => void): Uint8Array<ArrayBuffer> {
    signal?.throwIfAborted();
    if (!this.thumbnailMode || this.isDisposed || !this.scene) throw new Error("A live thumbnail renderer and scene are required.");
    const pageWidth = bounds.maxX - bounds.minX, pageHeight = bounds.maxY - bounds.minY;
    if (![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite) ||
        !(pageWidth > 0) || !(pageHeight > 0) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
      throw new RangeError("Invalid thumbnail viewport.");
    }
    if (this.canvas.width !== width || this.canvas.height !== height) throw new Error("Thumbnail backing dimensions must be set before uploading the scene.");
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error("The thumbnail WebGL context was lost.");
    if (gl.drawingBufferWidth < width || gl.drawingBufferHeight < height) throw new RangeError("The GPU cannot allocate the requested thumbnail dimensions.");
    const drawStarted = performance.now();
    const zoom = Math.min(width / pageWidth, height / pageHeight);
    this.cameraCenterX = (bounds.minX + bounds.maxX) / 2;
    this.cameraCenterY = (bounds.minY + bounds.maxY) / 2;
    this.zoom = zoom;
    this.localToClipRenderingEnabled = false;
    this.orderedCullingBounds = null;
    this.frameDrawCalls = 0;
    this.setAllPagesAndTextVisible();
    this.visibleSegmentCount = this.segmentCount;
    this.usingAllSegments = true;
    this.ensureRenderState();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.scene.drawRuns) throw new Error("Thumbnail scenes require ordered paint runs.");
    this.drawSourceOrderedContent(width, height, this.cameraCenterX, this.cameraCenterY, zoom);
    onTiming?.("draw", performance.now() - drawStarted);
    signal?.throwIfAborted();
    const readbackStarted = performance.now();
    const rgba = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    if (gl.isContextLost()) throw new Error("The thumbnail WebGL context was lost during rendering.");
    // GL stores accumulated premultiplied color. Public pixels use straight
    // alpha and top-to-bottom rows, independently of canvas presentation.
    const rowBytes = width * 4;
    for (let y = 0; y < Math.ceil(height / 2); y++) {
      signal?.throwIfAborted();
      const opposite = height - y - 1;
      for (let x = 0; x < rowBytes; x++) {
        const first = y * rowBytes + x, last = opposite * rowBytes + x;
        const value = rgba[first]; rgba[first] = rgba[last]; rgba[last] = value;
      }
    }
    for (let row = 0; row < height; row++) {
      signal?.throwIfAborted();
      for (let offset = row * rowBytes; offset < (row + 1) * rowBytes; offset += 4) {
        const alpha = rgba[offset + 3];
        for (let channel = 0; channel < 3; channel++) rgba[offset + channel] = alpha > 0
          ? Math.min(255, Math.round(rgba[offset + channel] * 255 / alpha)) : 0;
      }
    }
    onTiming?.("readback", performance.now() - readbackStarted);
    return rgba;
  }

  renderProjectedFrame(options: ProjectedFrameOptions): DrawStats {
    this.frameDrawCalls = 0;
    const viewportWidth = Math.max(1, Math.round(options.viewportWidth));
    const viewportHeight = Math.max(1, Math.round(options.viewportHeight));
    const localUnitsPerPixel = Math.max(1e-9, Number(options.localUnitsPerPixel));
    if (options.localToClip.length < 16) {
      return {
        drawCalls: 0,
        renderedSegments: 0,
        totalSegments: this.segmentCount,
        usedCulling: false,
        zoom: 1 / localUnitsPerPixel
      };
    }

    for (let i = 0; i < 16; i += 1) {
      const value = Number(options.localToClip[i]);
      if (!Number.isFinite(value)) {
        return {
          drawCalls: 0,
          renderedSegments: 0,
          totalSegments: this.segmentCount,
          usedCulling: false,
          zoom: 1 / localUnitsPerPixel
        };
      }
      this.localToClipMatrix[i] = value;
    }
    this.localUnitsPerPixel = localUnitsPerPixel;
    this.localToClipRenderingEnabled = true;
    this.orderedCullingBounds = options.cullingBounds ?? null;

    const gl = this.gl;
    this.ensureRenderState();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, viewportWidth, viewportHeight);
    gl.clearColor(CLEAR_COLOR_R, CLEAR_COLOR_G, CLEAR_COLOR_B, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (options.cullingBounds) {
      this.updateVisibleSetForBounds(options.cullingBounds, localUnitsPerPixel, viewportWidth, viewportHeight);
    } else {
      this.setAllPagesAndTextVisible();
      if (this.vectorLodRuntime) {
        this.updateVectorLodVisibleSet(
          { cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: 1 / localUnitsPerPixel },
          { width: viewportWidth, height: viewportHeight },
          null,
          localUnitsPerPixel
        );
      } else {
        this.usingAllSegments = true;
        this.visibleSegmentCount = this.segmentCount;
      }
    }

    let renderedSegments: number;
    if (this.scene?.drawRuns) {
      renderedSegments = this.drawSourceOrderedContent(viewportWidth, viewportHeight,
        this.cameraCenterX, this.cameraCenterY, 1 / localUnitsPerPixel);
    } else {
      this.drawOrderedGradientPaint(
        viewportWidth,
        viewportHeight,
        this.cameraCenterX,
        this.cameraCenterY,
        1 / localUnitsPerPixel
      );
      if (this.fillRenderingEnabled) {
        this.drawFilledPaths(viewportWidth, viewportHeight, this.cameraCenterX, this.cameraCenterY, 1 / localUnitsPerPixel);
      }
      renderedSegments = this.strokeRenderingEnabled
        ? this.drawVisibleSegments(viewportWidth, viewportHeight, this.cameraCenterX, this.cameraCenterY, 1 / localUnitsPerPixel)
        : 0;
      if (this.textRenderingEnabled) {
        this.drawTextInstances(viewportWidth, viewportHeight, this.cameraCenterX, this.cameraCenterY, 1 / localUnitsPerPixel);
      }
    }
    this.drawSearchHighlights(viewportWidth, viewportHeight, this.cameraCenterX, this.cameraCenterY, 1 / localUnitsPerPixel);

    this.localToClipRenderingEnabled = false;
    this.orderedCullingBounds = null;
    gl.bindVertexArray(null);
    this.presentedFrameSerial += 1;

    const stats = {
      drawCalls: this.frameDrawCalls,
      renderedSegments,
      totalSegments: this.segmentCount,
      redundantSegments: this.getRedundantSegmentCount(),
      paintOrderApproximated: this.isPaintOrderApproximated(),
      usedCulling: this.scene?.drawRuns ? this.orderedRunsCulled : !this.usingAllSegments,
      zoom: 1 / localUnitsPerPixel
    };
    this.notifyMagnification(stats.zoom);
    this.frameListener?.(stats);
    return stats;
  }

  setVectorLodMode(mode: VectorLodMode): void {
    const nextMode: VectorLodMode = mode === "off" || mode === "force" ? mode : "auto";
    if (this.vectorLodMode === nextMode) {
      return;
    }
    this.vectorLodMode = nextMode;
    if (this.scene) {
      this.destroyVectorLodResources();
      const vectorLodActive = this.rebuildVectorLod(this.scene);
      this.grid = !vectorLodActive && !this.scene.drawRuns && this.segmentCount > 0 ? buildSpatialGrid(this.scene) : null;
      this.destroyVectorMinifyResources();
      this.needsVisibleSetUpdate = true;
      this.requestFrame();
    }
    if (this.primitiveColors) this.setPrimitiveColorUpdates(this.primitiveColors.updates());
  }

  getVectorStrokeLodStats(): VectorStrokeLodStats | null {
    return this.vectorLodStats ? { ...this.vectorLodStats, activeLevels: this.vectorLodStats.activeLevels.map((level) => ({ ...level })) } : null;
  }

  setTextLodMode(mode: TextLodMode): void {
    const nextMode: TextLodMode = mode === "off" ? "off" : "auto";
    if (this.textLodMode === nextMode) {
      return;
    }
    this.textLodMode = nextMode;
    if (nextMode === "auto" && this.scene && !this.textLodGpuActive) {
      this.setScene(this.scene);
      return;
    }
    this.textLodRuntime?.setMode(this.primitiveColors?.has("text") ? "off" : nextMode);
    this.selectedTextInstanceCount = 0;
    this.destroyVectorMinifyResources();
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  getTextLodStats(): TextLodStats | null {
    return this.textLodRuntime?.getStats() ?? null;
  }

  setMinimumStrokeWidth(width: number | boolean): void {
    const next = normalizeMinimumStrokeWidth(width);
    if (this.minimumStrokeWidthPx === next) return;
    this.minimumStrokeWidthPx = next;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  /** Internal supersampling must preserve the floor in final canvas pixels. */
  private minimumStrokeWidthPixels(zoom: number): number {
    return this.minimumStrokeWidthPx * Math.max(1, zoom / Math.max(this.zoom, 1e-12));
  }

  setStrokeCurveEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.strokeCurveEnabled === nextEnabled) {
      return;
    }
    this.strokeCurveEnabled = nextEnabled;
    this.requestFrame();
  }

  setRasterRenderingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.rasterRenderingEnabled === nextEnabled) {
      return;
    }
    this.rasterRenderingEnabled = nextEnabled;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  /**
   * Controls whether native raster textures occupy GPU memory independently
   * from whether raster paint is visible in native frames.
   */
  setRasterTextureResidency(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.rasterTextureResidencyEnabled === nextEnabled || this.isDisposed) {
      return;
    }
    this.rasterTextureResidencyEnabled = nextEnabled;
    if (nextEnabled) {
      if (this.scene) {
        try {
          this.uploadRasterLayers(this.scene);
        } catch (error) {
          this.rasterTextureResidencyEnabled = false;
          this.destroyRasterLayerTextures();
          throw error;
        }
      }
    } else {
      this.destroyRasterLayerTextures();
    }
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  setStrokeRenderingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.strokeRenderingEnabled === nextEnabled) {
      return;
    }
    this.strokeRenderingEnabled = nextEnabled;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  /** Allows the ordinary and mixed shaders to be compared on the same view. */
  setMixedVectorBatchingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.mixedVectorBatchingEnabled === nextEnabled || this.isDisposed) return;
    this.mixedVectorBatchingEnabled = nextEnabled;
    this.requestFrame();
  }

  getMixedVectorBatchingEnabled(): boolean { return this.mixedVectorBatchingEnabled; }

  getFillRenderingEnabled(): boolean { return this.fillRenderingEnabled; }
  getStrokeRenderingEnabled(): boolean { return this.strokeRenderingEnabled; }

  setFillRenderingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.fillRenderingEnabled === nextEnabled) {
      return;
    }
    this.fillRenderingEnabled = nextEnabled;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  setTextRenderingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.textRenderingEnabled === nextEnabled) {
      return;
    }
    this.textRenderingEnabled = nextEnabled;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  setTextVectorOnly(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.textVectorOnly === nextEnabled) {
      return;
    }
    this.textVectorOnly = nextEnabled;
    if (this.textVectorOnly) {
      this.destroyVectorMinifyResources();
    }
    this.requestFrame();
  }

  setPageBackgroundColor(red: number, green: number, blue: number, alpha: number): void {
    const nextRed = clamp(red, 0, 1);
    const nextGreen = clamp(green, 0, 1);
    const nextBlue = clamp(blue, 0, 1);
    const nextAlpha = clamp(alpha, 0, 1);

    const prev = this.pageBackgroundColor;
    if (
      Math.abs(prev[0] - nextRed) <= 1e-6 &&
      Math.abs(prev[1] - nextGreen) <= 1e-6 &&
      Math.abs(prev[2] - nextBlue) <= 1e-6 &&
      Math.abs(prev[3] - nextAlpha) <= 1e-6
    ) {
      return;
    }

    this.pageBackgroundColor = [nextRed, nextGreen, nextBlue, nextAlpha];
    this.uploadPageBackgroundTexture();
    this.requestFrame();
  }

  setProgramRetention(enabled: boolean): void {
    this.retainPrograms = enabled;
    if (enabled) return;
    if (this.retainedCompositorProgram) this.gl.deleteProgram(this.retainedCompositorProgram);
    if (this.retainedHighlightProgram) this.gl.deleteProgram(this.retainedHighlightProgram);
    this.retainedCompositorProgram = this.retainedHighlightProgram = null;
  }

  private releasePrimitiveHighlights(): void {
    if (!this.primitiveHighlights) return;
    this.retainedHighlightProgram = this.primitiveHighlights.dispose(this.retainPrograms);
    this.primitiveHighlights = null;
  }

  setPrimitiveHighlights(highlights: PrimitiveHighlightSet | null): void {
    if (this.isDisposed) return;
    if (!highlights?.count) {
      this.releasePrimitiveHighlights();
      this.requestFrame();
      return;
    }
    if (!this.primitiveHighlights) {
      const program = this.retainedHighlightProgram;
      this.retainedHighlightProgram = null;
      this.primitiveHighlights = new WebGlPrimitiveHighlights(this.gl, (vertex, fragment) => program ?? this.createProgram(vertex, fragment));
    }
    this.primitiveHighlights?.set(highlights);
    this.requestFrame();
  }

  setPrimitiveColorUpdates(updates: readonly PrimitiveColorUpdate[]): void {
    if (this.isDisposed || updates.length === 0) return;
    if (!this.scene) throw new Error("Cannot apply primitive colors before uploading a scene.");
    this.primitiveColors ??= new NativePrimitiveColors(this.scene);
    const canonicalPatches = this.primitiveColors.update(updates);
    const patches = this.fillDrawData ? fillDrawColorTexels(this.fillDrawData, canonicalPatches) : canonicalPatches;
    const coverage = this.fillCoverageMetadata;
    if (coverage) for (const patch of patches) {
      const metadata = patch.kind === "fillB" ? coverage.pathMetaB : patch.kind === "fillC" ? coverage.pathMetaC : null;
      if (metadata) { patch.pixels[0] = metadata[patch.index * 4]; patch.pixels[1] = metadata[patch.index * 4 + 1]; }
    }
    const widths = { stroke: this.segmentTextureWidth, fillB: this.fillPathMetaTextureWidth,
      fillC: this.fillPathMetaTextureWidth, text: this.textInstanceTextureWidth };
    const rows = coalescePrimitiveColorTexels(patches, widths);
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    for (const patch of rows) {
      const texture = patch.kind === "stroke" ? this.segmentTextureC
        : patch.kind === "fillB" ? this.fillPathMetaTextureB
        : patch.kind === "fillC" ? this.fillPathMetaTextureC : this.textInstanceTextureC;
      const width = widths[patch.kind];
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, patch.index % width, Math.floor(patch.index / width),
        patch.count, 1, gl.RGBA, patch.pixels instanceof Uint8Array ? gl.UNSIGNED_BYTE : gl.FLOAT, patch.pixels);
    }
    const combined = this.orderedBatches ? this.vectorLodLevels[0] : undefined;
    if (combined?.ownsTextures) {
      const strokeRows = coalescePrimitiveColorTexels(patches.filter(patch => patch.kind === "stroke"),
        { ...widths, stroke: combined.textureWidth });
      gl.bindTexture(gl.TEXTURE_2D, combined.textureC);
      for (const patch of strokeRows) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, patch.index % combined.textureWidth, Math.floor(patch.index / combined.textureWidth),
          patch.count, 1, gl.RGBA, gl.FLOAT, patch.pixels);
      }
    }
    this.vectorLodRuntime?.setForceExact(this.primitiveColors.has("stroke"));
    this.textLodRuntime?.setMode(this.primitiveColors.has("text") ? "off" : this.textLodMode);
    this.selectedTextInstanceCount = 0;
    this.orderedBatches?.setColorCommutationEnabled(!this.primitiveColors.has("stroke") &&
      !this.primitiveColors.has("fill") && !this.primitiveColors.has("text"));
    this.orderedBatches?.invalidate();
    this.destroyVectorMinifyResources();
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  setVectorColorOverride(red: number, green: number, blue: number, opacity: number): void {
    const nextRed = clamp(red, 0, 1);
    const nextGreen = clamp(green, 0, 1);
    const nextBlue = clamp(blue, 0, 1);
    const nextOpacity = clamp(opacity, 0, 1);

    const prevColor = this.vectorOverrideColor;
    if (
      Math.abs(prevColor[0] - nextRed) <= 1e-6 &&
      Math.abs(prevColor[1] - nextGreen) <= 1e-6 &&
      Math.abs(prevColor[2] - nextBlue) <= 1e-6 &&
      Math.abs(this.vectorOverrideOpacity - nextOpacity) <= 1e-6
    ) {
      return;
    }

    this.vectorOverrideColor = [nextRed, nextGreen, nextBlue];
    this.vectorOverrideOpacity = nextOpacity;
    this.orderedBatches?.setBlackDarkenSourceOverEnabled(nextOpacity === 0 ||
      (nextRed === 0 && nextGreen === 0 && nextBlue === 0));
    this.requestFrame();
  }

  getVectorColorOverride(): readonly [number, number, number, number] {
    return [...this.vectorOverrideColor, this.vectorOverrideOpacity];
  }

  setInteractionViewportProvider(
    provider: (() => DOMRect | DOMRectReadOnly | null) | null
  ): void {
    this.interactionViewportProvider = provider;
  }

  beginPanInteraction(): void {
    this.hasCameraInteractionSinceSceneLoad = true;
    this.syncCameraTargetsToCurrent();
    this.panVelocityWorldX = 0;
    this.panVelocityWorldY = 0;
    this.lastPanVelocityUpdateTimeMs = 0;
    this.lastPanFrameCameraX = this.cameraCenterX;
    this.lastPanFrameCameraY = this.cameraCenterY;
    this.lastPanFrameTimeMs = 0;
    this.isPanInteracting = true;
  }

  endPanInteraction(): void {
    this.isPanInteracting = false;
    const now = performance.now();
    const velocityIsFresh =
      this.lastPanVelocityUpdateTimeMs > 0 &&
      now - this.lastPanVelocityUpdateTimeMs <= PAN_INERTIA_VELOCITY_STALE_MS;
    const speed = velocityIsFresh ? Math.hypot(this.panVelocityWorldX, this.panVelocityWorldY) : 0;
    if (Number.isFinite(speed) && speed >= PAN_INERTIA_MIN_SPEED_WORLD_PER_SEC) {
      this.targetCameraCenterX = this.cameraCenterX + this.panVelocityWorldX / CAMERA_DAMPING_POSITION_RATE;
      this.targetCameraCenterY = this.cameraCenterY + this.panVelocityWorldY / CAMERA_DAMPING_POSITION_RATE;
      this.lastCameraAnimationTimeMs = 0;
    } else {
      this.targetCameraCenterX = this.cameraCenterX;
      this.targetCameraCenterY = this.cameraCenterY;
    }
    this.panVelocityWorldX = 0;
    this.panVelocityWorldY = 0;
    this.lastPanVelocityUpdateTimeMs = 0;
    this.lastPanFrameTimeMs = 0;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  resize(): void {
    if (!("clientWidth" in this.canvas)) return;
    const devicePixelRatio = window.devicePixelRatio || 1;
    const nextWidth = Math.max(1, Math.floor(this.canvas.clientWidth * devicePixelRatio));
    const nextHeight = Math.max(1, Math.floor(this.canvas.clientHeight * devicePixelRatio));

    if (this.canvas.width === nextWidth && this.canvas.height === nextHeight) {
      return;
    }

    this.canvas.width = nextWidth;
    this.canvas.height = nextHeight;
    this.destroyVectorMinifyResources();
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  getRasterLayerUpdates(): ReadonlyMap<number, RasterLayer> { return this.rasterLayerUpdates; }

  async prepareRasterLayerUpdatesAsync(updates: ReadonlyMap<number, RasterLayer>): Promise<PreparedRasterLayerUpdates> {
    return finishRasterUpdateStepsAsync(this.prepareRasterLayerUpdateSteps(updates),
      (name, duration) => this.recordPerformanceTransition(name, duration));
  }

  prepareRasterLayerUpdates(updates: ReadonlyMap<number, RasterLayer>): PreparedRasterLayerUpdates {
    return finishRasterUpdateSteps(this.prepareRasterLayerUpdateSteps(updates));
  }

  private *prepareRasterLayerUpdateSteps(updates: ReadonlyMap<number, RasterLayer>):
    Generator<RasterPreparationJob, PreparedRasterLayerUpdates, PreparedRasterPixels | undefined> {
    updates = new Map(updates);
    const source = this.scene;
    if (!source || this.isDisposed) throw new Error("No active scene for raster replacement.");
    validateRasterLayerUpdates(source, updates);
    const prepared = new Map<number, RasterLayerGpu>();
    let finished = false;
    let reservedBytes = 0;
    const release = (): void => {
      for (const value of prepared.values()) this.deleteRasterLayerTextures(value);
      prepared.clear();
      this.rasterStagedBytes = Math.max(0, (this.rasterStagedBytes ?? 0) - reservedBytes);
      reservedBytes = 0;
    };
    let uploaded = false;
    const stage = function* (this: WebGlPdfRenderer): Generator<RasterPreparationJob, void, PreparedRasterPixels | undefined> {
      const changed = [...updates].filter(([index, layer]) =>
        (this.rasterLayerUpdates.get(index) ?? source.rasterLayers[index]) !== layer);
      const changedIndices = new Set(changed.map(([index]) => index));
      const unchangedBytes = (this.rasterLayers ?? []).reduce((sum, layer, index) =>
        sum + (changedIndices.has(index) ? 0 : layer.estimatedBytes ?? 0), 0);
      const budget = automaticRasterMemoryBudget();
      // Old canonical textures and atlases remain live until commit. Reserve
      // their bytes while allowing one resident budget for atomic staging.
      // Other pending transactions reserve their eventual residency too.
      const stagedBytes = this.rasterStagedBytes ?? 0;
      const availableBytes = Math.max(0, Math.min(budget.bytes - unchangedBytes - stagedBytes,
        budget.peakBytes - this.estimatedRasterResidentBytes() - stagedBytes));
      const canCompress = this.rasterQuality !== "source" &&
        selectRasterCompressionFormat((this.rasterCompression ??= new WebGlRasterCompression(this.gl)).capabilities) !== null;
      const sources = changed.map(([, layer]) => this.classifyRasterLayerSource(layer, canCompress));
      for (let attempt = 0; attempt < 3; attempt++) {
        const memoryPlan = this.planRasterLayerMemory(sources, availableBytes);
        if (this.rasterQuality !== "source") reportRasterMemoryBudget(memoryPlan, this);
        try {
          reservedBytes = memoryPlan.estimatedBytes;
          this.rasterStagedBytes = (this.rasterStagedBytes ?? 0) + reservedBytes;
          for (const [offset, [index]] of changed.entries()) {
            const plan = memoryPlan.plans[offset], format = memoryPlan.compressionFormats[offset];
            const pixels = yield { source: sources[offset], plan,
              cached: hasPreparedRasterPixels(sources[offset], plan) || hasPreparedRasterCompression(sources[offset], plan, format) ||
                (this.rasterResourceCache?.has(sources[offset], plan, format) ?? false) };
            if (this.scene !== source || this.isDisposed || !this.rasterTextureResidencyEnabled)
              throw new DOMException("Raster update superseded.", "AbortError");
            const resource = this.createRasterLayerGpu(sources[offset], index, plan, format, pixels);
            prepared.set(index, resource);
          }
          const actualBytes = [...prepared.values()].reduce((sum, resource) => sum + resource.estimatedBytes, 0);
          this.rasterStagedBytes += actualBytes - reservedBytes;
          reservedBytes = actualBytes;
          break;
        } catch (error) {
          release();
          if (!this.retryRasterCompression(memoryPlan.compressionFormats, error)) throw error;
        }
      }
      uploaded = true;
    };
    try { if (this.rasterTextureResidencyEnabled) yield* stage.call(this); }
    catch (error) { release(); throw error; }
    return {
      commit: () => {
        if (finished || this.isDisposed || this.scene !== source) {
          release(); finished = true;
          throw new DOMException("Raster update superseded.", "AbortError");
        }
        if (!this.rasterTextureResidencyEnabled) release();
        else if (!uploaded) {
          try { finishRasterUpdateSteps(stage.call(this)); } catch (error) { release(); finished = true; throw error; }
        }
        for (const [index, next] of prepared) {
          const value = this.rasterLayers[index];
          if (value) this.getRasterResourceCache().park(value, value.estimatedBytes ?? 0);
          this.rasterLayers[index] = next;
        }
        prepared.clear();
        this.rasterStagedBytes = Math.max(0, (this.rasterStagedBytes ?? 0) - reservedBytes);
        reservedBytes = 0;
        this.destroyRasterStripBatches();
        this.destroyRasterAtlasBatches();
        for (const [index, layer] of updates) this.rasterLayerUpdates.set(index, layer);
        this.updateRasterTileSeams(source);
        this.rasterResolutionSources = null;
        this.rasterResolutionPlanner?.invalidate();
        this.trimRasterResourceCache();
        finished = true;
        this.destroyVectorMinifyResources(); this.requestFrame();
      },
      dispose: () => { if (!finished) { finished = true; release(); } }
    };
  }

  getOptionalContentVisibility(): OptionalContentSnapshot | null { return this.optionalContentVisibility; }

  private pageRasterVisibility: ReadonlySet<number> | undefined;

  recordPerformanceTransition(name: string, durationMs: number): void {
    this.performanceProfiler?.recordTransition(name, durationMs);
  }

  setPageRasterVisibility(pages: ReadonlySet<number>): void {
    if (this.pageRasterVisibility?.size === pages.size && [...pages].every(page => this.pageRasterVisibility!.has(page))) return;
    this.pageRasterVisibility = new Set(pages);
    this.setOptionalContentVisibility({ ...(this.optionalContentVisibility ?? createDefaultOptionalContentSnapshot(this.scene!)),
      rasterPages: this.pageRasterVisibility });
  }

  setOptionalContentVisibility(snapshot: OptionalContentSnapshot): void {
    if (this.pageRasterVisibility && snapshot.rasterPages !== this.pageRasterVisibility) snapshot = { ...snapshot, rasterPages: this.pageRasterVisibility };
    if (this.isDisposed || this.optionalContentVisibility === snapshot) return;
    this.optionalContentVisibility = snapshot;
    this.scenePaintVisibility?.setVisibility(snapshot);
    this.orderedBatches?.invalidate();
    this.destroyVectorMinifyResources();
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  updateEditorPreviewScene(scene: VectorScene): boolean {
    if (this.isDisposed || !this.scene || this.vectorLodRuntime || this.textLodGpuActive || this.primitiveColors || this.gl.isContextLost?.()) return false;
    const update = prepareEditorPreviewSceneUpdate(this.scene, scene);
    if (!update || update.fills.some(index => this.fillDrawData?.parts.has(index))) return false;
    const clips = editorPreviewRectangleClipTexels(scene, update, this.vectorClipHeaders); if (!clips) return false;
    const coverage = editorPreviewFillCoverage(scene, update), patches = editorPreviewSceneTexels(scene, update, coverage);
    for (const index of update.fills) {
      if (this.fillBandBase >= 0) patches.push({ kind: "fillSegmentsA", index: this.fillBandBase + index, pixels: new Float32Array(4) });
      if (this.fillCellBase >= 0) patches.push({ kind: "fillSegmentsA", index: this.fillCellBase + index, pixels: new Float32Array(4) });
    }
    const textures: Record<EditorPreviewTexture, { texture: WebGLTexture; width: number }> = {
      strokeA: { texture: this.segmentTextureA, width: this.segmentTextureWidth }, strokeB: { texture: this.segmentTextureB, width: this.segmentTextureWidth },
      strokeBounds: { texture: this.segmentTextureD, width: this.segmentTextureWidth }, fillA: { texture: this.fillPathMetaTextureA, width: this.fillPathMetaTextureWidth },
      fillB: { texture: this.fillPathMetaTextureB, width: this.fillPathMetaTextureWidth }, fillC: { texture: this.fillPathMetaTextureC, width: this.fillPathMetaTextureWidth },
      fillSegmentsA: { texture: this.fillSegmentTextureA, width: this.fillSegmentTextureWidth }, fillSegmentsB: { texture: this.fillSegmentTextureB, width: this.fillSegmentTextureWidth },
      textB: { texture: this.textInstanceTextureB, width: this.textInstanceTextureWidth }, glyphA: { texture: this.textGlyphMetaTextureA, width: this.textGlyphMetaTextureWidth }
    };
    const widths = Object.fromEntries(Object.entries(textures).map(([kind, value]) => [kind, value.width])) as Record<EditorPreviewTexture, number>;
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0);
    for (const row of coalesceEditorPreviewTexels(patches, widths)) {
      const target = textures[row.kind]; gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, row.index % target.width, Math.floor(row.index / target.width), row.count, 1, gl.RGBA, gl.FLOAT, row.pixels);
    }
    if (clips.bounds) {
      gl.bindTexture(gl.TEXTURE_2D, this.vectorClipTexture);
      for (const row of clips.patches) gl.texSubImage2D(gl.TEXTURE_2D, 0, row.index % this.vectorClipTextureWidth, Math.floor(row.index / this.vectorClipTextureWidth), 1, 1, gl.RGBA, gl.FLOAT, row.pixels);
      this.vectorClipBounds = clips.bounds;
      if (this.vectorClipBoundsTexture) {
        const width = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, Math.ceil(Math.sqrt(clips.bounds.length / 4)));
        gl.bindTexture(gl.TEXTURE_2D, this.vectorClipBoundsTexture);
        for (const index of update.hint.changedClips!) gl.texSubImage2D(gl.TEXTURE_2D, 0, index % width, Math.floor(index / width), 1, 1, gl.RGBA, gl.FLOAT, clips.bounds.subarray(index * 4, index * 4 + 4));
      }
    }
    // Canonical order keeps newly overlapping paints exact. Build its identity
    // IDs once: ordinary ordered uploads omitted this otherwise unused buffer.
    if (this.allSegmentIds.length !== this.segmentCount) {
      this.allSegmentIds = Float32Array.from({ length: this.segmentCount }, (_, index) => index);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.allSegmentIdBuffer); gl.bufferData(gl.ARRAY_BUFFER, this.allSegmentIds, gl.STATIC_DRAW);
    }
    this.scene = scene; this.orderedBatches = null; this.mixedVectorBatches = null;
    this.orderedRunCuller = new VectorDrawRunCuller(scene, undefined, coverage);
    this.scenePaintVisibility = new ScenePaintVisibility(scene); this.scenePaintVisibility.setVisibility(this.optionalContentVisibility);
    if (this.fillDrawData) this.fillDrawData = editorPreviewFillDrawData(scene, update, coverage, this.fillDrawData);
    this.fillCoverageMetadata = this.fillDrawData ?? coverage;
    this.destroyVectorMinifyResources(); this.resetOrderedState(); this.needsVisibleSetUpdate = true; this.requestFrame(); return true;
  }

  setScene(scene: VectorScene, options: SceneUpdateOptions = {}): SceneStats {
    const transitionStarted = performance.now();
    if (this.isDisposed) {
      throw new Error("Cannot upload a scene after the WebGL renderer has been disposed.");
    }
    this.fillCoverageMetadata = null;
    this.fillDrawData = null;
    if (this.scene !== scene) {
      if (options.preserveRasterResolution) {
        this.rasterResolutionPlanner?.invalidate();
        if (this.rasterResolutionView) this.rasterResolutionView = { ...this.rasterResolutionView,
          width: this.canvas.width, height: this.canvas.height,
          cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom };
      } else {
        this.rasterResolutionPlanner = this.rasterQuality === "source" ? null : new RasterResolutionPlanner();
        this.rasterResolutionView = null;
        this.rasterResolutionSources = null;
      }
      if (!options.preserveRasterResolution) this.performanceProfiler?.stop();
      this.pageRasterVisibility = undefined;
      this.rasterLayerUpdates.clear();
      if (this.paintCompositor) {
        this.retainedCompositorProgram = this.paintCompositor.dispose(this.retainPrograms);
        this.paintCompositor = null;
      }
      this.optionalContentVisibility = createDefaultOptionalContentSnapshot(scene);
      this.primitiveColors = null;
      this.releasePrimitiveHighlights();
    }
    validateVectorDrawRuns(scene);
    this.scenePaintVisibility = new ScenePaintVisibility(scene);
    this.scenePaintVisibility.setVisibility(this.optionalContentVisibility);
    this.uploadVectorClips(scene);
    this.scene = scene;
    this.segmentCount = scene.segmentCount;
    this.fillPathCount = scene.fillPathCount;
    this.textInstanceCount = scene.textInstanceCount;
    this.pageRects = normalizePageRects(scene);
    this.pageBackgroundSourceRects = null;
    this.pageTextRanges = normalizePageTextRanges(scene, this.pageRects, this.textInstanceCount);
    this.textLodRuntime?.dispose();
    this.orderedTextLod = null;
    this.orderedTextLodActive = false;
    this.canonicalTextLodUpload = null;
    const lodStarted = performance.now();
    // Compositor spans draw the plan's selected exact/coarse IDs, and canonical
    // fallbacks (soft-mask contents, knockout objects) the same selection in
    // glyph order, so transparency groups never force exact glyphs.
    const textLodBuildResult = this.thumbnailMode || getEditorSceneTranslationHint(scene) ? null : this.textLodMode === "auto"
      ? getOrBuildTextLod(scene)
      : getCachedTextLod(scene);
    this.recordPerformanceTransition("pageSwap.textLod", performance.now() - lodStarted);
    this.textLodRuntime = textLodBuildResult
      ? new TextLodRuntime(textLodBuildResult, this.textLodMode)
      : null;
    this.textLodGpuActive = false;
    this.selectedTextInstanceCount = 0;
    if (this.visiblePageRectIndices.length < Math.floor(this.pageRects.length / 4)) {
      this.visiblePageRectIndices = new Uint32Array(Math.floor(this.pageRects.length / 4));
    }
    this.visiblePageRectCount = 0;
    this.visibleTextRanges = [];
    if (!this.thumbnailMode) this.buildSegmentBounds(scene);
    this.isPanInteracting = false;
    this.destroyVectorMinifyResources();
    this.destroyVectorLodResources();
    this.destroyRasterLayerTextures(!!options.preserveRasterResolution);
    if (this.rasterTextureResidencyEnabled) {
      this.uploadRasterLayers(scene);
    }
    this.uploadGradientPaintData(scene);
    const fillTextureStats = this.uploadFillPaths(scene);
    const vectorLodActive = this.rebuildVectorLod(scene);
    this.grid = !this.thumbnailMode && !vectorLodActive && !scene.drawRuns && this.segmentCount > 0 ? buildSpatialGrid(scene) : null;
    let textLodUploadData: TextLodBuildData | null = null;
    if (this.textLodMode === "auto" && textLodBuildResult?.data) {
      const data = textLodBuildResult.data;
      const maxTextTextureSize = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
      const fitsGpuTextures =
        canFitTextureItems(data.combinedInstanceCount, maxTextTextureSize) &&
        canFitTextureItems(scene.textGlyphCount + 1, maxTextTextureSize) &&
        canFitTextureItems(
          scene.textGlyphSegmentCount + TEXT_LOD_SOLID_GLYPH_SEGMENT_COUNT,
          maxTextTextureSize
        );
      if (fitsGpuTextures && data.combinedInstanceCount <= 16_777_216) {
        textLodUploadData = data;
        this.textLodGpuActive = true;
      } else {
        this.textLodRuntime?.setResourceFallback("resource-capacity");
      }
    }
    let textTextureStats;
    const textUploadStarted = performance.now();
    try {
      textTextureStats = this.uploadTextData(scene, textLodUploadData);
    } catch (error) {
      if (!textLodUploadData) {
        throw error;
      }
      this.textLodRuntime?.setResourceFallback("resource-capacity");
      this.textLodGpuActive = false;
      textLodUploadData = null;
      textTextureStats = this.uploadTextData(scene, null);
    }
    this.recordPerformanceTransition("pageSwap.textUpload", performance.now() - textUploadStarted);
    this.orderedTextLod = scene.drawRuns && textLodUploadData ? new OrderedTextLodSelection(scene, textLodUploadData) : null;
    if (this.orderedTextLod && textLodUploadData) this.orderedRunCuller?.includeTextLod(textLodUploadData);
    this.sceneStats = {
      gridWidth: this.grid?.gridWidth ?? 0,
      gridHeight: this.grid?.gridHeight ?? 0,
      gridIndexCount: this.grid?.indices.length ?? 0,
      maxCellPopulation: this.grid?.maxCellPopulation ?? 0,
      fillPathTextureWidth: fillTextureStats.pathMetaTextureWidth,
      fillPathTextureHeight: fillTextureStats.pathMetaTextureHeight,
      fillSegmentTextureWidth: fillTextureStats.segmentTextureWidth,
      fillSegmentTextureHeight: fillTextureStats.segmentTextureHeight,
      textureWidth: this.segmentTextureWidth,
      textureHeight: this.segmentTextureHeight,
      maxTextureSize: this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number,
      textInstanceTextureWidth: textTextureStats.instanceTextureWidth,
      textInstanceTextureHeight: textTextureStats.instanceTextureHeight,
      textGlyphTextureWidth: textTextureStats.glyphMetaTextureWidth,
      textGlyphTextureHeight: textTextureStats.glyphMetaTextureHeight,
      textSegmentTextureWidth: textTextureStats.glyphSegmentTextureWidth,
      textSegmentTextureHeight: textTextureStats.glyphSegmentTextureHeight
    };

    // Plain ordered draws already carry IDs in the instance plan. Compositor
    // partial spans and soft masks still need exact canonical identity IDs.
    const legacySegmentCount = scene.drawRuns ? 0 : this.segmentCount;
    const identitySegmentCount = this.scenePaintVisibility.requiresCompositing ? this.segmentCount : legacySegmentCount;
    this.allSegmentIds = new Float32Array(identitySegmentCount);
    for (let i = 0; i < identitySegmentCount; i += 1) {
      this.allSegmentIds[i] = i;
    }

    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.allSegmentIdBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, this.allSegmentIds, this.gl.STATIC_DRAW);
    if (scene.drawRuns) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.visibleSegmentIdBuffer);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
    }

    this.allFillPathIds = new Float32Array(this.fillPathCount);
    for (let i = 0; i < this.fillPathCount; i += 1) {
      this.allFillPathIds[i] = i;
    }

    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.allFillPathIdBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, this.allFillPathIds, this.gl.STATIC_DRAW);

    // Ordinary exact-range draws never address the coarse suffix. Clustered
    // LOD uses selectedTextInstanceIdBuffer instead, so keeping this identity
    // buffer exact-sized avoids an optional LOD allocation defeating the
    // exact-resource fallback above.
    this.allTextInstanceIds = new Float32Array(this.textInstanceCount);
    for (let i = 0; i < this.textInstanceCount; i += 1) {
      this.allTextInstanceIds[i] = i;
    }

    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.allTextInstanceIdBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, this.allTextInstanceIds, this.gl.STATIC_DRAW);

    if (scene.drawRuns || this.visibleSegmentIds.length < legacySegmentCount) {
      this.visibleSegmentIds = new Float32Array(legacySegmentCount);
    }

    if (scene.drawRuns || this.segmentMarks.length < legacySegmentCount) {
      this.segmentMarks = new Uint32Array(legacySegmentCount);
      this.markToken = 1;
    }

    this.visibleSegmentCount = this.segmentCount;
    this.usingAllSegments = true;
    this.setAllPagesAndTextVisible();

    this.minZoom = 0.01;
    this.maxZoom = 8_192;
    // WebGL can underperform when forcing a full-scene uncull on first frame; start with normal culling.
    this.hasCameraInteractionSinceSceneLoad = true;
    this.syncCameraTargetsToCurrent();

    this.needsVisibleSetUpdate = true;
    this.requestFrame();

    if (this.primitiveColors) this.setPrimitiveColorUpdates(this.primitiveColors.updates());

    this.recordPerformanceTransition("pageSwap.setScene", performance.now() - transitionStarted);
    return this.sceneStats;
  }

  getSceneStats(): SceneStats | null {
    return this.sceneStats;
  }

  getViewState(): ViewState {
    return {
      cameraCenterX: this.cameraCenterX,
      cameraCenterY: this.cameraCenterY,
      zoom: this.zoom
    };
  }

  getPresentedViewState(): ViewState {
    return {
      cameraCenterX: this.presentedCameraCenterX,
      cameraCenterY: this.presentedCameraCenterY,
      zoom: this.presentedZoom
    };
  }

  getPresentedFrameSerial(): number {
    return this.presentedFrameSerial;
  }

  setViewState(viewState: ViewState, options: ViewStateUpdateOptions = {}): void {
    const nextCenterX = Number(viewState.cameraCenterX);
    const nextCenterY = Number(viewState.cameraCenterY);
    const nextZoom = Number(viewState.zoom);
    if (!Number.isFinite(nextCenterX) || !Number.isFinite(nextCenterY) || !Number.isFinite(nextZoom)) {
      return;
    }

    const resolvedZoom = clamp(nextZoom, this.minZoom, this.maxZoom);
    this.cameraCenterX = nextCenterX;
    this.cameraCenterY = nextCenterY;
    this.zoom = resolvedZoom;
    this.targetCameraCenterX = nextCenterX;
    this.targetCameraCenterY = nextCenterY;
    this.targetZoom = resolvedZoom;
    this.lastCameraAnimationTimeMs = 0;
    this.hasZoomAnchor = false;
    this.isPanInteracting = false;
    this.presentedCameraCenterX = this.cameraCenterX;
    this.presentedCameraCenterY = this.cameraCenterY;
    this.presentedZoom = this.zoom;
    this.needsVisibleSetUpdate = true;
    if (options.scheduleFrame !== false) {
      this.requestFrame();
    }
  }

  setSearchHighlights(highlights: SearchHighlightSet | null): void {
    if (this.isDisposed) {
      return;
    }
    const gl = this.gl;
    const prepared = prepareSearchHighlights(highlights);
    if (!prepared) {
      if (this.highlightOthersCount !== 0 || this.highlightCurrentCount !== 0) {
        this.highlightOthersCount = 0;
        this.highlightCurrentCount = 0;
        this.requestFrame();
      }
      return;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.highlightOthersBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, prepared.otherRects, gl.DYNAMIC_DRAW);
    if (prepared.currentCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.highlightCurrentBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, prepared.currentRects, gl.DYNAMIC_DRAW);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this.highlightOthersCount = prepared.otherCount;
    this.highlightCurrentCount = prepared.currentCount;
    this.requestFrame();
  }

  setTextSelectionHighlights(rects: Float32Array | null): void {
    if (this.isDisposed) {
      return;
    }
    const count = rects ? Math.floor(rects.length / 4) : 0;
    if (!rects || count === 0) {
      if (this.highlightSelectionCount !== 0) {
        this.highlightSelectionCount = 0;
        this.requestFrame();
      }
      return;
    }

    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.highlightSelectionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, rects.subarray(0, count * 4), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this.highlightSelectionCount = count;
    this.requestFrame();
  }

  fitToBounds(bounds: Bounds, paddingPixels = 64): void {
    const width = Math.max(bounds.maxX - bounds.minX, 1e-4);
    const height = Math.max(bounds.maxY - bounds.minY, 1e-4);

    const viewWidth = Math.max(1, this.canvas.width - paddingPixels * 2);
    const viewHeight = Math.max(1, this.canvas.height - paddingPixels * 2);

    const fitZoom = Math.min(viewWidth / width, viewHeight / height);
    const nextZoom = clamp(fitZoom, 1e-8, this.maxZoom);
    this.minZoom = Math.min(this.minZoom, nextZoom);
    const nextCenterX = (bounds.minX + bounds.maxX) * 0.5;
    const nextCenterY = (bounds.minY + bounds.maxY) * 0.5;
    this.zoom = nextZoom;
    this.cameraCenterX = nextCenterX;
    this.cameraCenterY = nextCenterY;
    this.targetZoom = nextZoom;
    this.targetCameraCenterX = nextCenterX;
    this.targetCameraCenterY = nextCenterY;
    this.lastCameraAnimationTimeMs = 0;
    this.hasZoomAnchor = false;
    this.isPanInteracting = false;

    this.presentedCameraCenterX = this.cameraCenterX;
    this.presentedCameraCenterY = this.cameraCenterY;
    this.presentedZoom = this.zoom;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  dispose(): void {
    this.setProgramRetention(false);
    this.paintCompositor?.dispose(); this.paintCompositor = null;
    this.fillCoverageMetadata = null;
    this.fillDrawData = null;
    this.paintShapeUniforms.clear();
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.performanceProfiler?.dispose();
    this.primitiveHighlights?.dispose();
    this.primitiveHighlights = null;
    this.primitiveColors = null;
    this.orderedRunCuller = null;
    this.scenePaintVisibility = null;

    if (this.rafHandle !== 0) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
    this.externalFrameDriver = true;
    this.frameListener = null;
    this.magnificationListener = null;
    this.interactionViewportProvider = null;
    this.destroyVectorMinifyResources();
    this.destroyVectorLodResources();
    const gl = this.gl;
    this.destroyRasterLayerTextures();
    this.rasterLayers = [];
    this.rasterCompression?.dispose(); this.rasterCompression = null;

    const textures: WebGLTexture[] = [
      this.segmentTextureA,
      this.segmentTextureB,
      this.segmentTextureC,
      this.segmentTextureD,
      this.fillPathMetaTextureA,
      this.fillPathMetaTextureB,
      this.fillPathMetaTextureC,
      this.fillSegmentTextureA,
      this.fillSegmentTextureB,
      this.textInstanceTextureA,
      this.textInstanceTextureB,
      this.textInstanceTextureC,
      this.textGlyphMetaTextureA,
      this.textGlyphMetaTextureB,
      this.textGlyphRasterMetaTexture,
      this.textGlyphSegmentTextureA,
      this.textGlyphSegmentTextureB,
      this.textRasterAtlasTexture,
      this.pageBackgroundTexture,
      ...this.gradientMetaTextures,
      this.gradientLutTexture,
      ...this.gradientFillTextures,
      ...this.gradientStrokeTextures
    ];
    for (const texture of textures) {
      gl.deleteTexture(texture);
    }
    gl.deleteTexture(this.paintFoldNeutralTexture);
    this.paintFoldNeutralTexture = null;
    gl.deleteBuffer(this.orderedInstanceBuffer);
    this.orderedInstanceBuffer = null;
    this.destroyMixedVectorResources();
    this.orderedBatches = null;
    this.runLookup = null;
    gl.deleteTexture(this.vectorClipTexture);
    this.vectorClipTexture = null;
    gl.deleteTexture(this.vectorClipBoundsTexture);
    this.vectorClipBoundsTexture = null;
    this.vectorClipHeaders = null;
    this.vectorClipUniforms.clear();

    const buffers: (WebGLBuffer | null)[] = [
      this.cornerBuffer,
      this.pageBackgroundBuffer,
      this.allSegmentIdBuffer,
      this.visibleSegmentIdBuffer,
      this.allFillPathIdBuffer,
      this.allTextInstanceIdBuffer,
      this.selectedTextInstanceIdBuffer,
      this.highlightOthersBuffer,
      this.highlightCurrentBuffer,
      this.highlightSelectionBuffer
    ];
    for (const buffer of buffers) {
      gl.deleteBuffer(buffer);
    }

    const vaos: (WebGLVertexArrayObject | null)[] = [
      this.segmentVao,
      this.fillVao,
      this.gradientPaintVao,
      this.textVao,
      this.blitVao,
      this.pageBackgroundVao,
      this.highlightOthersVao,
      this.highlightCurrentVao,
      this.highlightSelectionVao
    ];
    for (const vao of vaos) {
      gl.deleteVertexArray(vao);
    }

    const programs: (WebGLProgram | null)[] = [
      this.segmentProgram,
      this.fillProgram,
      this.gradientFillProgram,
      this.gradientStrokeProgram,
      this.textProgram,
      this.vectorCompositeProgram,
      this.rasterProgram,
      this.pageBackgroundProgram,
      this.highlightProgram
    ];
    for (const program of programs) {
      gl.deleteProgram(program);
    }
    if (this.rasterStripProgram) gl.deleteProgram(this.rasterStripProgram.program);
    this.rasterStripProgram = null;
    if (this.rasterAtlasProgram) gl.deleteProgram(this.rasterAtlasProgram.program);
    this.rasterAtlasProgram = null;
    if (this.rasterRepeatProgram) gl.deleteProgram(this.rasterRepeatProgram.program);
    this.rasterRepeatProgram = null;
    if (this.rasterTextureBatch) {
      gl.deleteProgram(this.rasterTextureBatch.program);
      gl.deleteBuffer(this.rasterTextureBatch.buffer);
      gl.deleteVertexArray(this.rasterTextureBatch.vao);
    }
    this.rasterTextureBatch = null;
    this.destroyRasterTextureBatchCache();

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(null);
    for (let unit = 0; unit <= 15; unit += 1) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);

    this.scene = null;
    this.grid = null;
    this.sceneStats = null;
    this.pageRects = new Float32Array(0);
    this.pageBackgroundSourceRects = null;
    this.pageBackgroundPageIndices = new Uint32Array(0);
    this.pageBackgroundInstanceRects = new Float32Array(0);
    this.pageBackgroundInstanceCount = 0;
    this.pageTextRanges = new Uint32Array(0);
    this.visiblePageRectIndices = new Uint32Array(0);
    this.visibleTextRanges = [];
    this.textLodRuntime?.dispose();
    this.textLodRuntime = null;
    this.orderedTextLod = null;
    this.orderedTextLodActive = false;
    this.canonicalTextLodUpload = null;
    this.textLodGpuActive = false;
    this.selectedTextInstanceIds = new Float32Array(0);
    this.selectedTextInstanceCount = 0;
    this.gradientData = null;
    gl.deleteBuffer(this.gradientMeshBuffer); gl.deleteVertexArray(this.gradientMeshVao); gl.deleteProgram(this.gradientMeshProgram);
    this.gradientMeshBuffer = null; this.gradientMeshVao = null; this.gradientMeshProgram = null;
    this.gradientMeshRanges = new Uint32Array(0);
    this.orderedGradientPaintCommands = [];
  }

  panByPixels(deltaX: number, deltaY: number): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
      return;
    }

    this.hasCameraInteractionSinceSceneLoad = true;
    this.hasZoomAnchor = false;
    const pixelScale = this.resolveClientToPixelScale();
    const worldDeltaX = -(deltaX * pixelScale.x) / this.zoom;
    const worldDeltaY = (deltaY * pixelScale.y) / this.zoom;

    // While dragging, camera should follow pointer immediately.
    this.cameraCenterX += worldDeltaX;
    this.cameraCenterY += worldDeltaY;
    this.targetCameraCenterX = this.cameraCenterX;
    this.targetCameraCenterY = this.cameraCenterY;

    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  zoomAtClientPoint(clientX: number, clientY: number, zoomFactor: number): void {
    const clampedFactor = clamp(zoomFactor, 0.1, 10);
    this.hasCameraInteractionSinceSceneLoad = true;
    const anchorWorld = this.clientToWorld(clientX, clientY);
    const nextZoom = clamp(this.targetZoom * clampedFactor, this.minZoom, this.maxZoom);
    this.hasZoomAnchor = true;
    this.zoomAnchorClientX = clientX;
    this.zoomAnchorClientY = clientY;
    this.zoomAnchorWorldX = anchorWorld.x;
    this.zoomAnchorWorldY = anchorWorld.y;
    this.targetZoom = nextZoom;
    const targetCenter = this.computeCameraCenterForAnchor(
      this.zoomAnchorClientX,
      this.zoomAnchorClientY,
      this.zoomAnchorWorldX,
      this.zoomAnchorWorldY,
      nextZoom
    );
    this.targetCameraCenterX = targetCenter.x;
    this.targetCameraCenterY = targetCenter.y;
    this.needsVisibleSetUpdate = true;
    this.panVelocityWorldX = 0;
    this.panVelocityWorldY = 0;
    this.lastPanVelocityUpdateTimeMs = 0;
    this.lastPanFrameTimeMs = 0;
    this.requestFrame();
  }

  requestFrame(): void {
    if (this.externalFrameDriver) {
      return;
    }
    if (this.rafHandle !== 0) {
      return;
    }

    this.rafHandle = requestAnimationFrame((timestamp) => {
      this.rafHandle = 0;
      this.render(timestamp);
    });
  }

  private render(timestamp: number = performance.now()): void {
    this.frameDrawCalls = 0;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    profile?.beginFrame(timestamp);
    try { this.renderFrame(timestamp, profile); }
    finally { profile?.endFrame(); }
  }

  private renderFrame(timestamp: number, profile: RenderPerformanceProfiler | null): void {
    profile?.beginSection("cameraAndState");
    const isCameraAnimating = this.updateCameraWithDamping(timestamp);
    this.notifyMagnification(this.zoom);
    this.updatePanReleaseVelocitySample(timestamp);
    const gl = this.gl;
    this.ensureRenderState();
    this.updateRasterResolution();
    profile?.endSection("cameraAndState");
    profile?.setFrameContext({
      cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom,
      viewportWidth: this.canvas.width, viewportHeight: this.canvas.height,
      unitsPerPixel: this.localToClipRenderingEnabled ? null : 1 / Math.max(this.zoom, 1e-6)
    });

    if (
      !this.scene ||
      (this.fillPathCount === 0 &&
        this.segmentCount === 0 &&
        this.textInstanceCount === 0 &&
        (this.gradientData?.gradientFillPathCount ?? 0) === 0 &&
        (this.gradientData?.gradientStrokeRunCount ?? 0) === 0 &&
        this.rasterLayers.length === 0 &&
        this.pageRects.length === 0)
    ) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(CLEAR_COLOR_R, CLEAR_COLOR_G, CLEAR_COLOR_B, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.capturePresentedFrameState();

      this.emitFrameStats({
        renderedSegments: 0,
        totalSegments: 0,
        usedCulling: false,
        zoom: this.zoom
      });
      if (isCameraAnimating) {
        this.requestFrame();
      }
      return;
    }

    profile?.add("directFrames");
    const stats = this.renderDirectToScreen();
    // Draw overlays last with the same live camera as the scene.
    profile?.beginSection("overlays");
    this.drawSearchHighlights(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
    profile?.endSection("overlays");
    this.capturePresentedFrameState();
    this.emitFrameStats(stats);

    if (isCameraAnimating || (this.scene?.pendingPagePreviews && this.rasterRenderingEnabled && this.pageBackgroundColor[3] > 0 && pagePlaceholderAnimationEnabled() &&
      hasVisiblePagePlaceholders(this.scene, { ...this.getViewState(), width: this.canvas.width, height: this.canvas.height }))) {
      this.requestFrame();
    }
  }

  private capturePresentedFrameState(): void {
    this.presentedCameraCenterX = this.cameraCenterX;
    this.presentedCameraCenterY = this.cameraCenterY;
    this.presentedZoom = this.zoom;
    this.presentedFrameSerial += 1;
  }

  /**
   * Keep text-heavy pages out of the legacy vector-minification path.
   */
  private isTextHeavyStrokeFreeScene(): boolean {
    return isNativeTextHeavyStrokeFreeScene(this.textInstanceCount, this.segmentCount);
  }

  private renderDirectToScreen(): DrawStats {
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    const gl = this.gl;
    let useVectorMinify = this.shouldUseVectorMinifyPath() && this.ensureVectorMinifyResources();

    // WebGL drivers can produce a transient thin/missing first composite frame
    // right after creating the minify target. Warm up with one direct frame.
    if (useVectorMinify && this.vectorMinifyWarmupPending) {
      useVectorMinify = false;
      this.vectorMinifyWarmupPending = false;
      this.needsVisibleSetUpdate = true;
      this.requestFrame();
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(CLEAR_COLOR_R, CLEAR_COLOR_G, CLEAR_COLOR_B, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.needsVisibleSetUpdate) {
      profile?.beginSection("visibleSelection");
      if (useVectorMinify) {
        const effectiveZoom = this.computeVectorMinifyZoom(this.vectorMinifyWidth, this.vectorMinifyHeight);
        this.updateVisibleSet(
          this.cameraCenterX,
          this.cameraCenterY,
          this.vectorMinifyWidth,
          this.vectorMinifyHeight,
          effectiveZoom
        );
      } else {
        this.updateVisibleSet(this.cameraCenterX, this.cameraCenterY, this.canvas.width, this.canvas.height, this.zoom);
      }
      this.needsVisibleSetUpdate = false;
      profile?.endSection("visibleSelection");
    }

    let instanceCount = 0;
    if (this.scene?.drawRuns) {
      instanceCount = this.drawSourceOrderedContent(this.canvas.width, this.canvas.height,
        this.cameraCenterX, this.cameraCenterY, this.zoom);
    } else if (useVectorMinify) {
      const minifyPlan = this.getOrderedGradientMinifyPlan();
      if (minifyPlan.splitOrderedGradientPrefix) {
        // Sparse native gradients participate in PDF paint order with raster
        // layers, while ordinary fills/strokes/text are guaranteed to follow
        // them by extraction. Draw the interleaved prefix directly, then
        // composite only the supersampled ordinary-vector layer.
        this.drawOrderedGradientPaint(
          this.canvas.width,
          this.canvas.height,
          this.cameraCenterX,
          this.cameraCenterY
        );
      } else if (this.rasterRenderingEnabled) {
        // When no raster follows a gradient, keep native gradients in the
        // supersampled vector layer so thin gradient strokes retain their AA.
        this.drawRasterLayer(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
      }
      instanceCount = this.renderVectorLayerIntoMinifyTarget(
        this.vectorMinifyWidth,
        this.vectorMinifyHeight,
        this.cameraCenterX,
        this.cameraCenterY,
        minifyPlan.includeGradientPaint
      );
      this.compositeVectorMinifyLayer();
    } else {
      this.drawOrderedGradientPaint(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
      if (this.fillRenderingEnabled) {
        this.drawFilledPaths(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
      }
      if (this.strokeRenderingEnabled) {
        instanceCount = this.drawVisibleSegments(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
      }
      if (this.textRenderingEnabled) {
        this.drawTextInstances(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
      }
    }

    return {
      renderedSegments: instanceCount,
      totalSegments: this.segmentCount,
      redundantSegments: this.getRedundantSegmentCount(),
      paintOrderApproximated: this.isPaintOrderApproximated(),
      usedCulling: this.scene?.drawRuns ? this.orderedRunsCulled : !this.usingAllSegments,
      zoom: this.zoom
    };
  }

  private getRedundantSegmentCount(): number {
    return this.strokeRenderingEnabled ? this.orderedBatches?.culledSegmentCount ?? 0 : 0;
  }

  /** Paint order is relaxed only while the scheduler holds its coverage margin. */
  private isPaintOrderApproximated(): boolean {
    return this.orderedBatches?.paintOrderApproximated ?? false;
  }

  private hasOrdinaryVectorContent(): boolean {
    return (
      (this.fillRenderingEnabled && this.fillPathCount > 0) ||
      (this.strokeRenderingEnabled && this.segmentCount > 0) ||
      (this.textRenderingEnabled && this.textInstanceCount > 0)
    );
  }

  private hasVectorContent(): boolean {
    return (
      this.hasOrdinaryVectorContent() ||
      (this.fillRenderingEnabled && (this.gradientData?.gradientFillPathCount ?? 0) > 0) ||
      (this.strokeRenderingEnabled && (this.gradientData?.gradientStrokeRunCount ?? 0) > 0)
    );
  }

  private shouldUseVectorMinifyPath(): boolean {
    if (this.scene?.drawRuns) return false;
    if (!NATIVE_VECTOR_MINIFY_ENABLED) {
      return false;
    }
    const minifyPlan = this.getOrderedGradientMinifyPlan();
    if (
      this.vectorLodRuntime ||
      this.textVectorOnly ||
      !minifyPlan.hasMinifiableContent
    ) {
      return false;
    }
    if (this.isTextHeavyStrokeFreeScene()) {
      return false;
    }
    return this.zoom <= VECTOR_MINIFY_MAX_ZOOM;
  }

  private getOrderedGradientMinifyPlan() {
    return planOrderedGradientMinify(
      this.rasterRenderingEnabled,
      this.gradientPaintRequiresDirectRendering,
      this.hasOrdinaryVectorContent(),
      this.hasVectorContent()
    );
  }

  private computeVectorMinifyZoom(viewportWidth: number, viewportHeight: number): number {
    const zoomScale = Math.min(
      viewportWidth / Math.max(1, this.canvas.width),
      viewportHeight / Math.max(1, this.canvas.height)
    );
    return this.zoom * Math.max(1, zoomScale);
  }

  private ensureVectorMinifyResources(): boolean {
    const gl = this.gl;
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const maxScaleX = maxTextureSize / Math.max(1, this.canvas.width);
    const maxScaleY = maxTextureSize / Math.max(1, this.canvas.height);
    const scale = Math.max(1, Math.min(VECTOR_MINIFY_SUPERSAMPLE, maxScaleX, maxScaleY));
    const desiredWidth = Math.max(this.canvas.width, Math.floor(this.canvas.width * scale));
    const desiredHeight = Math.max(this.canvas.height, Math.floor(this.canvas.height * scale));

    if (desiredWidth < this.canvas.width || desiredHeight < this.canvas.height) {
      return false;
    }

    if (
      this.vectorMinifyTexture &&
      this.vectorMinifyFramebuffer &&
      this.vectorMinifyWidth === desiredWidth &&
      this.vectorMinifyHeight === desiredHeight
    ) {
      return true;
    }

    this.destroyVectorMinifyResources();

    const texture = gl.createTexture();
    if (!texture) {
      return false;
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    configureVectorMinifyTexture(gl);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, desiredWidth, desiredHeight);

    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) {
      gl.deleteTexture(texture);
      return false;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      return false;
    }

    this.vectorMinifyTexture = texture;
    this.vectorMinifyFramebuffer = framebuffer;
    this.vectorMinifyWidth = desiredWidth;
    this.vectorMinifyHeight = desiredHeight;
    this.vectorMinifyWarmupPending = true;
    return true;
  }

  private renderVectorLayerIntoMinifyTarget(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    includeGradientPaint: boolean
  ): number {
    if (!this.vectorMinifyFramebuffer || !this.vectorMinifyTexture) {
      return 0;
    }

    const gl = this.gl;
    const effectiveZoom = this.computeVectorMinifyZoom(viewportWidth, viewportHeight);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.vectorMinifyFramebuffer);
    gl.viewport(0, 0, viewportWidth, viewportHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // Offscreen vector layer needs straight-alpha color blending with correct alpha accumulation.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (includeGradientPaint) {
      this.drawOrderedGradientVectors(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, effectiveZoom);
    }

    if (this.fillRenderingEnabled) {
      this.drawFilledPaths(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, effectiveZoom);
    }
    const instanceCount = this.strokeRenderingEnabled
      ? this.drawVisibleSegments(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, effectiveZoom)
      : 0;
    if (this.textRenderingEnabled) {
      this.drawTextInstances(
        viewportWidth,
        viewportHeight,
        cameraCenterX,
        cameraCenterY,
        effectiveZoom,
        {
          viewportWidth: this.canvas.width,
          viewportHeight: this.canvas.height,
          cameraCenterX,
          cameraCenterY,
          zoom: this.zoom
        }
      );
    }

    gl.bindTexture(gl.TEXTURE_2D, this.vectorMinifyTexture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return instanceCount;
  }

  private compositeVectorMinifyLayer(): void {
    if (!this.vectorMinifyTexture) {
      return;
    }

    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.vectorCompositeProgram);
    gl.bindVertexArray(this.blitVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.vectorMinifyTexture);
    gl.uniform1i(this.uVectorLayerTex, 0);
    gl.uniform2f(this.uVectorLayerViewportPx, this.canvas.width, this.canvas.height);

    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.frameDrawCalls++;
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawOrderedGradientPaint(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom
  ): void {
    if (this.rasterRenderingEnabled) {
      this.drawPageBackgrounds(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
    }
    let rasterStatePrepared = false;
    for (const command of this.orderedGradientPaintCommands) {
      if (command.kind === "raster") {
        if (this.rasterRenderingEnabled) {
          if (!rasterStatePrepared) {
            this.prepareRasterProgram(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
            this.gl.blendFuncSeparate(
              this.gl.ONE,
              this.gl.ONE_MINUS_SRC_ALPHA,
              this.gl.ONE,
              this.gl.ONE_MINUS_SRC_ALPHA
            );
            rasterStatePrepared = true;
          }
          this.drawRasterLayerAtIndex(
            command.index,
            viewportWidth,
            viewportHeight,
            cameraCenterX,
            cameraCenterY,
            zoomValue,
            true
          );
        }
      } else if (command.kind === "gradient-fill") {
        if (rasterStatePrepared) {
          this.gl.blendFuncSeparate(
            this.gl.SRC_ALPHA,
            this.gl.ONE_MINUS_SRC_ALPHA,
            this.gl.ONE,
            this.gl.ONE_MINUS_SRC_ALPHA
          );
          rasterStatePrepared = false;
        }
        if (this.fillRenderingEnabled) {
          this.drawGradientFillPath(command.index, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
        }
      } else if (this.strokeRenderingEnabled) {
        if (rasterStatePrepared) {
          this.gl.blendFuncSeparate(
            this.gl.SRC_ALPHA,
            this.gl.ONE_MINUS_SRC_ALPHA,
            this.gl.ONE,
            this.gl.ONE_MINUS_SRC_ALPHA
          );
          rasterStatePrepared = false;
        }
        this.drawGradientStrokeRun(command.index, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      } else {
        if (rasterStatePrepared) {
          this.gl.blendFuncSeparate(
            this.gl.SRC_ALPHA,
            this.gl.ONE_MINUS_SRC_ALPHA,
            this.gl.ONE,
            this.gl.ONE_MINUS_SRC_ALPHA
          );
          rasterStatePrepared = false;
        }
      }
    }
    if (rasterStatePrepared) {
      this.gl.blendFuncSeparate(
        this.gl.SRC_ALPHA,
        this.gl.ONE_MINUS_SRC_ALPHA,
        this.gl.ONE,
        this.gl.ONE_MINUS_SRC_ALPHA
      );
    }
  }

  private drawOrderedGradientVectors(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    for (const command of this.orderedGradientPaintCommands) {
      if (command.kind === "gradient-fill" && this.fillRenderingEnabled) {
        this.drawGradientFillPath(command.index, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      } else if (command.kind === "gradient-stroke" && this.strokeRenderingEnabled) {
        this.drawGradientStrokeRun(command.index, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      }
    }
  }

  private drawGradientFillPath(
    pathIndex: number,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    const data = this.gradientData;
    if (!data || pathIndex < 0 || pathIndex >= data.gradientFillPathCount) {
      return;
    }
    const gl = this.gl;
    const meshCount = this.gradientMeshRanges?.[pathIndex * 2 + 1] ?? 0;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    profile?.beginSection("gradientFillSubmission");
    const program = meshCount ? this.gradientMeshProgram! : this.gradientFillProgram;
    const uniforms = meshCount ? this.gradientMeshUniforms : this.gradientFillUniforms;
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    this.bindVectorClip(program);
    if (!meshCount) this.bindPaintFold(program);
    gl.bindVertexArray(meshCount ? this.gradientMeshVao : this.gradientPaintVao);

    for (let index = 0; index < this.gradientFillTextures.length; index += 1) {
      this.bindOrderedTexture(index, this.gradientFillTextures[index]);
    }
    for (let index = 0; index < this.gradientMetaTextures.length; index += 1) {
      this.bindOrderedTexture(6 + index, this.gradientMetaTextures[index]);
    }
    this.bindOrderedTexture(11, this.gradientLutTexture);

    if (this.prepareOrderedProgram(program)) {
      gl.uniform1i(uniforms.uPathMetaTexA, 0);
      gl.uniform1i(uniforms.uPathMetaTexB, 1);
      gl.uniform1i(uniforms.uPathMetaTexC, 2);
      gl.uniform1i(uniforms.uPaintMetaTex, 3);
      gl.uniform1i(uniforms.uSegmentTexA, 4);
      gl.uniform1i(uniforms.uSegmentTexB, 5);
      this.setGradientUniforms(uniforms, 6, 11);
      gl.uniform2i(uniforms.uPathMetaTexSize, this.gradientFillPathTextureWidth, this.gradientFillPathTextureHeight);
      gl.uniform2i(uniforms.uSegmentTexSize, this.gradientFillSegmentTextureWidth, this.gradientFillSegmentTextureHeight);
      gl.uniform1i(uniforms.uBandBase, this.gradientFillBandBase);
      gl.uniform1i(uniforms.uBandEntries, this.gradientFillBandEntries);
      gl.uniform1i(uniforms.uCellHeaders, this.gradientFillCellBase + 1);
      this.setGradientViewUniforms(uniforms, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      gl.uniform1f(uniforms.uAAScreenPx, 1);
      gl.uniform4f(
        uniforms.uVectorOverride,
        this.vectorOverrideColor[0],
        this.vectorOverrideColor[1],
        this.vectorOverrideColor[2],
        this.vectorOverrideOpacity
      );
    }
    const primitiveColor = this.primitiveColors?.gradient("gradient-fill", pathIndex);
    gl.uniform4f(uniforms.uPrimitiveOverride, primitiveColor?.[0] ?? 0, primitiveColor?.[1] ?? 0, primitiveColor?.[2] ?? 0, primitiveColor ? 1 : 0);
    const clipBounds = this.gradientClipBounds();
    gl.uniform4f(uniforms.uClipBounds, clipBounds[0], clipBounds[1], clipBounds[2], clipBounds[3]);
    this.lastGradientFillDrawIndex = pathIndex;
    if (meshCount) {
      gl.uniform1i(uniforms.uMeshPathIndex, pathIndex);
      gl.drawArrays(gl.TRIANGLES, this.gradientMeshRanges[pathIndex * 2], meshCount);
    } else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, pathIndex * 4, 4, 1);
    this.frameDrawCalls++;
    profile?.endSection("gradientFillSubmission");
    if (profile) {
      const offset = pathIndex * 4;
      const segmentCount = Math.max(0, Math.trunc(data.gradientFillPathMetaA[offset + 1] ?? 0));
      const clipEdges = this.countGradientClipPolygonEdges(profile, "gradientFillIndexedClipNodes");
      profile.add("gradientFillClipPolygonEdges", clipEdges);
      if (meshCount) {
        profile.add("gradientMeshFillDraws");
        profile.add("gradientMeshFillSegments", segmentCount);
        profile.add("gradientMeshTriangles", meshCount / 3);
      } else {
        profile.add("gradientAnalyticFillDraws");
        profile.add("gradientAnalyticFillSegments", segmentCount);
        if (profile.geometryDiagnostics && !this.localToClipRenderingEnabled) {
          // Estimate rasterized quad pixels, before clipping or fragment discard.
          // Round outward and clip to this pass's viewport; overlaps count again.
          const minX = Math.max(0, Math.floor((data.gradientFillPathMetaA[offset + 2] - cameraCenterX) * zoomValue + viewportWidth / 2));
          const minY = Math.max(0, Math.floor((data.gradientFillPathMetaA[offset + 3] - cameraCenterY) * zoomValue + viewportHeight / 2));
          const maxX = Math.min(viewportWidth, Math.ceil((data.gradientFillPathMetaB[offset] - cameraCenterX) * zoomValue + viewportWidth / 2));
          const maxY = Math.min(viewportHeight, Math.ceil((data.gradientFillPathMetaB[offset + 1] - cameraCenterY) * zoomValue + viewportHeight / 2));
          const pixels = Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
          profile.add("gradientAnalyticFillBBoxPixelsEstimate", pixels);
          // Keep the original full-scan baseline comparable after clip indexing.
          profile.add("gradientAnalyticFillClipEdgeTestsEstimate", pixels * clipEdges);
          // The quad actually rasterized, clamped to the clip chain by the
          // vertex stage with its one-pixel margin; empty when they are apart.
          const clipBounds = this.gradientClipBounds();
          const margin = 1 / Math.max(zoomValue, 1e-6);
          const low = [Math.max(data.gradientFillPathMetaA[offset + 2], clipBounds[0]) - margin,
            Math.max(data.gradientFillPathMetaA[offset + 3], clipBounds[1]) - margin];
          const high = [Math.min(data.gradientFillPathMetaB[offset], clipBounds[2]) + margin,
            Math.min(data.gradientFillPathMetaB[offset + 1], clipBounds[3]) + margin];
          const quadMinX = Math.max(0, Math.floor((low[0] - cameraCenterX) * zoomValue + viewportWidth / 2));
          const quadMinY = Math.max(0, Math.floor((low[1] - cameraCenterY) * zoomValue + viewportHeight / 2));
          const quadMaxX = Math.min(viewportWidth, Math.ceil((high[0] - cameraCenterX) * zoomValue + viewportWidth / 2));
          const quadMaxY = Math.min(viewportHeight, Math.ceil((high[1] - cameraCenterY) * zoomValue + viewportHeight / 2));
          const culled = low[0] > high[0] || low[1] > high[1];
          profile.add("gradientAnalyticFillQuadPixelsEstimate",
            culled ? 0 : Math.max(0, quadMaxX - quadMinX) * Math.max(0, quadMaxY - quadMinY));
        }
      }
    }
  }

  /**
   * The current clip chain's bounds, which a gradient fill's vertex stage
   * clamps its quad to. Unclipped draws stay unbounded, as do projected frames,
   * whose per-corner margins a single clamped rectangle cannot honour.
   */
  private gradientClipBounds(): ArrayLike<number> {
    const clip = this.vectorClipIndex, bounds = this.vectorClipBounds;
    if (clip < 0 || this.localToClipRenderingEnabled || !bounds || clip * 4 + 3 >= bounds.length) return UNBOUNDED_VECTOR_CLIP_BOUNDS;
    return bounds.subarray(clip * 4, clip * 4 + 4);
  }

  private drawGradientStrokeRun(
    runIndex: number,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    const data = this.gradientData;
    if (!data || runIndex < 0 || runIndex >= data.gradientStrokeRunCount) {
      return;
    }
    const segmentCount = Math.max(0, Math.trunc(data.gradientStrokeRunMetaA[runIndex * 4 + 1] ?? 0));
    if (segmentCount === 0) {
      return;
    }
    const gl = this.gl;
    const uniforms = this.gradientStrokeUniforms;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    profile?.beginSection("gradientStrokeSubmission");
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.gradientStrokeProgram);
    this.bindVectorClip(this.gradientStrokeProgram);
    gl.bindVertexArray(this.gradientPaintVao);

    for (let index = 0; index < this.gradientStrokeTextures.length; index += 1) {
      this.bindOrderedTexture(index, this.gradientStrokeTextures[index]);
    }
    for (let index = 0; index < this.gradientMetaTextures.length; index += 1) {
      this.bindOrderedTexture(5 + index, this.gradientMetaTextures[index]);
    }
    this.bindOrderedTexture(10, this.gradientLutTexture);

    gl.uniform1i(uniforms.uRunMetaTexA, 0);
    gl.uniform1i(uniforms.uEndpointsTex, 1);
    gl.uniform1i(uniforms.uPrimitiveMetaTex, 2);
    gl.uniform1i(uniforms.uPrimitiveBoundsTex, 3);
    gl.uniform1i(uniforms.uStylesTex, 4);
    this.setGradientUniforms(uniforms, 5, 10);
    gl.uniform2i(uniforms.uRunMetaTexSize, this.gradientStrokeRunTextureWidth, this.gradientStrokeRunTextureHeight);
    gl.uniform2i(uniforms.uSegmentTexSize, this.gradientStrokeSegmentTextureWidth, this.gradientStrokeSegmentTextureHeight);
    this.setGradientViewUniforms(uniforms, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
    gl.uniform1f(uniforms.uAAScreenPx, 0.9);
    gl.uniform1f(uniforms.uLocalUnitsPerPixel, this.localToClipRenderingEnabled ? this.localUnitsPerPixel : 1 / Math.max(zoomValue, 1e-6));
    gl.uniform1f(uniforms.uStrokeCurveEnabled, this.strokeCurveEnabled ? 1 : 0);
    gl.uniform1f(uniforms.uMinimumStrokeWidthPx, this.minimumStrokeWidthPixels(zoomValue));
    gl.uniform4f(
      uniforms.uVectorOverride,
      this.vectorOverrideColor[0],
      this.vectorOverrideColor[1],
      this.vectorOverrideColor[2],
      this.vectorOverrideOpacity
    );
    const primitiveColor = this.primitiveColors?.gradient("gradient-stroke", runIndex);
    gl.uniform4f(uniforms.uPrimitiveOverride, primitiveColor?.[0] ?? 0, primitiveColor?.[1] ?? 0, primitiveColor?.[2] ?? 0, primitiveColor ? 1 : 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, runIndex * 4, 4, segmentCount);
    this.frameDrawCalls++;
    profile?.endSection("gradientStrokeSubmission");
    profile?.add("gradientStrokeDraws");
    profile?.add("gradientStrokeSegments", segmentCount);
    if (profile) profile.add("gradientStrokeClipPolygonEdges",
      this.countGradientClipPolygonEdges(profile, "gradientStrokeIndexedClipNodes"));
  }

  private countGradientClipPolygonEdges(profile: RenderPerformanceProfiler,
    indexedCounter: "gradientFillIndexedClipNodes" | "gradientStrokeIndexedClipNodes"): number {
    const headers = this.vectorClipHeaders;
    if (!headers) return 0;
    let index = this.vectorClipIndex, edges = 0, indexedNodes = 0;
    for (let depth = 0; depth < headers.length / 4 && index >= 0 && index * 4 < headers.length; depth++) {
      // Indexed nodes retain their original edge count; rectangles have no polygon loop.
      const count = Math.max(0, headers[index * 4 + 2]);
      edges += count;
      if (count > 0 && headers[index * 4 + 3] >= 2) indexedNodes++;
      index = headers[index * 4];
    }
    profile.add(indexedCounter, indexedNodes);
    return edges;
  }

  private setGradientUniforms(
    uniforms: Readonly<Record<string, WebGLUniformLocation>>,
    firstMetaUnit: number,
    lutUnit: number
  ): void {
    const gl = this.gl;
    gl.uniform1i(uniforms.uGradientMetaTexA, firstMetaUnit);
    gl.uniform1i(uniforms.uGradientMetaTexB, firstMetaUnit + 1);
    gl.uniform1i(uniforms.uGradientMetaTexC, firstMetaUnit + 2);
    gl.uniform1i(uniforms.uGradientMetaTexD, firstMetaUnit + 3);
    gl.uniform1i(uniforms.uGradientMetaTexE, firstMetaUnit + 4);
    gl.uniform1i(uniforms.uGradientLutTex, lutUnit);
    gl.uniform2i(uniforms.uGradientMetaTexSize, this.gradientTextureWidth, this.gradientTextureHeight);
    gl.uniform1i(uniforms.uGradientCount, this.gradientData?.gradientCount ?? 0);
  }

  private setGradientViewUniforms(
    uniforms: Readonly<Record<string, WebGLUniformLocation>>,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    const gl = this.gl;
    gl.uniform2f(uniforms.uViewport, viewportWidth, viewportHeight);
    gl.uniform2f(uniforms.uCameraCenter, cameraCenterX, cameraCenterY);
    gl.uniform1f(uniforms.uZoom, zoomValue);
    gl.uniform1f(uniforms.uUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
    if (this.localToClipRenderingEnabled) {
      gl.uniformMatrix4fv(uniforms.uLocalToClip, false, this.localToClipMatrix);
    }
  }

  private prepareRasterProgram(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    const gl = this.gl;
    gl.useProgram(this.rasterProgram);
    this.bindVectorClip(this.rasterProgram);
    this.bindPaintFold(this.rasterProgram);
    gl.bindVertexArray(this.blitVao);
    if (!this.prepareOrderedProgram(this.rasterProgram)) return;
    gl.uniform1i(this.uRasterTex, 12);
    gl.uniform1i(this.uRasterMonoMips, 13);
    gl.uniform2f(this.uRasterViewport, viewportWidth, viewportHeight);
    gl.uniform2f(this.uRasterCameraCenter, cameraCenterX, cameraCenterY);
    gl.uniform1f(this.uRasterZoom, zoomValue);
    gl.uniform1f(this.uRasterUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
    if (this.localToClipRenderingEnabled) {
      gl.uniformMatrix4fv(this.uRasterLocalToClip, false, this.localToClipMatrix);
    }
  }

  private drawPageBackgrounds(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    if (this.pageRects.length === 0 || this.visiblePageRectCount === 0) {
      return;
    }
    const gl = this.gl;
    this.updatePageBackgroundInstances();
    const program = this.pageBackgroundProgram, uniforms = this.pageBackgroundUniforms;
    gl.useProgram(program);
    this.bindVectorClip(program);
    this.bindPaintFold(program);
    gl.bindVertexArray(this.pageBackgroundVao);
    this.bindOrderedTexture(12, this.pageBackgroundTexture);
    this.setGradientViewUniforms(uniforms, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
    gl.uniform1i(uniforms.uRasterTex, 12);
    gl.uniform1f(uniforms.uRasterOpacity, 1);
    gl.uniform1f(uniforms.uPagePlaceholderTime, pagePlaceholderTime());
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.visiblePageRectCount);
    this.frameDrawCalls++;
    if (this.performanceProfiler?.enabled) {
      this.performanceProfiler.add("pageBackgroundBatches");
      this.performanceProfiler.add("pageBackgroundInstances", this.visiblePageRectCount);
    }
  }

  /** Camera motion reuses page geometry until the visible page IDs change. */
  private updatePageBackgroundInstances(): void {
    const count = this.visiblePageRectCount, indices = this.visiblePageRectIndices;
    let changed = this.pageBackgroundSourceRects !== this.pageRects || this.pageBackgroundInstanceCount !== count;
    for (let i = 0; !changed && i < count; i++) changed = this.pageBackgroundPageIndices[i] !== indices[i];
    if (!changed) return;
    if (this.pageBackgroundPageIndices.length < count) {
      this.pageBackgroundPageIndices = new Uint32Array(count);
      this.pageBackgroundInstanceRects = new Float32Array(count * 5);
    }
    const rects = this.pageBackgroundInstanceRects;
    for (let i = 0; i < count; i++) {
      const source = indices[i] * 4, target = i * 5;
      this.pageBackgroundPageIndices[i] = indices[i];
      rects[target] = this.pageRects[source];
      rects[target + 1] = this.pageRects[source + 1];
      rects[target + 2] = Math.max(this.pageRects[source + 2] - this.pageRects[source], 1e-6);
      rects[target + 3] = Math.max(this.pageRects[source + 3] - this.pageRects[source + 1], 1e-6);
      rects[target + 4] = this.scene?.pendingPagePreviews?.[indices[i]] ? 1 : 0;
    }
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.pageBackgroundBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, rects.subarray(0, count * 5), this.gl.DYNAMIC_DRAW);
    this.pageBackgroundSourceRects = this.pageRects;
    this.pageBackgroundInstanceCount = count;
  }

  private setMultiplyBlend(): void {
    const gl = this.gl;
    if (this.multiplyPass === 0) gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    else gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawRasterLayerAtIndex(
    layerIndex: number,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number,
    statePrepared = false
  ): void {
    const layer = this.rasterLayers[layerIndex];
    if (!layer) {
      return;
    }
    if (layer.repeat) {
      this.drawRasterRepeatLayer(layer, viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      // Legacy flat passes prepare the ordinary program once for several
      // layers; restore it after the repeat's instanced program.
      if (statePrepared) this.prepareRasterProgram(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      return;
    }
    const gl = this.gl;
    if (!statePrepared) {
      this.prepareRasterProgram(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      if (this.multiplyPass != null) this.setMultiplyBlend();
      else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.uniform1f(this.uRasterOpacity, layer.opacity);
    gl.uniform4f(this.uRasterMatrixABCD, layer.matrix[0], layer.matrix[1], layer.matrix[2], layer.matrix[3]);
    gl.uniform2f(this.uRasterMatrixEF, layer.matrix[4], layer.matrix[5]);
    const seam = !layer.quad && !layer.uv && !layer.extraTiles?.length ? this.rasterTileSeams?.get(layerIndex) : undefined;
    gl.uniform4fv(this.uRasterSeamBounds, seam?.bounds ?? ZERO_RASTER_SEAM);
    gl.uniform4fv(this.uRasterSeamGaps, seam?.gaps ?? ZERO_RASTER_SEAM);
    gl.uniform2f(this.uRasterSeamMaxFootprint, seam?.maxFootprint[0] ?? 0, seam?.maxFootprint[1] ?? 0);
    // Tiles of one image never overlap, so each draws with the image's state.
    this.drawRasterTile(layer);
    for (const tile of layer.extraTiles ?? []) this.drawRasterTile(tile);
    if (!statePrepared && this.multiplyPass == null) {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }

  private drawRasterTile(tile: RasterTileGpu, repeat?: RasterRepeatGpu, uniforms?: Record<string, WebGLUniformLocation>): void {
    const gl = this.gl;
    this.bindOrderedTexture(12, tile.texture);
    // Unit 13 is shared with text through the ordinary ordered binding cache.
    this.bindOrderedTexture(13, tile.monochrome?.mipTexture ?? tile.texture);
    gl.uniform1f(uniforms?.uRasterMonochrome ?? this.uRasterMonochrome, tile.monochrome ? tile.interpolate === false ? tile.monochrome.coverage ? 5 : 4
      : tile.monochrome.compact ? 3 : tile.monochrome.coverage ? 2 : 1 : 0);
    gl.uniform1f(uniforms?.uRasterOpaque ?? this.uRasterOpaque, tile.compressionFormat ? 1 : 0);
    if (tile.monochrome) {
      gl.uniform2f(uniforms?.uRasterMonoSize ?? this.uRasterMonoSize, tile.monochrome.width, tile.monochrome.height);
      gl.uniform4fv(uniforms?.uRasterMonoColor0 ?? this.uRasterMonoColor0, tile.monochrome.colors.subarray(0, 4));
      gl.uniform4fv(uniforms?.uRasterMonoColor1 ?? this.uRasterMonoColor1, tile.monochrome.colors.subarray(4, 8));
    }
    gl.uniform4fv(uniforms?.uRasterQuad ?? this.uRasterQuad, tile.quad ?? WHOLE_RASTER_RECT);
    gl.uniform4fv(uniforms?.uRasterUv ?? this.uRasterUv, tile.uv ?? WHOLE_RASTER_RECT);
    if (repeat) {
      // GLsizei is the API's signed 32-bit draw count, not a document limit.
      for (let first = 0; first < repeat.count; first += 0x7fffffff) {
        const count = Math.min(0x7fffffff, repeat.count - first);
        if (first) {
          gl.bindBuffer(gl.ARRAY_BUFFER, repeat.buffer);
          gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, first * 24);
          gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 24, first * 24 + 16);
        }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count); this.frameDrawCalls++;
      }
      if (repeat.count > 0x7fffffff) {
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 0);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 24, 16);
      }
    } else { gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); this.frameDrawCalls++; }
  }

  private rasterRepeatProgram: { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation> } | null = null;

  private drawRasterRepeatLayer(layer: RasterLayerGpu, width: number, height: number, x: number, y: number, zoom: number): void {
    const gl = this.gl;
    if (!this.rasterRepeatProgram) {
      let fragment = monochromeRasterFragmentGlsl(RASTER_FRAGMENT_SHADER_SOURCE);
      if (this.paintFoldUnit >= 0) fragment = paintFoldFragmentGlsl(fragment, true);
      const program = this.createProgram(rasterRepeatVertexGlsl(RASTER_VERTEX_SHADER_SOURCE), fragment);
      try {
        const uniforms = this.mustGetUniformMap(program, ["uViewport", "uCameraCenter", "uZoom", "uUseLocalToClip", "uLocalToClip",
          "uRasterTex", "uRasterOpacity", "uRasterQuad", "uRasterUv", "uRasterMonochrome", "uRasterMonoMips", "uRasterMonoSize",
          "uRasterMonoColor0", "uRasterMonoColor1", "uRasterOpaque"]);
        if (this.paintFoldUnit >= 0) { gl.useProgram(program); gl.uniform1i(gl.getUniformLocation(program, "uPaintMask"), this.paintFoldUnit); }
        this.rasterRepeatProgram = { program, uniforms };
      } catch (error) { gl.deleteProgram(program); throw error; }
    }
    const { program, uniforms } = this.rasterRepeatProgram;
    gl.useProgram(program); this.bindVectorClip(program); this.bindPaintFold(program);
    gl.bindVertexArray(layer.repeat!.vao);
    this.setGradientViewUniforms(uniforms, width, height, x, y, zoom);
    gl.uniform1i(uniforms.uRasterTex, 12); gl.uniform1i(uniforms.uRasterMonoMips, 13);
    gl.uniform1f(uniforms.uRasterOpacity, layer.opacity);
    if (this.multiplyPass != null) this.setMultiplyBlend();
    else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawRasterTile(layer, layer.repeat, uniforms);
    for (const tile of layer.extraTiles ?? []) this.drawRasterTile(tile, layer.repeat, uniforms);
    if (this.performanceProfiler?.enabled) {
      this.performanceProfiler.add("rasterRepeatDraws");
      this.performanceProfiler.add("rasterRepeatCells", layer.repeat!.count);
    }
    if (this.multiplyPass == null) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawRasterStripBatch(
    batch: RasterStripBatchGpu,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    const gl = this.gl;
    const { program, uniforms } = this.rasterStripProgram!;
    gl.useProgram(program);
    this.bindVectorClip(program);
    gl.bindVertexArray(batch.vao);
    gl.uniform2f(uniforms.uViewport, viewportWidth, viewportHeight);
    gl.uniform2f(uniforms.uCameraCenter, cameraCenterX, cameraCenterY);
    gl.uniform1f(uniforms.uZoom, zoomValue);
    gl.uniform1f(uniforms.uUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
    if (this.localToClipRenderingEnabled) gl.uniformMatrix4fv(uniforms.uLocalToClip, false, this.localToClipMatrix);
    this.bindOrderedTexture(12, batch.texture);
    gl.uniform1i(uniforms.uRasterStripTex, 12);
    gl.uniform2f(uniforms.uRasterStripSize, batch.width, batch.height);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.count);
    this.frameDrawCalls++;
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Draw only the visible contiguous part of an atlas, in source paint order. */
  private drawRasterAtlasBatch(batch: RasterAtlasBatchGpu, first: number, count: number,
    width: number, height: number, x: number, y: number, zoom: number): void {
    const gl = this.gl, { program, uniforms } = this.rasterAtlasProgram!;
    gl.useProgram(program);
    this.bindVectorClip(program);
    this.bindPaintFold(program);
    gl.bindVertexArray(batch.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
    for (let attribute = 0; attribute < 3; attribute++) {
      gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, 48, (first - batch.first) * 48 + attribute * 16);
    }
    if (this.prepareOrderedProgram(program)) {
      this.setGradientViewUniforms(uniforms, width, height, x, y, zoom);
      gl.uniform1i(uniforms.uRasterAtlasTex, 12);
    }
    this.bindOrderedTexture(12, batch.texture);
    gl.uniform2f(uniforms.uRasterAtlasSize, batch.width, batch.height);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    this.frameDrawCalls++;
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Reuse canonical image textures, including images too large for the atlas. */
  private drawRasterTextureBatch(textures: readonly WebGLTexture[], count: number,
    width: number, height: number, x: number, y: number, zoom: number): boolean {
    const gl = this.gl;
    if (this.rasterTextureBatchUnavailable) return false;
    if (!this.rasterTextureBatch) {
      let program: WebGLProgram | null = null, buffer: WebGLBuffer | null = null, vao: WebGLVertexArrayObject | null = null;
      try {
        const fragment = this.paintFoldUnit >= 0
          ? paintFoldFragmentGlsl(RASTER_TEXTURE_BATCH_FRAGMENT_GLSL, true) : RASTER_TEXTURE_BATCH_FRAGMENT_GLSL;
        program = this.createProgram(RASTER_TEXTURE_BATCH_VERTEX_GLSL, fragment);
        const uniforms = this.mustGetUniformMap(program, ["uViewport", "uCameraCenter", "uZoom", "uUseLocalToClip",
          "uLocalToClip", ...Array.from({ length: RASTER_BATCH_TEXTURES }, (_, i) => `uRasterBatchTex${i}`)]);
        buffer = this.mustCreateBuffer(); vao = this.createVertexArray();
        this.initializeRasterTextureBatchVao(buffer, vao);
        if (this.paintFoldUnit >= 0) {
          gl.useProgram(program);
          gl.uniform1i(gl.getUniformLocation(program, "uPaintMask"), this.paintFoldUnit);
        }
        this.rasterTextureBatch = { program, uniforms, buffer, vao };
      } catch (error) {
        gl.deleteProgram(program); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao);
        this.rasterTextureBatchUnavailable = true;
        console.warn("Raster texture batching unavailable; drawing original image layers.", error);
        return false;
      }
    }
    const { program, uniforms } = this.rasterTextureBatch;
    gl.useProgram(program); this.bindVectorClip(program); this.bindPaintFold(program);
    this.bindRasterTextureBatchGeometry(count);
    if (this.prepareOrderedProgram(program)) {
      this.setGradientViewUniforms(uniforms, width, height, x, y, zoom);
      for (let unit = 0; unit < RASTER_BATCH_TEXTURES; unit++) gl.uniform1i(uniforms[`uRasterBatchTex${unit}`], unit);
    }
    // Every declared sampler needs a complete texture, even an unused slot.
    for (let unit = 0; unit < RASTER_BATCH_TEXTURES; unit++) this.bindOrderedTexture(unit, textures[unit] ?? textures[0]);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    this.frameDrawCalls++;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    if (profile?.geometryDiagnostics) this.profileRasterTextureQuadAreas(profile, width, height, x, y, zoom, count);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }

  private initializeRasterTextureBatchVao(buffer: WebGLBuffer, vao: WebGLVertexArrayObject): void {
    const gl = this.gl;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let attribute = 0; attribute < 7; attribute++) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, attribute === 6 ? 2 : attribute === 2 ? 3 : 4, gl.FLOAT, false,
        RASTER_BATCH_INSTANCE_FLOATS * 4, attribute * 16);
      gl.vertexAttribDivisor(attribute, 1);
    }
  }

  private bindRasterTextureBatchGeometry(count: number): void {
    const gl = this.gl, data = this.rasterTextureBatchInstances!;
    const length = count * RASTER_BATCH_INSTANCE_FLOATS, bytes = length * 4;
    const slot = this.rasterTextureBatchCacheCursor++;
    const cache = this.rasterTextureBatchCache ??= [];
    this.rasterTextureBatchCacheBytes ??= 0;
    let cached = cache[slot];
    let matches = cached?.instances.length === length;
    if (matches) for (let i = 0; i < length; i++) {
      if (cached!.instances[i] !== data[i]) { matches = false; break; }
    }
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    if (matches) {
      gl.bindVertexArray(cached!.vao);
      profile?.add("rasterTextureBatchCacheHits");
      return;
    }
    profile?.add("rasterTextureBatchCacheMisses");
    if (!this.rasterTextureBatchCacheUnavailable && slot < MAX_RASTER_TEXTURE_BATCH_CACHE_ENTRIES &&
        this.rasterTextureBatchCacheBytes - (cached?.instances.byteLength ?? 0) + bytes <= MAX_RASTER_TEXTURE_BATCH_CACHE_BYTES) {
      let buffer: WebGLBuffer | null = null, vao: WebGLVertexArrayObject | null = null;
      try {
        if (!cached) {
          buffer = this.mustCreateBuffer(); vao = this.createVertexArray();
          this.initializeRasterTextureBatchVao(buffer, vao);
          cached = { buffer, vao, instances: new Float32Array(0) };
        }
        gl.bindVertexArray(cached.vao); gl.bindBuffer(gl.ARRAY_BUFFER, cached.buffer);
        const instances = data.slice(0, length);
        gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW);
        this.rasterTextureBatchCacheBytes += bytes - cached.instances.byteLength;
        cached.instances = instances; cache[slot] = cached;
        profile?.add("rasterTextureInstanceUploadBytes", bytes);
        return;
      } catch (error) {
        if (cache[slot] === cached && cached) {
          this.rasterTextureBatchCacheBytes -= cached.instances.byteLength;
          gl.deleteBuffer(cached.buffer); gl.deleteVertexArray(cached.vao);
          cache[slot] = undefined;
        }
        gl.deleteBuffer(buffer); gl.deleteVertexArray(vao);
        this.rasterTextureBatchCacheUnavailable = true;
        console.warn("Raster batch geometry cache unavailable; streaming image instances.", error);
      }
    }
    const streaming = this.rasterTextureBatch!;
    gl.bindVertexArray(streaming.vao); gl.bindBuffer(gl.ARRAY_BUFFER, streaming.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, length), gl.DYNAMIC_DRAW);
    profile?.add("rasterTextureInstanceUploadBytes", bytes);
  }

  private destroyRasterTextureBatchCache(): void {
    for (const entry of this.rasterTextureBatchCache ?? []) {
      if (!entry) continue;
      this.gl.deleteBuffer(entry.buffer); this.gl.deleteVertexArray(entry.vao);
    }
    this.rasterTextureBatchCache = [];
    this.rasterTextureBatchCacheBytes = 0;
    this.rasterTextureBatchCacheCursor = 0;
  }

  /** Opt-in bounds estimates for original-texture image batches only. */
  private profileRasterTextureQuadAreas(profile: RenderPerformanceProfiler, width: number, height: number,
    cameraX: number, cameraY: number, zoom: number, count: number): void {
    if (this.localToClipRenderingEnabled || !(zoom > 0) || !Number.isFinite(zoom)) return;
    const data = this.rasterTextureBatchInstances!;
    const margin = Math.max(1 / Math.max(zoom, 1e-6), 1e-4);
    let originalPixels = 0, quadPixels = 0, tested = 0, bounded = 0, culled = 0;
    for (let instance = 0; instance < count; instance++) {
      const offset = instance * RASTER_BATCH_INSTANCE_FLOATS;
      const a = data[offset], b = data[offset + 1], c = data[offset + 2], d = data[offset + 3];
      const e = data[offset + 4], f = data[offset + 5];
      const pixels = (u0: number, v0: number, u1: number, v1: number): number => {
        const x0 = e + Math.min(a * u0, a * u1) + Math.min(c * v0, c * v1);
        const y0 = f + Math.min(b * u0, b * u1) + Math.min(d * v0, d * v1);
        const x1 = e + Math.max(a * u0, a * u1) + Math.max(c * v0, c * v1);
        const y1 = f + Math.max(b * u0, b * u1) + Math.max(d * v0, d * v1);
        return Math.max(0, Math.min(width, Math.ceil((x1 - cameraX) * zoom + width / 2)) -
          Math.max(0, Math.floor((x0 - cameraX) * zoom + width / 2))) *
          Math.max(0, Math.min(height, Math.ceil((y1 - cameraY) * zoom + height / 2)) -
          Math.max(0, Math.floor((y0 - cameraY) * zoom + height / 2)));
      };
      originalPixels += pixels(0, 0, 1, 1);
      const clip = data[offset + 7];
      if (clip >= 0 && clip * 4 + 3 < (this.vectorClipBounds?.length ?? 0)) tested++;
      let u0 = data[offset + 12], v0 = data[offset + 13], u1 = data[offset + 14], v1 = data[offset + 15];
      if (u0 > u1 || v0 > v1) { bounded++; culled++; continue; }
      u0 = Math.max(0, u0 - data[offset + 9] * margin); v0 = Math.max(0, v0 - data[offset + 10] * margin);
      u1 = Math.min(1, u1 + data[offset + 9] * margin); v1 = Math.min(1, v1 + data[offset + 10] * margin);
      if (u0 > u1 || v0 > v1) { bounded++; culled++; continue; }
      if (u0 > 0 || v0 > 0 || u1 < 1 || v1 < 1) bounded++;
      quadPixels += pixels(u0, v0, u1, v1);
    }
    profile.add("rasterTextureUnclippedQuadPixelsEstimate", originalPixels);
    profile.add("rasterTextureQuadPixelsEstimate", quadPixels);
    profile.add("rasterTextureClipBoundsTestedInstances", tested);
    profile.add("rasterTextureClipBoundedInstances", bounded);
    profile.add("rasterTextureClipCulledInstances", culled);
  }

  private drawRasterLayer(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom
  ): void {
    if (this.rasterLayers.length === 0 && this.pageRects.length === 0) {
      return;
    }

    const gl = this.gl;
    this.drawPageBackgrounds(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);

    if (this.rasterLayers.length === 0) {
      return;
    }

    this.prepareRasterProgram(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const command of this.orderedGradientPaintCommands) {
      if (command.kind === "raster") {
        this.drawRasterLayerAtIndex(
          command.index,
          viewportWidth,
          viewportHeight,
          cameraCenterX,
          cameraCenterY,
          zoomValue,
          true
        );
      }
    }
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /**
   * Draws search highlights with the live camera uniforms in the same frame
   * as the scene, on top of all content and outside any cached layer.
   */
  private drawSearchHighlights(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom
  ): void {
    if (this.primitiveHighlights) {
      const scale = this.resolveClientToPixelScale();
      this.frameDrawCalls += this.primitiveHighlights.draw(this.localToClipRenderingEnabled ? this.localToClipMatrix :
        createOrthographicLocalToClip(cameraCenterX, cameraCenterY, zoomValue, viewportWidth, viewportHeight),
        this.localToClipRenderingEnabled && this.scene
          ? estimateHighlightLocalUnitsPerPixel(this.localToClipMatrix, { width: viewportWidth, height: viewportHeight }, this.scene.bounds)
          : 1 / Math.max(zoomValue, 1e-6), Math.max(scale.x, scale.y));
    }
    if (this.highlightOthersCount === 0 && this.highlightCurrentCount === 0 && this.highlightSelectionCount === 0) {
      return;
    }

    const gl = this.gl;
    gl.useProgram(this.highlightProgram);
    gl.uniform2f(this.uHighlightViewport, viewportWidth, viewportHeight);
    gl.uniform2f(this.uHighlightCameraCenter, cameraCenterX, cameraCenterY);
    gl.uniform1f(this.uHighlightZoom, zoomValue);
    gl.uniform1f(this.uHighlightMinSizePx, HIGHLIGHT_MIN_SIZE_PX);
    gl.uniform1f(this.uHighlightUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
    if (this.localToClipRenderingEnabled) {
      gl.uniformMatrix4fv(this.uHighlightLocalToClip, false, this.localToClipMatrix);
    }

    // Selection first so the search current-match ring stays visible on top.
    if (this.highlightSelectionCount > 0) {
      gl.bindVertexArray(this.highlightSelectionVao);
      this.drawHighlightBatch(this.highlightSelectionCount, HIGHLIGHT_SELECTION_FILL, HIGHLIGHT_SELECTION_BORDER, HIGHLIGHT_SELECTION_BORDER_PX);
    }
    if (this.highlightOthersCount > 0) {
      gl.bindVertexArray(this.highlightOthersVao);
      this.drawHighlightBatch(this.highlightOthersCount, HIGHLIGHT_OTHER_FILL, HIGHLIGHT_OTHER_BORDER, HIGHLIGHT_OTHER_BORDER_PX);
    }
    if (this.highlightCurrentCount > 0) {
      gl.bindVertexArray(this.highlightCurrentVao);
      this.drawHighlightBatch(
        this.highlightCurrentCount,
        HIGHLIGHT_CURRENT_FILL,
        HIGHLIGHT_CURRENT_BORDER,
        HIGHLIGHT_CURRENT_BORDER_PX
      );
    }
    gl.bindVertexArray(null);
  }

  private drawHighlightBatch(
    instanceCount: number,
    fillColor: readonly number[],
    borderColor: readonly number[],
    borderPx: number
  ): void {
    const gl = this.gl;
    gl.uniform4f(this.uHighlightFillColor, fillColor[0], fillColor[1], fillColor[2], fillColor[3]);
    gl.uniform4f(this.uHighlightBorderColor, borderColor[0], borderColor[1], borderColor[2], borderColor[3]);
    gl.uniform1f(this.uHighlightBorderPx, borderPx);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instanceCount);
    this.frameDrawCalls++;
  }

  private uploadVectorClips(scene: VectorScene): void {
    const gl = this.gl;
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (gl.isContextLost?.()) {
      throw new Error("WebGL context was lost before uploading vector clipping.");
    }
    if (!Number.isSafeInteger(maxSize) || maxSize < 1) {
      throw new Error("WebGL did not report a valid maximum texture size for vector clipping.");
    }
    this.rasterTextureClipBounds = new WeakMap();
    if (this.vectorClipTexture) gl.deleteTexture(this.vectorClipTexture);
    if (this.vectorClipBoundsTexture) gl.deleteTexture(this.vectorClipBoundsTexture);
    this.vectorClipBoundsTexture = null;
    // Optional spatial indices accelerate exact clipping at any zoom.
    // Highlight overlays pack their own few clips with bands.
    const data = packVectorClips(scene.clipPaths, Math.min(MAX_VECTOR_CLIP_TEXELS, maxSize ** 2), { cells: true,
      exclusive: getEditorSceneTranslationHint(scene)?.changedClips?.length ? new Set(getEditorSceneTranslationHint(scene)!.changedClips) : undefined,
      onStats: stats => { this.vectorClipPackingStats = stats; } });
    this.vectorClipStoreTexels = data.length / 4;
    this.vectorClipHeaders = data.slice(0, (scene.clipPaths?.length ?? 0) * 4);
    this.vectorClipBounds = vectorClipChainBounds(scene.clipPaths);
    const texels = data.length / 4;
    const width = Math.min(maxSize, Math.max(1, Math.ceil(Math.sqrt(texels))));
    this.vectorClipTextureWidth = width;
    const height = Math.ceil(texels / width);
    if (height > maxSize) throw new RangeError("Vector clip data exceeds GPU texture capacity.");
    const padded = new Float32Array(width * height * 4); padded.set(data);
    this.vectorClipTexture = gl.createTexture();
    if (!this.vectorClipTexture) throw new Error("Unable to allocate the vector clip texture.");
    gl.bindTexture(gl.TEXTURE_2D, this.vectorClipTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, padded);
    if (this.vectorClipBounds.length) {
      try {
        const count = this.vectorClipBounds.length / 4;
        const boundsWidth = Math.min(maxSize, Math.ceil(Math.sqrt(count)));
        const boundsHeight = Math.ceil(count / boundsWidth);
        if (boundsHeight > maxSize) {
          throw new RangeError("Fill clip bounds exceed GPU texture capacity.");
        }
        const boundsData = new Float32Array(boundsWidth * boundsHeight * 4);
        boundsData.set(this.vectorClipBounds);
        this.vectorClipBoundsTexture = gl.createTexture();
        if (!this.vectorClipBoundsTexture) throw new Error("Unable to allocate the fill clip bounds texture.");
        gl.bindTexture(gl.TEXTURE_2D, this.vectorClipBoundsTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, boundsWidth, boundsHeight, 0, gl.RGBA, gl.FLOAT, boundsData);
      } catch (error) {
        gl.deleteTexture(this.vectorClipBoundsTexture);
        this.vectorClipBoundsTexture = null;
        console.warn("Fill clip bounds unavailable; drawing original fill quads.", error);
      }
    }
    this.vectorClipIndex = -1;
  }

  private bindVectorClip(program: WebGLProgram): void {
    const ordered = this.vectorClipIndex === -2;
    // Uniforms are per program, so within an ordered frame each holds its last
    // value until this program itself needs another.
    const cached = ordered || this.orderedStateActive;
    const paintState = (this.paintShapeOnly ? 1 : 0) | (this.multiplyPass == null ? 0 : 2);
    if (!cached || this.orderedPaintUniformStates?.get(program) !== paintState) {
      if (!this.paintShapeUniforms.has(program)) this.paintShapeUniforms.set(program, this.gl.getUniformLocation(program, "uPdfShapeOnly"));
      this.gl.uniform1f(this.paintShapeUniforms.get(program)!, this.paintShapeOnly ? 1 : 0);
      if (this.multiplyUniforms) {
        if (!this.multiplyUniforms.has(program)) this.multiplyUniforms.set(program, this.gl.getUniformLocation(program, "uHeprMultiply"));
        this.gl.uniform1i(this.multiplyUniforms.get(program)!, this.multiplyPass == null ? 0 : 1);
      }
      if (cached) this.orderedPaintUniformStates?.set(program, paintState);
      else this.orderedPaintUniformStates?.delete(program);
    }
    const gl = this.gl;
    let locations = this.vectorClipUniforms.get(program);
    if (!locations) {
      locations = [gl.getUniformLocation(program, "uVectorClipTex"), gl.getUniformLocation(program, "uVectorClipIndex")];
      this.vectorClipUniforms.set(program, locations);
    }
    const unit = this.usesDedicatedPaintUnits() ? 18 : 15;
    this.bindOrderedTexture(unit, this.vectorClipTexture);
    const clipState = this.vectorClipIndex * 32 + unit;
    if (cached && this.orderedClipStates?.get(program) === clipState) return;
    gl.uniform1i(locations[0], unit);
    gl.uniform1f(locations[1], this.vectorClipIndex);
    if (cached) (this.orderedClipStates ??= new Map()).set(program, clipState);
    else this.orderedClipStates?.delete(program);
  }

  private bindOrderedTexture(unit: number, texture: WebGLTexture | null): void {
    const bindings = this.orderedTextureBindings;
    if (bindings && (this.vectorClipIndex === -2 || this.orderedStateActive)) {
      if (bindings[unit] === texture) {
        return;
      }
      bindings[unit] = texture;
    }
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
  }

  private initializePaintFold(): void {
    const gl = this.gl;
    const texture = this.mustCreateTexture();
    gl.activeTexture(gl.TEXTURE0 + this.paintFoldUnit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.of(255, 255, 255, 255));
    gl.activeTexture(gl.TEXTURE0);
    this.paintFoldNeutralTexture = texture;
    for (const program of [this.fillProgram, this.gradientFillProgram, this.rasterProgram, this.pageBackgroundProgram]) {
      gl.useProgram(program);
      gl.uniform4f(this.paintFoldLocations(program)[0], 1, 0, 0, 0);
      gl.uniform1i(gl.getUniformLocation(program, "uPaintMask"), this.paintFoldUnit);
      (this.paintFoldStates ??= new Map()).set(program, null);
    }
    gl.useProgram(null);
  }

  private paintFoldLocations(program: WebGLProgram): [WebGLUniformLocation | null, WebGLUniformLocation | null, WebGLUniformLocation | null] {
    let locations = this.paintFoldUniforms.get(program);
    if (!locations) {
      locations = [this.gl.getUniformLocation(program, "uPaintFold"),
        this.gl.getUniformLocation(program, "uPaintMaskWeights"),
        this.gl.getUniformLocation(program, "uPaintMaskGradient")];
      this.paintFoldUniforms.set(program, locations);
    }
    return locations;
  }

  /** Gives a foldable paint program the current fold, or none. */
  private bindPaintFold(program: WebGLProgram): void {
    if (!(this.paintFoldUnit >= 0)) return;
    const fold = this.paintFold;
    if (fold?.mask) this.bindOrderedTexture(this.paintFoldUnit, fold.mask);
    // Each folded paint brings a fold of its own, so identity tells whether
    // this program already holds it.
    const states = this.paintFoldStates ??= new Map();
    if (states.get(program) === fold) return;
    states.set(program, fold);
    const [location, weights, gradient] = this.paintFoldLocations(program);
    if (!fold?.mask) { this.gl.uniform4f(location, fold?.opacity ?? 1, 0, 0, 0); return; }
    const value = fold.weights;
    this.gl.uniform4f(location, fold.opacity, fold.gradient ? 2 : 1, value[4], 0);
    if (fold.gradient) this.gl.uniform4fv(gradient, fold.gradient);
    this.gl.uniform4f(weights, value[0], value[1], value[2], value[3]);
  }

  /**
   * A leaf whose group chain can fold onto it: one fill path, analytic
   * gradient fill or image, each covering a pixel at most once. Mesh
   * gradients may overlap themselves and keep their group.
   */
  private canFoldPaint(run: VectorDrawRun): boolean {
    if (!(this.paintFoldUnit >= 0) || run.count !== 1) return false;
    if (run.kind === "fill" || run.kind === "raster") return true;
    return run.kind === "gradient-fill" && !(this.gradientMeshRanges?.[run.first * 2 + 1] ?? 0);
  }

  /**
   * Drops what the ordered binding cache believes about GL state. It holds for
   * a frame of ordered batches. A composite pass between two spans binds its
   * own program and sampler units; only when those units overlap the paint
   * units (0-18) does each span have to start afresh.
   */
  private invalidateOrderedState(): void {
    if ((this.paintCompositor?.firstUnit ?? 0) > ORDERED_PAINT_LAST_UNIT) return;
    this.resetOrderedState();
  }

  private resetOrderedState(): void {
    if (this.orderedTextureBindings) this.orderedTextureBindings.length = 0;
    this.orderedUniformPrograms?.clear();
    this.orderedPaintUniformStates?.clear();
    this.orderedClipStates?.clear();
  }

  /**
   * Whether a draw must set its program's frame-invariant uniforms. Ordered
   * frames set them once per program: instance-clipped batches and canonical
   * paints share the dedicated sampler slots there, and only the clip index,
   * which `bindVectorClip` tracks, tells them apart.
   */
  private prepareOrderedProgram(program: WebGLProgram): boolean {
    if (this.vectorClipIndex !== -2 && !this.orderedStateActive) return true;
    if (this.orderedUniformPrograms.has(program)) return false;
    this.orderedUniformPrograms.add(program);
    return true;
  }

  /**
   * Stroke, fill and text textures keep separate sampler slots whenever an
   * ordered frame or batch draws; other paths retain their original slots.
   */
  private usesDedicatedPaintUnits(): boolean {
    return (this.vectorClipIndex === -2 || this.orderedStateActive) && this.orderedDedicatedTextureUnits;
  }

  private bindOrderedInstanceAttribute(location: number, first: number): void {
    const gl = this.gl;
    if (this.vectorClipIndex === -2) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.orderedInstanceBuffer);
      gl.vertexAttribPointer(location, 1, gl.FLOAT, false, 8, first * 8);
      if (!this.orderedInstanceVaos?.has(location)) {
        gl.enableVertexAttribArray(4);
        gl.vertexAttribDivisor(4, 1);
        this.orderedInstanceVaos?.add(location);
      }
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 8, first * 8 + 4);
    } else {
      gl.disableVertexAttribArray(4);
      this.orderedInstanceVaos?.delete(location);
      gl.vertexAttribPointer(location, 1, gl.FLOAT, false, 4, first * 4);
    }
  }

  private drawSourceOrderedContent(width: number, height: number, x: number, y: number, zoom: number,
    framebuffer: WebGLFramebuffer | null = null): number {
    // A new frame trusts no GL state left by uploads, overlays or other paths.
    this.rasterTextureBatchCacheCursor = 0;
    this.resetOrderedState();
    this.orderedInstanceVaos?.clear();
    this.orderedStateActive = true;
    try {
      return this.drawSourceOrderedFrame(width, height, x, y, zoom, framebuffer);
    } finally {
      this.orderedStateActive = false;
      const cache = this.rasterTextureBatchCache;
      if (cache && this.rasterTextureBatchCacheCursor < cache.length) {
        for (let i = this.rasterTextureBatchCacheCursor; i < cache.length; i++) {
          const entry = cache[i];
          if (!entry) continue;
          this.gl.deleteBuffer(entry.buffer); this.gl.deleteVertexArray(entry.vao);
          this.rasterTextureBatchCacheBytes -= entry.instances.byteLength;
        }
        cache.length = this.rasterTextureBatchCacheCursor;
      }
      const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
      profile?.add("rasterTextureBatchCacheBytes", this.rasterTextureBatchCacheBytes ?? 0);
    }
  }

  private drawSourceOrderedFrame(width: number, height: number, x: number, y: number, zoom: number,
    framebuffer: WebGLFramebuffer | null): number {
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    this.vectorClipIndex = -1;
    if (this.rasterRenderingEnabled) this.drawPageBackgrounds(width, height, x, y, zoom);
    let strokes = 0;
    profile?.beginSection("paintVisibility");
    const view = this.localToClipRenderingEnabled ? this.orderedCullingBounds : vectorViewBounds(width, height, x, y, zoom);
    const minimumStrokePixels = this.minimumStrokeWidthPixels(zoom);
    const cullingPadding = Math.max(this.orderedBatches?.cullingPadding ?? 0, minimumStrokePixels / Math.max(zoom, 1e-6));
    const candidates = this.orderedRunCuller?.select(view, 1 / Math.max(zoom, 1e-6), cullingPadding) ?? this.scene!.drawRuns!;
    const visibility = this.optionalContentVisibility;
    const paintVisibility = this.scenePaintVisibility ??= new ScenePaintVisibility(this.scene!);
    paintVisibility.setVisibility(visibility);
    const runs = paintVisibility.select(candidates);
    profile?.endSection("paintVisibility");
    profile?.add("visiblePaints", runs.length);
    profile?.add("sourcePaints", this.scene!.drawRuns!.length);
    profile?.add("fillClipBoundsAvailable", this.vectorClipBoundsTexture ? 1 : 0);
    profile?.add("fillClipBoundsTexels", this.vectorClipBoundsTexture ? this.vectorClipBounds.length / 4 : 0);
    profile?.add("vectorClipStoreTexels", this.vectorClipStoreTexels ?? 0);
    if (profile && this.vectorClipPackingStats) {
      const stats = this.vectorClipPackingStats;
      profile.add("vectorClipUniquePayloads", stats.uniquePayloads);
      profile.add("vectorClipSharedPayloads", stats.sharedPayloads);
      profile.add("vectorClipRectangleNodes", stats.rectangleNodes);
      profile.add("vectorClipCellIndexedNodes", stats.cellIndexedNodes);
      profile.add("vectorClipBandIndexedNodes", stats.bandIndexedNodes);
      profile.add("vectorClipUnindexedPolygonNodes", stats.unindexedPolygonNodes);
      profile.add("vectorClipCoarsenedCellNodes", stats.coarsenedCellNodes);
    }
    this.orderedRunsCulled = runs.length < this.scene!.drawRuns!.length;
    // Paints reorder only within a compositor span, so the ordered instance
    // plan is valid with or without transparency groups.
    const plan = this.orderedBatches;
    profile?.beginSection("batchPreparation");
    if (this.orderedTextLod) this.updateTextLodSelection(width, height, x, y, zoom);
    const unitsPerPixel = this.localToClipRenderingEnabled ? null : 1 / Math.max(zoom, 1e-6);
    // Composite targets may use a coarser pixel grid; its fill footprint is
    // not described by the presentation scale used for scheduling/stroke LOD.
    const rebuilt = plan?.update(runs, unitsPerPixel === null ? null : unitsPerPixel * Math.max(1, minimumStrokePixels), view,
      paintVisibility.requiresCompositing ? null : unitsPerPixel) ?? false;
    profile?.endSection("batchPreparation");
    this.orderedRunsCulled ||= this.strokeRenderingEnabled && (plan?.culledSegmentCount ?? 0) > 0;
    this.orderedRunsCulled ||= this.fillRenderingEnabled && (plan?.culledFillCount ?? 0) > 0;
    if (plan && rebuilt) {
      profile?.add("batchRebuilds");
      profile?.add("instanceUploadBytes", plan.instanceCount * 8);
      profile?.beginSection("instanceUpload");
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.orderedInstanceBuffer);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, plan.floatInstances.subarray(0, plan.instanceCount * 2), this.gl.DYNAMIC_DRAW);
      profile?.endSection("instanceUpload");
    }
    // Mixed paints keep the existing scheduled instance order. Composited spans
    // retain their individual programs and surface/fold state.
    let mixed: MixedVectorBatches | null = null;
    if (plan && !paintVisibility.requiresCompositing && this.mixedVectorBatchingEnabled &&
        (this.fillRenderingEnabled || this.strokeRenderingEnabled) && !this.mixedVectorBatchingUnavailable) {
      profile?.beginSection("batchPreparation");
      mixed = this.prepareMixedVectorBatches(plan);
      profile?.endSection("batchPreparation");
    }
    const rasterIndices: number[] = [], rasterTextures: WebGLTexture[] = [];
    const drawSingleRaster = (index: number, allowAtlas = true): void => {
      profile?.add("drawBatches"); profile?.add("rasterInstances");
      const atlas = allowAtlas && this.multiplyPass == null ? this.rasterAtlasBatches?.get(index) : undefined;
      if (atlas) {
        this.drawRasterAtlasBatch(atlas, index, 1, width, height, x, y, zoom);
        profile?.add("rasterAtlasBatches");
      } else {
        const before = this.frameDrawCalls;
        this.drawRasterLayerAtIndex(index, width, height, x, y, zoom);
        profile?.add("rasterStandaloneDraws", this.frameDrawCalls - before);
      }
    };
    const flushRaster = (): void => {
      if (!rasterIndices.length) return;
      const clip = this.vectorClipIndex;
      // The batch shader reads each instance's clip rather than this uniform.
      this.vectorClipIndex = -1;
      try {
        if (rasterIndices.length > 1 && this.drawRasterTextureBatch(rasterTextures, rasterIndices.length, width, height, x, y, zoom)) {
          profile?.add("drawBatches"); profile?.add("rasterTextureBatches");
          profile?.add("rasterTextureBatchInstances", rasterIndices.length);
          profile?.add("rasterInstances", rasterIndices.length);
        } else for (let i = 0; i < rasterIndices.length; i++) {
          this.vectorClipIndex = this.rasterTextureBatchInstances![i * RASTER_BATCH_INSTANCE_FLOATS + 7];
          drawSingleRaster(rasterIndices[i]);
        }
      } finally {
        this.vectorClipIndex = clip; rasterIndices.length = rasterTextures.length = 0;
      }
    };
    const queueRaster = (index: number): boolean => {
      const layer = this.rasterLayers?.[index];
      if (!layer || layer.repeat || layer.monochrome || layer.compressionFormat || layer.quad || layer.uv || layer.extraTiles?.length || this.rasterTextureBatchUnavailable) return false;
      let slot = rasterTextures.indexOf(layer.texture);
      if (rasterIndices.length === RASTER_BATCH_INSTANCES || slot < 0 && rasterTextures.length === RASTER_BATCH_TEXTURES) {
        flushRaster(); slot = -1;
      }
      if (slot < 0) { slot = rasterTextures.length; rasterTextures.push(layer.texture); }
      const offset = rasterIndices.length * RASTER_BATCH_INSTANCE_FLOATS;
      const data = this.rasterTextureBatchInstances ??= new Float32Array(RASTER_BATCH_INSTANCES * RASTER_BATCH_INSTANCE_FLOATS);
      data.set(layer.matrix, offset); data[offset + 6] = layer.opacity;
      data[offset + 7] = this.vectorClipIndex; data[offset + 8] = slot;
      const cache = this.rasterTextureClipBounds ??= new WeakMap();
      let clips = cache.get(layer);
      if (!clips) { clips = new Map(); cache.set(layer, clips); }
      let bounds = clips.get(this.vectorClipIndex);
      if (!bounds) {
        const first = this.vectorClipIndex * 4;
        bounds = rasterClipInstanceBounds(layer.matrix, this.vectorClipBounds && first >= 0 && first + 3 < this.vectorClipBounds.length
          ? this.vectorClipBounds.subarray(first, first + 4) : undefined);
        clips.set(this.vectorClipIndex, bounds);
      }
      data.set(bounds, offset + 9);
      const seam = this.rasterTileSeams?.get(index);
      data.set(seam?.bounds ?? ZERO_RASTER_SEAM, offset + 16);
      data.set(seam?.gaps ?? ZERO_RASTER_SEAM, offset + 20);
      data[offset + 24] = seam?.maxFootprint[0] ?? 0;
      data[offset + 25] = seam?.maxFootprint[1] ?? 0;
      rasterIndices.push(index);
      return true;
    };
    const draw = (run: NonNullable<VectorScene["drawRuns"]>[number]): void => {
      if (run.kind !== "raster" || run.blendMode || this.multiplyPass != null) flushRaster();
      // Every paint binds through the frame's cache, so canonical paints and
      // gradients between batches need no invalidation of their own.
      this.vectorClipIndex = run.clipIndex ?? -1;
      if (run.kind === "fill" && this.fillRenderingEnabled) {
        profile?.add("drawBatches");
        profile?.add("fillBatches");
        profile?.add("fillInstances", run.count);
        this.drawFilledPaths(width, height, x, y, zoom, run.first, run.count);
      } else if (run.kind === "stroke" && this.strokeRenderingEnabled) {
        profile?.add("drawBatches");
        profile?.add("strokeBatches");
        profile?.add("strokeInstances", run.count);
        const level = plan ? this.vectorLodLevels[0] : undefined;
        if (level) {
          this.drawStrokeInstances(level, this.vectorClipIndex === -2 ? this.orderedInstanceBuffer! : this.allSegmentIdBuffer,
            run.count, width, height, x, y, zoom, run.first);
          strokes += run.count;
        } else {
          strokes += this.drawVisibleSegments(width, height, x, y, zoom, { start: run.first, count: run.count });
        }
      } else if (run.kind === "text" && this.textRenderingEnabled) {
        // Plan batches carry selected IDs; canonical paints, such as soft-mask
        // contents, draw the same selection in glyph order.
        const lod = this.vectorClipIndex === -2 ? null : this.canonicalTextLodRange(run);
        const range = lod ?? { start: run.first, count: run.count };
        profile?.add("drawBatches");
        profile?.add("textBatches");
        profile?.add("glyphInstances", range.count);
        if (range.count > 0) this.drawTextInstances(width, height, x, y, zoom, undefined, range, lod !== null);
      } else {
        for (let index = run.first; index < run.first + run.count; index++) {
          if (run.kind === "raster" && this.rasterRenderingEnabled) {
            const atlas = this.multiplyPass == null && !run.blendMode ? this.rasterAtlasBatches?.get(index) : undefined;
            const batch = !paintVisibility.requiresCompositing && this.multiplyPass == null && !run.blendMode
              ? this.rasterStripBatches?.get(index) : undefined;
            const count = atlas ? Math.min(run.first + run.count - index, atlas.first + atlas.count - index) : 0;
            if (atlas && count > 1) {
              flushRaster(); profile?.add("drawBatches");
              this.drawRasterAtlasBatch(atlas, index, count, width, height, x, y, zoom);
              profile?.add("rasterAtlasBatches");
              profile?.add("rasterInstances", count);
              index += count - 1;
            } else if (batch && index + batch.count <= run.first + run.count) {
              flushRaster(); profile?.add("drawBatches");
              this.drawRasterStripBatch(batch, width, height, x, y, zoom);
              profile?.add("rasterStripBatches");
              profile?.add("rasterInstances", batch.count);
              index += batch.count - 1;
            } else if (this.multiplyPass != null || run.blendMode || !queueRaster(index)) {
              flushRaster(); drawSingleRaster(index, !run.blendMode);
            }
          } else if (run.kind === "gradient-fill" && this.fillRenderingEnabled) {
            profile?.add("drawBatches");
            this.drawGradientFillPath(index, width, height, x, y, zoom);
          } else if (run.kind === "gradient-stroke" && this.strokeRenderingEnabled) {
            profile?.add("drawBatches");
            this.drawGradientStrokeRun(index, width, height, x, y, zoom);
          }
        }
      }
    };
    profile?.beginSection("drawSubmission");
    if (paintVisibility.requiresCompositing) {
      if (!this.paintCompositor) {
        this.paintCompositor = new WebGlPaintCompositor(this.gl, () => { this.frameDrawCalls++; }, this.retainedCompositorProgram);
        this.retainedCompositorProgram = null;
      }
      // A group chain holding one paint draws it straight onto the surface,
      // scaled by the chain's opacity and soft mask.
      const folding: WebGlPaintFolding | null = this.paintFoldUnit >= 0 ? {
        canFold: run => this.canFoldPaint(run),
        canFoldMaskPaint: (_run, maskRun) => this.fillRenderingEnabled && this.vectorOverrideOpacity === 0 &&
          !this.primitiveColors?.gradient("gradient-fill", maskRun.first),
        draw: (run, opacity, mask, content, gradient) => {
          this.invalidateOrderedState();
          this.paintShapeOnly = false;
          if (gradient) profile?.add("computedMasks");
          this.paintFold = { opacity, mask: gradient ? this.gradientLutTexture : mask,
            weights: paintFoldMaskWeights(content), gradient };
          profile?.add("foldedPaints");
          try {
            draw(run);
            flushRaster();
          } finally {
            this.paintFold = null;
            // The mask surface may later be drawn into; it must not stay bound.
            if (mask || gradient) this.bindOrderedTexture(this.paintFoldUnit, this.paintFoldNeutralTexture);
          }
        }
      } : null;
      const colorBatchingEnabled = plan?.colorBatchingEnabled ?? false;
      const blackDarkenSourceOverEnabled = plan?.blackDarkenSourceOverEnabled ?? false;
      const segments = scenePaintSpanSegments(paintScene(this.scene!, this.paintOrdering), colorBatchingEnabled, blackDarkenSourceOverEnabled);
      try {
        this.paintCompositor.render(paintScene(this.scene!, this.paintOrdering), width, height, (spanRuns, shapeOnly) => {
          this.invalidateOrderedState();
          this.paintShapeOnly = shapeOnly;
          const previous = strokes;
          submitPaintSpan(spanRuns, plan, segments, this.runLookup, draw);
          flushRaster();
          if (shapeOnly) strokes = previous;
        }, condition => condition === undefined || visibility?.conditions[condition] === 1,
        this.orderedRunCuller?.selected ?? null,
        // A projected frame carries an arbitrary matrix, so it keeps every pass
        // over the whole surface rather than guessing a rectangle.
        this.localToClipRenderingEnabled ? null : bounds => ({
          x: (bounds.minX - x) * zoom + width / 2,
          y: (bounds.minY - y) * zoom + height / 2,
          width: (bounds.maxX - bounds.minX) * zoom,
          height: (bounds.maxY - bounds.minY) * zoom
        }), this.localToClipRenderingEnabled ? undefined : {
          // Native frames own their screen or cache target. Reestablish the renderer's
          // state without querying the driver and waiting for queued GPU work;
          // subsequent draws bind their own program and VAO.
          framebuffer, readFramebuffer: framebuffer, viewport: [0, 0, width, height],
          clearColor: [CLEAR_COLOR_R, CLEAR_COLOR_G, CLEAR_COLOR_B, 1],
          scissor: false, blend: true, depth: false, program: null, vao: null,
          blendFunction: [this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA, this.gl.ONE, this.gl.ONE_MINUS_SRC_ALPHA],
          blendEquation: [this.gl.FUNC_ADD, this.gl.FUNC_ADD]
        }, folding, colorBatchingEnabled, paintVisibility.revision, blackDarkenSourceOverEnabled);
        profile?.add(this.paintCompositor.paintPlanReused ? "cachedPaintPlans" : "paintPlanBuilds");
        profile?.add("paintPlanOperations", this.paintCompositor.paintPlanOperations);
      } finally {
        this.paintShapeOnly = false; this.vectorClipIndex = -1;
        profile?.endSection("drawSubmission");
      }
      return strokes;
    }
    for (const run of mixed?.batches ?? plan?.batches ?? runs) {
      if (run.kind === "mixed-vector") {
        flushRaster();
        this.vectorClipIndex = -2;
        this.drawMixedVectorBatch(run, width, height, x, y, zoom);
        if (this.strokeRenderingEnabled) strokes += run.strokeCount;
        profile?.add("drawBatches");
        profile?.add("mixedVectorBatches");
        profile?.add("fillInstances", this.fillRenderingEnabled ? run.fillCount : 0);
        profile?.add("strokeInstances", this.strokeRenderingEnabled ? run.strokeCount : 0);
        continue;
      }
      if (!run.blendMode) { draw(run); continue; }
      flushRaster();
      // Pair both passes for each instance so overlapping instances observe
      // the fully composed preceding paint, including destination alpha.
      for (let first = run.first; first < run.first + run.count; first++) {
        for (const pass of [0, 1] as const) {
          this.multiplyPass = pass;
          this.setMultiplyBlend();
          draw({ ...run, first, count: 1 });
        }
      }
      if (run.kind === "stroke" && this.strokeRenderingEnabled) strokes -= run.count;
      this.multiplyPass = null;
      this.gl.blendFuncSeparate(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA, this.gl.ONE, this.gl.ONE_MINUS_SRC_ALPHA);
    }
    flushRaster();
    this.vectorClipIndex = -1;
    profile?.endSection("drawSubmission");
    return strokes;
  }

  private prepareMixedVectorBatches(plan: VectorOrderedBatches): MixedVectorBatches | null {
    try {
      const batches = this.mixedVectorBatches ??= new MixedVectorBatches();
      batches.update(plan);
      if (!batches.instanceCount) return null;
      let gpu = this.mixedVectorGpu;
      if (!gpu) {
        const gl = this.gl;
        if (gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 8 ||
            gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < 3 ||
            gl.getParameter(gl.MAX_VARYING_VECTORS) < MIXED_VECTOR_VARYING_VECTORS ||
            gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) < (this.orderedDedicatedTextureUnits ? 19 : 16)) {
          throw new Error("The context cannot bind the mixed vector shader's textures and varyings.");
        }
        let program: WebGLProgram | null = null, buffer: WebGLBuffer | null = null, vao: WebGLVertexArrayObject | null = null;
        try {
          program = this.createProgram(MIXED_VECTOR_VERTEX_SHADER_SOURCE, MIXED_VECTOR_FRAGMENT_SHADER_SOURCE);
          const uniforms = this.mustGetUniformMap(program, ["uSegmentTexA", "uSegmentTexB", "uSegmentStyleTex", "uSegmentBoundsTex",
            "uSegmentTexSize", "uFillPathMetaTexA", "uFillPathMetaTexB", "uFillPathMetaTexC", "uFillSegmentTexA", "uFillSegmentTexB",
            "uFillPathMetaTexSize", "uFillSegmentTexSize", "uFillBandBase", "uFillCellHeaders", "uFillBandEntries",
            "uFillClipBoundsEnabled", "uFillClipBoundsTex", "uViewport", "uCameraCenter", "uZoom", "uAAScreenPx", "uMinimumStrokeWidthPx", "uFillAAScreenPx",
            "uUseLocalToClip", "uLocalToClip", "uLocalUnitsPerPixel", "uStrokeCurveEnabled", "uVectorOverride", "uMixedVectorEnabled"]);
          buffer = this.mustCreateBuffer(); vao = this.createVertexArray();
          gl.bindVertexArray(vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
          gl.enableVertexAttribArray(0);
          gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          for (const location of [1, 4, MIXED_VECTOR_KIND_ATTRIBUTE]) {
            gl.enableVertexAttribArray(location); gl.vertexAttribDivisor(location, 1);
          }
          gpu = this.mixedVectorGpu = { program, uniforms, buffer, vao, revision: -1 };
        } catch (error) {
          gl.deleteVertexArray(vao); gl.deleteBuffer(buffer); gl.deleteProgram(program);
          throw error;
        }
      }
      if (gpu.revision !== batches.revision) {
        const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
        profile?.beginSection("instanceUpload");
        try {
          this.gl.bindBuffer(this.gl.ARRAY_BUFFER, gpu.buffer);
          this.gl.bufferData(this.gl.ARRAY_BUFFER, batches.floatInstances.subarray(0, batches.instanceCount * 3), this.gl.DYNAMIC_DRAW);
          gpu.revision = batches.revision;
          profile?.add("mixedVectorInstanceUploadBytes", batches.instanceCount * 12);
        } finally { profile?.endSection("instanceUpload"); }
      }
      return batches;
    } catch (error) {
      this.mixedVectorBatchingUnavailable = true;
      this.destroyMixedVectorResources();
      console.warn("Mixed vector batching unavailable; using separate fill/stroke draws.", error);
      return null;
    }
  }

  private destroyMixedVectorResources(): void {
    const gpu = this.mixedVectorGpu;
    if (gpu) {
      this.gl.deleteProgram(gpu.program); this.gl.deleteBuffer(gpu.buffer); this.gl.deleteVertexArray(gpu.vao);
      this.orderedUniformPrograms.delete(gpu.program);
      this.orderedClipStates?.delete(gpu.program);
      this.orderedPaintUniformStates.delete(gpu.program);
      this.multiplyUniforms.delete(gpu.program);
      this.paintShapeUniforms.delete(gpu.program);
      this.vectorClipUniforms.delete(gpu.program);
    }
    this.mixedVectorGpu = null;
    this.mixedVectorBatches = null;
  }

  private drawMixedVectorBatch(run: MixedVectorDrawRun, width: number, height: number,
    x: number, y: number, zoom: number): void {
    const gpu = this.mixedVectorGpu!, gl = this.gl, u = gpu.uniforms;
    gl.useProgram(gpu.program);
    this.bindVectorClip(gpu.program);
    gl.bindVertexArray(gpu.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 12, run.first * 12);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 12, run.first * 12 + 4);
    gl.vertexAttribPointer(MIXED_VECTOR_KIND_ATTRIBUTE, 1, gl.FLOAT, false, 12, run.first * 12 + 8);
    for (const [unit, texture] of [this.segmentTextureA, this.segmentTextureB, this.segmentTextureC, this.segmentTextureD,
      this.fillPathMetaTextureA, this.fillPathMetaTextureB, this.fillPathMetaTextureC,
      this.fillSegmentTextureA, this.fillSegmentTextureB].entries()) this.bindOrderedTexture(unit, texture);
    this.bindOrderedTexture(this.fillClipBoundsUnit, this.vectorClipBoundsTexture ?? this.vectorClipTexture);
    if (this.prepareOrderedProgram(gpu.program)) {
      for (const [unit, name] of ["uSegmentTexA", "uSegmentTexB", "uSegmentStyleTex", "uSegmentBoundsTex",
        "uFillPathMetaTexA", "uFillPathMetaTexB", "uFillPathMetaTexC", "uFillSegmentTexA", "uFillSegmentTexB"].entries()) {
        gl.uniform1i(u[name], unit);
      }
      gl.uniform2i(u.uSegmentTexSize, this.segmentTextureWidth, this.segmentTextureHeight);
      gl.uniform2i(u.uFillPathMetaTexSize, this.fillPathMetaTextureWidth, this.fillPathMetaTextureHeight);
      gl.uniform2i(u.uFillSegmentTexSize, this.fillSegmentTextureWidth, this.fillSegmentTextureHeight);
      gl.uniform1i(u.uFillBandBase, this.fillBandBase);
      gl.uniform1i(u.uFillCellHeaders, this.fillCellBase + 1);
      gl.uniform1i(u.uFillBandEntries, this.fillBandEntries);
      gl.uniform1i(u.uFillClipBoundsEnabled, this.vectorClipBoundsTexture ? 1 : 0);
      gl.uniform1i(u.uFillClipBoundsTex, this.fillClipBoundsUnit);
      gl.uniform2f(u.uViewport, width, height); gl.uniform2f(u.uCameraCenter, x, y);
      gl.uniform1f(u.uZoom, zoom); gl.uniform1f(u.uAAScreenPx, 1); gl.uniform1f(u.uFillAAScreenPx, 1);
      gl.uniform2f(u.uMixedVectorEnabled, this.strokeRenderingEnabled ? 1 : 0, this.fillRenderingEnabled ? 1 : 0);
      gl.uniform1f(u.uUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
      if (this.localToClipRenderingEnabled) gl.uniformMatrix4fv(u.uLocalToClip, false, this.localToClipMatrix);
      gl.uniform1f(u.uLocalUnitsPerPixel, this.localUnitsPerPixel);
      gl.uniform1f(u.uStrokeCurveEnabled, this.strokeCurveEnabled ? 1 : 0);
      gl.uniform1f(u.uMinimumStrokeWidthPx, this.minimumStrokeWidthPixels(zoom));
      gl.uniform4f(u.uVectorOverride, ...this.vectorOverrideColor, this.vectorOverrideOpacity);
    }
    this.lastMixedVectorDrawFirst = run.first;
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, run.count);
    this.frameDrawCalls++;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    if (this.fillRenderingEnabled && profile?.geometryDiagnostics) this.profileFillQuadAreas(profile, width, height, x, y, zoom,
      run.first, run.count, this.mixedVectorBatches!.floatInstances);
  }

  private drawFilledPaths(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom,
    first = 0,
    count = this.fillPathCount
  ): number {
    if (!this.scene || this.fillPathCount <= 0) {
      return 0;
    }

    const gl = this.gl;

    gl.useProgram(this.fillProgram);
    this.bindVectorClip(this.fillProgram);
    this.bindPaintFold(this.fillProgram);
    gl.bindVertexArray(this.fillVao);

    const textureUnit = this.usesDedicatedPaintUnits() ? 4 : 7;
    this.bindOrderedTexture(textureUnit, this.fillPathMetaTextureA);
    this.bindOrderedTexture(textureUnit + 1, this.fillPathMetaTextureB);
    this.bindOrderedTexture(textureUnit + 2, this.fillPathMetaTextureC);
    this.bindOrderedTexture(textureUnit + 3, this.fillSegmentTextureA);
    this.bindOrderedTexture(textureUnit + 4, this.fillSegmentTextureB);
    // Disabled samplers still need a complete texture. The original clip store
    // is a safe placeholder when no bounds texture was allocated.
    this.bindOrderedTexture(this.fillClipBoundsUnit ?? 14, this.vectorClipBoundsTexture ?? this.vectorClipTexture);

    if (this.prepareOrderedProgram(this.fillProgram)) {
      gl.uniform1i(this.uFillPathMetaTexA, textureUnit);
      gl.uniform1i(this.uFillPathMetaTexB, textureUnit + 1);
      gl.uniform1i(this.uFillPathMetaTexC, textureUnit + 2);
      gl.uniform1i(this.uFillSegmentTexA, textureUnit + 3);
      gl.uniform1i(this.uFillSegmentTexB, textureUnit + 4);
      gl.uniform2i(this.uFillPathMetaTexSize, this.fillPathMetaTextureWidth, this.fillPathMetaTextureHeight);
      gl.uniform2i(this.uFillSegmentTexSize, this.fillSegmentTextureWidth, this.fillSegmentTextureHeight);
      gl.uniform2f(this.uFillViewport, viewportWidth, viewportHeight);
      gl.uniform2f(this.uFillCameraCenter, cameraCenterX, cameraCenterY);
      gl.uniform1f(this.uFillZoom, zoomValue);
      gl.uniform1f(this.uFillAAScreenPx, 1);
      gl.uniform1i(this.uFillBandBase, this.fillBandBase);
      gl.uniform1i(this.uFillCellHeaders, this.fillCellBase + 1);
      gl.uniform1i(this.uFillClipBoundsEnabled, this.vectorClipBoundsTexture ? 1 : 0);
      gl.uniform1i(this.uFillClipBoundsTex, this.fillClipBoundsUnit ?? 14);
      gl.uniform1i(this.uFillBandEntries, this.fillBandEntries);
      gl.uniform1f(this.uFillUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
      if (this.localToClipRenderingEnabled) {
        gl.uniformMatrix4fv(this.uFillLocalToClip, false, this.localToClipMatrix);
      }
      gl.uniform4f(
        this.uFillVectorOverride,
        this.vectorOverrideColor[0],
        this.vectorOverrideColor[1],
        this.vectorOverrideColor[2],
        this.vectorOverrideOpacity
      );
    }

    if (this.vectorClipIndex !== -2) gl.bindBuffer(gl.ARRAY_BUFFER, this.allFillPathIdBuffer);
    this.bindOrderedInstanceAttribute(3, first);
    this.lastFillDrawFirst = first;
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    this.frameDrawCalls++;
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    if (profile?.geometryDiagnostics) this.profileFillQuadAreas(profile, viewportWidth, viewportHeight,
      cameraCenterX, cameraCenterY, zoomValue, first, count);
    return count;
  }

  /** Opt-in area estimates resolve exactly the IDs and clips used by this draw. */
  private profileFillQuadAreas(profile: RenderPerformanceProfiler, width: number, height: number,
    cameraX: number, cameraY: number, zoom: number, first: number, count: number, mixedInstances?: Float32Array): void {
    if (this.localToClipRenderingEnabled || !(zoom > 0) || !Number.isFinite(zoom)) return;
    const scene = this.scene;
    if (!scene?.fillPathMetaA || !scene.fillPathMetaB || !scene.fillPathMetaC) return;
    const indirect = this.vectorClipIndex === -2;
    const instances = mixedInstances ?? (indirect ? this.orderedBatches?.uintInstances : null);
    if (indirect && !instances) return;
    const bounds = this.vectorClipBounds;
    const metadata = this.fillCoverageMetadata;
    const metaA = metadata?.pathMetaA ?? scene.fillPathMetaA;
    const metaB = metadata?.pathMetaB ?? scene.fillPathMetaB;
    const pixels = (minX: number, minY: number, maxX: number, maxY: number): number =>
      Math.max(0, Math.min(width, Math.ceil((maxX - cameraX) * zoom + width / 2)) -
        Math.max(0, Math.floor((minX - cameraX) * zoom + width / 2))) *
      Math.max(0, Math.min(height, Math.ceil((maxY - cameraY) * zoom + height / 2)) -
        Math.max(0, Math.floor((minY - cameraY) * zoom + height / 2)));
    let originalPixels = 0, quadPixels = 0, tested = 0, bounded = 0, culled = 0;
    for (let instance = first; instance < first + count; instance++) {
      if (mixedInstances && mixedInstances[instance * 3 + 2] !== 1) continue;
      const stride = mixedInstances ? 3 : 2;
      const id = indirect ? instances![instance * stride] : instance;
      const offset = id * 4;
      if (offset + 3 >= metaA.length || !(metaA[offset + 1] > 0) ||
        (!this.paintShapeOnly && !((metadata?.pathMetaC ?? scene.fillPathMetaC)[offset + 3] > 0.001))) continue;
      const margin = metadata && metadata.pathMetaC[offset] >= 0
        ? Math.max(0.5 / zoom, 5e-5) + 1e-5 / zoom : 1 / zoom;
      const minX = metaA[offset + 2], minY = metaA[offset + 3];
      const maxX = metaB[offset], maxY = metaB[offset + 1];
      let lowX = minX - margin, lowY = minY - margin;
      let highX = maxX + margin, highY = maxY + margin;
      originalPixels += pixels(lowX, lowY, highX, highY);
      const clip = indirect ? instances![instance * stride + 1] - 1 : this.vectorClipIndex;
      if (this.vectorClipBoundsTexture && clip >= 0 && bounds && clip * 4 + 3 < bounds.length) {
        tested++;
        const start = clip * 4;
        if (bounds[start] > bounds[start + 2] || bounds[start + 1] > bounds[start + 3]) {
          bounded++; culled++;
          continue;
        }
        lowX = Math.max(minX, bounds[start]) - margin;
        lowY = Math.max(minY, bounds[start + 1]) - margin;
        highX = Math.min(maxX, bounds[start + 2]) + margin;
        highY = Math.min(maxY, bounds[start + 3]) + margin;
        if (lowX > minX - margin || lowY > minY - margin ||
          highX < maxX + margin || highY < maxY + margin) bounded++;
      }
      if (lowX > highX || lowY > highY) culled++;
      else quadPixels += pixels(lowX, lowY, highX, highY);
    }
    profile.add("fillUnclippedQuadPixelsEstimate", originalPixels);
    profile.add("fillQuadPixelsEstimate", quadPixels);
    profile.add("fillClipBoundsTestedInstances", tested);
    profile.add("fillClipBoundedInstances", bounded);
    profile.add("fillClipCulledInstances", culled);
  }

  private drawVisibleSegments(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom,
    range?: InstanceRange
  ): number {
    if (!range && this.vectorLodRuntime && this.vectorLodLevels.length > 0) {
      return this.drawVectorLodSegments(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
    }

    const instanceCount = range?.count ?? (this.usingAllSegments ? this.segmentCount : this.visibleSegmentCount);
    if (instanceCount === 0) {
      return 0;
    }

    const segmentIdBuffer = range || this.usingAllSegments ? this.allSegmentIdBuffer : this.visibleSegmentIdBuffer;
    this.drawStrokeInstances(
      {
        textureA: this.segmentTextureA,
        textureB: this.segmentTextureB,
        textureC: this.segmentTextureC,
        textureD: this.segmentTextureD,
        textureWidth: this.segmentTextureWidth,
        textureHeight: this.segmentTextureHeight,
        ownsTextures: false
      },
      segmentIdBuffer,
      instanceCount,
      viewportWidth,
      viewportHeight,
      cameraCenterX,
      cameraCenterY,
      zoomValue,
      range?.start ?? 0
    );

    return instanceCount;
  }

  private drawVectorLodSegments(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): number {
    if (!this.vectorLodRuntime) {
      return 0;
    }

    let renderedSegments = 0;
    for (let i = 0; i < this.vectorLodRuntime.levels.length; i += 1) {
      const runtimeLevel = this.vectorLodRuntime.levels[i];
      const gpuLevel = this.vectorLodLevels[i];
      const instanceCount = Math.max(0, runtimeLevel.visibleSegmentCount | 0);
      if (!gpuLevel || instanceCount <= 0) {
        continue;
      }
      this.drawStrokeInstances(
        gpuLevel,
        gpuLevel.visibleSegmentIdBuffer,
        instanceCount,
        viewportWidth,
        viewportHeight,
        cameraCenterX,
        cameraCenterY,
        zoomValue
      );
      renderedSegments += instanceCount;
    }
    return renderedSegments;
  }

  private drawStrokeInstances(
    textureSet: StrokeTextureSet,
    segmentIdBuffer: WebGLBuffer,
    instanceCount: number,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number,
    first = 0
  ): void {
    const gl = this.gl;

    gl.useProgram(this.segmentProgram);
    this.bindVectorClip(this.segmentProgram);
    gl.bindVertexArray(this.segmentVao);

    if (this.vectorClipIndex !== -2) gl.bindBuffer(gl.ARRAY_BUFFER, segmentIdBuffer);
    this.bindOrderedInstanceAttribute(1, first);

    this.bindOrderedTexture(0, textureSet.textureA);
    this.bindOrderedTexture(1, textureSet.textureB);
    this.bindOrderedTexture(2, textureSet.textureC);
    this.bindOrderedTexture(3, textureSet.textureD);

    if (this.prepareOrderedProgram(this.segmentProgram)) {
      gl.uniform1i(this.uSegmentTexA, 0);
      gl.uniform1i(this.uSegmentTexB, 1);
      gl.uniform1i(this.uSegmentStyleTex, 2);
      gl.uniform1i(this.uSegmentBoundsTex, 3);
      gl.uniform2i(this.uSegmentTexSize, textureSet.textureWidth, textureSet.textureHeight);
      gl.uniform2f(this.uViewport, viewportWidth, viewportHeight);
      gl.uniform2f(this.uCameraCenter, cameraCenterX, cameraCenterY);
      gl.uniform1f(this.uZoom, zoomValue);
      gl.uniform1f(this.uAAScreenPx, 1);
      gl.uniform1f(this.uMinimumStrokeWidthPx, this.minimumStrokeWidthPixels(zoomValue));
      gl.uniform1f(this.uUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
      gl.uniform1f(this.uLocalUnitsPerPixel, this.localUnitsPerPixel);
      if (this.localToClipRenderingEnabled) {
        gl.uniformMatrix4fv(this.uLocalToClip, false, this.localToClipMatrix);
      }
      gl.uniform1f(this.uStrokeCurveEnabled, this.strokeCurveEnabled ? 1 : 0);
      gl.uniform4f(
        this.uStrokeVectorOverride,
        this.vectorOverrideColor[0],
        this.vectorOverrideColor[1],
        this.vectorOverrideColor[2],
        this.vectorOverrideOpacity
      );
    }

    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instanceCount);
    this.frameDrawCalls++;
  }

  private drawTextInstances(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom,
    textLodProjection?: {
      viewportWidth: number;
      viewportHeight: number;
      cameraCenterX: number;
      cameraCenterY: number;
      zoom: number;
    },
    range?: InstanceRange,
    canonicalLod = false
  ): number {
    if (!this.scene || this.textInstanceCount <= 0) {
      return 0;
    }

    const useTextLodSelection = !range && this.updateTextLodSelection(
      textLodProjection?.viewportWidth ?? viewportWidth,
      textLodProjection?.viewportHeight ?? viewportHeight,
      textLodProjection?.cameraCenterX ?? cameraCenterX,
      textLodProjection?.cameraCenterY ?? cameraCenterY,
      textLodProjection?.zoom ?? zoomValue
    );
    if (!range && (useTextLodSelection ? this.selectedTextInstanceCount <= 0 : this.visibleTextRanges.length === 0)) {
      return 0;
    }

    const gl = this.gl;

    gl.useProgram(this.textProgram);
    this.bindVectorClip(this.textProgram);
    gl.bindVertexArray(this.textVao);
    if (this.vectorClipIndex !== -2) gl.bindBuffer(
      gl.ARRAY_BUFFER,
      useTextLodSelection || canonicalLod ? this.selectedTextInstanceIdBuffer : this.allTextInstanceIdBuffer
    );

    const dedicatedUnits = this.usesDedicatedPaintUnits();
    const textureUnit = dedicatedUnits ? 9 : 2;
    const atlasUnit = dedicatedUnits ? 17 : 13;
    this.bindOrderedTexture(textureUnit, this.textInstanceTextureA);
    this.bindOrderedTexture(textureUnit + 1, this.textInstanceTextureB);
    this.bindOrderedTexture(textureUnit + 2, this.textInstanceTextureC);
    this.bindOrderedTexture(textureUnit + 3, this.textGlyphMetaTextureA);
    this.bindOrderedTexture(textureUnit + 4, this.textGlyphMetaTextureB);
    this.bindOrderedTexture(textureUnit + 5, this.textGlyphSegmentTextureA);
    this.bindOrderedTexture(textureUnit + 6, this.textGlyphSegmentTextureB);
    this.bindOrderedTexture(textureUnit + 7, this.textGlyphRasterMetaTexture);
    this.bindOrderedTexture(atlasUnit, this.textRasterAtlasTexture);

    if (this.prepareOrderedProgram(this.textProgram)) {
      gl.uniform1i(this.uTextInstanceTexA, textureUnit);
      gl.uniform1i(this.uTextInstanceTexB, textureUnit + 1);
      gl.uniform1i(this.uTextInstanceTexC, textureUnit + 2);
      gl.uniform1i(this.uTextGlyphMetaTexA, textureUnit + 3);
      gl.uniform1i(this.uTextGlyphMetaTexB, textureUnit + 4);
      gl.uniform1i(this.uTextGlyphSegmentTexA, textureUnit + 5);
      gl.uniform1i(this.uTextGlyphSegmentTexB, textureUnit + 6);
      gl.uniform1i(this.uTextGlyphRasterMetaTex, textureUnit + 7);
      gl.uniform1i(this.uTextRasterAtlasTex, atlasUnit);
      gl.uniform2i(this.uTextInstanceTexSize, this.textInstanceTextureWidth, this.textInstanceTextureHeight);
      gl.uniform2i(this.uTextGlyphMetaTexSize, this.textGlyphMetaTextureWidth, this.textGlyphMetaTextureHeight);
      gl.uniform2i(this.uTextGlyphSegmentTexSize, this.textGlyphSegmentTextureWidth, this.textGlyphSegmentTextureHeight);
      gl.uniform2f(this.uTextRasterAtlasSize, this.textRasterAtlasWidth, this.textRasterAtlasHeight);
      gl.uniform2f(this.uTextViewport, viewportWidth, viewportHeight);
      gl.uniform2f(this.uTextCameraCenter, cameraCenterX, cameraCenterY);
      gl.uniform1f(this.uTextZoom, zoomValue);
      gl.uniform1f(this.uTextAAScreenPx, 1.25);
      gl.uniform1f(this.uTextUseLocalToClip, this.localToClipRenderingEnabled ? 1 : 0);
      if (this.localToClipRenderingEnabled) {
        gl.uniformMatrix4fv(this.uTextLocalToClip, false, this.localToClipMatrix);
      }
      gl.uniform1f(this.uTextCurveEnabled, this.strokeCurveEnabled ? 1 : 0);
      gl.uniform1f(this.uTextVectorOnly, this.textVectorOnly ? 1 : 0);
      gl.uniform4f(
        this.uTextVectorOverride,
        this.vectorOverrideColor[0],
        this.vectorOverrideColor[1],
        this.vectorOverrideColor[2],
        this.vectorOverrideOpacity
      );
    }

    if (useTextLodSelection) {
      this.bindOrderedInstanceAttribute(2, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.selectedTextInstanceCount);
      this.frameDrawCalls++;
      return this.selectedTextInstanceCount;
    }
    return this.drawTextInstanceRanges(range ? [range] : this.visibleTextRanges);
  }

  private updateTextLodSelection(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): boolean {
    const runtime = this.textLodRuntime;
    this.orderedTextLodActive = false;
    if (!runtime || !this.textLodGpuActive || this.textLodMode === "off") {
      if (this.orderedTextLod) this.orderedBatches?.setTextSelection(null);
      return false;
    }

    const localToClip = this.localToClipRenderingEnabled
      ? this.localToClipMatrix
      : createOrthographicLocalToClip(
          cameraCenterX,
          cameraCenterY,
          zoomValue,
          viewportWidth,
          viewportHeight
        );
    const selection = runtime.update({
      localToClip,
      viewportWidth,
      viewportHeight,
      pixelRatio: "clientWidth" in this.canvas && this.canvas.clientWidth > 0 ? this.canvas.width / this.canvas.clientWidth : 1
    });
    this.selectedTextInstanceCount = selection.instanceIds.length;
    if (this.orderedTextLod) {
      this.orderedTextLod.update(selection);
      this.orderedBatches?.setTextSelection(this.orderedTextLod);
      this.orderedTextLodActive = true;
      return true;
    }
    if (!selection.changed) {
      return true;
    }

    if (this.selectedTextInstanceIds.length < selection.instanceIds.length) {
      this.selectedTextInstanceIds = new Float32Array(selection.instanceIds.length);
    }
    for (let i = 0; i < selection.instanceIds.length; i += 1) {
      this.selectedTextInstanceIds[i] = selection.instanceIds[i];
    }
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.selectedTextInstanceIdBuffer);
    this.gl.bufferData(
      this.gl.ARRAY_BUFFER,
      this.selectedTextInstanceIds.subarray(0, selection.instanceIds.length),
      this.gl.DYNAMIC_DRAW
    );
    return true;
  }

  /**
   * The selected IDs a canonical text paint draws, or null for exact glyphs.
   * Uploads the selection in glyph order once per selection change, and only
   * in frames that draw canonical text.
   */
  private canonicalTextLodRange(run: VectorDrawRun): InstanceRange | null {
    const selection = this.orderedTextLod;
    if (!selection || !this.orderedTextLodActive || !this.selectedTextInstanceIdBuffer) return null;
    const range = selection.canonicalRange(run.first, run.count);
    const upload = this.canonicalTextLodUpload;
    if (upload?.selection !== selection || upload.revision !== selection.revision) {
      const ids = selection.canonicalIds;
      if (this.selectedTextInstanceIds.length < ids.length) this.selectedTextInstanceIds = new Float32Array(ids.length);
      this.selectedTextInstanceIds.set(ids);
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.selectedTextInstanceIdBuffer);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, this.selectedTextInstanceIds.subarray(0, ids.length), this.gl.DYNAMIC_DRAW);
      this.canonicalTextLodUpload = { selection, revision: selection.revision };
    }
    return range;
  }

  private drawTextInstanceRanges(ranges: InstanceRange[]): number {
    const gl = this.gl;
    let renderedInstanceCount = 0;
    for (const range of ranges) {
      if (range.count <= 0) {
        continue;
      }
      this.bindOrderedInstanceAttribute(2, range.start);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, range.count);
      this.frameDrawCalls++;
      renderedInstanceCount += range.count;
    }
    return renderedInstanceCount;
  }

  private destroyVectorMinifyResources(): void {
    if (this.vectorMinifyFramebuffer) {
      this.gl.deleteFramebuffer(this.vectorMinifyFramebuffer);
      this.vectorMinifyFramebuffer = null;
    }

    if (this.vectorMinifyTexture) {
      this.gl.deleteTexture(this.vectorMinifyTexture);
      this.vectorMinifyTexture = null;
    }

    this.vectorMinifyWidth = 0;
    this.vectorMinifyHeight = 0;
    this.vectorMinifyWarmupPending = false;
  }

  private updateVisibleSet(
    viewCenterX: number = this.cameraCenterX,
    viewCenterY: number = this.cameraCenterY,
    viewportWidthPx: number = this.canvas.width,
    viewportHeightPx: number = this.canvas.height,
    zoomValue: number = this.zoom
  ): void {
    if (!this.scene) {
      this.visibleSegmentCount = 0;
      this.usingAllSegments = true;
      this.visiblePageRectCount = 0;
      this.visibleTextRanges = [];
      return;
    }

    if (!this.vectorLodRuntime && !this.hasCameraInteractionSinceSceneLoad) {
      this.usingAllSegments = true;
      this.visibleSegmentCount = this.segmentCount;
      this.setAllPagesAndTextVisible();
      return;
    }

    const safeZoom = Math.max(zoomValue, 1e-6);
    const halfViewWidth = viewportWidthPx / (2 * safeZoom);
    const halfViewHeight = viewportHeightPx / (2 * safeZoom);

    const margin = Math.max((16 + this.minimumStrokeWidthPx * 0.5) / safeZoom, this.scene.maxHalfWidth * 2);

    const viewMinX = viewCenterX - halfViewWidth - margin;
    const viewMaxX = viewCenterX + halfViewWidth + margin;
    const viewMinY = viewCenterY - halfViewHeight - margin;
    const viewMaxY = viewCenterY + halfViewHeight + margin;

    this.updateVisiblePagesAndTextRanges(viewMinX, viewMinY, viewMaxX, viewMaxY);

    if (this.vectorLodRuntime) {
      this.updateVectorLodVisibleSet(
        { cameraCenterX: viewCenterX, cameraCenterY: viewCenterY, zoom: safeZoom },
        { width: viewportWidthPx, height: viewportHeightPx },
        null,
        1 / safeZoom
      );
      return;
    }

    if (!this.grid || this.orderedBatches) {
      this.visibleSegmentCount = this.orderedBatches ? this.segmentCount : 0;
      this.usingAllSegments = true;
      return;
    }

    const grid = this.grid;

    const c0 = clampToGrid(Math.floor((viewMinX - grid.minX) / grid.cellWidth), grid.gridWidth);
    const c1 = clampToGrid(Math.floor((viewMaxX - grid.minX) / grid.cellWidth), grid.gridWidth);
    const r0 = clampToGrid(Math.floor((viewMinY - grid.minY) / grid.cellHeight), grid.gridHeight);
    const r1 = clampToGrid(Math.floor((viewMaxY - grid.minY) / grid.cellHeight), grid.gridHeight);

    this.usingAllSegments = false;

    this.markToken += 1;
    if (this.markToken === 0xffffffff) {
      this.segmentMarks.fill(0);
      this.markToken = 1;
    }

    let outCount = 0;

    for (let row = r0; row <= r1; row += 1) {
      let cellIndex = row * grid.gridWidth + c0;
      for (let col = c0; col <= c1; col += 1) {
        const offset = grid.offsets[cellIndex];
        const count = grid.counts[cellIndex];
        for (let i = 0; i < count; i += 1) {
          const segmentIndex = grid.indices[offset + i];
          if (this.segmentMarks[segmentIndex] === this.markToken) {
            continue;
          }
          this.segmentMarks[segmentIndex] = this.markToken;

          if (
            this.segmentMaxX[segmentIndex] < viewMinX ||
            this.segmentMinX[segmentIndex] > viewMaxX ||
            this.segmentMaxY[segmentIndex] < viewMinY ||
            this.segmentMinY[segmentIndex] > viewMaxY
          ) {
            continue;
          }

          this.visibleSegmentIds[outCount] = segmentIndex;
          outCount += 1;
        }
        cellIndex += 1;
      }
    }

    this.visibleSegmentCount = outCount;

    const slice = this.visibleSegmentIds.subarray(0, outCount);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.visibleSegmentIdBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, slice, this.gl.DYNAMIC_DRAW);
  }

  private updateVisibleSetForBounds(
    bounds: Bounds,
    localUnitsPerPixel: number,
    viewportWidthPx: number = this.canvas.width,
    viewportHeightPx: number = this.canvas.height
  ): void {
    if (!this.scene) {
      this.visibleSegmentCount = 0;
      this.usingAllSegments = true;
      this.visiblePageRectCount = 0;
      this.visibleTextRanges = [];
      return;
    }

    const margin = Math.max((16 + this.minimumStrokeWidthPx * 0.5) * Math.max(localUnitsPerPixel, 1e-9), this.scene.maxHalfWidth * 2);
    const viewMinX = bounds.minX - margin;
    const viewMinY = bounds.minY - margin;
    const viewMaxX = bounds.maxX + margin;
    const viewMaxY = bounds.maxY + margin;

    this.updateVisiblePagesAndTextRanges(viewMinX, viewMinY, viewMaxX, viewMaxY);

    if (this.vectorLodRuntime) {
      this.updateVectorLodVisibleSet(
        { cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: 1 / Math.max(localUnitsPerPixel, 1e-9) },
        { width: viewportWidthPx, height: viewportHeightPx },
        { minX: viewMinX, minY: viewMinY, maxX: viewMaxX, maxY: viewMaxY },
        localUnitsPerPixel
      );
      return;
    }

    if (!this.grid || this.orderedBatches) {
      this.visibleSegmentCount = this.orderedBatches ? this.segmentCount : 0;
      this.usingAllSegments = true;
      return;
    }

    const grid = this.grid;
    const c0 = clampToGrid(Math.floor((viewMinX - grid.minX) / grid.cellWidth), grid.gridWidth);
    const c1 = clampToGrid(Math.floor((viewMaxX - grid.minX) / grid.cellWidth), grid.gridWidth);
    const r0 = clampToGrid(Math.floor((viewMinY - grid.minY) / grid.cellHeight), grid.gridHeight);
    const r1 = clampToGrid(Math.floor((viewMaxY - grid.minY) / grid.cellHeight), grid.gridHeight);

    this.usingAllSegments = false;

    this.markToken += 1;
    if (this.markToken === 0xffffffff) {
      this.segmentMarks.fill(0);
      this.markToken = 1;
    }

    let outCount = 0;
    for (let row = r0; row <= r1; row += 1) {
      let cellIndex = row * grid.gridWidth + c0;
      for (let col = c0; col <= c1; col += 1) {
        const offset = grid.offsets[cellIndex];
        const count = grid.counts[cellIndex];
        for (let i = 0; i < count; i += 1) {
          const segmentIndex = grid.indices[offset + i];
          if (this.segmentMarks[segmentIndex] === this.markToken) {
            continue;
          }
          this.segmentMarks[segmentIndex] = this.markToken;

          if (
            this.segmentMaxX[segmentIndex] < viewMinX ||
            this.segmentMinX[segmentIndex] > viewMaxX ||
            this.segmentMaxY[segmentIndex] < viewMinY ||
            this.segmentMinY[segmentIndex] > viewMaxY
          ) {
            continue;
          }

          this.visibleSegmentIds[outCount] = segmentIndex;
          outCount += 1;
        }
        cellIndex += 1;
      }
    }

    this.visibleSegmentCount = outCount;
    const slice = this.visibleSegmentIds.subarray(0, outCount);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.visibleSegmentIdBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, slice, this.gl.DYNAMIC_DRAW);
  }

  private updateVectorLodVisibleSet(
    viewState: ViewState,
    viewport: { width: number; height: number },
    cullingBounds: Bounds | null,
    localUnitsPerPixel: number
  ): void {
    if (!this.vectorLodRuntime) {
      return;
    }

    this.vectorLodRuntime.setMinimumStrokeWidth(this.minimumStrokeWidthPx);
    if (this.localToClipRenderingEnabled) {
      this.vectorLodRuntime.setLocalToClipTransform(this.localToClipMatrix, localUnitsPerPixel);
    } else {
      this.vectorLodRuntime.setScreenSpaceTransform();
      this.vectorLodRuntime.updateForLocalUnitsPerPixel(localUnitsPerPixel);
    }

    const updated = this.vectorLodRuntime.update(viewState, viewport, cullingBounds);
    this.vectorLodStats = this.vectorLodRuntime.getStats();
    this.visibleSegmentCount = this.vectorLodStats.renderedSegments;
    this.usingAllSegments = false;
    if (!updated) return;
    if (this.orderedBatches) { this.orderedBatches.invalidate(); return; }

    for (let levelIndex = 0; levelIndex < this.vectorLodRuntime.levels.length; levelIndex += 1) {
      const runtimeLevel = this.vectorLodRuntime.levels[levelIndex];
      const gpuLevel = this.vectorLodLevels[levelIndex];
      if (!gpuLevel) {
        continue;
      }
      const drawCount = Math.max(0, runtimeLevel.visibleSegmentCount | 0);
      if (gpuLevel.visibleSegmentIdsFloat.length < drawCount) {
        gpuLevel.visibleSegmentIdsFloat = new Float32Array(Math.min(runtimeLevel.segmentCount,
          Math.max(drawCount, Math.ceil(gpuLevel.visibleSegmentIdsFloat.length * 1.5))));
      }
      for (let i = 0; i < drawCount; i += 1) {
        gpuLevel.visibleSegmentIdsFloat[i] = runtimeLevel.visibleSegmentIds[i];
      }
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, gpuLevel.visibleSegmentIdBuffer);
      this.gl.bufferData(
        this.gl.ARRAY_BUFFER,
        gpuLevel.visibleSegmentIdsFloat.subarray(0, drawCount),
        this.gl.DYNAMIC_DRAW
      );
    }
  }

  private setAllPagesAndTextVisible(): void {
    const pageCount = Math.floor(this.pageRects.length / 4);
    if (this.visiblePageRectIndices.length < pageCount) {
      this.visiblePageRectIndices = new Uint32Array(pageCount);
    }
    for (let i = 0; i < pageCount; i += 1) {
      this.visiblePageRectIndices[i] = i;
    }
    this.visiblePageRectCount = pageCount;
    this.visibleTextRanges = this.textInstanceCount > 0
      ? [{ start: 0, count: this.textInstanceCount }]
      : [];
  }

  private updateVisiblePagesAndTextRanges(
    viewMinX: number,
    viewMinY: number,
    viewMaxX: number,
    viewMaxY: number
  ): void {
    const pageCount = Math.floor(this.pageRects.length / 4);
    if (pageCount <= 0) {
      this.visiblePageRectCount = 0;
      this.visibleTextRanges = this.textInstanceCount > 0
        ? [{ start: 0, count: this.textInstanceCount }]
        : [];
      return;
    }

    if (this.visiblePageRectIndices.length < pageCount) {
      this.visiblePageRectIndices = new Uint32Array(pageCount);
    }

    const nextTextRanges: InstanceRange[] = [];
    let visiblePageCount = 0;

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      const offset = pageIndex * 4;
      const minX = Math.min(this.pageRects[offset], this.pageRects[offset + 2]);
      const minY = Math.min(this.pageRects[offset + 1], this.pageRects[offset + 3]);
      const maxX = Math.max(this.pageRects[offset], this.pageRects[offset + 2]);
      const maxY = Math.max(this.pageRects[offset + 1], this.pageRects[offset + 3]);
      if (maxX < viewMinX || minX > viewMaxX || maxY < viewMinY || minY > viewMaxY) {
        continue;
      }

      this.visiblePageRectIndices[visiblePageCount] = pageIndex;
      visiblePageCount += 1;

      const rangeOffset = pageIndex * 2;
      const start = this.pageTextRanges[rangeOffset] ?? 0;
      const count = this.pageTextRanges[rangeOffset + 1] ?? 0;
      this.appendVisibleTextRange(nextTextRanges, start, count);

    }

    this.visiblePageRectCount = visiblePageCount;
    this.visibleTextRanges = nextTextRanges;
  }

  private appendVisibleTextRange(ranges: InstanceRange[], start: number, count: number): void {
    this.appendVisibleInstanceRange(ranges, start, count, 0, this.textInstanceCount);
  }

  private appendVisibleInstanceRange(
    ranges: InstanceRange[],
    start: number,
    count: number,
    regionStart: number,
    regionCount: number
  ): void {
    const regionEnd = regionStart + regionCount;
    const clampedStart = clamp(Math.trunc(start), regionStart, regionEnd);
    const clampedCount = clamp(Math.trunc(count), 0, regionEnd - clampedStart);
    if (clampedCount <= 0) {
      return;
    }

    const last = ranges[ranges.length - 1];
    if (last && clampedStart <= last.start + last.count) {
      const nextEnd = Math.max(last.start + last.count, clampedStart + clampedCount);
      last.count = nextEnd - last.start;
      return;
    }

    ranges.push({ start: clampedStart, count: clampedCount });
  }

  private rasterResourceCache: RasterResourceCache<RasterLayerGpu> | null = null;
  private sharedRasterTextures = new WeakMap<Uint8Array, Map<string, SharedRasterTextures>>();
  private rasterTextureLeases = new WeakMap<RasterLayerGpu, SharedRasterTextures>();
  private releasedRasterTextureLeases = new WeakSet<RasterLayerGpu>();
  private rasterPreparationIdentities = new WeakMap<object, number>();
  private nextRasterPreparationIdentity = 0;
  private sharedRasterTextureBytes = 0;
  private rasterRepeatBufferBytes = 0;
  private rasterPreparationRunning = false;

  private getRasterResourceCache(): RasterResourceCache<RasterLayerGpu> {
    return this.rasterResourceCache ??= new RasterResourceCache(resource => this.deleteRasterLayerTextures(resource));
  }

  private trimRasterResourceCache(): void {
    const resident = Math.max(0, this.estimatedRasterResidentBytes() - (this.rasterResourceCache?.bytes ?? 0));
    this.rasterResourceCache?.trim(Math.max(0, automaticRasterMemoryBudget().bytes - resident - (this.rasterStagedBytes ?? 0)));
  }

  private destroyRasterLayerTextures(preserveCache = false): void {
    this.destroyRasterTextureBatchCache();
    this.destroyRasterStripBatches();
    this.destroyRasterAtlasBatches();
    for (const layer of this.rasterLayers) {
      if (preserveCache) this.getRasterResourceCache().park(layer, layer.estimatedBytes ?? 0);
      else this.deleteRasterLayerTextures(layer);
    }
    this.rasterLayers = [];
    this.rasterTileSeams?.clear();
    if (!preserveCache) this.rasterResourceCache?.clear();
    else this.trimRasterResourceCache();
    this.rasterCompression?.releaseWorkspace();
  }

  private destroyRasterStripBatches(): void {
    for (const batch of this.rasterStripBatches?.values() ?? []) {
      this.gl.deleteTexture(batch.texture);
      this.gl.deleteBuffer(batch.buffer);
      this.gl.deleteVertexArray(batch.vao);
    }
    this.rasterStripBatches?.clear();
  }

  private destroyRasterAtlasBatches(): void {
    const unique = new Set(this.rasterAtlasBatches?.values());
    for (const batch of unique) {
      this.gl.deleteTexture(batch.texture);
      this.gl.deleteBuffer(batch.buffer);
      this.gl.deleteVertexArray(batch.vao);
    }
    this.rasterAtlasBatches?.clear();
  }

  private uploadRasterAtlasBatches(scene: VectorScene, maxTextureSize: number, availableBytes = Infinity): void {
    const gl = this.gl;
    try {
      const excluded = new Set<number>(this.rasterTileSeams?.keys());
      // Keep the established strip atlas path for flat single-row images.
      // Partial/failed strips can still share the original texture batch path.
      if (!scene.paintGraph) scene.rasterLayers.forEach((source, index) => { if (source.height === 1) excluded.add(index); });
      for (const [first, batch] of this.rasterStripBatches ?? []) {
        for (let i = first; i < first + batch.count; i++) excluded.add(i);
      }
      const batches = buildRasterAtlasBatches(scene, maxTextureSize, excluded).filter(batch => {
        const bytes = batch.data.byteLength + batch.instances.byteLength;
        if (bytes > availableBytes) return false;
        availableBytes -= bytes;
        return true;
      });
      if (!batches.length) return;
      if (!this.rasterAtlasProgram) {
        const fragment = this.paintFoldUnit >= 0 ? paintFoldFragmentGlsl(RASTER_ATLAS_FRAGMENT_GLSL, true) : RASTER_ATLAS_FRAGMENT_GLSL;
        const program = this.createProgram(RASTER_ATLAS_VERTEX_GLSL, fragment);
        try {
          this.rasterAtlasProgram = { program, uniforms: this.mustGetUniformMap(program, [
            "uViewport", "uCameraCenter", "uZoom", "uUseLocalToClip", "uLocalToClip", "uRasterAtlasTex", "uRasterAtlasSize"
          ]) };
          if (this.paintFoldUnit >= 0) {
            gl.useProgram(program);
            gl.uniform1i(gl.getUniformLocation(program, "uPaintMask"), this.paintFoldUnit);
          }
        } catch (error) { this.rasterAtlasProgram = null; gl.deleteProgram(program); throw error; }
      }
      for (const batch of batches) {
        const texture = this.mustCreateTexture();
        let buffer: WebGLBuffer | null = null, vao: WebGLVertexArrayObject | null = null;
        try {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, batch.width, batch.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, batch.data);
          buffer = this.mustCreateBuffer(); vao = this.createVertexArray();
          gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.bufferData(gl.ARRAY_BUFFER, batch.instances, gl.STATIC_DRAW);
          for (let attribute = 0; attribute < 3; attribute++) {
            gl.enableVertexAttribArray(attribute);
            gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, 48, attribute * 16);
            gl.vertexAttribDivisor(attribute, 1);
          }
          const gpu = { first: batch.first, count: batch.count, width: batch.width, height: batch.height, texture, buffer, vao };
          for (let i = batch.first; i < batch.first + batch.count; i++) this.rasterAtlasBatches.set(i, gpu);
        } catch (error) {
          gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao);
          throw error;
        }
      }
    } catch (error) {
      this.destroyRasterAtlasBatches();
      console.warn("Raster atlas batching unavailable; drawing original image layers.", error);
    } finally {
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  private uploadRasterStripBatches(scene: VectorScene, maxTextureSize: number, availableBytes = Infinity): void {
    const gl = this.gl;
    try {
      const batches = buildRasterStripBatches(scene, maxTextureSize, "linear").filter(batch => {
        for (let i = batch.first; i < batch.first + batch.count; i++) if (this.rasterTileSeams?.has(i)) return false;
        const bytes = batch.data.byteLength + batch.instances.byteLength;
        if (bytes > availableBytes) return false;
        availableBytes -= bytes;
        return true;
      });
      if (batches.length === 0) return;
      if (!this.rasterStripProgram) {
        const program = this.createProgram(RASTER_STRIP_VERTEX_GLSL, RASTER_STRIP_FRAGMENT_GLSL);
        try {
          this.rasterStripProgram = { program, uniforms: this.mustGetUniformMap(program, [
            "uViewport", "uCameraCenter", "uZoom", "uUseLocalToClip", "uLocalToClip", "uRasterStripTex", "uRasterStripSize"
          ]) };
        } catch (error) { gl.deleteProgram(program); throw error; }
      }
      for (const batch of batches) {
        const texture = this.mustCreateTexture();
        let buffer: WebGLBuffer | null = null;
        let vao: WebGLVertexArrayObject | null = null;
        try {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          // Mips are independent ranges within each row, sampled explicitly.
          // Automatic mip generation would mix unrelated images together.
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, batch.width, batch.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, batch.data);
          buffer = this.mustCreateBuffer();
          vao = this.createVertexArray();
          gl.bindVertexArray(vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.bufferData(gl.ARRAY_BUFFER, batch.instances, gl.STATIC_DRAW);
          for (let attribute = 0; attribute < 2; attribute++) {
            gl.enableVertexAttribArray(attribute);
            gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, 32, attribute * 16);
            gl.vertexAttribDivisor(attribute, 1);
          }
          this.rasterStripBatches.set(batch.first, {
            count: batch.count, width: batch.width, height: batch.height, texture, buffer, vao
          });
        } catch (error) {
          gl.deleteTexture(texture);
          gl.deleteBuffer(buffer);
          gl.deleteVertexArray(vao);
          throw error;
        }
      }
    } catch (error) {
      this.destroyRasterStripBatches();
      console.warn("Raster strip batching unavailable; drawing original image layers.", error);
    } finally {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  private uploadRasterLayers(scene: VectorScene): void {
    const canCompress = this.rasterQuality !== "source" &&
      selectRasterCompressionFormat((this.rasterCompression ??= new WebGlRasterCompression(this.gl)).capabilities) !== null;
    const rasterSources = this.getSceneRasterLayers(scene).map(source => this.classifyRasterLayerSource(source, canCompress));
    if (this.rasterResolutionPlanner && this.rasterResolutionSources) {
      this.rasterResolutionPlanner.inheritTiers(this.rasterResolutionPlanner, this.rasterResolutionSources, rasterSources);
    }
    this.rasterResolutionSources = rasterSources;
    const maxRasterTextureSize = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
    this.destroyRasterLayerTextures(true);
    for (let attempt = 0; attempt < 3; attempt++) {
      const memoryPlan = this.planRasterLayerMemory(rasterSources);
      if (this.rasterQuality !== "source") reportRasterMemoryBudget(memoryPlan, this);
      try {
        for (const [index, source] of rasterSources.entries()) {
          this.rasterLayers.push(this.createRasterLayerGpu(source, index, memoryPlan.plans[index], memoryPlan.compressionFormats[index]));
        }
        this.updateRasterTileSeams(scene);
        // Atlases contain original RGBA pixels and cannot bypass a compressed
        // or reduced plan. Canonical textures remain authoritative for updates.
        if (this.rasterLayerUpdates.size === 0 && memoryPlan.resolutionScale === 1 &&
            memoryPlan.compressionFormats.every(format => !format) &&
            memoryPlan.plans.every((plan, index) => plan.width === rasterSources[index].width && plan.height === rasterSources[index].height)) {
            this.uploadRasterStripBatches(scene, maxRasterTextureSize,
              Math.max(0, memoryPlan.budget.bytes - this.estimatedRasterResidentBytes()));
            this.uploadRasterAtlasBatches(scene, maxRasterTextureSize,
              Math.max(0, memoryPlan.budget.bytes - this.estimatedRasterResidentBytes()));
        }
        return;
      } catch (error) {
        this.destroyRasterLayerTextures();
        if (!this.retryRasterCompression(memoryPlan.compressionFormats, error)) throw error;
      }
    }
  }

  private updateRasterTileSeams(scene: VectorScene): void {
    const source = this.rasterLayerUpdates.size ? { ...scene,
      rasterLayers: scene.rasterLayers.map((layer, index) => this.rasterLayerUpdates.get(index) ?? layer) } : scene;
    this.rasterTileSeams = buildRasterTileSeams(source, index => {
      const layer = this.rasterLayers[index];
      return !!layer && !layer.repeat && !layer.quad && !layer.uv && !layer.extraTiles?.length;
    });
  }

  private classifyRasterLayerSource(source: RasterLayerSource, canCompress = false): RasterLayerSource {
    if (this.rasterQuality === "source") return Object.create(source, {
      gpuCompression: { value: undefined }, gpuPreparation: { value: undefined },
      compressionEligible: { value: false }, preferCompression: { value: false }
    }) as RasterLayerSource;
    if (source.monochrome) return source;
    const monochrome = source.gpuCompression ? undefined : detectMonochromeRaster(source.data, source.width, source.height);
    const compressionEligible = !monochrome && canCompress && (!!source.gpuCompression || assessRasterCompression(source).eligible);
    const preferCompression = !monochrome && (source.compressionHint === "scan" || !!source.gpuCompression);
    if (!monochrome && compressionEligible === !!source.compressionEligible && preferCompression === !!source.preferCompression) return source;
    // Inherit canonical pixels (including lazy packed-image accessors) rather
    // than duplicating every descriptor for each placement.
    return Object.assign(Object.create(source, { data: { get: () => source.data } }) as RasterLayerSource,
      { ...(monochrome ? { monochrome } : {}), compressionEligible, preferCompression });
  }

  private planRasterLayerMemory(sources: readonly RasterLayerSource[], availableBytes?: number): SceneRasterMemoryPlan {
    if (this.rasterQuality === "source") {
      const maxTextureSize = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
      const plans = sources.map(source => planRasterTiles(source.width, source.height, maxTextureSize));
      const estimatedBytes = plans.reduce((sum, plan, index) => sum + estimateRasterSourcePlanBytes(sources[index], plan), 0);
      const budget = automaticRasterMemoryBudget();
      return { plans, compressionFormats: sources.map(() => null), budget, availableBytes: estimatedBytes,
        unscaledBytes: estimatedBytes, estimatedBytes, protectedBytes: estimatedBytes, resolutionScale: 1, overBudget: false };
    }
    const encoder = this.rasterCompression ??= new WebGlRasterCompression(this.gl);
    const format = selectRasterCompressionFormat(encoder.capabilities);
    const maxTextureSize = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
    const select = (bytes?: number) => this.rasterResolutionPlanner
      ? this.rasterResolutionPlanner.plan(sources, maxTextureSize, this.rasterResolutionView, bytes, format)
      : planSceneRasterMemory(sources, maxTextureSize, bytes, format);
    let plan = select(availableBytes);
    if (plan.compressionFormats.some(Boolean)) {
      const reserve = Math.min(MAX_WEBGL_RASTER_COMPRESSION_WORKSPACE_BYTES, plan.budget.bytes / 4);
      plan = select(Math.max(0, plan.availableBytes - reserve));
    } else if (encoder.workspaceBytes > 0) {
      plan = select(Math.max(0, plan.availableBytes - encoder.workspaceBytes));
    }
    return plan;
  }

  /** Refine one image per frame; old textures remain drawable until replacement succeeds. */
  private updateRasterResolution(): void {
    const planner = this.rasterResolutionPlanner;
    if (!planner || !this.scene || !this.rasterTextureResidencyEnabled || !this.rasterRenderingEnabled) return;
    this.rasterResolutionView = { width: this.canvas.width, height: this.canvas.height,
      cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom,
      ...(this.localToClipRenderingEnabled ? { localToClip: this.localToClipMatrix } : {}) };
    if (this.rasterStagedBytes > 0 || this.rasterPreparationRunning) return;
    const canCompress = selectRasterCompressionFormat((this.rasterCompression ??= new WebGlRasterCompression(this.gl)).capabilities) !== null;
    const sources = this.rasterResolutionSources ??= this.getSceneRasterLayers(this.scene)
      .map(source => this.classifyRasterLayerSource(source, canCompress));
    const plan = this.planRasterLayerMemory(sources);
    const index = planner.nextChange(sources, this.rasterLayers, plan);
    if (index < 0) return;
    reportRasterMemoryBudget(plan, this);
    const scene = this.scene, source = sources[index], target = plan.plans[index];
    this.rasterPreparationRunning = true;
    const started = performance.now();
    const pixels = hasPreparedRasterPixels(source, target) || hasPreparedRasterCompression(source, target, plan.compressionFormats[index]) ||
      this.rasterResourceCache?.has(source, target, plan.compressionFormats[index])
      ? Promise.resolve(undefined) : prepareRasterPixels(source, target);
    void pixels.then(pixels => {
      if (this.isDisposed || this.scene !== scene || this.rasterResolutionSources !== sources || !this.rasterTextureResidencyEnabled || this.rasterStagedBytes > 0) return;
      this.rasterResolutionView = { width: this.canvas.width, height: this.canvas.height,
        cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom,
        ...(this.localToClipRenderingEnabled ? { localToClip: this.localToClipMatrix } : {}) };
      const latest = this.planRasterLayerMemory(sources);
      if (!sameRasterTilePlan(latest.plans[index], target) || latest.compressionFormats[index] !== plan.compressionFormats[index]) return;
      this.recordPerformanceTransition("rasterRefinement.prepare", performance.now() - started);
      const replacement = this.createRasterLayerGpu(source, index, target, plan.compressionFormats[index], pixels);
      this.destroyRasterTextureBatchCache();
      this.destroyRasterStripBatches(); this.destroyRasterAtlasBatches();
      this.getRasterResourceCache().park(this.rasterLayers[index], this.rasterLayers[index].estimatedBytes ?? 0);
      this.rasterLayers[index] = replacement;
      this.updateRasterTileSeams(scene);
      this.trimRasterResourceCache();
      this.destroyVectorMinifyResources();
    }).catch(error => {
      planner.failed(index, plan);
      console.warn("[HEPR] Raster refinement unavailable; retaining the previous display resolution.", error);
    }).finally(() => { this.rasterPreparationRunning = false; this.resetOrderedState(); if (!this.isDisposed) this.requestFrame(); });
  }

  private retryRasterCompression(formats: readonly (RasterCompressionFormat | null)[], error: unknown): boolean {
    const failedFormat = formats.find(Boolean);
    if (!failedFormat || failedFormat === selectRasterCompressionFormat(this.rasterCompression!.capabilities)) return false;
    console.warn(`[HEPR] WebGL ${failedFormat} raster compression unavailable; replanning raster memory with fallback textures.`, error);
    return true;
  }

  private estimatedRasterResidentBytes(): number {
    // Leases include visible, parked and staged placements; count their texture
    // storage once. Per-placement estimates still conservatively plan staging.
    let bytes = (this.sharedRasterTextureBytes ?? 0) + (this.rasterRepeatBufferBytes ?? 0);
    bytes += (this.rasterLayers ?? []).reduce((sum, layer) => sum +
      (this.rasterTextureLeases?.has(layer) ? 0 : layer.estimatedBytes ?? 0), 0);
    for (const batch of this.rasterStripBatches?.values() ?? []) bytes += batch.width * batch.height * 4 + batch.count * 32;
    for (const batch of new Set(this.rasterAtlasBatches?.values())) bytes += batch.width * batch.height * 4 + batch.count * 48;
    return bytes + (this.rasterCompression?.workspaceBytes ?? 0);
  }

  /** Upload one image, as tiles when it exceeds this context's texture limit. */
  private createRasterLayerGpu(source: RasterLayerSource, index: number, planned?: RasterTilePlan,
    compressionFormat?: RasterCompressionFormat | null, prepared?: PreparedRasterPixels): RasterLayerGpu {
    const gl = this.gl;
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const plan = planned ?? planRasterTiles(source.width, source.height, maxTextureSize);
    const cached = this.getRasterResourceCache().take(source, plan, compressionFormat);
    if (cached) { this.recordPerformanceTransition("rasterUpload.cacheHit", 0); return cached; }
    const uploadStarted = performance.now();
    prepared ??= source.gpuPreparation;
    if (prepared && !sameRasterTilePlan(prepared.plan, plan)) prepared = undefined;
    if (!this.rasterResolutionPlanner) reportRasterTileDownscale(index, source, plan, maxTextureSize);
    const monochrome = source.monochrome ?? (source.gpuCompression ? undefined : detectMonochromeRaster(source.data, source.width, source.height));
    const packed = monochrome && plan.width === source.width && plan.height === source.height;
    const coverage = !!monochrome && !packed && !!this.rasterResolutionPlanner;
    const encoded = !monochrome && hasPreparedRasterCompression(source, plan, compressionFormat)
      ? source.gpuCompression!.tiles : undefined;
    const identities = this.rasterPreparationIdentities ??= new WeakMap();
    const identity = (value?: object): number => {
      if (!value) return 0;
      let id = identities.get(value);
      if (id === undefined) identities.set(value, id = this.nextRasterPreparationIdentity = (this.nextRasterPreparationIdentity ?? 0) + 1);
      return id;
    };
    const key = `${source.width}:${source.height}:${plan.width}:${plan.height}:${plan.tiles.map(tile =>
      `${tile.x},${tile.y},${tile.width},${tile.height},${tile.quad.join(",")},${tile.uv.join(",")}`).join(";")}:${compressionFormat ?? ""}:${
      source.interpolate === false ? "nearest" : "smooth"}:${coverage ? "coverage" : packed ? "packed" : "rgba"}:${
      monochrome ? Array.from(monochrome.colors).join(",") : ""}:${identity(prepared)}:${identity(encoded ? source.gpuCompression : undefined)}`;
    const storage = source.monochrome?.data ?? source.data;
    const cache = this.sharedRasterTextures ??= new WeakMap();
    let entries = cache.get(storage);
    if (!entries) cache.set(storage, entries = new Map());
    const shared = entries.get(key);
    if (shared) {
      this.recordPerformanceTransition("rasterUpload.sharedTextureHit", 0);
      return this.createRasterTextureLease(source, plan, compressionFormat, shared);
    }
    const pixels = encoded ? [] : prepared?.pixels ?? (packed ? [] : coverage ? monochromeCoverageTilePixels(monochrome!, source.width, source.height, plan)
      : rasterTilePixels(monochrome ? this.classifyRasterLayerSource(source) : source, plan));
    const tiles: RasterTileGpu[] = [];
    try {
      for (const [tileIndex, tile] of plan.tiles.entries()) {
        if (coverage) {
          const resource = this.createMonochromeRasterTile(monochrome!, tile.width, tile.height, prepared?.coverageAtlases?.[tileIndex], pixels[tileIndex], prepared?.compactAtlases?.[tileIndex], !!prepared?.compactAtlases, source.interpolate);
          tiles.push(plan.tiles.length > 1
            ? { ...resource, quad: Float32Array.from(tile.quad), uv: Float32Array.from(tile.uv) } : resource);
          continue;
        }
        if (packed) {
          const resource = this.createMonochromeRasterTile(
            prepared?.monochromeTiles?.[tileIndex] ?? monochromeRasterTile(monochrome, source.width, source.height, tile), tile.width, tile.height, prepared?.coverageAtlases?.[tileIndex], undefined, prepared?.compactAtlases?.[tileIndex], !!prepared?.compactAtlases, source.interpolate);
          tiles.push(plan.tiles.length > 1
            ? { ...resource, quad: Float32Array.from(tile.quad), uv: Float32Array.from(tile.uv) }
            : resource);
          continue;
        }
        if (compressionFormat) {
          const encoder = this.rasterCompression ??= new WebGlRasterCompression(gl);
          const resource = encoded ? encoder.uploadEncoded(encoded[tileIndex], tile.width, tile.height, compressionFormat)
            : encoder.upload(pixels[tileIndex], tile.width, tile.height, compressionFormat,
              Math.min(MAX_WEBGL_RASTER_COMPRESSION_WORKSPACE_BYTES, automaticRasterMemoryBudget().bytes / 4));
          const uv = tile.uv.map((value, offset) => value * resource.uvScale[offset % 2]);
          if (source.interpolate === false) { gl.bindTexture(gl.TEXTURE_2D, resource.texture); configureRasterTexture(gl, false); }
          tiles.push({ texture: resource.texture, compressionFormat,
            ...(plan.tiles.length > 1 ? { quad: Float32Array.from(tile.quad) } : {}),
            ...(plan.tiles.length > 1 || resource.uvScale.some(value => value !== 1) ? { uv: Float32Array.from(uv) } : {}) });
          continue;
        }
        const texture = this.mustCreateTexture();
        tiles.push(plan.tiles.length > 1
          ? { texture, quad: Float32Array.from(tile.quad), uv: Float32Array.from(tile.uv) }
          : { texture });
        gl.bindTexture(gl.TEXTURE_2D, texture);
        configureRasterTexture(gl, source.interpolate);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tile.width, tile.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels[tileIndex]);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    } catch (error) {
      for (const tile of tiles) this.deleteRasterTileTextures(tile);
      throw error;
    }

    for (const tile of tiles) tile.interpolate = source.interpolate;

    const estimatedBytes = estimateRasterSourcePlanBytes({ width: source.width, height: source.height,
      monochrome, reducedMonochrome: coverage }, plan, compressionFormat) - tiles.reduce((sum, tile, i) => sum +
        (tile.monochrome?.estimatedBytes === undefined ? 0 : estimateRasterTextureBytes(plan.tiles[i].width, plan.tiles[i].height, !!packed, null, coverage) - tile.monochrome.estimatedBytes), 0);
    if (monochrome) rememberMonochromePlanBytes({ width: source.width, height: source.height, monochrome }, plan, estimatedBytes);
    const textures = { tiles, estimatedBytes, references: 0, entries, key };
    entries.set(key, textures);
    this.sharedRasterTextureBytes = (this.sharedRasterTextureBytes ?? 0) + estimatedBytes;
    this.recordPerformanceTransition("rasterUpload.submit", performance.now() - uploadStarted);
    return this.createRasterTextureLease(source, plan, compressionFormat, textures);
  }

  private createRasterTextureLease(source: RasterLayerSource, plan: RasterTilePlan,
    compressionFormat: RasterCompressionFormat | null | undefined, shared: SharedRasterTextures): RasterLayerGpu {
    const matrix = new Float32Array(6);
    if (source.matrix.length >= 6) {
      matrix.set(source.matrix.subarray(0, 6));
    } else {
      matrix[0] = 1;
      matrix[3] = 1;
    }
    const [first, ...extraTiles] = shared.tiles;
    const resource: RasterLayerGpu = {
      ...first,
      rasterPlan: plan,
      estimatedBytes: shared.estimatedBytes,
      ...(extraTiles.length > 0 ? { extraTiles } : {}),
      opacity: source.opacity ?? 1,
      matrix,
      paintOrder: source.paintOrder ?? 0,
      pageIndex: source.pageIndex ?? 0
    };
    shared.references++;
    (this.rasterTextureLeases ??= new WeakMap()).set(resource, shared);
    try {
      if (source.repeat) {
        resource.repeat = this.createRasterRepeatGpu(source.repeat);
        resource.estimatedBytes! += resource.repeat.bytes;
      }
    } catch (error) { this.deleteRasterLayerTextures(resource); throw error; }
    return this.getRasterResourceCache().remember(resource, source, plan, compressionFormat);
  }

  private createRasterRepeatGpu(repeat: RasterRepeat): RasterRepeatGpu {
    const data = buildRasterRepeatInstances(repeat), gl = this.gl;
    const buffer = this.mustCreateBuffer();
    let vao: WebGLVertexArrayObject | null = null;
    try {
      vao = this.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (let attribute = 1; attribute <= 2; attribute++) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribPointer(attribute, attribute === 1 ? 4 : 2, gl.FLOAT, false, 24, attribute === 1 ? 0 : 16);
        gl.vertexAttribDivisor(attribute, 1);
      }
      this.rasterRepeatBufferBytes = (this.rasterRepeatBufferBytes ?? 0) + data.byteLength;
      return { buffer, vao, count: rasterRepeatCount(repeat), bytes: data.byteLength };
    } catch (error) { gl.deleteBuffer(buffer); gl.deleteVertexArray(vao); throw error; }
    finally { gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
  }

  private deleteRasterLayerTextures(layer: RasterLayerGpu): void {
    if (this.releasedRasterTextureLeases?.has(layer)) return;
    if (layer.repeat) {
      this.gl.deleteBuffer(layer.repeat.buffer); this.gl.deleteVertexArray(layer.repeat.vao);
      this.rasterRepeatBufferBytes -= layer.repeat.bytes;
    }
    const shared = this.rasterTextureLeases?.get(layer);
    if (shared) {
      this.rasterTextureLeases!.delete(layer);
      (this.releasedRasterTextureLeases ??= new WeakSet()).add(layer);
      if (--shared.references === 0) {
        shared.entries.delete(shared.key);
        this.sharedRasterTextureBytes -= shared.estimatedBytes;
        for (const tile of shared.tiles) this.deleteRasterTileTextures(tile);
      }
      return;
    }
    this.deleteRasterTileTextures(layer);
    for (const tile of layer.extraTiles ?? []) this.deleteRasterTileTextures(tile);
  }

  private deleteRasterTileTextures(tile: RasterTileGpu): void {
    this.gl.deleteTexture(tile.texture);
    if (tile.monochrome && tile.monochrome.mipTexture !== tile.texture) this.gl.deleteTexture(tile.monochrome.mipTexture);
  }

  private createMonochromeRasterTile(source: MonochromeRaster, width: number, height: number,
    preparedAtlas?: PackedMonochromeCoverageAtlas, coveragePixels?: Uint8Array, preparedCompact?: CompactMonochromeAtlas,
    compactPrepared = false, interpolate?: boolean): RasterTileGpu {
    const gl = this.gl;
    const atlas = preparedAtlas ?? (coveragePixels ? buildPackedCoverageMipAtlas(coveragePixels, width, height)
      : buildPackedMonochromeMipAtlas(source, width, height));
    const compact = interpolate === false ? undefined : compactPrepared ? preparedCompact : buildCompactMonochromeAtlas(source, width, height, atlas, coveragePixels);
    const texture = this.mustCreateTexture();
    let mipTexture: WebGLTexture | null = null;
    try {
      mipTexture = compact ? texture : this.mustCreateTexture();
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, coveragePixels && interpolate !== false ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, coveragePixels && interpolate !== false ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (compact) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, compact.width, compact.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, compact.data);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, coveragePixels ? width : Math.ceil(width / 8), height,
          0, gl.RED, gl.UNSIGNED_BYTE, coveragePixels ?? source.data);
        gl.bindTexture(gl.TEXTURE_2D, mipTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, atlas.width, atlas.height, 0, gl.RED, gl.UNSIGNED_BYTE, atlas.data);
      }
      const colors = new Float32Array(8);
      for (let offset = 0; offset < 8; offset += 4) {
        const alpha = source.colors[offset + 3] / 255;
        for (let channel = 0; channel < 3; channel++) colors[offset + channel] = Math.round(source.colors[offset + channel] * alpha) / 255;
        colors[offset + 3] = alpha;
      }
      return { texture, monochrome: { mipTexture, width, height, colors, coverage: !!coveragePixels, compact: !!compact, estimatedBytes: compact?.data.length } };
    } catch (error) {
      gl.deleteTexture(texture);
      if (mipTexture !== texture) gl.deleteTexture(mipTexture);
      throw error;
    } finally {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
  }

  private getSceneRasterLayers(
    scene: VectorScene
  ): Array<RasterLayerSource & { paintOrder: number; pageIndex: number }> {
    const out: Array<RasterLayerSource & { paintOrder: number; pageIndex: number }> = [];
    if (Array.isArray(scene.rasterLayers)) {
      for (let index = 0; index < scene.rasterLayers.length; index++) {
        const layer = this.rasterLayerUpdates.get(index) ?? scene.rasterLayers[index];
        const width = Math.max(0, Math.trunc(layer?.width ?? 0));
        const height = Math.max(0, Math.trunc(layer?.height ?? 0));
        if (width <= 0 || height <= 0 || (layer.monochrome
          ? layer.monochrome.colors.length !== 8 || layer.monochrome.data.length < Math.ceil(width / 8) * height
          : !(layer.data instanceof Uint8Array) || layer.data.length < width * height * 4)) {
          continue;
        }
        const paintOrder = Number.isFinite(layer.paintOrder) ? layer.paintOrder : 0;
        const pageIndex = Number.isFinite(layer.pageIndex) ? Math.max(0, Math.trunc(layer.pageIndex)) : 0;
        if (layer.width === width && layer.height === height && layer.matrix instanceof Float32Array &&
            layer.paintOrder === paintOrder && layer.pageIndex === pageIndex) out.push(layer);
        else out.push(Object.assign(Object.create(layer, { data: { get: () => layer.data } }) as RasterLayerSource & { paintOrder: number; pageIndex: number }, {
          width, height, paintOrder, pageIndex,
          matrix: layer.matrix instanceof Float32Array ? layer.matrix : new Float32Array(layer.matrix)
        }));
      }
    }

    if (out.length > 0) {
      return out;
    }

    const legacyWidth = Math.max(0, Math.trunc(scene.rasterLayerWidth));
    const legacyHeight = Math.max(0, Math.trunc(scene.rasterLayerHeight));
    if (legacyWidth <= 0 || legacyHeight <= 0 || scene.rasterLayerData.length < legacyWidth * legacyHeight * 4) {
      return out;
    }

    out.push({
      width: legacyWidth,
      height: legacyHeight,
      data: scene.rasterLayerData,
      matrix: scene.rasterLayerMatrix,
      paintOrder: 0,
      pageIndex: 0
    });
    return out;
  }

  private uploadGradientPaintData(scene: VectorScene): void {
    const data = readGradientSceneData(scene);
    this.gradientData = data;
    const gl = this.gl;
    gl.deleteBuffer(this.gradientMeshBuffer); this.gradientMeshBuffer = null;
    gl.deleteVertexArray(this.gradientMeshVao); this.gradientMeshVao = null;
    this.gradientMeshRanges = new Uint32Array(0);
    if (data.gradientMeshIndices?.length) {
      const mesh = buildGradientMeshRenderData(data);
      this.gradientMeshRanges = mesh.ranges;
      if (!this.gradientMeshProgram) {
        this.gradientMeshProgram = this.createProgram(GRADIENT_MESH_VERTEX_GLSL, GRADIENT_MESH_FRAGMENT_GLSL);
        this.gradientMeshUniforms = Object.fromEntries([...Object.keys(this.gradientFillUniforms), "uMeshPathIndex"].map(name =>
          [name, gl.getUniformLocation(this.gradientMeshProgram!, name)!]));
      }
      this.gradientMeshBuffer = this.mustCreateBuffer(); this.gradientMeshVao = this.createVertexArray();
      gl.bindVertexArray(this.gradientMeshVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.gradientMeshBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
      gl.bindVertexArray(null);
    }
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

    const gradientDims = chooseTextureDimensions(data.gradientCount, maxTextureSize);
    this.gradientTextureWidth = gradientDims.width;
    this.gradientTextureHeight = gradientDims.height;
    const gradientArrays = [data.gradientMetaA, data.gradientMetaB, data.gradientMetaC, data.gradientMetaD, data.gradientMetaE];
    for (let index = 0; index < this.gradientMetaTextures.length; index += 1) {
      this.uploadFloatDataTexture(this.gradientMetaTextures[index], gradientArrays[index], data.gradientCount, gradientDims);
    }

    gl.bindTexture(gl.TEXTURE_2D, this.gradientLutTexture);
    configureGradientLutTexture(gl);
    if (data.gradientCount > 0) {
      const expectedLength = GRADIENT_LUT_WIDTH * data.gradientCount * 4;
      const pixels = new Uint8Array(expectedLength);
      pixels.set(data.gradientLut.subarray(0, expectedLength));
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        GRADIENT_LUT_WIDTH,
        data.gradientCount,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels
      );
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }

    const fillPathDims = chooseTextureDimensions(data.gradientFillPathCount, maxTextureSize);
    // As with ordinary fills, the band index follows the segments in their own
    // store; a store with no room for it renders by scanning each path in full.
    const gradientStore = {
      pathCount: data.gradientFillPathCount, segmentCount: data.gradientFillSegmentCount,
      pathMetaA: data.gradientFillPathMetaA, pathMetaB: data.gradientFillPathMetaB,
      segmentsA: data.gradientFillSegmentsA, segmentsB: data.gradientFillSegmentsB
    };
    const fillStore = vectorIndexedPathStore(gradientStore, buildVectorFillBandIndex(gradientStore), maxTextureSize);
    const fillSegmentDims = chooseTextureDimensions(fillStore.texels, maxTextureSize);
    this.gradientFillBandBase = fillStore.bandBase;
    this.gradientFillBandEntries = fillStore.bandEntries;
    this.gradientFillCellBase = fillStore.cellBase;
    this.gradientFillPathTextureWidth = fillPathDims.width;
    this.gradientFillPathTextureHeight = fillPathDims.height;
    this.gradientFillSegmentTextureWidth = fillSegmentDims.width;
    this.gradientFillSegmentTextureHeight = fillSegmentDims.height;
    const fillArrays = [
      data.gradientFillPathMetaA,
      data.gradientFillPathMetaB,
      data.gradientFillPathMetaC,
      data.gradientFillPaintMeta
    ];
    for (let index = 0; index < fillArrays.length; index += 1) {
      this.uploadFloatDataTexture(
        this.gradientFillTextures[index],
        fillArrays[index],
        data.gradientFillPathCount,
        fillPathDims
      );
    }
    this.uploadFloatDataTexture(
      this.gradientFillTextures[4],
      fillStore.dataA,
      fillStore.texels,
      fillSegmentDims
    );
    this.uploadFloatDataTexture(
      this.gradientFillTextures[5],
      fillStore.dataB,
      fillStore.dataB.length / 4,
      fillSegmentDims
    );

    const strokeRunDims = chooseTextureDimensions(data.gradientStrokeRunCount, maxTextureSize);
    const strokeSegmentDims = chooseTextureDimensions(data.gradientStrokeSegmentCount, maxTextureSize);
    this.gradientStrokeRunTextureWidth = strokeRunDims.width;
    this.gradientStrokeRunTextureHeight = strokeRunDims.height;
    this.gradientStrokeSegmentTextureWidth = strokeSegmentDims.width;
    this.gradientStrokeSegmentTextureHeight = strokeSegmentDims.height;
    this.uploadFloatDataTexture(
      this.gradientStrokeTextures[0],
      data.gradientStrokeRunMetaA,
      data.gradientStrokeRunCount,
      strokeRunDims
    );
    const strokeArrays = [
      data.gradientStrokeEndpoints,
      data.gradientStrokePrimitiveMeta,
      data.gradientStrokePrimitiveBounds,
      data.gradientStrokeStyles
    ];
    for (let index = 0; index < strokeArrays.length; index += 1) {
      this.uploadFloatDataTexture(
        this.gradientStrokeTextures[index + 1],
        strokeArrays[index],
        data.gradientStrokeSegmentCount,
        strokeSegmentDims
      );
    }

    this.orderedGradientPaintCommands = buildOrderedGradientPaintCommands(
      this.getSceneRasterLayers(scene),
      data
    );
    this.gradientPaintRequiresDirectRendering = orderedGradientPaintNeedsDirectRendering(
      this.orderedGradientPaintCommands
    );
  }

  /** `tail` follows the items, for data addressed by texel beyond them. */
  private uploadFloatDataTexture(
    texture: WebGLTexture,
    source: Float32Array,
    itemCount: number,
    dimensions: { width: number; height: number },
    tail?: Float32Array
  ): void {
    const gl = this.gl;
    const pixels = new Float32Array(dimensions.width * dimensions.height * 4);
    pixels.set(source.subarray(0, Math.min(source.length, Math.max(0, itemCount) * 4)));
    if (tail) pixels.set(tail, Math.max(0, itemCount) * 4);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      dimensions.width,
      dimensions.height,
      0,
      gl.RGBA,
      gl.FLOAT,
      pixels
    );
  }

  private uploadFillPaths(scene: VectorScene): {
    pathMetaTextureWidth: number;
    pathMetaTextureHeight: number;
    segmentTextureWidth: number;
    segmentTextureHeight: number;
  } {
    const gl = this.gl;
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

    const coverage = vectorFillDrawData(scene, Math.min(maxTextureSize ** 2, 2 ** 24));
    this.fillDrawData = coverage;
    const pathDims = chooseTextureDimensions(coverage.pathCount, maxTextureSize);
    this.fillCoverageMetadata = scene.fillPathCount > 0 ? coverage : null;
    // The band and cell indexes follow the segments in the same store, so the
    // texture is sized for all three. A store too large for one goes without.
    const indexed = vectorIndexedPathStore(coverage, coverage.parts.size
      ? buildVectorFillBandIndex(coverage) : vectorFillBandIndex(scene), maxTextureSize);
    const segmentDims = chooseTextureDimensions(indexed.texels, maxTextureSize);
    this.fillBandBase = indexed.bandBase;
    this.fillBandEntries = indexed.bandEntries;
    this.fillCellBase = indexed.cellBase;

    this.fillPathMetaTextureWidth = pathDims.width;
    this.fillPathMetaTextureHeight = pathDims.height;
    this.fillSegmentTextureWidth = segmentDims.width;
    this.fillSegmentTextureHeight = segmentDims.height;

    const pathTexelCount = pathDims.width * pathDims.height;
    const segmentTexelCount = segmentDims.width * segmentDims.height;

    const pathMetaAData = new Float32Array(pathTexelCount * 4);
    pathMetaAData.set(coverage.pathMetaA);

    const pathMetaBData = new Float32Array(pathTexelCount * 4);
    pathMetaBData.set(coverage.pathMetaB);

    const pathMetaCData = new Float32Array(pathTexelCount * 4);
    pathMetaCData.set(coverage.pathMetaC);

    const segmentDataA = new Float32Array(segmentTexelCount * 4);
    segmentDataA.set(indexed.dataA);

    const segmentDataB = new Float32Array(segmentTexelCount * 4);
    segmentDataB.set(indexed.dataB);

    gl.bindTexture(gl.TEXTURE_2D, this.fillPathMetaTextureA);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.fillPathMetaTextureWidth,
      this.fillPathMetaTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      pathMetaAData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.fillPathMetaTextureB);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.fillPathMetaTextureWidth,
      this.fillPathMetaTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      pathMetaBData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.fillPathMetaTextureC);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.fillPathMetaTextureWidth,
      this.fillPathMetaTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      pathMetaCData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.fillSegmentTextureA);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.fillSegmentTextureWidth,
      this.fillSegmentTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      segmentDataA
    );

    gl.bindTexture(gl.TEXTURE_2D, this.fillSegmentTextureB);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.fillSegmentTextureWidth,
      this.fillSegmentTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      segmentDataB
    );

    return {
      pathMetaTextureWidth: this.fillPathMetaTextureWidth,
      pathMetaTextureHeight: this.fillPathMetaTextureHeight,
      segmentTextureWidth: this.fillSegmentTextureWidth,
      segmentTextureHeight: this.fillSegmentTextureHeight
    };
  }

  private uploadSegments(records: StrokeRecords): {
    textureWidth: number;
    textureHeight: number;
    maxTextureSize: number;
  } {
    const textureSet = this.uploadStrokeTextureSet(records, {
      textureA: this.segmentTextureA,
      textureB: this.segmentTextureB,
      textureC: this.segmentTextureC,
      textureD: this.segmentTextureD
    });
    this.segmentTextureWidth = textureSet.textureWidth;
    this.segmentTextureHeight = textureSet.textureHeight;
    return {
      textureWidth: this.segmentTextureWidth,
      textureHeight: this.segmentTextureHeight,
      maxTextureSize: textureSet.maxTextureSize
    };
  }

  private uploadStrokeTextureSet(
    records: StrokeRecords,
    textures: {
      textureA: WebGLTexture;
      textureB: WebGLTexture;
      textureC: WebGLTexture;
      textureD: WebGLTexture;
    }
  ): {
    textureWidth: number;
    textureHeight: number;
    maxTextureSize: number;
  } {
    const gl = this.gl;
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const segmentCount = Math.max(0, records.count | 0);
    const preferredWidth = Math.ceil(Math.sqrt(segmentCount));
    const textureWidth = clamp(preferredWidth, 1, maxTextureSize);
    const textureHeight = Math.max(1, Math.ceil(segmentCount / textureWidth));

    if (textureHeight > maxTextureSize) {
      throw new Error("Segment texture exceeds GPU limits for this browser/GPU.");
    }

    for (const [texture, field] of [
      [textures.textureA, "endpoints"], [textures.textureB, "primitiveMeta"],
      [textures.textureC, "styles"], [textures.textureD, "primitiveBounds"]
    ] as const) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      configureFloatTexture(gl);
      // Allocate zero-initialized GPU storage, then upload views of the sources.
      // Texture-sized padded arrays, or a CPU copy combining canonical and LOD
      // records, would double stroke memory here.
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, textureWidth, textureHeight, 0, gl.RGBA, gl.FLOAT, null);
      for (const rows of strokeTextureRows(records, field, textureWidth)) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rows.y, rows.width, rows.height, gl.RGBA, gl.FLOAT, rows.data);
      }
    }

    return { textureWidth, textureHeight, maxTextureSize };
  }

  private rebuildVectorLod(scene: VectorScene): boolean {
    // Do not retain the previous scene through a dormant mixed plan.
    this.mixedVectorBatches = null;
    if (this.mixedVectorGpu) this.mixedVectorGpu.revision = -1;
    if (!getEditorSceneTranslationHint(scene) && shouldUseVectorStrokeLod(this.vectorLodMode, "webgl", scene.segmentCount)) {
      this.vectorLodRuntime = takePrebuiltVectorStrokeLodRuntime(scene) ?? new VectorStrokeLodRuntime(scene);
      this.vectorLodRuntime.setForceExact(this.primitiveColors?.has("stroke") ?? false);
    } else {
      this.vectorLodRuntime = null;
    }
    this.vectorLodStats = null;
    this.orderedBatches = scene.drawRuns ? new VectorOrderedBatches(scene,
      this.vectorLodRuntime && this.vectorLodRuntime.levels.length > 1 ? this.vectorLodRuntime : null,
      this.fillDrawData ?? undefined, this.paintOrdering) : null;
    this.orderedRunCuller = this.thumbnailMode ? null : this.orderedBatches?.createRunCuller() ?? null;
    if (this.orderedTextLod) this.orderedRunCuller?.includeTextLod(this.orderedTextLod.data);
    this.runLookup = buildCanonicalRunLookup(scene);
    this.orderedBatches?.setColorCommutationEnabled(!this.primitiveColors?.has("stroke") &&
      !this.primitiveColors?.has("fill") && !this.primitiveColors?.has("text"));
    this.orderedBatches?.setBlackDarkenSourceOverEnabled(this.vectorOverrideOpacity === 0 ||
      this.vectorOverrideColor.every(channel => channel === 0));
    if (this.orderedBatches && !this.orderedInstanceBuffer) this.orderedInstanceBuffer = this.mustCreateBuffer();

    // The combined store starts with unchanged canonical IDs, so exact draws
    // and ordered LOD draws can share the same four GPU textures.
    this.uploadSegments(this.orderedBatches?.strokeRecords ?? sceneStrokeRecords(scene));

    if (!this.vectorLodRuntime || this.vectorLodRuntime.levels.length <= 1) {
      this.destroyVectorLodResources();
      this.vectorLodRuntime = null;
      return false;
    }

    this.uploadVectorLodLevels();
    return this.vectorLodRuntime.levels.length > 1;
  }

  private uploadVectorLodLevels(): void {
    this.destroyVectorLodResources();
    if (!this.vectorLodRuntime) {
      return;
    }

    if (this.orderedBatches) {
      this.vectorLodLevels.push({ textureA: this.segmentTextureA, textureB: this.segmentTextureB,
        textureC: this.segmentTextureC, textureD: this.segmentTextureD,
        textureWidth: this.segmentTextureWidth, textureHeight: this.segmentTextureHeight, ownsTextures: false,
        visibleSegmentIdBuffer: this.orderedInstanceBuffer!, visibleSegmentIdsFloat: new Float32Array(0) });
      return;
    }

    for (let i = 0; i < this.vectorLodRuntime.levels.length; i += 1) {
      const level = this.vectorLodRuntime.levels[i];
      const visibleSegmentIdBuffer = this.mustCreateBuffer();
      const visibleSegmentIdsFloat = new Float32Array(0);
      if (i === 0) {
        this.vectorLodLevels.push({
          textureA: this.segmentTextureA,
          textureB: this.segmentTextureB,
          textureC: this.segmentTextureC,
          textureD: this.segmentTextureD,
          textureWidth: this.segmentTextureWidth,
          textureHeight: this.segmentTextureHeight,
          ownsTextures: false,
          visibleSegmentIdBuffer,
          visibleSegmentIdsFloat
        });
        continue;
      }

      const textureA = this.mustCreateTexture();
      const textureB = this.mustCreateTexture();
      const textureC = this.mustCreateTexture();
      const textureD = this.mustCreateTexture();
      // Scenes without draw runs upload each level separately; a stored level
      // is copied only for this upload.
      const textureStats = this.uploadStrokeTextureSet(sceneStrokeRecords(vectorStrokeLodLevelUploadScene(level)),
        { textureA, textureB, textureC, textureD });
      this.vectorLodLevels.push({
        textureA,
        textureB,
        textureC,
        textureD,
        textureWidth: textureStats.textureWidth,
        textureHeight: textureStats.textureHeight,
        ownsTextures: true,
        visibleSegmentIdBuffer,
        visibleSegmentIdsFloat
      });
    }
  }

  private destroyVectorLodResources(): void {
    for (const level of this.vectorLodLevels) {
      if (level.visibleSegmentIdBuffer !== this.orderedInstanceBuffer) this.gl.deleteBuffer(level.visibleSegmentIdBuffer);
      if (level.ownsTextures) {
        this.gl.deleteTexture(level.textureA);
        this.gl.deleteTexture(level.textureB);
        this.gl.deleteTexture(level.textureC);
        this.gl.deleteTexture(level.textureD);
      }
    }
    this.vectorLodLevels = [];
    this.vectorLodStats = null;
  }

  private uploadTextData(scene: VectorScene, textLodData: TextLodBuildData | null): {
    instanceTextureWidth: number;
    instanceTextureHeight: number;
    glyphMetaTextureWidth: number;
    glyphMetaTextureHeight: number;
    glyphSegmentTextureWidth: number;
    glyphSegmentTextureHeight: number;
  } {
    const gl = this.gl;
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

    const uploadInstanceCount = textLodData?.combinedInstanceCount ?? scene.textInstanceCount;
    const clipRectCount = Math.floor((scene.textClipRects?.length ?? 0) / 4);
    const uploadGlyphCount = scene.textGlyphCount + (textLodData ? 1 : 0) + clipRectCount;
    const uploadSegmentCount = scene.textGlyphSegmentCount +
      (textLodData ? TEXT_LOD_SOLID_GLYPH_SEGMENT_COUNT : 0);
    const instanceDims = chooseTextureDimensions(uploadInstanceCount, maxTextureSize);
    const glyphMetaDims = chooseTextureDimensions(uploadGlyphCount, maxTextureSize);
    const glyphSegmentDims = chooseTextureDimensions(uploadSegmentCount, maxTextureSize);

    this.textInstanceTextureWidth = instanceDims.width;
    this.textInstanceTextureHeight = instanceDims.height;
    this.textGlyphMetaTextureWidth = glyphMetaDims.width;
    this.textGlyphMetaTextureHeight = glyphMetaDims.height;
    this.textGlyphSegmentTextureWidth = glyphSegmentDims.width;
    this.textGlyphSegmentTextureHeight = glyphSegmentDims.height;

    const instanceTexelCount = instanceDims.width * instanceDims.height;
    const glyphMetaTexelCount = glyphMetaDims.width * glyphMetaDims.height;
    const glyphSegmentTexelCount = glyphSegmentDims.width * glyphSegmentDims.height;

    const instanceAData = new Float32Array(instanceTexelCount * 4);
    const instanceBData = new Float32Array(instanceTexelCount * 4);
    const instanceCFloatData = new Float32Array(instanceTexelCount * 4);

    const glyphMetaAData = new Float32Array(glyphMetaTexelCount * 4);
    const glyphMetaBData = new Float32Array(glyphMetaTexelCount * 4);

    const glyphRasterMetaData = new Float32Array(glyphMetaTexelCount * 4);
    const atlasStarted = performance.now();
    const textRasterAtlas = this.thumbnailMode ? null : buildTextRasterAtlas(scene, maxTextureSize);
    this.recordPerformanceTransition("pageSwap.glyphAtlas", performance.now() - atlasStarted);
    if (textRasterAtlas) {
      glyphRasterMetaData.set(textRasterAtlas.glyphUvRects);
      this.textRasterAtlasWidth = textRasterAtlas.width;
      this.textRasterAtlasHeight = textRasterAtlas.height;
    } else {
      this.textRasterAtlasWidth = 1;
      this.textRasterAtlasHeight = 1;
    }

    const glyphSegmentDataA = new Float32Array(glyphSegmentTexelCount * 4);
    const glyphSegmentDataB = new Float32Array(glyphSegmentTexelCount * 4);
    if (textLodData) {
      appendTextLodCombinedPayload(scene, textLodData, {
        textInstanceA: instanceAData,
        textInstanceB: instanceBData,
        textInstanceC: instanceCFloatData,
        textGlyphMetaA: glyphMetaAData,
        textGlyphMetaB: glyphMetaBData,
        textGlyphSegmentsA: glyphSegmentDataA,
        textGlyphSegmentsB: glyphSegmentDataB
      });
    } else {
      instanceAData.set(scene.textInstanceA);
      instanceBData.set(scene.textInstanceB);
      instanceCFloatData.set(scene.textInstanceC);
      glyphMetaAData.set(scene.textGlyphMetaA);
      glyphMetaBData.set(scene.textGlyphMetaB);
      glyphSegmentDataA.set(scene.textGlyphSegmentsA);
      glyphSegmentDataB.set(scene.textGlyphSegmentsB);
    }
    const clipMetaOffset = scene.textGlyphCount + (textLodData ? 1 : 0);
    writeTextGlyphInkDensities(clipMetaOffset, glyphMetaAData, glyphMetaBData, glyphSegmentDataA, glyphSegmentDataB);
    if (clipRectCount > 0) {
      glyphMetaAData.set(scene.textClipRects!, clipMetaOffset * 4);
      for (let instance = 0; instance < scene.textInstanceCount; instance += 1) {
        const offset = instance * 4 + 3;
        const reference = instanceBData[offset];
        if (reference > 0) instanceBData[offset] = clipMetaOffset + reference;
      }
    }
    const instanceCData = packNormalizedUint8TextureData(instanceCFloatData, instanceTexelCount);

    gl.bindTexture(gl.TEXTURE_2D, this.textInstanceTextureA);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textInstanceTextureWidth,
      this.textInstanceTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      instanceAData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textInstanceTextureB);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textInstanceTextureWidth,
      this.textInstanceTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      instanceBData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textInstanceTextureC);
    configureByteTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      this.textInstanceTextureWidth,
      this.textInstanceTextureHeight,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      instanceCData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textGlyphMetaTextureA);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textGlyphMetaTextureWidth,
      this.textGlyphMetaTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      glyphMetaAData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textGlyphMetaTextureB);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textGlyphMetaTextureWidth,
      this.textGlyphMetaTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      glyphMetaBData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textGlyphRasterMetaTexture);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textGlyphMetaTextureWidth,
      this.textGlyphMetaTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      glyphRasterMetaData
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textGlyphSegmentTextureA);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textGlyphSegmentTextureWidth,
      this.textGlyphSegmentTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      glyphSegmentDataA
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textGlyphSegmentTextureB);
    configureFloatTexture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      this.textGlyphSegmentTextureWidth,
      this.textGlyphSegmentTextureHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      glyphSegmentDataB
    );

    gl.bindTexture(gl.TEXTURE_2D, this.textRasterAtlasTexture);
    configureGlyphRasterTexture(gl);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const atlasMipChain = buildSingleChannelUint8MipChain(
      textRasterAtlas?.alpha ?? new Uint8Array([0]),
      this.textRasterAtlasWidth,
      this.textRasterAtlasHeight
    );
    for (let mipLevel = 0; mipLevel < atlasMipChain.length; mipLevel += 1) {
      const level = atlasMipChain[mipLevel];
      gl.texImage2D(
        gl.TEXTURE_2D,
        mipLevel,
        gl.R8,
        level.width,
        level.height,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        level.data
      );
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, atlasMipChain.length - 1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

    return {
      instanceTextureWidth: this.textInstanceTextureWidth,
      instanceTextureHeight: this.textInstanceTextureHeight,
      glyphMetaTextureWidth: this.textGlyphMetaTextureWidth,
      glyphMetaTextureHeight: this.textGlyphMetaTextureHeight,
      glyphSegmentTextureWidth: this.textGlyphSegmentTextureWidth,
      glyphSegmentTextureHeight: this.textGlyphSegmentTextureHeight
    };
  }

  private buildSegmentBounds(scene: VectorScene): void {
    if (scene.drawRuns) {
      // VectorDrawRunCuller and the ordered plan own this scene's visibility.
      this.segmentMinX = new Float32Array(0);
      this.segmentMinY = new Float32Array(0);
      this.segmentMaxX = new Float32Array(0);
      this.segmentMaxY = new Float32Array(0);
      return;
    }
    if (this.segmentMinX.length < this.segmentCount) {
      this.segmentMinX = new Float32Array(this.segmentCount);
      this.segmentMinY = new Float32Array(this.segmentCount);
      this.segmentMaxX = new Float32Array(this.segmentCount);
      this.segmentMaxY = new Float32Array(this.segmentCount);
    }

    for (let i = 0; i < this.segmentCount; i += 1) {
      const primitiveBoundsOffset = i * 4;
      const styleOffset = i * 4;
      const margin = scene.styles[styleOffset] + 0.35;

      this.segmentMinX[i] = scene.primitiveBounds[primitiveBoundsOffset] - margin;
      this.segmentMinY[i] = scene.primitiveBounds[primitiveBoundsOffset + 1] - margin;
      this.segmentMaxX[i] = scene.primitiveBounds[primitiveBoundsOffset + 2] + margin;
      this.segmentMaxY[i] = scene.primitiveBounds[primitiveBoundsOffset + 3] + margin;
    }
  }

  private initializeGeometry(): void {
    const gl = this.gl;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    const corners = new Float32Array([
      -1, -1,
      1, -1,
      -1, 1,
      1, 1
    ]);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);

    gl.bindVertexArray(this.segmentVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.allSegmentIdBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 4, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.bindVertexArray(this.fillVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.allFillPathIdBuffer);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 4, 0);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(this.textVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.allTextInstanceIdBuffer);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 4, 0);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(this.blitVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(0, 0);

    for (const [vao, rectBuffer] of [
      [this.pageBackgroundVao, this.pageBackgroundBuffer],
      [this.highlightOthersVao, this.highlightOthersBuffer],
      [this.highlightCurrentVao, this.highlightCurrentBuffer],
      [this.highlightSelectionVao, this.highlightSelectionBuffer]
    ] as const) {
      if (!vao) continue;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      gl.vertexAttribDivisor(0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, rectBuffer);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, vao === this.pageBackgroundVao ? 20 : 16, 0);
      gl.vertexAttribDivisor(1, 1);
    }

    gl.bindVertexArray(this.pageBackgroundVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pageBackgroundBuffer);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 20, 16);
    gl.vertexAttribDivisor(4, 1);

    gl.bindVertexArray(null);
  }

  private initializeState(): void {
    this.ensureRenderState();
  }

  private ensureRenderState(): void {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private uploadPageBackgroundTexture(): void {
    const gl = this.gl;
    const color = this.pageBackgroundColor;
    const data = new Uint8Array([
      Math.round(color[0] * 255),
      Math.round(color[1] * 255),
      Math.round(color[2] * 255),
      Math.round(color[3] * 255)
    ]);

    gl.bindTexture(gl.TEXTURE_2D, this.pageBackgroundTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  clientToScenePoint(clientX: number, clientY: number): { x: number; y: number } | null {
    if (this.isDisposed) {
      return null;
    }
    return this.clientToWorld(clientX, clientY);
  }

  sceneToClientPoint(sceneX: number, sceneY: number): { x: number; y: number } | null {
    if (this.isDisposed) {
      return null;
    }
    const rect = this.resolveInteractionViewportRect();
    const pixelScale = this.resolveClientToPixelScale(rect);
    if (pixelScale.x === 0 || pixelScale.y === 0) {
      return null;
    }

    const pixelX = (sceneX - this.cameraCenterX) * this.zoom + this.canvas.width * 0.5;
    const pixelY = (sceneY - this.cameraCenterY) * this.zoom + this.canvas.height * 0.5;

    return {
      x: rect.left + pixelX / pixelScale.x,
      y: rect.bottom - pixelY / pixelScale.y
    };
  }

  private clientToWorld(clientX: number, clientY: number): { x: number; y: number } {
    return this.clientToWorldAt(clientX, clientY, this.cameraCenterX, this.cameraCenterY, this.zoom);
  }

  private clientToWorldAt(
    clientX: number,
    clientY: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoom: number
  ): { x: number; y: number } {
    const rect = this.resolveInteractionViewportRect();
    const pixelScale = this.resolveClientToPixelScale(rect);

    const pixelX = (clientX - rect.left) * pixelScale.x;
    const pixelY = (rect.bottom - clientY) * pixelScale.y;

    return {
      x: (pixelX - this.canvas.width * 0.5) / zoom + cameraCenterX,
      y: (pixelY - this.canvas.height * 0.5) / zoom + cameraCenterY
    };
  }

  private syncCameraTargetsToCurrent(): void {
    this.targetCameraCenterX = this.cameraCenterX;
    this.targetCameraCenterY = this.cameraCenterY;
    this.targetZoom = this.zoom;
    this.lastCameraAnimationTimeMs = 0;
    this.hasZoomAnchor = false;
  }

  private updatePanReleaseVelocitySample(timestamp: number): void {
    if (!this.isPanInteracting) {
      this.lastPanFrameTimeMs = 0;
      return;
    }

    if (this.lastPanFrameTimeMs > 0) {
      const deltaMs = timestamp - this.lastPanFrameTimeMs;
      if (deltaMs > 0.1) {
        const deltaX = this.cameraCenterX - this.lastPanFrameCameraX;
        const deltaY = this.cameraCenterY - this.lastPanFrameCameraY;
        let velocityX = (deltaX * 1000) / deltaMs;
        let velocityY = (deltaY * 1000) / deltaMs;
        const speed = Math.hypot(velocityX, velocityY);
        if (Number.isFinite(speed) && speed >= PAN_INERTIA_MIN_SPEED_WORLD_PER_SEC) {
          if (speed > PAN_MAX_SPEED_WORLD_PER_SEC) {
            const scale = PAN_MAX_SPEED_WORLD_PER_SEC / speed;
            velocityX *= scale;
            velocityY *= scale;
          }
          this.panVelocityWorldX = velocityX;
          this.panVelocityWorldY = velocityY;
          this.lastPanVelocityUpdateTimeMs = timestamp;
        }
      }
    }

    this.lastPanFrameCameraX = this.cameraCenterX;
    this.lastPanFrameCameraY = this.cameraCenterY;
    this.lastPanFrameTimeMs = timestamp;
  }

  private updateCameraWithDamping(timestamp: number): boolean {
    let needsPosition =
      Math.abs(this.targetCameraCenterX - this.cameraCenterX) > CAMERA_DAMPING_POSITION_EPSILON ||
      Math.abs(this.targetCameraCenterY - this.cameraCenterY) > CAMERA_DAMPING_POSITION_EPSILON;
    let needsZoom = Math.abs(this.targetZoom - this.zoom) > CAMERA_DAMPING_ZOOM_EPSILON;
    if (!needsPosition && !needsZoom) {
      this.hasZoomAnchor = false;
      this.lastCameraAnimationTimeMs = timestamp;
      return false;
    }

    if (this.lastCameraAnimationTimeMs <= 0) {
      this.lastCameraAnimationTimeMs = timestamp - 16;
    }

    const dtMs = clamp(timestamp - this.lastCameraAnimationTimeMs, 0, CAMERA_DAMPING_MAX_DT_MS);
    this.lastCameraAnimationTimeMs = timestamp;
    const dtSeconds = dtMs / 1000;
    const positionLerp = 1 - Math.exp(-CAMERA_DAMPING_POSITION_RATE * dtSeconds);
    const zoomLerp = 1 - Math.exp(-CAMERA_DAMPING_ZOOM_RATE * dtSeconds);

    if (needsZoom) {
      this.zoom += (this.targetZoom - this.zoom) * zoomLerp;
      if (Math.abs(this.targetZoom - this.zoom) <= CAMERA_DAMPING_ZOOM_EPSILON) {
        this.zoom = this.targetZoom;
      }
    }

    if (this.hasZoomAnchor) {
      // Compute center from the post-zoom value so the world point under cursor stays fixed every frame.
      const anchoredCurrent = this.computeCameraCenterForAnchor(
        this.zoomAnchorClientX,
        this.zoomAnchorClientY,
        this.zoomAnchorWorldX,
        this.zoomAnchorWorldY,
        this.zoom
      );
      const anchoredTarget = this.computeCameraCenterForAnchor(
        this.zoomAnchorClientX,
        this.zoomAnchorClientY,
        this.zoomAnchorWorldX,
        this.zoomAnchorWorldY,
        this.targetZoom
      );
      this.cameraCenterX = anchoredCurrent.x;
      this.cameraCenterY = anchoredCurrent.y;
      this.targetCameraCenterX = anchoredTarget.x;
      this.targetCameraCenterY = anchoredTarget.y;
      if (!needsZoom) {
        this.hasZoomAnchor = false;
      }
      needsPosition = false;
    } else if (needsPosition) {
      this.cameraCenterX += (this.targetCameraCenterX - this.cameraCenterX) * positionLerp;
      this.cameraCenterY += (this.targetCameraCenterY - this.cameraCenterY) * positionLerp;
      if (Math.abs(this.targetCameraCenterX - this.cameraCenterX) <= CAMERA_DAMPING_POSITION_EPSILON) {
        this.cameraCenterX = this.targetCameraCenterX;
      }
      if (Math.abs(this.targetCameraCenterY - this.cameraCenterY) <= CAMERA_DAMPING_POSITION_EPSILON) {
        this.cameraCenterY = this.targetCameraCenterY;
      }
    }

    this.needsVisibleSetUpdate = true;

    needsPosition =
      Math.abs(this.targetCameraCenterX - this.cameraCenterX) > CAMERA_DAMPING_POSITION_EPSILON ||
      Math.abs(this.targetCameraCenterY - this.cameraCenterY) > CAMERA_DAMPING_POSITION_EPSILON;
    needsZoom = Math.abs(this.targetZoom - this.zoom) > CAMERA_DAMPING_ZOOM_EPSILON;

    return (
      needsPosition ||
      needsZoom
    );
  }

  private computeCameraCenterForAnchor(
    clientX: number,
    clientY: number,
    worldX: number,
    worldY: number,
    zoom: number
  ): { x: number; y: number } {
    const rect = this.resolveInteractionViewportRect();
    const pixelScale = this.resolveClientToPixelScale(rect);
    const pixelX = (clientX - rect.left) * pixelScale.x;
    const pixelY = (rect.bottom - clientY) * pixelScale.y;
    return {
      x: worldX - (pixelX - this.canvas.width * 0.5) / zoom,
      y: worldY - (pixelY - this.canvas.height * 0.5) / zoom
    };
  }

  private resolveInteractionViewportRect(): DOMRect | DOMRectReadOnly {
    const providerRect = this.interactionViewportProvider?.();
    if (providerRect) {
      return providerRect;
    }
    if (!("getBoundingClientRect" in this.canvas)) throw new Error("Offscreen rendering has no interaction viewport.");
    return this.canvas.getBoundingClientRect();
  }

  private resolveClientToPixelScale(rectInput?: DOMRect | DOMRectReadOnly): { x: number; y: number } {
    const rect = rectInput ?? this.resolveInteractionViewportRect();
    const defaultScale = Math.max(window.devicePixelRatio || 1, 1e-6);
    const scaleX = rect.width > 1e-6 ? this.canvas.width / rect.width : defaultScale;
    const scaleY = rect.height > 1e-6 ? this.canvas.height / rect.height : defaultScale;
    return {
      x: Math.max(1e-6, scaleX),
      y: Math.max(1e-6, scaleY)
    };
  }

  private createProgram(vertexSource: string, fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    const vertexShader = this.compileShader(gl.VERTEX_SHADER, pdfShapeCoverageGlsl(vertexSource));
    let fragmentShader: WebGLShader | null = null, program: WebGLProgram | null = null;
    try {
      fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, pdfShapeCoverageGlsl(fragmentSource));
      program = gl.createProgram();
      if (!program) throw new Error("Unable to create WebGL program.");
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(`Program link failed: ${gl.getProgramInfoLog(program) || "Unknown linker error."}`);
      }
      return program;
    } catch (error) {
      gl.deleteProgram(program);
      throw error;
    } finally {
      gl.deleteShader(vertexShader);
      if (fragmentShader) gl.deleteShader(fragmentShader);
    }
  }

  private compileShader(type: number, source: string): WebGLShader {
    const shader = this.gl.createShader(type);
    if (!shader) {
      throw new Error("Unable to create shader.");
    }

    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);

    const status = this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS);
    if (!status) {
      const error = this.gl.getShaderInfoLog(shader) || "Unknown shader compiler error.";
      this.gl.deleteShader(shader);
      throw new Error(`Shader compilation failed: ${error}`);
    }

    return shader;
  }

  private createVertexArray(): WebGLVertexArrayObject {
    const vao = this.gl.createVertexArray();
    if (!vao) {
      throw new Error("Unable to create VAO.");
    }
    return vao;
  }

  private mustCreateBuffer(): WebGLBuffer {
    const buffer = this.gl.createBuffer();
    if (!buffer) {
      throw new Error("Unable to create WebGL buffer.");
    }
    return buffer;
  }

  private mustCreateTexture(): WebGLTexture {
    const texture = this.gl.createTexture();
    if (!texture) {
      throw new Error("Unable to create WebGL texture.");
    }
    return texture;
  }

  private mustGetUniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation {
    const location = this.gl.getUniformLocation(program, name);
    if (!location) {
      throw new Error(`Missing uniform: ${name}`);
    }
    return location;
  }

  private mustGetUniformMap(
    program: WebGLProgram,
    names: readonly string[]
  ): Readonly<Record<string, WebGLUniformLocation>> {
    const uniforms: Record<string, WebGLUniformLocation> = {};
    for (const name of names) {
      uniforms[name] = this.mustGetUniformLocation(program, name);
    }
    return uniforms;
  }
}

function configureFloatTexture(gl: WebGL2RenderingContext): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function configureGradientLutTexture(gl: WebGL2RenderingContext): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function configureByteTexture(gl: WebGL2RenderingContext): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function configureColorTexture(gl: WebGL2RenderingContext): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function configureVectorMinifyTexture(gl: WebGL2RenderingContext): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}


function configureRasterTexture(gl: WebGL2RenderingContext, interpolate?: boolean): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, interpolate === false ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, interpolate === false ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function configureGlyphRasterTexture(gl: WebGL2RenderingContext): void {
  configureRasterTexture(gl);
  const anisotropy = gl.getExtension("EXT_texture_filter_anisotropic");
  if (!anisotropy) {
    return;
  }
  const supported = Number(gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
  if (Number.isFinite(supported) && supported > 1) {
    gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, supported));
  }
}

function packNormalizedUint8TextureData(source: Float32Array, texelCount: number): Uint8Array {
  const out = new Uint8Array(texelCount * 4);
  const sourceLength = Math.min(source.length, out.length);
  for (let i = 0; i < sourceLength; i += 1) {
    out[i] = Math.round(clamp(source[i], 0, 1) * 255);
  }
  return out;
}

function chooseTextureDimensions(itemCount: number, maxTextureSize: number): { width: number; height: number } {
  const safeCount = Math.max(1, itemCount);
  const preferredWidth = Math.ceil(Math.sqrt(safeCount));
  const width = clamp(preferredWidth, 1, maxTextureSize);
  const height = Math.max(1, Math.ceil(safeCount / width));

  if (height > maxTextureSize) {
    throw new Error("Data texture exceeds GPU limits for this browser/GPU.");
  }

  return { width, height };
}

function canFitTextureItems(itemCount: number, maxTextureSize: number): boolean {
  return maxTextureSize >= 1 && Math.max(1, itemCount) / maxTextureSize <= maxTextureSize;
}

function normalizePageRects(scene: VectorScene): Float32Array {
  if (scene.pageRects instanceof Float32Array && scene.pageRects.length >= 4) {
    return new Float32Array(scene.pageRects);
  }

  return new Float32Array([
    scene.pageBounds.minX,
    scene.pageBounds.minY,
    scene.pageBounds.maxX,
    scene.pageBounds.maxY
  ]);
}

function normalizePageTextRanges(
  scene: VectorScene,
  pageRects: Float32Array,
  textInstanceCount: number
): Uint32Array {
  const pageCount = Math.max(1, Math.floor(pageRects.length / 4));
  const expectedLength = pageCount * 2;
  const maxTextInstanceCount = Math.max(0, textInstanceCount | 0);

  if (scene.pageTextRanges instanceof Uint32Array && scene.pageTextRanges.length >= expectedLength) {
    const out = new Uint32Array(expectedLength);
    let previousEnd = 0;
    for (let i = 0; i < pageCount; i += 1) {
      const offset = i * 2;
      const start = clamp(Math.trunc(scene.pageTextRanges[offset]), previousEnd, maxTextInstanceCount);
      const count = clamp(Math.trunc(scene.pageTextRanges[offset + 1]), 0, maxTextInstanceCount - start);
      out[offset] = start;
      out[offset + 1] = count;
      previousEnd = start + count;
    }
    return out;
  }

  const out = new Uint32Array(expectedLength);
  out[0] = 0;
  out[1] = maxTextInstanceCount;
  for (let i = 1; i < pageCount; i += 1) {
    const offset = i * 2;
    out[offset] = maxTextInstanceCount;
    out[offset + 1] = 0;
  }
  return out;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function clampToGrid(value: number, gridSize: number): number {
  if (value < 0) {
    return 0;
  }
  if (value >= gridSize) {
    return gridSize - 1;
  }
  return value;
}
