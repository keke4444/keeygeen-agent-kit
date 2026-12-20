import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext
import base64
import re
import binascii

class BaseDecoderTool:
    def __init__(self, root):
        self.root = root
        self.root.title("Base 家族嵌套自动识别解密工具")
        self.root.geometry("800x600")

        # 界面布局
        self.setup_ui()

    def setup_ui(self):
        # 顶部操作栏
        top_frame = tk.Frame(self.root)
        top_frame.pack(pady=10, padx=10, fill=tk.X)

        tk.Button(top_frame, text="选择文件", command=self.load_file).pack(side=tk.LEFT, padx=5)
        tk.Button(top_frame, text="开始全自动解密", command=self.auto_decode_all, bg="#4CAF50", fg="white").pack(side=tk.LEFT, padx=5)
        tk.Button(top_frame, text="清空", command=self.clear_all).pack(side=tk.RIGHT, padx=5)

        # 输入框
        tk.Label(self.root, text="输入待解密文本 (Base16/32/64/85...):").pack(anchor=tk.W, padx=10)
        self.input_text = scrolledtext.ScrolledText(self.root, height=10)
        self.input_text.pack(fill=tk.X, padx=10, pady=5)

        # 日志输出/解密过程
        tk.Label(self.root, text="解密链条与识别结果:").pack(anchor=tk.W, padx=10)
        self.log_text = scrolledtext.ScrolledText(self.root, height=8, bg="#f0f0f0")
        self.log_text.pack(fill=tk.X, padx=10, pady=5)

        # 最终结果
        tk.Label(self.root, text="最终结果:").pack(anchor=tk.W, padx=10)
        self.output_text = scrolledtext.ScrolledText(self.root, height=10, bg="#e8f5e9")
        self.output_text.pack(fill=tk.X, padx=10, pady=5)

    def load_file(self):
        file_path = filedialog.askopenfilename()
        if file_path:
            try:
                with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
                    content = f.read().strip()
                    self.input_text.delete(1.0, tk.END)
                    self.input_text.insert(tk.END, content)
            except Exception as e:
                messagebox.showerror("错误", f"读取文件失败: {e}")

    def clear_all(self):
        self.input_text.delete(1.0, tk.END)
        self.log_text.delete(1.0, tk.END)
        self.output_text.delete(1.0, tk.END)

    def is_printable(self, data):
        """判断解密后的字节流是否为可读文本"""
        try:
            # 尝试转为字符串，如果包含大量控制字符则可能不是最终结果
            text = data.decode('utf-8')
            return True, text
        except:
            return False, data

    def try_decode_step(self, data_bytes):
        """核心识别逻辑：尝试各种 Base 解码"""
        # 1. 尝试 Base16 (Hex) - 规则：仅含 0-9, A-F
        try:
            if re.fullmatch(r'[0-9a-fA-F\s]+', data_bytes.decode()):
                res = base64.b16decode(data_bytes.decode().upper().strip())
                if res: return "Base16", res
        except: pass

        # 2. 尝试 Base32 - 规则：A-Z, 2-7, =
        try:
            if re.fullmatch(r'[A-Z2-7=\s]+', data_bytes.decode().upper()):
                res = base64.b32decode(data_bytes.decode().upper().strip())
                if res: return "Base32", res
        except: pass

        # 3. 尝试 Base85 (Ascii85)
        try:
            res = base64.a85decode(data_bytes)
            if res: return "Base85", res
        except: pass

        # 4. 尝试 Base64 - 规则：A-Za-z0-9+/=
        try:
            # 增加 padding 补齐逻辑
            padding = len(data_bytes) % 4
            temp_data = data_bytes
            if padding: temp_data += b'=' * (4 - padding)
            
            if re.fullmatch(r'[A-Za-z0-9+/=\s]+', data_bytes.decode()):
                res = base64.b64decode(temp_data)
                # 检查解密出的东西是否有意义（简单判断）
                if res and res != data_bytes: return "Base64", res
        except: pass

        return None, None

    def auto_decode_all(self):
        raw_input = self.input_text.get(1.0, tk.END).strip()
        if not raw_input:
            messagebox.showwarning("提示", "请输入或选择待处理内容")
            return

        self.log_text.delete(1.0, tk.END)
        self.output_text.delete(1.0, tk.END)

        current_data = raw_input.encode('utf-8')
        layer = 0
        max_layers = 20 # 防止死循环

        while layer < max_layers:
            base_type, decoded_data = self.try_decode_step(current_data)
            
            if base_type:
                layer += 1
                self.log_text.insert(tk.END, f"第 {layer} 层识别为: {base_type}\n")
                current_data = decoded_data
                
                # 如果解密出来的内容完全不可见（二进制流），可能已经到头了或解错了
                printable, text_content = self.is_printable(current_data)
                if not printable and layer > 1:
                    # 如果不是文本且不是第一层，可能需要停止
                    break
            else:
                self.log_text.insert(tk.END, "无法继续识别，解密终止。\n")
                break

        # 显示最终结果
        printable, final_res = self.is_printable(current_data)
        if printable:
            self.output_text.insert(tk.END, final_res)
        else:
            self.output_text.insert(tk.END, f"[原始二进制数据]\n{current_data.hex()}")

if __name__ == "__main__":
    root = tk.Tk()
    app = BaseDecoderTool(root)
    root.mainloop()