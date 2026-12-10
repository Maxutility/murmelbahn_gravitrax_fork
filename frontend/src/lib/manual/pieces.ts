// Piece models for the instruction pictures. Every model is built around its
// cell's centre at height 0 and placed by the caller. Geometry only; the
// caller picks materials by each mesh's `role`.

import * as THREE from 'three';
import {
  CELL_RADIUS,
  MARBLE_RADIUS,
  SMALL_STACKER,
  TOWER_STACKERS,
  isTower,
  sideDirection,
  worldSide
} from '$lib/scene/geometry';
import type { Scene } from '$lib/scene/types';
import { GREEN_KINDS } from './style';

/** What a mesh is made of, which decides its colour. */
export type Role =
  | 'piece'
  /** A tile's block, its channels shaded by depth through vertex colours. */
  | 'tile'
  | 'greenTile'
  | 'green'
  | 'glass'
  | 'greenGlass'
  | 'plate'
  | 'plateCell'
  | 'plateAccent'
  | 'stackerLarge'
  | 'stackerSmall'
  | 'clear'
  | 'rail'
  | 'railDark'
  | 'marble'
  | 'wall'
  | 'hole';

export interface Part {
  geometry: THREE.BufferGeometry;
  role: Role;
  /** Draw dark outlines along its sharp edges. */
  outline?: boolean;
}

/** Radius of a tile's hexagon, a little inside its cell. */
export const TILE_R = CELL_RADIUS * 0.95;
/** Half the width of a marble channel, and how deep it is cut. */
const CHANNEL = 0.66;
const DEPTH = 0.5;
/** Fineness of a tile's top: each sixth of the hexagon is cut this many times. */
const GRID = 28;

type P2 = [number, number];
type P3 = [number, number, number];

/** Hexagon corner `i` at radius `r`, corners at multiples of 60 degrees. */
function corner(i: number, r: number): P2 {
  const a = (Math.PI / 3) * i;
  return [r * Math.cos(a), r * Math.sin(a)];
}

export function hexPrism(r: number, h: number, y = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, h, 6, 1);
  g.rotateY(Math.PI / 6);
  g.translate(0, y + h / 2, 0);
  return g;
}

/** A flat hexagon facing up at height `y`. */
function hexFlat(r: number, y: number): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(r, 6);
  g.rotateX(-Math.PI / 2);
  g.rotateY(Math.PI / 6);
  g.translate(0, y, 0);
  return g;
}

/** A flat hexagonal ring facing up at height `y`. */
function hexRingFlat(outer: number, inner: number, y: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(
    Array.from({ length: 6 }, (_, i) => new THREE.Vector2(...corner(i, outer)))
  );
  shape.holes.push(
    new THREE.Path(Array.from({ length: 6 }, (_, i) => new THREE.Vector2(...corner(5 - i, inner))))
  );
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function distanceToSegment(x: number, z: number, a: P3, b: P3): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / l2));
  return { d: Math.hypot(x - (a[0] + t * dx), z - (a[2] + t * dz)), t };
}

/**
 * Cross-section of a channel from its middle (0) to its rim (1), as a share
 * of its depth: a round floor rising steeply and easing into the flat top,
 * so the rim has no hard edge.
 */
function profile(t: number): number {
  if (t >= 1) return 1;
  const round = 1 - Math.sqrt(1 - Math.min(1, t / 0.85) ** 2);
  const ease = t * t * (3 - 2 * t);
  if (t < 0.6) return round;
  const k = (t - 0.6) / 0.4;
  return Math.min(1, round * (1 - k) + ease * k);
}

/** A marble path across a tile: points with the channel floor's height. */
interface Path {
  points: P3[];
}

/** Floor height and distance from the nearest point of `path`. */
function nearest(path: Path, x: number, z: number): { d: number; y: number } {
  let best = { d: Infinity, y: 0 };
  const pts = path.points;
  for (let i = 0; i + 1 < pts.length; i++) {
    const { d, t } = distanceToSegment(x, z, pts[i], pts[i + 1]);
    if (d < best.d) best = { d, y: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t };
  }
  return best;
}

function bezier(a: P3, c: P3, b: P3, steps: number): P3[] {
  const out: P3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([
      u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
      u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
      u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]
    ]);
  }
  return out;
}

