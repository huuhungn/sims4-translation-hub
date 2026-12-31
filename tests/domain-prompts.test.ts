// W5-07: the local prompt renderer and JSON output parser in `domain/prompts/` that replace LangChain's
// `PromptTemplate` and `StructuredOutputParser`. The rendered prompts and the format instructions are pinned byte for
// byte by the W3-01 golden tests (`tests/prompt-golden-*.test.ts`); this file pins the renderer's brace rules and the
// parser's accepted inputs for all 6 output schemas. The expected values were recorded from
// `@langchain/core` 1.5.2 `StructuredOutputParser.parse` on the same inputs before the swap, including the full
// rejection message that job failure reasons carry.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { z } from 'zod';
import { createJsonOutputParser } from '../domain/prompts/json-output-parser';
import { renderPromptTemplate } from '../domain/prompts/render';
import { batchTranslationSchema } from '../services/batch-translation.service';
import {
  candidateEvaluationSchema,
  singleCandidateEvaluationSchema,
  tieBreakSchema,
  workspaceOptionBatchEvaluationSchema,
} from '../services/evaluation.service';
import { pronounPredictionSchema } from '../services/pronoun.service';

test('renderPromptTemplate: variables, escaped braces, values never parsed again', () => {
  assert.equal(renderPromptTemplate('a {x} b', { x: '1' }), 'a 1 b');
  assert.equal(renderPromptTemplate('{{literal}} {x}}}', { x: 'v' }), '{literal} v}');
  assert.equal(renderPromptTemplate('{x}', { x: '{y} {{z}} {0.SimFirstName}' }), '{y} {{z}} {0.SimFirstName}');
  assert.equal(renderPromptTemplate('{x}|{y}|{z}', { x: 2, y: { a: [1] }, z: undefined }), '2|{"a":[1]}|undefined');
  assert.equal(renderPromptTemplate('no variables', {}), 'no variables');
  assert.equal(renderPromptTemplate('', {}), '');
  assert.throws(() => renderPromptTemplate('{x}', {}), { message: '(f-string) Missing value for input x' });
  assert.throws(() => renderPromptTemplate('a {x', { x: '1' }), { message: "Unclosed '{' in template." });
  assert.throws(() => renderPromptTemplate('a } b', {}), { message: "Single '}' in template." });
});

const RUBRIC = {
  meaningAccuracy: 90,
  vietnameseNaturalness: 80,
  terminologyConsistency: 70,
  simsTone: 60,
  formatIntegrity: 100,
  contextFit: 50,
};
const R = JSON.stringify(RUBRIC);

// `issues` is the Zod issue list the rejection message carries as `JSON.stringify(issues, null, 2)`; a row with neither
// `expected` nor `issues` is a JSON syntax error, whose text comes from the engine's `JSON.parse`.
type Row = { name: string; text: string; expected?: unknown; issues?: unknown[] };

const tooSmall = (origin: string, path: Array<string | number>, message: string) => ({
  origin,
  code: 'too_small',
  minimum: 1,
  inclusive: true,
  path,
  message,
});
const SHORT_STRING = 'Too small: expected string to have >=1 characters';
const EMPTY_ARRAY = 'Too small: expected array to have >=1 items';
const missingString = (field: string) => ({
  expected: 'string',
  code: 'invalid_type',
  path: [field],
  message: 'Invalid input: expected string, received undefined',
});

