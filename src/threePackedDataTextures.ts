import * as THREE from "three";

/**
 * Packed data textures for Three.js WebGL PDF programs.
 *
 * Text, fill and stroke programs read their geometry from several RGBA float
 * stores each, and alternate in paint order throughout a document. Three
 * assigns a program's texture units from unit 0 every time it switches
 * programs, and rebinds each unit whose texture differs, so every switch
 * rebound most of the incoming program's stores. Placing a kind's stores side
 * by side in one texture leaves one sampler to rebind instead of up to eight.
 *
 * A shader keeps addressing each store in its own layout: every
 * `texelFetch(store, coord, 0)` becomes a fetch from the packed texture at
 * `coord` plus the store's offset, so the values read are unchanged. Each
 * offset is its own `ivec2` uniform: Three skips re-sending an unchanged
 * vector uniform, but re-sends a uniform array on every material switch,
 * which would cost as much as the rebinds packing saves. The
 * stores keep their own CPU arrays (often views of scene storage), and
 * `copyTextureToTexture` uploads them straight into their regions, so packing
 * adds no CPU copy. The per-store textures are never uploaded themselves.
 */

/** One RGBA float texture that shaders read only through `texelFetch(name, coord, 0)`. */
export interface ThreePackedDataStore {
  readonly name: string;
  readonly texture: THREE.DataTexture;
}

/**
 * Packed textures stay within this size unless one store alone is larger; the
 * stores then already require that size. Matches the conservative dimension
 * used for other Three.js PDF data textures.
 */
export const THREE_PACKED_DATA_TEXTURE_DIMENSION = 4096;

