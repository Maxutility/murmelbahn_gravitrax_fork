import { family, isTower } from './geometry';
import { pieceLabel } from './names';
import { t } from '$lib/i18n/messages';
import type { Lang } from '$lib/i18n/lang';
import type { Scene } from './types';

/** Stack of stackers in builder terms: "3 large + 1 small stacker". */
export function stackLabel(small: number, lang: Lang = 'en'): string {
  if (small <= 0) return '';
  return t(lang).steps.stack(Math.floor(small / 2), small % 2);
}

/** What a tile without stackers stands on, for "on the base plate". */
function supportLabel(scene: Scene, holder: number, lang: Lang): string {
  const m = t(lang).steps;
  const layer = scene.layers.find((l) => l.id === holder);
  if (layer) {
    return layer.kind === 'BaseLayerPiece' || layer.kind === 'BaseLayer'
      ? m.onThePlate
      : m.onTheLayer;
  }
  if (scene.walls.some((w) => w.balconies.some((b) => b.id === holder))) return m.onTheBalcony;
  const tile = scene.tiles.find((x) => x.retainer === holder);
  return tile ? m.onThePiece(pieceLabel(tile.kind, lang)) : '';
}

/** Short stack notation for plans: "3L+1S". */
export function stackShort(small: number, lang: Lang = 'en'): string {
  if (small <= 0) return '';
  return t(lang).steps.stackShort(Math.floor(small / 2), small % 2);
}

/** One piece put down in a step, with the stack it stands on. */
export interface Placement {
  /** Tile index, or `-1 - pillar index` for a pillar. */
  tile: number;
  label: string;
  stack: string;
}

/**
 * A stacker column put up on its own, before the piece that goes on it, with
 * how many large and small stackers it takes.
 */
export interface Stack {
  /** Tile index whose column this is, or `-1 - pillar index` for a pillar. */
  tile: number;
  large: number;
  small: number;
}

/**
 * A part and how many of it a step uses. `icon` names the part's picture: a
 * tile kind, or `stacker:large`, `stacker:small`, `rail:<Short|Medium|Long>`,
 * `rail:<kind>`, `layer:<kind>`, `plate`, `wall` or `balcony`.
 */
export interface PartCount {
  label: string;
  count: number;
  icon: string;
}

/** Counts of parts by label, remembering each label's picture. */
class Tally {
  private counts = new Map<string, PartCount>();
  add(label: string, icon: string, n = 1) {
    const c = this.counts.get(label);
    if (c) c.count += n;
    else this.counts.set(label, { label, count: n, icon });
  }
  list(): PartCount[] {
    return [...this.counts.values()].sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );
  }
}

/** Pieces added in one build step, by index into the scene's lists. */
export interface BuildStep {
  title: string;
  placements: Placement[];
  /** Columns put up on their own in this step, shown with their stacker counts. */
  stacks: Stack[];
  layers: number[];
  tiles: number[];
  /** Tiles whose stacker column is put up in this step. */
  columns: number[];
  pillars: number[];
  walls: number[];
  rails: number[];
  /** Parts this step uses, each with the key of its picture (see `PartCount`). */
  parts: PartCount[];
}

/**
 * Most different kinds of piece in one step, growing with the pieces per
 * step: finding each kind in the box is what makes a step hard, so small
 * steps stay simple and big ones may mix a little more. 3 kinds for up to 4
 * pieces, 6 for the default 8, at most 7.
 */
export function maxKinds(stepSize: number): number {
  return Math.max(2, Math.min(7, Math.round(stepSize * 0.6) + 1));
}

/**
 * Choices offered for pieces per step on the printed instructions. Up to 12
 * a busy step still fits on one landscape page or half a portrait page of US
 * Letter; with more, the pictures and lists of a big course spill over.
 */
export const STEP_SIZES = [3, 4, 5, 6, 8, 10, 12];

