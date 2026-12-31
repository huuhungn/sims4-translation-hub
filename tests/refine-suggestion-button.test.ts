// The refine button (W11-05b3) shows only on a finished suggestion whose score lists errors.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SuggestionOptionsList } from '../components/workspace/SuggestionOptionsList';
import type { WorkspaceSuggestion } from '../contracts/workspace-options';

const LABEL = 'Viết lại theo lỗi';
const option = (overrides: Partial<WorkspaceSuggestion>) => ({
  id: 5, rawId: 5, optionKey: 'suggestion:5', kind: 'suggestion', translationId: 1, suggestedText: 'Xin chào', source: 'ai',
  status: 'ready', createdAt: '2026-01-01T00:00:00.000Z', scorePercent: 60, mqmErrors: [{ category: 'accuracy', severity: 'major' }],
  ...overrides,
}) as WorkspaceSuggestion;

function buttons(suggestion: WorkspaceSuggestion): number {
  const props = {
    suggestions: [suggestion], displaySuggestions: [suggestion], activeGlossaryMatches: [], translationMemory: [], vectorContext: [],
    reviewIssueSummary: { formatIssues: 0, glossaryIssues: 0, ragWarnings: 0, safeRecommended: 0 }, suggestionReviewAudits: new Map(),
    detail: null, clearingEvaluationKey: null, evaluatingSuggestionId: null, refiningSuggestionId: null,
  } as unknown as ComponentProps<typeof SuggestionOptionsList>;
  return renderToStaticMarkup(createElement(SuggestionOptionsList, props)).split(LABEL).length - 1;
}

test('the refine button needs an error list and a finished suggestion', () => {
  assert.equal(buttons(option({})), 1);
  assert.equal(buttons(option({ mqmErrors: undefined })), 0);
  assert.equal(buttons(option({ mqmErrors: [] })), 0);
  assert.equal(buttons(option({ status: 'processing' })), 0);
  assert.equal(buttons(option({ status: 'failed' })), 0);
  assert.equal(buttons(option({ id: -5, kind: 'history', source: 'history' })), 0);
});
