// A dictionary search of 1-2 characters reads nothing: the DB URL of this run is dead, so any query would reject.
import assert from 'node:assert/strict';
import test from 'node:test';
import { searchDictionary } from '../services/dictionary.service';

test('a search text of 1-2 characters returns an empty result without a query', async () => {
  // The last one is 3 code units before NFC and 2 characters after it.
  for (const q of ['q', '_', ' qz ', 'cả'.normalize('NFD')]) {
    assert.deepEqual(await searchDictionary({ q, page: 2, limit: 50 }), {
      items: [],
      total: 0,
      totalCapped: false,
      page: 2,
      limit: 50,
      totalPages: 1,
      nextCursor: null,
      hasMore: false,
      availableFilters: { locales: [], packs: [] },
      minQueryLength: 3,
    });
  }
});

test('3 characters, no text, and filters without text still query the database', async () => {
  for (const options of [{ q: 'qzx' }, {}, { q: '   ' }, { packs: ['EP01'] }]) {
    await assert.rejects(searchDictionary(options), /Failed to search dictionary strings/);
  }
});
