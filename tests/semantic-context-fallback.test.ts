// Run: npm run test:semantic-context-fallback
import assert from 'node:assert/strict';
import { EMPTY_CONTEXT, withEmptySemanticContext } from '../hooks/workspace/useWorkspaceSemanticContext';

// No payload at all reads as the empty context.
assert.deepEqual(withEmptySemanticContext(undefined), EMPTY_CONTEXT);
assert.deepEqual(withEmptySemanticContext(null), EMPTY_CONTEXT);

// An older server that leaves communityReference out, or sends null, still gives a list the panel can map over.
const partial = withEmptySemanticContext({
  vectorContext: [],
  glossaryMatches: [],
  translationMemory: [],
});
assert.deepEqual(partial.communityReference, []);
assert.deepEqual(
  withEmptySemanticContext({ communityReference: null } as unknown as Parameters<typeof withEmptySemanticContext>[0])
    .communityReference,
  []
);

// Fields the server did send are kept as they are.
const reference = [{ id: 7, englishText: 'Simoleons', vietnameseText: 'Simoleons', label: 'Community' }];
const full = withEmptySemanticContext({ communityReference: reference });
assert.equal(full.communityReference, reference);
assert.deepEqual(full.vectorContext, []);

console.log('semantic context fallback tests passed');
