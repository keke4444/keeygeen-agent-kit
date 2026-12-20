import os, binascii
# 按需修改为当前题目的解包目录，默认使用脚本所在目录。
WORKDIR = os.environ.get('CTF_WORKDIR', os.path.dirname(os.path.abspath(__file__)))
os.chdir(WORKDIR)
from Crypto.PublicKey import RSA
from Crypto.Cipher import PKCS1_OAEP, AES
from Crypto.Util.Padding import unpad
priv_raw = open('extract/packet2','rb').read().replace(b'\\n', b'\n')
packet3 = bytes.fromhex(open('extract/packet3').read().strip())
packet1 = bytes.fromhex(open('extract/packet1').read().strip())
key = RSA.import_key(priv_raw)
aes_key = PKCS1_OAEP.new(key).decrypt(packet3)
pt = unpad(AES.new(aes_key, AES.MODE_ECB).decrypt(packet1), AES.block_size)
print('aes_key_hex=', aes_key.hex())
print('plaintext=', pt.decode(errors='replace'))
