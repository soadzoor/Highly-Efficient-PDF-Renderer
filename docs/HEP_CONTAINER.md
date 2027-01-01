# HEP container versions 1–4

The `.hep` file is a binary container with MIME type `application/x-hep`. Container
versions **1–4** wrap **scene schema versions 9–17**, recorded in
`manifest.json`. These version numbers evolve independently. The page-based v8
document model is a different thing; it is not this container's scene schema.
Readers support all four container versions and scene v9–v17; files using older
scene schemas must be regenerated from their original PDF. Writers use scene v17
for strokes and fills, except strokes re-exported from an older file. Without
them, writers use v16 for retained original JPEG 2000 images, v15 when repeated
raster images share one section, v14 for compact raster repeat grids, v13 when
repeated paint-group metadata is compacted, v12 for transposed binary runs, v10
for plain packed monochrome rasters, otherwise v9. Legacy v11 JBIG2
streams remain readable. Readers need support for
the scene version used by the file. Container repacking preserves section bytes
and does not upgrade a scene or restore omitted layers.

All integers are unsigned and little-endian. Offsets and lengths are bytes.
There are no directory records, timestamps, encryption, ZIP structures, or
platform-specific compression parameters. Names are case-sensitive UTF-8 paths.
The container is documented for interoperability; it is not an opaque proprietary
compression algorithm.

## Header and index

The first 32 bytes are:

| Offset | Type | Value |
| --- | --- | --- |
| 0 | 4 bytes | `48 45 50 00` (`HEP\0`) |
| 4 | uint16 | Container version: `1`, `2`, `3` or `4` |
| 6 | uint16 | Flags: `0` |
| 8 | uint32 | Entry count |
| 12 | uint32 | Chunk count |
| 16 | uint32 | Index byte length |
| 20 | uint32 | CRC32 of the complete index, including padding |
| 24 | uint32 | Reserved: `0` |
| 28 | uint32 | Reserved: `0` |

The index follows immediately. It contains all chunk records, then all entry
records; its length is divisible by four. Each chunk record is 20 bytes:

| Offset within record | Type | Meaning |
| --- | --- | --- |
| 0 | uint32 | Absolute payload offset |
| 4 | uint32 | Stored payload length, excluding external padding |
| 8 | uint32 | Decoded payload length, including internal alignment gaps |
| 12 | uint32 | CRC32 of the complete decoded chunk |
| 16 | uint8 | Codec: `0` = stored, `1` = zlib-wrapped DEFLATE, `2` = DEFLATE with exact vec4 palette (container v2–v4), `3` = DEFLATE with exact integer varints (container v3–v4), `4` = DEFLATE with exact connected paths (container v4) |
| 17 | 3 bytes | Reserved: all zero |

Each variable-length entry record has this layout:

| Offset within record | Type | Meaning |
| --- | --- | --- |
| 0 | uint16 | UTF-8 name byte length |
| 2 | uint16 | Reserved: `0` |
| 4 | uint32 | Zero-based chunk record index |
| 8 | uint32 | Entry offset within the decoded chunk |
| 12 | uint32 | Entry byte length |
| 16 | name length bytes | UTF-8 name |
| after name | 0–3 bytes | Zero padding to the next multiple of four |

An empty entry has chunk ID `0xffffffff`, offset zero, and length zero. It has no
payload. Nonempty entries reference a real chunk and have four-byte-aligned
decoded offsets. Names must be nonempty, unique, valid UTF-8, at most 65,535
encoded bytes, and contain neither NUL nor backslashes. Empty, `.` and `..` path
components are invalid. A leading UTF-8 BOM is part of the name, not discarded.

## Payloads and grouping

Payloads begin immediately after the index. Each payload starts at a multiple of
four, with only 0–3 zero alignment bytes between payloads. The final payload is
also padded to four bytes. There are no unindexed bytes or unused chunks.
Chunk record order need not match payload order; offsets determine their location.
Payloads must not overlap. Stored chunks have equal stored and decoded lengths.
An empty archive consists of its 32-byte header with an empty-index CRC of zero.

One chunk may contain a standalone entry or several small entries. Standalone
entries cover the entire decoded chunk. Grouped entries are each at most 4 KiB,
share their first path component, and occupy at most 64 KiB including alignment
gaps. Each entry begins at `align4(previous offset + previous length)`, with zero
gap bytes; the chunk ends at the final entry's end without internal tail padding.
The writer groups entries in insertion order, opening a new chunk when the current
group fills. Entry metadata order does not affect decoding.

`manifest.json`, root-level files, `raster/` and `source/` sections, PDF files, and
PNG/WebP files remain standalone. The manifest uses compact JSON. PNG/WebP and
original JPX raster payloads are stored directly. Other chunks use native
zlib-wrapped DEFLATE if the result is smaller, otherwise stored bytes. A global
`STORE` setting stores every chunk;
per-entry `STORE` overrides are grouped separately from compressed entries.
CRC32 is the IEEE reflected polynomial `0xedb88320`, initialized and finalized
with XOR `0xffffffff` (the same convention as ZIP and zlib).

## Exact palette chunks (container v2)

Container v2 adds codec `2`; its header, index, entry names, checksums, and
logical section bytes are otherwise unchanged. The writer emits v2 only when
at least one palette chunk is selected. Existing v1 files remain readable;
files using codec 2 require an updated reader. Scene schema remains v9.

Codec 2 applies zlib-wrapped DEFLATE to a byte palette payload:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | uint16 | Palette entry count, from 1 through 256 |
| 2 | uint16 | Reserved: `0` |
| 4 | `count × 16` bytes | Exact four-word records, each word little-endian uint32 |
| after palette | one byte per decoded record | Zero-based palette index |

The original chunk's decoded length must be divisible by 16 and determines
the number of records; the palette count cannot exceed that number. The inflated
palette length must equal
`4 + paletteCount * 16 + decodedLength / 16`; every index must be in range.
Palette expansion preserves all 128 bits per record, including signed zero
and NaN payloads. CRC32 and entry offsets refer to the original expanded bytes.
Decompression is bounded by the declared decoded length before expansion,
which remains subject to the usual chunk limit.

The writer considers this codec only for standalone
`textures/stroke-styles.f32` and `textures/stroke-styles.f32cm` sections with at
most 256 distinct 16-byte records. It selects the palette only
when its actual compressed payload, padded to four bytes, is smaller than the
original stored/DEFLATE candidate. Chunk counts, index size, and all other
sections stay identical, so selecting the palette cannot enlarge the archive.
Global or per-entry `STORE` retains the original bytes without a palette.
This codec stores no vector LOD data.

## Exact integer chunks (container v3)

Container v3 adds codec `3` while keeping the existing header and index layout.
The writer emits v3 only when it selects at least one integer chunk. The reader
continues to accept codecs 0–2, and scene schemas and LOD versions are unchanged.
Files containing codec 3 require an updated reader.

Codec 3 compresses the existing byte-plane wire bytes without decoding a scene,
building LOD levels, rounding coordinates or rebuilding spatial indexes. The
decoded chunk length must be positive and divisible by four. It defines a word
count `n = decodedLength / 4`; word `i` consists of bytes at offsets `i`, `n+i`,
`2n+i`, `3n+i`, in little-endian order. Every 32-bit pattern is preserved.

