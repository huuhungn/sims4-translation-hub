"""Checks for extract_tuning_context.py helpers: python -I scripts/etl/test_extract_tuning_context.py"""
import pathlib
import struct
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import extract_tuning_context as e  # noqa: E402

keys = {0xDEADBEEF, 0x12345678, 0x0BADF00D}
for offset in range(4):  # any byte alignment
    data = b'\x00' * offset + struct.pack('<I', 0xDEADBEEF) + b'\x00' * 3
    assert e.catalog_text_keys(data, keys) == {0xDEADBEEF}, offset
assert e.catalog_text_keys(struct.pack('>I', 0x12345678), keys) == set()  # big-endian is not a hit
assert e.catalog_text_keys(b'\xef\xbe\xad', keys) == set()  # shorter than 4 bytes
assert e.pack_of(pathlib.PurePosixPath('Data/Client/ClientFullBuild0.package')) == 'BG'
assert e.pack_of(pathlib.PurePosixPath('EP01/ClientFullBuild0.package')) == 'EP01'
assert e.pack_of(pathlib.PurePosixPath('Delta/EP01/ClientDeltaBuild0.package')) == 'EP01'
print('extract_tuning_context checks passed')
