#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
pipeline/geometry_extract.py — transform 感知的 XREF 树展开 + 候选几何提取 (Phase 1 地基)
======================================================================================

把一张图纸(宿主 + 解析后的 XREF 底图)的几何, 按「累积 INSERT 变换 → transformToProject」
拍平到项目坐标系, 按 layer_map 分类, 打源标签(source file/layer/handle, §3.4 可追溯)。

变换链 (列主序 4×4, §3.4 / glTF 约定):
  entity_local → (累积 XREF INSERT 变换) → host_world → transformToProject → project

只读: 仅读取 DXF, 绝不修改。
"""
from __future__ import annotations
import math, re, sys
from pathlib import Path
from dataclasses import dataclass, field
from typing import Iterator

import numpy as np
import ezdxf
from ezdxf.math import Matrix44

# 复用 Phase 0.5 脚本 (在同目录的 ../scripts)
_SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
if str(_SCRIPTS) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS))
import resolve_xrefs as rx  # noqa: E402


def cm_to_matrix(arr16: list[float]) -> Matrix44:
    """glTF 列主序 16 元素 → ezdxf Matrix44 (行主序构造)。"""
    M = np.zeros((4, 4))
    for r in range(4):
        for c in range(4):
            M[r][c] = arr16[c * 4 + r]
    return Matrix44(M.flatten().tolist())


def insert_matrix(ins: tuple[float, float], sx: float, sy: float, rot_deg: float) -> Matrix44:
    """INSERT 变换: 先缩放→旋转→平移 (点变换顺序)。"""
    return Matrix44.chain(
        Matrix44.translate(ins[0], ins[1], 0),
        Matrix44.z_rotate(math.radians(rot_deg)),
        Matrix44.scale(sx or 1.0, sy or 1.0, 1.0),
    )


def entity_points(e) -> tuple[list[tuple[float, float]] | None, bool]:
    """提取实体的 2D 点序列 + 是否闭合。圆/弧离散成多边形。"""
    t = e.dxftype()
    try:
        if t == "LWPOLYLINE":
            pts = [(p[0], p[1]) for p in e.get_points()]
            return pts, bool(getattr(e, "closed", False))
        if t == "POLYLINE":
            pts = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
            return pts, bool(getattr(e, "is_closed", False))
        if t == "LINE":
            s, en = e.dxf.start, e.dxf.end
            return [(s.x, s.y), (en.x, en.y)], False
        if t == "CIRCLE":
            c, r = e.dxf.center, e.dxf.radius
            return [(c.x + r * math.cos(2 * math.pi * i / 24), c.y + r * math.sin(2 * math.pi * i / 24))
                    for i in range(24)], True
        if t == "ARC":
            c, r = e.dxf.center, e.dxf.radius
            a0, a1 = math.radians(e.dxf.start_angle), math.radians(e.dxf.end_angle)
            return [(c.x + r * math.cos(a0 + (a1 - a0) * i / 24),
                     c.y + r * math.sin(a0 + (a1 - a0) * i / 24)) for i in range(25)], False
    except Exception:
        return None, False
    return None, False


@dataclass
class GEntity:
    etype: str
    layer: str
    handle: str
    cls: str                 # layer_map 归类
    points: list             # 项目坐标 [(x,y), ...]
    closed: bool
    source: str              # 来源文件名
    handle_src: str          # 完整 source id: file:layer:handle


def classify(layer: str, rules: list[dict]) -> str:
    norm = re.sub(r"^.*\$0\$", "", layer or "")
    for r in rules:
        if re.search(r["match"], norm, re.I):
            return r["class"]
    return "other"


def axis_anchor(ents, length_frac: float = 0.5) -> tuple[float | None, float | None]:
    """从「已拍平到世界坐标」的 axis_grid 线段求①轴X / Ⓐ轴Y。
    长度过滤(≥最长轴线×length_frac)剔除短杂散线。flatten 已含全部 XREF 变换, 故无需判断轴网在哪个文件。"""
    vlines: list[tuple[float, float]] = []   # (x, length)
    hlines: list[tuple[float, float]] = []
    for e in ents:
        if e.cls != "axis_grid" or len(e.points) != 2:
            continue
        (x1, y1), (x2, y2) = e.points[0], e.points[1]
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy)
        if L < 1000:
            continue
        if abs(dx) < 2 and abs(dy) > 1000:
            vlines.append((x1, abs(dy)))
        elif abs(dy) < 2 and abs(dx) > 1000:
            hlines.append((y1, abs(dx)))

    def _min_origin(lines):
        if not lines:
            return None
        maxL = max(L for _, L in lines)
        thr = maxL * length_frac
        xs = sorted(set(round(x / 200.0) * 200.0 for x, L in lines if L >= thr))
        return xs[0] if xs else None

    return _min_origin(vlines), _min_origin(hlines)


def flatten_sample(host: Path, index: dict, project_tf: Matrix44, rules: list[dict],
                   depth: int = 0, seen: set | None = None,
                   accum: Matrix44 | None = None) -> Iterator[GEntity]:
    """递归拍平: 宿主自身 + 模型空间里 INSERT 的 XREF (含嵌套), 应用累积变换 + transformToProject。"""
    if accum is None:
        accum = Matrix44()
    seen = seen or set()
    host = Path(host).resolve()
    if host in seen or depth > 8:
        return
    seen.add(host)
    try:
        doc = ezdxf.readfile(str(host))
    except Exception:
        return
    msp = doc.modelspace()

    # 1) 本文件模型空间实体
    for e in msp:
        pts, closed = entity_points(e)
        if pts is None or len(pts) < 1:
            continue
        try:
            layer = e.dxf.layer or ""
        except Exception:
            layer = ""
        try:
            handle = e.dxf.handle
        except Exception:
            handle = ""
        proj = []
        for x, y in pts:
            v = accum.transform((x, y, 0.0))
            v = project_tf.transform(v)
            proj.append((round(v.x, 1), round(v.y, 1)))
        yield GEntity(e.dxftype(), layer, handle, classify(layer, rules), proj, closed,
                      host.name, f"{host.name}:{layer}:{handle}")

    # 2) 模型空间里 INSERT 的 XREF (取每个 xref 块首个 INSERT 的变换), 递归
    done_xref = set()
    for e in msp:
        if e.dxftype() != "INSERT":
            continue
        try:
            bn = e.dxf.name
        except Exception:
            continue
        if bn in done_xref:
            continue
        blk = doc.blocks.get(bn) if bn else None
        flags = 0
        try:
            flags = int(getattr(getattr(blk, "block", None), "dxf", None).flags or 0)
        except Exception:
            pass
        if not (flags & (4 | 8)):      # 仅外部参照
            continue
        done_xref.add(bn)
        tpath = rx.find_xref_path(host, bn) or (bn + ".dwg")
        resolved = rx.resolve_path(tpath, host.parent, index)
        if not resolved:
            continue
        try:
            ip = e.dxf.insert
            mat = insert_matrix((ip.x, ip.y),
                                float(getattr(e.dxf, "xscale", 1) or 1),
                                float(getattr(e.dxf, "yscale", 1) or 1),
                                float(getattr(e.dxf, "rotation", 0) or 0))
        except Exception:
            mat = Matrix44()
        yield from flatten_sample(resolved, index, project_tf, rules, depth + 1, seen,
                                  Matrix44.chain(accum, mat))
