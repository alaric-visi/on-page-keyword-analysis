/** Display text for engine values. */
import type { CheckGroup, CheckStatus, Intent, MatchResult, PlacementId, TermSet } from '../core';

export const INTENT_LABELS: Record<Intent, string> = {
  transactional: 'TXN',
  commercial: 'COM',
  navigational: 'NAV',
  informational: 'INF'
};

export const SAMPLE_PRESETS = [
  { title: 'Wikipedia — Artificial Intelligence', short: 'Artificial intelligence', url: 'https://en.wikipedia.org/wiki/Artificial_intelligence' },
  { title: 'Wikipedia — Search Engine Optimization', short: 'Search engine optimisation', url: 'https://en.wikipedia.org/wiki/Search_engine_optimization' },
  { title: 'Wikipedia — Machine Learning', short: 'Machine learning', url: 'https://en.wikipedia.org/wiki/Machine_learning' }
];

export const GROUP_LABELS: Record<CheckGroup, string> = { content: 'Content', onPage: 'On-page', target: 'Target keyword' };

export const STATUS_TEXT: Record<CheckStatus, string> = { good: 'Pass', warning: 'Warning', poor: 'Problem', info: 'Note', na: 'Not available' };
export const STATUS_SYMBOL: Record<CheckStatus, string> = { good: '✓', warning: '!', poor: '✕', info: 'i', na: '–' };
/** Worst first. */
export const STATUS_ORDER: Record<CheckStatus, number> = { poor: 0, warning: 1, good: 2, info: 3, na: 4 };

export const MATCH_SYMBOL: Record<MatchResult, string> = { exact: '✓', variant: '≈', partial: '~', none: '✕', na: '–' };
export const MATCH_TEXT: Record<MatchResult, string> = {
  exact: 'Exact match',
  variant: 'Variant (e.g. plural)',
  partial: 'All words present, not as a phrase',
  none: 'Missing',
  na: 'Not available'
};

/** Target ranges shown on the content check cards. */
export const CONTENT_TARGETS: Record<string, string> = { readability: '50 or more', depth: '600+ words', repetition: '78% or more', stuffing: 'Under 4%' };

/** Short labels for the "Appears in" chips. */
export const PLACE_LABELS: Record<PlacementId, string> = { title: 'Title', h1: 'H1', subheadings: 'Subheading', intro: 'Intro', meta: 'Meta', url: 'URL', alt: 'Alt text' };

export const SET_NOTES: Record<TermSet, string> = {
  frequency: 'The most frequent terms. Select one to see it in context.',
  phrase: 'Phrases used at least twice; fragments of longer phrases are folded in.',
  related: 'Words that appear near the top keywords more often than chance would predict.',
  entities: 'Names of people, organisations, places and other proper nouns. Types are guesses from the surrounding words.'
};
