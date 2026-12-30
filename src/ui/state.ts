/** The app's state: what's being analysed, the results, and what's selected. */
import type { Comparison, Entity, Results, Source, Term, TermSet } from '../core';
import type { PreviousRun } from './history';

export type InputMode = 'url' | 'text';
export type TermView = 'table' | 'cloud' | 'graph';

/** A competitor page: fetched, or the reason it couldn't be. */
export type Competitor =
  | { url: string; label: string; source: Source; error?: undefined }
  | { url: string; label: string; error: string; source?: undefined };
export type FetchedCompetitor = Extract<Competitor, { source: Source }>;

/** The term shown in the context panel. */
export interface ContextState {
  set: TermSet;
  key: string;
  /** Showing every sentence rather than the first few. */
  all: boolean;
}

export interface SortState {
  key: string;
  dir: 'asc' | 'desc';
}

export const state = {
  mode: 'url' as InputMode,
  /** Extracted content, kept so option changes re-analyse without re-fetching. */
  source: null as Source | null,
  results: null as Results | null,
  /** Set while a fetch or analysis is in flight. */
  controller: null as AbortController | null,
  competitors: [] as Competitor[],
  comparison: null as Comparison | null,
  /** The last run of the same page and target before this one, to show the score change. */
  previousRun: null as PreviousRun | null,
  /** Key of the competitor gap whose examples are open. */
  compareContextKey: null as string | null,
  activeSet: 'frequency' as TermSet,
  activeView: 'table' as TermView,
  /** Text the terms table is filtered by. */
  termFilter: '',
  context: null as ContextState | null,
  recsExpanded: false,
  extractedRendered: false,
  sort: {
    frequency: { key: 'freq', dir: 'desc' },
    phrase: { key: 'freq', dir: 'desc' },
    related: { key: 'rank', dir: 'asc' },
    entities: { key: 'freq', dir: 'desc' }
  } as Record<TermSet, SortState>
};

export const fetchedCompetitors = (): FetchedCompetitor[] =>
  state.competitors.filter((c): c is FetchedCompetitor => !!c.source);

export function termsFor(set: TermSet): Term[] {
  const r = state.results;
  if (!r) return [];
  return { frequency: r.highFrequencyKeywords, phrase: r.keyPhrases, related: r.relatedTerms, entities: r.entities }[set];
}

/** The terms of the set on screen. */
export const activeTerms = (): Term[] => termsFor(state.activeSet);

/** Other names for a term, such as a surname; only entities have them. */
export const otherNames = (term: Term): string[] | undefined => (term as Partial<Entity>).also;
