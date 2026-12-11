import {
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  SphereGeometry,
} from "three/webgpu";
import { graphNodeRadius } from "../draw-graph-node-canvas";
import type { GraphSimNode } from "./simulation";
import { setColorFromCss } from "./theme-colors";

export type NodeEmphasis = {
  selectedNodeId: string | null;
  matchedIds: Set<string>;
  hoveredId: string | null;
};

const WHITE = new Color(1, 1, 1);

/**
 * All nodes render as one instanced sphere mesh: per-instance matrix
 * carries position + degree-driven radius (same {@link graphNodeRadius}
 * scale as the 2D canvas), per-instance color carries type color plus
 * the search-dim/selection/hover emphasis the 2D path did with
 * globalAlpha.
 */
export class NodeInstances {
  readonly mesh: InstancedMesh;
  private readonly matrix = new Matrix4();
  private readonly color = new Color();
  private readonly dimTarget = new Color();

  constructor(private readonly nodes: GraphSimNode[]) {
    // Lambert (diffuse-only, no specular) picks up the key/ambient
    // lights the runtime rigs on the camera: a cheap volumetric cue so
    // spheres read as spheres instead of flat discs, while the lights
    // stay white so hue keeps carrying the type/weight/confidence
    // encoding untouched — only brightness varies with facing.
    this.mesh = new InstancedMesh(
      new SphereGeometry(1, 24, 16),
      new MeshLambertMaterial(),
      nodes.length,
    );
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // Raycasting iterates instances; per-mesh culling would need a
    // bounding-sphere recompute every simulation tick.
    this.mesh.frustumCulled = false;
  }

  nodeAt(instanceId: number): GraphSimNode | undefined {
    return this.nodes[instanceId];
  }

  /** Push current simulation coordinates into instance matrices. */
  updateTransforms(): void {
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const r = graphNodeRadius(n);
      this.matrix.makeScale(r, r, r).setPosition(n.x ?? 0, n.y ?? 0, n.z ?? 0);
      this.mesh.setMatrixAt(i, this.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Re-resolves every instance color. Non-matches sink toward the
   * background while a search runs (the 2D 0.25-alpha dim); matches and
   * the selection brighten so bloom picks them out; the hovered node
   * gets a lighter version of the same brighten as a hit-test cue,
   * since the cursor-only feedback the 2D canvas relied on doesn't
   * exist over a WebGPU canvas.
   */
  applyEmphasis(emphasis: NodeEmphasis, dimTargetCss: string): void {
    const searchActive = emphasis.matchedIds.size > 0;
    setColorFromCss(this.dimTarget, dimTargetCss);

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      setColorFromCss(this.color, n.color);
      if (n.id === emphasis.selectedNodeId) {
        this.color.lerp(WHITE, 0.5);
      } else if (emphasis.matchedIds.has(n.id)) {
        this.color.lerp(WHITE, 0.35);
      } else if (n.id === emphasis.hoveredId) {
        this.color.lerp(WHITE, 0.25);
      } else if (searchActive) {
        this.color.lerp(this.dimTarget, 0.75);
      }
      this.mesh.setColorAt(i, this.color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    if (!Array.isArray(this.mesh.material)) this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
