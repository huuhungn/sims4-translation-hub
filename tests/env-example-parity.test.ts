// W6-08: `.env.example`, the schema in `lib/env.ts` and the `${VAR}` names of docker-compose.yml list the same keys.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import dotenv from 'dotenv';
import { envSchema } from '../lib/env';

const example = dotenv.parse(readFileSync('.env.example'));
const exampleKeys = Object.keys(example);
const schemaKeys = Object.keys(envSchema.shape);
const composeKeys = [...readFileSync('docker-compose.yml', 'utf8').matchAll(/\$\{(\w+)/g)].map((match) => match[1]);

const missing = (keys: string[], from: string[]) => [...new Set(keys)].filter((key) => !from.includes(key));

test('.env.example lists every key of the env schema and of docker-compose.yml', () => {
  assert.ok(composeKeys.length > 0);
  assert.deepEqual(missing([...schemaKeys, ...composeKeys], exampleKeys), []);
});

test('every key of .env.example is read by the env schema or by docker-compose.yml', () => {
  assert.deepEqual(missing(exampleKeys, [...schemaKeys, ...composeKeys]), []);
});

test('the example values pass the env schema once the required password and session secret are set', () => {
  const result = envSchema.safeParse({ ...example, ADMIN_PASSWORD: 'example', ADMIN_SESSION_SECRET: 'x'.repeat(32) });
  assert.deepEqual(result.error?.issues ?? [], []);
});
