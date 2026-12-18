import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { createLoadProgressReporter } from "../src/loadProgress.ts";
import { waitForLoad } from "../src/loadCancellation.ts";
import { resolveHepLodOptions } from "../src/hepLodOptions.ts";
import { sourceFunction } from "./lib/sourceFunction.mjs";
import { readMinimumStrokeWidthValue } from "../src/uiControls.ts";

// These isolated host snapshots do not initialize background recognition.
function createViewerContext(bindings) {
  const recognition = {
    nativeTextRecognition: null, synchronizeNativeTextRecognition() {},
    textRecognitionControls: { settings: "off", setDocumentAvailable() {}, setProgress() {} }
  };
  for (const [name, value] of Object.entries(recognition)) if (!(name in bindings)) bindings[name] = value;
  return vm.createContext(bindings);
}

const source = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
const lodPromptSource = await readFile(new URL("../src/hepLodPrompt.ts", import.meta.url), "utf8");
const lodFilenameHost = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
  resolveHepLodOptions, getCachedTextLod: () => null,
  shouldBuildTextLod: scene => scene.textInstanceCount > 0
});
vm.runInContext(sourceFunction(lodPromptSource, "hasSelectedHepLod"), lodFilenameHost);
const hasSelectedHepLod = lodFilenameHost.hasSelectedHepLod;
const noop = () => {};
const stats = {};
const timing = { elapsedMs: 0, buildCount: 0, sourceSegmentCount: 0, levelCount: 0 };
const exports = [];
const statuses = [];
const downloads = [];
const exportProgress = [];
const loaderProgress = [];
const completeParses = [];
const hepPrompts = [];
let exportWarning = null;
let duringBuild = null;
let nextParse = async (buffer) => [scene(new Uint8Array(buffer)[0])];
let failUpload = null;
let uploadedScene = null;
let view = { cameraCenterX: 0, cameraCenterY: 0, zoom: 1 };
let duringNativeWarmup = null;
const nativeLoadEvents = [];
// Missing choices keep both LOD defaults enabled. null is Cancel.
let hepLodChoice = {};
const context = createViewerContext({
  viewerPrintAction: null, editorSceneApplicationActive: false,
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
  performance, AbortController, AbortSignal, Uint8Array, console: { log: noop, warn: noop },
  waitForLoad, createLoadProgressReporter, resolveHepLodOptions, hasSelectedHepLod,
  loadToken: 0, activeSceneLoadToken: null, pendingSourceLoadCount: 0, sourceLoadSerial: 0,
  sourceLoadController: null, activeHepExportController: null,
  activePdfPageLoader: null, demandPdfUpdatePending: false,
  layoutChangeRunning: false, nativeLayout: "grid", readerViewport: null, gridViewState: null, readerViewState: null,
  nativeLoadPreparation: null,
  lastCanonicalScene: null, documentPageScenes: null, canonicalPagesPerRow: 1,
  lastLoadedSource: null, lastDownloadablePdf: null, lastParsedScene: null,
  lastLoadedPdfPassword: undefined, loadedOcrTextOnly: false, ocrTextCheckbox: { checked: false, disabled: false },
  loadedPageStreaming: false, pageStreamingCheckbox: { checked: false, disabled: false },
  loadedCompressScans: false, loadedCompressScansPreference: false,
  compressScansCheckbox: { checked: false, disabled: false },
  lastParsedSceneLabel: null, parsedPdfPageCache: null,
  exampleManifestEntries: [], exampleSelectionMap: new Map(),
  exampleDropdown: { setDisabled: noop },
  statusTextElement: { textContent: "", hidden: true }, baseStatus: "",
  runtimeTextElement: {}, backendSelectElement: {},
  cancelActiveHepExport: noop,
  cloneSourceBytes: (buffer) => new Uint8Array(buffer).slice(),
  createParseBuffer: (bytes) => bytes.slice().buffer,
  setStatus: (message) => { statuses.push(message); context.statusTextElement.textContent = message; }, clearLoadedStatus: noop,
  setDownloadPdfButtonState: noop, setDownloadDataButtonState: noop,
  setDownloadAllDataButtonState: noop, setPrimaryLoadControlsEnabled: noop,
  setParsingLoader: visible => nativeLoadEvents.push({ event: visible ? "loading" : "ready", id: uploadedScene?.id }),
  setMetricPlaceholder: noop, updateParsingLoaderProgress: event => {
    exportProgress.push(event.value);
    loaderProgress.push(event);
  },
  logSegmentMergeStats: noop, logInvisibleCullStats: noop, logTextVectorStats: noop,
  logTextureSizeStats: noop, applyTextSearchScene: noop, refreshDropIndicator: noop,
  layerVisibility: { rendererChanged: noop }, textSelection: { refreshHighlights: noop },
  drawingSelection: { rendererChanged: noop }, annotationInteraction: null, lastSearchHighlights: null,
  updateMetricsPanel: (_label, value) => nativeLoadEvents.push({ event: "metrics", id: value.id }),
  warmNativeRenderer: async (target, signal) => {
    assert.equal(target, context.renderer);
    signal.throwIfAborted();
    const value = uploadedScene;
    nativeLoadEvents.push({ event: "warm", id: value.id });
    await waitForLoad(Promise.resolve(duringNativeWarmup?.(value, signal)), signal);
    nativeLoadEvents.push({ event: "warm-complete", id: value.id });
  },
  scheduleDemandPdfUpdate: noop, textSearchWidget: { setAvailability: noop },
  openPdfPageDemand: openShortDocument,
  extractPdfPageScenes: (buffer, options, signal) => nextParse(buffer, options, signal),
  loadPdfSceneFromSource: async (bytes, options, signal) => {
    completeParses.push({ bytes, options, signal });
    return { scene: (await nextParse(bytes.buffer, options, signal))[0] };
  },
  loadSceneFromHep: async (buffer, options) => (await nextParse(buffer, {}, options.signal))[0],
  computeAutoPagesPerRow: () => 1,
  composeVectorScenesInGrid: (pages) => pages[0],
  composeVectorScenesInColumn: pages => ({ ...pages[0], pagesPerRow: 1, presentation: "reader" }),
  ScenePageViews: class {
    constructor(scene) { this.scene = scene; this.pageCount = scene.pageCount; }
    extract() { return { scene: this.scene }; }
  },
  updateNativePresentation: layout => { context.nativeLayout = layout; },
  prepareSceneForHepRendering: (value) => value,
  listSceneRasterLayers: () => [], resolveSceneFitBounds: () => ({}),
  hasStoredVectorStrokeLod: () => false,
  reuseTextLodForPageTranslation: () => false,
  prebuildVectorLodForScene: async () => timing, prebuildTextLodForScene: async () => {},
  consumeVectorStrokeLodBuildTiming: () => timing, combineVectorLodTimings: () => timing,
  yieldToBrowserPaint: async () => {}, yieldAfterPaint: async (signal) => signal?.throwIfAborted(),
  sanitizeDownloadName: (label) => label,
  promptForHepLod: async (value, signal) => {
    hepPrompts.push({ scene: value, signal, completeParseCount: completeParses.length });
    return hepLodChoice;
  },
  triggerBrowserDownload: (_blob, name) => downloads.push(name), formatFileSize: String,
  buildHep: async (value, options) => {
    exports.push({ scene: value, label: options.sourceLabel, options });
    options.onProgress?.({ value: 0, stage: "hep-build" });
    options.onProgress?.({ value: 1, stage: "hep-build" });
    if (exportWarning) options.onWarning?.(exportWarning);
    await duringBuild?.(options);
    return { size: 1 };
  },
  renderer: {
    getViewState: () => ({ ...view }), setViewState: (next) => { view = next; },
    setScene: (value) => {
      uploadedScene = value; // Simulate an upload which can fail after replacing buffers.
      nativeLoadEvents.push({ event: "upload", id: value.id });
      if (value.id === failUpload) throw new Error("GPU upload failed");
      return stats;
    },
    fitToBounds: () => { view = { cameraCenterX: 10, cameraCenterY: 20, zoom: 2 }; }
  },
  backendSwitcher: { runWhenIdle: async (action) => action(), isSwitchInFlight: () => false },
  LOAD_PROGRESS_PARSE_END: 0.34, LOAD_PROGRESS_COMPILE: 0.36,
  LOAD_PROGRESS_VECTOR_LOD_START: 0.38, LOAD_PROGRESS_UPLOAD: 0.98
});
for (const name of [
  "loadExampleSelection", "loadPdfFile", "loadHepFile", "loadPdfBuffer", "loadHepBuffer",
  "getExtractionOptions", "buildPdfPageCacheKey", "getCachedPdfPageScenes", "storeCachedPdfPageScenes",
  "commitLoadedSource", "uploadSceneWithRollback", "prepareNativeSceneLoad", "beginSourceLoad", "finishSourceLoad",
  "isCurrentSourceLoad", "beginSceneLoad", "finishSceneLoad", "updateBackendSelectDisabledState", "downloadHep",
  "reloadPdfViewingOptions"
]) vm.runInContext(sourceFunction(source, name), context);

await testNativeVectorLodProgress();
await testNativeTextLodProgress();
context.discardNativeEditor = () => false;
assert.equal(await context.loadPdfFile({ name: "cancelled.pdf", arrayBuffer: () => assert.fail("declining editor discard must not read a PDF") }), false);
assert.equal(await context.loadHepFile({ name: "cancelled.hep", arrayBuffer: () => assert.fail("declining editor discard must not read a HEP") }), false);
assert.equal(context.pendingSourceLoadCount, 0, "retaining unsaved edits does not start a new source load");
context.discardNativeEditor = () => true;
assert.equal(await context.loadPdfFile(file("A.pdf", 65)), true, "a committed replacement reports success to drop sequencing");
assertDocument(65, "A.pdf");
for (const [method, name] of [["loadPdfFile", "cancel-read.pdf"], ["loadHepFile", "cancel-read.hep"]]) {
  const abort = new AbortController(); let finishRead;
  const pending = context[method]({ name, arrayBuffer: () => new Promise(resolve => { finishRead = resolve; }) }, abort.signal);
  abort.abort(); assert.equal(await pending, false, "external cancellation cannot count as a replacement success");
  assertDocument(65, "A.pdf"); assert.equal(context.pendingSourceLoadCount, 0);
  finishRead(Uint8Array.of(99).buffer);
}
const originalCache = context.parsedPdfPageCache;
await assertExport(65, "A.pdf");
await testNativeHepExports();
hepLodChoice = null;
const exportCount = exports.length;
assert.equal(await context.downloadHep(), false, "cancelling the export dialog downloads nothing");
assert.equal(exports.length, exportCount);
hepLodChoice = {};

nextParse = async () => { throw new Error("invalid PDF"); };
assert.equal(await context.loadPdfFile(file("B.pdf", 66)), false, "failed replacements cannot attach later files to the retained document");
assertDocument(65, "A.pdf");
assert.equal(context.parsedPdfPageCache, originalCache);
await assertExport(65, "A.pdf");

await context.loadPdfFile({ name: "unreadable.pdf", arrayBuffer: async () => { throw new Error("read failed"); } });
assertDocument(65, "A.pdf");
await context.loadHepFile(file("invalid.hep", 67));
assertDocument(65, "A.pdf");
await assertExport(65, "A.pdf");

nextParse = async () => [{ ...scene(68), segmentCount: 0 }];
assert.equal(await context.loadPdfFile(file("empty.pdf", 68)), true, "valid blank pages can become editable documents");
assertDocument(68, "empty.pdf");
await assertExport(68, "empty.pdf");
assert.equal(await context.loadHepFile(file("empty.hep", 68)), true, "blank HEP pages retain normal loading and export behavior");
assert.equal(context.lastParsedScene.id, 68); assert.equal(uploadedScene.id, 68);
assert.equal(context.lastLoadedSource.kind, "hep"); assert.equal(context.lastLoadedSource.label, "empty.hep");
assert.equal(context.lastDownloadablePdf, null, "a standalone blank HEP has no unrelated source PDF download");
await assertExport(68, "empty.hep");

nextParse = async (buffer) => [scene(new Uint8Array(buffer)[0])];
await context.loadPdfFile(file("A.pdf", 65));
assertDocument(65, "A.pdf");
failUpload = 69;
const originalView = { ...view };
await context.loadPdfFile(file("gpu-failure.pdf", 69));
assertDocument(65, "A.pdf");
assert.deepEqual(view, originalView);
await assertExport(65, "A.pdf");
failUpload = null;

// A second source cancels the old parser before the second read has completed.
let parseSignal;
let startParse;
const parseStarted = new Promise((resolve) => { startParse = resolve; });
nextParse = async (_buffer, _options, signal) => {
  parseSignal = signal;
  startParse();
  return waitForLoad(new Promise(() => {}), signal);
};
const slow = context.loadPdfFile(file("slow.pdf", 70));
await parseStarted;
let finishRead;
const newer = context.loadPdfFile({
  name: "newer.pdf",
  arrayBuffer: () => new Promise((resolve) => { finishRead = resolve; })
});
assert.equal(parseSignal.aborted, true);
await slow;
assertDocument(65, "A.pdf");
nextParse = async (buffer) => [scene(new Uint8Array(buffer)[0])];
finishRead(Uint8Array.of(71).buffer);
await newer;
assertDocument(71, "newer.pdf");
await assertExport(71, "newer.pdf");

// A successful HEP without an embedded PDF must clear the previous PDF source.
assert.equal(await context.loadHepFile(file("new.hep", 72)), true, "committed HEP replacements report success");
assert.equal(context.lastLoadedSource.kind, "hep");
assert.equal(context.lastParsedScene.id, 72);
assert.equal(context.lastDownloadablePdf, null);
await context.downloadHep();
assert.equal(exports.at(-1).source, undefined);
assert.equal(context.pendingSourceLoadCount, 0);
assert.equal(context.activeSceneLoadToken, null);
assert.equal(context.sourceLoadController, null);
await testNativeSupersededSceneLoadTokens();
testNativePerformanceStatus();
// HEP orchestration must leave Vector LOD announcements to the eligibility-aware helper.
const beforeTextHepProgress = loaderProgress.length;
nextParse = async () => [{ ...scene(77), segmentCount: 0, textInstanceCount: 20 }];
await context.loadHepFile(file("text-only.hep", 77));
assert.equal(context.lastParsedScene.id, 77);
assert.equal(loaderProgress.slice(beforeTextHepProgress).some(event => event.stage.startsWith("vector-lod")), false,
  "text-only HEP loading never announces a Vector LOD build before the helper checks eligibility");
