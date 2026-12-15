import { stripProtectedSyntax } from './protected-syntax';

/**
 * Mines glossary term candidates from approved English/Vietnamese string pairs.
 * A candidate is a capitalized English word or Title Case phrase that recurs across many strings, is (almost) always
 * written capitalized in running text, and is not a glossary term yet. Mentions inside all-Title labels (menu and
 * interaction names) are ignored: capitals there say nothing, so a term that only ever appears in labels is not found.
 * Text inside gender branches such as {M0.x}{F0.y} is protected syntax and is not mined.
 * The Vietnamese side is the Title Case phrase that co-occurs with the term most specifically (Dice score), kept only
 * when it is the majority rendering; a Vietnamese rendering written in lowercase is never proposed.
 * Pure: no database, no I/O.
 */
export interface MineRow {
  english: string;
  vietnamese: string;
}

export interface MineOptions {
  /** Glossary English terms and source variants already known (any case); their word-level fragments are skipped too. */
  existingTerms?: Iterable<string>;
  /** Minimum total mentions of the capitalized form. */
  minOccurrences?: number;
  /** Minimum distinct English strings containing the term. */
  minRows?: number;
  /** Capitalized mentions / all mentions of the phrase in any casing (sentence-initial single words ignored). */
  minCaseRatio?: number;
  /** Longest phrase, in capitalized words. */
  maxWords?: number;
  /** Smallest share of the term's strings a Vietnamese phrase must appear in to be proposed. */
  minShare?: number;
}

export interface TermCandidate {
  term: string;
  words: number;
  occurrences: number;
  rows: number;
  caseRatio: number;
  /** Empty when no Vietnamese phrase reaches the majority share. */
  vietnamese: string;
  /** Share of the term's strings whose Vietnamese contains `vietnamese` (null when none is proposed). */
  viShare: number | null;
  sampleEnglish: string;
}

interface Word {
  text: string;
  cap: boolean;
  connector: boolean;
  sentStart: boolean;
  /** The sentence has running lowercase text, so capitals mean something. All-Title labels carry no signal. */
  prose: boolean;
}

