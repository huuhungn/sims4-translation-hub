"""Extract per-string game context (which tuning and field use a string key) from the game's own packages.

Reads every Simulation*Build*.package under a copy of the game folder: the combined tuning resource
(all XML tuning of that pack, deduplicated into shared <g> nodes referenced by <r x=..>) and catalog
objects (COBJ, name and description keys). Keys still without a context are then looked up in the
Build/Buy and CAS catalog resources of Simulation*Build and Client*Build packages (CATALOG_TEXT_TYPES).
Writes one JSON line per string key:
  {"key": "0x1234ABCD", "contexts": [{"pack": "EP01", "kind": "tuning", "class": "Buff",
   "type": "buff", "name": "buff_Happy", "field": "buff_name"}, ...], "gender_slots": [0], "gender_locales": ["FR"]}
gender_slots appear only when English has no {M0./F0.} branch for that slot but another locale does.

The game folder is read-only input (the installed game works; nothing is written there). Usage:
  python -I scripts/etl/extract_tuning_context.py <game folder> <out.jsonl> [--max-per-key 6]
"""
import argparse
import array
import collections
import json
import pathlib
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zlib

COMBINED_TUNING = 0x62E94D38
CATALOG_OBJECT = 0x319E4F1D
# Catalog resource types whose raw data holds the string keys of their own name, description or unlock hint
# at no fixed offset. Kept only where a control scan with random keys (2026-12-12, game 1.130) hit at most
# 2% as often as the real untranslated-context keys; CAS parts (034AEECB, 10%) and others stay out.
# Labels come from the English text of the keys found in each type.
CATALOG_TEXT_TYPES = {
    0x319E4F1D: 'Build/Buy object', 0x71BDB8A2: 'CAS styled outfit', 0x729F6C4F: 'lot or neighborhood',
    0xA680EA4B: 'neighborhood', 0xD65DAFF9: 'world', 0x74050B1F: 'Build/Buy room or set',
    0xD5F0F921: 'wall pattern', 0xB4F762C9: 'floor pattern', 0x0418FE2A: 'fence', 0xEBCBB16C: 'terrain paint',
    0x1D6DF1CF: 'column', 0x1C1CF1F7: 'railing', 0xF1EDBD86: 'roof pattern', 0x91EDBD3E: 'roof shape',
    0x9A20CD1C: 'staircase', 0x2FAE983E: 'foundation', 0x07936CE0: 'pool or fountain shape',
    0x3F0C529A: 'spandrel', 0x99C07284: 'platform', 0xA057811C: 'frieze', 0x9151E6BC: 'half wall',
    0xFE33068E: 'half wall trim', 0x84C23219: 'trim', 0xA5DFFCF3: 'pool trim', 0xE7ADA79D: 'fountain trim',
    0x13CF0ED2: 'Build/Buy decoration', 0xFF56010C: 'Build/Buy item', 0x26AF8338: 'pet coat pattern',
    0x1427C109: 'terrain tool',
}
HEX_KEY = re.compile(r"^0x([0-9A-Fa-f]{1,8})$")


def read_index(f):
    """Yield (type, instance, offset, size, compression) for every live resource of a DBPF 2.1 package."""
    head = f.read(96)
    if head[:4] != b'DBPF' or struct.unpack_from('<II', head, 4) != (2, 1):
        raise ValueError('not a DBPF 2.1 package')
    count, pos_low = struct.unpack_from('<II', head, 36)
    pos_high = struct.unpack_from('<I', head, 64)[0]
    f.seek(pos_high or pos_low)
    flags = struct.unpack('<I', f.read(4))[0]
    const = [struct.unpack('<I', f.read(4))[0] if flags & bit else None for bit in (1, 2, 4)]
    for _ in range(count):
        typ, _group, inst_ex = (c if c is not None else struct.unpack('<I', f.read(4))[0] for c in const)
        inst, pos, size, _usize = struct.unpack('<IIII', f.read(16))
        comp = struct.unpack('<HH', f.read(4))[0] if size & 0x80000000 else 0
        if comp == 0xFFE0:  # deleted entry
            continue
        yield typ, inst_ex << 32 | inst, pos, size & 0x7FFFFFFF, comp


