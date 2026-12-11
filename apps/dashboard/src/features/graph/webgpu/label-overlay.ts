import type { LabelPlacement } from "./label-layout";

/**
 * Imperative DOM pool for node labels — driven from the render loop,
 * deliberately outside React so ≤40 label updates per frame don't
 * churn the reconciler. Colors are raw CSS strings (vars, color-mix)
 * because the browser resolves them natively in DOM.
 */
export class LabelOverlay {
  private readonly elements = new Map<string, HTMLDivElement>();

  constructor(private readonly layer: HTMLElement) {}

  render(placements: LabelPlacement[]): void {
    const seen = new Set<string>();
    for (const placement of placements) {
      seen.add(placement.id);
      this.upsert(placement);
    }
    for (const [id, el] of this.elements) {
      if (!seen.has(id)) {
        el.remove();
        this.elements.delete(id);
      }
    }
  }

  private upsert(placement: LabelPlacement): void {
    let el = this.elements.get(placement.id);
    if (!el) {
      el = document.createElement("div");
      el.className =
        "absolute left-0 top-0 whitespace-nowrap rounded bg-popover/85 px-1 py-px font-medium pointer-events-none";
      el.textContent = placement.name;
      this.layer.appendChild(el);
      this.elements.set(placement.id, el);
    }
    el.style.transform = `translate3d(${placement.sx}px, ${placement.sy}px, 0) translate(-50%, -160%)`;
    el.style.opacity = String(placement.opacity);
    el.style.fontSize = `${placement.fontSize}px`;
    el.style.color = placement.color;
  }

  dispose(): void {
    for (const el of this.elements.values()) el.remove();
    this.elements.clear();
  }
}