nextParse = async (buffer) => [scene(new Uint8Array(buffer)[0])];
// A page window completes the original document once, never exporting just cached previews.
let demandClosed = false, demandPaused = false, completePageLoads = 0, demandResumes = 0;
const completePages = Array.from({ length: 17 }, () => ({ ...scene(73), complete: true }));
const demand = { pageCount: 17, pageScenes: [{ ...scene(73), segmentCount: 0 }], password: "secret",
  get displayPageScenes() { return this.pageScenes; }, bindDisplayScene: noop, setPerformanceListener: noop,
  async loadCompletePageScenes(options) {
    completePageLoads++;
    options.signal.throwIfAborted();
    options.onProgress?.({ value: 0, stage: "pdf-page" });
    options.onProgress?.({ value: 1, stage: "pdf-page" });
    return completePages;
  },
  pause() { demandPaused = true; }, resume() { demandPaused = false; demandResumes++; }, async close() { demandClosed = true; } };
context.openPdfPageDemand = async () => demand;
context.pageStreamingCheckbox.checked = true;
await context.loadPdfFile(file("paged.pdf", 73));
assertDocument(73, "paged.pdf");
assert.equal(context.activePdfPageLoader, demand);
assert.equal(context.parsedPdfPageCache, null, "partial windows are not mistaken for complete parsed documents");
hepLodChoice = {};
const pagedExportStart = exports.length;
const initialPrompt = context.promptForHepLod;
context.promptForHepLod = async (value, signal) => {
  assert.equal(completePageLoads, 0, "LOD choices precede full page extraction");
  return initialPrompt(value, signal);
};
assert.equal(await context.downloadHep(), true);
context.promptForHepLod = initialPrompt;
assert.equal(completePageLoads, 1, "export completes the loaded PDF only once");
assert.equal(exports.length, pagedExportStart + 1);
assert(exports.slice(pagedExportStart).every(item => item.scene === completePages[0]),
  "export uses the complete canonical scene, without reparsing source bytes");
assert.notEqual(exports.at(-1).scene, context.lastParsedScene, "viewing previews are never exported");
assert.equal(exports.at(-1).options.withVectorLod, true);
assert.equal(exports.at(-1).options.withTextLod, true);
assert.equal(downloads.at(-1), "paged.pdf-parsed-data-lod.hep",
  "metadata-only previews use the complete scene's LOD eligibility for the filename");
assert.equal(demandPaused, false, "export resumes demand-driven loading");
hepLodChoice = {};
const staleExportStart = exports.length, staleResumeStart = demandResumes;
const completePageLoader = demand.loadCompletePageScenes;
demand.loadCompletePageScenes = async () => {
  context.activePdfPageLoader = null;
  context.activeHepExportController.abort();
  context.activeHepExportController = null;
  return completePages;
};
assert.equal(await context.downloadHep(), false);
assert.equal(exports.length, staleExportStart, "ownership lost after extraction prevents building stale HEP data");
assert.equal(demandResumes, staleResumeStart, "replaced page loaders are not resumed by stale exports");
demand.loadCompletePageScenes = completePageLoader;
context.activePdfPageLoader = demand;
await context.loadHepFile(file("replacement.hep", 74));
assert.equal(context.activePdfPageLoader, null);
assert.equal(demandClosed, true, "document replacement closes the paging worker");

// With streaming off, even a large vector document is prepared and uploaded as one scene.
let initialLoads = 0, batchClosed = false;
const batch = { pageCount: 17, requiresPageDemand: false, pageScenes: Array.from({ length: 17 }, () => scene(76)),
  get displayPageScenes() { return this.pageScenes; },
  async loadInitialOverviews(signal, retainAll) { signal.throwIfAborted(); assert.equal(retainAll, true); initialLoads++; },
  async close() { batchClosed = true; } };
context.openPdfPageDemand = async () => batch;
await context.loadPdfFile(file("full-book.pdf", 76));
assertDocument(76, "full-book.pdf");
assert.equal(initialLoads, 1);
assert.equal(batchClosed, true, "completed vector documents release the paging worker");
assert.equal(context.activePdfPageLoader, null);
assert.equal(context.parsedPdfPageCache.pageScenes.length, 17);
assert.equal(context.loadedPageStreaming, false);
const batchView = { ...view };
context.pageStreamingCheckbox.checked = true;
context.openPdfPageDemand = async () => { throw new Error("streaming reload failed"); };
await context.reloadPdfViewingOptions();
assert.equal(context.pageStreamingCheckbox.checked, false, "failed reload restores the selected loading mode");
assertDocument(76, "full-book.pdf");
assert.deepEqual(view, batchView);

// Switching text mode uses the original source, keeps the view, and cannot export the approximation.
context.openPdfPageDemand = openShortDocument;
nextParse = async (buffer, options) => [{ ...scene(new Uint8Array(buffer)[0]), mode: options.ocrTextOnly === true }];
await context.loadPdfFile(file("ocr.pdf", 75));
const beforeOcrView = { ...view };
context.ocrTextCheckbox.checked = true;
await context.reloadPdfViewingOptions();
assert.equal(context.lastParsedScene.mode, true);
assert.equal(context.loadedOcrTextOnly, true);
assert.equal(context.parsedPdfPageCache.optionsKey, "merge:1|cull:1|ocr:1|stream:0|compress:0");
assert.deepEqual(view, beforeOcrView);
hepLodChoice = {};
const ocrExportStart = exports.length, ocrParseStart = completeParses.length;
await context.downloadHep();
assert.equal(hepPrompts.at(-1).completeParseCount, ocrParseStart,
  "text-only export does not parse the full PDF before opening the dialog");
assert.equal(completeParses.length, ocrParseStart + 1, "export completes text-only PDFs only once");
assert.equal(completeParses.at(-1).options.ocrTextOnly, false);
assert.equal(exports.length, ocrExportStart + 1);
assert.equal(exports.at(-1).scene.id, 75);
assert.equal(exports.at(-1).scene.mode, false, "text-only approximation is replaced with canonical content for export");
assert.notEqual(exports.at(-1).scene, context.lastParsedScene);
hepLodChoice = {};
nextParse = async () => { throw new Error("failed to restore scans"); };
context.ocrTextCheckbox.checked = false;
await context.reloadPdfViewingOptions();
assert.equal(context.lastParsedScene.mode, true);
assert.equal(context.ocrTextCheckbox.checked, true, "failed mode switch restores its checkbox");
nextParse = async (buffer, options) => [{ ...scene(new Uint8Array(buffer)[0]), mode: options.ocrTextOnly === true }];
context.ocrTextCheckbox.checked = false;
await context.reloadPdfViewingOptions();
assert.equal(context.lastParsedScene.mode, false);
assert.equal(context.loadedOcrTextOnly, false);
assert.deepEqual(view, beforeOcrView);

await testThreeDocumentReplacement();
await testViewerDropAdapters();
await testNativeWarmupLoads();
await testNativeReaderLoadPreparation();
await testNativeReaderExports();
await testScanCompressionPreferences();
await testThreeHepExports();
await testHepLodPrompt();
await testThreeBackendReplacement();
await testRoomDocumentReplacement();
await testNativeBackendLoading();
testNativePageDemandFrames();
console.log("Document replacement, export ownership, upload rollback, and superseded-load cancellation passed.");

async function testNativeSupersededSceneLoadTokens() {
  for (const kind of ["pdf", "hep"]) for (const replacement of ["unreadable", "scene"]) {
    const previousScene = context.lastParsedScene;
    const previousSource = context.lastLoadedSource;
    const statuses = [];
    let replacementLoad, replacementSourceToken, replacementSceneToken;
    const host = createViewerContext({
      viewerPrintAction: null,
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
      performance, AbortController, Uint8Array, waitForLoad,
      loadToken: 0, activeSceneLoadToken: null, pendingSourceLoadCount: 0, sourceLoadSerial: 0,
      sourceLoadController: null, lastParsedScene: previousScene, lastLoadedSource: previousSource,
      lastParsedSceneLabel: "new.hep", lastDownloadablePdf: null,
      cancelActiveHepExport: noop,
      updateBackendSelectDisabledState: noop,
      cloneSourceBytes: buffer => new Uint8Array(buffer).slice(),
      createParseBuffer: bytes => bytes.slice().buffer,
      setStatus: message => statuses.push(message), setParsingLoader: noop,
      setDownloadDataButtonState: noop, setDownloadPdfButtonState: noop,
      exampleDropdown: { setDisabled: noop }
    });
    host.backendSwitcher = { async runWhenIdle(action) {
      const token = action();
      // Supersede after beginSceneLoad but before its caller resumes from await.
      queueMicrotask(() => {
        if (replacement === "unreadable") {
          replacementLoad = host.loadHepFile({
            name: "unreadable-replacement.hep",
            arrayBuffer: async () => { throw new Error("replacement read failed"); }
          });
        } else {
          replacementSourceToken = host.beginSourceLoad();
          replacementSceneToken = ++host.loadToken;
          host.beginSceneLoad(replacementSceneToken);
        }
      });
      return token;
    } };
    for (const name of [
      "beginSourceLoad", "finishSourceLoad", "isCurrentSourceLoad", "beginSceneLoad", "finishSceneLoad",
      "loadPdfFile", "loadHepFile", "loadPdfBuffer", "loadHepBuffer"
    ]) vm.runInContext(sourceFunction(source, name), host);

    await (kind === "pdf" ? host.loadPdfFile : host.loadHepFile)(file(`superseded.${kind}`, 1));
    await replacementLoad;
    assert.equal(host.lastParsedScene, previousScene, "superseding an unstarted parse retains the visible HEP");
    assert.equal(host.lastLoadedSource, previousSource, "the retained HEP keeps its source ownership");
    assert.equal(previousSource.kind, "hep");
    if (replacement === "unreadable") {
      assert.match(statuses.at(-1), /replacement read failed/);
      assert.equal(host.activeSceneLoadToken, null, `${kind} releases its stale scene token when replacement reading fails`);
      assert.equal(host.pendingSourceLoadCount, 0);
      assert.equal(host.sourceLoadController, null);
    } else {
      assert.equal(host.activeSceneLoadToken, replacementSceneToken,
        `${kind} cleanup cannot release the newer active scene token`);
      assert.equal(host.pendingSourceLoadCount, 1, "only the current source remains pending");
      assert.notEqual(host.sourceLoadController, null);
      host.finishSceneLoad(replacementSceneToken);
      host.finishSourceLoad(replacementSourceToken);
      assert.equal(host.activeSceneLoadToken, null);
      assert.equal(host.pendingSourceLoadCount, 0);
      assert.equal(host.sourceLoadController, null);
    }
  }
}

function testNativePerformanceStatus() {
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    lastParsedScene: scene(77), lastParsedSceneLabel: "loaded.hep",
    loadToken: 8, activeSceneLoadToken: null, pendingSourceLoadCount: 0,
    sourceLoadController: null, layoutChangeRunning: false,
    backendSwitcher: { isSwitchInFlight: () => false }
  });
  vm.runInContext(sourceFunction(source, "nativePerformanceStatus"), host);
  const read = () => JSON.parse(JSON.stringify(host.nativePerformanceStatus()));
  const idle = read();
  assert.deepEqual(idle, {
    ready: true, document: "loaded.hep", blockers: [], pendingSourceLoads: 0,
    sourceLoading: false, sceneLoadToken: null, loadToken: 8,
    layoutChanging: false, backendSwitching: false
  });
  host.nativePerformanceStatus().blockers.push("caller mutation");
  assert.deepEqual(read(), idle, "loading diagnostics return a fresh snapshot");
  for (const [patch, blocker] of [
    [{ lastParsedScene: null }, "no committed document"],
    [{ pendingSourceLoadCount: 1 }, "source read/preparation still running"],
    [{ activeSceneLoadToken: 8 }, "scene load still running"],
    [{ layoutChangeRunning: true }, "layout change still running"],
    [{ backendSwitcher: { isSwitchInFlight: () => true } }, "renderer backend switch still running"]
  ]) {
    const previous = Object.fromEntries(Object.keys(patch).map(key => [key, host[key]]));
    Object.assign(host, patch);
    assert.equal(read().ready, false);
    assert.deepEqual(read().blockers, [blocker]);
    Object.assign(host, previous);
  }
  assert.deepEqual(read(), idle, "inspecting loading state leaves it unchanged");
}

async function testNativeVectorLodProgress() {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
      ? `${specifier}.ts` : specifier, context);
  } });
  let core;
  try { core = await import("../src/vectorStrokeLodCore.ts"); }
  finally { hooks.deregister(); }
  const { shouldUseVectorStrokeLod, VECTOR_STROKE_LOD_MIN_SEGMENTS: threshold } = core;
  const events = [], builds = [];
  let mode = "auto", backend = "webgl", stored = false, resets = 0, consumes = 0;
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    shouldUseVectorStrokeLod, loadToken: 7,
    uiControlManager: { readVectorLodModeInput: () => mode },
    backendSwitcher: { getActiveBackend: () => backend },
    hasStoredVectorStrokeLod: () => stored,
    resetVectorStrokeLodBuildTiming: () => resets++,
    consumeVectorStrokeLodBuildTiming: () => { consumes++; return timing; },
    prebuildVectorStrokeLodRuntime: async (...args) => { builds.push(args); },
    LOAD_PROGRESS_VECTOR_LOD_START: .38, LOAD_PROGRESS_VECTOR_LOD_END: .7
  });
  vm.runInContext(sourceFunction(source, "prebuildVectorLodForScene"), host);
  const progress = { report: (value, detail) => events.push({ value, ...detail }) };
  for (const [nextMode, segmentCount] of [["auto", 0], ["force", 0], ["off", threshold], ["auto", threshold - 1]]) {
    mode = nextMode;
    events.length = builds.length = 0;
    const beforeReset = resets, beforeConsume = consumes;
    assert.equal(await host.prebuildVectorLodForScene({ segmentCount, textInstanceCount: 1000 }, progress, "pdf", 7), timing);
    assert.equal(events.length, 0, `${mode} with ${segmentCount} strokes does not announce Vector LOD`);
    assert.equal(builds.length, 0, `${mode} with ${segmentCount} strokes skips Vector LOD preparation`);
    assert.equal(resets, beforeReset + 1, "skipped scenes clear stale timing from previous builds");
    assert.equal(consumes, beforeConsume + 1);
  }
  for (const [nextMode, segmentCount, nextBackend, nextStored, sourceType] of [
    ["force", 1, "webgl", false, "pdf"], ["auto", threshold, "webgpu", false, "pdf"],
    ["auto", threshold, "webgl", true, "hep"]
  ]) {
    mode = nextMode; backend = nextBackend; stored = nextStored;
    events.length = builds.length = 0;
    host.loadToken = 7;
    const controller = new AbortController(), value = { segmentCount };
    await host.prebuildVectorLodForScene(value, progress, sourceType, 7, controller.signal);
    const stage = stored ? "vector-lod-restore" : "vector-lod";
    assert.deepEqual(events, [{ value: .38, stage, sourceType }]);
    assert.equal(builds.length, 1);
    const [builtScene, builtMode, builtBackend, options] = builds[0];
    assert.equal(builtScene, value);
    assert.equal(builtMode, mode);
    assert.equal(builtBackend, backend);
    assert.equal(options.signal, controller.signal);
    assert.equal(options.shouldCancel(), false);
    options.onProgress({ value: .5 });
    assert.deepEqual(events.at(-1), { value: .54, stage, sourceType }, "build progress retains its stage and source metadata");
    host.loadToken++;
    assert.equal(options.shouldCancel(), true, "superseded loads cancel preparation");
    options.onProgress({ value: 1 });
    assert.equal(events.length, 2, "superseded loads cannot update loader progress");
    host.loadToken = 7;
    controller.abort();
    assert.equal(options.shouldCancel(), true, "source cancellation reaches Vector LOD preparation");
  }
}

