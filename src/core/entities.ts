/**
 * Named entities (heuristic, zero-dependency). Finds capitalised names in prose
 * (headings and table cells are skipped because they're often title-cased),
 * then guesses a type from the wording around them. The UI labels types as guesses.
 */
import type { Sentence } from './sentences';
import { SPREAD_BINS } from './terms';
import { STOP_WORDS } from './text/tokens';
import type { Entity, EntityType } from './types';
import { countInto } from './util';

const ENTITY_CONNECTORS = new Set(['of', 'the', 'de', 'da', 'du', 'van', 'von', 'der', 'del', 'la', 'le', 'di']);
const HONORIFICS = new Set([
  'mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'professor', 'sir', 'dame', 'lord', 'lady', 'president', 'king',
  'queen', 'prince', 'princess', 'pope', 'rev', 'reverend', 'senator', 'governor', 'mayor', 'chancellor',
  'minister', 'judge', 'captain', 'general', 'saint'
]);
const ORG_SUFFIXES = new Set([
  'inc', 'ltd', 'llc', 'plc', 'corp', 'corporation', 'company', 'co', 'group', 'university', 'college', 'school',
  'institute', 'institution', 'association', 'foundation', 'society', 'council', 'agency', 'ministry',
  'department', 'committee', 'commission', 'bank', 'museum', 'hospital', 'trust', 'labs', 'laboratory',
  'laboratories', 'press', 'network', 'federation', 'union', 'party', 'club', 'fc', 'gmbh', 'ag', 'academy',
  'authority', 'board', 'office', 'service', 'services', 'systems', 'technologies', 'partners', 'consortium',
  'organisation', 'organization', 'times', 'post', 'journal', 'review', 'magazine', 'news'
]);
const PLACE_SUFFIXES = new Set([
  'city', 'county', 'river', 'mountain', 'mountains', 'street', 'road', 'avenue', 'lake', 'island', 'islands',
  'kingdom', 'republic', 'valley', 'bay', 'sea', 'ocean', 'province', 'state', 'states', 'region', 'park',
  'square', 'bridge', 'district', 'borough', 'village', 'town', 'coast', 'desert', 'forest', 'peninsula', 'gulf',
  'strait', 'canal', 'airport', 'station', 'hills', 'falls', 'heights', 'shire'
]);
const LOCATIVES = new Set(['in', 'at', 'from', 'near', 'across', 'throughout', 'around', 'into', 'within', 'outside', 'towards']);
const SPEECH_VERBS = new Set([
  'said', 'says', 'told', 'wrote', 'writes', 'argued', 'argues', 'founded', 'proposed', 'invented', 'described',
  'noted', 'explained', 'believed', 'claimed', 'suggested', 'developed', 'published', 'introduced', 'coined',
  'predicted', 'designed', 'discovered'
]);
const NOT_ENTITIES = new Set([
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november',
  'december', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'i', 'ok', 'yes',
  'however', 'although', 'therefore', 'meanwhile', 'today', 'yesterday', 'tomorrow'
]);
const PLACE_NAMES = new Set(('afghanistan albania algeria andorra angola argentina armenia australia austria azerbaijan ' +
  'bahamas bahrain bangladesh barbados belarus belgium belize benin bhutan bolivia bosnia botswana brazil brunei ' +
  'bulgaria burundi cambodia cameroon canada chad chile china colombia comoros congo croatia cuba cyprus czechia ' +
  'denmark djibouti dominica ecuador egypt eritrea estonia eswatini ethiopia fiji finland france gabon gambia ' +
  'georgia germany ghana greece grenada guatemala guinea guyana haiti honduras hungary iceland india indonesia iran ' +
  'iraq ireland israel italy jamaica japan jordan kazakhstan kenya kiribati kosovo kuwait kyrgyzstan laos latvia ' +
  'lebanon lesotho liberia libya liechtenstein lithuania luxembourg madagascar malawi malaysia maldives mali malta ' +
  'mauritania mauritius mexico micronesia moldova monaco mongolia montenegro morocco mozambique myanmar namibia ' +
  'nauru nepal netherlands nicaragua niger nigeria norway oman pakistan palau palestine panama paraguay peru ' +
  'philippines poland portugal qatar romania russia rwanda samoa senegal serbia seychelles singapore slovakia ' +
  'slovenia somalia spain sudan suriname sweden switzerland syria taiwan tajikistan tanzania thailand togo tonga ' +
  'tunisia turkey turkmenistan tuvalu uganda ukraine uruguay uzbekistan vanuatu venezuela vietnam yemen zambia ' +
  'zimbabwe england scotland wales britain europe asia africa america antarctica oceania australasia arctic ' +
  'london paris berlin madrid rome tokyo beijing shanghai delhi mumbai moscow sydney melbourne toronto chicago ' +
  'boston seattle dublin edinburgh manchester birmingham glasgow cardiff belfast amsterdam brussels vienna ' +
  'stockholm oslo copenhagen helsinki lisbon athens istanbul cairo nairobi lagos singapore seoul bangkok jakarta ' +
  'dubai hollywood california texas florida oxford cambridge bristol liverpool leeds york').split(' ').concat([
  'united states', 'united kingdom', 'new zealand', 'south africa', 'south korea', 'north korea', 'saudi arabia',
  'sri lanka', 'costa rica', 'el salvador', 'czech republic', 'dominican republic', 'united arab emirates',
  'new york', 'los angeles', 'san francisco', 'hong kong', 'new delhi', 'rio de janeiro', 'buenos aires',
  'mexico city', 'cape town', 'north america', 'south america', 'latin america', 'middle east', 'east asia',
  'southeast asia', 'western europe', 'eastern europe', 'silicon valley', 'great britain', 'northern ireland',
  'washington', 'washington dc', 'the netherlands', 'european union'
]));

