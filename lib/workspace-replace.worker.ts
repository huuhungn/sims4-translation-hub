import { previewReplace } from '@/lib/workspace-replace-preview';

// In a worker, because a pattern like "(\w+ ?)+:" can run for hours on one sentence: the page then ends the worker
// instead of freezing with the draft in it.
self.onmessage = ({ data }: MessageEvent<Parameters<typeof previewReplace>>) => {
  try {
    self.postMessage({ preview: previewReplace(...data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
