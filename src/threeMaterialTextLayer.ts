import { requireThreeWebGpuBackend, type ThreeWebGpuBackend } from "./threeMaterialBackend";
import { bindRawPageTransform, type ThreePageTransforms } from "./threePageTransforms";
import type { OrderedTextLodSelection } from "./orderedTextLod";
import type { OptionalContentSnapshot } from "./optionalContent";
import type { PrimitiveColorUpdate } from "./primitiveAppearance";
import { patchPrimitiveColorTexture } from "./threePrimitiveColors";
import { patchThreeEditorPreviewTexture } from "./threeEditorPreview";
import type { EditorPreviewSceneUpdate, EditorPreviewTexel } from "./editorPreviewSceneUpdate";
import { acquireThreeVectorClipTexture, initializeThreeVectorClip } from "./threeVectorClips";
import { ThreeVectorDrawRuns } from "./threeVectorDrawRuns";
import { bindThreePackedData, ThreePackedDataTextures } from "./threePackedDataTextures";
import type { ThreeVectorDrawPlan } from "./threeVectorDrawPlan";
import * as THREE from "three";

import {
  CORE_TEXT_FRAGMENT_SHADER_SOURCE,
  CORE_TEXT_VERTEX_SHADER_SOURCE
} from "./coreShaders";
import type { VectorScene } from "./pdfVectorExtractor";
import { writeTextGlyphInkDensities } from "./textGreekLod";
import { buildSingleChannelUint8MipChain } from "./singleChannelMipChain";
import {
  buildTextRasterAtlas,
  TEXT_RASTER_ATLAS_MAX_TEXTURE_SIZE,
  type TextRasterAtlas
} from "./textRasterAtlas";
import { configureStraightAlphaBlending } from "./threeMaterialBlending";
import { HEPR_THREE_LAYER_ORDER_TEXT } from "./threeLayerOrder";
import {
  normalizeThreeRawShaderSource,
  normalizeThreeTextRawFragmentShaderSource
} from "./threeRawShaderColorSpace";
import type { ThreeWebGpuTextMaterialState } from "./threeWebGpuTextMaterial";
import type { ThreeColorCompositing } from "./threeWebGpuColorSpace";
import type { ViewState } from "./webGlPdfRenderer";

interface TextLayerOptions {
  /** Canonical paints must not retain the temporary combined Text LOD arrays. */
  sourceScene?: VectorScene;
  pageTransforms?: ThreePageTransforms;
  drawPlan?: ThreeVectorDrawPlan;
  materialBackend?: "webgl" | "webgpu";
  webGpu?: ThreeWebGpuBackend;
  colorCompositing?: ThreeColorCompositing;
  strokeCurveEnabled: boolean;
  textVectorOnly: boolean;
  vectorOverride: [number, number, number, number];
  maxRasterAtlasTextureSize?: number;
  /**
   * Prefix of real glyphs eligible for raster-atlas sampling. Clustered Text
   * LOD appends an analytic solid-square glyph after this prefix.
   */
  rasterAtlasGlyphCount?: number;
  /**
   * WebGL: read the float stores from packed textures (see
   * `threePackedDataTextures.ts`). Defaults to true.
   */
  packDataTextures?: boolean;
}

interface ViewportPixels {
  width: number;
  height: number;
}

interface CullingBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class ThreeMaterialTextLayer {
  private readonly vectorClipTexture: THREE.DataTexture;
  private readonly releaseVectorClipTexture: () => void;
  private readonly orderedRuns: ThreeVectorDrawRuns | null;
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;

  private readonly textInstanceTextureA: THREE.DataTexture;
  private readonly textInstanceTextureB: THREE.DataTexture;
  private readonly textInstanceTextureC: THREE.DataTexture;
  private readonly textGlyphMetaTextureA: THREE.DataTexture;
  private readonly textGlyphMetaTextureB: THREE.DataTexture;
  private readonly textGlyphRasterMetaTexture: THREE.DataTexture;
  private readonly textGlyphSegmentTextureA: THREE.DataTexture;
  private readonly textGlyphSegmentTextureB: THREE.DataTexture;
  private readonly textRasterAtlasTexture: THREE.DataTexture;
  private readonly glyphResources: SharedGlyphResources;
  /** The WebGL material's packed instance and glyph meta stores; null for WebGPU or when packing is off. */
  private readonly packedData: ThreePackedDataTextures | null = null;

  private readonly viewportUniform: THREE.Vector2;
  private readonly cameraCenterUniform: THREE.Vector2;
  private readonly zoomUniform: { value: number };
  private readonly useLocalToClipUniform: { value: number };
  private readonly localToClipUniform: THREE.Matrix4;
  private readonly curveUniform: { value: number };
  private readonly vectorOnlyUniform: { value: number };
  private readonly vectorOverrideUniform: THREE.Vector4;
  private readonly rasterAtlasSizeUniform: THREE.Vector2;
  private webGpuState: ThreeWebGpuTextMaterialState | null = null;