async function testNativeTextLodProgress() {
  const events = [], builds = [];
  const value = { textInstanceCount: 1000 };
  let cached = null, mode = "auto";
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    loadToken: 7,
    getCachedTextLod: scene => { assert.equal(scene, value); return cached; },
    uiControlManager: { readTextLodModeInput: () => mode },
    prebuildTextLod: async (...args) => builds.push(args),
    LOAD_PROGRESS_TEXT_LOD_START: .75, LOAD_PROGRESS_TEXT_LOD_END: .875
  });
  vm.runInContext(sourceFunction(source, "prebuildTextLodForScene"), host);
  const progress = { report: (value, detail) => events.push({ value, ...detail }) };
  for (const result of [{ data: {} }, { data: null, fallbackReason: "no eligible text" }]) {
    cached = result;
    await host.prebuildTextLodForScene(value, progress, "hep", 7);
    assert.equal(events.length, 0, "cached Text LOD does not announce a new build stage");
    assert.equal(builds.length, 0, "cached successful and fallback results skip Text LOD preparation");
  }

  cached = null;
  const controller = new AbortController();
  await host.prebuildTextLodForScene(value, progress, "pdf", 7, controller.signal);
  assert.deepEqual(events, [{ value: .75, stage: "text-lod", sourceType: "pdf" }]);
  assert.equal(builds.length, 1, "uncached Text LOD still builds");
  const [builtScene, options] = builds[0];
  assert.equal(builtScene, value);
  assert.equal(options.signal, controller.signal);
  assert.equal(options.shouldCancel(), false);
  options.onProgress({ value: .5 });
  assert.deepEqual(events.at(-1), { value: .8125, stage: "text-lod", sourceType: "pdf" },
    "Text LOD progress retains its source metadata");
  host.loadToken++;
  assert.equal(options.shouldCancel(), true, "superseded loads cancel Text LOD preparation");
  options.onProgress({ value: 1 });
  assert.equal(events.length, 2, "superseded Text LOD builds cannot update loader progress");

  host.loadToken = 7;
  mode = "off";
  events.length = builds.length = 0;
  await host.prebuildTextLodForScene(value, progress, "hep", 7);
  assert.equal(builds.length, 0, "disabled Text LOD does not build");
  assert.deepEqual(events, [
    { value: .75, stage: "text-lod", sourceType: "hep" },
    { value: .875, stage: "text-lod", sourceType: "hep" }
  ], "uncached disabled Text LOD preserves the existing completed-stage progress");
}

async function testScanCompressionPreferences() {
  const pdf = { kind: "pdf", bytes: Uint8Array.of(1), label: "scans.pdf" };
  const hep = { kind: "hep", bytes: Uint8Array.of(2), label: "scans.hep" };
  const host = createViewerContext({
    viewerPrintAction: null, editorSceneApplicationActive: false,
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    AbortController, loadedOcrTextOnly: false, loadedPageStreaming: false,
    loadedCompressScans: false, loadedCompressScansPreference: true,
    ocrTextCheckbox: { checked: false }, pageStreamingCheckbox: { checked: false },
    compressScansCheckbox: { checked: true }, backendSelectElement: {},
    lastLoadedSource: null, lastLoadedPdfPassword: undefined, lastDownloadablePdf: null,
    pendingSourceLoadCount: 0, activeSceneLoadToken: null, activeHepExportController: null, layoutChangeRunning: false,
    activePdfPageLoader: null, sourceLoadController: null,
    setDownloadPdfButtonState: noop, cancelActiveHepExport: noop,
    beginSourceLoad: () => { host.sourceLoadController = new AbortController(); return 1; },
    finishSourceLoad: noop, isCurrentSourceLoad: () => true, createParseBuffer: bytes => bytes.buffer,
    setStatus: noop
  });
  for (const name of ["getExtractionOptions", "commitLoadedSource", "updateBackendSelectDisabledState", "reloadPdfViewingOptions",
    "handleOcrTextChange", "handleCompressScansChange", "handlePageStreamingChange"])
    vm.runInContext(sourceFunction(source, name), host);
  const reloadPdfViewingOptions = host.reloadPdfViewingOptions;
  const nativeChanges = [];
  host.reloadPdfViewingOptions = () => nativeChanges.push({
    ...host.getExtractionOptions(), streaming: host.pageStreamingCheckbox.checked
  });
  assert.equal(host.getExtractionOptions().compressScans, true, "checked default prepares scan textures for PDF loading");
  host.commitLoadedSource({ source: pdf }, false, false, true);
  host.updateBackendSelectDisabledState();
  assert.equal(host.pageStreamingCheckbox.checked, false, "GPU preparation leaves page streaming unchecked");
  assert.equal(host.pageStreamingCheckbox.disabled, false, "page streaming remains available to switch away from GPU preparation");
  host.commitLoadedSource({ source: hep });
  assert.equal(host.loadedCompressScans, false, "HEP loading does not run the PDF scan compressor");
  assert.equal(host.compressScansCheckbox.checked, true, "HEP loading preserves the PDF compression preference");
  assert.equal(host.compressScansCheckbox.disabled, true);
  assert.equal(host.getExtractionOptions().compressScans, true, "the next PDF keeps the checked preference");
  host.commitLoadedSource({ source: pdf }, false, false, true);
  host.pageStreamingCheckbox.checked = true;
  host.handlePageStreamingChange();
  assert.equal(host.compressScansCheckbox.checked, false, "selecting page streaming unchecks GPU compression before reloading");
  assert.equal(nativeChanges.at(-1).compressScans, false);
  assert.equal(nativeChanges.at(-1).streaming, true);
  host.commitLoadedSource({ source: pdf }, false, true, false);
  host.ocrTextCheckbox.checked = true;
  host.handleOcrTextChange();
  assert.equal(host.compressScansCheckbox.checked, false, "selecting OCR unchecks GPU scan compression before reloading");
  assert.equal(nativeChanges.at(-1).ocrTextOnly, true);
  assert.equal(nativeChanges.at(-1).compressScans, false);
  assert.equal(nativeChanges.at(-1).streaming, true, "OCR and page streaming can be selected together");
  host.commitLoadedSource({ source: pdf }, true, true, false);
  host.updateBackendSelectDisabledState();
  assert.equal(host.compressScansCheckbox.checked, false, "text-only PDFs keep GPU scan compression unchecked");
  assert.equal(host.pageStreamingCheckbox.disabled, false, "text-only loading can stream");
  host.pageStreamingCheckbox.checked = false;
  host.handlePageStreamingChange();
  assert.equal(host.ocrTextCheckbox.checked, true, "unchecking streaming preserves OCR");
  assert.equal(host.compressScansCheckbox.checked, false, "unchecking streaming does not select GPU compression");
  host.commitLoadedSource({ source: pdf }, true, false, false);
  host.ocrTextCheckbox.checked = false;
  host.handleOcrTextChange();
  assert.equal(host.compressScansCheckbox.checked, false, "unchecking OCR does not select GPU compression");
  host.commitLoadedSource({ source: pdf }, true, true, false);
  host.compressScansCheckbox.checked = true;
  host.handleCompressScansChange();
  assert.equal(host.ocrTextCheckbox.checked, false, "selecting GPU scan compression unchecks OCR before reloading");
  assert.equal(host.pageStreamingCheckbox.checked, false, "selecting GPU scan compression unchecks streaming before reloading");
  assert.equal(nativeChanges.at(-1).ocrTextOnly, false);
  assert.equal(nativeChanges.at(-1).compressScans, true);
  assert.equal(nativeChanges.at(-1).streaming, false);
  host.commitLoadedSource({ source: pdf }, false, false, true);
  host.compressScansCheckbox.checked = false;
  host.handleCompressScansChange();
  assert.equal(host.ocrTextCheckbox.checked, false, "unchecking GPU compression does not select OCR");
  assert.equal(host.pageStreamingCheckbox.checked, false, "unchecking GPU compression does not select streaming");
  host.commitLoadedSource({ source: pdf }, false, false, false);
  host.commitLoadedSource({ source: hep });
  assert.equal(host.compressScansCheckbox.checked, false, "an explicit opt-out survives HEP loading");
  for (const [textOnly, compressed, streaming, select] of [
    [false, true, false, "ocr"], [false, true, false, "stream"],
    [true, false, true, "gpu"], [false, false, true, "gpu"], [true, false, false, "stream"]
  ]) {
    for (const cancelled of [false, true]) {
      host.ocrTextCheckbox.checked = textOnly;
      host.compressScansCheckbox.checked = compressed;
      host.pageStreamingCheckbox.checked = streaming;
      host.commitLoadedSource({ source: pdf }, textOnly, streaming, compressed);
      host.loadPdfBuffer = async () => {
        assert.equal(host.ocrTextCheckbox.checked && host.compressScansCheckbox.checked, false,
          "reload starts with mutually exclusive scan modes");
        assert.equal(host.pageStreamingCheckbox.checked && host.compressScansCheckbox.checked, false,
          "reload starts with mutually exclusive page loading modes");
        if (cancelled) host.sourceLoadController.abort();
        throw new Error("reload failed");
      };
      let pendingReload;
      host.reloadPdfViewingOptions = () => { pendingReload = reloadPdfViewingOptions(); };
      if (select === "ocr") {
        host.ocrTextCheckbox.checked = true;
        host.handleOcrTextChange();
      } else if (select === "stream") {
        host.pageStreamingCheckbox.checked = true;
        host.handlePageStreamingChange();
      } else {
        host.compressScansCheckbox.checked = true;
        host.handleCompressScansChange();
      }
      await pendingReload;
      assert.equal(host.ocrTextCheckbox.checked, textOnly, "failed or cancelled reloads restore the committed OCR choice");
      assert.equal(host.compressScansCheckbox.checked, compressed, "failed or cancelled reloads restore the committed compression choice");
      assert.equal(host.pageStreamingCheckbox.checked, streaming, "failed or cancelled reloads restore the committed streaming choice");
      assert.equal(host.pageStreamingCheckbox.disabled, false);
    }
  }

  const threeSource = await readFile(new URL("../src/three-example.ts", import.meta.url), "utf8");
  const three = createViewerContext({
    document: { querySelector: () => ({ disabled: false }) },
    viewerPrintAction: null,
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    currentPdfObject: null, loadedCompressScansPreference: true, lastNativeDrawStats: null,
    editorInitialization: null, sourceLoadController: null, backendChangeActive: false, editorSceneApplicationActive: false, pageLayoutWarmingUp: false, activeHepExportController: null,
    activePageLayout: "grid", readerDocumentIdentity: null, readerPageRects: new Float32Array(),
    readerNavigationSource: null, readerNavigationScene: null, reader: threeReaderMock(),
    getReaderPageRects: () => new Float32Array(), syncPageCameraControls: noop,
    ocrTextCheckboxElement: { checked: false }, pageStreamingCheckboxElement: { checked: false },
    shaderCacheCheckboxElement: { checked: false },
    readMinimumStrokeWidthValue, minimumStrokeWidthInputElement: { value: "0" },
    compressScansCheckboxElement: { checked: true }, openButtonElement: {}, fileInputElement: {},
    exampleDropdown: { setDisabled: noop }, pageLayoutButtons: [],
    readPageBackgroundColor: () => [1, 1, 1, 1], readVectorOverrideColor: () => [0, 0, 0, 0],
    readVectorLodMode: () => "auto", readTextLodMode: () => "auto",
    disposeCurrentObject: noop, resetPageLayout: noop, layerControls: { objectChanged: noop },
    scene: { add: noop }, resetFpsMeter: noop, drawCallMeter: { reset: noop },
    refreshDropIndicator: noop, updateCameraClipping: noop, drawingSelection: { sceneChanged: noop },
    annotationOverlay: { sceneChanged: noop }, annotationControls: { sceneChanged: noop },
    annotationInteraction: null, updateDrawStatsMeter: noop, setDownloadDataButtonState: noop, requestRender: noop,
    refreshSearchAvailability: noop, textSearchInputElement: { value: "" },
    readBackendMode: () => "webgl"
  });
  for (const name of ["readThreeObjectOptions", "syncThreeLayoutAvailability", "setLoadControlsEnabled", "replacePdfObject",
    "handleOcrTextChange", "handleCompressScansChange", "handlePageStreamingChange"])
    vm.runInContext(sourceFunction(threeSource, name), three);
  const threeChanges = [];
  three.reloadSourceWithBackend = (backend, reparseSource) => {
    assert.equal(backend, "webgl");
    assert.equal(reparseSource, true, "scan mode changes reparse the PDF");
    threeChanges.push(three.readThreeObjectOptions());
  };
  const install = (sourceKind, sourceOptions) => {
    three.replacePdfObject({ sourceKind, sourceOptions, sceneData: {},
      renderer: { setInteractionViewportProvider: noop }, setFrameListener: noop, addEventListener: noop,
      getTextRecognitionProgress: () => ({ state: "paused", completed: 0, total: 0 }),
      setMinimumStrokeWidth: noop },
    { fitCamera: false });
    three.setLoadControlsEnabled(true);
  };
  assert.equal(three.readThreeObjectOptions().compressScans, true);
  assert.equal(three.readThreeObjectOptions().pageLoading, "eager");
  install("hep");
  assert.equal(three.compressScansCheckboxElement.checked, true, "Three HEP loading preserves the checked preference");
  assert.equal(three.compressScansCheckboxElement.disabled, true);
  install("pdf", { compressScans: true, pageLoading: "eager" });
  assert.equal(three.pageStreamingCheckboxElement.checked, false, "Three GPU preparation leaves streaming unchecked");
  assert.equal(three.pageStreamingCheckboxElement.disabled, false, "Three streaming remains available to switch modes");
  three.pageStreamingCheckboxElement.checked = true;
  three.handlePageStreamingChange();
  assert.equal(three.compressScansCheckboxElement.checked, false, "Three selecting streaming unchecks GPU compression before reloading");
  assert.equal(threeChanges.at(-1).compressScans, false);
  assert.equal(threeChanges.at(-1).pageLoading, "auto");
  install("pdf", { compressScans: false, pageLoading: "auto" });
  three.ocrTextCheckboxElement.checked = true;
  three.handleOcrTextChange();
  assert.equal(three.compressScansCheckboxElement.checked, false, "Three selecting OCR unchecks GPU compression before reloading");
  assert.equal(threeChanges.at(-1).ocrTextOnly, true);
  assert.equal(threeChanges.at(-1).compressScans, false);
  assert.equal(threeChanges.at(-1).pageLoading, "auto", "Three OCR and streaming can be selected together");
  install("pdf", { ocrTextOnly: true, compressScans: false, pageLoading: "auto" });
  assert.equal(three.compressScansCheckboxElement.checked, false, "Three text-only PDFs keep GPU compression unchecked");
  assert.equal(three.readThreeObjectOptions().compressScans, false);
  assert.equal(three.readThreeObjectOptions().pageLoading, "auto");
  assert.equal(three.pageStreamingCheckboxElement.disabled, false);
  three.pageStreamingCheckboxElement.checked = false;
  three.handlePageStreamingChange();
  assert.equal(three.ocrTextCheckboxElement.checked, true, "Three unchecking streaming preserves OCR");
  assert.equal(three.compressScansCheckboxElement.checked, false, "Three unchecking streaming does not select GPU compression");
  assert.equal(threeChanges.at(-1).pageLoading, "all");
  install("pdf", { ocrTextOnly: true, compressScans: false, pageLoading: "all" });
  three.ocrTextCheckboxElement.checked = false;
  three.handleOcrTextChange();
  assert.equal(three.compressScansCheckboxElement.checked, false, "Three unchecking OCR does not select GPU compression");
  install("pdf", { ocrTextOnly: true, compressScans: false, pageLoading: "auto" });
  three.compressScansCheckboxElement.checked = true;
  three.handleCompressScansChange();
  assert.equal(three.ocrTextCheckboxElement.checked, false, "Three selecting GPU compression unchecks OCR before reloading");
  assert.equal(three.pageStreamingCheckboxElement.checked, false, "Three selecting GPU compression unchecks streaming before reloading");
  assert.equal(threeChanges.at(-1).ocrTextOnly, false);
  assert.equal(threeChanges.at(-1).compressScans, true);
  assert.equal(threeChanges.at(-1).pageLoading, "eager");
  install("pdf", { compressScans: true, pageLoading: "eager" });
  three.compressScansCheckboxElement.checked = false;
  three.handleCompressScansChange();
  assert.equal(three.ocrTextCheckboxElement.checked, false, "Three unchecking GPU compression does not select OCR");
  assert.equal(three.pageStreamingCheckboxElement.checked, false, "Three unchecking GPU compression does not select streaming");
  assert.equal(threeChanges.at(-1).pageLoading, "all");
  install("pdf", { compressScans: false, pageLoading: "all" });
  assert.equal(three.readThreeObjectOptions().compressScans, false, "Three respects explicitly unchecked compression");
  assert.equal(three.pageStreamingCheckboxElement.disabled, false);
  for (const [textOnly, compressed, streaming, select] of [
    [false, true, false, "ocr"], [false, true, false, "stream"],
    [true, false, true, "gpu"], [false, false, true, "gpu"], [true, false, false, "stream"]
  ]) {
    three.ocrTextCheckboxElement.checked = textOnly;
    three.compressScansCheckboxElement.checked = compressed;
    three.pageStreamingCheckboxElement.checked = streaming;
    install("pdf", { ocrTextOnly: textOnly, compressScans: compressed, pageLoading: compressed ? "eager" : streaming ? "auto" : "all" });
    if (select === "ocr") {
      three.ocrTextCheckboxElement.checked = true;
      three.handleOcrTextChange();
    } else if (select === "stream") {
      three.pageStreamingCheckboxElement.checked = true;
      three.handlePageStreamingChange();
    } else {
      three.compressScansCheckboxElement.checked = true;
      three.handleCompressScansChange();
    }
    three.setLoadControlsEnabled(false);
    three.setLoadControlsEnabled(true);
    assert.equal(three.ocrTextCheckboxElement.checked, textOnly, "Three rollback restores the committed OCR choice");
    assert.equal(three.compressScansCheckboxElement.checked, compressed, "Three rollback restores the committed compression choice");
    assert.equal(three.pageStreamingCheckboxElement.checked, streaming, "Three rollback restores the committed streaming choice");
    assert.equal(three.pageStreamingCheckboxElement.disabled, false);
  }
  install("hep");
  assert.equal(three.compressScansCheckboxElement.checked, false, "Three preserves an explicit opt-out across HEP loading");
}

