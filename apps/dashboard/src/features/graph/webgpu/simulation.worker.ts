import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
} from "d3-force-3d";
import { pinFlatZ, unflattenIfCoplanar } from "./layout-dimensions";
import type {
  SimWorkerInit,
  SimWorkerLinkSpec,
  SimWorkerResponse,
  SimWorkerSeed,
} from "./simulation-protocol";

/** Parity with the 2D canvas: cooldownTicks=100, d3VelocityDecay=0.3. */
const COOLDOWN_TICKS = 100;
/** Free-Z layouts keep the historical charge. */
const CHARGE_STRENGTH_3D = -80;
/**
 * Flat layouts need more spread — nodes compete on one plane, so a
 * stronger charge + collide pad keeps hubs from burying neighbors.
 */
const CHARGE_STRENGTH_FLAT = -120;
const COLLIDE_PAD_FLAT = 2.5;
/**
 * Target one tick per frame. When a tick overruns at large node counts
 * the interval degrades to back-to-back ticks — the layout unfolds
 * slower but the main thread never feels it.
 */
const TICK_INTERVAL_MS = 16;

const scope = self as unknown as {
  postMessage(message: SimWorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<SimWorkerInit>) => void) | null;
};

let interval: ReturnType<typeof setInterval> | null = null;

function stopLoop(): void {
  if (interval !== null) clearInterval(interval);
  interval = null;
}

function snapshot(nodes: SimWorkerSeed[]): Float32Array {
  const positions = new Float32Array(nodes.length * 3);
  for (let i = 0; i < nodes.length; i++) {
    positions[i * 3] = nodes[i].x ?? 0;
    positions[i * 3 + 1] = nodes[i].y ?? 0;
    positions[i * 3 + 2] = nodes[i].z ?? 0;
  }
  return positions;
}

scope.onmessage = (event) => {
  const { generation, nodes, links, numDimensions } = event.data;
  stopLoop();
  // 2 → pin Z (honest size). 3 → kick off a prior flat cloud so charge
  // has a Z component (coplanar seeds stay trapped in XY forever).
  if (numDimensions === 2) pinFlatZ(nodes);
  else unflattenIfCoplanar(nodes);
  const charge =
    numDimensions === 2 ? CHARGE_STRENGTH_FLAT : CHARGE_STRENGTH_3D;
  const collidePad = numDimensions === 2 ? COLLIDE_PAD_FLAT : 0;
  const sim = forceSimulation<SimWorkerSeed>(nodes, numDimensions)
    .force("charge", forceManyBody().strength(charge))
    .force(
      "center",
      numDimensions === 2 ? forceCenter(0, 0) : forceCenter(0, 0, 0),
    )
    .force(
      "collide",
      forceCollide<SimWorkerSeed>((n) => n.radius + collidePad),
    )
    .force(
      "link",
      forceLink<SimWorkerSeed, SimWorkerLinkSpec>(links).distance(
        (l) => l.distance,
      ),
    )
    .velocityDecay(0.3)
    .stop();

  let ticksLeft = COOLDOWN_TICKS;
  interval = setInterval(() => {
    sim.tick();
    if (numDimensions === 2) pinFlatZ(nodes);
    ticksLeft -= 1;
    const positions = snapshot(nodes);
    scope.postMessage({ type: "positions", generation, positions }, [
      positions.buffer,
    ]);
    if (ticksLeft <= 0) {
      stopLoop();
      scope.postMessage({ type: "settled", generation });
    }
  }, TICK_INTERVAL_MS);
};
