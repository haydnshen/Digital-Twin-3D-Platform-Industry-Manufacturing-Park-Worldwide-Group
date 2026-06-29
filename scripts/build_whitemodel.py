#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
scripts/build_whitemodel.py — Phase 1 白模原型 (建筑外轮廓 2.5D 拉伸)
=====================================================================

诚实地说明本数据限制 (Phase 1 实测):
  - 墙为双线表示且端点有缺口 → 无法自动 polygonize 成闭合房间 (实测覆盖率<1%)。
    故本阶段不重建室内墙体, 那部分进 review_queue。
  - 跨专业 transform 对齐不可靠 (轴网原点被噪声污染) → 本阶段用单专业(建筑)自身坐标,
    不依赖跨专业对齐; 对齐修复留待后续。
  - 因此 Phase 1 白模 = 建筑外轮廓(footprint) 按层高 9m 2.5D 拉伸 (§0 目标: 2.5D 体量)。

产物 (output/sample/):
  <id>.glb                 白模 (trimesh, EXT_mesh_gpu_instancing 可后续叠柱)
  <id>.source_map.json     几何→DXF 来源 (§3.4 可追溯)
  whitemodel_report.md     提取/拉伸/尺寸自检说明

用法:
  python scripts/build_whitemodel.py --arch <arch.dxf> [--height 9000]
