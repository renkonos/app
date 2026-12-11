import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { add, pass } from "three/tsl";
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  MathUtils,
  type Node,
  Raycaster,
  RenderPipeline,
  Scene,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import {
  clearGraphCanvasColorCache,
  graphNodeRadius,
} from "../draw-graph-node-canvas";
import type {
  GraphForceGraphData,
  GraphNode,
  GraphViewController,
  ViewportDimensions,
} from "../types";
import { CameraRig } from "./camera-rig";
import { EdgeParticles } from "./edge-particles";
import { EdgeSegments } from "./edge-segments";
import { isSpreadEnoughForFit } from "./fit-spread";
import { computeLabelLayout, type LabelCandidate } from "./label-layout";
import { LabelOverlay } from "./label-overlay";
import { type NodeEmphasis, NodeInstances } from "./node-instances";
import { SelectionHalo } from "./selection-halo";
import { type GraphSimNode, GraphSimulation } from "./simulation";
import type { SimNumDimensions } from "./simulation-protocol";
import { clearThemeColorCache, setColorFromCss } from "./theme-colors";

// tsgo 7.0.1-rc OOMs (30GB+) resolving three/tsl operator overloads
// against ShaderNodeObject arguments; the cast bypasses overload
// resolution. Remove once microsoft/typescript-go handles it.
const addNodes = add as unknown as (a: Node, b: Node) => Node;

/** Analysis-optimal 2.5D vs free-Z 3D force + orbit. */
export type GraphLayoutMode = "flat" | "free";

export type GraphWebgpuRuntimeOptions = {
  container: HTMLElement;
  labelLayer: HTMLElement;
  dimensions: ViewportDimensions;
  onNodeClick: (node: GraphNode) => void;
  onEngineStop: () => void;
  /** Absent = free-Z 3D (default). */
  layoutMode?: GraphLayoutMode;
};

type PendingFit = { ms: number; padding: number };

type BloomPass = ReturnType<typeof bloom>;

/** Dark-canvas emphasis glow; zeroed on light backdrops (see syncBloom). */
const BLOOM_STRENGTH_DARK = 0.6;
/** Above this backdrop luminance, bloom would wash the whole frame white. */
const BLOOM_LIGHT_BACKDROP_LUMINANCE = 0.55;
/** Host Card surface (`bg-card`) — not page `--background`. */
const GRAPH_SURFACE_CSS = "var(--card)";

/**
 * Owns the three.js WebGPU scene for the graph page: renderer + bloom
 * pipeline, force simulation, instanced visuals, picking, and the HTML
 * label overlay. Everything imperative lives here; the React component
 * is a thin prop-sync shell around it.
 *
 * Default layout is free-Z 3D force + full orbit; ?layout=flat pins Z
 * and soft-clamps polar tilt for analysis-optimal 2.5D topology.
 */
export class GraphWebgpuRuntime {
  readonly controller: GraphViewController;

  private readonly scene = new Scene();
  private readonly rig: CameraRig;
  private readonly pipeline: RenderPipeline;
  private readonly bloomPass: BloomPass;
  private readonly sim: GraphSimulation;
  private readonly overlay: LabelOverlay;
  private readonly halo = new SelectionHalo();
  private readonly raycaster = new Raycaster();
  private readonly pointerNdc = new Vector2();
  private readonly backgroundColor = new Color();
  private readonly fog = new Fog(0x000000, 1000, 6000);
  private readonly tmp = new Vector3();
  // Rigged to the camera (not a fixed world position) so nodes always
  // show a lit near side regardless of orbit; ambient keeps the far
  // side above pure black so hue/emphasis colors stay legible there.
  private readonly ambientLight = new AmbientLight(0xffffff, 0.85);
  private readonly keyLight = new DirectionalLight(0xffffff, 0.5);
  private readonly layoutMode: GraphLayoutMode;

  private nodes: GraphSimNode[] = [];
  private nodeInstances: NodeInstances | null = null;
  private edgeSegments: EdgeSegments | null = null;
  private edgeParticles: EdgeParticles | null = null;
  private emphasis: NodeEmphasis = {
    selectedNodeId: null,
    matchedIds: new Set(),
    hoveredId: null,
  };
  private hoverAt: { x: number; y: number } | null = null;
  private pressedAt: { x: number; y: number } | null = null;
  private dims: ViewportDimensions;
  private didFirstFit = false;
  private settled = false;
  private pendingFit: PendingFit | null = null;

