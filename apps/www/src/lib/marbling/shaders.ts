/**
 * GLSL for marbled plates. The fluid never carries colour: it carries a
 * reference map (where each drop of paint started on the plate), and the
 * print pass turns that starting point into flat rings of ink around the sun.
 * See renderer.ts for the order the passes run in.
 *
 * Textures are addressed in uv (0 to 1 each way, y up). Everything physical,
 * velocities, distances and radii, is in plate heights, with x stretched by
 * uAspect (width over height), so rings stay round on any plate.
 */

export const FULLSCREEN_VERTEX = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  // One triangle that covers the whole target.
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Rings the slice can have in flight at once; the oldest makes way. */
export const PULSE_COUNT = 12;

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
uniform float uAspect;
vec2 plate(vec2 uv) { return vec2(uv.x * uAspect, uv.y); }

// The theme's form as a weighting of circle, square and triangle (summing to
// 1), so a theme switch can morph one into the next.
uniform vec3 uForm;

// Signed distance to the form inscribed in a circle of radius r, negative
// inside. Its offsets are the rings: circles, rounded squares, triangles.
float formDistance(vec2 p, float r) {
  float circle = length(p) - r;
  vec2 q = abs(p) - vec2(r * 0.70710678);
  float square = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  const float k = 1.7320508;
  float h = r * 0.8660254; // half a side, so the corners touch the circle
  vec2 t = vec2(abs(p.x) - h, p.y + h / k);
  if (t.x + k * t.y > 0.0) t = vec2(t.x - k * t.y, -k * t.x - t.y) * 0.5;
  t.x -= clamp(t.x, -2.0 * h, 0.0);
  float triangle = -length(t) * sign(t.y);
  return dot(uForm, vec3(circle, square, triangle));
}
`;

/** Velocity forces: slow idle vortices, the pointer's stroke, and the sun as a solid disc. */
export const FORCE_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uVelocity;
uniform float uDt;
uniform float uTime;
uniform vec2 uSun;        // plate units
uniform float uSunRadius;
uniform vec3 uSplat;      // xy: where (plate units), z: radius
uniform vec2 uSplatFrom;  // stroke start this step (plate units)
uniform vec2 uSplatForce; // plate heights per second added at the centre
uniform float uIdle;      // idle vortex strength
uniform float uDamping;
uniform vec4 uWake[2];    // per koi, xy: head (plate units), z: radius, w: strength (0: none)
uniform vec2 uWakeVelocity[2];

vec2 vortex(vec2 p, vec2 c, float radius, float spin) {
  vec2 d = p - plate(c);
  float fall = exp(-dot(d, d) / (radius * radius));
  return vec2(-d.y, d.x) * spin * fall / radius;
}

void main() {
  vec2 p = plate(vUv);
  vec2 v = texture(uVelocity, vUv).xy;
  float t = uTime;
  // Three slow vortices that wander and swap direction over minutes, never in step.
  vec2 a = vec2(0.5 + 0.3 * sin(t * 0.071), 0.5 + 0.28 * cos(t * 0.053));
  vec2 b = vec2(0.5 + 0.32 * cos(t * 0.047 + 2.0), 0.5 + 0.3 * sin(t * 0.061 + 1.0));
  vec2 c = vec2(0.5 + 0.26 * sin(t * 0.039 + 4.0), 0.5 + 0.33 * cos(t * 0.067 + 3.0));
  vec2 force = vortex(p, a, 0.22, sin(t * 0.11))
    + vortex(p, b, 0.18, -cos(t * 0.083 + 1.3))
    + vortex(p, c, 0.26, 0.7 * sin(t * 0.057 + 2.6));
  v += force * uIdle * uDt;

  // A stylus, not a blob: push along the whole stroke since the last step,
  // a thin capsule from uSplatFrom to uSplat.xy, so the rings drag into chevrons.
  vec2 ab = uSplat.xy - uSplatFrom;
  float along = clamp(dot(p - uSplatFrom, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
  vec2 s = p - uSplatFrom - ab * along;
  v += uSplatForce * exp(-dot(s, s) / (uSplat.z * uSplat.z));

  // A koi just under the surface drags the water above its head along.
  for (int i = 0; i < 2; i++) {
    vec4 head = uWake[i];
    if (head.w <= 0.0) continue;
    vec2 w = p - head.xy;
    float wake = exp(-dot(w, w) / (head.z * head.z)) * head.w;
    v += (uWakeVelocity[i] - v) * wake * min(uDt * 3.0, 1.0);
  }

  v *= exp(-uDamping * uDt);
  // The sun is solid: the paint flows round it.
  if (formDistance(p - uSun, uSunRadius) < 0.0) v = vec2(0.0);
  outColor = vec4(v, 0.0, 1.0);
}`;