def read_resource(f, pos, size, comp):
    f.seek(pos)
    raw = f.read(size)
    if comp == 0:
        return raw
    if comp == 0x5A42:
        return zlib.decompress(raw)
    if comp in (0xFFFF, 0xFFFE):
        return refpack(raw)
    return None


def refpack(b):
    """Decompress EA RefPack (QFS), used by most string tables."""
    if b[1] != 0xFB:
        raise ValueError('not RefPack data')
    width = 4 if b[0] & 0x80 else 3
    size = int.from_bytes(b[2:2 + width], 'big')
    i = 2 + width
    out = bytearray()
    while i < len(b) and len(out) < size:
        c0 = b[i]
        if c0 <= 0x7F:
            c1 = b[i + 1]; i += 2
            plain, n, off = c0 & 3, ((c0 & 0x1C) >> 2) + 3, ((c0 & 0x60) << 3) + c1
        elif c0 <= 0xBF:
            c1, c2 = b[i + 1], b[i + 2]; i += 3
            plain, n, off = c1 >> 6, (c0 & 0x3F) + 4, ((c1 & 0x3F) << 8) + c2
        elif c0 <= 0xDF:
            c1, c2, c3 = b[i + 1], b[i + 2], b[i + 3]; i += 4
            plain, n, off = c0 & 3, ((c0 & 0x0C) << 6) + c3 + 5, ((c0 & 0x10) << 12) + (c1 << 8) + c2
        else:
            i += 1
            plain, n, off = (((c0 & 0x1F) << 2) + 4 if c0 <= 0xFB else c0 & 3), 0, 0
        out += b[i:i + plain]
        i += plain
        for _ in range(n):  # byte by byte: the copy may overlap its own output
            out.append(out[-1 - off])
    return bytes(out)


def tuning_hits(xml_bytes):
    """Return [(key, class, type, name, field)] for every hex string key in a combined tuning resource."""
    root = ET.fromstring(xml_bytes)
    shared = {}
    instances = []
    for child in root:
        if child.tag == 'g':
            for node in child:
                shared[node.get('x')] = node
        elif child.tag == 'R':
            instances.extend(child)

    memo = {}

    def walk(el, names, out, depth=0):
        """Append (key, names) for el; shared nodes are memoised relative to their own position."""
        if depth > 200:
            return
        n = el.get('n')
        here = names + [n] if n else names
        if el.tag == 'r':
            x = el.get('x')
            target = shared.get(x)
            if target is None:
                return
            if x not in memo:
                memo[x] = []  # guards against reference cycles
                rel = []
                walk_children_or_leaf(target, [], rel, depth + 1)
                memo[x] = rel
            out.extend((key, here + rel_names) for key, rel_names in memo[x])
            return
        walk_children_or_leaf(el, here, out, depth)

    def walk_children_or_leaf(el, here, out, depth):
        if el.tag == 'r':
            walk(el, here, out, depth + 1)
            return
        if len(el) == 0:
            m = HEX_KEY.match((el.text or '').strip())
            if m:
                out.append((int(m.group(1), 16), here))
            return
        for c in el:
            walk(c, here, out, depth + 1)

    hits = []
    for inst in instances:
        found = []
        for c in inst:
            walk(c, [], found)
        for key, names in found:
            field = '/'.join(names[-2:]) if names else '?'
            hits.append((key, inst.get('c', ''), inst.get('i', ''), inst.get('n', ''), field))
    return hits


SIMDATA = 0x545AC67A
LOC_KEY = 20  # SimData column data type: LocalizationKey (uint32 string key)
NULL_OFF = -0x80000000