  static async create(
    options: GraphWebgpuRuntimeOptions,
  ): Promise<GraphWebgpuRuntime> {
    const renderer = new WebGPURenderer({ antialias: true });
    // Compiles for WebGPU or transparently falls back to WebGL2 —
    // "webgpu where available" per the scope decision.
    await renderer.init();
    return new GraphWebgpuRuntime(renderer, options);
  }

  private constructor(
    private readonly renderer: WebGPURenderer,
    private readonly options: GraphWebgpuRuntimeOptions,
  ) {
    this.dims = options.dimensions;
    this.layoutMode = options.layoutMode ?? "free";
    this.overlay = new LabelOverlay(options.labelLayer);
    this.rig = new CameraRig(
      renderer.domElement,
      options.dimensions.width / Math.max(options.dimensions.height, 1),
      this.layoutMode === "flat" ? "soft" : "free",
    );
    this.sim = new GraphSimulation(this.handleSettle);
    this.sim.setNumDimensions(this.numDimensions());
    this.scene.add(this.halo.sprite);
    this.scene.add(this.ambientLight);
    this.rig.camera.add(this.keyLight);
    // Camera must join the scene graph for its child light to be
    // picked up by the renderer's light traversal.
    this.scene.add(this.rig.camera);
    this.scene.fog = this.fog;
    const built = this.buildPipeline();
    this.pipeline = built.pipeline;
    this.bloomPass = built.bloomPass;
    this.controller = this.buildController();
    this.mount();
    this.refreshTheme();
    renderer.setAnimationLoop(this.frame);
  }

  private numDimensions(): SimNumDimensions {
    return this.layoutMode === "flat" ? 2 : 3;
  }

  private buildPipeline(): { pipeline: RenderPipeline; bloomPass: BloomPass } {
    const scenePass = pass(this.scene, this.rig.camera);
    const sceneColor = scenePass.getTextureNode("output");
    // Threshold sits above most resting chart-color luminance so
    // baseline nodes stay near-flat and glow reads as emphasis:
    // matches/selection get lerped well toward white by the emphasis
    // pass, crossing the threshold decisively.
    const bloomPass = bloom(sceneColor, BLOOM_STRENGTH_DARK, 0.4, 0.35);
    const pipeline = new RenderPipeline(this.renderer);
    pipeline.outputNode = addNodes(sceneColor, bloomPass);
    return { pipeline, bloomPass };
  }

  /**
   * Bloom is additive over the full scene pass — including
   * `scene.background`. Light ramps put a near-white backdrop through
   * the high-pass and wash every node out; kill strength there and keep
   * the dark-canvas emphasis glow otherwise.
   */
  private syncBloomToBackdrop(): void {
    const { r, g, b } = this.backgroundColor;
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const lightBackdrop = luminance > BLOOM_LIGHT_BACKDROP_LUMINANCE;
    this.bloomPass.strength.value = lightBackdrop ? 0 : BLOOM_STRENGTH_DARK;
  }

  private buildController(): GraphViewController {
    return {
      zoomIn: () => this.rig.zoomIn(),
      zoomOut: () => this.rig.zoomOut(),
      zoomToFit: (ms = 1000, padding = 50) => this.zoomToFit(ms, padding),
      centerOnNode: (node, ms = 1000) => this.centerOnNode(node, ms),
      // The loop never pauses (particles/damping are perpetual), so
      // there is nothing to resume; theme repaints call refreshTheme.
      resumeAnimation: () => {},
    };
  }

