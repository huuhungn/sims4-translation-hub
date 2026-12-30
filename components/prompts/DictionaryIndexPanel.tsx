import type { DictionaryIndexView } from '@/app/prompts/_lib/dictionary-index-view';
import type { SetPromptsPageMessage } from '@/app/prompts/_lib/types';
import type { useDictionaryIndex } from '@/app/prompts/_lib/useDictionaryIndex';
import type { useDictionaryReset } from '@/app/prompts/_lib/useDictionaryReset';
import { DictionaryDangerZone } from '@/components/prompts/DictionaryDangerZone';
import { DictionaryDiagnostics } from '@/components/prompts/DictionaryDiagnostics';
import { DictionaryIndexNotices } from '@/components/prompts/DictionaryIndexNotices';
import { DictionaryIndexSummary } from '@/components/prompts/DictionaryIndexSummary';
import { GlossaryOperationsCard } from '@/components/prompts/GlossaryOperationsCard';
import { RagQualityPanel } from '@/components/prompts/RagQualityPanel';

export function DictionaryIndexPanel({
  dictionary,
  dictionaryView,
  dictionaryReset,
  setMessage,
}: {
  dictionary: ReturnType<typeof useDictionaryIndex>;
  dictionaryView: DictionaryIndexView;
  dictionaryReset: ReturnType<typeof useDictionaryReset>;
  setMessage: SetPromptsPageMessage;
}) {
  const { dictionaryIndex, ragHealth, loadRagHealth } = dictionary;
  const {
    displayDictionaryRun,
    dictionaryFailureSummary,
    dictionaryEffectiveProgress,
    dictionaryResetAvailability,
    preflight,
    qualityEvalDisabledReason,
    dictionaryQueueState,
    dictionaryQueueTone,
  } = dictionaryView;

  return (
    <section className="rounded-2xl border border-border bg-background p-5 shadow-sm">
      <DictionaryIndexSummary dictionary={dictionary} dictionaryView={dictionaryView} />

      <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.45fr)]">
        <GlossaryOperationsCard
          dictionaryIndex={dictionaryIndex}
          ragHealth={ragHealth}
          dictionaryQueueState={dictionaryQueueState}
          dictionaryQueueTone={dictionaryQueueTone}
          loadRagHealth={loadRagHealth}
          setMessage={setMessage}
        />

        <DictionaryDangerZone
          dictionaryReset={dictionaryReset}
          dictionaryIndex={dictionaryIndex}
          dictionaryResetAvailability={dictionaryResetAvailability}
        />
      </div>

      <RagQualityPanel
        preflight={preflight}
        qualityEvalDisabledReason={qualityEvalDisabledReason}
        loadRagHealth={loadRagHealth}
        setMessage={setMessage}
      />
      {(preflight || dictionaryEffectiveProgress || displayDictionaryRun || dictionaryFailureSummary || dictionaryIndex?.byVersion?.length || dictionaryIndex?.byLocale?.length || dictionaryIndex?.byPack?.length) ? (
        <DictionaryDiagnostics dictionary={dictionary} dictionaryView={dictionaryView} />
      ) : null}
      <DictionaryIndexNotices dictionary={dictionary} dictionaryView={dictionaryView} />
    </section>
  );
}
