/** Shared types for the analysis engine. */

// --- Sources -----------------------------------------------------------------

export type BlockType = 'para' | 'heading' | 'list' | 'cell';

/** A run of text from the page: a paragraph, heading, list item or table cell. */
export interface Block {
  type: BlockType;
  /** Heading level 1–6; 0 for other blocks (and for headings guessed from plain text). */
  level: number;
  text: string;
}

export interface LinkStats {
  total: number;
  internal: number;
  external: number;
  nofollow: number;
  empty: number;
  /** Link texts such as "click here". */
  generic: string[];
}

/** Metadata gathered from the page's HTML for the on-page checks. */
export interface PageData {
  url: string | null;
  /** Whether the page's <head> was part of the source (pasted fragments often lack it). */
  headAvailable: boolean;
  title: { text: string; count: number };
  metaDescription: { text: string; count: number };
  robots: { content: string; noindex: boolean; nofollow: boolean };
  canonical: { count: number; href: string };
  lang: string;
  viewport: boolean;
  og: { title: string; description: string; image: string };
  twitterCard: string;
  hreflangCount: number;
  schema: { types: string[]; invalid: number };
  images: { total: number; missingAlt: number; emptyAlt: number; missingExamples: string[]; alts: string[] };
  h1: string[];
  ctaTexts: string[];
  hasPasswordField: boolean;
  /** Words on the whole page (before furniture is removed). */
  pageWords: number;
  /** Links in the main content. */
  links: LinkStats | null;
}

export interface Extracted {
  title: string;
  blocks: Block[];
  text: string;
  page: PageData;
}

export interface Redirect {
  url: string;
  status: number;
}

/** HTTP details from the site's own page fetcher. */
export interface HttpInfo {
  status: number;
  statusText?: string;
  requestedUrl?: string | null;
  finalUrl: string;
  redirects?: Redirect[];
  headers?: Record<string, string>;
  timing?: { ttfbMs?: number; totalMs?: number };
  bytes?: number;
  transferBytes?: number;
  truncated?: boolean;
}

/** Content to analyse: a fetched page or pasted text/HTML. */
export interface Source {
  kind: 'url' | 'text';
  /** What the user entered (URL) or 'Pasted HTML' / 'Pasted Text'. */
  label: string;
  /** The page's final URL; null for pasted content. */
  url: string | null;
  requestedUrl?: string;
  title: string;
  blocks: Block[];
  page: PageData | null;
  via?: string;
  http?: HttpInfo | null;
  /** Seconds spent fetching, added to the processing time shown. */
  fetchTime?: number;
}

// --- Options -------------------------------------------------------------------

export interface Options {
  removeStopwords: boolean;
  stemWords: boolean;
  maxKeywords: number;
  minWordLength: number;
  minPhraseWords: number;
  /** Most terms in each graph. */
  graphNodes: number;
  target: string;
  /** Up to four more keywords to track: placed and counted, not scored. */
  secondary: string[];
}

/** Raw option values, e.g. straight from form inputs. */
export type OptionsInput = Partial<Record<keyof Options, unknown>>;

// --- Terms ---------------------------------------------------------------------

export type Intent = 'transactional' | 'commercial' | 'navigational' | 'informational';

export interface Spread {
  /** Uses per slice of the text (SPREAD_BINS slices). */
  bins: number[];
  /** First use, as a percentage of the way through the text. */
  first: number;
  /** How many of the text's ten sections use the term. */
  coverage: number;
}

export type PlacementId = 'title' | 'meta' | 'url' | 'h1' | 'subheadings' | 'intro' | 'alt';

export interface Term {
  /** Most common surface form, shown to the user. */
  word: string;
  /** Counting key (stemmed when "group word forms" is on). */
  key: string;
  freq: number;
  intent: Intent | null;
  intentSignals?: string[];
  /** Surface forms grouped under this key, most frequent first. */
  forms?: string[];
  /** Share of all words, in percent (keywords and phrases). */
  density?: number;
  tfidf?: number | null;
  /** How many times more likely near the top keywords than by chance (related terms). */
  lift?: number;
  /** Total uses in the text (related terms). */
  total?: number;
  places?: PlacementId[];
  spread?: Spread;
}

export type EntityType = 'Acronym' | 'Place' | 'Organisation' | 'Person' | 'Name';

export interface Entity extends Term {
  type: EntityType;
  /** Other strings that refer to the entity, e.g. a surname. */
  also?: string[];
  spread: Spread;
}

// --- Checks and scores -----------------------------------------------------------

/** good | warning | poor are scored; info and na are shown but not scored. */
export type CheckStatus = 'good' | 'warning' | 'poor' | 'info' | 'na';
export type CheckGroup = 'content' | 'onPage' | 'target';

export interface Scale {
  value: number;
  min: number;
  max: number;
  bands: [number, number, 'good' | 'warning' | 'poor'][];
  unit: string;
}

export interface Check {
  group: CheckGroup;
  id: string;
  label: string;
  status: CheckStatus;
  value: string;
  detail: string;
  /** What to do about it; only set for warnings and problems. */
  recommendation: string | null;
  weight: number;
  /** Range bar for content checks. */
  scale?: Scale;
}

export interface GroupScore {
  score: number | null;
  checks: Check[];
}

export interface Recommendation {
  group: CheckGroup;
  checkId: string;
  status: CheckStatus;
  text: string;
}

export interface Score {
  overall: number;
  groups: Record<CheckGroup, GroupScore | null>;
  recommendations: Recommendation[];
}

// --- Results ---------------------------------------------------------------------

