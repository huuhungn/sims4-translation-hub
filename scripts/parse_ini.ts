import fs from 'fs';
import path from 'path';
import { PACK_TAG_BY_NAME } from '../lib/sims-reference';

const content = fs.readFileSync(path.join(process.cwd(), 'g_The Sims 4.ini'), 'utf8');

const regex = /NAM(\d+)=(.+)\r?\nIID\1=(.+)\r?\nETG\1=(.+)/g;
let match;
const iniPacks = [];

while ((match = regex.exec(content)) !== null) {
  const index = match[1];
  const name = match[2].trim();
  const iid = match[3].trim();
  const etg = match[4].trim();

  iniPacks.push({ index, name, iid, etg });
}

// Build a reverse mapping from names to tags
const normalizedToTag: Record<string, string> = {};
for (const [name, tag] of Object.entries(PACK_TAG_BY_NAME)) {
  const cleanName = name.replace(/^(EP|SP|GP|EC|FP|BASE_GAME)\d*\s*-\s*/, '').trim().toLowerCase();
  normalizedToTag[cleanName] = tag;
}

const unmapped = [];
for (const pack of iniPacks) {
  let cleanName = pack.name.replace(/^The Sims[™®]? 4\s*/i, '').trim().toLowerCase();
  // remove "(normal)", "(preorder)", etc
  cleanName = cleanName.replace(/\s*\([^)]+\)$/, '').trim();

  const tag = normalizedToTag[cleanName];

  if (!tag) {
     unmapped.push({ name: pack.name, cleanName, etg: pack.etg });
  }
}

console.log('Total unmapped from INI:', unmapped.length);
console.log(unmapped);