/** Point on the rim of the tile where local side `local` meets the edge. */
function rimPoint(local: number, rotation: number, y: number, reach = TILE_R + 0.1): P3 {
  const [dx, dz] = sideDirection(worldSide(local, rotation));
  return [dx * reach, y, dz * reach];
}

/** Lowest rolling exit and highest exit of a kind, in world units. */
export function exitHeights(scene: Scene, kind: string): { low: number; high: number } {
  const exits = scene.exits[kind] ?? [];
  const rolling = exits.filter((e) => e.height < 1);
  return {
    low: rolling.length ? Math.min(...rolling.map((e) => e.height)) : 0.27,
    high: exits.length ? Math.max(...exits.map((e) => e.height)) : 0.27
  };
}

/**
 * A tile's block: a hexagon whose top is flat except where marble channels
 * are cut into it, a rounded U along every path and a round bowl where paths
 * end in the middle. Returns the block and the height of its flat top.
 */
function tileBlock(
  scene: Scene,
  kind: string,
  rotation: number
): { geometry: THREE.BufferGeometry; top: number; bowl: number } {
  const exits = scene.exits[kind] ?? [];
  const { low } = exitHeights(scene, kind);
  const rolling = exits.filter((e) => e.height < 1);
  const top = Math.min(low, 0.6) + DEPTH;
  const sideFloor = (local: number) => {
    const h = rolling.filter((e) => e.side === local).map((e) => e.height);
    return h.length ? Math.min(...h) : low;
  };
  const paths: Path[] = [];
  const paired = new Set<number>();
  const pairs = kind.startsWith('Mixer') ? [] : (scene.grooves[kind] ?? []);
  for (const [a, b] of pairs) {
    paired.add(a);
    paired.add(b);
    const pa = rimPoint(a, rotation, sideFloor(a));
    const pb = rimPoint(b, rotation, sideFloor(b));
    paths.push({ points: bezier(pa, [0, (pa[1] + pb[1]) / 2, 0], pb, 18) });
  }
  const spokes = [...new Set(rolling.map((e) => e.side))].filter((s) => !paired.has(s));
  for (const s of spokes) {
    const p = rimPoint(s, rotation, sideFloor(s));
    paths.push({ points: [p, [0, low, 0]] });
  }
  // Finishes and catches have a wide bowl, starts a smaller cup.
  const bowl =
    spokes.length === 0
      ? 0
      : /^(Goal|Finish|Splash|Catch|Spiral|ThreeEntrance|TwoEntrance)/.test(kind)
        ? 1.55
        : 1.05;

  const height = (x: number, z: number): number => {
    let h = top;
    for (const path of paths) {
      const { d, y } = nearest(path, x, z);
      if (d < CHANNEL) h = Math.min(h, y + (top - y) * profile(d / CHANNEL));
    }
    if (bowl) {
      const d = Math.hypot(x, z);
      if (d < bowl) h = Math.min(h, low + (top - low) * profile(d / bowl));
    }
    return h;
  };

  const pos: number[] = [];
  const side: number[] = [];
  const vertex = (p: P2) => pos.push(p[0], height(p[0], p[1]), p[1]);
  // Each sixth of the hexagon is a triangle (centre, corner i, corner i+1),
  // cut into GRID * GRID little triangles.
  for (let s = 0; s < 6; s++) {
    const A: P2 = [0, 0];
    const B = corner(s, TILE_R);
    const C = corner(s + 1, TILE_R);
    const at = (i: number, j: number): P2 => {
      // i steps from A towards B, j from there towards C.
      const u = i / GRID;
      const v = j / GRID;
      return [
        A[0] + (B[0] - A[0]) * u + (C[0] - B[0]) * v,
        A[1] + (B[1] - A[1]) * u + (C[1] - B[1]) * v
      ];
    };
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j <= i; j++) {
        // Wound counter-clockwise seen from above (y up, z towards the viewer).
        vertex(at(i, j));
        vertex(at(i + 1, j + 1));
        vertex(at(i + 1, j));
        if (j < i) {
          vertex(at(i, j));
          vertex(at(i, j + 1));
          vertex(at(i + 1, j + 1));
        }
      }
    }
    // The side wall under this sixth's outer edge, following the top down
    // into any channel that leaves through it.
    for (let k = 0; k < GRID; k++) {
      const p = at(GRID, k);
      const q = at(GRID, k + 1);
      const hp = height(...p);
      const hq = height(...q);
      side.push(p[0], 0, p[1], q[0], 0, q[1], q[0], hq, q[1]);
      side.push(p[0], 0, p[1], q[0], hq, q[1], p[0], hp, p[1]);
    }
  }
  const topCount = pos.length / 3;
  pos.push(...side);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // The top gets smooth normals from the slope of its height, so channels
  // shade as rounded grooves; the side walls keep their flat ones.
  const normals = g.getAttribute('normal');
  const e = 0.03;
  for (let i = 0; i < topCount; i++) {
    const x = pos[i * 3];
    const z = pos[i * 3 + 2];
    const dx = (height(x + e, z) - height(x - e, z)) / (2 * e);
    const dz = (height(x, z + e) - height(x, z - e)) / (2 * e);
    const n = new THREE.Vector3(-dx, 1, -dz).normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
  }
  // Channels darken with depth, as the manuals shade their insides grey.
  const colours: number[] = [];
  for (let i = 0; i < pos.length / 3; i++) {
    const y = pos[i * 3 + 1];
    const shade = i < topCount ? Math.max(0, Math.min(1, (top - y) / DEPTH)) : 0;
    const v = 1 - 0.3 * shade;
    colours.push(v, v, v);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  return { geometry: g, top, bowl };
}

