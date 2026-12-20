"""平台适配器子包"""
from .base import PlatformAdapter, FetchResult
from .ctfd import CTFdAdapter
from .generic import GenericHTMLAdapter
from .detector import detect_platform

__all__ = ["PlatformAdapter", "FetchResult", "CTFdAdapter",
           "GenericHTMLAdapter", "detect_platform"]