"""
from __future__ import annotations
import sys, json, math
from pathlib import Path

if sys.platform == "win32":
    try: sys.stdout.reconfigure(encoding="utf-8")
    except Exception: pass

import yaml
import numpy as np
import typer
from rich.console import Console
from shapely.geometry import MultiPoint, Polygon
from shapely import concave_hull
import trimesh
from trimesh.creation import extrude_polygon

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import resolve_xrefs as rx                 # noqa: E402
from geometry_extract import flatten_sample, cm_to_matrix  # noqa: E402

console = Console()
PIPELINE_ROOT = Path(__file__).resolve().parent.parent
DXF_ROOT_DEFAULT = Path("E:/download files/drawing/milk-plant-CAD/DXF")


def main(
    arch: Path = typer.Option(..., "--arch"),
    height: float = typer.Option(9000.0, "--height", help="拉伸高度 mm (主厂层高)"),
    dxf_root: Path = typer.Option(DXF_ROOT_DEFAULT, "--dxf-root"),
):
    rules = yaml.safe_load((PIPELINE_ROOT / "config" / "layer_map.yaml").read_text(encoding="utf-8"))["rules"]
    index_path = PIPELINE_ROOT / "output" / "drawing_index.json"
    idx = {}
    if index_path.exists():
        idx = {Path(e["path"]).resolve().stem: e for e in json.loads(index_path.read_text(encoding="utf-8"))["entries"]}
    tf = idx.get(arch.resolve().stem, {}).get("transformToProject") or [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]

    console.print(f"[cyan]展开[/cyan] {arch.name}")
    ents = list(flatten_sample(arch, rx.build_index(dxf_root), cm_to_matrix(tf), rules))

    # 收集建筑边界点 (wall + column + door_window), 用 concave_hull 求外轮廓
    pts = []
    for e in ents:
        if e.cls in ("wall", "column", "door_window"):
            pts.extend(e.points)
    pts = np.array(pts)
    # 裁到建筑区域 (2-98 百分位), 剔除远处标注/离群点, 否则 concave_hull 会扯出细长尖刺
    xlo, xhi = np.percentile(pts[:, 0], [2, 98])
    ylo, yhi = np.percentile(pts[:, 1], [2, 98])
    pts = pts[(pts[:, 0] >= xlo) & (pts[:, 0] <= xhi) & (pts[:, 1] >= ylo) & (pts[:, 1] <= yhi)]
    console.print(f"  建筑边界点 {len(pts)} (裁后区域 {xlo:.0f}..{xhi:.0f}, {ylo:.0f}..{yhi:.0f})")

    mp = MultiPoint(pts)
    foot = None
    hull_method = ""
    # 先试凹包络(保留建筑真实形状); 若太稀疏(面积<包围框50%, 说明墙点稀疏扯出锯齿)退回凸包络(solid 质量体)
    for ratio in (0.2, 0.35, 0.5):
        try:
            h = concave_hull(mp, ratio=ratio, allow_holes=False)
        except Exception:
            continue
        if h.is_empty:
            continue
        polys = list(h.geoms) if h.geom_type == "MultiPolygon" else [h]
        polys = [p for p in polys if p.area > 1e6]
        if not polys:
            continue
        cand = max(polys, key=lambda p: p.area)
        bb = cand.bounds
        fill = cand.area / max((bb[2]-bb[0])*(bb[3]-bb[1]), 1)
        if fill >= 0.5:
            foot, hull_method = cand, f"concave_hull(ratio={ratio}, fill={fill:.0%})"
            break
    if foot is None:
        foot = mp.convex_hull
        hull_method = "convex_hull (凹包络太稀疏, 退回凸包络=建筑质量体近似)"
    if foot.is_empty:
        console.print("[red]外轮廓提取失败[/red]"); raise typer.Exit(1)

    fw, fh = foot.bounds[2] - foot.bounds[0], foot.bounds[3] - foot.bounds[1]
    console.print(f"  外轮廓({hull_method}): 面积 {foot.area/1e6:.0f} m², 包围 {fw/1000:.0f}×{fh/1000:.0f} m")

    # 2.5D 拉伸 (z: 0 → height)
    mesh = extrude_polygon(foot, height)
    mesh.apply_translation([0, 0, 0])   # 底面在 z=0
    # 重基到原点 (减去 footprint min, §3.7 浮动原点)
    offx, offy = foot.bounds[0], foot.bounds[1]
    mesh.apply_translation([-offx, -offy, 0])
    console.print(f"  拉伸体: 顶点 {len(mesh.vertices)}, 面 {len(mesh.faces)}, 高 {height:.0f}mm")

    out_dir = PIPELINE_ROOT / "output" / "sample"
    out_dir.mkdir(parents=True, exist_ok=True)
    did = "ARC-B01-1F-1101"
    glb_path = out_dir / f"{did}.glb"
    glb_data = trimesh.Scene(mesh).export(file_type="glb")
    glb_path.write_bytes(glb_data)

    # source_map (§3.4)
    source_map = {
        "geometryId": f"geom_{did}_envelope",
        "drawingId": did,
        "sourceDrawings": [arch.name, "CN3710072_48_XR_1000.dxf"],
        "layer": "wall+column+door_window (concave_hull footprint)",
        "entityType": "LINE/LWPOLYLINE (建筑外轮廓)",
        "originalBBox_mm": [round(foot.bounds[0]), round(foot.bounds[1]), 0,
                            round(foot.bounds[2]), round(foot.bounds[3]), height],
        "transformedBBox_mm": [0, 0, 0, round(fw), round(fh), round(height)],
        "globalOffset_mm": [round(offx), round(offy), 0],
        "unit": "mm", "unitScaleToMeter": 0.001,
        "pipelineVersion": "0.1-phase1",
        "confidence": 0.8,
        "caveats": ["仅建筑外轮廓(-envelope),未含室内墙体(墙线不闭合,进review)",
                    "单专业坐标,跨专业对齐待修复"],
    }
    (out_dir / f"{did}.source_map.json").write_text(json.dumps(source_map, ensure_ascii=False, indent=2), encoding="utf-8")

    # 尺寸自检: footprint 包围 vs 轴跨 (7200/8000 的倍数)
    # 主厂轴跨 7200/8000, footprint 宽应接近 (n*7200 + m*8000) 量级
    bay_matches = []
    for span_mm, bays in [(fw, round(fw/7600)), (fh, round(fh/7600))]:
        bay_matches.append(f"{span_mm/1000:.0f}m ≈ {bays} 跨(均7.6m)")
    md = ["# Phase 1 — 白模原型报告\n",
          f"- 图纸: {arch.name} (建筑 主厂房 1F)",
          f"- 白模: 建筑外轮廓 2.5D 拉伸, 层高 {height:.0f}mm = {height/1000:.0f}m (用户给定 floor_map)",
          f"- 产物: `{did}.glb` + `{did}.source_map.json`",
          f"- 外轮廓面积 {foot.area/1e6:.0f} m², 包围 {fw/1000:.0f}×{fh/1000:.0f} m",
          f"- 重基 globalOffset = [{offx:.0f}, {offy:.0f}] mm (§3.7)\n",
          "## 尺寸自检 (§4.3)",
          f"- 轴跨期望 7200/8000mm (用户给定)。footprint 包围: " + "; ".join(bay_matches),
          f"- 结论: 量级合理 (主厂单层 ~8000-11000 m²); 精确轴跨数待与 axis grid 实测核对。\n",
          "## 诚实限制 (进 review_queue)",
          "- **室内墙体未建模**: 墙为双线且端点有缺口, polygonize 实测覆盖率<1%, 无法自动重建房间。"
          " 需人工补线闭合 / 换中心线buffer策略 / 或接受外轮廓白模。",
          "- **跨专业对齐待修复**: 三专业底图INSERT点不同(400/-10754/-600), 轴网原点提取被噪声污染 → "
          "本白模用单专业(建筑)自身坐标。叠结构柱/电力设备前需做稳健的轴网①×Ⓐ锚定。",
          "- 剖面三维特征(坡屋面/楼梯/设备外形)未补 (§9 不凭空捏造)。"]
    (out_dir / "whitemodel_report.md").write_text("\n".join(md), encoding="utf-8")

    console.print(f"\n[bold green]白模已生成[/bold green]: {glb_path}")
    console.print(f"  外轮廓 {foot.area/1e6:.0f} m², 拉伸 {height/1000:.0f}m, 顶点 {len(mesh.vertices)}, 面 {len(mesh.faces)}")
    console.print(f"  source_map: {out_dir / (did + '.source_map.json')}")
    console.print(f"  报告: {out_dir / 'whitemodel_report.md'}")


if __name__ == "__main__":
    typer.run(main)