// Only connectors that sit inside one name; "and"/"for" would glue two separate terms together ("Plasma Fruit and Plasma Fruit").
const EN_CONNECTORS = new Set(['of', 'the', 'de']);
/** Lowercase words that Title Case headings keep lowercase; they do not make a sentence prose. */
const HEADING_LOWERCASE = new Set([
  'a', 'an', 'the', 'of', 'and', 'or', 'for', 'to', 'in', 'on', 'at', 'by', 'with', 'from', 'as', 'but', 'vs', 'de',
]);
const VI_MAX_WORDS_OFFSET = 1;
const MAX_RUN_WORDS = 6;
const WORD_OR_BREAK = /(\p{L}[\p{L}'’-]*)|([^\p{L}\s]+)|(\s+)/gu;
const SENTENCE_BREAK = /[.!?:"“”…]/;
const CAP_WORD = /^\p{Lu}\p{Ll}/u;
const MIN_TERM_WORD_LENGTH = 3;

/** Runs of consecutive words; a run breaks at punctuation, digits and line ends. */
function segments(text: string, connectors: ReadonlySet<string>): Word[][] {
  const result: Word[][] = [];
  const sentences: Word[][] = [[]];
  let current: Word[] = [];
  let sentStart = true;
  const flush = () => {
    if (current.length > 0) result.push(current);
    current = [];
  };
  const endSentence = () => {
    sentStart = true;
    if (sentences[sentences.length - 1].length > 0) sentences.push([]);
  };
  for (const match of text.matchAll(WORD_OR_BREAK)) {
    if (match[1]) {
      const raw = match[1].replace(/['’]s$/i, '').replace(/['’-]+$/, '');
      const word: Word = {
        text: raw,
        cap: CAP_WORD.test(raw),
        connector: connectors.has(raw.toLowerCase()),
        sentStart: sentStart && current.length === 0,
        prose: false,
      };
      current.push(word);
      sentences[sentences.length - 1].push(word);
      sentStart = false;
    } else if (match[2]) {
      flush();
      if (SENTENCE_BREAK.test(match[2])) endSentence();
    } else if (match[3]?.includes('\n') || match[3]?.includes('\r')) {
      flush();
      endSentence();
    }
  }
  flush();
  for (const sentence of sentences) {
    const prose = sentence.some((word) => !word.cap && !HEADING_LOWERCASE.has(word.text.toLowerCase()));
    for (const word of sentence) word.prose = prose;
  }
  return result;
}

interface Gram {
  words: string[];
  /** True when every non-connector word is capitalized. */
  title: boolean;
  prose: boolean;
  /** Starts at the first word of a sentence and has more than one word: capitalized for grammar as much as for being a term. */
  initial: boolean;
}

/** Title Case n-grams (1..maxWords capitalized words) of one segment. Connectors only sit between capitalized words. */
function* titleGrams(segment: Word[], maxWords: number): Generator<Gram> {
  let index = 0;
  while (index < segment.length) {
    if (!segment[index].cap) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < segment.length) {
      if (segment[end].cap) end += 1;
      // "Visit the Black Spire": a sentence's first word is capitalized for grammar, so a connector never bridges from it
      else if (segment[end].connector && end + 1 < segment.length && segment[end + 1].cap && !(segment[index].sentStart && end - index === 1)) end += 2;
      else break;
    }
    const run = segment.slice(index, end);
    if (run.filter((word) => word.cap).length <= MAX_RUN_WORDS) {
      for (let start = 0; start < run.length; start += 1) {
        if (!run[start].cap) continue;
        let capWords = 0;
        for (let stop = start; stop < run.length && capWords < maxWords; stop += 1) {
          if (run[stop].cap) capWords += 1;
          else continue;
          // a single word at the start of a sentence is capitalized for grammar, not because it is a term
          if (capWords === 1 && run[start].sentStart) continue;
          yield { words: run.slice(start, stop + 1).map((word) => word.text), title: true, prose: run[start].prose, initial: run[start].sentStart };
        }
      }
    }
    index = end;
  }
}

/** Every n-gram of a segment (any casing), to count how often a phrase is written without capitals. */
function* allGrams(segment: Word[], maxWords: number): Generator<Gram> {
  for (let start = 0; start < segment.length; start += 1) {
    if (segment[start].connector) continue;
    let nonConnectors = 0;
    let title = true;
    for (let stop = start; stop < segment.length && nonConnectors < maxWords; stop += 1) {
      if (!segment[stop].connector) {
        nonConnectors += 1;
        if (!segment[stop].cap) title = false;
      }
      if (segment[stop].connector) continue;
      // same rule as above: a lone capitalized word at sentence start tells nothing
      if (nonConnectors === 1 && segment[start].sentStart && segment[start].cap) continue;
      yield { words: segment.slice(start, stop + 1).map((word) => word.text), title, prose: segment[start].prose, initial: false };
    }
  }
}

/** Case-insensitive key; a trailing plural s folds into the singular. */
export function termKey(value: string): string {
  const lower = value.toLowerCase().replace(/\s+/g, ' ').trim();
  if (/ies$/.test(lower) && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (/[^su]s$/.test(lower) && lower.length > 3) return lower.slice(0, -1);
  return lower;
}

interface Entry {
  /** Mentions inside prose sentences; mentions in all-Title labels say nothing about whether a phrase is a term. */
  occurrences: number;
  rows: number[];
  /** Mentions at the start of a sentence; they only count when the phrase also occurs mid-sentence. */
  initialOccurrences: number;
  initialRows: number[];
  forms: Map<string, number>;
  lowerOccurrences: number;
}

function dedupe(rows: readonly MineRow[]): MineRow[] {
  const seen = new Set<string>();
  const result: MineRow[] = [];
  for (const row of rows) {
    const key = `${row.english}\u0000${row.vietnamese}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ english: stripProtectedSyntax(row.english), vietnamese: stripProtectedSyntax(row.vietnamese) });
  }
  return result;
}

const NO_CONNECTORS: ReadonlySet<string> = new Set();

function viGramList(text: string, maxWords: number): string[] {
  const grams = new Set<string>();
  for (const segment of segments(text, NO_CONNECTORS)) {
    for (const gram of titleGrams(segment, maxWords)) grams.add(gram.words.join(' '));
  }
  return [...grams];
}

export function mineGlossaryCandidates(rows: readonly MineRow[], options: MineOptions = {}): TermCandidate[] {
  const minOccurrences = options.minOccurrences ?? 8;
  const minRows = options.minRows ?? 5;
  const minCaseRatio = options.minCaseRatio ?? 0.8;
  const maxWords = options.maxWords ?? 4;
  const minShare = options.minShare ?? 0.5;
  const existing = [...(options.existingTerms ?? [])];
  const known = new Set(existing.map(termKey));
  // a part of a known multi-word term ("Creek" of "Willow Creek") is a fragment, not a new term
  const fragments = new Set<string>();
  for (const term of existing) {
    const words = term.trim().split(/\s+/);
    for (let start = 0; start < words.length; start += 1) {
      for (let stop = start + 1; stop <= words.length; stop += 1) {
        if (stop - start < words.length) fragments.add(termKey(words.slice(start, stop).join(' ')));
      }
    }
  }
  const pairs = dedupe(rows);

  // Pass 1: capitalized English phrases and Vietnamese phrase document frequencies.
  const entries = new Map<string, Entry>();
  const viDf = new Map<string, number>();
  const viGrams: string[][] = [];
  pairs.forEach((pair, rowIndex) => {
    for (const segment of segments(pair.english, EN_CONNECTORS)) {
      for (const gram of titleGrams(segment, maxWords)) {
        if (!gram.prose) continue;
        const form = gram.words.join(' ');
        const key = termKey(form);
        let entry = entries.get(key);
        if (!entry) {
          entry = { occurrences: 0, rows: [], initialOccurrences: 0, initialRows: [], forms: new Map(), lowerOccurrences: 0 };
          entries.set(key, entry);
        }
        if (gram.initial) {
          entry.initialOccurrences += 1;
          if (entry.initialRows[entry.initialRows.length - 1] !== rowIndex) entry.initialRows.push(rowIndex);
        } else {
          entry.occurrences += 1;
          if (entry.rows[entry.rows.length - 1] !== rowIndex) entry.rows.push(rowIndex);
        }
        entry.forms.set(form, (entry.forms.get(form) ?? 0) + 1);
      }
    }
    const grams = viGramList(pair.vietnamese, maxWords + VI_MAX_WORDS_OFFSET);
    viGrams.push(grams);
    for (const gram of grams) viDf.set(gram, (viDf.get(gram) ?? 0) + 1);
  });

  for (const [key, entry] of entries) {
    // "Your Sim", "Visit Willow Creek Park": a sentence-initial phrase counts only if it also shows up mid-sentence
    if (entry.occurrences === 0) {
      entries.delete(key);
      continue;
    }
    entry.occurrences += entry.initialOccurrences;
    entry.rows = [...new Set([...entry.rows, ...entry.initialRows])].sort((a, b) => a - b);
    if (entry.occurrences < minOccurrences || entry.rows.length < minRows || known.has(key) || fragments.has(key)) entries.delete(key);
  }

  // Pass 2: how often the surviving phrases are written in any other casing.
  for (const pair of pairs) {
    for (const segment of segments(pair.english, EN_CONNECTORS)) {
      for (const gram of allGrams(segment, maxWords)) {
        if (gram.title || !gram.prose) continue;
        const entry = entries.get(termKey(gram.words.join(' ')));
        if (entry) entry.lowerOccurrences += 1;
      }
    }
  }

  const candidates: TermCandidate[] = [];
  for (const entry of entries.values()) {
    const caseRatio = entry.occurrences / (entry.occurrences + entry.lowerOccurrences);
    if (caseRatio < minCaseRatio) continue;
    const term = [...entry.forms].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    const termWords = term.split(' ');
    // "The Sims"-style edges: a heading function word or a one/two letter fragment is not part of a term
    if ([termWords[0], termWords[termWords.length - 1]].some((word) => HEADING_LOWERCASE.has(word.toLowerCase()) || word.length < MIN_TERM_WORD_LENGTH)) continue;
    candidates.push({
      term,
      words: term.split(' ').filter((word) => !EN_CONNECTORS.has(word)).length,
      occurrences: entry.occurrences,
      rows: entry.rows.length,
      caseRatio: Math.round(caseRatio * 1000) / 1000,
      vietnamese: '',
      viShare: null,
      sampleEnglish: pairs[entry.rows[0]].english.trim().slice(0, 120),
    });
    // Vietnamese rendering: the phrase with the best Dice score against the term's rows.
    const co = new Map<string, number>();
    for (const rowIndex of entry.rows) {
      for (const gram of viGrams[rowIndex]) co.set(gram, (co.get(gram) ?? 0) + 1);
    }
    let best = '';
    let bestDice = 0;
    for (const [gram, count] of co) {
      const dice = (2 * count) / (entry.rows.length + (viDf.get(gram) ?? count));
      if (dice > bestDice || (dice === bestDice && gram.length > best.length)) {
        best = gram;
        bestDice = dice;
      }
    }
    const share = best ? (co.get(best) ?? 0) / entry.rows.length : 0;
    if (share >= minShare) {
      const last = candidates[candidates.length - 1];
      last.vietnamese = best;
      last.viShare = Math.round(share * 1000) / 1000;
    }
  }

  // "Gold Coin of Silver Coin": a connector that joins two terms which are each frequent on their own is not one name.
  const byKeyAll = new Map(candidates.map((candidate) => [termKey(candidate.term), candidate]));
  const standalone = (words: string[], rows: number) => {
    const part = byKeyAll.get(termKey(words.join(' ')));
    return part !== undefined && part.rows > rows / 0.8;
  };
  const bridges = new Set(
    candidates
      .filter((candidate) => {
        const words = candidate.term.split(' ');
        const at = words.findIndex((word) => EN_CONNECTORS.has(word.toLowerCase()));
        return at > 0 && standalone(words.slice(0, at), candidate.rows) && standalone(words.slice(at + 1), candidate.rows);
      })
      .map((candidate) => termKey(candidate.term))
  );

  // Drop a phrase when a longer candidate contains it and is nearly as frequent: the longer one is the real term.
  const byKey = new Map(candidates.filter((candidate) => !bridges.has(termKey(candidate.term))).map((candidate) => [termKey(candidate.term), candidate]));
  const covered = new Set<string>(bridges);
  for (const longer of byKey.values()) {
    const words = longer.term.split(' ');
    for (let start = 0; start < words.length; start += 1) {
      for (let stop = start + 1; stop <= words.length; stop += 1) {
        if (stop - start === words.length) continue;
        const shorter = byKey.get(termKey(words.slice(start, stop).join(' ')));
        if (shorter && longer.rows >= 0.8 * shorter.rows) covered.add(termKey(shorter.term));
      }
    }
  }

  return candidates
    .filter((candidate) => !covered.has(termKey(candidate.term)))
    .sort((a, b) => b.rows - a.rows || b.occurrences - a.occurrences || a.term.localeCompare(b.term));
}