function testNativePageDemandFrames() {
  let now = 1000;
  let zoom = .4;
  const views = [], frameEvents = [], borderZooms = [];
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    editorFrameListener: null,
    performance: { now: () => now }, activePdfPageLoader: { update: view => views.push(view) },
    lastParsedScene: { pageRects: Float32Array.of(0, 0, 600, 800) },
    activeSceneLoadToken: null, pendingSourceLoadCount: 0, activeHepExportController: null, layoutChangeRunning: false,
    lastRuntimeTextUpdate: now,
    renderer: { getPresentedViewState: () => ({ cameraCenterX: 300, cameraCenterY: 400, zoom }),
      getViewState: () => ({ zoom }) },
    canvasElement: { width: 400, height: 500 }, updateFpsMetric: noop, drawCallMeter: { update: noop },
    textSelection: { updateOverlay: noop }, drawingSelection: { onFrame: noop },
    annotationInteraction: null, annotationOverlay: { onFrame: () => frameEvents.push("annotations") }
  });
  vm.runInContext(sourceFunction(source, "onRendererFrame"), host);
  host.onRendererFrame({ drawCalls: 0 });
  assert.deepEqual(frameEvents, ["annotations"], "View mode retains no editor frame listener");
  host.editorFrameListener = () => { borderZooms.push(host.renderer.getViewState().zoom); frameEvents.push("editor"); };
  now += 16; zoom = .1;
  host.onRendererFrame({ drawCalls: 0 });
  assert.deepEqual(views.map(view => view.zoom), [.4, .1],
    "a final zoom-out frame within 100 ms still updates the page display demand");
  assert.equal(views[1].width, 400);
  assert.equal(views[1].height, 500);
  assert.deepEqual(borderZooms, [.1], "editor borders follow the submitted zoom even while the HUD is throttled");
  assert.deepEqual(frameEvents, ["annotations", "annotations", "editor"], "editor geometry updates synchronously with the other submitted-frame overlays");
  host.renderer = { getPresentedViewState: () => ({ cameraCenterX: 300, cameraCenterY: 400, zoom: .2 }),
    getViewState: () => ({ zoom: .2 }) };
  now += 16; host.onRendererFrame({ drawCalls: 0 });
  assert.deepEqual(borderZooms, [.1, .2], "the editor frame listener follows a replacement renderer without subscribing to the disposed renderer");
  host.editorFrameListener = null;
  host.activeHepExportController = {};
  host.onRendererFrame({ drawCalls: 0 });
  assert.equal(views.length, 3, "exports continue to suspend page-demand updates");
  assert.deepEqual(borderZooms, [.1, .2], "detaching Edit mode stops editor geometry work");
}

function file(name, id) {
  return { name, arrayBuffer: async () => Uint8Array.of(id).buffer };
}
async function openShortDocument(buffer, options) {
  return { pageCount: 1, requiresPageDemand: false, pageScenes: [],
    get displayPageScenes() { return this.pageScenes; },
    async loadInitialOverviews(signal) { this.pageScenes = await nextParse(buffer, options, signal); },
    async close() {} };
}
function scene(id) {
  return { id, segmentCount: 1, textInstanceCount: 0, fillPathCount: 0, pageCount: 1, pagesPerRow: 1 };
}
function assertDocument(id, label) {
  assert.equal(context.lastParsedScene.id, id);
  assert.equal(uploadedScene.id, id);
  assert.equal(context.lastParsedSceneLabel, label);
  assert.equal(context.lastLoadedSource.bytes[0], id);
  assert.equal(context.lastLoadedSource.label, label);
  assert.equal(context.lastDownloadablePdf.bytes[0], id);
}
async function assertExport(id, label) {
  const parseCount = completeParses.length;
  const exportCount = exports.length, downloadCount = downloads.length;
  assert.equal(await context.downloadHep(), true);
  assert.equal(completeParses.length, parseCount, "complete eager scenes need no additional PDF extraction");
  assert.equal(exports.length, exportCount + 1, "Download HEP builds one file");
  assert.equal(exports.at(-1).scene.id, id);
  assert.equal(exports.at(-1).source, undefined, "v7 exports the complete scene without embedding its source PDF");
  assert.equal(exports.at(-1).label, label);
  assert.equal(exports.at(-1).options.withVectorLod, true);
  assert.equal(exports.at(-1).options.withTextLod, true);
  const hasLod = exports.at(-1).scene.segmentCount > 0 || exports.at(-1).scene.textInstanceCount > 0;
  assert.deepEqual(downloads.slice(downloadCount), [`${label}-parsed-data${hasLod ? "-lod" : ""}.hep`]);
}

async function testNativeReaderExports() {
  const prior = { nextParse, grid: context.composeVectorScenesInGrid, column: context.composeVectorScenesInColumn,
    auto: context.computeAutoPagesPerRow, reuseTextLod: context.reuseTextLodForPageTranslation,
    prebuildTextLod: context.prebuildTextLodForScene };
  const canonical = { ...scene(94), pageCount: 2, pagesPerRow: 2, textInstanceCount: 12 };
  const reader = { ...canonical, pagesPerRow: 1, presentation: "reader" };
  try {
    nextParse = async () => [scene(94), scene(94)];
    context.compressScansCheckbox.checked = true;
    context.ocrTextCheckbox.checked = false;
    context.pageStreamingCheckbox.checked = false;
    context.computeAutoPagesPerRow = () => 2;
    context.composeVectorScenesInGrid = (_pages, rows) => { assert.equal(rows, 2); return canonical; };
    context.composeVectorScenesInColumn = () => reader;
    await context.loadPdfFile(file("reader-book.pdf", 94));
    assert.equal(context.nativeLayout, "reader", "multi-page PDF opens in Reader");
    assert.equal(context.lastParsedScene, reader, "Reader uploads its presentation scene");
    assert.equal(context.lastCanonicalScene, canonical, "saved grid remains independent of Reader");
    await assertExport(94, "reader-book.pdf");
    assert.equal(exports.at(-1).scene, canonical, "Reader export serializes the canonical grid by reference");
    nextParse = async () => { throw new Error("broken replacement"); };
    await context.loadPdfFile(file("broken-reader.pdf", 95));
    assert.equal(context.lastParsedScene, reader);
    assert.equal(context.lastCanonicalScene, canonical, "failed sources preserve the canonical export scene");
    assert.equal(context.nativeLayout, "reader");

    context.loadedOcrTextOnly = true;
    nextParse = async () => [{ ...canonical, complete: true }];
    await context.downloadHep();
    assert.equal(completeParses.at(-1).options.maxPagesPerRow, 2,
      "OCR completion exports the canonical row count instead of Reader's one column");
    context.loadedOcrTextOnly = false;

    const hepLodEvents = [];
    context.reuseTextLodForPageTranslation = (source, target) => {
      hepLodEvents.push({ event: "reuse", source, target });
      return true;
    };
    context.prebuildTextLodForScene = async scene => hepLodEvents.push({ event: "prebuild", scene });
    nextParse = async () => [canonical];
    await context.loadHepFile(file("reader-book.hep", 94));
    assert.equal(context.nativeLayout, "reader", "multi-page HEP opens in Reader");
    assert.equal(context.lastCanonicalScene, canonical, "HEP retains its exact decoded scene");
    assert.deepEqual(hepLodEvents, [
      { event: "reuse", source: canonical, target: reader },
      { event: "prebuild", scene: reader }
    ], "Reader inherits the HEP's stored Text LOD before prebuild checks its cache");
    await context.downloadHep();
    assert.equal(exports.at(-1).scene, canonical, "HEP export reuses its exact saved layout");

    const readerState = { view: { centerX: 0, centerY: -900, zoom: 2 }, fit: "width", sidebarOpen: true };
    const restored = [], uploads = [], cameraViews = [], layoutLodEvents = [];
    const controls = { snapshot: () => readerState, restore: state => restored.push(state), setLayout: noop,
      goToPage: () => assert.fail("returning to Reader must restore its saved scroll and fit state") };
    const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
      lastParsedScene: reader, lastCanonicalScene: canonical, documentPageScenes: [scene(94), scene(94)],
      lastLoadedSource: { bytes: Uint8Array.of(94) }, lastParsedSceneLabel: "reader-book.hep", nativeLayout: "reader",
      editorInitialization: null, layoutChangeRunning: false, activeSceneLoadToken: null, pendingSourceLoadCount: 0, activeHepExportController: null,
      activePdfPageLoader: null, canonicalPagesPerRow: 2, gridViewState: null, readerViewState: null,
      backendSwitcher: { isSwitchInFlight: () => false, getActiveBackend: () => "webgl" },
      readerViewport: controls, canvasElement: { width: 800, getBoundingClientRect: () => ({ width: 800 }) },
      renderer: { getViewState: () => ({ cameraCenterX: 0, cameraCenterY: 0, zoom: 1 }),
        setViewState: state => cameraViews.push(state), fitToBounds: noop },
      resolveSceneFitBounds: () => ({}),
      readerCaptureAnchor: () => ({}), readerRestoreAnchor: (_rects, _anchor, zoom) => ({ centerX: 0, centerY: 0, zoom }),
      uiControlManager: { readVectorLodModeInput: () => "auto" }, prebuildVectorStrokeLodRuntime: async () => {},
      reuseTextLodForPageTranslation: (source, target) => {
        layoutLodEvents.push({ event: "reuse", source, target });
        return true;
      },
      prebuildTextLod: async scene => layoutLodEvents.push({ event: "prebuild", scene }),
      updateBackendSelectDisabledState: noop,
      composeVectorScenesInColumn: () => reader,
      uploadSceneWithRollback: (_renderer, value) => { uploads.push(value); return stats; },
      updateNativePresentation: layout => { host.nativeLayout = layout; },
      layerVisibility: { sceneChanged: async preserve => assert.equal(preserve, true) },
      applyTextSearchScene: noop, updateMetricsPanel: noop, setStatus: message => assert.fail(message)
    });
    vm.runInContext(sourceFunction(source, "changeNativeLayout"), host);
    await host.changeNativeLayout("grid");
    assert.equal(host.lastParsedScene, canonical, "switching HEP to Grid restores the original scene object");
    assert.equal(host.nativeLayout, "grid");
    assert.deepEqual(layoutLodEvents.splice(0), [
      { event: "reuse", source: reader, target: canonical },
      { event: "prebuild", scene: canonical }
    ], "switching to Grid transfers Reader's Text LOD before prebuild");
    await host.changeNativeLayout("reader");
    assert.equal(host.lastParsedScene, reader);
    assert.equal(restored.at(-1), readerState, "returning to Reader restores its scroll, fit and sidebar state");
    assert.deepEqual(layoutLodEvents.splice(0), [
      { event: "reuse", source: canonical, target: reader },
      { event: "prebuild", scene: reader }
    ], "switching to Reader transfers the canonical Text LOD before prebuild");
    const gridState = host.gridViewState;
    await host.changeNativeLayout("grid");
    assert.equal(cameraViews.at(-1), gridState, "returning to Grid restores its saved camera");
    assert.deepEqual(uploads, [canonical, reader, canonical]);
    layoutLodEvents.length = 0;
    let streamedBindings = 0;
    host.activePdfPageLoader = { displayPageScenes: [scene(94), scene(94)],
      bindDisplayScene: () => { streamedBindings++; } };
    await host.changeNativeLayout("reader");
    assert.deepEqual(layoutLodEvents, [{ event: "prebuild", scene: reader }],
      "streamed layouts build Text LOD from their current page window without reusing stale caches");
    assert.equal(streamedBindings, 1);
  } finally {
    nextParse = prior.nextParse;
    context.composeVectorScenesInGrid = prior.grid;
    context.composeVectorScenesInColumn = prior.column;
    context.computeAutoPagesPerRow = prior.auto;
    context.reuseTextLodForPageTranslation = prior.reuseTextLod;
    context.prebuildTextLodForScene = prior.prebuildTextLod;
  }
}

