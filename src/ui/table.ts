/** Builds the app's data tables: a caption, a header row, and one row per item with a row header first. */
import { el } from './dom';

type Content = string | Node;

/** A cell's content, or the content with cell attributes (a className replaces the column's). */
export type Cell = Content | { content: Content | Content[]; className?: string; title?: string; colSpan?: number };

export interface Column<T> {
  label: string;
  /** Class for the header and body cells, e.g. "num". */
  className?: string;
  /** Class for the header cell only, in place of className. */
  headClass?: string;
  /** Header tooltip. */
  title?: string;
  /** Header content in place of the plain label, e.g. a sort button. */
  head?: () => Node;
  ariaSort?: 'ascending' | 'descending';
  /** Body cell; null leaves it out (when an earlier cell spans it). */
  cell: (row: T) => Cell | null;
}

export interface TableSpec<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowClass?: (row: T) => string;
  /** Stored as data-key, so a row can be found again. */
  rowKey?: (row: T) => string;
}

function fillCell(node: HTMLTableCellElement, cell: Cell): void {
  if (typeof cell === 'string' || cell instanceof Node) {
    node.append(cell);
    return;
  }
  node.append(...(Array.isArray(cell.content) ? cell.content : [cell.content]));
  if (cell.className !== undefined) node.className = cell.className;
  if (cell.title) node.title = cell.title;
  if (cell.colSpan) node.colSpan = cell.colSpan;
}

/** Replace a table's contents. The first column is the row header. */
export function fillTable<T>(table: HTMLTableElement, spec: TableSpec<T>): void {
  const headRow = el('tr');
  for (const col of spec.columns) {
    const th = el('th', col.headClass ?? col.className);
    th.scope = 'col';
    if (col.title) th.title = col.title;
    if (col.ariaSort) th.setAttribute('aria-sort', col.ariaSort);
    th.append(col.head ? col.head() : col.label);
    headRow.appendChild(th);
  }
  const thead = el('thead');
  thead.appendChild(headRow);

  const tbody = el('tbody');
  for (const row of spec.rows) {
    const tr = el('tr', spec.rowClass?.(row) ?? '');
    if (spec.rowKey) tr.dataset.key = spec.rowKey(row);
    spec.columns.forEach((col, i) => {
      const cell = col.cell(row);
      if (cell === null) return;
      const node = el(i === 0 ? 'th' : 'td', col.className);
      if (i === 0) node.scope = 'row';
      fillCell(node, cell);
      tr.appendChild(node);
    });
    tbody.appendChild(tr);
  }
  table.replaceChildren(el('caption', 'visually-hidden', spec.caption), thead, tbody);
}

/** A plain header label, styled to match sortable headers. */
export const plainHead = (label: string) => () => el('span', 'th-plain', label);
