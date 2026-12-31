import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderReviewAuditPanel } from '../components/workspace/review-audit';
import { LINT_CODE_LABELS } from '../lib/translation-lint';
import { buildTranslationReviewAudit } from '../lib/translation-review-audit';

// The Record type makes a missing code a compile error; two codes with one label would be indistinguishable in the panel.
const labels = Object.values(LINT_CODE_LABELS);
assert.ok(labels.every((label) => label.trim().length > 0));
assert.equal(new Set(labels).size, labels.length);

const source = 'If you think about it, this desk has everything. It is a desk used for studious things, and a snack tray too.';
const target = 'Bàn này có (tất cả.';
const render = (dismissedLintCodes: string[]) => {
  const audit = buildTranslationReviewAudit({ sourceText: source, targetText: target, dismissedLintCodes });
  const html = renderToStaticMarkup(
    renderReviewAuditPanel(audit, 'Audit', undefined, { dismiss: () => undefined, restore: () => undefined })
  );
  return { audit, html };
};

// Each finding shows its label before the unchanged English message, both when open and after it was dismissed.
for (const code of ['length_ratio', 'bracket_balance'] as const) {
  for (const dismissed of [[], [code]]) {
    const { audit, html } = render(dismissed);
    const issue = (dismissed.length ? audit.lintDismissed : audit.lint).find((item) => item.code === code);
    assert.ok(issue, `${code} is reported`);
    assert.ok(html.includes(`${LINT_CODE_LABELS[code]}:</span> ${issue.message}</span>`), `${code} shows its label`);
  }
}

console.log('Lint code label tests passed.');
