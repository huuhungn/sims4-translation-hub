export {
  buildDictionaryEmbeddingAttempts,
  buildDictionaryEmbeddingInput,
  DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
  type DictionaryEmbeddingInput,
} from './dictionary-reference/embedding-input';
export {
  clearDictionaryReferenceIndexFailures,
  listDictionaryReferenceIndexFailures,
  retryDictionaryReferenceIndexFailures,
  type DictionaryReferenceIndexFailureFilter,
  type DictionaryReferenceIndexFailureListItem,
  type DictionaryReferenceIndexFailureSummary,
} from './dictionary-reference/failures.service';
export {
  reindexDictionaryReferenceBatch,
  removeDictionaryReferenceBySourceId,
  syncDictionaryReferenceForSource,
  validateDictionaryEmbeddingVector,
  type DictionaryReferenceReindexProgress,
} from './dictionary-reference/indexer.service';
export { shouldVectorIndexDictionaryReferenceLocale } from './dictionary-reference/locale-config';
export {
  resetDictionaryReferenceVectorIndex,
  type DictionaryReferenceResetAvailability,
  type DictionaryReferenceResetResult,
  type DictionaryReferenceResetScope,
} from './dictionary-reference/reset.service';
export {
  getDictionaryReferenceMatches,
  getExactDictionaryReferences,
  type DictionaryReferenceMatch,
} from './dictionary-reference/retrieval.service';
export {
  applyDictionaryReferenceIndexBatchResult,
  classifyDictionaryReferenceIndexError,
  getDictionaryReferenceReindexQueueActivity,
  markDictionaryReferenceIndexRunRunning,
  markDictionaryReferenceIndexRunStopped,
  requestDictionaryReferenceReindexRunStop,
  resumeDictionaryReferenceReindexRun,
  scheduleDictionaryReferenceReindexAll,
  scheduleDictionaryReferenceSync,
  updateDictionaryReferenceIndexRunProgress,
  type DictionaryReferenceIndexRunStatus,
  type DictionaryReferenceIndexRunSummary,
  type DictionaryReferenceReindexBatchResult,
  type DictionaryReferenceReindexQueueActivity,
} from './dictionary-reference/runs.service';
export {
  buildDictionaryReferenceMissingDiagnostics,
  getDictionaryReferenceIndexOperationalStatus,
  getDictionaryReferenceIndexStatus,
  getDictionaryReferenceMissingDiagnosticsSamples,
  type DictionaryReferenceCoverageBreakdown,
  type DictionaryReferenceEffectiveProgress,
  type DictionaryReferenceIndexOperationalStatus,
  type DictionaryReferenceIndexStatus,
  type DictionaryReferenceMissingDiagnostics,
  type DictionaryReferenceMissingDiagnosticsSample,
  type DictionaryReferenceMissingDiagnosticsSamples,
  type DictionaryReferenceSanitizerSummary,
  type DictionaryReferenceVersionBreakdown,
} from './dictionary-reference/status.service';
