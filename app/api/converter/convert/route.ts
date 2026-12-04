import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { XMLParser, XMLBuilder } from 'fast-xml-parser';
import { parseTabularArrayBuffer } from '@/lib/tabular-upload';
import { decodeSimsText, encodeSimsText } from '@/lib/textUtils';
import { preflightStblEntries } from '@/lib/stbl-preflight';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // 5 minutes for large files

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type ConvertDirection = 'excel-to-xml' | 'xml-to-excel';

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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fail(message: string, status = 400) {
  return NextResponse.json({ success: false, error: { message } }, { status });
}

/** Convert a decimal string or raw number to 0xHHHHHHHH hex */
function toHexInstanceId(value: string): string {
  const trimmed = value.trim();

  // Already hex — normalise to 0x + 8-char uppercase
  if (/^0x[0-9a-fA-F]+$/i.test(trimmed)) {
    return '0x' + trimmed.slice(2).toUpperCase().padStart(8, '0');
  }

  // Pure decimal number
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num >= 0 && num <= 0xFFFFFFFF) {
      return '0x' + (num >>> 0).toString(16).toUpperCase().padStart(8, '0');
    }
  }

  // Passthrough (arbitrary text key — keep as-is)
  return trimmed;
}

function buildStblXml(rows: { key: string; text: string }[]): string {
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

function parseStblXml(xmlText: string): { key: string; text: string }[] {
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

async function parseSpreadsheetBuffer(buffer: Buffer, filename: string): Promise<{ key: string; text: string }[]> {
  const extension = filename.split('.').pop()?.toLowerCase();
  if (extension === 'xls') {
    throw new Error('Legacy .xls files are not supported. Save the spreadsheet as .xlsx or .csv and upload again.');
  }

  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  const sheet = await parseTabularArrayBuffer({ buffer: arrayBuffer, filename });

  if (sheet.rows.length === 0) throw new Error('The uploaded file contains no data rows.');

  // Auto-detect column names
  const cols = sheet.headers;
  const keyCol = cols.find((c) => /^key$/i.test(c)) ?? cols[0];
  const textCol = cols.find((c) => /^(translated\s*text|text|value|translation)$/i.test(c)) ?? cols[1];

  if (!keyCol || !textCol) {
    throw new Error('Could not detect "Key" and "Translated Text" columns. Expected headers: Key, Translated Text.');
  }

  return sheet.rows
    .map((row) => ({
      key: String(row[keyCol] ?? '').trim(),
      text: String(row[textCol] ?? '').trim(),
    }))
    .filter((row) => row.key !== '');
}

async function buildExcelBuffer(rows: { key: string; text: string }[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Sims 4 Translation Hub';
  workbook.created = new Date();
  const worksheet = workbook.addWorksheet('Translations');

  worksheet.addRow(['Key', 'Translated Text']);
  for (const row of rows) {
    worksheet.addRow([row.key, row.text]);
  }

  worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  worksheet.getRow(1).font = { bold: true };
  worksheet.columns = [{ width: 16 }, { width: 60 }];

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// ---------------------------------------------------------------------------
// API Handler
// ---------------------------------------------------------------------------
export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const direction = (formData.get('direction') as ConvertDirection) ?? 'excel-to-xml';

    if (!file || !(file instanceof File)) {
      return fail('No file provided.');
    }

    if (file.size > 500 * 1024 * 1024) {
      return fail(`File is too large (${(file.size / 1024 / 1024).toFixed(0)} MB). Maximum is 500 MB.`);
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    if (direction === 'excel-to-xml') {
      const rows = await parseSpreadsheetBuffer(buffer, file.name);
      if (rows.length === 0) return fail('No valid rows found after parsing.');

      const xml = buildStblXml(rows);
      const preflight = preflightStblEntries(
        // Same key normalization as the XML, so decimal keys are not read as hex.
        rows.map((row) => ({ instanceId: toHexInstanceId(row.key), targetText: row.text }))
      );

      return new NextResponse(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="${file.name.replace(/\.[^.]+$/, '')}_stbl.xml"`,
          'X-Row-Count': String(rows.length),
          'X-Preflight-Error-Count': String(preflight.errorCount),
          'X-Preflight-Warning-Count': String(preflight.warningCount),
        },
      });
    }

    if (direction === 'xml-to-excel') {
      const xmlText = buffer.toString('utf-8');
      const rows = parseStblXml(xmlText);
      if (rows.length === 0) return fail('No TextStringDefinition entries found in the XML.');

      const xlsxBuffer = await buildExcelBuffer(rows);
      const blob = new Blob([new Uint8Array(xlsxBuffer)], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

      return new NextResponse(blob, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${file.name.replace(/\.[^.]+$/, '')}_converted.xlsx"`,
          'X-Row-Count': String(rows.length),
        },
      });
    }

    return fail(`Invalid direction: "${direction}". Expected "excel-to-xml" or "xml-to-excel".`);
  } catch (error) {
    console.error('[converter] Conversion failed:', error);
    const message = error instanceof Error ? error.message : 'Conversion failed.';
    return fail(message, 500);
  }
}
