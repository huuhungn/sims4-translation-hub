// The suggestions service emits stable English origin labels and compares some of them (for example it drops
// 'Manual Draft' when a merged option also has a better origin). Keep those values as they are and translate them
// only when they are shown, so nothing compared or built server-side changes.
const ORIGIN_LABEL_VI: Record<string, string> = {
  'Manual Draft': 'Thủ công',
  Upload: 'Bản nháp đã nhập',
  AI: 'Gợi ý AI',
  'Translation Memory': 'Bộ nhớ dịch',
};

export function localizeWorkspaceOriginLabel(label: string): string {
  return ORIGIN_LABEL_VI[label] ?? label;
}

export function localizeWorkspaceOriginLabels(labels: readonly string[]): string[] {
  const localized: string[] = [];
  for (const label of labels) {
    const next = localizeWorkspaceOriginLabel(label);
    if (next && !localized.includes(next)) localized.push(next);
  }
  return localized;
}
