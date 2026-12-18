import { paintScene, type PaintOrdering } from "./paintOrdering";
import { canvasMagnification } from "./readerGeometry";
import { STROKE_AREA_COVERAGE_WGSL } from "./strokeAreaCoverageShaders";
import { normalizeMinimumStrokeWidth } from "./minimumStrokeWidth";
import { buildRasterRepeatInstances, type RasterRepeat } from "./rasterRepeat";
import { buildCompactMonochromeAtlas, type CompactMonochromeAtlas } from "./compactMonochromeRaster";
import { STROKE_MINIMUM_WIDTH_WGSL, STROKE_COVERAGE_WGSL, STROKE_DENSITY_WGSL } from "./strokeCoverageShaders";
import { FILL_COVERAGE_VERTEX_WGSL, FILL_COVERAGE_WGSL } from "./fillCoverageShaders";
import { vectorFillBandLoopWgsl } from "./vectorFillBandShaders";
import { MIN_VECTOR_INDEXED_PATH_SEGMENTS, vectorFillBandIndex, buildVectorFillBandIndex } from "./vectorFillBands";
import { vectorIndexedPathStore } from "./vectorCellIndex";
import { vectorFillCoverageMetadata } from "./vectorFillCoverage";
import { getEditorSceneTranslationHint } from "./editorScenePreview";
import { prepareEditorPreviewSceneUpdate, editorPreviewFillCoverage, editorPreviewFillDrawData, editorPreviewRectangleClipTexels,
  editorPreviewSceneTexels, coalesceEditorPreviewTexels, type EditorPreviewTexture } from "./editorPreviewSceneUpdate";
import { vectorFillDrawData, fillDrawColorTexels, type VectorFillDrawData } from "./vectorFillDrawSelection";
import { VECTOR_CELL_COVERAGE_WGSL } from "./vectorCellShaders";
import { paintFoldFragmentWgsl } from "./nativePaintFold";
import { WebGpuPaintFolds } from "./webGpuPaintFold";
import { WebGpuFrameTimer } from "./webGpuFrameTimer";
import { RenderPerformanceProfiler } from "./renderPerformance";
import { validateRasterLayerUpdates, type PreparedRasterLayerUpdates } from "./rasterLayerUpdates";
import { isRasterTilePlanDownscaled, rasterTilePixels, reportRasterTileDownscale, sameRasterTilePlan, type RasterTile, type RasterTilePlan } from "./rasterTiles";
import { prepareRasterPixels, finishRasterUpdateSteps, finishRasterUpdateStepsAsync, type RasterPreparationJob, type PreparedRasterPixels } from "./rasterPreparation";
import { RasterResourceCache } from "./rasterResourceCache";
import type { SingleChannelUint8MipLevel } from "./singleChannelMipChain";
import { automaticRasterMemoryBudget, estimateRasterTilePlanBytes, estimateRasterSourcePlanBytes, estimateRasterTextureBytes, rememberMonochromePlanBytes, planSceneRasterMemory, reportRasterMemoryBudget } from "./rasterMemoryBudget";
import { RasterResolutionPlanner, type RasterResolutionView } from "./rasterResolution";
import type { RendererApi, SceneUpdateOptions } from "./rendererTypes";
import { deferRendererInitialization } from "./deferredRendererInitialization";
import { assessRasterCompression, type PreparedRasterCompression, type RasterCompressionFormat } from "./rasterCompression";
import { WebGpuRasterCompression } from "./webGpuRasterCompression";
import { buildPackedMonochromeMipAtlas, detectMonochromeRaster, monochromeRasterTile, monochromeCoverageTilePixels, type MonochromeRaster } from "./monochromeRaster";
import { buildPackedCoverageMipAtlas, type PackedMonochromeCoverageAtlas } from "./packedMonochromeCoverage";
import { MONOCHROME_RASTER_WGSL } from "./monochromeRasterWebGpuShaders";
import { PAGE_PLACEHOLDER_WGSL, pagePlaceholderTime, pagePlaceholderAnimationEnabled,
  hasVisiblePagePlaceholders } from "./pageLoadingPlaceholder";
import { buildRasterStripBatches, type RasterStripBatch } from "./rasterStripBatches";
import { RASTER_STRIP_WGSL } from "./nativeRasterStripWebGpuShader";
import {
  createRasterTextureBatchWgsl,
  RASTER_TEXTURE_BATCH_WGPU_FIRST_TEXTURE_BINDING,
  RASTER_TEXTURE_BATCH_WGPU_INSTANCE_FLOATS
} from "./nativeRasterTextureBatchWebGpuShader";
import { RASTER_BATCH_INSTANCES, RASTER_BATCH_TEXTURES } from "./rasterTextureBatchWebGlShaders";
import { WebGpuPaintCompositor, beginPdfManagedRenderPass } from "./webGpuPaintCompositor";
import { buildGradientMeshRenderData } from "./gradientMesh";
import { GRADIENT_MESH_WGSL, GRADIENT_MESH_VERTEX_LAYOUT } from "./gradientMeshShaders";
import { pdfShapeCoverageWgsl } from "./pdfShapeCoverage";
import { createDefaultOptionalContentSnapshot, type OptionalContentSnapshot } from "./optionalContent";
import { ScenePaintVisibility } from "./scenePaintVisibility";
import { scenePaintSpanSegments } from "./scenePaintGraph";
import { buildCanonicalRunLookup, submitPaintSpan, type CanonicalRunLookup } from "./scenePaintSpanDraws";
import type { PrimitiveColorUpdate, PrimitiveHighlightSet } from "./primitiveAppearance";
import { coalescePrimitiveColorTexels, NativePrimitiveColors, WebGpuPrimitiveGradientColors } from "./nativePrimitiveColors";
import { WebGpuPrimitiveHighlights } from "./nativePrimitiveHighlights";
import { multiplyBlendState, multiplyFragmentWgsl } from "./vectorMultiply";
import { VectorOrderedBatches } from "./vectorOrderedBatches";
import { MixedVectorBatches } from "./mixedVectorBatches";
import { buildNativeWebGpuMixedVectorShader, MIXED_VECTOR_WGPU_VERTEX_TEXTURES,
  MIXED_VECTOR_WGPU_FRAGMENT_TEXTURES, MIXED_VECTOR_WGPU_VARYING_VARIABLES,
  MIXED_VECTOR_WGPU_VARYING_COMPONENTS } from "./nativeWebGpuMixedVectorShaders";
import { OrderedTextLodSelection } from "./orderedTextLod";
import { VectorDrawRunCuller, vectorViewBounds } from "./vectorDrawRunCulling";
import { RASTER_CLIP_WGSL } from "./rasterClipShaders";
import { VECTOR_CLIP_WGSL } from "./vectorClipShaders";
import { MAX_VECTOR_CLIP_TEXELS, packVectorClips, UNBOUNDED_VECTOR_CLIP_BOUNDS, vectorClipChainBounds } from "./vectorClips";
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
import { GRADIENT_FILL_WGSL, GRADIENT_STROKE_WGSL } from "./nativeGradientWebGpuShaders";
import {
  isNativeTextHeavyStrokeFreeScene,
  NATIVE_VECTOR_MINIFY_ENABLED
} from "./nativeRenderPolicy";
import { prepareSearchHighlights, type SearchHighlightSet } from "./searchHighlights";
import type {
  DrawStats,
  SceneStats,
  ViewState,
  ViewStateUpdateOptions
} from "./webGlPdfRenderer";
import {
  CORE_WGSL_DISTANCE_TO_LINE_SEGMENT_SOURCE,
  CORE_WGSL_DISTANCE_TO_QUADRATIC_BEZIER_SOURCE,
  CORE_WGSL_STROKE_QUAD_WORLD_POSITION_SOURCE
} from "./coreWgslShaders";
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
import { buildTextRasterAtlas } from "./textRasterAtlas";
import { TEXT_RASTER_ATLAS_PADDING_PX } from "./textRasterAtlasConstants";
import {
  shouldUseVectorStrokeLod,
  takePrebuiltVectorStrokeLodRuntime,
  VectorStrokeLodRuntime,
  type VectorLodMode,
  type VectorStrokeLodStats
} from "./vectorStrokeLodCore";
import { vectorStrokeLodLevelUploadScene } from "./vectorStrokeLodStorage";
import { sceneStrokeRecords, strokeTextureRows, type StrokeRecordField, type StrokeRecords } from "./strokeRecords";

type FrameListener = (stats: DrawStats) => void;

interface WebGpuRasterTileResource {
  repeatBuffer?: any;
  repeatCount?: number;
  extraRepeatBuffers?: { buffer: any; count: number }[];
  texture: any;
  coverageTexture?: any;
  uniformBuffer: any;
  bindGroup: any;
  /** The uniform buffer's contents, which texture batches copy per instance. */
  uniforms?: Float32Array;
  nearest?: boolean;
}

/** One texture batch of a frame; kept across frames, so unchanged batches reuse their bindings. */
interface WebGpuRasterTextureBatchSlot {
  buffer: any;
  bindGroup: any;
  camera: any;
  textures: any[];
  data: Float32Array;
  count: number;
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

interface WebGpuRasterLayerResource extends WebGpuRasterTileResource {
  rasterPlan: RasterTilePlan;
  /** Further tiles of an image larger than one texture; the layer's own fields draw the first. */
  extraTiles?: WebGpuRasterTileResource[];
  estimatedBytes: number;
  compressionFormat?: RasterCompressionFormat;
  paintOrder: number;
  pageIndex: number;
}

interface WebGpuPageBackgroundResource {
  count: number;
  instanceBuffer: any;
  bindGroup: any;
}

interface WebGpuRasterStripResource {
  first: number;
  count: number;
  texture: any;
  instanceBuffer: any;
  bindGroup: any;
}

interface WebGpuVectorLodLevelResource {
  textureA: any;
  textureB: any;
  textureC: any;
  textureD: any;
  textureWidth: number;
  textureHeight: number;
  visibleSegmentIdBuffer: any;
  bindGroup: any;
  ownsTextures: boolean;
}

interface TextureDimensions {
  width: number;
  height: number;
}

interface NativeTextUploadArrays {
  textInstanceA: Float32Array;
  textInstanceB: Float32Array;
  textInstanceC: Float32Array;
  textGlyphMetaA: Float32Array;
  textGlyphMetaB: Float32Array;
  textGlyphSegmentsA: Float32Array;
  textGlyphSegmentsB: Float32Array;
}

const INTERACTION_DECAY_MS = 140;
const FULL_VIEW_FALLBACK_THRESHOLD = 0.92;
const VECTOR_MINIFY_SUPERSAMPLE = 2;
const VECTOR_MINIFY_MAX_ZOOM = 2.25;
const CAMERA_DAMPING_POSITION_RATE = 24;
const CAMERA_DAMPING_ZOOM_RATE = 24;
const CAMERA_DAMPING_POSITION_EPSILON = 1e-4;
const CAMERA_DAMPING_ZOOM_EPSILON = 1e-5;
const CAMERA_DAMPING_MAX_DT_MS = 64;
/**
 * Frames with unfinished GPU work, counting the one rendering now: a frame may
 * encode while the previous one is still on the GPU, never while two are.
 * See `requestFrame`.
 */
const MAX_GPU_FRAMES_IN_FLIGHT = 2;
const PAN_INERTIA_MIN_SPEED_WORLD_PER_SEC = 5;
const PAN_MAX_SPEED_WORLD_PER_SEC = 20_000;
const PAN_INERTIA_VELOCITY_STALE_MS = 120;
const CLEAR_COLOR = {
  r: 160 / 255,
  g: 169 / 255,
  b: 175 / 255,
  a: 1
};

const CAMERA_UNIFORM_FLOATS = 28;
const CAMERA_UNIFORM_BUFFER_BYTES = 112;


const VECTOR_COMPOSITE_UNIFORM_FLOATS = 4;
const VECTOR_COMPOSITE_UNIFORM_BUFFER_BYTES = 16;

const RASTER_UNIFORM_FLOATS = 24;
const RASTER_UNIFORM_BUFFER_BYTES = 96;

const WGSL_OUTPUT_COLOR_HELPERS = /* wgsl */ `
fn heprEncodeOutputColor(color : vec4f) -> vec4f {
  // Extracted PDF colors are display/sRGB values and the presentation target is
  // unorm. Preserve those values instead of applying the transfer curve twice.
  return color;
}

fn heprLinearCoverageToOutputAlpha(coverage : f32) -> f32 {
  return clamp(coverage, 0.0, 1.0);
}
`;

const STROKE_SHADER_SOURCE = /* wgsl */ `
${STROKE_MINIMUM_WIDTH_WGSL}
${STROKE_COVERAGE_WGSL}
${STROKE_AREA_COVERAGE_WGSL}
${STROKE_DENSITY_WGSL}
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
  fillBands : vec4f,
  fillCells : vec4f,
  minimumStroke : vec4f,
};

struct SegmentIdBuffer {
  values : array<u32>,
};

@group(0) @binding(0) var<uniform> uCamera : CameraUniforms;
@group(0) @binding(1) var uSegmentTexA : texture_2d<f32>;
@group(0) @binding(2) var uSegmentTexB : texture_2d<f32>;
@group(0) @binding(3) var uSegmentStyleTex : texture_2d<f32>;
@group(0) @binding(4) var uSegmentBoundsTex : texture_2d<f32>;
@group(0) @binding(5) var<storage, read> uSegmentIds : SegmentIdBuffer;

struct VsOut {
  @location(11) @interpolate(flat) vectorClipIndex: f32,
  @builtin(position) position : vec4f,
  @location(0) local : vec2f,
  @location(1) @interpolate(flat) p0 : vec2f,
  @location(2) @interpolate(flat) p1 : vec2f,
  @location(3) @interpolate(flat) p2 : vec2f,
  @location(4) @interpolate(flat) primitiveType : f32,
  @location(5) @interpolate(flat) halfWidth : f32,
  @location(6) @interpolate(flat) aaWorld : f32,
  @location(7) @interpolate(flat) color : vec3f,
  @location(8) @interpolate(flat) alpha : f32,
  @location(9) @interpolate(flat) clipBounds : vec4f,
  @location(10) @interpolate(flat) hasClipBounds : f32,
};

${WGSL_OUTPUT_COLOR_HELPERS}

fn cornerFromVertexIndex(vertexIndex : u32) -> vec2f {
  switch (vertexIndex) {
    case 0u: {
      return vec2f(-1.0, -1.0);
    }
    case 1u: {
      return vec2f(1.0, -1.0);
    }
    case 2u: {
      return vec2f(-1.0, 1.0);
    }
    default: {
      return vec2f(1.0, 1.0);
    }
  }
}

fn coordFromIndex(index : u32, width : u32) -> vec2<i32> {
  return vec2<i32>(i32(index % width), i32(index / width));
}

${CORE_WGSL_DISTANCE_TO_LINE_SEGMENT_SOURCE}
${CORE_WGSL_DISTANCE_TO_QUADRATIC_BEZIER_SOURCE}
${CORE_WGSL_STROKE_QUAD_WORLD_POSITION_SOURCE}
@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32, @builtin(instance_index) instanceIndex : u32) -> VsOut {
  var segmentIndex: u32;
  if (uVectorClip.x < -1.5) { segmentIndex = uOrderedInstances[instanceIndex].x; }
  else { segmentIndex = uSegmentIds.values[instanceIndex]; }
  let dims = textureDimensions(uSegmentTexA);
  let coord = coordFromIndex(segmentIndex, dims.x);

  let primitiveA = textureLoad(uSegmentTexA, coord, 0);
  let primitiveB = textureLoad(uSegmentTexB, coord, 0);
  let style = textureLoad(uSegmentStyleTex, coord, 0);
  let primitiveBounds = textureLoad(uSegmentBoundsTex, coord, 0);

  let p0 = primitiveA.xy;
  let p1 = primitiveA.zw;
  let p2 = primitiveB.xy;
  let primitiveType = primitiveB.z;
  let isQuadratic = primitiveType >= 0.5;

  var halfWidth = style.x;
  let color = style.yzw;
  let packedStyle = primitiveB.w;
  let styleFlags = i32(floor(packedStyle / 2.0 + 1e-6));
  let alpha = clamp(packedStyle - f32(styleFlags) * 2.0, 0.0, 1.0);
  let isHairline = (styleFlags & 1) != 0;
  let isRoundCap = (styleFlags & 2) != 0;
  let isClipped = (styleFlags & 4) != 0;

  let geometryLength = select(length(p2 - p0), length(p1 - p0) + length(p2 - p1), isQuadratic);

  var out : VsOut;
  out.vectorClipIndex = uVectorClip.x;
  if (uVectorClip.x < -1.5) { out.vectorClipIndex = f32(uOrderedInstances[instanceIndex].y) - 1.0; }
  if ((geometryLength == 0.0 && !isRoundCap) || alpha <= 0.001) {
    out.position = vec4f(-2.0, -2.0, 0.0, 1.0);
    out.local = vec2f(0.0, 0.0);
    out.p0 = vec2f(0.0, 0.0);
    out.p1 = vec2f(0.0, 0.0);
    out.p2 = vec2f(0.0, 0.0);
    out.primitiveType = 0.0;
    out.halfWidth = 0.0;
    out.aaWorld = 1.0;
    out.color = color;
    out.alpha = 0.0;
    out.clipBounds = vec4f(0.0, 0.0, 0.0, 0.0);
    out.hasClipBounds = 0.0;
    return out;
  }

  if (isHairline) {
    halfWidth = max(0.5 / max(uCamera.zoom, 1e-4), 1e-5);
  }

  halfWidth = heprMinimumStrokeHalfWidth(halfWidth, 1.0 / max(uCamera.zoom, 1e-12), uCamera.minimumStroke.x);

  var aaWorld = max(1.0 / max(uCamera.zoom, 1e-4), 0.0001) * uCamera.strokeAAScreenPx;
  if (isHairline) {
    aaWorld = max(0.35 / max(uCamera.zoom, 1e-4), 5e-5);
  }

  let pixelPadding = 0.7071068 / max(uCamera.zoom, 1e-4);
  var extent = halfWidth + pixelPadding;
  if (isQuadratic) { extent = halfWidth + max(aaWorld, pixelPadding); }
  let corner01 = cornerFromVertexIndex(vertexIndex) * 0.5 + 0.5;
  let worldPosition = heprStrokeQuadWorldPosition(corner01, p0, p1, p2, primitiveBounds, extent);

  let screen = (worldPosition - uCamera.cameraCenter) * uCamera.zoom + 0.5 * uCamera.viewport;
  let clip = (screen / (0.5 * uCamera.viewport)) - 1.0;

  out.position = vec4f(clip, 0.0, 1.0);
  out.local = worldPosition;
  out.p0 = p0;
  out.p1 = p1;
  out.p2 = p2;
  out.primitiveType = primitiveType;
  out.halfWidth = halfWidth;
  out.aaWorld = aaWorld;
  out.color = color;
  out.alpha = alpha;
  out.clipBounds = primitiveBounds;
  out.hasClipBounds = select(0.0, 1.0, isClipped);
  return out;
}

@group(1) @binding(0) var uVectorClipTex: texture_2d<f32>;
@group(1) @binding(1) var<uniform> uVectorClip: vec4f;
@group(1) @binding(2) var<storage, read> uOrderedInstances: array<vec2u>;
${VECTOR_CLIP_WGSL}

@fragment
fn fsMain(inData : VsOut) -> @location(0) vec4f {
  let pixelDx = dpdx(inData.local);
  let pixelDy = dpdy(inData.local);
  if (inData.alpha <= 0.001) {
    discard;
  }

  if (
    inData.hasClipBounds >= 0.5 &&
    (inData.local.x < inData.clipBounds.x || inData.local.y < inData.clipBounds.y ||
      inData.local.x > inData.clipBounds.z || inData.local.y > inData.clipBounds.w)
  ) {
    discard;
  }

  let useCurve = uCamera.strokeCurveEnabled >= 0.5 && inData.primitiveType >= 0.5;
  var coverage: f32;
  if (useCurve) {
    coverage = heprStrokeCoverage(heprDistanceToQuadraticBezier(inData.local, inData.p0, inData.p1, inData.p2), inData.halfWidth, inData.aaWorld);
  } else {
    coverage = heprLinearStrokeCoverage(inData.local, inData.p0, inData.p2, inData.halfWidth, pixelDx, pixelDy, 1.0);
  }
  var alpha = heprLinearCoverageToOutputAlpha(coverage) * inData.alpha;
  alpha = heprStrokeLodAlpha(alpha, inData.primitiveType);

  if (alpha <= 0.0) {
    discard;
  }

  let color = mix(inData.color, uCamera.vectorOverride.xyz, clamp(uCamera.vectorOverride.w, 0.0, 1.0));
  return heprEncodeOutputColor(vec4f(color, alpha)) * heprVectorClip(inData.local, inData.vectorClipIndex, uVectorClipTex);
}
`;

const FILL_SHADER_SOURCE = /* wgsl */ `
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
  fillBands : vec4f,
  fillCells : vec4f,
  minimumStroke : vec4f,
};

@group(0) @binding(0) var<uniform> uCamera : CameraUniforms;
@group(0) @binding(1) var uFillPathMetaTexA : texture_2d<f32>;
@group(0) @binding(2) var uFillPathMetaTexB : texture_2d<f32>;
@group(0) @binding(3) var uFillPathMetaTexC : texture_2d<f32>;
@group(0) @binding(4) var uFillSegmentTexA : texture_2d<f32>;
@group(0) @binding(5) var uFillSegmentTexB : texture_2d<f32>;

struct VsOut {
  @location(11) @interpolate(flat) vectorClipIndex: f32,
  @builtin(position) position : vec4f,
  @location(0) local : vec2f,
  @location(1) @interpolate(flat) segmentStart : i32,
  @location(2) @interpolate(flat) segmentCount : i32,
  @location(3) @interpolate(flat) color : vec3f,
  @location(4) @interpolate(flat) alpha : f32,
  @location(5) @interpolate(flat) fillRule : f32,
  @location(6) @interpolate(flat) signedArea : f32,
  @location(7) @interpolate(flat) pathIndex : i32,
  @location(9) @interpolate(flat) origin : vec2f,
  @location(10) @interpolate(flat) boundsMax : vec2f,
};

${WGSL_OUTPUT_COLOR_HELPERS}

const FILL_PRIMITIVE_QUADRATIC : f32 = 1.0;
fn cornerFromVertexIndex(vertexIndex : u32) -> vec2f {
  switch (vertexIndex) {
    case 0u: {
      return vec2f(-1.0, -1.0);
    }
    case 1u: {
      return vec2f(1.0, -1.0);
    }
    case 2u: {
      return vec2f(-1.0, 1.0);
    }
    default: {
      return vec2f(1.0, 1.0);
    }
  }
}

fn coordFromIndex(index : i32, width : i32) -> vec2<i32> {
  return vec2<i32>(index % width, index / width);
}

${FILL_COVERAGE_WGSL}
${FILL_COVERAGE_VERTEX_WGSL}
${VECTOR_CELL_COVERAGE_WGSL}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32, @builtin(instance_index) instanceIndex : u32) -> VsOut {
  let metaDims = textureDimensions(uFillPathMetaTexA);
  var pathIndex = i32(instanceIndex);
  if (uVectorClip.x < -1.5) { pathIndex = i32(uOrderedInstances[instanceIndex].x); }
  let coord = coordFromIndex(pathIndex, i32(metaDims.x));

  let metaA = textureLoad(uFillPathMetaTexA, coord, 0);
  let metaB = textureLoad(uFillPathMetaTexB, coord, 0);
  let metaC = textureLoad(uFillPathMetaTexC, coord, 0);

  let segmentCount = i32(metaA.y);
  let alpha = metaC.w;

  var out : VsOut;
  out.pathIndex = pathIndex;
  out.origin = metaA.zw;
  out.boundsMax = metaB.xy;
  out.vectorClipIndex = uVectorClip.x;
  if (uVectorClip.x < -1.5) { out.vectorClipIndex = f32(uOrderedInstances[instanceIndex].y) - 1.0; }
  if (segmentCount <= 0 || alpha <= 0.001) {
    out.position = vec4f(-2.0, -2.0, 0.0, 1.0);
    out.local = vec2f(0.0, 0.0);
    out.segmentStart = 0;
    out.segmentCount = 0;
    out.color = vec3f(0.0, 0.0, 0.0);
    out.alpha = 0.0;
    out.fillRule = 0.0;
    out.signedArea = 0.0;
    return out;
  }

  let minBounds = metaA.zw;
  let maxBounds = metaB.xy;
  let corner01 = cornerFromVertexIndex(vertexIndex) * 0.5 + 0.5;
  // Pixels whose footprint reaches the path need fragments even when the path
  // is thinner than a pixel and falls between pixel centres.
  var margin = heprCoverageMargin(mat2x2f(uCamera.zoom, 0.0, 0.0, uCamera.zoom));
  if (metaC.x >= 0.0) {
    margin = max(margin * (0.5 * uCamera.fillAAScreenPx), vec2f(5e-5)) +
      vec2f(1e-5 / max(uCamera.zoom, 1e-4));
  }
  let world = mix(minBounds - margin, maxBounds + margin, corner01);

  let screen = (world - uCamera.cameraCenter) * uCamera.zoom + 0.5 * uCamera.viewport;
  let clip = (screen / (0.5 * uCamera.viewport)) - 1.0;

  out.position = vec4f(clip, 0.0, 1.0);
  out.local = world;
  out.segmentStart = i32(metaA.x);
  out.segmentCount = segmentCount;
  out.color = vec3f(metaB.z, metaB.w, metaC.z);
  out.alpha = alpha;
  out.fillRule = metaC.x;
  out.signedArea = metaC.y;
  return out;
}

@group(1) @binding(0) var uVectorClipTex: texture_2d<f32>;
@group(1) @binding(1) var<uniform> uVectorClip: vec4f;
@group(1) @binding(2) var<storage, read> uOrderedInstances: array<vec2u>;
${VECTOR_CLIP_WGSL}

// Whole-path area pixels and small paths need no index headers. Other partial
// pixels prefer cells, then fetch bands only when the path has no cell index.
fn heprFillIndexedWinding(pathIndex: i32, segmentStart: i32, segmentCount: i32,
    origin: vec2f, box: vec4f, footprint: vec2f, localY: f32) -> f32 {
  let fillSegDims = textureDimensions(uFillSegmentTexA);
  var cells = vec4f(0.0);
  var bands = vec4f(0.0);
  if (segmentCount >= ${MIN_VECTOR_INDEXED_PATH_SEGMENTS}) {
    if (uCamera.fillCells.x > 0.0) {
      let header = i32(uCamera.fillCells.x) - 1 + pathIndex;
      cells = textureLoad(uFillSegmentTexA, coordFromIndex(header, i32(fillSegDims.x)), 0);
    }
    if (cells.y > 0.0) {
      return heprCellWinding(cells, origin, box, footprint, uFillSegmentTexA, uFillSegmentTexB);
    }
    if (uCamera.fillBands.x >= 0.0) {
      let header = i32(uCamera.fillBands.x) + pathIndex;
      bands = textureLoad(uFillSegmentTexA, coordFromIndex(header, i32(fillSegDims.x)), 0);
    }
  }
  var winding = 0.0;
${vectorFillBandLoopWgsl({
    bands: "bands",
    y: "localY",
    radius: "0.5 * footprint.y",
    count: "segmentCount",
    start: "segmentStart",
    texture: "uFillSegmentTexA",
    entries: "uCamera.fillBands.y",
    setup: "let rows = heprBandRows(bandInfo, band, bandCount, box);",
    edge: `
    let coord = coordFromIndex(segmentIndex, i32(fillSegDims.x));
    let primitiveA = textureLoad(uFillSegmentTexA, coord, 0);
    let primitiveB = textureLoad(uFillSegmentTexB, coord, 0);
    winding = winding + heprSegmentCoverage(primitiveA.xy, primitiveA.zw, primitiveB.xy,
      primitiveB.z >= FILL_PRIMITIVE_QUADRATIC, box, rows.x, rows.y);
`
  })}
  return winding;
}

@fragment
fn fsMain(inData : VsOut) -> @location(0) vec4f {
  // The path-space footprint of this pixel, taken before any discard.
  let footprint = max(vec2f(
    length(vec2f(dpdx(inData.local.x), dpdy(inData.local.x))),
    length(vec2f(dpdx(inData.local.y), dpdy(inData.local.y)))
  ) * uCamera.fillAAScreenPx, vec2f(1e-4));

  if (inData.segmentCount <= 0 || inData.alpha <= 0.001) {
    discard;
  }

  // Average the winding number over the footprint box. A path with a cell
  // index reads only the cells under the box; otherwise the bands spanning
  // its rows hold every segment that can contribute, each integrating its own.
  let box = vec4f(inData.local - 0.5 * footprint, 1.0 / footprint);
  var winding = 0.0;
  // A control hull no larger than the box integrates its signed area alone.
  if (inData.fillRule >= 0.0 && all(inData.boundsMax - inData.origin <= footprint)) {
    winding = heprHullAreaWinding(inData.signedArea, inData.origin, inData.boundsMax, box, footprint);
  } else {
    winding = heprFillIndexedWinding(inData.pathIndex, inData.segmentStart, inData.segmentCount,
      inData.origin, box, footprint, inData.local.y);
  }

  let color = mix(inData.color, uCamera.vectorOverride.xyz, clamp(uCamera.vectorOverride.w, 0.0, 1.0));
  // A companion stroke no longer hides a hard fill edge: thin filled shapes
  // need their own coverage, and wide strokes still cover the edge.
  let fillRule = select(inData.fillRule, -inData.fillRule - 1.0, inData.fillRule < 0.0);
  let coverage = heprFillCoverage(winding, fillRule >= 0.5);
  let alpha = heprLinearCoverageToOutputAlpha(coverage) * inData.alpha;
  if (alpha <= 0.001) {
    discard;
  }

  return heprEncodeOutputColor(vec4f(color, alpha)) * heprVectorClip(inData.local, inData.vectorClipIndex, uVectorClipTex);
}
`;

const TEXT_SHADER_SOURCE = /* wgsl */ `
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
  fillBands : vec4f,
  fillCells : vec4f,
  minimumStroke : vec4f,
};

@group(0) @binding(0) var<uniform> uCamera : CameraUniforms;
@group(0) @binding(1) var uTextInstanceTexA : texture_2d<f32>;
@group(0) @binding(2) var uTextInstanceTexB : texture_2d<f32>;
@group(0) @binding(3) var uTextInstanceTexC : texture_2d<f32>;
@group(0) @binding(4) var uTextGlyphMetaTexA : texture_2d<f32>;
@group(0) @binding(5) var uTextGlyphMetaTexB : texture_2d<f32>;
@group(0) @binding(6) var uTextGlyphSegmentTexA : texture_2d<f32>;
@group(0) @binding(7) var uTextGlyphSegmentTexB : texture_2d<f32>;
@group(0) @binding(8) var uTextGlyphRasterMetaTex : texture_2d<f32>;
@group(0) @binding(9) var uTextRasterSampler : sampler;
@group(0) @binding(10) var uTextRasterAtlasTex : texture_2d<f32>;

struct TextInstanceIdBuffer {
  values : array<u32>,
};

@group(0) @binding(11) var<storage, read> uTextInstanceIds : TextInstanceIdBuffer;

struct VsOut {
  @location(11) @interpolate(flat) vectorClipIndex: f32,
  @builtin(position) position : vec4f,
  @location(0) local : vec2f,
  @location(1) @interpolate(flat) segmentStart : i32,
  @location(2) @interpolate(flat) segmentCount : i32,
  @location(3) @interpolate(flat) color : vec3f,
  @location(4) @interpolate(flat) colorAlpha : f32,
  @location(5) @interpolate(flat) rasterRect : vec4f,
  @location(6) normCoord : vec2f,
  @location(7) world : vec2f,
  @location(8) @interpolate(flat) clipRect : vec4f,
  @location(9) @interpolate(flat) inkDensity : f32,
};

${WGSL_OUTPUT_COLOR_HELPERS}

const TEXT_PRIMITIVE_QUADRATIC : f32 = 1.0;

fn cornerFromVertexIndex(vertexIndex : u32) -> vec2f {
  switch (vertexIndex) {
    case 0u: {
      return vec2f(-1.0, -1.0);
    }
    case 1u: {
      return vec2f(1.0, -1.0);
    }
    case 2u: {
      return vec2f(-1.0, 1.0);
    }
    default: {
      return vec2f(1.0, 1.0);
    }
  }
}

fn coordFromIndex(index : i32, width : i32) -> vec2<i32> {
  return vec2<i32>(index % width, index / width);
}

${FILL_COVERAGE_WGSL}
${FILL_COVERAGE_VERTEX_WGSL}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32, @builtin(instance_index) instanceIndex : u32) -> VsOut {
  let instanceDims = textureDimensions(uTextInstanceTexA);
  let glyphMetaDims = textureDimensions(uTextGlyphMetaTexA);

  // pad0 is an indirection flag for the LOD pipeline. Ordinary scenes retain
  // the original direct instance-index path and do not read the ID buffer.
  var selectedInstanceIndex = instanceIndex;
  if (uVectorClip.x < -1.5) {
    selectedInstanceIndex = uOrderedInstances[instanceIndex].x;
  } else if (uCamera.pad0 >= 0.5) {
    selectedInstanceIndex = uTextInstanceIds.values[instanceIndex];
  }
  let instanceIndexI = i32(selectedInstanceIndex);
  let instanceCoord = coordFromIndex(instanceIndexI, i32(instanceDims.x));

  let instanceA = textureLoad(uTextInstanceTexA, instanceCoord, 0);
  let instanceB = textureLoad(uTextInstanceTexB, instanceCoord, 0);
  let instanceC = textureLoad(uTextInstanceTexC, instanceCoord, 0);

  let glyphIndex = i32(instanceB.z);
  let glyphCoord = coordFromIndex(glyphIndex, i32(glyphMetaDims.x));
  let glyphMetaA = textureLoad(uTextGlyphMetaTexA, glyphCoord, 0);
  let glyphMetaB = textureLoad(uTextGlyphMetaTexB, glyphCoord, 0);
  let glyphRasterMeta = textureLoad(uTextGlyphRasterMetaTex, glyphCoord, 0);

  let segmentCount = i32(glyphMetaA.y);

  var out : VsOut;
  out.vectorClipIndex = uVectorClip.x;
  if (uVectorClip.x < -1.5) { out.vectorClipIndex = f32(uOrderedInstances[instanceIndex].y) - 1.0; }
  if (segmentCount <= 0) {
    out.position = vec4f(-2.0, -2.0, 0.0, 1.0);
    out.local = vec2f(0.0, 0.0);
    out.segmentStart = 0;
    out.segmentCount = 0;
    out.color = vec3f(0.0, 0.0, 0.0);
    out.colorAlpha = 0.0;
    out.rasterRect = vec4f(0.0, 0.0, 0.0, 0.0);
    out.normCoord = vec2f(0.0, 0.0);
    out.world = vec2f(0.0, 0.0);
    out.clipRect = vec4f(0.0, 0.0, 0.0, 0.0);
    out.inkDensity = 0.0;
    return out;
  }

  let minBounds = glyphMetaA.zw;
  let maxBounds = glyphMetaB.xy;
  let corner01 = cornerFromVertexIndex(vertexIndex) * 0.5 + 0.5;
  // Widen the glyph quad by a pixel in glyph space, so stems and dots thinner
  // than a pixel reach every pixel their footprint touches.
  let margin = heprCoverageMargin(uCamera.zoom * mat2x2f(instanceA.x, instanceA.y, instanceA.z, instanceA.w));
  let local = mix(minBounds - margin, maxBounds + margin, corner01);

  let world = vec2f(
    instanceA.x * local.x + instanceA.z * local.y + instanceB.x,
    instanceA.y * local.x + instanceA.w * local.y + instanceB.y
  );
  let clipRef = i32(instanceB.w);
  out.clipRect = vec4f(0.0, 0.0, 0.0, 0.0);
  if (clipRef > 0) {
    out.clipRect = textureLoad(
      uTextGlyphMetaTexA,
      coordFromIndex(clipRef - 1, i32(glyphMetaDims.x)),
      0
    );
  }

  let screen = (world - uCamera.cameraCenter) * uCamera.zoom + 0.5 * uCamera.viewport;
  let clip = (screen / (0.5 * uCamera.viewport)) - 1.0;

  out.position = vec4f(clip, 0.0, 1.0);
  out.local = local;
  out.segmentStart = i32(glyphMetaA.x);
  out.segmentCount = segmentCount;
  out.color = instanceC.xyz;
  out.colorAlpha = instanceC.w;
  out.rasterRect = glyphRasterMeta;
  out.inkDensity = glyphMetaB.z;
  // Unclamped, so the margin samples the atlas tile's transparent padding.
  out.normCoord = (local - minBounds) / max(maxBounds - minBounds, vec2f(1e-6, 1e-6));
  out.world = world;
  return out;
}

@group(1) @binding(0) var uVectorClipTex: texture_2d<f32>;
@group(1) @binding(1) var<uniform> uVectorClip: vec4f;
@group(1) @binding(2) var<storage, read> uOrderedInstances: array<vec2u>;
${VECTOR_CLIP_WGSL}

@fragment
fn fsMain(inData : VsOut) -> @location(0) vec4f {
  if (inData.clipRect.z > inData.clipRect.x && inData.clipRect.w > inData.clipRect.y &&
      (inData.world.x < inData.clipRect.x || inData.world.y < inData.clipRect.y ||
       inData.world.x > inData.clipRect.z || inData.world.y > inData.clipRect.w)) {
    discard;
  }
  let localDx = dpdx(inData.local);
  let localDy = dpdy(inData.local);
  let pixelToLocalX = length(vec2f(localDx.x, localDy.x));
  let pixelToLocalY = length(vec2f(localDx.y, localDy.y));
  let glyphPixel = vec2f(
    length(vec2f(dpdx(inData.normCoord.x), dpdy(inData.normCoord.x))),
    length(vec2f(dpdx(inData.normCoord.y), dpdy(inData.normCoord.y)))
  );
  let atlasDims = vec2f(textureDimensions(uTextRasterAtlasTex));
  let nc = vec2f(inData.normCoord.x, 1.0 - inData.normCoord.y) * (inData.rasterRect.zw * atlasDims);
  let dncDx = dpdx(nc);
  let dncDy = dpdy(nc);
  let ncFwidthX = abs(dncDx.x) + abs(dncDy.x);
  let ncFwidthY = abs(dncDx.y) + abs(dncDy.y);

  if (inData.segmentCount <= 0) {
    discard;
  }

  // A glyph a few pixels across is its box at mean ink density, as coarse
  // text LOD runs are, so switching between them changes nothing. Its shape
  // fades in as it grows from 2.5 to 5 pixels.
  let glyphPixels = 1.0 / max(min(glyphPixel.x, glyphPixel.y), 1e-6);
  let detail = clamp((glyphPixels - 2.5) / 2.5, 0.0, 1.0);
  let halfBox = max(0.5 * uCamera.textAAScreenPx * glyphPixel, vec2f(1e-6));
  let boxOverlap = max(min(inData.normCoord + halfBox, vec2f(1.0)) - max(inData.normCoord - halfBox, vec2f(0.0)), vec2f(0.0)) /
    (2.0 * halfBox);
  var coverage = clamp(inData.inkDensity, 0.0, 1.0) * boxOverlap.x * boxOverlap.y;

  if (detail > 0.0) {
    var detailCoverage = 0.0;
    if (
      uCamera.textVectorOnly < 0.5 &&
      inData.rasterRect.z > 0.0 &&
      inData.rasterRect.w > 0.0 &&
      min(ncFwidthX, ncFwidthY) > 2.0
    ) {
      let uvCenter = vec2f(
        inData.rasterRect.x + inData.normCoord.x * inData.rasterRect.z,
        inData.rasterRect.y + (1.0 - inData.normCoord.y) * inData.rasterRect.w
      );
      let texel = 1.0 / max(atlasDims, vec2f(1.0, 1.0));
      // The widened quad reaches past the glyph box into its tile's transparent
      // padding, which must read as empty rather than repeat the edge texels.
      let padding = texel * ${TEXT_RASTER_ATLAS_PADDING_PX - 0.5};
      let uvMin = inData.rasterRect.xy - padding;
      let uvMax = inData.rasterRect.xy + inData.rasterRect.zw + padding;
      let tapDx = dncDx * 0.33 * texel;
      let tapDy = dncDy * 0.33 * texel;
      // Coarser mips than the padding blend neighbouring glyphs' ink in.
      let mipCap = min(1.0, ${TEXT_RASTER_ATLAS_PADDING_PX}.0 /
        max(max(length(dncDx), length(dncDy)) * 0.42044820762685725, 1e-6));
      // textureSampleGrad is valid in non-uniform control flow. The gradients
      // were evaluated above the branch for derivative-uniformity and retain the
      // anisotropic footprint. Scaling by exp2(-1.25) preserves the old mip bias.
      let mipBiasedUvDx = dncDx * texel * 0.42044820762685725 * mipCap;
      let mipBiasedUvDy = dncDy * texel * 0.42044820762685725 * mipCap;
      detailCoverage = (1.0 / 3.0) * textureSampleGrad(
        uTextRasterAtlasTex,
        uTextRasterSampler,
        clamp(uvCenter, uvMin, uvMax),
        mipBiasedUvDx,
        mipBiasedUvDy
      ).r + (1.0 / 6.0) * (
        textureSampleGrad(
          uTextRasterAtlasTex,
          uTextRasterSampler,
          clamp(uvCenter - tapDx - tapDy, uvMin, uvMax),
          mipBiasedUvDx,
          mipBiasedUvDy
        ).r +
        textureSampleGrad(
          uTextRasterAtlasTex,
          uTextRasterSampler,
          clamp(uvCenter - tapDx + tapDy, uvMin, uvMax),
          mipBiasedUvDx,
          mipBiasedUvDy
        ).r +
        textureSampleGrad(
          uTextRasterAtlasTex,
          uTextRasterSampler,
          clamp(uvCenter + tapDx - tapDy, uvMin, uvMax),
          mipBiasedUvDx,
          mipBiasedUvDy
        ).r +
        textureSampleGrad(
          uTextRasterAtlasTex,
          uTextRasterSampler,
          clamp(uvCenter + tapDx + tapDy, uvMin, uvMax),
          mipBiasedUvDx,
          mipBiasedUvDy
        ).r
      );
    } else {
      // Average the glyph's nonzero winding number over the pixel footprint in
      // glyph space. Thin stems keep their ink instead of snapping to pixels.
      let glyphSegDims = textureDimensions(uTextGlyphSegmentTexA);
      let footprint = max(vec2f(pixelToLocalX, pixelToLocalY) * uCamera.textAAScreenPx, vec2f(1e-4));
      let box = vec4f(inData.local - 0.5 * footprint, 1.0 / footprint);
      var winding = 0.0;
      for (var i = 0; i < inData.segmentCount; i = i + 1) {
        let coord = coordFromIndex(inData.segmentStart + i, i32(glyphSegDims.x));
        let primitiveA = textureLoad(uTextGlyphSegmentTexA, coord, 0);
        let primitiveB = textureLoad(uTextGlyphSegmentTexB, coord, 0);
        winding = winding + heprSegmentCoverage(primitiveA.xy, primitiveA.zw, primitiveB.xy,
          uCamera.textCurveEnabled >= 0.5 && primitiveB.z >= TEXT_PRIMITIVE_QUADRATIC, box, 0.0, 1.0);
      }
      detailCoverage = heprFillCoverage(winding, false);
    }
    coverage = mix(coverage, detailCoverage, detail);
  }

  let alpha = heprLinearCoverageToOutputAlpha(coverage) * inData.colorAlpha;
  if (alpha <= 0.001) {
    discard;
  }

  let color = mix(inData.color, uCamera.vectorOverride.xyz, clamp(uCamera.vectorOverride.w, 0.0, 1.0));
  return heprEncodeOutputColor(vec4f(color, alpha)) * heprVectorClip(inData.world, inData.vectorClipIndex, uVectorClipTex);
}
`;

const RASTER_SHADER_SOURCE = createRasterShaderSource(false);
const RASTER_REPEAT_SHADER_SOURCE = createRasterShaderSource(false, true);
const RASTER_REPEAT_VERTEX_LAYOUT = [{ arrayStride: 24, stepMode: "instance", attributes: [
  { shaderLocation: 0, offset: 0, format: "float32x4" },
  { shaderLocation: 1, offset: 16, format: "float32x2" }
] }];

/** Ordinary images and instanced page backgrounds share projection, clipping and color. */
function createRasterShaderSource(pageBackgrounds: boolean, repeat = false): string {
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
  fillBands : vec4f,
  fillCells : vec4f,
  minimumStroke : vec4f,
};

struct RasterUniforms {
  matrixA : vec4f,
  matrixB : vec4f,
  // A tile's part of the image's unit square, and the same corners in its texture.
  quad : vec4f,
  uv : vec4f,
  zeroColor : vec4f,
  oneColor : vec4f,
};

@group(0) @binding(0) var<uniform> uCamera : CameraUniforms;
${pageBackgrounds ? "struct PageBackground { rect: vec4f, placeholder: vec4f };" : ""}
@group(0) @binding(1) ${pageBackgrounds
  ? "var<storage, read> uPageRects : array<PageBackground>;"
  : "var<uniform> uRaster : RasterUniforms;"}
@group(0) @binding(2) var uRasterSampler : sampler;
@group(0) @binding(3) var uRasterTex : texture_2d<f32>;
${pageBackgrounds ? "@group(0) @binding(4) var<uniform> uPagePlaceholderTime: vec4f;"
  : "@group(0) @binding(4) var uRasterCoverageTex : texture_2d<f32>;"}

struct VsOut {
  @builtin(position) position : vec4f,
  @location(0) uv : vec2f,
  @location(1) world : vec2f,
  ${pageBackgrounds ? "@location(2) @interpolate(flat) pending: f32," : ""}
};

fn cornerFromVertexIndex(vertexIndex : u32) -> vec2f {
  switch (vertexIndex) {
    case 0u: {
      return vec2f(-1.0, -1.0);
    }
    case 1u: {
      return vec2f(1.0, -1.0);
    }
    case 2u: {
      return vec2f(-1.0, 1.0);
    }
    default: {
      return vec2f(1.0, 1.0);
    }
  }
}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32, @builtin(instance_index) instanceIndex : u32${repeat
  ? ", @location(0) repeatABCD: vec4f, @location(1) repeatEF: vec2f" : ""}) -> VsOut {
  let corner01 = cornerFromVertexIndex(vertexIndex) * 0.5 + 0.5;
  let localTopDown = vec2f(corner01.x, 1.0 - corner01.y);

${pageBackgrounds ? `
  let rect = uPageRects[instanceIndex].rect;
  let world = rect.xy + rect.zw * localTopDown;
` : `
  let a = ${repeat ? "repeatABCD.x" : "uRaster.matrixA.x"};
  let b = ${repeat ? "repeatABCD.y" : "uRaster.matrixA.y"};
  let c = ${repeat ? "repeatABCD.z" : "uRaster.matrixA.z"};
  let d = ${repeat ? "repeatABCD.w" : "uRaster.matrixA.w"};
  let e = ${repeat ? "repeatEF.x" : "uRaster.matrixB.x"};
  let f = ${repeat ? "repeatEF.y" : "uRaster.matrixB.y"};

  // Corners select, never interpolate, so neighboring tiles share exact edges.
  let farCorner = localTopDown > vec2f(0.5);
  let tileCorner = select(uRaster.quad.xy, uRaster.quad.zw, farCorner);
  let tileUv = select(uRaster.uv.xy, uRaster.uv.zw, farCorner);
  let world = vec2f(
    a * tileCorner.x + c * tileCorner.y + e,
    b * tileCorner.x + d * tileCorner.y + f
  );
`}

  let screen = (world - uCamera.cameraCenter) * uCamera.zoom + 0.5 * uCamera.viewport;
  let clip = (screen / (0.5 * uCamera.viewport)) - 1.0;

  var out : VsOut;
  out.position = vec4f(clip, 0.0, 1.0);
  out.uv = ${pageBackgrounds ? "localTopDown" : "tileUv"};
  out.world = world;
  ${pageBackgrounds ? "out.pending = uPageRects[instanceIndex].placeholder.x;" : ""}
  return out;
}

