// Shared by the CI test (which checks `score` against scoreStringVisibility) and the local SQL parity check (which
// checks buildVisibilityScoreSql gives the same number). `score` is worked out by hand from VISIBILITY_WEIGHTS.
import type { VisibilityInput } from '../services/workspace-visibility';

export type VisibilityFixture = VisibilityInput & { name: string; score: number };

const uses = (...fields: string[]) => fields.map((field) => ({ field }));

export const VISIBILITY_FIXTURES: VisibilityFixture[] = [
  // base 40 + name 60 + 1 use + short 10
  { name: 'base game interaction name', scope: 'BASE_GAME', text: 'Ask About Career', uses: uses('display_name'), score: 111 },
  // name tier, 8 uses count as 6: 40 + 60 + 6 + 10
  { name: 'many uses are capped', scope: 'BASE_GAME', text: 'X', uses: uses(...Array<string>(8).fill('display_name')), score: 116 },
  // 25 + notification text 50 + 1 + 5
  { name: 'pack notification', scope: 'EP03', text: 'You are pregnant! Go find a doctor now.', uses: uses('notification/text'), score: 81 },
  // 40 + description 30 + 1 + 0 (over 120 characters)
  { name: 'long description', scope: 'BASE_GAME', text: 'd'.repeat(130), uses: uses('buff_description'), score: 71 },
  // description_text holds "text" but is a description: 40 + 30 + 1 + 5
  { name: 'description text stays a description', scope: 'BASE_GAME', text: 'A description that is not very long indeed.', uses: uses('description_text'), score: 76 },
  // a name use beats a description use: 40 + 60 + 2 + 10
  { name: 'name wins over description', scope: 'BASE_GAME', text: 'Cool Chair', uses: uses('description', 'catalog_name'), score: 112 },
  // field is matched without regard to case: 25 + 60 + 1 + 10
  { name: 'field case is ignored', scope: 'EP01', text: 'Tag', uses: uses('TagLocalizedName'), score: 96 },
  // any other use: 25 + 40 + 1 + 10
  { name: 'binary tuning use', scope: 'EP01', text: 'Cool', uses: uses('[]'), score: 76 },
  // internal name: 40 + 60 + 1 + 10 - 100
  { name: 'internal name', scope: 'BASE_GAME', text: 'Buff_EP03_Foo_01', uses: uses('buff_name'), score: 11 },
  // an underscore inside a sentence is not an internal name: 40 + 60 + 1 + 10
  { name: 'underscore in a sentence', scope: 'BASE_GAME', text: 'Hello_World is not internal', uses: uses('display_name'), score: 111 },
  // key unknown to the game data: 5 + 15 + 10
  { name: 'no game data', scope: 'SP12', text: 'Hello', uses: null, score: 30 },
  // key known but unused: 15 + 15 + 5 (47 characters)
  { name: 'empty game data', scope: 'GP02', text: 'Hello there friend, how are you doing today ok', uses: [], score: 35 },
  // a mod whose key starts like a pack gets no pack weight: 0 + 15 + 10
  { name: 'mod named like a pack', scope: 'EPIC_Mod', text: 'Some Text', uses: null, score: 25 },
  // a mod: 0 + 15 + 10
  { name: 'mod string', scope: 'sims4communitylib', text: 'Some Text', uses: null, score: 25 },
  // 31 code points (not UTF-16 units) is over the 30 limit: 40 + 40 + 1 + 5
  { name: 'length counts code points', scope: 'BASE_GAME', text: '\u{1F600}'.repeat(31), uses: uses('other'), score: 86 },
];
