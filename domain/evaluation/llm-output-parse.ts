import {
  readMqmErrors,
  workspaceOptionBatchEvaluationSchema,
  type WorkspaceOptionBatchParsed,
  type WorkspaceOptionParsedScore,
} from './schemas';

function extractModelTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join('')
      .trim();
  }

  if (content && typeof content === 'object' && 'content' in content) {
    return extractModelTextContent((content as { content?: unknown }).content);
  }

  return String(content ?? '').trim();
}

function stripJsonCodeFence(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function extractBalancedJsonObject(text: string): string | null {
  const source = stripJsonCodeFence(text);
  const start = source.indexOf('{');
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < source.length; index += 1) {
    const char = source[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }

  return source.slice(start);
}

function parseWorkspaceOptionBatchJson(text: string): WorkspaceOptionBatchParsed | null {
  const jsonText = extractBalancedJsonObject(text);
  if (!jsonText) return null;

  try {
    const parsed = JSON.parse(jsonText) as unknown;
    const result = workspaceOptionBatchEvaluationSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function extractNumberField(text: string, field: string): number | null {
  const match = new RegExp(`"${escapeRegExp(field)}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`, 'i').exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function extractReasoningField(text: string): string {
  const marker = /"reasoning"\s*:\s*"/i.exec(text);
  if (!marker) return 'LLM returned malformed reasoning; recovered numeric score and rubric from raw output.';

  const start = marker.index + marker[0].length;
  let end = text.length;
  const closingPatterns = [
    /"\s*,\s*"[^"]+"\s*:/g,
    /"\s*}\s*,\s*"qualityVerdict"\s*:/g,
    /"\s*}\s*,\s*"suggestion:[^"]+"\s*:/g,
    /"\s*}\s*"suggestion:[^"]+"\s*:/g,
    /"\s*(?:}\s*){1,4}\s*```/g,
    /"\s*(?:}\s*){1,4}\s*$/g,
    /"\s*}\s*,?\s*$/g,
    /"\s*}\s*,?\s*```/g,
  ];

  for (const pattern of closingPatterns) {
    pattern.lastIndex = start;
    const match = pattern.exec(text);
    if (match) {
      end = Math.min(end, match.index);
    }
  }

  return text
    .slice(start, end)
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .trim()
    .replace(/["\s,}]+$/g, '')
    .trim() || 'Recovered from malformed LLM JSON output.';
}

// Keeps a critical error of a reply that is not valid JSON, so the recovered score cannot auto-approve.
// shortcut: reads category and severity in the prompt's order and no span; parse the entries if judges vary the order.
function extractMqmErrors(optionText: string): WorkspaceOptionParsedScore['errors'] {
  const errors = [...optionText.matchAll(/"category"\s*:\s*"([^"]*)"\s*,\s*"severity"\s*:\s*"([^"]*)"/gi)].map(
    ([, category, severity]) => ({ category, severity })
  );
  return errors.length > 0 ? readMqmErrors(errors) : undefined;
}

function extractOptionScoreFromMalformedText(
  text: string,
  optionKey: string,
  validOptionKeys: string[]
): WorkspaceOptionParsedScore | null {
  const keyIndex = text.indexOf(`"${optionKey}"`);
  if (keyIndex < 0) return null;

  const optionSlice = text.slice(keyIndex);
  const score = extractNumberField(optionSlice, 'score');
  if (score === null) return null;
  const nextOptionIndex = Math.min(
    text.length,
    ...validOptionKeys.map((key) => text.indexOf(`"${key}"`, keyIndex + 1)).filter((index) => index >= 0)
  );
  const errors = extractMqmErrors(text.slice(keyIndex, nextOptionIndex));

  return {
    optionKey,
    score: Math.max(1, Math.min(100, Math.round(score))),
    rubric: {
      meaningAccuracy: extractNumberField(optionSlice, 'meaningAccuracy') ?? score,
      vietnameseNaturalness: extractNumberField(optionSlice, 'vietnameseNaturalness') ?? score,
      terminologyConsistency: extractNumberField(optionSlice, 'terminologyConsistency') ?? score,
      simsTone: extractNumberField(optionSlice, 'simsTone') ?? score,
      formatIntegrity: extractNumberField(optionSlice, 'formatIntegrity') ?? score,
      contextFit: extractNumberField(optionSlice, 'contextFit') ?? score,
    },
    reasoning: extractReasoningField(optionSlice),
    ...(errors ? { errors } : {}),
  };
}

export function parseWorkspaceOptionBatchEvaluationOutput(
  rawOutput: unknown,
  validOptionKeys: string[]
): WorkspaceOptionBatchParsed {
  const text = extractModelTextContent(rawOutput);
  const parsedJson = parseWorkspaceOptionBatchJson(text);
  if (parsedJson) return parsedJson;

  const recoveredScores = validOptionKeys
    .map((optionKey) => extractOptionScoreFromMalformedText(text, optionKey, validOptionKeys))
    .filter((score): score is WorkspaceOptionParsedScore => Boolean(score));

  if (recoveredScores.length > 0) {
    return { optionScores: recoveredScores };
  }

  throw new Error(`Unable to parse workspace option batch evaluation output. Raw preview: ${text.slice(0, 500)}`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export { escapeRegExp };
