import assert from 'node:assert/strict';
import test from 'node:test';
import { describeFinding } from '../components/mods-check/finding-text';
import { checkMods, compareLoadOrder, isVietnamese, type Finding, type ModFile } from '../domain/stbl/mods-check';
import { readPackageStbls } from '../domain/stbl/package-readback';
import { buildStblInstance, writeStblPackage } from '../domain/stbl/package-writer';
import { writeStbl } from '../domain/stbl/stbl-writer';

type Strings = Record<number, string>;

const stbl = (strings: Strings) => writeStbl(Object.entries(strings).map(([key, text]) => ({ instance_id: `0x${Number(key).toString(16)}`, text })));
const pack = (tables: Record<string, Strings>, locale = 0) =>
  writeStblPackage(Object.entries(tables).map(([name, strings]) => ({ stbl: stbl(strings), instance: buildStblInstance(name, locale) })));

function file(path: string, bytes: Uint8Array, size = bytes.length) {
  const reads: [number, number][] = [];
  const mod: ModFile = {
    path: `Mods/${path}`,
    size,
    read: async (start, end) => {
      reads.push([start, end]);
      return new Uint8Array(bytes.subarray(start, end));
    },
  };
  return Object.assign(mod, { reads });
}

/** Writes entries the package writer never makes: other storages, other resource types, made-up sizes. */
function rawPackage(entries: { type?: number; low: number; compression: number; data: Uint8Array; memSize: number }[]) {
  const dataSize = entries.reduce((sum, { data }) => sum + data.length, 0);
  const bytes = new Uint8Array(96 + dataSize + 4 + 32 * entries.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('DBPF'));
  view.setUint32(4, 2, true);
  view.setUint32(36, entries.length, true);
  view.setBigUint64(64, BigInt(96 + dataSize), true);
  let offset = 96;
  let pos = 96 + dataSize + 4;
  for (const { type = 0x220557da, low, compression, data, memSize } of entries) {
    bytes.set(data, offset);
    for (const value of [type, 0x80000000, 0, low, offset, (data.length | 0x80000000) >>> 0, memSize, compression | 0x10000]) {
      view.setUint32(pos, value, true);
      pos += 4;
    }
    offset += data.length;
  }
  return bytes;
}

/** A RefPack stream of literal runs only. */
function refPack(data: Uint8Array) {
  const out = [0x10, 0xfb, data.length >> 16, (data.length >> 8) & 0xff, data.length & 0xff];
  let pos = 0;
  for (; data.length - pos >= 4; pos += 4) out.push(0xe0, ...data.subarray(pos, pos + 4));
  out.push(0xfc + data.length - pos, ...data.subarray(pos));
  return Uint8Array.from(out);
}

const VI: Strings = { 1: 'Lô đất', 2: 'Người chơi', 3: 'Tuổi thọ' };
const EN: Strings = { 1: 'Lot', 2: 'Player', 3: 'Lifespan' };
const kinds = (findings: Finding[]) => findings.map(({ kind }) => kind);
const check = (...files: ModFile[]) => checkMods(files);

test('a clean folder has no findings and is counted', async () => {
  const report = await check(
    file('mod.package', pack({ mod: EN })),
    file('!mod.vi.package', pack({ mod: VI })),
    file('hair.package', rawPackage([{ type: 0x034aeecb, low: 1, compression: 0, data: new Uint8Array(8), memSize: 8 }])),
    file('empty.package', rawPackage([])),
    file('script.ts4script', new Uint8Array(3)),
  );
  assert.deepEqual(report, { packages: 4, vietnamesePackages: 1, vietnameseStrings: 3, findings: [] });
});

