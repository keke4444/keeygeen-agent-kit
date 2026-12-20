from .runner import run, which, ToolResult
from .inspect import inspect_file, fingerprint_dir, tail_decode, png_hidden_zip
from .image_ops import carve_jpegs, extract_embedded_images, ocr_image, upscale_for_reading
from .base_tool import BaseTool
from .python_tool import LocalPythonTool
from .shell_tool import LocalShellTool
from .ssh_tool import SSHShellTool

# 新增确定性工具链
from .ctf_deterministic import (
    # 编码解码
    decode_base_family,
    decode_morse,
    decode_brainfuck,
    decode_zero_width,
    # 古典密码
    crack_caesar,
    crack_rail_fence,
    crack_vigenere,
    frequency_analysis,
    # 图片隐写
    png_crc_fix,
    lsb_extract,
    exif_extract,
    # 压缩包
    zip_crc_crack,
    archive_password_crack,
    # 网络协议
    url_decode_chain,
    extract_http_data,
    # PE/ELF
    pe_strings_analysis,
    # 综合
    auto_detect_and_solve,
)

__all__ = [
    "run", "which", "ToolResult", "inspect_file", "fingerprint_dir", "tail_decode", "png_hidden_zip",
    "carve_jpegs", "extract_embedded_images", "ocr_image", "upscale_for_reading",
    "BaseTool", "LocalPythonTool", "LocalShellTool", "SSHShellTool",
    # 新增确定性工具
    "decode_base_family", "decode_morse", "decode_brainfuck", "decode_zero_width",
    "crack_caesar", "crack_rail_fence", "crack_vigenere", "frequency_analysis",
    "png_crc_fix", "lsb_extract", "exif_extract",
    "zip_crc_crack", "archive_password_crack",
    "url_decode_chain", "extract_http_data",
    "pe_strings_analysis", "auto_detect_and_solve",
]


# 系统工具包装器
from .ctf_system_tools import (
    binwalk_extract,
    foremost_extract,
    exiftool_full,
    strings_extract,
    steghide_extract,
    zsteg_analyze,
    stegsolve_channels,
    john_crack,
    hashcat_identify,
    objdump_disasm,
    gdb_analyze,
    rsa_analyze,
    full_ctf_scan,
)

__all__.extend([
    "binwalk_extract", "foremost_extract", "exiftool_full", "strings_extract",
    "steghide_extract", "zsteg_analyze", "stegsolve_channels",
    "john_crack", "hashcat_identify",
    "objdump_disasm", "gdb_analyze",
    "rsa_analyze", "full_ctf_scan",
])
