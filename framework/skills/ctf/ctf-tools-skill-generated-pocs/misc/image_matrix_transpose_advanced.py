from PIL import Image
import numpy as np
#直接看最后
def divide(image_route, block_size):

    picture = Image.open(image_route)
    horizontal_span, vertical_span = picture.size
    
    # 确保图片尺寸是block_size的整数倍
    new_width = (horizontal_span // block_size) * block_size
    new_height = (vertical_span // block_size) * block_size
    
    if new_width != horizontal_span or new_height != vertical_span:
        picture = picture.crop((0, 0, new_width, new_height))
        print(f"图片尺寸调整为: {new_width}x{new_height} (原尺寸: {horizontal_span}x{vertical_span})")
    
    tiles = []
    # 遍历图片，按 block_size x block_size 的块分割
    for y_coordinate in range(0, new_height, block_size):
        for x_coordinate in range(0, new_width, block_size):
            tile = picture.crop((x_coordinate, y_coordinate, 
                               x_coordinate + block_size, y_coordinate + block_size))
            tiles.append(tile)
    
    return tiles, (new_width, new_height)

def separate(tile, block_size):

    half_size = block_size // 2
    
    sub_tiles = [
        tile.crop((0, 0, half_size, half_size)),           # 左上 (0)
        tile.crop((half_size, 0, block_size, half_size)),  # 右上 (1)
        tile.crop((0, half_size, half_size, block_size)),  # 左下 (2)
        tile.crop((half_size, half_size, block_size, block_size))  # 右下 (3)
    ]
    
    return sub_tiles

def interchange(sub_tiles, transpose_mode='swap_ur_ll', custom_mapping=None, custom_function=None):
   
    # 优先使用自定义函数
    if custom_function is not None:
        return custom_function(sub_tiles.copy())
    
    # 使用自定义映射
    if custom_mapping is not None:
        result = [None] * 4
        for old_idx, new_idx in custom_mapping.items():
            if 0 <= old_idx < 4 and 0 <= new_idx < 4:
                result[new_idx] = sub_tiles[old_idx]
            else:
                raise ValueError(f"映射索引超出范围: {old_idx} -> {new_idx}")
        return result
    
    # 预定义模式
    if transpose_mode == 'swap_ur_ll':  # 交换右上和左下
        sub_tiles[1], sub_tiles[2] = sub_tiles[2], sub_tiles[1]
    
    elif transpose_mode == 'transpose':  # 矩阵转置 (对角线交换)
        # 左上 ↔ 右下, 右上 ↔ 左下
        sub_tiles[0], sub_tiles[3] = sub_tiles[3], sub_tiles[0]
        sub_tiles[1], sub_tiles[2] = sub_tiles[2], sub_tiles[1]
    
    elif transpose_mode == 'rotate_cw':  # 顺时针旋转90度
        # 新位置: [左下, 左上, 右下, 右上]
        sub_tiles = [sub_tiles[2], sub_tiles[0], sub_tiles[3], sub_tiles[1]]
    
    elif transpose_mode == 'rotate_ccw':  # 逆时针旋转90度
        # 新位置: [右上, 右下, 左上, 左下]
        sub_tiles = [sub_tiles[1], sub_tiles[3], sub_tiles[0], sub_tiles[2]]
    
    elif transpose_mode == 'rotate_180':  # 旋转180度
        # 新位置: [右下, 左下, 右上, 左上]
        sub_tiles = [sub_tiles[3], sub_tiles[2], sub_tiles[1], sub_tiles[0]]
    
    elif transpose_mode == 'flip_horizontal':  # 水平翻转
        # 左上 ↔ 右上, 左下 ↔ 右下
        sub_tiles[0], sub_tiles[1] = sub_tiles[1], sub_tiles[0]
        sub_tiles[2], sub_tiles[3] = sub_tiles[3], sub_tiles[2]
    
    elif transpose_mode == 'flip_vertical':  # 垂直翻转
        # 左上 ↔ 左下, 右上 ↔ 右下
        sub_tiles[0], sub_tiles[2] = sub_tiles[2], sub_tiles[0]
        sub_tiles[1], sub_tiles[3] = sub_tiles[3], sub_tiles[1]
    
    elif transpose_mode == 'diagonal_main':  # 沿主对角线翻转 (左上->右下)
        # 0↔3, 1↔2
        sub_tiles[0], sub_tiles[3] = sub_tiles[3], sub_tiles[0]
        sub_tiles[1], sub_tiles[2] = sub_tiles[2], sub_tiles[1]
    
    elif transpose_mode == 'diagonal_anti':  # 沿副对角线翻转 (右上->左下)
        # 0↔1, 2↔3
        sub_tiles[0], sub_tiles[1] = sub_tiles[1], sub_tiles[0]
        sub_tiles[2], sub_tiles[3] = sub_tiles[3], sub_tiles[2]
    
    elif transpose_mode == 'cycle_clockwise':  # 顺时针循环
        # 0->1->3->2->0
        temp = sub_tiles[0]
        sub_tiles[0] = sub_tiles[2]  # 左下 -> 左上
        sub_tiles[2] = sub_tiles[3]  # 右下 -> 左下
        sub_tiles[3] = sub_tiles[1]  # 右上 -> 右下
        sub_tiles[1] = temp          # 左上 -> 右上
    
    elif transpose_mode == 'cycle_counter_clockwise':  # 逆时针循环
        # 0->2->3->1->0
        temp = sub_tiles[0]
        sub_tiles[0] = sub_tiles[1]  # 右上 -> 左上
        sub_tiles[1] = sub_tiles[3]  # 右下 -> 右上
        sub_tiles[3] = sub_tiles[2]  # 左下 -> 右下
        sub_tiles[2] = temp          # 左上 -> 左下
    
    elif transpose_mode == 'swap_diagonal':  # 交换对角线
        # 0↔1, 2↔3
        sub_tiles[0], sub_tiles[1] = sub_tiles[1], sub_tiles[0]
        sub_tiles[2], sub_tiles[3] = sub_tiles[3], sub_tiles[2]
    
    elif transpose_mode == 'identity':  # 保持不变
        pass
    
    else:
        raise ValueError(f"不支持的转置模式: {transpose_mode}")
    
    return sub_tiles

def combine(sub_tiles, block_size):
    """
    将4个子块组合成一个大块
    
    参数:
        sub_tiles: 4个子块列表
        block_size: 目标块大小
    
    返回:
        组合后的新块
    """
    half_size = block_size // 2
    new_tile = Image.new("RGB", (block_size, block_size))
    
    # 按照 [左上, 右上, 左下, 右下] 的顺序粘贴
    positions = [
        (0, 0),           # 左上
        (half_size, 0),   # 右上
        (0, half_size),   # 左下
        (half_size, half_size)  # 右下
    ]
    
    for i, pos in enumerate(positions):
        new_tile.paste(sub_tiles[i], pos)
    
    return new_tile

def store(tiles, original_dimensions, output_route):
    """
    将处理后的块重新组合成图片并保存
    
    参数:
        tiles: 处理后的块列表
        original_dimensions: 原图尺寸
        output_route: 输出路径
    """
    new_picture = Image.new("RGB", original_dimensions)
    tile_counter = 0
    block_size = tiles[0].size[0]  # 假设所有块大小相同
    
    for y_coordinate in range(0, original_dimensions[1], block_size):
        for x_coordinate in range(0, original_dimensions[0], block_size):
            new_picture.paste(tiles[tile_counter], (x_coordinate, y_coordinate))
            tile_counter += 1
    
    new_picture.save(output_route)
    return new_picture

def manipulate(image_route, output_route, block_size=8, 
              transpose_mode='swap_ur_ll', custom_mapping=None, custom_function=None):
    """
    图像矩阵转置处理，支持任意子块交换
    
    参数:
        image_route: 输入图片路径
        output_route: 输出图片路径
        block_size: 块大小（必须是2的倍数），默认8
        transpose_mode: 预定义的转置模式
        custom_mapping: 自定义位置映射字典，格式 {原索引: 新索引}
        custom_function: 自定义处理函数，接受sub_tiles列表，返回处理后的列表
    
    返回:
        处理后的PIL Image对象
    """
    if block_size <= 0 or block_size % 2 != 0:
        raise ValueError("块大小必须是大于0的偶数")
    
    mode_desc = transpose_mode
    if custom_mapping is not None:
        mode_desc = f"自定义映射: {custom_mapping}"
    elif custom_function is not None:
        mode_desc = "自定义函数"
    
    print(f"开始处理: 块大小={block_size}x{block_size}, 转置模式={mode_desc}")
    
    # 分割图片
    tiles, original_dimensions = divide(image_route, block_size)
    print(f"图片被分割成 {len(tiles)} 个 {block_size}x{block_size} 的块")
    
    # 处理每个块
    processed_tiles = []
    for i, tile in enumerate(tiles):
        if i % 100 == 0:
            print(f"处理进度: {i}/{len(tiles)} 块")
        
        # 分割成子块
        sub_tiles = separate(tile, block_size)
        
        # 转置子块
        sub_tiles = interchange(sub_tiles, transpose_mode, custom_mapping, custom_function)
        
        # 重新组合
        new_tile = combine(sub_tiles, block_size)
        processed_tiles.append(new_tile)
    
    print(f"所有 {len(processed_tiles)} 个块处理完成")
    
    # 保存结果
    result_image = store(processed_tiles, original_dimensions, output_route)
    print(f"处理完成，结果已保存到 {output_route}")
    
    return result_image
def create_custom_swap(mapping):
    def custom_swap(sub_tiles):
        result = [None] * 4
        for old_idx, new_idx in mapping.items():
            if 0 <= old_idx < 4 and 0 <= new_idx < 4:
                result[new_idx] = sub_tiles[old_idx]
            else:
                raise ValueError(f"映射索引超出范围: {old_idx} -> {new_idx}")
        return result
    return custom_swap
"""
    获取所有可用的转置模式及其说明
  
        'swap_ur_ll': '交换右上和左下子块',
        'transpose': '矩阵转置（对角线交换）',
        'rotate_cw': '顺时针旋转90度',
        'rotate_ccw': '逆时针旋转90度',
        'rotate_180': '旋转180度',
        'flip_horizontal': '水平翻转',
        'flip_vertical': '垂直翻转',
        'diagonal_main': '沿主对角线翻转 (左上↔右下)',
        'diagonal_anti': '沿副对角线翻转 (右上↔左下)',
        'cycle_clockwise': '顺时针循环移位',
        'cycle_counter_clockwise': '逆时针循环移位',
        'swap_diagonal': '交换对角线 (左上↔右上, 左下↔右下)',
        'identity': '保持原样（无变化）'
        {0:0,1:2,2:1,3:3}自定义方式（4个子块任意变换）
         0到0 1到2 2到1 3到3
					0: 左上 (top-left)
					1: 右上 (top-right)
					2: 左下 (bottom-left)
					3: 右下 (bottom-right)
"""
custom_mapping = {0: 0, 1: 2, 2: 1, 3: 3}    #变换模式
input_image="PixMatrix.jpg"#输入的图片名
output_image = "flag.jpg"#输出的图片名
size=8        #切块的大小
manipulate(input_image, output_image, block_size=size, custom_mapping=custom_mapping)

