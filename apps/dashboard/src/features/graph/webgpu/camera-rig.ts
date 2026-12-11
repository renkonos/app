import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { MathUtils, PerspectiveCamera, type Vector3 } from "three/webgpu";

type Tween = {
  startedAt: number;
  duration: number;
  apply: (k: number) => void;
};

const easeInOutCubic = (k: number): number =>
  k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;

/**
 * Soft polar clamp for flat force layouts: full yaw/pan/zoom drag, but
 * tilt stays within ±SOFT_TILT of the equator so degree→size doesn't
 * collapse when the plane goes edge-on.
 */
const SOFT_TILT_RAD = Math.PI / 5; // ~36°
const EQUATOR = Math.PI / 2;

export type CameraOrbitMode = "soft" | "free";

/**
 * Perspective camera + orbit controls plus the small tween engine the
 * HUD verbs (zoom in/out, fit, center-on-node) run through. Any manual
 * orbit/pan cancels in-flight tweens so the camera never fights the
 * user; `prefers-reduced-motion` collapses tween durations to a jump.
 */
export class CameraRig {
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  /** Set on first manual orbit/pan/zoom — gates the auto-fit on settle. */
  userInteracted = false;

  private tweens: Tween[] = [];
  private readonly reducedMotion: boolean;

  constructor(
    dom: HTMLElement,
    aspect: number,
    orbitMode: CameraOrbitMode = "free",
  ) {
    this.camera = new PerspectiveCamera(50, aspect, 1, 50_000);
    // Slight elevation above the XY plane so Lambert key lighting reads
    // spheres as spheres on cold start (dead-on +Z flattens the cue).
    this.camera.position.set(0, 140, 560);
    this.controls = new OrbitControls(this.camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.addEventListener("start", () => {
      this.userInteracted = true;
      this.tweens = [];
    });
    this.reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    this.setOrbitMode(orbitMode);
  }

  setOrbitMode(mode: CameraOrbitMode): void {
    if (mode === "soft") {
      this.controls.minPolarAngle = EQUATOR - SOFT_TILT_RAD;
      this.controls.maxPolarAngle = EQUATOR + SOFT_TILT_RAD;
    } else {
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = Math.PI;
    }
    this.controls.update();
  }

  get distance(): number {
    return this.camera.position.distanceTo(this.controls.target);
  }

  /** Run pending tweens + control damping; call once per frame. */
  update(now: number): void {
    this.tweens = this.tweens.filter((tween) => {
      const k =
        tween.duration <= 0
          ? 1
          : Math.min(1, (now - tween.startedAt) / tween.duration);
      tween.apply(easeInOutCubic(k));
      return k < 1;
    });
    this.controls.update();
  }

  /**
   * Glide the orbit target to `center` and the camera to `dist` away
   * along its current view direction — every HUD verb reduces to this.
   */
  moveTo(center: Vector3, dist: number, ms: number): void {
    const fromTarget = this.controls.target.clone();
    const fromPos = this.camera.position.clone();
    const dir = fromPos.clone().sub(fromTarget);
    if (dir.lengthSq() < 1e-8) {
      // Prefer the elevated default view direction over dead-on +Z.
      dir.set(0, 0.24, 1).normalize();
    } else {
      dir.normalize();
    }
    const toPos = center.clone().addScaledVector(dir, dist);
    this.tweens.push({
      startedAt: performance.now(),
      duration: this.reducedMotion ? 0 : ms,
      apply: (k) => {
        this.controls.target.lerpVectors(fromTarget, center, k);
        this.camera.position.lerpVectors(fromPos, toPos, k);
      },
    });
  }

  zoomIn(): void {
    this.moveTo(this.controls.target.clone(), this.distance * 0.55, 600);
  }

  zoomOut(): void {
    this.moveTo(this.controls.target.clone(), this.distance * 1.8, 600);
  }

  /** Frame a bounding sphere; padding in px scales against viewport height. */
  fitSphere(
    center: Vector3,
    radius: number,
    ms: number,
    paddingPx: number,
    viewportHeight: number,
  ): void {
    const halfFov = MathUtils.degToRad(this.camera.fov / 2);
    const padFactor = 1 + (2 * paddingPx) / Math.max(viewportHeight, 1);
    const dist = Math.max(
      (Math.max(radius, 1) / Math.tan(halfFov)) * padFactor,
      20,
    );
    this.moveTo(center, dist, ms);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.controls.dispose();
  }
}
