import fs from 'fs/promises';
import path from 'path';

export type EaUnlockerDlc = {
  index: number;
  name: string;
  iid: string;
  etg: string;
  packCode: string | null;
};

export async function parseEaDlcUnlockerConfig(): Promise<EaUnlockerDlc[]> {
  try {
    const configPath = path.join(process.cwd(), 'g_The Sims 4.ini');
    const content = await fs.readFile(configPath, 'utf8');

    const regex = /NAM(\d+)=(.+)\r?\nIID\1=(.+)\r?\nETG\1=(.+)/g;
    let match;
    const packs: EaUnlockerDlc[] = [];

    while ((match = regex.exec(content)) !== null) {
      const index = parseInt(match[1], 10);
      const name = match[2].trim();
      const iid = match[3].trim();
      const etg = match[4].trim();

      let packCode: string | null = null;

      // Attempt to extract known pack prefixes: EP, SP, GP, FP, EC
      const codeMatch = etg.match(/(EP|SP|GP|FP|EC)(\d{2})/i);
      if (codeMatch) {
        packCode = `${codeMatch[1].toUpperCase()}${codeMatch[2]}`;
      } else if (etg.includes('LifeOfTheParty')) {
        packCode = 'EC01';
      } else if (etg.includes('UpAllNight')) {
        packCode = 'EC02';
      } else if (etg.includes('Sims4HolidayObjectsBundle')) {
        packCode = 'FP01';
      } else if (etg.includes('GreatOutdoors')) {
        packCode = 'GP01';
      } else if (etg.includes('ExpansionPack1')) {
        packCode = 'EP01';
      } else if (etg.includes('GetTogether')) {
        packCode = 'EP02';
      }

      packs.push({
        index,
        name,
        iid,
        etg,
        packCode,
      });
    }

    return packs;
  } catch {
    // If file doesn't exist or cannot be read, return empty
    return [];
  }
}