test('only Vietnamese text is taken as Vietnamese', () => {
  const samples: Record<string, string[]> = {
    french: ['Où êtes-vous ?', 'Ça a été créé à Noël', 'Le garçon naïf', 'Forêt enchantée', 'Très bien, maître'],
    spanish: ['¿Dónde está el niño?', 'Canción de cuna', 'Mañana será otro día', 'Pingüino', 'Corazón'],
    portuguese: ['Não há ninguém aqui', 'Coração e emoção', 'Três irmãs', 'Lição de música', 'Avô e avó'],
    romanian: ['Știință și artă', 'Până mâine', 'Țară frumoasă', 'Încă o dată', 'Mulțumesc'],
    croatian: ['Također događaj', 'Đak uči', 'Mlađi brat', 'Rođendan', 'Doviđenja, Đuro'],
  };
  for (const [name, texts] of Object.entries(samples)) assert.equal(isVietnamese(texts), false, name);
  assert.equal(isVietnamese(Object.values(VI)), true);
  assert.equal(isVietnamese(['Tiếng Việt']), true, 'one string is enough when it is clear');
  assert.equal(isVietnamese(['English', 'Français', 'Deutsch', 'Tiếng Việt']), undefined, 'a short list of languages');
  assert.equal(isVietnamese(['OK', '']), undefined, 'too short to tell');
  assert.equal(isVietnamese([...Array(50).fill('Still English'), 'Tuổi', 'Người', 'Đất']), true, 'partly translated');
  assert.equal(isVietnamese([...Array(50).fill('Still English'), 'Tiếng Việt']), false);
});

test('a tiny table follows the rest of its file', async () => {
  const report = await check(file('a.package', pack({ big: VI, tiny: { 9: 'Xin chào' } })), file('b.package', pack({ tiny: { 9: 'Hi' } })));
  assert.equal(report.vietnameseStrings, 4);
  assert.deepEqual(kinds(report.findings), [], 'a.package loads first');
});

test('the load order follows the rules seen in the game', () => {
  const sorted = [
    'Mods/zoo/a.package', 'Mods/Alpha/mod.package', 'Mods/Alpha/!mod.package', 'Mods/Alpha Two/a.package', 'Mods/beta.package', 'Mods/Overrides/z.package',
  ].sort(compareLoadOrder);
  assert.deepEqual(sorted, [
    'Mods/Overrides/z.package', 'Mods/Alpha/!mod.package', 'Mods/Alpha/mod.package', 'Mods/Alpha Two/a.package', 'Mods/beta.package', 'Mods/zoo/a.package',
  ]);
  assert.ok(compareLoadOrder('The Sims 4/Mods/Overrides/z.package', 'The Sims 4/Mods/a.package') < 0, 'a parent of Mods was picked');
  assert.ok(compareLoadOrder('!z.package', 'a.package') < 0, 'files picked one by one');
});

test('a translation that loads after the original mod is hidden', async () => {
  const mod = pack({ mod: EN });
  const vi = pack({ mod: VI });
  const { findings } = await check(file('a/mod.package', mod), file('b/!mod.vi.package', vi));
  assert.deepEqual(findings, [{
    kind: 'hidden', severity: 'error', file: 'Mods/b/!mod.vi.package', other: 'Mods/a/mod.package', keys: 3,
    samples: [1, 2, 3].map((key) => ({ key, text: VI[key], otherText: EN[key] })),
  }]);
  for (const path of ['a/!mod.vi.package', 'Overrides/mod.vi.package']) {
    assert.deepEqual((await check(file('a/mod.package', mod), file(path, vi))).findings, [], path);
  }
});

test('keys the translation lacks are blank unless another loaded table has them', async () => {
  const mod = file('mod.package', pack({ mod: { ...EN, 4: 'New line', 5: 'Newer line', 6: ' ' } }));
  const vi = file('!mod.vi.package', pack({ mod: VI }));
  const { findings } = await check(mod, vi, file('extra.package', pack({ extra: { 5: 'Newer line' } })));
  assert.deepEqual(findings, [{
    kind: 'missing', severity: 'error', file: 'Mods/!mod.vi.package', other: 'Mods/mod.package', keys: 1, samples: [{ key: 4, text: 'New line' }],
  }]);
});

test('the same key in a different table of the original is uncertain', async () => {
  const { findings } = await check(file('mod.package', pack({ mod: { ...EN, 3: VI[3] } })), file('vi.package', pack({ other: VI })));
  assert.deepEqual(findings, [{
    kind: 'uncertain', severity: 'warning', file: 'Mods/vi.package', other: 'Mods/mod.package', keys: 2,
    samples: [1, 2].map((key) => ({ key, text: VI[key], otherText: EN[key] })),
  }]);
});

test('a file whose texts are all in another one is a duplicate', async () => {
  const small = pack({ x: VI });
  const big = pack({ x: VI, y: { 7: 'Tiếng Việt' } });
  for (const [a, b] of [[small, big], [big, small]]) {
    const { findings } = await check(file('a.package', a), file('b.package', b));
    const gone = a === small ? 'a' : 'b';
    assert.deepEqual(findings, [{
      kind: 'duplicate', severity: 'info', file: `Mods/${gone}.package`, other: `Mods/${gone === 'a' ? 'b' : 'a'}.package`,
      keys: 3, different: 0, lost: 0, winner: 'Mods/a.package', samples: [1, 2, 3].map((key) => ({ key, text: VI[key] })),
    }]);
  }
  const same = await check(file('a.package', small), file('b.package', small));
  assert.equal(same.findings[0].file, 'Mods/b.package', 'of two equal files, the one the game ignores goes');
});

