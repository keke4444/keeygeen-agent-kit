# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: crypto_Cry_02.Lunar_LCG_月面伪随机
# Source: poc_20260523_101506.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, recover
# Curated at: 2026-05-29T16:40:44+08:00
# Digest: f903aecb233e

from math import gcd
m = 170141183460469231731687303715884105727
states = [
    48077378362307815584689819960136019875,
    100310108693164117002347749113390493183,
    145646689101109657050476193569066602802,
    63949818470656288394594660187785964270,
    46314465195318558087862397882705709486,
    103138436636073932218183299598776830813,
]
ct = bytes.fromhex('39fe07de62fdc9bf74bbbcbd7e202386ca9e40451b46c74968e30fff138a95')
# recover a,c
num = (states[2] - states[1]) % m
den = (states[1] - states[0]) % m
print('gcd(den,m)=', gcd(den,m))
a = num * pow(den, -1, m) % m
c = (states[1] - a * states[0]) % m
print('a =', a)
print('c =', c)
print('verify =', all((a*states[i]+c)%m == states[i+1] for i in range(len(states)-1)))
# decrypt assuming encryption starts after last leak
s = states[-1]
ks=[]
pt=bytearray()
for b in ct:
    s = (a*s + c) % m
    k = s & 0xff
    ks.append(k)
    pt.append(b ^ k)
print('keystream_hex =', bytes(ks).hex())
print('plaintext =', bytes(pt))
print(bytes(pt).decode(errors='replace'))