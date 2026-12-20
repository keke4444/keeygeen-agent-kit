---
name: ctf-audio
description: CTF 音频与媒体音轨分析 skill。用于 WAV/MP3/FLAC/OGG/AAC 等音频附件，以及 MP4/MKV/AVI/WebM 等视频或容器中的音轨、多音轨差分、频谱文字、波形编码、DTMF、Morse、FSK、SSTV、WAV LSB、音频隐写和异常元数据。先用容器内确定性工具提取与解码，再把生成的频谱图或波形图交给视觉流程。
---

# CTF Audio

目标是从声音、样本或媒体音轨中尽快提取 flag。不要因为附件扩展名是视频就默认逐帧分析；视频、MKV 和动画容器必须先用 `ffprobe` 枚举全部流。

## 最短流程

1. 对原文件运行基线脚本：

```bash
python3 .claude/skills/ctf-audio/scripts/audio_triage.py INPUT --output audio_triage
```

2. 先看 `audio_triage/summary.json`、`metadata/ffprobe.json`、每条音轨的 `spectrogram.png`、`waveform.png` 和 `decoders/`。
3. 将一次模糊 OCR、偶发字符或普通声道差异标为 `hypothesis`/`supported`；只有可复现的可读文字、二维码、稳定解码字符、异常声道载荷或确定隐写载荷达到 `key_lead` 后，才沿该证据优先提取 flag。同一链需要补频段、声道、参数或校验时可以继续追加实验。
4. 基线没有 `key_lead`，或者当前线索需要调制、倒放、变速、窄频带、多音轨差分等深度验证时，运行：

```bash
python3 .claude/skills/ctf-audio/scripts/audio_triage.py INPUT --output audio_deep --deep
```

## 默认基线

按文件结构和当前证据选择相关项目；不要求每道题机械执行全部工具。

- `file`、`xxd`、`strings`、`exiftool`、`binwalk`：真实格式、头部、尾随数据、标签、注释和内嵌文件。
- `ffprobe`：列出所有 video/audio/subtitle/data/attachment 流、编码、采样率、声道和时长。
- `ffmpeg`：把每条音轨分别无损解码为 PCM WAV；不要只取默认音轨。
- `sox`：生成全时长频谱、声道拆分、左右声道差分、音轨间差分、倒放和变速样本。
- `numpy`、`scipy`、`matplotlib`：统计振幅、RMS、静音、主频，并生成可审计波形图。
- `multimon-ng`：优先测试 DTMF 和 MORSE_CW；有通信音特征时再测试 AFSK/FSK/POCSAG。
- `minimodem`：测试 300、1200、2400 baud 和 RTTY；错误速率没有输出不代表没有 FSK。
- `steghide`：检查 WAV/AU 隐写和空密码；出现容器证据或密码线索后再用 `stegseek`，不要开局盲目跑大词表。
- `qsstv`：它在当前无桌面容器中是快速失败提示器。确认 SSTV 同步音后记录证据；只有存在 `DISPLAY` 时才运行 `qsstv.real`，不要让 GUI 命令卡住解题。

## 视频或多流容器

先检查所有流：

```bash
ffprobe -v error -show_format -show_streams -of json INPUT
ffmpeg -i INPUT -map 0:a:0 -vn -c:a pcm_s16le track0.wav
ffmpeg -i INPUT -map 0:a:1 -vn -c:a pcm_s16le track1.wav
```

- 每条音轨都单独生成频谱和解码结果。
- 两条音轨听起来相同或统计接近时，做 `track0 - track1` 差分后放大并重新生成频谱。
- 同一音轨为立体声时，分别检查左、右、`L+R` 和 `L-R`；隐藏数据常只存在于一个声道或相消差分中。
- 视频题先完成音轨基线，再决定是否加载 `ctf-vision` 抽帧；题面明确提示画面时可并行做低成本抽帧，但不要先跑全帧。

## 频谱与波形

频谱图通常比普通波形更重要。默认图模糊时重画高分辨率图并按时间或频段切片：

```bash
sox track.wav -n spectrogram -x 4000 -y 2050 -z 120 -o spec.png
sox track.wav band.wav sinc 5000-12000
sox band.wav -n spectrogram -x 4000 -y 2050 -z 120 -o band_spec.png
ffmpeg -i track.wav -lavfi showspectrumpic=s=3840x2160:legend=1:scale=log spectrum.png
```

- 同时检查可听频段、低频和 20 kHz 附近的高频，不要只看默认缩放。
- 波形中规则长短脉冲优先考虑 Morse、二进制或静音分段；频谱中的双频网格优先考虑 DTMF/自定义双音。
- 生成的频谱或波形先用 `zbarimg`、`tesseract` 做本地确定性识别；文字模糊或需要理解图形时再加载 `ctf-vision` 并委派 `vision` 子代理。

## 信号解码

先标准化为 22050 Hz、16-bit、mono，避免解码器静默失败：

```bash
sox INPUT normalized.wav rate 22050 channels 1 encoding signed-integer bits 16
multimon-ng -t wav -c -a DTMF normalized.wav
multimon-ng -t wav -c -a MORSE_CW normalized.wav
minimodem -r -8 -f normalized.wav 1200
minimodem -r -8 -f normalized.wav 300
minimodem -r -5 -f normalized.wav rtty
```

- DTMF 输出若是由 `#` 分隔的十进制数，继续尝试 ASCII 转换。
- FSK 无输出时，从频谱读取 mark/space 频率，再用 `minimodem -M MARK -S SPACE` 指定频率，并扫常见 baud。
- SSTV 题名常出现 Robot、Martin、Scottie 等模式名；SSTV 解出的图片仍需继续检查二维码、文字、元数据或图片隐写，不能把解码画面当作终点。
- 调制频率不符合标准表时，按时间窗做 FFT，聚类每窗主频，再根据题面构造映射；不要反复重跑标准 DTMF。

## 样本与隐写

- WAV 基线脚本会提取样本 bit 0；`--deep` 再提取 bit 1/2，并分别保留交错样本和单声道顺序。
- LSB 文件开头全为零时检查后续偏移，不要只看前几十字节。
- 比较 RIFF/WAV 声明长度与实际文件长度；检查 `data` chunk 后的尾随内容。
- `steghide info -p '' INPUT` 只证明是否像 steghide 容器；密码未知时优先从题面、元数据、音频可见文字和前一层载荷取密码。
- MP3Stego、DeepSound、相位隐藏和回声隐藏没有明显频谱痕迹。只有格式、头部、题面或统计证据指向这些方法时再进入对应专项，不要盲目遍历。

## 结果可信度

- 命令行参数、进程列表、脚本示例中的 `flag{test}` 不是当前题证据。
- Flag 候选必须能追溯到原媒体、提取音轨、频谱像素或解码器输出中的具体文件和偏移/时间段。
- 候选格式正确但缺少来源证据时只记录为待验证，不要停止分析。
- 一旦当前实例证据给出明确 flag，立即返回主攻手验证或提交。
