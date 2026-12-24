import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceListRow } from '../components/workspace/WorkspaceListRow';
import { formatNumber } from '../lib/format-number';

const LONG_TRANSLATION = 'Bạn có thể xem lại thông tin này cùng các gợi ý hữu ích trong Bảng Mô Phỏng bất cứ lúc nào.';

function render(item: Partial<Parameters<typeof WorkspaceListRow>[0]['item']>, hasSuggestions = false): string {
  return renderToStaticMarkup(
    createElement(WorkspaceListRow, {
      item: {
        id: 'target:1',
        translationId: 1,
        sourceText: 'You can review this information and helpful tips in the Sim Panel at any time.',
        translatedText: '',
        instanceId: '0x0000000000000001',
        dlcTag: 'BASE_GAME',
        stringKey: '0x00000001',
        englishText: '',
        vietnameseText: '',
        aiSuggestion: null,
        status: 'approved',
        displayStatus: 'approved',
        hasSuggestions,
        version: 1,
        confidenceScore: null,
        ...item,
      },
      index: 0,
      isActive: false,
      isSelected: false,
      isProcessing: false,
      hasSuggestions,
      isUnsaved: false,
      onRowSelect: () => undefined,
      onRowToggleSelect: () => undefined,
      onCopyInstanceId: () => undefined,
    })
  );
}

test('a row marks the translation as Vietnamese and lets it wrap like the source', () => {
  const html = render({ translatedText: LONG_TRANSLATION });
  const translation = html.match(/<div lang="vi" class="([^"]*)">([^<]*)<\/div>/);
  const source = html.match(/<div lang="en" class="([^"]*)">/);
  assert.equal(translation?.[2], LONG_TRANSLATION);
  assert.match(translation[1], /\bline-clamp-2\b/);
  assert.match(source?.[1] ?? '', /\bline-clamp-2\b/);
});

test('a row without a translation says so', () => {
  const html = render({ status: 'pending', displayStatus: 'not_translated' });
  assert.match(html, /Chưa có bản dịch/);
  assert.doesNotMatch(html, /lang="vi"/);
});

test('the suggestion badge shows only when the status does not say it already', () => {
  assert.match(render({ status: 'pending', displayStatus: 'draft' }, true), /Có gợi ý/);
  assert.doesNotMatch(render({ status: 'pending', displayStatus: 'ai_suggested' }, true), /Có gợi ý/);
  assert.doesNotMatch(render({ translatedText: LONG_TRANSLATION }, true), /Có gợi ý/);
});

test('counts use Vietnamese separators whatever the locale of the machine is', () => {
  assert.equal(formatNumber(167237), '167.237');
  assert.equal(formatNumber(999), '999');
});
