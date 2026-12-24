// Pins how each ops script parses its flags (W3-06). `parseFlags` in `scripts/ops/_lib/cli.ts` is strict since W6-05c:
// `{ "exitCode": 2 }` in the fixture is a refused command line. `reevaluate-fallback-scores.ts` still has the lenient
// parser that ignores what it does not know (it waits for W6-06c). The parsers are called in-process: every
// module imported here guards `main()` behind its `process.argv[1]` or `require.main` check, and this file never
// spawns an ops script, so nothing runs against the DB or hub URL the env holds.
// Scripts whose parse code cannot be reached that way are listed in tests/fixtures/ops-cli/inventory.json.
// Re-record after an intended parsing change:
//   UPDATE_OPS_CLI_FIXTURE=1 npm test
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';
import { readModuleSource } from './_lib/module-source';
import { parseSweepArgs } from '../scripts/ops/approved-quality-sweep';
import { parseApprovedWarningReviewArgs } from '../scripts/ops/approved-warning-review';
import { parseArgs as parseEvaluationQualityReviewArgs } from '../scripts/ops/evaluation-quality-review';
import { parseArgs as parseFullGameAutomationArgs } from '../scripts/ops/full-game-automation-run';
import { parseArgs as parseQualityEvaluationArgs } from '../scripts/ops/quality-evaluation-run';
import { parseArgs as parseQualityTranslateEvaluateArgs } from '../scripts/ops/quality-translate-evaluate-run';
import { parseReevaluateFallbackArgs } from '../scripts/ops/reevaluate-fallback-scores';
import { parseArgs as parseStaleScoreReevaluationArgs } from '../scripts/ops/stale-score-reevaluation-run';
import { parseArgs as parseTranslationDraftModelAbArgs } from '../scripts/ops/translation-draft-model-ab';

const ROOT = path.join(__dirname, '..');
const UPDATE = process.env.UPDATE_OPS_CLI_FIXTURE === '1';
const CASES_FILE = path.join(__dirname, 'fixtures', 'ops-cli', 'parse-cases.json');

const PARSERS: Record<string, (argv: string[]) => unknown> = {
  'scripts/ops/approved-quality-sweep.ts': parseSweepArgs,
  'scripts/ops/approved-warning-review.ts': parseApprovedWarningReviewArgs,
  'scripts/ops/evaluation-quality-review.ts': parseEvaluationQualityReviewArgs,
  'scripts/ops/full-game-automation-run.ts': parseFullGameAutomationArgs,
  'scripts/ops/quality-evaluation-run.ts': parseQualityEvaluationArgs,
  'scripts/ops/quality-translate-evaluate-run.ts': parseQualityTranslateEvaluateArgs,
  'scripts/ops/reevaluate-fallback-scores.ts': parseReevaluateFallbackArgs,
  'scripts/ops/stale-score-reevaluation-run.ts': parseStaleScoreReevaluationArgs,
  'scripts/ops/translation-draft-model-ab.ts': parseTranslationDraftModelAbArgs,
};

// The audit's F1 example (`--limit=50 --dryrun`) and plain unknown flags.
const UNKNOWN_CASES = [['--bogus', '1'], ['--dryrun'], ['--limit=50', '--dryrun']];

// Enum flags map any unknown value (such as '7') back to the default, so they get a valid non-default value.
const VALUE_SAMPLES: Record<string, string> = {
  '--evaluation-mode': 'deep',
  '--selection': 'approved',
  '--status': 'approved',
};

// Flags that only matter together with another one: `--dry-run` must keep a write mode from writing.
const COMBO_CASES: Record<string, string[][]> = {
  'scripts/ops/approved-quality-sweep.ts': [['--repair', '--dry-run'], ['--dry-run', '--repair']],
  'scripts/ops/reevaluate-fallback-scores.ts': [['--queue', '--dry-run'], ['--dry-run', '--queue']],
};

type Outcome = Record<string, unknown>;

function run(parse: (argv: string[]) => unknown, argv: string[]): Outcome {
  let exitCode: number | undefined;
  const exit = mock.method(process, 'exit', (code: number) => {
    exitCode = code;
    throw new Error('exit');
  });
  const stderr = mock.method(console, 'error', () => {});
  try {
    return JSON.parse(JSON.stringify(parse(argv))) as Outcome;
  } catch (error) {
    if (exitCode !== undefined) return { exitCode };
    return { error: error instanceof Error ? error.message : String(error) };
  } finally {
    exit.mock.restore();
    stderr.mock.restore();
  }
}

// Only the keys that differ from the no-flag result, so an ignored flag shows as {}.
function diff(defaults: Outcome, outcome: Outcome): Outcome {
  if ('error' in outcome || 'exitCode' in outcome) return outcome;
  return Object.fromEntries(
    Object.entries(outcome).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(defaults[key])),
  );
}

// Every `--flag` literal in the module: flags read by helpers (`readIds`, `parseEvaluationMode(argv)`) count too.
function flagsOf(script: string): string[] {
  return [...new Set(readModuleSource(script).match(/'--[a-z][a-z0-9-]*'/g) ?? [])].map((s) => s.slice(1, -1)).sort();
}

