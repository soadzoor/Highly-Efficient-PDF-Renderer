# Development

[Project home](../README.md) · [Documentation](README.md) · [Examples](examples.md)

## Local setup

Use Node.js 24 or newer and install dependencies from the repository root:

```bash
npm install
```

The repository includes `@napi-rs/canvas` as a development dependency for Node
conversion and raster tests. Browser package consumers do not need it.

Start the development server when you want to run the demos locally:

```bash
npm run dev
```

Open the URL printed by Vite. The demo entry points are:

| Path | Demo |
| --- | --- |
| `/` | Standalone WebGL/WebGPU viewer. |
| `/three-example.html` | Three.js integration with camera controls. |
| `/room-overlay-demo.html` | Floorplan room detection and TSV overlays. |

## Builds and checks

| Command | Purpose |
| --- | --- |
| `npm test` | Type check and fast regression suite. |
| `npm run typecheck` | TypeScript checks only. |
| `npm run test:file -- scripts/test-text-search.mjs` | Run one regression file. |
| `npm run build` | Build the demo app. |
| `npm run build:lib` | Build the package and run package checks. |
| `npm run build:bundler` | Emit the optional browser bundler modules and their assets. |
| `npm run build:all` | Build the app and package. |
| `npm run pack:local` | Build the package and create an installable tarball. |
| `npm run preview` | Serve the built app for manual review. |

See [Development validation](development-validation.md) for suite selection,
timeouts, CI coverage, and manual browser checks. Corpus tests, conversion runs,
and visual comparisons are separate from the default fast checks and can be
expensive. Select those checks deliberately for the change you are making.