test('a file is not called a duplicate when deleting it would lose something', async () => {
  // a.package is the only copy that loads before the original table.
  const guarded = await check(file('a.package', pack({ mod: VI })), file('m.package', pack({ mod: EN })), file('z.package', pack({ other: VI, more: { 8: 'Nhà cửa' } })));
  assert.deepEqual(kinds(guarded.findings), ['overlap']);
  // The copies also hold a part of the mod itself.
  const tuning = { type: 0x034aeecb, low: 9, compression: 0, data: new Uint8Array(4), memSize: 4 };
  const withMod = rawPackage([{ low: 1, compression: 0, data: stbl(VI), memSize: stbl(VI).length }, tuning]);
  const merged = await check(file('a.package', withMod), file('b.package', withMod));
  assert.deepEqual(kinds(merged.findings), ['overlap']);
  assert.equal(merged.findings[0].severity, 'info');
});

test('overlapping translations name the winner, the texts that differ and the blank ones', async () => {
  const sameTable = await check(file('a.package', pack({ x: VI })), file('b.package', pack({ x: { 1: 'Lô đất', 2: 'Người dùng', 9: 'Vườn cũ' } })));
  assert.deepEqual(sameTable.findings, [{
    kind: 'overlap', severity: 'warning', file: 'Mods/a.package', other: 'Mods/b.package', winner: 'Mods/a.package',
    keys: 2, different: 1, lost: 1, samples: [{ key: 2, text: 'Người chơi', otherText: 'Người dùng' }],
  }]);
  const otherTable = await check(file('a.package', pack({ x: VI })), file('b.package', pack({ y: { 2: 'Người dùng' } })));
  assert.equal((otherTable.findings[0] as { winner?: string }).winner, undefined);
  const disjoint = await check(file('a.package', pack({ x: VI })), file('b.package', pack({ x: { 9: 'Vườn cũ' } })));
  assert.deepEqual(kinds(disjoint.findings), ['overlap']);
  assert.equal((disjoint.findings[0] as { lost: number }).lost, 1);
});

test('broken files are reported and do not stop the scan', async () => {
  const good = pack({ x: VI });
  const badTable = rawPackage([
    { low: 1, compression: 0, data: stbl(VI), memSize: stbl(VI).length },
    { low: 2, compression: 0, data: stbl(VI).slice(0, 30), memSize: 30 },
  ]);
  const locked: ModFile = { path: 'Mods/locked.package', size: 500, read: () => Promise.reject(new DOMException('no', 'NotReadableError')) };
  const report = await check(
    file('html.package', new TextEncoder().encode('<!doctype html>'.repeat(20))),
    file('zero.package', new Uint8Array(0)),
    file('cut.package', good.slice(0, good.length - 10)),
    file('table.package', badTable),
    locked,
  );
  const reasons = Object.fromEntries(report.findings.flatMap((finding) => (finding.kind === 'broken' ? [[finding.file.slice(5), finding.reason]] : [])));
  assert.deepEqual(reasons, { 'html.package': 'file', 'zero.package': 'file', 'cut.package': 'file', 'table.package': 'table', 'locked.package': 'locked' });
  assert.equal(report.vietnameseStrings, 3, 'the good table of the damaged file still counts');

  // An original whose index breaks after a table the second pass wants stays "broken", not "locked".
  const halfIndex = rawPackage([{ low: 1, compression: 0, data: stbl(EN), memSize: stbl(EN).length }, { low: 2, compression: 0, data: stbl(EN), memSize: stbl(EN).length }]);
  const half = await check(file('half.package', halfIndex.slice(0, halfIndex.length - 8)), file('vi.package', pack({ x: VI })));
  assert.equal(half.findings.find(({ kind }) => kind === 'broken')?.file, 'Mods/half.package');
  assert.equal((half.findings[0] as { reason: string }).reason, 'file');
});