@group(1) @binding(0) var uVectorClipTex: texture_2d<f32>;
@group(1) @binding(1) var<uniform> uVectorClip: vec4f;
${RASTER_CLIP_WGSL}
${pageBackgrounds ? "" : MONOCHROME_RASTER_WGSL}
${pageBackgrounds ? PAGE_PLACEHOLDER_WGSL : ""}

@fragment
fn fsMain(inData : VsOut) -> @location(0) vec4f {
  // Polygon clip edges are antialiased; rectangular tile/page clips stay
  // solid. Measure the footprint before any discard. Color is premultiplied.
  let clipAAWidth = max(max(length(vec2f(dpdx(inData.world.x), dpdy(inData.world.x))),
    length(vec2f(dpdx(inData.world.y), dpdy(inData.world.y)))), 1e-4);
${pageBackgrounds ? `
  let color = heprPagePlaceholder(textureSample(uRasterTex, uRasterSampler, inData.uv),
    inData.uv, inData.pending, uPagePlaceholderTime.x);
` : `
  let uvDx = dpdx(inData.uv);
  let uvDy = dpdy(inData.uv);
  var imageColor : vec4f;
  if (uRaster.matrixB.w != 0.0) {
    imageColor = heprMonochromeColor(inData.uv, uvDx, uvDy);
  } else {
    imageColor = textureSampleGrad(uRasterTex, uRasterSampler, inData.uv, uvDx, uvDy);
    // BC7 endpoint bits can introduce spurious alpha in an opaque source.
    if (uRaster.zeroColor.x > 0.5) { imageColor.a = 1.0; }
  }
  let color = imageColor * uRaster.matrixB.z;
`}
  if (color.a <= 0.001) {
    discard;
  }
  return color * heprVectorClipAA(inData.world, uVectorClip.x, uVectorClipTex, clipAAWidth);
}
`;
}

const HIGHLIGHT_SHADER_SOURCE = /* wgsl */ `
struct HighlightCamera {
  viewport : vec2f,
  cameraCenter : vec2f,
  zoom : f32,
  pad0 : f32,
  pad1 : f32,
  pad2 : f32,
};

struct HighlightStyle {
  fillColor : vec4f,
  borderColor : vec4f,
  borderPx : f32,
  minSizePx : f32,
  pad0 : f32,
  pad1 : f32,
};

@group(0) @binding(0) var<uniform> uCamera : HighlightCamera;
@group(0) @binding(1) var<uniform> uStyle : HighlightStyle;
@group(0) @binding(2) var<storage, read> uRects : array<vec4f>;

struct VsOut {
  @builtin(position) position : vec4f,
  @location(0) localPx : vec2f,
  @location(1) halfSizePx : vec2f,
};

fn cornerFromVertexIndex(vertexIndex : u32) -> vec2f {
  switch (vertexIndex) {
    case 0u: {
      return vec2f(-1.0, -1.0);
    }
    case 1u: {
      return vec2f(1.0, -1.0);
    }
    case 2u: {
      return vec2f(-1.0, 1.0);
    }
    default: {
      return vec2f(1.0, 1.0);
    }
  }
}

@vertex
fn vsMain(
  @builtin(vertex_index) vertexIndex : u32,
  @builtin(instance_index) instanceIndex : u32
) -> VsOut {
  let rect = uRects[instanceIndex];
  let corner = cornerFromVertexIndex(vertexIndex);
  let center = (rect.xy + rect.zw) * 0.5;
  let halfSize = (rect.zw - rect.xy) * 0.5;
  let halfSizePx = max(halfSize * uCamera.zoom, vec2f(0.5 * uStyle.minSizePx));
  let expandedHalfPx = halfSizePx + vec2f(uStyle.borderPx);
  let world = center + corner * (expandedHalfPx / uCamera.zoom);
  let screen = (world - uCamera.cameraCenter) * uCamera.zoom + 0.5 * uCamera.viewport;
  let clip = (screen / (0.5 * uCamera.viewport)) - 1.0;

  var out : VsOut;
  out.position = vec4f(clip, 0.0, 1.0);
  out.localPx = corner * expandedHalfPx;
  out.halfSizePx = halfSizePx;
  return out;
}

@fragment
fn fsMain(inData : VsOut) -> @location(0) vec4f {
  let distanceToEdgePx = inData.halfSizePx - abs(inData.localPx);
  let insideRect = all(distanceToEdgePx >= vec2f(0.0));
  return select(uStyle.borderColor, uStyle.fillColor, insideRect);
}
`;

const HIGHLIGHT_CAMERA_BUFFER_BYTES = 32;
const HIGHLIGHT_STYLE_BUFFER_BYTES = 48;
/** Browser-find style: semi-transparent fill with a solid outline ring. */
const HIGHLIGHT_STYLES: ReadonlyArray<{ fillColor: readonly number[]; borderColor: readonly number[]; borderPx: number }> = [
  { fillColor: [1, 0.921, 0.231, 0.35], borderColor: [0.792, 0.541, 0.016, 1], borderPx: 1 },
  { fillColor: [1, 0.596, 0, 0.45], borderColor: [0.918, 0.345, 0.047, 1], borderPx: 2 },
  // Text-selection style: browser-selection blue, same fill+ring treatment.
  { fillColor: [0.259, 0.522, 0.957, 0.35], borderColor: [0.106, 0.365, 0.788, 1], borderPx: 1 }
];
const HIGHLIGHT_MIN_SIZE_PX = 2;

const VECTOR_COMPOSITE_SHADER_SOURCE = /* wgsl */ `
struct VectorCompositeUniforms {
  viewportPx : vec2f,
  pad : vec2f,
};

@group(0) @binding(0) var uVectorSampler : sampler;
@group(0) @binding(1) var uVectorTex : texture_2d<f32>;
@group(0) @binding(2) var<uniform> uComposite : VectorCompositeUniforms;

struct VsOut {
  @builtin(position) position : vec4f,
};

fn cornerFromVertexIndex(vertexIndex : u32) -> vec2f {
  switch (vertexIndex) {
    case 0u: {
      return vec2f(-1.0, -1.0);
    }
    case 1u: {
      return vec2f(1.0, -1.0);
    }
    case 2u: {
      return vec2f(-1.0, 1.0);
    }
    default: {
      return vec2f(1.0, 1.0);
    }
  }
}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32) -> VsOut {
  var out : VsOut;
  out.position = vec4f(cornerFromVertexIndex(vertexIndex), 0.0, 1.0);
  return out;
}

