from abc import ABC, abstractmethod
from typing import Any


class BaseTool(ABC):
    @abstractmethod
    def execute(self, *args, **kwargs) -> Any:
        """执行工具操作。"""

    @property
    @abstractmethod
    def function_config(self) -> dict[str, Any]:
        """返回工具的函数调用配置。"""
