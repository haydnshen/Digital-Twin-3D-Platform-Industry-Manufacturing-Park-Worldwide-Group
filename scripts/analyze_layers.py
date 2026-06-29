#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
analyze_layers.py — Phase 0.5 图层分析 (起草 layer_map.yaml 的依据)
====================================================================

把每个专业「解析后的 XREF 树」里所有文件的全部图层×实体类型聚合,
按天正命名规律自动归类(墙/门窗/柱/桩/梁/轴网/标注/文字/填充/设备/线缆/图框…),
产出 reports/layer_catalog.md —— 起草 config/layer_map.yaml 的证据来源。

只读: 复用 inspect_dxf + resolve_xrefs, 绝不修改 DXF。

用法:
  python scripts/analyze_layers.py \
    --arch "<建筑主图.dxf>" --struct "<结构主图.dxf>" --elec "<电力主图.dxf>"
"""
from __future__ import annotations
import sys, re
from pathlib import Path
from collections import defaultdict, Counter

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

import typer
from rich.console import Console
from rich.table import Table

sys.path.insert(0, str(Path(__file__).resolve().parent))
import inspect_dxf as ix          # noqa: E402
import resolve_xrefs as rx        # noqa: E402

console = Console()
DXF_ROOT_DEFAULT = Path("E:/download files/drawing/milk-plant-CAD/DXF")

# ── 天正图层命名 → 构件类 归类规则 (顺序敏感: 先命中先用) ──────────
# 规则来自 Phase 0/0.5 实测图层名 (天正 A-/S-/EL- 前缀 + 中文后缀)。
CLASS_RULES: list[tuple[str, list[str]]] = [
    ("axis_grid",   [r"AXIS", r"轴", r"轴网", r"^GRID"]),         # 轴网
    ("wall",        [r"WALL", r"wall", r"墙", r"金属壁板", r"石膏板", r"壁板"]),
    ("door_window", [r"WIN", r"门", r"窗", r"DOOR", r"CHUANG"]),
    ("column",      [r"COLU", r"柱"]),
    ("pile",        [r"PILE", r"桩"]),                             # 桩 (注意先于 cap)
    ("pile_cap",    [r"PCAP", r"P-CAP", r"P1-CAP", r"承台"]),
    ("beam",        [r"BEAM", r"梁"]),
    ("slab",        [r"SLAB", r"板", r"楼板"]),
    ("dimension",   [r"DIM", r"标注"]),
    ("elevation",   [r"标高", r"ELEV", r"DIM_ELEV"]),
    ("text",        [r"TEXT", r"文字", r"NOTE", r"NAME", r"PUB_TEXT", r"INDEX"]),
    ("hatch",       [r"HATCH", r"填充", r"LinePat"]),
    ("equipment",   [r"EQU", r"设备", r"EQPT", r"PLINTH", r"基础"]),
    ("pipe_duct",   [r"PIPE", r"DUCT", r"管", r"风管", r"桥架"]),
    ("wire",        [r"WIRE", r"电缆", r"线路", r"L_S_WIRE", r"EL_WIRE"]),
    ("title_frame", [r"FRAME", r"图框", r"TITLE", r"^TK", r"-TK", r"BOR", r"Z-BT", r"SD-TK"]),
    ("centerline",  [r"辅助线", r"CENTER", r"DOTE"]),
    ("furniture",   [r"马桶", r"sink", r"urinal", r"洁具", r"家具"]),
]


def classify(layer: str) -> str:
    for cls, pats in CLASS_RULES:
        for p in pats:
            if re.search(p, layer, re.I):
                return cls
    return "other"


# 用于 layer_map 起草的“构件→白模处理方式”建议
CLASS_GUIDANCE = {
    "wall":        "闭合/双线轮廓 → 2.5D 拉伸成墙体 (主几何)",
    "column":      "小块闭合轮廓/填充 → 立柱实例 (按层高拉伸)",
    "door_window": "门窗洞口, 减洞/标记, 不单独成体量",
    "axis_grid":   "轴网, 不成体量; 用于单位自检+坐标基准",
    "pile":        "桩位圆点/符号, 标记位 (地下, 可选成体)",
    "pile_cap":    "承台轮廓, 标记 (地下)",
    "beam":        "梁中心线/轮廓, 标记 (楼盖内, 可选)",
    "slab":        "板轮廓, 标记",
    "dimension":   "标注尺寸 → 尺寸自检真源, 不成体",
    "elevation":   "标高符号 → 楼层标高参考, 不成体",
    "text":        "文字标签, 语义/命名来源, 不成体",
    "hatch":       "填充, 材质/区域提示, 可映射类别",
    "equipment":   "设备块/基础 → 实例化候选 (保留逐实例 tag)",
    "pipe_duct":   "管线中心线, 标记/可选成体",
    "wire":        "电气线路, 标记, 不成体量",
    "title_frame": "图框/标题栏, 分割依据, 不成体",
    "centerline":  "辅助线, 忽略",
    "furniture":   "卫浴/家具, 可选实例化",
    "other":       "未归类, 进 review_queue 待人工确认",
}


def collect_files(host: Path, index: dict) -> list[Path]:
    """解析 host 的 XREF 树, 返回去重的文件列表 (含 host)。"""
    tree = rx.resolve_tree(host, index, 0, set(), {"resolved": 0, "unresolved": 0, "errors": 0,
                                                   "files_inspected": 0, "ref_edges": 0, "index_size": 0})
    paths = []
    seen = set()

    def walk(n):
        p = n.get("path")
        if p and p not in seen:
            seen.add(p); paths.append(Path(p))
        for c in n.get("xrefs", []):
            if "tree" in c:
                walk(c["tree"])
    walk(tree)
    return paths


def analyze_discipline(host: Path, index: dict) -> dict:
    files = collect_files(host, index)
    layer_agg: dict[str, Counter] = defaultdict(Counter)   # layer -> entity-type counts
    per_file_layers: dict[str, list[str]] = {}
    for f in files:
        try:
            rep = ix.inspect_one(f)
        except Exception:
            continue
        per_file_layers[f.name] = list(rep.per_layer.keys())
        for layer, counts in rep.per_layer.items():
            layer_agg[layer] += counts
    # 归类
    by_class: dict[str, list[tuple[str, int, Counter]]] = defaultdict(list)
    for layer, counts in layer_agg.items():
        total = sum(counts.values())
        by_class[classify(layer)].append((layer, total, counts))
    for cls in by_class:
        by_class[cls].sort(key=lambda x: x[1], reverse=True)
    return {
        "host": host.name, "files": [f.name for f in files],
        "layer_agg": layer_agg, "by_class": by_class,
        "total_layers": len(layer_agg),
    }


def render_catalog(results: list[dict], out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    md = ["# Phase 0.5 — 图层目录 (layer_catalog)\n",
          "> 解析后 XREF 树内全部图层 × 实体类型聚合, 按天正规律归类。",
          "> 本文件是起草 `config/layer_map.yaml` 的证据。归类为启发式, 待用户审核。\n"]
    for r in results:
        md.append(f"\n## 专业: {r['host']}")
        md.append(f"- 解析树内文件 ({len(r['files'])}): {', '.join(r['files'])}")
        md.append(f"- 去重图层总数: {r['total_layers']}\n")
        # 按类输出
        cls_order = [c for c, _ in CLASS_RULES] + ["other"]
        for cls in cls_order:
            items = r["by_class"].get(cls, [])
            if not items:
                continue
            md.append(f"### [{cls}] — {CLASS_GUIDANCE.get(cls)}")
            md.append("| 图层 | 实体数 | 主要类型 |")
            md.append("|---|---:|---|")
            for layer, total, counts in items:
                dom = ", ".join(f"{k}×{v}" for k, v in counts.most_common(4))
                md.append(f"| `{layer}` | {total} | {dom} |")
            md.append("")
    # 汇总: 跨专业同类图层 (便于统一映射)
    md.append("## 跨专业同类图层 (统一映射参考)")
    cross: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for r in results:
        disc = r["host"][:18]
        for cls in [c for c, _ in CLASS_RULES] + ["other"]:
            for layer, total, _ in r["by_class"].get(cls, []):
                if total >= 5:
                    cross[cls][layer].append(disc)
    for cls in [c for c, _ in CLASS_RULES]:
        if not cross[cls]:
            continue
        md.append(f"- **{cls}**: " + ", ".join(f"`{l}`" for l in sorted(cross[cls])))
    md.append("\n## 待人工确认")
    md.append("- `other` 类与实体数<5 的图层需人工归类 (将进 review_queue)。")
    md.append("- 墙体双线/闭合判定、柱符号判定需在 Phase 1 几何提取时用几何规则复核。")
    path = out_dir / "layer_catalog.md"
    path.write_text("\n".join(md), encoding="utf-8")
    return path


app = typer.Typer(add_completion=False, help="Phase 0.5 图层分析")


@app.command()
def main(
    arch: Path = typer.Option(None, "--arch"),
    struct: Path = typer.Option(None, "--struct"),
    elec: Path = typer.Option(None, "--elec"),
    dxf_root: Path = typer.Option(DXF_ROOT_DEFAULT, "--dxf-root"),
    out_dir: Path = typer.Option(Path("reports"), "--out-dir"),
):
    hosts = [("architecture", arch), ("structure", struct), ("electrical", elec)]
    hosts = [(d, p) for d, p in hosts if p]
    if not hosts:
        console.print("[red]请用 --arch/--struct/--elec 指定主图。[/red]"); raise typer.Exit(2)
    if out_dir == (Path.cwd() / "reports"):
        out_dir = Path(__file__).resolve().parent.parent / "reports"

    console.print(f"构建索引 ({dxf_root}) ...")
    index = rx.build_index(dxf_root)
    console.print(f"  {len(index)} stems")

    results = []
    for disc, host in hosts:
        console.print(f"[cyan]分析[/cyan] {disc}: {host.name} ...")
        results.append(analyze_discipline(host, index))

    path = render_catalog(results, out_dir)
    console.print(f"\n[bold green]图层目录[/bold green] → {path}")

    tbl = Table("专业", "文件数", "图层总数", "主要类(前6)")
    for r in results:
        main_classes = [(c, sum(t for _, t, _ in r["by_class"].get(c, []))) for c in [k for k, _ in CLASS_RULES]]
        main_classes = [c for c in main_classes if c[1] > 0][:6]
        tbl.add_row(r["host"][:30], str(len(r["files"])), str(r["total_layers"]),
                    ", ".join(f"{c}({n})" for c, n in main_classes))
    console.print(tbl)


if __name__ == "__main__":
    app()
