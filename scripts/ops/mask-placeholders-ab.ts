// A/B of TRANSLATION_MASK_PROTECTED_SYNTAX (W11-07): translates the placeholder and tag rows of the live-evaluation
// regression set with the flag off and on, and compares `syntax_mismatch` lint issues and the judge score.
// Reads a SCRATCH copy through a read-only session, calls one local Ollama only, and writes nothing but the JSON report.
//   DATABASE_URL=<SCRATCH> npx tsx scripts/ops/mask-placeholders-ab.ts --model-url http://127.0.0.1:11434 --model gemma4:26b-a4b
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql, type SQL } from 'drizzle-orm';
import type { TranslationForBatchTranslation } from '../../services/translation.service';
import { parseFlags, readNumber, readValue } from './_lib/cli';
import { timestampSlug } from './_lib/reports';

// `core` ids and the length bounds of scripts/live-evaluation-regression.ts.
const CORE_IDS = [23881, 23879, 46780, 46762, 23895];
const MIN_SOURCE_LENGTH = 120;
const MAX_SOURCE_LENGTH = 1000;

type Arm = 'off' | 'on';
type ArmResult = { text: string; syntaxMismatch: boolean; judgeScore: number; restoreFallback: boolean; seconds: number };
type Row = TranslationForBatchTranslation & { pattern: string };
type RowReport = { id: number; pattern: string; englishText: string; error?: string } & Partial<Record<Arm, ArmResult>>;

function refuse(message: string): never {
  console.error(`mask-placeholders-ab: refusing to start: ${message}`);
  process.exit(2);
}

// A local model now and then answers with broken JSON, in either arm; the same call is then made again.
async function withRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), ['--model-url', '--model', '--limit', '--report']);
  const modelUrl = readValue(flags, '--model-url') ?? refuse('--model-url is required (the local Ollama to use)');
  const model = readValue(flags, '--model') ?? refuse('--model is required');
  const perPattern = readNumber(flags, '--limit') ?? 15;
  const reportPath = readValue(flags, '--report') ?? path.join(os.tmpdir(), `mask-placeholders-ab-${timestampSlug()}.json`);

  if (/cloud/i.test(model)) refuse(`${model} is a cloud model`);
  const database = new URL(process.env.DATABASE_URL ?? refuse('DATABASE_URL is not set'));
  if (!database.pathname.endsWith('_scratch')) refuse('DATABASE_URL does not name a *_scratch database');
  database.searchParams.set('default_transaction_read_only', 'on');

  // The services read these when they are first loaded, so they are imported after it.
  Object.assign(process.env, {
    DATABASE_URL: database.toString(),
    AI_CHAT_PROVIDER_ORDER: 'ollama',
    OLLAMA_BASE_URL: modelUrl,
    OLLAMA_FALLBACK_BASE_URLS: modelUrl,
    OLLAMA_CHAT_MODEL: model,
    EVALUATION_CHAT_MODEL: model,
    TRANSLATION_DRAFT_MODEL: model,
  });

  const { db } = await import('../../db');
  const { maskProtectedSyntax } = await import('../../domain/text/placeholder-mask');
  const { lintTranslation } = await import('../../lib/translation-lint');
  const { generateBatchTranslations } = await import('../../services/batch-translation.service');
  const { evaluateSingleTranslationText } = await import('../../services/evaluation.service');

  const [session] = await db.execute<{ default_transaction_read_only: string }>(sql`show default_transaction_read_only`);
  if (session?.default_transaction_read_only !== 'on') refuse('the database session is not read-only');

  // Unlike the regression script this also takes approved rows (nearly every row is approved by now). Their Vietnamese
  // text is left out, so neither arm sees the answer as a candidate.
  const select = async (pattern: string, condition: SQL, limit: number) =>
    (await db.execute(sql`
      select id, instance_id as "instanceId", project_id as "projectId", file_id as "fileId",
        source_scope_kind as "sourceScopeKind", source_scope_key as "sourceScopeKey", source_label as "sourceLabel",
        dlc_tag as "dlcTag", category_tag as "categoryTag", english_text as "englishText",
        '' as "vietnameseText", null as "aiSuggestion", 'pending' as status, ${pattern}::text as pattern
      from translations
      where target_locale = 'Vietnamese' and (${condition})
      order by md5(id::text)
      limit ${limit}
    `)) as unknown as Row[];
  const inBounds = sql`length(english_text) between ${MIN_SOURCE_LENGTH} and ${MAX_SOURCE_LENGTH}
    and not (english_text ilike any(array['%license%', '%copyright%', '%privacy%', '%user agreement%', '%terms of service%']))`;
  const selected = [
    ...(await select('core', sql`id in (${sql.join(CORE_IDS.map((id) => sql`${id}`), sql`, `)})`, CORE_IDS.length)),
    ...(await select('placeholder_syntax', sql`${inBounds} and english_text ~ '\\{[0-9][^}]*\\}'`, perPattern)),
    ...(await select('multiline_or_tags', sql`${inBounds} and (english_text like '%' || chr(10) || '%' or english_text ~ '<[^>]+>')`, perPattern)),
  ];
  const rows = [...new Map(selected.map((row) => [row.id, row])).values()];
  // Without anything to mask both arms send the same prompt, so such a row only adds sampling noise.
  const maskable = rows.filter((row) => maskProtectedSyntax(row.englishText) !== null);
  console.log(`rows: ${rows.length} selected, ${maskable.length} with something to mask; model ${model}; report ${reportPath}`);

  const reports: RowReport[] = [];
  const summarize = (arm: Arm) => {
    const results = reports.flatMap((report) => (report.off && report.on ? [report[arm] as ArmResult] : []));
    return {
      rows: results.length,
      syntaxMismatch: results.filter((result) => result.syntaxMismatch).length,
      meanJudgeScore: results.length ? Number((results.reduce((sum, result) => sum + result.judgeScore, 0) / results.length).toFixed(2)) : null,
      restoreFallback: results.filter((result) => result.restoreFallback).length,
    };
  };

  for (const [index, row] of maskable.entries()) {
    const report: RowReport = { id: row.id, pattern: row.pattern, englishText: row.englishText };
    // The arms take turns going first, so a warm cache never favours the same one.
    for (const arm of index % 2 === 0 ? (['off', 'on'] as const) : (['on', 'off'] as const)) {
      try {
        const startedAt = Date.now();
        const [generated] = await withRetry(() => generateBatchTranslations([row], {}, { maskProtectedSyntax: arm === 'on' }));
        const judged = await withRetry(() => evaluateSingleTranslationText(row.projectId ?? '', row.englishText, generated.text));
        report[arm] = {
          text: generated.text,
          syntaxMismatch: lintTranslation(row.englishText, generated.text).some((issue) => issue.code === 'syntax_mismatch'),
          judgeScore: judged.scorePercent,
          restoreFallback: generated.restoreFallback === true,
          seconds: Math.round((Date.now() - startedAt) / 1000),
        };
      } catch (error) {
        report.error = `${arm}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
      }
    }
    reports.push(report);
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(
      reportPath,
      `${JSON.stringify({ model, selected: rows.length, nothingToMask: rows.length - maskable.length, failed: reports.filter((entry) => entry.error).length, off: summarize('off'), on: summarize('on'), rows: reports }, null, 2)}\n`
    );
    console.log(`${index + 1}/${maskable.length}`, row.id, JSON.stringify({ off: summarize('off'), on: summarize('on'), error: report.error }));
  }
}

void main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
