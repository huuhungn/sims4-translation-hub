import assert from 'node:assert/strict';
import test from 'node:test';
import { squarify } from '../lib/treemap';

test('tiles cover the whole box, each with the area of its value, and none overlap', () => {
  const values = [60, 12, 9, 6, 5, 4, 2, 1, 1];
  for (const aspect of [2.1, 1, 0.7]) {
    const tiles = squarify(values.map((value) => ({ value })), aspect);
    assert.equal(tiles.length, values.length);
    for (const tile of tiles) {
      assert.ok(Math.abs((tile.width * tile.height) / 100 - tile.item.value) < 1e-6);
      assert.ok(tile.x >= -1e-9 && tile.y >= -1e-9 && tile.x + tile.width <= 100 + 1e-6 && tile.y + tile.height <= 100 + 1e-6);
    }
    for (const a of tiles) {
      for (const b of tiles) {
        if (a === b) continue;
        const apart =
          a.x + a.width <= b.x + 1e-6 || b.x + b.width <= a.x + 1e-6 || a.y + a.height <= b.y + 1e-6 || b.y + b.height <= a.y + 1e-6;
        assert.ok(apart);
      }
    }
  }
});

test('nothing to draw gives no tile', () => {
  assert.deepEqual(squarify([], 2), []);
});