def simdata_hits(b):
    """Return [(key, schema, table, column)] for every LocalizationKey cell of a SimData ('DATA') blob.

    Offsets in SimData are relative to the field that holds them; 0x80000000 means null.
    """
    def rel(pos):
        v = struct.unpack_from('<i', b, pos)[0]
        return None if v == NULL_OFF else pos + v

    def cstr(pos):
        if pos is None:
            return ''
        end = b.find(b'\0', pos)
        return b[pos:end].decode('utf-8', 'replace')

    if b[:4] != b'DATA':
        return []
    tbl_pos, n_tables, sch_pos, n_schemas = rel(8), *struct.unpack_from('<i', b, 12), rel(16), struct.unpack_from('<i', b, 20)[0]
    schemas = {}
    for i in range(n_schemas):
        p = sch_pos + i * 24
        name = cstr(rel(p))
        col_pos = rel(p + 16)
        n_cols = struct.unpack_from('<I', b, p + 20)[0]
        cols = []
        for j in range(n_cols if col_pos is not None else 0):
            c = col_pos + j * 20
            dtype = struct.unpack_from('<H', b, c + 8)[0]
            if dtype == LOC_KEY:
                cols.append((cstr(rel(c)), struct.unpack_from('<I', b, c + 12)[0]))
        schemas[p] = (name, cols)
    hits = []
    for i in range(n_tables):
        p = tbl_pos + i * 28
        tname = cstr(rel(p))
        spos = rel(p + 8)
        dtype, row_size = struct.unpack_from('<II', b, p + 12)
        row_pos = rel(p + 20)
        rows = struct.unpack_from('<I', b, p + 24)[0]
        if row_pos is None:
            continue
        if spos is None:
            if dtype == LOC_KEY:  # a bare list of string keys, e.g. a tuple of tooltips
                hits.extend((struct.unpack_from('<I', b, row_pos + r * 4)[0], '', tname, '[]') for r in range(rows))
            continue
        sname, cols = schemas.get(spos, ('', []))
        for r in range(rows):
            base = row_pos + r * row_size
            for cname, off in cols:
                hits.append((struct.unpack_from('<I', b, base + off)[0], sname, tname, cname))
    return hits


STBL = 0x220557DA
GENDER_BRANCH = re.compile(r'\{[MF](\d+)\.')
HINT_LOCALES = ('FRE_FR', 'SPA_ES', 'GER_DE', 'ITA_IT', 'POR_BR', 'POL_PL', 'RUS_RU')


def stbl_entries(b):
    """Yield (key, text) from an STBL v5 resource."""
    if b[:4] != b'STBL':
        return
    count = struct.unpack_from('<Q', b, 7)[0]
    pos = 21
    for _ in range(count):
        key, _flags, length = struct.unpack_from('<IBH', b, pos)
        pos += 7
        yield key, b[pos:pos + length].decode('utf-8', 'replace')
        pos += length


def locale_slots(root, locale):
    """Return {key: gender slots used} for every string of one locale's STBLs."""
    out = {}
    for path in root.rglob(f'Strings_{locale}.package'):
        if any(p.lower() in ('delta_le', '__installer') for p in path.relative_to(root).parts):
            continue
        with open(path, 'rb') as f:
            for typ, _inst, pos, size, comp in list(read_index(f)):
                data = read_resource(f, pos, size, comp) if typ == STBL else None
                if data:
                    for key, text in stbl_entries(data):
                        slots = {int(n) for n in GENDER_BRANCH.findall(text)}
                        out[key] = out.get(key, set()) | slots
    return out


def catalog_text_keys(data, keys):
    """String keys from `keys` stored as 32-bit little-endian values anywhere in `data` (any byte alignment)."""
    assert array.array('I').itemsize == 4 and sys.byteorder == 'little', 'catalog_text_keys reads native uint32'
    found = set()
    for shift in range(4):
        n = (len(data) - shift) // 4
        if n > 0:
            found.update(keys.intersection(array.array('I', data[shift:shift + 4 * n])))
    return found


def gender_slots(root, english):
    """Return {key: (slots, locales)} where English has no {Mn./Fn.} branch for slot n but another locale does.

    Those strings usually refer to a Sim whose gender changes the wording, which Vietnamese may need too.
    """
    hints = {}
    for locale in HINT_LOCALES:
        for key, slots in locale_slots(root, locale).items():
            if key not in english:
                continue
            extra = slots - english[key]
            if extra:
                old_slots, old_locales = hints.get(key, (set(), []))
                hints[key] = (old_slots | extra, old_locales + [locale])
    return hints


