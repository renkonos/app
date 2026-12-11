import { KOIS, type KoiWake, koiPoses, koiWakes } from "./koi";

const STILL_WAKE: KoiWake = { head: [0, 0], velocity: [0, 0], depth: 1 };
const NO_WAKES: readonly KoiWake[] = KOIS.map(() => STILL_WAKE);

import {
  ADVECT_MAP_FRAGMENT,
  ADVECT_VELOCITY_FRAGMENT,
  DIVERGENCE_FRAGMENT,
  FORCE_FRAGMENT,
  FULLSCREEN_VERTEX,
  NEBULA_FRAGMENT,
  PRESSURE_FRAGMENT,
  PRINT_FRAGMENT,
  PROJECT_FRAGMENT,
  PULSE_COUNT,
} from "./shaders";

/**
 * Everything tunable. Positions are in plate uv (0 to 1 each way, y up);
 * lengths are in plate heights, so a plate twice as wide as it is tall runs
 * from 0 to 2 across.
 */
export type MarblingSettings = {
  readonly grid: number; // fluid cells up the plate's height
  readonly step: number; // fixed simulation step, seconds
  readonly maxSteps: number; // most steps caught up in one frame
  readonly solve: number; // pressure iterations
  readonly warm: number; // steps run before the first frame, so it opens already folding
  readonly stillWarm: number; // steps run for the one still frame under reduced motion
  readonly sun: readonly [number, number]; // where the rings come from, in uv
  readonly sunRadius: number;
  readonly showSun: boolean; // draw the split circle (off when something else stands over it)
  readonly wavelength: number; // width of one ring as it leaves the sun
  readonly rate: number; // rings the sun gives off each second
  readonly wedges: number; // even, so the checker meets itself across the seam
  readonly turn: number; // how fast the wedges turn, radians a second
  readonly relax: number; // how fast the folds heal back toward rest, per second
  readonly idle: number; // strength of the slow vortices
  readonly damping: number; // how fast the flow dies away, per second
  readonly splatRadius: number;
  readonly splatGain: number; // share of the pointer's speed handed to the paint
  readonly line: number; // keyline width, CSS pixels
  readonly hatch: number; // hatching pitch, CSS pixels
  readonly halo: number; // paper gap round the sun, CSS pixels
  readonly print: "plate" | "nebula" | "ripples" | "water"; // flat inked plates, the avatar's soft night sky, bare ring keylines, or a lit pond seen from above
  readonly decay: number; // water only: how far out the swell flattens, plate heights
  readonly koi: boolean; // water only: koi swim under the surface
  readonly wake: number; // how strongly the koi drags the surface, 0 for none
};

export const MARBLING_DEFAULTS: MarblingSettings = {
  grid: 160,
  step: 1 / 60,
  maxSteps: 3,
  solve: 20,
  warm: 90,
  stillWarm: 420,
  sun: [0.4, 0.56],
  sunRadius: 0.1,
  showSun: true,
  wavelength: 0.07,
  rate: 0.32,
  wedges: 8,
  turn: 0.015,
  relax: 0.14,
  idle: 0.018,
  damping: 0.9,
  splatRadius: 0.07,
  splatGain: 0.9,
  line: 1.5,
  hatch: 6,
  halo: 6,
  print: "plate",
  decay: 0.2,
  koi: false,
  wake: 0.6,
};

export type Rgb = readonly [number, number, number];

/** The theme's Bauhaus form; the sun takes its shape and the rings follow. */
export type Form = "circle" | "square" | "triangle";

type Weights = readonly [number, number, number];

/** A direction in plate uv (y up). */
export type Toward = readonly [number, number];

/** How tightly an aimed ring keeps to its side of the rim. */
const PULSE_FOCUS = 4;

const aimOf = (toward: Toward | undefined, aspect: number): Weights => {
  const x = (toward?.[0] ?? 0) * aspect;
  const y = toward?.[1] ?? 0;
  const len = Math.hypot(x, y);
  return len > 0 ? [x / len, y / len, PULSE_FOCUS] : [0, 0, 0];
};

const FORM_WEIGHTS: Record<Form, Weights> = {
  circle: [1, 0, 0],
  square: [0, 1, 0],
  triangle: [0, 0, 1],
};

/** How long a theme switch takes to re-shape the rings, ms. */
const MORPH = 1000;

/**
 * Warm-up steps run per animation frame. Each step is ~25 passes, so the
 * warm-up is spread over frames instead of blocking the main thread at load.
 */