/** Semi-Lagrangian advection of the velocity by itself. */
export const ADVECT_VELOCITY_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uVelocity;
uniform float uDt;
void main() {
  vec2 back = vUv - uDt * texture(uVelocity, vUv).xy / vec2(uAspect, 1.0);
  outColor = vec4(texture(uVelocity, back).xy, 0.0, 1.0);
}`;

/**
 * Advection of the reference map. It relaxes toward rest so folds heal instead
 * of stretching into noise, and paint inside the sun is always fresh.
 */
export const ADVECT_MAP_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uVelocity;
uniform sampler2D uMap;
uniform float uDt;
uniform float uRelax;
uniform vec2 uSun;
uniform float uSunRadius;
void main() {
  vec2 back = vUv - uDt * texture(uVelocity, vUv).xy / vec2(uAspect, 1.0);
  vec2 origin = texture(uMap, back).xy;
  origin = mix(origin, vUv, 1.0 - exp(-uRelax * uDt));
  // Fresh paint fades in across the sun's outer rim, so prints that leave the
  // sun undrawn show no stepped edge where the reset meets the flow.
  float edge = formDistance(plate(vUv) - uSun, uSunRadius);
  float inSun = 1.0 - smoothstep(-0.3 * uSunRadius, 0.0, edge);
  origin = mix(origin, vUv, inSun);
  outColor = vec4(origin, 0.0, 1.0);
}`;

/** Divergence, with the plate's walls reflecting the flow. */
export const DIVERGENCE_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uVelocity;
uniform vec2 uStep; // one cell, in uv
void main() {
  vec2 c = texture(uVelocity, vUv).xy;
  float l = texture(uVelocity, vUv - vec2(uStep.x, 0.0)).x;
  float r = texture(uVelocity, vUv + vec2(uStep.x, 0.0)).x;
  float b = texture(uVelocity, vUv - vec2(0.0, uStep.y)).y;
  float t = texture(uVelocity, vUv + vec2(0.0, uStep.y)).y;
  if (vUv.x - uStep.x < 0.0) l = -c.x;
  if (vUv.x + uStep.x > 1.0) r = -c.x;
  if (vUv.y - uStep.y < 0.0) b = -c.y;
  if (vUv.y + uStep.y > 1.0) t = -c.y;
  outColor = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}`;

/** One Jacobi step of the pressure solve. Cells are square, uCell plate heights a side. */
export const PRESSURE_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform vec2 uStep;
uniform float uCell;
void main() {
  float l = texture(uPressure, vUv - vec2(uStep.x, 0.0)).x;
  float r = texture(uPressure, vUv + vec2(uStep.x, 0.0)).x;
  float b = texture(uPressure, vUv - vec2(0.0, uStep.y)).x;
  float t = texture(uPressure, vUv + vec2(0.0, uStep.y)).x;
  float div = texture(uDivergence, vUv).x;
  outColor = vec4((l + r + b + t - div * uCell) * 0.25, 0.0, 0.0, 1.0);
}`;

