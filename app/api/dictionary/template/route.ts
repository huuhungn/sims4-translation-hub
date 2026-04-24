import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import {
  buildDictionaryTemplateCsv,
  buildDictionaryTemplateRows,
} from '@/lib/dictionary-import';
import { LOCALE_OPTIONS, PACK_OPTIONS } from '@/lib/sims-reference';

export const dynamic = 'force-dynamic';

async function buildWorkbookBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('DictionaryTemplate');
  const referenceSheet = workbook.addWorksheet('ReferenceData');

  sheet.columns = [
    { header: 'Key', key: 'Key', width: 18 },
    { header: 'Value', key: 'Value', width: 38 },
    { header: 'Locale', key: 'Locale', width: 24 },
    { header: 'Pack', key: 'Pack', width: 18 },
  ];
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  for (const row of buildDictionaryTemplateRows()) {
    sheet.addRow(row);
  }

  referenceSheet.getCell('A1').value = 'Locale';
  LOCALE_OPTIONS.forEach((option, index) => {
    referenceSheet.getCell(`A${index + 2}`).value = option.name;
  });

  referenceSheet.getCell('B1').value = 'Pack';
  PACK_OPTIONS.forEach((option, index) => {
    referenceSheet.getCell(`B${index + 2}`).value = option.tag;
  });
  referenceSheet.state = 'hidden';

  const localeRange = `'ReferenceData'!$A$2:$A$${LOCALE_OPTIONS.length + 1}`;
  const packRange = `'ReferenceData'!$B$2:$B$${PACK_OPTIONS.length + 1}`;

  for (let row = 2; row <= 500; row += 1) {
    sheet.getCell(`C${row}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [localeRange],
      showErrorMessage: true,
      errorTitle: 'Invalid Locale',
      error: 'Please select a locale from the dropdown list.',
    };
    sheet.getCell(`D${row}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [packRange],
      showErrorMessage: true,
      errorTitle: 'Invalid Pack',
      error: 'Please select a pack tag from the dropdown list.',
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

export async function GET(request: NextRequest) {
  const format = request.nextUrl.searchParams.get('format')?.trim().toLowerCase() ?? 'xlsx';

  if (format === 'csv') {
    return new NextResponse(buildDictionaryTemplateCsv(), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="dictionary_template.csv"',
      },
    });
  }

  const buffer = await buildWorkbookBuffer();
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="dictionary_template.xlsx"',
    },
  });
}
