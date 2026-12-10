// Draws the pictures of printed building instructions, in the style of the
// GraviTrax set manuals: the course from the front and above, the same view
// for every step, cel-shaded white pieces with clean dark outlines, earlier
// steps faint, and labels drawn flat on top of the picture.
//
// Outlines come from a second drawing of the scene that records, for every
// pixel, the surface's direction, its depth and which part it belongs to. A
// last pass draws a line wherever one of those changes sharply between
// neighbouring pixels: round every part, along creases and channel rims, and
// between two pieces that touch. Pictures are drawn at twice their size and
// scaled down, so the lines come out smooth.

import * as THREE from 'three';
import {
  CELL_RADIUS,
  cellCentre,
  layerCells,
  levelHeight,
  SMALL_STACKER
} from '$lib/scene/geometry';
import type { SceneResponse } from '$lib/scene/types';
import type { BuildStep } from '$lib/scene/steps';
import {
  type Part,
  type Role,
  clearCell,
  columnParts,
  hexPrism,
  plateCell,
  railParts,
  tileModel
} from './pieces';
import { STYLE } from './style';

/** Degrees the view looks down from the horizontal, as in the manuals. */
const ELEVATION = 52;
/** Courses wider than this (world units) get each step framed on its own area. */
const ZOOM_OVER = 110;
/** The least area a zoomed step shows, so its pieces keep their surroundings. */
const ZOOM_MIN = 42;
/** Pictures are drawn this many times larger, then scaled down. */
const SUPERSAMPLE = 2;

export interface ManualStage {
  /** The course built up to and including `step`, as a JPEG data URL. */
  picture(step: number, width: number, height: number): string;
  /** A picture of one part on a white background, as a PNG data URL. */
  icon(key: string, size: number): string;
  dispose(): void;
}

type Materials = Record<Role, THREE.Material>;

/** Roles drawn see-through: they get no outline and hide no outline. Clear
 * layers do get one, pale blue as the manuals draw them. */
const SEE_THROUGH = new Set<Role>(['glass', 'greenGlass']);
/** Roles of the base plates: no lines inside them, they are the table. */
const PLATE = new Set<Role>(['plate', 'plateCell', 'plateAccent']);