/** Subtract the pressure gradient so the flow stays incompressible. */
export const PROJECT_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec2 uStep;
uniform float uCell;
void main() {
  float l = texture(uPressure, vUv - vec2(uStep.x, 0.0)).x;
  float r = texture(uPressure, vUv + vec2(uStep.x, 0.0)).x;
  float b = texture(uPressure, vUv - vec2(0.0, uStep.y)).x;
  float t = texture(uPressure, vUv + vec2(0.0, uStep.y)).x;
  vec2 v = texture(uVelocity, vUv).xy - vec2(r - l, t - b) / (2.0 * uCell);
  outColor = vec4(v, 0.0, 1.0);
}`;

/**
 * Koi under the water, each drawn from its spine (see koi.ts): a capsule body
 * that tapers to the tail, pectoral fins that spread as it glides, a split
 * tail fan that trails the tail's sweep, and its markings (a tancho's red
 * crown, a kohaku's saddles). The deeper one swims the softer its edges and
 * the more of the water's colour lies over it; its shadow falls on the pond
 * floor away from the light. The deeper fish is drawn first.
 * Needs uTime, LIGHT and TAU from the print it is pasted into.
 */
const KOI = /* glsl */ `
uniform float uKoiOn;
uniform vec2 uKoi[24];    // two spines of 12 joints, head first, plate units
uniform vec4 uKoiTrim[2]; // x: depth (0 surface, 1 deep), y: pectoral flare, z: size, w: kind (0 tancho, 1 kohaku)
uniform vec2 uKoiFin[2];  // unit direction each tail fan points

const int KOI_JOINTS = 12;
const float KOI_GIRTH = 0.027; // half-width at the shoulders, plate heights, at size 1
const vec3 KOI_WHITE = vec3(0.96, 0.94, 0.9);
const vec3 KOI_RED = vec3(0.84, 0.25, 0.16);

// Blunt head, a full belly through the middle, then a quick taper to the tail.
float koiWidth(float s, float girth) {
  return girth * mix(0.66, 1.0, smoothstep(0.0, 0.2, s))
    * mix(1.0, 0.2, smoothstep(0.42, 1.0, s));
}

// Distance to the body (negative inside), how far along it it is (0 snout,
// 1 tail root), its half-width there, and the signed sideways offset from
// the spine in half-widths.
vec4 koiBody(vec2 p, int base, float girth) {
  vec4 best = vec4(1e9, 0.0, 1.0, 0.0);
  for (int i = 0; i < KOI_JOINTS - 1; i++) {
    vec2 a = uKoi[base + i];
    vec2 ab = uKoi[base + i + 1] - a;
    float h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
    float s = (float(i) + h) / float(KOI_JOINTS - 1);
    float w = koiWidth(s, girth);
    vec2 q = p - a - ab * h;
    float d = length(q) - w;
    if (d < best.x) {
      float across = (ab.x * q.y - ab.y * q.x) / max(length(ab), 1e-6);
      best = vec4(d, s, w, across / w);
    }
  }
  return best;
}

