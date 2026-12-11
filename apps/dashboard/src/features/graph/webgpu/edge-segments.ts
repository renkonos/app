import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  LineBasicMaterial,
  LineDashedNodeMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
} from "three/webgpu";
import { type GraphLink, linkEndpointId } from "../types";
import { clampedLinkWeight, MAX_LINK_WEIGHT } from "./link-weight";
import { simEndpointNode } from "./simulation";
import { setColorFromCss } from "./theme-colors";

type EdgeClass = "current" | "inferred" | "former";

type DashPattern = { size: number; gap: number };

/**
 * Dash parity with the 2D canvas: solid current relations, wide-dashed
 * inferred (CO_OCCURS), tight-dashed former facts — class no longer
 * rides on opacity alone, which fog and search-dimming also consume.
 * Per-vertex color carries the remaining channels: feedback weight
 * brightens toward --primary, low extraction confidence fades toward
 * the background.
 */
const EDGE_STYLE: Record<
  EdgeClass,
  { colorCss: string; opacity: number; dash: DashPattern | null }
> = {
  current: { colorCss: "var(--border)", opacity: 0.85, dash: null },
  inferred: {
    colorCss: "var(--border)",
    opacity: 0.55,
    dash: { size: 4, gap: 3 },
  },
  former: {
    colorCss: "var(--muted-foreground)",
    opacity: 0.35,
    dash: { size: 2, gap: 2 },
  },
};

const classOf = (link: GraphLink): EdgeClass =>
  link.former ? "former" : link.inferred ? "inferred" : "current";

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** World-unit half-width for 2.5D weight→thickness (baseline weight 1 → 0.55). */
const linkHalfWidth = (link: GraphLink): number =>
  Math.max(0.35, 0.55 * clampedLinkWeight(link));

export type EdgeSegmentsOptions = {
  /**
   * Draw edges as quads with weight-proportional width (honest 2.5D
   * channel). Thin LineSegments otherwise (3D free layout).
   */
  thickLines?: boolean;
};

type EdgeBatch = {
  links: GraphLink[];
  positions: Float32Array;
  colors: Float32Array;
  /** Distance along each segment (0 → length); dashed materials only. */
  lineDistances: Float32Array | null;
  geometry: BufferGeometry;
  material: LineBasicMaterial | LineDashedNodeMaterial | MeshBasicMaterial;
  thick: boolean;
};

function buildLineBatch(links: GraphLink[], edgeClass: EdgeClass): EdgeBatch {
  const style = EDGE_STYLE[edgeClass];
  const positions = new Float32Array(links.length * 6);
  const colors = new Float32Array(links.length * 6);
  const geometry = new BufferGeometry();
  const positionAttribute = new BufferAttribute(positions, 3);
  positionAttribute.setUsage(DynamicDrawUsage);
  geometry.setAttribute("position", positionAttribute);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  let lineDistances: Float32Array | null = null;
  if (style.dash) {
    lineDistances = new Float32Array(links.length * 2);
    const distanceAttribute = new BufferAttribute(lineDistances, 1);
    distanceAttribute.setUsage(DynamicDrawUsage);
    geometry.setAttribute("lineDistance", distanceAttribute);
  }
  const shared = {
    vertexColors: true,
    transparent: true,
    opacity: style.opacity,
    depthWrite: false,
  };
  const material = style.dash
    ? new LineDashedNodeMaterial({
        ...shared,
        dashSize: style.dash.size,
        gapSize: style.dash.gap,
      })
    : new LineBasicMaterial(shared);
  return {
    links,
    positions,
    colors,
    lineDistances,
    geometry,
    material,
    thick: false,
  };
}

