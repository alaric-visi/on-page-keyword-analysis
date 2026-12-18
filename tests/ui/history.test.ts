// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { previousRun, saveHistory, signed, type HistoryEntry } from '../../src/ui/history';

const entry = (over: Partial<HistoryEntry>): HistoryEntry => ({
  params: 'url=x',
  url: 'https://example.com/a',
  title: 'A',
  score: 70,
  competitors: 0,
  target: '',
  at: '2026-12-01T10:00:00.000Z',
  ...over
});

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<details id="history-details"><span id="history-count"></span><ul id="history-list"></ul></details>';
});

describe('previousRun', () => {
  it('finds the latest run of the same page and target, matching URLs and keywords loosely', () => {
    saveHistory(entry({ params: 'p1', score: 60, target: 'Compost', at: '2026-12-01T10:00:00.000Z' }));
    saveHistory(entry({ params: 'p2', score: 64, target: 'compost', at: '2026-12-02T10:00:00.000Z' }));
    saveHistory(entry({ params: 'p3', score: 90, target: 'worms' }));
    expect(previousRun('  https://EXAMPLE.com/a', ' COMPOST ')).toEqual({ score: 64, at: '2026-12-02T10:00:00.000Z' });
    expect(previousRun('https://example.com/b', 'compost')).toBeNull();
    expect(previousRun('https://example.com/a', '')).toBeNull();
  });

  it('shows the change in the list', () => {
    saveHistory(entry({ score: 72, previous: { score: 66, at: '2026-12-01T09:00:00.000Z' } }));
    expect(document.querySelector('.history-change')?.textContent).toBe('+6');
    expect(document.querySelector('.history-change')?.classList.contains('up')).toBe(true);
  });
});

describe('signed', () => {
  it('writes changes with a sign', () => {
    expect([signed(6), signed(-3), signed(0)]).toEqual(['+6', '−3', '±0']);
  });
});