  private mount(): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(this.dims.width, this.dims.height);
    this.options.container.appendChild(this.renderer.domElement);
    const dom = this.renderer.domElement;
    dom.style.touchAction = "none";
    dom.addEventListener("pointerdown", this.handlePointerDown);
    dom.addEventListener("pointerup", this.handlePointerUp);
    dom.addEventListener("pointermove", this.handlePointerMove);
  }

  private readonly frame = (time: number): void => {
    const ticked = this.sim.tick();
    if (ticked) {
      this.nodeInstances?.updateTransforms();
      this.edgeSegments?.updatePositions();
      this.halo.sync();
    }
    this.edgeParticles?.update();
    this.processHover();
    this.rig.update(time);
    // Keeps the camera-rigged key light's world transform current even
    // on frames updateLabels skips (empty graph).
    this.rig.camera.updateMatrixWorld();
    this.updateLabels();
    this.pipeline.render();
  };

  setData(data: GraphForceGraphData): void {
    this.disposeVisuals();
    this.settled = false;
    this.didFirstFit = false;
    this.pendingFit = null;
    const nodes = data.nodes as GraphSimNode[];
    this.nodes = nodes;
    this.nodeInstances = new NodeInstances(nodes);
    this.edgeSegments = new EdgeSegments(data.links, {
      thickLines: this.layoutMode === "flat",
    });
    this.scene.add(this.nodeInstances.mesh, this.edgeSegments.group);
    this.edgeParticles = new EdgeParticles(this.edgeSegments.currentLinks());
    this.scene.add(this.edgeParticles.points);
    this.sim.setNumDimensions(this.numDimensions());
    this.sim.setData(nodes, data.links);
    this.applyEmphasis();
    this.nodeInstances.updateTransforms();
    this.edgeSegments.updatePositions();
  }

  setEmphasis(selectedNodeId: string | null, matchedIds: Set<string>): void {
    this.emphasis = { ...this.emphasis, selectedNodeId, matchedIds };
    this.applyEmphasis();
  }

  setSize(dims: ViewportDimensions): void {
    this.dims = dims;
    this.renderer.setSize(dims.width, dims.height);
    this.rig.setAspect(dims.width / Math.max(dims.height, 1));
  }

  refreshTheme(): void {
    clearGraphCanvasColorCache();
    clearThemeColorCache();
    setColorFromCss(this.backgroundColor, GRAPH_SURFACE_CSS);
    this.scene.background = this.backgroundColor;
    this.fog.color.copy(this.backgroundColor);
    this.syncBloomToBackdrop();
    this.edgeSegments?.refreshTheme();
    this.edgeParticles?.refreshTheme();
    this.halo.refreshTheme();
    this.applyEmphasis();
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    const dom = this.renderer.domElement;
    dom.removeEventListener("pointerdown", this.handlePointerDown);
    dom.removeEventListener("pointerup", this.handlePointerUp);
    dom.removeEventListener("pointermove", this.handlePointerMove);
    this.sim.stop();
    this.disposeVisuals();
    this.halo.dispose();
    this.overlay.dispose();
    this.rig.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
    dom.remove();
  }

  private disposeVisuals(): void {
    if (this.nodeInstances) {
      this.scene.remove(this.nodeInstances.mesh);
      this.nodeInstances.dispose();
      this.nodeInstances = null;
    }
    if (this.edgeSegments) {
      this.scene.remove(this.edgeSegments.group);
      this.edgeSegments.dispose();
      this.edgeSegments = null;
    }
    if (this.edgeParticles) {
      this.scene.remove(this.edgeParticles.points);
      this.edgeParticles.dispose();
      this.edgeParticles = null;
    }
  }

  private applyEmphasis(): void {
    this.applyNodeEmphasis();
    this.edgeSegments?.setSelection(this.emphasis.selectedNodeId);
    const selected = this.emphasis.selectedNodeId
      ? (this.nodes.find((n) => n.id === this.emphasis.selectedNodeId) ?? null)
      : null;
    this.halo.attach(selected);
  }

  private applyNodeEmphasis(): void {
    this.nodeInstances?.applyEmphasis(this.emphasis, GRAPH_SURFACE_CSS);
  }

  private readonly handleSettle = (): void => {
    this.settled = true;
    // First settle frames the whole graph unless the user already took
    // the camera; queued fits (focus/hops/isolated) always win.
    if (this.pendingFit) {
      const { ms, padding } = this.pendingFit;
      this.pendingFit = null;
      this.applyFit(ms, padding);
      this.didFirstFit = true;
    } else if (!this.didFirstFit && !this.rig.userInteracted) {
      this.didFirstFit = true;
      this.applyFit(800, 60);
    }
    this.options.onEngineStop();
  };

  private boundingSphere(): { center: Vector3; radius: number } | null {
    if (this.nodes.length === 0) return null;
    const center = new Vector3();
    for (const n of this.nodes) {
      center.add(this.tmp.set(n.x ?? 0, n.y ?? 0, n.z ?? 0));
    }
    center.divideScalar(this.nodes.length);
    let radius = 0;
    for (const n of this.nodes) {
      radius = Math.max(
        radius,
        center.distanceTo(this.tmp.set(n.x ?? 0, n.y ?? 0, n.z ?? 0)) +
          graphNodeRadius(n),
      );
    }
    return { center, radius };
  }

  private zoomToFit(ms: number, padding: number): void {
    if (!this.settled) {
      this.pendingFit = { ms, padding };
      return;
    }
    this.applyFit(ms, padding);
  }

  private applyFit(ms: number, padding: number): void {
    const sphere = this.boundingSphere();
    if (!sphere) return;
    // After settle a multi-node graph should have spread; skip framing an
    // origin pile (premature fit) but always frame a single node.
    if (this.nodes.length > 1 && !isSpreadEnoughForFit(sphere.radius)) {
      return;
    }
    this.rig.fitSphere(
      sphere.center,
      sphere.radius,
      ms,
      padding,
      this.dims.height,
    );
    // Depth cue: fog starts past the far side of the graph so nothing
    // in-frame vanishes, but distant clutter recedes into background.
    this.fog.near = sphere.radius * 2.5;
    this.fog.far = sphere.radius * 8;
  }

  private centerOnNode(node: GraphNode, ms: number): void {
    const sim = node as GraphSimNode;
    const center = new Vector3(sim.x ?? 0, sim.y ?? 0, sim.z ?? 0);
    this.rig.moveTo(center, Math.max(graphNodeRadius(node) * 14, 80), ms);
  }

  private pickNode(clientX: number, clientY: number): GraphSimNode | null {
    if (!this.nodeInstances) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.rig.camera);
    const hit = this.raycaster.intersectObject(
      this.nodeInstances.mesh,
      false,
    )[0];
    return hit?.instanceId === undefined
      ? null
      : (this.nodeInstances.nodeAt(hit.instanceId) ?? null);
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.pressedAt = { x: e.clientX, y: e.clientY };
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    const pressed = this.pressedAt;
    this.pressedAt = null;
    if (!pressed) return;
    const moved = Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y);
    if (moved > 5) return;
    const node = this.pickNode(e.clientX, e.clientY);
    if (node) this.options.onNodeClick(node);
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    this.hoverAt = { x: e.clientX, y: e.clientY };
  };

  /**
   * Raycasts at most once per frame, only when the pointer moved.
   * Recolors nodes only when the hovered id actually changes, so
   * holding still over one node doesn't rewrite the instance color
   * buffer every frame.
   */
  private processHover(): void {
    if (!this.hoverAt) return;
    const node = this.pickNode(this.hoverAt.x, this.hoverAt.y);
    this.hoverAt = null;
    this.renderer.domElement.style.cursor = node ? "pointer" : "grab";
    const hoveredId = node?.id ?? null;
    if (hoveredId === this.emphasis.hoveredId) return;
    this.emphasis = { ...this.emphasis, hoveredId };
    this.applyNodeEmphasis();
  }

  private updateLabels(): void {
    if (this.nodes.length === 0) {
      this.overlay.render([]);
      return;
    }
    const camera = this.rig.camera;
    camera.updateMatrixWorld();
    const halfFovTan = Math.tan(MathUtils.degToRad(camera.fov / 2));
    const candidates: LabelCandidate[] = [];
    for (const n of this.nodes) {
      this.tmp
        .set(n.x ?? 0, n.y ?? 0, n.z ?? 0)
        .applyMatrix4(camera.matrixWorldInverse);
      const viewDist = -this.tmp.z;
      if (viewDist <= camera.near) continue;
      this.tmp.applyMatrix4(camera.projectionMatrix);
      candidates.push({
        id: n.id,
        name: n.name,
        color: n.color,
        sx: ((this.tmp.x + 1) / 2) * this.dims.width,
        sy: ((1 - this.tmp.y) / 2) * this.dims.height,
        projRadius:
          (graphNodeRadius(n) / (viewDist * halfFovTan)) *
          (this.dims.height / 2),
        emphasized:
          n.id === this.emphasis.selectedNodeId ||
          n.id === this.emphasis.hoveredId ||
          this.emphasis.matchedIds.has(n.id),
      });
    }
    this.overlay.render(computeLabelLayout(candidates, this.dims));
  }
}
