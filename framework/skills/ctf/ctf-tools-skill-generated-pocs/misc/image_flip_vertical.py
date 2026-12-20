from PIL import Image
import sys
from pathlib import Path

input_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("input.png")
output_path = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("out.png")

img = Image.open(input_path)
img.transpose(Image.FLIP_TOP_BOTTOM).save(output_path)
print(output_path)
