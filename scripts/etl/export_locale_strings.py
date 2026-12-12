"""Export the non-English string tables of an installed The Sims 4 folder as dictionary upload records.

Writes one JSONL file per language ({"instance_id", "value", "pack", "lang"} per line) for
load-locale-strings.ts. These rows are the same-key, other-language references the AI context shows.
Delta packages override full builds; Delta_LE and __Installer are skipped. Reads the game folder only.

Usage: python -I scripts/etl/export_locale_strings.py <game folder> <out dir>
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from extract_tuning_context import STBL, pack_of, read_index, read_resource, stbl_entries  # noqa: E402

# Game locale code -> language name the hub stores (lib/sims-reference.ts). English comes from the hub's own import.
LANGUAGES = {
    'CHS_CN': 'ChineseSimplified', 'CHT_CN': 'ChineseTraditional', 'CZE_CZ': 'Czech', 'DAN_DK': 'Danish',
    'DUT_NL': 'Dutch', 'FIN_FI': 'Finnish', 'FRE_FR': 'French', 'GER_DE': 'German', 'ITA_IT': 'Italian',
    'JPN_JP': 'Japanese', 'KOR_KR': 'Korean', 'NOR_NO': 'Norwegian', 'POL_PL': 'Polish', 'POR_BR': 'Portuguese',
    'RUS_RU': 'Russian', 'SPA_ES': 'Spanish', 'SWE_SE': 'Swedish',
}


def is_delta(root, path):
    return any(x.lower() == 'delta' for x in path.relative_to(root).parts)


def locale_rows(root, locale):
    """{(pack, key): text} for one locale; delta packages override full builds."""
    rows = {}
    paths = [p for p in root.rglob(f'Strings_{locale}.package')
             if not any(x.lower() in ('delta_le', '__installer') for x in p.relative_to(root).parts)]
    for path in sorted(paths, key=lambda p: (is_delta(root, p), str(p))):
        pack = pack_of(path.relative_to(root))
        pack = 'BASE_GAME' if pack == 'BG' else pack
        with open(path, 'rb') as f:
            for typ, _inst, pos, size, comp in list(read_index(f)):
                data = read_resource(f, pos, size, comp) if typ == STBL else None
                for key, text in stbl_entries(data) if data else ():
                    if text.strip():
                        rows[(pack, key)] = text
    return rows


def main():
    root, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    for locale, lang in LANGUAGES.items():
        rows = locale_rows(root, locale)
        with open(out / f'{lang}.jsonl', 'w', encoding='utf-8', newline='\n') as f:
            for (pack, key), text in sorted(rows.items()):
                f.write(json.dumps({'instance_id': f'0x{key:08X}', 'value': text, 'pack': pack, 'lang': lang},
                                   ensure_ascii=False) + '\n')
        print(lang, len(rows), flush=True)


if __name__ == '__main__':
    main()
