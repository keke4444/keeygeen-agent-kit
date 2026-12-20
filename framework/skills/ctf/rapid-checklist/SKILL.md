---
name: rapid-checklist
description: 快速验证卡片。已知方向后加载，用于 advisor 给主攻手 1-3 个最短验证动作；覆盖 Web/PHP、Crypto、Misc/Jail、提权、实例重置和证据记录。
---

# Rapid Checklist

本 skill 只用于“已经知道方向后”的快速验证，不替代专项 skill。

## Flag First

加载本 skill 时，默认已经有关键线索。此时不要继续横向深挖，先沿线索追 flag：

1. 把线索转成最短 payload/命令/脚本。
2. 在当前实例执行或提交。
3. 从响应、返回文件、shell 输出或解密结果中提取 flag。
4. 只有该线索被证据证明暂时不能拿 flag，才记录 dead end 并 pivot。

## Advisor 输出格式

advisor 应给主攻手：

```text
结论：继续/切换到 <方向>
加载：Skill("<skill>")
动作：
1. <沿关键线索读/提取/提交 flag 的最短动作>
2. <同一线索的最小调整>
3. <失败后记录 dead end 并 pivot 的条件>
实例注意：哪些历史远端状态必须重新上传/重新验证
```

## Web/PHP 快速卡片

| 场景 | 先试 |
| --- | --- |
| 参数像文件路径 | `php://filter/read=convert.base64-encode/resource=index.php` |
| eval 有回显 | `echo 123; var_dump(scandir('/'));` |
| RCE 可用 | `cat /flag; cat /flag.txt; ls /` |
| 无回显 RCE | 写 `/var/www/html/x.txt` 再 HTTP 读取 |
| 正则无 `i` | 大小写绕过 |
| `preg_replace/str_replace` 删除关键词 | 双写：`flflagag`, `syssystemtem` |
| disable_functions | 检查 `putenv/error_log/Imagick/iconv/FFI/dl` |
| 上传 | 后缀/MIME/magic/.htaccess/.user.ini/二次渲染 |

## Crypto 快速卡片

| 场景 | 先试 |
| --- | --- |
| RSA `e=3` 明文短 | integer root |
| 共用 `n` 不同 `e` | common modulus |
| 多个接收者同明文 | Hastad CRT |
| `d` 小 | Wiener |
| p/q 相近 | Fermat |
| CBC 错误差异 | Padding Oracle |
| CTR/GCM nonce 重用 | keystream/认证风险 |
| 输出序列 | LCG/LFSR/MT19937 |

## Misc/Jail 快速卡片

| 场景 | 先试 |
| --- | --- |
| PNG CRC/尺寸异常 | 跑宽高修复脚本 |
| ZIP 尾部数据 | 提取 EOF 后数据并识别编码 |
| DTMF/电话提示 | 频谱/DTMF 优先 |
| Python Jail | builtins/subclasses/globals |
| Bash Jail 禁空格 | `${IFS}` / `$IFS$9` |
| 编码链 | base/hex/url/rot/xor，每层记录长度和字符集 |

## 提权快速卡片

拿到 shell 后如果普通 flag 读不到：

```bash
id; sudo -l
find / -perm -4000 -type f 2>/dev/null
getcap -r / 2>/dev/null
find / -writable -type d 2>/dev/null | head
cat /etc/crontab; ls -la /etc/cron* 2>/dev/null
```

若当前题是容器/极简环境，优先确认：

- `/readflag` 是否存在但 PHP 层 `file_exists` 不可见。
- `/bin/sh` 是否缺失。
- 能否写当前实例 tmp。
- payload 是否已在当前实例重新上传。

## Evidence 快速卡片

记录 finding 前先选等级：

- L1: idea only
- L2: observed
- L3: tested
- L4: confirmed/exploited

记录远端状态时必须写实例范围：

- `current_instance`: 当前 URL 已复现。
- `historical_instance`: 历史实例证据，仅供路线参考。
- `recreated_current`: 历史 payload 已在当前实例重新上传/验证。

禁止把 `historical_instance` 写成“当前已上传/已加载/已存在”。
