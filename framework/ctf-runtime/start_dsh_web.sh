#!/usr/bin/env bash
# KeeYGeeN dsh web 一键启动（含局域网转发 3081）
# 用法: bash /home/kali/keeygcn/start_dsh_web.sh
# 访问: http://192.168.236.130:3081  (VM 本机: http://127.0.0.1:3080)
set -u

DSH=/home/kali/keeygcn/dsh-app/node_modules/.bin/dsh
PATCH=/home/kali/keeygcn/ctf.cordis.yml
ENVF=/home/kali/keeygcn/.env
VM_IP=192.168.236.130

echo "[1/3] 清理旧进程..."
pkill -9 -f 'dsh web' 2>/dev/null || true
pkill -9 -f fw_3081.py 2>/dev/null || true
sleep 2

echo "[2/3] 启动 dsh web (127.0.0.1:3080) + 转发器 (0.0.0.0:3081)..."
export DEEPSEEK_API_KEY=$(grep -E '^DEEPSEEK_API_KEY=' $ENVF | cut -d= -f2-)
export DEEPSEEK_BASE_URL=$(grep -E '^DEEPSEEK_BASE_URL=' $ENVF | cut -d= -f2-)
export DEEPSEEK_MODEL=$(grep -E '^DEEPSEEK_MODEL=' $ENVF | cut -d= -f2-)
cp /home/kali/keeygcn/fw_3081.py /tmp/fw_3081.py
cd /home/kali
setsid nohup $DSH web --patch $PATCH \
  --trusted-host $VM_IP:3080 --trusted-host $VM_IP:3081 \
  > /tmp/dsh_web.log 2>&1 < /dev/null &
setsid nohup /usr/bin/python3 /tmp/fw_3081.py > /tmp/fw_3081.log 2>&1 < /dev/null &
sleep 5

echo "[3/3] 检查监听..."
ss -ltnp 2>/dev/null | grep -E ':3080|:3081' || echo "WARN: 未检测到监听，查看 /tmp/dsh_web.log"
echo "完成。Windows 浏览器打开: http://$VM_IP:3081"
