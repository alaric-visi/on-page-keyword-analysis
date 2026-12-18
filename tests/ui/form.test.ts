// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { checkCompetitorUrls, readCompetitorUrls } from '../../src/ui/form';

beforeEach(() => {
  document.body.innerHTML = `
    <input id="input-url" value="https://example.com/guide">
    <textarea id="input-competitors"></textarea>
    <div id="compare-feedback"></div>`;
});

const setCompetitors = (value: string) => {
  (document.getElementById('input-competitors') as HTMLTextAreaElement).value = value;
};

describe('readCompetitorUrls', () => {
  it('keeps valid, distinct URLs and says why the others were left out', () => {
    setCompetitors('https://a.example.com/x\nnot a url, https://a.example.com/x\nhttps://example.com/guide\nhttp://localhost/page');
    const { urls, problems, notes } = readCompetitorUrls('https://example.com/guide');
    expect(urls).toEqual(['https://a.example.com/x']);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^not a url: /);
    expect(notes).toEqual(['https://a.example.com/x is listed twice.', 'https://example.com/guide is the page you’re analysing, so it’s left out.']);
  });

  it('compares at most four', () => {
    setCompetitors(['a', 'b', 'c', 'd', 'e'].map((h) => `https://${h}.example.com/`).join('\n'));
    const { urls, problems } = readCompetitorUrls('');
    expect(urls).toHaveLength(4);
    expect(problems).toEqual(['Only the first 4 of 5 competitor URLs are compared.']);
  });
});

describe('checkCompetitorUrls', () => {
  it('marks the box and lists problems and notes', () => {
    setCompetitors('https://a.example.com/\nftp://b.example.com/');
    checkCompetitorUrls();
    const box = document.getElementById('compare-feedback')!;
    expect(document.getElementById('input-competitors')!.getAttribute('aria-invalid')).toBe('true');
    expect(box.querySelectorAll('.field-problem')).toHaveLength(1);
    expect(box.querySelector('.field-ok')?.textContent).toBe('1 page to compare.');
  });
});
