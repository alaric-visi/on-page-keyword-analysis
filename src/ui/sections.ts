/** The results section nav: a link to each card shown, the current one marked as the results scroll,
 *  and jumps that scroll smoothly (unless motion is reduced) and move keyboard focus with them. */
import { byId } from './dom';

/** How far below the nav a section's top can be and still count as the one being read. */
const SPY_SLACK = 24;

const nav = () => byId('section-nav');
const links = () => [...nav().querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
const targetOf = (a: HTMLAnchorElement) => document.getElementById(a.hash.slice(1));
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The element the results scroll in: the results panel, or the page when the panels stack. */
function scroller(): Element {
  const body = byId('output-body');
  return getComputedStyle(body).overflowY === 'visible' ? (document.scrollingElement ?? document.documentElement) : body;
}

/** Scroll to an element and move focus to it (or to `focusOn`). `flash` centres it and highlights it briefly. */
export function jumpTo(target: HTMLElement, focusOn: HTMLElement = target, flash = false): void {
  target.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: flash ? 'center' : 'start' });
  if (!focusOn.hasAttribute('tabindex')) focusOn.tabIndex = -1;
  focusOn.focus({ preventScroll: true });
  if (!flash) return;
  target.classList.remove('is-flashed');
  void target.offsetWidth; // restart the animation
  target.classList.add('is-flashed');
  target.addEventListener('animationend', () => target.classList.remove('is-flashed'), { once: true });
}

/** Jump to a results section, focusing its heading. */
export function jumpToSection(section: HTMLElement): void {
  jumpTo(section, section.querySelector<HTMLElement>('h2') ?? section);
}

function markCurrent(): void {
  const shown = links().filter((a) => !a.hidden);
  if (!shown.length || byId('results-container').hidden) return;
  const line = nav().getBoundingClientRect().bottom + SPY_SLACK;
  let current = shown[0];
  for (const a of shown) {
    const top = targetOf(a)?.getBoundingClientRect().top;
    if (top !== undefined && top <= line) current = a;
  }
  // Scrolled to the end: the last section is current even if its top never reaches the nav
  const s = scroller();
  if (s.scrollTop > 0 && s.scrollTop + s.clientHeight >= s.scrollHeight - 2) current = shown[shown.length - 1];

  for (const a of shown) {
    if (a === current) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
  // Keep the current link in view when the nav scrolls sideways
  const bar = nav();
  const left = current.offsetLeft - bar.offsetLeft;
  if (left < bar.scrollLeft || left + current.offsetWidth > bar.scrollLeft + bar.clientWidth) {
    bar.scrollLeft = left - (bar.clientWidth - current.offsetWidth) / 2;
  }
}

let frame = 0;
function scheduleMark(): void {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    markCurrent();
  });
}

/** Show links only for the sections this analysis has, then mark the current one. */
export function updateSectionNav(): void {
  for (const a of links()) {
    const target = targetOf(a);
    a.hidden = !target || target.hidden;
  }
  scheduleMark();
}

/** Back to the top of the results, e.g. after a new analysis. */
export function scrollResultsToTop(): void {
  scroller().scrollTop = 0;
  scheduleMark();
}

export function initSectionNav(): void {
  nav().addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    const target = a && targetOf(a);
    if (!target) return;
    e.preventDefault();
    jumpToSection(target);
  });
  // Scroll events don't bubble, so listen in the capture phase for whichever element scrolls
  document.addEventListener('scroll', scheduleMark, { capture: true, passive: true });
  window.addEventListener('resize', scheduleMark);
}