const CASED_TOKEN = /[\p{L}\p{N}]+(?:['’.&-][\p{L}\p{N}]+)*/gu;
const isCapitalised = (t: string) => /^\p{Lu}/u.test(t);
const isAcronym = (t: string) => /^[\p{Lu}\p{N}.&-]{2,7}$/u.test(t) && /\p{Lu}.*\p{Lu}|\p{Lu}\p{N}/u.test(t) && !/^\p{N}+$/u.test(t);
const lowerKey = (t: string) => t.toLowerCase().replace(/[’]/g, "'");

interface Mention {
  /** Sentence index. */
  si: number;
  /** Position in the text, 0–1. */
  at: number;
  sentenceStart: boolean;
  honorific: boolean;
  locative: boolean;
  speech: boolean;
}

interface Candidate {
  forms: Map<string, number>;
  mentions: Mention[];
}

interface Kept extends Candidate {
  key: string;
  words: string[];
  surname: string | undefined;
}

/** An entity plus the sentences that mention it (for the entity graph). */
export type FoundEntity = Entity & { sentences: number[] };

/** Capitalised name candidates in prose sentences, keyed by lower-cased name. */
function findCandidates(sentences: readonly Sentence[], totalWords: number): Map<string, Candidate> {
  const cands = new Map<string, Candidate>();
  let pos = 0;
  sentences.forEach((s, si) => {
    const base = pos;
    pos += s.toks.length;
    if (!s.prose) return;
    const matches = Array.from(s.text.matchAll(CASED_TOKEN));
    const toks = matches.map((m) => m[0]);
    // Tokens of one name may only be separated by spaces (a comma or bracket ends it)
    const joined = (a: number, b: number) =>
      /^\s+$/.test(s.text.slice((matches[a].index as number) + matches[a][0].length, matches[b].index));
    let i = 0;
    while (i < toks.length) {
      if (!isCapitalised(toks[i])) {
        i += 1;
        continue;
      }
      let j = i;
      for (;;) {
        if (j + 1 < toks.length && isCapitalised(toks[j + 1]) && joined(j, j + 1)) {
          j += 1;
          continue;
        }
        let k = j + 1;
        let connectors = 0;
        while (k < toks.length && connectors < 2 && ENTITY_CONNECTORS.has(toks[k].toLowerCase()) && joined(k - 1, k)) {
          k += 1;
          connectors += 1;
        }
        if (connectors && toks[j + 1].toLowerCase() !== 'the' && k < toks.length && isCapitalised(toks[k]) && joined(k - 1, k)) {
          j = k;
          continue;
        }
        break;
      }
      let parts = toks.slice(i, j + 1);
      let start = i;
      let honorific = i > 0 && HONORIFICS.has(toks[i - 1].toLowerCase().replace(/\.$/, ''));
      // Drop leading stop words ("In London") and honorifics ("Dr Smith")
      while (parts.length > 1) {
        const lead = parts[0].toLowerCase().replace(/\.$/, '');
        if (HONORIFICS.has(lead)) honorific = true;
        else if (!STOP_WORDS.has(lead)) break;
        parts = parts.slice(1);
        start += 1;
      }
      const name = parts.join(' ');
      const key = lowerKey(name);
      const prev = start > 0 ? toks[start - 1].toLowerCase() : '';
      const next = j + 1 < toks.length ? toks[j + 1].toLowerCase() : '';
      if (!cands.has(key)) cands.set(key, { forms: new Map(), mentions: [] });
      const c = cands.get(key)!;
      countInto(c.forms, name);
      c.mentions.push({
        si,
        at: Math.min(1, (base + start) / Math.max(1, totalWords)),
        sentenceStart: start === 0,
        honorific,
        locative: LOCATIVES.has(prev),
        speech: SPEECH_VERBS.has(next)
      });
      i = j + 1;
    }
  });
  return cands;
}

/** Merge surnames into full names: "Turing" → "Alan Turing" (even at a sentence start). Returns full name → surname. */
function mergeSurnames(cands: Map<string, Candidate>): Map<string, string> {
  const fullNames = Array.from(cands.keys()).filter((k) => {
    const w = k.split(' ');
    return w.length >= 2 && w.length <= 3 && !ORG_SUFFIXES.has(w[w.length - 1]) && !PLACE_SUFFIXES.has(w[w.length - 1]) && !PLACE_NAMES.has(k);
  });
  const surnames = new Map<string, string>();
  cands.forEach((c, key) => {
    if (key.indexOf(' ') !== -1 || STOP_WORDS.has(key) || NOT_ENTITIES.has(key) || ORG_SUFFIXES.has(key) || PLACE_SUFFIXES.has(key)) return;
    const owners = fullNames.filter((k) => k.endsWith(` ${key}`));
    if (owners.length !== 1) return;
    const owner = cands.get(owners[0])!;
    owner.mentions = owner.mentions.concat(c.mentions);
    c.forms.forEach((n, f) => owner.forms.set(f, (owner.forms.get(f) || 0) + n));
    surnames.set(owners[0], key);
    cands.delete(key);
  });
  return surnames;
}

function typeOf(e: Kept): EntityType {
  const last = e.words[e.words.length - 1];
  const display = Array.from(e.forms.keys())[0];
  if (e.words.length === 1 && isAcronym(display)) return 'Acronym';
  if (PLACE_NAMES.has(e.key) || PLACE_NAMES.has(e.key.replace(/^the /, ''))) return 'Place';
  if (ORG_SUFFIXES.has(last) || e.words.indexOf('&') !== -1) return 'Organisation';
  if (PLACE_SUFFIXES.has(last)) return 'Place';
  const honorific = e.mentions.some((m) => m.honorific);
  const speech = e.mentions.some((m) => m.speech);
  if (honorific || (e.surname && e.words.length <= 3) || (speech && e.words.length >= 2 && e.words.length <= 3)) return 'Person';
  const locative = e.mentions.filter((m) => m.locative).length;
  if (locative >= Math.max(1, e.mentions.length / 2)) return 'Place';
  return 'Name';
}

/** Up to 40 entities mentioned at least twice, most mentioned first. */
export function extractEntities(sentences: readonly Sentence[], totalWords: number): FoundEntity[] {
  // Lower-case usage of each word in prose, to tell names from capitalised common words
  const lowerUses = new Map<string, number>();
  for (const s of sentences) {
    if (!s.prose) continue;
    for (const m of s.text.matchAll(CASED_TOKEN)) {
      if (!isCapitalised(m[0])) countInto(lowerUses, lowerKey(m[0]));
    }
  }

  const cands = findCandidates(sentences, totalWords);
  const surnames = mergeSurnames(cands);

  // Sentence-initial single words only count if the word is also capitalised mid-sentence
  const keep: Kept[] = [];
  cands.forEach((c, key) => {
    const words = key.split(' ');
    if (NOT_ENTITIES.has(key) || (words.length === 1 && STOP_WORDS.has(key))) return;
    if (words.length === 1) {
      const mid = c.mentions.filter((m) => !m.sentenceStart);
      if (!mid.length) return;
      // A capitalised common word ("Search" in a title-cased phrase) is not a name
      if ((lowerUses.get(key) || 0) > mid.length) return;
    } else if (c.mentions.every((m) => m.sentenceStart) && words.every((w) => (lowerUses.get(w) || 0) > 0)) {
      return; // e.g. "Machine learning" only at sentence starts
    }
    keep.push({ key, forms: c.forms, mentions: c.mentions, words, surname: surnames.get(key) });
  });

  return keep
    .filter((e) => e.mentions.length >= 2)
    .map((e): FoundEntity => {
      const forms = Array.from(e.forms.entries()).sort((a, b) => b[1] - a[1]).map(([f]) => f);
      const longest = forms.slice().sort((a, b) => b.split(' ').length - a.split(' ').length || e.forms.get(b)! - e.forms.get(a)!)[0];
      const bins = new Array<number>(SPREAD_BINS).fill(0);
      const deciles = new Set<number>();
      let first = 1;
      for (const m of e.mentions) {
        bins[Math.min(SPREAD_BINS - 1, Math.floor(m.at * SPREAD_BINS))] += 1;
        deciles.add(Math.min(9, Math.floor(m.at * 10)));
        first = Math.min(first, m.at);
      }
      return {
        word: longest,
        key: `entity:${e.key}`,
        type: typeOf(e),
        freq: e.mentions.length,
        intent: null,
        forms: forms.length > 1 ? forms : undefined,
        also: e.surname ? [e.surname] : undefined,
        sentences: Array.from(new Set(e.mentions.map((m) => m.si))),
        spread: { bins, first: Math.round(first * 100), coverage: deciles.size }
      };
    })
    .sort((a, b) => b.freq - a.freq || a.spread.first - b.spread.first)
    .slice(0, 40);
}
