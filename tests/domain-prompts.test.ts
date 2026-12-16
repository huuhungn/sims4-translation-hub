// W5-07: the local prompt renderer and JSON output parser in `domain/prompts/` that replace LangChain's
// `PromptTemplate` and `StructuredOutputParser`. The rendered prompts and the format instructions are pinned byte for
// byte by the W3-01 golden tests (`tests/prompt-golden-*.test.ts`); this file pins the renderer's brace rules and the
// parser's accepted inputs for all 6 output schemas. The expected values were recorded from
// `@langchain/core` 1.5.2 `StructuredOutputParser.parse` on the same inputs before the swap.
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

type Row = { name: string; text: string; expected?: unknown };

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
      { name: 'empty items', text: '{"items":[]}' },
      { name: 'empty text', text: '{"items":[{"text":"","reasoning":"r"}]}' },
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
        name: 'non-integer index',
        text: `{"winningCandidateIndex":0.5,"bestScore":90,"candidateScores":[{"text":"a","score":90,"rubric":${R},"reasoning":"r"}]}`,
      },
      {
        name: 'score out of range',
        text: `{"winningCandidateIndex":0,"bestScore":0,"candidateScores":[{"text":"a","score":90,"rubric":${R},"reasoning":"r"}]}`,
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
      { name: 'empty array', text: '{"optionScores":[]}' },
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
      { name: 'bad verdict', text: `{"score":88,"rubric":${R},"reasoning":"r","qualityVerdict":"great"}` },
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
      { name: 'empty winner', text: '{"winnerId":"","reasoning":"r"}' },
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
      { name: 'missing field', text: '{"subject":"cô ấy"}' },
    ],
  },
];

for (const { schemaName, schema, rows } of ROWS) {
  for (const row of rows) {
    test(`createJsonOutputParser(${schemaName}).parse: ${row.name}`, async () => {
      const parser = createJsonOutputParser(schema);
      if (row.expected !== undefined) {
        assert.deepEqual(await parser.parse(row.text), row.expected);
        return;
      }
      await assert.rejects(parser.parse(row.text), (error: Error) => {
        assert.ok(error.message.startsWith(`Failed to parse. Text: "${row.text}". Error: `), error.message);
        assert.ok(error.message.endsWith('/errors/OUTPUT_PARSING_FAILURE/\n'), error.message);
        return true;
      });
    });
  }
}