def pack_of(rel):
    parts = [p for p in rel.parts[:-1] if p.lower() not in ('delta', 'data', 'simulation', 'client')]
    return parts[0].upper() if parts else 'BG'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('game_root')
    ap.add_argument('out')
    ap.add_argument('--max-per-key', type=int, default=6)
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    root = pathlib.Path(a.game_root)
    ctx = collections.defaultdict(list)
    seen = collections.defaultdict(set)
    stats = collections.Counter()

    def add(key, item):
        sig = tuple(item.values())
        if sig in seen[key]:
            return
        seen[key].add(sig)
        if len(ctx[key]) < a.max_per_key:
            ctx[key].append(item)

    for path in sorted(root.rglob('Simulation*Build*.package')):
        rel = path.relative_to(root)
        if any(p.lower() == 'delta_le' for p in rel.parts):
            continue
        pack = pack_of(rel)
        stats['packages'] += 1
        with open(path, 'rb') as f:
            for typ, _inst, pos, size, comp in list(read_index(f)):
                if typ not in (COMBINED_TUNING, CATALOG_OBJECT, SIMDATA):
                    continue
                data = read_resource(f, pos, size, comp)
                if data is None:
                    stats['skipped_compression'] += 1
                    continue
                if data[:4] == b'DATA':  # SimData, also stored under the combined tuning type
                    for key, schema, table, column in simdata_hits(data):
                        if key:
                            stats['simdata_refs'] += 1
                            add(key, {'pack': pack, 'kind': 'simdata', 'class': schema, 'type': '', 'name': table, 'field': column})
                elif typ == COMBINED_TUNING:
                    for key, cls, ttype, name, field in tuning_hits(data):
                        stats['tuning_refs'] += 1
                        add(key, {'pack': pack, 'kind': 'tuning', 'class': cls, 'type': ttype, 'name': name, 'field': field})
                elif len(data) >= 16:
                    name_key, desc_key = struct.unpack_from('<II', data, 8)
                    for key, field in ((name_key, 'catalog_name'), (desc_key, 'catalog_description')):
                        if key:
                            stats['catalog_refs'] += 1
                            add(key, {'pack': pack, 'kind': 'catalog', 'class': 'CatalogObject', 'type': 'object', 'name': '', 'field': field})

    english = locale_slots(root, 'ENG_US')
    # Second pass: English keys no tuning, SimData or COBJ field names yet, looked up in catalog resources.
    missing = set(english) - set(ctx)
    # Real text belongs to one kind of entry (many colour swatches may share it); a value found across many
    # entry kinds is more likely a common 32-bit constant (1.0f, -1, flags). Game 1.130: no key spans > 2 kinds.
    max_kinds = 3
    hits = collections.defaultdict(set)
    for path in sorted([*root.rglob('Simulation*Build*.package'), *root.rglob('Client*Build*.package')]):
        rel = path.relative_to(root)
        if any(p.lower() in ('delta_le', '__installer') for p in rel.parts):
            continue
        pack = pack_of(rel)
        with open(path, 'rb') as f:
            for typ, _inst, pos, size, comp in sorted(read_index(f), key=lambda r: r[2]):
                label = CATALOG_TEXT_TYPES.get(typ)
                if not label:
                    continue
                data = read_resource(f, pos, size, comp)
                if data is None:
                    stats['catalog_text_skipped_compression'] += 1
                    continue
                for key in catalog_text_keys(data, missing):
                    hits[key].add((pack, label, typ, pos, str(rel)))
    for key, entries in hits.items():
        if len({e[2] for e in entries}) > max_kinds:
            stats['catalog_text_dropped_common'] += 1
            continue
        for pack, label, typ, _pos, _rel in sorted(entries, key=lambda e: (e[4], e[3])):
            stats['catalog_text_refs'] += 1
            add(key, {'pack': pack, 'kind': 'catalog', 'class': label, 'type': '%08X' % typ, 'name': '', 'field': 'catalog_text'})
    hints = gender_slots(root, english)
    stats['gender_hint_keys'] = len(hints)
    kind_order = {'tuning': 0, 'simdata': 1, 'catalog': 2}  # most specific first
    with open(a.out, 'w', encoding='utf-8') as out:
        for key in sorted(set(ctx) | set(hints)):
            rec = {'key': '0x%08X' % key, 'contexts': sorted(ctx.get(key, []), key=lambda c: kind_order[c['kind']])}
            if key in hints:
                rec['gender_slots'], rec['gender_locales'] = sorted(hints[key][0]), hints[key][1]
            out.write(json.dumps(rec, ensure_ascii=False) + '\n')
    stats['keys'] = len(set(ctx) | set(hints))
    print(json.dumps(stats))


if __name__ == '__main__':
    main()