function buildThickBatch(links: GraphLink[], edgeClass: EdgeClass): EdgeBatch {
  const style = EDGE_STYLE[edgeClass];
  // 4 verts per edge × 3 components; indexed as two triangles.
  const positions = new Float32Array(links.length * 12);
  const colors = new Float32Array(links.length * 12);
  const indices = new Uint32Array(links.length * 6);
  for (let i = 0; i < links.length; i++) {
    const v = i * 4;
    indices[i * 6] = v;
    indices[i * 6 + 1] = v + 1;
    indices[i * 6 + 2] = v + 2;
    indices[i * 6 + 3] = v + 1;
    indices[i * 6 + 4] = v + 3;
    indices[i * 6 + 5] = v + 2;
  }
  const geometry = new BufferGeometry();
  const positionAttribute = new BufferAttribute(positions, 3);
  positionAttribute.setUsage(DynamicDrawUsage);
  geometry.setAttribute("position", positionAttribute);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  const material = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: style.opacity,
    depthWrite: false,
    toneMapped: false,
    // Quads live in the XY plane; soft orbit / z-flip would otherwise
    // cull the back face and edges read as black voids.
    side: DoubleSide,
  });
  return {
    links,
    positions,
    colors,
    lineDistances: null,
    geometry,
    material,
    thick: true,
  };
}

function writeThickQuad(
  positions: Float32Array,
  edgeIndex: number,
  sx: number,
  sy: number,
  sz: number,
  tx: number,
  ty: number,
  tz: number,
  halfWidth: number,
): void {
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.hypot(dx, dy) || 1;
  const px = (-dy / len) * halfWidth;
  const py = (dx / len) * halfWidth;
  const base = edgeIndex * 12;
  // v0 s+perp, v1 s-perp, v2 t+perp, v3 t-perp
  positions[base] = sx + px;
  positions[base + 1] = sy + py;
  positions[base + 2] = sz;
  positions[base + 3] = sx - px;
  positions[base + 4] = sy - py;
  positions[base + 5] = sz;
  positions[base + 6] = tx + px;
  positions[base + 7] = ty + py;
  positions[base + 8] = tz;
  positions[base + 9] = tx - px;
  positions[base + 10] = ty - py;
  positions[base + 11] = tz;
}

export class EdgeSegments {
  readonly group = new Group();
  private readonly batches: Partial<Record<EdgeClass, EdgeBatch>> = {};
  private readonly base = new Color();
  private readonly accent = new Color();
  private readonly fade = new Color();
  private readonly edgeColor = new Color();
  private selectedNodeId: string | null = null;
  private readonly thickLines: boolean;

  constructor(links: GraphLink[], options: EdgeSegmentsOptions = {}) {
    this.thickLines = options.thickLines === true;
    const byClass = new Map<EdgeClass, GraphLink[]>();
    for (const link of links) {
      const edgeClass = classOf(link);
      const bucket = byClass.get(edgeClass);
      if (bucket) bucket.push(link);
      else byClass.set(edgeClass, [link]);
    }
    for (const [edgeClass, classLinks] of byClass) {
      const batch = this.thickLines
        ? buildThickBatch(classLinks, edgeClass)
        : buildLineBatch(classLinks, edgeClass);
      this.batches[edgeClass] = batch;
      if (batch.thick) {
        const mesh = new Mesh(batch.geometry, batch.material);
        mesh.frustumCulled = false;
        this.group.add(mesh);
      } else {
        const line = new LineSegments(batch.geometry, batch.material);
        line.frustumCulled = false;
        this.group.add(line);
      }
    }
    this.refreshTheme();
  }

  /** Current-relation links, for the particle layer. */
  currentLinks(): GraphLink[] {
    return this.batches.current?.links ?? [];
  }