The zlib-wrapped DEFLATE payload inflates to one mode byte followed by exactly
`n` canonical unsigned LEB128 varints, each representing a uint32. Modes are:

| Mode | Values stored as varints |
| --- | --- |
| 0 | Zigzag of each word interpreted as signed int32 |
| 1 | Zigzag of each word's difference from the preceding word, modulo 2^32 and interpreted as signed int32 |
| 2 | Each word's difference from the preceding word, modulo 2^32, as unsigned uint32 |

The preceding word is initially zero and advances across the entire chunk.
Zigzag maps signed value `x` to `2*x` for nonnegative values or `-2*x-1` for
negative values. Decoding modes 1 and 2 adds the decoded delta to the preceding
word modulo 2^32. The result is written back into the same four byte planes.
CRC32, entry offsets and decoded lengths refer to these original wire bytes.

Packed decompression is bounded by `1 + 5*n` bytes. Readers reject unknown modes,
truncation, varints longer than five bytes, fifth bytes greater than 15,
noncanonical encodings with a zero final byte after continuation, and trailing
bytes. The complete varint stream is validated before allocating its expanded
wire payload. Caller-supplied section byte limits still apply to decoded lengths.

The writer considers standalone `lod-vector/*.bin` chunks only. It measures all
three compressed modes and uses codec 3 only when its payload padded to four
bytes is strictly smaller than the existing stored/DEFLATE candidate. The
unchanged chunk layout makes this a whole-file size guarantee. Global or
per-entry `STORE` bypasses the transform. Existing LOD arrays and their index
JSON remain byte identical after decoding; both the canonical scene and the
precomputed hierarchy are preserved.

## Connected path chunks (container v4)

Container v4 adds codec `4` for standalone `geometry/clip-paths.d512` sections.
It stores connected outlines without repeating each edge's endpoints as
independent coordinates. It changes only physical storage: the original path
records, parent references, fill rules, ordering and all section bytes are
reconstructed exactly. It neither parses PDFs nor builds LOD geometry. Other
codecs and earlier container versions remain readable.

The zlib-wrapped DEFLATE payload inflates to:

1. Mode byte `0`.
2. Canonical uint32 varint giving the original section prefix length.
3. That exact prefix: path count, per-path parent/fill-rule/edge-count records,
   and the four original coordinate-column byte lengths.
4. Four canonical uint32 varints giving the new column byte lengths.
5. Four zigzag-varint coordinate columns: `sx - previousEx`,
   `sy - previousEy`, `ex - sx`, and `ey - sy`.

Coordinates are integers on the existing 1/512 grid. The preceding endpoint
starts at `(0,0)` and advances across the complete section, including path
boundaries and discontinuities. Decoding reconstructs the original independent
coordinate deltas, their canonical varints and original column lengths.

Inflation is bounded by `5 * decodedLength + 26`: each original coordinate needs
at least one byte and each chained coordinate at most five; extra framing uses
at most 26 bytes. Before allocating the reconstructed section, the decoder
validates canonical varints, parent references, fill rules, edge counts, fixed
coordinate ranges, all column lengths and trailing bytes. Normal decoded-length
and CRC checks then apply. Caller-supplied section limits remain supported.

The writer selects codec 4 only when the compressed payload, padded to four
bytes, is strictly smaller than the existing candidate. Unsupported original
path encodings retain their prior codec. Global/per-entry `STORE` bypasses this
transform. Files containing codec 4 require an updated container v4 reader.

## Annotation metadata

Scene v9 optionally references `annotations/annotations.json` through
`manifest.scene.annotations`:

```json
{ "file": "annotations/annotations.json", "version": 1, "count": 0 }
```

An optional `"appearances": "forms"` or `"appearances": "none"` records that
the file was converted with only form-field appearances, or no annotation
appearances, compiled into page content. It is absent when every appearance was
compiled. Readers that predate it ignore it.

