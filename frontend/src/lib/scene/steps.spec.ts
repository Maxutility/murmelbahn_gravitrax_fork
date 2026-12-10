import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { autoStepSize, buildSteps, maxKinds } from './steps';
import type { SceneResponse } from './types';

const fixture = (name: string): SceneResponse =>
  JSON.parse(readFileSync(new URL(`../../../e2e/fixtures/${name}`, import.meta.url), 'utf8'));

describe('maxKinds', () => {
  it('grows with the pieces per step, from 3 to at most 7', () => {
    expect([3, 4, 5, 6, 8, 10, 12].map(maxKinds)).toEqual([3, 3, 4, 5, 6, 7, 7]);
  });
});

describe('autoStepSize', () => {
  const sized = (n: number) =>
    autoStepSize({ tiles: Array.from({ length: n }) } as unknown as Parameters<
      typeof autoStepSize
    >[0]);
  it('gives bigger steps to bigger courses, from 4 to 12', () => {
    expect([0, 15, 32, 60, 124, 400].map(sized)).toEqual([4, 5, 6, 7, 10, 12]);
  });
});

describe('buildSteps', () => {
  for (const name of ['finish.scene.json', 'lost.scene.json']) {
    const { scene } = fixture(name);
    for (const size of [3, 8, 12]) {
      const steps = buildSteps(scene, 'en', size);

      it(`${name}, ${size} per step: every tile placed exactly once`, () => {
        const placed = steps.flatMap((s) => s.tiles).sort((a, b) => a - b);
        expect(placed).toEqual(scene.tiles.map((_, i) => i));
      });

      it(`${name}, ${size} per step: no step too big or too varied`, () => {
        for (const s of steps) {
          expect(s.tiles.length + s.pillars.length + s.walls.length).toBeLessThanOrEqual(size);
          expect(new Set(s.tiles.map((i) => scene.tiles[i].kind)).size).toBeLessThanOrEqual(
            maxKinds(size)
          );
        }
      });
    }

    it(`${name}: columns on the plates go up first, each once`, () => {
      const steps = buildSteps(scene);
      const stacked = steps.flatMap((s) => s.stacks.map((st) => st.tile));
      expect(new Set(stacked).size).toBe(stacked.length);
      const first = steps.findIndex((s) => s.stacks.length > 0);
      const firstTiles = steps.findIndex((s) => s.tiles.length > 0);
      if (first >= 0) expect(first).toBeLessThan(firstTiles);
    });
  }
});