Record user-facing changes in [the changelog](../CHANGELOG.md) under `Unreleased`.
Follow the [release workflow](development-validation.md#releases-and-changelog)
when preparing a new version.

For rendering changes, manually check both demos and backends with representative
PDFs. Exercise pan/zoom, text search and selection, document switching, and HEP
export/reload. The [visual regression guide](visual-regressions.md) lists specific
appearance checkpoints.

### Published-package consumer check

`npm run build:lib` also builds `dist/bundler`, exposed as
`@soadzoor/hepr/bundler`, and runs a Vite consumer test against an unpacked npm
tarball. It checks emitted WASM, fonts, workers, and lazy imports, then exercises
the emitted parser worker with Node worker threads. This does not verify browser
fetching or rendering.

To retain that isolated consumer for manual browser verification:

```bash
npm run test:file -- scripts/test-bundler-package.mjs -- --keep-fixture
```

In the temporary directory printed by the test, run `npm run dev` manually and
open `/hepr-smoke/`. Choose a small PDF; the page loads it twice. Also try a PDF
with JPEG images, standard fonts, and ICC colors. Check the browser Network and
Console panels for missing assets, dynamic-import failures, or worker session
errors. Repeat using `npm run build` followed by `npm run preview` to check the
production output. The fixture uses the same Vite configuration documented in
the quick start and a non-root deployment path. It never converts PDFs to HEP.

## Example assets

The demos read paired PDF and HEP entries from these locations:

```text
public/examples/pdfs/          Source documents
public/examples/heps/          Prepared HEP documents with stored LODs
public/examples/manifest.json  Demo menu entries and file sizes
```

After adding or updating matching assets, refresh the manifest:

```bash
npm run generate-manifest
```

This command indexes existing files; it does not convert PDFs. For conversion,
follow the [manual](manual.md#node-conversion). A full example refresh with
`npm run regenerate:heps` converts all bundled PDFs with stored vector and text
LODs into `public/examples/heps` and updates the manifest;
allow time and memory for large documents before starting it.

## Room detection tools

The room overlay demo runs detection on demand. **Download Generated TSV** saves
the detected room polygons and labels for inspection. The
[room detection example](examples.md#detect-rooms-in-a-vector-floorplan) shows the public API.

For focused geometry checks:

```bash
npm run test:file -- scripts/test-room-detector.mjs
```

`scripts/eval-rooms.mjs --from-pdf` evaluates the live PDF text extraction path;
`--score` also scores predictions against the available annotations. Those labels
are incomplete, so unmatched predictions need review. Audit saved predictions
for invalid polygons, duplicates, containment, and overlap with:

```bash
npm run audit:rooms -- .eval/my-room-run
```

Use the [gold-set review protocol](room-gold-set.md) to create and validate a
reviewed evaluation set. See [detector quality](room-detector-quality.md) for
recorded results and limits.

## Performance and fidelity

### Font-local PostScript follow-ups

Open as of 2026-10-11. These are remaining compatibility and fidelity tasks for
embedded font programs, not a commitment to a general PostScript interpreter.
The [API reference](api.md#rendering-compatibility-and-diagnostics) describes current support.

- [ ] **JPX palette/channel mappings:** expand JP2 `pclr`/`cmap` mappings into
  the correct output channels, while preserving the intentional raw-index
  behavior of `/ColorSpace /Indexed`. Check palette precision, signed entries,
  channel order and interactions with opacity definitions.
- [ ] **JPX multiple alpha planes:** define selection/compositing semantics for
  multiple opacity planes and their channel associations. The current `Alpha`
  filter parameter exposes one plane; do not silently collapse distinct planes
  into one or apply opacity to unrelated color channels.
- [ ] **JPX mixed component precision:** define the filter's output packing for
  components with different precisions and signedness, then preserve those
  samples or diagnose any necessary conversion. Current support requires a
  common precision across components.
- [ ] **JPX more than four codestream components:** extend the bundled raw-plane
  bridge, including cases such as CMYK plus alpha, and retain all required
  color/opacity channels. The current four-component restriction is a bridge
  capability gap, not a configurable memory-budget policy.
- [ ] **Transparent spot shadings:** preserve nonpainting colorants such as
  Separation `/None` and any resulting coverage through shading compilation,
  compositing and HEP export/reload. Do not replace transparent regions with
  opaque RGB colors.
- [ ] **High-dimensional spot shadings:** support source/CRD transforms with
  more than four inputs. Avoid unrestricted exponential sampling; investigate
  adaptive or alternative representations that honor caller byte/operation
  budgets and cancellation without adding a fixed component-count resource cap.
- [ ] **Physical press simulation beyond supplied profiles:** obtain suitable
  printer/ink/paper calibration data and independent reference output before
  defining additional proofing behavior, including screening where applicable.
  Existing CRD handling, `DefaultCMYK` and embedded output-intent profiles provide
  display calibration; they cannot reconstruct unrecorded physical conditions.
  This item depends on external calibration evidence as well as implementation.

Start JPX work in [`nativeFontPostScriptJpx.ts`](../src/pdf/nativeFontPostScriptJpx.ts)
and [`nativeJpxCodec.ts`](../src/pdf/nativeJpxCodec.ts), shading work in
[`nativeFontPostScriptShading.ts`](../src/pdf/nativeFontPostScriptShading.ts), and
profile work in [`nativeColor.ts`](../src/pdf/nativeColor.ts). Existing focused
regressions are [`test-native-font-postscript-jpx.mjs`](../scripts/test-native-font-postscript-jpx.mjs),
[`test-native-font-postscript-mesh-color.mjs`](../scripts/test-native-font-postscript-mesh-color.mjs)
and [`test-native-font-postscript-cmyk-profile.mjs`](../scripts/test-native-font-postscript-cmyk-profile.mjs).

For each completed item, add small synthetic fixtures and check decoded samples
or pixels against an independent decoder/interpreter where it supports the case.
Verify PDF-to-HEP export/reload, diagnostics, caller limits and cancellation.
Keep validation sequential with memory measurements; real-PDF batch conversion
and browser/GPU visual checks remain manual. Update the API limitations and this
checklist together when support lands. Unsupported cases should continue to
retain usable content with diagnostics where possible.

### Manual PDF layer and effect checks

After running type checking and the fast synthetic suites, manually check both
native backends and both Three.js backends with layered drawings. These checks
require a browser and are not part of the automated non-browser acceptance:

- Toggle default-off layers, nested memberships, locked groups, and radio groups;
  verify the lower paint becomes visible and pickable when an upper layer is hidden.
- Inspect overlapping transparency groups, knockout, blend modes, transformed
  alpha/luminosity masks, and gradients at several zoom levels. Check tiling
  patterns, Type3 text, mesh shadings, compound-fill holes, and rotated pages.
- Pan using cached frames, change DPR/viewport size, switch backends, and hide/show
  a recolored primitive. Layer state and colors should survive a backend switch;
  new documents should use their own defaults.
- Confirm hidden text disappears from search and selection, hidden drawing traces
  clear, and layer changes remain independent of the Drawing Selection checkbox.
- Exercise rapid layer changes on a fallback-heavy page. Progress should appear,
  obsolete work should not commit, and a failure should keep the applied state.
- Export a synthetic layered scene after toggling it, then reopen the v7 file.
  It should restore PDF defaults and replay remaining composites without a PDF.

Regenerate bundled HEP files manually before using those examples with v7. The
synthetic suites deliberately do not regenerate them or convert real-PDF corpora.

### Rendering performance

The [parser benchmark guide](parser-benchmark.md) describes production parser
measurements and their scope. Run corpus benchmarks manually; the default tests
do not establish full-corpus visual fidelity or browser performance.

All four backends batch page backgrounds before page content. Both native
backends instance only the page rectangles near the view and upload them again
only when that set of pages changes. WebGPU splits unusually large page sets
only when needed to respect device buffer limits. Both Three backends
use one indexed quad with `InstancedBufferGeometry`: each page has one packed
`(x, y, width, height)` instance (16 bytes), in `scene.pageRects` order. Camera,
document/ancestor transforms and background-color changes reuse the geometry in
all four paths. Both Three shaders apply the same document-to-clip matrix used
by content after reconstructing each background corner.
Native captures report `pageBackgroundBatches` and `pageBackgroundInstances`
separately from content batches. The viewer's draw-call total includes both,
plus any compositing and overlay draws. The `webgl-page-background-batching`,
`webgpu-draw-calls` and `three-page-background-batching` tests cover 396 pages,
upload reuse, visibility changes, color and cleanup. WebGPU also checks
bounded allocations; Three verifies both materials, document/ancestor
translation, tilt, nonuniform scale and reflection, and generates WGSL without
a GPU. Browser draw counts and visual checks remain manual. In each Three
backend, check the CS-MAP overview, zoom into individual pages, then translate,
rotate and scale the PDF group under a transformed parent; backgrounds must
stay aligned with content and contribute one draw call.

Independent page transforms are opt-in through `pdf.getPage(index)` / `getPages()`.
The original batched object stays visible during preparation; completed page
views replace its rendering and depth rectangle. `scenePageViews.ts` compacts
page stores and remaps clips, glyphs, gradients, retained replay and paint graphs
while preserving canonical coordinates and a primitive-ID map. The original
scene stays immutable. The views share layer visibility and a native fallback
context (`sharedPageRenderer.ts`). Compatible material rendering uses a shared
batch object and `threePageTransforms.ts`: canonical primitive IDs resolve an
immutable page-owner texture, then a small mutable matrix/visibility table.
Backgrounds and raster strips carry instanced page IDs; gradients and individual
images use constant IDs. GLSL and WGSL share the same tables. Camera/document
movement updates only the document projection. Text LOD selects per page;
stroke LOD uses the finest visible page tolerance. Page views' material resources
stay dormant until needed for fallback. Runtime matrices are not persisted in HEP.

`threePageBatchFrame.ts` projects paint extents, including coarse text and AA,
to prove screen-space independence or opaque depth separation. Only then may
the scheduler interleave page streams independently of their original layout.
Compositing, unsafe overlaps, per-page appearance differences, and capability
limits use independent submissions, and compatible layouts automatically rejoin
the shared batches. `getPageBatchingStats()` exposes the decision.

The `three-page-transform-batching`, `three-page-transforms`, `scene-page-views`,
and `shared-page-renderer` tests
cover both material backends, affine transforms, automatic scene preparation,
picking, highlights, rollback, cancellation, shared native state, all paint types
and synthetic HEP ownership round trips. Compositor tests check projected page
depth and generate WGSL without starting a browser.

Manual verification: in an existing Three.js integration, load the CS-MAP HEP and
call `await pdf.getPages()`. Move, tilt, rotate, reflect and scale individual pages
under a transformed document; include overlapping pages at different Z values.
Check backgrounds, text, images, gradients, clips, search highlights and picking
at overview and close zoom. Repeat with WebGL and WebGPU hosts, a layered or
composited document, and a native texture fallback. Confirm layer toggles and
cleanup, and measure FPS/draw calls separately before and after accessing page
views. Confirm `getPageBatchingStats().mode` is `pages-batched` for disjoint pages
and remains so during animation; move translucent pages into overlap and back
to verify the separate-rendering transition. Headless tests count content meshes
and generate shaders; browser FPS and driver shader validation remain manual.
Transparent intersecting pages retain Three's object-level transparency
sorting; exact order-independent transparency is not provided.

Adjacent strokes, fills, or text share instanced draws even when their clip roots
differ. Spatially independent
pages also share draws: their paint streams are interleaved by type while keeping
the order of overlapping paints. Actual content bounds determine those
groups, including all stroke LOD levels, vector clips, and screen-space AA;
page rectangles alone do not establish independence. Nearest-page assignment
and page-overlap grouping query a page bounding-volume tree, and interleaving
visits only the page groups a compositor span touches, so books with thousands
of pages schedule without a page-count limit. A bounded look-ahead pass
also combines paints within a page when they can move across every intervening
paint without overlap. Unknown bounds remain ordering barriers. The search has
both a short window and a comparison budget to bound CPU work during rebuilds.

A composite - a transparency group or a paint with its own blend mode - ends
the compositor's span, and the scheduler only reorders paints within a span.
So that a few composites scattered through a book do not split every page's
paints into separate spans, `normalizeScenePaintGraph` moves root paints of a
document of at least 1024 paints ahead of root composites they cannot reach.
Each plain root paint joins the earliest span after every composite and every
plain paint of its page group that came before it. Page groups are the
scheduler's, padded by the margin it holds below 256-pixel pages
(`paintOrderMarginLimit`), so the result is exact at that size and above, and
below it only commutes paints the scheduler already lets commute. An unknown
extent keeps everything after it in place; adjacent stroke runs with
consecutive strokes move together, because Vector LOD may merge strokes across
them; scenes eligible for Vector LOD overview levels keep source order, because
those levels merge strokes across paints. Span ids still rise along the graph,
and each span still lists its paints in source order, so batch builders and the
scheduler take paints in span order (`orderRunsBySpan`) rather than source
order, and `scenePaintGraphSpanOrdered` replaces the old source-order check.
The graph tests clipped bounds for emptiness after applying the coverage
margin so an antialiased hairline near a clip can still constrain paint order.

The default `paintOrdering: "auto"` uses the optimization above.
`paintOrdering: "strict"` gives scheduling and compositing a separate scene
identity in `paintOrdering.ts` while sharing the source arrays. The scheduler
keeps its power-of-two scale buckets without the thumbnail margin cap.
The static graph cannot prove a finite separation at every scale, so strict
mode skips moving roots across composites. Paints within each span still
batch when their coverage or colors permit it.

If a custom graph reverses paints within a span, native renderers submit
individual paints and Three.js uses graph neighbours for batching. The plans
repeat this check when colour changes alter the span boundaries.
Arbitrary WebGL local-to-clip projections keep the original global order.
The draw list is reused until visibility, LOD, or the AA scale bucket changes.
Stroke paint ranks are computed at scene setup. When selection changes, a
hierarchical bitmask filters that static order without comparison sorting.
Unchanged selected IDs reuse their ordered instance list. Three's ordered LOD
batches also assign paint ranks once at setup. On selection changes, a two-level
bitset orders the selected ranks, and each scheduled paint reads only its selected
interval. It does not scan all stored LOD representatives to recover a small
visible subset. This preserves origin ties, per-instance clip roots, OCG
visibility, replanning and the two passes of legacy Multiply paints. Tilted views
still recompute LOD selection; sparse batching reduces the subsequent instance
preparation cost without relaxing the segment budget or changing visible IDs.
For a planar overview containing every LOD's geometry and every paint bound,
panning reuses both the LOD selection and the source paint list. Partial views
can reuse a bounded offscreen margin. Three.js also reuses the selection for a
front-facing PerspectiveCamera when clip W is constant over the PDF plane and
valid local culling bounds are available. Camera-control roundoff is tolerated
only when its clip-W contribution across the entire drawing is at most 1e-12
of constant W. Selection reuse compares the normalized XY basis with its cached
value; near/far clipping changes affect depth only and do not invalidate it.
Unchanged selections update camera uniforms and paint schedules without copying
or scanning stroke IDs. A changed LOD budget, exhausted margin, screen scale or
orientation change, or explicit reset resumes selection work; tilted perspective
views keep their existing update path. The headless Three camera regression uses
real MapControls and the PDF object's frame preparation on both material backends.
Native and Three WebGL/WebGPU share the soft 50,000-stroke LOD target. Divide
that target among occupied visible source tiles; per-tile quality floors must
not multiply it into hundreds of thousands of strokes. Large simple scenes
build a conservative fine level followed by overview levels that omit tiny
geometry and merge parallel lines at the level's tolerance. They retain source
paint/clip identity and flush legacy color cohorts in order. Effect scenes keep
the conservative hierarchy. The fine level preserves weighted subpixel coverage
and remains preferred when it fits the tile budget.

Native and Three WebGL/WebGPU apply text LOD to source-ordered scenes. Coarse
text runs stop at each PDF paint boundary and retain its clip and layer. Selected
IDs are grouped back into canonical paint order; unchanged selections reuse the
instance buffer during panning. Coarse text keeps its original clips. Native
paint scheduling includes both exact glyph bounds and all coarse replacement
bounds, so Auto retains safe batching across disjoint or equal-color paints.
Adding coarse bounds invalidates cached dependencies even at an unchanged zoom;
subsequent exact/coarse selection changes reuse those conservative dependencies.
Text with Multiply blending stays exact. Scenes requiring effect composition
use text LOD too: compositor spans draw the plan's selected IDs. Every renderer
maps each coarse ID to the first glyph it replaces, so paints the plan does not
batch keep their coarse text, and a knockout group draws a coarse run with that
glyph's object. In Three.js, this applies to spans covering only some of a
batch's paints. Native renderers draw soft-mask contents and single knockout
objects from a copy of the selection in glyph order, where any canonical glyph
range is one contiguous slice. The copy is uploaded once per selection change,
and only in frames that draw such paints.
Readable text and primitive color overrides also retain exact glyphs. This keeps direct rendering practical for
large books without changing HEP data. Three batches consume selected exact or
coarse IDs directly, without scanning the full glyph store. Its shared paint plan
keeps canonical order while text LOD is active. The synthetic
`native-ordered-text-lod` and `three-ordered-text-lod` tests cover all four paths,
paint boundaries, clips, layers, selection reuse, exact zoom and resource
fallback. Three also exercises MapControls panning, perspective tilt, lazy
Off-to-Auto material replacement and temporary text colors. Browser FPS and
visual checks remain manual.

Native WebGPU image texture batches (`nativeRasterTextureBatchWebGpuShader.ts`)
mirror the WebGL batch: `queueRaster` collects consecutive whole images with each
paint's clip root, and `flushRaster` draws them before any other paint, blend,
Multiply pass or compositor span. The second eligible image triggers pipeline
validation. Images keep their individual draws until validation succeeds.
Each slot grows its CPU and GPU instance buffers to the next power of two as
needed, uploads only changed instance data and rebinds only when a texture or
buffer changes. The shape-only pipeline variant drops paint opacity
through `pdfShapeCoverageWgsl`. Three.js image texture batches
(`threeRasterTextureBatches.ts`) reuse the native batch shader in WebGL, with
constants for whole-image quads. In WebGPU,
`threeWebGpuRasterTextureBatchMaterial.ts` builds a node material from the
single-image pack, clip and output functions. Each slot keeps its own binding:
Three would otherwise merge slots that share a texture at build time. The
material reads each instance's clip root from the `aVectorClipIndex` stream.
Before substituting a batch for its images, `threeRasterBatchPreparation.ts`
probes the WebGL program or verifies a representative WebGPU pipeline.
Checks are shared by slot count, page transforms, color mode and context or
device lifetime. A failed variant is split into smaller batches in paint
order. Individual draws remain active while checks run. WebGL checks and
mixed-vector preparation share the context lifetime and link polling in
`threeRawProgram.ts`.

Both backends split images as native `queueRaster` does. They follow the shared `ThreeVectorDrawPlan` order,
stop at compositor segments and are not built when a plan visits segments out of
order. Batch meshes publish `heprDrawRanges` and an `aRasterIndex` instance
stream, so the paint compositor can draw any subset of a batch. Scene paint plans
freeze the span arrays they replay; the Three compositor reuses a sealed span's
proxies and geometry selections by identity, and a render-order change
invalidates them. A changed set of batches rebuilds every lookup with new sealed
lists; a selection whose runs still match adopts the new list, so the comparison
runs once rather than on every later frame. Whether runs cover a mesh whole depends only on the runs and
the mesh's fixed `heprDrawRanges`, so a whole selection skips the attribute and
version checks that copied subsets still need; ranges must therefore be
replaced with the mesh, never edited in place. Empty batches are skipped before
selection so that spans sharing one keep their stand-in slots. An adapter whose
`draw` and `drawFolded` accept a paint the selection dropped, and paint nothing
for it, sets `drawsDroppedPaints`. `ScenePaintPlan` then keeps a plan while the
plan holds every selected paint and no more than half of its paints are dropped
(`selectionServes`). Only the Three compositor sets it: native `submitPaintSpan`
falls back to per-run draws when a span holds an unscheduled run. The
`three-scene-paint-plan` test covers reuse, regrowth, the half-dropped limit and
native adapters. Programs that sample the vector clip store or page tables
declare those samplers first in their vertex shader (`threeSharedSamplers.ts`).
Three assigns texture units in each program's active-uniform order, which ANGLE
reports in declaration order with vertex uniforms first, so the shared textures
keep their units across program switches. Drivers with another order lose only
that saving. WebGL fill, stroke and text materials also read their RGBA float
stores through `ThreePackedDataTextures` (`threePackedDataTextures.ts`). It
shelf-packs one kind's stores into textures of at most
max(4096, largest store side) texels per side, and rewrites each
`texelFetch(store, coord, lod)` into a fetch at `coord` plus the store's offset
from its own `u<Prefix>DataOffset<slot>` `ivec2` uniform. A store read any
other way makes the rewrite throw. Offsets are uniforms, not constants, so every
layer of a kind shares one program. They are separate vectors rather than one
array because Three skips re-sending an unchanged vector uniform but re-sends
arrays on every material switch; an array cost as much as the rebinds it saved. `bindThreePackedData` uploads changed stores from
`material.onBeforeRender`, comparing `texture.version` per renderer: keyed by
`renderer.properties`, which a restored context replaces. Uploads use
`updateRanges` for row copies only on consecutive versions. A renderer that
misses an edit or lacks update ranges receives the whole changed store.
Material clones do not keep `onBeforeRender`, so
clip and Multiply clones call `copyThreePackedData`. The mixed vector material
rewrites its shaders with both the fill and the stroke pack. Text layers share
the glyph-outline pack through their shared glyph resources. Text instance
colours and the glyph atlas are not float stores and stay separate. Layers take
`packDataTextures: false` to keep per-store samplers. Stores carry the
`Symbol.for("hepr.threePackedDataStore")` marker. `describeThreeLoadMemory`
counts a marked store's CPU data but estimates GPU bytes only for the packed
texture, so the data is not counted twice. The
`three-raster-texture-batches`, `three-shared-samplers`,
`three-packed-data-textures`, `three-compositor-subsets` and
`composite-span-batching` tests cover these paths;
driver shader compilation, pixel comparison and FPS remain manual browser checks.

`RasterResolutionPlanner.plan` returns its previous plan while each image's
display size, the texture limit, the byte budget and the compression format are
unchanged. Panning then neither allocates nor builds the cache key. A new source
list and `invalidate` clear the remembered plan. The Three raster layer passes
`nextChange` live per-image resource views, which read byte counts only for
images whose plan changes. The `raster-resolution` test covers reuse.

Text LOD's 0.5/0.75 ink-height thresholds use CSS pixels on high-DPI canvases;
the GPU still renders at full backing resolution. Native rendering uses the
canvas backing-to-client size ratio, and Three uses the host renderer's pixel
ratio. Offscreen targets and resolution below DPR 1 retain device-pixel
thresholds. This prevents DPR alone from expanding unreadable overview text
into millions of exact glyphs; zooming restores exact detail. The 200,000-glyph
soft target remains diagnostic, not a cap on readable text.

Text LOD measures glyph height perpendicular to the projected text baseline,
so steep perspective views can simplify distant text even when it stretches
sideways on screen. The height bounds cover the complete cluster; nearby
readable text and camera-plane crossings stay exact. Mixed text orientations
use conservative direction or maximum-stretch bounds. Affine selection reuse
includes the projected basis, so rotating an anisotropic view cannot reuse an
incorrect detail decision. Ordered selection searches paint ranges only when
leaving the current paint, instead of once per glyph. The
`text-lod-foreshortening` test checks sampled projection bounds, near/far text,
orientation changes, and the paint-lookup work budget.

The normal zoom baseline uses a 1.25-pixel tolerance. Tile pressure may choose
coarser levels up to a 5-pixel nominal overview tolerance, also past the first
normal LOD threshold. Planar and tilted views first select within those limits
and count the actual culled, deduplicated draw IDs. Only if that count exceeds the global
soft budget (82,500 strokes) may tiles exceeding their share search coarser
overview levels beyond that limit, stopping at the finest one that fits. If none
fits, they use the smallest available representation. This prevents a zoom
threshold from forcing a dense tile back to millions of strokes without thinning out affordable hatching just
because it crosses multiple tiles. The initial counting pass stops at 82,501 IDs;
only over-budget views need a second selection pass. Exact geometry returns
whenever it fits the tile budget. Effect scenes have no overview levels and stay
exact past the threshold; force-exact bypasses budget selection. Tilted views
keep their projected budget shares and frustum culling during the retry.
Visibility cache keys include both the normal baseline and the pressure limit, including
when discarded build levels leave gaps in the tolerance sequence. Active-level
stats mark overview approximations for the HUD.

Tilted perspective views have no uniform pixel scale, so each tile derives its
limits from the projection. Tiles are clipped to the frustum side planes with a
16-pixel margin. Hidden tiles are skipped, and primitives in cut tiles are
culled against the same planes. The plane's pixel Jacobian is N / W^2 with N
affine, so the vertex maxima of |N| and 1 / W^2 bound its largest singular value
over a clipped polygon. That bound, over the tile widened by a quarter tile,
sets the tile's baseline and pressure limit. The budget is shared by screen-area
magnification, |det H| / W^3 for the plane homography H, normalized over the
visible area of occupied tiles, so nearer tiles receive more strokes. Merged
lines can reach far past their tile into nearer, more magnified tiles. The first
selection pass allows a level only while everything it lists in the tile stays
within the 5-pixel limit wherever visible; these per-level tile bounds are built
on first tilted use. The over-budget retry may relax this primitive-reach limit
for overview levels as well. The HUD reports the nearest tile's baseline and the
mean tile target from the final selection pass.
Tilted selections are recomputed every frame.
Canonical PDF/HEP geometry is unchanged. Native panning, inertia, zooming and
settled frames render directly at the current camera and viewport, with vector
LOD and visibility selection active throughout. The Draw counter reports the
vector representatives submitted for that frame.
