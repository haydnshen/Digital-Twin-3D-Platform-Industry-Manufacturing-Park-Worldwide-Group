#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
resolve_xrefs.py — Phase 0.5 只读 XREF 解析器
=============================================

解决本项目"几何分散在外部参照"的问题 (见 reports/proxy_and_frame_report.md)。

关键事实 (Phase 0 实测):
  - XREF 引用的是 `.dwg`, 但磁盘上只有 ODA 转出的 `.dxf` → 须 .dwg→.dxf 映射。
  - XREF 路径在原始 DXF 文本里是相对文件名 (如 `TK-A1.dwg`), 块名 == 文件名 stem。
  - 标题块 `TK-A1` 与共享建筑底图 `CN3710072_48_XR_1000` 都是 XREF。

本脚本只读: 仅解析参照关系 + 统计每份文件的几何贡献,绝不修改任何 DXF。
复用 inspect_dxf.inspect_one() 获取每份文件的实体/bbox/代理/图层统计。

产物:
  reports/xref_dependency_tree.json   每份样本的参照解析树
  reports/xref_resolution_report.md   汇总: 可解析性 / 共享底图内容 / 嵌套深度 / 几何贡献

用法:
  python scripts/resolve_xrefs.py FILE1.dxf FILE2.dxf ...
  python scripts/resolve_xrefs.py --dir "<某专业目录>" --limit 3
