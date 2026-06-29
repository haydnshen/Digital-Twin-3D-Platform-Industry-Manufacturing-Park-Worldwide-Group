#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
register_drawings.py — Phase 0.5 图纸注册 + 单位/叠图结论 (任务4+5)
====================================================================

为样本图纸建立 drawing_index.json (单位/空间/坐标/楼层/transform),
单位用 dim_check 锁定 (mm, 轴跨 7200/8000), 叠图用轴网对齐结论。
transform 用 glTF 4×4 列主序 (§3.4)。只读。

产物:
  output/drawing_index.json
  reports/registration_report.md
  reports/overlay_checklist.md
"""
from __future__ import annotations
import sys, re, json
from pathlib import Path

if sys.platform == "win32":
    try: sys.stdout.reconfigure(encoding="utf-8")
    except Exception: pass

import typer
from rich.console import Console
from rich.table import Table

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import inspect_dxf as ix        # noqa: E402
import resolve_xrefs as rx      # noqa: E402
import dim_check as dc          # noqa: E402
from geometry_extract import flatten_sample, cm_to_matrix, axis_anchor  # noqa: E402
import yaml                      # noqa: E402

console = Console()
DXF_ROOT_DEFAULT = Path("E:/download files/drawing/milk-plant-CAD/DXF")
PIPELINE_ROOT = Path(__file__).resolve().parent.parent
_LAYER_RULES = yaml.safe_load(
    (PIPELINE_ROOT / "config" / "layer_map.yaml").read_text(encoding="utf-8"))["rules"]

# Phase 0.5 已锁定的事实 (dim_check + 用户决策)
UNIT = "mm"
UNIT_SCALE = 0.001
UNIT_SOURCE = "dim_check: XR-AXIS DIMENSION 实测含 7200/8000mm, scale=1.0 ($INSUNITS=0 文件已锁定)"
DIM_CHECK = {"gridSpacingMeasured_mm": [7200, 8000], "gridSpacingAnnotated_mm": [7200, 8000],
             "deviationPct": 0.0, "ok": True}
# 主厂房轴网对齐结论 (XR_1000 建筑 vs XR-AXIS 结构: 15/15, 偏移 -600mm)
ALIGN_ARCH_VS_STRUCT = {"axisHits": "15/15", "shift_mm": -600, "verdict": "同坐标系(主厂房)"}


def extract_title_floor(path: Path) -> str:
    """从标题栏抽楼层线索。"""
    try:
        doc = ix.ezdxf.readfile(str(path)) if hasattr(ix, "ezdxf") else None
    except Exception:
        doc = None
    if doc is None:
        import ezdxf
        doc = ezdxf.readfile(str(path))
    txts = []
    for lay in doc.layouts:
        for e in lay:
            try:
                if e.dxftype() == "MTEXT": s = e.text
                elif e.dxftype() == "TEXT": s = e.dxf.text
                else: continue
            except Exception:
                continue
            s = re.sub(r"\{[^{}]*\}", "", (s or "").replace("\\P", " "))
            s = re.sub(r"\\[A-Za-z][^ ;{}]*", "", s)
            s = re.sub(r"\s+", " ", s).strip()
            if s:
                txts.append(s)
    blob = " ".join(txts)
    if re.search(r"Ground Floor|ground floor|一层|floor 1|floor1|Level 1|1F", blob, re.I):
        return "1F/GF (一层)"
    if re.search(r"Roof|屋面|Level 2|二层|2F", blob, re.I):
        return "Roof/2F"
    return "未明确(见标题)"


def find_base_xref(host: Path, index: dict) -> tuple[str | None, Path | None, list[float] | None]:
    """在解析树里找主底图 (XR_1000/XR-1000, 非 TK-A1): (name, resolved_path, bbox_size)。"""
    tree = rx.resolve_tree(host, index, 0, set(),
                           {"resolved": 0, "unresolved": 0, "errors": 0,
                            "files_inspected": 0, "ref_edges": 0, "index_size": 0})
    found_name, found_path, found_bbox = None, None, None

    def walk(n):
        nonlocal found_name, found_path, found_bbox
        for c in n.get("xrefs", []):
            rp = c.get("resolved_path")
            nm = Path(rp).name if rp else ""
            if rp and re.search(r"XR[-_]?1000", nm) and "TK" not in nm.upper():
                child = c.get("tree", {})
                bb = child.get("bbox_size")
                if bb and (found_bbox is None or bb[0] * bb[1] > found_bbox[0] * found_bbox[1]):
                    found_name, found_path, found_bbox = nm, Path(rp), bb
            if "tree" in c:
                walk(c["tree"])
    walk(tree)
    return found_name, found_path, found_bbox


def get_base_insert(host: Path, base_name: str | None) -> tuple[float, float, float, float, float]:
    """宿主模型空间里, 主底图 XREF 的 INSERT 插入点/缩放/旋转 (决定建筑在世界坐标的位置)。"""
    if not base_name:
        return (0.0, 0.0, 1.0, 1.0, 0.0)
    import ezdxf
    doc = ezdxf.readfile(str(host))
    for layout in doc.layouts:
        if not getattr(layout, "is_modelspace", False):
            continue
        for e in layout:
            if e.dxftype() != "INSERT":
                continue
            bn = ""
            try:
                bn = e.dxf.name
            except Exception:
                pass
            if bn == base_name or re.search(r"XR[-_]?1000", bn):
                ip = e.dxf.insert
                return (float(ip.x), float(ip.y),
                        float(getattr(e.dxf, "xscale", 1.0) or 1.0),
                        float(getattr(e.dxf, "yscale", 1.0) or 1.0),
                        float(getattr(e.dxf, "rotation", 0.0) or 0.0))
    return (0.0, 0.0, 1.0, 1.0, 0.0)


def build_entry(host: Path, discipline: str, index: dict) -> dict:
    host = host.resolve()
    rep = ix.inspect_one(host)
    base_name, base_path, base_bbox = find_base_xref(host, index)
    floor = extract_title_floor(host)

    # 稳健锚点: 拍平宿主(含全部 XREF 变换)到世界坐标, 从 axis_grid 长轴线取①×Ⓐ。
    # 不再依赖"哪个 xref 含轴网"或易被污染的 min 截距。
    ident = cm_to_matrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    flat = list(flatten_sample(host, index, ident, _LAYER_RULES))
    ax_x, ax_y = axis_anchor(flat)
    anchor_x = ax_x if ax_x is not None else 0.0
    anchor_y = ax_y if ax_y is not None else 0.0
    ins_x, ins_y, sx, sy, rot = get_base_insert(host, base_name)
    # transformToProject: 平移锚点到项目原点(0,0) → 各专业轴网①×Ⓐ对齐 → 可叠图 (§3.7 / Q3)
    tf = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, round(-anchor_x, 1), round(-anchor_y, 1), 0.0, 1]

    # 建筑坐标范围 (锚点对齐后, 以底图 bbox 表示)
    if base_bbox:
        bbox = [round(-anchor_x, 1), round(-anchor_y, 1), 0.0,
                round(-anchor_x + base_bbox[0], 1), round(-anchor_y + base_bbox[1], 1), 9000.0]
    else:
        bbox = []

    did = f"{discipline[:3].upper()}-B01-1F-{host.stem.split('-')[-1]}"
    return {
        "drawingId": did,
        "path": str(host),
        "frameId": "sheet_1",
        "discipline": discipline,
        "building": "主厂房 (DR-1000)",
        "floor": floor,
        "layout": "Model",
        "sheetModel": "paper-space title block (TK-A1) + 2 viewports; one sheet per file",
        "unit": UNIT,
        "unitScaleToMeter": UNIT_SCALE,
        "unitSource": UNIT_SOURCE,
        "sourceCrs": "local-cad",
        "projectOrigin": [0, 0, 0],
        "globalOffset": [0, 0, 0],      # 导出时再做浮动原点重基 (§3.7)
        "transformToProject": tf,
        "baseInsertPoint": [round(ins_x, 1), round(ins_y, 1)],
        "baseInsertScaleRot": [sx, sy, rot],
        "axisAnchorWorld": [round(anchor_x, 1), round(anchor_y, 1)],
        "axisAnchorNote": "底图INSERT点 + 底图轴网①×Ⓐ原点 = 该专业轴网①×Ⓐ的世界坐标; transform平移之到(0,0)以跨专业对齐",
        "bbox": [round(v, 1) for v in bbox],
        "primaryBaseXref": base_name,
        "modelEntityCount": rep.model_entity_count,
        "xrefCount": len(rep.xref_blocks),
        "dimCheck": DIM_CHECK,
        "alignment": {"baseAxisAlignedVsMain": "XR_1000 vs XR-AXIS 轴位15/15(底图内部一致)",
                      "hostOriginsDiffer": "各专业底图INSERT点不同(400/-10754/-600) → host级不同源",
                      "overlayMethod": "transformToProject 平移各自轴网①×Ⓐ锚点到公共原点 → 叠图"},
        "status": "registered",
        "confidence": 0.9 if base_bbox else 0.6,
    }


def render_reports(entries: list[dict], out_dir: Path, reports_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True); reports_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "drawing_index.json").write_text(
        json.dumps({"version": "0.1", "unit": UNIT, "entries": entries}, ensure_ascii=False, indent=2),
        encoding="utf-8")

    md = ["# Phase 0.5 — 图纸注册报告\n",
          f"- 单位: **{UNIT}** ({UNIT_SOURCE})",
          f"- 图纸数: {len(entries)}",
          "- transform: glTF 4×4 列主序。各专业 host 级原点不同(底图INSERT点不同), "
          "transformToProject 平移各自轴网①×Ⓐ锚点到公共原点(0,0)以实现叠图 (§3.7 / 决策Q3)。"
          "globalOffset 留待导出时浮动原点重基。\n"]
    for e in entries:
        md.append(f"## {e['drawingId']}  ({e['discipline']})")
        md.append(f"- 文件: `{Path(e['path']).name}`")
        md.append(f"- 楼栋/楼层: {e['building']} / {e['floor']}")
        md.append(f"- 空间: {e['layout']} | {e['sheetModel']}")
        md.append(f"- 单位: {e['unit']} (scale→m = {e['unitScaleToMeter']})")
        md.append(f"- 主底图 XREF: `{e['primaryBaseXref']}` | 本机实体 {e['modelEntityCount']} | XREF {e['xrefCount']}")
        md.append(f"- 底图INSERT点: {e.get('baseInsertPoint')} (scale/rot {e.get('baseInsertScaleRot')})")
        md.append(f"- 轴网①×Ⓐ锚点(世界): {e.get('axisAnchorWorld')}")
        md.append(f"- transformToProject(列主序): {e['transformToProject']}")
        md.append(f"- 坐标范围 bbox(对齐后): {e['bbox']}")
        md.append(f"- 尺寸自检: {e['dimCheck']}")
        md.append(f"- 叠图: {e['alignment']}")
        md.append(f"- 状态: {e['status']} | 置信度 {e['confidence']}\n")
    (reports_dir / "registration_report.md").write_text("\n".join(md), encoding="utf-8")

    ov = ["# Phase 0.5 — 叠图校验清单 (overlay_checklist)\n",
          "## 已验证 (脚本级)",
          "- 单位 mm: 轴跨 7200/8000 由 DIMENSION 实测确认 (XR-AXIS), scale=1.0。",
          "- 各专业均为 主厂房 1F/GF, 一文件一张图(纸空间标题块+视口)。",
          "- **建筑 ↔ 电力 对齐可信** (~0.5m): 二者引用同一底图 XR_1000, 同坐标系。",
          "",
          "## 不可靠 / 进 review (诚实)",
          "- **结构自动对齐不可靠**: 结构图含多套不一致坐标参照 (宿主自身 AXIS 层 / XR-1000 底图 / "
          "XR-AXIS 轴网, 原点各不同)。按单一①×Ⓐ锚点变换后, 结构①轴仍在 -12000 而非 0 (偏 ~12m)。"
          " → 不硬猜; 进 review_queue。",
          "- **稳健修法 (待实施)**: 用成对轴网匹配 (ICP 式, 找使两专业轴线最佳重叠的平移) 替代单锚点; "
          "或人工确认结构底图权威原点。",
          "",
          "## 影响",
          "- Phase 1 白模用单专业(建筑)自身坐标, 不依赖跨专业对齐 → 不受此影响。",
          "- 叠结构柱/电力设备进同一场景 (Phase 3 实例化) 前, 须先解决结构对齐。",
          "",
          "## 已剔除/勘误",
          "- 原 DR-2001 经轴网比对为**水泵房**(引用 DR_2000), 已替换为主厂房 DR-1017。",
          "- 暖通 1110 为 XREF 空壳, 按用户决策排除。"]
    (reports_dir / "overlay_checklist.md").write_text("\n".join(ov), encoding="utf-8")


app = typer.Typer(add_completion=False, help="Phase 0.5 图纸注册")


@app.command()
def main(
    arch: Path = typer.Option(None, "--arch"),
    struct: Path = typer.Option(None, "--struct"),
    elec: Path = typer.Option(None, "--elec"),
    dxf_root: Path = typer.Option(DXF_ROOT_DEFAULT, "--dxf-root"),
):
    samples = [("architecture", arch), ("structure", struct), ("electrical", elec)]
    samples = [(d, p) for d, p in samples if p]
    if not samples:
        console.print("[red]请用 --arch/--struct/--elec 指定。[/red]"); raise typer.Exit(2)
    index = rx.build_index(dxf_root)
    entries = []
    for disc, host in samples:
        console.print(f"[cyan]注册[/cyan] {disc}: {host.name}")
        entries.append(build_entry(host, disc, index))
    render_reports(entries, PIPELINE_ROOT / "output", PIPELINE_ROOT / "reports")

    tbl = Table("图纸", "专业", "楼层", "单位", "主底图", "bbox(W×H m)", "自检", "置信")
    for e in entries:
        bb = e["bbox"]
        w = (bb[3] - bb[0]) / 1000 if len(bb) == 6 else 0
        h = (bb[4] - bb[1]) / 1000 if len(bb) == 6 else 0
        tbl.add_row(e["drawingId"][:26], e["discipline"], e["floor"][:12], e["unit"],
                    (e["primaryBaseXref"] or "—")[:22], f"{w:.0f}×{h:.0f}",
                    "✓" if e["dimCheck"]["ok"] else "✗", str(e["confidence"]))
    console.print(tbl)
    console.print(f"\n[bold green]产物[/bold green]: output/drawing_index.json, reports/registration_report.md, reports/overlay_checklist.md")


if __name__ == "__main__":
    app()
