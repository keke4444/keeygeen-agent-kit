from pathlib import Path
import numpy as np
from PIL import Image, ImageOps

def average_images(count: int, invert: bool = True, mirror: bool = False) -> None:
    """
    对多张图片进行叠加平均处理
    
    参数:
        count: 要处理的图片数量 (1.png/jpg, 2.png/jpg, ... count.png/jpg)
        invert: 是否对结果进行反相处理
        mirror: 是否对结果进行左右镜像
    """
    # 获取脚本所在目录
    base_dir = Path(__file__).resolve().parent
    
    # 收集图片 (支持 png 和 jpg)
    images = []
    for i in range(1, count + 1):
        # 尝试 png 和 jpg 两种格式
        img_path = None
        for ext in ["png", "jpg", "jpeg"]:
            test_path = base_dir / f"{i}.{ext}"
            if test_path.exists():
                img_path = test_path
                break
        
        if img_path is None:
            print(f"⚠️  警告: 未找到 {i}.png 或 {i}.jpg")
            continue
        
        img = Image.open(img_path).convert("RGB")
        images.append(np.array(img, dtype=np.uint8))
        print(f"✓ 已加载: {img_path.name}")
    
    if len(images) == 0:
        print("❌ 错误: 没有找到任何图片!")
        return
    
    if len(images) < count:
        print(f"⚠️  警告: 期望 {count} 张，实际找到 {len(images)} 张")
    
    # 计算像素平均值
    print(f"\n正在计算 {len(images)} 张图片的均值...")
    mean_img = np.mean(np.stack(images, axis=0), axis=0).astype(np.uint8)
    mean_pil = Image.fromarray(mean_img, mode="RGB")
    
    # 保存原始均值图
    mean_pil.save(base_dir / "mean.png")
    print("✓ 已保存: mean.png")
    
    # 反相处理
    if invert:
        inv = ImageOps.invert(mean_pil)
        inv.save(base_dir / "mean_inv.png")
        print("✓ 已保存: mean_inv.png (反相)")
        
        # 左右镜像
        if mirror:
            mirrored = ImageOps.mirror(inv)
            mirrored.save(base_dir / "mean_inv_mirror.png")
            print("✓ 已保存: mean_inv_mirror.png (反相 + 镜像)")
    else:
        # 只镜像不反相
        if mirror:
            mirrored = ImageOps.mirror(mean_pil)
            mirrored.save(base_dir / "mean_mirror.png")
            print("✓ 已保存: mean_mirror.png (镜像)")
    
    print(f"\n✅ 处理完成! 结果保存在: {base_dir}")


if __name__ == "__main__":
    # ========== 配置区域 ==========
    IMAGE_COUNT = 9      # 要处理的图片数量 (1.png/jpg ~ 9.png/jpg)
    DO_INVERT = True     # 是否反相   True/False
    DO_MIRROR = True     # 是否左右镜像 True/False
    # ============================
    
    average_images(
        count=IMAGE_COUNT,
        invert=DO_INVERT,
        mirror=DO_MIRROR
    )