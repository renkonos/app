/**
 * Stub the DOM globals that pdfjs evaluates at import. Compiled binaries load
 * this first through `compiled-dom-preload.ts` (see `scripts/build-binaries.ts`).
 */
export const applyCompiledDomShim = (): void => {
  const g = globalThis as Record<string, unknown>;
  if (g.DOMMatrix) return;
  class DOMMatrixShim {
    multiplySelf() {
      return this;
    }
    translateSelf() {
      return this;
    }
    scaleSelf() {
      return this;
    }
  }
  g.DOMMatrix = DOMMatrixShim;
  g.ImageData = class ImageData {};
  g.Path2D = class Path2D {};
};
