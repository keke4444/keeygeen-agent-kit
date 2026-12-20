from pathlib import Path
import binascii
hex_data = '660a09e0e2e3cb0914150c38011f0542716e567a0020e4bfe6cd28302c75a03a32a2df2d992b0000cd5d20d266d4ffff0000000000000000000000000000'
b = bytes.fromhex(hex_data)
dec = bytes([x ^ 0x34 for x in b])
print('len', len(dec))
print('repr', repr(dec))
print('ascii-ish:', ''.join(chr(c) if 32 <= c < 127 else '.' for c in dec))
for n in range(1, len(dec)+1):
    s = dec[:n]
    if all(32 <= c < 127 for c in s):
        last=n
print('max printable prefix', last, repr(dec[:last]))