import sys
import zipfile
from pathlib import Path


zip_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(".")
start = int(sys.argv[2]) if len(sys.argv) > 2 else 1
end = int(sys.argv[3]) if len(sys.argv) > 3 else 86

for i in range(start, end + 1):
    zip_path = zip_dir / f"{i}.zip"
    with zipfile.ZipFile(zip_path, "r") as z:
        filename = z.namelist()[0]
        content = z.read(filename)
    print(content[-100:].decode("utf-8", errors="ignore"))
