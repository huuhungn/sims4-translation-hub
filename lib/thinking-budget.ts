// Ollama counts thinking tokens against num_predict. A JSON answer budget sized for a non-thinking call leaves no room
// once thinking is on (gemma4 thinks ~2,000 tokens on a hub prompt), and the answer comes back empty.
export const THINKING_TOKEN_ALLOWANCE = 4096;

export function numPredictWithThinking(answerBudget: number, think: boolean): number {
  return think ? answerBudget + THINKING_TOKEN_ALLOWANCE : answerBudget;
}
