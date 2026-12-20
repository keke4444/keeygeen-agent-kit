"""Solver 子包"""
from .base import BaseSolver, SolverResult
from .web import WebSolver
from .crypto import CryptoSolver
from .reverse import ReverseSolver
from .pwn import PwnSolver
from .misc import MiscSolver
from .forensics import ForensicsSolver


def get_solver(category: str):
    return {
        "Web": WebSolver,
        "Crypto": CryptoSolver,
        "Reverse": ReverseSolver,
        "Pwn": PwnSolver,
        "Misc": MiscSolver,
        "Forensics": ForensicsSolver,
    }.get(category, MiscSolver)


__all__ = ["BaseSolver", "SolverResult", "WebSolver", "CryptoSolver",
           "ReverseSolver", "PwnSolver", "MiscSolver", "ForensicsSolver",
           "get_solver"]