const ROWS: Array<{ schemaName: string; schema: z.ZodType; rows: Row[] }> = [
  {
    schemaName: 'batchTranslationSchema',
    schema: batchTranslationSchema,
    rows: [
      { name: 'plain', text: '{"items":[{"text":"Xin chào","reasoning":"r"}]}', expected: { items: [{ text: 'Xin chào', reasoning: 'r' }] } },
      {
        name: 'raw newline inside a string',
        text: '{"items":[{"text":"dòng 1\ndòng 2","reasoning":"r"}]}',
        expected: { items: [{ text: 'dòng 1\ndòng 2', reasoning: 'r' }] },
      },
      { name: 'empty items', text: '{"items":[]}', issues: [tooSmall('array', ['items'], EMPTY_ARRAY)] },
      {
        name: 'empty text',
        text: '{"items":[{"text":"","reasoning":"r"}]}',
        issues: [tooSmall('string', ['items', 0, 'text'], SHORT_STRING)],
      },
    ],
  },
  {
    schemaName: 'candidateEvaluationSchema',
    schema: candidateEvaluationSchema,
    rows: [
      {
        name: 'fenced json with prose before',
        text: `Here you go:\n\`\`\`json\n{"winningCandidateIndex":0,"bestScore":90,"candidateScores":[{"text":"a","score":90,"rubric":${R},"reasoning":"r"}]}\n\`\`\`\nDone.`,
        expected: {
          winningCandidateIndex: 0,
          bestScore: 90,
          candidateScores: [{ text: 'a', score: 90, rubric: RUBRIC, reasoning: 'r' }],
        },
      },
      {
        name: 'error list',
        text: `{"winningCandidateIndex":0,"bestScore":90,"candidateScores":[{"text":"a","score":90,"rubric":${R},"reasoning":"r","errors":[{"category":"style","severity":"minor","span":"a"}]}]}`,
        expected: {
          winningCandidateIndex: 0,
          bestScore: 90,
          candidateScores: [
            { text: 'a', score: 90, rubric: RUBRIC, reasoning: 'r', errors: [{ category: 'style', severity: 'minor', span: 'a' }] },
          ],
        },
      },
      {
        name: 'non-integer index',
        text: `{"winningCandidateIndex":0.5,"bestScore":90,"candidateScores":[{"text":"a","score":90,"rubric":${R},"reasoning":"r"}]}`,
        issues: [
          {
            expected: 'int',
            format: 'safeint',
            code: 'invalid_type',
            path: ['winningCandidateIndex'],
            message: 'Invalid input: expected int, received number',
          },
        ],
      },
      {
        name: 'score out of range',
        text: `{"winningCandidateIndex":0,"bestScore":0,"candidateScores":[{"text":"a","score":90,"rubric":${R},"reasoning":"r"}]}`,
        issues: [tooSmall('number', ['bestScore'], 'Too small: expected number to be >=1')],
      },
    ],
  },
  {
    schemaName: 'workspaceOptionBatchEvaluationSchema',
    schema: workspaceOptionBatchEvaluationSchema,
    rows: [
      {
        name: 'array form, missing optionKey becomes empty and is rejected by min(1)',
        text: `{"optionScores":[{"score":80,"rubric":${R},"reasoning":"r"}]}`,
        issues: [tooSmall('string', ['optionScores', 0, 'optionKey'], SHORT_STRING)],
      },
      {
        name: 'array form',
        text: `{"optionScores":[{"optionKey":"opt_1","score":80,"rubric":${R},"reasoning":"r","qualityVerdict":"usable"}]}`,
        expected: {
          optionScores: [{ optionKey: 'opt_1', score: 80, rubric: RUBRIC, reasoning: 'r', qualityVerdict: 'usable' }],
        },
      },
      {
        name: 'record form, key fills optionKey',
        text: `\`\`\`\n{"optionScores":{"opt_2":{"score":70,"rubric":${R},"reasoning":"r"}}}\n\`\`\``,
        expected: { optionScores: [{ optionKey: 'opt_2', score: 70, rubric: RUBRIC, reasoning: 'r' }] },
      },
      {
        name: 'record form, error values that cannot be read become other and unknown, blocking entries first',
        text: `{"optionScores":{"opt_2":{"score":70,"rubric":${R},"reasoning":"r","errors":[{"category":"Accuracy","severity":"MAJOR","span":null},{"category":"accuracy","severity":"blocker"},"x"]}}}`,
        expected: {
          optionScores: [
            { optionKey: 'opt_2', score: 70, rubric: RUBRIC, reasoning: 'r', errors: [
              { category: 'accuracy', severity: 'unknown' },
              { category: 'other', severity: 'unknown' },
              { category: 'accuracy', severity: 'major' },
            ] },
          ],
        },
      },
      { name: 'empty array', text: '{"optionScores":[]}', issues: [tooSmall('array', ['optionScores'], EMPTY_ARRAY)] },
    ],
  },
  {
    schemaName: 'singleCandidateEvaluationSchema',
    schema: singleCandidateEvaluationSchema,
    rows: [
      {
        name: 'unknown keys are stripped, whitespace and newlines between tokens',
        text: `  \n{\n  "score": 88,\n  "rubric": ${R},\n  "reasoning": "r",\n  "extra": true\n}\n  `,
        expected: { score: 88, rubric: RUBRIC, reasoning: 'r' },
      },
      {
        name: 'empty error list',
        text: `{"score":88,"rubric":${R},"reasoning":"r","errors":[]}`,
        expected: { score: 88, rubric: RUBRIC, reasoning: 'r', errors: [] },
      },
      {
        name: 'bad verdict',
        text: `{"score":88,"rubric":${R},"reasoning":"r","qualityVerdict":"great"}`,
        issues: [
          {
            code: 'invalid_value',
            values: ['excellent', 'usable', 'weak', 'bad'],
            path: ['qualityVerdict'],
            message: 'Invalid option: expected one of "excellent"|"usable"|"weak"|"bad"',
          },
        ],
      },
    ],
  },
  {
    schemaName: 'tieBreakSchema',
    schema: tieBreakSchema,
    rows: [
      {
        name: 'escaped quote inside a string',
        text: '{"winnerId":"b","reasoning":"chọn \\"b\\""}',
        expected: { winnerId: 'b', reasoning: 'chọn "b"' },
      },
      { name: 'trailing comma', text: '{"winnerId":"b","reasoning":"r",}' },
      { name: 'empty winner', text: '{"winnerId":"","reasoning":"r"}', issues: [tooSmall('string', ['winnerId'], SHORT_STRING)] },
      { name: 'not json', text: 'I pick b.' },
    ],
  },
  {
    schemaName: 'pronounPredictionSchema',
    schema: pronounPredictionSchema,
    rows: [
      {
        name: 'fenced json without language tag',
        text: '```\n{"subject":"cô ấy","object":"cô ấy","possessiveDependent":"của cô ấy","possessiveIndependent":"của cô ấy","reflexive":"chính cô ấy","reasoning":"r"}\n```',
        expected: {
          subject: 'cô ấy',
          object: 'cô ấy',
          possessiveDependent: 'của cô ấy',
          possessiveIndependent: 'của cô ấy',
          reflexive: 'chính cô ấy',
          reasoning: 'r',
        },
      },
      {
        name: 'missing field',
        text: '{"subject":"cô ấy"}',
        issues: ['object', 'possessiveDependent', 'possessiveIndependent', 'reflexive', 'reasoning'].map(missingString),
      },
    ],
  },
];

function jsonSyntaxError(text: string): string {
  try {
    JSON.parse(text);
  } catch (error) {
    return String(error);
  }
  throw new Error(`expected a JSON syntax error for ${text}`);
}

for (const { schemaName, schema, rows } of ROWS) {
  for (const row of rows) {
    test(`createJsonOutputParser(${schemaName}).parse: ${row.name}`, async () => {
      const parser = createJsonOutputParser(schema);
      if (row.expected !== undefined) {
        assert.deepEqual(await parser.parse(row.text), row.expected);
        return;
      }
      const detail = row.issues ? JSON.stringify(row.issues, null, 2) : jsonSyntaxError(row.text);
      await assert.rejects(parser.parse(row.text), {
        message:
          `Failed to parse. Text: "${row.text}". Error: ${detail}\n\n` +
          'Troubleshooting URL: https://docs.langchain.com/oss/javascript/langchain/errors/OUTPUT_PARSING_FAILURE/\n',
      });
    });
  }
}
