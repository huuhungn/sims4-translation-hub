import { XMLParser } from 'fast-xml-parser';

export interface ParsedDlcXml {
  fileName: string;
  instanceIds: string[];
  parserValidated: boolean;
}

const INSTANCE_ID_REGEX = /\b0x[0-9a-fA-F]{6,16}\b/g;

function normalizeInstanceId(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? `0x${trimmed.slice(2).toUpperCase()}`
    : `0x${trimmed.toUpperCase()}`;
}

export function parseDlcXml(fileName: string, xmlContent: string): ParsedDlcXml {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    trimValues: true,
  });

  let parserValidated = false;
  try {
    parser.parse(xmlContent);
    parserValidated = true;
  } catch {
    parserValidated = false;
  }

  const rawMatches = xmlContent.match(INSTANCE_ID_REGEX) ?? [];
  const instanceIds = [...new Set(rawMatches.map(normalizeInstanceId))];

  if (instanceIds.length === 0) {
    throw new Error(`No valid Sims 4 instance IDs were found in ${fileName}.`);
  }

  return {
    fileName,
    instanceIds,
    parserValidated,
  };
}
