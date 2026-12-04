import assert from 'node:assert/strict';
import { fuzzyMatch } from '../lib/fuzzy-match';

const changedText = (source: string, candidate: string) =>
  fuzzyMatch(source, candidate)!.segments.filter((segment) => segment.changed).map((segment) => segment.text);
const joined = (source: string, candidate: string) =>
  fuzzyMatch(source, candidate)!.segments.map((segment) => segment.text).join('');

// Identical text (ignoring case) is a 100% match with nothing highlighted.
assert.equal(fuzzyMatch('Buy the House', 'buy the house')!.percent, 100);
assert.deepEqual(changedText('Buy the House', 'buy the house'), []);
assert.equal(fuzzyMatch('', '')!.percent, 100);

// One word of four replaced: 75%, only that word is highlighted.
assert.equal(fuzzyMatch('Sell the old car', 'Sell the new car')!.percent, 75);
assert.deepEqual(changedText('Sell the old car', 'Sell the new car'), ['new']);

// Placeholders are single tokens; punctuation counts on its own.
assert.equal(fuzzyMatch('Hi {0.SimFirstName}!', 'Hi {0.SimFirstName}.')!.percent, 67);
assert.deepEqual(changedText('Hi {0.SimFirstName}!', 'Hi {0.SimFirstName}.'), ['.']);

// Adjacent changed words are highlighted together, spaces included; segments rebuild the text.
assert.deepEqual(changedText('Go to work now', 'Go home quickly now'), ['home quickly']);
assert.equal(joined('Go to work now', '  Go home   quickly now. '), '  Go home   quickly now. ');

// No shared words is 0%; an extra word lowers the score.
assert.equal(fuzzyMatch('Cook dinner', 'Read a book')!.percent, 0);
assert.equal(fuzzyMatch("Sim's bed", "Sim's big bed")!.percent, 67);

// Very long texts are skipped instead of building a huge table.
assert.equal(fuzzyMatch('word '.repeat(2000), 'word '.repeat(2000)), null);

console.log('fuzzy match tests passed');
