// Report files and report text shared by the ops scripts (ops F1). `.omx` stays relative to the working directory, as in
// the per-script copies; only the full-translate run follows SIMS4_HUB_RUNTIME_DIR (lib/runtime-paths.ts).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const REPORT_DIR = path.join('.omx', 'reports');

export function timestampSlug(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

export function compactPreview(value: string, max = 140): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}...`;
}

export function topLines(record: Record<string, number>, limit = 12): string[] {
  const entries = Object.entries(record).sort((left, right) => right[1] - left[1]).slice(0, limit);
  return entries.length ? entries.map(([key, value]) => `- ${key}: ${value}`) : ['- none'];
}

export async function writeReportFile(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, 'utf8');
}

// Both folders exist before the first write, so a bad JSON path leaves no lone markdown file.
export async function writeReportPair(markdownPath: string, markdown: string, jsonPath: string, report: unknown): Promise<void> {
  await mkdir(path.dirname(markdownPath), { recursive: true });
  await mkdir(path.dirname(jsonPath), { recursive: true });
  await writeFile(markdownPath, markdown, 'utf8');
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
