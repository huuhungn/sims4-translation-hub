// The auto-approve race of SPEC default 24 (W8-11b): finalizeWorkspaceOptionEvaluations reads the row's status, then waits
// for the tie-break judge, then approves. What a reviewer does to the row during that call must stand. The judge is a
// `/api/chat` fetch stub. Not in approved-protection-approval.db.test.ts, because the judge needs the parsed env, which
// changes the recorded memory-trust reasons there.
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { approveTranslationSuggestion, finalizeWorkspaceOptionEvaluations } from '@/services/translation-suggestions.service';
import type { CandidateScore } from '@/types';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

type Row = typeof translations.$inferSelect;

/** Scored as a safe auto-approve candidate; two with the same score are a close tie. */
const safeScore = (suggestion: { id: number; suggestedText: string }, rank: number): CandidateScore => ({
  id: `SUG-${suggestion.id}`, text: suggestion.suggestedText, score: 10, scorePercent: 100, absoluteScore: 100,
  reasoning: 'seeded score', rank, languageStatus: 'vietnamese', formatStatus: 'pass', riskFlags: [],
});

const REVIEWER = 'reviewer@test';
const REVIEWS: Record<string, { act: (row: Row) => Promise<unknown>; text: string; status: string; approvalStatus: string }> = {
  'nobody touches the row': { act: async () => {}, text: 'Gợi ý một', status: 'approved', approvalStatus: 'approved' },
  'a reviewer approves another suggestion': {
    act: async (row) => {
      const [own] = await db
        .insert(translationSuggestions)
        .values({ translationId: row.id, suggestedText: 'Bản của người duyệt', source: 'human', createdBy: REVIEWER })
        .returning();
      await approveTranslationSuggestion({ suggestionId: own.id, approvedBy: REVIEWER, explicit: true });
    },
    text: 'Bản của người duyệt', status: 'approved', approvalStatus: 'skipped',
  },
  'a reviewer edits the row': {
    act: (row) =>
      db.update(translations).set({ vietnameseText: 'Bản nháp của người duyệt', status: 'human_edited', lastEditedBy: REVIEWER }).where(eq(translations.id, row.id)),
    text: 'Bản nháp của người duyệt', status: 'human_edited', approvalStatus: 'skipped',
  },
};

for (const [name, review] of Object.entries(REVIEWS)) {
  test(`strict auto-approve, ${name} during the tie-break judge call`, async () => {
    const { rows: [row] } = await seedTranslationStatuses(['pending']);
    const suggestions = await db
      .insert(translationSuggestions)
      .values(['Gợi ý một', 'Gợi ý hai'].map((suggestedText) => ({ translationId: row.id, suggestedText, source: 'ai' as const })))
      .returning();
    await db
      .update(translations)
      .set({ candidateScores: suggestions.map((suggestion, index) => safeScore(suggestion, index + 1)) })
      .where(eq(translations.id, row.id));

    let judgeCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === '/api/tags') return Response.json({ models: [{ name: REPLAY_MODEL }] });
      if (url.pathname !== '/api/chat') throw new Error('replay: service is down');
      judgeCalls += 1;
      if (judgeCalls === 1) await review.act(row);
      return Response.json({ message: { content: JSON.stringify({ winnerId: `SUG-${suggestions[0].id}`, reasoning: 'Replayed judge.' }) } });
    }) as typeof fetch;
    let result;
    try {
      result = await finalizeWorkspaceOptionEvaluations({ translationId: row.id, evaluatedBy: 'system', autoApprove: true });
    } finally {
      globalThis.fetch = originalFetch;
    }

    assert.equal(judgeCalls, 2, 'the judge decided the tie (two passes)');
    const [now] = await db.select().from(translations).where(eq(translations.id, row.id));
    assert.deepEqual([now.vietnameseText, now.status], [review.text, review.status]);
    const autoApproved = review.approvalStatus === 'approved';
    assert.equal(result.approvalStatus, review.approvalStatus);
    assert.equal(result.autoApprovedOptionKey !== null, autoApproved);
    const versions = await db.select().from(translationVersions).where(eq(translationVersions.editedBy, 'system'));
    const audits = await db.select().from(auditLog).where(and(eq(auditLog.action, 'translation.suggestion_approved'), eq(auditLog.performedBy, 'system')));
    assert.deepEqual([versions.length, audits.length], autoApproved ? [1, 1] : [0, 0]);
    // The finalize audit row says what the write did, not what the caller asked for.
    const [finalized] = await db.select().from(auditLog).where(eq(auditLog.action, 'translation.option_evaluation_finalized'));
    const { autoApproveRequested, autoApprove, approvalStatus } = finalized.details as Record<string, unknown>;
    assert.deepEqual([autoApproveRequested, autoApprove, approvalStatus], [true, autoApproved, review.approvalStatus]);
  });
}
