"""日志：rich 控制台 + 文件"""
from __future__ import annotations
import logging
from pathlib import Path
from rich.logging import RichHandler

_LOGGERS: dict[str, logging.Logger] = {}


def get_logger(name: str = "ctfagent", logfile: Path | None = None) -> logging.Logger:
    if name in _LOGGERS:
        return _LOGGERS[name]
    logger = logging.getLogger(name)
    logger.setLevel(logging.DEBUG)
    logger.handlers.clear()

    rh = RichHandler(rich_tracebacks=True, show_time=True, show_path=False)
    rh.setLevel(logging.INFO)
    logger.addHandler(rh)

    if logfile:
        logfile.parent.mkdir(parents=True, exist_ok=True)
        fh = logging.FileHandler(logfile, encoding="utf-8")
        fh.setLevel(logging.DEBUG)
        fh.setFormatter(logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s"
        ))
        logger.addHandler(fh)

    logger.propagate = False
    _LOGGERS[name] = logger
    return logger
