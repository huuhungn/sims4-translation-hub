import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStblKey, toHexInstanceId } from '../domain/stbl/instance-key';

// The two parsers disagree on purpose (SPEC G4): the converter's toHexInstanceId reads a digit-only key as decimal and
// passes unknown text through; the binary writer's parseStblKey tries hex first and throws on unknown text.
// Unifying them is a behaviour change with its own PR; this table pins today's answers for both.
const cases: { input: string; hex: string; key: number | RegExp }[] = [
  { input: '0x7b', hex: '0x0000007B', key: 0x7b },
  { input: '0X1A2B', hex: '0x00001A2B', key: 0x1a2b },
  { input: ' 0xABCDEF01 ', hex: '0xABCDEF01', key: 0xabcdef01 },
  { input: 'abcdef', hex: 'abcdef', key: 0xabcdef },
  { input: '1a2b', hex: '1a2b', key: 0x1a2b },
  { input: '123', hex: '0x0000007B', key: 0x123 },
  { input: '4294967295', hex: '0xFFFFFFFF', key: /out of 32-bit range/ },
  { input: '0x1FFFFFFFF', hex: '0x1FFFFFFFF', key: /out of 32-bit range/ },
  { input: '', hex: '', key: /missing an instance_id/ },
  { input: 'not-a-key', hex: 'not-a-key', key: /Unsupported STBL instance_id format/ },
];

for (const { input, hex, key } of cases) {
  test(`instance key ${JSON.stringify(input)}: toHexInstanceId and parseStblKey`, () => {
    assert.equal(toHexInstanceId(input), hex);
    if (key instanceof RegExp) assert.throws(() => parseStblKey(input), key);
    else assert.equal(parseStblKey(input), key);
  });
}
