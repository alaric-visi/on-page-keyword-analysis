/** Where in the text a term is used: binned counts, first use and how many tenths of the text use it. */
import type { Spread } from './types';

/** Slices of the text in a term's spread. */
export const SPREAD_BINS = 40;

/** The slice, out of `slices`, that holds a position from 0 to 1. */
const sliceAt = (at: number, slices: number): number => Math.min(slices - 1, Math.floor(at * slices));

export class SpreadCounter {
  private readonly bins = new Array<number>(SPREAD_BINS).fill(0);
  private readonly tenths = new Set<number>();
  private first = Infinity;

  /** Record a use at a position in the text, from 0 to 1. */
  add(at: number): void {
    this.bins[sliceAt(at, SPREAD_BINS)] += 1;
    this.tenths.add(sliceAt(at, 10));
    this.first = Math.min(this.first, at);
  }

  result(): Spread {
    return { bins: this.bins, first: this.tenths.size ? Math.round(this.first * 100) : 0, coverage: this.tenths.size };
  }
}
