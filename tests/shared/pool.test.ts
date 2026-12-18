import { describe, expect, it } from 'vitest';
import { mapPool } from '../../src/shared/pool';

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('mapPool', () => {
  it('keeps the items’ order, whatever order the tasks finish in', async () => {
    const out = await mapPool([30, 5, 15, 1], 3, async (ms, i) => {
      await tick(ms);
      return `${i}:${ms}`;
    });
    expect(out).toEqual(['0:30', '1:5', '2:15', '3:1']);
  });

  it('never runs more than the limit at once', async () => {
    let running = 0;
    let most = 0;
    await mapPool(Array.from({ length: 8 }, (_, i) => i), 3, async (i) => {
      running += 1;
      most = Math.max(most, running);
      await tick(2 + (i % 3));
      running -= 1;
    });
    expect(most).toBe(3);
  });

  it('rejects with the first error', async () => {
    await expect(mapPool([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error('boom');
      return n;
    })).rejects.toThrow('boom');
  });

  it('handles an empty list', async () => {
    expect(await mapPool([], 3, async (n) => n)).toEqual([]);
  });
});