async function testNativeHepExports() {
  hepLodChoice = { withVectorLod: true, vectorLodPrecision: "lossless" };
  const exportStart = exports.length, downloadStart = downloads.length;
  exportProgress.length = 0;
  exportWarning = "HEP (200 bytes) exceeds the original PDF (100 bytes). Selected LOD caches were retained.";
  assert.equal(await context.downloadHep(), true);
  const built = exports.slice(exportStart);
  assert.equal(built.length, 1);
  assert.equal(built[0].scene, context.lastParsedScene);
  assert.equal(built[0].options.withVectorLod, true);
  assert.equal(built[0].options.withTextLod, true, "a missing text choice keeps its enabled default");
  assert.equal(built[0].options.vectorLodPrecision, "lossless");
  assert.equal(built[0].options.monochromeEncoding, undefined, "fast binary compression is automatic");
  assert.deepEqual(downloads.slice(downloadStart), ["A.pdf-parsed-data-lod.hep"]);
  assert.deepEqual(exportProgress, [0, 1]);
  assert.match(context.statusTextElement.textContent, /HEP downloaded.*Warning.*200 bytes.*100 bytes/);
  assert.equal(context.activeHepExportController, null);
  exportWarning = null;
  for (const [choice, vector, text, suffix] of [
    [{}, true, true, "-lod"],
    [{ withVectorLod: false }, false, true, ""],
    [{ withTextLod: false }, true, false, "-lod"],
    [{ withVectorLod: false, withTextLod: false }, false, false, ""]
  ]) {
    hepLodChoice = choice;
    assert.equal(await context.downloadHep(), true);
    assert.equal(exports.at(-1).options.withVectorLod, vector);
    assert.equal(exports.at(-1).options.withTextLod, text);
    assert.equal(downloads.at(-1), `A.pdf-parsed-data${suffix}.hep`,
      "the filename respects explicit opt-outs and complete-scene eligibility");
  }
  for (const stage of ["before build", "during build"]) {
    const cancelledStart = exports.length, cancelledDownloads = downloads.length;
    const originalYield = context.yieldToBrowserPaint;
    const cancel = () => {
      context.activeHepExportController.abort();
      context.activeHepExportController = null;
    };
    if (stage === "before build") context.yieldToBrowserPaint = async () => cancel();
    else duringBuild = async options => {
      cancel();
      options.onWarning("stale export warning");
    };
    assert.equal(await context.downloadHep(), false);
    assert.equal(exports.length, cancelledStart + (stage === "during build" ? 1 : 0),
      "cancelled exports do not start additional work");
    assert.equal(downloads.length, cancelledDownloads, "cancelled exports do not download a completed blob");
    assert(!context.statusTextElement.textContent.includes("stale export warning"));
    context.yieldToBrowserPaint = originalYield;
    duringBuild = null;
  }
  hepLodChoice = {};
}

async function testThreeHepExports() {
  const source = await readFile(new URL("../src/three-example.ts", import.meta.url), "utf8");
  for (const cancel of ["none", "dialog", "before build", "during build", "replacement"])
    for (const mode of ["eager", "paged", "text-only"]) {
    const built = [], downloaded = [], statuses = [], progress = [];
    const completeScene = scene("scans"), object = demoObject("scans");
    let completeLoads = 0, resumes = 0;
    object.resumePageLoading = () => { resumes++; };
    object.sceneData = mode === "eager" ? completeScene
      : { ...scene("viewing approximation"), segmentCount: 0, textInstanceCount: 0 };
    object.isPageDemandLoaded = mode === "paged";
    object.sourceOptions = mode === "text-only" ? { ocrTextOnly: true } : undefined;
    object.sourceBytes = new Uint8Array(100);
    object.loadCompleteScene = async options => {
      completeLoads++;
      options.signal.throwIfAborted();
      options.onProgress?.({ value: 0, stage: "pdf-page" });
      options.onProgress?.({ value: 1, stage: "pdf-page" });
      return completeScene;
    };
    object.pageCount = 1;
    object.sourceLabel = "scans.pdf";
    const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
      AbortController, console: { log: noop }, currentPdfObject: object,
      resolveHepLodOptions, hasSelectedHepLod,
      loadToken: 0, sourceLoadController: null, activeHepExportController: null,
      lastLoadedSource: {}, lastDownloadablePdf: { bytes: Uint8Array.of(1), label: "scans.pdf" },
      promptForHepLod: async value => {
        assert.equal(value, object.sceneData);
        assert.equal(completeLoads, 0, "Three LOD choices precede full page extraction");
        return cancel === "dialog" ? null
          : mode === "eager" ? { withVectorLod: true, vectorLodPrecision: "compact" } : {};
      },
      setDownloadDataButtonState: noop, setDownloadPdfButtonState: noop, setLoadControlsEnabled: noop, updateThreeBackendSelectDisabledState: noop,
      backendSelectElement: {}, vectorLodSelectElement: {}, textLodSelectElement: {},
      setLoadingProgress: (visible, label) => {
        if (visible && label?.endsWith("Building HEP")) progress.push(Number.parseFloat(label) / 100);
      },
      formatLoadProgressStage: stage => stage === "pdf-page" ? "Completing PDF pages" : "Building HEP",
      yieldToBrowserPaint: async () => {
        if (cancel === "before build") {
          host.activeHepExportController.abort();
          host.activeHepExportController = null;
        }
      }, formatFileSize: String,
      sanitizeDownloadName: label => label,
      setStatus: message => statuses.push(message),
      buildHep: async (input, options) => {
        built.push({ input, options });
        options.onProgress({ value: 0, stage: "hep-build" });
        options.onProgress({ value: 1, stage: "hep-build" });
        options.onWarning("HEP (200 bytes) exceeds the original PDF (100 bytes).");
        if (cancel === "during build" || cancel === "replacement") {
          if (cancel === "replacement") host.currentPdfObject = demoObject("replacement");
          host.activeHepExportController.abort();
          host.activeHepExportController = null;
          options.onWarning("stale export warning");
        }
        return { size: 200 };
      },
      triggerBrowserDownload: (_blob, name) => downloaded.push(name)
    });
    vm.runInContext(sourceFunction(source, "downloadHep"), host);
    assert.equal(await host.downloadHep(), cancel === "none");
    const startsBuild = cancel !== "dialog" && cancel !== "before build";
    assert.equal(completeLoads, mode === "eager" || !startsBuild ? 0 : 1,
      "export uses one complete extraction from the loaded document");
    assert.equal(built.length, startsBuild ? 1 : 0);
    assert(built.every(item => item.input === completeScene));
    assert(built.every(item => item.options.withVectorLod === true && item.options.withTextLod === true));
    assert(built.every(item => item.options.vectorLodPrecision === (mode === "eager" ? "compact" : undefined)));
    assert(built.every(item => item.options.monochromeEncoding === undefined));
    assert(built.every(item => item.options.sourcePdfByteLength === 100));
    assert.deepEqual(downloaded, cancel === "none" ? ["scans.pdf-parsed-data-lod.hep"] : []);
    assert.deepEqual(progress, !startsBuild ? [] : mode === "eager" ? [0, 1] : [.8, 1]);
    if (cancel === "none") assert.match(statuses.at(-1), /HEP downloaded.*Warning.*200 bytes.*100 bytes/);
    else assert.equal(statuses.length, 0, "cancelled and superseded exports do not publish warnings");
    assert.equal(resumes, cancel === "replacement" ? 0 : 1, "only the current document resumes loading");
    assert.equal(host.activeHepExportController, null);
  }
  const built = [], downloaded = [];
  const object = demoObject("replaced scans");
  let resumes = 0;
  object.sceneData = scene("preview");
  object.isPageDemandLoaded = true;
  object.resumePageLoading = () => { resumes++; };
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    AbortController, console: { log: noop }, currentPdfObject: object,
    resolveHepLodOptions, hasSelectedHepLod,
    activeHepExportController: null, lastDownloadablePdf: null,
    promptForHepLod: async () => ({}),
    setDownloadDataButtonState: noop, setDownloadPdfButtonState: noop, setLoadControlsEnabled: noop, updateThreeBackendSelectDisabledState: noop,
    backendSelectElement: {}, vectorLodSelectElement: {}, textLodSelectElement: {},
    setLoadingProgress: noop, formatLoadProgressStage: String, yieldToBrowserPaint: async () => {},
    setStatus: noop, buildHep: async input => { built.push(input); return { size: 1 }; },
    triggerBrowserDownload: (_blob, name) => downloaded.push(name)
  });
  object.loadCompleteScene = async () => {
    object.dispose();
    host.currentPdfObject = demoObject("replacement");
    host.activeHepExportController.abort();
    host.activeHepExportController = null;
    return scene("complete replaced document");
  };
  vm.runInContext(sourceFunction(source, "downloadHep"), host);
  assert.equal(await host.downloadHep(), false);
  assert.equal(built.length, 0, "replaced Three documents cannot start a stale build after extraction");
  assert.equal(downloaded.length, 0);
  assert.equal(resumes, 0, "stale cleanup does not resume the disposed Three object");
}

