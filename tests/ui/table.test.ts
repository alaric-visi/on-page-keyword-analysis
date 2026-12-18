// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fillTable, plainHead } from '../../src/ui/table';

type Row = { name: string; n: number | null };

function build(rows: Row[]) {
  const table = document.createElement('table');
  fillTable<Row>(table, {
    caption: 'Numbers',
    rows,
    rowKey: (r) => r.name,
    rowClass: (r) => (r.n === null ? 'is-missing' : ''),
    columns: [
      { label: 'Name', cell: (r) => r.name },
      { label: 'Count', className: 'num', title: 'How many', head: plainHead('Count'), cell: (r) => (r.n === null ? { content: 'none', className: '', colSpan: 2 } : String(r.n)) },
      { label: 'Double', className: 'num', ariaSort: 'descending', cell: (r) => (r.n === null ? null : String(r.n * 2)) },
    ],
  });
  return table;
}

describe('fillTable', () => {
  it('builds a captioned table with column and row headers', () => {
    const table = build([{ name: 'a', n: 2 }]);
    expect(table.caption?.textContent).toBe('Numbers');
    const heads = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
    expect(heads.map((th) => th.getAttribute('scope'))).toEqual(['col', 'col', 'col']);
    expect(heads[1].className).toBe('num');
    expect(heads[1].title).toBe('How many');
    expect(heads[1].querySelector('.th-plain')?.textContent).toBe('Count');
    expect(heads[2].getAttribute('aria-sort')).toBe('descending');
    const row = table.querySelector('tbody tr') as HTMLTableRowElement;
    expect(row.dataset.key).toBe('a');
    expect(row.cells[0].tagName).toBe('TH');
    expect(row.cells[0].getAttribute('scope')).toBe('row');
    expect([...row.cells].map((c) => c.textContent)).toEqual(['a', '2', '4']);
    expect(row.cells[1].className).toBe('num');
  });

  it('lets a cell span later columns and replace the column class', () => {
    const row = build([{ name: 'b', n: null }]).querySelector('tbody tr') as HTMLTableRowElement;
    expect(row.className).toBe('is-missing');
    expect(row.cells).toHaveLength(2);
    expect(row.cells[1].colSpan).toBe(2);
    expect(row.cells[1].className).toBe('');
  });

  it('replaces earlier contents', () => {
    const table = build([{ name: 'a', n: 1 }]);
    fillTable(table, { caption: 'Again', rows: [], columns: [{ label: 'X', cell: () => '' }] });
    expect(table.querySelectorAll('caption')).toHaveLength(1);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(0);
  });
});