The UTF-8 JSON section contains `{ "version": 1, "annotations": [], "pdfPages": [] }` with
`SceneAnnotation` records as described in [the API reference](api.md#pdf-annotations-and-html-bubbles).
The optional `pdfPages` array holds `{pageIndex, sourcePageIndex, pdfToScene}`
for displayed pages, including pages without annotations. The six-number matrix
maps original PDF destination coordinates into composed scene coordinates.
Readers validate unique in-range scene slots, nonnegative integer source indexes,
and finite, invertible matrices. Older sections without `pdfPages` remain valid;
this optional addition changes neither section nor scene/container versions.
It preserves original PDF geometry alongside composed scene geometry, source
identities, decoded strings, field metadata, relationships, inert actions and
optional-content condition indexes. It contains no appearance streams.

The same version-1 section may include optional `documentAuthoring` with a
versioned document identity, title and automatic page-number policy. Managed
number annotations carry a `pageNumberingId` matching that identity, and their
compiled paint uses annotation appearance ownership so editors can replace it
without duplicating visible digits. This metadata also persists when numbering
is disabled. Older readers ignore these additions and display ordinary compiled
paint; unsupported optional policies or ownership hints leave that paint usable.
No source PDF, font programs, authoring history, or new container version is required.

The reader validates the descriptor, version, count, geometry, scalar types,
page slots, condition indexes and action cycles. Section lengths must fit the
container's uint32 fields; records, coordinates, text and action nesting have
no additional default memory allowance. Invalid metadata fails validation rather than becoming
interactive UI data. A missing descriptor produces an empty annotation array.

This optional section changes none of the container, scene v9 or page v8
versions. Existing supported files without metadata remain readable.
Repacking cannot recover omitted annotations; reconvert the original PDF to
obtain them.

## Structure content

Scene v9 optionally references tagged-PDF attribution through
`manifest.scene.structure`:

```json
{ "file": "structure/structure.json", "rangesFile": "structure/content-ranges.varint",
  "version": 1, "itemCount": 3, "elementCount": 4, "rangeCount": 3 }
```

`structure/structure.json` contains `{ "version": 1, "items": [], "elements": [] }`
with the `SceneContentItem` and `StructureElement` records described in
[the API reference](api.md#tagged-pdf-structure-mcids). An item records one
marked-content sequence with an MCID: its scene page slot, source page, MCID, tag
and optional owning `elementId`. Elements include every owner's ancestors.

`structure/content-ranges.varint` assigns primitives to items. For each kind, in
the order stroke, fill, text, raster, gradient-fill, gradient-stroke, it holds an
unsigned varint range count followed by one triple per range: the gap from the
previous range's end, the range length and the item index. Ranges within a kind
are sorted, non-overlapping and address the canonical primitive stores; unlisted
primitives belong to no item.

Readers validate the descriptor counts, range bounds against the scene's stores,
item and element references, and the element, property and text budgets. Older
readers ignore the descriptor, and files without it carry no attribution. This
optional section changes none of the container, scene v9 or page v8 versions.

## Scene draw order

### Scene structure sections

Scene v8 keeps `clipPaths`, `drawRuns` and `paintGraph` in their own sections
rather than as JSON in the manifest. Each manifest entry is a descriptor that
names its section and the counts a reader checks the decoded section against; a
mismatch, a descriptor naming any other section, or a truncated section is
rejected. Clip edges alone were 84,048 decimal coordinates on a 15-page
brochure, 84% of that document's manifest, and deflate cannot compress unique
decimal text.

| Field | Descriptor | Section |
| --- | --- | --- |
| `clipPaths` | `{file, count, edgeCount}` | `geometry/clip-paths.d512` |
| `drawRuns` | `{file, count, encoding?}` | `geometry/draw-runs.varint` |
| `paintGraph` | `{file, rootCount, encoding?}` | `geometry/paint-graph.varint` |
| `rasterLayers` (v9–v17) | `{file, count, atlasCount, repeats?}` | `geometry/raster-layers.varint` |
| `rasterLayers.repeats` (v14) | `{file, count, translationCount}` | `geometry/raster-repeats.f64` |

Every integer is an unsigned LEB128 varint unless described as zigzag, which is
the signed mapping. `geometry/clip-paths.d512` holds `pathCount`, then per path
a zigzag `parent`, a `fillRule` byte and an edge count, then four column byte
lengths and the columns. Each column carries one component of every
`[x0, y0, x1, y1]` edge across all paths, delta-coded against the previous edge
in that column on the same 1/512 fixed-point grid as text instance origins:
about 1/430,000 of a page and far below one device pixel. A `parent` must
reference an earlier path.

`geometry/draw-runs.varint` holds `runCount` then one record each: a flags byte
with the kind in bits 0-2 and presence bits for a clip index (8), a visibility
condition (16) and Multiply blending (32); then a zigzag `first` delta-coded per
kind, a `count`, and the present optional fields. Bits 6-7 must be zero.

`geometry/paint-graph.varint` is a pre-order walk. Each list opens with its
length; each node opens with a header byte carrying the kind in bits 0-1 and a
condition bit (4). A draw leaf then holds a zigzag run-index delta, which is
most of the graph. A retained leaf holds its page, first command, count and
raster slot. A group uses bits 3-7 for isolated, knockout, bounds, soft mask and
`alphaIsShape`, then a blend-mode byte, a float64 alpha, and its optional parts
before its children. Group alpha, bounds and mask backdrop are float64 because a
scene holds them at full precision; mask transfer samples are float32 because
they are already a `Float32Array`.

Scene v13 optionally compacts repeated singleton paint groups without changing
the canonical graph or its group boundaries. Its paint-graph descriptor carries
`encoding: "group-runs-v1"`. In addition to the ordinary nodes above, node header
`3` introduces a repeated group record: a varint repeat count of at least two,
an ordinary group header and state without a children list, then one ordinary
draw header, a zigzag first-run delta and an optional draw condition. It expands
to separate singleton groups referencing consecutive draw runs. The preceding
run index advances to the last expanded run, and the enclosing list length
counts the expanded nodes. Group state includes alpha, blend mode, isolation,
knockout, bounds, visibility and the presence/value of `alphaIsShape`; the draw
condition must also match. Exact state equality includes signed zero. Masks,
empty groups and nonconsecutive run references retain their ordinary records.
Each expanded group, child list, draw and bounds object is independent.

The decoder requires the canonical draw-run count to interpret a repeated group
record. Each repeated range must fit that count and its enclosing logical list;
the total expanded repeated groups must also fit the source run count. This
validates expansion against document data before allocating reconstructed nodes.
Repeated records cannot contain masks. Existing scene schemas use only the
ordinary codec, and unknown encoding descriptors are rejected.

For v13 exports with repeated groups, the writer also selects a smaller draw-run
representation when useful. Its descriptor carries `encoding: "grouped-v1"`.
The section starts with the expanded run count and group count. Each group stores
a flags byte using the same kind, clip, visibility and Multiply bits as the
ordinary codec, plus bit 6 when its first index is the preceding end index for
that kind (initially zero); bit 7 is invalid. The flags are followed by a varint
group length, an absolute first index if bit 6 is absent, an optional zigzag clip
delta (initially zero), an optional visibility index, and one varint primitive
count per expanded run. Adjacent runs share a group only when kind, clipping,
visibility and blend state match and their primitive ranges are consecutive.
The decoder preserves every original run and validates counts and index ranges.
An ordinary draw-run section remains valid in v13 when grouping is not smaller.

These encodings reduce decompressed metadata substantially for PDFs that repeat
one transparency wrapper per stroke. Compressed file-size savings are more
moderate because deflate already handles identical group state well; grouping
draw-run metadata removes additional redundancy. The stored graph retains the
original groups, so recoloring, layer visibility and color-dependent render
batching continue to use the complete canonical paint order.

### Raster layers and atlases

PDFs can paint thousands of tiny images; a map sliced into one-pixel scanlines is
common. Scene v8 gave each image its own PNG section and JSON record, and on a
one-page map with 5,184 scanline images that overhead alone made the HEP 1.8 times
the size of its PDF. Scene v9 keeps one binary record per canonical layer, so
layer indices, transforms, paint order, pages and opacity are unchanged, and packs
the pixels of small layers into shared atlas images. A reader crops each distinct
atlas cell once into shared straight-alpha RGBA. Placements retain independent
metadata; the native WebGL renderer shares identical image textures with
independent lifetimes. The storage atlas itself does not reach the GPU.

The optional `scene.rasterLayers.interpolation` string has one character per
layer: `0` selects nearest source pixels, `1` selects smooth interpolation, and
`-` keeps the viewer's legacy policy. The string is omitted when every layer uses
the legacy policy. Readers validate its length and alphabet. This optional
manifest metadata leaves the binary raster records unchanged; older readers
ignore it and retain their previous sampling behavior. Nearest layers keep
nearest GPU sampling and can enter native WebGL and WebGPU texture batches without
repacking into smooth strip/atlas batches. Packed monochrome layers retain
packed storage with direct texel sampling.

`geometry/raster-layers.varint` holds `atlasCount`, then per atlas an encoding
byte (0 raw RGBA8, 1 PNG), `width` and `height`. Then `layerCount` and per layer
a flags byte (bits 0-1 storage: 0 raw RGBA8, 1 PNG, 2 WebP, 3 atlas cell; bit 2
opacity present; bit 3 selects packed monochrome in v10+, bit 4 selects original
JBIG2 in v11+, bit 5 selects transposed binary runs in v12+; an extended storage
flag requires bits 0-1 and all other storage flags zero; bit 6 marks a shared
section in v15+; bit 7 selects original JPEG 2000 in v16+),
`width`, `height`, and zigzag deltas of
`paintOrder` and `pageIndex` against the previous layer. A shared layer then
stores the varint distance back to the earlier layer whose section holds its
identical pixels; that layer must have the same storage and size, must not be
an atlas cell and must not itself be shared, and the shared layer has no
section of its own. An atlas cell follows
with its atlas index and zigzag `x` and `y`, relative to the previous cell's right
edge and row when that cell is in the same atlas and to zero otherwise; the cell
must lie inside its atlas. Layers with identical pixels may share one cell, so a
writer stores a repeated logo, symbol or scanline once. A present opacity is a
float64 in `[0,1]`. The section ends with all float32 matrices in
component-major order (every `a`, then every `b`, ... every `f`), XOR-delta coded
against the previous value and byte-shuffled like `text-instance-a`; its length
must be exactly `24 * layerCount`.

Scene v14 optionally adds `scene.rasterLayers.repeats`, describing
`geometry/raster-repeats.f64` with the number of repeat paints and the total
number of translation pairs. Each repeated layer remains one canonical raster
paint, with its ordinary image payload, opacity, page, clip and drawing order.
Its ordinary float32 `matrix` bounds the complete grid. The repeat metadata
retains the individual cell geometry; painting that aggregate matrix as one
stretched image would be incorrect. Readers therefore require v14 when repeat
metadata is present. Files without raster repeats keep their existing scene
version, and v9–v13 files remain readable.

Scene v15 lets a repeated larger image, such as a plan or logo painted on many
pages, reference the section of its first copy through the shared-section bit
above, instead of storing identical bytes again. Readers decode such a section
once and give every referencing layer the same pixels. Exports without shared
sections keep their existing scene version.

The repeat section starts with a uint32 record count. Each record stores a
uint32 raster-layer index, a uint32 translation-pair count, then sixteen
little-endian float64 values: six pattern-to-scene transform components, four
cropped-cell bounds `[minX, minY, maxX, maxY]`, `xStep`, `yStep`, and the inclusive
integer ranges `xFirst`, `xLast`, `yFirst`, `yLast`. The indicated number of
float64 `[tx, ty]` pairs follows. Layer indices must be strictly increasing,
unique and in range. The decoded section length is exactly
`4 + 136 * count + 16 * translationCount`; readers check this against the
archive entry before decoding. Cell coordinates remain safe integers without
int32 narrowing. Bounds and transforms must be finite, cells axis aligned and
nonoverlapping, steps nonzero, ranges nonempty, and the cell count safe.

Cells retain the original lowering's float32 stores. The transform's linear
components and each translated cell origin first round to float32; the cropped
cell rectangle then produces its float32 placement matrix. Each stored
translation pair applies to the matrix origin in sequence, with a float32
store after each pair. Folding these translations into the original float64
transform would change rounding. Cells are ordered with Y outermost and X
innermost, both increasing through their inclusive integer ranges. Loading and
re-exporting keep these exact values and do not expand the grid into layer,
clip, draw-run or paint-graph objects for each cell.

Section names derive from indices: a standalone layer is `raster/layer-N.rgba`,
`.png` or `.webp` by its layer index, and an atlas is `raster/atlas-N.rgba` or
`.png`. A writer puts a layer of at most 16,384 texels, and at most 2,048 texels
on each side, into an atlas unless lossy WebP, plus about 64 bytes of per-section
cost, needs at most half the bytes of its lossless form, as photographs do.
Atlases are shelf-packed in layer order, at most 2,048 texels square, and stored
losslessly, since lossy blocks would bleed between unrelated cells; a single
candidate stays standalone. Readers validate section sizes, dimensions and safe
aggregate byte counts before image decoding. Decoded atlases and cropped cells
use RGBA accounting; packed images use their packed representation. Actual
allocations remain subject to host memory, codec address ranges and caller limits.

Scene v16 adds `raster/layer-N.jpx`, preserving an original JPEG 2000 stream
instead of re-encoding its decoded pixels as PNG or WebP. The native PDF path
currently retains eligible images with a width or height above 16,383, which
cannot use the ordinary lossy WebP encoder. This avoids a large lossless PNG
replacement without downsampling or adding another lossy quantization step.
It reduces file size and export encoding work; loading still decodes the images
at full resolution and needs memory for their canonical pixels and codec work.
Only exports containing these sections use v16; other exports keep the version
needed by their existing features, and scene v9–v15 files remain readable.

Eligibility requires a trusted bundled decode of unsigned eight-bit opaque
`DeviceGray` or `DeviceRGB` pixels, unchanged dimensions and absent or identity
`Decode`. Color-space substitutions, other color spaces, masks, color-key
transparency, matte adjustments, embedded opacity, precision conversion and
resolution reduction exclude retention. Packed monochrome layers and repeat
grids use their existing storage. Constant layer opacity and placement remain
ordinary layer metadata. Eligible images also retain their source through
retained page lowering; masks on other images do not prevent their reuse.
Export rechecks both canonical RGBA and encoded-byte
fingerprints; changed pixels or source bytes take the normal encoding path.
`encodeRasterImages: false` also selects decoded-pixel storage rather than
retaining original JPX.

Each JPX section has a 32-byte `HJP1` header followed by the original JP2 or raw
JPEG 2000 codestream. The writer stores the section without another container
compression pass:

| Offset | Type | Value |
| --- | --- | --- |
| 0 | 4 bytes | `HJP1` |
| 4 | uint8 | Flags: zero |
| 5 | uint8 | Components: `1` for Gray or `3` for RGB |
| 6 | 2 bytes | Reserved: zero |
| 8 | uint32 | Width |
| 12 | uint32 | Height |
| 16 | uint32 | Encoded payload byte length |
| 20 | 2 uint32 | Canonical RGBA mutation fingerprint |
| 28 | uint32 | Reserved: zero |
| 32 | encoded byte length bytes | Original JPX payload |

The section length must equal `32 + encodedLength`. Before decoder allocation,
the reader checks the envelope and mandatory codestream SIZ marker: dimensions
must match the raster table and header, and component count and unsigned
eight-bit precision must agree. It then uses the same bundled native JPEG 2000
decoder as PDF loading, reconstructs opaque RGBA and verifies the canonical
fingerprint before publishing the layer. Verified original bytes remain
available for unchanged re-export. Identical placements can use v15's shared
section reference within a v16 file.

The RGBA fingerprint is the dimensions-bound pair returned by
`hashSourceJpxRgba` in `src/sourceJpxRaster.ts`; runtime provenance also carries
an encoded-byte fingerprint from `hashSourceJpxEncoded`. These two-lane
fingerprints detect accidental edits and stale provenance, and are not
cryptographic authentication. Container CRCs, structural checks and native
decoder validation apply separately.

Scene v10 adds `raster/layer-N.mono`: eight palette bytes (straight-alpha RGBA8
for zero bits, then one bits), followed by exactly `ceil(width / 8) * height`
MSB-first packed bytes. Each row is independently byte-padded; padding bits are
preserved. Dimensions come from the layer record. The ordinary container
DEFLATE compresses this section; PNG/WebP encoders, RGBA expansion, and atlas
packing are bypassed. Both palette alpha values, opacity, transforms, paint
order, pages, and full-resolution pixels remain lossless. The section stores
canonical pixels; GPU display derivatives are rebuilt when needed. Optional
decoded JBIG2 symbol caches are omitted. Reloading retains packed rows with lazy
RGBA access for consumers that require it.

Packed layers account for their palette and packed bytes; traditional layers
retain RGBA accounting. Section lengths and dimensions are checked before
decompression, with caller limits and codec address validation applied where
relevant.
For a 2,480 by 3,506 scan this reduces the uncompressed pixel section from
34,779,520 RGBA bytes to 1,086,868 bytes including the palette. Compressed size
depends on the scan; packed DEFLATE does not promise the same ratio as the
original JBIG2 stream. Larger HEP exports remain valid and produce a size warning.

Legacy scene v11 uses `raster/layer-N.jbig2` to store original encoded JBIG2
segments and a fingerprint of their canonical packed pixels. New exports use
the fast binary encoding, including when re-exporting a v11 file. The reader
still accepts each 40-byte `HJB1` header followed by the encoded segments:

| Offset | Type | Value |
| --- | --- | --- |
| 0 | 4 bytes | `HJB1` |
| 4 | uint8 | Bit 0: invert decoded bits; other bits zero |
| 5 | 3 bytes | Reserved: zero |
| 8 | 8 bytes | Two straight-alpha RGBA8 palette colors |
| 16 | uint32 | Encoded segment byte length |
| 20 | uint32 | Shared globals byte length |
| 24 | uint32 | Globals section index, or `0xffffffff` when empty |
| 28 | 2 uint32 | Canonical packed pixel fingerprint |
| 36 | uint32 | Reserved: zero |

Globals use `raster/jbig2-globals-N.bin`; identical globals share one section.
Both segments and globals use container STORE because they are already
compressed. The loader uses the bundled native JBIG2 decoder, applies polarity,
clears row padding as the original PDF parser did, and verifies the fingerprint
before publishing a layer. The fingerprint is the pair returned by
`hashMonochromePixels` in `src/monochromeRaster.ts`, including dimensions.
Palette, opacity, page placement, and pixels remain exact. Original segments
and shared globals are released after loading; they are not retained in the
scene for export. Legacy compressed inputs count alongside packed pixels during
the loading size validation. JBIG2 decoding attempts allocation on the host;
the kernel's unsigned 32-bit pointers bound its linear memory. Callers can
provide smaller byte or work allowances. Shared globals are size-checked
before decompression. Reloading JBIG2 usually
uses more CPU than inflating packed bytes.

Scene v12 adds `raster/layer-N.binary`, used automatically for monochrome exports.
Its 16-byte header contains `HBR1` at bytes 0–3, the two RGBA8 palette colors at
4–11, and four reserved zero bytes at 12–15. The remaining bytes store an initial
bit (0 or 1), then positive canonical unsigned base-128 varint run lengths;
successive runs alternate the bit value. The bit stream is the packed raster
transposed in 8-by-8 blocks: for each group of eight rows, visit byte columns
left to right, transpose the eight row bytes, and concatenate the eight output
bytes. Missing rows in the final block are zero. Bits within each output byte
are MSB first. Transposing again recovers the canonical rows, including their
padding bits. Runs must fill exactly `ceil(width / 8) * ceil(height / 8) * 64`
bits; zero runs, overlong varints, overruns, trailing bytes and nonzero hidden
rows are invalid. Container DEFLATE compresses the run stream.

The writer bounds preprocessing memory and falls back to v10 packed storage if
the run section is not smaller than the plain palette-plus-packed section.
Reload allocates only the canonical packed output and a small block scratch
buffer. Monochrome exports are lossless and avoid full RGBA expansion.

### Stroke and fill positions

Scene v17 stores strokes and fills as integers on a position grid, described by
`grid: { "origin": [x, y], "scale": n }` in each section's manifest entry. A
coordinate decodes as `origin + q / scale` in float64, then rounds to float32.
`q` lies in `0..2^30 - 1`.

Strokes and fills of a scene share one grid. `scale` is normally 512 and every
origin is a multiple of the step, so strokes, fills, clip edges and text origins
share the same 1/512 positions, on any page size and in any page grid. If neither
the page nor its strokes and fills reach 128 units across, `scale` is a larger
power of two that keeps at least 65,535 steps across them. The page counts only in
directions its strokes and fills extend in. Extents above about two million units use
a smaller one that keeps `q` in range. Details thinner than one step can collapse.

| Entry | Descriptor | Sections |
| --- | --- | --- |
| `strokeGeometry` | `{encoding: "grid-v1", endpointsFile, metaFile, segmentCount, grid, clipBoundsFile?, clippedSegmentCount?}` | `geometry/stroke-segments.grid`, `geometry/stroke-meta.bin`, `geometry/stroke-clip-bounds.f32` |
| `fillSegments` | `{file, segmentCount, grid}` | `geometry/fill-segments.grid` |

Both `.grid` sections use the chained segment layout of
[glyph outlines](#text-glyph-outlines-and-origins), with the grid above in place
of a uint16 range. `geometry/stroke-meta.bin` is one uint16 per stroke: opacity in
bits 0–11 as `value / 4095`, and style flags in bits 12–15.

Scene v9–v16 files spread 65,535 steps over the whole scene, with a separate
range for each stroke column and fill channel: an omitted `encoding` selects that
stroke layout, and fills are the textures `fill-primitives-a` and
`fill-primitives-b`. Re-exporting such a file keeps its stroke sections, which
its stored LODs refer to, and moves its fills to the grid.

### Text glyph outlines and origins

Scene v9 stores glyph outline segments in the `manifest.textGlyphSegments`
section `{file, segmentCount, quantizationMin, quantizationMax}` naming
`geometry/text-glyph-segments.cq16`, in place of the two `text-glyph-primitives`
textures. A segment is `A = [x0, y0, cx, cy]`, `B = [x1, y1, type, 0]`; a line's
control point is its end and `type` is 1 for a quadratic. Every point uses one
uint16 range grid per axis, `[x, y]` in the manifest, so contours chain exactly.
The section holds `segmentCount`, a quadratic bitset and a control bitset of
`ceil(segmentCount / 8)` bytes each (bit `i & 7` of byte `i >> 3`), six column
byte lengths and six zigzag columns: start x/y against the previous end, end x/y
against the start, and control x/y against the rounded-down chord midpoint for
segments with the control bit. Every quadratic has it; a line has it only when
its control point differs from its end. `B.w` decodes as zero.

`manifest.textInstances.positionsFile` names `geometry/text-instance-ef.pd512`,
and `positionColumnByteLengths` lists three zigzag streams on the 1/512 grid:
origin `f` deltas; then, for an origin on the previous origin's baseline (equal
quantized `f`), its `e` step minus a predicted advance, wrapped to int32; and
otherwise its plain `e` step. The prediction is the step seen most often so far
after the same glyph index at the same `text-instance-a` matrix `a`, ties keeping
the earlier leader, and zero when none was seen. Readers decode the glyph index
column and `text-instance-a` first and update the prediction in the same order.
That leaves kerning and word spacing: a 396-page manual's origins shrank by a
third, and with chained outlines its HEP went from 123% to 90% of its PDF.

### Optional content (PDF layers)

The optional `manifest.scene.optionalContent` object contains `groups`,
`conditions`, `order`, and `radioGroups`. Group entries contain a document-local
`id`, display `name`, `defaultVisible`, `locked`, and `usedInView` booleans. Store
the document/artifact identity alongside a layer ID; names are not unique and
IDs have no stability guarantee across independently converted files.

For View usage controlled by PDF magnification, the group can also contain
`zoom: { min, max? }`. The lower bound is inclusive and defaults to zero
during conversion. The optional upper bound is exclusive. A factor of 1 is
actual size. When composing pages, a reference to such a group carries its
zero-based `pageIndex` so differently scaled pages can evaluate the same
rule independently. A missing index selects the first page. These optional
fields use the existing v9 tables. Files exported without the ranges keep
their static defaults unless re-exported from the source PDF. Runtime layer
overrides are local to the view.

Conditions form a bounded, acyclic graph. A condition is a group reference
`{kind:"group",groupId}`, a boolean `{kind:"constant",value}`, a negation
`{kind:"not",operand}`, or `{kind:"and"|"or",operands}`. Numeric operands index
the condition table. This retains nested marked-content, OCG and OCMD semantics
without requiring one layer ID per primitive. Optional-content-aware draw runs
add `optionalContent`, a condition-table index; an absent field means
unconditional visibility. Initially hidden geometry remains in the canonical
stores and retains its primitive indices when layers are toggled.

`order` retains the default configuration's display tree using group nodes
`{kind:"group",groupId,children?}` and label nodes
`{kind:"label",label,children}`. `radioGroups` lists arrays of mutually exclusive
group IDs. Runtime visibility belongs to a view and is never written over these
original definitions or exported defaults.

A group with a nonempty string `annotationId` is an annotation layer rather than
a PDF layer: it shows or hides the compiled appearance of the annotation with
that `SceneAnnotation.id`, and its `id` is `annotation:<annotationId>`. The
annotation's draw runs use its group condition, or an `and` of that condition
and the PDF layer condition the appearance already had. Annotation layers are
`defaultVisible`, `locked` and not `usedInView`, and appear in neither `order`
nor `radioGroups`. Readers without annotation layers therefore treat them as
fixed, visible layers and cannot hide them through layer controls. A scene
without PDF layers can carry this object for annotation layers alone.

When searchable characters need visibility associations, `manifest.textIndex`
adds `optionalContentFile`, naming `text/optional-content.varint`. Its unsigned
varint stream has one token per UTF-16 code unit, in page order: zero means
unconditional and a positive token is the condition-table index plus one. This
also associates fallback text quads that have no rendered glyph instance.
The section must have exactly the declared text length and valid condition
references. Scenes without such associations omit this section.

The char map addresses fallback quads by position, so a page carries exactly one
quad per fallback character and its declared `fallbackCount` must equal that
number. Characters that share a glyph, such as the members of a ligature, each
own a quad holding the same rectangle; a shared quad would leave the two counts
disagreeing and a reader then discards the whole text index.

Layer tables have no default group, operand or nesting allowance. Condition
references must fit their Int32 representation. IDs and references must be valid and unique where required;
cyclic conditions, invalid draw-run references and malformed text associations
are rejected. The manifest length uses the container's uint32 field.

### Compositing and replay resources

`scene.paintGraph.roots` retains the ordered hierarchy of draw leaves, composite
groups, and retained fallback leaves. Draw leaves reference a draw-run index.
Groups retain alpha, isolation, knockout, blend mode, bounds, optional visibility
condition, and an optional alpha/luminosity mask subtree. Each canonical draw run
is covered once, including singleton raster runs substituted by a retained leaf.
Repeated/cyclic nodes are rejected. Valid nesting is processed within runtime capacity.

`scene.retainedPages` entries contain a resource `file`, a six-value page-to-scene
`matrix`, and an `optionalContentConditions` array mapping retained memberships
to scene conditions (`-1` means unconditional). A resource is shared by all
fallback islands that replay that page. Its file is `retained/page-N.bin` and
contains self-contained retained drawing commands and typed stores, never a PDF
that must be reparsed. Its image store keeps each decoded payload in the
narrowest layout that represents it exactly: binary DeviceGray images of at
least 256 pixels use `Gray1` (format 8), with black zero bits and white one bits,
MSB first and each row padded to `ceil(width / 8)` bytes. Eight-bit DeviceGray
sources stay `Gray8`, or `GrayAlpha8` when a color-key Mask needs alpha. Native
WebGL and WebGPU renderers upload binary images as packed R8 bytes and separate
R8 coverage mipmaps; consumers requiring RGBA widen the pixels on demand.
Scene v10 raster layers retain packed bits directly; decoded v9 images with at
most two exact RGBA colors can recover packed GPU storage.
Grayscale soft masks are stored once rather than as three redundant channels.
Replay is driven only by an optional-content change, so
an exporter writes `scene.retainedPages` and its retained paint-graph leaves
only for a document that has toggleable layers; without them the baked raster
slots already carry the page, and the section is omitted rather than shipped
unreachable. Runtime visibility updates copy only membership bytes and
rebuild affected raster slots before an atomic presentation change. Slots use a
fixed full-page structural quad, so their canonical identity and picking bounds
remain valid when previously hidden content becomes visible.

Backdrop-dependent islands replay the retained command prefix, so changing an
underlying layer can change a later island even when the island's own layer
remains visible. Replay uses original PDF paints and current layer visibility.
Temporary viewer color overrides and the global vector tint do not recolor
fallback pixels or feed into their retained backdrop correction; these islands
retain raster appearance and inspection limits.

Each retained resource begins with 16 bytes: ASCII `HRP` followed by zero,
little-endian uint32 encoding version `1`, uint32 UTF-8 JSON metadata length,
and uint32 payload byte length. Metadata is padded with zeroes to a four-byte
boundary. Typed arrays appear in metadata as
`{$heprArray:"u8"|"u32"|"i32"|"f32",offset,length}`; offsets address the aligned
payload, lengths count elements, and multibyte values are little-endian. Repeated
references reuse one array. Metadata and payload lengths must fit their uint32
fields; array ranges and the complete retained-page schema are validated.
Ordinary scenes omit these resources. Old embedded-PDF raster recovery is not
part of scene v8 or v9.

### Gradient meshes and image opacity

`gradientMetaA.x == 2` identifies indexed triangle shading. Optional top-level
`gradientMesh` metadata names four raw little-endian sections: ranges (uint32
`[firstIndex,indexCount]` per gradient), positions (float32 XY per vertex), colors
(float32 sRGB RGBA per vertex), and triangle indices (uint32). It also declares
`vertexCount` and `indexCount`. Vertex colors and all geometry remain shared by
paints; references continue to identify the whole gradient fill. Analytic paints
have empty mesh ranges. Readers validate complete section lengths, finite values,
unit colors, triangle alignment and vertex references, with limits of ten million
vertices and thirty million indices.

For analytic gradients, `gradientMetaA.z` uses bit 0 to disable start extension
and bit 1 to disable end extension. `gradientMetaA.w` is zero for no background,
otherwise packed RGB8 plus one; a PDF `sh` paint does not use shading background.
Radial gradients may have intersecting circles and retain the highest eligible
real root with nonnegative radius. A raster-layer record optionally carries
`opacity` in `[0,1]`; absence means one. Opacity does not duplicate or rewrite the
shared RGBA image bytes.

### Paint runs

The optional `manifest.scene.drawRuns` array records PDF paint order across
vector and image stores. Each entry is `{ "kind": "fill", "first": 0, "count": 1 }`.
Kinds are `fill`, `stroke`, `text`, `raster`, `gradient-fill`, and `gradient-stroke`;
indices address the corresponding path, segment, glyph-instance, image-layer,
or gradient-paint store. Counts are positive. Ranges must cover each store exactly
once, without overlap. Page backgrounds precede these runs and interaction
highlights follow them.

When this field is absent, readers use the established image/gradient prefix,
then fills, strokes, and text. A scene containing draw runs requires a reader
that honors them; treating it as separate fixed passes can change overlaps.
The ordered scenes retain vector geometry; bounded raster layers are used for
content that requires unsupported compositing or paint features.

An optional `blendMode: "Multiply"` on ordinary draw runs preserves the compact
legacy representation of PDF Multiply. Absent means Normal source-over. The
paint graph represents all PDF blend modes, including nonseparable modes, along
with isolation, knockout and soft masks. Readers must retain graph boundaries
when batching or merging pages. Graph renderers track separate color, shape and
group alpha surfaces; plain runs without a graph may use the established paired
Multiply passes. Gradient paint blend modes are represented by graph groups.

An optional `clipIndex` on a fill, stroke, text or raster run references
`manifest.scene.clipPaths`. Each clip is `{ "parent": -1, "fillRule": 0,
"edges": [x0, y0, x1, y1, ...] }`. Coordinates describe directed polygon edges in
page space. A parent index references an earlier clip to intersect with; `-1`
means no parent. Fill rule `0` is nonzero winding, `1` is even-odd. Empty paths
clip everything. Clip paths require ordered draw runs and a reader that applies
their references. They do not modify the image pixels or painted vector geometry.
Clip validation does not impose per-path edge, ancestry-depth or aggregate GPU
storage budgets. Curved clip boundaries are subdivided into vector edges at a
0.0001-point tolerance before Float32 storage, with a diagnostic; glyph outlines
and painted curves are unaffected. Renderers evaluate clipping at the current
zoom without a raster mask. If floating-point precision prevents further curve
subdivision, the nearest vector approximation is retained with a diagnostic.
Uploads share identical geometry and adapt optional
spatial indices to the device's texture dimensions. The GPU layout requires exact
Float32 texel addresses, so its packed storage can contain at most 2^24 texels;
this format constraint is independent of available memory.

## Limits and integrity

Readers reject unknown versions, codecs, nonzero reserved fields, malformed names,
duplicate names, invalid references, overlaps, undocumented gaps, and truncation.
The index checksum is verified before interpreting records. Chunk checksums and
internal gap bytes are verified when a section is read, after decoding if needed.
CRC32 detects accidental corruption; it is not authentication.

Counts, offsets and lengths must fit the uint32 fields described above, and
declared counts must fit the actual index or section bytes before allocation.
There are no additional default section-count, decoded-byte or aggregate-raster
budgets. Allocations depend on the host runtime and device. Raster dimensions
must fit their signed 32-bit encoding; optional-content references and scene
indices must fit their corresponding typed fields. Scene validation also checks
geometry, references and cycles.

Callers can provide stricter per-entry byte limits to the internal reader.
Declared lengths and caller limits are checked before decompression, and streamed
decoded output cannot exceed its declared length. A grouped chunk is decoded once
per reader, including concurrent entry reads. Standalone decoded chunks are not
cached. Returned section buffers are independent copies.

## Runtime behavior

The shared implementation uses `CompressionStream("deflate")` and
`DecompressionStream("deflate")` in Node and modern browsers. No third-party
compression package is needed. Native streams choose the compression level;
numeric compression-level options are unsupported. Exact compressed bytes can
differ between platforms while remaining interoperable.

Stored-container reading and writing work without either native compression API.
Operations that need a missing API fail with an actionable error. Abort signals
stop entry work and cancel both sides of active compression/decompression streams.
Writer progress starts at 0 and finishes at 100; intermediate progress advances
with processed decoded bytes. This container index does not add page streaming:
the current scene loader still assembles the document's global scene.

## Optional page primitive ownership

`manifest.scene.pagePrimitiveRanges` is an optional JSON array of unsigned
32-bit integers. It contains 12 values per displayed page: `[first, count]`
pairs for strokes, solid fills, text instances, raster layers, gradient fills,
and gradient stroke runs, in that order. Each pair addresses its corresponding
canonical primitive store. Per-store ranges are contiguous in page order,
start at zero and cover the entire store exactly; malformed metadata is rejected.
New grid compositions record these ranges and HEP round trips preserve them.

This metadata supports independent runtime page transforms without assigning
out-of-page content to a neighboring page. Files without it remain readable;
page extraction uses existing text/raster/gradient page metadata and infers
stroke/fill membership from the original page layout, with a diagnostic. Runtime
Three.js page matrices are presentation state and are not stored here.

## Optional LOD caches (scene v9)

An optional top-level `manifest.sourcePdfByteLength` records the original PDF's
positive safe-integer byte length. New PDF exports record it, and readers retain
it for later scene exports. Writers compare the complete archive, including index
and padding, with this size and emit a console warning and optional `onWarning`
callback when the HEP is at least as large. Export still succeeds and preserves
all requested LOD caches. The demo viewers show the warning after download.
This additive metadata changes no container or scene version.
For older files or custom scenes, callers can supply the original PDF length.

The optional top-level `manifest.lod` object has independent `vector` and `text`
entries: vector currently uses `{ "version": 4, "file": "lod-vector/index.json" }`,
and text uses `{ "version": 3, "file": "lod-text/index.json" }`. These additive caches do not require a container or
scene-schema bump: the canonical scene is unchanged and older readers ignore
unknown sections. Bump the corresponding cache version when its build algorithm
or representation changes. Readers accept vector v1/v2/v3/v4 and text v1/v2/v3, warning when an older encoding
can be repacked for smaller files. Other
versions or malformed caches fall back independently to normal LOD generation
with a console warning. Generic container repacking preserves caches as-is;
`scripts/repack-hep-lods.mjs` upgrades their encoding.

Each index is JSON (decoded limit 64 MiB). Numeric arrays are replaced by
`{ "array": "f32" | "f64" | "u32", "file": "lod-vector/N.bin", "length": N }`
descriptors, with the appropriate prefix for text. Each binary section contains
little-endian numeric values transposed into byte planes: byte `b` of element
`i` is at `b * length + i`. Lengths must match exactly. This preserves Float32/
Float64 values without additional quantization and improves DEFLATE compression.
Indexes contain at most 128 arrays, nesting depth at most 16.

In v1, vector indexes contain `tileGrid` (including Float64 x/y edges), `literals`
(stroke count and four Float32 vec4 streams: endpoints, primitiveMeta,
primitiveBounds, styles), optional Uint32 `origins`, and `levels`. Storage IDs
below the canonical stroke count reference canonical geometry; higher IDs
reference the shared literal suffix. Each level contains tolerance, optional
overview flag, segment count, scene bounds, maximum half width, optional Uint32
record IDs (absent for the exact level), and Uint32 tile offsets, counts and
segment IDs. Tile IDs address positions within the level, not storage IDs.
Selection marks, visible IDs, build timings and GPU data are not persisted.
Culling bounds are cheaply reconstructed from the shared geometry.

In v1, text indexes contain exact/coarse/combined instance counts, the solid glyph
index, runs, clusters, page nodes, and three Float32 coarse-instance streams
(`coarseInstanceA/B/C`), matching `TextLodBuildData`. The exact glyph prefix and
original glyph definitions remain in the canonical scene. Each viewer creates
fresh selection state from the immutable cached build.

### LOD encoding v2

Vector metadata and indexes retain the v1 structure. `literals`' four arrays
instead contain Uint32 residuals in component-major order (`channel * count +
record`). Lossless residuals XOR original Float32 words with these predictors:

- `primitiveMeta` and `styles`: the corresponding canonical record at `origins[id]`,
  or zero when origins are absent.
- `endpoints`: canonical start x/y; control x/y predict the decoded end x/y from
  `primitiveMeta`.
- `primitiveBounds`: Float32 min(start, end) x/y, then max(start, end) x/y.

Decode meta before endpoints, then bounds. Residuals preserve arbitrary curves,
clip bounds, styling, and signed zeros bit-for-bit. Bounds need not equal the
prediction; exceptions remain in the residual stream.

Compact mode adds `positionQuantum: 0.001953125` to the vector index and
`precision: "compact"` to its manifest descriptor (otherwise `"lossless"`).
All four endpoint components and the first two meta components use Uint32 modular
integer differences instead of XOR: round(position / quantum) minus the rounded
predictor. Decode with signed 32-bit modular addition, then multiply by the
quantum into Float32. Other fields keep lossless word residuals. Canonical arrays
are never quantized. Export rounds only literals and recomputes non-clipped
bounds as conservative control hulls, preserving clip windows. Derived level
bounds expand by half a quantum; exact-level bounds and all tile indexes stay
unchanged. The existing 0.35-unit bucket margin exceeds rounding displacement.
Compact export falls back to lossless for out-of-range coordinates.

Text `runs`, `clusters`, and `pages` become `{ count, columns }` tables with
Float64 numeric columns; the field order is specified by `TABLE_FIELDS` in
`src/hepLodEncoding.ts`. Bounds, transforms and directions are flattened into
component columns. Booleans are 0/1. Absent optional direction pairs use NaN;
exact-only nodes may use positive Infinity for `maxInkHeight`. All other numbers
must be finite. The v1 reader converts null heights back to Infinity only for
ineligible nodes, recovering JSON's conversion of this exact-only sentinel.
Coarse text instance arrays remain Float32. Text compaction introduces no rounding.

### Text LOD encoding v3

The index carries `textEncoding: "predictive"`. Tables retain the v2 field order
and store each Float64 column as two Uint32 XOR residual columns (low word, high
word), each containing `count` records. A run's source glyph range predicts its
transform and ink height from the canonical glyph matrices, positions and glyph
bounds. Bounds predict the decoded run transform. Cluster and page bounds,
counts and heights predict their decoded children; page bounds include the
canonical page rectangle. Source range starts predict the previous range's end,
and other scalar fields use zero unless the predictor defines a derived value.
The predictor formulas and evaluation order are specified by
`predictTextNode` in `src/hepLodEncoding.ts`.

Decode run ranges first, validate them, then decode transforms before bounds.
Decode runs before clusters, then pages. Ranges are contiguous, non-overlapping
and bounded by their source arrays, so prediction scans visit each glyph or
child at most once per table. The three coarse Float32 streams store Uint32
residuals in component-major order. Their predictors are the decoded run
transforms rounded to Float32 and the canonical first glyph's color.

All corrections remain in the residuals, including values changed by canonical
coordinate quantization, signed zero and the positive Infinity sentinel. The
decoded cache is lossless; this changes no canonical scene data, clustering or
LOD selection. Older viewers ignore text v3 and rebuild it when needed.

### Vector LOD encoding v3

The residual codec from v2 is retained. Bit-identical literal records (all sixteen
Float32 words plus the optional paint origin) share a storage ID across levels.
Level record lists retain their order and multiplicity; canonical records stay
unchanged. Hash collisions are resolved by exact comparison, including signed zero.

The index declares `tileIndexes: "rebuild"`. Levels omit `tileOffsets`, `tileCounts`,
and `tileSegmentIds`. The loader validates geometry and membership before rebuilding
bounds and spatial indexes cooperatively, with cancellation. Reconstruction never
simplifies geometry; each viewer still owns its mutable selection state. Cached
index reconstruction permits at most 64 × 1024 × 1024 tile references across all levels;
exceeding this limit invalidates the optional cache with a diagnostic.

Compact precision is the default for new vector caches; explicit `lossless`
precision disables additional rounding. Compact v3 replaces the scalar grid with a Float32 `positionQuanta` array, one
power-of-two step per literal. Each grid is no larger than the finest referencing
level's original tolerance divided by 32. Identical records are shared before
rounding, so fine/coarse sharing always chooses the finer precision, and exact
post-rounding duplicates are shared again. The existing modular coordinate codec
uses the record's grid for both the position and its predictor. Negative zero
positions round to positive zero; lossless streams retain all bits.

Per-coordinate displacement is at most half a grid step. Derived scene bounds
expand by the largest half-step in their level. The selection tolerance also
increases by sqrt(2) times this half-step to account for rounding within the
existing screen-space error budget. Clip rectangles, styles, widths, alpha,
primitive flags, and canonical geometry are unchanged. Rebuilt indexes use the
rounded positions, so no assumption about the old tile margin is needed.
Re-export retains an existing `positionQuanta` array, preventing accumulated
rounding or bound growth. A v2 scalar `positionQuantum` can be retained when
repacking without additional rounding; explicitly choosing compact upgrades it
to adaptive grids. Out-of-range coordinates retain their existing precision with
a warning. Text caches continue using v2 without additional loss.

### Vector LOD build v4

The v3 storage representation is retained. Compatible neighboring Darken paint
groups now share density and overview simplification boundaries; fine interval
merging keeps the original paint-operation boundaries. Large scenes whose normalized
paint graph has only supported source-over or Darken scopes can use overview
levels. Exact geometry, paint origins, clipping, and optional-content boundaries
remain in the canonical scene; the overview hierarchy may approximate tiny marks
under the existing screen-space error budget.

When a scene exceeds the visible-stroke target and its composite paint graph is
newly eligible for overview levels, readers skip vector v1/v2/v3 caches with a
diagnostic and rebuild the hierarchy during normal viewer or export preparation.
Existing HEPs therefore gain the new levels without re-exporting or parsing the PDF.
Ordinary older caches remain usable, text caches are unaffected, and vector v4
caches are adopted without simplification.

The LOD repacker only changes existing encoding, so it refuses affected stale
caches rather than marking an obsolete hierarchy as v4 without rebuilding it.

### Vector LOD point recipes v5

Vector v5 retains the existing hierarchy but stores derived start/end points as
references to canonical shape geometry where possible. It does not fit curves,
change precision or simplify levels. The runtime still receives the same
Float32 records after one expansion during loading. Existing v1–v4 caches remain
readable; new exports retain v4 when recipes do not reduce the complete compressed
vector-cache storage, including descriptors, index records and padding.

The index adds `pointRecipes: { version: 1, start, end }`. Each point recipe
contains Uint32 `references` of length `literals.segmentCount` and Uint32
`residuals` containing two component-major coordinate columns for explicit
points. A reference code of zero consumes the next explicit residual pair.
Nonzero codes encode `zigzag(sourcePointId - predictedPointId) + 1`.
Canonical point ID `2 * strokeId` addresses that stroke's start; ID
`2 * strokeId + 1` addresses its end. The predicted point is
`2 * origins[record]` for a start recipe and one greater for an end recipe.
References use the closest matching canonical point to keep the delta small.

In compact mode, a match uses the existing record's quantum to round both source
coordinates. The decoder reconstructs the original modular residual against
the origin's corresponding canonical point. Lossless mode matches exact Float32
word pairs and reconstructs their XOR residuals, including signed zero.
Unmatched points preserve both original residual words.

`literals.endpoints` keeps only its last two component columns (control-point
corrections); `literals.primitiveMeta` keeps only its last two columns (type and
alpha/flags corrections). Expansion restores the original four-column arrays
before the usual v2 decoder runs. Bounds, styles, paint origins, membership,
ordering, tolerances and compact grids are unchanged. Source IDs, array lengths
and residual counts are validated before allocating expanded arrays. Caches
without origins retain v4. Older viewers ignore optional v5 caches and may
rebuild LODs; updated viewers adopt them without simplification.
