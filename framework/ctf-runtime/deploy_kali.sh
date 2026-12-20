#!/usr/bin/env bash
# KeeYGeeN CTF Agent — Kali 裸机部署脚本（systemd，无 Docker）
# 用法: bash deploy_kali.sh            （需要 root；非 root 会自动 sudo 重跑）
# 可选环境变量: CTFAGENT_ROOT=数据根目录（默认 <项目>/data）
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_NAME="keeyserver"
DATA_DIR="${CTFAGENT_ROOT:-$PROJECT_DIR/data}"
ENV_FILE="$PROJECT_DIR/.env"

log()  { echo -e "\033[1;34m[deploy]\033[0m $*"; }
warn() { echo -e "\033[1;33m[deploy:warn]\033[0m $*"; }
die()  { echo -e "\033[1;31m[deploy:error]\033[0m $*" >&2; exit 1; }

# ── 0. root 检查 ──
if [[ "$(id -u)" != "0" ]]; then
  log "需要 root，自动 sudo 重跑（保留环境变量）…"
  exec sudo -E bash "$0" "$@"
fi

# ── 1. 系统依赖（CTF 工具箱）──
log "安装 CTF 工具箱系统依赖 (apt) …"
APT_PKGS="python3-venv file binutils pngcheck exiftool foremost binwalk steghide \
imagemagick zbar-tools nmap sqlmap gdb checksec radare2 tshark volatility3 \
john hashcat xxd unzip tar openssl bsdmainutils"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq $APT_PKGS || warn "部分包安装失败（zsteg/hexdump 等个别工具可单独补装）"

# zsteg 是 ruby gem（apt 无包）
if ! command -v zsteg >/dev/null 2>&1; then
  if command -v gem >/dev/null 2>&1; then
    log "安装 zsteg (gem) …"
    gem install zsteg --no-document 2>/dev/null || warn "zsteg 安装失败，不影响其余工具"
  else
    warn "未找到 ruby/gem，跳过 zsteg（需要时: gem install zsteg）"
  fi
fi

# ── 2. Python 虚拟环境 ──
log "创建 venv 并安装 Python 依赖 …"
command -v python3 >/dev/null || die "未找到 python3"
[[ -d "$PROJECT_DIR/.venv" ]] || python3 -m venv "$PROJECT_DIR/.venv"
"$PROJECT_DIR/.venv/bin/pip" install --upgrade pip -q
"$PROJECT_DIR/.venv/bin/pip" install -r "$PROJECT_DIR/requirements.txt" -q

# ── 3. .env（缺省项自动填充，不覆盖已有 LLM 密钥）──
log "准备 .env（保留已有配置）…"
[[ -f "$ENV_FILE" ]] || cp "$PROJECT_DIR/.env.example" "$ENV_FILE"

# 幂等写键：已有非空值则保留；为空或缺省则写入 value
set_env() {
  local key="$1" value="$2"
  python3 - "$ENV_FILE" "$key" "$value" <<'PY'
import sys
path, key, value = sys.argv[1], sys.argv[2], sys.argv[3]
out = []
found = False
for raw in open(path, encoding='utf-8').read().splitlines(keepends=True):
    if raw.startswith(key + '='):
        cur = raw[len(key) + 1:].strip()
        out.append(f"{key}={value if not cur else cur}\n")
        found = True
    else:
        out.append(raw)
if not found:
    out.append(f"{key}={value}\n")
open(path, 'w', encoding='utf-8').write(''.join(out))
PY
}

# 强制覆盖项（Windows 拷贝来的 .env 路径/AUTH_MODE 对 Kali 无意义）
force_env() {
  local key="$1" value="$2"
  python3 - "$ENV_FILE" "$key" "$value" <<'PY'
import sys
path, key, value = sys.argv[1], sys.argv[2], sys.argv[3]
out, found = [], False
for raw in open(path, encoding='utf-8').read().splitlines(keepends=True):
    if raw.startswith(key + '='):
        out.append(f"{key}={value}\n")
        found = True
    else:
        out.append(raw)
if not found:
    out.append(f"{key}={value}\n")
open(path, 'w', encoding='utf-8').write(''.join(out))
PY
}

if [[ -z "$(sed -nE 's/^WORKBENCH_PASSWORD=(.*)$/\1/p' "$ENV_FILE" | head -1)" ]]; then
  PASSWORD="$(openssl rand -base64 18 | tr -d '/+=' | head -c 16)"
  set_env WORKBENCH_PASSWORD "$PASSWORD"
  log "已生成工作台密码: $PASSWORD   （请保存；之后可在 .env 修改并重启服务）"
fi
# 部署到网络必须开启登录保护
force_env AUTH_MODE session
force_env CTFAGENT_ROOT "$DATA_DIR"

# ── 4. 前端产物（dist 缺失时才构建）──
if [[ ! -f "$PROJECT_DIR/console/frontend/dist/index.html" ]]; then
  log "未找到前端 dist/，执行 npm 构建 …"
  command -v node >/dev/null || die "需要 Node.js 构建前端（apt install nodejs npm），或直接拷贝含 dist/ 的完整项目"
  (cd "$PROJECT_DIR/console/frontend" && npm install --no-audit --no-fund && npm run build)
else
  log "使用现有前端 dist/（浏览器工作台）"
fi

# ── 5. systemd 服务 ──
log "安装 systemd 服务 $SERVICE_NAME …"
sed "s|__PROJECT_DIR__|$PROJECT_DIR|g" "$PROJECT_DIR/keeyserver.service" > "/etc/systemd/system/$SERVICE_NAME.service"
systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME" >/dev/null 2>&1
sleep 2
if systemctl is-active --quiet "$SERVICE_NAME"; then
  log "服务运行中"
else
  warn "服务未启动，请检查: journalctl -u $SERVICE_NAME -n 50 --no-pager"
fi

# ── 6. 结果 ──
IP="$(hostname -I 2>/dev/null | awk '{print $1}')" || IP="<kali-ip>"
PASS="$(sed -nE 's/^WORKBENCH_PASSWORD=(.*)$/\1/p' "$ENV_FILE" | head -1)"
log "部署完成"
echo ""
echo "  ─────────────────────────────────────────────────"
echo "   Windows 浏览器访问:  http://${IP}:8000"
echo "   工作台密码:          ${PASS:-<见 .env WORKBENCH_PASSWORD>}"
echo "   查看日志:            journalctl -u $SERVICE_NAME -f"
echo "   重启服务:            systemctl restart $SERVICE_NAME"
echo "  ─────────────────────────────────────────────────"
