import assert from 'node:assert/strict';
import test from 'node:test';
import { describeFinding } from '../components/mods-check/finding-text';
import { checkMods, compareLoadOrder, isOrderKnown, isVietnamese, type Finding, type ModFile } from '../domain/stbl/mods-check';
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
const TUNING = { type: 0x034aeecb, low: 9, compression: 0, data: new Uint8Array(4), memSize: 4 };
const table = (low: number, strings: Strings) => ({ low, compression: 0, data: stbl(strings), memSize: stbl(strings).length });
const fixOf = (findings: Finding[], kind: string) => describeFinding(findings.find((finding) => finding.kind === kind)!).fix;

test('a clean folder has no findings and is counted', async () => {
  const report = await check(
    file('mod.package', pack({ mod: EN })),
    file('!mod.vi.package', pack({ mod: VI })),
    file('hair.package', rawPackage([{ type: 0x034aeecb, low: 1, compression: 0, data: new Uint8Array(8), memSize: 8 }])),
    file('empty.package', rawPackage([])),
    file('script.ts4script', new Uint8Array(3)),
  );
  assert.deepEqual(report, { modsFolder: 'Mods', packages: 4, vietnamesePackages: 1, vietnameseStrings: 3, findings: [] });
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

test('folders and files load by name', () => {
  const sorted = [
    'Mods/zoo/a.package', 'Mods/Alpha/mod.package', 'Mods/Alpha/!mod.package', 'Mods/Alpha Two/a.package', 'Mods/beta.package', 'Mods/Overrides/z.package',
  ].sort(compareLoadOrder);
  assert.deepEqual(sorted, [
    'Mods/Alpha/!mod.package', 'Mods/Alpha/mod.package', 'Mods/Alpha Two/a.package', 'Mods/beta.package', 'Mods/Overrides/z.package', 'Mods/zoo/a.package',
  ]);
  assert.ok(compareLoadOrder('The Sims 4/Mods/a.package', 'The Sims 4/Mods/Overrides/z.package') < 0, 'a parent of Mods was picked');
  assert.ok(compareLoadOrder('!z.package', 'a.package') < 0, 'files picked one by one');
});

test('a translation that loads after the original mod is hidden', async () => {
  const mod = pack({ mod: EN });
  const vi = pack({ mod: VI });
  const { findings } = await check(file('a/mod.package', mod), file('b/!mod.vi.package', vi));
  assert.deepEqual(findings, [{
    kind: 'hidden', severity: 'error', file: 'Mods/b/!mod.vi.package', other: 'Mods/a/mod.package', keys: 3, droppable: ['Mods/b/!mod.vi.package'],
    samples: [1, 2, 3].map((key) => ({ key, text: VI[key], otherText: EN[key] })),
  }]);
  assert.deepEqual((await check(file('a/mod.package', mod), file('a/!mod.vi.package', vi))).findings, []);
});

test('a folder loads before the others only when Resource.cfg says so', async () => {
  const config = (...lines: string[]) => file('Resource.cfg', new TextEncoder().encode(lines.join('\r\n')));
  // What the game writes: one priority for every folder.
  const general = ['Priority 500', 'PackedFile *.package', 'PackedFile */*.package', 'PackedFile */*/*.package'];
  const raised = ['Priority 600', 'PackedFile Overrides\\*.package', 'PackedFile "overrides\\*\\*.package"'];
  const hidden = { kind: 'hidden', guessed: false };
  const guess = { kind: 'hidden', guessed: true };
  const look = async (path: string, ...configs: ModFile[]) =>
    (await check(file('a/mod.package', pack({ mod: EN })), file(path, pack({ mod: VI })), ...configs)).findings.map((finding) => ({
      kind: finding.kind,
      guessed: 'guessed' in finding && finding.guessed,
    }));

  assert.deepEqual(await look('Overrides/vi.package'), [hidden]);
  const unreadable = Object.assign(config(...general), { read: () => Promise.reject(new Error('locked')) });
  const cases: [string, string, ModFile, object[]][] = [
    ['the file the game writes', 'Overrides/vi.package', config(...general), [hidden]],
    ['lines for the folder', 'Overrides/vi.package', config(...general, '', ...raised), []],
    ['lines for the folder below it', 'Overrides/b/vi.package', config('# mine', ...general, ...raised), []],
    ['lines for other files', 'Overrides/vi.package', config(...general, ...raised, 'PackedFile */Delta/tmscenario1.tmdelta', 'PackedFile Data/*Strings.tmcatalog'), []],
    ['old line ends', 'Overrides/vi.package', file('Resource.cfg', new TextEncoder().encode([...general, ...raised].join('\r'))), []],
    ['no line for that depth', 'Overrides/b/vi.package', config(...general, ...raised.slice(0, 2)), [guess]],
    ['the highest line counts', 'Overrides/vi.package', config(...general, 'Priority 400', ...raised.slice(1)), [hidden]],
    ['the highest line counts, not the last', '!x/vi.package', config(...general, 'Priority 400', 'PackedFile !x/*.package'), []],
    ['a name that only ends alike', 'my Overrides/vi.package', config(...general, ...raised), [hidden]],
    ['a dot is a dot', 'OverridesX1/vi.package', config(...general, 'Priority 600', 'PackedFile Overrides.1/*.package'), [hidden]],
    ['below zero', 'z/vi.package', config('Priority -50', 'PackedFile z/*.package', 'Priority -100', 'PackedFile a/*.package'), []],
    ['a backup has its own', 'Overrides/vi.package', Object.assign(config(...general, ...raised), { path: 'Mods/old/Mods/Resource.cfg' }), [hidden]],
    // Nothing is certain between two folders, the names still are inside one.
    ['cannot be read', 'Overrides/vi.package', unreadable, [guess]],
    ['cannot be read, one folder', 'a/vi.package', unreadable, [hidden]],
    ['a line with a comment', 'Overrides/vi.package', config(...general, 'Priority 600', 'PackedFile Overrides\\*.package # mine'), [guess]],
    ['a comment that ends like a file', 'Overrides/vi.package', config(...general, 'Priority 600', 'PackedFile Overrides\\*.package // see notes.txt'), [guess]],
    ['a comment after the number', 'Overrides/vi.package', config(...general, 'Priority 600 # mine', ...raised.slice(1)), [guess]],
    ['another way to write the number', 'Overrides/vi.package', config(...general, 'Priority=600', ...raised.slice(1)), [guess]],
    ['this folder', 'Overrides/vi.package', config(...general, 'Priority 600', 'PackedFile ./Overrides/*.package'), [guess]],
    ['any depth', 'Overrides/vi.package', config(...general, 'Priority 600', 'PackedFile Overrides/**/*.package'), [guess]],
    ['another encoding', 'Overrides/vi.package', file('Resource.cfg', new Uint8Array(Buffer.from([...general, ...raised].join('\n'), 'utf16le'))), [guess]],
    ['a slow pattern', 'Overrides/vi.package', config(...general, 'PackedFile *m*m*m*m*m*mX.package'), [guess]],
    ['far too large', 'Overrides/vi.package', config(...general, `#${' '.repeat(20_000)}`), [guess]],
  ];
  for (const [name, path, cfg, expected] of cases) assert.deepEqual(await look(path, cfg), expected, name);

  // The game does not load a file that no line covers, so it can neither replace nor hide another one.
  const deep = file('1/2/3/vi.package', pack({ mod: { ...VI, 4: 'Khu vườn' } }));
  const { packages, findings } = await check(file('a.package', pack({ mod: VI })), deep, config(...general));
  assert.deepEqual([packages, findings], [1, []]);
  const below = (depth: number) => file(`${'x/'.repeat(depth)}vi.package`, pack({ mod: VI }));
  assert.equal((await check(below(5), below(6))).packages, 1, 'the file the game writes covers five folders');

  const inGame = (mod: ModFile) => Object.assign(mod, { path: `Docs/The Sims 4/${mod.path}` });
  const other = Object.assign(config(...general, ...raised), { path: 'Docs/Mods/Resource.cfg' });
  const report = await check(other, inGame(file('a/mod.package', pack({ mod: EN }))), inGame(file('Overrides/vi.package', pack({ mod: VI }))));
  assert.deepEqual(kinds(report.findings), ['hidden'], 'the file of another Mods folder');
});

test('an order nobody has seen in the game is called a guess', async () => {
  for (const [a, b, known] of [
    ['a/x', 'b/x', true], ['!x', 'x', true], ['mod', 'mod_vi', true], ['mod', 'mod 2', true], ['A/x', 'a/x', true],
    ['x', 'a/x', false], ['a/b/x', 'a/x', false], ['_x', 'x', false], ['[me] x', 'x', false], ['a_x', 'abx', false], ['mod/x', 'mod 2/x', false],
  ] as const) {
    for (const [left, right] of [[a, b], [b, a]]) assert.equal(isOrderKnown(`Mods/${left}.package`, `Mods/${right}.package`), known, `${left} and ${right}`);
  }

  const mod = pack({ mod: { ...EN, 4: 'New line' } });
  const vi = pack({ mod: VI });
  // The usual layout: the translation in Mods itself, the mod in a folder. Both sides of the guess say the same.
  for (const viPath of ['vi.package', 'a.package']) {
    const { findings } = await check(file('food/mod.package', mod), file(viPath, vi));
    assert.deepEqual(kinds(findings), ['hidden', 'missing'], viPath);
    for (const finding of findings) assert.deepEqual([finding.severity, (finding as { guessed?: true }).guessed], ['warning', true]);
    assert.match(describeFinding(findings[0]).what, /chưa rõ game dùng bản nào, nên 3 câu/);
    assert.equal(fixOf(findings, 'missing'), 'Tìm bản dịch khớp với phiên bản mod đang dùng.', 'no advice to remove the file');
  }
  const safe = await check(file('food/mod.package', mod), file('a.package', vi), file('food/!vi.package', vi));
  assert.equal(safe.findings.some(({ kind }) => kind === 'hidden'), false, 'the copy beside the mod shows either way');

  // With more packages: a surely known hider is named, and a second original that may win is not overlooked.
  const en = pack({ mod: EN });
  const sure = await check(file('a.package', en), file('b/mod.package', en), file('b/vi.package', vi));
  assert.deepEqual(sure.findings.map((finding) => [finding.kind, finding.severity, (finding as { other?: string }).other]), [['hidden', 'error', 'Mods/b/mod.package']]);
  const second = await check(file('a.package', vi), file('food/!vi.package', vi), file('food/mod.package', en), file('zoo/deep/mod.package', en));
  assert.ok(second.findings.some((finding) => finding.kind === 'hidden' && finding.other === 'Mods/zoo/deep/mod.package' && finding.guessed));
  const two = await check(file('VietHoa/v1.package', vi), file('VietHoa/v2.package', pack({ mod: { ...VI, 2: 'Người dùng' } })), file('zmod.package', en));
  assert.match(describeFinding(two.findings.find(({ kind }) => kind === 'overlap')!).what, /game có lẽ chỉ dùng bản trong/);
});

test('a copy is not called spare when only a guess says the other one shows', async () => {
  const mod = file('food/mod.package', pack({ mod: EN }));
  const vi = pack({ mod: VI });
  const droppable = async (...paths: string[]) => {
    const { findings } = await check(mod, ...paths.map((path) => file(path, vi)));
    return (findings.find(({ kind }) => kind === 'duplicate' || kind === 'overlap') as { droppable: string[] }).droppable;
  };
  assert.deepEqual(await droppable('a.package', 'food/!vi.package'), ['Mods/a.package'], 'the one that surely shows stays');
  assert.deepEqual(await droppable('a.package', 'zoo/deep/vi.package'), [], 'either may be the one that shows');
  assert.deepEqual(await droppable('food/vi.package', 'z.package'), ['Mods/food/vi.package'], 'surely hidden by the mod');
  const partial = await check(file('a/a.package', pack({ mod: { 1: 'Lô đất' } })), file('a/x.package', vi), file('m.package', vi), file('a/z.package', pack({ mod: EN })));
  assert.equal(partial.findings.some((finding) => 'droppable' in finding && finding.kind !== 'missing' && finding.droppable.includes('Mods/m.package')), false, 'a third translation would take over');
});

test('cards about the same files agree and a badly merged file does not stop the check', async () => {
  const both = rawPackage([table(1, { ...EN, 4: 'New line', 5: 'Newer line' }), table(1, VI)]);
  assert.equal((await check(file('a.package', rawPackage([table(1, VI)])), file('food/mod.package', both))).packages, 2);

  const vi = pack({ mod: VI });
  const cards = (await check(file('!/b.package', pack({ mod: { 1: VI[1], 2: VI[2] } })), file('a/v.package', vi), file('a/w.package', vi))).findings;
  const gone = cards.flatMap((finding) => (finding.kind === 'duplicate' ? [finding.file] : []));
  assert.ok(gone.length > 0);
  for (const finding of cards) if (finding.kind === 'overlap') assert.ok(!gone.includes(finding.file) && !gone.includes(finding.other));

  // z.package holds text 5 only in the table that !m.package replaces.
  const [one, two] = [{ 1: VI[1], 2: VI[2] }, { 5: 'Vườn cũ' }];
  const { findings } = await check(
    file('!m.package', rawPackage([table(1, one), TUNING])), file('a.package', rawPackage([table(1, one), table(2, two)])),
    file('z.package', rawPackage([table(1, { ...one, ...two }), table(2, { 9: 'Nhà cửa' })])),
  );
  assert.equal(findings.some((finding) => finding.kind === 'duplicate' && finding.file === 'Mods/a.package'), false);
});

test('keys the translation lacks are blank unless another loaded table has them', async () => {
  const mod = file('mod.package', pack({ mod: { ...EN, 4: 'New line', 5: 'Newer line', 6: ' ' } }));
  const vi = file('!mod.vi.package', pack({ mod: VI }));
  const { findings } = await check(mod, vi, file('extra.package', pack({ extra: { 5: 'Newer line' } })));
  assert.deepEqual(findings, [{
    kind: 'missing', severity: 'error', file: 'Mods/!mod.vi.package', other: 'Mods/mod.package', keys: 1, samples: [{ key: 4, text: 'New line' }],
    droppable: ['Mods/!mod.vi.package'],
  }]);
});

test('a blank line is only a guess when another table that may load has the text', async () => {
  const mod = file('mod.package', pack({ mod: { ...EN, 4: 'New line' } }));
  const vi = file('!vi.package', pack({ mod: VI }));
  const other = file('a.package', pack({ extra: { 9: 'Other' } }));
  const missing = async (path: string) =>
    (await check(vi, mod, other, file(path, pack({ extra: { 4: 'New line', 9: 'Other' } })))).findings.map((finding) => [finding.kind, finding.severity, describeFinding(finding).fix]);
  assert.deepEqual(await missing('zoo/old.package'), [['missing', 'warning', 'Tìm bản dịch khớp với phiên bản mod đang dùng.']], 'unknown whether a.package or zoo/old.package loads first');
  const [[kind, severity, fix]] = await missing('b.package');
  assert.deepEqual([kind, severity], ['missing', 'error'], 'a.package surely replaces the table with the text');
  assert.match(fix, /tạm bỏ tệp tiếng Việt này ra khỏi Mods, mod sẽ trở lại tiếng Anh/);
});

test('the same key in a different table of the original is uncertain', async () => {
  const { findings } = await check(file('mod.package', pack({ mod: { ...EN, 3: VI[3] } })), file('vi.package', pack({ other: VI })));
  assert.deepEqual(findings, [{
    kind: 'uncertain', severity: 'warning', file: 'Mods/vi.package', other: 'Mods/mod.package', keys: 2, droppable: [],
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
      keys: 3, different: 0, lost: 0, winner: 'Mods/a.package', droppable: [`Mods/${gone}.package`], samples: [1, 2, 3].map((key) => ({ key, text: VI[key] })),
    }]);
  }
  const same = await check(file('a.package', small), file('b.package', small), file('c.package', small));
  assert.deepEqual(
    same.findings.map((finding) => [finding.kind, finding.file, (finding as { other?: string }).other]),
    [['duplicate', 'Mods/b.package', 'Mods/a.package'], ['duplicate', 'Mods/c.package', 'Mods/a.package']],
    'of equal files the one the game uses stays, and every card says so',
  );
});

test('a file is not called a duplicate when deleting it would lose something', async () => {
  // a.package is the only copy that loads before the original table.
  const guarded = await check(file('a.package', pack({ mod: VI })), file('m.package', pack({ mod: EN })), file('z.package', pack({ other: VI, more: { 8: 'Nhà cửa' } })));
  assert.deepEqual(kinds(guarded.findings), ['overlap']);
  // b.package is hidden and only needs another name; the texts of z.package sit in another table.
  const hidden = await check(file('a.package', pack({ mod: EN })), file('b.package', pack({ mod: VI })), file('z.package', pack({ other: VI })));
  assert.deepEqual(kinds(hidden.findings), ['hidden', 'uncertain', 'overlap']);
  // The copies also hold a part of the mod itself.
  const withMod = rawPackage([table(1, VI), TUNING]);
  const merged = await check(file('a.package', withMod), file('b.package', withMod));
  assert.deepEqual(kinds(merged.findings), ['overlap']);
  assert.equal(merged.findings[0].severity, 'info');
  // The other copy is damaged.
  const damaged = rawPackage([table(1, VI), { low: 2, compression: 0, data: stbl(VI).slice(0, 30), memSize: 30 }]);
  const good = rawPackage([table(1, VI)]);
  const beside = (await check(file('damaged.package', damaged), file('good.package', good))).findings.find(({ kind }) => kind !== 'broken')!;
  assert.deepEqual([beside.kind, (beside as { droppable: string[] }).droppable], ['overlap', []], 'neither the good nor the damaged one is called spare');
  // Same texts in another table, with no original in sight: one of them may be the table that replaces it.
  assert.deepEqual(kinds((await check(file('a.package', pack({ x: VI })), file('b.package', pack({ y: VI })))).findings), ['overlap']);
});

test('the advice never removes a file that holds something else', async () => {
  const other = { ...VI, 2: 'Người dùng' };
  const plain = file('vi.package', rawPackage([table(1, other)]));
  const same = await check(file('a.package', rawPackage([table(1, VI)])), plain);
  assert.match(fixOf(same.findings, 'overlap'), /^Giữ bản mới hơn và bỏ tệp kia/);

  const modWithText = await check(file('a-mod.package', rawPackage([table(1, VI), TUNING])), plain);
  assert.match(fixOf(modWithText.findings, 'overlap'), /bỏ Tệp 2 ra khỏi Mods\. Đừng xóa Tệp 1/);
  const collection = await check(file('a-all.package', rawPackage([table(1, VI), table(2, { 50: 'Nhà cửa' })])), plain);
  assert.match(fixOf(collection.findings, 'overlap'), /bỏ Tệp 2 ra khỏi Mods\. Đừng xóa Tệp 1/);
  const both = await check(file('a-mod.package', rawPackage([table(1, VI), TUNING])), file('vi.package', rawPackage([table(1, other), TUNING])));
  assert.match(fixOf(both.findings, 'overlap'), /^Đừng xóa tệp nào/);

  const original = file('mod.package', rawPackage([table(1, { ...EN, 4: 'New line' })]));
  for (const [entries, advice] of [[[table(1, VI)], /tạm bỏ/], [[table(1, VI), TUNING], /Đừng xóa/], [[table(1, VI), table(2, { 50: 'Nhà cửa' })], /Đừng xóa/]] as const) {
    assert.match(fixOf((await check(file('!vi.package', rawPackage([...entries])), original)).findings, 'missing'), advice);
  }
});

test('only the Mods folder of the game counts when a parent was picked', async () => {
  const at = (path: string, bytes: Uint8Array) => ({ ...file('', bytes), path });
  const report = await check(
    at('EA/The Sims 4/Mods/vi.package', pack({ mod: VI })), at('EA/The Sims 4/Mods/xmod.package', pack({ mod: EN })),
    at('EA/The Sims 4/Backup/vi.package', pack({ mod: VI })), at('EA/The Sims 4/Mods old/mod.package', pack({ mod: EN })), at('EA/Old/Mods/a.package', pack({ mod: EN })),
  );
  assert.deepEqual(report, { modsFolder: 'EA/The Sims 4/Mods', packages: 2, vietnamesePackages: 1, vietnameseStrings: 3, findings: [] });
  assert.equal((await check(at('VietHoa/vi.package', pack({ mod: VI })))).modsFolder, undefined, 'a folder inside Mods was picked');
  const nested = await check(at('WW/amod.package', pack({ mod: EN })), at('WW/vi.package', pack({ mod: VI })), at('WW/old/mods/x.package', pack({ x: EN })));
  assert.deepEqual([nested.modsFolder, nested.packages, kinds(nested.findings)], [undefined, 3, ['hidden']]);
});

test('two translations behind the original name it as the one that shows', async () => {
  const { findings } = await check(file('a/mod.package', pack({ mod: EN })), file('b/v1.package', pack({ mod: VI })), file('c/v2.package', pack({ mod: { ...VI, 2: 'Người dùng' } })));
  assert.deepEqual(kinds(findings), ['hidden', 'hidden', 'overlap']);
  assert.match(describeFinding(findings[2]).what, /game chỉ dùng bản trong Mods\/a\/mod\.package/);
});

test('a text left empty is missing too', async () => {
  const { findings } = await check(file('mod.package', pack({ mod: EN })), file('!vi.package', pack({ mod: { ...VI, 2: '' } })));
  assert.deepEqual(findings.map((finding) => [finding.kind, (finding as { samples: unknown }).samples]), [['missing', [{ key: 2, text: 'Player' }]]]);
});

test('an English mod with some Vietnamese names is the original of its translation', async () => {
  const food = { 1: 'Phở Bò', 2: 'Bún Chả', 3: 'Bánh Mì Thịt Nướng', 4: 'Cook', 5: 'Serve', 6: 'Eat', 7: 'Clean up' };
  const vi = { 1: 'Phở Bò', 2: 'Bún Chả', 3: 'Bánh Mì Thịt Nướng', 4: 'Nấu ăn đi', 5: 'Dọn món', 6: 'Ăn uống thôi', 7: 'Dọn dẹp sạch sẽ' };
  const { findings, vietnamesePackages } = await check(file('food.package', rawPackage([table(1, food), TUNING])), file('food_vi.package', rawPackage([table(1, vi)])));
  assert.deepEqual([kinds(findings), vietnamesePackages], [['hidden'], 1]);
});

test('overlapping translations name the winner, the texts that differ and the blank ones', async () => {
  const sameTable = await check(file('a.package', pack({ x: VI })), file('b.package', pack({ x: { 1: 'Lô đất', 2: 'Người dùng', 9: 'Vườn cũ' } })));
  assert.deepEqual(sameTable.findings, [{
    kind: 'overlap', severity: 'warning', file: 'Mods/a.package', other: 'Mods/b.package', winner: 'Mods/a.package',
    keys: 2, different: 1, lost: 1, droppable: [], samples: [{ key: 2, text: 'Người chơi', otherText: 'Người dùng' }],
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
    file('__MACOSX/._vi.package', new Uint8Array(4)),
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

  // Hundreds of entries that each claim a large table: refused before all of them are unpacked.
  const repeated = file('g.package', rawPackage(Array.from({ length: 300 }, (_, low) => ({ low, compression: 0x5a42, data: table, memSize: 30_000_000 }))));
  assert.equal((await check(repeated)).findings.length, 1);
  assert.ok(repeated.reads.length < 15, `${repeated.reads.length} reads`);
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

  const deflated = new Uint8Array(await new Response(new Blob([new Uint8Array(table)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const padded = rawPackage([{ low: 1, compression: 0x5a42, data: Uint8Array.from([...deflated, 0, 0, 0, 0]), memSize: table.length }]);
  assert.deepEqual((await check(file('padded.package', padded))).findings, [], 'padding after the stream is no damage');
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

  const many = file('many.package', pack(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`t${i}`, VI]))));
  const inside = new AbortController();
  const read = many.read.bind(many);
  many.read = (start, end) => { if (many.reads.length === 10) inside.abort(); return read(start, end); };
  await assert.rejects(checkMods([many], { signal: inside.signal }), { name: 'AbortError' });
  assert.ok(many.reads.length < 15, `${many.reads.length} reads after a cancel inside a package`);
});

test('the worst findings come first and every kind has its own words', async () => {
  const { findings } = await check(
    file('a/mod.package', pack({ mod: EN })), file('b/vi.package', pack({ mod: VI })),
    file('c/one.package', pack({ one: { 20: 'Cửa sổ' } })), file('c/two.package', pack({ one: { 20: 'Cửa sổ' } })),
    file('c/zero.package', new Uint8Array(0)),
  );
  assert.deepEqual(kinds(findings), ['broken', 'hidden', 'duplicate']);
  for (const finding of findings) {
    const text = describeFinding(finding);
    assert.ok(text.title && text.what && text.fix && !/undefined|false|[–—]/.test(Object.values(text).join(' ')), finding.kind);
  }
});
