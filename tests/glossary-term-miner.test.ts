import assert from 'node:assert/strict';
import { mineGlossaryCandidates, termKey, type MineRow } from '../lib/glossary-term-miner';

const options = { minOccurrences: 4, minRows: 4, minCaseRatio: 0.8, minShare: 0.5 };

function rows(count: number, make: (index: number) => MineRow): MineRow[] {
  return Array.from({ length: count }, (_, index) => make(index));
}

function find(candidates: ReturnType<typeof mineGlossaryCandidates>, term: string) {
  return candidates.find((candidate) => candidate.term === term);
}

function main() {
  // A Title Case phrase inside running text, with a clear Vietnamese rendering.
  const sugar = rows(6, (i) => ({
    english: `Your Sim can buy a Sugar Skull at the stall number ${i}.`,
    vietnamese: i < 5 ? `Sim của bạn có thể mua một Đầu Lâu Đường ở quầy số ${i}.` : `Sim của bạn mua kẹo ở quầy số ${i}.`,
  }));
  const found = find(mineGlossaryCandidates(sugar, options), 'Sugar Skull');
  assert.ok(found, 'Sugar Skull is mined');
  assert.equal(found.words, 2);
  assert.equal(found.rows, 6);
  assert.equal(found.vietnamese, 'Đầu Lâu Đường');
  assert.equal(found.viShare, 0.833);

  // No Vietnamese phrase reaches the majority: proposal stays empty.
  const split = rows(6, (i) => ({
    english: `A Moonwood Basket is waiting in the shop ${i}.`,
    vietnamese: ['Giỏ Gỗ Trăng', 'Giỏ Mặt Trăng', 'Cái Rổ Trăng', 'Giỏ Nguyệt', 'Rổ Nguyệt Quế', 'Giỏ Trăng Khuyết'][i] + ' đang chờ trong cửa hàng.',
  }));
  const splitFound = find(mineGlossaryCandidates(split, { ...options, minShare: 0.8 }), 'Moonwood Basket');
  assert.ok(splitFound);
  assert.equal(splitFound.vietnamese, '');
  assert.equal(splitFound.viShare, null);

  // Known glossary terms and their source variants are skipped in any case; a plural folds into its singular.
  assert.equal(find(mineGlossaryCandidates(sugar, { ...options, existingTerms: ['sugar skull'] }), 'Sugar Skull'), undefined);
  assert.equal(find(mineGlossaryCandidates(sugar, { ...options, existingTerms: ['Sugar Skulls'] }), 'Sugar Skull'), undefined);
  // A word-level fragment of a known multi-word term is skipped.
  assert.equal(find(mineGlossaryCandidates(sugar, { ...options, existingTerms: ['Sugar Skull Stall'] }), 'Sugar Skull'), undefined);
  assert.equal(termKey('Sugar Skulls'), termKey('sugar skull'));
  assert.equal(termKey('Glass'), 'glass');

  // Words capitalized only because they start a sentence are not terms.
  const initial = rows(8, (i) => ({
    english: `Today the weather is nice. Always bring a hat on day ${i}. Often it rains.`,
    vietnamese: `Hôm nay trời đẹp. Luôn mang mũ vào ngày ${i}.`,
  }));
  const initialTerms = mineGlossaryCandidates(initial, options).map((candidate) => candidate.term);
  for (const word of ['Today', 'Always', 'Often']) assert.ok(!initialTerms.includes(word), `${word} is sentence-initial only`);

  // Placeholders and tags are never candidates.
  const markup = rows(6, (i) => ({
    english: `{0.SimFirstName} found <b>Quartz</b> in the old mine number ${i}.`,
    vietnamese: `{0.SimFirstName} tìm thấy <b>Thạch Anh</b> trong mỏ cũ số ${i}.`,
  }));
  const markupTerms = mineGlossaryCandidates(markup, options).map((candidate) => candidate.term);
  assert.ok(!markupTerms.some((term) => /SimFirstName|^b$/i.test(term)), 'markup is stripped');

  // A phrase that is mostly written lowercase is a common noun, not a term.
  const common = [
    ...rows(4, (i) => ({ english: `The Fire spread across the yard ${i}.`, vietnamese: `Lửa lan khắp sân ${i}.` })),
    ...rows(12, (i) => ({ english: `A small fire burns in the yard ${i}.`, vietnamese: `Một đám lửa nhỏ cháy trong sân ${i}.` })),
  ];
  assert.equal(find(mineGlossaryCandidates(common, options), 'Fire'), undefined);

  // Capitals inside all-Title labels carry no signal; only prose mentions count.
  const labels = rows(8, (i) => ({ english: `Take Out Zorblat ${i}`, vietnamese: `Mang Zorblat Ra ${i}` }));
  assert.equal(find(mineGlossaryCandidates(labels, options), 'Zorblat'), undefined);

  // Thresholds: too few strings means no candidate; duplicate pairs count once.
  const rare = rows(3, (i) => ({ english: `A Quasar Lamp glows in room ${i}.`, vietnamese: `Đèn Quasar sáng trong phòng ${i}.` }));
  assert.equal(find(mineGlossaryCandidates(rare, options), 'Quasar Lamp'), undefined);
  const duplicated = rows(8, () => ({ english: 'A Quasar Lamp glows in the room.', vietnamese: 'Đèn Quasar sáng trong phòng.' }));
  assert.equal(find(mineGlossaryCandidates(duplicated, options), 'Quasar Lamp'), undefined);

  // The longer phrase replaces a part that appears almost as often.
  const nested = rows(6, (i) => ({
    english: `Visit the Black Spire Outpost market on day ${i}.`,
    vietnamese: `Ghé chợ Black Spire Outpost vào ngày ${i}.`,
  }));
  const nestedTerms = mineGlossaryCandidates(nested, options).map((candidate) => candidate.term);
  assert.ok(nestedTerms.includes('Black Spire Outpost'));
  assert.ok(!nestedTerms.includes('Black Spire'));
  assert.ok(!nestedTerms.includes('Spire Outpost'));

  // A leading function word is not a term.
  const edge = rows(6, (i) => ({ english: `Everyone loves The Zephyr band at night ${i}.`, vietnamese: `Ai cũng thích ban nhạc Zephyr vào ban đêm ${i}.` }));
  const edgeTerms = mineGlossaryCandidates(edge, options).map((candidate) => candidate.term);
  assert.ok(edgeTerms.includes('Zephyr'));
  assert.ok(!edgeTerms.includes('The Zephyr'));

  // A phrase glued to a sentence-initial word ("Your Sim", "Visit Willow Creek Park") is not a term, and it must not
  // hide the real phrase inside it.
  assert.ok(!mineGlossaryCandidates(sugar, options).some((candidate) => candidate.term === 'Your Sim'));
  const park = [
    ...rows(6, (i) => ({ english: `Visit Willow Creek Park on day ${i}.`, vietnamese: `Ghé Công Viên Willow Creek vào ngày ${i}.` })),
    ...rows(6, (i) => ({ english: `We walked to Willow Creek Park again on day ${i}.`, vietnamese: `Chúng tôi lại đi Công Viên Willow Creek vào ngày ${i}.` })),
  ];
  const parkTerms = mineGlossaryCandidates(park, options).map((candidate) => candidate.term);
  assert.ok(parkTerms.includes('Willow Creek Park'));
  assert.ok(!parkTerms.some((term) => term.startsWith('Visit')));

  // A sentence-initial mention adds to a phrase that also occurs mid-sentence.
  const mixed = [
    ...rows(3, (i) => ({ english: `Moonwood Collective members meet on day ${i}.`, vietnamese: `Thành viên Moonwood Collective họp vào ngày ${i}.` })),
    ...rows(3, (i) => ({ english: `We joined the Moonwood Collective on day ${i}.`, vietnamese: `Chúng tôi gia nhập Moonwood Collective vào ngày ${i}.` })),
  ];
  const mixedFound = find(mineGlossaryCandidates(mixed, { ...options, minRows: 6, minOccurrences: 6 }), 'Moonwood Collective');
  assert.ok(mixedFound);
  assert.equal(mixedFound.rows, 6);

  // "and" never joins two terms.
  const joined = rows(6, (i) => ({ english: `We sell Plasma Fruit and Plasma Fruit juice on day ${i}.`, vietnamese: `Chúng tôi bán Trái Plasma vào ngày ${i}.` }));
  const joinedTerms = mineGlossaryCandidates(joined, options).map((candidate) => candidate.term);
  assert.ok(joinedTerms.includes('Plasma Fruit'));
  assert.ok(!joinedTerms.some((term) => /\band\b/.test(term)));

  // "of" joining two terms that are each frequent on their own is not one name; the parts stay.
  const bridge = [
    ...rows(5, (i) => ({ english: `Trade Gold Coin of Silver Coin today ${i}.`, vietnamese: `Đổi Xu Vàng lấy Xu Bạc hôm nay ${i}.` })),
    ...rows(15, (i) => ({ english: `Pay a Gold Coin for item ${i}.`, vietnamese: `Trả một Xu Vàng cho món ${i}.` })),
    ...rows(15, (i) => ({ english: `Pay a Silver Coin for item ${i}.`, vietnamese: `Trả một Xu Bạc cho món ${i}.` })),
  ];
  const bridgeTerms = mineGlossaryCandidates(bridge, options).map((candidate) => candidate.term);
  assert.ok(bridgeTerms.includes('Gold Coin') && bridgeTerms.includes('Silver Coin'));
  assert.ok(!bridgeTerms.includes('Gold Coin of Silver Coin'));

  // ...while a name with an inner "of" that does not split into frequent parts is kept.
  const order = rows(6, (i) => ({ english: `She joined the Order of Enchantment on day ${i}.`, vietnamese: `Cô ấy gia nhập Order of Enchantment vào ngày ${i}.` }));
  assert.ok(find(mineGlossaryCandidates(order, options), 'Order of Enchantment'));

  console.log('glossary term miner tests passed');
}

main();