  private readonly textInstanceCount: number;
  private readonly pageCount: number;
  private readonly pageRects: Float32Array;
  private readonly pageTextRanges: Uint32Array;
  private readonly sceneMinX: number;
  private readonly sceneMinY: number;
  private readonly sceneMaxX: number;
  private readonly sceneMaxY: number;
  private readonly textInstanceIds: Float32Array;
  private readonly textInstanceIndexAttribute: THREE.InstancedBufferAttribute;
  private readonly rangeStarts: Uint32Array;
  private readonly rangeCounts: Uint32Array;
  private readonly previousRangeStarts: Uint32Array;
  private readonly previousRangeCounts: Uint32Array;
  private previousRangeCount = -1;
  private editorMovedText: readonly number[] = [];
  private usingAllTextInstances = true;
  private usingExternalSelection = false;
  private externalSelectionCount = -1;
  private useLocalToClip = false;
  private renderedTextInstanceCount: number;

  constructor(scene: VectorScene, options: TextLayerOptions) {
    const pageBinding = options.pageTransforms?.instances("text", scene);
    const materialBackend = options.materialBackend ?? "webgl";
    const textInstanceCount = Math.max(0, scene.textInstanceCount | 0);
    const textGlyphCount = Math.max(0, scene.textGlyphCount | 0);
    const textGlyphSegmentCount = Math.max(0, scene.textGlyphSegmentCount | 0);
    const textClipRectCount = Math.floor((scene.textClipRects?.length ?? 0) / 4);

    const instanceTextureSize = chooseTextureSize(textInstanceCount);
    const glyphMetaTextureSize = chooseTextureSize(textGlyphCount + textClipRectCount);
    const glyphSegmentTextureSize = chooseTextureSize(textGlyphSegmentCount);

    this.textInstanceTextureA = createFloatTexture(
      scene.textInstanceA,
      textInstanceCount,
      instanceTextureSize.width,
      instanceTextureSize.height
    );
    const instanceB = textClipRectCount > 0
      ? new Float32Array(scene.textInstanceB)
      : scene.textInstanceB;
    const glyphMetaA = textClipRectCount > 0
      ? new Float32Array(glyphMetaTextureSize.width * glyphMetaTextureSize.height * 4)
      : scene.textGlyphMetaA;
    if (textClipRectCount > 0) {
      glyphMetaA.set(scene.textGlyphMetaA);
      glyphMetaA.set(scene.textClipRects!, textGlyphCount * 4);
      for (let instance = 0; instance < textInstanceCount; instance += 1) {
        const offset = instance * 4 + 3;
        if (instanceB[offset] > 0) instanceB[offset] += textGlyphCount;
      }
    }
    this.textInstanceTextureB = createFloatTexture(
      instanceB,
      textInstanceCount,
      instanceTextureSize.width,
      instanceTextureSize.height
    );
    this.textInstanceTextureC = createNormalizedByteTexture(
      scene.textInstanceC,
      textInstanceCount,
      instanceTextureSize.width,
      instanceTextureSize.height
    );

    this.textGlyphMetaTextureA = createFloatTexture(
      glyphMetaA,
      textGlyphCount + textClipRectCount,
      glyphMetaTextureSize.width,
      glyphMetaTextureSize.height
    );
    this.glyphResources = acquireGlyphResources(scene, rasterAtlasGlyphCountFor(scene, options), clampInt(
      options.maxRasterAtlasTextureSize ?? TEXT_RASTER_ATLAS_MAX_TEXTURE_SIZE,
      256,
      TEXT_RASTER_ATLAS_MAX_TEXTURE_SIZE
    ));
    this.textGlyphMetaTextureB = createFloatTexture(
      this.glyphResources.glyphMetaB,
      textGlyphCount,
      glyphMetaTextureSize.width,
      glyphMetaTextureSize.height
    );

    const rasterMetaData = new Float32Array(glyphMetaTextureSize.width * glyphMetaTextureSize.height * 4);
    const rasterAtlas = this.glyphResources.atlas;
    if (rasterAtlas) {
      rasterMetaData.set(rasterAtlas.glyphUvRects, 0);
    }
    this.textGlyphRasterMetaTexture = createFloatTexture(
      rasterMetaData,
      glyphMetaTextureSize.width * glyphMetaTextureSize.height,
      glyphMetaTextureSize.width,
      glyphMetaTextureSize.height
    );

    this.textGlyphSegmentTextureA = this.glyphResources.segmentTextureA;
    this.textGlyphSegmentTextureB = this.glyphResources.segmentTextureB;
    this.textRasterAtlasTexture = this.glyphResources.atlasTexture;
    this.rasterAtlasSizeUniform = rasterAtlas
      ? new THREE.Vector2(rasterAtlas.width, rasterAtlas.height)
      : new THREE.Vector2(1, 1);

    this.textInstanceCount = textInstanceCount;
    const pageLayout = resolvePageLayout(scene, textInstanceCount);
    this.pageCount = pageLayout.pageCount;
    this.pageRects = pageLayout.pageRects;
    this.pageTextRanges = pageLayout.pageTextRanges;
    this.sceneMinX = pageLayout.sceneMinX;
    this.sceneMinY = pageLayout.sceneMinY;
    this.sceneMaxX = pageLayout.sceneMaxX;
    this.sceneMaxY = pageLayout.sceneMaxY;
    this.rangeStarts = new Uint32Array(Math.max(1, this.pageCount));
    this.rangeCounts = new Uint32Array(Math.max(1, this.pageCount));
    this.previousRangeStarts = new Uint32Array(Math.max(1, this.pageCount));
    this.previousRangeCounts = new Uint32Array(Math.max(1, this.pageCount));
    this.renderedTextInstanceCount = textInstanceCount;

    this.textInstanceIds = new Float32Array(Math.max(1, textInstanceCount));
    for (let i = 0; i < textInstanceCount; i += 1) {
      this.textInstanceIds[i] = i;
    }
    const geometry = createTextGeometry(this.textInstanceIds, textInstanceCount);
    this.textInstanceIndexAttribute = geometry.getAttribute("aTextInstanceIndex") as THREE.InstancedBufferAttribute;
    this.viewportUniform = new THREE.Vector2(1, 1);
    this.cameraCenterUniform = new THREE.Vector2();
    this.zoomUniform = { value: 1 };
    this.useLocalToClipUniform = { value: 0 };
    this.localToClipUniform = new THREE.Matrix4();
    this.curveUniform = { value: options.strokeCurveEnabled ? 1 : 0 };
    this.vectorOnlyUniform = { value: options.textVectorOnly ? 1 : 0 };
    this.vectorOverrideUniform = new THREE.Vector4(
      options.vectorOverride[0],
      options.vectorOverride[1],
      options.vectorOverride[2],
      options.vectorOverride[3]
    );

    let material: THREE.Material;
    if (materialBackend === "webgpu") {
      const state = requireThreeWebGpuBackend(options.webGpu).createThreeWebGpuTextMaterial({
        colorCompositing: options.colorCompositing ?? "linear",
        textInstanceTextureA: this.textInstanceTextureA,
        textInstanceTextureB: this.textInstanceTextureB,
        textInstanceTextureC: this.textInstanceTextureC,
        textGlyphMetaTextureA: this.textGlyphMetaTextureA,
        textGlyphMetaTextureB: this.textGlyphMetaTextureB,
        textGlyphRasterMetaTexture: this.textGlyphRasterMetaTexture,
        textGlyphSegmentTextureA: this.textGlyphSegmentTextureA,
        textGlyphSegmentTextureB: this.textGlyphSegmentTextureB,
        textRasterAtlasTexture: this.textRasterAtlasTexture,
        textRasterAtlasSize: this.rasterAtlasSizeUniform,
        textInstanceTextureWidth: instanceTextureSize.width,
        textGlyphTextureWidth: glyphMetaTextureSize.width,
        textSegmentTextureWidth: glyphSegmentTextureSize.width,
        viewport: this.viewportUniform,
        cameraCenter: this.cameraCenterUniform,
        localToClip: this.localToClipUniform,
        pageBinding,
        vectorOverride: this.vectorOverrideUniform,
        strokeCurveEnabled: options.strokeCurveEnabled,
        textVectorOnly: options.textVectorOnly
      });
      state.zoomUniform.value = this.zoomUniform.value;
      state.useLocalToClipUniform.value = this.useLocalToClipUniform.value;
      this.webGpuState = state;
      material = state.material;
    } else {
      const stores = {
        uTextInstanceTexA: this.textInstanceTextureA,
        uTextInstanceTexB: this.textInstanceTextureB,
        uTextGlyphMetaTexA: this.textGlyphMetaTextureA,
        uTextGlyphMetaTexB: this.textGlyphMetaTextureB,
        uTextGlyphRasterMetaTex: this.textGlyphRasterMetaTexture
      };
      const glyphStores = {
        uTextGlyphSegmentTexA: this.textGlyphSegmentTextureA,
        uTextGlyphSegmentTexB: this.textGlyphSegmentTextureB
      };
      const pack = options.packDataTextures !== false;
      const packed = this.packedData = pack
        ? new ThreePackedDataTextures("Text", Object.entries(stores).map(([name, texture]) => ({ name, texture })))
        : null;
      // Glyph outlines are shared by every text layer of the glyph store, so
      // their packed texture is too.
      const glyphPacked = pack ? glyphPackedData(this.glyphResources, glyphStores) : null;
      const packs = [packed, glyphPacked].filter((entry): entry is ThreePackedDataTextures => entry !== null);
      const shader = (source: string) => packs.reduce((result, entry) => entry.rewrite(result), source);
      const storeUniforms = (entries: Record<string, THREE.DataTexture>, entryPack: ThreePackedDataTextures | null) =>
        entryPack ? entryPack.uniforms : Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, { value }]));
      material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: shader(normalizeThreeRawShaderSource(CORE_TEXT_VERTEX_SHADER_SOURCE)),
        fragmentShader: shader(normalizeThreeTextRawFragmentShaderSource(CORE_TEXT_FRAGMENT_SHADER_SOURCE)),
        transparent: false,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        uniforms: {
          ...storeUniforms(stores, packed),
          ...storeUniforms(glyphStores, glyphPacked),
          uTextInstanceTexC: { value: this.textInstanceTextureC },
          uTextRasterAtlasTex: { value: this.textRasterAtlasTexture },
          uTextInstanceTexSize: {
            value: new Int32Array([instanceTextureSize.width, instanceTextureSize.height])
          },
          uTextGlyphMetaTexSize: {
            value: new Int32Array([glyphMetaTextureSize.width, glyphMetaTextureSize.height])
          },
          uTextGlyphSegmentTexSize: {
            value: new Int32Array([glyphSegmentTextureSize.width, glyphSegmentTextureSize.height])
          },
          uTextRasterAtlasSize: { value: this.rasterAtlasSizeUniform },
          uViewport: { value: this.viewportUniform },
          uCameraCenter: { value: this.cameraCenterUniform },
          uZoom: this.zoomUniform,
          uUseLocalToClip: this.useLocalToClipUniform,
          uLocalToClip: { value: this.localToClipUniform },
          uTextAAScreenPx: { value: 1.25 },
          uTextCurveEnabled: this.curveUniform,
          uTextVectorOnly: this.vectorOnlyUniform,
          uVectorOverride: { value: this.vectorOverrideUniform }
        }
      });
      bindThreePackedData(material, packs);
    }
    configureStraightAlphaBlending(material);

    bindRawPageTransform(material, pageBinding);
    const clips = acquireThreeVectorClipTexture(scene);
    this.vectorClipTexture = clips.texture;
    this.releaseVectorClipTexture = clips.release;
    try {
      initializeThreeVectorClip(material, this.vectorClipTexture);
      this.mesh = new THREE.Mesh(geometry, material);
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = HEPR_THREE_LAYER_ORDER_TEXT;
      this.orderedRuns = ThreeVectorDrawRuns.create(options.sourceScene ?? scene, "text", this.mesh, "aTextInstanceIndex", options.drawPlan);
    } catch (error) {
      clips.release();
      throw error;
    }
  }

  setOptionalContentVisibility(snapshot: OptionalContentSnapshot): void {
    this.orderedRuns?.setOptionalContentVisibility(snapshot);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  setStrokeCurveEnabled(enabled: boolean): void {
    this.curveUniform.value = enabled ? 1 : 0;
    if (this.webGpuState) {
      this.webGpuState.curveUniform.value = this.curveUniform.value;
    }
  }

  setTextVectorOnly(enabled: boolean): void {
    this.vectorOnlyUniform.value = enabled ? 1 : 0;
    if (this.webGpuState) {
      this.webGpuState.vectorOnlyUniform.value = this.vectorOnlyUniform.value;
    }
  }

  setPrimitiveColorUpdates(updates: readonly PrimitiveColorUpdate[], scene: VectorScene): void {
    patchPrimitiveColorTexture(this.textInstanceTextureC, scene.textInstanceC, updates, "text", [
      { source: 0, target: 0 }, { source: 1, target: 1 }, { source: 2, target: 2 }
    ]);
  }

  setVectorOverride(red: number, green: number, blue: number, opacity: number): void {
    this.vectorOverrideUniform.set(red, green, blue, opacity);
  }

  setRasterAtlasAnisotropy(anisotropy: number): void {
    const supported = Math.min(16, Math.max(1, Math.floor(Number.isFinite(anisotropy) ? anisotropy : 1)));
    if (this.textRasterAtlasTexture.anisotropy === supported) {
      return;
    }
    this.textRasterAtlasTexture.anisotropy = supported;
    this.textRasterAtlasTexture.needsUpdate = true;
  }

  setScreenSpaceTransform(): void {
    this.useLocalToClip = false;
    this.useLocalToClipUniform.value = 0;
    if (this.webGpuState) {
      this.webGpuState.useLocalToClipUniform.value = 0;
    }
  }

  setLocalToClipTransform(localToClip: THREE.Matrix4): void {
    this.useLocalToClip = true;
    this.useLocalToClipUniform.value = 1;
    this.localToClipUniform.copy(localToClip);
    if (this.webGpuState) {
      this.webGpuState.useLocalToClipUniform.value = 1;
    }
  }

  getRenderedTextInstanceCount(): number {
    return this.orderedRuns?.getRenderedCount() ?? this.renderedTextInstanceCount;
  }

  getTextInstanceCount(): number {
    return this.textInstanceCount;
  }

  /**
   * Replace the draw's instance indirection with an already source-ordered
   * selection. Clustered text LOD uses this to choose either the exact glyphs
   * or the coarse run for each visible cluster while retaining one text draw.
   *
   * Supplying the same IDs is a no-op, so a stationary camera causes no GPU
   * selection upload. `instanceIds` may alias a buffer the caller reuses, so it
   * is copied here and never retained.
   */
  setSelectedTextInstanceIds(instanceIds: Uint32Array): boolean {
    if (this.orderedRuns) return false;
    const count = instanceIds.length;
    if (count > this.textInstanceIds.length) {
      throw new RangeError(
        `Text selection contains ${count} instances, but the layer capacity is ${this.textInstanceIds.length}.`
      );
    }
    // The ids are derived from immutable build data, so an out-of-range value
    // would be a wiring bug that shows up on the first selection. Auditing every
    // element on adoption catches that without scanning the whole selection on
    // each frame of a camera move, which the checks below already avoid.
    if (!this.usingExternalSelection) {
      for (let i = 0; i < count; i += 1) {
        const instanceId = instanceIds[i];
        if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= this.textInstanceCount) {
          throw new RangeError(`Text selection instance ID ${instanceId} is outside the uploaded text payload.`);
        }
      }
    }

    let changed = !this.usingExternalSelection || this.externalSelectionCount !== count;
    if (!changed) {
      for (let i = 0; i < count; i += 1) {
        if (this.textInstanceIds[i] !== instanceIds[i]) {
          changed = true;
          break;
        }
      }
    }

    this.usingExternalSelection = true;
    this.externalSelectionCount = count;
    this.renderedTextInstanceCount = count;
    this.mesh.geometry.instanceCount = count;
    if (!changed) {
      return false;
    }

    this.textInstanceIds.set(instanceIds, 0);
    if (count > 0) {
      markAttributeForUpdate(this.textInstanceIndexAttribute, count);
    }
    return true;
  }

  /** Share the native paint-aware selection without copying the parent ID buffer. */
  setOrderedTextSelection(selection: OrderedTextLodSelection): void {
    if (!this.orderedRuns) throw new Error("Ordered text selection requires PDF paint ranges.");
    this.orderedRuns.setTextSelection(selection);
    this.usingExternalSelection = true;
  }

  updateEditorPreview(update: EditorPreviewSceneUpdate, patches: readonly EditorPreviewTexel[]): void {
    if (this.editorMovedText.length !== update.texts.length || this.editorMovedText.some((id, i) => id !== update.texts[i])) {
      this.editorMovedText = [...update.texts].sort((a, b) => a - b); this.previousRangeCount = -1;
    }
    patchThreeEditorPreviewTexture(this.textInstanceTextureB, patches.filter(patch => patch.kind === "textB"));
    patchThreeEditorPreviewTexture(this.textGlyphMetaTextureA, patches.filter(patch => patch.kind === "glyphA"));
  }

  /** Restore the ordinary page-range culling path. */
  clearSelectedTextInstanceIds(): void {
    if (!this.usingExternalSelection) {
      return;
    }
    this.orderedRuns?.setTextSelection(null);
    this.usingExternalSelection = false;
    this.externalSelectionCount = -1;
    this.usingAllTextInstances = false;
    this.previousRangeCount = -1;
  }

  updateFrame(viewState: ViewState, viewport: ViewportPixels, cullingBounds?: CullingBounds | null): void {
    this.viewportUniform.set(Math.max(1, viewport.width), Math.max(1, viewport.height));
    this.cameraCenterUniform.set(viewState.cameraCenterX, viewState.cameraCenterY);
    this.zoomUniform.value = Math.max(1e-6, viewState.zoom);
    if (this.webGpuState) {
      this.webGpuState.zoomUniform.value = this.zoomUniform.value;
    }
    if (this.usingExternalSelection) {
      this.orderedRuns?.finishUpdate();
      return;
    }
    this.orderedRuns?.beginUpdate();
    this.updateVisibleTextInstances(viewState, viewport, cullingBounds);
    this.orderedRuns?.finishUpdate();
  }

  private updateVisibleTextInstances(
    viewState: ViewState,
    viewport: ViewportPixels,
    cullingBounds?: CullingBounds | null
  ): void {
    if (this.pageCount <= 0 || this.textInstanceCount <= 0) {
      this.setAllTextInstancesVisible();
      return;
    }

    if (this.useLocalToClip && !cullingBounds) {
      this.setAllTextInstancesVisible();
      return;
    }

    const safeZoom = Math.max(1e-6, viewState.zoom);
    const halfViewWidth = Math.max(1, viewport.width) / (2 * safeZoom);
    const halfViewHeight = Math.max(1, viewport.height) / (2 * safeZoom);
    const margin = Math.max(16 / safeZoom, 0.5);

    const viewMinX = cullingBounds
      ? cullingBounds.minX - margin
      : viewState.cameraCenterX - halfViewWidth - margin;
    const viewMaxX = cullingBounds
      ? cullingBounds.maxX + margin
      : viewState.cameraCenterX + halfViewWidth + margin;
    const viewMinY = cullingBounds
      ? cullingBounds.minY - margin
      : viewState.cameraCenterY - halfViewHeight - margin;
    const viewMaxY = cullingBounds
      ? cullingBounds.maxY + margin
      : viewState.cameraCenterY + halfViewHeight + margin;

    if (
      viewMinX <= this.sceneMinX &&
      viewMaxX >= this.sceneMaxX &&
      viewMinY <= this.sceneMinY &&
      viewMaxY >= this.sceneMaxY
    ) {
      this.setAllTextInstancesVisible();
      return;
    }

    let rangeCount = 0;
    let visibleInstanceCount = 0;
    for (let pageIndex = 0; pageIndex < this.pageCount; pageIndex += 1) {
      const rectOffset = pageIndex * 4;
      if (
        this.pageRects[rectOffset + 2] < viewMinX ||
        this.pageRects[rectOffset] > viewMaxX ||
        this.pageRects[rectOffset + 3] < viewMinY ||
        this.pageRects[rectOffset + 1] > viewMaxY
      ) {
        continue;
      }

      const rangeOffset = pageIndex * 2;
      const start = this.pageTextRanges[rangeOffset];
      const count = this.pageTextRanges[rangeOffset + 1];
      if (count <= 0) {
        continue;
      }

      visibleInstanceCount += count;
      // Pages are laid out in a grid, so visible pages are rarely one run, but
      // neighbours within a row still merge into a single span.
      if (rangeCount > 0 && this.rangeStarts[rangeCount - 1] + this.rangeCounts[rangeCount - 1] === start) {
        this.rangeCounts[rangeCount - 1] += count;
        continue;
      }

      this.rangeStarts[rangeCount] = start;
      this.rangeCounts[rangeCount] = count;
      rangeCount += 1;
    }

    const moved = this.editorMovedText.filter(id => {
      for (let i = 0; i < rangeCount; i++) if (id >= this.rangeStarts[i] && id < this.rangeStarts[i] + this.rangeCounts[i]) return false;
      return true;
    });
    visibleInstanceCount += moved.length;
    this.renderedTextInstanceCount = visibleInstanceCount;
    this.mesh.geometry.instanceCount = visibleInstanceCount;

    // Rewriting 2.8M ids every frame would cost more than the culling saves, and
    // the visible page set only changes when the view crosses a page edge.
    if (!this.usingAllTextInstances && this.rangesMatchPrevious(rangeCount)) {
      return;
    }

    let outCount = 0, movedIndex = 0;
    for (let rangeIndex = 0; rangeIndex < rangeCount; rangeIndex += 1) {
      const start = this.rangeStarts[rangeIndex];
      const end = start + this.rangeCounts[rangeIndex];
      while (movedIndex < moved.length && moved[movedIndex] < start) this.textInstanceIds[outCount++] = moved[movedIndex++];
      for (let instanceIndex = start; instanceIndex < end; instanceIndex += 1) {
        this.textInstanceIds[outCount] = instanceIndex;
        outCount += 1;
      }
    }
    while (movedIndex < moved.length) this.textInstanceIds[outCount++] = moved[movedIndex++];

    this.rememberRanges(rangeCount);
    this.usingAllTextInstances = false;
    if (outCount > 0) {
      markAttributeForUpdate(this.textInstanceIndexAttribute, outCount);
    }
  }

  private setAllTextInstancesVisible(): void {
    if (!this.usingAllTextInstances) {
      for (let i = 0; i < this.textInstanceCount; i += 1) {
        this.textInstanceIds[i] = i;
      }
      this.previousRangeCount = -1;
      if (this.textInstanceCount > 0) {
        markAttributeForUpdate(this.textInstanceIndexAttribute, this.textInstanceCount);
      }
    }
    this.usingAllTextInstances = true;
    this.renderedTextInstanceCount = this.textInstanceCount;
    this.mesh.geometry.instanceCount = this.textInstanceCount;
  }

  private rangesMatchPrevious(rangeCount: number): boolean {
    if (rangeCount !== this.previousRangeCount) {
      return false;
    }
    for (let i = 0; i < rangeCount; i += 1) {
      if (this.rangeStarts[i] !== this.previousRangeStarts[i] || this.rangeCounts[i] !== this.previousRangeCounts[i]) {
        return false;
      }
    }
    return true;
  }

  private rememberRanges(rangeCount: number): void {
    this.previousRangeCount = rangeCount;
    for (let i = 0; i < rangeCount; i += 1) {
      this.previousRangeStarts[i] = this.rangeStarts[i];
      this.previousRangeCounts[i] = this.rangeCounts[i];
    }
  }

  dispose(): void {
    this.orderedRuns?.dispose();
    this.releaseVectorClipTexture();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.textInstanceTextureA.dispose();
    this.textInstanceTextureB.dispose();
    this.textInstanceTextureC.dispose();
    this.textGlyphMetaTextureA.dispose();
    this.textGlyphMetaTextureB.dispose();
    this.textGlyphRasterMetaTexture.dispose();
    this.packedData?.dispose();
    releaseGlyphResources(this.glyphResources);
  }
}