test('made-up counts and sizes are refused without large reads', async () => {
  const hugeCount = pack({ x: VI });
  new DataView(hugeCount.buffer).setUint32(36, 0xffffffff, true);
  const table = stbl(VI);
  const bomb = new Uint8Array(await new Response(new Blob([new Uint8Array(4_000_000)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const cases = {
    hugeCount: file('a.package', hugeCount, 5e9),
    // 100 million entries would fit the claimed file size, yet the index is far over any real one.
    hugeIndex: file('b.package', (() => { const b = hugeCount.slice(); new DataView(b.buffer).setUint32(36, 1e8, true); return b; })(), 5e9),
    hugeTable: file('c.package', rawPackage([{ low: 1, compression: 0x5a42, data: table, memSize: 0xfffffff0 }])),
    bomb: file('d.package', rawPackage([{ low: 1, compression: 0x5a42, data: bomb, memSize: 1000 }])),
    refPackSize: file('e.package', rawPackage([{ low: 1, compression: 0xffff, data: refPack(table).fill(0xff, 2, 5), memSize: table.length }])),
    unknown: file('f.package', rawPackage([{ low: 1, compression: 0x1234, data: table, memSize: table.length }])),
  };
  const { findings } = await check(...Object.values(cases));
  assert.deepEqual(kinds(findings), Array(6).fill('broken'));
  for (const [name, { reads }] of Object.entries(cases)) {
    for (const [start, end] of reads) assert.ok(end - start < 100_000, `${name} read ${end - start} bytes`);
  }
});

test('every storage reads the same as the Node reader, and other resources are not read', async () => {
  const table = stbl(VI);
  const other = { type: 0x034aeecb, low: 9, compression: 0, data: new Uint8Array(5000), memSize: 5000 };
  const mixed = rawPackage([
    other,
    { low: 1, compression: 0, data: table, memSize: table.length },
    { low: 2, compression: 0xffff, data: refPack(stbl({ 4: 'Nhà cửa' })), memSize: stbl({ 4: 'Nhà cửa' }).length },
    { low: 3, compression: 0xffe0, data: new Uint8Array(0), memSize: 0 },
  ]);
  const zlib = pack({ x: { 5: 'Vườn cũ' } });
  const french = pack({ x: { 6: 'Tiếng Việt' } }, 0x07);
  const files = [file('mixed.package', mixed), file('zlib.package', zlib), file('french.package', french)];
  const report = await check(...files);
  assert.deepEqual([report.findings, report.vietnamesePackages, report.vietnameseStrings], [[], 2, 5]);
  assert.equal(readPackageStbls(mixed).concat(readPackageStbls(zlib)).reduce((sum, { strings }) => sum + strings.size, 0), 5);
  assert.ok(files[0].reads.every(([start, end]) => end <= 96 || start >= 96 + 5000), 'the tuning is never read');
  assert.equal(files[2].reads.length, 2, 'another locale: header and index only');
});

test('progress covers every package and a cancelled scan stops reading', async () => {
  const files = Array.from({ length: 40 }, (_, i) => file(`${i}.package`, pack({ [`t${i}`]: { [i]: 'Tiếng Việt' } })));
  const seen: string[] = [];
  await checkMods(files, { onProgress: (phase, done, total) => seen.push(`${phase} ${done}/${total}`) });
  assert.deepEqual([seen.length, seen.at(-1)], [40, 'read 40/40']);

  const controller = new AbortController();
  let opened = 0;
  const counted = files.map((mod) => ({ ...mod, read: (start: number, end: number) => { if (start === 0) opened += 1; return mod.read(start, end); } }));
  await assert.rejects(checkMods(counted, { signal: controller.signal, onProgress: () => controller.abort() }), { name: 'AbortError' });
  assert.ok(opened < 20, `opened ${opened} of 40 after the cancel`);
});

test('the worst findings come first and every kind has its own words', async () => {
  const { findings } = await check(
    file('a/mod.package', pack({ mod: EN })), file('b/vi.package', pack({ mod: VI })),
    file('c/one.package', pack({ one: { 20: 'Cửa sổ' } })), file('c/two.package', pack({ two: { 20: 'Cửa sổ' } })),
    file('c/zero.package', new Uint8Array(0)),
  );
  assert.deepEqual(kinds(findings), ['broken', 'hidden', 'duplicate']);
  for (const finding of findings) {
    const text = describeFinding(finding);
    assert.ok(text.title && text.what && text.fix && !/undefined|false|[–—]/.test(Object.values(text).join(' ')), finding.kind);
  }
});