@fragment
fn fsMain(@builtin(position) fragPos : vec4f) -> @location(0) vec4f {
  let viewport = max(uComposite.viewportPx, vec2f(1.0, 1.0));
  let uv = fragPos.xy / viewport;
  return textureSampleLevel(uVectorTex, uVectorSampler, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0);
}
`;

/** @deprecated Use WebGpuPdfRenderer. */
export { WebGpuPdfRenderer as WebGpuFloorplanRenderer };

export class WebGpuPdfRenderer {
  private readonly canvas: HTMLCanvasElement;

  private readonly gpuDevice: any;

  private readonly gpuContext: any;

  private readonly presentationFormat: string;

  private readonly multiplyPipelines = new Map<any, readonly [any, any]>();
  private readonly multiplyPipelineFactories = new Map<any, () => readonly [any, any]>();
  private readonly strokePipeline: any;

  private readonly fillPipeline: any;

  private readonly gradientFillPipeline: any;
  private gradientMeshPipeline: any = null;
  private gradientMeshBuffer: any = null;
  private gradientMeshRanges: Uint32Array = new Uint32Array(0);
  private readonly paintPipelineRecipes = new Map<any, { shaderSource: string; vertexEntry: string; fragmentEntry: string;
    layout: any; premultipliedColor: boolean; multiplyPass?: 0 | 1; vertices?: any[] }>();
  private readonly shapePipelines = new Map<any, any>();

  private readonly gradientStrokePipeline: any;

  private readonly textPipeline: any;

  private readonly rasterPipeline: any;
  private rasterRepeatPipeline: any = null;
  private pageBackgroundPipeline: any = null;
  private rasterStripPipeline: any = null;
  private rasterTextureBatchPipeline: any = null;
  private rasterTextureBatchLayout: any = null;
  /** Distinct textures one batch samples, from the device's per-stage limit. */
  private rasterTextureBatchTextureLimit = RASTER_BATCH_TEXTURES;
  private rasterTextureBatchUnavailable = false;
  private rasterTextureBatchPending = false;
  private rasterTextureBatchSlots: WebGpuRasterTextureBatchSlot[] = [];
  private rasterTextureBatchCursor = 0;
  private rasterTextureBatchInstances: Float32Array | null = null;
  private readonly rasterTextureViews = new WeakMap<object, any>();

  private readonly vectorCompositePipeline: any;

  private readonly highlightPipeline: any;

  private readonly cameraUniformBuffer: any;

  private readonly highlightCameraBuffer: any;

  private readonly highlightStyleBuffers: any[];

  private readonly highlightBindGroupLayout: any;

  private highlightOthersRectsBuffer: any = null;

  private highlightOthersCapacityBytes = 0;

  private highlightCurrentRectBuffer: any = null;

  private highlightCurrentCapacityBytes = 0;

  private highlightSelectionRectsBuffer: any = null;

  private highlightSelectionCapacityBytes = 0;

  private highlightOthersBindGroups: any[] = [];

  private highlightCurrentBindGroups: any[] = [];

  private highlightSelectionBindGroups: any[] = [];

  private highlightOthersCount = 0;

  private highlightCurrentCount = 0;

  private highlightSelectionCount = 0;

  private readonly vectorCompositeUniformBuffer: any;

  private readonly rasterLayerSampler: any;
  private readonly rasterLayerNearestSampler: any;

  private readonly textRasterSampler: any;

  private readonly gradientSampler: any;

  private readonly vectorCompositeSampler: any;

  private readonly strokeBindGroupLayout: any;

  private readonly fillBindGroupLayout: any;

  private readonly gradientFillBindGroupLayout: any;

  private readonly gradientStrokeBindGroupLayout: any;

  private readonly textBindGroupLayout: any;

  private readonly rasterBindGroupLayout: any;

  private readonly vectorCompositeBindGroupLayout: any;

  private strokeBindGroupAll: any = null;

  private strokeBindGroupVisible: any = null;

  private fillBindGroup: any = null;

  private gradientFillBindGroup: any = null;

  private gradientStrokeBindGroup: any = null;

  private textBindGroup: any = null;

  private vectorCompositeBindGroup: any = null;
  private vectorLodLevelResources: WebGpuVectorLodLevelResource[] = [];

  private segmentTextureA: any = null;

  private segmentTextureB: any = null;

  private segmentTextureC: any = null;

  private segmentTextureD: any = null;

  private fillPathMetaTextureA: any = null;

  private fillPathMetaTextureB: any = null;

  private fillPathMetaTextureC: any = null;

  private fillSegmentTextureA: any = null;

  private fillSegmentTextureB: any = null;

  private textInstanceTextureA: any = null;

  private textInstanceTextureB: any = null;

  private textInstanceTextureC: any = null;
  private rasterLayerResources: WebGpuRasterLayerResource[] = [];
  private rasterResolutionPlanner: RasterResolutionPlanner | null = null;
  private rasterResolutionView: RasterResolutionView | null = null;
  private rasterResolutionSources: RasterLayerSource[] | null = null;
  private readonly rasterStripResources = new Map<number, WebGpuRasterStripResource>();
  private readonly rasterStripAllocationBytes = new WeakMap<WebGpuRasterStripResource, number>();
  private rasterStagedBytes = 0;
  private rasterCompression: WebGpuRasterCompression | null = null;
  private rasterTextureResidency = true;
  private pageBackgroundResources: WebGpuPageBackgroundResource[] = [];
  /** Every finite page rectangle (8 floats each); the GPU chunks hold the visible ones. */
  private pageBackgroundInstances = new Float32Array(0);
  private pageBackgroundChunkPages = 0;
  private pageBackgroundVisiblePages = new Uint32Array(0);
  /** Pages in the uploaded chunks, or -1 before the first upload. */
  private pageBackgroundVisibleCount = -1;

  private textGlyphMetaTextureA: any = null;

  private textGlyphMetaTextureB: any = null;

  private textGlyphRasterMetaTexture: any = null;

  private textGlyphSegmentTextureA: any = null;

  private textGlyphSegmentTextureB: any = null;

  private textRasterAtlasTexture: any = null;
  private pageBackgroundTexture: any = null;
  private pagePlaceholderUniformBuffer: any = null;

  private gradientMetaTextures: any[] = [];

  private gradientLutTexture: any = null;
  private gradientLutView: any = null;

  private gradientFillTextures: any[] = [];

  private gradientStrokeTextures: any[] = [];

  private gradientData: GradientSceneData | null = null;

  private orderedGradientPaintCommands: OrderedGradientPaintCommand[] = [];

  private gradientPaintRequiresDirectRendering = false;

  private segmentIdBufferAll: any = null;

  private segmentIdBufferVisible: any = null;

  /** Source-ordered exact/coarse IDs, bound only through the LOD shader path. */
  private textInstanceIdBuffer: any = null;

  private vectorMinifyTexture: any = null;

  private vectorMinifyWidth = 0;

  private vectorMinifyHeight = 0;

  private orderedRunCuller: VectorDrawRunCuller | null = null;
  private orderedCullingBounds: Bounds | null = null;
  private orderedRunsCulled = false;
  private vectorClipTexture: any = null;
  private vectorClipTextureWidth = 1;
  private vectorClipHeaders: Float32Array | null = null;
  private readonly vectorClipBindGroupLayout: any;
  private vectorClipBuffers: any[] = [];
  private vectorClipBindGroups: any[] = [];
  private vectorClipIndex = -1;
  /** Per clip [minX, minY, maxX, maxY] intersected with its ancestors. */
  private vectorClipBounds: Float32Array = new Float32Array(0);
  private orderedBatches: VectorOrderedBatches | null = null;
  /** Per kind, canonical run indices sorted by their first primitive. */
  private runLookup: CanonicalRunLookup | null = null;
  private orderedInstanceBuffer: any = null;
  private orderedInstanceCapacityBytes = 0;
  private mixedVectorBatchingEnabled = true;
  private mixedVectorBatchingUnavailable = false;
  private mixedVectorPipelinePending = false;
  private mixedVectorPipeline: any = null;
  private mixedVectorBindGroupLayout: any = null;
  private mixedVectorBindGroup: any = null;
  private mixedVectorClipBindGroup: any = null;
  private mixedVectorTextures: any[] = [];
  private mixedVectorBatches: MixedVectorBatches | null = null;
  private fillCoverageMetadata: ReturnType<typeof vectorFillCoverageMetadata> | null = null;
  private fillDrawData: VectorFillDrawData | null = null;
  private mixedVectorInstanceBuffer: any = null;
  private mixedVectorInstanceCapacityBytes = 0;
  private mixedVectorUploadedRevision = -1;
  private mixedVectorResourceValidationPending = false;
  private mixedVectorResourceEpoch = 0;
  private mixedVectorStorageLimitReported = false;
  private scene: VectorScene | null = null;
  private readonly rasterLayerUpdates = new Map<number, RasterLayer>();
  private paintCompositor: WebGpuPaintCompositor | null = null;
  // The device and presentation format are fixed for this renderer. Retain
  // only the optional pipelines, never the scene's bind groups or resources.
  private retainedPipelines: { compositor?: WebGpuPaintCompositor["pipelines"]; highlights?: any } | null = null;
  private paintViewportWidth = 1;
  /** Camera the paint pass was encoded with, for projecting composite rectangles. */
  private paintCameraCenterX = 0;
  private paintCameraCenterY = 0;
  private paintZoom = 1;
  private paintViewportHeight = 1;
  private optionalContentVisibility: OptionalContentSnapshot | null = null;
  private scenePaintVisibility: ScenePaintVisibility | null = null;
  private primitiveColors: NativePrimitiveColors | null = null;
  private primitiveHighlights: WebGpuPrimitiveHighlights | null = null;
  private readonly primitiveGradientLayout: any;
  /** Fold inputs (see `paintFoldFragmentWgsl`): bind group 2 of fills, 3 of gradient fills. */
  private paintFolds: WebGpuPaintFolds | null = null;
  private performanceProfiler: RenderPerformanceProfiler | null = null;
  private frameTimer: WebGpuFrameTimer | null = null;
  private primitiveGradientColors: WebGpuPrimitiveGradientColors | null = null;

  private sceneStats: SceneStats | null = null;

  private grid: SpatialGrid | null = null;
  private vectorLodMode: VectorLodMode = "auto";
  private vectorLodRuntime: VectorStrokeLodRuntime | null = null;
  private vectorLodStats: VectorStrokeLodStats | null = null;

  private frameListener: FrameListener | null = null;
  private magnificationListener: ((scale: number) => void) | null = null;
  setMagnificationListener(listener: ((scale: number) => void) | null): void {
    this.magnificationListener = listener;
  }

  private notifyMagnification(zoom: number): void {
    this.magnificationListener?.(canvasMagnification(this.canvas, zoom));
  }

  private frameDrawCalls = 0;
  private interactionViewportProvider: (() => DOMRect | DOMRectReadOnly | null) | null = null;
  private presentedCameraCenterX = 0;
  private presentedCameraCenterY = 0;
  private presentedZoom = 1;
  private presentedFrameSerial = 0;

  private rafHandle = 0;
  private externalFrameDriver = false;
  private isDisposed = false;
  private externalFramePending = false;
  /** Animation frames whose GPU work has not finished yet. */
  private gpuFramesInFlight = 0;
  /** A frame was requested while the GPU was busy; schedule it once the GPU is done. */
  private framePendingOnGpu = false;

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

  private maxZoom = 8_192;

  private strokeCurveEnabled = true;
  private minimumStrokeWidthPx = 0;

  private rasterRenderingEnabled = true;

  private fillRenderingEnabled = true;

  private strokeRenderingEnabled = true;

  private textRenderingEnabled = true;

  private textVectorOnly = false;

  private pageBackgroundColor: [number, number, number, number] = [1, 1, 1, 1];

  private vectorOverrideColor: [number, number, number] = [0, 0, 0];

  private vectorOverrideOpacity = 0;

  private isPanInteracting = false;

  // Keep first loaded frame complete; enable culling once user actually pans/zooms.
  private hasCameraInteractionSinceSceneLoad = false;

  private lastInteractionTime = Number.NEGATIVE_INFINITY;

  private needsVisibleSetUpdate = false;

  private segmentCount = 0;

  private fillPathCount = 0;

  private textInstanceCount = 0;

  private textLodMode: TextLodMode = "auto";

  private textLodRuntime: TextLodRuntime | null = null;

  private orderedTextLod: OrderedTextLodSelection | null = null;
  /** Whether this frame's ordered text uses the LOD selection rather than exact glyphs. */
  private orderedTextLodActive = false;
  /** The canonical-order selection in textInstanceIdBuffer, by revision. */
  private canonicalTextLodUpload: { selection: OrderedTextLodSelection; revision: number } | null = null;

  private textLodGpuActive = false;

  private selectedTextInstanceCount = 0;

  private useTextInstanceIndirection = false;

  private visibleSegmentCount = 0;

  private usingAllSegments = true;

  private segmentTextureWidth = 1;

  private segmentTextureHeight = 1;

  private fillBandBase = -1;
  private fillBandEntries = 0;
  private gradientFillBandBase = -1;
  private gradientFillBandEntries = 0;
  private fillCellBase = -1;
  private gradientFillCellBase = -1;
  private fillPathMetaTextureWidth = 1;

  private fillPathMetaTextureHeight = 1;

  private fillSegmentTextureWidth = 1;

  private fillSegmentTextureHeight = 1;

  private textInstanceTextureWidth = 1;

  private textInstanceTextureHeight = 1;

  private textGlyphMetaTextureWidth = 1;

  private textGlyphMetaTextureHeight = 1;

  private textGlyphSegmentTextureWidth = 1;

  private textGlyphSegmentTextureHeight = 1;

  private allSegmentIds = new Uint32Array(0);

  private visibleSegmentIds = new Uint32Array(0);

  private segmentMarks = new Uint32Array(0);

  private segmentMinX = new Float32Array(0);

  private segmentMinY = new Float32Array(0);

  private segmentMaxX = new Float32Array(0);

  private segmentMaxY = new Float32Array(0);

  private markToken = 1;

  private readonly paintOrdering: PaintOrdering;

  private constructor(canvas: HTMLCanvasElement, device: any, context: any, presentationFormat: string,
    paintOrdering: PaintOrdering = "auto") {
    this.paintOrdering = paintOrdering;
    this.canvas = canvas;
    this.gpuDevice = device;
    this.gpuContext = context;
    this.presentationFormat = presentationFormat;

    this.configureContext();

    const gpuBufferUsage = (globalThis as any).GPUBufferUsage;
    const gpuShaderStage = (globalThis as any).GPUShaderStage;
    this.cameraUniformBuffer = this.gpuDevice.createBuffer({
      size: CAMERA_UNIFORM_BUFFER_BYTES,
      usage: gpuBufferUsage.UNIFORM | gpuBufferUsage.COPY_DST
    });

    this.vectorCompositeUniformBuffer = this.gpuDevice.createBuffer({
      size: VECTOR_COMPOSITE_UNIFORM_BUFFER_BYTES,
      usage: gpuBufferUsage.UNIFORM | gpuBufferUsage.COPY_DST
    });

    this.highlightCameraBuffer = this.gpuDevice.createBuffer({
      size: HIGHLIGHT_CAMERA_BUFFER_BYTES,
      usage: gpuBufferUsage.UNIFORM | gpuBufferUsage.COPY_DST
    });
    this.highlightStyleBuffers = HIGHLIGHT_STYLES.map((style) => {
      const buffer = this.gpuDevice.createBuffer({
        size: HIGHLIGHT_STYLE_BUFFER_BYTES,
        usage: gpuBufferUsage.UNIFORM | gpuBufferUsage.COPY_DST
      });
      const data = new Float32Array(12);
      data[0] = style.fillColor[0];
      data[1] = style.fillColor[1];
      data[2] = style.fillColor[2];
      data[3] = style.fillColor[3];
      data[4] = style.borderColor[0];
      data[5] = style.borderColor[1];
      data[6] = style.borderColor[2];
      data[7] = style.borderColor[3];
      data[8] = style.borderPx;
      data[9] = HIGHLIGHT_MIN_SIZE_PX;
      this.gpuDevice.queue.writeBuffer(buffer, 0, data);
      return buffer;
    });

    this.vectorClipBindGroupLayout = this.gpuDevice.createBindGroupLayout({ entries: [
      { binding: 0, visibility: gpuShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float" } },
      // [clip index, 0, 0, 0] then the clip chain's bounds, which gradients clamp their quads to.
      { binding: 1, visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT, buffer: { type: "uniform", minBindingSize: 32 } },
      { binding: 2, visibility: gpuShaderStage.VERTEX, buffer: { type: "read-only-storage", minBindingSize: 8 } }
    ] });
    this.strokeBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 2,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 3,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 4,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 5,
          visibility: gpuShaderStage.VERTEX,
          buffer: { type: "read-only-storage" }
        }
      ]
    });

    this.fillBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 2,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 3,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 4,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 5,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        }
      ]
    });

    this.gradientFillBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        ...[1, 2, 3, 4].map((binding) => ({
          binding,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        })),
        {
          binding: 5,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        },
        ...[6, 7, 8, 9, 10, 11].map((binding) => ({
          binding,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        })),
        {
          binding: 12,
          visibility: gpuShaderStage.FRAGMENT,
          sampler: { type: "filtering" }
        },
        {
          binding: 13,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        }
      ]
    });

    this.gradientStrokeBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        ...[1, 2, 3, 4, 5].map((binding) => ({
          binding,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        })),
        ...[6, 7, 8, 9, 10].map((binding) => ({
          binding,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        })),
        {
          binding: 11,
          visibility: gpuShaderStage.FRAGMENT,
          sampler: { type: "filtering" }
        },
        {
          binding: 12,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        }
      ]
    });

    this.textBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 2,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 3,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 4,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 5,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 6,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 7,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 8,
          visibility: gpuShaderStage.VERTEX,
          texture: { sampleType: "unfilterable-float" }
        },
        {
          binding: 9,
          visibility: gpuShaderStage.FRAGMENT,
          sampler: { type: "filtering" }
        },
        {
          binding: 10,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        },
        {
          binding: 11,
          visibility: gpuShaderStage.VERTEX,
          buffer: { type: "read-only-storage" }
        }
      ]
    });

    this.rasterBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: RASTER_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 2,
          visibility: gpuShaderStage.FRAGMENT,
          sampler: { type: "filtering" }
        },
        {
          binding: 3,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        },
        {
          binding: 4,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        }
      ]
    });

    this.vectorCompositeBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.FRAGMENT,
          sampler: { type: "filtering" }
        },
        {
          binding: 1,
          visibility: gpuShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        },
        {
          binding: 2,
          visibility: gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: VECTOR_COMPOSITE_UNIFORM_BUFFER_BYTES }
        }
      ]
    });

    this.highlightBindGroupLayout = this.gpuDevice.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: gpuShaderStage.VERTEX,
          buffer: { type: "uniform", minBindingSize: HIGHLIGHT_CAMERA_BUFFER_BYTES }
        },
        {
          binding: 1,
          visibility: gpuShaderStage.VERTEX | gpuShaderStage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: HIGHLIGHT_STYLE_BUFFER_BYTES }
        },
        {
          binding: 2,
          visibility: gpuShaderStage.VERTEX,
          buffer: { type: "read-only-storage" }
        }
      ]
    });

    const strokePipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.strokeBindGroupLayout, this.vectorClipBindGroupLayout]
    });
    this.paintFolds = new WebGpuPaintFolds(this.gpuDevice);
    const fillPipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.fillBindGroupLayout, this.vectorClipBindGroupLayout, this.paintFolds.layout]
    });
    this.primitiveGradientLayout = this.gpuDevice.createBindGroupLayout({ entries: [
      { binding: 0, visibility: gpuShaderStage.FRAGMENT, buffer: { type: "uniform", minBindingSize: 16 } }
    ] });
    const gradientFillPipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.gradientFillBindGroupLayout, this.vectorClipBindGroupLayout, this.primitiveGradientLayout,
        this.paintFolds.layout]
    });
    const gradientStrokePipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.gradientStrokeBindGroupLayout, this.vectorClipBindGroupLayout, this.primitiveGradientLayout]
    });
    const textPipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.textBindGroupLayout, this.vectorClipBindGroupLayout]
    });
    const rasterPipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.rasterBindGroupLayout, this.vectorClipBindGroupLayout]
    });
    const vectorCompositePipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.vectorCompositeBindGroupLayout]
    });

    const highlightPipelineLayout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [this.highlightBindGroupLayout]
    });

    this.strokePipeline = this.createPipeline(STROKE_SHADER_SOURCE, "vsMain", "fsMain", strokePipelineLayout);
    this.highlightPipeline = this.createPipeline(HIGHLIGHT_SHADER_SOURCE, "vsMain", "fsMain", highlightPipelineLayout);
    // A group chain holding one fill or analytic gradient draws that paint
    // straight onto the surface with the chain's opacity and soft mask.
    this.fillPipeline = this.createPipeline(paintFoldFragmentWgsl(FILL_SHADER_SOURCE, 2), "vsMain", "fsMain", fillPipelineLayout);
    this.gradientFillPipeline = this.createPipeline(paintFoldFragmentWgsl(GRADIENT_FILL_WGSL, 3), "vsMain", "fsMain",
      gradientFillPipelineLayout);
    this.gradientStrokePipeline = this.createPipeline(GRADIENT_STROKE_WGSL, "vsMain", "fsMain", gradientStrokePipelineLayout);
    this.textPipeline = this.createPipeline(TEXT_SHADER_SOURCE, "vsMain", "fsMain", textPipelineLayout);
    this.rasterPipeline = this.createPipeline(RASTER_SHADER_SOURCE, "vsMain", "fsMain", rasterPipelineLayout, true);
    this.vectorCompositePipeline = this.createPipeline(
      VECTOR_COMPOSITE_SHADER_SOURCE,
      "vsMain",
      "fsMain",
      vectorCompositePipelineLayout,
      true
    );

    this.rasterLayerSampler = this.gpuDevice.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge"
    });
    this.rasterLayerNearestSampler = this.gpuDevice.createSampler({
      magFilter: "nearest", minFilter: "nearest", mipmapFilter: "nearest",
      lodMaxClamp: 0, addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge"
    });

    // WebGPU guarantees sampler anisotropy values through 16. Keep the glyph
    // atlas sharp when a PDF plane is viewed at a steep angle without changing
    // the sampling policy of ordinary raster-image layers.
    this.textRasterSampler = this.gpuDevice.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      maxAnisotropy: 16
    });

    this.gradientSampler = this.gpuDevice.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "nearest",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge"
    });

    this.vectorCompositeSampler = this.gpuDevice.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "nearest",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge"
    });

    this.pageBackgroundTexture = this.createRgba8Texture(1, 1, new Uint8Array([255, 255, 255, 255]));

    this.ensureSegmentIdBuffers(1);
  }

  static async create(canvas: HTMLCanvasElement, options: { paintOrdering?: PaintOrdering } = {}): Promise<WebGpuPdfRenderer> {
    const { device, presentationFormat } = await this.prepareDevice();
    let context: any = null;
    try {
      context = canvas.getContext("webgpu");
      if (!context) throw new Error("Failed to acquire a WebGPU canvas context.");
      const renderer = new WebGpuPdfRenderer(canvas, device, context, presentationFormat, options.paintOrdering);
      await renderer.initializeRasterCompression();
      return renderer;
    } catch (error) {
      try { releaseOwnedWebGpuDevice(device, context); } catch { /* Preserve initialization failure. */ }
      throw error;
    }
  }

  /** Internal Three fallback: prepare the device, compiling native pipelines only on first use. */
  static async createDeferred(canvas: HTMLCanvasElement, options: { paintOrdering?: PaintOrdering } = {}): Promise<RendererApi> {
    const { device, presentationFormat } = await this.prepareDevice();
    let context: any = null;
    return deferRendererInitialization(canvas, this.prototype, () => {
      context = canvas.getContext("webgpu");
      if (!context) throw new Error("Failed to acquire a WebGPU canvas context.");
      const renderer = new WebGpuPdfRenderer(canvas, device, context, presentationFormat, options.paintOrdering);
      // The first fallback frame uses bounded RGBA resources while the optional
      // encoder compiles; the ordinary native factory still awaits the encoder.
      void renderer.initializeRasterCompression(true).catch(error => {
        console.warn("[HEPR] Optional native fallback raster compression unavailable.", error);
      });
      return renderer;
    }, () => releaseOwnedWebGpuDevice(device, context));
  }

  private static async prepareDevice(): Promise<{ device: any; presentationFormat: string }> {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter: (options?: { powerPreference?: "low-power" | "high-performance" }) => Promise<any>;
        getPreferredCanvasFormat?: () => string;
      };
    };

    if (!nav.gpu) {
      throw new Error("WebGPU is not available in this browser.");
    }

    const adapter = await nav.gpu.requestAdapter({ powerPreference: "high-performance" })
      ?? await nav.gpu.requestAdapter();
    if (!adapter) {
      throw new Error("Failed to acquire a WebGPU adapter.");
    }

    // Timestamp queries cost nothing until a performance capture asks for them.
    // Devices default to 8192 texels per side; large images need fewer tiles
    // when the device exposes what the adapter supports, as WebGL does.
    const maxTextureDimension2D = Number(adapter.limits?.maxTextureDimension2D);
    const requiredFeatures = (["timestamp-query", "texture-compression-bc", "texture-compression-astc"] as const)
      .filter(feature => adapter.features?.has?.(feature));
    const requiredLimits = maxTextureDimension2D > 8192 ? { maxTextureDimension2D } : undefined;
    let device: any;
    try {
      device = await adapter.requestDevice({
        ...(requiredFeatures.length ? { requiredFeatures } : {}),
        ...(requiredLimits ? { requiredLimits } : {})
      });
    } catch (error) {
      if (!requiredFeatures.some(feature => feature.startsWith("texture-compression-"))) throw error;
      console.warn("[HEPR] Optional WebGPU raster compression features unavailable; retrying the base device.", error);
      const baselineFeatures = requiredFeatures.filter(feature => feature === "timestamp-query");
      device = await adapter.requestDevice({
        ...(baselineFeatures.length ? { requiredFeatures: baselineFeatures } : {}),
        ...(requiredLimits ? { requiredLimits } : {})
      });
    }
    try {
      if (typeof device.addEventListener === "function") {
        device.addEventListener("uncapturederror", (event: any) => {
          const message = event?.error?.message || event?.error || event;
          console.warn("[WebGPU uncaptured error]", message);
        });
      }
      const presentationFormat = nav.gpu.getPreferredCanvasFormat?.() ?? "bgra8unorm";
      return { device, presentationFormat };
    } catch (error) {
      try {
        releaseOwnedWebGpuDevice(device, null);
      } catch {
        // Preserve the original initialization error.
      }
      throw error;
    }
  }

  private async initializeRasterCompression(refreshScene = false): Promise<void> {
    const compression = await WebGpuRasterCompression.create(this.gpuDevice, automaticRasterMemoryBudget().bytes / 4);
    if (this.isDisposed) { compression?.dispose(); return; }
    this.rasterCompression = compression;
    const refresh = (): void => {
      if (this.isDisposed || !this.scene || !this.rasterTextureResidency) return;
      try {
        this.configureRasterLayers(this.scene);
        this.destroyVectorMinifyResources();
        this.requestFrame();
      } catch (error) { console.warn("[HEPR] Bounded RGBA raster recovery failed.", error); }
    };
    compression?.setFailureListener(refresh);
    if (refreshScene && compression) refresh();
  }

  setFrameListener(listener: FrameListener | null): void {
    this.frameListener = listener;
  }

  setExternalFrameDriver(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.externalFrameDriver === nextEnabled) {
      return;
    }

    this.externalFrameDriver = nextEnabled;
    if (this.externalFrameDriver) {
      this.externalFramePending = true;
      if (this.rafHandle !== 0) {
        cancelAnimationFrame(this.rafHandle);
        this.rafHandle = 0;
      }
      return;
    }

    if (this.externalFramePending) {
      this.externalFramePending = false;
      this.requestFrame();
    }
  }

  renderExternalFrame(timestamp: number = performance.now()): void {
    if (this.externalFrameDriver && !this.externalFramePending) {
      return;
    }
    this.externalFramePending = false;
    this.render(timestamp);
  }

  setVectorLodMode(mode: VectorLodMode): void {
    const nextMode = normalizeVectorLodMode(mode);
    if (this.vectorLodMode === nextMode) {
      return;
    }

    this.vectorLodMode = nextMode;
    if (this.scene) {
      const vectorLodActive = this.rebuildVectorLod(this.scene);
      this.grid = !vectorLodActive && !this.scene.drawRuns && this.segmentCount > 0 ? buildSpatialGrid(this.scene) : null;
    }

    this.needsVisibleSetUpdate = true;
    this.requestFrame();
    if (this.primitiveColors) this.setPrimitiveColorUpdates(this.primitiveColors.updates());
  }

  getVectorStrokeLodStats(): VectorStrokeLodStats | null {
    return this.vectorLodStats
      ? {
        ...this.vectorLodStats,
        activeLevels: this.vectorLodStats.activeLevels.map((level) => ({ ...level }))
      }
      : null;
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
    this.useTextInstanceIndirection = false;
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

  setRasterTextureResidency(resident: boolean): void {
    const nextResident = Boolean(resident);
    if (this.rasterTextureResidency === nextResident || this.isDisposed) {
      return;
    }

    this.rasterTextureResidency = nextResident;
    if (nextResident) {
      if (this.scene) {
        try {
          this.configureRasterLayers(this.scene);
        } catch (error) {
          this.rasterTextureResidency = false;
          this.destroyRasterLayerResources();
          throw error;
        }
      }
    } else {
      this.destroyRasterLayerResources();
      this.rasterCompression?.releaseWorkspace();
    }
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  setFillRenderingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.fillRenderingEnabled === nextEnabled) {
      return;
    }

    this.fillRenderingEnabled = nextEnabled;
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  setMixedVectorBatchingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.mixedVectorBatchingEnabled === nextEnabled || this.isDisposed) return;
    this.mixedVectorBatchingEnabled = nextEnabled;
    this.requestFrame();
  }

  getMixedVectorBatchingEnabled(): boolean { return this.mixedVectorBatchingEnabled; }

  getFillRenderingEnabled(): boolean { return this.fillRenderingEnabled; }
  getStrokeRenderingEnabled(): boolean { return this.strokeRenderingEnabled; }

  setStrokeRenderingEnabled(enabled: boolean): void {
    const nextEnabled = Boolean(enabled);
    if (this.strokeRenderingEnabled === nextEnabled) {
      return;
    }

    this.strokeRenderingEnabled = nextEnabled;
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
    if (enabled) this.retainedPipelines ??= {};
    else this.retainedPipelines = null;
  }

  private releasePrimitiveHighlights(): void {
    if (!this.primitiveHighlights) return;
    if (this.retainedPipelines) this.retainedPipelines.highlights = this.primitiveHighlights.pipeline;
    this.primitiveHighlights.dispose();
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
      this.primitiveHighlights = new WebGpuPrimitiveHighlights(this.gpuDevice, this.presentationFormat, this.retainedPipelines?.highlights);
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
    for (const patch of rows) {
      const texture = patch.kind === "stroke" ? this.segmentTextureC
        : patch.kind === "fillB" ? this.fillPathMetaTextureB
        : patch.kind === "fillC" ? this.fillPathMetaTextureC : this.textInstanceTextureC;
      const width = widths[patch.kind];
      this.gpuDevice.queue.writeTexture({ texture, origin: [patch.index % width, Math.floor(patch.index / width)] },
        patch.pixels, {}, [patch.count, 1]);
    }
    const combined = this.orderedBatches ? this.vectorLodLevelResources[0] : undefined;
    if (combined?.ownsTextures) {
      const strokeRows = coalescePrimitiveColorTexels(patches.filter(patch => patch.kind === "stroke"),
        { ...widths, stroke: combined.textureWidth });
      for (const patch of strokeRows) {
        this.gpuDevice.queue.writeTexture({ texture: combined.textureC,
          origin: [patch.index % combined.textureWidth, Math.floor(patch.index / combined.textureWidth)] },
          patch.pixels, {}, [patch.count, 1]);
      }
    }
    if (updates.some(update => update.ref.kind === "gradient-fill" || update.ref.kind === "gradient-stroke")) {
      this.primitiveGradientColors ??= new WebGpuPrimitiveGradientColors(this.gpuDevice, this.primitiveGradientLayout);
      this.primitiveGradientColors.update(updates);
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
    this.markInteraction();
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
    this.markInteraction();
    this.needsVisibleSetUpdate = true;
    this.requestFrame();
  }

  resize(): void {
    const devicePixelRatio = window.devicePixelRatio || 1;
    const nextWidth = Math.max(1, Math.floor(this.canvas.clientWidth * devicePixelRatio));
    const nextHeight = Math.max(1, Math.floor(this.canvas.clientHeight * devicePixelRatio));

    if (this.canvas.width === nextWidth && this.canvas.height === nextHeight) {
      return;
    }

    this.canvas.width = nextWidth;
    this.canvas.height = nextHeight;
    this.configureContext();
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
    const prepared = new Map<number, WebGpuRasterLayerResource>();
    let preparedBytes = 0;
    let finished = false;
    const releaseReservation = (): void => {
      this.rasterStagedBytes = Math.max(0, (this.rasterStagedBytes ?? 0) - preparedBytes);
      preparedBytes = 0;
    };
    const release = (): void => {
      for (const value of prepared.values()) destroyRasterLayerResource(value);
      prepared.clear();
      releaseReservation();
    };
    let uploaded = false;
    const stage = function* (this: WebGpuPdfRenderer): Generator<RasterPreparationJob, void, PreparedRasterPixels | undefined> {
      const replacements = [...updates].filter(([index, layer]) =>
        (this.rasterLayerUpdates.get(index) ?? source.rasterLayers[index]) !== layer);
      const replacementIndices = new Set(replacements.map(([index]) => index));
      const budget = automaticRasterMemoryBudget();
      const canonicalBytes = this.rasterLayerResources.reduce((sum, layer) => sum + (layer.estimatedBytes ?? 0), 0) + (this.rasterResourceCache?.bytes ?? 0);
      const unchangedBytes = this.rasterLayerResources.reduce((sum, layer, index) =>
        sum + (replacementIndices.has(index) ? 0 : (layer.estimatedBytes ?? 0)), 0);
      const batchBytes = [...this.rasterStripResources?.values() ?? []].reduce((sum, batch) =>
        sum + (this.rasterStripAllocationBytes?.get(batch) ?? 0), 0);
      const stagedBytes = this.rasterStagedBytes ?? 0;
      const availableBytes = Math.max(1, Math.min(budget.bytes - unchangedBytes - stagedBytes,
        budget.peakBytes - canonicalBytes - batchBytes - stagedBytes));
      const planningSources = replacements.map(([, layer]) => this.prepareRasterSource(layer));
      const memoryPlan = this.planRasterLayerMemory(planningSources, availableBytes);
      reportRasterMemoryBudget(memoryPlan, this);
      preparedBytes = memoryPlan.estimatedBytes;
      this.rasterStagedBytes = (this.rasterStagedBytes ?? 0) + preparedBytes;
      for (const [replacementIndex, [index]] of replacements.entries()) {
        const plan = memoryPlan.plans[replacementIndex], format = memoryPlan.compressionFormats[replacementIndex];
        const pixels = yield { source: planningSources[replacementIndex], plan,
          cached: hasPreparedRasterPixels(planningSources[replacementIndex], plan) || hasPreparedRasterCompression(planningSources[replacementIndex], plan, format) ||
            (this.rasterResourceCache?.has(planningSources[replacementIndex], plan, format) ?? false) };
        if (this.scene !== source || this.isDisposed || !this.rasterTextureResidency)
          throw new DOMException("Raster update superseded.", "AbortError");
        const resource = this.createRasterLayerResource(planningSources[replacementIndex], index, plan, format, pixels);
        prepared.set(index, resource);
      }
      const actualBytes = [...prepared.values()].reduce((sum, resource) => sum + (resource.estimatedBytes ?? 0), 0);
      this.rasterStagedBytes += actualBytes - preparedBytes;
      preparedBytes = actualBytes;
      uploaded = true;
    };
    try { if (this.rasterTextureResidency) yield* stage.call(this); }
    catch (error) { release(); throw error; }
    return {
      commit: () => {
        if (finished || this.isDisposed || this.scene !== source) {
          release(); finished = true;
          throw new DOMException("Raster update superseded.", "AbortError");
        }
        if (!this.rasterTextureResidency) release();
        else if ([...prepared.values()].some(resource => resource.compressionFormat) && !this.rasterCompression?.available) {
          release(); uploaded = false;
          try { finishRasterUpdateSteps(stage.call(this)); } catch (error) { release(); finished = true; throw error; }
        }
        else if (!uploaded) {
          try { finishRasterUpdateSteps(stage.call(this)); } catch (error) { release(); finished = true; throw error; }
        }
        for (const [index, next] of prepared) {
          const value = this.rasterLayerResources[index];
          if (value) this.getRasterResourceCache().park(value, value.estimatedBytes ?? 0);
          this.rasterLayerResources[index] = next;
        }
        prepared.clear();
        releaseReservation();
        this.destroyRasterStripResources();
        for (const [index, layer] of updates) this.rasterLayerUpdates.set(index, layer);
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
    if (this.isDisposed || !this.scene || this.vectorLodRuntime || this.textLodGpuActive || this.primitiveColors) return false;
    const update = prepareEditorPreviewSceneUpdate(this.scene, scene);
    if (!update || update.fills.some(index => this.fillDrawData?.parts.has(index))) return false;
    const clips = editorPreviewRectangleClipTexels(scene, update, this.vectorClipHeaders); if (!clips) return false;
    const coverage = editorPreviewFillCoverage(scene, update), patches = editorPreviewSceneTexels(scene, update, coverage);
    for (const index of update.fills) {
      if (this.fillBandBase >= 0) patches.push({ kind: "fillSegmentsA", index: this.fillBandBase + index, pixels: new Float32Array(4) });
      if (this.fillCellBase >= 0) patches.push({ kind: "fillSegmentsA", index: this.fillCellBase + index, pixels: new Float32Array(4) });
    }
    const textures: Record<EditorPreviewTexture, { texture: any; width: number }> = {
      strokeA: { texture: this.segmentTextureA, width: this.segmentTextureWidth }, strokeB: { texture: this.segmentTextureB, width: this.segmentTextureWidth },
      strokeBounds: { texture: this.segmentTextureD, width: this.segmentTextureWidth }, fillA: { texture: this.fillPathMetaTextureA, width: this.fillPathMetaTextureWidth },
      fillB: { texture: this.fillPathMetaTextureB, width: this.fillPathMetaTextureWidth }, fillC: { texture: this.fillPathMetaTextureC, width: this.fillPathMetaTextureWidth },
      fillSegmentsA: { texture: this.fillSegmentTextureA, width: this.fillSegmentTextureWidth }, fillSegmentsB: { texture: this.fillSegmentTextureB, width: this.fillSegmentTextureWidth },
      textB: { texture: this.textInstanceTextureB, width: this.textInstanceTextureWidth }, glyphA: { texture: this.textGlyphMetaTextureA, width: this.textGlyphMetaTextureWidth }
    };
    const widths = Object.fromEntries(Object.entries(textures).map(([kind, value]) => [kind, value.width])) as Record<EditorPreviewTexture, number>;
    for (const row of coalesceEditorPreviewTexels(patches, widths)) {
      const target = textures[row.kind]; this.gpuDevice.queue.writeTexture({ texture: target.texture,
        origin: [row.index % target.width, Math.floor(row.index / target.width)] }, row.pixels, {}, [row.count, 1]);
    }
    if (clips.bounds) {
      for (const row of clips.patches) this.gpuDevice.queue.writeTexture({ texture: this.vectorClipTexture,
        origin: [row.index % this.vectorClipTextureWidth, Math.floor(row.index / this.vectorClipTextureWidth)] }, row.pixels, {}, [1, 1]);
      this.vectorClipBounds = clips.bounds;
      for (const index of update.hint.changedClips!) this.gpuDevice.queue.writeBuffer(this.vectorClipBuffers[index + 2], 0,
        new Float32Array([index, 0, 0, 0, ...clips.bounds.subarray(index * 4, index * 4 + 4)]));
    }
    if (this.allSegmentIds.length !== this.segmentCount) {
      this.allSegmentIds = Uint32Array.from({ length: this.segmentCount }, (_, index) => index);
      this.ensureSegmentIdBuffers(this.segmentCount);
      if (this.segmentCount) this.gpuDevice.queue.writeBuffer(this.segmentIdBufferAll, 0, this.allSegmentIds);
      this.refreshStrokeBindGroups();
    }
    this.scene = scene; this.orderedBatches = null; this.mixedVectorBatches = null;
    this.orderedRunCuller = new VectorDrawRunCuller(scene, undefined, coverage);
    this.scenePaintVisibility = new ScenePaintVisibility(scene); this.scenePaintVisibility.setVisibility(this.optionalContentVisibility);
    if (this.fillDrawData) this.fillDrawData = editorPreviewFillDrawData(scene, update, coverage, this.fillDrawData);
    this.fillCoverageMetadata = this.fillDrawData ?? coverage;
    this.destroyVectorMinifyResources(); this.needsVisibleSetUpdate = true; this.requestFrame(); return true;
  }

  setScene(scene: VectorScene, options: SceneUpdateOptions = {}): SceneStats {
    const transitionStarted = performance.now();
    if (this.isDisposed) {
      throw new Error("Cannot upload a scene after the WebGPU renderer has been disposed.");
    }
    this.fillCoverageMetadata = null;
    this.fillDrawData = null;
    if (this.scene !== scene) {
      this.pageRasterVisibility = undefined;
      if (options.preserveRasterResolution) {
        this.rasterResolutionPlanner?.invalidate();
        if (this.rasterResolutionView) this.rasterResolutionView = { ...this.rasterResolutionView,
          width: this.canvas.width, height: this.canvas.height,
          cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom };
      } else {
        this.rasterResolutionPlanner = new RasterResolutionPlanner();
        this.rasterResolutionView = null;
        this.rasterResolutionSources = null;
      }
      this.rasterLayerUpdates.clear();
      if (this.retainedPipelines && this.paintCompositor) this.retainedPipelines.compositor = this.paintCompositor.pipelines;
      this.paintCompositor?.dispose(); this.paintCompositor = null;
      this.optionalContentVisibility = createDefaultOptionalContentSnapshot(scene);
      this.primitiveColors = null;
      this.releasePrimitiveHighlights();
      this.primitiveGradientColors?.dispose();
      this.primitiveGradientColors = null;
    }
    validateVectorDrawRuns(scene);
    this.scenePaintVisibility = new ScenePaintVisibility(scene);
    this.scenePaintVisibility.setVisibility(this.optionalContentVisibility);
    this.scene = scene;
    this.segmentCount = scene.segmentCount;
    this.fillPathCount = scene.fillPathCount;
    this.textInstanceCount = scene.textInstanceCount;
    this.textLodRuntime?.dispose();
    this.textLodRuntime = null;
    this.orderedTextLod = null;
    this.orderedTextLodActive = false;
    this.canonicalTextLodUpload = null;
    this.textLodGpuActive = false;
    this.selectedTextInstanceCount = 0;
    this.useTextInstanceIndirection = false;
    this.buildSegmentBounds(scene);

    this.isPanInteracting = false;
    this.destroyVectorMinifyResources();
    this.destroyVectorLodResources();
    this.grid = null;

    const maxTextureSize = this.maxTextureSize();

    const lodStarted = performance.now();
    // Compositor spans draw the plan's selected exact/coarse IDs, and canonical
    // fallbacks (soft-mask contents, knockout objects) the same selection in
    // glyph order, so transparency groups never force exact glyphs.
    const textLodBuildResult = getEditorSceneTranslationHint(scene) ? null : this.textLodMode === "auto"
      ? getOrBuildTextLod(scene)
      : getCachedTextLod(scene);
    this.recordPerformanceTransition("pageSwap.textLod", performance.now() - lodStarted);
    this.textLodRuntime = textLodBuildResult
      ? new TextLodRuntime(textLodBuildResult, this.textLodMode)
      : null;
    let textLodUploadData: TextLodBuildData | null = null;
    if (this.textLodMode === "auto" && textLodBuildResult?.data) {
      const data = textLodBuildResult.data;
      const fitsGpuResources =
        canFitTextureItems(data.combinedInstanceCount, maxTextureSize) &&
        canFitTextureItems(scene.textGlyphCount + 1, maxTextureSize) &&
        canFitTextureItems(
          scene.textGlyphSegmentCount + TEXT_LOD_SOLID_GLYPH_SEGMENT_COUNT,
          maxTextureSize
        ) &&
        this.canFitTextLodStorageBuffer(scene.textInstanceCount);
      if (fitsGpuResources) {
        textLodUploadData = data;
        this.textLodGpuActive = true;
      } else {
        this.textLodRuntime?.setResourceFallback("resource-capacity");
      }
    }

    const coverage = vectorFillDrawData(scene, Math.min(maxTextureSize ** 2, 2 ** 24));
    const fillPathDims = chooseTextureDimensions(coverage.pathCount, maxTextureSize);
    // The band and cell indexes follow the segments in the same store, so the
    // texture is sized for all three. A store too large for one goes without.
    const fillStore = vectorIndexedPathStore(coverage, coverage.parts.size
      ? buildVectorFillBandIndex(coverage) : vectorFillBandIndex(scene), maxTextureSize);
    this.fillBandBase = fillStore.bandBase;
    this.fillBandEntries = fillStore.bandEntries;
    this.fillCellBase = fillStore.cellBase;
    const fillSegmentDims = chooseTextureDimensions(fillStore.texels, maxTextureSize);
    let textInstanceDims = chooseTextureDimensions(
      textLodUploadData?.combinedInstanceCount ?? scene.textInstanceCount,
      maxTextureSize
    );
    const textClipRectCount = Math.floor((scene.textClipRects?.length ?? 0) / 4);
    let textGlyphDims = chooseTextureDimensions(
      scene.textGlyphCount + (textLodUploadData ? 1 : 0) + textClipRectCount,
      maxTextureSize
    );
    let textSegmentDims = chooseTextureDimensions(
      scene.textGlyphSegmentCount + (textLodUploadData ? TEXT_LOD_SOLID_GLYPH_SEGMENT_COUNT : 0),
      maxTextureSize
    );

    this.destroyDataResources();
    this.fillCoverageMetadata = scene.fillPathCount > 0 ? coverage : null;
    this.fillDrawData = coverage;
    const vectorLodActive = this.prepareVectorLod(scene);
    const strokeRecords = this.orderedBatches?.strokeRecords ?? sceneStrokeRecords(scene);
    const segmentDims = chooseTextureDimensions(strokeRecords.count, maxTextureSize);
    let textCpuPayload: NativeTextUploadArrays;
    try {
      textCpuPayload = prepareNativeTextUploadArrays(
        scene,
        textLodUploadData,
        textInstanceDims,
        textGlyphDims,
        textSegmentDims
      );
    } catch (error) {
      if (!textLodUploadData) {
        throw error;
      }
      this.textLodRuntime?.setResourceFallback("resource-capacity");
      this.textLodGpuActive = false;
      textLodUploadData = null;
      textInstanceDims = chooseTextureDimensions(scene.textInstanceCount, maxTextureSize);
      textGlyphDims = chooseTextureDimensions(scene.textGlyphCount + textClipRectCount, maxTextureSize);
      textSegmentDims = chooseTextureDimensions(scene.textGlyphSegmentCount, maxTextureSize);
      textCpuPayload = prepareNativeTextUploadArrays(
        scene,
        null,
        textInstanceDims,
        textGlyphDims,
        textSegmentDims
      );
    }

    this.segmentTextureWidth = segmentDims.width;
    this.segmentTextureHeight = segmentDims.height;
    this.fillPathMetaTextureWidth = fillPathDims.width;
    this.fillPathMetaTextureHeight = fillPathDims.height;
    this.fillSegmentTextureWidth = fillSegmentDims.width;
    this.fillSegmentTextureHeight = fillSegmentDims.height;
    this.textInstanceTextureWidth = textInstanceDims.width;
    this.textInstanceTextureHeight = textInstanceDims.height;
    this.textGlyphMetaTextureWidth = textGlyphDims.width;
    this.textGlyphMetaTextureHeight = textGlyphDims.height;
    this.textGlyphSegmentTextureWidth = textSegmentDims.width;
    this.textGlyphSegmentTextureHeight = textSegmentDims.height;

    this.createStrokeTextures(this.segmentTextureWidth, this.segmentTextureHeight, strokeRecords);

    this.fillPathMetaTextureA = this.createFloatTexture(this.fillPathMetaTextureWidth, this.fillPathMetaTextureHeight, coverage.pathMetaA);
    this.fillPathMetaTextureB = this.createFloatTexture(this.fillPathMetaTextureWidth, this.fillPathMetaTextureHeight, coverage.pathMetaB);
    this.fillPathMetaTextureC = this.createFloatTexture(this.fillPathMetaTextureWidth, this.fillPathMetaTextureHeight, coverage.pathMetaC);
    this.fillSegmentTextureA = this.createFloatTexture(this.fillSegmentTextureWidth, this.fillSegmentTextureHeight, fillStore.dataA);
    this.fillSegmentTextureB = this.createFloatTexture(this.fillSegmentTextureWidth, this.fillSegmentTextureHeight, fillStore.dataB);

    const textUploadStarted = performance.now();
    const textInstanceTexels = this.textInstanceTextureWidth * this.textInstanceTextureHeight;
    this.textInstanceTextureA = this.createFloatTexture(
      this.textInstanceTextureWidth,
      this.textInstanceTextureHeight,
      textCpuPayload.textInstanceA
    );
    this.textInstanceTextureB = this.createFloatTexture(
      this.textInstanceTextureWidth,
      this.textInstanceTextureHeight,
      textCpuPayload.textInstanceB
    );
    this.textInstanceTextureC = this.createRgba8DataTexture(
      this.textInstanceTextureWidth,
      this.textInstanceTextureHeight,
      packNormalizedUint8TextureData(textCpuPayload.textInstanceC, textInstanceTexels)
    );
    this.textGlyphMetaTextureA = this.createFloatTexture(
      this.textGlyphMetaTextureWidth,
      this.textGlyphMetaTextureHeight,
      textCpuPayload.textGlyphMetaA
    );
    this.textGlyphMetaTextureB = this.createFloatTexture(
      this.textGlyphMetaTextureWidth,
      this.textGlyphMetaTextureHeight,
      textCpuPayload.textGlyphMetaB
    );
    this.textGlyphSegmentTextureA = this.createFloatTexture(
      this.textGlyphSegmentTextureWidth,
      this.textGlyphSegmentTextureHeight,
      textCpuPayload.textGlyphSegmentsA
    );
    this.textGlyphSegmentTextureB = this.createFloatTexture(
      this.textGlyphSegmentTextureWidth,
      this.textGlyphSegmentTextureHeight,
      textCpuPayload.textGlyphSegmentsB
    );
    const glyphRasterMetaData = new Float32Array(this.textGlyphMetaTextureWidth * this.textGlyphMetaTextureHeight * 4);
    const atlasStarted = performance.now();
    const textRasterAtlas = buildTextRasterAtlas(scene, maxTextureSize);
    this.recordPerformanceTransition("pageSwap.glyphAtlas", performance.now() - atlasStarted);
    if (textRasterAtlas) {
      glyphRasterMetaData.set(textRasterAtlas.glyphUvRects);
    }
    this.textGlyphRasterMetaTexture = this.createFloatTexture(
      this.textGlyphMetaTextureWidth,
      this.textGlyphMetaTextureHeight,
      glyphRasterMetaData
    );
    this.textRasterAtlasTexture = textRasterAtlas
      ? this.createR8Texture(textRasterAtlas.width, textRasterAtlas.height, textRasterAtlas.alpha)
      : this.createR8Texture(1, 1, new Uint8Array([0]));

    this.recordPerformanceTransition("pageSwap.textUpload", performance.now() - textUploadStarted);
    this.configurePageBackgroundResources(scene);
    this.destroyRasterLayerResources();
    if (this.rasterTextureResidency) {
      this.configureRasterLayers(scene);
    }
    this.configureGradientPaint(scene, maxTextureSize);

    // Plain ordered draws already carry IDs in the instance plan. Compositor
    // partial spans and soft masks still need exact canonical identity IDs.
    const legacySegmentCount = scene.drawRuns ? 0 : this.segmentCount;
    const identitySegmentCount = this.scenePaintVisibility.requiresCompositing ? this.segmentCount : legacySegmentCount;
    this.allSegmentIds = new Uint32Array(identitySegmentCount);
    for (let i = 0; i < identitySegmentCount; i += 1) {
      this.allSegmentIds[i] = i;
    }

    this.ensureSegmentIdBuffers(Math.max(1, identitySegmentCount));
    if (identitySegmentCount > 0) {
      this.gpuDevice.queue.writeBuffer(this.segmentIdBufferAll, 0, this.allSegmentIds);
      this.gpuDevice.queue.writeBuffer(this.segmentIdBufferVisible, 0, this.allSegmentIds);
    }
    this.ensureTextInstanceIdBuffer(this.textLodGpuActive ? this.textInstanceCount : 1);

    this.fillBindGroup = this.gpuDevice.createBindGroup({
      layout: this.fillPipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          resource: this.fillPathMetaTextureA.createView()
        },
        {
          binding: 2,
          resource: this.fillPathMetaTextureB.createView()
        },
        {
          binding: 3,
          resource: this.fillPathMetaTextureC.createView()
        },
        {
          binding: 4,
          resource: this.fillSegmentTextureA.createView()
        },
        {
          binding: 5,
          resource: this.fillSegmentTextureB.createView()
        }
      ]
    });

    this.textBindGroup = this.gpuDevice.createBindGroup({
      layout: this.textPipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          resource: this.textInstanceTextureA.createView()
        },
        {
          binding: 2,
          resource: this.textInstanceTextureB.createView()
        },
        {
          binding: 3,
          resource: this.textInstanceTextureC.createView()
        },
        {
          binding: 4,
          resource: this.textGlyphMetaTextureA.createView()
        },
        {
          binding: 5,
          resource: this.textGlyphMetaTextureB.createView()
        },
        {
          binding: 6,
          resource: this.textGlyphSegmentTextureA.createView()
        },
        {
          binding: 7,
          resource: this.textGlyphSegmentTextureB.createView()
        },
        {
          binding: 8,
          resource: this.textGlyphRasterMetaTexture.createView()
        },
        {
          binding: 9,
          resource: this.textRasterSampler
        },
        {
          binding: 10,
          resource: this.textRasterAtlasTexture.createView()
        },
        {
          binding: 11,
          resource: { buffer: this.textInstanceIdBuffer }
        }
      ]
    });

    this.refreshStrokeBindGroups();

    if (scene.drawRuns || this.visibleSegmentIds.length < legacySegmentCount) {
      this.visibleSegmentIds = new Uint32Array(legacySegmentCount);
    }

    if (scene.drawRuns || this.segmentMarks.length < legacySegmentCount) {
      this.segmentMarks = new Uint32Array(legacySegmentCount);
      this.markToken = 1;
    }

    this.visibleSegmentCount = this.segmentCount;
    this.usingAllSegments = true;

    this.uploadVectorLodLevels();
    this.grid = !vectorLodActive && !scene.drawRuns && this.segmentCount > 0 ? buildSpatialGrid(scene) : null;

    this.orderedTextLod = scene.drawRuns && textLodUploadData ? new OrderedTextLodSelection(scene, textLodUploadData) : null;
    if (this.orderedTextLod && textLodUploadData) this.orderedRunCuller?.includeTextLod(textLodUploadData);
    this.sceneStats = {
      gridWidth: this.grid?.gridWidth ?? 0,
      gridHeight: this.grid?.gridHeight ?? 0,
      gridIndexCount: this.grid?.indices.length ?? 0,
      maxCellPopulation: this.grid?.maxCellPopulation ?? 0,
      fillPathTextureWidth: this.fillPathMetaTextureWidth,
      fillPathTextureHeight: this.fillPathMetaTextureHeight,
      fillSegmentTextureWidth: this.fillSegmentTextureWidth,
      fillSegmentTextureHeight: this.fillSegmentTextureHeight,
      textureWidth: this.segmentTextureWidth,
      textureHeight: this.segmentTextureHeight,
      maxTextureSize,
      textInstanceTextureWidth: this.textInstanceTextureWidth,
      textInstanceTextureHeight: this.textInstanceTextureHeight,
      textGlyphTextureWidth: this.textGlyphMetaTextureWidth,
      textGlyphTextureHeight: this.textGlyphMetaTextureHeight,
      textSegmentTextureWidth: this.textGlyphSegmentTextureWidth,
      textSegmentTextureHeight: this.textGlyphSegmentTextureHeight
    };

    this.minZoom = 0.01;
    this.maxZoom = 8_192;
    this.hasCameraInteractionSinceSceneLoad = false;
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

    this.cameraCenterX = nextCenterX;
    this.cameraCenterY = nextCenterY;
    const resolvedZoom = clamp(nextZoom, this.minZoom, this.maxZoom);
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
    const prepared = prepareSearchHighlights(highlights);
    if (!prepared) {
      if (this.highlightOthersCount !== 0 || this.highlightCurrentCount !== 0) {
        this.highlightOthersCount = 0;
        this.highlightCurrentCount = 0;
        this.requestFrame();
      }
      return;
    }

    const otherRects =
      prepared.otherCount > 0 ? prepared.otherRects : new Float32Array(4);

    const gpuBufferUsage = (globalThis as any).GPUBufferUsage;
    let bindGroupsInvalid = false;
    if (!this.highlightOthersRectsBuffer || this.highlightOthersCapacityBytes < otherRects.byteLength) {
      this.highlightOthersRectsBuffer?.destroy();
      this.highlightOthersCapacityBytes = Math.max(otherRects.byteLength, 16 * 64);
      this.highlightOthersRectsBuffer = this.gpuDevice.createBuffer({
        size: this.highlightOthersCapacityBytes,
        usage: gpuBufferUsage.STORAGE | gpuBufferUsage.COPY_DST
      });
      bindGroupsInvalid = true;
    }
    const currentByteLength = Math.max(16, prepared.currentRects.byteLength);
    if (!this.highlightCurrentRectBuffer || this.highlightCurrentCapacityBytes < currentByteLength) {
      this.highlightCurrentRectBuffer?.destroy();
      this.highlightCurrentCapacityBytes = Math.max(currentByteLength, 16 * 64);
      this.highlightCurrentRectBuffer = this.gpuDevice.createBuffer({
        size: this.highlightCurrentCapacityBytes,
        usage: gpuBufferUsage.STORAGE | gpuBufferUsage.COPY_DST
      });
      bindGroupsInvalid = true;
    }
    this.gpuDevice.queue.writeBuffer(this.highlightOthersRectsBuffer, 0, otherRects);
    if (prepared.currentCount > 0) {
      this.gpuDevice.queue.writeBuffer(this.highlightCurrentRectBuffer, 0, prepared.currentRects);
    }

    if (bindGroupsInvalid || this.highlightOthersBindGroups.length === 0) {
      this.rebuildHighlightBindGroups();
    }

    this.highlightOthersCount = prepared.otherCount;
    this.highlightCurrentCount = prepared.currentCount;
    this.requestFrame();
  }

  private rebuildHighlightBindGroups(): void {
    const makeBindGroup = (styleIndex: number, rectsBuffer: any): any =>
      this.gpuDevice.createBindGroup({
        layout: this.highlightBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: this.highlightCameraBuffer } },
          { binding: 1, resource: { buffer: this.highlightStyleBuffers[styleIndex] } },
          { binding: 2, resource: { buffer: rectsBuffer } }
        ]
      });

    this.highlightOthersBindGroups = this.highlightOthersRectsBuffer ? [makeBindGroup(0, this.highlightOthersRectsBuffer)] : [];
    this.highlightCurrentBindGroups = this.highlightCurrentRectBuffer ? [makeBindGroup(1, this.highlightCurrentRectBuffer)] : [];
    this.highlightSelectionBindGroups = this.highlightSelectionRectsBuffer
      ? [makeBindGroup(2, this.highlightSelectionRectsBuffer)]
      : [];
  }

  setTextSelectionHighlights(rects: Float32Array | null): void {
    const count = rects ? Math.floor(rects.length / 4) : 0;
    if (!rects || count === 0) {
      if (this.highlightSelectionCount !== 0) {
        this.highlightSelectionCount = 0;
        this.requestFrame();
      }
      return;
    }

    const data = rects.length === count * 4 ? rects : rects.subarray(0, count * 4);
    const gpuBufferUsage = (globalThis as any).GPUBufferUsage;
    let bindGroupsInvalid = false;
    if (!this.highlightSelectionRectsBuffer || this.highlightSelectionCapacityBytes < data.byteLength) {
      this.highlightSelectionRectsBuffer?.destroy();
      this.highlightSelectionCapacityBytes = Math.max(data.byteLength, 16 * 64);
      this.highlightSelectionRectsBuffer = this.gpuDevice.createBuffer({
        size: this.highlightSelectionCapacityBytes,
        usage: gpuBufferUsage.STORAGE | gpuBufferUsage.COPY_DST
      });
      bindGroupsInvalid = true;
    }
    this.gpuDevice.queue.writeBuffer(this.highlightSelectionRectsBuffer, 0, data);

    if (bindGroupsInvalid || this.highlightSelectionBindGroups.length === 0) {
      this.rebuildHighlightBindGroups();
    }

    this.highlightSelectionCount = count;
    this.requestFrame();
  }

  /**
   * Draws search highlights into the presented pass with the live camera so
   * they use the same view as the scene.
   */
  private drawHighlightsIntoPass(
    pass: any,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue: number
  ): void {
    if (this.primitiveHighlights) {
      const scale = this.resolveClientToPixelScale();
      this.frameDrawCalls += this.primitiveHighlights.draw(pass, createOrthographicLocalToClip(cameraCenterX, cameraCenterY, zoomValue, viewportWidth, viewportHeight),
        1 / Math.max(zoomValue, 1e-6), Math.max(scale.x, scale.y));
    }
    if (this.highlightOthersCount === 0 && this.highlightCurrentCount === 0 && this.highlightSelectionCount === 0) {
      return;
    }

    const camera = new Float32Array(8);
    camera[0] = viewportWidth;
    camera[1] = viewportHeight;
    camera[2] = cameraCenterX;
    camera[3] = cameraCenterY;
    camera[4] = zoomValue;
    this.gpuDevice.queue.writeBuffer(this.highlightCameraBuffer, 0, camera);

    pass.setPipeline(this.highlightPipeline);
    // Selection first so the search current-match ring stays visible on top.
    if (this.highlightSelectionCount > 0 && this.highlightSelectionBindGroups.length === 1) {
      pass.setBindGroup(0, this.highlightSelectionBindGroups[0]);
      pass.draw(4, this.highlightSelectionCount, 0, 0);
      this.frameDrawCalls += 1;
    }
    if (this.highlightOthersCount > 0 && this.highlightOthersBindGroups.length === 1) {
      pass.setBindGroup(0, this.highlightOthersBindGroups[0]);
      pass.draw(4, this.highlightOthersCount, 0, 0);
      this.frameDrawCalls += 1;
    }
    if (this.highlightCurrentCount > 0 && this.highlightCurrentBindGroups.length === 1) {
      pass.setBindGroup(0, this.highlightCurrentBindGroups[0]);
      pass.draw(4, this.highlightCurrentCount, 0, 0);
      this.frameDrawCalls += 1;
    }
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

  panByPixels(deltaX: number, deltaY: number): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
      return;
    }

    this.hasCameraInteractionSinceSceneLoad = true;
    this.markInteraction();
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
    this.markInteraction();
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

  dispose(): void {
    this.retainedPipelines = null;
    this.paintCompositor?.dispose(); this.paintCompositor = null;
    this.fillCoverageMetadata = null;
    this.fillDrawData = null;
    this.destroyMixedVectorInstances();
    this.mixedVectorPipeline = null;
    this.orderedInstanceBuffer?.destroy();
    this.orderedInstanceBuffer = null;
    this.orderedBatches = null;
    this.runLookup = null;
    this.vectorClipTexture?.destroy();
    this.vectorClipHeaders = null;
    for (const buffer of this.vectorClipBuffers) buffer.destroy();
    this.vectorClipBuffers = [];
    this.vectorClipBindGroups = [];
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.rasterCompression?.dispose(); this.rasterCompression = null;
    this.primitiveHighlights?.dispose();
    this.primitiveHighlights = null;
    this.primitiveColors = null;
    this.primitiveGradientColors?.dispose();
    this.primitiveGradientColors = null;
    this.paintFolds?.dispose();
    this.performanceProfiler?.dispose();
    this.performanceProfiler = null;
    this.frameTimer?.dispose();
    this.frameTimer = null;
    this.orderedRunCuller = null;
    this.scenePaintVisibility = null;
    if (this.rafHandle !== 0) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
    this.framePendingOnGpu = false;

    this.frameListener = null;
    this.magnificationListener = null;
    this.destroyVectorMinifyResources();
    this.destroyDataResources();
    this.rasterLayerResources = [];
    this.scene = null;
    this.grid = null;
    this.sceneStats = null;

    if (this.segmentIdBufferAll) {
      this.segmentIdBufferAll.destroy();
      this.segmentIdBufferAll = null;
    }
    if (this.segmentIdBufferVisible) {
      this.segmentIdBufferVisible.destroy();
      this.segmentIdBufferVisible = null;
    }
    if (this.textInstanceIdBuffer) {
      this.textInstanceIdBuffer.destroy();
      this.textInstanceIdBuffer = null;
    }

    this.textLodRuntime?.dispose();
    this.textLodRuntime = null;
    this.orderedTextLod = null;
    this.orderedTextLodActive = false;
    this.canonicalTextLodUpload = null;
    this.textLodGpuActive = false;
    this.selectedTextInstanceCount = 0;
    this.useTextInstanceIndirection = false;

    if (this.cameraUniformBuffer) {
      this.cameraUniformBuffer.destroy();
    }
    if (this.highlightCameraBuffer) {
      this.highlightCameraBuffer.destroy();
    }
    for (const buffer of this.highlightStyleBuffers) {
      buffer.destroy();
    }
    if (this.highlightOthersRectsBuffer) {
      this.highlightOthersRectsBuffer.destroy();
      this.highlightOthersRectsBuffer = null;
    }
    if (this.highlightCurrentRectBuffer) {
      this.highlightCurrentRectBuffer.destroy();
      this.highlightCurrentRectBuffer = null;
      this.highlightCurrentCapacityBytes = 0;
    }
    if (this.highlightSelectionRectsBuffer) {
      this.highlightSelectionRectsBuffer.destroy();
      this.highlightSelectionRectsBuffer = null;
    }
    if (this.vectorCompositeUniformBuffer) {
      this.vectorCompositeUniformBuffer.destroy();
    }
    if (this.pageBackgroundTexture) {
      this.pageBackgroundTexture.destroy();
      this.pageBackgroundTexture = null;
    }
    this.pagePlaceholderUniformBuffer?.destroy();
    this.pagePlaceholderUniformBuffer = null;
    releaseOwnedWebGpuDevice(this.gpuDevice, this.gpuContext);
  }

  private configureContext(): void {
    this.gpuContext.configure({
      device: this.gpuDevice,
      format: this.presentationFormat,
      alphaMode: "opaque",
      usage: 0x10 | 0x04 // RENDER_ATTACHMENT | TEXTURE_BINDING (compositor backdrop)
    });
  }

  private createPipeline(
    shaderSource: string,
    vertexEntry: string,
    fragmentEntry: string,
    layout: any,
    premultipliedColor = false,
    multiplyPass?: 0 | 1,
    vertices?: any[]
  ): any {
    const shaderModule = this.gpuDevice.createShaderModule({ code: shaderSource });
    const colorSrcFactor = premultipliedColor ? "one" : "src-alpha";
    const pipeline = this.gpuDevice.createRenderPipeline({
      layout,
      vertex: {
        module: shaderModule,
        entryPoint: vertexEntry,
        ...(vertices ? { buffers: vertices } : {})
      },
      fragment: {
        module: shaderModule,
        entryPoint: fragmentEntry,
        targets: [
          {
            format: this.presentationFormat,
            blend: multiplyPass === undefined ? {
              color: {
                srcFactor: colorSrcFactor,
                dstFactor: "one-minus-src-alpha",
                operation: "add"
              },
              alpha: {
                srcFactor: "one",
                dstFactor: "one-minus-src-alpha",
                operation: "add"
              }
            } : multiplyBlendState(multiplyPass)
          }
        ]
      },
      primitive: {
        topology: vertices?.some(buffer => buffer.stepMode !== "instance") ? "triangle-list" : "triangle-strip"
      }
    });
    if (multiplyPass === undefined) this.multiplyPipelineFactories.set(pipeline, () => {
      const source = premultipliedColor ? shaderSource : multiplyFragmentWgsl(shaderSource);
      return [this.createPipeline(source, vertexEntry, fragmentEntry, layout, true, 0, vertices),
        this.createPipeline(source, vertexEntry, fragmentEntry, layout, true, 1, vertices)];
    });
    this.paintPipelineRecipes.set(pipeline, { shaderSource, vertexEntry, fragmentEntry, layout, premultipliedColor, multiplyPass, vertices });
    return pipeline;
  }

  private getPaintShapePipeline(pipeline: any): any {
    let shape = this.shapePipelines.get(pipeline);
    if (shape) return shape;
    const recipe = this.paintPipelineRecipes.get(pipeline);
    if (!recipe) return pipeline;
    shape = this.createPipeline(pdfShapeCoverageWgsl(recipe.shaderSource), recipe.vertexEntry, recipe.fragmentEntry,
      recipe.layout, recipe.premultipliedColor, undefined, recipe.vertices);
    this.shapePipelines.set(pipeline, shape);
    return shape;
  }

  private multiplyPipeline(pipeline: any, pass: 0 | 1): any {
    let pair = this.multiplyPipelines.get(pipeline);
    if (!pair) {
      pair = this.multiplyPipelineFactories.get(pipeline)!();
      this.multiplyPipelines.set(pipeline, pair);
    }
    return pair[pass];
  }

  private maxTextureSize(): number {
    const maxTextureSize = Number(this.gpuDevice?.limits?.maxTextureDimension2D);
    if (Number.isFinite(maxTextureSize) && maxTextureSize >= 1) {
      return Math.floor(maxTextureSize);
    }
    return 8192;
  }

  private ensureSegmentIdBuffers(segmentCapacity: number): void {
    const nextBytes = Math.max(1, segmentCapacity) * 4;

    if (this.segmentIdBufferAll) {
      this.segmentIdBufferAll.destroy();
      this.segmentIdBufferAll = null;
    }

    if (this.segmentIdBufferVisible) {
      this.segmentIdBufferVisible.destroy();
      this.segmentIdBufferVisible = null;
    }

    this.segmentIdBufferAll = this.createSegmentIdStorageBuffer(nextBytes);
    this.segmentIdBufferVisible = this.createSegmentIdStorageBuffer(nextBytes);
  }

  private canFitTextLodStorageBuffer(instanceCapacity: number): boolean {
    const requiredBytes = Math.max(1, instanceCapacity) * 4;
    const storageLimit = Number(this.gpuDevice?.limits?.maxStorageBufferBindingSize);
    const bufferLimit = Number(this.gpuDevice?.limits?.maxBufferSize);
    return (!Number.isFinite(storageLimit) || requiredBytes <= storageLimit) &&
      (!Number.isFinite(bufferLimit) || requiredBytes <= bufferLimit);
  }

  private ensureTextInstanceIdBuffer(instanceCapacity: number): void {
    this.textInstanceIdBuffer?.destroy();
    this.textInstanceIdBuffer = this.createSegmentIdStorageBuffer(Math.max(1, instanceCapacity), false);
  }

  private createSegmentIdStorageBuffer(byteSizeOrCapacity: number, sizeIsBytes = true): any {
    const gpuBufferUsage = (globalThis as any).GPUBufferUsage;
    const size = sizeIsBytes ? byteSizeOrCapacity : Math.max(1, byteSizeOrCapacity) * 4;
    return this.gpuDevice.createBuffer({
      size: Math.max(4, size),
      usage: gpuBufferUsage.STORAGE | gpuBufferUsage.COPY_DST
    });
  }

  requestFrame(): void {
    if (this.externalFrameDriver) {
      this.externalFramePending = true;
      return;
    }

    if (this.rafHandle !== 0) {
      return;
    }
    // WebGPU submission never blocks, so an animation-frame loop can queue
    // frames faster than the GPU finishes them: input then lags behind the
    // queue and the frame listener counts callbacks, not finished frames.
    // A frame therefore starts only while at most the one before it is still
    // on the GPU. Its encoding overlaps that frame's GPU work, as WebGL's
    // does, without a backlog: while the GPU keeps up with the display the
    // previous frame is done before this one is submitted, and while it
    // cannot, this frame waits only for the rest of that one. Waiting for the
    // previous frame's completion instead kept encoding from ever overlapping
    // GPU work, and a 1.7 ms encode plus a 3 ms GPU frame then presented
    // only every third 240 Hz vsync.
    if (this.gpuFramesInFlight >= MAX_GPU_FRAMES_IN_FLIGHT) {
      this.framePendingOnGpu = true;
      return;
    }

    this.rafHandle = requestAnimationFrame((timestamp) => {
      this.rafHandle = 0;
      // This frame counts as in flight while it renders, so a request made
      // meanwhile, such as continuing a camera animation, waits once the
      // previous frame is still on the GPU too.
      this.gpuFramesInFlight++;
      try {
        this.render(timestamp);
      } finally {
        this.waitForGpuFrame();
      }
    });
  }

  private waitForGpuFrame(): void {
    const finished = (): void => {
      this.gpuFramesInFlight = Math.max(0, this.gpuFramesInFlight - 1);
      if (!this.framePendingOnGpu || this.isDisposed) {
        return;
      }
      this.framePendingOnGpu = false;
      this.requestFrame();
    };
    const queue = this.gpuDevice?.queue;
    if (this.isDisposed || typeof queue?.onSubmittedWorkDone !== "function") {
      finished();
      return;
    }
    queue.onSubmittedWorkDone().then(finished, finished);
  }

  /** Opt-in diagnostics, as in the WebGL renderer; allocates nothing until requested by the host. */
  getPerformanceProfiler(): RenderPerformanceProfiler {
    this.frameTimer ??= new WebGpuFrameTimer(this.gpuDevice);
    return this.performanceProfiler ??= new RenderPerformanceProfiler({ gpuTimer: this.frameTimer });
  }

  /** A command encoder whose render passes a sampled capture frame times. */
  private createFrameEncoder(): any {
    const encoder = this.gpuDevice.createCommandEncoder();
    return this.frameTimer?.instrument(encoder) ?? encoder;
  }

  private render(timestamp: number = performance.now()): void {
    const profile = this.performanceProfiler?.enabled ? this.performanceProfiler : null;
    profile?.beginFrame(timestamp);
    try { this.renderFrame(timestamp, profile); }
    finally {
      profile?.add("drawCalls", this.frameDrawCalls);
      profile?.endFrame();
    }
  }

  private renderFrame(timestamp: number, profile: RenderPerformanceProfiler | null): void {
    this.frameDrawCalls = 0;
    this.paintFolds?.beginFrame();
    profile?.setFrameContext({ cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom,
      viewportWidth: this.canvas.width, viewportHeight: this.canvas.height, unitsPerPixel: 1 / Math.max(this.zoom, 1e-6) });
    const isCameraAnimating = this.updateCameraWithDamping(timestamp);
    this.notifyMagnification(this.zoom);
    this.updatePanReleaseVelocitySample(timestamp);
    this.updateRasterResolution();
    if (
      !this.scene ||
      (this.segmentCount === 0 &&
        this.fillPathCount === 0 &&
        this.textInstanceCount === 0 &&
        (this.gradientData?.gradientFillPathCount ?? 0) === 0 &&
        (this.gradientData?.gradientStrokeRunCount ?? 0) === 0 &&
        this.rasterLayerResources.length === 0 &&
        this.pageBackgroundResources.length === 0)
    ) {
      this.clearToScreen();
      this.capturePresentedFrameState();
      this.frameListener?.({
        drawCalls: this.frameDrawCalls,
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

    if (!this.hasNativeRenderingEnabled()) {
      this.capturePresentedFrameState();
      this.frameListener?.({
        drawCalls: this.frameDrawCalls,
        renderedSegments: 0,
        totalSegments: this.segmentCount,
        usedCulling: false,
        zoom: this.zoom
      });
      if (isCameraAnimating) {
        this.requestFrame();
      }
      return;
    }

    profile?.beginSection("drawSubmission");
    try {
      this.renderDirectToScreen();
    } finally { profile?.endSection("drawSubmission"); }
    this.capturePresentedFrameState();

    if (isCameraAnimating || (this.scene?.pendingPagePreviews && this.rasterRenderingEnabled && this.pageBackgroundColor[3] > 0 && pagePlaceholderAnimationEnabled() &&
      hasVisiblePagePlaceholders(this.scene, { ...this.getViewState(), width: this.canvas.width, height: this.canvas.height }))) {
      this.requestFrame();
    }
  }

  private hasNativeRenderingEnabled(): boolean {
    return (
      this.rasterRenderingEnabled ||
      this.fillRenderingEnabled ||
      this.strokeRenderingEnabled ||
      this.textRenderingEnabled
    );
  }

  private capturePresentedFrameState(): void {
    this.presentedCameraCenterX = this.cameraCenterX;
    this.presentedCameraCenterY = this.cameraCenterY;
    this.presentedZoom = this.zoom;
    this.presentedFrameSerial += 1;
  }

  private isTextHeavyStrokeFreeScene(): boolean {
    return isNativeTextHeavyStrokeFreeScene(this.textInstanceCount, this.segmentCount);
  }

  private renderDirectToScreen(): void {
    let useVectorMinify = this.shouldUseVectorMinifyPath() && this.ensureVectorMinifyResources();
    if (this.vectorLodRuntime) {
      useVectorMinify = false;
    }

    if (this.needsVisibleSetUpdate) {
      if (useVectorMinify) {
        const effectiveZoom = this.computeVectorMinifyZoom(this.vectorMinifyWidth, this.vectorMinifyHeight);
        this.updateStrokeVisibleSet(
          this.cameraCenterX,
          this.cameraCenterY,
          this.vectorMinifyWidth,
          this.vectorMinifyHeight,
          effectiveZoom
        );
      } else {
        this.updateStrokeVisibleSet(this.cameraCenterX, this.cameraCenterY, this.canvas.width, this.canvas.height, this.zoom);
      }
      this.needsVisibleSetUpdate = false;
    }

    if (useVectorMinify) {
      const minifyPlan = this.getOrderedGradientMinifyPlan();
      const renderedSegments = this.renderVectorLayerIntoMinifyTarget(
        this.vectorMinifyWidth,
        this.vectorMinifyHeight,
        this.cameraCenterX,
        this.cameraCenterY,
        minifyPlan.includeGradientPaint
      );

      const view = this.gpuContext.getCurrentTexture().createView();
      const encoder = this.createFrameEncoder();
      const pass = beginPdfManagedRenderPass(encoder, {
        label: "frame",
        colorAttachments: [
          {
            view,
            clearValue: CLEAR_COLOR,
            loadOp: "clear",
            storeOp: "store"
          }
        ]
      });

      this.updateCameraUniforms(this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY, this.zoom, false);
      if (minifyPlan.splitOrderedGradientPrefix) {
        // Keep the raster/native-gradient prefix in exact PDF order and only
        // supersample the ordinary vector suffix. Extraction guarantees
        // accepted native gradient paints precede ordinary vector content.
        this.drawOrderedGradientPaintIntoPass(pass);
      } else {
        this.drawRasterContentIntoPass(pass);
      }
      this.drawVectorMinifyCompositeIntoPass(pass, this.canvas.width, this.canvas.height);
      this.drawHighlightsIntoPass(pass, this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY, this.zoom);

      pass.end();
      this.gpuDevice.queue.submit([encoder.finish()]);

      this.frameListener?.({
        drawCalls: this.frameDrawCalls,
        renderedSegments,
        totalSegments: this.segmentCount,
        redundantSegments: this.getRedundantSegmentCount(),
        paintOrderApproximated: this.isPaintOrderApproximated(),
        usedCulling: this.scene?.drawRuns ? this.orderedRunsCulled : !this.usingAllSegments,
        zoom: this.zoom
      });
      return;
    }

    const view = this.gpuContext.getCurrentTexture().createView();
    const encoder = this.createFrameEncoder();
    const pass = beginPdfManagedRenderPass(encoder, {
      label: "frame",
      colorAttachments: [
        {
          view,
          clearValue: CLEAR_COLOR,
          loadOp: "clear",
          storeOp: "store"
        }
      ]
    });

    const renderedSegments = this.drawSceneIntoPass(pass, this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY);
    this.drawHighlightsIntoPass(pass, this.canvas.width, this.canvas.height, this.cameraCenterX, this.cameraCenterY, this.zoom);

    pass.end();
    this.gpuDevice.queue.submit([encoder.finish()]);

    this.frameListener?.({
      drawCalls: this.frameDrawCalls,
      renderedSegments,
      totalSegments: this.segmentCount,
      redundantSegments: this.getRedundantSegmentCount(),
      paintOrderApproximated: this.isPaintOrderApproximated(),
      usedCulling: this.scene?.drawRuns ? this.orderedRunsCulled : !this.usingAllSegments,
      zoom: this.zoom
    });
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

  private renderVectorLayerIntoMinifyTarget(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    includeGradientPaint: boolean
  ): number {
    if (!this.vectorMinifyTexture) {
      return 0;
    }

    const effectiveZoom = this.computeVectorMinifyZoom(viewportWidth, viewportHeight);
    const encoder = this.createFrameEncoder();
    const pass = beginPdfManagedRenderPass(encoder, {
      label: "minify",
      colorAttachments: [
        {
          view: this.vectorMinifyTexture.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store"
        }
      ]
    });

    this.updateCameraUniforms(
      viewportWidth,
      viewportHeight,
      cameraCenterX,
      cameraCenterY,
      effectiveZoom,
      true,
      {
        viewportWidth: this.canvas.width,
        viewportHeight: this.canvas.height,
        cameraCenterX,
        cameraCenterY,
        zoom: this.zoom
      }
    );
    if (includeGradientPaint) {
      this.drawOrderedGradientVectorsIntoPass(pass);
    }
    const renderedSegments = this.drawVectorContentIntoPass(pass);
    pass.end();
    this.gpuDevice.queue.submit([encoder.finish()]);
    return renderedSegments;
  }

  private drawVectorMinifyCompositeIntoPass(pass: any, viewportWidth: number, viewportHeight: number): void {
    if (!this.vectorCompositeBindGroup || !this.vectorMinifyTexture) {
      return;
    }

    this.updateVectorCompositeUniforms(viewportWidth, viewportHeight);
    pass.setPipeline(this.vectorCompositePipeline);
    pass.setBindGroup(0, this.vectorCompositeBindGroup);
    pass.draw(4, 1, 0, 0);
    this.frameDrawCalls += 1;
  }

  private drawSceneIntoPass(
    pass: any,
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number
  ): number {
    this.updateCameraUniforms(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY);
    if (this.scene?.drawRuns) {
      this.orderedCullingBounds = vectorViewBounds(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, this.zoom);
      return this.drawSourceOrderedContentIntoPass(pass);
    }
    this.drawOrderedGradientPaintIntoPass(pass);
    return this.drawVectorContentIntoPass(pass);
  }

  private drawPageBackgroundContentIntoPass(pass: any): void {
    if (!this.rasterRenderingEnabled || this.pageBackgroundResources.length === 0) {
      return;
    }
    this.updateVisiblePageBackgrounds();
    if (this.pageBackgroundVisibleCount === 0) return;
    pass.setPipeline(this.pageBackgroundPipeline);
    if (this.scene?.pendingPagePreviews?.some(Boolean)) {
      this.gpuDevice.queue.writeBuffer(this.pagePlaceholderUniformBuffer, 0, Float32Array.of(pagePlaceholderTime(), 0, 0, 0));
    }
    this.bindVectorClip(pass);
    for (const batch of this.pageBackgroundResources) {
      if (batch.count === 0) break;
      pass.setBindGroup(0, batch.bindGroup);
      pass.draw(4, batch.count, 0, 0);
      this.frameDrawCalls += 1;
      if (this.performanceProfiler?.enabled) {
        this.performanceProfiler.add("pageBackgroundBatches");
        this.performanceProfiler.add("pageBackgroundInstances", batch.count);
      }
    }
  }

  /**
   * Like native WebGL, draws only the pages near the frame's view. Camera
   * motion reuses the uploaded rectangles until the visible page IDs change.
   * Pages are drawn once per frame, in its single submission, so one upload
   * serves every pass of the frame.
   */
  private updateVisiblePageBackgrounds(): void {
    const instances = this.pageBackgroundInstances, pageCount = instances.length / 8;
    const zoom = Math.max(this.zoom, 1e-6);
    const margin = Math.max((16 + this.minimumStrokeWidthPx * 0.5) / zoom, (this.scene?.maxHalfWidth ?? 0) * 2);
    const halfWidth = this.canvas.width / (2 * zoom) + margin, halfHeight = this.canvas.height / (2 * zoom) + margin;
    const minX = this.cameraCenterX - halfWidth, maxX = this.cameraCenterX + halfWidth;
    const minY = this.cameraCenterY - halfHeight, maxY = this.cameraCenterY + halfHeight;
    const visible = this.pageBackgroundVisiblePages, previousCount = this.pageBackgroundVisibleCount;
    let count = 0, changed = false;
    for (let page = 0; page < pageCount; page++) {
      const x = instances[page * 8], y = instances[page * 8 + 1];
      if (x > maxX || y > maxY || x + instances[page * 8 + 2] < minX || y + instances[page * 8 + 3] < minY) continue;
      if (count >= previousCount || visible[count] !== page) { visible[count] = page; changed = true; }
      count++;
    }
    if (!changed && count === previousCount) return;
    const chunkPages = this.pageBackgroundChunkPages;
    const packed = new Float32Array(Math.min(count, chunkPages) * 8);
    this.pageBackgroundResources.forEach((batch, chunk) => {
      batch.count = Math.min(Math.max(count - chunk * chunkPages, 0), chunkPages);
      for (let i = 0; i < batch.count; i++) {
        const page = visible[chunk * chunkPages + i];
        packed.set(instances.subarray(page * 8, page * 8 + 8), i * 8);
      }
      // writeBuffer copies at call time, so the chunks can share one staging array.
      if (batch.count > 0) this.gpuDevice.queue.writeBuffer(batch.instanceBuffer, 0, packed.subarray(0, batch.count * 8));
    });
    this.pageBackgroundVisibleCount = count;
  }

  private drawOrderedGradientPaintIntoPass(pass: any): void {
    this.drawPageBackgroundContentIntoPass(pass);
    for (const command of this.orderedGradientPaintCommands) {
      if (command.kind === "raster") {
        if (!this.rasterRenderingEnabled) {
          continue;
        }
        const resource = this.rasterLayerResources[command.index];
        if (resource) {
          pass.setPipeline(this.rasterPipeline);
          this.bindVectorClip(pass);
          this.drawRasterLayerResource(pass, resource);
        }
      } else if (command.kind === "gradient-fill") {
        if (this.fillRenderingEnabled) {
          this.drawGradientFillIntoPass(pass, command.index);
        }
      } else if (this.strokeRenderingEnabled) {
        this.drawGradientStrokeIntoPass(pass, command.index);
      }
    }
  }

  private drawOrderedGradientVectorsIntoPass(pass: any): void {
    for (const command of this.orderedGradientPaintCommands) {
      if (command.kind === "gradient-fill" && this.fillRenderingEnabled) {
        this.drawGradientFillIntoPass(pass, command.index);
      } else if (command.kind === "gradient-stroke" && this.strokeRenderingEnabled) {
        this.drawGradientStrokeIntoPass(pass, command.index);
      }
    }
  }

  private drawGradientFillIntoPass(pass: any, pathIndex: number): void {
    const data = this.gradientData;
    if (!data || !this.gradientFillBindGroup || pathIndex < 0 || pathIndex >= data.gradientFillPathCount) {
      return;
    }
    const meshCount = this.gradientMeshRanges?.[pathIndex * 2 + 1] ?? 0;
    pass.setPipeline(meshCount ? this.gradientMeshPipeline : this.gradientFillPipeline);
    this.bindVectorClip(pass);
    pass.setBindGroup(0, this.gradientFillBindGroup);
    this.primitiveGradientColors ??= new WebGpuPrimitiveGradientColors(this.gpuDevice, this.primitiveGradientLayout);
    pass.setBindGroup(2, this.primitiveGradientColors.bindGroup("gradient-fill", pathIndex));
    if (!meshCount) this.paintFolds?.bind(pass, 3);
    if (meshCount) {
      pass.setVertexBuffer(0, this.gradientMeshBuffer);
      pass.draw(meshCount, 1, this.gradientMeshRanges[pathIndex * 2], pathIndex);
    } else pass.draw(4, 1, pathIndex * 4, 0);
    this.frameDrawCalls += 1;
  }

  private drawGradientStrokeIntoPass(pass: any, runIndex: number): void {
    const data = this.gradientData;
    if (!data || !this.gradientStrokeBindGroup || runIndex < 0 || runIndex >= data.gradientStrokeRunCount) {
      return;
    }
    const segmentCount = Math.max(0, Math.trunc(data.gradientStrokeRunMetaA[runIndex * 4 + 1] ?? 0));
    if (segmentCount === 0) {
      return;
    }
    pass.setPipeline(this.gradientStrokePipeline);
    this.bindVectorClip(pass);
    pass.setBindGroup(0, this.gradientStrokeBindGroup);
    this.primitiveGradientColors ??= new WebGpuPrimitiveGradientColors(this.gpuDevice, this.primitiveGradientLayout);
    pass.setBindGroup(2, this.primitiveGradientColors.bindGroup("gradient-stroke", runIndex));
    pass.draw(4, segmentCount, runIndex * 4, 0);
    this.frameDrawCalls += 1;
  }

  private drawRasterContentIntoPass(pass: any): void {
    if (!this.rasterRenderingEnabled) {
      return;
    }

    this.drawPageBackgroundContentIntoPass(pass);

    if (this.rasterLayerResources.length > 0) {
      pass.setPipeline(this.rasterPipeline);
      this.bindVectorClip(pass);
      for (const command of this.orderedGradientPaintCommands) {
        if (command.kind !== "raster") {
          continue;
        }
        const layer = this.rasterLayerResources[command.index];
        if (layer) {
          this.drawRasterLayerResource(pass, layer);
        }
      }
    }
  }

  /** Tiles of one image never overlap, so each draws with the image's pipeline and clip. */
  private drawRasterLayerResource(pass: any, resource: WebGpuRasterLayerResource, multiplyPass?: 0 | 1): void {
    const pipeline = resource.repeatBuffer ? this.getRasterRepeatPipeline() : this.rasterPipeline;
    pass.setPipeline(multiplyPass === undefined ? pipeline : this.multiplyPipeline(pipeline, multiplyPass));
    const extraRepeats = resource.extraRepeatBuffers;
    const firstCount = (resource.repeatCount ?? 1) - (extraRepeats?.reduce((sum, chunk) => sum + chunk.count, 0) ?? 0);
    const drawTile = (tile: WebGpuRasterTileResource): void => {
      pass.setBindGroup(0, tile.bindGroup);
      if (resource.repeatBuffer) pass.setVertexBuffer(0, resource.repeatBuffer);
      pass.draw(4, firstCount, 0, 0);
      this.frameDrawCalls += 1;
      for (const chunk of extraRepeats ?? []) {
        pass.setVertexBuffer(0, chunk.buffer);
        pass.draw(4, chunk.count, 0, 0);
        this.frameDrawCalls += 1;
      }
    };
    drawTile(resource);
    for (const tile of resource.extraTiles ?? []) drawTile(tile);
  }

  private getRasterRepeatPipeline(): any {
    return this.rasterRepeatPipeline ??= this.createPipeline(RASTER_REPEAT_SHADER_SOURCE, "vsMain", "fsMain",
      this.paintPipelineRecipes.get(this.rasterPipeline)!.layout, true, undefined, RASTER_REPEAT_VERTEX_LAYOUT);
  }

  private uploadVectorClips(scene: VectorScene): void {
    this.vectorClipTexture?.destroy();
    for (const buffer of this.vectorClipBuffers) buffer.destroy();
    this.vectorClipBuffers = [];
    this.vectorClipBindGroups = [];
    // Optional spatial indices accelerate exact clipping at any zoom.
    const maxSize = this.maxTextureSize();
    const data = packVectorClips(scene.clipPaths, Math.min(MAX_VECTOR_CLIP_TEXELS, maxSize ** 2), { cells: true,
      exclusive: getEditorSceneTranslationHint(scene)?.changedClips?.length ? new Set(getEditorSceneTranslationHint(scene)!.changedClips) : undefined });
    const dims = chooseTextureDimensions(data.length / 4, maxSize);
    this.vectorClipTextureWidth = dims.width; this.vectorClipHeaders = data.slice(0, (scene.clipPaths?.length ?? 0) * 4);
    this.vectorClipTexture = this.createFloatTexture(dims.width, dims.height, data);
    const usage = (globalThis as any).GPUBufferUsage;
    this.vectorClipBounds = vectorClipChainBounds(scene.clipPaths);
    for (let index = -2; index < (scene.clipPaths?.length ?? 0); index++) {
      const buffer = this.gpuDevice.createBuffer({ size: 32, usage: usage.UNIFORM | usage.COPY_DST });
      const bounds = index >= 0 ? this.vectorClipBounds.subarray(index * 4, index * 4 + 4) : UNBOUNDED_VECTOR_CLIP_BOUNDS;
      this.gpuDevice.queue.writeBuffer(buffer, 0, new Float32Array([index, 0, 0, 0, ...bounds]));
      this.vectorClipBuffers.push(buffer);
    }
    this.refreshVectorClipBindGroups();
    this.vectorClipIndex = -1;
  }

  private refreshVectorClipBindGroups(): void {
    const view = this.vectorClipTexture.createView();
    this.vectorClipBindGroups = this.vectorClipBuffers.map(buffer => this.gpuDevice.createBindGroup({
      layout: this.vectorClipBindGroupLayout, entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: { buffer } },
        { binding: 2, resource: { buffer: this.orderedInstanceBuffer } }
      ]
    }));
  }

  private growOrderedInstanceBuffer(byteLength: number): void {
    if (byteLength > this.orderedInstanceCapacityBytes) {
      const usage = (globalThis as any).GPUBufferUsage;
      this.orderedInstanceBuffer?.destroy();
      this.orderedInstanceCapacityBytes = Math.max(8, byteLength);
      this.orderedInstanceBuffer = this.gpuDevice.createBuffer({
        size: this.orderedInstanceCapacityBytes, usage: usage.STORAGE | usage.COPY_DST
      });
      this.refreshVectorClipBindGroups();
    }
  }

  private bindVectorClip(pass: any): void {
    pass.setBindGroup(1, this.vectorClipBindGroups[this.vectorClipIndex + 2]);
  }

  /** Compile only when a visible ordered range can use both vector kinds. */
  private prepareMixedVectorPipeline(): void {
    if (this.mixedVectorPipeline || this.mixedVectorPipelinePending || this.mixedVectorBatchingUnavailable) return;
    const device = this.gpuDevice, limits = device.limits;
    if ((limits?.maxSampledTexturesPerShaderStage ?? 16) < Math.max(MIXED_VECTOR_WGPU_VERTEX_TEXTURES, MIXED_VECTOR_WGPU_FRAGMENT_TEXTURES) ||
        (limits?.maxInterStageShaderVariables ?? 16) < MIXED_VECTOR_WGPU_VARYING_VARIABLES ||
        (limits?.maxInterStageShaderComponents ?? 60) < MIXED_VECTOR_WGPU_VARYING_COMPONENTS ||
        typeof device.createRenderPipelineAsync !== "function") {
      this.mixedVectorBatchingUnavailable = true;
      console.warn("[HEPR] Mixed WebGPU vector batching is unavailable on this device; using separate vector draws.");
      return;
    }
    this.mixedVectorPipelinePending = true;
    let pipelinePromise: Promise<any>, validationPromise: Promise<any>;
    const scoped = typeof device.pushErrorScope === "function";
    if (scoped) device.pushErrorScope("validation");
    try {
      const stage = (globalThis as any).GPUShaderStage;
      this.mixedVectorBindGroupLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: stage.VERTEX | stage.FRAGMENT,
          buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES } },
        ...Array.from({ length: 9 }, (_, index) => ({ binding: index + 1,
          visibility: index >= 7 ? stage.FRAGMENT : stage.VERTEX,
          texture: { sampleType: "unfilterable-float" } }))
      ] });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [this.mixedVectorBindGroupLayout, this.vectorClipBindGroupLayout] });
      const module = device.createShaderModule({ code: buildNativeWebGpuMixedVectorShader(STROKE_SHADER_SOURCE, FILL_SHADER_SOURCE) });
      pipelinePromise = device.createRenderPipelineAsync({ layout,
        vertex: { module, entryPoint: "vsMain" },
        fragment: { module, entryPoint: "fsMain", targets: [{ format: this.presentationFormat, blend: {
          color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
        } }] }, primitive: { topology: "triangle-strip" }
      });
    } catch (error) {
      pipelinePromise = Promise.reject(error);
    } finally {
      validationPromise = scoped ? device.popErrorScope() : Promise.resolve(null);
    }
    void Promise.all([pipelinePromise, validationPromise]).then(([pipeline, validation]) => {
      if (validation) throw validation;
      if (!this.isDisposed) { this.mixedVectorPipeline = pipeline; this.requestFrame(); }
    }).catch(error => {
      if (!this.isDisposed) {
        this.mixedVectorBatchingUnavailable = true;
        console.warn("[HEPR] Mixed WebGPU vector batching could not initialize; using separate vector draws.", error);
      }
    }).finally(() => { this.mixedVectorPipelinePending = false; });
  }

  private prepareMixedVectorBatches(plan: VectorOrderedBatches): MixedVectorBatches | null {
    let batches: MixedVectorBatches;
    try {
      batches = this.mixedVectorBatches ??= new MixedVectorBatches();
      batches.update(plan);
    } catch (error) {
      this.destroyMixedVectorInstances();
      this.mixedVectorBatchingUnavailable = true;
      console.warn("[HEPR] Mixed WebGPU vector batching could not prepare its instance store; using separate vector draws.", error);
      return null;
    }
    if (!batches.instanceCount) return null;
    this.prepareMixedVectorPipeline();
    if (!this.mixedVectorPipeline || this.mixedVectorResourceValidationPending) return null;
    const bytes = batches.instanceCount * 12;
    if (bytes > (this.gpuDevice.limits?.maxStorageBufferBindingSize ?? Infinity) ||
        bytes > (this.gpuDevice.limits?.maxBufferSize ?? Infinity)) {
      if (!this.mixedVectorStorageLimitReported) {
        this.mixedVectorStorageLimitReported = true;
        console.warn("[HEPR] Mixed WebGPU vector instances exceed this device's buffer limits; using separate vector draws.");
      }
      return null;
    }
    const textures = [this.segmentTextureA, this.segmentTextureB, this.segmentTextureC, this.segmentTextureD,
      this.fillPathMetaTextureA, this.fillPathMetaTextureB, this.fillPathMetaTextureC,
      this.fillSegmentTextureA, this.fillSegmentTextureB, this.vectorClipTexture];
    const texturesChanged = textures.some((texture, index) => texture !== this.mixedVectorTextures[index]);
    const validateResources = typeof this.gpuDevice.pushErrorScope === "function" &&
      (bytes > this.mixedVectorInstanceCapacityBytes || texturesChanged || !this.mixedVectorBindGroup || !this.mixedVectorClipBindGroup);
    const epoch = this.mixedVectorResourceEpoch;
    if (validateResources) {
      this.mixedVectorResourceValidationPending = true;
      this.gpuDevice.pushErrorScope("out-of-memory");
      this.gpuDevice.pushErrorScope("validation");
    }
    try {
      if (bytes > this.mixedVectorInstanceCapacityBytes) {
        const usage = (globalThis as any).GPUBufferUsage;
        const buffer = this.gpuDevice.createBuffer({ size: bytes, usage: usage.STORAGE | usage.COPY_DST });
        this.mixedVectorInstanceBuffer?.destroy();
        this.mixedVectorInstanceBuffer = buffer;
        this.mixedVectorInstanceCapacityBytes = bytes;
        this.mixedVectorClipBindGroup = null;
        this.mixedVectorUploadedRevision = -1;
      }
      if (this.mixedVectorUploadedRevision !== batches.revision) {
        this.gpuDevice.queue.writeBuffer(this.mixedVectorInstanceBuffer, 0,
          batches.uintInstances.subarray(0, batches.instanceCount * 3));
        this.mixedVectorUploadedRevision = batches.revision;
        this.performanceProfiler?.add("mixedVectorInstanceUploadBytes", bytes);
      }
      if (texturesChanged) {
        this.mixedVectorBindGroup = null;
        this.mixedVectorClipBindGroup = null;
        this.mixedVectorTextures = textures;
      }
      this.mixedVectorBindGroup ??= this.gpuDevice.createBindGroup({ layout: this.mixedVectorBindGroupLayout, entries: [
        { binding: 0, resource: { buffer: this.cameraUniformBuffer } },
        ...textures.slice(0, 9).map((texture, index) => ({ binding: index + 1, resource: texture.createView() }))
      ] });
      this.mixedVectorClipBindGroup ??= this.gpuDevice.createBindGroup({ layout: this.vectorClipBindGroupLayout, entries: [
        { binding: 0, resource: this.vectorClipTexture.createView() },
        { binding: 1, resource: { buffer: this.vectorClipBuffers[0] } },
        { binding: 2, resource: { buffer: this.mixedVectorInstanceBuffer } }
      ] });
      return validateResources ? null : batches;
    } catch (error) {
      this.destroyMixedVectorInstances();
      this.mixedVectorBatchingUnavailable = true;
      console.warn("[HEPR] Mixed WebGPU vector batching could not allocate its instance store; using separate vector draws.", error);
      return null;
    } finally {
      if (validateResources) {
        const validation = this.gpuDevice.popErrorScope(), memory = this.gpuDevice.popErrorScope();
        void Promise.all([validation, memory]).then(errors => {
          if (this.isDisposed || epoch !== this.mixedVectorResourceEpoch) return;
          const error = errors.find(Boolean);
          if (error) {
            this.destroyMixedVectorInstances();
            this.mixedVectorBatchingUnavailable = true;
            console.warn("[HEPR] Mixed WebGPU vector resources failed validation; using separate vector draws.", error);
          } else this.mixedVectorResourceValidationPending = false;
          this.requestFrame();
        }).catch(error => {
          if (this.isDisposed || epoch !== this.mixedVectorResourceEpoch) return;
          this.destroyMixedVectorInstances();
          this.mixedVectorBatchingUnavailable = true;
          console.warn("[HEPR] Mixed WebGPU vector resources failed validation; using separate vector draws.", error);
          this.requestFrame();
        });
      }
    }
  }

  private destroyMixedVectorInstances(): void {
    this.mixedVectorResourceEpoch++;
    this.mixedVectorResourceValidationPending = false;
    this.mixedVectorInstanceBuffer?.destroy();
    this.mixedVectorInstanceBuffer = null;
    this.mixedVectorInstanceCapacityBytes = 0;
    this.mixedVectorUploadedRevision = -1;
    this.mixedVectorBatches = null;
    this.mixedVectorBindGroup = null;
    this.mixedVectorClipBindGroup = null;
    this.mixedVectorTextures = [];
    this.mixedVectorStorageLimitReported = false;
  }

  private drawSourceOrderedContentIntoPass(pass: any): number {
    this.vectorClipIndex = -1;
    let strokes = 0;
    const candidates = this.orderedRunCuller?.select(this.orderedCullingBounds, 1 / Math.max(this.zoom, 1e-6), Math.max(this.orderedBatches?.cullingPadding ?? 0, this.minimumStrokeWidthPx / Math.max(this.zoom, 1e-6))) ?? this.scene!.drawRuns!;
    const visibility = this.optionalContentVisibility;
    const paintVisibility = this.scenePaintVisibility ??= new ScenePaintVisibility(this.scene!);
    paintVisibility.setVisibility(visibility);
    const runs = paintVisibility.select(candidates);
    this.orderedRunsCulled = runs.length < this.scene!.drawRuns!.length;
    // Paints reorder only within a compositor span, so the ordered instance
    // plan is valid with or without transparency groups.
    const plan = this.orderedBatches;
    const unitsPerPixel = 1 / Math.max(this.zoom, 1e-6);
    // Pending surfaces can reduce the compositor's resolution independently
    // of the presentation viewport. Retain canonical fills for that path.
    const rebuilt = plan?.update(runs, unitsPerPixel * Math.max(1, this.minimumStrokeWidthPx), this.orderedCullingBounds,
      paintVisibility.requiresCompositing ? null : unitsPerPixel) ?? false;
    this.orderedRunsCulled ||= this.strokeRenderingEnabled && (plan?.culledSegmentCount ?? 0) > 0;
    this.orderedRunsCulled ||= this.fillRenderingEnabled && (plan?.culledFillCount ?? 0) > 0;
    if (plan && rebuilt && plan.instanceCount > 0) {
      this.growOrderedInstanceBuffer(plan.uintInstances.byteLength);
      this.gpuDevice.queue.writeBuffer(this.orderedInstanceBuffer, 0, plan.uintInstances.subarray(0, plan.instanceCount * 2));
    }
    // Grow/rebind before recording any draws: even page backgrounds bind the
    // instance store through the shared clip layout.
    this.drawPageBackgroundContentIntoPass(pass);
    // Consecutive whole images share multi-texture draws, as in native WebGL.
    // A batch never crosses another paint, a blend mode or a compositor span.
    this.rasterTextureBatchCursor = 0;
    const rasterResources: WebGpuRasterLayerResource[] = [], rasterTextures: any[] = [];
    const flushRaster = (): void => {
      if (!rasterResources.length) return;
      const clip = this.vectorClipIndex;
      try {
        if (rasterResources.length > 1) {
          this.drawRasterTextureBatch(pass, rasterTextures, rasterResources.length);
          this.performanceProfiler?.add("rasterTextureBatches");
          this.performanceProfiler?.add("rasterTextureBatchInstances", rasterResources.length);
        } else {
          this.vectorClipIndex = this.rasterTextureBatchInstances![7];
          pass.setPipeline(this.rasterPipeline);
          this.bindVectorClip(pass);
          this.drawRasterLayerResource(pass, rasterResources[0]);
        }
      } finally {
        this.vectorClipIndex = clip;
        rasterResources.length = rasterTextures.length = 0;
      }
    };
    const queueRaster = (resource: WebGpuRasterLayerResource): boolean => {
      if (this.rasterTextureBatchUnavailable || this.rasterTextureBatchPending || !this.canBatchRasterTexture(resource)) return false;
      // Only a second consecutive image needs a batch shader. While it is
      // being validated, flush the first image and draw this one normally.
      if (rasterResources.length === 1 && !this.ensureRasterTextureBatchPipeline()) return false;
      let slot = rasterTextures.indexOf(resource.texture);
      if (rasterResources.length === RASTER_BATCH_INSTANCES ||
          slot < 0 && rasterTextures.length === this.rasterTextureBatchTextureLimit) {
        flushRaster(); slot = -1;
      }
      if (slot < 0) { slot = rasterTextures.length; rasterTextures.push(resource.texture); }
      const floats = RASTER_TEXTURE_BATCH_WGPU_INSTANCE_FLOATS, offset = rasterResources.length * floats;
      const data = this.rasterTextureBatchInstances ??= new Float32Array(RASTER_BATCH_INSTANCES * floats);
      const uniforms = resource.uniforms!;
      // Matrix, opacity, then this paint's clip root, the tile corners and the slot.
      data.set(uniforms.subarray(0, 7), offset);
      data[offset + 7] = this.vectorClipIndex;
      data.set(uniforms.subarray(8, 16), offset + 8);
      data[offset + 16] = slot; data[offset + 17] = resource.nearest ? 1 : 0;
      data[offset + 18] = data[offset + 19] = 0;
      rasterResources.push(resource);
      return true;
    };
    const draw = (run: NonNullable<VectorScene["drawRuns"]>[number], multiplyPass?: 0 | 1): void => {
      if (run.kind !== "raster" || run.blendMode || multiplyPass !== undefined) flushRaster();
      this.vectorClipIndex = run.clipIndex ?? -1;
      const pipeline = run.kind === "fill" && this.fillRenderingEnabled ? this.fillPipeline
        : run.kind === "stroke" && this.strokeRenderingEnabled ? this.strokePipeline
        : run.kind === "text" && this.textRenderingEnabled ? this.textPipeline : null;
      const bindGroup = run.kind === "fill" ? this.fillBindGroup
        : run.kind === "stroke" ? (plan ? this.vectorLodLevelResources[0]?.bindGroup : null) ?? this.strokeBindGroupAll : this.textBindGroup;
      if (pipeline && bindGroup) {
        // Plan batches carry selected IDs; canonical text paints, such as
        // soft-mask contents, draw the same selection in glyph order.
        const range = run.kind === "text" && this.vectorClipIndex !== -2 ? this.canonicalTextLodRange(run) : null;
        const first = range?.start ?? run.first, count = range?.count ?? run.count;
        if (count === 0) return;
        pass.setPipeline(multiplyPass === undefined ? pipeline : this.multiplyPipeline(pipeline, multiplyPass));
        this.bindVectorClip(pass);
        pass.setBindGroup(0, bindGroup);
        if (run.kind === "fill") this.paintFolds?.bind(pass, 2);
        pass.draw(4, count, 0, first);
        this.frameDrawCalls += 1;
        if (run.kind === "stroke") strokes += run.count;
      } else {
        for (let index = run.first; index < run.first + run.count; index++) {
          if (run.kind === "raster" && this.rasterRenderingEnabled) {
            const batch = multiplyPass === undefined && !paintVisibility.requiresCompositing
              ? this.rasterStripResources?.get(index) : undefined;
            if (batch && batch.first + batch.count <= run.first + run.count) {
              flushRaster();
              pass.setPipeline(this.rasterStripPipeline);
              this.bindVectorClip(pass);
              pass.setBindGroup(0, batch.bindGroup);
              pass.draw(4, batch.count, 0, 0);
              this.frameDrawCalls += 1;
              index += batch.count - 1;
              continue;
            }
            const resource = this.rasterLayerResources[index];
            if (resource) {
              if (multiplyPass === undefined && !run.blendMode && queueRaster(resource)) continue;
              flushRaster();
              pass.setPipeline(multiplyPass === undefined ? this.rasterPipeline : this.multiplyPipeline(this.rasterPipeline, multiplyPass));
              this.bindVectorClip(pass);
              this.drawRasterLayerResource(pass, resource, multiplyPass);
            }
          } else if (run.kind === "gradient-fill" && this.fillRenderingEnabled) {
            this.drawGradientFillIntoPass(pass, index);
          } else if (run.kind === "gradient-stroke" && this.strokeRenderingEnabled) {
            this.drawGradientStrokeIntoPass(pass, index);
          }
        }
      }
    };
    if (paintVisibility.requiresCompositing) {
      this.paintCompositor ??= new WebGpuPaintCompositor(this.gpuDevice, this.presentationFormat,
        () => { this.frameDrawCalls += 1; }, this.retainedPipelines?.compositor);
      const parentPass = pass;
      try {
        const colorBatchingEnabled = plan?.colorBatchingEnabled ?? false;
        const blackDarkenSourceOverEnabled = plan?.blackDarkenSourceOverEnabled ?? false;
        const segments = scenePaintSpanSegments(paintScene(this.scene!, this.paintOrdering), colorBatchingEnabled, blackDarkenSourceOverEnabled);
        this.paintCompositor.render(paintScene(this.scene!, this.paintOrdering), parentPass, this.paintViewportWidth, this.paintViewportHeight,
          (spanRuns, target, shapeOnly) => {
            pass = shapeOnly ? new Proxy(target, { get: (object, key) => key === "setPipeline"
              ? (pipeline: any) => object.setPipeline(this.getPaintShapePipeline(pipeline))
              : typeof object[key] === "function" ? object[key].bind(object) : object[key] }) : target;
            const previous = strokes;
            submitPaintSpan(spanRuns, plan, segments, this.runLookup, run => draw(run));
            flushRaster();
            if (shapeOnly) strokes = previous;
          }, condition => condition === undefined || visibility?.conditions[condition] === 1,
          this.orderedRunCuller?.selected ?? null, bounds => ({
            x: (bounds.minX - this.paintCameraCenterX) * this.paintZoom + this.paintViewportWidth / 2,
            y: (bounds.minY - this.paintCameraCenterY) * this.paintZoom + this.paintViewportHeight / 2,
            width: (bounds.maxX - bounds.minX) * this.paintZoom,
            height: (bounds.maxY - bounds.minY) * this.paintZoom
          }), {
            // A group chain holding one fill or analytic gradient draws it
            // straight onto the surface, scaled by its opacity and soft mask.
            canFold: run => run.count === 1 && this.fillRenderingEnabled && (run.kind === "fill" ||
              (run.kind === "gradient-fill" && !(this.gradientMeshRanges?.[run.first * 2 + 1] ?? 0))),
            canFoldMaskPaint: (_run, maskRun) => this.fillRenderingEnabled && this.vectorOverrideOpacity === 0 &&
              !this.primitiveColors?.gradient("gradient-fill", maskRun.first),
            draw: (run, target, opacity, mask, content, gradient) => {
              this.performanceProfiler?.add("foldedPaints");
              if (gradient) this.performanceProfiler?.add("computedMasks");
              this.paintFolds?.begin(opacity, gradient ? this.gradientLutView : mask, content, gradient);
              pass = target;
              try { draw(run); flushRaster(); } finally { this.paintFolds?.end(); }
            }
          }, colorBatchingEnabled, paintVisibility.revision, blackDarkenSourceOverEnabled);
        this.performanceProfiler?.add(this.paintCompositor.paintPlanReused ? "cachedPaintPlans" : "paintPlanBuilds");
        this.performanceProfiler?.add("paintPlanOperations", this.paintCompositor.paintPlanOperations);
      } finally { pass = parentPass; this.vectorClipIndex = -1; }
      return strokes;
    }
    const mixed = plan && this.mixedVectorBatchingEnabled && (this.fillRenderingEnabled || this.strokeRenderingEnabled) &&
      !this.mixedVectorBatchingUnavailable ? this.prepareMixedVectorBatches(plan) : null;
    for (const run of mixed?.batches ?? plan?.batches ?? runs) {
      if (run.kind === "mixed-vector") {
        flushRaster();
        pass.setPipeline(this.mixedVectorPipeline);
        pass.setBindGroup(0, this.mixedVectorBindGroup);
        pass.setBindGroup(1, this.mixedVectorClipBindGroup);
        pass.draw(4, run.count, 0, run.first);
        this.frameDrawCalls++;
        if (this.strokeRenderingEnabled) strokes += run.strokeCount;
        this.performanceProfiler?.add("mixedVectorBatches");
        continue;
      }
      if (!run.blendMode) { draw(run); continue; }
      for (let first = run.first; first < run.first + run.count; first++) {
        const primitive = { ...run, first, count: 1 };
        draw(primitive, 0); draw(primitive, 1);
      }
      if (run.kind === "stroke" && this.strokeRenderingEnabled) strokes -= run.count;
    }
    flushRaster();
    this.vectorClipIndex = -1;
    return strokes;
  }

  private drawVectorContentIntoPass(pass: any): number {
    if (this.fillRenderingEnabled && this.fillPathCount > 0 && this.fillBindGroup) {
      pass.setPipeline(this.fillPipeline);
      this.bindVectorClip(pass);
      pass.setBindGroup(0, this.fillBindGroup);
      this.paintFolds?.bind(pass, 2);
      pass.draw(4, this.fillPathCount, 0, 0);
      this.frameDrawCalls += 1;
    }

    let strokeInstanceCount = 0;
    if (this.strokeRenderingEnabled && this.vectorLodRuntime && this.vectorLodLevelResources.length > 0) {
      for (let levelIndex = 0; levelIndex < this.vectorLodRuntime.levels.length; levelIndex += 1) {
        const runtimeLevel = this.vectorLodRuntime.levels[levelIndex];
        const resource = this.vectorLodLevelResources[levelIndex];
        const instanceCount = Math.max(0, runtimeLevel.visibleSegmentCount | 0);
        if (!resource || instanceCount <= 0 || !resource.bindGroup) {
          continue;
        }
        pass.setPipeline(this.strokePipeline);
        this.bindVectorClip(pass);
        pass.setBindGroup(0, resource.bindGroup);
        pass.draw(4, instanceCount, 0, 0);
        this.frameDrawCalls += 1;
        strokeInstanceCount += instanceCount;
      }
    } else {
      strokeInstanceCount = this.strokeRenderingEnabled
        ? (this.usingAllSegments ? this.segmentCount : this.visibleSegmentCount)
        : 0;
      if (strokeInstanceCount > 0) {
        const strokeBindGroup = this.usingAllSegments ? this.strokeBindGroupAll : this.strokeBindGroupVisible;
        if (strokeBindGroup) {
          pass.setPipeline(this.strokePipeline);
          this.bindVectorClip(pass);
          pass.setBindGroup(0, strokeBindGroup);
          pass.draw(4, strokeInstanceCount, 0, 0);
          this.frameDrawCalls += 1;
        }
      }
    }

    if (this.textRenderingEnabled && this.textInstanceCount > 0 && this.textBindGroup) {
      const textDrawCount = this.useTextInstanceIndirection
        ? this.selectedTextInstanceCount
        : this.textInstanceCount;
      if (textDrawCount <= 0) {
        return strokeInstanceCount;
      }
      pass.setPipeline(this.textPipeline);
      this.bindVectorClip(pass);
      pass.setBindGroup(0, this.textBindGroup);
      pass.draw(4, textDrawCount, 0, 0);
      this.frameDrawCalls += 1;
    }

    return strokeInstanceCount;
  }

  private updateCameraUniforms(
    viewportWidth: number,
    viewportHeight: number,
    cameraCenterX: number,
    cameraCenterY: number,
    zoomValue = this.zoom,
    prepareTextLodSelection = true,
    textLodProjection?: {
      viewportWidth: number;
      viewportHeight: number;
      cameraCenterX: number;
      cameraCenterY: number;
      zoom: number;
    }
  ): void {
    if (this.scene?.drawRuns) {
      if (prepareTextLodSelection && this.orderedTextLod) {
        this.updateTextLodSelection(viewportWidth, viewportHeight, cameraCenterX, cameraCenterY, zoomValue);
      }
      // Ordered batches carry both the chosen text ID and its source clip.
      prepareTextLodSelection = false;
      this.useTextInstanceIndirection = false;
    }
    if (prepareTextLodSelection) {
      this.useTextInstanceIndirection = this.updateTextLodSelection(
        textLodProjection?.viewportWidth ?? viewportWidth,
        textLodProjection?.viewportHeight ?? viewportHeight,
        textLodProjection?.cameraCenterX ?? cameraCenterX,
        textLodProjection?.cameraCenterY ?? cameraCenterY,
        textLodProjection?.zoom ?? zoomValue
      );
    }
    this.paintViewportWidth = viewportWidth; this.paintViewportHeight = viewportHeight;
    this.paintCameraCenterX = cameraCenterX; this.paintCameraCenterY = cameraCenterY; this.paintZoom = zoomValue;
    const data = new Float32Array(CAMERA_UNIFORM_FLOATS);
    data[0] = viewportWidth;
    data[1] = viewportHeight;
    data[2] = cameraCenterX;
    data[3] = cameraCenterY;
    data[4] = zoomValue;
    data[5] = 1.0;
    data[6] = this.strokeCurveEnabled ? 1 : 0;
    data[7] = 1.25;
    data[8] = this.strokeCurveEnabled ? 1 : 0;
    data[9] = 1.0;
    data[10] = this.textVectorOnly ? 1 : 0;
    // Ordered plan batches read IDs with their clips, which takes precedence;
    // canonical text paints of an ordered scene read the selection in glyph order.
    data[11] = (prepareTextLodSelection && this.useTextInstanceIndirection) ||
      (this.scene?.drawRuns && this.orderedTextLodActive) ? 1 : 0;
    data[12] = this.vectorOverrideColor[0];
    data[13] = this.vectorOverrideColor[1];
    data[14] = this.vectorOverrideColor[2];
    data[15] = this.vectorOverrideOpacity;
    data[16] = this.fillBandBase;
    data[17] = this.fillBandEntries;
    data[18] = this.gradientFillBandBase;
    data[19] = this.gradientFillBandEntries;
    // Cell headers are stored plus one: zero means the store has none.
    data[20] = this.fillCellBase + 1;
    data[21] = this.gradientFillCellBase + 1;
    // Mixed vectors retain their single ordered draw during one-kind comparisons.
    data[22] = this.strokeRenderingEnabled ? 1 : 0;
    data[23] = this.fillRenderingEnabled ? 1 : 0;
    // Measure the floor in final device pixels, including supersampled passes.
    data[24] = this.minimumStrokeWidthPx * Math.max(1, zoomValue / Math.max(this.zoom, 1e-12));

    assertUniformBufferSizeMatches(data, CAMERA_UNIFORM_BUFFER_BYTES, "camera");
    this.gpuDevice.queue.writeBuffer(this.cameraUniformBuffer, 0, data);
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
    if (!runtime || !this.textLodGpuActive || this.textLodMode === "off" || !this.textInstanceIdBuffer) {
      this.selectedTextInstanceCount = 0;
      if (this.orderedTextLod) this.orderedBatches?.setTextSelection(null);
      return false;
    }

    const selection = runtime.update({
      localToClip: createOrthographicLocalToClip(
        cameraCenterX,
        cameraCenterY,
        zoomValue,
        viewportWidth,
        viewportHeight
      ),
      viewportWidth,
      viewportHeight,
      pixelRatio: this.canvas.clientWidth > 0 ? this.canvas.width / this.canvas.clientWidth : 1
    });
    this.selectedTextInstanceCount = selection.instanceIds.length;
    if (this.orderedTextLod) {
      this.orderedTextLod.update(selection);
      this.orderedBatches?.setTextSelection(this.orderedTextLod);
      this.orderedTextLodActive = true;
      return true;
    }
    if (selection.changed && selection.instanceIds.length > 0) {
      this.gpuDevice.queue.writeBuffer(this.textInstanceIdBuffer, 0, selection.instanceIds);
    }
    return true;
  }

  /**
   * The selected IDs a canonical text paint draws, or null for exact glyphs.
   * The frame's camera uniform enables this indirection whenever the ordered
   * selection is active. The selection in glyph order is uploaded once per
   * change, and only in frames that draw canonical text.
   */
  private canonicalTextLodRange(run: VectorDrawRun): { start: number; count: number } | null {
    const selection = this.orderedTextLod;
    if (!selection || !this.orderedTextLodActive) return null;
    const range = selection.canonicalRange(run.first, run.count);
    const upload = this.canonicalTextLodUpload;
    if (upload?.selection !== selection || upload.revision !== selection.revision) {
      if (selection.canonicalIds.length > 0) this.gpuDevice.queue.writeBuffer(this.textInstanceIdBuffer, 0, selection.canonicalIds);
      this.canonicalTextLodUpload = { selection, revision: selection.revision };
    }
    return range;
  }

  private updateVectorCompositeUniforms(viewportWidth: number, viewportHeight: number): void {
    const data = new Float32Array(VECTOR_COMPOSITE_UNIFORM_FLOATS);
    data[0] = viewportWidth;
    data[1] = viewportHeight;
    data[2] = 0;
    data[3] = 0;
    assertUniformBufferSizeMatches(data, VECTOR_COMPOSITE_UNIFORM_BUFFER_BYTES, "vector composite");
    this.gpuDevice.queue.writeBuffer(this.vectorCompositeUniformBuffer, 0, data);
  }

  private ensureVectorMinifyResources(): boolean {
    const maxTextureSize = this.maxTextureSize();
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
      this.vectorMinifyWidth === desiredWidth &&
      this.vectorMinifyHeight === desiredHeight &&
      this.vectorCompositeBindGroup
    ) {
      return true;
    }

    this.destroyVectorMinifyResources();

    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;
    this.vectorMinifyTexture = this.gpuDevice.createTexture({
      size: {
        width: desiredWidth,
        height: desiredHeight,
        depthOrArrayLayers: 1
      },
      format: this.presentationFormat,
      usage: gpuTextureUsage.RENDER_ATTACHMENT | gpuTextureUsage.TEXTURE_BINDING
    });

    this.vectorMinifyWidth = desiredWidth;
    this.vectorMinifyHeight = desiredHeight;

    this.vectorCompositeBindGroup = this.gpuDevice.createBindGroup({
      layout: this.vectorCompositePipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: this.vectorCompositeSampler
        },
        {
          binding: 1,
          resource: this.vectorMinifyTexture.createView()
        },
        {
          binding: 2,
          resource: { buffer: this.vectorCompositeUniformBuffer, size: VECTOR_COMPOSITE_UNIFORM_BUFFER_BYTES }
        }
      ]
    });

    return true;
  }

  private destroyVectorMinifyResources(): void {
    if (this.vectorMinifyTexture) {
      this.vectorMinifyTexture.destroy();
      this.vectorMinifyTexture = null;
    }

    this.vectorMinifyWidth = 0;
    this.vectorMinifyHeight = 0;
    this.vectorCompositeBindGroup = null;
  }

  private updateVisibleSet(
    viewCenterX: number = this.cameraCenterX,
    viewCenterY: number = this.cameraCenterY,
    viewportWidthPx: number = this.canvas.width,
    viewportHeightPx: number = this.canvas.height,
    zoomValue: number = this.zoom
  ): void {
    if (!this.scene || !this.grid || this.orderedBatches) {
      this.visibleSegmentCount = this.scene && this.orderedBatches ? this.segmentCount : 0;
      this.usingAllSegments = true;
      return;
    }

    if (!this.hasCameraInteractionSinceSceneLoad) {
      this.usingAllSegments = true;
      this.visibleSegmentCount = this.segmentCount;
      return;
    }

    const grid = this.grid;

    const safeZoom = Math.max(zoomValue, 1e-6);
    const halfViewWidth = viewportWidthPx / (2 * safeZoom);
    const halfViewHeight = viewportHeightPx / (2 * safeZoom);

    const margin = Math.max((16 + this.minimumStrokeWidthPx * 0.5) / safeZoom, this.scene.maxHalfWidth * 2);

    const viewMinX = viewCenterX - halfViewWidth - margin;
    const viewMaxX = viewCenterX + halfViewWidth + margin;
    const viewMinY = viewCenterY - halfViewHeight - margin;
    const viewMaxY = viewCenterY + halfViewHeight + margin;

    const c0 = clampToGrid(Math.floor((viewMinX - grid.minX) / grid.cellWidth), grid.gridWidth);
    const c1 = clampToGrid(Math.floor((viewMaxX - grid.minX) / grid.cellWidth), grid.gridWidth);
    const r0 = clampToGrid(Math.floor((viewMinY - grid.minY) / grid.cellHeight), grid.gridHeight);
    const r1 = clampToGrid(Math.floor((viewMaxY - grid.minY) / grid.cellHeight), grid.gridHeight);

    const visibleCellCount = (c1 - c0 + 1) * (r1 - r0 + 1);
    const totalCellCount = grid.gridWidth * grid.gridHeight;

    if (!this.isInteractionActive() && visibleCellCount >= totalCellCount * FULL_VIEW_FALLBACK_THRESHOLD) {
      this.usingAllSegments = true;
      this.visibleSegmentCount = this.segmentCount;
      return;
    }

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

    if (this.segmentIdBufferVisible && outCount > 0) {
      const slice = this.visibleSegmentIds.subarray(0, outCount);
      this.gpuDevice.queue.writeBuffer(this.segmentIdBufferVisible, 0, slice);
    }
  }

  private updateStrokeVisibleSet(
    viewCenterX: number = this.cameraCenterX,
    viewCenterY: number = this.cameraCenterY,
    viewportWidthPx: number = this.canvas.width,
    viewportHeightPx: number = this.canvas.height,
    zoomValue: number = this.zoom
  ): void {
    if (this.vectorLodRuntime) {
      this.updateVectorLodVisibleSet(viewCenterX, viewCenterY, viewportWidthPx, viewportHeightPx, zoomValue);
      return;
    }

    this.updateVisibleSet(viewCenterX, viewCenterY, viewportWidthPx, viewportHeightPx, zoomValue);
  }

  private updateVectorLodVisibleSet(
    viewCenterX: number = this.cameraCenterX,
    viewCenterY: number = this.cameraCenterY,
    viewportWidthPx: number = this.canvas.width,
    viewportHeightPx: number = this.canvas.height,
    zoomValue: number = this.zoom
  ): void {
    if (!this.scene || !this.vectorLodRuntime) {
      this.vectorLodStats = null;
      this.visibleSegmentCount = 0;
      this.usingAllSegments = true;
      return;
    }

    const safeZoom = Math.max(zoomValue, 1e-6);
    this.vectorLodRuntime.setMinimumStrokeWidth(this.minimumStrokeWidthPx);
    this.vectorLodRuntime.setScreenSpaceTransform();
    this.vectorLodRuntime.updateForLocalUnitsPerPixel(1 / safeZoom);
    const updated = this.vectorLodRuntime.update(
      { cameraCenterX: viewCenterX, cameraCenterY: viewCenterY, zoom: safeZoom },
      { width: Math.max(1, viewportWidthPx), height: Math.max(1, viewportHeightPx) },
      null
    );
    this.vectorLodStats = this.vectorLodRuntime.getStats();
    this.visibleSegmentCount = this.vectorLodStats.renderedSegments;
    this.usingAllSegments = false;
    if (!updated) return;
    if (this.orderedBatches) { this.orderedBatches.invalidate(); return; }

    for (let levelIndex = 0; levelIndex < this.vectorLodRuntime.levels.length; levelIndex += 1) {
      const runtimeLevel = this.vectorLodRuntime.levels[levelIndex];
      const resource = this.vectorLodLevelResources[levelIndex];
      if (!resource) {
        continue;
      }
      const drawCount = Math.max(0, runtimeLevel.visibleSegmentCount | 0);
      if (drawCount > 0) {
        if (drawCount * 4 > resource.visibleSegmentIdBuffer.size) {
          const capacity = Math.min(runtimeLevel.segmentCount,
            Math.max(drawCount, Math.ceil(resource.visibleSegmentIdBuffer.size / 4 * 1.5)));
          resource.visibleSegmentIdBuffer.destroy();
          resource.visibleSegmentIdBuffer = this.createSegmentIdStorageBuffer(capacity, false);
          resource.bindGroup = this.createStrokeBindGroup(resource.textureA, resource.textureB,
            resource.textureC, resource.textureD, resource.visibleSegmentIdBuffer);
        }
        this.gpuDevice.queue.writeBuffer(
          resource.visibleSegmentIdBuffer,
          0,
          runtimeLevel.visibleSegmentIds.subarray(0, drawCount)
        );
      }
    }
  }

  private rebuildVectorLod(scene: VectorScene): boolean {
    this.destroyVectorLodResources();
    const active = this.prepareVectorLod(scene);
    const strokeRecords = this.orderedBatches?.strokeRecords ?? sceneStrokeRecords(scene);
    const dims = chooseTextureDimensions(strokeRecords.count, this.maxTextureSize());
    for (const texture of [this.segmentTextureA, this.segmentTextureB, this.segmentTextureC, this.segmentTextureD]) {
      texture?.destroy();
    }
    this.segmentTextureWidth = dims.width;
    this.segmentTextureHeight = dims.height;
    this.createStrokeTextures(dims.width, dims.height, strokeRecords);
    this.refreshStrokeBindGroups();
    this.uploadVectorLodLevels();
    return active;
  }

  private refreshStrokeBindGroups(): void {
    this.strokeBindGroupAll = this.createStrokeBindGroup(this.segmentTextureA, this.segmentTextureB,
      this.segmentTextureC, this.segmentTextureD, this.segmentIdBufferAll);
    this.strokeBindGroupVisible = this.createStrokeBindGroup(this.segmentTextureA, this.segmentTextureB,
      this.segmentTextureC, this.segmentTextureD, this.segmentIdBufferVisible);
  }

  private prepareVectorLod(scene: VectorScene): boolean {
    this.destroyMixedVectorInstances();
    if (!getEditorSceneTranslationHint(scene) && shouldUseVectorStrokeLod(this.vectorLodMode, "webgpu", scene.segmentCount)) {
      this.vectorLodRuntime = takePrebuiltVectorStrokeLodRuntime(scene) ?? new VectorStrokeLodRuntime(scene);
      this.vectorLodRuntime.setForceExact(this.primitiveColors?.has("stroke") ?? false);
    } else {
      this.vectorLodRuntime = null;
    }
    this.vectorLodStats = null;
    this.runLookup = buildCanonicalRunLookup(scene);
    this.orderedBatches = scene.drawRuns ? new VectorOrderedBatches(scene,
      this.vectorLodRuntime && this.vectorLodRuntime.levels.length > 1 ? this.vectorLodRuntime : null,
      this.fillDrawData ?? undefined, this.paintOrdering) : null;
    this.orderedRunCuller = this.orderedBatches?.createRunCuller() ?? null;
    if (this.orderedTextLod) this.orderedRunCuller?.includeTextLod(this.orderedTextLod.data);
    this.orderedBatches?.setColorCommutationEnabled(!this.primitiveColors?.has("stroke") &&
      !this.primitiveColors?.has("fill") && !this.primitiveColors?.has("text"));
    this.orderedBatches?.setBlackDarkenSourceOverEnabled(this.vectorOverrideOpacity === 0 ||
      this.vectorOverrideColor.every(channel => channel === 0));
    this.orderedInstanceBuffer?.destroy();
    const usage = (globalThis as any).GPUBufferUsage;
    this.orderedInstanceCapacityBytes = Math.max(8, this.orderedBatches?.uintInstances.byteLength ?? 0);
    this.orderedInstanceBuffer = this.gpuDevice.createBuffer({
      size: this.orderedInstanceCapacityBytes, usage: usage.STORAGE | usage.COPY_DST
    });
    this.uploadVectorClips(scene);

    if (!this.vectorLodRuntime || this.vectorLodRuntime.levels.length <= 1) {
      this.vectorLodRuntime = null;
      return false;
    }

    return this.vectorLodRuntime.levels.length > 1;
  }

  private uploadVectorLodLevels(): void {
    this.destroyVectorLodResources();
    if (!this.vectorLodRuntime) {
      return;
    }

    const maxTextureSize = this.maxTextureSize();
    if (this.orderedBatches) {
      // Canonical IDs are the prefix of the combined store. Both exact and
      // ordered draws share its textures rather than retaining two base copies.
      const textureA = this.segmentTextureA, textureB = this.segmentTextureB;
      const textureC = this.segmentTextureC, textureD = this.segmentTextureD;
      // Ordered shaders obtain IDs from group 1; canonical compositor spans
      // use the exact identity binding already present in group 0.
      const visibleSegmentIdBuffer = this.createSegmentIdStorageBuffer(1, false);
      this.vectorLodLevelResources.push({ textureA, textureB, textureC, textureD,
        textureWidth: this.segmentTextureWidth, textureHeight: this.segmentTextureHeight,
        ownsTextures: false, visibleSegmentIdBuffer, bindGroup: this.strokeBindGroupAll });
      return;
    }

    for (let levelIndex = 0; levelIndex < this.vectorLodRuntime.levels.length; levelIndex += 1) {
      const level = this.vectorLodRuntime.levels[levelIndex];
      const visibleSegmentIdBuffer = this.createSegmentIdStorageBuffer(1, false);
      if (levelIndex === 0) {
        this.vectorLodLevelResources.push({
          textureA: this.segmentTextureA,
          textureB: this.segmentTextureB,
          textureC: this.segmentTextureC,
          textureD: this.segmentTextureD,
          textureWidth: this.segmentTextureWidth,
          textureHeight: this.segmentTextureHeight,
          visibleSegmentIdBuffer,
          bindGroup: this.createStrokeBindGroup(
            this.segmentTextureA,
            this.segmentTextureB,
            this.segmentTextureC,
            this.segmentTextureD,
            visibleSegmentIdBuffer
          ),
          ownsTextures: false
        });
        continue;
      }

      // Scenes without draw runs upload each level separately; a stored level
      // is copied only for this upload.
      const levelScene = vectorStrokeLodLevelUploadScene(level);
      const dims = chooseTextureDimensions(levelScene.segmentCount, maxTextureSize);
      const textureA = this.createFloatTexture(dims.width, dims.height, levelScene.endpoints);
      const textureB = this.createFloatTexture(dims.width, dims.height, levelScene.primitiveMeta);
      const textureC = this.createFloatTexture(dims.width, dims.height, levelScene.styles);
      const textureD = this.createFloatTexture(dims.width, dims.height, levelScene.primitiveBounds);
      this.vectorLodLevelResources.push({
        textureA,
        textureB,
        textureC,
        textureD,
        textureWidth: dims.width,
        textureHeight: dims.height,
        visibleSegmentIdBuffer,
        bindGroup: this.createStrokeBindGroup(textureA, textureB, textureC, textureD, visibleSegmentIdBuffer),
        ownsTextures: true
      });
    }
  }

  private createStrokeBindGroup(textureA: any, textureB: any, textureC: any, textureD: any, segmentIdBuffer: any): any {
    return this.gpuDevice.createBindGroup({
      layout: this.strokePipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES }
        },
        {
          binding: 1,
          resource: textureA.createView()
        },
        {
          binding: 2,
          resource: textureB.createView()
        },
        {
          binding: 3,
          resource: textureC.createView()
        },
        {
          binding: 4,
          resource: textureD.createView()
        },
        {
          binding: 5,
          resource: { buffer: segmentIdBuffer }
        }
      ]
    });
  }

  private destroyVectorLodResources(): void {
    for (const level of this.vectorLodLevelResources) {
      if (level.ownsTextures) {
        level.textureA?.destroy();
        level.textureB?.destroy();
        level.textureC?.destroy();
        level.textureD?.destroy();
      }
      level.visibleSegmentIdBuffer?.destroy();
    }
    this.vectorLodLevelResources = [];
    this.vectorLodStats = null;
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

  private markInteraction(): void {
    this.lastInteractionTime = performance.now();
  }

  private isInteractionActive(): boolean {
    return performance.now() - this.lastInteractionTime <= INTERACTION_DECAY_MS;
  }

  private configureRasterLayers(scene: VectorScene): void {
    const rasterSources = this.getSceneRasterLayers(scene);
    if (this.rasterResolutionPlanner && this.rasterResolutionSources) {
      this.rasterResolutionPlanner.inheritTiers(this.rasterResolutionPlanner, this.rasterResolutionSources, rasterSources);
    }
    this.rasterResolutionSources = rasterSources;
    const maxRasterTextureSize = this.maxTextureSize();

    this.destroyRasterLayerResources();

    const memoryPlan = this.planRasterLayerMemory(rasterSources);
    reportRasterMemoryBudget(memoryPlan, this);

    try {
      for (const [index, source] of rasterSources.entries()) {
        this.rasterLayerResources.push(this.createRasterLayerResource(source, index, memoryPlan.plans[index],
          memoryPlan.compressionFormats[index]));
      }
      // Replayed replacements own their individual resources. They can no
      // longer use an atlas built from the immutable source scene.
      if (this.rasterLayerUpdates.size === 0 && memoryPlan.resolutionScale === 1 && !memoryPlan.compressionFormats.some(Boolean) &&
          memoryPlan.plans.every((plan, index) => plan.width === rasterSources[index].width && plan.height === rasterSources[index].height)) {
        try {
          const batches = buildRasterStripBatches(scene, maxRasterTextureSize);
          if (batches.length > 0) this.ensureRasterStripPipeline();
          let availableBytes = memoryPlan.budget.bytes - (this.rasterCompression?.residentBytes ?? 0) -
            this.rasterLayerResources.reduce((sum, layer) => sum + (layer.estimatedBytes ?? 0), 0);
          for (const batch of batches) {
            const estimatedBytes = batch.width * batch.height * 4 + batch.instances.byteLength;
            if (estimatedBytes > availableBytes) continue;
            this.rasterStripResources.set(batch.first, this.createRasterStripResource(batch));
            availableBytes -= estimatedBytes;
          }
        } catch (error) {
          this.destroyRasterStripResources();
          console.warn("Raster strip batching unavailable; drawing original image layers.", error);
        }
      }
    } catch (error) {
      this.destroyRasterLayerResources();
      throw error;
    }
  }

  private configureGradientPaint(scene: VectorScene, maxTextureSize: number): void {
    const data = readGradientSceneData(scene);
    this.gradientData = data;
    this.gradientMeshBuffer?.destroy(); this.gradientMeshBuffer = null;
    this.gradientMeshRanges = new Uint32Array(0);
    if (data.gradientMeshIndices?.length) {
      const mesh = buildGradientMeshRenderData(data);
      this.gradientMeshRanges = mesh.ranges;
      const usage = (globalThis as any).GPUBufferUsage;
      this.gradientMeshBuffer = this.gpuDevice.createBuffer({ size: Math.max(24, mesh.vertices.byteLength), usage: usage.VERTEX | usage.COPY_DST });
      this.gpuDevice.queue.writeBuffer(this.gradientMeshBuffer, 0, mesh.vertices);
      this.gradientMeshPipeline ??= this.createPipeline(GRADIENT_MESH_WGSL, "vsMain", "fsMain",
        this.gpuDevice.createPipelineLayout({ bindGroupLayouts: [this.gradientFillBindGroupLayout, this.vectorClipBindGroupLayout, this.primitiveGradientLayout] }),
        false, undefined, GRADIENT_MESH_VERTEX_LAYOUT);
    }
    const gradientDims = chooseTextureDimensions(data.gradientCount, maxTextureSize);
    const fillPathDims = chooseTextureDimensions(data.gradientFillPathCount, maxTextureSize);
    const gradientStore = {
      pathCount: data.gradientFillPathCount, segmentCount: data.gradientFillSegmentCount,
      pathMetaA: data.gradientFillPathMetaA, pathMetaB: data.gradientFillPathMetaB,
      segmentsA: data.gradientFillSegmentsA, segmentsB: data.gradientFillSegmentsB
    };
    const fillStore = vectorIndexedPathStore(gradientStore, buildVectorFillBandIndex(gradientStore), maxTextureSize);
    this.gradientFillBandBase = fillStore.bandBase;
    this.gradientFillBandEntries = fillStore.bandEntries;
    this.gradientFillCellBase = fillStore.cellBase;
    const fillSegmentDims = chooseTextureDimensions(fillStore.texels, maxTextureSize);
    const strokeRunDims = chooseTextureDimensions(data.gradientStrokeRunCount, maxTextureSize);
    const strokeSegmentDims = chooseTextureDimensions(data.gradientStrokeSegmentCount, maxTextureSize);

    this.gradientMetaTextures = [
      data.gradientMetaA,
      data.gradientMetaB,
      data.gradientMetaC,
      data.gradientMetaD,
      data.gradientMetaE
    ].map((source) => this.createFloatTexture(gradientDims.width, gradientDims.height, source));

    if (data.gradientCount > 0) {
      const byteLength = GRADIENT_LUT_WIDTH * data.gradientCount * 4;
      const lut = new Uint8Array(byteLength);
      lut.set(data.gradientLut.subarray(0, byteLength));
      this.gradientLutTexture = this.createRgba8DataTexture(GRADIENT_LUT_WIDTH, data.gradientCount, lut);
    } else {
      this.gradientLutTexture = this.createRgba8DataTexture(1, 1, new Uint8Array(4));
    }

    this.gradientLutView = this.gradientLutTexture.createView();
    this.gradientFillTextures = [
      this.createFloatTexture(fillPathDims.width, fillPathDims.height, data.gradientFillPathMetaA),
      this.createFloatTexture(fillPathDims.width, fillPathDims.height, data.gradientFillPathMetaB),
      this.createFloatTexture(fillPathDims.width, fillPathDims.height, data.gradientFillPathMetaC),
      this.createFloatTexture(fillPathDims.width, fillPathDims.height, data.gradientFillPaintMeta),
      this.createFloatTexture(fillSegmentDims.width, fillSegmentDims.height, fillStore.dataA),
      this.createFloatTexture(fillSegmentDims.width, fillSegmentDims.height, fillStore.dataB)
    ];
    this.gradientStrokeTextures = [
      this.createFloatTexture(strokeRunDims.width, strokeRunDims.height, data.gradientStrokeRunMetaA),
      this.createFloatTexture(strokeSegmentDims.width, strokeSegmentDims.height, data.gradientStrokeEndpoints),
      this.createFloatTexture(strokeSegmentDims.width, strokeSegmentDims.height, data.gradientStrokePrimitiveMeta),
      this.createFloatTexture(strokeSegmentDims.width, strokeSegmentDims.height, data.gradientStrokePrimitiveBounds),
      this.createFloatTexture(strokeSegmentDims.width, strokeSegmentDims.height, data.gradientStrokeStyles)
    ];

    this.gradientFillBindGroup = this.gpuDevice.createBindGroup({
      layout: this.gradientFillBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES } },
        ...this.gradientFillTextures.map((texture, index) => ({
          binding: index + 1,
          resource: texture.createView()
        })),
        ...this.gradientMetaTextures.map((texture, index) => ({
          binding: index + 7,
          resource: texture.createView()
        })),
        { binding: 12, resource: this.gradientSampler },
        { binding: 13, resource: this.gradientLutTexture.createView() }
      ]
    });
    this.gradientStrokeBindGroup = this.gpuDevice.createBindGroup({
      layout: this.gradientStrokeBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES } },
        ...this.gradientStrokeTextures.map((texture, index) => ({
          binding: index + 1,
          resource: texture.createView()
        })),
        ...this.gradientMetaTextures.map((texture, index) => ({
          binding: index + 6,
          resource: texture.createView()
        })),
        { binding: 11, resource: this.gradientSampler },
        { binding: 12, resource: this.gradientLutTexture.createView() }
      ]
    });

    this.orderedGradientPaintCommands = buildOrderedGradientPaintCommands(
      this.getSceneRasterLayers(scene),
      data
    );
    this.gradientPaintRequiresDirectRendering = orderedGradientPaintNeedsDirectRendering(
      this.orderedGradientPaintCommands
    );
  }

  private configurePageBackgroundResources(scene: VectorScene): void {
    this.destroyPageBackgroundResources();
    if (!this.pageBackgroundTexture) {
      this.uploadPageBackgroundTexture();
    }
    if (!this.pageBackgroundTexture) {
      return;
    }

    this.ensurePageBackgroundPipeline();
    const rects = normalizePageRects(scene);
    // Usually one buffer for the whole document; keep extreme page counts
    // within both the storage binding and allocation limits of this device.
    const maxPages = Math.floor(Math.min(this.gpuDevice.limits.maxStorageBufferBindingSize ?? 128 * 1024 * 1024,
      this.gpuDevice.limits.maxBufferSize ?? 256 * 1024 * 1024) / 32);
    if (maxPages < 1) throw new Error("WebGPU buffer limits cannot hold a page background rectangle.");
    const instances = new Float32Array(Math.floor(rects.length / 4) * 8);
    let count = 0;
    for (let i = 0; i + 3 < rects.length; i += 4) {
      const minX = rects[i], minY = rects[i + 1], maxX = rects[i + 2], maxY = rects[i + 3];
      if (![minX, minY, maxX, maxY].every(Number.isFinite)) continue;
      instances[count * 8] = minX;
      instances[count * 8 + 1] = minY;
      instances[count * 8 + 2] = Math.max(maxX - minX, 1e-6);
      instances[count * 8 + 3] = Math.max(maxY - minY, 1e-6);
      instances[count * 8 + 4] = scene.pendingPagePreviews?.[i / 4] ? 1 : 0;
      count++;
    }
    this.pageBackgroundInstances = instances.slice(0, count * 8);
    this.pageBackgroundChunkPages = maxPages;
    this.pageBackgroundVisiblePages = new Uint32Array(count);
    this.pageBackgroundVisibleCount = -1;
    try {
      // The visible pages fill these chunks in order, so they never outgrow them.
      for (let first = 0; first < count; first += maxPages) {
        this.pageBackgroundResources.push(this.createPageBackgroundResource(Math.min(count - first, maxPages)));
      }
    } catch (error) {
      this.destroyPageBackgroundResources();
      throw error;
    }
  }

  private ensurePageBackgroundPipeline(): void {
    if (this.pageBackgroundPipeline) return;
    const usage = (globalThis as any).GPUBufferUsage;
    this.pagePlaceholderUniformBuffer ??= this.gpuDevice.createBuffer({ size: 16, usage: usage.UNIFORM | usage.COPY_DST });
    const stage = (globalThis as any).GPUShaderStage;
    const bindGroupLayout = this.gpuDevice.createBindGroupLayout({ entries: [
      { binding: 0, visibility: stage.VERTEX,
        buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES } },
      { binding: 1, visibility: stage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: stage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 3, visibility: stage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 4, visibility: stage.FRAGMENT, buffer: { type: "uniform", minBindingSize: 16 } }
    ] });
    const layout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [bindGroupLayout, this.vectorClipBindGroupLayout]
    });
    this.pageBackgroundPipeline = this.createPipeline(createRasterShaderSource(true), "vsMain", "fsMain", layout, true);
  }

  private createPageBackgroundResource(capacityPages: number): WebGpuPageBackgroundResource {
    const usage = (globalThis as any).GPUBufferUsage;
    const instanceBuffer = this.gpuDevice.createBuffer({ size: capacityPages * 32, usage: usage.STORAGE | usage.COPY_DST });
    try {
      const bindGroup = this.gpuDevice.createBindGroup({
        layout: this.pageBackgroundPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES } },
          { binding: 1, resource: { buffer: instanceBuffer } },
          { binding: 2, resource: this.rasterLayerSampler },
          { binding: 3, resource: this.pageBackgroundTexture.createView() },
          { binding: 4, resource: { buffer: this.pagePlaceholderUniformBuffer } }
        ]
      });
      return { count: 0, instanceBuffer, bindGroup };
    } catch (error) {
      instanceBuffer.destroy();
      throw error;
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
        if (width <= 0 || height <= 0) continue;
        let monochrome = layer.monochrome;
        let data: Uint8Array<ArrayBufferLike>;
        if (monochrome) {
          if (!(monochrome.data instanceof Uint8Array) || monochrome.data.length < Math.ceil(width / 8) * height ||
              !(monochrome.colors instanceof Uint8Array) || monochrome.colors.length !== 8) continue;
          // The public RGBA field can be lazy. Native uploads only need packed bits.
          data = new Uint8Array(0);
        } else {
          data = layer.data;
          if (!(data instanceof Uint8Array) || data.length < width * height * 4) continue;
          monochrome = layer.gpuCompression ? undefined : detectMonochromeRaster(data, width, height) ?? undefined;
        }
        out.push({
          width,
          height,
          data,
          ...(monochrome ? { monochrome } : {}),
          compressionHint: layer.compressionHint,
          gpuCompression: layer.gpuCompression,
          gpuPreparation: layer.gpuPreparation,
          compressionEligible: !monochrome && !!this.rasterCompression?.available && (!!layer.gpuCompression || assessRasterCompression(layer).eligible),
          preferCompression: !monochrome && (layer.compressionHint === "scan" || !!layer.gpuCompression),
          opacity: layer.opacity,
          interpolate: layer.interpolate,
          ...(layer.repeat ? { repeat: layer.repeat } : {}),
          matrix: layer.matrix instanceof Float32Array ? layer.matrix : new Float32Array(layer.matrix),
          paintOrder: Number.isFinite(layer.paintOrder) ? layer.paintOrder : 0,
          pageIndex: Number.isFinite(layer.pageIndex) ? Math.max(0, Math.trunc(layer.pageIndex)) : 0
        });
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

    const monochrome = detectMonochromeRaster(scene.rasterLayerData, legacyWidth, legacyHeight);
    out.push({
      width: legacyWidth,
      height: legacyHeight,
      data: scene.rasterLayerData,
      ...(monochrome ? { monochrome } : {}),
      compressionEligible: !monochrome && !!this.rasterCompression?.available && assessRasterCompression({
        width: legacyWidth, height: legacyHeight, data: scene.rasterLayerData
      }).eligible,
      matrix: scene.rasterLayerMatrix,
      paintOrder: 0,
      pageIndex: 0
    });
    return out;
  }

  /** Reserve per-tile uniforms as well as the shared planner's textures and mips. */
  private planRasterLayerMemory(sources: readonly RasterLayerSource[], availableBytes?: number) {
    const maxTextureSize = this.maxTextureSize();
    const compressionFormat = this.rasterCompression?.available ? this.rasterCompression.format : null;
    const select = (bytes?: number) => this.rasterResolutionPlanner
      ? this.rasterResolutionPlanner.plan(sources, maxTextureSize, this.rasterResolutionView, bytes, compressionFormat)
      : planSceneRasterMemory(sources, maxTextureSize, bytes, compressionFormat);
    const plan = select(availableBytes);
    const uniformBytes = plan.plans.reduce((sum, image) => sum + image.tiles.length * RASTER_UNIFORM_BUFFER_BYTES, 0);
    const workspaceBytes = (plan.compressionFormats.some(Boolean) || this.rasterCompression?.residentBytes)
      ? this.rasterCompression?.workspaceBytes ?? 0 : 0;
    const reservedBytes = uniformBytes + workspaceBytes;
    return plan.estimatedBytes + reservedBytes <= plan.availableBytes ? plan :
      select(Math.max(0, plan.availableBytes - reservedBytes));
  }

  private updateRasterResolution(): void {
    const planner = this.rasterResolutionPlanner;
    if (!planner || !this.scene || !this.rasterTextureResidency || !this.rasterRenderingEnabled) return;
    this.rasterResolutionView = { width: this.canvas.width, height: this.canvas.height,
      cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom };
    if (this.rasterStagedBytes > 0 || this.rasterPreparationRunning) return;
    const sources = this.rasterResolutionSources ??= this.getSceneRasterLayers(this.scene);
    const plan = this.planRasterLayerMemory(sources);
    const index = planner.nextChange(sources, this.rasterLayerResources, plan);
    if (index < 0) return;
    reportRasterMemoryBudget(plan, this);
    const scene = this.scene, source = sources[index], target = plan.plans[index];
    this.rasterPreparationRunning = true;
    const started = performance.now();
    const pixels = hasPreparedRasterPixels(source, target) || hasPreparedRasterCompression(source, target, plan.compressionFormats[index]) ||
      this.rasterResourceCache?.has(source, target, plan.compressionFormats[index])
      ? Promise.resolve(undefined) : prepareRasterPixels(source, target);
    void pixels.then(pixels => {
      if (this.isDisposed || this.scene !== scene || this.rasterResolutionSources !== sources || !this.rasterTextureResidency || this.rasterStagedBytes > 0) return;
      this.rasterResolutionView = { width: this.canvas.width, height: this.canvas.height,
        cameraCenterX: this.cameraCenterX, cameraCenterY: this.cameraCenterY, zoom: this.zoom };
      const latest = this.planRasterLayerMemory(sources);
      if (!sameRasterTilePlan(latest.plans[index], target) || latest.compressionFormats[index] !== plan.compressionFormats[index]) return;
      this.recordPerformanceTransition("rasterRefinement.prepare", performance.now() - started);
      const replacement = this.createRasterLayerResource(source, index, target, plan.compressionFormats[index], pixels);
      this.destroyRasterStripResources();
      this.getRasterResourceCache().park(this.rasterLayerResources[index], this.rasterLayerResources[index].estimatedBytes ?? 0);
      this.rasterLayerResources[index] = replacement;
      this.trimRasterResourceCache();
      this.destroyVectorMinifyResources();
    }).catch(error => {
      planner.failed(index, plan);
      console.warn("[HEPR] Raster refinement unavailable; retaining the previous display resolution.", error);
    }).finally(() => { this.rasterPreparationRunning = false; if (!this.isDisposed) this.requestFrame(); });
  }

  /** Keep packed descriptors available to planning without reading lazy RGBA. */
  private prepareRasterSource(layer: RasterLayerSource): RasterLayerSource {
    if (layer.monochrome) return layer;
    const monochrome = layer.gpuCompression ? undefined : detectMonochromeRaster(layer.data, layer.width, layer.height);
    return { width: layer.width, height: layer.height, data: monochrome ? new Uint8Array(0) : layer.data,
      ...(monochrome ? { monochrome } : {}),
      ...(layer.repeat ? { repeat: layer.repeat } : {}),
      compressionHint: layer.compressionHint, gpuCompression: layer.gpuCompression, gpuPreparation: layer.gpuPreparation,
      interpolate: layer.interpolate,
      compressionEligible: !monochrome && !!this.rasterCompression?.available && (!!layer.gpuCompression || assessRasterCompression(layer).eligible),
      preferCompression: !monochrome && (layer.compressionHint === "scan" || !!layer.gpuCompression),
      matrix: layer.matrix, opacity: layer.opacity, paintOrder: layer.paintOrder, pageIndex: layer.pageIndex };
  }

  private rasterResourceCache: RasterResourceCache<WebGpuRasterLayerResource> | null = null;
  private rasterPreparationRunning = false;

  private getRasterResourceCache(): RasterResourceCache<WebGpuRasterLayerResource> {
    return this.rasterResourceCache ??= new RasterResourceCache(destroyRasterLayerResource);
  }

  private trimRasterResourceCache(): void {
    const resident = (this.rasterLayerResources ?? []).reduce((sum, layer) => sum + (layer.estimatedBytes ?? 0), 0) +
      [...this.rasterStripResources?.values() ?? []].reduce((sum, batch) => sum + (this.rasterStripAllocationBytes?.get(batch) ?? 0), 0);
    this.rasterResourceCache?.trim(Math.max(0, automaticRasterMemoryBudget().bytes - resident - (this.rasterStagedBytes ?? 0)));
  }

  private destroyRasterLayerResources(): void {
    this.destroyRasterStripResources();
    this.destroyRasterTextureBatchSlots();
    for (const layer of this.rasterLayerResources) destroyRasterLayerResource(layer);
    this.rasterResourceCache?.clear();
    this.rasterLayerResources = [];
  }

  private destroyRasterStripResources(): void {
    for (const batch of this.rasterStripResources?.values() ?? []) {
      batch.texture.destroy();
      batch.instanceBuffer.destroy();
    }
    this.rasterStripResources?.clear();
  }

  private destroyRasterTextureBatchSlots(): void {
    for (const slot of this.rasterTextureBatchSlots) slot.buffer.destroy();
    this.rasterTextureBatchSlots = [];
  }

  /** Whether a whole single-tile image can join a texture batch. */
  private canBatchRasterTexture(resource: WebGpuRasterLayerResource): boolean {
    const uniforms = resource.uniforms;
    // Monochrome, compressed-opaque, repeated, tiled and coverage images keep their own shader paths.
    return !!uniforms && uniforms[7] === 0 && uniforms[16] === 0 && !resource.repeatBuffer &&
      !resource.extraTiles?.length && !resource.compressionFormat && !resource.coverageTexture;
  }

  private ensureRasterTextureBatchPipeline(): boolean {
    if (this.rasterTextureBatchPipeline) return true;
    if (this.rasterTextureBatchUnavailable || this.rasterTextureBatchPending) return false;
    const device = this.gpuDevice;
    const scoped = typeof device.pushErrorScope === "function";
    const fallback = (error: unknown) => {
      if (this.isDisposed) return;
      this.rasterTextureBatchPending = false;
      this.rasterTextureBatchUnavailable = true;
      this.rasterTextureBatchLayout = null;
      console.warn("[HEPR] WebGPU raster texture batching unavailable; drawing original image layers.", error);
    };
    if (scoped) device.pushErrorScope("validation");
    let pipeline: any;
    try {
      const limits = device.limits ?? {};
      // The fragment stage also samples the clip store.
      const limit = Math.min(RASTER_BATCH_TEXTURES, Math.floor(Number(limits.maxSampledTexturesPerShaderStage ?? 16)) - 2);
      if (!(limit >= 2) || Number(limits.maxSamplersPerShaderStage ?? 16) < 2) {
        throw new Error("the device samples too few textures per shader stage");
      }
      const stage = (globalThis as any).GPUShaderStage;
      this.rasterTextureBatchLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: stage.VERTEX, buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES } },
        { binding: 1, visibility: stage.VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: stage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 3, visibility: stage.FRAGMENT, sampler: { type: "filtering" } },
        ...Array.from({ length: limit }, (_, slot) => ({ binding: RASTER_TEXTURE_BATCH_WGPU_FIRST_TEXTURE_BINDING + slot,
          visibility: stage.FRAGMENT, texture: { sampleType: "float" } }))
      ] });
      const layout = device.createPipelineLayout({
        bindGroupLayouts: [this.rasterTextureBatchLayout, this.vectorClipBindGroupLayout]
      });
      pipeline = this.createPipeline(createRasterTextureBatchWgsl(limit), "vsMain", "fsMain", layout, true);
      this.rasterTextureBatchTextureLimit = limit;
    } catch (error) {
      if (scoped) void device.popErrorScope().catch(() => {}); // Report the original exception below.
      fallback(error);
      return false;
    }
    if (!scoped) { this.rasterTextureBatchPipeline = pipeline; return true; }
    // createRenderPipeline can return an invalid object without throwing.
    // Publishing it before validation would invalidate the entire frame.
    this.rasterTextureBatchPending = true;
    const validation: Promise<unknown> = device.popErrorScope();
    void validation.then(error => {
      if (this.isDisposed) return;
      if (error) { fallback(error); return; }
      this.rasterTextureBatchPending = false;
      this.rasterTextureBatchPipeline = pipeline;
      this.requestFrame();
    }, fallback);
    return false;
  }

  /**
   * Draws the queued whole images with one instanced call. Each frame's
   * batches take consecutive slots, whose instance buffers and bind groups
   * persist, so unchanged batches upload and bind nothing new.
   */
  private drawRasterTextureBatch(pass: any, textures: readonly any[], count: number): void {
    const usage = (globalThis as any).GPUBufferUsage;
    const floats = RASTER_TEXTURE_BATCH_WGPU_INSTANCE_FLOATS, length = count * floats;
    let slot = this.rasterTextureBatchSlots[this.rasterTextureBatchCursor];
    if (!slot || slot.data.length < length) {
      // Most batches run out of texture slots long before the instance
      // limit. Grow geometrically and retain that capacity across frames.
      const data = new Float32Array(2 ** Math.ceil(Math.log2(count)) * floats);
      const buffer = this.gpuDevice.createBuffer({ size: data.byteLength, usage: usage.STORAGE | usage.COPY_DST });
      slot?.buffer.destroy();
      slot = { buffer, bindGroup: null, camera: null, textures: [], data, count: 0 };
      this.rasterTextureBatchSlots[this.rasterTextureBatchCursor] = slot;
    }
    this.rasterTextureBatchCursor++;
    const data = this.rasterTextureBatchInstances!;
    let changed = slot.count !== count;
    for (let i = 0; !changed && i < length; i++) changed = slot.data[i] !== data[i];
    if (changed) {
      slot.data.set(data.subarray(0, length));
      slot.count = count;
      this.gpuDevice.queue.writeBuffer(slot.buffer, 0, data.subarray(0, length));
    }
    const limit = this.rasterTextureBatchTextureLimit;
    let rebind = !slot.bindGroup || slot.camera !== this.cameraUniformBuffer;
    for (let i = 0; !rebind && i < limit; i++) rebind = slot.textures[i] !== (textures[i] ?? textures[0]);
    if (rebind) {
      // Every declared texture needs a binding; unused slots repeat the first.
      slot.textures = Array.from({ length: limit }, (_, i) => textures[i] ?? textures[0]);
      slot.camera = this.cameraUniformBuffer;
      slot.bindGroup = this.gpuDevice.createBindGroup({ layout: this.rasterTextureBatchLayout, entries: [
        { binding: 0, resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES } },
        { binding: 1, resource: { buffer: slot.buffer } },
        { binding: 2, resource: this.rasterLayerSampler },
        { binding: 3, resource: this.rasterLayerNearestSampler },
        ...slot.textures.map((texture, i) => ({ binding: RASTER_TEXTURE_BATCH_WGPU_FIRST_TEXTURE_BINDING + i,
          resource: this.rasterTextureView(texture) }))
      ] });
    }
    pass.setPipeline(this.rasterTextureBatchPipeline);
    pass.setBindGroup(0, slot.bindGroup);
    // Each instance carries its own clip root; group 1 supplies only the clip store.
    pass.setBindGroup(1, this.vectorClipBindGroups[1]);
    pass.draw(4, count, 0, 0);
    this.frameDrawCalls += 1;
  }

  private rasterTextureView(texture: any): any {
    let view = this.rasterTextureViews.get(texture);
    if (!view) { view = texture.createView(); this.rasterTextureViews.set(texture, view); }
    return view;
  }

  private ensureRasterStripPipeline(): void {
    if (this.rasterStripPipeline) return;
    const stage = (globalThis as any).GPUShaderStage;
    const bindGroupLayout = this.gpuDevice.createBindGroupLayout({ entries: [
      { binding: 0, visibility: stage.VERTEX,
        buffer: { type: "uniform", minBindingSize: CAMERA_UNIFORM_BUFFER_BYTES } },
      { binding: 1, visibility: stage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: stage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 3, visibility: stage.FRAGMENT, texture: { sampleType: "float" } }
    ] });
    const layout = this.gpuDevice.createPipelineLayout({
      bindGroupLayouts: [bindGroupLayout, this.vectorClipBindGroupLayout]
    });
    this.rasterStripPipeline = this.createPipeline(RASTER_STRIP_WGSL, "vsMain", "fsMain", layout, true);
  }

  private createRasterStripResource(batch: RasterStripBatch): WebGpuRasterStripResource {
    const textureUsage = (globalThis as any).GPUTextureUsage;
    const bufferUsage = (globalThis as any).GPUBufferUsage;
    const texture = this.gpuDevice.createTexture({
      size: { width: batch.width, height: batch.height, depthOrArrayLayers: 1 },
      format: "rgba8unorm",
      usage: textureUsage.TEXTURE_BINDING | textureUsage.COPY_DST
    });
    let instanceBuffer: any = null;
    try {
      this.writeRgba8Texture(texture, batch.width, batch.height, batch.data);
      instanceBuffer = this.gpuDevice.createBuffer({
        size: batch.instances.byteLength,
        usage: bufferUsage.STORAGE | bufferUsage.COPY_DST
      });
      this.gpuDevice.queue.writeBuffer(instanceBuffer, 0, batch.instances);
      const bindGroup = this.gpuDevice.createBindGroup({
        layout: this.rasterStripPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES } },
          { binding: 1, resource: { buffer: instanceBuffer } },
          { binding: 2, resource: this.rasterLayerSampler },
          { binding: 3, resource: texture.createView() }
        ]
      });
      const resource = { first: batch.first, count: batch.count, texture, instanceBuffer, bindGroup };
      this.rasterStripAllocationBytes.set(resource, batch.width * batch.height * 4 + batch.instances.byteLength);
      return resource;
    } catch (error) {
      instanceBuffer?.destroy();
      texture.destroy();
      throw error;
    }
  }

  private destroyPageBackgroundResources(): void {
    for (const batch of this.pageBackgroundResources) batch.instanceBuffer.destroy();
    this.pageBackgroundResources = [];
    this.pageBackgroundInstances = new Float32Array(0);
    this.pageBackgroundVisiblePages = new Uint32Array(0);
    this.pageBackgroundVisibleCount = -1;
  }

  private uploadPageBackgroundTexture(): void {
    const alphaByte = Math.round(this.pageBackgroundColor[3] * 255);
    const alphaScale = alphaByte / 255;
    const rgba = new Uint8Array([
      Math.round(this.pageBackgroundColor[0] * alphaScale * 255),
      Math.round(this.pageBackgroundColor[1] * alphaScale * 255),
      Math.round(this.pageBackgroundColor[2] * alphaScale * 255),
      alphaByte
    ]);

    if (!this.pageBackgroundTexture) {
      this.pageBackgroundTexture = this.createRgba8Texture(1, 1, rgba);
      return;
    }

    this.writeRgba8Texture(this.pageBackgroundTexture, 1, 1, rgba, 0);
  }

  /** Upload one image, as tiles when it exceeds this device's texture limit. */
  private createRasterLayerResource(
    source: RasterLayerSource, index: number, planInput?: RasterTilePlan, compressionFormatInput?: RasterCompressionFormat | null, prepared?: PreparedRasterPixels
  ): WebGpuRasterLayerResource {
    const matrix = new Float32Array(6);
    if (source.matrix.length >= 6) {
      matrix.set(source.matrix.subarray(0, 6));
    } else {
      matrix[0] = 1;
      matrix[3] = 1;
    }
    const maxTextureSize = this.maxTextureSize();
    const memoryPlan = planInput ? undefined : this.planRasterLayerMemory([this.prepareRasterSource(source)]);
    const plan = planInput ?? memoryPlan!.plans[0];
    const compressionFormat = compressionFormatInput === undefined ? memoryPlan?.compressionFormats[0] ?? null : compressionFormatInput;
    const cached = source.repeat ? null : this.getRasterResourceCache().take(source, plan, compressionFormat);
    if (cached) { this.recordPerformanceTransition("rasterUpload.cacheHit", 0); return cached; }
    const uploadStarted = performance.now();
    prepared ??= source.gpuPreparation;
    if (prepared && !sameRasterTilePlan(prepared.plan, plan)) prepared = undefined;
    // Legacy HEPs retain RGBA bytes; exact two-color images can use the same
    // packed path without changing the container or the source scene.
    const monochrome = source.monochrome ?? (!source.gpuCompression && source.width * source.height >= 256
      ? detectMonochromeRaster(source.data, source.width, source.height) : undefined);
    if (!this.rasterResolutionPlanner) reportRasterTileDownscale(index, {
      width: source.width, height: source.height, data: monochrome?.data ?? source.data,
      ...(monochrome ? { monochrome } : {})
    }, plan, maxTextureSize);
    const packed = monochrome && !isRasterTilePlanDownscaled(source, plan) ? monochrome : undefined;
    const coverage = !!monochrome && !packed && !!this.rasterResolutionPlanner;
    const encoded = !monochrome && hasPreparedRasterCompression(source, plan, compressionFormat)
      ? source.gpuCompression!.tiles : undefined;
    const pixels = encoded ? undefined : prepared?.pixels ?? (packed ? undefined : coverage ? monochromeCoverageTilePixels(monochrome!, source.width, source.height, plan)
      : rasterTilePixels(monochrome ? {
      width: source.width, height: source.height,
      data: new Uint8Array(0), monochrome
    } : source, plan));
    const tiles: WebGpuRasterTileResource[] = [];
    let compactSavings = 0;
    try {
      for (const [tileIndex, tile] of plan.tiles.entries()) {
        const tileMonochrome = packed ? prepared?.monochromeTiles?.[tileIndex] ?? monochromeRasterTile(packed, source.width, source.height, tile) : coverage ? monochrome : undefined;
        const compressed = !tileMonochrome && compressionFormat
          ? encoded ? this.rasterCompression?.createTextureFromEncoded(tile.width, tile.height, encoded[tileIndex])
            : this.rasterCompression?.createTexture(tile.width, tile.height, pixels![tileIndex]) : null;
        if (compressionFormat && !compressed) {
          for (const value of tiles) destroyRasterTileResource(value);
          tiles.length = 0;
          // Compression's planned allowance cannot be spent on full-size RGBA.
          const fallback = planSceneRasterMemory([source], maxTextureSize,
            estimateRasterTilePlanBytes(plan, false, compressionFormat));
          reportRasterMemoryBudget(fallback, this);
          return this.createRasterLayerResource(source, index, fallback.plans[0], null);
        }
        const textures = packed || coverage
          ? this.createMonochromeTextures(tile.width, tile.height, tileMonochrome!, prepared?.coverageAtlases?.[tileIndex],
            coverage ? pixels![tileIndex] : undefined, prepared?.compactAtlases?.[tileIndex], !!prepared?.compactAtlases, source.interpolate)
          : { texture: compressed?.texture ?? this.createRgba8Texture(tile.width, tile.height, pixels![tileIndex]) };
        if ("compactBytes" in textures && textures.compactBytes !== undefined) compactSavings +=
          estimateRasterTextureBytes(tile.width, tile.height, !!packed, null, coverage) - textures.compactBytes;
        const uploadedTile: RasterTile = compressed ? { ...tile, uv: [
          tile.uv[0] * compressed.uvScale[0], tile.uv[1] * compressed.uvScale[1],
          tile.uv[2] * compressed.uvScale[0], tile.uv[3] * compressed.uvScale[1]
        ] } : tile;
        try {
          tiles.push(this.createRasterTileResource(matrix, textures.texture, source.opacity ?? 1, uploadedTile,
            "coverageTexture" in textures ? textures.coverageTexture : undefined, tileMonochrome, !!compressed, coverage,
            "compact" in textures && !!textures.compact, source.interpolate));
        } catch (error) {
          textures.texture.destroy();
          if ("coverageTexture" in textures && textures.coverageTexture !== textures.texture) textures.coverageTexture.destroy();
          throw error;
        }
      }
    } catch (error) {
      for (const tile of tiles) destroyRasterTileResource(tile);
      throw error;
    }
    let repeatBuffer: any;
    let repeatCount: number | undefined;
    let extraRepeatBuffers: { buffer: any; count: number }[] | undefined;
    if (source.repeat) {
      const chunks: { buffer: any; count: number }[] = [];
      try {
        this.getRasterRepeatPipeline();
        const instances = buildRasterRepeatInstances(source.repeat);
        const reportedLimit = this.gpuDevice.limits?.maxBufferSize;
        if (reportedLimit !== undefined && (!Number.isSafeInteger(reportedLimit) || reportedLimit < 24)) {
          throw new RangeError("Raster repeat matrices cannot fit the device vertex-buffer capacity.");
        }
        // Respect actual hardware buffers and the draw API's unsigned instance count.
        // Mocks without a reported device limit retain the ordinary single buffer.
        const cellsPerBuffer = Math.min(Math.floor((reportedLimit ?? instances.byteLength) / 24), 0xffffffff);
        const usage = (globalThis as any).GPUBufferUsage;
        repeatCount = instances.length / 6;
        for (let first = 0; first < repeatCount; first += cellsPerBuffer) {
          const count = Math.min(cellsPerBuffer, repeatCount - first);
          const buffer = this.gpuDevice.createBuffer({ size: count * 24, usage: (usage.VERTEX ?? 32) | usage.COPY_DST });
          chunks.push({ buffer, count });
          this.gpuDevice.queue.writeBuffer(buffer, 0, instances.subarray(first * 6, (first + count) * 6));
        }
        repeatBuffer = chunks[0].buffer;
        if (chunks.length > 1) extraRepeatBuffers = chunks.slice(1);
      } catch (error) {
        for (const chunk of chunks) chunk.buffer.destroy();
        for (const tile of tiles) destroyRasterTileResource(tile);
        throw error;
      }
    }
    const paintOrder = source.paintOrder ?? 0, pageIndex = source.pageIndex ?? 0;
    const [first, ...extraTiles] = tiles;
    const resource: WebGpuRasterLayerResource = {
      ...first,
      ...(repeatBuffer ? { repeatBuffer, repeatCount, ...(extraRepeatBuffers ? { extraRepeatBuffers } : {}) } : {}),
      rasterPlan: plan,
      estimatedBytes: estimateRasterSourcePlanBytes({ width: source.width, height: source.height,
        monochrome, reducedMonochrome: coverage }, plan, compressionFormat) - compactSavings + plan.tiles.length * RASTER_UNIFORM_BUFFER_BYTES + (repeatCount ?? 0) * 24,
      ...(compressionFormat ? { compressionFormat } : {}),
      ...(extraTiles.length > 0 ? { extraTiles } : {}),
      paintOrder: Number.isFinite(paintOrder) ? paintOrder : 0,
      pageIndex: Number.isFinite(pageIndex) ? Math.max(0, Math.trunc(pageIndex)) : 0
    };
    if (monochrome) rememberMonochromePlanBytes({ width: source.width, height: source.height, monochrome }, plan,
      resource.estimatedBytes! - plan.tiles.length * RASTER_UNIFORM_BUFFER_BYTES - (repeatCount ?? 0) * 24);
    this.recordPerformanceTransition("rasterUpload.submit", performance.now() - uploadStarted);
    return source.repeat ? resource : this.getRasterResourceCache().remember(resource, source, plan, compressionFormat);
  }

  private createRasterTileResource(
    matrix: Float32Array, texture: any, opacity: number, tile: RasterTile,
    coverageTexture?: any, monochrome?: MonochromeRaster, compressedOpaque = false, coverageOnly = false, compact = false, interpolate?: boolean
  ): WebGpuRasterTileResource {
    const gpuBufferUsage = (globalThis as any).GPUBufferUsage;
    const rasterUniforms = new Float32Array(RASTER_UNIFORM_FLOATS);
    rasterUniforms[0] = matrix[0];
    rasterUniforms[1] = matrix[1];
    rasterUniforms[2] = matrix[2];
    rasterUniforms[3] = matrix[3];
    rasterUniforms[4] = matrix[4];
    rasterUniforms[5] = matrix[5];
    rasterUniforms[6] = opacity;
    rasterUniforms[7] = monochrome ? interpolate === false ? (tile.width + 0.25) * (coverageOnly ? -1 : 1)
      : compact ? tile.width + 0.5 : tile.width * (coverageOnly ? -1 : 1) : 0;
    rasterUniforms.set(tile.quad, 8);
    rasterUniforms.set(tile.uv, 12);
    if (compressedOpaque) rasterUniforms[16] = 1;
    if (monochrome) {
      for (let endpoint = 0; endpoint < 2; endpoint++) {
        const offset = endpoint * 4, alpha = monochrome.colors[offset + 3];
        // Match the RGBA upload's byte-rounded premultiplication.
        for (let channel = 0; channel < 3; channel++) {
          rasterUniforms[16 + offset + channel] = Math.round(monochrome.colors[offset + channel] * alpha / 255) / 255;
        }
        rasterUniforms[19 + offset] = alpha / 255;
      }
    }
    assertUniformBufferSizeMatches(rasterUniforms, RASTER_UNIFORM_BUFFER_BYTES, "raster");

    const uniformBuffer = this.gpuDevice.createBuffer({
      size: RASTER_UNIFORM_BUFFER_BYTES,
      usage: gpuBufferUsage.UNIFORM | gpuBufferUsage.COPY_DST
    });
    try {
      this.gpuDevice.queue.writeBuffer(uniformBuffer, 0, rasterUniforms);

      const bindGroup = this.gpuDevice.createBindGroup({
        layout: this.rasterPipeline.getBindGroupLayout(0),
        entries: [
          {
            binding: 0,
            resource: { buffer: this.cameraUniformBuffer, size: CAMERA_UNIFORM_BUFFER_BYTES }
          },
          {
            binding: 1,
            resource: { buffer: uniformBuffer, size: RASTER_UNIFORM_BUFFER_BYTES }
          },
          {
            binding: 2,
            resource: interpolate === false ? this.rasterLayerNearestSampler : this.rasterLayerSampler
          },
          {
            binding: 3,
            resource: texture.createView()
          },
          {
            binding: 4,
            resource: (coverageTexture ?? texture).createView()
          }
        ]
      });

      return { texture, ...(coverageTexture ? { coverageTexture } : {}), uniformBuffer, bindGroup,
        uniforms: rasterUniforms, nearest: interpolate === false };
    } catch (error) {
      try {
        uniformBuffer.destroy();
      } catch {
        // Preserve the resource-creation error.
      }
      throw error;
    }
  }

  /** Canonical strokes and LOD-only records are written in place, never combined on the CPU. */
  private createStrokeTextures(width: number, height: number, records: StrokeRecords): void {
    this.segmentTextureA = this.createStrokeFieldTexture(width, height, records, "endpoints");
    this.segmentTextureB = this.createStrokeFieldTexture(width, height, records, "primitiveMeta");
    this.segmentTextureC = this.createStrokeFieldTexture(width, height, records, "styles");
    this.segmentTextureD = this.createStrokeFieldTexture(width, height, records, "primitiveBounds");
  }

  private createStrokeFieldTexture(width: number, height: number, records: StrokeRecords, field: StrokeRecordField): any {
    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;
    if (records.count > width * height) {
      throw new Error(`Texture source data exceeds texture size (${records.count} > ${width * height} texels).`);
    }
    const texture = this.gpuDevice.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: "rgba32float",
      usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
    });
    // writeTexture needs no 256-byte row alignment, and new textures start
    // zero-filled, so every row is written straight from its source view.
    for (const rows of strokeTextureRows(records, field, width)) {
      this.gpuDevice.queue.writeTexture({ texture, origin: [0, rows.y] }, rows.data,
        { bytesPerRow: rows.width * 16 }, { width: rows.width, height: rows.height, depthOrArrayLayers: 1 });
    }
    return texture;
  }

  private createFloatTexture(width: number, height: number, source: Float32Array): any {
    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;

    const texture = this.gpuDevice.createTexture({
      size: {
        width,
        height,
        depthOrArrayLayers: 1
      },
      format: "rgba32float",
      usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
    });

    this.writeFloatTexture(texture, width, height, source);

    return texture;
  }

  private createRgba8Texture(width: number, height: number, source: Uint8Array): any {
    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;
    const mipChain = buildRgbaMipChain(source, width, height);

    const texture = this.gpuDevice.createTexture({
      size: {
        width,
        height,
        depthOrArrayLayers: 1
      },
      format: "rgba8unorm",
      mipLevelCount: mipChain.length,
      usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
    });

    try {
      for (let mipLevel = 0; mipLevel < mipChain.length; mipLevel += 1) {
        const level = mipChain[mipLevel];
        const padded = createPaddedByteTextureData(level.data, level.width, level.height);
        this.writeRgba8Texture(texture, level.width, level.height, padded, mipLevel);
      }
      return texture;
    } catch (error) { texture.destroy(); throw error; }
  }

  private createR8Texture(width: number, height: number, source: Uint8Array, preparedMips?: SingleChannelUint8MipLevel[]): any {
    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;
    const mipChain = preparedMips ?? buildSingleChannelUint8MipChain(source, width, height);

    const texture = this.gpuDevice.createTexture({
      size: {
        width,
        height,
        depthOrArrayLayers: 1
      },
      format: "r8unorm",
      mipLevelCount: mipChain.length,
      usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
    });

    for (let mipLevel = 0; mipLevel < mipChain.length; mipLevel += 1) {
      const level = mipChain[mipLevel];
      const padded = createPaddedByteTextureData(level.data, level.width, level.height, 1);
      this.writeR8Texture(texture, level.width, level.height, padded, mipLevel);
    }
    return texture;
  }

  /** Exact packed bits or an R8 display base, with separate four-bit coverage mips. */
  private createMonochromeTextures(width: number, height: number, source: MonochromeRaster,
    preparedAtlas?: PackedMonochromeCoverageAtlas, coveragePixels?: Uint8Array, preparedCompact?: CompactMonochromeAtlas,
    compactPrepared = false, interpolate?: boolean): {
    texture: any; coverageTexture: any; compact?: boolean; compactBytes?: number;
  } {
    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;
    const packedWidth = coveragePixels ? width : Math.ceil(width / 8);
    const atlas = preparedAtlas ?? (coveragePixels ? buildPackedCoverageMipAtlas(coveragePixels, width, height)
      : buildPackedMonochromeMipAtlas(source, width, height));
    const compact = interpolate === false ? undefined : compactPrepared ? preparedCompact : buildCompactMonochromeAtlas(source, width, height, atlas, coveragePixels);
    if (compact) {
      const texture = this.createRgba8DataTexture(compact.width, compact.height, compact.data);
      return { texture, coverageTexture: texture, compact: true, compactBytes: compact.data.length };
    }
    const texture = this.gpuDevice.createTexture({
      size: { width: packedWidth, height, depthOrArrayLayers: 1 },
      format: "r8unorm",
      usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
    });
    let coverageTexture: any = null;
    try {
      this.writeR8Texture(texture, packedWidth, height, coveragePixels ?? source.data);
      coverageTexture = this.gpuDevice.createTexture({
        size: { width: atlas.width, height: atlas.height, depthOrArrayLayers: 1 },
        format: "r8unorm",
        mipLevelCount: 1,
        usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
      });
      this.writeR8Texture(coverageTexture, atlas.width, atlas.height, atlas.data);
      return { texture, coverageTexture };
    } catch (error) {
      texture.destroy();
      coverageTexture?.destroy();
      throw error;
    }
  }

  private createRgba8DataTexture(width: number, height: number, source: Uint8Array): any {
    const gpuTextureUsage = (globalThis as any).GPUTextureUsage;

    const texture = this.gpuDevice.createTexture({
      size: {
        width,
        height,
        depthOrArrayLayers: 1
      },
      format: "rgba8unorm",
      usage: gpuTextureUsage.TEXTURE_BINDING | gpuTextureUsage.COPY_DST
    });

    try {
      const padded = createPaddedByteTextureData(source, width, height, 4);
      this.writeRgba8Texture(texture, width, height, padded);
      return texture;
    } catch (error) { texture.destroy(); throw error; }
  }

  private writeFloatTexture(texture: any, width: number, height: number, data: Float32Array): void {
    const expectedLength = width * height * 4;
    if (data.length > expectedLength) {
      throw new Error(`Texture source data exceeds texture size (${data.length} > ${expectedLength}).`);
    }
    // writeTexture does not require the 256-byte row alignment of buffer-to-
    // texture copies. Newly allocated texture texels are zero-initialized, so
    // upload the existing rows directly and leave the unused suffix untouched.
    const rowLength = width * 4;
    const fullRows = Math.floor(data.length / rowLength);
    const batchRows = Math.max(1, Math.floor(4 * 1024 * 1024 / (rowLength * 4)));
    for (let row = 0; row < fullRows; row += batchRows) {
      const rows = Math.min(batchRows, fullRows - row);
      this.gpuDevice.queue.writeTexture(
        { texture, origin: [0, row] },
        data.subarray(row * rowLength, (row + rows) * rowLength),
        { bytesPerRow: rowLength * 4 },
        { width, height: rows, depthOrArrayLayers: 1 }
      );
    }
    const remainder = data.length - fullRows * rowLength;
    if (remainder > 0) {
      let tail = data.subarray(fullRows * rowLength);
      if (remainder % 4 !== 0) {
        const padded = new Float32Array(Math.ceil(remainder / 4) * 4);
        padded.set(tail);
        tail = padded;
      }
      this.gpuDevice.queue.writeTexture({ texture, origin: [0, fullRows] }, tail, {},
        { width: tail.length / 4, height: 1, depthOrArrayLayers: 1 });
    }
  }

  private writeRgba8Texture(texture: any, width: number, height: number, data: Uint8Array, mipLevel = 0): void {
    const bytesPerRowUnpadded = width * 4;
    const bytesPerRowAligned = alignTo(bytesPerRowUnpadded, 256);

    if (height <= 1 && bytesPerRowUnpadded === bytesPerRowAligned) {
      this.gpuDevice.queue.writeTexture(
        { texture, mipLevel },
        data,
        { offset: 0 },
        { width, height, depthOrArrayLayers: 1 }
      );
      return;
    }

    if (bytesPerRowUnpadded === bytesPerRowAligned) {
      this.gpuDevice.queue.writeTexture(
        { texture, mipLevel },
        data,
        { offset: 0, bytesPerRow: bytesPerRowUnpadded, rowsPerImage: height },
        { width, height, depthOrArrayLayers: 1 }
      );
      return;
    }

    const paddedBytes = new Uint8Array(bytesPerRowAligned * height);
    for (let row = 0; row < height; row += 1) {
      const srcOffset = row * bytesPerRowUnpadded;
      const dstOffset = row * bytesPerRowAligned;
      paddedBytes.set(data.subarray(srcOffset, srcOffset + bytesPerRowUnpadded), dstOffset);
    }

    this.gpuDevice.queue.writeTexture(
      { texture, mipLevel },
      paddedBytes,
      { offset: 0, bytesPerRow: bytesPerRowAligned, rowsPerImage: height },
      { width, height, depthOrArrayLayers: 1 }
    );
  }

  private writeR8Texture(texture: any, width: number, height: number, data: Uint8Array, mipLevel = 0): void {
    const bytesPerRowUnpadded = width;
    const bytesPerRowAligned = alignTo(bytesPerRowUnpadded, 256);

    if (height <= 1 && bytesPerRowUnpadded === bytesPerRowAligned) {
      this.gpuDevice.queue.writeTexture(
        { texture, mipLevel },
        data,
        { offset: 0 },
        { width, height, depthOrArrayLayers: 1 }
      );
      return;
    }

    if (bytesPerRowUnpadded === bytesPerRowAligned) {
      this.gpuDevice.queue.writeTexture(
        { texture, mipLevel },
        data,
        { offset: 0, bytesPerRow: bytesPerRowUnpadded, rowsPerImage: height },
        { width, height, depthOrArrayLayers: 1 }
      );
      return;
    }

    const paddedBytes = new Uint8Array(bytesPerRowAligned * height);
    for (let row = 0; row < height; row += 1) {
      const srcOffset = row * bytesPerRowUnpadded;
      const dstOffset = row * bytesPerRowAligned;
      paddedBytes.set(data.subarray(srcOffset, srcOffset + bytesPerRowUnpadded), dstOffset);
    }

    this.gpuDevice.queue.writeTexture(
      { texture, mipLevel },
      paddedBytes,
      { offset: 0, bytesPerRow: bytesPerRowAligned, rowsPerImage: height },
      { width, height, depthOrArrayLayers: 1 }
    );
  }

  private clearToScreen(): void {
    const view = this.gpuContext.getCurrentTexture().createView();
    const encoder = this.createFrameEncoder();
    const pass = beginPdfManagedRenderPass(encoder, {
      label: "frame",
      colorAttachments: [
        {
          view,
          clearValue: CLEAR_COLOR,
          loadOp: "clear",
          storeOp: "store"
        }
      ]
    });

    pass.end();
    this.gpuDevice.queue.submit([encoder.finish()]);
  }

  private destroyDataResources(): void {
    this.fillCoverageMetadata = null;
    this.fillDrawData = null;
    this.destroyVectorLodResources();
    this.vectorLodRuntime = null;
    this.strokeBindGroupAll = null;
    this.strokeBindGroupVisible = null;
    this.fillBindGroup = null;
    this.gradientFillBindGroup = null;
    this.gradientStrokeBindGroup = null;
    this.textBindGroup = null;
    if (this.textInstanceIdBuffer) {
      this.textInstanceIdBuffer.destroy();
      this.textInstanceIdBuffer = null;
    }
    this.destroyPageBackgroundResources();
    this.destroyRasterLayerResources();

    const textures = [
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
      ...this.gradientMetaTextures,
      this.gradientLutTexture,
      ...this.gradientFillTextures,
      ...this.gradientStrokeTextures
    ];

    for (const texture of textures) {
      if (texture) {
        texture.destroy();
      }
    }

    this.segmentTextureA = null;
    this.segmentTextureB = null;
    this.segmentTextureC = null;
    this.segmentTextureD = null;
    this.fillPathMetaTextureA = null;
    this.fillPathMetaTextureB = null;
    this.fillPathMetaTextureC = null;
    this.fillSegmentTextureA = null;
    this.fillSegmentTextureB = null;
    this.textInstanceTextureA = null;
    this.textInstanceTextureB = null;
    this.textInstanceTextureC = null;
    this.textGlyphMetaTextureA = null;
    this.textGlyphMetaTextureB = null;
    this.textGlyphRasterMetaTexture = null;
    this.textGlyphSegmentTextureA = null;
    this.textGlyphSegmentTextureB = null;
    this.textRasterAtlasTexture = null;
    this.gradientMetaTextures = [];
    this.gradientLutTexture = null; this.gradientLutView = null;
    this.gradientFillTextures = [];
    this.gradientStrokeTextures = [];
    this.gradientData = null;
    this.gradientMeshBuffer?.destroy(); this.gradientMeshBuffer = null;
    this.gradientMeshRanges = new Uint32Array(0);
    this.orderedGradientPaintCommands = [];
    this.gradientPaintRequiresDirectRendering = false;
  }

  clientToScenePoint(clientX: number, clientY: number): { x: number; y: number } | null {
    return this.clientToWorld(clientX, clientY);
  }

  sceneToClientPoint(sceneX: number, sceneY: number): { x: number; y: number } | null {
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

    this.markInteraction();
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
}

function destroyRasterTileResource(tile: WebGpuRasterTileResource): void {
  tile.repeatBuffer?.destroy();
  for (const chunk of tile.extraRepeatBuffers ?? []) chunk.buffer.destroy();
  tile.texture?.destroy();
  if (tile.coverageTexture !== tile.texture) tile.coverageTexture?.destroy();
  tile.uniformBuffer?.destroy();
}

function destroyRasterLayerResource(layer: WebGpuRasterLayerResource): void {
  destroyRasterTileResource(layer);
  for (const tile of layer.extraTiles ?? []) destroyRasterTileResource(tile);
}

function createPaddedByteTextureData(source: Uint8Array, width: number, height: number, bytesPerPixel = 4): Uint8Array {
  const expectedLength = width * height * bytesPerPixel;
  if (source.length > expectedLength) {
    throw new Error(`Texture source data exceeds texture size (${source.length} > ${expectedLength}).`);
  }

  const padded = new Uint8Array(expectedLength);
  padded.set(source);
  return padded;
}

function packNormalizedUint8TextureData(source: Float32Array, texelCount: number): Uint8Array {
  const out = new Uint8Array(texelCount * 4);
  const sourceLength = Math.min(source.length, out.length);
  for (let i = 0; i < sourceLength; i += 1) {
    out[i] = Math.round(clamp(source[i], 0, 1) * 255);
  }
  return out;
}

function buildRgbaMipChain(source: Uint8Array, width: number, height: number): Array<{ width: number; height: number; data: Uint8Array }> {
  const chain: Array<{ width: number; height: number; data: Uint8Array }> = [];
  let levelWidth = Math.max(1, Math.trunc(width));
  let levelHeight = Math.max(1, Math.trunc(height));
  let levelData = source;

  chain.push({ width: levelWidth, height: levelHeight, data: levelData });

  while (levelWidth > 1 || levelHeight > 1) {
    const nextWidth = Math.max(1, levelWidth >> 1);
    const nextHeight = Math.max(1, levelHeight >> 1);
    const nextData = new Uint8Array(nextWidth * nextHeight * 4);

    for (let y = 0; y < nextHeight; y += 1) {
      const srcY0 = Math.min(levelHeight - 1, y * 2);
      const srcY1 = Math.min(levelHeight - 1, srcY0 + 1);

      for (let x = 0; x < nextWidth; x += 1) {
        const srcX0 = Math.min(levelWidth - 1, x * 2);
        const srcX1 = Math.min(levelWidth - 1, srcX0 + 1);

        const i00 = (srcY0 * levelWidth + srcX0) * 4;
        const i01 = (srcY0 * levelWidth + srcX1) * 4;
        const i10 = (srcY1 * levelWidth + srcX0) * 4;
        const i11 = (srcY1 * levelWidth + srcX1) * 4;

        const outIndex = (y * nextWidth + x) * 4;
        nextData[outIndex] = ((levelData[i00] + levelData[i01] + levelData[i10] + levelData[i11]) + 2) >> 2;
        nextData[outIndex + 1] = ((levelData[i00 + 1] + levelData[i01 + 1] + levelData[i10 + 1] + levelData[i11 + 1]) + 2) >> 2;
        nextData[outIndex + 2] = ((levelData[i00 + 2] + levelData[i01 + 2] + levelData[i10 + 2] + levelData[i11 + 2]) + 2) >> 2;
        nextData[outIndex + 3] = ((levelData[i00 + 3] + levelData[i01 + 3] + levelData[i10 + 3] + levelData[i11 + 3]) + 2) >> 2;
      }
    }

    chain.push({ width: nextWidth, height: nextHeight, data: nextData });
    levelWidth = nextWidth;
    levelHeight = nextHeight;
    levelData = nextData;
  }

  return chain;
}

function assertUniformBufferSizeMatches(data: Float32Array, requiredBytes: number, label: string): void {
  const byteLength = data.byteLength;
  if (byteLength > requiredBytes) {
    throw new Error(`${label} uniform data (${byteLength} bytes) exceeds buffer size ${requiredBytes} bytes.`);
  }
}

function prepareNativeTextUploadArrays(
  scene: VectorScene,
  textLodData: TextLodBuildData | null,
  instanceDims: TextureDimensions,
  glyphDims: TextureDimensions,
  segmentDims: TextureDimensions
): NativeTextUploadArrays {
  const arrays: NativeTextUploadArrays = {
    textInstanceA: new Float32Array(instanceDims.width * instanceDims.height * 4),
    textInstanceB: new Float32Array(instanceDims.width * instanceDims.height * 4),
    textInstanceC: new Float32Array(instanceDims.width * instanceDims.height * 4),
    textGlyphMetaA: new Float32Array(glyphDims.width * glyphDims.height * 4),
    textGlyphMetaB: new Float32Array(glyphDims.width * glyphDims.height * 4),
    textGlyphSegmentsA: new Float32Array(segmentDims.width * segmentDims.height * 4),
    textGlyphSegmentsB: new Float32Array(segmentDims.width * segmentDims.height * 4)
  };
  if (textLodData) {
    appendTextLodCombinedPayload(scene, textLodData, arrays);
  } else {
    arrays.textInstanceA.set(scene.textInstanceA);
    arrays.textInstanceB.set(scene.textInstanceB);
    arrays.textInstanceC.set(scene.textInstanceC);
    arrays.textGlyphMetaA.set(scene.textGlyphMetaA);
    arrays.textGlyphMetaB.set(scene.textGlyphMetaB);
    arrays.textGlyphSegmentsA.set(scene.textGlyphSegmentsA);
    arrays.textGlyphSegmentsB.set(scene.textGlyphSegmentsB);
  }
  writeTextGlyphInkDensities(scene.textGlyphCount + (textLodData ? 1 : 0), arrays.textGlyphMetaA,
    arrays.textGlyphMetaB, arrays.textGlyphSegmentsA, arrays.textGlyphSegmentsB);
  const clipRectCount = Math.floor((scene.textClipRects?.length ?? 0) / 4);
  if (clipRectCount > 0) {
    const clipMetaOffset = scene.textGlyphCount + (textLodData ? 1 : 0);
    arrays.textGlyphMetaA.set(scene.textClipRects!, clipMetaOffset * 4);
    for (let instance = 0; instance < scene.textInstanceCount; instance += 1) {
      const offset = instance * 4 + 3;
      const reference = arrays.textInstanceB[offset];
      if (reference > 0) arrays.textInstanceB[offset] = clipMetaOffset + reference;
    }
  }
  return arrays;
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

function releaseOwnedWebGpuDevice(device: any, context: any): void {
  let firstError: unknown = null;
  try {
    if (typeof context?.unconfigure === "function") {
      context.unconfigure();
    }
  } catch (error) {
    firstError = error;
  }

  try {
    if (typeof device?.destroy === "function") {
      device.destroy();
    }
  } catch (error) {
    firstError ??= error;
  }

  if (firstError !== null) {
    throw firstError;
  }
}

function alignTo(value: number, alignment: number): number {
  if (alignment <= 1) {
    return value;
  }
  return Math.ceil(value / alignment) * alignment;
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

function normalizeVectorLodMode(value: VectorLodMode | undefined): VectorLodMode {
  if (value === "off" || value === "force") {
    return value;
  }
  return "auto";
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