/**
 * Glyph outlines are font data shared by a document and its page views. Their
 * raster atlas (canvas rasterization plus mip chain) and segment textures are
 * built once per glyph store and released with their last text layer.
 */
interface SharedGlyphResources {
  readonly key: GlyphResourceKey;
  readonly atlas: TextRasterAtlas | null;
  /** Glyph meta B with ink densities. */
  readonly glyphMetaB: Float32Array;
  readonly atlasTexture: THREE.DataTexture;
  readonly segmentTextureA: THREE.DataTexture;
  readonly segmentTextureB: THREE.DataTexture;
  /** The segment stores packed for WebGL materials; created by the first such material. */
  packedData: ThreePackedDataTextures | null;
  users: number;
}

interface GlyphResourceKey {
  metaA: Float32Array; metaB: Float32Array; segmentsA: Float32Array; segmentsB: Float32Array;
  glyphCount: number; segmentCount: number; rasterAtlasGlyphCount: number; maxAtlasTextureSize: number;
}

const sharedGlyphResources = new WeakMap<Float32Array, SharedGlyphResources[]>();

function acquireGlyphResources(scene: VectorScene, rasterAtlasGlyphCount: number, maxAtlasTextureSize: number): SharedGlyphResources {
  const key: GlyphResourceKey = {
    metaA: scene.textGlyphMetaA, metaB: scene.textGlyphMetaB, segmentsA: scene.textGlyphSegmentsA, segmentsB: scene.textGlyphSegmentsB,
    glyphCount: Math.max(0, scene.textGlyphCount | 0), segmentCount: Math.max(0, scene.textGlyphSegmentCount | 0),
    rasterAtlasGlyphCount, maxAtlasTextureSize
  };
  const entries = sharedGlyphResources.get(key.segmentsA) ?? [];
  const existing = entries.find(entry => (Object.keys(key) as (keyof GlyphResourceKey)[]).every(name => entry.key[name] === key[name]));
  if (existing) {
    existing.users++;
    return existing;
  }
  const atlas = buildTextRasterAtlas(rasterAtlasGlyphCount === key.glyphCount ? scene : { ...scene, textGlyphCount: rasterAtlasGlyphCount }, maxAtlasTextureSize);
  const segmentTextureSize = chooseTextureSize(key.segmentCount);
  const glyphMetaB = key.metaB.slice(0, key.glyphCount * 4);
  writeTextGlyphInkDensities(key.glyphCount, key.metaA, glyphMetaB, key.segmentsA, key.segmentsB);
  const entry: SharedGlyphResources = {
    key, atlas, glyphMetaB, users: 1, packedData: null,
    atlasTexture: atlas ? createRasterAtlasTexture(atlas.alpha, atlas.width, atlas.height) : createRasterAtlasTexture(new Uint8Array([0]), 1, 1),
    segmentTextureA: createFloatTexture(key.segmentsA, key.segmentCount, segmentTextureSize.width, segmentTextureSize.height),
    segmentTextureB: createFloatTexture(key.segmentsB, key.segmentCount, segmentTextureSize.width, segmentTextureSize.height)
  };
  entries.push(entry);
  sharedGlyphResources.set(key.segmentsA, entries);
  return entry;
}

