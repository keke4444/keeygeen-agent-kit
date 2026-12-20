---
name: ctf-vision
description: CTF 视觉处理 skill。仅在题目出现验证码、图片、截图、二维码、动态图、视频、逐帧线索或必须理解画面的证据时使用。优先运行 ddddocr、图像预处理、视频抽帧等本地确定性流程；只有本地结果不足、互相矛盾或需要语义理解时，才委派 vision 子代理调用独立多模态模型。
---

# CTF Vision

本 skill 只处理视觉输入，不代替 Web、Misc、Forensics 或 Reverse 主线。目标仍是沿当前线索尽快拿到 flag。

## 决策顺序

1. 先用 `file`、`identify`、`exiftool`、`ffprobe` 判断真实格式、尺寸、帧数、时长和元数据。
2. 图片仍要先完成结构、隐写、附加数据、二维码等确定性检查；视觉模型只理解可见画面。
3. 普通文字或验证码先运行本 skill 的 `captcha_ocr.py`，不要先调用视觉模型。
4. 极验 v4 只有在网络请求中确认 `captcha_id`、`risk_type` 和 `gcaptcha4.geevisit.com` 后才运行 `geetest_v4.py`。
5. 视频先用 `ffprobe` 枚举全部流；存在音轨时加载 `ctf-audio` 跑音频基线，再根据题面和证据决定音频、低成本抽帧或二者并行。
6. 只有题面或当前证据指向画面时才运行 `scan_video_frames.py`，从 OCR 报告、场景变化帧和联系表中筛选少量关键帧。
7. 本地结果不足、候选矛盾或必须理解画面语义时，才把明确图片路径委派给 `vision` 子代理。

## 普通图片与验证码

```bash
python3 .claude/skills/ctf-vision/scripts/captcha_ocr.py captcha.png
python3 .claude/skills/ctf-vision/scripts/captcha_ocr.py captcha.png --mode detect
python3 .claude/skills/ctf-vision/scripts/captcha_ocr.py slider.png --mode slide --background background.png
```

- 分类模式会运行原图、灰度、反色、自动对比度和多阈值版本，并按重复次数排列候选。
- 每张验证码图片只对应当次会话中的一个答案。刷新或重新请求图片后必须重新识别，不能复用旧答案。
- Web 验证码必须保持同一个 Cookie/Session 完成“获取图片 → 识别 → 提交”；识别失败时重新获取一张再识别。
- OCR 输出中的 `flag{test}`、示例文字和程序参数不是当前题目的真实 flag，必须回到原始图片或目标响应验证。

## 极验 v4

```bash
python3 .claude/skills/ctf-vision/scripts/geetest_v4.py CAPTCHA_ID slide
python3 .claude/skills/ctf-vision/scripts/geetest_v4.py CAPTCHA_ID icon --proxy http://127.0.0.1:8080
```

- `GeekedTest` 只处理极验 v4，不用于普通字符验证码。
- 把返回的 `lot_number`、`pass_token`、`gen_time`、`captcha_output` 交回当前业务请求验证。
- 上游常量或协议变化导致失败时，记录工具失败并回到浏览器网络请求分析，不要围绕旧常量持续重试。

## 视频与逐帧题

```bash
ffprobe -v error -show_format -show_streams -of json video.mp4
python3 .claude/skills/ctf-vision/scripts/scan_video_frames.py video.mp4 --output vision_frames
python3 .claude/skills/ctf-vision/scripts/scan_video_frames.py video.mp4 --all-frames --max-frames 3000 --output all_frames
```

- 如果 `ffprobe` 显示音轨，先加载 `ctf-audio` 提取并检查频谱、波形和信号；不要默认把视频等同于逐帧题。
- 画面路线首轮使用定时采样加场景变化检测，查看 `report.json` 和 `contact_sheet.jpg`。
- 题名、描述或首轮结果明确提示逐帧时，再使用 `--all-frames`；不要默认把整段视频逐帧发给模型。
- 只把命中可疑文字、异常画面或关键时间点附近的少量帧交给 `vision` 子代理。

## 调用视觉子代理

父代理应给出明确图片路径和单一问题，例如：

```text
Task(subagent_type="vision", prompt="分析 vision_frames/frame_000123.jpg：逐字抄录中央文字，并指出无法确认的字符")
```

视觉子代理的输出只是观察结果。主攻手负责把结果与附件、当前实例和 flag 格式交叉验证，再决定是否提交。

## 输出要求

- 保留原图、预处理图、关键帧、联系表和 JSON 报告在当前题目目录。
- 记录实际文件路径、帧号或时间戳、OCR 候选、置信度和下一步验证动作。
- 一旦可见内容给出明确 flag 线索，立即沿线索提取和验证，不继续做无关的全图研究。
