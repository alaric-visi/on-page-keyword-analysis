/** Pasted input: plain text → blocks, or pasted HTML → the HTML extractor. */
import type { Block, Source } from '../types';
import { collapse } from '../util';
import { extractFromHTML, type ExtractEnv } from './html';

export function blocksFromPlainText(text: string): Block[] {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map(collapse)
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .map((line): Block => {
      const listMatch = line.match(/^(?:[-*•–]|\d+[.)])\s+/);
      if (listMatch) return { type: 'list', level: 0, text: line.slice(listMatch[0].length) };
      const wordCount = line.split(' ').length;
      const isHeading = wordCount <= 10 && !/[.!?:;,"”’)]$/.test(line);
      return { type: isHeading ? 'heading' : 'para', level: 0, text: line };
    });
}

export function looksLikeHTML(str: string): boolean {
  const tags = String(str).match(/<\/?(?:html|head|body|div|p|span|article|section|main|header|footer|nav|h[1-6]|ul|ol|li|table|tr|td|a|br|img|meta|script|style|strong|em|b|i)\b[^>]*>/gi);
  return !!tags && tags.length >= 3;
}

/** Turn pasted input into a source. Pasted HTML is routed through the extractor. */
export function sourceFromText(input: string, env: ExtractEnv = {}): Source {
  if (looksLikeHTML(input)) {
    const extracted = extractFromHTML(input, env);
    return { kind: 'text', label: 'Pasted HTML', url: null, title: extracted.title, blocks: extracted.blocks, page: extracted.page };
  }
  return { kind: 'text', label: 'Pasted Text', url: null, title: '', blocks: blocksFromPlainText(input), page: null };
}