async function testHepLodPrompt() {
  const source = await readFile(new URL("../src/hepLodPrompt.ts", import.meta.url), "utf8");
  const elements = [];
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.listeners = {}; this.value = ""; }
    append(...children) {
      this.children.push(...children);
      if (this.tag === "select" && !this.value) this.value = children.find(child => child.tag === "option")?.value ?? "";
    }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    close(value) { this.returnValue = value; this.listeners.close?.(); }
    remove() { this.removed = true; }
    showModal() { this.shown = true; }
    focus() {}
  }
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    AbortController, resolveHepLodOptions,
    getCachedTextLod: () => null, shouldBuildTextLod: value => value.textInstanceCount > 0,
    document: { body: new Element("body"), createTextNode: text => ({ textContent: text }),
      createElement: tag => { const element = new Element(tag); elements.push(element); return element; } }
  });
  vm.runInContext(sourceFunction(source, "hasSelectedHepLod"), host);
  vm.runInContext(sourceFunction(source, "promptForHepLod"), host);
  for (const [segmentCount, textInstanceCount] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    for (const [withVectorLod, withTextLod] of [[undefined, undefined], [false, undefined], [undefined, false], [false, false]]) {
      assert.equal(host.hasSelectedHepLod({ segmentCount, textInstanceCount }, { withVectorLod, withTextLod }),
        (withVectorLod !== false && segmentCount > 0) || (withTextLod !== false && textInstanceCount > 0),
        "default-enabled filename selection still requires applicable scene content");
    }
  }
  host.getCachedTextLod = () => ({ data: null });
  assert.equal(host.hasSelectedHepLod({ segmentCount: 0, textInstanceCount: 1 }, {}), false,
    "a text LOD fallback does not advertise a stored cache");
  host.getCachedTextLod = () => null;
  for (const rasterLayers of [[], [{ monochrome: {} }], [{ pageDemandSlot: true }],
    [{ compressionHint: "scan" }], [{ data: Uint8Array.of(255, 0, 0, 255) }]]) {
    elements.length = 0;
    assert.equal(Object.keys(await host.promptForHepLod({ segmentCount: 0, textInstanceCount: 0, rasterLayers })).length, 0);
    assert.equal(elements.length, 0, "raster and metadata scenes without LODs export without a dialog");
  }
  const aborted = new AbortController();
  aborted.abort();
  assert.equal(await host.promptForHepLod(scene("cancelled"), aborted.signal), null);
  assert.equal(elements.length, 0, "an already cancelled export does not open a dialog");
  const cases = [
    { segmentCount: 1, textInstanceCount: 0, rasterLayers: [] },
    { segmentCount: 0, textInstanceCount: 1, rasterLayers: [] },
    { segmentCount: 1, textInstanceCount: 1, rasterLayers: [{ monochrome: {} }] }
  ];
  for (const item of cases) for (const selection of ["default", "uncheck", "lossless", "cancel", "abort"]) {
    elements.length = 0;
    const controller = new AbortController();
    const pending = host.promptForHepLod(item, controller.signal);
    assert(!elements.some(element => element.attributes["aria-label"] === "Scan export options"),
      "export dialogs contain no scan encoding controls");
    const inputs = elements.filter(element => element.tag === "input");
    assert.equal(inputs.length, Number(item.segmentCount > 0) + Number(item.textInstanceCount > 0));
    assert(inputs.every(input => input.type === "checkbox" && input.checked));
    const precision = elements.find(element => element.attributes["aria-label"] === "Vector LOD precision");
    assert.equal(Boolean(precision), item.segmentCount > 0);
    if (precision) {
      assert.equal(precision.value, "compact");
      assert.deepEqual(precision.children.map(option => option.value), ["compact", "lossless"]);
    }
    if (selection === "uncheck") {
      for (const input of inputs) { input.checked = false; input.listeners.change?.(); }
      if (precision) assert.equal(precision.disabled, true, "precision follows vector LOD selection");
    }
    if (selection === "lossless" && precision) precision.value = "lossless";
    const dialog = elements.find(element => element.tag === "dialog");
    assert(dialog.shown);
    if (selection === "abort") controller.abort();
    else dialog.close(selection === "cancel" ? "cancel" : "download");
    const result = await pending;
    if (selection === "cancel" || selection === "abort") assert.equal(result, null);
    else {
      assert.equal(result.withVectorLod, item.segmentCount > 0 ? selection !== "uncheck" : undefined);
      assert.equal(result.withTextLod, item.textInstanceCount > 0 ? selection !== "uncheck" : undefined);
      assert.equal(result.vectorLodPrecision, item.segmentCount > 0 && selection !== "uncheck"
        ? selection === "lossless" ? "lossless" : "compact" : undefined);
      assert.deepEqual(Object.keys(result).sort(), [
        ...(item.segmentCount > 0 ? ["withVectorLod"] : []),
        ...(item.textInstanceCount > 0 ? ["withTextLod"] : []),
        ...(item.segmentCount > 0 && selection !== "uncheck" ? ["vectorLodPrecision"] : [])
      ].sort(), "the dialog returns only LOD options");
    }
    assert(dialog.removed);
  }
}

async function testNativeBackendLoading() {
  let imports = 0;
  let failImport = true;
  const initialized = [];
  class WebGpuPdfRenderer {
    static async create(canvas) {
      if (canvas.fail) throw new Error("GPU initialization failed");
      return new this(canvas);
    }
    constructor(canvas) { this.canvas = canvas; }
  }
  const host = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    webGpuRendererClass: null,
    initializeRendererCommon: renderer => initialized.push(renderer),
    loadWebGpuModule: async () => {
      imports++;
      if (failImport) throw new Error("Backend chunk unavailable");
      return { WebGpuPdfRenderer };
    }
  });
  // Replace only the module-loading boundary; exercise the real factory body.
  const factory = sourceFunction(source, "createWebGpuRenderer")
    .replace('import("./webGpuPdfRenderer")', "loadWebGpuModule()");
  vm.runInContext(factory, host);
  assert.equal(imports, 0, "Defining the factory must not load the optional backend");
  await assert.rejects(host.createWebGpuRenderer({}), /chunk unavailable/);
  assert.equal(host.webGpuRendererClass, null);
  failImport = false;
  await assert.rejects(host.createWebGpuRenderer({ fail: true }), /initialization failed/);
  assert.equal(initialized.length, 0, "Failed initialization does not bind viewer state");
  const canvas = {};
  const renderer = await host.createWebGpuRenderer(canvas);
  assert.equal(renderer.canvas, canvas);
  assert.deepEqual(initialized, [renderer]);
  assert(renderer instanceof host.webGpuRendererClass, "Capture retains the loaded constructor for profiler checks");

  const backendSource = await readFile(new URL("../src/backendSwitcher.ts", import.meta.url), "utf8");
  const previousCanvas = {}, replacementCanvas = { replaceWith: noop };
  const previousRenderer = {}, provisionalRenderer = {};
  let attachedCanvas = replacementCanvas;
  const rollbackHost = createViewerContext({
  pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true,
    canvasElement: replacementCanvas, canvasResizeObserver: { disconnect: noop, observe: noop },
    readerViewport: { canvasChanged: () => { attachedCanvas = rollbackHost.canvasElement; } }
  });
  const canvasHook = source.match(/setCanvasElement: \(nextCanvas\) => \{([\s\S]*?)\n  \},/);
  assert(canvasHook, "native backend canvas hook is present");
  vm.runInContext(`function setCanvasElement(nextCanvas) {${canvasHook[1]}\n}`, rollbackHost);
  vm.runInContext(sourceFunction(backendSource, "restorePreviousRendererAndCanvas"), rollbackHost);
  let activeRenderer = provisionalRenderer;
  assert.equal(rollbackHost.restorePreviousRendererAndCanvas({
    getRenderer: () => activeRenderer,
    setRenderer: next => { activeRenderer = next; rollbackHost.readerViewport.canvasChanged(); },
    getCanvasElement: () => rollbackHost.canvasElement,
    setCanvasElement: rollbackHost.setCanvasElement,
    attachCanvasInteractionListeners: noop, resetPointerInteractionState: noop
  }, previousRenderer, previousCanvas, replacementCanvas, true, provisionalRenderer), null);
  assert.equal(attachedCanvas, previousCanvas,
    "backend rollback reattaches Reader gestures to the restored canvas after restoring its renderer");
}

async function testThreeDocumentReplacement() {
  const source = await readFile(new URL("../src/three-example.ts", import.meta.url), "utf8");
  const host = demoHost();
  const objects = new Map();
  const loadEvents = [];
  let duringWarmup = null;
  let metadataStarted;
  const metadataReady = new Promise((resolve) => { metadataStarted = resolve; });
  let compileStarted, finishCompile;
  const compiling = new Promise(resolve => { compileStarted = resolve; });
  const compilation = new Promise(resolve => { finishCompile = resolve; });
  Object.assign(host, {
    lastLoadedSource: "A", lastDownloadablePdf: { label: "A" }, lastLoadTimingText: "",
    readBackendMode: () => "webgl", readThreeObjectOptions: () => ({}),
    cancelActiveHepExport: noop, prepareThreeRendererBackend: async () => null,
    renderer: {}, THREE: { WebGLCoordinateSystem: 2000, WebGPUCoordinateSystem: 2001 },
    camera: { clone: () => ({ updateProjectionMatrix: noop }) },
    fitCameraToObject: noop,
    resetVectorStrokeLodBuildTiming: noop, consumeVectorStrokeLodBuildTiming: () => timing,
    pdfObjectGenerator: async (name, options) => {
      options.signal.throwIfAborted();
      const object = demoObject(name);
      object.pageCount = 2;
      object.subscribePagePreparationProgress = () => noop;
      object.getPages = async ({ signal }) => { signal.throwIfAborted(); return [object]; };
      object.compileForThreeRenderer = async (renderer, _camera, signal) => {
        assert.equal(renderer, host.renderer);
        assert.equal(object.preparedLayout, "reader", "multi-page documents are arranged before shader preparation");
        assert.equal(_camera.readerView.zoom, 1, "first-submit shaders prepare the readable Reader camera");
        if (name === "D") { compileStarted(); await compilation; }
        signal.throwIfAborted();
        if (name === "F") throw new Error("shader compilation failed");
      };
      objects.set(name, object);
      return object;
    },
    resolveDownloadablePdfSource: async (name, _object, _hint, signal) => {
      if (name === "B") {
        metadataStarted();
        await waitForLoad(new Promise(() => {}), signal);
      }
      return { label: name };
    },
    createPageLayoutView: (object, pages) => ({ object, pages, layoutPages: [], layout: "grid", targets: [] }),
    computeExamplePageLayout: layout => [layout],
    applyExamplePageLayout: (pages, targets) => { pages[0].preparedLayout = targets[0]; },
    getInitialReaderView: () => ({ centerX: 0, centerY: -200, zoom: 1, width: 800, height: 600 }),
    applyReaderCameraView: (view, _object, camera) => { camera.readerView = view; },
    setPageLayoutProgress: noop,
    replacePdfObject: (object, options) => {
      assert.equal(options.pageLayoutView.layout, "reader", "the first presented document installs its prepared Reader layout");
      host.currentPdfObject.dispose();
      host.currentPdfObject = object;
    },
    updateLoadingProgress: noop, setLoadingProgress: visible => {
      if (!visible) loadEvents.push({ event: "ready", id: host.currentPdfObject.id });
    }, setLoadControlsEnabled: noop,
    setDownloadDataButtonState: noop, setDownloadPdfButtonState: noop,
    waitForNextRenderedFrame: async () => loadEvents.push({ event: "first-frame", id: host.currentPdfObject.id }),
    warmThreeRenderer: async (token, signal) => {
      signal.throwIfAborted();
      assert.equal(token, host.loadToken);
      const object = host.currentPdfObject;
      assert.deepEqual(loadEvents.at(-1), { event: "first-frame", id: object.id },
        "Three warming follows the installed object's first rendered frame");
      loadEvents.push({ event: "warm", id: object.id });
      await waitForLoad(Promise.resolve(duringWarmup?.(object, signal)), signal);
      loadEvents.push({ event: "warm-complete", id: object.id });
    },
    formatLoadTiming: () => "timing",
    updateSceneMetrics: object => loadEvents.push({ event: "metrics", id: object.id })
  });
  Object.assign(host, { pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true });
  createViewerContext(host);
  vm.runInContext(sourceFunction(source, "loadSource"), host);
  const previous = host.currentPdfObject;
  const b = host.loadSource("B");
  await metadataReady;
  assert.equal(host.currentPdfObject, previous, "metadata preparation must not replace the visible object");
  assert.equal(await host.loadSource("C"), true, "Three reports a fully installed replacement");
  assert.equal(await b, false, "superseded Three source loads cannot continue a drop sequence");
  assert.equal(host.currentPdfObject.id, "C");
  assert.equal(host.lastLoadedSource, "C");
  assert.equal(host.lastDownloadablePdf.label, "C");
  assert.equal(objects.get("B").disposals, 1);
  assert.equal(objects.get("C").disposals, 0);
  assert.equal(previous.disposals, 1);
  assert.deepEqual(loadEvents.filter(event => event.id === "C").map(event => event.event),
    ["first-frame", "warm", "warm-complete", "metrics", "ready"],
    "Three marks loading complete after its warm-up completes");

  const c = host.currentPdfObject;
  const d = host.loadSource("D");
  await compiling;
  assert.equal(host.currentPdfObject, c, "shader preparation must preserve the displayed document");
  await host.loadSource("E");
  assert.equal(objects.get("D").disposals, 0, "non-cancellable shader work retains its resources until it settles");
  finishCompile();
  await d;
  assert.equal(host.currentPdfObject.id, "E");
  assert.equal(objects.get("D").disposals, 1);
  assert.equal(c.disposals, 1);
  assert.equal(await host.loadSource("F"), false, "Three shader preparation failures cannot continue a drop sequence");
  assert.equal(host.currentPdfObject.id, "E", "a compilation failure keeps the old document");
  assert.equal(objects.get("E").disposals, 0);
  assert.equal(objects.get("F").disposals, 1);
  assert.equal(host.lastLoadedSource, "E");

  let enterWarmup, finishWarmup, oldWarmSignal;
  const warmupStarted = new Promise(resolve => { enterWarmup = resolve; });
  const warmupDone = new Promise(resolve => { finishWarmup = resolve; });
  duringWarmup = (object, signal) => {
    if (object.id !== "G") return;
    oldWarmSignal = signal;
    enterWarmup();
    return warmupDone;
  };
  const g = host.loadSource("G");
  await warmupStarted;
  assert.equal(host.currentPdfObject.id, "G", "warm-up exercises the installed replacement");
  assert(!loadEvents.some(event => event.id === "G" && event.event === "ready"));
  await host.loadSource("H");
  await g;
  assert.equal(oldWarmSignal.aborted, true, "a newer document cancels the old rendering warm-up");
  finishWarmup();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.currentPdfObject.id, "H");
  assert.equal(host.lastLoadedSource, "H");
  assert.equal(host.lastDownloadablePdf.label, "H");
  assert(!loadEvents.some(event => event.id === "G" && ["metrics", "ready"].includes(event.event)),
    "cancelled warm-up cannot publish stale metrics or hide the newer loader");
  const external = new AbortController(), retained = host.currentPdfObject;
  const cancelled = host.loadSource("B", { signal: external.signal });
  await new Promise(resolve => setImmediate(resolve)); external.abort();
  assert.equal(await cancelled, false, "drop cancellation aborts Three source preparation without reporting success");
  assert.equal(host.currentPdfObject, retained); assert.equal(host.sourceLoadController, null);
}

