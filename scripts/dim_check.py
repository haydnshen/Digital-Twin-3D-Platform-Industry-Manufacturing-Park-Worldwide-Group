#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
dim_check.py — Phase 0.5 单位自检 + 轴网/坐标基准 (§4.3)
============================================================

从轴网图层提取垂直/水平轴线, 算轴跨, 与已知尺寸 (config/geometry_rules.yaml:
7200/8000mm) 比对, 锁定 $INSUNITS=0 文件的真实单位; 并输出各文件轴网
x/y 截距用于跨专业叠图对齐校验。只读。

用法:
  python scripts/dim_check.py FILE1.dxf FILE2.dxf ...
"""
from __future__ import annotations
import sys, math, re
from pathlib import Path
from collections import Counter

if sys.platform == "win32":
    try: sys.stdout.reconfigure(encoding="utf-8")
    except Exception: pass

import yaml
import ezdxf
import typer
from rich.console import Console
from rich.table import Table

console = Console()
CONFIG = Path(__file__).resolve().parent.parent / "config" / "geometry_rules.yaml"


def load_expected() -> list[float]:
    try:
        cfg = yaml.safe_load(CONFIG.read_text(encoding="utf-8"))
        return [float(x) for x in cfg["unit_self_check"]["known_dimensions"][0]["expected_mm"]]
    except Exception as e:
        console.print(f"[yellow]未读到 geometry_rules, 用默认 [7200,8000]: {e}[/yellow]")
        return [7200.0, 8000.0]


def cluster(vals: list[float], tol: float = 50.0) -> list[float]:
    """排序后合并 tol 内的近似值 (轴跨是米级, 50mm 容差足够区分相邻轴)。"""
    out: list[float] = []
    for v in sorted(vals):
        if not out or v - out[-1] > tol:
            out.append(v)
        else:
            out[-1] = 0.5 * (out[-1] + v)   # 均值融合
    return out


def extract_axis(path: Path) -> dict:
    """提取轴网垂直线 x 截距 / 水平线 y 截距 + DIMENSION 实测值。"""
    doc = ezdxf.readfile(str(path))
    msp = doc.modelspace()
    vx: list[float] = []
    hy: list[float] = []
    dim_meas: list[float] = []
    min_len = 1000.0
    for e in msp:
        t = e.dxftype()
        try:
            layer = e.dxf.layer or ""
        except Exception:
            layer = ""
        norm = re.sub(r"^.*\$0\$", "", layer)
        is_axis = bool(re.search(r"AXIS|轴", norm, re.I))
        if t == "LINE" and is_axis:
            s, en = e.dxf.start, e.dxf.end
            dx, dy = en.x - s.x, en.y - s.y
            length = math.hypot(dx, dy)
            if length < min_len:
                continue
            if abs(dx) < 1.0 and abs(dy) > min_len:        # 竖向轴
                vx.append(s.x)
            elif abs(dy) < 1.0 and abs(dx) > min_len:      # 横向轴
                hy.append(s.y)
        elif t in ("DIMENSION",) and is_axis:
            try:
                m = e.get_measurement()                    # ezdxf 1.x
                if m and 100 < m < 100000:
                    dim_meas.append(round(float(m), 1))
            except Exception:
                pass
    vx_c = cluster(vx)
    hy_c = cluster(hy)
    sx = [round(vx_c[i + 1] - vx_c[i], 1) for i in range(len(vx_c) - 1)]
    sy = [round(hy_c[i + 1] - hy_c[i], 1) for i in range(len(hy_c) - 1)]
    return {
        "file": path.name, "vx": vx_c, "hy": hy_c,
        "spacings_x": sx, "spacings_y": sy,
        "dim_measurements": sorted(set(dim_meas)),
    }


def axis_origin_robust(path: Path) -> tuple[float | None, float | None, float | None, float | None]:
    """稳健轴网原点: 只保留贯穿建筑的长轴线 (长度≥最长轴线的50%), 剔除短杂散线。
    返回 (vx_min=①轴X, vx_max, hy_min=Ⓐ轴Y, hy_max)。None 表示该方向无可靠轴。"""
    doc = ezdxf.readfile(str(path))
    msp = doc.modelspace()
    vlines: list[tuple[float, float]] = []   # (x, length)
    hlines: list[tuple[float, float]] = []
    for e in msp:
        if e.dxftype() != "LINE":
            continue
        try:
            layer = e.dxf.layer or ""
        except Exception:
            layer = ""
        norm = re.sub(r"^.*\$0\$", "", layer)
        if not re.search(r"AXIS|轴", norm, re.I):
            continue
        s, en = e.dxf.start, e.dxf.end
        dx, dy = en.x - s.x, en.y - s.y
        L = math.hypot(dx, dy)
        if L < 1000:
            continue
        if abs(dx) < 1.0 and abs(dy) > 1000:
            vlines.append((s.x, abs(dy)))
        elif abs(dy) < 1.0 and abs(dx) > 1000:
            hlines.append((s.y, abs(dx)))

    def _origin(lines):
        if not lines:
            return None, None
        maxL = max(L for _, L in lines)
        thr = maxL * 0.5
        xs = cluster([x for x, L in lines if L >= thr], tol=200.0)
        if not xs:
            return None, None
        return xs[0], xs[-1]

    vx_min, vx_max = _origin(vlines)
    hy_min, hy_max = _origin(hlines)
    return vx_min, vx_max, hy_min, hy_max


def nearest_expected(spacings: list[float], expected: list[float]) -> dict:
    """把每段轴跨匹配到最近的标准跨距, 推算 unit_scale。"""
    if not spacings:
        return {"count": 0, "matched": Counter(), "unit_scale": None, "ok": False}
    matched = Counter()
    scales = []
    for s in spacings:
        best = min(expected, key=lambda e: abs(s - e))
        ratio = s / best
        if 0.9 <= ratio <= 1.1:        # ±10% 内算匹配
            matched[round(best)] += 1
            scales.append(ratio)
        else:
            matched[f"其他({round(s)})"] += 1
    avg_scale = sum(scales) / len(scales) if scales else None
    ok = bool(scales) and all(0.97 <= r <= 1.03 for r in scales)
    return {"count": len(spacings), "matched": matched,
            "unit_scale": round(avg_scale, 4) if avg_scale else None, "ok": ok}


def main(files: list[Path] = typer.Argument(None)):
    if not files:
        console.print("[red]请指定 DXF 文件[/red]"); raise typer.Exit(2)
    expected = load_expected()
    console.print(f"已知轴跨 (期望, mm): {expected}")

    results = [extract_axis(Path(f)) for f in files]

    tbl = Table("文件", "竖轴数", "横轴数", "X轴跨(去重)", "Y轴跨(去重)", "DIM实测", "单位scale", "判定")
    for r in results:
        ck_x = nearest_expected(r["spacings_x"], expected)
        ck_y = nearest_expected(r["spacings_y"], expected)
        ck = ck_x if ck_x["count"] >= ck_y["count"] else ck_y
        sxu = sorted(set(r["spacings_x"]))[:8]
        syu = sorted(set(r["spacings_y"]))[:8]
        verdict = "✓ mm" if ck["ok"] else ("?" if not ck["unit_scale"] else "偏差>3%→review")
        tbl.add_row(r["file"][:34], str(len(r["vx"])), str(len(r["hy"])),
                    str(sxu), str(syu),
                    str(r["dim_measurements"][:8]),
                    str(ck["unit_scale"]), verdict)
    console.print(tbl)

    # 跨文件轴网对齐 (叠图校验): 比较 x/y 截距集合的重叠
    console.print("\n[bold]跨文件轴网对齐 (叠图校验)[/bold]")
    for i in range(len(results)):
        for j in range(i + 1, len(results)):
            a, b = results[i], results[j]
            # 取各文件首个轴截距做原点偏移检测: 若 a.vx 与 b.vx 经某平移后大量重合 → 同坐标系
            common = _overlap_after_shift(a["vx"], b["vx"])
            console.print(f"  {a['file'][:28]} X vs {b['file'][:28]} X: "
                          f"重合轴位 {common['hits']}/{min(len(a['vx']),len(b['vx']))}, "
                          f"平移 {common['shift']:.0f}mm")

    # 写报告
    out = Path(__file__).resolve().parent.parent / "reports" / "dim_check_report.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    md = ["# Phase 0.5 — 单位自检 + 轴网对齐报告\n",
          f"- 期望轴跨 (mm): {expected}\n"]
    for r in results:
        ckx = nearest_expected(r["spacings_x"], expected); cky = nearest_expected(r["spacings_y"], expected)
        md.append(f"## {r['file']}")
        md.append(f"- 竖轴 x 截距 ({len(r['vx'])}): {[round(v,0) for v in r['vx'][:20]]}")
        md.append(f"- 横轴 y 截距 ({len(r['hy'])}): {[round(v,0) for v in r['hy'][:20]]}")
        md.append(f"- X 轴跨: {sorted(set(r['spacings_x']))}  → {dict(ckx['matched'])} scale={ckx['unit_scale']}")
        md.append(f"- Y 轴跨: {sorted(set(r['spacings_y']))}  → {dict(cky['matched'])} scale={cky['unit_scale']}")
        if r["dim_measurements"]:
            md.append(f"- DIMENSION 实测值: {r['dim_measurements'][:20]}")
        verdict = "✓ 锁定 mm" if (ckx["ok"] or cky["ok"]) else "⚠ 偏差或无轴网 → review"
        md.append(f"- **判定**: {verdict}\n")
    out.write_text("\n".join(md), encoding="utf-8")
    console.print(f"\n报告 → {out}")


def _overlap_after_shift(a: list[float], b: list[float], tol=200.0) -> dict:
    """尝试一个全局平移让 b 的轴位尽量对上 a。返回最佳命中数与平移量。"""
    if not a or not b:
        return {"hits": 0, "shift": 0.0}
    # 候选平移 = a[0] - b[k] for k
    best_hits, best_shift = 0, 0.0
    aset = a
    for bk in b[:12]:
        shift = a[0] - bk
        bshifted = [v + shift for v in b]
        hits = sum(1 for v in bshifted if min(abs(v - av) for av in aset) < tol)
        if hits > best_hits:
            best_hits, best_shift = hits, shift
    return {"hits": best_hits, "shift": best_shift}


if __name__ == "__main__":
    typer.run(main)