const WARM_CHUNK = 8;

const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

export type Inks = {
  readonly paper: Rgb;
  readonly ink: Rgb;
  readonly accent: Rgb;
  readonly marigold: Rgb;
};

export type MarblingOptions = {
  /** Draw one finished frame and never animate (reduced motion). */
  readonly still: boolean;
  /** The plate's width over its height. */
  readonly aspect: number;
  readonly settings?: Partial<MarblingSettings>;
  /** The sun's shape to start with; circle when left out. */
  readonly form?: Form;
  /** Called after every printed frame with the plate's clock, seconds. */
  readonly onFrame?: (time: number) => void;
};

export type Marbling = {
  setInks: (inks: Inks) => void;
  /** Re-shapes the sun and its rings, morphing while the plate runs. */
  setForm: (form: Form) => void;
  /** Pointer at a plate position in uv. Strokes stir the paint. */
  stir: (x: number, y: number) => void;
  release: () => void;
  /**
   * Knocks a ring loose from the sun's rim, centred at a plate position in
   * uv, strength 0 to 1; aimed `toward` a side, it leaves as an arc from
   * there. Water prints only; ignored when still.
   */
  pulse: (x: number, y: number, strength: number, toward?: Toward) => void;
  /** Settles the rings in flight; pulses after this start a fresh set. */
  clear: () => void;
  resize: (
    cssWidth: number,
    cssHeight: number,
    devicePixelRatio: number,
  ) => void;
  /** Starts or stops the frame loop; stopped plates hold their last frame. */
  setRunning: (running: boolean) => void;
  /** Settles once the warm-up steps have run and the first frame is printed. */
  readonly warmed: Promise<void>;
  dispose: () => void;
};

type Target = {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
};

type Pair = { read: Target; write: Target };

type Program = {
  readonly program: WebGLProgram;
  readonly uniforms: ReadonlyMap<string, WebGLUniformLocation>;
};

type PointerState = {
  x: number;
  y: number;
  dx: number;
  dy: number;
  down: boolean;
};

type Size = { readonly width: number; readonly height: number };

const compile = (
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader => {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("marbling: no shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`marbling: ${gl.getShaderInfoLog(shader) ?? "compile"}`);
  }
  return shader;
};

const link = (gl: WebGL2RenderingContext, fragment: string): Program => {
  const program = gl.createProgram();
  const shaders = [
    compile(gl, gl.VERTEX_SHADER, FULLSCREEN_VERTEX),
    compile(gl, gl.FRAGMENT_SHADER, fragment),
  ];
  for (const shader of shaders) gl.attachShader(program, shader);
  gl.linkProgram(program);
  for (const shader of shaders) gl.deleteShader(shader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`marbling: ${gl.getProgramInfoLog(program) ?? "link"}`);
  }
  const uniforms = new Map<string, WebGLUniformLocation>();
  const count: number = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i += 1) {
    const info = gl.getActiveUniform(program, i);
    const location = info && gl.getUniformLocation(program, info.name);
    if (info && location) uniforms.set(info.name, location);
  }
  return { program, uniforms };
};

const makeTarget = (
  gl: WebGL2RenderingContext,
  size: Size,
  internal: number,
  format: number,
  data: Float32Array | null,
): Target => {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    internal,
    size.width,
    size.height,
    0,
    format,
    gl.FLOAT,
    data,
  );
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0,
  );
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error("marbling: float targets unsupported");
  }
  return { texture, framebuffer };
};

/** The reference map at rest: every drop where it started. */
const restingMap = ({ width, height }: Size): Float32Array => {
  const data = new Float32Array(width * height * 2);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 2;
      data[i] = (x + 0.5) / width;
      data[i + 1] = (y + 0.5) / height;
    }
  }
  return data;
};

/**
 * Starts the marbling on a canvas. Throws when the browser cannot run it
 * (no WebGL2, no float render targets); the caller keeps its still print.
 */
