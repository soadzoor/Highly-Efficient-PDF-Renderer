// This module is loaded only for WebGPU objects. Constructors receive the module
// explicitly, so WebGL imports never initialize the optional node material graph.
export { createThreeWebGpuFillMaterial } from "./threeWebGpuFillMaterial";
export { createThreeWebGpuStrokeMaterial } from "./threeWebGpuStrokeMaterial";
export { createThreeWebGpuMixedVectorMaterial } from "./threeWebGpuMixedVectorMaterial";
export { createThreeWebGpuTextMaterial } from "./threeWebGpuTextMaterial";
export { createThreeWebGpuRasterMaterial } from "./threeWebGpuRasterMaterial";
export { createThreeWebGpuRasterStripMaterial } from "./threeWebGpuRasterStripMaterial";
export { createThreeWebGpuRasterTextureBatchMaterial } from "./threeWebGpuRasterTextureBatchMaterial";
export { createThreeWebGpuGradientFillMaterial, createThreeWebGpuGradientStrokeMaterial } from "./threeWebGpuGradientMaterial";
export { enableThreeNodePaintFold, createThreeNodeSurfacePaintFoldMaterial } from "./threeWebGpuPaintFold";
export { createThreeWebGpuPrimitiveHighlightMaterial } from "./threeWebGpuPrimitiveHighlightMaterial";
export { createThreeWebGpuPageDepthMaterial } from "./threeWebGpuPageDepthMaterial";
export { createThreeWebGpuPaintCompositorMaterials } from "./threeWebGpuPaintCompositorMaterials";
export { createThreeWebGpuDirectPass } from "./threeWebGpuDirectPass";
