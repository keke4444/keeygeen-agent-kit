"""通用 HTML 适配器：兜底方案，启发式抓取题目卡片"""
from __future__ import annotations
from urllib.parse import urljoin
from bs4 import BeautifulSoup
from .base import PlatformAdapter, FetchResult


class GenericHTMLAdapter(PlatformAdapter):
    name = "generic"

    def list_challenges(self) -> FetchResult:
        res = FetchResult()
        r = self.sess.get(self.base_url, timeout=30)
        soup = BeautifulSoup(r.text, "lxml")
        # 启发式：找包含 'challenge' / 'task' 的卡片
        cards = soup.select(
            "[class*=challenge], [class*=task], [class*=problem], article, .card"
        )
        seen = set()
        for i, c in enumerate(cards):
            title_tag = c.find(["h1", "h2", "h3", "h4", "a"])
            if not title_tag:
                continue
            title = title_tag.get_text(strip=True)
            if not title or title in seen:
                continue
            seen.add(title)
            desc = c.get_text(" ", strip=True)
            cat = ""
            for cls in c.get("class", []) or []:
                if any(k in cls.lower() for k in
                        ("web", "pwn", "crypto", "rev", "misc", "forensic")):
                    cat = cls
                    break
            files = []
            for a in c.find_all("a", href=True):
                href = a["href"]
                if any(href.lower().endswith(ext) for ext in
                        (".zip", ".tar.gz", ".7z", ".rar", ".pdf",
                         ".bin", ".exe", ".elf", ".pcap", ".pcapng",
                         ".png", ".jpg", ".wav", ".mp3", ".txt")):
                    files.append({
                        "name": href.rsplit("/", 1)[-1].split("?")[0],
                        "url": urljoin(self.base_url + "/", href),
                        "local": "",
                    })
            res.challenges.append({
                "id": f"g{i}",
                "name": title,
                "raw_category": cat,
                "description": desc[:1000],
                "points": 0,
                "files": files,
                "tags": [],
                "connection_info": "",
            })
        return res