export const createMarbling = (
  canvas: HTMLCanvasElement,
  inks: Inks,
  options: MarblingOptions,
): Marbling => {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error("marbling: no WebGL2");
  if (!gl.getExtension("EXT_color_buffer_float")) {
    throw new Error("marbling: no float render targets");
  }

  const s: MarblingSettings = { ...MARBLING_DEFAULTS, ...options.settings };
  const aspect = options.aspect;
  // Square cells: as many across as the plate's shape asks for.
  const grid: Size = {
    width: Math.max(8, Math.round(s.grid * aspect)),
    height: s.grid,
  };
  const cell = 1 / grid.height;
  const sun = [s.sun[0] * aspect, s.sun[1]] as const;
  const programs = {
    force: link(gl, FORCE_FRAGMENT),
    advectVelocity: link(gl, ADVECT_VELOCITY_FRAGMENT),
    advectMap: link(gl, ADVECT_MAP_FRAGMENT),
    divergence: link(gl, DIVERGENCE_FRAGMENT),
    pressure: link(gl, PRESSURE_FRAGMENT),
    project: link(gl, PROJECT_FRAGMENT),
    print: link(gl, s.print === "nebula" ? NEBULA_FRAGMENT : PRINT_FRAGMENT),
  };
  const pair = (
    internal: number,
    format: number,
    data: Float32Array | null,
  ): Pair => ({
    read: makeTarget(gl, grid, internal, format, data),
    write: makeTarget(gl, grid, internal, format, data),
  });
  // The reference map wants full floats, but they only filter where the
  // extension is there; half floats always filter and still resolve a ring.
  const mapFormat = gl.getExtension("OES_texture_float_linear")
    ? gl.RG32F
    : gl.RG16F;
  const velocity = pair(gl.RG16F, gl.RG, null);
  const map = pair(mapFormat, gl.RG, restingMap(grid));
  const pressure = pair(gl.R16F, gl.RED, null);
  const divergence = makeTarget(gl, grid, gl.R16F, gl.RED, null);

  const swap = (p: Pair) => {
    const read = p.read;
    p.read = p.write;
    p.write = read;
  };

  let current = inks;
  // The form shown, and the morph toward the next one (start 0: settled).
  let shape: Weights = FORM_WEIGHTS[options.form ?? "circle"];
  let morph = { from: shape, to: shape, start: 0 };
  let time = 0;
  let pixels: Size = { width: canvas.width, height: canvas.height };
  let ratio = 1;
  let running = false;
  let frame = 0;
  let last = 0;
  let carry = 0;
  const pointer: PointerState = { x: 0, y: 0, dx: 0, dy: 0, down: false };
  // xy centre, z start time, w strength; written round-robin, oldest first out.
  const pulses = new Float32Array(PULSE_COUNT * 4);
  const aims = new Float32Array(PULSE_COUNT * 4);
  let nextPulse = 0;
  let cleared = -1;

  const pass = (p: Program, target: Target | null, size: Size) => {
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook.
    gl.useProgram(p.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
    gl.viewport(0, 0, size.width, size.height);
    set1(p, "uAspect", aspect);
    set3(p, "uForm", ...shape);
  };
  const bind = (p: Program, name: string, unit: number, target: Target) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    const at = p.uniforms.get(name);
    if (at) gl.uniform1i(at, unit);
  };
  const set1 = (p: Program, name: string, value: number) => {
    const at = p.uniforms.get(name);
    if (at) gl.uniform1f(at, value);
  };
  const set2 = (p: Program, name: string, x: number, y: number) => {
    const at = p.uniforms.get(name);
    if (at) gl.uniform2f(at, x, y);
  };
  const set3 = (p: Program, name: string, x: number, y: number, z: number) => {
    const at = p.uniforms.get(name);
    if (at) gl.uniform3f(at, x, y, z);
  };
  const set2v = (p: Program, name: string, values: Float32Array) => {
    const at = p.uniforms.get(`${name}[0]`);
    if (at) gl.uniform2fv(at, values);
  };
  const set4v = (p: Program, name: string, values: Float32Array) => {
    const at = p.uniforms.get(`${name}[0]`);
    if (at) gl.uniform4fv(at, values);
  };
  const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
  const stepUv = [1 / grid.width, 1 / grid.height] as const;
  const koi = s.koi && s.print === "water";
  const wakeRadius = 0.03;

  const stirStep = (dt: number) => {
    const force = programs.force;
    pass(force, velocity.write, grid);
    bind(force, "uVelocity", 0, velocity.read);
    set1(force, "uDt", dt);
    set1(force, "uTime", time);
    set2(force, "uSun", sun[0], sun[1]);
    set1(force, "uSunRadius", s.sunRadius);
    set1(force, "uIdle", s.idle);
    set1(force, "uDamping", s.damping);
    set3(force, "uSplat", pointer.x, pointer.y, s.splatRadius);
    set2(force, "uSplatFrom", pointer.x - pointer.dx, pointer.y - pointer.dy);
    // The stroke since the last step, as a velocity: it pushes the paint the way the pointer went.
    set2(
      force,
      "uSplatForce",
      (pointer.dx * s.splatGain) / dt,
      (pointer.dy * s.splatGain) / dt,
    );
    pointer.dx = 0;
    pointer.dy = 0;
    // No koi: zero strength, so the wake is skipped.
    const swimmers = koi ? koiWakes(time, sun) : NO_WAKES;
    set4v(
      force,
      "uWake",
      Float32Array.from(
        swimmers.flatMap(({ head, depth }) => [
          ...head,
          wakeRadius,
          koi ? s.wake * (1 - depth) : 0,
        ]),
      ),
    );
    set2v(
      force,
      "uWakeVelocity",
      Float32Array.from(swimmers.flatMap(({ velocity }) => velocity)),
    );
    draw();
    swap(velocity);

    const advect = programs.advectVelocity;
    pass(advect, velocity.write, grid);
    bind(advect, "uVelocity", 0, velocity.read);
    set1(advect, "uDt", dt);
    draw();
    swap(velocity);
  };

  const projectStep = () => {
    const div = programs.divergence;
    pass(div, divergence, grid);
    bind(div, "uVelocity", 0, velocity.read);
    set2(div, "uStep", stepUv[0], stepUv[1]);
    draw();

    const solve = programs.pressure;
    for (let i = 0; i < s.solve; i += 1) {
      pass(solve, pressure.write, grid);
      bind(solve, "uPressure", 0, pressure.read);
      bind(solve, "uDivergence", 1, divergence);
      set2(solve, "uStep", stepUv[0], stepUv[1]);
      set1(solve, "uCell", cell);
      draw();
      swap(pressure);
    }

    const project = programs.project;
    pass(project, velocity.write, grid);
    bind(project, "uPressure", 0, pressure.read);
    bind(project, "uVelocity", 1, velocity.read);
    set2(project, "uStep", stepUv[0], stepUv[1]);
    set1(project, "uCell", cell);
    draw();
    swap(velocity);
  };

  const carryStep = (dt: number) => {
    const carryMap = programs.advectMap;
    pass(carryMap, map.write, grid);
    bind(carryMap, "uVelocity", 0, velocity.read);
    bind(carryMap, "uMap", 1, map.read);
    set1(carryMap, "uDt", dt);
    set1(carryMap, "uRelax", s.relax);
    set2(carryMap, "uSun", sun[0], sun[1]);
    set1(carryMap, "uSunRadius", s.sunRadius);
    draw();
    swap(map);
  };

  const simulate = (dt: number) => {
    stirStep(dt);
    projectStep();
    carryStep(dt);
    time += dt;
  };

  const print = () => {
    const p = programs.print;
    pass(p, null, pixels);
    bind(p, "uMap", 0, map.read);
    set1(p, "uTime", time);
    set2(p, "uSun", sun[0], sun[1]);
    set1(p, "uSunRadius", s.sunRadius);
    set1(p, "uShowSun", s.showSun ? 1 : 0);
    set1(p, "uRipples", s.print === "ripples" ? 1 : 0);
    set1(p, "uWater", s.print === "water" ? 1 : 0);
    set1(p, "uDecay", s.decay);
    set1(p, "uWavelength", s.wavelength);
    set1(p, "uRate", s.rate);
    set1(p, "uWedges", s.wedges);
    set1(p, "uTurn", s.turn);
    set1(p, "uPixels", pixels.height);
    set1(p, "uRatio", ratio);
    set1(p, "uLine", s.line * ratio);
    set1(p, "uHatch", Math.round(s.hatch * ratio));
    set1(p, "uHalo", s.halo * ratio);
    set3(p, "uPaper", ...current.paper);
    set3(p, "uInk", ...current.ink);
    set3(p, "uAccent", ...current.accent);
    set3(p, "uMarigold", ...current.marigold);
    set4v(p, "uPulses", pulses);
    set4v(p, "uPulseAims", aims);
    set1(p, "uCleared", cleared);
    set1(p, "uKoiOn", koi ? 1 : 0);
    if (koi) {
      const poses = koiPoses(time, sun);
      set2v(
        p,
        "uKoi",
        Float32Array.from(poses.flatMap(({ spine }) => [...spine])),
      );
      set4v(
        p,
        "uKoiTrim",
        Float32Array.from(
          poses.flatMap((pose) => [
            pose.depth,
            pose.flare,
            pose.size,
            pose.kind === "kohaku" ? 1 : 0,
          ]),
        ),
      );
      set2v(p, "uKoiFin", Float32Array.from(poses.flatMap(({ fin }) => fin)));
    }
    draw();
    options.onFrame?.(time);
  };

  const tick = (now: number) => {
    frame = 0;
    if (!running) return;
    if (morph.start !== 0) {
      const k = easeInOut(Math.min((now - morph.start) / MORPH, 1));
      const { from, to } = morph;
      const lerp = (i: 0 | 1 | 2) => from[i] + (to[i] - from[i]) * k;
      shape = [lerp(0), lerp(1), lerp(2)];
      if (k === 1) morph = { from: to, to, start: 0 };
    }
    const elapsed = last === 0 ? s.step : Math.min((now - last) / 1000, 0.1);
    last = now;
    carry = Math.min(carry + elapsed, s.step * s.maxSteps);
    while (carry >= s.step) {
      simulate(s.step);
      carry -= s.step;
    }
    print();
    frame = requestAnimationFrame(tick);
  };

  const start = () => {
    last = 0;
    frame = requestAnimationFrame(tick);
  };

  let warmLeft = options.still ? s.stillWarm : s.warm;
  let warmFrame = 0;
  let disposed = false;
  const warmed = new Promise<void>((resolve) => {
    const warm = () => {
      warmFrame = 0;
      if (disposed) return;
      const n = Math.min(WARM_CHUNK, warmLeft);
      for (let i = 0; i < n; i += 1) simulate(s.step);
      warmLeft -= n;
      if (warmLeft > 0) {
        warmFrame = requestAnimationFrame(warm);
        return;
      }
      print();
      resolve();
      if (running) start();
    };
    warm();
  });

  return {
    warmed,
    setInks: (next) => {
      current = next;
      print();
    },
    setForm: (form) => {
      const to = FORM_WEIGHTS[form];
      if (running) {
        // Morph from wherever the shape is now, even mid-morph.
        morph = { from: shape, to, start: performance.now() };
        return;
      }
      // Still or paused: settle straight away, and refresh the held frame.
      shape = to;
      morph = { from: to, to, start: 0 };
      print();
    },
    stir: (x, y) => {
      if (options.still) return;
      const px = x * aspect;
      if (pointer.down) {
        pointer.dx += px - pointer.x;
        pointer.dy += y - pointer.y;
      }
      pointer.x = px;
      pointer.y = y;
      pointer.down = true;
    },
    release: () => {
      pointer.down = false;
    },
    pulse: (x, y, strength, toward) => {
      if (options.still) return;
      pulses.set(
        [x * aspect, y, time, Math.min(Math.max(strength, 0), 1)],
        nextPulse * 4,
      );
      aims.set(aimOf(toward, aspect), nextPulse * 4);
      nextPulse = (nextPulse + 1) % PULSE_COUNT;
    },
    clear: () => {
      cleared = time;
    },
    resize: (cssWidth, cssHeight, devicePixelRatio) => {
      ratio = Math.min(devicePixelRatio, 2);
      const fit = (n: number) =>
        Math.max(1, Math.min(2048, Math.round(n * ratio)));
      pixels = { width: fit(cssWidth), height: fit(cssHeight) };
      canvas.width = pixels.width;
      canvas.height = pixels.height;
      print();
    },
    setRunning: (next) => {
      if (options.still || next === running) return;
      running = next;
      if (running) {
        // Still warming: the warm-up starts the loop when it finishes.
        if (warmLeft === 0) start();
      } else if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
    dispose: () => {
      running = false;
      disposed = true;
      if (frame !== 0) cancelAnimationFrame(frame);
      if (warmFrame !== 0) cancelAnimationFrame(warmFrame);
      // Free what was made but keep the context: a remount (React's dev
      // double effect) gets the same context back from the canvas.
      const targets = [velocity, map, pressure].flatMap((p) => [
        p.read,
        p.write,
      ]);
      for (const target of [...targets, divergence]) {
        gl.deleteTexture(target.texture);
        gl.deleteFramebuffer(target.framebuffer);
      }
      for (const p of Object.values(programs)) gl.deleteProgram(p.program);
    },
  };
};
