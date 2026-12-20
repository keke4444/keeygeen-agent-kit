from PIL import Image

def divide(image_route):
    picture = Image.open(image_route)
    horizontal_span, vertical_span = picture.size
    # 初始化1个列表，用于存储所有的 8x8 块
    tiles = []
    # 遍历图片，按 8x8 的块分割
    for y_coordinate in range(0, vertical_span, 8):  # 按行遍历
        for x_coordinate in range(0, horizontal_span, 8):  # 按列遍历
            # 裁剪当前的 8x8 块
            tile = picture.crop((x_coordinate, y_coordinate, x_coordinate + 8,
                               y_coordinate + 8))
            tiles.append(tile)
    return tiles, picture.size


def separate(tile):
    sub_tiles = [
        tile.crop((0, 0, 4, 4)),  # 左上
        tile.crop((4, 0, 8, 4)),  # 右上
        tile.crop((0, 4, 4, 8)),  # 左下
        tile.crop((4, 4, 8, 8))   # 右下
    ]
    return sub_tiles


def interchange(sub_tiles):
    sub_tiles[1], sub_tiles[2] = sub_tiles[2], sub_tiles[1]
    return sub_tiles


def combine(sub_tiles):
    new_tile = Image.new("RGB", (8, 8))
    new_tile.paste(sub_tiles[0], (0, 0))  # 左上
    new_tile.paste(sub_tiles[1], (4, 0))  # 右上
    new_tile.paste(sub_tiles[2], (0, 4))  # 左下
    new_tile.paste(sub_tiles[3], (4, 4))  # 右下
    return new_tile


def manipulate(image_route, output_route):
    tiles, original_dimensions = divide(image_route)
    processed_tiles = []
    for tile in tiles:
        sub_tiles = separate(tile)
        sub_tiles = interchange(sub_tiles)
        new_tile = combine(sub_tiles)
        processed_tiles.append(new_tile)
    store(processed_tiles, original_dimensions, output_route)


def store(tiles, original_dimensions, output_route):
    # 将处理后的块重新组合成图片
    new_picture = Image.new("RGB", original_dimensions)
    tile_counter = 0
    for y_coordinate in range(0, original_dimensions[1], 8):
        for x_coordinate in range(0, original_dimensions[0], 8):
            new_picture.paste(tiles[tile_counter], (x_coordinate, y_coordinate))
            tile_counter += 1
    # 保存结果
    new_picture.save(output_route)


image = "PixMatrix.jpg"#输入的图片
output = "flag.jpg"#输出的图片
manipulate(image, output)
print(f"处理完成，结果已保存到 {output}")