interface Placement {
  readonly store: ThreePackedDataStore;
  readonly group: number;
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Group {
  readonly texture: THREE.DataTexture;
  readonly sampler: string;
  readonly fetch: string;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/**
 * Marks store textures. A registry symbol lets the load-memory diagnostics
 * recognise them without importing this module.
 */
export const THREE_PACKED_DATA_STORE = Symbol.for("hepr.threePackedDataStore");

/**
 * Whether `texture` is a store that WebGL reads from a packed texture. Its CPU
 * data stays in use, but the texture itself is never uploaded.
 */
export function isThreePackedDataStore(texture: THREE.Texture): boolean {
  return (texture as THREE.Texture & { [THREE_PACKED_DATA_STORE]?: boolean })[THREE_PACKED_DATA_STORE] === true;
}

export class ThreePackedDataTextures {
  /** Sampler and offset uniforms that replace the stores' own samplers. */
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly prefix: string;
  private readonly placements: Placement[] = [];
  private readonly byName = new Map<string, Placement>();
  private readonly groups: Group[] = [];
  private readonly uploads = new WeakMap<object, number[]>();
  private readonly proxy = new THREE.DataTexture(null, 1, 1, THREE.RGBAFormat, THREE.FloatType);
  private readonly region = new THREE.Box2();
  private readonly position = new THREE.Vector2();
  private lastKey: object | null = null;
  private lastVersions: number[] | null = null;
  private warned = false;

  constructor(prefix: string, stores: readonly ThreePackedDataStore[],
    dimension = THREE_PACKED_DATA_TEXTURE_DIMENSION) {
    if (!NAME.test(prefix)) throw new Error(`Invalid packed data prefix "${prefix}".`);
    for (const store of stores) {
      const image = store.texture.image as { data: ArrayLike<number> | null; width: number; height: number };
      if (!NAME.test(store.name) || store.texture.format !== THREE.RGBAFormat || store.texture.type !== THREE.FloatType ||
        !(image.width >= 1 && image.height >= 1) || !image.data || image.data.length < image.width * image.height * 4) {
        throw new Error(`Packed data store "${store.name}" must be a complete RGBA float texture.`);
      }
    }
    for (const store of stores) {
      Object.defineProperty(store.texture, THREE_PACKED_DATA_STORE, { value: true, configurable: true });
    }
    this.prefix = prefix;
    const limit = Math.max(dimension, ...stores.map(store => Math.max(store.texture.image.width, store.texture.image.height)));
    const order = stores.map((_, index) => index).sort((a, b) =>
      stores[b].texture.image.height - stores[a].texture.image.height ||
      stores[b].texture.image.width - stores[a].texture.image.width || a - b);
    // A kind has a handful of stores, so try every shelf width that ends at a
    // store edge and keep the layout with the fewest texels, then textures.
    const area = stores.reduce((sum, store) => sum + store.texture.image.width * store.texture.image.height, 0);
    const widths = new Set([Math.ceil(Math.sqrt(area))]);
    for (let count = 1, sum = 0; count <= order.length; count++) {
      sum += stores[order[count - 1]].texture.image.width;
      widths.add(sum);
    }
    let best: PackedLayout | null = null;
    for (const width of widths) {
      const layout = shelfLayout(stores, order, Math.min(limit, width), limit);
      if (!best || layout.texels < best.texels || (layout.texels === best.texels && layout.sizes.length < best.sizes.length)) best = layout;
    }
    const { placed, sizes } = best ?? { placed: [], sizes: [] };
    // Offsets follow the stores' given order, so shaders index them predictably.
    stores.forEach((_, slot) => {
      const placement = { ...placed[slot], slot };
      this.placements.push(placement);
      this.byName.set(placement.store.name, placement);
    });
    this.uniforms = {};
    for (const placement of this.placements) {
      this.uniforms[this.offsetName(placement.slot)] = { value: new THREE.Vector2(placement.x, placement.y) };
    }
    sizes.forEach((size, index) => {
      const texture = new THREE.DataTexture(null, size.width, size.height, THREE.RGBAFormat, THREE.FloatType);
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.flipY = false;
      texture.generateMipmaps = false;
      // Three allocates the storage; the stores arrive through copyTextureToTexture.
      texture.source.dataReady = false;
      texture.needsUpdate = true;
      const sampler = `u${prefix}Data${index}`;
      this.groups.push({ texture, sampler, fetch: `heprFetch${prefix}Data${index}` });
      this.uniforms[sampler] = { value: texture };
    });
  }

  /** The packed textures, for diagnostics and tests. */
  get textures(): readonly THREE.DataTexture[] {
    return this.groups.map(group => group.texture);
  }

  /** Where a store sits: its packed texture, texel offset and offset slot. */
  placement(name: string): { texture: THREE.DataTexture; x: number; y: number; slot: number } | null {
    const placement = this.byName.get(name);
    return placement ? { texture: this.groups[placement.group].texture, x: placement.x, y: placement.y, slot: placement.slot } : null;
  }

  /** The `ivec2` uniform holding the texel offset of the store in `slot`. */
  offsetName(slot: number): string {
    return `u${this.prefix}DataOffset${slot}`;
  }

  /** A packed store's own texture, which holds its CPU data. */
  store(name: string): THREE.DataTexture | null {
    return this.byName.get(name)?.store.texture ?? null;
  }

  /**
   * Point a GLSL source's reads of the packed stores at their packed texture.
   * Throws when a store is used other than by `texelFetch`, because such a use
   * would no longer read that store.
   */
  rewrite(source: string): string {
    const used = this.placements.filter(placement => declaration(placement.store.name).test(source));
    if (!used.length) return source;
    let result = source;
    for (const placement of used) {
      const name = placement.store.name;
      result = result.replace(declaration(name, "g"), "");
      result = result.replace(new RegExp(`\\btexelFetch\\(\\s*${name}\\s*,`, "g"),
        `${this.groups[placement.group].fetch}(${this.offsetName(placement.slot)},`);
      if (new RegExp(`\\b${name}\\b`).test(withoutComments(result))) {
        throw new Error(`Packed data store "${name}" is read other than by texelFetch.`);
      }
    }
    const groups = [...new Set(used.map(placement => placement.group))].sort((a, b) => a - b);
    const block = [...[...used].sort((a, b) => a.slot - b.slot)
      .map(placement => `uniform highp ivec2 ${this.offsetName(placement.slot)};`),
      ...groups.flatMap(index => {
        const group = this.groups[index];
        return [`uniform highp sampler2D ${group.sampler};`,
          `highp vec4 ${group.fetch}(highp ivec2 offset, highp ivec2 coord, int lod) {`,
          `  return texelFetch(${group.sampler}, coord + offset, lod);`, "}"];
      })].join("\n");
    const at = glslHeaderEnd(result);
    return `${result.slice(0, at)}${block}\n${result.slice(at)}`;
  }

  /**
   * Upload each store whose data changed since `renderer` last saw it. Three
   * replaces `renderer.properties` when it restores a lost context, so a
   * restored context uploads every store again.
   */
  sync(renderer: THREE.WebGLRenderer): void {
    const key = renderer.properties as object;
    let versions = key === this.lastKey ? this.lastVersions : this.uploads.get(key);
    if (!versions) {
      versions = this.placements.map(() => -1);
      this.uploads.set(key, versions);
      this.checkSize(renderer);
    }
    this.lastKey = key;
    this.lastVersions = versions;
    for (const placement of this.placements) {
      const texture = placement.store.texture;
      if (versions[placement.slot] === texture.version) continue;
      // Partial ranges can describe just the most recent edit. A renderer
      // that missed an earlier edit needs the entire store again.
      const previous = versions[placement.slot];
      this.upload(renderer, placement, previous >= 0 && previous + 1 === texture.version);
      versions[placement.slot] = texture.version;
    }
  }

  dispose(): void {
    for (const group of this.groups) group.texture.dispose();
    this.proxy.dispose();
    this.lastKey = null;
    this.lastVersions = null;
  }

  private upload(renderer: THREE.WebGLRenderer, placement: Placement, allowPartial: boolean): void {
    const texture = placement.store.texture;
    const image = texture.image as { data: Float32Array | null; width: number; height: number };
    if (image.width !== placement.width || image.height !== placement.height || !image.data) {
      this.warn(`Packed data store "${placement.store.name}" changed size; its texture keeps the earlier data.`);
      return;
    }
    // A proxy never used for drawing has no renderer properties, so Three
    // copies its CPU data instead of reading back a texture it never uploads.
    this.proxy.image = image;
    const target = this.groups[placement.group].texture;
    const ranges = texture.updateRanges;
    if (!allowPartial || !ranges?.length) {
      renderer.copyTextureToTexture(this.proxy, target, null, this.position.set(placement.x, placement.y));
    } else {
      // Ranges count array elements, as Three's own partial uploads do.
      for (const range of ranges) {
        const end = Math.min(image.width * image.height, Math.ceil((range.start + range.count) / 4));
        for (let texel = Math.max(0, Math.floor(range.start / 4)); texel < end;) {
          const row = Math.floor(texel / image.width), column = texel - row * image.width;
          const count = Math.min(end - texel, image.width - column);
          this.region.min.set(column, row);
          this.region.max.set(column + count, row + 1);
          renderer.copyTextureToTexture(this.proxy, target, this.region,
            this.position.set(placement.x + column, placement.y + row));
          texel += count;
        }
      }
    }
    // The store texture is never uploaded itself; nothing else consumes these.
    texture.clearUpdateRanges?.();
    this.proxy.image = { data: null, width: 1, height: 1 };
  }

  private checkSize(renderer: THREE.WebGLRenderer): void {
    const limit = renderer.capabilities?.maxTextureSize;
    if (!(limit > 0)) return;
    const oversized = this.groups.find(group => group.texture.image.width > limit || group.texture.image.height > limit);
    if (oversized) {
      this.warn(`Packed PDF data texture ${oversized.texture.image.width}x${oversized.texture.image.height} ` +
        `exceeds this WebGL context's ${limit} texel limit; its paints may not draw.`);
    }
  }

  private warn(message: string): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(`[HEPR] ${message}`);
  }
}

const bindings = new WeakMap<THREE.Material, readonly ThreePackedDataTextures[]>();

/**
 * Upload `packs` before `material` draws. Three calls a material's
 * `onBeforeRender` ahead of every draw, so a paint drawn by the compositor or
 * by any scene reads current data.
 */
export function bindThreePackedData(material: THREE.Material, packs: readonly ThreePackedDataTextures[]): void {
  if (!packs.length) return;
  bindings.set(material, packs);
  material.onBeforeRender = renderer => {
    if ((renderer as { isWebGLRenderer?: boolean }).isWebGLRenderer !== true) return;
    for (const pack of packs) pack.sync(renderer);
  };
}

/** Material clones do not copy `onBeforeRender`; give a clone its source's uploads. */
export function copyThreePackedData(source: THREE.Material, target: THREE.Material): void {
  const packs = bindings.get(source);
  if (packs) bindThreePackedData(target, packs);
}

/** The packed stores a material reads, if any. */
export function getThreePackedData(material: THREE.Material): readonly ThreePackedDataTextures[] {
  return bindings.get(material) ?? [];
}

interface PackedLayout {
  readonly placed: Omit<Placement, "slot">[];
  readonly sizes: { width: number; height: number }[];
  readonly texels: number;
}

/**
 * Shelf packing in `order` (tallest first): fill shelves up to `shelfWidth`
 * (one store may be wider), and start a texture when a shelf would pass
 * `limit` texels in height.
 */
function shelfLayout(stores: readonly ThreePackedDataStore[], order: readonly number[], shelfWidth: number,
  limit: number): PackedLayout {
  const sizes: { width: number; height: number }[] = [];
  const placed: Omit<Placement, "slot">[] = [];
  let x = 0, y = 0, shelf = 0, group = 0;
  for (const index of order) {
    const store = stores[index], width = store.texture.image.width, height = store.texture.image.height;
    if (x > 0 && x + width > shelfWidth) { y += shelf; x = 0; shelf = 0; }
    if (y > 0 && y + height > limit) { group++; x = 0; y = 0; shelf = 0; }
    placed[index] = { store, group, x, y, width, height };
    const size = sizes[group] ??= { width: 0, height: 0 };
    size.width = Math.max(size.width, x + width);
    size.height = Math.max(size.height, y + height);
    x += width; shelf = Math.max(shelf, height);
  }
  return { placed, sizes, texels: sizes.reduce((sum, size) => sum + size.width * size.height, 0) };
}

function declaration(name: string, flags = ""): RegExp {
  return new RegExp(`\\buniform\\s+(?:(?:lowp|mediump|highp)\\s+)?sampler2D\\s+${name}\\s*;[ \\t]*(?:\\r?\\n)?`, flags);
}

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/**
 * Where declarations may start: after leading version, extension, define and
 * pragma directives and default precision statements. A conditional directive
 * ends the header, so nothing is inserted into a conditional block.
 */
function glslHeaderEnd(source: string): number {
  const header = /^(?:\s*(?:#\s*(?:version|extension|define|pragma)\b[^\n]*|precision\s+\w+\s+\w+\s*;))*\s*/.exec(source);
  return header ? header[0].length : 0;
}
