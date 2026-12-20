import re, ast, math
from pathlib import Path
from Crypto.Util.number import long_to_bytes
from sympy import integer_nthroot

s=Path('extracted/easy_crypto1/1.py').read_text()
def get(name):
    return ast.literal_eval(re.search(r'# '+name+r' = (.*)', s).group(1))
n=get('n'); c=get('c'); ns=get('ns'); cs=get('cs'); nn=get('nn'); qqq=get('qqq'); n1=get('n1'); n2=get('n2'); c1=get('c1'); c2=get('c2')

# q = next_prime(k*p + 38219), k is a 16-bit prime.
# For each k, p is extremely close to isqrt(n//k).
from sympy import primerange
p=q=None
for k in primerange(1<<15, 1<<16):
    base = math.isqrt(n//k)
    for off in range(-50, 51):
        candp = base + off
        if candp > 1 and n % candp == 0:
            p = candp; q = n//p
            print('k =', k, 'off =', off, 'gap =', q - k*p - 38219)
            break
    if p:
        break
assert p and q
phi=(p-1)*(q-1)
E1=pow(c, pow(65537,-1,phi), n)
print('E1 =', E1)

# Hastad broadcast e=89: E2^89 < product(ns) because E2 is 69 bits.
def crt(remainders, moduli):
    N=math.prod(moduli)
    x=0
    for a,m in zip(remainders, moduli):
        Mi=N//m
        x=(x + a*Mi*pow(Mi,-1,m)) % N
    return x
x=crt(cs, ns)
E2, exact = integer_nthroot(x, 89)
assert exact
print('E2 =', E2, 'bits', E2.bit_length())

P=math.gcd(n1,n2)
assert P > 1
Q1=n1//P; Q2=n2//P
print('gcd bits', P.bit_length())
phi1=(P-1)*(Q1-1)
m1=pow(c1, pow(E1,-1,phi1), n1)
flag=long_to_bytes(m1)
print('flag1 =', flag)
phi2=(P-1)*(Q2-1)
m2=pow(c2, pow(E2,-1,phi2), n2)
print('flag2 =', long_to_bytes(m2))