/** A pieces-per-step value from a link, or null for the automatic choice. */
export function parseStepSize(value: string | null): number | null {
  const n = Number(value);
  return value && Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

/**
 * Pieces per step chosen from the size of the course, balancing small steps
 * against a long list of them: about 4 plus one for every 20 tiles, from 4
 * to 12. A small course gets small steps, a big one bigger steps, so neither
 * runs to dozens of steps nor crams a step.
 */
export function autoStepSize(scene: Scene): number {
  return Math.max(4, Math.min(12, Math.round(4 + scene.tiles.length / 20)));
}

function stackerParts(heights: number[], parts: Tally, lang: Lang) {
  const m = t(lang).steps;
  for (const h of heights) {
    if (h <= 0) continue;
    if (h % 2 === 1) parts.add(m.smallStacker, 'stacker:small');
    const large = Math.floor(h / 2);
    if (large > 0) parts.add(m.largeStacker, 'stacker:large', large);
  }
}

/** Large and small stackers in a column `height` small stackers tall. */
function split(height: number): { large: number; small: number } {
  return { large: Math.floor(height / 2), small: height % 2 };
}

/**
 * Splits a course into build steps from the bottom up, the way GraviTrax
 * manuals do. Base plates come first. Then every stacker column that stands
 * on the plates goes up, pillars too, each labelled with its stackers (a
 * column is quick to stack, so these steps take twice the pieces). Then
 * tiles go in order of height, at most a handful per step; a tile on a clear
 * layer or a balcony brings the column under it along. A clear layer comes
 * in the step with the pillars that carry it, a wall once its first tower
 * stands, and a rail as soon as the tiles at both of its ends are placed.
 *
 * `stepSize` is the most pieces put down in one step. Changing it regroups
 * the same building order into more or fewer steps; the course stays the same.
 */
export function buildSteps(
  scene: Scene,
  lang: Lang = 'en',
  stepSize: number = autoStepSize(scene)
): BuildStep[] {
  const size = Math.max(1, Math.floor(stepSize));
  const m = t(lang).steps;
  const railLabel: Record<string, string> = {
    Short: m.shortRail,
    Medium: m.mediumRail,
    Long: m.longRail
  };
  const steps: BuildStep[] = [];
  const empty = (title: string): BuildStep => ({
    title,
    layers: [],
    placements: [],
    stacks: [],
    tiles: [],
    columns: [],
    pillars: [],
    walls: [],
    rails: [],
    parts: []
  });

  const plates = scene.layers
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.kind === 'BaseLayerPiece' || l.kind === 'BaseLayer');
  if (plates.length) {
    const first = empty(m.platesTitle);
    first.layers = plates.map(({ i }) => i);
    first.parts = [{ label: m.basePlate, count: plates.length, icon: 'plate' }];
    steps.push(first);
  }

  // Columns standing on the plates, then pillars, in rows across the board
  // so each step's columns are near each other.
  const plateIds = new Set(plates.map(({ l }) => l.id));
  const plateTop = Math.max(0, ...plates.map(({ l }) => l.upper));
  const columnDone = new Set<number>();
  const pillarDone = new Set<number>();
  const standing = [
    ...scene.tiles
      .map((t, i) => ({ tile: i, cell: t.cell, height: t.stackers, on: plateIds.has(t.holder) }))
      .filter((c) => c.on && c.height > 0 && !isTower(scene.tiles[c.tile].kind)),
    ...scene.pillars
      .map((p, i) => ({
        tile: -1 - i,
        cell: p.cell,
        height: p.upper - p.lower,
        on: p.lower <= plateTop
      }))
      .filter((c) => c.on && c.height > 0)
  ].sort((a, b) => a.cell[1] - b.cell[1] || a.cell[0] - b.cell[0]);
  for (let k = 0; k < standing.length; k += size * 2) {
    const step = empty(m.columnsTitle);
    const parts = new Tally();
    for (const c of standing.slice(k, k + size * 2)) {
      step.stacks.push({ tile: c.tile, ...split(c.height) });
      if (c.tile >= 0) {
        step.columns.push(c.tile);
        columnDone.add(c.tile);
      } else {
        step.pillars.push(-1 - c.tile);
        pillarDone.add(-1 - c.tile);
      }
      stackerParts([c.height], parts, lang);
    }
    step.parts = parts.list();
    steps.push(step);
  }

  // Everything above the plates, in the order a builder reaches its height.
  type Item = { kind: 'tile' | 'layer' | 'pillar' | 'wall'; index: number; level: number };
  const items: Item[] = [
    ...scene.tiles.map((t, index) => ({ kind: 'tile' as const, index, level: t.level })),
    ...scene.pillars
      .map((p, index) => ({ kind: 'pillar' as const, index, level: p.upper - 0.5 }))
      .filter((p) => !pillarDone.has(p.index)),
    ...scene.walls.map((w, index) => ({ kind: 'wall' as const, index, level: w.base })),
    ...scene.layers
      .map((l, index) => ({ l, index }))
      .filter(({ l }) => l.kind !== 'BaseLayerPiece' && l.kind !== 'BaseLayer')
      .map(({ l, index }) => ({ kind: 'layer' as const, index, level: l.lower + 0.5 }))
  ].sort((a, b) => a.level - b.level || a.index - b.index);

  const placedCells = new Map<string, number>();
  const railDone = new Set<number>();
  let current = empty('');
  let count = 0;
  const flush = () => {
    if (count === 0) return;
    const parts = new Tally();
    const columns: number[] = [];
    for (const i of current.tiles) {
      const t = scene.tiles[i];
      const fam = family(t.kind);
      if (fam !== 'stacker' || isTower(t.kind)) {
        const label = isTower(t.kind) ? m.stackerTower : pieceLabel(t.kind, lang);
        parts.add(label, t.kind);
      }
      // A column put up in an earlier step is already standing.
      if (!columnDone.has(i)) {
        columns.push(t.stackers);
        if (t.stackers > 0) current.columns.push(i);
      }
    }
    for (const i of current.pillars) columns.push(scene.pillars[i].upper - scene.pillars[i].lower);
    stackerParts(columns, parts, lang);
    for (const i of current.layers) {
      const kind = scene.layers[i].kind;
      parts.add(kind === 'SmallLayer' ? m.smallLayer : m.largeLayer, `layer:${kind}`);
    }
    for (const i of current.walls) {
      parts.add(m.wall, 'wall');
      const b = scene.walls[i].balconies.length;
      if (b) parts.add(m.balcony, 'balcony', b);
    }
    for (const i of current.rails) {
      const r = scene.rails[i];
      const label = (r.length && railLabel[r.length]) || pieceLabel(r.kind, lang);
      parts.add(label, r.length ? `rail:${r.length}` : `rail:${r.kind}`);
    }
    current.parts = parts.list();
    current.placements = current.tiles
      .filter((i) => family(scene.tiles[i].kind) !== 'stacker' || isTower(scene.tiles[i].kind))
      .map((i) => ({
        tile: i,
        label: pieceLabel(scene.tiles[i].kind, lang),
        stack:
          stackLabel(scene.tiles[i].stackers, lang) ||
          supportLabel(scene, scene.tiles[i].holder, lang)
      }))
      .concat(
        current.pillars.map((i) => ({
          tile: -1 - i,
          label: m.pillar,
          stack: stackLabel(scene.pillars[i].upper - scene.pillars[i].lower, lang)
        }))
      );
    const top = Math.max(
      ...current.tiles.map((i) => scene.tiles[i].level),
      ...current.layers.map((i) => scene.layers[i].upper),
      0
    );
    const large = Math.round(top / 2);
    current.title =
      current.layers.length && !current.tiles.length
        ? m.layerTitle
        : top > 1
          ? m.upTo(large)
          : m.ground;
    steps.push(current);
    current = empty('');
    count = 0;
  };

  // Kinds of tile in the current step: a step that would need more than
  // maxKinds different pieces is split, so its parts list stays short.
  const kindLimit = maxKinds(size);
  const kinds = new Set<string>();
  for (const item of items) {
    const kind = item.kind === 'tile' ? scene.tiles[item.index].kind : null;
    if (count >= size || (kind && !kinds.has(kind) && kinds.size >= kindLimit)) {
      flush();
      kinds.clear();
    }
    if (kind) kinds.add(kind);
    if (item.kind === 'tile') {
      current.tiles.push(item.index);
      const t = scene.tiles[item.index];
      placedCells.set(
        `${t.cell[0]},${t.cell[1]}`,
        Math.max(placedCells.get(`${t.cell[0]},${t.cell[1]}`) ?? -99, t.level)
      );
    } else if (item.kind === 'pillar') current.pillars.push(item.index);
    else if (item.kind === 'wall') current.walls.push(item.index);
    else current.layers.push(item.index);
    count += 1;

    // Rails whose two ends now both have a tile.
    scene.rails.forEach((r, i) => {
      if (railDone.has(i)) return;
      const ready = r.ends.every((e) => placedCells.has(`${e.cell[0]},${e.cell[1]}`));
      if (!ready) return;
      const highest = Math.max(...r.ends.map((e) => (e.point ? e.point[1] : 0)));
      const reached = item.level * 0.36 + 1 >= highest || item === items[items.length - 1];
      if (reached) {
        railDone.add(i);
        current.rails.push(i);
      }
    });
  }
  // Rails left over end the build.
  scene.rails.forEach((_, i) => {
    if (!railDone.has(i)) current.rails.push(i);
  });
  if (current.rails.length && count === 0) count = 1;
  flush();
  return steps;
}
