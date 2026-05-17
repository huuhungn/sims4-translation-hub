/**
 * extract-glossary-candidates.ts
 *
 * Intelligent glossary extraction: scans game_knowledge_base for
 * REAL proper nouns (World names, Sim names, Simlish terms) by
 * analyzing article content, not just Wiki categories.
 *
 * Outputs a CSV file of candidates for human review.
 * Does NOT auto-insert into the glossary table.
 *
 * Usage:
 *   npx tsx scripts/etl/extract-glossary-candidates.ts [--output glossary_candidates.csv]
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();
dotenv.config({ path: '.env.local', override: true });

/** Simlish/game-invented terms that must never be translated */
const SIMLISH_TERMS = new Set([
  'woohoo', 'sim', 'sims', 'simoleon', 'simoleons', 'plumbob', 'simlish',
  'simology', 'simfest', 'simbot', 'simnation', 'cowplant', 'freezer bunny',
  'llama', 'sul sul', 'dag dag',
]);

/**
 * Summary-based detection patterns.
 * Instead of trusting Wiki categories (too broad), we read the article
 * summary to determine if something is TRULY a proper noun.
 */
const WORLD_PATTERNS = [
  /is a (?:destination )?world shipped with/i,
  /is a neighborhood (?:in|on|located in)/i,
  /is a (?:hidden |special )?neighborhood (?:in|of|featured in)/i,
  /is an? (?:urban|residential|commercial|countryside|seaside) neighborhood/i,
];

const SIM_PATTERNS = [
  /is a pre-made (?:playable )?sim/i,
  /is an? NPC (?:featured|who|in|that)/i,
  /is a pre-made (?:deceased )?sim/i,
  /is a (?:holiday )?NPC/i,
];

const LORE_PATTERNS = [
  /is a (?:large )?business corporation/i,
  /is the unseen place where/i,
  /is a university in/i,
  /cultural history/i,
  /exists in an? "alternate universe"/i,
];

/** Named lot patterns — specific places, not generic lot types */
const NAMED_LOT_PATTERNS = [
  /is a house in/i,
  /is a (?:specific |named )?(?:estate|manor|mansion) in/i,
];

interface GlossaryCandidate {
  term: string;
  category: string;
  source: string;
  occurrences: number;
  sampleContext: string;
}

