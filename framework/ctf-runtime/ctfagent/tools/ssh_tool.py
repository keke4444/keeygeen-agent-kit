from __future__ import annotations
from typing import Any
import socket
import paramiko

from .base_tool import BaseTool


class SSHShellTool(BaseTool):
    def __init__(self, *, host: str, username: str, password: str = '', port: int = 22,
                 timeout: int = 10, read_timeout: int = 20,
                 known_hosts: str | None = None, accept_unknown_keys: bool = False):
        self.host = host
        self.username = username
        self.password = password
        self.port = port
        self.timeout = timeout
        self.read_timeout = read_timeout
        # known_hosts: 显式路径；None 时加载系统默认 known_hosts
        self.known_hosts = known_hosts
        # 默认为 False：拒绝未知主机指纹，防 MITM；显式开启才回退 AutoAddPolicy
        self.accept_unknown_keys = accept_unknown_keys
        self._client = None

    def _connect(self) -> None:
        if self._client is not None:
            try:
                transport = self._client.get_transport()
                if transport and transport.is_active():
                    return
            except Exception:
                pass
        client = paramiko.SSHClient()
        if self.accept_unknown_keys:
            # 旧行为，仅当用户在配置里显式允许时启用（测试环境/一次性目标）
            client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        else:
            try:
                if self.known_hosts:
                    client.load_host_keys(self.known_hosts)
                else:
                    client.load_system_host_keys()
            except Exception:
                pass
            # 未匹配到 known_hosts 的主机一律拒绝连接，避免静默信任陌生指纹
            client.set_missing_host_key_policy(paramiko.RejectPolicy())
        client.connect(
            hostname=self.host,
            port=self.port,
            username=self.username,
            password=self.password,
            timeout=self.timeout,
        )
        self._client = client

    def execute(self, *args, **kwargs) -> dict[str, Any]:
        command = kwargs.get('content', '') or kwargs.get('command', '')
        if not command:
            return {'ok': False, 'stdout': '', 'stderr': 'missing_shell_command'}
        try:
            self._connect()
            _, stdout, stderr = self._client.exec_command(command)
            out = self._read_bounded(stdout)
            err = self._read_bounded(stderr)
            return {'ok': not err, 'stdout': out, 'stderr': err}
        except Exception as e:
            return {'ok': False, 'stdout': '', 'stderr': str(e)}

    def _read_bounded(self, stream) -> str:
        """带超时读取 channel 输出，防止远端不退出（如 tail -f）时永久挂起。"""
        try:
            stream.channel.settimeout(max(0, int(self.read_timeout)))
        except Exception:
            pass
        try:
            return stream.read().decode('utf-8', errors='replace')
        except socket.timeout:
            return ''

    @property
    def function_config(self) -> dict[str, Any]:
        return {
            'name': 'execute_ssh_shell_command',
            'description': '通过 SSH 在远端环境执行 Shell 命令',
            'parameters': {
                'type': 'object',
                'properties': {
                    'command': {'type': 'string', 'description': '要在已配置 SSH 主机执行的命令'},
                },
                'required': ['command'],
            },
        }
