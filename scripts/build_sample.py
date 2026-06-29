#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
scripts/build_sample.py — Phase 1 单文件白模: 几何展开 + 候选提取 + 叠图预览
=========================================================================

读取 drawing_index.json 的 transformToProject, 把样本(宿主+XREF底图)几何拍平到
项目坐标, 按 layer_map 分类, 渲染三专业叠合 SVG 预览 + 候选 JSON(带源标签)。

产物 (output/sample/):
  <id>.candidates.json   提取的候选几何 (按类, 含 source file:layer:handle, §3.4)
  overlay_preview.svg    三专业 1F 叠合顶视预览 (验证提取 + 对齐)
  extraction_report.md   提取统计

用法:
  python scripts/build_sample.py --index output/drawing_index.json \
      --arch <arch.dxf> --struct <struct.dxf> --elec <elec.dxf>
"""
from __future__ import annotations
import sys, json, re
from pathlib import Path
from collections import defaultdict

if sys.platform == "win32":
    try: sys.stdout.reconfigure(encoding="utf-8")
    except Exception: pass

import yaml
import typer
from rich.console import Console
from rich.table import Table

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import resolve_xrefs as rx                 # noqa: E402
from geometry_extract import flatten_sample, cm_to_matrix  # noqa: E402

console = Console()
PIPELINE_ROOT = Path(__file__).resolve().parent.parent
DXF_ROOT_DEFAULT = Path("E:/download files/drawing/milk-plant-CAD/DXF")

# 预览渲染配色 (按 class)
CLASS_STYLE = {
    "wall":        ("none",   "#7d7d7d", 0.6),
    "column":      ("#e8a33d", "#7a4a00", 0.4),
    "door_window": ("none",   "#1f9d55", 0.5),
    "axis_grid":   ("none",   "#2b6cb0", 0.35),
    "pile":        ("#9aa5b1", "#52606d", 0.2),
    "pile_cap":    ("none",   "#52606d", 0.4),
    "beam":        ("none",   "#b5651d", 0.3),
    "equipment":   ("none",   "#c53030", 0.5),
    "text":        ("none",   "#dddddd", 0.2),
    "dimension":   ("none",   "#bbbbbb", 0.2),
}


def load_layer_map() -> list[dict]:
    p = PIPELINE_ROOT / "config" / "layer_map.yaml"
    cfg = yaml.safe_load(p.read_text(encoding="utf-8"))
    return cfg["rules"]


def load_index(index_path: Path) -> dict:
    if index_path and index_path.exists():
        return {Path(e["path"]).resolve().stem: e for e in json.loads(index_path.read_text(encoding="utf-8"))["entries"]}
    return {}


def transform_for(host: Path, index: dict) -> list[float]:
    e = index.get(host.resolve().stem)
    if e:
        return e["transformToProject"]
    console.print(f"[yellow]未在 drawing_index 找到 {host.name}, 用 identity transform[/yellow]")
    return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]


def scene_bbox(ents) -> tuple[float, float, float, float]:
    xs, ys = [], []
    for e in ents:
        for x, y in e.points:
            xs.append(x); ys.append(y)
    if not xs:
        return (0, 0, 1, 1)
    return (min(xs), min(ys), max(xs), max(ys))


def render_svg(ents, bbox, out: Path, title="主厂房 1F 三专业叠合预览"):
    xmin, ymin, xmax, ymax = bbox
    W, H, margin = 1400.0, 1000.0, 30.0
    sx = (W - 2 * margin) / max(xmax - xmin, 1)
    sy = (H - 2 * margin) / max(ymax - ymin, 1)
    s = min(sx, sy)

    def px(x): return margin + (x - xmin) * s
    def py(y): return H - margin - (y - ymin) * s   # SVG y 向下, 翻转

    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{H:.0f}" '
             f'font-family="sans-serif" font-size="12">',
             f'<rect width="100%" height="100%" fill="white"/>',
             f'<text x="{margin}" y="20">{title} (单位mm, 已按轴网①×Ⓐ对齐; 预览非精确比例)</text>']
    # 先画轴网/墙(线), 再画柱/填充(闭合)
    order = ["axis_grid", "dimension", "text", "wall", "door_window", "beam",
             "pile_cap", "pile", "equipment", "column"]
    by_cls = defaultdict(list)
    for e in ents:
        by_cls[e.cls].append(e)
    legend = []
    for cls in order:
        items = by_cls.get(cls, [])
        if not items:
            continue
        fill, stroke, sw = CLASS_STYLE.get(cls, ("none", "#ccc", 0.3))
        legend.append(f'<rect x="0" y="0" width="12" height="12" fill="{fill}" stroke="{stroke}"/>'
                      f'<text x="16" y="10">{cls} ({len(items)})</text>')
        for e in items:
            if len(e.points) < 2:
                continue
            d = "M " + " L ".join(f"{px(x):.1f} {py(y):.1f}" for x, y in e.points)
            if e.closed:
                d += " Z"
            parts.append(f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
    # 图例
    lx = W - 200
    parts.append(f'<g transform="translate({lx},{margin})">')
    for i, lg in enumerate(legend):
        parts.append(f'<g transform="translate(0,{i*16})">{lg}</g>')
    parts.append('</g></svg>')
    out.write_text("\n".join(parts), encoding="utf-8")


def main(
    arch: Path = typer.Option(None, "--arch"),
    struct: Path = typer.Option(None, "--struct"),
    elec: Path = typer.Option(None, "--elec"),
    index_path: Path = typer.Option(PIPELINE_ROOT / "output" / "drawing_index.json", "--index"),
    dxf_root: Path = typer.Option(DXF_ROOT_DEFAULT, "--dxf-root"),
):
    samples = [("architecture", arch), ("structure", struct), ("electrical", elec)]
    samples = [(d, p) for d, p in samples if p]
    if not samples:
        console.print("[red]请用 --arch/--struct/--elec 指定样本[/red]"); raise typer.Exit(2)

    rules = load_layer_map()
    index = load_index(index_path)
    index_files = rx.build_index(dxf_root)
    out_dir = PIPELINE_ROOT / "output" / "sample"
    out_dir.mkdir(parents=True, exist_ok=True)

    all_ents = []
    per = {}
    for disc, host in samples:
        tf = transform_for(host, index)
        proj = cm_to_matrix(tf)
        console.print(f"[cyan]展开[/cyan] {disc}: {host.name} (transform 平移=({tf[12]:.0f},{tf[13]:.0f}))")
        ents = list(flatten_sample(host, index_files, proj, rules))
        per[disc] = ents
        all_ents.extend(ents)
        console.print(f"  → {len(ents)} 个几何实体")

    # 按类统计
    by_cls = defaultdict(lambda: {"closed": 0, "open": 0})
    for e in all_ents:
        by_cls[e.cls]["closed" if e.closed else "open"] += 1

    # 裁到建筑区域: 用建筑类(wall/column/axis_grid/door_window)点的 2-98 百分位, 避开远处标注噪声
    bpts_x, bpts_y = [], []
    for e in all_ents:
        if e.cls in ("wall", "column", "axis_grid", "door_window", "pile", "pile_cap"):
            for x, y in e.points:
                bpts_x.append(x); bpts_y.append(y)
    if bpts_x:
        import numpy as _np
        xlo, xhi = _np.percentile(bpts_x, [2, 98]); ylo, yhi = _np.percentile(bpts_y, [2, 98])
        pad = max(xhi - xlo, yhi - ylo) * 0.05
        crop = (xlo - pad, ylo - pad, xhi + pad, yhi + pad)
    else:
        crop = scene_bbox(all_ents)
    in_crop = [e for e in all_ents
               if any(crop[0] <= x <= crop[2] and crop[1] <= y <= crop[3] for x, y in e.points)]

    bbox = crop
    render_svg(in_crop, bbox, out_dir / "overlay_preview.svg")

    # 候选 JSON (闭合轮廓 + 墙线段, 带源标签)
    cands = {"building": "主厂房 1F", "bbox": [round(v, 1) for v in bbox],
             "unit": "mm", "by_class": {}}
    for cls in sorted(by_cls):
        items = [e for e in all_ents if e.cls == cls]
        cands["by_class"][cls] = {
            "count": len(items),
            "closed": by_cls[cls]["closed"], "open": by_cls[cls]["open"],
            "samples": [{"source": e.handle_src, "layer": e.layer, "etype": e.etype,
                         "closed": e.closed, "npts": len(e.points),
                         "points": e.points if (e.closed and len(e.points) <= 200) else e.points[:8]}
                        for e in items[:300]],
        }
    (out_dir / "extraction_candidates.json").write_text(
        json.dumps(cands, ensure_ascii=False, indent=2), encoding="utf-8")

    # 报告
    md = ["# Phase 1 — 几何展开与候选提取报告\n",
          f"- 样本: {', '.join(d for d, _ in samples)}",
          f"- scene bbox (mm): {[round(v,1) for v in bbox]}",
          f"- 总实体: {len(all_ents)} (含 XREF 拍平)\n",
          "## 按类统计 (closed=闭合轮廓可直接拉伸 / open=线段)",
          "| 类 | 总数 | 闭合 | 开放(线段) |",
          "|---|---:|---:|---:|"]
    for cls in sorted(by_cls, key=lambda c: -(by_cls[c]["closed"] + by_cls[c]["open"])):
        v = by_cls[cls]
        md.append(f"| {cls} | {v['closed']+v['open']} | {v['closed']} | {v['open']} |")
    md += ["",
           "## 说明",
           "- 闭合轮廓 (column 等) 可直接 2.5D 拉伸成体。",
           "- wall 多为开放线段 (双线墙), 需在 mesh 阶段做闭合环路重建或 buffer。",
           "- 预览: output/sample/overlay_preview.svg (三专业已按轴网①×Ⓐ对齐叠合)。",
           "- 候选: output/sample/extraction_candidates.json (带 source file:layer:handle, 可追溯)。"]
    (out_dir / "extraction_report.md").write_text("\n".join(md), encoding="utf-8")

    tbl = Table("类", "总数", "闭合", "开放(线段)")
    for cls in sorted(by_cls, key=lambda c: -(by_cls[c]["closed"] + by_cls[c]["open"]))[:12]:
        v = by_cls[cls]
        tbl.add_row(cls, str(v["closed"] + v["open"]), str(v["closed"]), str(v["open"]))
    console.print(tbl)
    console.print(f"\n场景 bbox (mm): {[round(v,1) for v in bbox]}")
    console.print(f"[bold green]产物[/bold green]: output/sample/overlay_preview.svg, extraction_candidates.json, extraction_report.md")


if __name__ == "__main__":
    typer.run(main)