async function main() {
  const args = process.argv.slice(2);
  const outputPath = path.resolve(
    args[args.indexOf('--output') + 1] || 'scripts/etl/glossary_candidates.csv'
  );

  console.log('=== Glossary Candidate Extraction (Smart Mode) ===');
  console.log(`  Output: ${outputPath}`);
  console.log('');

  const { db } = await import('../../db');
  const { gameKnowledgeBase } = await import('../../db/schema');
  const { and, eq } = await import('drizzle-orm');

  const candidates = new Map<string, GlossaryCandidate>();

  // ──────────────────────────────────────────────
  // 1. Extract region names from tuning data
  //    ONLY region_ prefix (actual world/region names)
  //    world_ prefix = world interactions, NOT world names!
  // ──────────────────────────────────────────────
  console.log('Scanning tuning data for region names...');
  const regionRows = await db
    .select({
      tuningName: gameKnowledgeBase.tuningName,
      summary: gameKnowledgeBase.summary,
      pack: gameKnowledgeBase.pack,
    })
    .from(gameKnowledgeBase)
    .where(and(
      eq(gameKnowledgeBase.sourceType, 'tuning'),
      eq(gameKnowledgeBase.knowledgeLifecycle, 'active')
    ));

  for (const row of regionRows) {
    if (!row.tuningName) continue;

    // Only region_ tuning = actual region/world names
    if (!/^region_/i.test(row.tuningName)) continue;

    const nameMatch = row.summary.match(/Name:\s*"([^"]+)"/);
    if (!nameMatch) continue;

    const displayName = nameMatch[1].trim();
    if (displayName.length < 3 || displayName.split(/\s+/).length > 5) continue;

    const key = displayName.toLowerCase();
    if (candidates.has(key)) {
      candidates.get(key)!.occurrences++;
    } else {
      candidates.set(key, {
        term: displayName,
        category: 'world_name',
        source: `tuning:${row.tuningName} (${row.pack ?? 'unknown'})`,
        occurrences: 1,
        sampleContext: row.summary.slice(0, 100),
      });
    }
  }

  // ──────────────────────────────────────────────
  // 2. Extract terms from Wiki by READING content
  // ──────────────────────────────────────────────
  console.log('Scanning wiki data (content-based analysis)...');
  const wikiRows = await db
    .select({
      title: gameKnowledgeBase.title,
      summary: gameKnowledgeBase.summary,
      wikiCategories: gameKnowledgeBase.wikiCategories,
    })
    .from(gameKnowledgeBase)
    .where(and(
      eq(gameKnowledgeBase.sourceType, 'wiki'),
      eq(gameKnowledgeBase.knowledgeLifecycle, 'active')
    ));

  let skippedGeneric = 0;

  for (const row of wikiRows) {
    if (!row.title || row.title.length > 50) continue;

    // Exclude meta pages
    if (row.title.toLowerCase().startsWith('list of ')) continue;
    if (row.title.includes('/')) continue;
    if (row.title.split(' ').length > 5) continue;

    const key = row.title.toLowerCase();
    const summary = row.summary || '';

    // ── Classify by reading the article summary ──
    let candidateType: string | null = null;

    if (SIMLISH_TERMS.has(key)) {
      candidateType = 'simlish';
    } else if (WORLD_PATTERNS.some(p => p.test(summary))) {
      candidateType = 'world_name';
    } else if (SIM_PATTERNS.some(p => p.test(summary))) {
      candidateType = 'sim_name';
    } else if (LORE_PATTERNS.some(p => p.test(summary))) {
      candidateType = 'lore_term';
    } else if (NAMED_LOT_PATTERNS.some(p => p.test(summary))) {
      candidateType = 'named_lot';
    }

    if (!candidateType) {
      skippedGeneric++;
      continue;
    }

    if (candidates.has(key)) {
      candidates.get(key)!.occurrences++;
    } else {
      candidates.set(key, {
        term: row.title,
        category: candidateType,
        source: `wiki:${row.title}`,
        occurrences: 1,
        sampleContext: summary.slice(0, 100),
      });
    }
  }

  console.log(`  Skipped ${skippedGeneric} generic/translatable wiki terms.`);

  // ──────────────────────────────────────────────
  // 3. Wiki-verified hardcoded registry
  //    Official data from https://sims.fandom.com/wiki/World
  //    Ensures nothing is missed even if DB lacks an article
  // ──────────────────────────────────────────────
  console.log('Injecting wiki-verified world/neighborhood registry...');

  const WIKI_REGISTRY: Record<string, { category: string; pack: string }> = {
    // ── Worlds ──
    'Willow Creek': { category: 'world_name', pack: 'BG' },
    'Oasis Springs': { category: 'world_name', pack: 'BG' },
    'Newcrest': { category: 'world_name', pack: 'BG' },
    'Magnolia Promenade': { category: 'world_name', pack: 'GP01' },
    'Windenburg': { category: 'world_name', pack: 'EP02' },
    'San Myshuno': { category: 'world_name', pack: 'EP03' },
    'Forgotten Hollow': { category: 'world_name', pack: 'GP04' },
    'Brindleton Bay': { category: 'world_name', pack: 'EP04' },
    'Del Sol Valley': { category: 'world_name', pack: 'EP06' },
    'StrangerVille': { category: 'world_name', pack: 'GP07' },
    'Sulani': { category: 'world_name', pack: 'EP07' },
    'Glimmerbrook': { category: 'world_name', pack: 'GP08' },
    'Britechester': { category: 'world_name', pack: 'EP08' },
    'Evergreen Harbor': { category: 'world_name', pack: 'EP09' },
    'Mt. Komorebi': { category: 'world_name', pack: 'EP10' },
    'Henford-on-Bagley': { category: 'world_name', pack: 'EP11' },
    'Tartosa': { category: 'world_name', pack: 'GP12' },
    'Moonwood Mill': { category: 'world_name', pack: 'GP13' },
    'Copperdale': { category: 'world_name', pack: 'EP12' },
    'San Sequoia': { category: 'world_name', pack: 'EP13' },
    'Chestnut Ridge': { category: 'world_name', pack: 'EP14' },
    'Tomarang': { category: 'world_name', pack: 'EP15' },
    'Ciudad Enamorada': { category: 'world_name', pack: 'EP16' },
    'Ravenwood': { category: 'world_name', pack: 'EP17' },
    'Nordhaven': { category: 'world_name', pack: 'EP18' },
    'Innisgreen': { category: 'world_name', pack: 'EP19' },
    'Gibbi Point': { category: 'world_name', pack: 'EP20' },
    'Ondarion': { category: 'world_name', pack: 'EP21' },
    'Granite Falls': { category: 'world_name', pack: 'GP01' },
    'Selvadorada': { category: 'world_name', pack: 'GP06' },
    'Batuu': { category: 'world_name', pack: 'GP09' },

    // ── Neighborhoods ──
    // Willow Creek
    'Foundry Cove': { category: 'neighborhood', pack: 'BG' },
    'Courtyard Lane': { category: 'neighborhood', pack: 'BG' },
    'Pendula View': { category: 'neighborhood', pack: 'BG' },
    'Sage Estates': { category: 'neighborhood', pack: 'BG' },
    'Crawdad Quarter': { category: 'neighborhood', pack: 'BG' },
    // Oasis Springs
    'Skyward Palms': { category: 'neighborhood', pack: 'BG' },
    'Acquisition Butte': { category: 'neighborhood', pack: 'BG' },
    'Mirage Canyon': { category: 'neighborhood', pack: 'BG' },
    'Desert Bloom Park': { category: 'neighborhood', pack: 'BG' },
    'Parched Prospect': { category: 'neighborhood', pack: 'BG' },
    // Newcrest
    'Bridgeview': { category: 'neighborhood', pack: 'BG' },
    'Llama Lagoon': { category: 'neighborhood', pack: 'BG' },
    'Ridgeline Drive': { category: 'neighborhood', pack: 'BG' },
    // Windenburg
    'The Crumbling Isle': { category: 'neighborhood', pack: 'EP02' },
    'Windslar': { category: 'neighborhood', pack: 'EP02' },
    'Lykke Centre': { category: 'neighborhood', pack: 'EP02' },
    'Olde Platz': { category: 'neighborhood', pack: 'EP02' },
    // San Myshuno
    'Uptown': { category: 'neighborhood', pack: 'EP03' },
    'Spice Market': { category: 'neighborhood', pack: 'EP03' },
    'Arts Quarter': { category: 'neighborhood', pack: 'EP03' },
    'Fashion District': { category: 'neighborhood', pack: 'EP03' },
    'Myshuno Meadows': { category: 'neighborhood', pack: 'EP03' },
    // Brindleton Bay
    'Deadgrass Isle': { category: 'neighborhood', pack: 'EP04' },
    "Whiskerman's Wharf": { category: 'neighborhood', pack: 'EP04' },
    'Cavalier Cove': { category: 'neighborhood', pack: 'EP04' },
    'Sable Square': { category: 'neighborhood', pack: 'EP04' },
    // Del Sol Valley
    'Mirage Park': { category: 'neighborhood', pack: 'EP06' },
    'The Pinnacles': { category: 'neighborhood', pack: 'EP06' },
    'Starlight Boulevard': { category: 'neighborhood', pack: 'EP06' },
    // StrangerVille
    'StrangerVille Plaza': { category: 'neighborhood', pack: 'GP07' },
    'Shady Acres': { category: 'neighborhood', pack: 'GP07' },
    // Sulani
    'Lani St. Taz': { category: 'neighborhood', pack: 'EP07' },
    "Mua Pel'am": { category: 'neighborhood', pack: 'EP07' },
    "Ohan'ali Town": { category: 'neighborhood', pack: 'EP07' },
    // Britechester
    'Foxbury Institute': { category: 'neighborhood', pack: 'EP08' },
    'Gibbs Hill': { category: 'neighborhood', pack: 'EP08' },
    'University of Britechester': { category: 'neighborhood', pack: 'EP08' },
    // Evergreen Harbor
    'Grims Quarry': { category: 'neighborhood', pack: 'EP09' },
    'Conifer Station': { category: 'neighborhood', pack: 'EP09' },
    'Port Promise': { category: 'neighborhood', pack: 'EP09' },
    // Mt. Komorebi
    'Wakaba': { category: 'neighborhood', pack: 'EP10' },
    'Senbamachi': { category: 'neighborhood', pack: 'EP10' },
    'Yukimatsu': { category: 'neighborhood', pack: 'EP10' },
    // Henford-on-Bagley
    'Finchwick': { category: 'neighborhood', pack: 'EP11' },
    'Old New Henford': { category: 'neighborhood', pack: 'EP11' },
    'The Bramblewood': { category: 'neighborhood', pack: 'EP11' },
    // Tartosa
    'Porto Luminoso': { category: 'neighborhood', pack: 'GP12' },
    'Terra Amorosa': { category: 'neighborhood', pack: 'GP12' },
    // Copperdale
    'Rockridge Heights': { category: 'neighborhood', pack: 'EP12' },
    'Prescott Square': { category: 'neighborhood', pack: 'EP12' },
    'Plumbite Cove': { category: 'neighborhood', pack: 'EP12' },
    // San Sequoia
    'Anchorpoint Wharf': { category: 'neighborhood', pack: 'EP13' },
    'Gilbert Gardens': { category: 'neighborhood', pack: 'EP13' },
    'Hopewell Hills': { category: 'neighborhood', pack: 'EP13' },
    // Chestnut Ridge
    'Galloping Gulch': { category: 'neighborhood', pack: 'EP14' },
    'New Appaloosa': { category: 'neighborhood', pack: 'EP14' },
    "Riders' Glen": { category: 'neighborhood', pack: 'EP14' },
    // Tomarang
    'Morensong': { category: 'neighborhood', pack: 'EP15' },
    'Koh Sahpa': { category: 'neighborhood', pack: 'EP15' },
    // Ciudad Enamorada
    'Plaza Mariposa': { category: 'neighborhood', pack: 'EP16' },
    'Vista Hermosa': { category: 'neighborhood', pack: 'EP16' },
    'Nuevo Corazón': { category: 'neighborhood', pack: 'EP16' },
    // Ravenwood
    "Crow's Crossing": { category: 'neighborhood', pack: 'EP17' },
    'Whispering Glen': { category: 'neighborhood', pack: 'EP17' },
    'Mourningvale': { category: 'neighborhood', pack: 'EP17' },
    // Nordhaven
    'Gammelvik': { category: 'neighborhood', pack: 'EP18' },
    'Iverstad': { category: 'neighborhood', pack: 'EP18' },
    // Innisgreen
    'Coast of Adhmor': { category: 'neighborhood', pack: 'EP19' },
    'Sprucederry Grove': { category: 'neighborhood', pack: 'EP19' },
    'Everdew': { category: 'neighborhood', pack: 'EP19' },
    // Gibbi Point
    'Wanderwood Wilds': { category: 'neighborhood', pack: 'EP20' },
    'Jellyfish Junction': { category: 'neighborhood', pack: 'EP20' },
    'Crystal Valley': { category: 'neighborhood', pack: 'EP20' },
    // Ondarion
    'Dambele': { category: 'neighborhood', pack: 'EP21' },
    'Verdemar': { category: 'neighborhood', pack: 'EP21' },
    'Bellacorde': { category: 'neighborhood', pack: 'EP21' },
    // Granite Falls
    'Campground': { category: 'neighborhood', pack: 'GP01' },
    'Granite Falls Forest': { category: 'neighborhood', pack: 'GP01' },
    // Selvadorada
    'Puerto Llamante Marketplace': { category: 'neighborhood', pack: 'GP06' },
    'Belomisia Jungle': { category: 'neighborhood', pack: 'GP06' },
    'Jungle District': { category: 'neighborhood', pack: 'GP06' },
    // Batuu
    'Black Spire Outpost': { category: 'neighborhood', pack: 'GP09' },
    'First Order District': { category: 'neighborhood', pack: 'GP09' },
    'Resistance Encampment': { category: 'neighborhood', pack: 'GP09' },

    // ── Secret/Special Lots & Areas ──
    'Sylvan Glade': { category: 'secret_lot', pack: 'BG' },
    'Forgotten Grotto': { category: 'secret_lot', pack: 'BG' },
    'Sixam': { category: 'secret_lot', pack: 'GP01' },
    'The Bluffs': { category: 'special_lot', pack: 'EP02' },
    'Ancient Ruins': { category: 'special_lot', pack: 'EP02' },
    'Von Haunt Estate': { category: 'special_lot', pack: 'EP02' },
    'Plumbob Pictures': { category: 'secret_lot', pack: 'EP06' },
    'The Magic Realm': { category: 'secret_lot', pack: 'GP08' },
    'Deep Woods': { category: 'secret_lot', pack: 'GP01' },
    'Netherworld Department': { category: 'secret_lot', pack: 'EP17' },
    'Mt. Komorebi Base Camp': { category: 'secret_lot', pack: 'EP10' },
    'Copperdale High School': { category: 'special_lot', pack: 'EP12' },
  };

  /** NPC roles that should be translated, not glossary-locked */
  const NPC_ROLES = new Set([
    'butler', 'burglar', 'genie', 'social worker', 'repo-man', 'landlord',
    'firefighter (npc)', 'santa', 'apartment', 'haunted house residential',
  ]);

  // Remove NPC roles from candidates
  for (const role of NPC_ROLES) {
    candidates.delete(role);
  }

  // Inject wiki registry entries that aren't already in candidates
  let injected = 0;
  for (const [term, info] of Object.entries(WIKI_REGISTRY)) {
    const key = term.toLowerCase();
    if (!candidates.has(key)) {
      candidates.set(key, {
        term,
        category: info.category,
        source: `wiki-registry (${info.pack})`,
        occurrences: 1,
        sampleContext: `Official Sims 4 ${info.category} from pack ${info.pack}`,
      });
      injected++;
    }
  }
  console.log(`  Injected ${injected} additional terms from wiki registry.`);

  // 3. Write CSV
  const sortedCandidates = [...candidates.values()].sort(
    (a, b) => b.occurrences - a.occurrences
  );

  const csvLines = [
    'term,category,occurrences,source,sample_context',
    ...sortedCandidates.map(
      (c) =>
        `"${c.term}","${c.category}",${c.occurrences},"${c.source}","${c.sampleContext.replace(/"/g, '""')}"`
    ),
  ];

  fs.writeFileSync(outputPath, csvLines.join('\n'), 'utf-8');

  console.log('');
  console.log('=== Results ===');
  console.log(`  Candidates found: ${sortedCandidates.length}`);
  console.log(`  Written to: ${outputPath}`);
  console.log('');
  console.log('  Top 10:');
  for (const c of sortedCandidates.slice(0, 10)) {
    console.log(`    ${c.term} (${c.category}, ${c.occurrences}x)`);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