/** Builds a part pointing its local side 0 the way the tile's rotation turns it. */
function facing(rotation: number): THREE.Matrix4 {
  const [fx, fz] = sideDirection(worldSide(0, rotation));
  return new THREE.Matrix4().makeRotationY(-Math.atan2(fz, fx));
}

/**
 * The model of a tile kind turned by `rotation`, around its cell's centre at
 * height 0, and the height of its top.
 */
export function tileModel(
  scene: Scene,
  kind: string,
  rotation: number
): { parts: Part[]; height: number } {
  if (isTower(kind)) {
    const h = TOWER_STACKERS * SMALL_STACKER;
    return {
      parts: [{ geometry: hexPrism(TILE_R * 0.92, h), role: 'clear', outline: true }],
      height: h
    };
  }
  const { geometry, top, bowl } = tileBlock(scene, kind, rotation);
  const base: Role = GREEN_KINDS.has(kind) ? 'green' : 'piece';
  const parts: Part[] = [
    { geometry, role: base === 'green' ? 'greenTile' : 'tile', outline: true }
  ];
  const turn = facing(rotation);
  const { low, high } = exitHeights(scene, kind);
  const add = (g: THREE.BufferGeometry, role: Role, x = 0, y = 0, z = 0, outline = true) => {
    g.translate(x, y, z);
    g.applyMatrix4(turn);
    parts.push({ geometry: g, role, outline });
  };
  let height = top;

  if (kind === 'Drop') {
    // A hole the marble falls through.
    const hole = new THREE.CircleGeometry(0.62, 24).rotateX(-Math.PI / 2);
    add(hole, 'hole', 0, low + 0.01, 0, false);
  } else if (/^(Switch(Left|Right)|TwoWay)$/.test(kind)) {
    // The green switch insert in the middle.
    add(new THREE.BoxGeometry(0.22, 0.55, 1.1), 'green', 0, low + 0.27, 0);
    height = Math.max(height, low + 0.6);
  } else if (/^(Spiral|TwoEntranceFunnel|ThreeEntranceFunnel)$/.test(kind)) {
    // A funnel standing on the block.
    const funnel = new THREE.CylinderGeometry(1.9, 0.55, 1.1, 32, 1, true);
    add(funnel, 'piece', 0, top + 0.55, 0);
    height = top + 1.1;
  } else if (kind === 'DomeStarter') {
    // A green drum full of marbles under a clear dome.
    add(new THREE.CylinderGeometry(1.35, 1.4, 1.3, 32), 'green', 0, top + 0.65, 0);
    const dome = new THREE.SphereGeometry(1.45, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    add(dome, 'glass', 0, top + 1.3, 0, false);
    for (let i = 0; i < 7; i++) {
      const a = (i / 6) * Math.PI * 2;
      const r = i === 6 ? 0 : 0.72;
      add(
        new THREE.SphereGeometry(MARBLE_RADIUS, 16, 10),
        'marble',
        Math.cos(a) * r,
        top + 1.3 + MARBLE_RADIUS,
        Math.sin(a) * r,
        false
      );
    }
    height = top + 2.75;
  } else if (kind === 'Elevator') {
    // A tall white tower with a green screw showing through a slot, up to its
    // high exit.
    const h = Math.max(high + 0.7, 4.5);
    add(new THREE.CylinderGeometry(1.2, 1.25, h - top, 32), 'piece', -0.25, top + (h - top) / 2, 0);
    add(new THREE.BoxGeometry(0.25, h - top - 0.6, 0.7), 'green', 0.95, top + (h - top) / 2, 0);
    add(new THREE.CylinderGeometry(1.25, 1.25, 0.25, 32), 'green', -0.25, h, 0);
    height = h + 0.25;
  } else if (kind === 'Lever') {
    // As in the manual: a tall white wall beside the channel with its top
    // corner cut off, a green arm hanging from a hub with two grey discs,
    // and a white fin in front of the arm's foot. The marble comes in
    // through local side 3 and is flung out over side 0, 3.55 up.
    const wallH = 3.7;
    const w = 1.05;
    const outline2d = new THREE.Shape();
    outline2d.moveTo(-w, 0);
    outline2d.lineTo(w, 0);
    outline2d.lineTo(w, wallH - 0.9);
    outline2d.lineTo(w - 0.9, wallH);
    outline2d.lineTo(-w, wallH);
    outline2d.closePath();
    const wall = new THREE.ExtrudeGeometry(outline2d, { depth: 0.8, bevelEnabled: false });
    add(wall, 'piece', 0, 0, -1.8);
    const hubY = 2.55;
    const arm = new THREE.CylinderGeometry(1.0, 1.0, 0.16, 28, 1, false, 0, Math.PI);
    add(arm.rotateX(Math.PI / 2).rotateZ(-Math.PI / 2), 'green', 0.15, hubY, -1.05);
    add(
      new THREE.BoxGeometry(0.55, hubY - top - 0.2, 0.16),
      'green',
      0.0,
      (hubY + top + 0.2) / 2,
      -1.05
    );
    add(new THREE.BoxGeometry(0.7, 0.16, 0.5), 'green', 0.0, top + 0.2, -0.85);
    for (const x of [-0.3, 0.6])
      add(
        new THREE.CylinderGeometry(0.34, 0.34, 0.3, 20).rotateX(Math.PI / 2),
        'railDark',
        x,
        hubY + 0.15,
        -0.85
      );
    add(
      new THREE.CylinderGeometry(0.12, 0.3, 1.3, 4, 1).rotateY(Math.PI / 4),
      'piece',
      0.55,
      top + 0.65,
      -0.75
    );
    height = wallH;
  } else if (kind === 'Trigger') {
    // A green flap in the channel that the marble pushes down.
    add(new THREE.BoxGeometry(0.16, 0.5, 0.95), 'green', 0, low + 0.25, 0);
    add(new THREE.BoxGeometry(0.9, 0.45, 0.9), 'piece', 0, top + 0.22, 1.45);
    add(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 16), 'green', 0, top + 0.48, 1.45);
    height = top + 0.55;
  } else if (kind.startsWith('DropdownSwitch')) {
    // A switch whose green flap drops to send marbles the other way.
    add(new THREE.BoxGeometry(1.2, 0.16, 0.6), 'green', -0.1, top + 0.05, 0.2);
    add(new THREE.BoxGeometry(0.9, 0.9, 0.9), 'piece', -1.0, top + 0.45, 1.0);
    height = top + 0.9;
  } else if (kind === 'FinishTrigger' || kind === 'FinishArena') {
    // A green centre in the finish bowl that lights up.
    add(new THREE.CylinderGeometry(0.75, 0.75, 0.06, 32), 'green', 0, low + 0.03, 0);
    if (kind === 'FinishTrigger') {
      add(new THREE.BoxGeometry(0.75, 0.8, 0.75), 'piece', -1.7, top + 0.4, 0);
      add(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 16), 'green', -1.7, top + 0.84, 0);
      height = top + 0.85;
    }
  } else if (kind === 'Queue') {
    // Marbles waiting in a row behind a green gate.
    for (let i = 0; i < 3; i++)
      add(
        new THREE.SphereGeometry(MARBLE_RADIUS, 16, 10),
        'marble',
        -1.3 + i * 0.85,
        low + MARBLE_RADIUS,
        0,
        false
      );
    add(new THREE.BoxGeometry(0.16, 0.8, 1.2), 'green', 1.0, low + 0.4, 0);
    height = top + 0.4;
  } else if (/^(Goal|Splash)/.test(kind) && bowl) {
    // A low rim round the finish bowl.
    const rim = new THREE.TorusGeometry(bowl + 0.05, 0.09, 8, 40).rotateX(Math.PI / 2);
    add(rim, base, 0, top, 0);
  } else if (high > 1.2) {
    // Something standing up that is not modelled in detail: a plain block
    // up to its highest exit.
    add(
      new THREE.CylinderGeometry(0.9, 1.0, high - top + 0.2, 6),
      'piece',
      0,
      (top + high + 0.2) / 2,
      0
    );
    height = high + 0.2;
  }
  return { parts, height };
}