async function testViewerDropAdapters() {
  const threeSource = await readFile(new URL("../src/three-example.ts", import.meta.url), "utf8");
  for (const [kind, body, ensureName] of [["native", source, "ensureNativeEditor"], ["three", threeSource, "ensureThreeEditor"]]) {
    const attachments = [], images = [], documentBytes = Uint8Array.of(1), dropSignal = new AbortController().signal;
    let editing = false;
    const editor = { isEditing: () => editing, isBusy: () => false,
      setEditing: () => assert.fail("attachment preparation must preserve View mode"),
      attachDocuments: async (...args) => attachments.push(args), dropImages: async (...args) => images.push(args) };
    const host = createViewerContext({ document: {}, lifetimeSignal: new AbortController().signal,
      createViewerFileDropController: options => options, setStatus: noop, refreshDropIndicator: noop,
      pdfEditor: editor, editorInitialization: null, editorSceneApplicationActive: false,
      lastParsedScene: {}, lastLoadedSource: { bytes: documentBytes, label: "current.pdf" },
      currentPdfObject: { sourceBytes: documentBytes, sourceLabel: "current.pdf" },
      pendingSourceLoadCount: 0, activeSceneLoadToken: null, layoutChangeRunning: false,
      sourceLoadController: null, backendChangeActive: false, pageLayoutWarmingUp: false,
      activeHepExportController: null, isBatchExampleExportRunning: false, fileInputElement: { disabled: false },
      backendSwitcher: { isSwitchInFlight: () => false }
    });
    vm.runInContext(sourceFunction(body, ensureName), host);
    assert.equal(await host[ensureName](dropSignal), editor, `${kind}: inactive editors are reused without toggling their mode`);
    const start = body.indexOf("const fileDropController = createViewerFileDropController("), end = body.indexOf("\n});", start);
    assert(start >= 0 && end > start);
    vm.runInContext(`${stripTypeScriptTypes(body.slice(start, end + "\n});".length))}\nglobalThis.dropOptions = fileDropController;`, host);
    const options = host.dropOptions, files = [{ name: "append.pdf" }], client = { x: 120, y: 180 };
    assert.equal(options.getDocument().identity, documentBytes); assert.equal(options.isBusy(), false);
    await options.attach(files, dropSignal);
    assert.equal(attachments.length, 1); assert.equal(attachments[0][0], files); assert.equal(attachments[0][1], dropSignal);
    assert.equal(options.isEditing(), false, `${kind}: attaching in View leaves View active`);
    await assert.rejects(options.insertImages(files, client, dropSignal), /Enter Edit mode/); assert.equal(images.length, 0);
    editing = true; await options.insertImages(files, client, dropSignal);
    assert.equal(images.length, 1); assert.equal(images[0][0], files); assert.equal(images[0][1], client); assert.equal(images[0][2], dropSignal);
    if (kind === "three") {
      host.readerDocumentIdentity = {}; host.currentPdfObject = { sourceLabel: "current.hep" };
      const identity = options.getDocument().identity;
      host.currentPdfObject = { sourceLabel: "current.hep" };
      assert.equal(options.getDocument().identity, identity, "HEP document identity survives an editor/backend object replacement");
    }
    host.editorInitialization = new AbortController(); assert.equal(options.isBusy(), true);
    await assert.rejects(host[ensureName](dropSignal), /Wait for the document or renderer change/);
  }
}

async function testNativeWarmupLoads() {
  const previousParse = nextParse;
  nextParse = async buffer => [scene(new Uint8Array(buffer)[0])];
  try {
    for (const kind of ["pdf", "hep"]) {
      const id = kind === "pdf" ? 90 : 91;
      let enterWarmup, finishWarmup;
      const started = new Promise(resolve => { enterWarmup = resolve; });
      const completed = new Promise(resolve => { finishWarmup = resolve; });
      duringNativeWarmup = value => {
        if (value.id !== id) return;
        enterWarmup();
        return completed;
      };
      nativeLoadEvents.length = 0;
      const load = kind === "pdf" ? context.loadPdfFile(file("warm.pdf", id)) : context.loadHepFile(file("warm.hep", id));
      await started;
      assert.equal(uploadedScene.id, id, "native warm-up uses the newly uploaded scene");
      assert.notEqual(context.lastParsedScene.id, id, "the document is committed after warm-up");
      assert(!nativeLoadEvents.some(event => event.id === id && event.event === "ready"));
      finishWarmup();
      await load;
      assert.equal(context.lastParsedScene.id, id);
      assert.equal(context.lastLoadedSource.kind, kind);
      const events = nativeLoadEvents.filter(event => event.id === id).map(event => event.event);
      assert(events.indexOf("upload") < events.indexOf("warm"));
      assert(events.indexOf("warm") < events.indexOf("warm-complete"));
      assert(events.indexOf("warm-complete") < events.indexOf("ready"));
      assert(events.indexOf("warm-complete") < events.indexOf("metrics"));
    }

    let enterWarmup, finishWarmup, oldWarmSignal;
    const started = new Promise(resolve => { enterWarmup = resolve; });
    const completed = new Promise(resolve => { finishWarmup = resolve; });
    duringNativeWarmup = (value, signal) => {
      if (value.id !== 92) return;
      oldWarmSignal = signal;
      enterWarmup();
      return completed;
    };
    nativeLoadEvents.length = 0;
    const older = context.loadPdfFile(file("older-warm.pdf", 92));
    await started;
    await context.loadPdfFile(file("newer-warm.pdf", 93));
    await older;
    assert.equal(oldWarmSignal.aborted, true);
    finishWarmup();
    await new Promise(resolve => setImmediate(resolve));
    assertDocument(93, "newer-warm.pdf");
    assert(!nativeLoadEvents.some(event => event.id === 92 && ["metrics", "ready"].includes(event.event)),
      "late cancelled native warming cannot commit the old scene or hide a newer loader");
  } finally {
    duringNativeWarmup = null;
    nextParse = previousParse;
  }
}

async function testNativeReaderLoadPreparation() {
  const previous = { nextParse, presentation: context.updateNativePresentation, viewport: context.readerViewport };
  let identity = context.lastLoadedSource.bytes;
  let controls = { view: { centerX: 0, centerY: -480, zoom: 1.5 }, fit: "width", sidebarOpen: true, pageIndex: 0 };
  const fitCamera = { cameraCenterX: 0, cameraCenterY: -480, zoom: 1.5 };
  context.readerViewport = {
    snapshot: () => controls,
    restore: state => { controls = state; view = { cameraCenterX: state.view.centerX,
      cameraCenterY: state.view.centerY, zoom: state.view.zoom }; }
  };
  context.updateNativePresentation = (layout, _pages, sourceIdentity) => {
    context.nativeLayout = layout;
    if (identity !== sourceIdentity) {
      controls = { view: { centerX: 0, centerY: -480, zoom: 1.5 }, fit: "width", sidebarOpen: true, pageIndex: 0 };
      identity = sourceIdentity;
    }
    if (layout === "reader") view = fitCamera;
  };
  nextParse = async buffer => {
    const value = { ...scene(new Uint8Array(buffer)[0]), pageCount: 2 };
    return [value, value];
  };
  try {
    for (const kind of ["pdf", "hep"]) {
      const id = kind === "pdf" ? 96 : 97;
      duringNativeWarmup = value => {
        if (value.id !== id) return;
        assert.equal(context.nativeLayout, "reader", "Reader presentation is installed before its first warm frame");
        assert.equal(identity[0], id, "the staged controller belongs to the document being warmed");
        assert.deepEqual(view, fitCamera, "the first visible Reader camera fits the first page instead of the entire column");
        assert.equal(context.nativeLoadPreparation.scene, uploadedScene);
        assert.notEqual(context.lastLoadedSource.bytes[0], id, "source ownership is committed after warm-up");
      };
      await (kind === "pdf" ? context.loadPdfFile(file("prepared.pdf", id)) : context.loadHepFile(file("prepared.hep", id)));
      assert.equal(context.lastLoadedSource.bytes[0], id);
      assert.equal(context.nativeLoadPreparation, null);

      const committedScene = context.lastParsedScene, canonical = context.lastCanonicalScene;
      const committedIdentity = identity;
      const saved = { view: { centerX: 15, centerY: -1230, zoom: 2.25 }, fit: null, sidebarOpen: false, pageIndex: 1 };
      controls = saved;
      view = { cameraCenterX: saved.view.centerX, cameraCenterY: saved.view.centerY, zoom: saved.view.zoom };
      const camera = { ...view };
      duringNativeWarmup = () => { throw new Error("frame preparation failed"); };
      await (kind === "pdf" ? context.loadPdfFile(file("failed-warm.pdf", id + 2)) : context.loadHepFile(file("failed-warm.hep", id + 2)));
      assert.equal(uploadedScene, committedScene, "warm-up failure restores the previous GPU scene");
      assert.equal(context.lastParsedScene, committedScene);
      assert.equal(context.lastCanonicalScene, canonical);
      assert.equal(identity, committedIdentity, "warm-up failure restores the previous controller source");
      assert.equal(controls, saved, "rollback restores page, fit, zoom and sidebar snapshot");
      assert.deepEqual(view, camera, "rollback restores the previous camera exactly");

      let enterWarmup, finishWarmup;
      const started = new Promise(resolve => { enterWarmup = resolve; });
      const pending = new Promise(resolve => { finishWarmup = resolve; });
      duringNativeWarmup = () => { enterWarmup(); return pending; };
      const loading = kind === "pdf" ? context.loadPdfFile(file("cancel-warm.pdf", id + 4))
        : context.loadHepFile(file("cancel-warm.hep", id + 4));
      await started;
      await context.loadPdfFile({ name: "unreadable-replacement.pdf", arrayBuffer: async () => { throw new Error("read failed"); } });
      await loading;
      assert.equal(uploadedScene, committedScene, "cancelling preparation restores the old GPU scene even if the newer source fails to read");
      assert.equal(context.lastLoadedSource.bytes, committedIdentity);
      assert.equal(controls, saved);
      assert.deepEqual(view, camera);
      finishWarmup();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(uploadedScene, committedScene, "late cancelled warm-up cannot replace the restored document");
    }
  } finally {
    nextParse = previous.nextParse;
    duringNativeWarmup = null;
    context.updateNativePresentation = previous.presentation;
    context.readerViewport = previous.viewport;
  }
}

async function testRoomDocumentReplacement() {
  const source = await readFile(new URL("../src/room-overlay-demo.ts", import.meta.url), "utf8");
  const host = demoHost();
  const objects = new Map();
  const previous = host.currentPdfObject;
  const layerBindings = [];
  Object.assign(host, {
    currentPdfCoordinateTransform: { id: "A" }, currentGeneratedTsv: null, pdfValue: {},
    roomDetectionToken: 0, roomDetectionController: null, currentParsedTsv: null,
    clearRoomOverlay: noop, createIdentityPdfCoordinateTransform: () => ({ id: "identity" }),
    drawingSelection: { sceneChanged: noop },
    layerControls: { objectChanged: () => {
      layerBindings.push(host.currentPdfObject?.id ?? null);
      if (!host.currentPdfObject) assert.equal(previous.disposals, 0, "Detach the old layer panel before disposing its object");
    } },
    isHepFile: () => false, setBusy: noop, syncControlsEnabled: noop,
    updatePdfLoadProgress: noop, fitCameraToObject: noop, scene: { add: noop, remove: noop },
    renderer: { domElement: { getBoundingClientRect: () => ({}) } },
    pdfObjectGenerator: async (file, options) => {
      options.signal.throwIfAborted();
      const object = demoObject(file.name);
      objects.set(file.name, object);
      return object;
    },
    readFirstPageCoordinateTransform: async (file) => {
      if (file.name === "B") throw new Error("coordinate read failed");
      return { id: file.name };
    }
  });
  Object.assign(host, { pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true });
  createViewerContext(host);
  for (const name of ["loadSceneSource", "clearCurrentPdfObject"]) vm.runInContext(sourceFunction(source, name), host);
  assert.equal(await host.loadSceneSource({ name: "B" }), false);
  assert.equal(host.currentPdfObject, previous);
  assert.equal(host.currentPdfCoordinateTransform.id, "A");
  assert.equal(objects.get("B").disposals, 1);
  assert.equal(previous.disposals, 0);
  assert.deepEqual(layerBindings, [], "Failed document preparation preserves the current layer panel");
  assert.equal(await host.loadSceneSource({ name: "C" }), true);
  assert.equal(host.currentPdfObject.id, "C");
  assert.equal(host.currentPdfCoordinateTransform.id, "C");
  assert.equal(previous.disposals, 1);
  assert.equal(objects.get("C").disposals, 0);
  assert.deepEqual(layerBindings, [null, "C"], "The room demo detaches old layer controls and attaches the committed document");
}

