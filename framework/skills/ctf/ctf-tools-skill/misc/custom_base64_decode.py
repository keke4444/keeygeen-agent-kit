import base64   
import string       #导入所需的模块
a = "mTyqm7wjODkrNLcWl0eqO8K8gc1BPk1GNLgUpI=="          #加密后的值
string1 = "AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRrSsTtUuVvWwXxYyZz0987654321/+"    #自定义的Base64编码
string2 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"    #标准的Base64编码
b=a.translate(str.maketrans(string1,string2))
 #利用密码表还原成正常base64编码后的字符串
print(base64.b64decode(b))      #base64解码