function glyphPackedData(entry: SharedGlyphResources, stores: Record<string, THREE.DataTexture>): ThreePackedDataTextures {
  return entry.packedData ??= new ThreePackedDataTextures("TextGlyph",
    Object.entries(stores).map(([name, texture]) => ({ name, texture })));
}

function rasterAtlasGlyphCountFor(scene: VectorScene, options: TextLayerOptions): number {
  const glyphCount = Math.max(0, scene.textGlyphCount | 0);
  return clampInt(options.rasterAtlasGlyphCount ?? glyphCount, 0, glyphCount);
}

function releaseGlyphResources(entry: SharedGlyphResources): void {
  if (--entry.users > 0) return;
  entry.atlasTexture.dispose(); entry.segmentTextureA.dispose(); entry.segmentTextureB.dispose();
  entry.packedData?.dispose();
  const entries = sharedGlyphResources.get(entry.key.segmentsA);
  const index = entries?.indexOf(entry) ?? -1;
  if (index >= 0) entries!.splice(index, 1);
  if (entries && !entries.length) sharedGlyphResources.delete(entry.key.segmentsA);
}

function chooseTextureSize(count: number): { width: number; height: number } {
  if (count <= 0) {
    return { width: 1, height: 1 };
  }

  const width = Math.max(1, Math.ceil(Math.sqrt(count)));
  const height = Math.max(1, Math.ceil(count / width));
  return { width, height };
}

