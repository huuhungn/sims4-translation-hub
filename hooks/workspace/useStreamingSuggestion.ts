import { useCallback, useRef, useState } from 'react';

export interface StreamingSuggestionState {
  /** Translation currently being streamed */
  translationId: number | null;
  /** Suggestion placeholder being completed by the stream */
  suggestionId: number | null;
  /** Whether the stream is currently active */
  isStreaming: boolean;
  /** Accumulated text from tokens received so far */
  partialText: string;
  /** Final validated text (set when stream completes) */
  finalText: string | null;
  /** Whether the final text passed protected syntax validation */
  isValid: boolean | null;
  /** Error message if streaming failed */
  error: string | null;
  /** Persisted suggestion returned by the stream completion event */
  finalSuggestion: unknown | null;
}

export interface UseStreamingSuggestionReturn {
  state: StreamingSuggestionState;
  /** Start streaming a translation suggestion for the given translation ID */
  startStream: (input: { translationId: number; suggestionId?: number; streamUrl?: string }) => void;
  /** Abort the current stream */
  abortStream: () => void;
  /** Reset state to initial */
  reset: () => void;
}

const INITIAL_STATE: StreamingSuggestionState = {
  translationId: null,
  suggestionId: null,
  isStreaming: false,
  partialText: '',
  finalText: null,
  isValid: null,
  error: null,
  finalSuggestion: null,
};

/**
 * React hook for consuming SSE-based streaming AI translation suggestions.
 * Connects to /api/workspace/stream-suggestion and processes token events in real-time.
 */
export function useStreamingSuggestion(): UseStreamingSuggestionReturn {
  const [state, setState] = useState<StreamingSuggestionState>(INITIAL_STATE);
  const eventSourceRef = useRef<EventSource | null>(null);

  const abortStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setState((prev) => ({
      ...prev,
      isStreaming: false,
    }));
  }, []);

  const reset = useCallback(() => {
    abortStream();
    setState(INITIAL_STATE);
  }, [abortStream]);

  const startStream = useCallback(
    (input: { translationId: number; suggestionId?: number; streamUrl?: string }) => {
      // Abort any existing stream
      abortStream();

      setState({
        translationId: input.translationId,
        suggestionId: input.suggestionId ?? null,
        isStreaming: true,
        partialText: '',
        finalText: null,
        isValid: null,
        error: null,
        finalSuggestion: null,
      });

      const url =
        input.streamUrl ??
        `/api/workspace/stream-suggestion?translationId=${encodeURIComponent(String(input.translationId))}${
          input.suggestionId ? `&suggestionId=${encodeURIComponent(String(input.suggestionId))}` : ''
        }`;
      const eventSource = new EventSource(url);
      eventSourceRef.current = eventSource;

      eventSource.addEventListener('token', (event) => {
        try {
          const data = JSON.parse(event.data) as { token: string };
          setState((prev) => ({
            ...prev,
            partialText: prev.partialText + data.token,
          }));
        } catch {
          // Ignore malformed token events
        }
      });

      eventSource.addEventListener('done', (event) => {
        try {
          const data = JSON.parse(event.data) as {
            text: string;
            valid: boolean;
            translationId: number;
            suggestion?: unknown | null;
          };
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            finalText: data.text,
            isValid: data.valid,
            finalSuggestion: data.suggestion ?? null,
          }));
        } catch {
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            error: 'Failed to parse final result.',
          }));
        }
        eventSource.close();
        eventSourceRef.current = null;
      });

      eventSource.addEventListener('error', (event) => {
        // Check if it's a custom error event with data
        if (event instanceof MessageEvent && event.data) {
          try {
            const data = JSON.parse(event.data) as { message: string };
            setState((prev) => ({
              ...prev,
              isStreaming: false,
              error: data.message,
            }));
          } catch {
            setState((prev) => ({
              ...prev,
              isStreaming: false,
              error: 'Stream error occurred.',
            }));
          }
        } else {
          // Connection error or stream ended
          setState((prev) => {
            // If we already have finalText, this is just the stream closing normally
            if (prev.finalText) return prev;
            return {
              ...prev,
              isStreaming: false,
              error: prev.partialText
                ? 'Stream disconnected before completion.'
                : 'Failed to connect to streaming endpoint.',
            };
          });
        }
        eventSource.close();
        eventSourceRef.current = null;
      });
    },
    [abortStream]
  );

  return { state, startStream, abortStream, reset };
}