/** A column of stackers from `from` to `to`, counted in small stackers. */
export function columnParts(from: number, to: number): Part[] {
  const parts: Part[] = [];
  const small = (to - from) % 2;
  let h = from;
  for (; h + 2 <= to - small; h += 2) {
    parts.push({
      geometry: hexPrism(1.3, 2 * SMALL_STACKER - 0.015, h * SMALL_STACKER),
      role: 'stackerLarge',
      outline: true
    });
  }
  if (small) {
    parts.push({
      geometry: hexPrism(1.3, SMALL_STACKER - 0.015, h * SMALL_STACKER),
      role: 'stackerSmall',
      outline: true
    });
  }
  return parts;
}

/** One cell of a base plate: grey with a white hexagon, or a green one. */
export function plateCell(accent: boolean, y: number): Part[] {
  return [
    { geometry: hexPrism(CELL_RADIUS * 1.001, SMALL_STACKER, y), role: 'plate' },
    { geometry: hexFlat(CELL_RADIUS * 0.74, y + SMALL_STACKER + 0.004), role: 'plateCell' },
    ...(accent
      ? [
          {
            geometry: hexRingFlat(
              CELL_RADIUS * 0.74,
              CELL_RADIUS * 0.54,
              y + SMALL_STACKER + 0.008
            ),
            role: 'plateAccent' as Role
          }
        ]
      : [])
  ];
}