function createFloatTexture(
  source: Float32Array,
  count: number,
  width: number,
  height: number
): THREE.DataTexture {
  const data = new Float32Array(width * height * 4);
  const sourceLength = Math.min(source.length, count * 4);
  if (sourceLength > 0) {
    data.set(source.subarray(0, sourceLength), 0);
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function createNormalizedByteTexture(
  source: Float32Array,
  count: number,
  width: number,
  height: number
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  const sourceLength = Math.min(source.length, count * 4);
  for (let i = 0; i < sourceLength; i += 1) {
    data[i] = Math.round(clampNumber(source[i], 0, 1) * 255);
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function createRasterAtlasTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.mipmaps = buildSingleChannelUint8MipChain(data, width, height);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

function createTextGeometry(
  textInstanceIds: Float32Array,
  textInstanceCount: number
): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();

  const corners = new Float32Array([
    -1, -1,
    1, -1,
    1, 1,
    -1, 1
  ]);
  geometry.setAttribute("aCorner", new THREE.Float32BufferAttribute(corners, 2));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

  const instanceCount = Math.max(0, textInstanceCount | 0);
  const textInstanceIndexAttribute = new THREE.InstancedBufferAttribute(textInstanceIds, 1);
  // Three's common renderer uploads DynamicDrawUsage attributes on every
  // render. StreamDrawUsage still describes this mutable indirection buffer
  // to WebGL while letting the explicit `needsUpdate` calls control uploads.
  textInstanceIndexAttribute.setUsage(THREE.StreamDrawUsage);
  geometry.setAttribute("aTextInstanceIndex", textInstanceIndexAttribute);
  geometry.instanceCount = instanceCount;

  return geometry;
}

/**
 * Partial update ranges were added after the oldest supported three.js peer.
 * Older hosts still upload correctly through `needsUpdate`, just without the
 * smaller modern range hint.
 */
function markAttributeForUpdate(attribute: THREE.InstancedBufferAttribute, count: number): void {
  const ranged = attribute as THREE.InstancedBufferAttribute & {
    clearUpdateRanges?: () => void;
    addUpdateRange?: (start: number, count: number) => void;
  };
  if (typeof ranged.clearUpdateRanges === "function" && typeof ranged.addUpdateRange === "function") {
    ranged.clearUpdateRanges();
    ranged.addUpdateRange(0, count);
  }
  attribute.needsUpdate = true;
}

interface PageLayout {
  pageCount: number;
  pageRects: Float32Array;
  pageTextRanges: Uint32Array;
  sceneMinX: number;
  sceneMinY: number;
  sceneMaxX: number;
  sceneMaxY: number;
}

/**
 * Page rects paired with the instance range each page owns, so a frame can draw
 * only the pages it touches. Ranges must stay ordered, stay inside the instance
 * buffer, and account for every instance; a scene that fails any of those checks
 * returns `pageCount: 0`, which disables culling rather than risking lost glyphs.
 */
function resolvePageLayout(scene: VectorScene, textInstanceCount: number): PageLayout {
  const fallback: PageLayout = {
    pageCount: 0,
    pageRects: new Float32Array(0),
    pageTextRanges: new Uint32Array(0),
    sceneMinX: scene.bounds.minX,
    sceneMinY: scene.bounds.minY,
    sceneMaxX: scene.bounds.maxX,
    sceneMaxY: scene.bounds.maxY
  };

  if (textInstanceCount <= 0) {
    return fallback;
  }
  if (!(scene.pageRects instanceof Float32Array) || !(scene.pageTextRanges instanceof Uint32Array)) {
    return fallback;
  }

  const pageCount = Math.floor(scene.pageRects.length / 4);
  if (pageCount <= 0 || scene.pageTextRanges.length < pageCount * 2) {
    return fallback;
  }

  const pageRects = new Float32Array(pageCount * 4);
  const pageTextRanges = new Uint32Array(pageCount * 2);
  let sceneMinX = Number.POSITIVE_INFINITY;
  let sceneMinY = Number.POSITIVE_INFINITY;
  let sceneMaxX = Number.NEGATIVE_INFINITY;
  let sceneMaxY = Number.NEGATIVE_INFINITY;
  let coveredInstances = 0;
  let previousEnd = 0;

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const rectOffset = pageIndex * 4;
    const x0 = scene.pageRects[rectOffset];
    const y0 = scene.pageRects[rectOffset + 1];
    const x1 = scene.pageRects[rectOffset + 2];
    const y1 = scene.pageRects[rectOffset + 3];
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
      return fallback;
    }

    const minX = Math.min(x0, x1);
    const minY = Math.min(y0, y1);
    const maxX = Math.max(x0, x1);
    const maxY = Math.max(y0, y1);
    pageRects[rectOffset] = minX;
    pageRects[rectOffset + 1] = minY;
    pageRects[rectOffset + 2] = maxX;
    pageRects[rectOffset + 3] = maxY;
    sceneMinX = Math.min(sceneMinX, minX);
    sceneMinY = Math.min(sceneMinY, minY);
    sceneMaxX = Math.max(sceneMaxX, maxX);
    sceneMaxY = Math.max(sceneMaxY, maxY);

    const rangeOffset = pageIndex * 2;
    const start = scene.pageTextRanges[rangeOffset];
    const count = scene.pageTextRanges[rangeOffset + 1];
    if (start < previousEnd || start > textInstanceCount || count > textInstanceCount - start) {
      return fallback;
    }

    pageTextRanges[rangeOffset] = start;
    pageTextRanges[rangeOffset + 1] = count;
    previousEnd = start + count;
    coveredInstances += count;
  }

  // A page set that does not account for every instance would silently drop
  // glyphs the moment culling engages, so keep drawing everything instead.
  if (coveredInstances !== textInstanceCount) {
    return fallback;
  }

  return {
    pageCount,
    pageRects,
    pageTextRanges,
    sceneMinX,
    sceneMinY,
    sceneMaxX,
    sceneMaxY
  };
}


function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.trunc(value);
  if (!Number.isFinite(rounded)) {
    return min;
  }
  if (rounded < min) {
    return min;
  }
  if (rounded > max) {
    return max;
  }
  return rounded;
}

function clampNumber(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}
