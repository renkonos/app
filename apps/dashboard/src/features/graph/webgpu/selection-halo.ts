import {
  AdditiveBlending,
  CanvasTexture,
  Sprite,
  SpriteMaterial,
} from "three/webgpu";
import { graphNodeRadius } from "../draw-graph-node-canvas";
import type { GraphSimNode } from "./simulation";
import { setColorFromCss } from "./theme-colors";

/** Soft ring texture; the sprite billboard keeps it camera-facing. */
function makeRingTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 7;
    ctx.shadowColor = "rgba(255, 255, 255, 0.8)";
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 14, 0, Math.PI * 2);
    ctx.stroke();
  }
  return new CanvasTexture(canvas);
}

/**
 * 3D counterpart of the 2D selection/match ring: an additive sprite
 * that tracks the selected node through simulation ticks.
 */
export class SelectionHalo {
  readonly sprite: Sprite;
  private readonly material: SpriteMaterial;
  private node: GraphSimNode | null = null;

  constructor() {
    this.material = new SpriteMaterial({
      map: makeRingTexture(),
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.sprite = new Sprite(this.material);
    this.sprite.visible = false;
    this.refreshTheme();
  }

  attach(node: GraphSimNode | null): void {
    this.node = node;
    this.sprite.visible = node !== null;
    this.sync();
  }

  /** Follow the node while the simulation still moves it. */
  sync(): void {
    if (!this.node) return;
    const scale = graphNodeRadius(this.node) * 3.2;
    this.sprite.position.set(
      this.node.x ?? 0,
      this.node.y ?? 0,
      this.node.z ?? 0,
    );
    this.sprite.scale.set(scale, scale, 1);
  }

  refreshTheme(): void {
    setColorFromCss(this.material.color, "var(--ring)");
  }

  dispose(): void {
    this.material.map?.dispose();
    this.material.dispose();
  }
}