function singleFlagCases(flag: string): string[][] {
  const value = VALUE_SAMPLES[flag] ?? '7';
  return [[flag], [flag, value], [`${flag}=${value}`], [`${flag}=`]];
}

function characterize(script: string, parse: (argv: string[]) => unknown) {
  const defaults = run(parse, []);
  const cases: Record<string, Outcome> = {};
  for (const flag of flagsOf(script)) {
    for (const argv of singleFlagCases(flag)) cases[argv.join(' ')] = diff(defaults, run(parse, argv));
  }
  for (const argv of [...UNKNOWN_CASES, ...(COMBO_CASES[script] ?? [])]) {
    cases[argv.join(' ')] = diff(defaults, run(parse, argv));
  }
  return { defaults, cases };
}

function withPinnedEnv<T>(fn: () => T): T {
  // The parsers fall back to SIMS4_HUB_URL (then the live web URL) and OLLAMA_CHAT_MODEL; pin both.
  const saved = { SIMS4_HUB_URL: process.env.SIMS4_HUB_URL, OLLAMA_CHAT_MODEL: process.env.OLLAMA_CHAT_MODEL };
  delete process.env.SIMS4_HUB_URL;
  process.env.OLLAMA_CHAT_MODEL = 'env-model';
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

interface Inventory {
  noFlags: Record<string, string>;
  notCharacterized: Record<string, string>;
  outsideCallers: { scheduledTasks: { name: string; script: string; flags: string[] }[]; scripts: unknown[]; checked: string };
}
const inventory = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'ops-cli', 'inventory.json'), 'utf8'),
) as Inventory;

function characterizeAll() {
  return withPinnedEnv(() =>
    Object.fromEntries(Object.entries(PARSERS).map(([script, parse]) => [script, characterize(script, parse)])),
  );
}

test('each reachable ops parser gives the recorded options for missing, `--x y`, `--x=y`, `--x=` and unknown flags', () => {
  const actual = characterizeAll();
  if (UPDATE) writeFileSync(CASES_FILE, `${JSON.stringify(actual, null, 2)}\n`);
  const expected = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'ops-cli', 'parse-cases.json'), 'utf8'));
  assert.deepEqual(actual, expected);
});

// A flag that changes nothing alone is invisible to the fixture unless a combo case records it with its partner.
test('every characterized flag changes the options alone or appears in a combo case', () => {
  for (const [script, { cases }] of Object.entries(characterizeAll())) {
    for (const flag of flagsOf(script)) {
      const outcomes = singleFlagCases(flag).map((argv) => cases[argv.join(' ')]);
      const blind = outcomes.every((outcome) => 'exitCode' in outcome || JSON.stringify(outcome) === '{}');
      if (blind) assert.ok(COMBO_CASES[script]?.some((argv) => argv.includes(flag)), `${script}: ${flag} has no visible case`);
    }
  }
});

test('every ops script is characterized, flag-free or listed as not characterized with a reason', () => {
  const scripts = readdirSync(path.join(ROOT, 'scripts', 'ops'))
    .filter((name) => /\.(ts|ps1|py)$/.test(name))
    .map((name) => `scripts/ops/${name}`)
    .sort();
  const groups = [Object.keys(PARSERS), Object.keys(inventory.noFlags), Object.keys(inventory.notCharacterized)];
  const listed = groups.flat().sort();
  assert.deepEqual(listed, scripts, 'each script in exactly one group');
  for (const reason of [...Object.values(inventory.noFlags), ...Object.values(inventory.notCharacterized)]) {
    assert.ok(reason.trim().length > 20, `reason too short: ${reason}`);
  }
});

// That they refuse every flag is tested by running them in ops-run-output.test.ts.
test('flag-free ops scripts touch process.argv only in their flag check and main guard', () => {
  for (const script of Object.keys(inventory.noFlags)) {
    const source = readModuleSource(script);
    assert.deepEqual(flagsOf(script), [], `${script} names a flag`);
    const argvUses = source.match(/process\.argv/g)?.length ?? 0;
    const guards = source.match(/process\.argv\[1\]\?\.replace/g)?.length ?? 0;
    assert.equal(argvUses, guards + 1, `${script} reads process.argv outside its flag check and main guard`);
  }
});

test('outside callers use only parameters their scripts declare', () => {
  assert.ok(inventory.outsideCallers.checked.length > 20);
  for (const task of inventory.outsideCallers.scheduledTasks) {
    assert.ok(existsSync(path.join(ROOT, task.script)), `${task.name}: ${task.script} is missing`);
    // PowerShell binds named parameters strictly; this pins that each one the task passes is still declared.
    const source = readFileSync(path.join(ROOT, 'scripts', 'ops', path.basename(task.script)), 'utf8');
    const params = /^param\(([\s\S]*?)^\)/im.exec(source)?.[1];
    assert.ok(params, `${task.script}: no param() block`);
    for (const flag of task.flags) {
      assert.ok(new RegExp(`\\]\\$${flag.slice(1)}\\b`, 'i').test(params), `${task.name}: ${flag}`);
    }
  }
});
