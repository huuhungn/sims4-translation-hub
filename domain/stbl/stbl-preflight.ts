import { compareProtectedSyntax } from '../text/protected-syntax';
import { normalizeStblText, parseStblKey, STBL_MAX_STRING_BYTES } from './stbl-writer';

export type StblPreflightIssue = {
  instanceId: string;
  code:
    | 'empty_target'
    | 'duplicate_key'
    | 'invalid_key'
    | 'control_chars'
    | 'too_long'
    | 'protected_syntax_mismatch';
  severity: 'error' | 'warning';
  message: string;
};

export type StblPreflightResult = {
  issues: StblPreflightIssue[];
  errorCount: number;
  warningCount: number;
};

export type StblPreflightEntry = { instanceId: string; sourceText?: string; targetText: string };

const MAX_REPORTED_ISSUES = 200;
// C0 controls except tab (0x09), LF (0x0A) and CR (0x0D).
const UNSAFE_CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F]/;

export function preflightStblEntries(entries: StblPreflightEntry[]): StblPreflightResult {
  const issues: StblPreflightIssue[] = [];
  const add = (
    instanceId: string,
    code: StblPreflightIssue['code'],
    severity: StblPreflightIssue['severity'],
    message: string
  ) => issues.push({ instanceId, code, severity, message });

  // Empty rows are skipped by the export, so only the empty_target warning applies to them.
  const written: { entry: StblPreflightEntry; key: number }[] = [];
  for (const entry of entries) {
    if (entry.targetText.trim().length === 0) {
      add(entry.instanceId, 'empty_target', 'warning', 'Translation is empty and will be skipped.');
      continue;
    }

    try {
      written.push({ entry, key: parseStblKey(entry.instanceId) });
    } catch (error) {
      add(entry.instanceId, 'invalid_key', 'error', error instanceof Error ? error.message : 'Invalid STBL key.');
    }
  }

  // writeStbl keeps the last entry per key, so only that one is measured for length.
  const lastIndexByKey = new Map<number, number>();
  written.forEach(({ key }, index) => lastIndexByKey.set(key, index));

  const encoder = new TextEncoder();
  written.forEach(({ entry, key }, index) => {
    if (lastIndexByKey.get(key) !== index) {
      add(entry.instanceId, 'duplicate_key', 'error', 'Duplicate key; another approved row has the same key, so only one can be exported.');
      return;
    }

    const byteLength = encoder.encode(normalizeStblText(entry.targetText)).length;
    if (byteLength > STBL_MAX_STRING_BYTES) {
      add(
        entry.instanceId,
        'too_long',
        'error',
        `Translation is ${byteLength} bytes; the STBL limit is ${STBL_MAX_STRING_BYTES}.`
      );
    }

    if (UNSAFE_CONTROL_CHARS.test(entry.targetText)) {
      add(entry.instanceId, 'control_chars', 'warning', 'Translation contains control characters.');
    }

    if (entry.sourceText?.trim()) {
      const comparison = compareProtectedSyntax(entry.sourceText, entry.targetText);
      if (!comparison.matches) {
        const detail = [
          comparison.missing.length ? `missing ${comparison.missing.join(', ')}` : '',
          comparison.unexpected.length ? `unexpected ${comparison.unexpected.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ');
        add(
          entry.instanceId,
          'protected_syntax_mismatch',
          'warning',
          `Protected syntax differs from the source${detail ? ` (${detail})` : ''}.`
        );
      }
    }
  });

  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  // Stable sort keeps errors inside the reported cap.
  issues.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));

  return {
    issues: issues.slice(0, MAX_REPORTED_ISSUES),
    errorCount,
    warningCount: issues.length - errorCount,
  };
}