/** Three flat tones per colour: lit tops, sides, and sides in shade. */
function toonRamp(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([168, 214, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * Materials for pieces of the current step, of earlier steps (`ghost`, paler)
 * and for pieces in front of a new one (`xray`, paler and see-through).
 */
function materials(ghost: boolean, ramp: THREE.Texture, xray = false): Materials {
  const tint = (c: number, fades = true) =>
    (ghost || xray) && fades
      ? new THREE.Color(c).lerp(new THREE.Color(0xffffff), STYLE.ghostMix)
      : new THREE.Color(c);
  const faint = (fades: boolean) =>
    xray && fades ? { transparent: true, opacity: 0.3, depthWrite: false } : {};
  const toon = (c: number, fades = true) =>
    new THREE.MeshToonMaterial({
      color: tint(c, fades),
      gradientMap: ramp,
      side: THREE.DoubleSide,
      ...faint(fades)
    });
  const shaded = (c: number) =>
    new THREE.MeshToonMaterial({
      color: tint(c),
      gradientMap: ramp,
      vertexColors: true,
      side: THREE.DoubleSide,
      ...faint(true)
    });
  const see = (c: number, opacity: number) =>
    new THREE.MeshToonMaterial({
      color: tint(c),
      gradientMap: ramp,
      transparent: true,
      opacity: ghost ? opacity * 0.5 : opacity,
      depthWrite: false,
      side: THREE.DoubleSide
    });
  return {
    piece: toon(STYLE.piece),
    tile: shaded(STYLE.piece),
    greenTile: shaded(STYLE.green),
    green: toon(STYLE.green),
    glass: see(0xeef6fb, 0.3),
    greenGlass: see(STYLE.green, 0.4),
    plate: toon(STYLE.plate, false),
    plateCell: toon(STYLE.plateCell, false),
    plateAccent: toon(STYLE.plateAccent, false),
    stackerLarge: toon(STYLE.stackerLarge),
    stackerSmall: toon(STYLE.stackerSmall),
    clear: see(STYLE.clear, 0.5),
    rail: toon(STYLE.rail),
    railDark: toon(STYLE.railDark),
    marble: toon(STYLE.marble),
    wall: toon(STYLE.wall),
    hole: toon(0x2b3033)
  };
}

/** Plate cells about one in five of which are green, as on the real plates. */
function accentCell(q: number, r: number): boolean {
  return (((q - r) % 5) + 5) % 5 === 0 && ((q % 2) + 2) % 2 === 0;
}

// Tiles carry their channel shading as vertex colours; where that is darker
// than the flat top, the surface counts as channel, so a line is drawn along
// every channel's rim.
const NORMAL_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying float vChannel;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    #ifdef USE_COLOR
      vChannel = color.r;
    #else
      vChannel = 1.0;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
// The surface direction facing the camera, and in alpha the part's id.
const NORMAL_FRAGMENT = /* glsl */ `
  uniform float part;
  varying vec3 vNormal;
  varying float vChannel;
  void main() {
    vec3 n = normalize(vNormal);
    if (n.z < 0.0) n = -n;
    gl_FragColor = vec4(n * 0.5 + 0.5, part * 0.98 + 0.01 + (vChannel < 0.96 ? 0.004 : 0.0));
  }
`;
// Lines from two drawings of directions, depths and ids: one of everything,
// drawn pale, and one of the current step's pieces on the plates, drawn dark
// over it, so new pieces keep their outlines even behind earlier ones.
const COMPOSE_FRAGMENT = /* glsl */ `
  uniform sampler2D tColor;
  uniform sampler2D tNormalAll;
  uniform sampler2D tDepthAll;
  uniform sampler2D tNormalNew;
  uniform sampler2D tDepthNew;
  uniform vec2 texel;
  uniform float depthRange;
  uniform float radius;
  uniform vec3 ink;
  uniform vec3 ghostInk;
  varying vec2 vUv;

  float edgeAt(sampler2D tN, sampler2D tD) {
    vec4 n0 = texture2D(tN, vUv);
    float d0 = texture2D(tD, vUv).x * depthRange;
    float edge = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * texel * radius;
      vec4 n = texture2D(tN, uv);
      float d = texture2D(tD, uv).x * depthRange;
      float depthStep = abs(d - d0) > 0.35 ? 1.0 : 0.0;
      bool solid = n0.a > 0.0 && n.a > 0.0;
      float normalStep =
        (solid && dot(n0.xyz * 2.0 - 1.0, n.xyz * 2.0 - 1.0) < 0.8) ? 1.0 : 0.0;
      float partStep = abs(n.a - n0.a) > 0.002 ? 1.0 : 0.0;
      edge = max(edge, max(depthStep, max(normalStep, partStep)));
    }
    return edge;
  }

  void main() {
    vec3 colour = texture2D(tColor, vUv).rgb;
    colour = mix(colour, ghostInk, edgeAt(tNormalAll, tDepthAll));
    colour = mix(colour, ink, edgeAt(tNormalNew, tDepthNew));
    gl_FragColor = vec4(colour, 1.0);
  }
`;

interface Anchor {
  anchor: THREE.Vector3;
}

export function createManualStage(
  host: HTMLElement,
  data: SceneResponse,
  steps: BuildStep[]
): ManualStage {
  const scene = data.scene;
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  host.appendChild(renderer.domElement);

  const ramp = toonRamp();
  const normal = materials(false, ramp);
  const ghost = materials(true, ramp);
  const xray = materials(true, ramp, true);
  const disposables: { dispose(): void }[] = [renderer, ramp];
  for (const m of [...Object.values(normal), ...Object.values(ghost), ...Object.values(xray)])
    disposables.push(m);

  // Every part gets its own id, so a line is drawn where two parts meet;
  // the plates share one, so their cells run into each other.
  let nextPart = 1;
  const partId = () => ((nextPart++ * 37) % 97) / 97;
  /** A mesh for a part, placed by `at`, with its outline material. */
  let meshCount = 0;
  const mesh = (part: Part, at: THREE.Matrix4, id: number): THREE.Mesh => {
    const m = new THREE.Mesh(part.geometry, normal[part.role]);
    m.userData.role = part.role;
    m.userData.uid = ++meshCount;
    if (SEE_THROUGH.has(part.role)) {
      m.layers.set(1);
    } else {
      const outline = new THREE.ShaderMaterial({
        vertexShader: NORMAL_VERTEX,
        fragmentShader: NORMAL_FRAGMENT,
        uniforms: { part: { value: PLATE.has(part.role) ? 0 : id } },
        vertexColors: !!part.geometry.getAttribute('color'),
        side: THREE.DoubleSide
      });
      m.userData.outline = outline;
      disposables.push(outline);
    }
    m.applyMatrix4(at);
    disposables.push(part.geometry);
    return m;
  };

  // Models are shared by every tile of the same kind and turn.
  const tileModels = new Map<string, ReturnType<typeof tileModel>>();
  const modelOf = (kind: string, rotation: number) => {
    const key = `${kind}:${rotation}`;
    let model = tileModels.get(key);
    if (!model) {
      model = tileModel(scene, kind, rotation);
      tileModels.set(key, model);
    }
    return model;
  };
  const place = (parts: Part[], x: number, y: number, z: number): THREE.Group => {
    const g = new THREE.Group();
    const at = new THREE.Matrix4().makeTranslation(x, y, z);
    for (const p of parts) g.add(mesh(p, at, partId()));
    return g;
  };

  const plateCells = new Set(
    scene.layers.filter((l) => l.kind === 'BaseLayerPiece').map((l) => `${l.cell[0]},${l.cell[1]}`)
  );

  // The pieces of each step, built once.
  const world = new THREE.Group();
  // The app shows courses mirrored relative to the save format's axes.
  world.scale.z = -1;
  const stepGroups: { group: THREE.Group; stacks: Anchor[] }[] = [];
  for (const step of steps) {
    const group = new THREE.Group();
    const stacks: Anchor[] = [];
    for (const li of step.layers) {
      const layer = scene.layers[li];
      const { cells } = layerCells(layer.kind, layer.cell, plateCells);
      const y = levelHeight(layer.lower);
      const base = layer.kind === 'BaseLayerPiece' || layer.kind === 'BaseLayer';
      for (const c of cells) {
        const q = layer.cell[0] + c[0];
        const r = layer.cell[1] + c[1];
        const [x, z] = cellCentre([q, r]);
        group.add(place(base ? plateCell(accentCell(q, r), 0) : clearCell(0), x, y, z));
      }
    }
    for (const ti of step.columns) {
      const t = scene.tiles[ti];
      const [x, z] = cellCentre(t.cell);
      group.add(place(columnParts(t.level - t.stackers, t.level), x, 0, z));
    }
    for (const pi of step.pillars) {
      const p = scene.pillars[pi];
      const [x, z] = cellCentre(p.cell);
      group.add(place(columnParts(p.lower, p.upper), x, 0, z));
    }
    for (const ti of step.tiles) {
      const t = scene.tiles[ti];
      const [x, z] = cellCentre(t.cell);
      group.add(place(modelOf(t.kind, t.rotation).parts, x, levelHeight(t.level), z));
    }
    for (const ri of step.rails) {
      const rail = scene.rails[ri];
      const [a, b] = rail.ends.map((e) => e.point);
      if (a && b) group.add(place(railParts(rail.kind, a, b), 0, 0, 0));
    }
    for (const wi of step.walls) {
      const wall = scene.walls[wi];
      const [ax, az] = cellCentre(wall.from);
      const [bx, bz] = cellCentre(wall.to);
      const rows = Math.max(5, ...wall.balconies.map((b) => b.row + 1));
      const h = rows * 2 * SMALL_STACKER + SMALL_STACKER;
      const len = Math.hypot(bx - ax, bz - az);
      const at = new THREE.Matrix4()
        .makeTranslation((ax + bx) / 2, levelHeight(wall.base) + h / 2, (az + bz) / 2)
        .multiply(new THREE.Matrix4().makeRotationY(-Math.atan2(bz - az, bx - ax)));
      group.add(
        mesh({ geometry: new THREE.BoxGeometry(len, h, 0.35), role: 'wall' }, at, partId())
      );
      for (const b of wall.balconies) {
        const [x, z] = cellCentre(b.cell);
        group.add(
          place(
            [{ geometry: hexPrism(2.2, SMALL_STACKER), role: 'piece' }],
            x,
            levelHeight(b.level - 1),
            z
          )
        );
      }
    }
    world.add(group);

    // Where labels go: on top of each column put up in this step.
    const anchor = (cell: [number, number], top: number) => {
      const [x, z] = cellCentre(cell);
      return { anchor: new THREE.Vector3(x, top, -z) };
    };
    for (const st of step.stacks) {
      const t = st.tile >= 0 ? scene.tiles[st.tile] : null;
      const pillar = st.tile < 0 ? scene.pillars[-1 - st.tile] : null;
      stacks.push(
        t ? anchor(t.cell, levelHeight(t.level)) : anchor(pillar!.cell, levelHeight(pillar!.upper))
      );
    }
    stepGroups.push({ group, stacks });
  }
  world.updateMatrixWorld(true);
  // The pieces decide the frame, with a cell's margin of board round them,
  // so the course fills the picture.
  const board = new THREE.Box3().setFromObject(world);
  const all = new THREE.Box3();
  world.traverse((o) => {
    if (o instanceof THREE.Mesh && !PLATE.has(o.userData.role)) all.expandByObject(o);
  });
  if (all.isEmpty()) all.copy(board);
  else {
    all.expandByVector(new THREE.Vector3(CELL_RADIUS * 1.2, 0, CELL_RADIUS * 1.2));
    all.min.y = board.min.y;
    all.intersect(board);
  }

  const lights = (target: THREE.Scene) => {
    target.add(new THREE.HemisphereLight(0xffffff, 0x9aa2a6, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-0.55, 1.5, 1.0);
    target.add(sun);
  };
  const scene3 = new THREE.Scene();
  scene3.add(world);
  lights(scene3);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
  camera.layers.enableAll();
  const viewDir = new THREE.Vector3(
    0,
    Math.sin((ELEVATION * Math.PI) / 180),
    Math.cos((ELEVATION * Math.PI) / 180)
  );

  /** Points `cam` along `dir` at `box`, fitting it into a `w` by `h` picture with a margin. */
  const frame = (
    cam: THREE.OrthographicCamera,
    dir: THREE.Vector3,
    box: THREE.Box3,
    w: number,
    h: number,
    margin = 0.05,
    within?: THREE.Box3
  ) => {
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    cam.position.copy(centre).addScaledVector(dir, size + 20);
    cam.up.set(0, 1, 0);
    cam.lookAt(centre);
    cam.updateMatrixWorld();
    const b2 = new THREE.Box2();
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const p = new THREE.Vector3(x, y, z).applyMatrix4(cam.matrixWorldInverse);
          b2.expandByPoint(new THREE.Vector2(p.x, p.y));
        }
    let halfW = (b2.max.x - b2.min.x) / 2;
    let halfH = (b2.max.y - b2.min.y) / 2;
    let cx = (b2.max.x + b2.min.x) / 2;
    let cy = (b2.max.y + b2.min.y) / 2;
    if (halfW / halfH > w / h) halfH = halfW / (w / h);
    else halfW = halfH * (w / h);
    halfW *= 1 + margin * 2;
    halfH *= 1 + margin * 2;
    // Where the picture has room to spare, slide it along the board rather
    // than show empty table beside it.
    if (within) {
      const r = new THREE.Box2();
      for (const x of [within.min.x, within.max.x])
        for (const y of [within.min.y, within.max.y])
          for (const z of [within.min.z, within.max.z]) {
            const p = new THREE.Vector3(x, y, z).applyMatrix4(cam.matrixWorldInverse);
            r.expandByPoint(new THREE.Vector2(p.x, p.y));
          }
      const slide = (c: number, half: number, lo: number, hi: number) =>
        hi - lo <= half * 2 ? (lo + hi) / 2 : Math.min(Math.max(c, lo + half), hi - half);
      cx = slide(cx, halfW, r.min.x, r.max.x);
      cy = slide(cy, halfH, r.min.y, r.max.y);
    }
    Object.assign(cam, {
      left: cx - halfW,
      right: cx + halfW,
      top: cy + halfH,
      bottom: cy - halfH
    });
    cam.near = 1;
    cam.far = size * 2 + 40;
    cam.updateProjectionMatrix();
  };

  /** The area of `step`'s new pieces, grown to at least ZOOM_MIN and kept inside the course. */
  const stepBox = (step: number): THREE.Box3 => {
    const box = new THREE.Box3().setFromObject(stepGroups[step].group);
    if (box.isEmpty()) return all.clone();
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    const half = new THREE.Vector3(
      Math.max(s.x, ZOOM_MIN) / 2,
      s.y / 2,
      Math.max(s.z, ZOOM_MIN * 0.7) / 2
    );
    const grown = new THREE.Box3(c.clone().sub(half), c.clone().add(half));
    grown.min.y = all.min.y;
    grown.max.y = Math.max(grown.max.y, box.max.y);
    return grown.intersect(all.clone().expandByScalar(2)).union(box);
  };

  // Targets and the last pass that draws the outlines over the shaded picture.
  const colourTarget = new THREE.WebGLRenderTarget(1, 1, { samples: 4 });
  const idTarget = () =>
    new THREE.WebGLRenderTarget(1, 1, {
      // Half floats keep part ids and the channel mark apart exactly.
      type: THREE.HalfFloatType,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType)
    });
  const allTarget = idTarget();
  const newTarget = idTarget();
  disposables.push(colourTarget, allTarget, newTarget);
  const compose = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: COMPOSE_FRAGMENT,
    uniforms: {
      tColor: { value: colourTarget.texture },
      tNormalAll: { value: allTarget.texture },
      tDepthAll: { value: allTarget.depthTexture },
      tNormalNew: { value: newTarget.texture },
      tDepthNew: { value: newTarget.depthTexture },
      texel: { value: new THREE.Vector2() },
      depthRange: { value: 1 },
      radius: { value: 1.6 },
      ink: { value: new THREE.Color(STYLE.outline) },
      ghostInk: { value: new THREE.Color(STYLE.ghostOutline) }
    },
    depthTest: false,
    depthWrite: false
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compose);
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  disposables.push(compose, quad.geometry);

  /** Draws `target` through `cam` with outlines, `w` by `h`, onto a 2D canvas. */
  const draw = (target: THREE.Scene, cam: THREE.OrthographicCamera, w: number, h: number) => {
    const W = w * SUPERSAMPLE;
    const H = h * SUPERSAMPLE;
    renderer.setSize(W, H, false);
    colourTarget.setSize(W, H);
    allTarget.setSize(W, H);
    newTarget.setSize(W, H);
    // Shaded colours, see-through parts included.
    cam.layers.enableAll();
    renderer.setRenderTarget(colourTarget);
    renderer.setClearColor(STYLE.background, 1);
    renderer.clear();
    renderer.render(target, cam);
    // Directions, depths and part ids of the solid parts.
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    target.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData.outline) {
        swapped.push([o, o.material]);
        o.material = o.userData.outline;
      }
    });
    cam.layers.set(0);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(allTarget);
    renderer.clear();
    renderer.render(target, cam);
    // Again with only the current step's pieces, on the plates.
    const hidden: THREE.Mesh[] = [];
    for (const [o] of swapped) {
      // Clear layers and rails keep pale outlines: the manuals draw clear
      // layers that way, and a dark line would swallow a thin rail.
      const pale = o.userData.faded || ['clear', 'rail', 'railDark'].includes(o.userData.role);
      if (pale && !PLATE.has(o.userData.role) && o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    }
    renderer.setRenderTarget(newTarget);
    renderer.clear();
    renderer.render(target, cam);
    for (const o of hidden) o.visible = true;
    for (const [o, m] of swapped) o.material = m;
    cam.layers.enableAll();
    // Outlines over the colours.
    compose.uniforms.texel.value.set(1 / W, 1 / H);
    compose.uniforms.depthRange.value = cam.far - cam.near;
    compose.uniforms.radius.value = 1.2 * SUPERSAMPLE * Math.max(0.6, Math.min(1.2, h / 1000));
    renderer.setRenderTarget(null);
    renderer.render(quadScene, quadCamera);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(renderer.domElement, 0, 0, w, h);
    return { canvas, ctx };
  };

  const project = (v: THREE.Vector3, w: number, h: number): [number, number] => {
    const p = v.clone().project(camera);
    return [((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h];
  };

  function picture(step: number, width: number, height: number): string {
    stepGroups.forEach((g, i) => {
      g.group.visible = i <= step;
      const faded = i < step;
      g.group.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.userData.role) return;
        o.material = (faded ? ghost : normal)[o.userData.role as Role];
        o.userData.faded = faded;
      });
    });
    const size = all.getSize(new THREE.Vector3());
    const zoom = Math.max(size.x, size.z) > ZOOM_OVER && steps[step].layers.length === 0;
    frame(camera, viewDir, zoom ? stepBox(step) : all, width, height, 0.05, board);
    // Whatever stands in front of a new piece is drawn see-through.
    for (const o of occluders(step, width, height)) {
      o.material = xray[o.userData.role as Role];
    }
    const { canvas, ctx } = draw(scene3, camera, width, height);
    drawLabels(ctx, step, width, height);
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  // Visibility check: every solid part drawn in a flat colour that encodes
  // its number, once with everything and once with only the new pieces.
  const idTarget2 = new THREE.WebGLRenderTarget(1, 1);
  disposables.push(idTarget2);
  const idMaterial = (o: THREE.Mesh): THREE.Material => {
    let m = o.userData.idMat as THREE.MeshBasicMaterial | undefined;
    if (!m) {
      const uid = o.userData.uid as number;
      m = new THREE.MeshBasicMaterial({
        color: new THREE.Color(
          (uid & 255) / 255,
          ((uid >> 8) & 255) / 255,
          ((uid >> 16) & 255) / 255
        ),
        side: THREE.DoubleSide
      });
      o.userData.idMat = m;
      disposables.push(m);
    }
    return m;
  };
  const readIds = (w: number, h: number, only: (o: THREE.Mesh) => boolean): Uint32Array => {
    const meshes: [THREE.Mesh, THREE.Material | THREE.Material[], boolean][] = [];
    scene3.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData.outline && !PLATE.has(o.userData.role)) {
        meshes.push([o, o.material, o.visible]);
        o.material = idMaterial(o);
        if (!only(o)) o.visible = false;
      }
    });
    camera.layers.set(0);
    idTarget2.setSize(w, h);
    renderer.setRenderTarget(idTarget2);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene3, camera);
    const buffer = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(idTarget2, 0, 0, w, h, buffer);
    renderer.setRenderTarget(null);
    camera.layers.enableAll();
    for (const [o, m, v] of meshes) {
      o.material = m;
      o.visible = v;
    }
    const ids = new Uint32Array(w * h);
    for (let i = 0; i < w * h; i++)
      ids[i] = buffer[i * 4] | (buffer[i * 4 + 1] << 8) | (buffer[i * 4 + 2] << 16);
    return ids;
  };

  /**
   * The parts that hide more than a sliver of a new piece: earlier pieces in
   * front of it, or a column standing ready for a later step.
   */
  function occluders(step: number, width: number, height: number): THREE.Mesh[] {
    const w = Math.max(1, Math.round(width / 2));
    const h = Math.max(1, Math.round(height / 2));
    // Later steps are hidden, so whatever is drawn and not faded is new.
    const isNew = (o: THREE.Mesh) => !o.userData.faded;
    const everything = readIds(w, h, (o) => o.visible);
    const fresh = readIds(w, h, (o) => o.visible && isNew(o));
    const seen = new Map<number, number>();
    const hiddenBy = new Map<number, Map<number, number>>();
    for (let i = 0; i < w * h; i++) {
      const n = fresh[i];
      if (!n) continue;
      seen.set(n, (seen.get(n) ?? 0) + 1);
      const a = everything[i];
      if (a && a !== n) {
        const by = hiddenBy.get(n) ?? new Map<number, number>();
        by.set(a, (by.get(a) ?? 0) + 1);
        hiddenBy.set(n, by);
      }
    }
    const blocking = new Set<number>();
    for (const [n, by] of hiddenBy) {
      const total = seen.get(n) ?? 1;
      for (const [a, count] of by) if (count / total > 0.08 && count > 6) blocking.add(a);
    }
    const out: THREE.Mesh[] = [];
    scene3.traverse((o) => {
      if (o instanceof THREE.Mesh && blocking.has(o.userData.uid)) out.push(o);
    });
    return out;
  }

  /**
   * Stacker counts on the columns put up in this step, kept apart. Pieces get
   * no labels: as in the manuals, the paler earlier steps show what is new.
   */
  function drawLabels(ctx: CanvasRenderingContext2D, step: number, w: number, h: number) {
    const unit = h / 17;
    const taken: { x: number; y: number; r: number }[] = [];
    const free = (x: number, y: number, r: number) =>
      taken.every((t) => Math.hypot(t.x - x, t.y - y) > t.r + r + 3);
    // Up first, then round the column in widening rings, until the badge
    // covers neither another badge nor a column.
    const spot = (ax: number, ay: number, r: number): [number, number] => {
      const lift = unit * 1.5;
      const angles = [-90, -60, -120, -30, -150, 0, 180, 30, 150].map((d) => (d * Math.PI) / 180);
      for (let ring = 0; ring < 4; ring++) {
        for (const angle of angles) {
          const d = lift + ring * r * 1.3;
          const x = ax + Math.cos(angle) * d;
          const y = ay + Math.sin(angle) * d;
          if (free(x, y, r) && y > r && x > r && x < w - r && y < h - r) return [x, y];
        }
      }
      return [ax, ay - lift];
    };
    const { stacks } = stepGroups[step];
    // The tops of this step's columns are kept clear of badges.
    for (const s of stacks) {
      const [ax, ay] = project(s.anchor, w, h);
      taken.push({ x: ax, y: ay + unit * 0.4, r: unit * 0.75 });
    }
    ctx.lineWidth = Math.max(1.5, unit * 0.08);
    ctx.strokeStyle = STYLE.badgeInk;
    stacks.forEach((s, i) => {
      const st = steps[step].stacks[i];
      const [ax, ay] = project(s.anchor, w, h);
      const r = unit * 0.62;
      const cells = (st.large ? 1 : 0) + (st.small ? 1 : 0);
      const [x, y] = spot(ax, ay, r * cells);
      taken.push({ x, y, r: r * cells });
      leader(ctx, ax, ay, x, y + r);
      let cx = x - (cells - 1) * r;
      if (st.large) {
        hexBadge(ctx, cx, y, r, String(st.large), STYLE.stackerLarge, '#1d2225');
        cx += r * 2;
      }
      if (st.small) hexBadge(ctx, cx, y, r, String(st.small), STYLE.stackerSmall, '#ffffff');
    });
  }

  function leader(ctx: CanvasRenderingContext2D, ax: number, ay: number, x: number, y: number) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(x, y);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = STYLE.badgeInk;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ax, ay, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = STYLE.badgeInk;
    ctx.fill();
  }

  function hexBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    label: string,
    fill: number,
    ink: string
  ) {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k;
      const px = x + r * Math.cos(a);
      const py = y + r * Math.sin(a);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = `#${fill.toString(16).padStart(6, '0')}`;
    ctx.fill();
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.strokeStyle = STYLE.badgeInk;
    ctx.stroke();
    text(ctx, label, x, y, r * 1.1, ink);
  }

  function text(
    ctx: CanvasRenderingContext2D,
    s: string,
    x: number,
    y: number,
    size: number,
    ink: string
  ) {
    ctx.fillStyle = ink;
    ctx.font = `700 ${Math.round(size * (s.length > 1 ? 0.85 : 1))}px 'Archivo Variable', 'Barlow Condensed', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x, y + size * 0.04);
  }

  // Part pictures: one piece alone, from the front left and a little above.
  const iconCache = new Map<string, string>();
  const iconDir = new THREE.Vector3(0.55, 0.8, 0.9).normalize();
  function icon(key: string, size: number): string {
    const cacheKey = `${key}@${size}`;
    const hit = iconCache.get(cacheKey);
    if (hit) return hit;
    const group = new THREE.Group();
    for (const p of iconParts(key)) group.add(mesh(p, new THREE.Matrix4(), partId()));
    const iconScene = new THREE.Scene();
    iconScene.add(group);
    lights(iconScene);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    frame(cam, iconDir, new THREE.Box3().setFromObject(group), size, size, 0.04);
    const { canvas } = draw(iconScene, cam, size, size);
    const url = canvas.toDataURL('image/png');
    iconCache.set(cacheKey, url);
    return url;
  }

  function iconParts(key: string): Part[] {
    if (key === 'stacker:large') return columnParts(0, 2);
    if (key === 'stacker:small') return columnParts(0, 1);
    if (key === 'plate') {
      const parts: Part[] = [];
      for (const [q, r] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, -1],
        [-1, 1],
        [-1, 0],
        [0, -1]
      ] as [number, number][]) {
        const [x, z] = cellCentre([q, r]);
        for (const p of plateCell(accentCell(q, r + 1), 0)) {
          p.geometry.translate(x, 0, z);
          parts.push(p);
        }
      }
      return parts;
    }
    if (key.startsWith('layer:')) {
      const parts: Part[] = [];
      for (const [q, r] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, -1],
        [-1, 1],
        [-1, 0],
        [0, -1]
      ] as [number, number][]) {
        const [x, z] = cellCentre([q, r]);
        for (const p of clearCell(0)) {
          p.geometry.translate(x, 0, z);
          parts.push(p);
        }
      }
      return parts;
    }
    if (key.startsWith('rail:')) {
      const length = { Short: 6, Medium: 10, Long: 15 }[key.slice(5)] ?? 8;
      return railParts('Straight', [-length / 2, 0.3, 0], [length / 2, 0.3, 0]);
    }
    if (key === 'wall') return [{ geometry: new THREE.BoxGeometry(6, 4, 0.35), role: 'wall' }];
    if (key === 'balcony') return [{ geometry: hexPrism(2.2, SMALL_STACKER), role: 'piece' }];
    return tileModel(scene, key, 0).parts;
  }

  return {
    picture,
    icon,
    dispose() {
      for (const d of disposables) d.dispose();
      renderer.domElement.remove();
    }
  };
}
