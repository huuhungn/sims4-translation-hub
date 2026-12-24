import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GameUsageDetails } from '../components/workspace/GameUsage';
import type { GameStringContextInput } from '../lib/game-string-context';

const render = (usage: Partial<GameStringContextInput>) =>
  renderToStaticMarkup(
    createElement(GameUsageDetails, { usage: { contexts: [], genderSlots: [], genderLocales: [], ...usage } })
  );

test('a use names the class, the field, the object and the pack', () => {
  const html = render({
    contexts: [{ kind: 'simdata', class: 'Buff', type: '', name: 'buff_Burnout', field: 'buff_description', pack: 'EP13' }],
  });
  for (const text of ['Buff · buff_description', 'buff_Burnout', 'EP13']) assert.ok(html.includes(text), text);
});

test('a Build/Buy string is named in words instead of the catalog field', () => {
  const html = render({
    contexts: [{ kind: 'catalog', class: 'CatalogObject', type: 'object', name: '', field: 'catalog_name', pack: 'SP17' }],
  });
  assert.match(html, /Tên vật phẩm Xây\/Mua/);
  assert.doesNotMatch(html, /catalog_name/);
});

test('gender slots are shown also when no use is known', () => {
  assert.match(render({ genderSlots: [1], genderLocales: ['POL_PL', 'FRE_FR'] }), /2 ngôn ngữ khác .*Sim \{1\}/);
});

test('nothing is shown when the record says nothing', () => {
  assert.equal(render({}), '');
  assert.equal(render({ contexts: [{ kind: 'simdata', class: '', type: '', name: '', field: '[]', pack: 'BG' }] }), '');
});
