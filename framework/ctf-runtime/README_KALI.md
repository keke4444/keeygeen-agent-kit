# KeeYGeeN CTF Agent — Kali 部署指南（systemd，无 Docker）

把 Agent 部署到一台 Kali 虚拟机，然后用 **Windows 浏览器**通过网页工作台使用：
登录鉴权 + 任务队列 + 推理流 + 文件浏览 + CTF 工具箱，全部在浏览器里完成。
桌面 Wails 壳不受影响，两者共用同一前端。

---

## 一、拓扑

```
Windows（浏览器）                    Kali 虚拟机
┌───────────────┐   HTTP :8000    ┌────────────────────────────┐
│ 浏览器工作台   │ ──────────────> │ keeyserver.service (systemd)│
│ 登录页 + SPA   │                 │  ├─ FastAPI (uvicorn)       │
│               │                 │  ├─ 静态托管 console/frontend│
└───────────────┘                 │  └─ .venv 里跑 Agent 核心    │
                                  └────────────────────────────┘
```

## 二、VM 准备

1. 装好 Kali（任何最新版，默认带 Python3）。
2. **网络模式选“桥接”**（最简单）：Kali 拿到局域网 IP，Windows 直接 `http://<kali-ip>:8000`。
   - 如果只能用 NAT：在 VirtualBox/VMware 里做 **8000 端口转发**，用 `http://127.0.0.1:8000` 访问。
3. 把整个项目目录拷贝进 Kali，例如 `/home/kali/keeygcn`：
   ```bash
   scp -r /e/AI_XM/KeeYGeeNctfAgent kali@<kali-ip>:~/keeygcn
   ```
   （或共享文件夹 / U 盘。**含 `console/frontend/dist/` 就无需在 Kali 上装 Node**）

## 三、部署（一条命令）

```bash
cd ~/keeygcn
bash deploy_kali.sh
```

脚本会（root 自动 sudo）：

| 步骤 | 内容 |
|---|---|
| 1 | `apt install` CTF 工具箱：file / binwalk / foremost / exiftool / zsteg / steghide / imagemagick / zbar-tools / volatility3 / john / hashcat / nmap / sqlmap / gdb / radare2 / checksec / tshark … |
| 2 | 创建 `.venv` 并 `pip install -r requirements.txt` |
| 3 | 生成/补齐 `.env`：**自动生成随机 `WORKBENCH_PASSWORD`**，强制 `AUTH_MODE=session`，保留你原有的 LLM API Key |
| 4 | 前端：已有 `dist/` 直接用；缺失则 `npm run build` |
| 5 | 安装 `keeyserver.service` 并 `systemctl enable --now` |

结束会打印访问地址和密码，例如：

```
  Windows 浏览器访问:  http://192.168.1.20:8000
  工作台密码:          Xf3kPq9wLm2vTb8s
```

## 四、配置 LLM（必须）

Agent 解题要靠 LLM。部署脚本保留了 `.env` 里的密钥，若没有，编辑：

```bash
nano ~/keeygcn/.env
```

填好 `MAIN_LLM_PROVIDER` / `SILICONFLOW_BASE_URL` / `SILICONFLOW_API_KEY` / `SILICONFLOW_MODEL`（或其它 provider），然后：

```bash
systemctl restart keeyserver
```

## 五、使用

1. Windows 浏览器打开 `http://<kali-ip>:8000`。
2. 输入部署时打印的 `WORKBENCH_PASSWORD` 登录（12 小时滑动过期）。
3. 主界面即工作台：
   - **本地解题**：上传附件 → 生成题目 → 任务队列运行，右侧看实时推理流 / 黑板 / 结果 / WP；
   - **文件 tab**：浏览器里直接读题目目录里的附件/结果文件；
   - **CTF 工具箱**：直接在 Kali 上跑 `file` / `binwalk` / `strings` 等。
4. 顶栏 ⏻ 退出登录；会话 cookie 为 `SameSite=Lax` + HttpOnly。

## 六、常用运维

```bash
journalctl -u keeyserver -f          # 看日志
systemctl restart keeyserver         # 重启
systemctl stop keeyserver            # 停止
nano ~/keeygcn/.env                  # 改密码等，改完重启
```

修改密码：
```bash
sed -i 's/^WORKBENCH_PASSWORD=.*/WORKBENCH_PASSWORD=新密码/' ~/keeygcn/.env
systemctl restart keeyserver
```

## 七、安全说明

- 部署默认 **`AUTH_MODE=session` + 登录页**，密码比对恒时、cookie HttpOnly、非 GET 请求强制 `X-Requested-With` 头（CSRF 兜底）。
- 默认只从**局域网/桥接网段**可达。若暴露公网，务必加防火墙并建议套一层 HTTPS（反代 nginx/caddy）——明文密码和流量经公网存在被截获风险。
- 后端对模型接口做了 SSRF/内网地址白名单；上传解压做了路径穿越防护。但这不替代“公网慎重开”。
- 重启后登录态清空（session 存进程内），需重新登录，属预期行为。

## 八、故障排查

| 现象 | 处理 |
|---|---|
| 浏览器打不开 | `systemctl status keeyserver`、`journalctl -u keeyserver -n 50`；确认 Windows 能 ping 通 Kali，端口 8000 放行 |
| 登录一直失败 | 看 `.env` 的 `WORKBENCH_PASSWORD`；改完重启 |
| 事件流未连接横幅常驻 | 先登录；或 `systemctl restart keeyserver` |
| 工具箱某工具不可用 | `command -v <tool>` 在 Kali 上看是否安装；`deploy_kali.sh` 的 apt 列表遗漏时可 `apt install <tool>` 补装 |
| 忘密码 | `journalctl -u keeyserver` 找启动时打印的临时密码，或直接改 `.env` |

## 九、验收清单（部署后建议核对）

```bash
curl -i http://127.0.0.1:8000/api/state          # 未带 cookie → 401
curl -s -X POST http://127.0.0.1:8000/api/login -H 'Content-Type: application/json' \
     -H 'X-Requested-With: XMLHttpRequest' -d "{\"password\":\"<WORKBENCH_PASSWORD>\"}" \
     -c /tmp/k.cookies                            # → 200 + Set-Cookie keesess=...
curl -s -b /tmp/k.cookies http://127.0.0.1:8000/api/state   # 带 cookie → 200
curl -s -b /tmp/k.cookies http://127.0.0.1:8000/api/challenges  # 题目索引
```
