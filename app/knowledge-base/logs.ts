export type KnowledgeLog = {
  id: number;
  msg: string;
  type: 'info' | 'success' | 'error' | 'warning' | 'progress';
  time: string;
};

/** The id is the React key: it must survive the 100-row window sliding, or role="log" re-reads every row. */
export function appendLog(prev: KnowledgeLog[], entry: Omit<KnowledgeLog, 'id'>): KnowledgeLog[] {
  return [...prev, { ...entry, id: (prev[prev.length - 1]?.id ?? 0) + 1 }].slice(-100);
}
