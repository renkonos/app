/** Build-time banner for `bun build --compile` — pdfjs evaluates DOMMatrix at import. */
export const COMPILED_DOM_BANNER =
  "globalThis.DOMMatrix=globalThis.DOMMatrix||class DOMMatrix{constructor(){}multiplySelf(){return this}translateSelf(){return this}scaleSelf(){return this}};globalThis.ImageData=globalThis.ImageData||class ImageData{};globalThis.Path2D=globalThis.Path2D||class Path2D{};";

/** Apply the compiled-runtime DOM shims in the current interpreter. */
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