async function testThreeBackendReplacement() {
  const source = await readFile(new URL("../src/three-example.ts", import.meta.url), "utf8");
  for (const failure of ["none", "renderer", "layers", "text-view", "compile", "cancel", "reader-layout"]) {
    const reparseSource = failure === "text-view";
    const targetBackend = reparseSource ? "webgl" : "webgpu";
    const failRenderer = failure === "renderer";
    const failed = ["renderer", "layers", "compile", "cancel", "reader-layout"].includes(failure);
    const layout = failure === "reader-layout" ? "reader" : "sphere";
    const host = demoHost();
    host.editorSceneApplicationActive = false;
    const canonicalScene = scene("same artifact");
    const previous = host.currentPdfObject;
    previous.sourceBytes = Uint8Array.of(75);
    previous.sourceOptions = { password: "fixture-password", ocrTextOnly: false };
    previous.sceneData = canonicalScene;
    previous.setFrameListener = noop;
    previous.getLayers = () => [
      { id: "visible", visible: true, defaultVisible: true },
      { id: "hidden", visible: true, defaultVisible: false }
    ];
    const replacement = { ...demoObject("replacement"), sceneData: canonicalScene, setFrameListener: noop };
    let layerReplays = 0;
    let layerResets = 0;
    let layerBindings = 0;
    const backendChanges = [];
    const submissions = [];
    const finalStatuses = [];
    const resourceReleases = [];
    let compilationFinished = false;
    const cameraPart = { copy: noop };
    const stagedRenderer = {
      coordinateSystem: 2001,
      domElement: { getBoundingClientRect: () => ({}) },
      render: (preview, previewCamera) => {
        assert.equal(compilationFinished, true, "Compile before the detached first submit");
        assert.equal(host.currentPdfObject, previous, "Keep the current document installed during the detached submit");
        assert.notEqual(previewCamera, host.camera, "The replacement renderer must not change the live camera's clip convention");
        assert.equal(preview.object, replacement);
        submissions.push("detached");
      },
      dispose: () => resourceReleases.push("renderer")
    };
    const disposeReplacement = replacement.dispose;
    replacement.dispose = () => { resourceReleases.push("object"); disposeReplacement.call(replacement); };
    replacement.compileForThreeRenderer = async (targetRenderer, previewCamera, signal) => {
      assert.equal(targetRenderer, reparseSource ? host.renderer : stagedRenderer);
      assert.notEqual(previewCamera, host.camera);
      assert.equal(previewCamera.coordinateSystem, targetRenderer.coordinateSystem);
      assert.equal(host.activeThreeRendererBackend, "webgl", "The old context stays installed while shaders compile");
      assert.equal(previous.disposals, 0);
      assert.equal(host.currentPdfObject, previous);
      host.minimumStrokeWidthInputElement.value = "0.5";
      await Promise.resolve();
      if (failure === "compile") throw new Error("Shader preparation failed");
      if (failure === "cancel") host.sourceLoadController.abort(new Error("Switch cancelled"));
      signal.throwIfAborted();
      compilationFinished = true;
    };
    const previousPageLayout = { object: previous, layout };
    const replacementPages = [{ id: "page 1" }, { id: "page 2" }];
    const arrangedPages = [];
    replacement.pageCount = replacementPages.length;
    const pageProgress = [];
    replacement.subscribePagePreparationProgress = listener => {
      listener(null); pageProgress.push('subscribed');
      return () => pageProgress.push('unsubscribed');
    };
    replacement.getPages = async ({ signal }) => {
      assert.equal(signal, host.sourceLoadController.signal);
      assert.equal(host.currentPdfObject, previous, "Arrange replacement pages before installing the replacement");
      if (failure === "reader-layout") throw new Error("Reader page preparation failed");
      return replacementPages;
    };
    replacement.resetLayerVisibility = async () => {
      assert.equal(host.currentPdfObject, previous, "Restore target PDF defaults before installing the replacement");
      layerResets++;
    };
    replacement.setLayerVisibilities = async changes => {
      assert.equal(JSON.stringify(changes), JSON.stringify([{ id: "hidden", visible: true }]));
      assert.equal(host.currentPdfObject, previous, "prepare layer state before installing replacement");
      assert.equal(layerResets, 1, "Replay nondefault choices after restoring the PDF defaults");
      layerReplays++;
      if (failure === "layers") throw new Error("Layer replay failed");
    };
    let sceneResets = 0;
    let stateReplays = 0;
    let reservationReleased = 0;
    let reservationTaken = 0;
    const reservation = {
      take: () => { reservationTaken++; },
      release: () => { reservationReleased++; }
    };
    Object.assign(host, {
      setStatus: message => finalStatuses.push(message),
      lastLoadedSource: "original.pdf", lastDownloadablePdf: { label: "original.pdf" },
      lastNativeDrawStats: null, activeThreeRendererBackend: "webgl", lastLoadTimingText: "",
      readThreeObjectOptions: () => ({ vectorLod: "auto", textLod: "auto", ocrTextOnly: reparseSource }),
      captureCameraSnapshot: () => ({ position: {}, quaternion: {}, up: {} }), restoreCameraSnapshot: noop,
      camera: { clone: () => ({ position: cameraPart, quaternion: cameraPart, up: cameraPart, updateMatrixWorld: noop, updateProjectionMatrix: noop }) },
      THREE: { WebGLRenderer: class {}, Scene: class { add(object) { this.object = object; } remove(object) { assert.equal(this.object, object); this.object = null; } } },
      setThreeWebGPUPipelineRetention: (target, enabled) => {
        assert.equal(target, stagedRenderer);
        assert.equal(enabled, false);
      },
      resetVectorStrokeLodBuildTiming: noop, consumeVectorStrokeLodBuildTiming: () => timing,
      hasStoredVectorStrokeLod: () => false,
      reserveVectorStrokeLodRuntime: async (sceneData) => {
        assert.equal(reparseSource, false, "A changed viewing mode prepares only the new scene's LOD");
        assert.equal(sceneData, canonicalScene);
        return reservation;
      },
      prebuildTextLod: async (sceneData) => assert.equal(sceneData, canonicalScene),
      pdfObjectGenerator: async (bytes, options, backend) => {
        assert.equal(reparseSource, true, "Backend-only switches reuse the parsed scene");
        assert.equal(bytes, previous.sourceBytes);
        assert.equal(options.ocrTextOnly, true);
        assert.equal(options.password, "fixture-password");
        assert.equal(backend, targetBackend);
        replacement.sourceOptions = { ocrTextOnly: true };
        return replacement;
      },
      createThreePdfObject: async (loadedScene, options, signal, prepared) => {
        assert.equal(prepared, reservation);
        prepared.take();
        assert.equal(loadedScene.scene, canonicalScene);
        assert.equal(loadedScene.sourceLabel, previous.sourceLabel);
        assert.equal(loadedScene.sourceKind, previous.sourceKind);
        assert.equal(loadedScene.sourceBytes, previous.sourceBytes);
        assert.equal(loadedScene.sourceOptions, previous.sourceOptions);
        assert.equal(options.rendererType, targetBackend);
        signal.throwIfAborted();
        return replacement;
      },
      prepareThreeRendererBackend: async (backend, signal) => {
        signal.throwIfAborted();
        assert.equal(host.activeThreeRendererBackend, "webgl");
        assert.equal(previous.disposals, 0);
        if (failRenderer) throw new Error("Backend unavailable");
        return reparseSource ? null : { backend, renderer: stagedRenderer };
      },
      installThreeRendererBackend: (prepared, options) => {
        assert.equal(options.disposeCurrentPdfObject, false);
        assert.deepEqual(submissions, ["detached"], "Present the first frame before replacing the old canvas");
        backendChanges.push(prepared.backend);
        host.activeThreeRendererBackend = prepared.backend;
        host.renderer = prepared.renderer;
      },
      ensureThreeRendererBackend: async () => assert.fail("Preparation failure must preserve the old renderer without recreating it"),
      prepareThreeRendererFrame: noop,
      layerControls: {
        prepareReplacement: async (target, signal) => {
          assert.equal(target, replacement);
          assert.equal(host.currentPdfObject, previous);
          assert.equal(previous.disposals, 0);
          assert.equal(target.sceneData, previous.sceneData);
          assert.equal(signal, host.sourceLoadController.signal);
          signal.throwIfAborted();
          await target.resetLayerVisibility();
          const changes = previous.getLayers().filter(layer => layer.visible !== layer.defaultVisible)
            .map(({ id, visible }) => ({ id, visible }));
          if (changes.length) await target.setLayerVisibilities(changes);
        },
        objectChanged: () => {
          assert.equal(host.currentPdfObject, replacement);
          assert.equal(previous.disposals, 0, "Rebind the layer panel before disposing the previous PDF object");
          layerBindings++;
        }
      },
      drawingSelection: {
        sceneChanged: () => { sceneResets += 1; },
        rendererChanged: () => {
          assert.equal(host.currentPdfObject, replacement);
          assert.equal(previous.disposals, 0, "Detach/replay interaction state before disposing the old object");
          stateReplays += 1;
        }
      },
      renderer: { coordinateSystem: 2000, domElement: { getBoundingClientRect: () => ({}) } },
      scene: { add: noop, remove: noop }, textSearchInputElement: { value: "" },
      resetFpsMeter: noop, refreshDropIndicator: noop, updateCameraClipping: noop,
      updateDrawStatsMeter: noop, updateLodStatsMeter: noop, refreshSearchAvailability: noop,
      updateLoadingProgress: noop, setLoadingProgress: noop, setLoadControlsEnabled: noop,
      setDownloadDataButtonState: noop, setDownloadPdfButtonState: noop,
      waitForNextRenderedFrame: async () => {
        assert.equal(host.currentPdfObject, replacement);
        assert.equal(replacement.minimumStrokeWidth, .5,
          "replacement rendering uses the latest numeric width, including changes during preparation");
        submissions.push("installed");
      },
      warmThreeRenderer: async (token, signal) => {
        signal.throwIfAborted();
        assert.equal(token, host.loadToken);
        assert.equal(host.currentPdfObject, replacement);
        assert.equal(submissions.at(-1), "installed", "Backend warm-up follows the replacement's first installed frame");
        assert.equal(host.lastLoadTimingText, "", "Backend loading is not finalized before warm-up");
        submissions.push("warm");
      },
      formatLoadTiming: () => "timing",
      updateSceneMetrics: noop, formatBackendLabel: value => value,
      activePageLayout: layout, pageLayoutView: previousPageLayout, pageLayoutRequest: 0,
      syncPageCameraControls: noop, getReaderPageRects: () => new Float32Array(),
      pageLayoutAnimator: { cancel: noop }, pageLayoutRowElement: { hidden: true }, pageLayoutButtons: [],
      setPageLayoutProgress: noop,
      createPageLayoutView: (object, pages) => ({ object, pages, layoutPages: [], layout: "grid", targets: [] }),
      computeExamplePageLayout: layout => [`${layout} targets`],
      applyExamplePageLayout: (pages, targets) => {
        assert.equal(host.currentPdfObject, previous);
        arrangedPages.push({ pages, targets });
      }
    });
    Object.assign(host, { pdfEditor: null, discardNativeEditor: () => true, discardThreeEditor: () => true });
  createViewerContext(host);
    for (const name of [
      "reloadSourceWithBackend", "replacePdfObject", "releasePdfObject", "disposeCurrentObject", "disposeThreeRenderer",
      "preparePageLayoutReplacement", "resetPageLayout", "syncPageLayoutControls"
    ]) {
      vm.runInContext(sourceFunction(source, name), host);
    }
    await host.reloadSourceWithBackend(targetBackend, reparseSource);
    if (!failed) assert(!finalStatuses.some(message => /failed/i.test(message)), finalStatuses.at(-1));
    assert.equal(reservationTaken, reparseSource ? 0 : 1, "Backend construction receives its prepared runtime");
    assert.equal(reservationReleased, reparseSource ? 0 : 1, "The reservation is always finalized");
    assert.equal(layerResets, 1);
    assert.equal(layerReplays, 1, "Prepare current PDF layer choices while the old renderer remains installed");
    assert.equal(layerBindings, failed ? 0 : 1, "Only a successfully prepared replacement becomes the panel's current object");
    assert.equal(sceneResets, 0, "Same-scene renderer replacements must retain selection and colors");
    assert.equal(stateReplays, failed ? 0 : 1);
    assert.equal(host.currentPdfObject, failed ? previous : replacement);
    assert.equal(previous.disposals, failed ? 0 : 1);
    assert.equal(replacement.disposals, failed ? 1 : 0);
    assert.deepEqual(backendChanges, failed || reparseSource ? [] : [targetBackend]);
    assert.deepEqual(submissions, failed ? [] : reparseSource ? ["installed", "warm"] : ["detached", "installed", "warm"],
      "Only an installed backend is warmed, after its first visible frame");
    assert.equal(host.activeThreeRendererBackend, failed ? "webgl" : targetBackend, "Preparation failure leaves the old renderer and document intact");
    assert.deepEqual(resourceReleases, ["compile", "cancel"].includes(failure) ? ["object", "renderer"] : failed ? ["object"] : [],
      "Release a cancelled replacement's PDF resources before its staged GPU context");
    assert.equal(host.activePageLayout, layout, "Backend switches keep the page layout");
    assert.equal(host.pageLayoutView.object, failed ? previous : replacement);
    assert.equal(host.pageLayoutView.layout, layout);
    assert.deepEqual(arrangedPages, ["layers", "reader-layout"].includes(failure) ? [] : [{ pages: replacementPages, targets: ["sphere targets"] }]);
    assert.equal(host.pageLayoutRowElement.hidden, failed, "Multi-page replacements show the page layout controls");
    assert.deepEqual(pageProgress, failure === "layers" ? [] : ['subscribed', 'unsubscribed'], "Replacement page preparation reports progress until it settles");
    if (failure === "reader-layout") {
      assert.equal(host.pageLayoutView, previousPageLayout, "failed Reader preparation retains the original column and camera");
      assert(finalStatuses.some(message => /Failed to switch renderer: (?:Error: )?Reader page preparation failed/.test(message)),
        `Reader fallback reports the failed switch while leaving the old document usable: ${finalStatuses.join("; ")}`);
    }
  }
}

function demoHost() {
  return {
    updateThreeBackendSelectDisabledState: noop,
    performance, AbortController, waitForLoad, URLSearchParams,
    window: { location: { search: "" } }, canvasElement: { width: 800, height: 600 },
    filenameFromUrl: (source) => source,
    loadDiagnostics: { begin: noop, checkpoint: noop, progress: noop, finish: noop },
    loadedCompressScansPreference: false, compressScansCheckboxElement: { checked: false },
    annotationOverlay: { sceneChanged: noop }, annotationControls: { sceneChanged: noop }, annotationInteraction: null,
    currentPdfObject: demoObject("A"), loadToken: 0, sourceLoadController: null,
    createdDocumentSource: null, pageLayoutView: null, activePageLayout: "grid", readerEditorThumbnailScene: null,
    captureCameraSnapshot: () => ({}), restoreCameraSnapshot: noop,
    reader: threeReaderMock(), readerDocumentIdentity: "original", readerPageRects: new Float32Array(),
    readerNavigationSource: null, readerNavigationScene: null,
    setStatus: noop, clearLoadedStatus: noop, requestRender: noop,
    drawCallMeter: { reset: noop }, drawCallCounter: { recordNativeFrame: noop },
    backendSelectElement: {}, vectorLodSelectElement: {}, textLodSelectElement: {},
    readMinimumStrokeWidthValue, minimumStrokeWidthInputElement: { value: "0" }
  };
}
function threeReaderMock() {
  const snapshot = { view: { centerX: 0, centerY: -200, zoom: 1 }, fit: "width", sidebarOpen: true };
  return { snapshot: () => snapshot, restore: noop, setDocument: noop, setLayout: noop,
    invalidateThumbnails: noop, getView: () => ({ ...snapshot.view, width: 800, height: 600 }) };
}
function demoObject(id) {
  return {
    addEventListener: noop, pausePageLoading: noop, resumePageLoading: noop,
    getTextRecognitionProgress: () => ({ state: "paused", completed: 0, total: 0 }),
    id, sourceLabel: id, sourceKind: "pdf", disposals: 0,
    renderer: { setInteractionViewportProvider: noop },
    setFrameListener: noop,
    setMinimumStrokeWidth(enabled) { this.minimumStrokeWidth = enabled; },
    dispose() { this.disposals += 1; }
  };
}