  updatePositions(): void {
    for (const batch of Object.values(this.batches)) {
      const { links, positions, lineDistances, geometry, thick } = batch;
      for (let i = 0; i < links.length; i++) {
        const s = simEndpointNode(links[i].source);
        const t = simEndpointNode(links[i].target);
        const sx = s?.x ?? 0;
        const sy = s?.y ?? 0;
        const sz = s?.z ?? 0;
        const tx = t?.x ?? 0;
        const ty = t?.y ?? 0;
        const tz = t?.z ?? 0;
        if (thick) {
          writeThickQuad(
            positions,
            i,
            sx,
            sy,
            sz,
            tx,
            ty,
            tz,
            linkHalfWidth(links[i]),
          );
        } else {
          positions[i * 6] = sx;
          positions[i * 6 + 1] = sy;
          positions[i * 6 + 2] = sz;
          positions[i * 6 + 3] = tx;
          positions[i * 6 + 4] = ty;
          positions[i * 6 + 5] = tz;
          if (lineDistances) {
            lineDistances[i * 2] = 0;
            lineDistances[i * 2 + 1] = Math.hypot(tx - sx, ty - sy, tz - sz);
          }
        }
      }
      geometry.getAttribute("position").needsUpdate = true;
      if (lineDistances) {
        geometry.getAttribute("lineDistance").needsUpdate = true;
      }
    }
  }

  refreshTheme(): void {
    setColorFromCss(this.accent, "var(--primary)");
    setColorFromCss(this.fade, "var(--card)");
    this.recolorAllBatches();
  }

  /**
   * Highlights edges incident to the selected node, same accent used
   * for feedback-strengthened weight, so "what is this connected to"
   * reads immediately instead of only through the node halo. No-ops
   * when the selection hasn't actually changed.
   */
  setSelection(selectedNodeId: string | null): void {
    if (selectedNodeId === this.selectedNodeId) return;
    this.selectedNodeId = selectedNodeId;
    this.recolorAllBatches();
  }

  private recolorAllBatches(): void {
    for (const edgeClass of ["current", "inferred", "former"] as const) {
      const batch = this.batches[edgeClass];
      if (!batch) continue;
      setColorFromCss(this.base, EDGE_STYLE[edgeClass].colorCss);
      this.writeBatchColors(batch);
    }
  }

  private touchesSelection(link: GraphLink): boolean {
    return (
      linkEndpointId(link.source) === this.selectedNodeId ||
      linkEndpointId(link.target) === this.selectedNodeId
    );
  }

  /**
   * Weight above the baseline 1 pulls the edge toward the accent so
   * feedback-strengthened relations read brighter; weight below fades
   * it. Confidence under 1 fades toward the background, so shaky
   * extractions recede the way fog pushes distant edges back. Edges
   * touching the current selection get the same accent pulled harder,
   * on top of whatever weight/confidence already did.
   *
   * In thick (2.5D) mode weight is primarily width; brightness still
   * reinforces but does less of the encoding work.
   */
  private writeBatchColors(batch: EdgeBatch): void {
    const { links, colors, geometry, thick } = batch;
    const compsPerEdge = thick ? 12 : 6;
    for (let i = 0; i < links.length; i++) {
      this.edgeColor.copy(this.base);
      const w = clampedLinkWeight(links[i]);
      // Brightness encoding is secondary when width carries weight.
      const brightScale = thick ? 0.35 : 1;
      if (w > 1) {
        this.edgeColor.lerp(
          this.accent,
          ((w - 1) / (MAX_LINK_WEIGHT - 1)) * 0.8 * brightScale,
        );
      } else if (w < 1) {
        this.edgeColor.lerp(this.fade, (1 - w) * brightScale);
      }
      const c = clamp01(links[i].confidence ?? 1);
      if (c < 1) this.edgeColor.lerp(this.fade, (1 - c) * 0.6);
      if (this.selectedNodeId && this.touchesSelection(links[i])) {
        this.edgeColor.lerp(this.accent, 0.7);
      }
      const base = i * compsPerEdge;
      const vertCount = thick ? 4 : 2;
      for (let v = 0; v < vertCount; v++) {
        colors[base + v * 3] = this.edgeColor.r;
        colors[base + v * 3 + 1] = this.edgeColor.g;
        colors[base + v * 3 + 2] = this.edgeColor.b;
      }
    }
    geometry.getAttribute("color").needsUpdate = true;
  }

  dispose(): void {
    for (const batch of Object.values(this.batches)) {
      batch.geometry.dispose();
      batch.material.dispose();
    }
  }
}