vec2 turn(vec2 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

// Distance to an ellipse centred on c, its long axis along dir.
float fin(vec2 p, vec2 c, vec2 dir, vec2 radii) {
  vec2 q = p - c;
  vec2 local = vec2(dot(q, dir), dot(q, vec2(-dir.y, dir.x))) / radii;
  return (length(local) - 1.0) * min(radii.x, radii.y);
}

// Pectorals sweeping back from the shoulders, spread wide to brake in a
// glide and tucked in a burst, and the two lobes of the tail fan.
float koiFins(vec2 p, int base, vec4 trim, vec2 fan) {
  float size = trim.z;
  float flare = trim.y;
  vec2 aft = normalize(uKoi[base + 4] - uKoi[base + 2]);
  vec2 side = vec2(-aft.y, aft.x);
  vec2 root = uKoi[base + KOI_JOINTS - 1];
  float d = 1e9;
  for (int k = 0; k < 2; k++) {
    float sgn = k == 0 ? 1.0 : -1.0;
    float scull = 0.1 * (0.4 + flare) * sin(uTime * mix(1.3, 2.6, flare) + sgn * 1.7);
    vec2 sweep = turn(aft, sgn * (mix(0.45, 1.15, flare) + scull));
    d = min(d, fin(p, uKoi[base + 3] + side * sgn * KOI_GIRTH * 0.8 * size + sweep * 0.016 * size,
      sweep, vec2(0.021, 0.0085) * size));
    vec2 lobe = turn(fan, sgn * 0.42);
    d = min(d, fin(p, root + lobe * 0.02 * size, lobe, vec2(0.024, 0.008) * size));
  }
  return d;
}

float span(float x, float from, float to) {
  return smoothstep(from - 0.015, from + 0.015, x) - smoothstep(to - 0.015, to + 0.015, x);
}

// Kohaku saddles by position along (s) and across (-1 to 1) the back:
// a red head short of the snout, a long saddle with a ragged edge, and a
// small patch by the tail on one flank.
float kohaku(float s, float across) {
  float head = span(s, 0.05 + 0.02 * across, 0.19 - 0.03 * across);
  float saddle = span(s, 0.3 + 0.03 * sin(2.2 * across + 1.0), 0.6 + 0.04 * across);
  float tail = span(s, 0.7, 0.82) * smoothstep(-0.35, 0.05, across);
  return clamp(head + saddle + tail, 0.0, 1.0);
}

vec3 koiOne(vec2 p, vec3 ground, int f) {
  int base = f * KOI_JOINTS;
  if (length(p - uKoi[base + 5]) > 0.2) return ground;
  vec4 trim = uKoiTrim[f];
  float depth = trim.x;
  float girth = KOI_GIRTH * trim.z;
  float soft = 0.0015 + 0.005 * depth;
  float sunk = 0.2 + 0.4 * depth;

  vec2 drop = -LIGHT * 0.034 * (0.6 + depth);
  float shadow = 1.0 - smoothstep(-0.012, 0.014, koiBody(p - drop, base, girth).x);
  vec3 color = mix(ground, vec3(0.0), shadow * 0.3 * (1.0 - 0.5 * depth));

  vec4 body = koiBody(p, base, girth);
  float bodyCover = 1.0 - smoothstep(-soft, soft, body.x);
  float finCover = (1.0 - smoothstep(-soft, soft, koiFins(p, base, trim, uKoiFin[f]))) * 0.6;

  // A rounded back: brightest along the spine, greying toward the flanks.
  float lift = 0.6 + 0.4 * sqrt(clamp(-body.x / body.z, 0.0, 1.0));
  float crown = 1.0 - smoothstep(-soft, soft,
    length(p - mix(uKoi[base + 1], uKoi[base + 2], 0.15)) - girth * 0.5);
  float red = trim.w > 0.5 ? kohaku(body.y, body.w) : crown;
  vec3 skin = mix(KOI_WHITE, KOI_RED, red) * lift;

  color = mix(color, mix(KOI_WHITE * 0.78, ground, sunk), finCover * (1.0 - bodyCover));
  return mix(color, mix(skin, ground, sunk), bodyCover);
}

vec3 koiOver(vec2 p, vec3 ground) {
  int deep = uKoiTrim[0].x >= uKoiTrim[1].x ? 0 : 1;
  return koiOne(p, koiOne(p, ground, deep), 1 - deep);
}
`;

/**
 * The print. Each whole step of phase is a ring of flat ink, cut into wedges by
 * the direction the paint left the sun in: paper rings run unbroken, and inked
 * rings swap with their partner in every other wedge (accent with ink, marigold
 * with hatching), so at rest it is a checkered sunburst and stirred it is
 * marbling. Every edge gets the same ink keyline, faded out where the folds get
 * too fine to draw. The sun, when shown, is a split circle laid over the top.
 */
export const PRINT_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uMap;
uniform float uTime;
uniform vec2 uSun;
uniform float uSunRadius;
uniform float uShowSun;
uniform float uRipples;   // 1: paper only, ring keylines only (no wedges)
uniform float uWater;     // 1: rings as a lit water surface seen from above
uniform float uDecay;     // how far out the swell flattens, plate heights
uniform float uWavelength;
uniform float uRate;
uniform float uWedges;
uniform float uTurn;
uniform float uPixels;    // device pixels per plate height
uniform float uLine;      // keyline width, device pixels
uniform float uHatch;     // hatching pitch, device pixels
uniform float uHalo;      // paper gap round the sun, device pixels
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uAccent;
uniform vec3 uMarigold;
uniform vec4 uPulses[${PULSE_COUNT}]; // xy: centre (plate units), z: start (plate clock), w: strength (0: none)
uniform vec4 uPulseAims[${PULSE_COUNT}]; // xy: the side of the rim a ring leaves from, z: how tightly (0: all round)
uniform float uCleared;   // plate clock when the rings then in flight began to fade

const float TAU = 6.283185307;
const float SPLIT = -0.4189; // -24deg, the duogram's split
const float PULSE_SPEED = 0.13;      // plate heights a second, well ahead of the swell
const float PULSE_WIDTH = 0.04;      // the packet's half-width
const float PULSE_WAVELENGTH = 0.03;
const float PULSE_SPREAD = 0.7;      // wavelength gained per second of age
const float PULSE_LIFE = 3.5;        // seconds; faded to nothing well before
const float PULSE_CLEAR = 0.35;      // seconds for cleared rings to settle
const vec2 LIGHT = vec2(-0.6, 0.8); // from the top left, in window coordinates
const float WAKE_SHEEN = 4.0;        // surface lean per plate height of drift
const float CAUSTIC = 0.3;           // brightening under a full crest
${KOI}
// Coverage of a line of width w (pixels) at distance d (pixels).
float pen(float d, float w) {
  return 1.0 - smoothstep(w * 0.5 - 0.5, w * 0.5 + 0.5, d);
}

// Rings knocked loose by pressing or pushing the slice: a short packet of
// crests running out from its rim, fading as it goes. Read through the
// reference map, so a stroke bends them like the swell. Returns the summed
// height in w and its height-weighted outward direction in xy. An aimed ring
// is an arc, strongest on its side of the rim. Rings older than the last
// clear settle out quickly.
vec3 pulses(vec2 here) {
  vec3 sum = vec3(0.0);
  float settled = 1.0 - smoothstep(0.0, PULSE_CLEAR, uTime - uCleared);
  for (int i = 0; i < ${PULSE_COUNT}; i++) {
    vec4 p = uPulses[i];
    float age = uTime - p.z;
    float keep = p.z < uCleared ? settled : 1.0;
    if (p.w <= 0.0 || keep <= 0.0 || age < 0.0 || age > PULSE_LIFE) continue;
    vec2 off = here - p.xy;
    vec2 n = off / max(length(off), 1e-5);
    vec4 aim = uPulseAims[i];
    float lobe = pow(max(0.5 + 0.5 * dot(n, aim.xy), 1e-4), aim.z);
    float x = length(off) - uSunRadius - age * PULSE_SPEED;
    float envelope = exp(-x * x / (PULSE_WIDTH * PULSE_WIDTH))
      * exp(-age * 1.1) * smoothstep(0.0, 0.12, age);
    // Longer waves outrun shorter ones, so a ring opens out as it travels.
    float wavelength = PULSE_WAVELENGTH * (1.0 + PULSE_SPREAD * age);
    float h = -cos(TAU * x / wavelength) * envelope * p.w * keep * lobe;
    sum += vec3(n * h, h);
  }
  return sum;
}

// Eight rings to a cycle, paper between every inked one, so half the plate
// stays paper however the paint is folded.
vec3 band(int index, float hatch) {
  if (index == 0) return uAccent;
  if (index == 2) return uMarigold;
  if (index == 4) return uInk;
  if (index == 6) return mix(uPaper, uInk, hatch);
  return uPaper;
}

void main() {
  vec2 v = plate(texture(uMap, vUv).xy) - uSun;
  float d = max(length(v), 1e-4);

  float phase = formDistance(v, uSunRadius) / uWavelength - uTime * uRate;
  float phaseWidth = max(fwidth(phase), 1e-5);

  if (uWater > 0.5) {
    // Still water until the slice knocks rings loose. From above only their
    // slope shows: the face turned to the light glints, the far face darkens.
    vec3 knock = pulses(v + uSun);
    // Water the pointer or a koi has pushed aside leans a little, so a wake
    // shows as a soft sheen even on still water; it settles as the map relaxes.
    vec2 drift = v + uSun - plate(vUv);
    float tilt = dot(knock.xy, LIGHT) + dot(drift, LIGHT) * WAKE_SHEEN;
    // What lies under the surface is seen bent through the rings' slope.
    vec2 bend = knock.xy * 0.006;
    vec3 pond = uPaper;
    if (uKoiOn > 0.5) pond = koiOver(plate(vUv) + bend, pond);
    // Each crest focuses light on what lies under it, each trough spreads it.
    pond *= 1.0 + CAUSTIC * clamp(knock.z, -1.0, 1.0);
    float glint = pow(max(tilt, 0.0), 6.0);
    vec3 water = mix(pond, vec3(1.0), max(tilt, 0.0) * 0.14 + glint * 0.32);
    water = mix(water, vec3(0.0), max(-tilt, 0.0) * 0.2);
    outColor = vec4(water, 1.0);
    return;
  }

  // Wedge coordinate. Its derivative comes from the direction vector, so the
  // atan seam does not leave a hairline down the plate.
  float angle = atan(v.y, v.x) - uTime * uTurn;
  float wedge = angle / TAU * uWedges;
  vec2 dvx = dFdx(v);
  vec2 dvy = dFdy(v);
  float dax = (v.x * dvx.y - v.y * dvx.x) / (d * d);
  float day = (v.x * dvy.y - v.y * dvy.x) / (d * d);
  float wedgeWidth = max((abs(dax) + abs(day)) * uWedges / TAU, 1e-5);

  float ring = floor(phase);
  float sector = floor(wedge);
  int index = int(mod(ring, 8.0));
  bool inked = index % 2 == 0;
  if (inked && mod(sector, 2.0) > 0.5) index = (index + 4) % 8;

  float hatchDistance = abs(mod(gl_FragCoord.x, uHatch) - uHatch * 0.5);
  float hatch = pen(hatchDistance, uLine);
  bool ripples = uRipples > 0.5;
  vec3 color = ripples ? uPaper : band(index, hatch);

  // Keylines on every ring edge, and on wedge edges where the ink changes.
  float ringFrac = fract(phase);
  float ringDistance = min(ringFrac, 1.0 - ringFrac) / phaseWidth;
  float wedgeFrac = fract(wedge);
  float wedgeDistance = inked && !ripples ? min(wedgeFrac, 1.0 - wedgeFrac) / wedgeWidth : 1e4;
  float fine = 1.0 - smoothstep(0.18, 0.45, phaseWidth);
  float line = pen(min(ringDistance, wedgeDistance), uLine) * fine;
  color = mix(color, uInk, line);

  if (uShowSun > 0.5) {
    // The sun: the theme's form split marigold over ink, in ink, and ringed
    // by a hairline uHalo out over paper (the plate cut's ring).
    vec2 q = plate(vUv) - uSun;
    float edge = formDistance(q, uSunRadius) * uPixels; // pixels, negative inside
    color = mix(color, uPaper, 1.0 - smoothstep(uHalo - 0.75, uHalo + 0.75, edge));
    color = mix(color, uInk, pen(abs(edge - uHalo), uLine));
    float inside = 1.0 - smoothstep(-0.75, 0.75, edge);
    float side = dot(q, vec2(-sin(SPLIT), cos(SPLIT))) * uPixels;
    vec3 sun = mix(uInk, uMarigold, smoothstep(-0.75, 0.75, side));
    color = mix(color, sun, inside);
    color = mix(color, uInk, pen(abs(edge), uLine));
  }

  outColor = vec4(color, 1.0);
}`;

/**
 * The nebula print, after the sky behind the avatar: the same rings, but as
 * soft painted ribbons of night, teal, cobalt and violet that wobble as they
 * spread, with a fine grain and a scatter of twinkling stars carried by the
 * paint. Where folds get too fine to draw, the ribbons blur to their mean.
 */
export const NEBULA_FRAGMENT = /* glsl */ `${HEADER}
uniform sampler2D uMap;
uniform float uTime;
uniform vec2 uSun;
uniform float uSunRadius;
uniform float uWavelength;
uniform float uRate;
uniform float uPixels; // device pixels per plate height
uniform float uRatio;  // device pixels per CSS pixel

const float PI = 3.14159265;
const vec3 NIGHT = vec3(0.086, 0.094, 0.251);
// Ribbons, outward from the sun: a dark gap between every coloured one.
const vec3 DEEP = vec3(0.102, 0.114, 0.333);
const vec3 SKY[8] = vec3[8](
  NIGHT,
  vec3(0.133, 0.471, 0.522),  // teal
  DEEP,
  vec3(0.165, 0.251, 0.596),  // cobalt
  NIGHT,
  vec3(0.420, 0.224, 0.651),  // violet
  DEEP,
  vec3(0.545, 0.243, 0.616)   // magenta
);
const vec3 MEAN = vec3(0.179, 0.180, 0.421);
const vec3 STARS[4] = vec3[4](
  vec3(0.965, 0.478, 0.659),  // pink
  vec3(0.353, 0.851, 0.800),  // teal
  vec3(0.973, 0.933, 0.953),  // cream
  vec3(0.965, 0.600, 0.369)   // orange
);
const float STAR_CELLS = 26.0; // star cells up the plate

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * noise(p);
    p = p * 2.03 + 17.1;
    amp *= 0.5;
  }
  return sum;
}

vec3 sky(float ring) { return SKY[int(mod(ring, 8.0))]; }

void main() {
  vec2 origin = plate(texture(uMap, vUv).xy);
  vec2 v = origin - uSun;
  float d = length(v);
  float t = uTime;

  // The avatar's rings wobble: a slow warp carried with the paint, plus a
  // few lobes round the sun that fade in away from its centre.
  float warp = fbm(origin * 3.0 + vec2(t * 0.02, -t * 0.015)) - 0.5;
  float angle = atan(v.y, v.x);
  float lobes = 0.22 * sin(angle * 5.0 + d * 9.0 + t * 0.15)
    + 0.14 * sin(angle * 3.0 - d * 14.0 - t * 0.1);
  float phase = formDistance(v, uSunRadius) / uWavelength
    + (warp * 1.6 + lobes) * smoothstep(0.0, 0.15, d)
    - t * uRate;

  // Ribbons: flat colour that hands off softly to the next, lit through the
  // middle and darker at the seam.
  float ring = floor(phase);
  float f = fract(phase);
  vec3 color = mix(sky(ring), sky(ring + 1.0), smoothstep(0.62, 0.98, f));
  color *= 0.86 + 0.22 * sin(PI * f);
  color = mix(color, MEAN, smoothstep(0.3, 0.8, fwidth(phase)));

  // Painted grain, and darker sky far from the sun.
  color *= 0.93 + 0.14 * fbm(origin * 40.0);
  float far = smoothstep(0.35, 1.0, length(plate(vUv) - uSun));
  color = mix(color, NIGHT, far * 0.45);
  color += (hash(gl_FragCoord.xy) - 0.5) * 0.03;

  // Stars, one at most to a cell, kept off the cell's edges.
  vec2 g = origin * STAR_CELLS;
  vec2 id = floor(g);
  float seed = hash(id);
  if (seed < 0.3) {
    vec2 at = 0.2 + 0.6 * vec2(hash(id + 7.1), hash(id + 3.7));
    float px = length(g - id - at) / STAR_CELLS * uPixels;
    float radius = uRatio * mix(0.6, 1.9, pow(hash(id + 1.3), 2.5));
    float twinkle = 0.65 + 0.35 * sin(t * (0.6 + hash(id + 9.2)) + seed * 40.0);
    float cover = (1.0 - smoothstep(radius - 0.6, radius + 0.6, px)) * twinkle;
    color = mix(color, STARS[int(hash(id + 5.5) * 4.0)], cover);
  }

  outColor = vec4(color, 1.0);
}`;