/** One cell of a clear layer: a pale see-through slab with a hexagonal hole. */
export function clearCell(y: number): Part[] {
  return [
    {
      geometry: hexRingFlat(CELL_RADIUS * 0.99, CELL_RADIUS * 0.55, y + SMALL_STACKER),
      role: 'clear',
      outline: true
    },
    { geometry: hexPrism(CELL_RADIUS * 0.99, SMALL_STACKER * 0.9, y), role: 'clear' }
  ];
}

/** A rail between two points: two grey bars with a web between them. */
export function railParts(kind: string, a: P3, b: P3): Part[] {
  const mid: P3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const pts =
    kind === 'Straight' || kind === 'Narrow' || kind === 'Slow'
      ? [a, b]
      : bezier(a, [mid[0], mid[1] - 0.5, mid[2]], b, 12);
  const offset = (p: P3, i: number, s: number): THREE.Vector3 => {
    const q = pts[Math.min(pts.length - 1, i + 1)];
    const r = pts[Math.max(0, i - 1)];
    const dx = q[0] - r[0];
    const dz = q[2] - r[2];
    const l = Math.hypot(dx, dz) || 1;
    return new THREE.Vector3(p[0] - (dz / l) * s, p[1] - 0.06, p[2] + (dx / l) * s);
  };
  const parts: Part[] = [];
  for (const s of [0.42, -0.42]) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p, i) => offset(p, i, s)));
    parts.push({
      geometry: new THREE.TubeGeometry(curve, Math.max(1, pts.length - 1) * 2, 0.11, 6),
      role: 'rail'
    });
  }
  // The web between the bars.
  const web: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [p, q] = [offset(pts[i], i, 0.42), offset(pts[i], i, -0.42)];
    const [r, s] = [offset(pts[i + 1], i + 1, -0.42), offset(pts[i + 1], i + 1, 0.42)];
    for (const v of [p, q, r, p, r, s]) web.push(v.x, v.y - 0.08, v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(web, 3));
  g.computeVertexNormals();
  parts.push({ geometry: g, role: 'railDark' });
  return parts;
}
