import { XMLParser, XMLBuilder } from 'fast-xml-parser';
import { decodeSimsText, encodeSimsText } from '../text/textUtils';
import { toHexInstanceId } from './instance-key';

type TextStringDefinition = {
  '@_InstanceID': string;
  '@_TextString': string;
};

type StblXmlRoot = {
  StblData: {
    TextStringDefinitions: {
      TextStringDefinition: TextStringDefinition | TextStringDefinition[];
    };
  };
};

export function buildStblXml(rows: { key: string; text: string }[]): string {
  const definitions = rows.map((row) => ({
    '@_InstanceID': toHexInstanceId(row.key),
    '@_TextString': encodeSimsText(row.text),
  }));

  const builder = new XMLBuilder({
    format: true,
    indentBy: '  ',
    ignoreAttributes: false,
    suppressEmptyNode: true,
    processEntities: false,
  });

  const xmlObj: StblXmlRoot = {
    StblData: {
      TextStringDefinitions: {
        TextStringDefinition: definitions,
      },
    },
  };

  const xmlBody = builder.build(xmlObj) as string;
  return '<?xml version="1.0" encoding="utf-8"?>\n' + xmlBody;
}

export function parseStblXml(xmlText: string): { key: string; text: string }[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseAttributeValue: false,
    trimValues: true,
  });

  const parsed = parser.parse(xmlText) as StblXmlRoot;
  const defs = parsed?.StblData?.TextStringDefinitions?.TextStringDefinition;

  if (!defs) {
    throw new Error('Invalid STBL XML: missing <TextStringDefinitions> section.');
  }

  const entries = Array.isArray(defs) ? defs : [defs];
  return entries.map((entry) => ({
    key: String(entry['@_InstanceID'] ?? ''),
    text: decodeSimsText(String(entry['@_TextString'] ?? '')),
  }));
}
