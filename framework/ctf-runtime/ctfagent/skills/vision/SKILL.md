---
name: vision
description: 视觉读图能力：配置 VISION_* 后，抠出的内嵌图会交给多模态模型逐字转录；图像来源的 hex flag 一律需≥2次独立读图确认。
tags:
  - image-reading
  - multimodal
  - embedded-jpeg
  - vision
---

# 视觉读图（Vision Reading）

模型能力是自带的：给 Agent 配了"眼睛"（`VISION_*` 指向多模态端点）后，它就能自己认字，而不是靠我们堆 OCR 规则。当前 VM 配置的视觉端点是 **Agnes `agnes-2.5-flash`**（OpenAI 兼容）。

## 配置（VM `.env`）

```bash
VISION_PROVIDER=openai
VISION_BASE_URL=https://apihub.agnes-ai.com/v1
VISION_API_KEY=sk-xxxx（key 只放 VM .env，绝不回显）
VISION_MODEL=agnes-2.5-flash
VISION_MAX_SIDE=4096
```

- 文档：https://wiki.agnes-ai.com/zh-Hans/docs/agnes-25-flash（模型名 `agnes-2.5-flash`）
- 注意：**`agnes-image-2.0-flash` 是图像生成/编辑模型，不是理解模型**，读不了图里的字。要读文字用 `agnes-2.5-flash`（或 `agnes-2.0-flash`，理解型）。
- 图片以 **base64 data URI** 传入 `messages[].content[].image_url.url`（实测 Agnes 接受 data URI，无需公网 URL）。

## 工作流

1. `extract_embedded_images` 抠出所有内嵌 JPEG（主图/Exif 缩略图/Photoshop 预览）并放大 → 循环自动把结果图交给 VisionReader 转录，注入 observation 的 `[视觉识别]` 块。
2. 转录来源记为 `vision` → 软校验对**图像来源的 hex flag 一律标可疑**（字体 0/8 陷阱：单次自信误读能伪装成干净 32-hex），要求 ≥2 个不同 step 读到同串才接受（`flag_verified=True`）。
3. **机械 0/8 核对（关键）**：软校验时若手头有预览图，循环自动跑 `verify_zero_eight`（像素中缝检测：0 中间行实心→两侧有墨；8 中间行镂空→单侧无墨）纠正 vision/OCR 的 0/8 误读，**纠正后的串**进入收敛计数。Agent 也可手动调工具 `verify_08_glyphs(path, candidate)` 核对。
4. 可疑时回喂重读指令：`extract_embedded_images` 用更高 scale（≥16）重抠 → 文件名带 scale，产生新路径 → 循环发起第二次独立转录 → 收敛。
5. 提交软闸门：`flag_verified=False` 的候选不提交。

## 实测结论（misc14 字体）

- 主图 900x150 是诱饵，真 flag 在 APP13:Photoshop 预览 412x24。
- Agnes 对同一预览读出 `ctfshow{ce528f767fc465b8787cdb936363e694}`，真值是 `ce520f767fc465b0787cdb936363e694`——**两个 0 被自信读成 8**（30/32 正确），其余全对。
- **Agnes 在此字体上 0/8 感知是坏的**：不同 scale、PNG 编码、字体陷阱提示词、单字形放大裁片，全部确定性地把 0 读成 8（含真实 0 字形）。**不要指望重读能修好它**——收敛可靠性由机械 `verify_zero_eight` 兜底，不是靠第二次视觉读图。
- 反过来说：单次视觉读图的 32-hex 即使"干净"，也**必须**二次读图确认。
- 若 vision 不可用，OCR（tesseract）兜底；该字体抗 OCR，OCR 输出乱码属预期，不能当作可靠读取。

## 排查

- 视觉调用返回 `(LLM 调用失败: ...)`：自动去图重试纯文本，进度不丢。
- 转录为空：检查 `VISION_*` 是否配齐、模型名是否为理解型、key 是否有效。
- 验证：`python deploy_vision_fix.py` 的 `== 5) 视觉直读` 一节会打印 vision 转录并断言软校验行为。