export interface ReadingLevel {
  score: number;
  level: string;
  grade: number;
  sentences: number;
  avgSentenceLength: number;
  longSentences: number;
  syllablesPerWord: number;
}

export interface Stats {
  wordsProcessed: number;
  uniqueWords: number;
  contentWords: number;
  uniqueContentWords: number;
  repeatedPhrases: number;
  extractionTime: number;
  readingScore: number;
  readingLevel: string;
  gradeLevel: number;
  avgSentenceLength: number;
  longSentences: number;
  wordVariety: number;
  avgWordLength: number;
  sentenceCount: number;
  readingMinutes: number;
  pageWords: number | null;
}

export interface PageIntent {
  intent: Intent | 'unclear';
  confidence: number;
  evidence: string[];
  scores: Record<Intent, number>;
}

export type MatchResult = 'exact' | 'variant' | 'partial' | 'none' | 'na';

export interface PlacementColumn {
  id: PlacementId;
  label: string;
}

/** Why a term is in the placement table: the target, a secondary keyword, or a top keyword. */
export type PlacementKind = 'target' | 'secondary' | 'keyword';

export interface Placement {
  columns: readonly PlacementColumn[];
  rows: { term: string; kind: PlacementKind; cells: Record<PlacementId, MatchResult> }[];
}

/** How often a keyword is used and where it's placed: a secondary keyword's results. */
export interface KeywordUse {
  term: string;
  /** Exact plus variant uses in the content. */
  uses: number;
  exact: number;
  variant: number;
  /** Share of all words, in percent. */
  density: number;
  placements: Record<PlacementId, MatchResult>;
}

/** A sentence longer than readers comfortably take in at once. */
export interface LongSentence {
  text: string;
  words: number;
}

export interface TargetResult {
  term: string;
  uses: number;
  exact: number;
  variant: number;
  variants: string[];
  density: number;
  intent: Intent | null;
  intentSignals: string[];
  placements: Record<PlacementId, MatchResult>;
  checks: Check[];
}

export interface SerpPreview {
  title: string;
  description: string;
  fallbackSnippet: string;
  displayUrl: string;
  headAvailable: boolean;
}

export interface OnPageSummary {
  headAvailable: boolean;
  serp: SerpPreview;
  outline: { level: number; text: string }[];
  schemaTypes: string[];
  images: { total: number; missingAlt: number };
  links: LinkStats | null;
  pageWords: number;
}

/** A link between two graphed terms, by their indexes in the term list. */
export interface Edge {
  a: number;
  b: number;
  /** Sentences that use both terms. */
  shared: number;
  /** Association strength from 0 to 1: shared / √(sentences using a × sentences using b). */
  strength: number;
}

/** A topic cluster: terms more closely linked to each other than to the rest. */
export interface Topic {
  /** Its two or three most central terms, e.g. "neural · networks". */
  name: string;
  /** Indexes of its terms, most central first. */
  members: number[];
}

export type TermSet = 'frequency' | 'phrase' | 'related' | 'entities';

export interface TermGraph {
  /** How many terms are graphed: the first `nodes` of the term list. */
  nodes: number;
  /** The links drawn: each term's strongest, strongest first. */
  edges: Edge[];
  /** Topic per graphed term (an index into `topics`), or -1 when it isn't in one. */
  clusters: number[];
  /** Largest first. */
  topics: Topic[];
}

export interface Results {
  /** Source label (URL entered, or 'Pasted HTML' / 'Pasted Text'). */
  url: string;
  title: string;
  via: string | null;
  timestamp: string;
  options: Options;
  stats: Stats;
  score: Score;
  pageIntent: PageIntent;
  onPage: OnPageSummary | null;
  placement: Placement | null;
  target: TargetResult | null;
  /** The secondary keywords, in the order given. */
  secondary: KeywordUse[];
  /** The longest prose sentences over the long-sentence threshold, longest first. */
  longSentences: LongSentence[];
  highFrequencyKeywords: Term[];
  keyPhrases: Term[];
  relatedTerms: Term[];
  entities: Entity[];
  http: HttpSummary | null;
  graphs: Record<TermSet, TermGraph>;
}

/** HttpInfo with defaults filled in. */
export interface HttpSummary {
  status: number;
  statusText: string;
  requestedUrl: string | null;
  finalUrl: string;
  redirects: Redirect[];
  headers: Record<string, string>;
  timing: { ttfbMs?: number; totalMs?: number };
  bytes: number;
  transferBytes: number;
  truncated: boolean;
}

// --- Concordance and comparison ------------------------------------------------------

export interface Snippet {
  text: string;
  /** [start, end) character ranges to highlight. */
  marks: [number, number][];
}

export interface ConcordanceResult {
  total: number;
  sentences: number;
  items: Snippet[];
}

export interface AnalysedPage {
  source: Source;
  results: Results;
  label?: string;
}

export interface ComparedPage {
  label: string;
  url: string;
  title: string;
  words: number;
  score: number;
  readability: number;
  intent: PageIntent['intent'];
  entities: number;
  distinctive: string[];
}

export interface Gap {
  term: string;
  key: string;
  /** Indexes of the competitors that use the term. */
  competitors: number[];
  theirRate: number;
  yours: number;
  yourRate: number;
  status: 'missing' | 'underused';
}

export interface EntityGap {
  name: string;
  type: EntityType;
  competitors: number[];
  mentions: number;
}

export interface Comparison {
  competitorCount: number;
  /** How many competitors must use a term for it to count as a gap. */
  need: number;
  pages: ComparedPage[];
  gaps: Gap[];
  strengths: { term: string; key: string; yours: number }[];
  entityGaps: EntityGap[];
}
