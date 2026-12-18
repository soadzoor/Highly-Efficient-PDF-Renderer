import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import vm from "node:vm";
import { tinyPdfStream, writeTinyPdf } from "./lib/tinyPdfWriter.mjs";
import { sourceFunction } from "./lib/sourceFunction.mjs";

const gpu = { instances: [], copies: [] };
globalThis.__readerViewportGpu = gpu;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(context.parentURL?.includes("/src/") && /^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier)
      ? `${specifier}.ts` : specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith("/readerViewport.css") || url.endsWith("/viewerWorkspace.css") || url.endsWith("/toolbarIcons.css")) return { format: "module", shortCircuit: true, source: "export {};" };
    if (url.endsWith("/webGlPdfRenderer.ts")) return { format: "module", shortCircuit: true, source: `
      export class WebGlPdfRenderer {
        constructor(canvas) { this.canvas=canvas; this.disposed=false; globalThis.__readerViewportGpu.instances.push(this); }
        setExternalFrameDriver(value) { this.external=value; }
        setVectorLodMode() {} setTextLodMode() {}
        setScene(scene) { if(this.disposed) throw Error("renderer disposed"); this.scene=scene; this.layers=new Map(); }
        setPageBackgroundColor(...value) { this.background=value; }
        setVectorColorOverride(...value) { this.vector=value; }
        setOptionalContentVisibility(value) { this.visibility=value; }
        getOptionalContentVisibility() { return this.visibility ?? {revision:0,layers:[],conditions:new Uint8Array(0)}; }
        fitToBounds(bounds,padding) { this.bounds=bounds; this.padding=padding; }
        prepareRasterLayerUpdates(updates) { const owner=this; return { commit() { owner.layers=new Map(updates); }, dispose() {} }; }
        async prepareRasterLayerUpdatesAsync(updates) { return this.prepareRasterLayerUpdates(updates); }
        renderExternalFrame() {
          if(this.disposed) throw Error("renderer disposed");
          this.canvas.renderedFrame={tag:this.scene.tag,width:this.canvas.width,height:this.canvas.height,
            padding:this.padding,background:this.background,vector:this.vector,visibility:this.visibility,external:this.external,
            replayedPixels:(() => { const data=this.layers.get(0)?.data;
              const first=data?.findIndex((value,index) => index%4===3 && value>0);
              return first>=0 ? data.slice(first-3,first+1) : undefined; })()};
        }
        dispose() { this.disposed=true; }
      }
    ` };
    return next(url, context);
  }
});
const { readerNavigationMarkup, readerToolbarRestoreMarkup } = await import("./lib/readerViewportMarkup.mjs");
const previousObserver = globalThis.ResizeObserver;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

