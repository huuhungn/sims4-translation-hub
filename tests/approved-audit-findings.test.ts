import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApprovedAuditFindings } from '../components/workspace/ApprovedAuditFindings';

const finding = (translationId: number, ...reasons: string[]) => ({
  translationId,
  reasons,
  sourcePreview: `source ${translationId}`,
  approvedPreview: `target ${translationId}`,
});
const render = (openReason: string | null, count = 2) =>
  renderToStaticMarkup(
    createElement(ApprovedAuditFindings, {
      topReasons: [
        { reason: 'source_copy', count },
        { reason: 'mixed_language', count: 1 },
      ],
      findings: [finding(1, 'source_copy'), finding(2, 'mixed_language'), finding(3, 'mixed_language', 'source_copy')],
      openReason,
      onOpenReason: () => {},
      openRowId: 3,
      onOpenRow: () => {},
    })
  );

test('no rows are listed before a reason is opened', () => {
  assert.doesNotMatch(render(null), /source \d/);
});

test('an open reason lists the rows that have it', () => {
  const html = render('source_copy');
  assert.match(html, /source 1/);
  assert.match(html, /target 3/);
  assert.equal(html.match(/aria-current/g)?.length, 1);
  assert.doesNotMatch(html, /source 2/);
  assert.doesNotMatch(html, /Đang liệt kê/);
});

test('the list says when the scan loaded fewer rows than it counted', () => {
  assert.match(render('source_copy', 40), /Đang liệt kê 2 \/ 40 dòng/);
});
