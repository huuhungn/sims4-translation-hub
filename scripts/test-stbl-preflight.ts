import assert from 'node:assert/strict';
import { preflightStblEntries } from '../lib/stbl-preflight';
import { writeStbl } from '../lib/stbl-writer';

const BELL = String.fromCharCode(7);

function codes(entries: Parameters<typeof preflightStblEntries>[0]) {
  return preflightStblEntries(entries).issues.map((issue) => `${issue.code}:${issue.severity}`);
}

// Clean input has no issues.
assert.deepEqual(preflightStblEntries([{ instanceId: '0x00000001', sourceText: 'Hi {0.SimName}', targetText: 'Chào {0.SimName}' }]), {
  issues: [],
  errorCount: 0,
  warningCount: 0,
});

// empty_target: warning, and empty rows get no other checks.
assert.deepEqual(codes([{ instanceId: 'not-a-key', targetText: '  ' }]), ['empty_target:warning']);

// invalid_key: error, for empty, unsupported, and out-of-range keys.
for (const instanceId of ['', 'xyz!', '0x1FFFFFFFF']) {
  const result = preflightStblEntries([{ instanceId, targetText: 'x' }]);
  assert.deepEqual(result.issues.map((issue) => `${issue.code}:${issue.severity}`), ['invalid_key:error'], instanceId);
  assert.equal(result.errorCount, 1);
  assert.throws(() => writeStbl([{ instance_id: instanceId, text: 'x' }]));
}

// duplicate_key: error on the superseded entry, matched by parsed key, so the export is refused.
const dup = preflightStblEntries([
  { instanceId: '0x0000000A', targetText: 'first' },
  { instanceId: 'a', targetText: 'second' },
]);
assert.deepEqual(dup.issues.map((issue) => `${issue.code}:${issue.severity}:${issue.instanceId}`), ['duplicate_key:error:0x0000000A']);
assert.equal(dup.warningCount, 0);
assert.equal(dup.errorCount, 1);

// control_chars: warning for C0 except tab/CR/LF.
assert.deepEqual(codes([{ instanceId: '1', targetText: `a${BELL}b` }]), ['control_chars:warning']);
assert.deepEqual(codes([{ instanceId: '1', targetText: 'a\tb\r\nc' }]), []);

// protected_syntax_mismatch: warning only when a source is given.
assert.deepEqual(codes([{ instanceId: '1', sourceText: 'Hi {0.SimName}', targetText: 'Chào' }]), ['protected_syntax_mismatch:warning']);
assert.deepEqual(codes([{ instanceId: '1', targetText: 'Chào' }]), []);

// too_long: error measured in UTF-8 bytes after newline normalization; reported, not thrown.
const limit = 0xffff;
assert.deepEqual(codes([{ instanceId: '1', targetText: 'a'.repeat(limit) }]), []);
const tooLong = preflightStblEntries([{ instanceId: '1', targetText: 'a'.repeat(limit + 1) }]);
assert.deepEqual(tooLong.issues.map((issue) => `${issue.code}:${issue.severity}`), ['too_long:error']);
assert.equal(tooLong.errorCount, 1);
assert.deepEqual(codes([{ instanceId: '1', targetText: 'ế'.repeat(Math.floor(limit / 3) + 1) }]), ['too_long:error']);
assert.deepEqual(codes([{ instanceId: '1', targetText: 'a\n'.repeat(limit / 3 + 1) }]), ['too_long:error']);
assert.throws(() => writeStbl([{ instance_id: '1', text: 'a'.repeat(limit + 1) }]));
// A too-long entry that is overwritten by a later duplicate is only reported as the duplicate, not as too_long.
const overwritten = preflightStblEntries([
  { instanceId: '1', targetText: 'a'.repeat(limit + 1) },
  { instanceId: '1', targetText: 'ok' },
]);
assert.deepEqual(overwritten.issues.map((issue) => `${issue.code}:${issue.severity}`), ['duplicate_key:error']);
assert.doesNotThrow(() => writeStbl([{ instance_id: '1', text: 'a'.repeat(limit + 1) }, { instance_id: '1', text: 'ok' }]));

// errorCount 0 means writeStbl does not throw.
const valid = [
  { instanceId: '0x00000001', targetText: 'Một' },
  { instanceId: '2', targetText: 'Hai\nba' },
  { instanceId: '3', targetText: `x${BELL}` },
];
const validResult = preflightStblEntries(valid);
assert.equal(validResult.errorCount, 0);
assert.doesNotThrow(() => writeStbl(valid.map((entry) => ({ instance_id: entry.instanceId, text: entry.targetText }))));

// Cap: 200 issues returned, errors first, full counts kept.
const many = [
  ...Array.from({ length: 250 }, (_, index) => ({ instanceId: `${index + 1}`, targetText: '' })),
  { instanceId: 'bad key', targetText: 'x' },
];
const capped = preflightStblEntries(many);
assert.equal(capped.issues.length, 200);
assert.equal(capped.warningCount, 250);
assert.equal(capped.errorCount, 1);
assert.equal(capped.issues[0].code, 'invalid_key');

// Export preflight passes the current source text (services/workspace/export.service.ts, loadStblExportRows), not the
// stale english_text. Real case: the base-game source 0x05C96583 gained a <font> tag and the translation follows it.
const fontTarget = "<font color='#EC262E'>Mở khóa bằng cách mua vật phẩm tại cửa hàng đồ cũ ThrifTea.</font>";
const fontSource = "<font color='#EC262E'>Unlock by purchasing the item at ThrifTea's thrift store.</font>";
assert.deepEqual(codes([{ instanceId: '0x05C96583', sourceText: fontSource, targetText: fontTarget }]), []);
// The stale pre-tag English is what raised the 41 false warnings.
assert.deepEqual(
  codes([{ instanceId: '0x05C96583', sourceText: "Unlock by purchasing the item at ThrifTea's thrift store.", targetText: fontTarget }]),
  ['protected_syntax_mismatch:warning']
);
// A real mismatch against the current source is still reported: the translation dropped the closing tag.
assert.deepEqual(
  codes([{ instanceId: '0x05C96583', sourceText: fontSource, targetText: "<font color='#EC262E'>Mở khóa bằng cách mua vật phẩm." }]),
  ['protected_syntax_mismatch:warning']
);
// And a dropped token.
assert.deepEqual(
  codes([{ instanceId: '0x00000002', sourceText: '{0.SimFirstName} is hungry.', targetText: 'Đói bụng.' }]),
  ['protected_syntax_mismatch:warning']
);

console.log('stbl-preflight tests passed');
