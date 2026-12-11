import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Points,
  PointsMaterial,
} from "three/webgpu";
import type { GraphLink } from "../types";
import { simEndpointNode } from "./simulation";
import { setColorFromCss } from "./theme-colors";

/** Parity with the 2D canvas: 2 particles per current edge at 0.005/frame. */
const PARTICLES_PER_EDGE = 2;
const PARTICLE_SPEED = 0.005;
/**
 * Golden-ratio conjugate: multiplying by the link index and taking the
 * fractional part spreads per-edge phase offsets evenly over [0, 1)
 * with no need to store extra per-link state.
 */
const GOLDEN_RATIO_CONJUGATE = 0.6180339887498949;

/**
 * Flow particles along currently-valid extracted edges — the "live
 * association" cue the 2D canvas drew. Additive blending makes them
 * read as light under bloom. Inferred/former edges get none, same as
 * before: particles must not suggest liveness there. Each edge gets
 * its own phase offset (below) so the whole graph doesn't pulse in
 * lockstep — without it every particle sits on its source node at
 * once, then sweeps and snaps back together, reading as a single
 * synchronized "beam" instead of independent flow per relation.
 */
export class EdgeParticles {
  readonly points: Points;
  private readonly positions: Float32Array;
  private readonly material: PointsMaterial;
  private phase = 0;
  private frozen: boolean;

  constructor(private readonly links: GraphLink[]) {
    this.positions = new Float32Array(links.length * PARTICLES_PER_EDGE * 3);
    const geometry = new BufferGeometry();
    const attribute = new BufferAttribute(this.positions, 3);
    attribute.setUsage(DynamicDrawUsage);
    geometry.setAttribute("position", attribute);
    this.material = new PointsMaterial({
      size: 2.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.points = new Points(geometry, this.material);
    this.points.frustumCulled = false;
    // Perpetual motion is exactly what this setting asks to avoid;
    // freeze phase so particles become static markers instead.
    this.frozen =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.refreshTheme();
  }

  update(): void {
    if (!this.frozen) this.phase = (this.phase + PARTICLE_SPEED) % 1;
    for (let i = 0; i < this.links.length; i++) {
      const s = simEndpointNode(this.links[i].source);
      const t = simEndpointNode(this.links[i].target);
      const sx = s?.x ?? 0;
      const sy = s?.y ?? 0;
      const sz = s?.z ?? 0;
      const edgeOffset = (i * GOLDEN_RATIO_CONJUGATE) % 1;
      for (let k = 0; k < PARTICLES_PER_EDGE; k++) {
        const progress = (this.phase + edgeOffset + k / PARTICLES_PER_EDGE) % 1;
        const at = (i * PARTICLES_PER_EDGE + k) * 3;
        this.positions[at] = sx + ((t?.x ?? 0) - sx) * progress;
        this.positions[at + 1] = sy + ((t?.y ?? 0) - sy) * progress;
        this.positions[at + 2] = sz + ((t?.z ?? 0) - sz) * progress;
      }
    }
    this.points.geometry.getAttribute("position").needsUpdate = true;
  }

  refreshTheme(): void {
    setColorFromCss(this.material.color, "var(--primary)");
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