class Element {
  children = []; parentElement = null; appendOperations = 0;
  style = { setProperty(name, value) { this[name] = String(value); }, getPropertyValue(name) { return this[name] ?? ""; }, removeProperty(name) { delete this[name]; } };
  dataset = {}; attributes = new Map(); listeners = new Map();
  className = ""; hidden = false; value = ""; disabled = false; textContent = ""; title = "";
  width = 300; height = 150; captures = new Set(); _left = 0; _top = 0;
  constructor(tag, ownerDocument) { this.tagName = tag; this.ownerDocument = ownerDocument; }
  get classList() {
    const node = this;
    return { contains: name => node.className.split(/\s+/).includes(name),
      add: (...names) => { node.className = [...new Set([...node.className.split(/\s+/).filter(Boolean), ...names])].join(" "); },
      remove: (...names) => { node.className = node.className.split(/\s+/).filter(name => !names.includes(name)).join(" "); },
      toggle(name, force) { const add = force ?? !this.contains(name); add ? this.add(name) : this.remove(name); return add; } };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    this.appendOperations++;
    for (const node of nodes) {
      if (node.tagName === "fragment") { this.append(...node.children.slice()); continue; }
      node.remove(); node.parentElement = this; this.children.push(node);
    }
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
  replaceChildren(...nodes) { for (const child of this.children) child.parentElement = null; this.children = []; this.append(...nodes); }
  querySelector(selector) { return this.children.flatMap(child => [child, ...child.descendants()]).find(node => node.matches(selector)) ?? null; }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
  matches(selector) {
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    if (selector.startsWith("#")) return this.id === selector.slice(1);
    if (/^[a-z][\w:-]*$/i.test(selector)) return this.tagName === selector;
    const data = selector.match(/^(button)?\[data-reader(?:="([^"]+)")?\]$/);
    return !!data && (!data[1] || this.tagName === "button") && this.dataset.reader !== undefined && (!data[2] || this.dataset.reader === data[2]);
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
  set innerHTML(html) {
    this.replaceChildren();
    const create = (tag, className, parent = this) => { const node = this.ownerDocument.createElement(tag); node.className = className; parent.append(node); return node; };
    const decode = text => text.replace(/&(amp|quot|lt|gt|#39);/g, (_, name) => ({ amp: "&", quot: '"', lt: "<", gt: ">", "#39": "'" })[name]);
    const attributes = (node, markup) => {
      for (const [, name, rawValue] of markup.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) {
        const value = decode(rawValue ?? ""); node.setAttribute(name, value);
        if (name === "class") node.className = value;
        else if (name === "id" || name === "title") node[name] = value;
        else if (name === "hidden") node.hidden = true;
        else if (name.startsWith("data-")) node.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = value;
      }
    };
    const readerButton = (action, parent) => {
      const match = html.match(new RegExp(`<button\\b([^>]*data-reader="${action}"[^>]*)>([\\s\\S]*?)</button>`));
      assert(match, `Reader markup includes its ${action} button`);
      const button = create("button", "", parent); attributes(button, match[1]);
      const icon = match[2].match(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/);
      if (icon) {
        const svg = create("svg", "", button); attributes(svg, icon[1]);
        for (const [, tag, markup] of icon[2].matchAll(/<(path|line|rect|circle|ellipse|polyline|polygon)\b([^>]*)\/?\s*>/g)) attributes(create(tag, "", svg), markup);
      }
      for (const [, markup, text] of match[2].matchAll(/<span\b([^>]*)>([^<]*)<\/span>/g)) {
        const caption = create("span", "", button); attributes(caption, markup); caption.textContent = decode(text);
      }
      button.textContent = decode(match[2].replace(/<[^>]+>/g, "")).trim();
      return button;
    };
    if (html.includes("reader-toolbar")) {
      const toolbar = create("div", "reader-toolbar");
      if (html.includes('id="reader-toolbar"')) toolbar.id = "reader-toolbar";
      create("div", "reader-primary-controls", toolbar); create("select", "reader-layout", toolbar);
      const reading = create("div", "reader-reading-controls", toolbar);
      const actions = ["thumbnails", "previous", "next", "zoom-out", "zoom-in", "fit-width", "fit-page", "find", "settings"];
      if (html.includes('data-reader="hide-toolbar"')) actions.push("hide-toolbar");
      for (const action of actions) readerButton(action, toolbar);
      create("input", "reader-page-number", reading); create("span", "reader-page-count", reading);
      create("input", "reader-zoom", reading); create("span", "reader-announcement", toolbar);
      if (html.includes('data-reader="show-toolbar"')) readerButton("show-toolbar", this);
      const workspace = create("div", "reader-workspace viewer-workspace");
      const sidebar = create("aside", "reader-thumbnails", workspace); sidebar.hidden = true;
      const scroller = create("div", "reader-scroll", workspace); create("div", "reader-surface", scroller);
    } else if (html.includes("reader-thumbnail-image")) {
      const image = create("span", "reader-thumbnail-image");
      const [, width, height] = html.match(/width:([^;]+);height:([^"]+)/);
      image.style.width = width; image.style.height = height; create("span", "");
    }
  }
  addEventListener(type, listener, options = {}) {
    if (options.signal?.aborted) return;
    const entry = { listener, signal: options.signal };
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(entry);
    options.signal?.addEventListener("abort", () => this.listeners.get(type)?.delete(entry), { once: true });
  }
  removeEventListener(type, listener) {
    for (const entry of this.listeners.get(type) ?? []) if (entry.listener === listener) this.listeners.get(type).delete(entry);
  }
  emit(type, values = {}) {
    const event = { type, target: this, button: 0, pointerType: "mouse", pointerId: 1,
      isTrusted: true, ctrlKey: false, metaKey: false, shiftKey: false, deltaMode: 0, deltaX: 0, deltaY: 0, ...values,
      preventDefault() { this.defaultPrevented = true; } };
    for (let node = this; node; node = node.parentElement) {
      for (const { listener } of [...node.listeners.get(type) ?? []]) listener(event);
      if (["scroll", "pointermove", "pointerup", "pointercancel", "lostpointercapture", "keydown"].includes(type)) break;
    }
    return event;
  }
  get clientWidth() {
    if (this.classList.contains("reader-scroll")) {
      const sidebar = this.ownerDocument.querySelector(".reader-thumbnails");
      const settings = this.ownerDocument.querySelector(".viewer-settings");
      return this.ownerDocument.viewportWidth - (sidebar?.clientWidth ?? 0) - (settings?.clientWidth ?? 0);
    }
    if (this.classList.contains("viewer-settings")) return this.classList.contains("collapsed") ? 0 : Math.min(360, this.ownerDocument.viewportWidth * .45);
    if (this.classList.contains("reader-thumbnails")) return this.hidden ? 0 : Math.min(this.ownerDocument.viewportWidth * .25, this.ownerDocument.viewportWidth < 800 ? 152 : 180);
    return Number.parseFloat(this.style.width) || this.width;
  }
  get clientHeight() {
    if (this.classList.contains("reader-toolbar")) return this.hidden ? 0 : 64;
    if (this.classList.contains("reader-scroll") || this.classList.contains("reader-thumbnails")) {
      return this.hidden ? 0 : this.ownerDocument.viewportHeight - (this.ownerDocument.querySelector(".reader-toolbar")?.clientHeight ?? 64) -
        (this.classList.contains("reader-scroll") ? this.editorInset : 0);
    }
    return Number.parseFloat(this.style.height) || this.height;
  }
  get editorInset() {
    const doc = this.ownerDocument;
    return doc.body.classList.contains("reader-active") && doc.body.classList.contains("hepr-editing")
      ? Number.parseFloat(doc.documentElement.style.getPropertyValue("--hepr-editor-toolbar-inset")) || 0 : 0;
  }
  get scrollWidth() {
    const width = Number.parseFloat(this.querySelector(".reader-surface")?.style.width) || this.clientWidth;
    return this.classList.contains("reader-scroll") ? Math.min(width, this.ownerDocument.browserScrollLimit) : width;
  }
  get scrollHeight() {
    if (this.classList.contains("reader-thumbnails")) return 12 + this.children.reduce((height, row) => height + row.offsetHeight + 12, 0);
    const height = Number.parseFloat(this.querySelector(".reader-surface")?.style.height) || this.clientHeight;
    return this.classList.contains("reader-scroll") ? Math.min(height, this.ownerDocument.browserScrollLimit) : height;
  }
  get scrollLeft() { return Math.max(0, Math.min(this._left, this.scrollWidth - this.clientWidth)); }
  set scrollLeft(value) { this._left = this.roundScroll(value, this.scrollWidth - this.clientWidth); }
  get scrollTop() { return Math.max(0, Math.min(this._top, this.scrollHeight - this.clientHeight)); }
  set scrollTop(value) { this._top = this.roundScroll(value, this.scrollHeight - this.clientHeight); }
  roundScroll(value, maximum) {
    const quantum = this.ownerDocument.scrollQuantum;
    const offset = Math.max(0, Math.min(Number(value) || 0, Math.max(0, maximum)));
    return quantum > 0 ? Math.min(Math.max(0, maximum), Math.round(offset / quantum) * quantum) : offset;
  }
  get offsetHeight() { return Number.parseFloat(this.style.height) || this.clientHeight; }
  get offsetTop() {
    if (!this.parentElement) return 0;
    return 12 + this.parentElement.children.slice(0, this.parentElement.children.indexOf(this)).reduce((top, row) => top + row.offsetHeight + 12, 0);
  }
  getBoundingClientRect() {
    if (this.classList.contains("reader-toolbar")) {
      return { left:0,top:0,width:this.ownerDocument.viewportWidth,height:this.clientHeight,
        right:this.ownerDocument.viewportWidth,bottom:this.clientHeight };
    }
    const scroller = this.ownerDocument.querySelector(".reader-scroll");
    const left = this.ownerDocument.querySelector(".reader-thumbnails")?.clientWidth ?? 0;
    const top = (this.ownerDocument.querySelector(".reader-toolbar")?.clientHeight ?? 64) + this.editorInset;
    const width = Number.parseFloat(this.style.width) || scroller?.clientWidth || this.clientWidth;
    const height = Number.parseFloat(this.style.height) || scroller?.clientHeight || this.clientHeight;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  focus() { this.ownerDocument.activeElement = this; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); }
  getContext(kind) {
    assert.equal(kind, "2d");
    return { drawImage: source => { assert(source.renderedFrame, "render the GPU page before copying it"); this.copiedFrame = { ...source.renderedFrame }; gpu.copies.push(this); },
      putImageData: image => { this.pixelData = image; } };
  }
}

function environment(width = 700, height = 800, { browserScrollLimit = Infinity, scrollQuantum = 0 } = {}) {
  const frames = new Map(); let serial = 0, time = performance.now();
  const window = Object.assign(new EventTarget(), { innerWidth: width, devicePixelRatio: 2, setTimeout,
    performance: { now: () => time }, matchMedia: () => ({ matches: false }),
    requestAnimationFrame(callback) { const id = ++serial; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); } });
  const document = Object.assign(new EventTarget(), { viewportWidth: width, viewportHeight: height, browserScrollLimit, scrollQuantum, defaultView: window, activeElement: null,
    createElement: tag => new Element(tag, document), createDocumentFragment: () => new Element("fragment", document),
    querySelector: selector => document.body.querySelector(selector) });
  document.documentElement = new Element("html", document);
  document.body = new Element("body", document);
  const shell = document.createElement("div"); shell.className = "reader-shell";
  shell.innerHTML = `<div id="reader-toolbar" class="reader-toolbar"><div class="reader-primary-controls"></div>${readerNavigationMarkup()}</div>${readerToolbarRestoreMarkup()}<div class="reader-workspace viewer-workspace"><aside class="reader-thumbnails" hidden></aside><div class="reader-scroll"><div class="reader-surface"></div></div></div>`;
  document.body.append(shell);
  let canvas = document.createElement("canvas"); canvas.id = "viewport"; shell.querySelector(".reader-surface").append(canvas);
  const views = [], requests = [];
  const env = { document, window, views, requests, frames, get canvas() { return canvas; },
    replaceCanvas() { const next = document.createElement("canvas"); next.id = "viewport"; canvas.remove(); canvas = next; return next; },
    flushFrames(timestamp = performance.now()) { time = timestamp; const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(timestamp); },
    preview: (page, options) => Promise.resolve(pageScene(`page-${page}`)),
    options: { getCanvas: () => canvas, layouts: [{ value: "reader", label: "Reader" }, { value: "grid", label: "Grid" }],
      onLayoutChange() {}, onViewChange: view => views.push(view), onFind() {}, onSettings() {},
      getPagePreviewScene(page, options) { requests.push({ page, ...options }); return env.preview(page, options); },
      configureThumbnailRenderer(renderer) { renderer.setPageBackgroundColor(.2,.3,.4,1); renderer.setVectorColorOverride(.8,.7,.6,.5); }
    } };
  return env;
}
function pageScene(tag) { return { tag, pageBounds: { minX: 0, minY: 0, maxX: 600, maxY: 800 } }; }
function pageRects(count, height = 800) { return Float32Array.from(Array.from({ length: count }, (_, i) => [-300, -i * (height + 16) - height, 300, -i * (height + 16)]).flat()); }
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(predicate) { for (let i = 0; i < 100; i++) { if (predicate()) return; await tick(); } assert.fail("Reader asynchronous work did not settle"); }
function close(actual, expected, message) { assert(Math.abs(actual - expected) < 1e-7, `${message}: ${actual} != ${expected}`); }
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

function initialHtmlElements(html) {
  const root = { children: [] }, stack = [root], elements = [];
  const clean = html.replace(/<!--[\s\S]*?-->|<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>/gi, "");
  for (const [markup, closing, tagName, attributes] of clean.matchAll(/<(\/)?([a-z][\w:-]*)\b([^>]*)>/gi)) {
    const tag = tagName.toLowerCase();
    if (closing) {
      assert.equal(stack.at(-1).tag, tag, `initial HTML closes its ${tag} element`);
      stack.pop(); continue;
    }
    const attrs = new Map([...attributes.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key, value ?? ""]));
    const node = { tag, attrs, parent: stack.at(-1), children: [] };
    node.parent.children.push(node); elements.push(node);
    if (!/\/\s*>$/.test(markup) && !/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag)) stack.push(node);
  }
  assert.equal(stack.length, 1, "initial HTML has no unclosed layout elements");
  return elements;
}

const editorUiSource = await readFile(new URL("../src/editorUi.ts", import.meta.url), "utf8");
const editorWheelRegistration = editorUiSource.match(/^  overlay\.addEventListener\("wheel", forwardWheel, \{ passive: false \}\);$/m)?.[0];
assert(editorWheelRegistration, "the editor registers its real wheel forwarding handler");
const editorWheelSource = sourceFunction(editorUiSource.replace(/^ {2}/gm, ""), "forwardWheel") + "\n" + editorWheelRegistration;

/** Run the production overlay bridge against the Reader's real event handlers. */
function editorWheelBridge(env) {
  const dispatches = []; let handler, cancellations = 0;
  const context = vm.createContext({ activeText: null, pointer: null, pendingPick: null,
    fieldActivation: { reset() {} }, textActivation: { reset() {} },
    cancelPointerGesture() { cancellations++; context.pointer = context.pendingPick = null; },
    overlay: { addEventListener(type, listener) { assert.equal(type, "wheel"); handler = listener; } },
    host: { getCanvas() {
      const canvas = env.canvas;
      canvas.dispatchEvent = event => {
        const dispatched = canvas.emit(event.type, { ...event, isTrusted: false }); dispatches.push({ canvas, event: dispatched });
        return !dispatched.defaultPrevented;
      };
      return canvas;
    } },
    WheelEvent: class { constructor(type, values) { this.type = type; Object.assign(this, values); } }
  });
  vm.runInContext(editorWheelSource, context);
  return { context, dispatches, get cancellations() { return cancellations; }, wheel(values = {}) {
    const event = { target: { closest: () => null }, clientX: 350, clientY: 300, deltaX: 0, deltaY: 0, deltaZ: 0, deltaMode: 0,
      ctrlKey: false, metaKey: false, shiftKey: false, ...values,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; } };
    handler(event); return event;
  } };
}

try {
  const { createReaderViewport } = await import("../src/readerViewport.ts");
  const { createEditorToolbarInset } = await import("../src/editorToolbarInset.ts");
  const readerGeometry = await import("../src/readerGeometry.ts");
  const { READER_ACTUAL_SIZE_ZOOM, readerContentMetrics, readerViewFromScroll } = readerGeometry;
  const { createViewerLinkNavigation, resolveAnnotationView } = await import("../src/viewerLinkNavigation.ts");
  const { createAnnotationInteractionController } = await import("../src/annotationInteraction.ts");
  for (const [filename, settingsId] of [["index.html", "hud"], ["three-example.html", "panel"]]) {
    const html = await readFile(new URL(`../${filename}`, import.meta.url), "utf8");
    assert.match(html, /%HEPR_READER_NAVIGATION%/);
    assert.match(html, /%HEPR_READER_TOOLBAR_RESTORE%/);
    const elements = initialHtmlElements(html.replaceAll("%HEPR_READER_NAVIGATION%", readerNavigationMarkup())
      .replaceAll("%HEPR_READER_TOOLBAR_RESTORE%", readerToolbarRestoreMarkup()));
    const byId = id => elements.find(node => node.attrs.get("id") === id);
    const byClass = name => elements.find(node => (node.attrs.get("class") ?? "").split(/\s+/).includes(name));
    const ids = elements.map(node => node.attrs.get("id")).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, `${filename} has one instance of each control in its initial HTML`);
    const shell = byClass("reader-shell"), workspace = byClass("reader-workspace"), primary = byClass("reader-primary-controls");
    assert.equal(shell.parent.tag, "body", `${filename} mounts the workspace before JavaScript runs`);
    assert.equal(byId("reader-toolbar").parent, shell);
    assert.equal(primary.parent, byId("reader-toolbar"));
    assert.equal(workspace.parent, shell);
    assert.equal(byClass("reader-thumbnails").parent, workspace);
    assert.equal(byClass("reader-scroll").parent, workspace);
    assert.equal(byClass("reader-surface").parent, byClass("reader-scroll"));
    assert.equal(byId("viewport").parent, byClass("reader-surface"), `${filename} starts with its canvas in the final document area`);
    assert.equal(byId(settingsId).parent, workspace, `${filename} starts with Settings docked beside the document`);
    assert.equal(workspace.children.at(-1), byId(settingsId), `${filename} places Settings in the rightmost column`);
    assert((byId(settingsId).attrs.get("class") ?? "").split(/\s+/).includes("viewer-settings"));
    for (const id of ["open-file", "new-pdf", "editor-mode", "print-pdf", "example-dropdown"])
      assert.equal(byId(id).parent, primary, `${filename} starts with ${id} in the persistent toolbar`);
    for (const stylesheet of ["readerViewport.css", "viewerWorkspace.css", "toolbarIcons.css", ...(filename === "index.html" ? ["style.css"] : [])]) {
      const link = elements.find(node => node.tag === "link" && node.attrs.get("href") === `/src/${stylesheet}`);
      assert(link && link.attrs.get("rel") === "stylesheet" && link.parent.tag === "head", `${filename} loads ${stylesheet} before initial paint`);
    }
    assert.doesNotMatch(html, /startup-controls/, `${filename} has no legacy startup controls to move`);
  }
  for (const width of [320, 1000]) {
    const css = await readFile(new URL("../src/readerViewport.css", import.meta.url), "utf8");
    assert.match(css, /\.hepr-editing\.reader-active \.reader-scroll\s*\{\s*margin-top:\s*var\(--hepr-editor-toolbar-inset, 0px\)/);
    const env = environment(width), doc = env.document, reader = createReaderViewport(env.options);
    reader.setDocument({ identity: "editor-inset", pageRects: pageRects(2) }); reader.setLayout("reader");
    const scroller = doc.querySelector(".reader-scroll"), originalHeight = scroller.clientHeight;
    const toolbar = doc.createElement("div"); toolbar.height = width < 700 ? 220 : 120;
    toolbar.getBoundingClientRect = () => ({ height: toolbar.height });
    const reservation = createEditorToolbarInset(toolbar);
    doc.body.classList.add("hepr-editing"); reservation.update(true); reader.resize(); reader.goToPage(0);
    assert.equal(scroller.clientHeight, originalHeight - toolbar.height - 16, "Reader uses the unobstructed document viewport");
    let view = reader.getView(), canvas = env.canvas.getBoundingClientRect();
    const pageTop = canvas.top + view.height / 2 - (0 - view.centerY) * view.zoom;
    assert(pageTop >= 64 + toolbar.height + 16, "the first page's top is below the entire Edit toolbar at scroll zero");
    assert.equal(scroller.scrollTop, 0);
    doc.querySelector('[data-reader="fit-page"]').emit("click"); view = reader.getView();
    assert(800 * view.zoom <= scroller.clientHeight - 48 + 1e-7, "Fit Page includes both page margins below the toolbar");
    doc.querySelector('[data-reader="hide-toolbar"]').emit("click");
    assert.equal(scroller.clientHeight, env.document.viewportHeight - toolbar.height - 16);
    toolbar.height += 40; reservation.update(true); reader.resize();
    assert.equal(scroller.clientHeight, env.document.viewportHeight - toolbar.height - 16, "wrapping updates Reader height");
    reader.goToPage(1); assert.equal(reader.snapshot().pageIndex, 1);
    const zoom = doc.querySelector(".reader-zoom"); zoom.value = "150"; zoom.emit("change");
    const freeZoom = reader.getView().zoom;
    toolbar.height += 10; reservation.update(true); reader.resize(); close(reader.getView().zoom, freeZoom, "toolbar resize preserves free zoom");
    reader.setLayout("grid"); assert.equal(scroller.clientHeight, env.document.viewportHeight, "Grid keeps its full canvas height");
    reader.setLayout("reader"); reservation.update(false); doc.body.classList.remove("hepr-editing"); reader.resize();
    assert.equal(scroller.clientHeight, env.document.viewportHeight, "leaving Edit restores Reader height");
    reservation.dispose(); reader.dispose();
  }
  for (const width of [320, 1000]) for (const settingsId of ["hud", "panel"]) {
    const env = environment(width), doc = env.document;
    const settings = doc.createElement("aside"); settings.id = settingsId; settings.className = "viewer-settings collapsed";
    const shell = doc.querySelector(".reader-shell"), workspace = doc.querySelector(".reader-workspace");
    workspace.append(settings);
    const primary = doc.querySelector(".reader-primary-controls");
    const open = doc.createElement("button"); open.id = "open-file";
    const create = doc.createElement("button"); create.id = "new-pdf";
    const examples = doc.createElement("div"); examples.id = "example-dropdown";
    primary.append(open, create, examples);
    let creations = 0; create.addEventListener("click", () => creations++);
    env.options.settingsPanel = settings;
    const structure = [doc.body, shell, workspace, primary, settings, doc.querySelector(".reader-surface")]
      .map(node => ({ node, parent: node.parentElement, children: node.children.slice(), appends: node.appendOperations }));
    const reader = createReaderViewport(env.options);
    for (const { node, parent, children, appends } of structure) {
      assert.equal(node.parentElement, parent, "Reader initialization retains the initial parent of each workspace element");
      assert.deepEqual(node.children, children, "Reader initialization preserves the initial workspace and controls");
      assert.equal(node.appendOperations, appends, "Reader initialization does not reappend Settings, toolbar controls or canvas");
    }
    assert.deepEqual(primary.children.map(node => node.id), ["open-file", "new-pdf", "example-dropdown"], "New PDF is beside Open from the initial HTML");
    assert.equal(doc.querySelector("#new-pdf"), create, "Reader binding retains the original button and its handlers");
    assert.equal(doc.body.descendants().filter(node => node.id === "new-pdf").length, 1, "New PDF has one live button");
    assert(!create.closest(".viewer-settings"), "New PDF stays outside closed Settings");
    assert(!doc.querySelector(".reader-toolbar").hidden, "creation is available before opening a document");
    create.emit("click"); assert.equal(creations, 1);
    reader.setDocument({ identity: "creation-toolbar", pageRects: pageRects(2) });
    for (const layout of ["reader", "grid"]) {
      reader.setLayout(layout); assert.equal(create.parentElement, primary);
      create.emit("click");
    }
    assert.equal(creations, 3, "creation remains connected in Reader and Grid");
    doc.querySelector('[data-reader="hide-toolbar"]').emit("click");
    const restore = doc.querySelector('[data-reader="show-toolbar"]'); assert(!restore.hidden);
    restore.emit("click"); assert(!doc.querySelector(".reader-toolbar").hidden);
    create.emit("click"); assert.equal(creations, 4, "restoring the toolbar also restores access to New PDF");
    reader.dispose();
  }
  for (const width of [320, 700, 1000]) {
    const env = environment(width), doc = env.document;
    const settings = doc.createElement("aside"); settings.id = "hud"; settings.className = "viewer-settings";
    const field = doc.createElement("input"); settings.append(field); doc.querySelector(".reader-workspace").append(settings);
    let changes = 0; field.addEventListener("change", () => changes++);
    env.options.settingsPanel = settings;
    env.options.onSettings = () => { settings.classList.toggle("collapsed"); reader.settingsChanged(); };
    const reader = createReaderViewport(env.options), workspace = doc.querySelector(".reader-workspace");
    const scroller = doc.querySelector(".reader-scroll"), settingsButton = doc.querySelector('[data-reader="settings"]');
    assert.equal(settings.parentElement, workspace, "Settings is a workspace column, beside the document scroller");
    assert.equal(workspace.children.at(-1), settings, "Settings is the rightmost column");
    assert.equal(settings.querySelector("input"), field, "Reader binding retains the initial settings controls and handlers");
    field.emit("change"); assert.equal(changes, 1);
    assert.equal(settingsButton.getAttribute("aria-controls"), "hud");
    assert.equal(settingsButton.getAttribute("aria-expanded"), "true");
    reader.setDocument({ identity: "docked-settings", pageRects: pageRects(8) }); reader.setLayout("reader");
    reader.setView({ centerX: 0, centerY: -3000, zoom: 2 });
    const original = reader.getView(), reserved = settings.clientWidth;
    assert(scroller.clientWidth > 0, "a narrow window retains a document viewport alongside Settings and thumbnails");
    assert.equal(env.canvas.getBoundingClientRect().right, width - reserved, "the canvas ends at the Settings boundary");
    settings.emit("wheel", { deltaY: 100 });
    assert.deepEqual(reader.getView(), original, "scrolling Settings does not scroll the document");
    settingsButton.emit("click");
    close(reader.getView().width, original.width + reserved, "closing Settings returns its width synchronously");
    close(reader.getView().centerX, original.centerX, "closing Settings preserves the horizontal camera center");
    close(reader.getView().centerY, original.centerY, "closing Settings preserves the reading position");
    close(reader.getView().zoom, original.zoom, "closing Settings preserves manual zoom");
    assert.equal(settingsButton.getAttribute("aria-expanded"), "false");
    settingsButton.emit("click");
    assert.deepEqual(reader.getView(), original, "reopening Settings restores viewport size without moving the document");
    assert.equal(settingsButton.getAttribute("aria-expanded"), "true");
    reader.setLayout("grid"); assert.equal(env.canvas.getBoundingClientRect().right, width - reserved);
    assert.equal(scroller.clientWidth, width - reserved, "non-Reader layouts also reserve Settings space");
    const replacement = env.replaceCanvas(); reader.canvasChanged();
    assert.equal(settings.parentElement, workspace, "backend replacement retains the Settings column and controls");
    assert.equal(replacement.getBoundingClientRect().right, width - reserved);
    reader.setLayout("reader");
    doc.querySelector('[data-reader="fit-width"]').emit("click");
    const dockedZoom = reader.getView().zoom;
    settingsButton.emit("click");
    assert(reader.getView().zoom > dockedZoom, "Fit Width uses the document width gained by closing Settings");
    settingsButton.emit("click"); close(reader.getView().zoom, dockedZoom, "Fit Width returns to the docked width");
    doc.querySelector('[data-reader="hide-toolbar"]').emit("click");
    assert.equal(settings.parentElement, workspace, "hiding the main toolbar retains the dock");
    assert.equal(scroller.clientHeight, env.document.viewportHeight, "the dock and document use space released by the toolbar");
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options);
    for (const [action, label] of [
      ["thumbnails", "Toggle page thumbnails"], ["previous", "Previous page"], ["next", "Next page"],
      ["zoom-out", "Zoom out"], ["zoom-in", "Zoom in"], ["fit-width", "Fit Width"], ["fit-page", "Fit Page"],
      ["find", "Find text in the document (Ctrl/Cmd+F)"], ["settings", "Settings"],
      ["hide-toolbar", "Hide toolbar"], ["show-toolbar", "Show toolbar"]
    ]) {
      const button = env.document.querySelector(`[data-reader="${action}"]`);
      assert(button, `${action} retains its interaction marker`);
      assert(button.classList.contains("hepr-toolbar-icon-button"), `${action} uses the shared icon control style`);
      assert.equal(button.dataset.toolbarIcon, action, `${action} retains its actual icon identity`);
      assert.equal(button.title, label, `${action} explains its action on hover`);
      assert.equal(button.getAttribute("aria-label"), label, `${action} has an accessible action label`);
      const icon = button.querySelector("svg"), caption = button.querySelector("span");
      assert(icon && icon.children.length > 0, `${action} contains actual vector icon geometry`);
      assert(icon.children.some(node => node.tagName === "path" ? Boolean(node.getAttribute("d")) : node.attributes.size > 0),
        `${action} keeps its vector drawing attributes`);
      assert.equal(icon.getAttribute("aria-hidden"), "true", `${action} does not announce decorative icon geometry`);
      assert(caption?.classList.contains("hepr-toolbar-button-label"), `${action} retains its visually hidden text caption`);
      assert.equal(caption.textContent, label, `${action} keeps meaningful caption text`);
      assert.equal(button.textContent, label, `${action} keeps its existing text and focus behavior`);
    }
    assert(env.document.querySelector('[data-reader="show-toolbar"]').classList.contains("reader-toolbar-restore"),
      "the restore control retains its placement class alongside the shared icon class");
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), bridge = editorWheelBridge(env);
    reader.setDocument({ identity: "editor-wheel-forwarding", pageRects: pageRects(8) }); reader.setLayout("reader");
    const base = { centerX: 0, centerY: -3000, zoom: 2 }, scroller = env.document.querySelector(".reader-scroll");
    for (const values of [{ deltaX: 12, deltaY: 80 }, { deltaX: 2, deltaY: 3, deltaMode: 1 },
      { deltaX: .25, deltaY: 1, deltaMode: 2 }, { deltaY: 60, shiftKey: true }, { deltaX: 25, deltaY: 15, shiftKey: true }]) {
      reader.setView(base); const before = reader.getView(), viewCount = env.views.length;
      const wheel = bridge.wheel(values), deltaX = values.shiftKey && !values.deltaX ? values.deltaY : values.deltaX ?? 0,
        deltaY = values.shiftKey && !values.deltaX ? 0 : values.deltaY;
      const unitX = values.deltaMode === 2 ? before.width : values.deltaMode === 1 ? 16 : 1,
        unitY = values.deltaMode === 2 ? before.height : values.deltaMode === 1 ? 16 : 1;
      assert(wheel.defaultPrevented && wheel.propagationStopped, "the overlay consumes its original wheel event");
      assert.equal(bridge.dispatches.at(-1).event.isTrusted, false);
      assert(bridge.dispatches.at(-1).event.defaultPrevented, "Reader applies forwarded wheel scrolling explicitly");
      close(reader.getView().centerX, before.centerX + deltaX * unitX / before.zoom, "forwarded wheel retains horizontal units and Shift mapping");
      close(reader.getView().centerY, before.centerY - deltaY * unitY / before.zoom, "forwarded wheel retains vertical pixel/line/page units");
      assert.equal(env.views.length, viewCount + 1, "one forwarded wheel presents exactly one camera update");
      const after = reader.getView(); scroller.emit("scroll");
      assert.deepEqual(reader.getView(), after, "readback of the resulting DOM scroll cannot apply the wheel twice");
      assert.equal(env.views.length, viewCount + 1);
    }
    reader.setView(base); const beforeTrusted = reader.getView();
    const trusted = env.canvas.emit("wheel", { deltaY: 90 });
    assert(!trusted.defaultPrevented); assert.deepEqual(reader.getView(), beforeTrusted, "trusted uncompressed wheels retain browser scrolling");
    scroller.scrollTop += 90; scroller.emit("scroll");
    close(reader.getView().centerY, beforeTrusted.centerY - 90 / beforeTrusted.zoom, "native scroll presents its movement once");
    const beforeOther = reader.getView(), other = scroller.emit("wheel", { isTrusted: false, deltaY: 90 });
    assert(!other.defaultPrevented); assert.deepEqual(reader.getView(), beforeOther, "unrelated synthetic scroller events are not canvas forwards");
    for (const modifiers of [{ ctrlKey: true, deltaMode: 1, deltaY: -3 }, { metaKey: true, deltaMode: 2, deltaY: -.1 }]) {
      reader.setView(base); const before = reader.getView(), bounds = env.canvas.getBoundingClientRect(), viewCount = env.views.length;
      bridge.wheel({ ...modifiers, clientX: bounds.left + before.width / 2, clientY: bounds.top + before.height / 2 });
      const unit = modifiers.deltaMode === 1 ? 16 : before.height;
      close(reader.getView().zoom, before.zoom * Math.exp(-modifiers.deltaY * unit * .002), "forwarded Ctrl/Meta wheels zoom exactly once");
      close(reader.getView().centerX, before.centerX, "centered pinch zoom adds no horizontal wheel scrolling");
      close(reader.getView().centerY, before.centerY, "centered pinch zoom adds no vertical wheel scrolling");
      assert.equal(env.views.length, viewCount + 1);
    }
    const previousFocus = env.document.activeElement;
    for (const tagName of ["input", "textarea", "select"]) for (const focused of [false, true])
      for (const modifiers of [{}, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
        const input = env.document.createElement(tagName); input.className = "hepr-editor-field"; input.value = "37";
        input.type = tagName === "input" ? "number" : ""; input.selectionStart = input.selectionEnd = 1; input.selectedIndex = 1;
        env.document.activeElement = focused ? input : previousFocus;
        reader.setView(base); const before = reader.getView(), bounds = env.canvas.getBoundingClientRect(), viewCount = env.views.length;
        const count = bridge.dispatches.length;
        const wheel = bridge.wheel({ ...modifiers, deltaY: 40, target: input,
          clientX: bounds.left + before.width / 2, clientY: bounds.top + before.height / 2 });
        assert(wheel.defaultPrevented && wheel.propagationStopped, `${tagName}: document navigation consumes the field wheel`);
        assert.equal(bridge.dispatches.length, count + 1);
        if (modifiers.ctrlKey || modifiers.metaKey) {
          close(reader.getView().zoom, before.zoom * Math.exp(-40 * .002), "wheel over fields zooms the document");
          close(reader.getView().centerY, before.centerY, "centered field zoom does not add wheel scrolling");
        } else {
          close(reader.getView().centerX, before.centerX + (modifiers.shiftKey ? 40 / before.zoom : 0), "Shift-wheel over fields scrolls horizontally");
          close(reader.getView().centerY, before.centerY - (modifiers.shiftKey ? 0 : 40 / before.zoom), "wheel over fields scrolls vertically");
        }
        assert.equal(env.views.length, viewCount + 1, "field wheel navigation changes the camera exactly once");
        assert.equal(input.value, "37"); assert.equal(input.selectedIndex, 1);
        assert.equal(input.selectionStart, 1); assert.equal(input.selectionEnd, 1);
        assert.equal(env.document.activeElement, focused ? input : previousFocus, "hovering a field does not change focus");
      }
    env.document.activeElement = previousFocus;
    const dispatchCount = bridge.dispatches.length, beforeNested = reader.getView();
    let resizeCancellations = 0;
    const draft = { resizeControls: { cancel() { resizeCancellations++; } } }; bridge.context.activeText = draft;
    assert(bridge.wheel({ deltaY: 40 }).defaultPrevented, "active rich text forwards document wheel navigation");
    assert.equal(bridge.context.activeText, draft, "wheel navigation preserves the pending text draft");
    assert.equal(resizeCancellations, 1, "wheel navigation cancels only the pending textbox resize gesture");
    assert.equal(bridge.dispatches.length, dispatchCount + 1);
    close(reader.getView().centerY, beforeNested.centerY - 40 / beforeNested.zoom, "active text wheel scrolling updates Reader once");
    bridge.context.activeText = null;
    for (const gesture of ["pointer", "pendingPick"]) {
      bridge.context[gesture] = { action: "move" }; const before = reader.getView();
      bridge.wheel({ deltaY: 12 });
      assert.equal(bridge.context[gesture], null, "camera navigation cancels the outstanding selection gesture");
      close(reader.getView().centerY, before.centerY - 12 / before.zoom, "gesture cancellation still forwards wheel navigation exactly once");
    }
    assert.equal(bridge.cancellations, 2);
    reader.setLayout("grid"); const beforeGrid = reader.getView(), gridViews = env.views.length;
    bridge.wheel({ deltaY: 80 });
    assert.deepEqual(reader.getView(), beforeGrid); assert.equal(env.views.length, gridViews, "inactive Reader leaves Grid wheel ownership to its host");
    reader.setLayout("reader"); reader.setView(base);
    const oldCanvas = env.canvas; env.replaceCanvas(); reader.canvasChanged();
    const beforeReplacement = reader.getView(); bridge.wheel({ deltaY: 80 });
    assert.equal(bridge.dispatches.at(-1).canvas, env.canvas, "the editor bridge uses the live replacement canvas");
    close(reader.getView().centerY, beforeReplacement.centerY - 80 / beforeReplacement.zoom, "replacement canvases keep forwarded scrolling");
    const afterReplacement = reader.getView(); oldCanvas.emit("wheel", { isTrusted: false, deltaY: 80 });
    assert.deepEqual(reader.getView(), afterReplacement, "detached canvases cannot scroll Reader");
    reader.dispose(); const viewsAfterDispose = env.views.length; bridge.wheel({ deltaY: 80 });
    assert.equal(env.views.length, viewsAfterDispose, "disposed Reader listeners cannot consume a late forwarded wheel");
  }
  {
    const env = environment(700, 800, { browserScrollLimit: 5000 }), reader = createReaderViewport(env.options), bridge = editorWheelBridge(env);
    reader.setDocument({ identity: "compressed-editor-wheel", pageRects: pageRects(40) }); reader.setLayout("reader");
    reader.setView({ centerX: 0, centerY: -16000, zoom: 2 });
    const before = reader.getView(), viewCount = env.views.length;
    bridge.wheel({ deltaX: 20, deltaY: 120 });
    close(reader.getView().centerX, before.centerX + 20 / before.zoom, "compressed forwarded wheels retain horizontal viewport pixels");
    close(reader.getView().centerY, before.centerY - 120 / before.zoom, "compressed forwarded wheels retain vertical viewport pixels");
    assert.equal(env.views.length, viewCount + 1);
    const after = reader.getView(); env.document.querySelector(".reader-scroll").emit("scroll");
    assert.deepEqual(reader.getView(), after); assert.equal(env.views.length, viewCount + 1, "compressed forwarding and DOM readback cannot double scroll");
    reader.dispose();
  }
  {
    const savedImageData = Object.getOwnPropertyDescriptor(globalThis, "ImageData");
    Object.defineProperty(globalThis, "ImageData", { configurable: true, value: class {
      constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
    } });
    const env = environment(1000), requests = [], beforeGpu = gpu.instances.length;
    let releases = 0;
    env.options.getPagePreviewScene = () => { throw Error("The pixel pipeline must bypass interactive scene previews."); };
    env.options.getPageThumbnail = async (page, options) => {
      requests.push({ page, ...options });
      return { width: 3, height: 4, rgba: new Uint8Array(48).fill(73) };
    };
    env.options.releaseThumbnails = () => { releases++; };
    const reader = createReaderViewport(env.options);
    try {
      reader.setDocument({ identity: "direct-pixels", pageRects: pageRects(3) }); reader.setLayout("reader");
      const box = env.document.querySelector(".reader-thumbnail-image");
      await until(() => box.children[0]?.pixelData !== undefined);
      assert.equal(gpu.instances.length, beforeGpu, "ready thumbnail pixels never create an interactive renderer");
      assert.equal(requests[0].maxDimension, 320, "requested preparation size includes actual display DPR");
      assert.deepEqual([box.children[0].width, box.children[0].height], [3, 4]);
      assert.equal(box.children[0].pixelData.data[0], 73);
      const old = box.children[0];
      env.document.querySelector('[data-reader="thumbnails"]').emit("click");
      assert.equal(old.width, 0); assert.equal(old.height, 0);
      assert(releases > 0, "hiding thumbnails releases the host snapshot service");
    } finally {
      reader.dispose();
      if (savedImageData) Object.defineProperty(globalThis, "ImageData", savedImageData); else delete globalThis.ImageData;
    }
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    const scroller = doc.querySelector(".reader-scroll"), sidebar = doc.querySelector(".reader-thumbnails");
    const button = action => doc.querySelector(`[data-reader="${action}"]`);
    const book = { identity: "navigation", pageRects: pageRects(4) };
    reader.setDocument(book);
    assert.equal(env.requests.length, 0, "inactive layouts leave thumbnail rendering dormant");
    reader.setLayout("reader");
    let view = reader.getView();
    close(view.zoom, (scroller.clientHeight - 48) / 800, "multipage documents start with the whole first page visible");
    assert.equal(button("fit-page").getAttribute("aria-pressed"), "true");
    assert.equal(button("fit-width").getAttribute("aria-pressed"), "false");
    const threeSource = await readFile(new URL("../src/three-example.ts", import.meta.url), "utf8");
    const initialView = vm.runInNewContext(`(${sourceFunction(threeSource, "getInitialReaderView")})`, {
      ...readerGeometry, canvasElement: scroller, getReaderPageRects: object => object.pageRects
    });
    close(initialView(book).zoom, view.zoom, "Three.js prepares shaders at the same fit as the shared Reader");
    close(view.height / 2 - (0 - view.centerY) * view.zoom, 24, "first page starts at its top with the reader margin");
    assert.equal(doc.querySelector(".reader-page-number").value, "1");
    const beforeScroll = view;
    scroller.scrollTop = 300; scroller.emit("scroll"); env.flushFrames();
    close(reader.getView().centerY, beforeScroll.centerY - 300 / beforeScroll.zoom, "native scroll controls the camera");
    assert.deepEqual(env.views.at(-1), reader.getView());
    reader.setView({ centerX: 0, centerY: -1000, zoom: 2 });
    view = reader.getView();
    const bounds = env.canvas.getBoundingClientRect(), x = 200, y = 200;
    const anchorX = view.centerX + (x - view.width / 2) / view.zoom;
    const anchorY = view.centerY - (y - view.height / 2) / view.zoom;
    const wheel = env.canvas.emit("wheel", { ctrlKey: true, deltaY: -100, clientX: bounds.left + x, clientY: bounds.top + y });
    assert(wheel.defaultPrevented);
    view = reader.getView();
    close(view.centerX + (x - view.width / 2) / view.zoom, anchorX, "zoom keeps the cursor's document X");
    close(view.centerY - (y - view.height / 2) / view.zoom, anchorY, "zoom keeps the cursor's document Y");
    const beforeSidebar = reader.getView(); button("thumbnails").emit("click");
    assert.equal(sidebar.hidden, false);
    close(reader.getView().centerX, beforeSidebar.centerX, "opening the sidebar retains the camera X");
    close(reader.getView().centerY, beforeSidebar.centerY, "opening the sidebar retains the camera Y");
    const saved = reader.snapshot();
    reader.setLayout("grid"); reader.setLayout("reader");
    close(reader.getView().centerY, saved.view.centerY, "layout round trip restores the reading position");
    reader.goToPage(3); reader.restore(saved);
    close(reader.getView().centerY, saved.view.centerY, "snapshot restore retains scroll position");
    close(reader.getView().zoom, saved.view.zoom, "snapshot restore retains zoom");
    const gestureView = reader.getView();
    env.canvas.emit("pointerdown", { pointerId: 9, clientX: 250, clientY: 250 });
    assert(env.canvas.hasPointerCapture(9)); reader.cancelActiveGesture();
    assert(!env.canvas.hasPointerCapture(9), "gesture cancellation releases pointer capture");
    env.canvas.emit("pointermove", { pointerId: 9, clientX: 300, clientY: 320 });
    assert.deepEqual(reader.getView(), gestureView, "cancelled gestures cannot move the camera");
    const oldCanvas = env.canvas; env.replaceCanvas(); reader.canvasChanged();
    assert.equal(env.canvas.parentElement.className, "reader-surface");
    const replacementView = reader.getView();
    oldCanvas.emit("wheel", { ctrlKey: true, deltaY: -100, clientX: 300, clientY: 300 });
    assert.deepEqual(reader.getView(), replacementView, "canvas replacement removes old interaction handlers");
    env.canvas.emit("wheel", { ctrlKey: true, deltaY: -100, clientX: 300, clientY: 300 });
    assert(reader.getView().zoom > replacementView.zoom, "replacement canvas receives zoom controls");
    button("fit-width").emit("click");
    reader.setDocument(book);
    assert.equal(reader.snapshot().fit, "width", "refreshing the open document keeps the chosen fit");
    reader.setDocument({ ...book, identity: "another-book" });
    assert.equal(reader.snapshot().fit, "page", "opening another multipage document restores Fit Page");
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity: "toolbar-scroll-writes", pageRects: pageRects(4) }); reader.setLayout("reader");
    const scroller = doc.querySelector(".reader-scroll"), pageInput = doc.querySelector(".reader-page-number");
    const zoomInput = doc.querySelector(".reader-zoom"), pageCount = doc.querySelector(".reader-page-count");
    const button = action => doc.querySelector(`[data-reader="${action}"]`), writes = [];
    for (const [name, node, properties] of [
      ["page", pageInput, ["value", "max"]], ["zoom", zoomInput, ["value"]], ["count", pageCount, ["textContent"]],
      ["previous", button("previous"), ["disabled"]], ["next", button("next"), ["disabled"]],
      ["toolbar", doc.querySelector(".reader-toolbar"), ["className"]],
      ["thumbnails", button("thumbnails"), []], ["width", button("fit-width"), []], ["fit", button("fit-page"), []]
    ]) {
      for (const property of properties) {
        let value = node[property];
        Object.defineProperty(node, property, { configurable: true, get: () => value,
          set(next) { writes.push(`${name}.${property}`); value = next; } });
      }
      const setAttribute = node.setAttribute;
      node.setAttribute = function(attribute, value) { writes.push(`${name}.${attribute}`); setAttribute.call(this, attribute, value); };
    }
    for (let frame = 0; frame < 5; frame++) { scroller.scrollTop += 10; scroller.emit("scroll"); env.flushFrames(); }
    assert.equal(env.views.at(-1).centerY, reader.getView().centerY, "scrolling still updates the camera without changing toolbar state");
    assert.deepEqual(writes, [], "scrolling within a page does not rewrite unchanged toolbar text, values, classes or attributes");

    reader.goToPage(3);
    assert.equal(pageInput.value, "4"); assert.equal(button("previous").disabled, false); assert.equal(button("next").disabled, true);
    assert(writes.includes("page.value") && writes.includes("next.disabled"), "page navigation updates controls when their values change");
    writes.length = 0; scroller.emit("scroll"); env.flushFrames();
    assert.deepEqual(writes, [], "programmatic scroll readback also leaves settled toolbar controls untouched");

    pageInput.focus(); pageInput.value = "2"; writes.length = 0;
    reader.goToPage(0);
    assert.equal(pageInput.value, "2", "view updates preserve the page number being edited");
    assert(!writes.includes("page.value"));
    env.canvas.focus(); scroller.scrollTop += 1; scroller.emit("scroll"); env.flushFrames();
    assert.equal(pageInput.value, "1", "the page readout catches up after editing focus leaves the input");

    zoomInput.focus(); zoomInput.value = "150."; writes.length = 0;
    reader.setView({ ...reader.getView(), zoom: 2 });
    assert.equal(zoomInput.value, "150.", "zoom updates preserve the percentage being edited");
    assert(!writes.includes("zoom.value"));
    env.canvas.focus(); scroller.scrollTop += 1; scroller.emit("scroll"); env.flushFrames();
    assert.equal(zoomInput.value, `${Math.round(2 / READER_ACTUAL_SIZE_ZOOM * 100)}%`);
    writes.length = 0;
    reader.setView({ ...reader.getView(), centerY: reader.getView().centerY - 10 });
    assert.deepEqual(writes, [], "camera updates at a fixed page and zoom do not mutate toolbar controls");

    reader.setDocument({ identity: "toolbar-new-count", pageRects: pageRects(2) });
    assert.equal(pageCount.textContent, "/ 2"); assert.equal(pageInput.max, "2", "document replacement updates the page count and maximum");
    reader.dispose();
  }
  {
    const env = environment(), recordView = env.options.onViewChange, drawnViews = [];
    let hostFrame = 0;
    env.options.onViewChange = view => {
      recordView(view);
      if (!hostFrame) hostFrame = env.window.requestAnimationFrame(() => {
        hostFrame = 0; drawnViews.push(env.views.at(-1));
      });
    };
    const reader = createReaderViewport(env.options), scroller = env.document.querySelector(".reader-scroll");
    reader.setDocument({ identity: "native-scroll-scheduling", pageRects: pageRects(4) }); reader.setLayout("reader");
    env.flushFrames();
    const callbacksBeforeScroll = env.views.length, drawsBeforeScroll = drawnViews.length;
    for (let event = 0; event < 3; event++) {
      scroller.scrollTop += 10; scroller.emit("scroll");
      assert.equal(env.views.length, callbacksBeforeScroll + event + 1, "native scroll updates the host camera before an animation frame");
    }
    assert.equal(env.frames.size, 1, "the host coalesces native scroll updates without an extra Reader animation frame");
    env.flushFrames();
    assert.equal(drawnViews.length, drawsBeforeScroll + 1, "the first host frame draws the latest native scroll position");
    assert.deepEqual(drawnViews.at(-1), reader.getView());
    assert.equal(env.frames.size, 0, "native scrolling does not leave a second delayed frame");

    reader.setView({ ...reader.getView(), centerY: reader.getView().centerY - 100 });
    const callbacksAfterNavigation = env.views.length;
    for (let event = 0; event < 3; event++) scroller.emit("scroll");
    assert.equal(env.views.length, callbacksAfterNavigation, "programmatic scroll readback does not present the camera again");
    assert.equal(env.frames.size, 1, "navigation schedules only the existing host frame");
    env.flushFrames();
    assert.equal(env.frames.size, 0);
    reader.dispose();
  }
  for (const routing of ["native", "reader"]) {
    for (const compressed of [false, true]) {
      for (const [fit, touchMovement] of [["Fit", null], ["XYZ", null], ["Fit", 0], ["XYZ", 1]]) {
        const env = environment(700, 800, { browserScrollLimit: compressed ? 250_000 : Infinity, scrollQuantum: 1 });
        const rects = pageRects(38), scene = { pageCount: 38, pageRects: rects,
          pdfPages: Array.from({ length: 38 }, (_, pageIndex) => ({ pageIndex, sourcePageIndex: pageIndex,
            pdfToScene: [1, 0, 0, 1, -300, -pageIndex * 816 - 800] })) };
        let nativeView, interaction;
        env.canvas.width = 1400;
        const ratio = () => env.canvas.width / env.canvas.getBoundingClientRect().width;
        const recordView = env.options.onViewChange;
        env.options.onViewChange = view => {
          recordView(view);
          nativeView = { cameraCenterX: view.centerX, cameraCenterY: view.centerY, zoom: view.zoom * ratio() };
          interaction?.onFrame();
        };
        const reader = createReaderViewport(env.options);
        reader.setDocument({ identity: scene, pageRects: rects }); reader.setLayout("reader");
        reader.setView({ centerX: 17.123456, centerY: -1000.123456, zoom: compressed ? 820 * READER_ACTUAL_SIZE_ZOOM : 2 });
        const navigation = createViewerLinkNavigation({
          getCanvas: () => env.canvas, getScene: () => scene, getIdentity: () => scene,
          beforeNavigate: () => reader.cancelActiveGesture(),
          getView: () => routing === "reader" ? reader.getView()
            : { centerX: nativeView.cameraCenterX, centerY: nativeView.cameraCenterY, zoom: nativeView.zoom / ratio() },
          setView: view => {
            if (routing === "reader") reader.setView(view);
            else {
              const rendererView = { cameraCenterX: view.centerX, cameraCenterY: view.centerY, zoom: view.zoom * ratio() };
              reader.setView({ centerX: rendererView.cameraCenterX, centerY: rendererView.cameraCenterY, zoom: rendererView.zoom / ratio() });
            }
          }
        });
        const previousFrames = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
        try {
          const annotation = { id: "reader-link", subtype: "Link", flags: 0,
            action: { type: "GoTo", destination: { sourcePageIndex: 30, fit, parameters: [423, 567, null] } } };
          scene.annotations = [annotation];
          const start = reader.getView(), target = resolveAnnotationView(scene, annotation, start, env.canvas.getBoundingClientRect());
          const label = `${routing} ${compressed ? "compressed" : "normal"} ${fit} ${touchMovement === null ? "direct" : `${touchMovement}px touch`} link`;
          assert.equal(navigation.getActivationLabel(annotation), "Go to destination", `${label} is actionable`);
          if (touchMovement === null) assert(navigation.activate(annotation), `${label} starts navigation`);
          else {
            [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = [
              env.window.requestAnimationFrame.bind(env.window), env.window.cancelAnimationFrame.bind(env.window)];
            let activations = 0;
            interaction = createAnnotationInteractionController({ adapter: {
              getCanvas: () => env.canvas, getScene: () => scene, getTarget: () => scene,
              getViewKey: () => JSON.stringify(reader.getView()), setSelection() {}, setHover() {},
              async pick() { return { annotationId: annotation.id, distancePx: 0 }; }
            }, onSelectionChange: (selected, source) => {
              if (selected && source === "canvas") { assert(navigation.activate(selected)); activations++; }
            } });
            env.canvas.emit("pointerdown", { pointerType: "touch", clientX: 350, clientY: 300, buttons: 1 });
            if (touchMovement) env.canvas.emit("pointermove", { pointerType: "touch", clientX: 350, clientY: 300 + touchMovement, buttons: 1 });
            env.canvas.emit("pointerup", { pointerType: "touch", clientX: 350, clientY: 300 + touchMovement, buttons: 0 });
            for (let frame = 0; activations === 0 && frame < 100; frame++) {
              env.flushFrames(env.window.performance.now() + 16); await tick();
            }
            assert.equal(activations, 1, `${label} activates through canvas annotation selection`);
          }
          const scroller = env.document.querySelector(".reader-scroll"), started = env.window.performance.now();
          env.flushFrames(started + 200);
          assert(Math.abs(reader.getView().centerY - start.centerY) > 10, `${label} moves the camera during the flight`);
          for (let elapsed = 216; env.frames.size && elapsed <= 1500; elapsed += 16) {
            scroller.emit("scroll"); env.flushFrames(started + elapsed); await tick();
          }
          assert.equal(env.frames.size, 0, `${label} finishes its animated flight`);
          for (const key of ["centerX", "centerY", "zoom"]) close(reader.getView()[key], target[key], `${label} reaches the destination ${key}`);
          for (let event = 0; event < 3; event++) { scroller.emit("scroll"); env.flushFrames(started + 1600 + event * 16); }
          for (const key of ["centerX", "centerY", "zoom"]) close(reader.getView()[key], target[key], `${label} remains at the destination after scroll readback ${key}`);
        } finally {
          interaction?.dispose(); navigation.dispose(); reader.dispose();
          [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = previousFrames;
        }
      }
    }
  }
  {
    const env = environment(700, 800, { browserScrollLimit: 33_554_432 });
    const reader = createReaderViewport(env.options), doc = env.document, rects = pageRects(38);
    reader.setDocument({ identity: "high-zoom-browser-range", pageRects: rects }); reader.setLayout("reader");
    reader.setView({ centerX: 17.123456, centerY: -30800.123456, zoom: 800 * READER_ACTUAL_SIZE_ZOOM });
    const initial = reader.getView(), input = doc.querySelector(".reader-zoom"), scroller = doc.querySelector(".reader-scroll");
    for (const percentage of [80500, 81000, 81500, 82000, 81500, 81000, 80500, 80000]) {
      input.value = `${percentage}%`; input.emit("change");
      const view = reader.getView();
      close(view.zoom, percentage / 100 * READER_ACTUAL_SIZE_ZOOM, "Reader accepts extreme zoom percentages");
      close(view.centerX, initial.centerX, "crossing the browser scroll range keeps horizontal focus");
      close(view.centerY, initial.centerY, "crossing 80000–82000% keeps vertical focus");
      scroller.emit("scroll"); env.flushFrames();
      close(reader.getView().centerY, initial.centerY, "deferred programmatic scroll events keep extreme zoom focus");
    }
    const canvas = env.canvas, bounds = canvas.getBoundingClientRect(), x = 200, y = 270;
    const anchorX = initial.centerX + (x - initial.width / 2) / initial.zoom;
    const anchorY = initial.centerY - (y - initial.height / 2) / initial.zoom;
    const delta = -Math.log(820 / 800) / .002;
    for (const deltaY of [delta, -delta]) {
      canvas.emit("wheel", { ctrlKey: true, deltaY, clientX: bounds.left + x, clientY: bounds.top + y });
      const view = reader.getView();
      close(view.centerX + (x - view.width / 2) / view.zoom, anchorX, "extreme zoom preserves the cursor's document X");
      close(view.centerY - (y - view.height / 2) / view.zoom, anchorY, "extreme zoom preserves the cursor's document Y");
    }
    canvas.emit("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 250, clientY: 300 });
    canvas.emit("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 450, clientY: 300 });
    const beforePinch = reader.getView(), pinchY = beforePinch.centerY - (300 - bounds.top - beforePinch.height / 2) / beforePinch.zoom;
    for (let round = 0; round < 3; round++) {
      canvas.emit("pointermove", { pointerId: 2, pointerType: "touch", clientX: 455, clientY: 300 });
      scroller.emit("scroll"); env.flushFrames();
      const expanded = reader.getView();
      close(expanded.centerY - (300 - bounds.top - expanded.height / 2) / expanded.zoom, pinchY,
        "pinching beyond 80000% retains the document anchor");
      canvas.emit("pointermove", { pointerId: 2, pointerType: "touch", clientX: 450, clientY: 300 });
      close(reader.getView().centerY, beforePinch.centerY, "repeated high zoom pinches return to the same focus");
    }
    reader.dispose();
  }
  {
    const env = environment(700, 800, { browserScrollLimit: 250_000, scrollQuantum: 1 });
    const reader = createReaderViewport(env.options), doc = env.document, rects = pageRects(38);
    reader.setDocument({ identity: "quantized-virtual-scroll", pageRects: rects }); reader.setLayout("reader");
    const scroller = doc.querySelector(".reader-scroll"), center = { centerX: 17.123456, centerY: -24000.123456, zoom: 820 * READER_ACTUAL_SIZE_ZOOM };
    const sameCamera = (actual, expected, label) => {
      for (const key of ["centerX", "centerY", "zoom"]) close(actual[key], expected[key], `${label}: ${key}`);
    };
    reader.setView(center);
    sameCamera(reader.getView(), center, "integer DOM offsets do not round the precise camera");
    for (let i = 0; i < 5; i++) {
      scroller.emit("scroll"); env.flushFrames();
      sameCamera(reader.getView(), center, "programmatic scroll readback does not feed rounding back into the camera");
    }
    const saved = reader.snapshot();
    doc.querySelector('[data-reader="hide-toolbar"]').emit("click");
    sameCamera(reader.getView(), center, "hiding the toolbar retains the exact extreme zoom view");
    doc.querySelector('[data-reader="show-toolbar"]').emit("click");
    sameCamera(reader.getView(), center, "showing the toolbar retains the exact extreme zoom view");
    doc.querySelector('[data-reader="thumbnails"]').emit("click");
    sameCamera(reader.getView(), center, "resizing for thumbnails retains the exact extreme zoom view");
    reader.setLayout("grid"); reader.setLayout("reader");
    sameCamera(reader.getView(), center, "layout round trips retain the precise camera");
    doc.querySelector(".reader-zoom").value = "100%"; doc.querySelector(".reader-zoom").emit("change");
    reader.goToPage(0); reader.restore(saved);
    sameCamera(reader.getView(), center, "snapshot restoration retains the precise camera");
    env.replaceCanvas(); reader.canvasChanged();
    sameCamera(reader.getView(), center, "canvas replacement retains the precise camera");
    scroller.emit("scroll"); env.flushFrames();
    sameCamera(reader.getView(), center, "restored programmatic scroll events do not drift");

    const metrics = readerContentMetrics(rects, center.zoom, scroller.clientWidth, scroller.clientHeight);
    assert(metrics.surfaceWidth > scroller.scrollWidth && metrics.surfaceHeight > scroller.scrollHeight,
      "the test covers compressed scroll ranges on both axes");
    scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
    const expectedMiddle = readerViewFromScroll(metrics, 0,
      scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight) * (metrics.surfaceHeight - metrics.height));
    scroller.emit("scroll"); env.flushFrames();
    close(reader.getView().centerY, expectedMiddle.centerY, "native thumb movement maps through the measured browser range");
    close(reader.getView().centerX, center.centerX, "vertical native scrolling keeps the precise horizontal camera");
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
    scroller.scrollLeft = scroller.scrollWidth - scroller.clientWidth;
    scroller.emit("scroll"); env.flushFrames();
    const expectedEnd = readerViewFromScroll(metrics, metrics.surfaceWidth - metrics.width, metrics.surfaceHeight - metrics.height);
    sameCamera(reader.getView(), expectedEnd, "native scrollbar endpoints reach the full document");
    assert.equal(doc.querySelector(".reader-page-number").value, "38", "scrolling to the end selects the final page");
    scroller.scrollLeft = scroller.scrollTop = 0; scroller.emit("scroll"); env.flushFrames();
    sameCamera(reader.getView(), readerViewFromScroll(metrics, 0, 0), "native scrollbar origin reaches the start");

    reader.setView(center);
    const canvas = env.canvas;
    canvas.emit("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 350, clientY: 400 });
    canvas.emit("pointermove", { pointerId: 1, pointerType: "touch", clientX: 320, clientY: 350 });
    close(reader.getView().centerX, center.centerX + 30 / center.zoom, "touch drag uses horizontal viewport pixels under compression");
    close(reader.getView().centerY, center.centerY - 50 / center.zoom, "touch drag uses vertical viewport pixels under compression");
    reader.cancelActiveGesture();
    reader.setView(center);
    const wheel = canvas.emit("wheel", { deltaX: 30, deltaY: 120 });
    assert(wheel.defaultPrevented, "compressed wheel scrolling replaces browser pixel deltas");
    close(reader.getView().centerX, center.centerX + 30 / center.zoom, "wheel uses horizontal viewport pixels under compression");
    close(reader.getView().centerY, center.centerY - 120 / center.zoom, "wheel uses vertical viewport pixels under compression");
    const beforeLines = reader.getView();
    canvas.emit("wheel", { deltaY: 3, deltaMode: 1 });
    close(reader.getView().centerY, beforeLines.centerY - 48 / center.zoom, "compressed wheel line deltas retain normal scroll distance");
    const beforePages = reader.getView();
    canvas.emit("wheel", { deltaX: 1, deltaY: 1, deltaMode: 2 });
    close(reader.getView().centerX, beforePages.centerX + beforePages.width / center.zoom,
      "compressed wheel page deltas use the horizontal viewport width");
    close(reader.getView().centerY, beforePages.centerY - beforePages.height / center.zoom,
      "compressed wheel page deltas use the vertical viewport height");
    const beforeKeys = reader.getView();
    scroller.emit("keydown", { key: "ArrowDown" });
    scroller.emit("keydown", { key: "ArrowRight" });
    close(reader.getView().centerX, beforeKeys.centerX + 40 / center.zoom, "keyboard uses horizontal viewport pixels under compression");
    close(reader.getView().centerY, beforeKeys.centerY - 40 / center.zoom, "keyboard uses vertical viewport pixels under compression");
    const beforePage = reader.getView();
    scroller.emit("keydown", { key: "PageDown" });
    close(reader.getView().centerY, beforePage.centerY - beforePage.height * .9 / center.zoom,
      "PageDown advances one viewport under compression");
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity:"toolbar-visibility",pageRects:pageRects(4) }); reader.setLayout("reader");
    reader.setView({centerX:0,centerY:-1000,zoom:2});
    const toolbar = doc.querySelector(".reader-toolbar"), scroller = doc.querySelector(".reader-scroll");
    const hide = doc.querySelector('[data-reader="hide-toolbar"]'), show = doc.querySelector('[data-reader="show-toolbar"]');
    assert(hide && show, "toolbar has hide and restore controls");
    assert.equal(toolbar.id, "reader-toolbar");
    assert.equal(show.getAttribute("aria-controls"), toolbar.id);
    assert.equal(hide.getAttribute("aria-controls"), toolbar.id); assert.equal(hide.getAttribute("aria-expanded"), "true");
    assert.equal(show.hidden, true); assert.equal(show.getAttribute("aria-expanded"), "false");
    assert.equal(hide.textContent, "Hide toolbar"); assert.equal(show.textContent, "Show toolbar");
    assert.equal(scroller.clientHeight, 736);
    const original = reader.getView(), visibleSnapshot = reader.snapshot();
    hide.focus(); hide.emit("click");
    assert.equal(toolbar.hidden, true); assert.equal(show.hidden, false);
    assert.equal(doc.activeElement, show, "hiding focuses the available restore control");
    assert.equal(show.getAttribute("aria-expanded"), "false");
    assert.equal(hide.getAttribute("aria-expanded"), "false");
    assert.equal(scroller.clientHeight, 800, "hiding the whole toolbar expands the document viewport");
    assert.equal(env.canvas.getBoundingClientRect().top, 0);
    assert.equal(env.canvas.style.height, "800px");
    const hiddenView = reader.getView();
    close(hiddenView.centerX, original.centerX, "hiding retains the document's horizontal center");
    close(hiddenView.centerY, original.centerY, "hiding retains the document's vertical center");
    close(hiddenView.zoom, original.zoom, "hiding retains explicit zoom");
    assert.equal(reader.snapshot().fit, null);
    const hiddenOffset = doc.documentElement.style.getPropertyValue("--reader-toolbar-height");
    assert.equal(hiddenOffset, "16px", "floating panels follow the collapsed toolbar offset");
    reader.setLayout("grid");
    assert(toolbar.hidden && !show.hidden, "toolbar visibility persists outside Reader");
    reader.setLayout("reader");
    close(reader.getView().centerY, original.centerY, "layout round trips retain the expanded viewport's reading position");
    reader.restore(visibleSnapshot);
    assert(toolbar.hidden && !show.hidden, "backend snapshot restoration preserves the current toolbar preference");
    close(reader.getView().centerY, original.centerY, "snapshot restoration retains the reading anchor while hidden");
    const oldCanvas = env.canvas; env.replaceCanvas(); reader.canvasChanged();
    assert(toolbar.hidden && !show.hidden, "replacing the rendering canvas preserves toolbar visibility");
    assert.equal(env.canvas.style.height, "800px");
    close(reader.getView().zoom, original.zoom, "canvas replacement retains explicit zoom");
    oldCanvas.emit("wheel", {ctrlKey:true,deltaY:-100,clientX:300,clientY:300});
    close(reader.getView().zoom, original.zoom, "hidden toolbar does not retain old canvas interaction handlers");
    show.emit("click");
    assert.equal(toolbar.hidden, false); assert.equal(show.hidden, true);
    assert.equal(doc.activeElement, hide, "restoring returns focus to the hide control");
    assert.equal(show.getAttribute("aria-expanded"), "true"); assert.equal(hide.getAttribute("aria-expanded"), "true");
    assert.equal(scroller.clientHeight, 736); assert.equal(env.canvas.getBoundingClientRect().top, 64);
    assert.equal(env.canvas.style.height, "736px");
    close(reader.getView().centerY, original.centerY, "restoring retains the document's vertical center");
    close(reader.getView().zoom, original.zoom, "restoring retains explicit zoom");
    assert.equal(doc.documentElement.style.getPropertyValue("--reader-toolbar-height"), "80px");
    hide.emit("click"); reader.setDocument({identity:"replacement-with-hidden-toolbar",pageRects:pageRects(2)});
    assert(toolbar.hidden && !show.hidden, "opening another document preserves toolbar visibility");
    assert.equal(scroller.clientHeight, 800); assert.equal(env.canvas.style.height, "800px");
    show.emit("click"); assert.equal(doc.activeElement, hide);
    reader.dispose();
  }
  for (const [action, mode] of [["fit-width","width"],["fit-page","page"]]) {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({identity:`toolbar-${mode}`,pageRects:pageRects(4)}); reader.setLayout("reader");
    reader.goToPage(1); doc.querySelector(`[data-reader="${action}"]`).emit("click");
    const original = reader.getView();
    doc.querySelector('[data-reader="hide-toolbar"]').emit("click");
    const expanded = reader.getView();
    close(expanded.centerX, original.centerX, `${mode} fit retains horizontal document center when toolbar hides`);
    close(expanded.centerY, original.centerY, `${mode} fit retains vertical document center when toolbar hides`);
    close(expanded.zoom, Math.min((700-48)/600, mode === "page" ? (800-48)/800 : Infinity),
      `${mode} fit uses the expanded viewport`);
    assert.equal(reader.snapshot().fit, mode, "toolbar visibility does not change fit mode");
    assert.equal(doc.querySelector(".reader-page-number").value, "2", "toolbar resizing retains the explicitly selected page");
    doc.querySelector('[data-reader="show-toolbar"]').emit("click");
    close(reader.getView().centerY, original.centerY, `${mode} fit restores the document center`);
    close(reader.getView().zoom, original.zoom, `${mode} fit restores the toolbar-height zoom`);
    assert.equal(reader.snapshot().fit, mode); assert.equal(doc.querySelector(".reader-page-number").value, "2");
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity: "pointer-and-keyboard", pageRects: pageRects(4) }); reader.setLayout("reader");
    reader.setView({ centerX:0,centerY:-1000,zoom:2 });
    const scroller = doc.querySelector(".reader-scroll"), canvas = env.canvas;
    const initial = reader.getView();
    const wheel = canvas.emit("wheel", {deltaY:100,clientX:350,clientY:300});
    assert(!wheel.defaultPrevented, "ordinary wheel events remain available to the native scrollbar");
    assert.deepEqual(reader.getView(), initial, "ordinary wheel does not change zoom directly");
    const oldMidpoint = {x:350,y:300}, nextMidpoint = {x:375,y:325}, bounds = canvas.getBoundingClientRect();
    const anchorX = initial.centerX + (oldMidpoint.x - bounds.left - initial.width/2)/initial.zoom;
    const anchorY = initial.centerY - (oldMidpoint.y - bounds.top - initial.height/2)/initial.zoom;
    canvas.emit("pointerdown", {pointerId:1,pointerType:"touch",clientX:250,clientY:300});
    canvas.emit("pointerdown", {pointerId:2,pointerType:"touch",clientX:450,clientY:300});
    canvas.emit("pointermove", {pointerId:2,pointerType:"touch",clientX:500,clientY:350});
    const pinched = reader.getView();
    close(pinched.zoom, initial.zoom * Math.hypot(250,50)/200, "pinch distance sets the zoom ratio");
    close(pinched.centerX + (nextMidpoint.x-bounds.left-pinched.width/2)/pinched.zoom, anchorX,
      "pinch translation and zoom keep the original midpoint's document X");
    close(pinched.centerY - (nextMidpoint.y-bounds.top-pinched.height/2)/pinched.zoom, anchorY,
      "pinch translation and zoom keep the original midpoint's document Y");
    reader.cancelActiveGesture();
    const beforeKey = scroller.scrollTop;
    scroller.focus(); const key = scroller.emit("keydown", {key:"ArrowDown"});
    assert(key.defaultPrevented); close(scroller.scrollTop,beforeKey+40,"focused reader keyboard scrolls the document");
    const input = doc.querySelector(".reader-zoom"); input.focus();
    const beforeInputKey = scroller.scrollTop;
    const inputKey = scroller.emit("keydown", {key:"ArrowDown",target:input});
    assert(!inputKey.defaultPrevented, "keyboard events originating from inputs are not intercepted");
    assert.equal(scroller.scrollTop, beforeInputKey);
    reader.setView({centerX:0,centerY:-1000,zoom:2});
    canvas.emit("pointerdown", {pointerId:3,pointerType:"touch",clientX:350,clientY:400});
    canvas.emit("pointermove", {pointerId:3,pointerType:"touch",clientX:350,clientY:350});
    const beforeFlick = scroller.scrollTop;
    canvas.emit("pointerup", {pointerId:3,pointerType:"touch",clientX:350,clientY:350});
    assert(!canvas.hasPointerCapture(3));
    env.flushFrames(performance.now()+16);
    assert(scroller.scrollTop > beforeFlick, "a released touch flick continues scrolling in its drag direction");
    reader.cancelActiveGesture(); assert.equal(env.frames.size,0,"gesture cancellation stops pending inertial scrolling");
    reader.dispose();
  }
  for (const edge of ["top", "bottom"]) {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({identity:`pinch-${edge}-edge`,pageRects:pageRects(4)}); reader.setLayout("reader");
    reader.setView({centerX:0,centerY:edge === "top" ? 0 : -3248,zoom:2});
    const scroller = doc.querySelector(".reader-scroll"), canvas = env.canvas, bounds = canvas.getBoundingClientRect();
    const initial = reader.getView();
    assert.equal(scroller.scrollTop, edge === "top" ? 0 : scroller.scrollHeight-scroller.clientHeight);
    const anchorX = initial.centerX + (350-bounds.left-initial.width/2)/initial.zoom;
    const anchorY = initial.centerY - (300-bounds.top-initial.height/2)/initial.zoom;
    canvas.emit("pointerdown", {pointerId:1,pointerType:"touch",clientX:250,clientY:300});
    canvas.emit("pointerdown", {pointerId:2,pointerType:"touch",clientX:450,clientY:300});
    const movedY = edge === "top" ? 350 : 250;
    canvas.emit("pointermove", {pointerId:2,pointerType:"touch",clientX:500,clientY:movedY});
    const pinched = reader.getView(), midpointY = (300+movedY)/2;
    close(pinched.zoom, initial.zoom*Math.hypot(250,50)/200, `${edge} edge pinch uses the finger distance`);
    close(pinched.centerX + (375-bounds.left-pinched.width/2)/pinched.zoom, anchorX,
      `${edge} edge applies pinch translation and zoom together horizontally`);
    close(pinched.centerY - (midpointY-bounds.top-pinched.height/2)/pinched.zoom, anchorY,
      `${edge} edge applies pinch translation and zoom together vertically`);
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({identity:"pinch-clamped-round-trip",pageRects:pageRects(10)}); reader.setLayout("reader");
    reader.setView({centerX:80,centerY:-5000,zoom:2});
    const initial = reader.getView(), scroller = doc.querySelector(".reader-scroll"), canvas = env.canvas;
    canvas.emit("pointerdown", {pointerId:1,pointerType:"touch",clientX:250,clientY:300});
    canvas.emit("pointerdown", {pointerId:2,pointerType:"touch",clientX:450,clientY:300});
    for (let round = 0; round < 3; round++) {
      for (const [pointerId,clientX,clientY] of [[1,300,330],[2,430,280],[1,348,300],[2,352,300]]) {
        canvas.emit("pointermove", {pointerId,pointerType:"touch",clientX,clientY});
      }
      assert.equal(scroller.scrollTop, 0, "zooming far out temporarily fits the entire document");
      assert.equal(scroller.scrollLeft, 0, "zooming far out temporarily fits the document width");
      if (round === 0) {
        canvas.emit("pointerdown", {pointerId:3,pointerType:"touch",clientX:500,clientY:500});
        canvas.emit("pointermove", {pointerId:3,pointerType:"touch",clientX:520,clientY:510});
        canvas.emit("pointerup", {pointerId:3,pointerType:"touch",clientX:520,clientY:510});
      }
      for (const [pointerId,clientX,clientY] of [[2,480,320],[1,220,280],[2,450,300],[1,250,300]]) {
        canvas.emit("pointermove", {pointerId,pointerType:"touch",clientX,clientY});
      }
      const restored = reader.getView();
      close(restored.zoom, initial.zoom, "returning both fingers restores the original zoom");
      close(restored.centerX, initial.centerX, "alternating finger moves restore horizontal focus after clamping");
      close(restored.centerY, initial.centerY, "alternating finger moves restore vertical focus after clamping");
    }
    reader.cancelActiveGesture();
    const cancelledView = reader.getView();
    canvas.emit("pointermove", {pointerId:1,pointerType:"touch",clientX:200,clientY:300});
    canvas.emit("pointerup", {pointerId:2,pointerType:"touch",clientX:450,clientY:300});
    env.flushFrames(performance.now()+16);
    assert.deepEqual(reader.getView(), cancelledView, "cancelled pinches ignore subsequent pointer events");
    assert(!canvas.hasPointerCapture(1) && !canvas.hasPointerCapture(2));
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options);
    reader.setDocument({identity:"pinch-coincident-fingers",pageRects:pageRects(4)}); reader.setLayout("reader");
    reader.setView({centerX:0,centerY:-1000,zoom:2});
    const canvas = env.canvas, initial = reader.getView();
    canvas.emit("pointerdown", {pointerId:1,pointerType:"touch",clientX:350,clientY:300});
    canvas.emit("pointerdown", {pointerId:2,pointerType:"touch",clientX:350,clientY:300});
    canvas.emit("pointermove", {pointerId:1,pointerType:"touch",clientX:300,clientY:300});
    assert.deepEqual(reader.getView(), initial, "coincident fingers establish a finite baseline when they separate");
    canvas.emit("pointermove", {pointerId:2,pointerType:"touch",clientX:400,clientY:300});
    const expanded = reader.getView();
    close(expanded.zoom, initial.zoom*2, "a pinch starting at zero distance can zoom after separation");
    canvas.emit("pointermove", {pointerId:1,pointerType:"touch",clientX:400,clientY:300});
    assert.deepEqual(reader.getView(), expanded, "crossing through zero finger distance preserves the last valid view");
    canvas.emit("pointermove", {pointerId:1,pointerType:"touch",clientX:300,clientY:300});
    assert.deepEqual(reader.getView(), expanded, "separating again restores the same pinch focus and zoom");
    reader.cancelActiveGesture();
    env.flushFrames(performance.now()+16);
    assert.deepEqual(reader.getView(), expanded, "cancelling a degenerate pinch leaves its valid view stable");
    assert.equal(env.frames.size, 0);
    reader.dispose();
  }
  for (const firstLift of [1,2]) {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({identity:`pinch-lift-${firstLift}`,pageRects:pageRects(10)}); reader.setLayout("reader");
    reader.setView({centerX:0,centerY:-3000,zoom:2});
    const scroller = doc.querySelector(".reader-scroll"), canvas = env.canvas;
    canvas.emit("pointerdown", {pointerId:1,pointerType:"touch",clientX:250,clientY:300});
    canvas.emit("pointerdown", {pointerId:2,pointerType:"touch",clientX:450,clientY:300});
    canvas.emit("pointermove", {pointerId:2,pointerType:"touch",clientX:500,clientY:300});
    canvas.emit("pointerup", {pointerId:firstLift,pointerType:"touch",clientX:firstLift === 1 ? 250 : 500,clientY:300});
    const remaining = firstLift === 1 ? 2 : 1, clientX = remaining === 1 ? 250 : 500;
    canvas.emit("pointermove", {pointerId:remaining,pointerType:"touch",clientX,clientY:299});
    const beforeRelease = reader.getView();
    canvas.emit("pointerup", {pointerId:remaining,pointerType:"touch",clientX,clientY:299});
    env.flushFrames(performance.now()+16);
    assert.deepEqual(reader.getView(), beforeRelease, "lifting either finger after a pinch does not launch inertial scrolling");
    assert.equal(env.frames.size, 0, "pinch release does not leave an inertial scrolling frame");
    assert(!canvas.hasPointerCapture(1) && !canvas.hasPointerCapture(2));
    const beforeFlick = scroller.scrollTop;
    canvas.emit("pointerdown", {pointerId:3,pointerType:"touch",clientX:350,clientY:400});
    canvas.emit("pointermove", {pointerId:3,pointerType:"touch",clientX:350,clientY:390});
    canvas.emit("pointerup", {pointerId:3,pointerType:"touch",clientX:350,clientY:390});
    env.flushFrames(performance.now()+16);
    assert(scroller.scrollTop > beforeFlick+10, "a new single-finger gesture still produces normal flick inertia after a pinch");
    reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity: "one-page", pageRects: pageRects(1, 400) }); reader.setLayout("reader");
    assert.equal(reader.snapshot().fit, "width", "single-page Reader keeps its existing default");
    assert.equal(doc.querySelector('[data-reader="previous"]').disabled, true);
    assert.equal(doc.querySelector('[data-reader="next"]').disabled, true);
    const scroller = doc.querySelector(".reader-scroll");
    scroller.emit("keydown", { key: "PageDown" }); assert.equal(scroller.scrollTop, 0, "short documents need no vertical scrolling");
    assert(Object.values(reader.getView()).every(Number.isFinite)); reader.dispose();
  }
  {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity: "mixed-page-heights", pageRects: Float32Array.of(
      -300,-800,300,0, -300,-916,300,-816, -300,-1732,300,-932) });
    reader.setLayout("reader");
    doc.querySelector('[data-reader="fit-width"]').emit("click");
    reader.goToPage(1);
    const scroller = doc.querySelector(".reader-scroll"); scroller.emit("scroll"); env.flushFrames();
    assert.equal(doc.querySelector(".reader-page-number").value, "2", "fit-width navigation keeps a short target page active after its scroll frame");
    const rows = doc.querySelector(".reader-thumbnails").children;
    assert.equal(rows[1].getAttribute("aria-current"), "page");
    assert.equal(rows[2].getAttribute("aria-current"), null, "the next tall page at viewport center does not steal the short page's readout");
    reader.dispose();
  }
  const clampedNavigation = [];
  for (const [identity, rects, target] of [
    ["short-final-page", Float32Array.of(-300,-800,300,0, -300,-916,300,-816), 1],
    ["all-pages-fit", pageRects(3,100), 1]
  ]) {
    const env = environment(), reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity, pageRects: rects }); reader.setLayout("reader"); reader.goToPage(target);
    const scroller = doc.querySelector(".reader-scroll"); scroller.emit("scroll"); env.flushFrames();
    const rows = doc.querySelector(".reader-thumbnails").children;
    clampedNavigation.push({ identity, page: doc.querySelector(".reader-page-number").value,
      active: rows.flatMap((row,index) => row.getAttribute("aria-current") === "page" ? [index] : []) });
    if (identity === "short-final-page") {
      scroller.scrollTop -= 100; scroller.emit("scroll"); env.flushFrames();
      assert.equal(doc.querySelector(".reader-page-number").value, "1", "actual scrolling clears the explicit short-page selection");
      assert.equal(rows[0].getAttribute("aria-current"), "page");
      assert.equal(rows[1].getAttribute("aria-current"), null);
    } else {
      const saved = reader.snapshot();
      reader.goToPage(0); reader.restore(saved);
      scroller.emit("scroll"); env.flushFrames();
      assert.equal(doc.querySelector(".reader-page-number").value, "2", "snapshot restore retains an explicitly selected tiny page when every page fits");
      assert.equal(rows[1].getAttribute("aria-current"), "page");
      assert.equal(rows[0].getAttribute("aria-current"), null);
    }
    reader.dispose();
  }
  assert.deepEqual(clampedNavigation, [
    { identity:"short-final-page",page:"2",active:[1] }, { identity:"all-pages-fit",page:"2",active:[1] }
  ], "explicit page navigation survives clamped or unnecessary scrolling and its RAF");
  {
    const env = environment(1000), reader = createReaderViewport(env.options), doc = env.document;
    env.preview = page => page === 0 ? Promise.reject(Error("unavailable thumbnail")) : Promise.resolve(pageScene(`book-${page}`));
    const originalWarn = console.warn; console.warn = () => {};
    try {
      reader.setDocument({ identity: "thumbnails", pageRects: pageRects(100) });
      assert.equal(env.requests.length, 0); reader.setLayout("reader");
      await until(() => env.requests.length >= 5 && gpu.copies.some(copy => copy.copiedFrame.tag === "book-4"));
      const sidebar = doc.querySelector(".reader-thumbnails"), first = sidebar.children[0];
      assert(first.classList.contains("reader-thumbnail-failed"));
      assert(env.requests.every(request => request.page < 10), "only nearby thumbnail rows request content");
      const image = sidebar.children[1].querySelector(".reader-thumbnail-image").children[0];
      assert(image, "successful neighboring pages still produce thumbnails");
      assert.deepEqual([image.width,image.height], [240,320], "thumbnail backing size follows device pixel ratio");
      assert.equal(image.copiedFrame.padding, 0, "tiny previews fill their canvas instead of using document-view padding");
      assert.equal(image.copiedFrame.external, true);
      assert.deepEqual(image.copiedFrame.background, [.2,.3,.4,1]);
      assert.deepEqual(image.copiedFrame.vector, [.8,.7,.6,.5]);
      assert.equal(gpu.instances.filter(renderer => !renderer.disposed).length, 1, "visible thumbnails reuse one scratch GPU context");
      first.emit("click"); assert.equal(doc.querySelector(".reader-page-number").value, "1", "failed previews remain navigable");
      sidebar.scrollTop = 50 * 204; sidebar.emit("scroll");
      assert.equal(image.width, 0); assert.equal(image.height, 0, "offscreen thumbnail pixels are released");
      await until(() => env.requests.some(request => request.page > 40));
    } finally { reader.dispose(); console.warn = originalWarn; }
  }
  {
    const env = environment(1000), reader = createReaderViewport(env.options), doc = env.document;
    const copiesBefore = gpu.copies.length;
    reader.setDocument({ identity: "edited-book", pageRects: pageRects(3) }); reader.setLayout("reader");
    await until(() => gpu.copies.length === copiesBefore + 3); await tick();
    const sidebar = doc.querySelector(".reader-thumbnails"), rows = sidebar.children.slice();
    const images = rows.map(row => row.querySelector(".reader-thumbnail-image").children[0]);
    const requestsBefore = env.requests.length;
    reader.setDocument({ identity: "edited-book", pageRects: pageRects(3) });
    reader.invalidateThumbnails([]);
    assert.deepEqual(sidebar.children, rows, "recompiling unchanged page geometry retains the existing sidebar rows");
    assert.equal(env.requests.length, requestsBefore, "scene updates and empty invalidations do not prepare unchanged pages");
    const pending = deferred();
    env.preview = page => page === 1 ? pending.promise : Promise.resolve(pageScene(`edited-${page}`));
    reader.invalidateThumbnails([1, 1, -1, 1.5, 9]);
    await until(() => env.requests.length === requestsBefore + 1);
    const request = env.requests.at(-1);
    assert.equal(request.page, 1, "selective invalidation ignores duplicate and invalid page indices");
    assert.equal(rows[1].querySelector(".reader-thumbnail-image").children[0], images[1], "the affected preview remains visible while its replacement is prepared");
    reader.invalidateThumbnails([0]);
    reader.setDocument({ identity: "edited-book", pageRects: pageRects(3) });
    assert.equal(request.signal.aborted, false, "refreshing another page and retaining the document preserves unrelated in-flight work");
    pending.resolve(pageScene("edited-1"));
    await until(() => gpu.copies.length === copiesBefore + 5); await tick();
    assert.deepEqual(env.requests.slice(requestsBefore).map(request => request.page), [1, 0], "only the two affected pages are rendered again");
    assert.equal(rows[2].querySelector(".reader-thumbnail-image").children[0], images[2], "an unaffected page retains the same canvas");
    assert(images[2].width > 0, "an unaffected cached image remains allocated");
    assert.equal(images[0].width, 0); assert.equal(images[1].width, 0, "replaced images release their old backing pixels");
    assert.deepEqual(rows.slice(0, 2).map(row => row.querySelector(".reader-thumbnail-image").children[0].copiedFrame.tag), ["edited-0", "edited-1"]);
    reader.dispose();
  }
  {
    const env = environment(1000), pending = deferred(); let first = true;
    env.preview = page => { if (first) { first = false; return pending.promise; } return Promise.resolve(pageScene(`current-${page}`)); };
    const reader = createReaderViewport(env.options), copiesBefore = gpu.copies.length;
    reader.setDocument({ identity: "page-revision", pageRects: pageRects(2) }); reader.setLayout("reader");
    const stale = env.requests[0]; reader.invalidateThumbnails([0]);
    assert(stale.signal.aborted, "an affected in-flight page is cancelled");
    pending.resolve(pageScene("stale-page"));
    await until(() => gpu.copies.length === copiesBefore + 2);
    assert.deepEqual(env.requests.map(request => request.page), [0, 0, 1]);
    assert(gpu.copies.slice(copiesBefore).every(copy => copy.copiedFrame.tag.startsWith("current-")), "a cancelled page generation cannot overwrite its replacement");
    reader.dispose();
  }
  {
    const env = environment(1000), pending = deferred(); let old = true;
    env.preview = page => old ? pending.promise : Promise.resolve(pageScene(`replacement-${page}`));
    const reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity: "old-book", pageRects: pageRects(2) }); reader.setLayout("reader");
    assert.equal(env.requests.length, 1);
    const oldRequest = env.requests[0], copiesBefore = gpu.copies.length;
    old = false; reader.setDocument({ identity: "new-book", pageRects: pageRects(2) });
    assert(oldRequest.signal.aborted, "replacing a document cancels its pending thumbnail");
    pending.resolve(pageScene("stale-old-book"));
    await until(() => gpu.copies.length > copiesBefore);
    assert(gpu.copies.slice(copiesBefore).every(copy => copy.copiedFrame.tag.startsWith("replacement-")), "stale thumbnail completions cannot attach to the new document");
    reader.dispose();
  }
  {
    const env = environment(1000), pending = deferred(); env.preview = () => pending.promise;
    const reader = createReaderViewport(env.options), doc = env.document;
    reader.setDocument({ identity: "hidden-sidebar", pageRects: pageRects(2) }); reader.setLayout("reader");
    const request = env.requests[0], copiesBefore = gpu.copies.length;
    doc.querySelector('[data-reader="thumbnails"]').emit("click"); assert(request.signal.aborted);
    pending.resolve(pageScene("hidden")); await tick(); await tick();
    assert.equal(gpu.copies.length, copiesBefore, "hiding the sidebar prevents pending work from reaching the GPU");
    reader.dispose();
  }
  {
    const env = environment(1000), reader = createReaderViewport(env.options), doc = env.document;
    const copiesBefore = gpu.copies.length;
    reader.setDocument({ identity: "scratch-first", pageRects: pageRects(1) }); reader.setLayout("reader");
    await until(() => gpu.copies.length > copiesBefore);
    const first = gpu.instances.at(-1);
    reader.setDocument({ identity: "scratch-replacement", pageRects: pageRects(1) });
    assert(first.disposed, "document replacement releases the old scratch scene and GPU resources");
    assert.equal(first.canvas.width, 0); assert.equal(first.canvas.height, 0);
    await until(() => gpu.instances.at(-1) !== first && gpu.copies.length > copiesBefore + 1);
    const second = gpu.instances.at(-1), thumbnail = gpu.copies.at(-1);
    doc.querySelector('[data-reader="thumbnails"]').emit("click");
    assert(second.disposed, "closing the sidebar releases its scratch renderer");
    assert.equal(second.canvas.width, 0); assert.equal(second.canvas.height, 0);
    assert.equal(thumbnail.width, 0); assert.equal(thumbnail.height, 0);
    reader.dispose();
  }
  {
    const { openPdf } = await import("../src/pdfSession.ts");
    const { createEmptyVectorScene } = await import("../src/emptyVectorScene.ts");
    const session = await openPdf({ kind: "bytes", bytes: writeTinyPdf({ objects: [
      { number:1,body:"<< /Type /Catalog /Pages 2 0 R >>" },
      { number:2,body:"<< /Type /Pages /Count 1 /Kids [3 0 R] >>" },
      { number:3,body:"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 12 10] /Resources << >> /Contents 4 0 R >>" },
      { number:4,body:tinyPdfStream("", "1 0 0 rg 1 1 4 4 re f 0 0 1 rg 7 1 4 4 re f") }
    ] }) });
    let page;
    try { page = await session.compilePage(0, { optimization: "none" }); } finally { await session.close(); }
    const commands = page.displayProgram.groups[page.displayProgram.rootGroupIndex].commands;
    commands[0].optionalContentIndex = 0; commands[1].optionalContentIndex = 1;
    page.stores.optionalContent = { names:["A","B"],defaultVisible:Uint8Array.of(1,0) };
    const scene = createEmptyVectorScene();
    scene.tag = "retained-layer-preview"; scene.pageCount = 1; scene.pageRects = Float32Array.of(0,0,12,10);
    scene.bounds = scene.pageBounds = { minX:0,minY:0,maxX:12,maxY:10 };
    scene.rasterLayers = [{ width:1,height:1,data:Uint8Array.of(255,0,0,255),matrix:Float32Array.of(12,0,0,10,0,0),pageIndex:0,paintOrder:0 }];
    scene.drawRuns = [{ kind:"raster",first:0,count:1 }];
    scene.paintGraph = { roots:[{kind:"retained",retainedPage:0,firstCommand:0,count:2,rasterIndex:0}] };
    scene.retainedPages = [{ page,optionalContentConditions:Int32Array.of(0,1),matrix:Float32Array.of(1,0,0,1,0,0) }];
    scene.optionalContent = { groups:["A","B"].map((id,i) => ({id,name:id,defaultVisible:i===0,locked:false,usedInView:true})),
      conditions:[{kind:"group",groupId:"A"},{kind:"group",groupId:"B"}],order:[],radioGroups:[] };
    const env = environment(1000); env.preview = () => Promise.resolve(scene);
    env.options.configureThumbnailRenderer = renderer => renderer.setOptionalContentVisibility({revision:1,
      layers:[{id:"A",visible:false},{id:"B",visible:true}],conditions:Uint8Array.of(0,1)});
    const reader = createReaderViewport(env.options), copiesBefore = gpu.copies.length;
    try {
      reader.setDocument({ identity:"retained-layers",pageRects:scene.pageRects }); reader.setLayout("reader");
      await until(() => gpu.copies.length > copiesBefore);
      const replayed = gpu.copies.at(-1).copiedFrame.replayedPixels;
      assert.deepEqual([...replayed.slice(0,3)], [0,0,255],
        "changed retained layer visibility is replayed and uploaded before GPU-to-2D copying");
      assert(replayed[3] > 0, "replayed blue content is visible");
      assert.deepEqual([...scene.rasterLayers[0].data], [255,0,0,255], "thumbnail replay preserves canonical document pixels");
    } finally { reader.dispose(); }
  }
  console.log("Reader viewport: bounded scroll/camera mapping, immediate native scroll scheduling, unchanged toolbar writes, animated internal links, extreme zoom and rounded offsets, toolbar visibility, zoom anchors, sidebar/layout restore, gestures, canvas replacement, lazy thumbnails, page-local refresh, cancellation, local failures and GPU-to-2D copies passed.");
} finally {
  globalThis.ResizeObserver = previousObserver; delete globalThis.__readerViewportGpu; hooks.deregister();
}