"""
from __future__ import annotations
import sys, re, json
from pathlib import Path
from collections import Counter

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

import typer
from rich.console import Console
from rich.table import Table

# 复用 Phase 0 勘探逻辑
sys.path.insert(0, str(Path(__file__).resolve().parent))
import inspect_dxf as ix  # noqa: E402

console = Console()

DXF_ROOT_DEFAULT = Path("E:/download files/drawing/milk-plant-CAD/DXF")
MAX_DEPTH = 6
_PATH_RE = re.compile(rb"[A-Za-z0-9_\-.\\/:]+\.(?:dwg|dxf)")


def build_index(root: Path) -> dict[str, list[Path]]:
    """stem(文件名去扩展名) -> [路径...]。用于按文件名解析相对 XREF 路径。"""
    idx: dict[str, list[Path]] = {}
    if not root.exists():
        return idx
    for p in root.rglob("*.dxf"):
        idx.setdefault(p.stem, []).append(p)
    return idx


def _stem(path_str: str) -> str:
    s = re.split(r"[\\/]", path_str)[-1]
    return re.sub(r"\.(dwg|dxf)$", "", s, flags=re.I)


def find_xref_path(host_path: Path, block_name: str) -> str | None:
    """在宿主原始文本里找 stem==block_name 的 .dwg/.dxf 路径串。"""
    try:
        raw = host_path.read_bytes()
    except Exception:
        return None
    for m in _PATH_RE.finditer(raw):
        s = m.group().decode("latin-1", "ignore")
        if _stem(s).strip() == block_name.strip():
            return s
    return None


def resolve_path(target_str: str, host_dir: Path, index: dict) -> Path | None:
    """把 XREF 目标(.dwg 相对路径) 解析到磁盘上的 .dxf。
    策略: 同目录 > 同专业目录 > 全库首个同名。"""
    stem = _stem(target_str)
    cands = index.get(stem)
    if not cands:
        return None
    host_dir = Path(host_dir)
    # 1) 同目录
    for c in cands:
        if c.parent.resolve() == host_dir.resolve():
            return c
    # 2) 路径与宿主共享最多父级
    best, best_score = cands[0], -1
    for c in cands:
        cp = set(c.resolve().parts)
        hp = set(host_dir.resolve().parts)
        score = len(cp & hp)
        if score > best_score:
            best, best_score = c, score
    return best


def summarize_file(rep) -> dict:
    """从 inspect_one 结果里取关键统计。"""
    return {
        "file": rep.path.name,
        "path": str(rep.path),
        "model_entities": rep.model_entity_count,
        "proxy": rep.proxy_entity_count,
        "proxy_decodable": rep.proxy_with_graphic,
        "bbox_size": list(rep.bbox_size) if rep.bbox_ok else None,
        "load_mode": rep.load_mode,
        "top_layers": [
            {"layer": ln, "count": sum(c.values())}
            for ln, c in sorted(rep.per_layer.items(), key=lambda kv: sum(kv[1].values()), reverse=True)[:8]
        ],
    }


def resolve_tree(host_path: Path, index: dict, depth: int, seen: set, stats: dict) -> dict:
    """递归解析 XREF, 返回树。stats 累计全局统计。"""
    host_path = Path(host_path).resolve()
    node: dict = {"depth": depth, "block_in_parent": None}
    if host_path in seen:
        node["cycle"] = True
        node["file"] = host_path.name
        return node
    if depth > MAX_DEPTH:
        node["max_depth_hit"] = True
        return node
    seen = seen | {host_path}

    try:
        rep = ix.inspect_one(host_path)
    except Exception as e:
        node["file"] = host_path.name
        node["error"] = repr(e)
        stats["errors"] += 1
        return node

    node.update(summarize_file(rep))
    stats["files_inspected"] += 1

    children = []
    for xb in rep.xref_blocks:
        bname = xb["name"]
        tpath = find_xref_path(host_path, bname) or (bname + ".dwg")
        resolved = resolve_path(tpath, host_path.parent, index)
        child = {"block": bname, "target_str": tpath, "resolved_path": str(resolved) if resolved else None}
        if resolved:
            stats["resolved"] += 1
            stats["ref_edges"] += 1
            sub = resolve_tree(resolved, index, depth + 1, seen, stats)
            sub["block_in_parent"] = bname
            child["tree"] = sub
        else:
            stats["unresolved"] += 1
            child["unresolved"] = True
        children.append(child)
    node["xrefs"] = children
    return node


def collect_unique_geometry(node: dict, acc: set) -> int:
    """去重统计树内各文件的模型实体数 (同一文件被多宿主引用只计一次)。"""
    p = node.get("path")
    if p and p not in acc and not node.get("cycle") and not node.get("max_depth_hit"):
        acc.add(p)
        n = node.get("model_entities", 0) or 0
    else:
        n = 0
    for c in node.get("xrefs", []):
        if "tree" in c:
            n += collect_unique_geometry(c["tree"], acc)
    return n


def max_depth(node: dict) -> int:
    if not node.get("xrefs"):
        return node.get("depth", 0)
    return max([max_depth(c["tree"]) for c in node["xrefs"] if "tree" in c] + [node.get("depth", 0)])


def render_report(trees: list[dict], stats: dict, hosts: list[Path], out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    # 统计共享底图 (被多少宿主引用)
    shared: Counter = Counter()
    for t in trees:
        for c in t.get("xrefs", []):
            rp = c.get("resolved_path")
            if rp:
                shared[rp] += 1

    md = ["# Phase 0.5 — XREF 解析报告\n",
          f"- 宿主样本: {len(trees)}",
          f"- 全库 .dxf 索引: {stats['index_size']} 份",
          f"- 解析参照边: {stats['resolved']} 条成功 / {stats['unresolved']} 条未解析 / {stats['errors']} 份加载失败",
          "> 只读解析。磁盘只有 .dxf, XREF 引用 .dwg, 已做 .dwg→.dxf 映射。\n"]

    md.append("## 共享外部参照 (被多宿主引用)")
    if shared:
        for rp, cnt in shared.most_common():
            if cnt >= 1:
                md.append(f"- `{Path(rp).name}` — 被 {cnt} 个宿主引用 → `{rp}`")
    else:
        md.append("- (无)")
    md.append("")

    def _render_node(n: dict, indent: int):
        pad = "  " * indent
        if n.get("cycle"):
            md.append(f"{pad}- ↺ 环路: {n.get('file')}"); return
        if n.get("max_depth_hit"):
            md.append(f"{pad}- ⤓ 达到最大深度 {MAX_DEPTH}"); return
        if n.get("error"):
            md.append(f"{pad}- ✗ 加载失败 {n.get('file')}: {n['error']}"); return
        bbox = n.get("bbox_size")
        bbox_s = f"bbox≈{bbox[0]:.0f}×{bbox[1]:.0f}" if bbox else "bbox?"
        proxy = f", proxy={n['proxy']}" if n.get("proxy") else ""
        md.append(f"{pad}- `{n['file']}`: 模型实体={n.get('model_entities')}, {bbox_s}{proxy}")
        for ln in n.get("top_layers", []):
            md.append(f"{pad}    · 图层 `{ln['layer']}` ({ln['count']})")
        for c in n.get("xrefs", []):
            tag = "✓" if c.get("resolved_path") else "✗未解析"
            md.append(f"{pad}    └ [{tag}] 块 `{c['block']}` → {c.get('target_str')}"
                      + (f" → `{Path(c['resolved_path']).name}`" if c.get("resolved_path") else ""))
            if "tree" in c:
                _render_node(c["tree"], indent + 2)

    md.append("## 参照解析树")
    for t, h in zip(trees, hosts):
        uniq = collect_unique_geometry(t, set())
        md.append(f"\n### 宿主: {h.name}")
        md.append(f"本机模型实体={t.get('model_entities')} | 树内去重总实体(含XREF)={uniq} | 最大嵌套深度={max_depth(t)}")
        _render_node(t, 1)
    md.append("")

    md.append("## 结论 / 待确认")
    md.append("- 若共享底图 `CN3710072_48_XR_1000` 含大量墙/轮廓几何 → 白模主体来自它, 各专业图叠加其上。")
    md.append("- 标题块 `TK-A1` 解析后, 用其 INSERT 插入点做图框分割原点 (XREF 感知)。")
    md.append("- 未解析项需人工补 XREF 文件或修正路径。")
    out = out_dir / "xref_resolution_report.md"
    out.write_text("\n".join(md), encoding="utf-8")
    return out


app = typer.Typer(add_completion=False, help="Phase 0.5 只读 XREF 解析器")


@app.command()
def main(
    files: list[Path] = typer.Argument(None),
    dxf_root: Path = typer.Option(DXF_ROOT_DEFAULT, "--dxf-root"),
    scan_dir: Path = typer.Option(None, "--dir"),
    limit: int = typer.Option(None, "--limit"),
    out_dir: Path = typer.Option(Path("reports"), "--out-dir"),
):
    hosts: list[Path] = []
    if files:
        for f in files:
            (hosts.extend(sorted(f.rglob("*.dxf"))) if f.is_dir() else hosts.append(f) if f.suffix.lower() == ".dxf" else None)
    if scan_dir and scan_dir.exists():
        hosts.extend(sorted(scan_dir.rglob("*.dxf")))
    # 去重保序
    seen = set(); uniq = []
    for h in hosts:
        r = h.resolve()
        if r not in seen:
            seen.add(r); uniq.append(h)
    hosts = uniq[:limit] if limit else uniq

    if not hosts:
        console.print("[red]未指定宿主 DXF。[/red]"); raise typer.Exit(2)

    if out_dir == (Path.cwd() / "reports"):
        out_dir = Path(__file__).resolve().parent.parent / "reports"

    console.print(f"[bold]构建全库 .dxf 索引[/bold] ({dxf_root}) ...")
    index = build_index(dxf_root)
    console.print(f"  索引 {len(index)} 个不同 stem")

    stats = {"index_size": len(index), "resolved": 0, "unresolved": 0, "errors": 0,
             "files_inspected": 0, "ref_edges": 0}
    trees = []
    for h in hosts:
        console.print(f"[cyan]解析宿主[/cyan] {h.name} ...")
        trees.append(resolve_tree(h, index, 0, set(), stats))

    # 写 JSON 树
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "xref_dependency_tree.json").write_text(
        json.dumps(trees, ensure_ascii=False, indent=2), encoding="utf-8")

    md_path = render_report(trees, stats, hosts, out_dir)

    console.print(f"\n[bold green]完成[/bold green] 解析 {stats['resolved']} 成功 / {stats['unresolved']} 未解析")
    console.print(f"  报告: {md_path}")
    console.print(f"  树:   {out_dir / 'xref_dependency_tree.json'}")

    tbl = Table("宿主", "本机实体", "树内去重总实体", "最大深度", "XREF解析", "加载文件数")
    for t, h in zip(trees, hosts):
        tbl.add_row(h.name[:34], str(t.get("model_entities")),
                    str(collect_unique_geometry(t, set())), str(max_depth(t)),
                    f"{sum(1 for c in t.get('xrefs',[]) if c.get('resolved_path'))}/{len(t.get('xrefs',[]))}",
                    str(stats["files_inspected"]))
    console.print(tbl)


if __name__ == "__main__":
    app()
