from Crypto.PublicKey import RSA
from Crypto.Cipher import PKCS1_OAEP


public = RSA.importKey(open('public.key').read())
n = public.n
e = public.e
print(n)
print(e)

