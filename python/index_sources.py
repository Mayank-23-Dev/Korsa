"""
Local Source & Diagram Indexer for Socratic Study Studio.
Scans any user-dropped directory tree (preserving nested folders/subfolders)
and extracts headings, page counts, and diagram/figure coordinates into JSON.
"""
import json
import os
import re
import sys
from pathlib import Path

IGNORE_DIRS = {
    "__pycache__",
    "node_modules",
    ".git",
    ".venv",
    "venv",
    ".study-studio",
    "dist",
    "dist-electron",
    "release",
}

TEXT_EXTS = {".md", ".txt", ".py", ".java", ".c", ".cpp", ".ts", ".tsx", ".js", ".json"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}
DOC_EXTS = {".pdf", ".docx", ".pptx"}
SUPPORTED_EXTS = TEXT_EXTS | IMAGE_EXTS | DOC_EXTS

FIG_PAT = re.compile(
    r"(?:^|\b)(?:FIG(?:URE)?|Figure|Fig\.|DIAGRAM|Diagram)\s*[-:#•]?\s*(\d+(?:\.\d+)?)([^\n]{0,140})",
    re.IGNORECASE,
)


def _clean_line(text: str, limit: int = 120) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    return cleaned[:limit]


def index_pdf(abs_path: Path, rel_path: str) -> dict:
    """Extract page count, TOC headings, text snippets, and diagram coordinates from a PDF."""
    import pymupdf

    headings = []
    diagrams = []
    page_summaries = []
    page_count = 0

    doc = pymupdf.open(str(abs_path))
    try:
        page_count = len(doc)
        # Extract outline / bookmarks first
        for level, title, page_num in doc.get_toc(simple=True):
            if title and page_num >= 1:
                headings.append({
                    "title": _clean_line(title, 100),
                    "level": int(level),
                    "page": int(page_num),
                })

        for page_idx in range(page_count):
            page = doc[page_idx]
            page_num = page_idx + 1
            rect = page.rect
            pw = float(rect.width) or 1.0
            ph = float(rect.height) or 1.0

            blocks = page.get_text("blocks")
            page_text_parts = []
            matched_on_page = False

            for blk in blocks:
                x0, y0, x1, y1, text, *_ = blk
                if not isinstance(text, str) or not text.strip():
                    continue
                page_text_parts.append(text.strip())

                for m in FIG_PAT.finditer(text):
                    matched_on_page = True
                    fig_num = m.group(1)
                    rest = _clean_line(m.group(2), 90).lstrip(":.- ")
                    label = f"Fig {fig_num}"
                    caption = f"{label}: {rest}" if rest else label
                    # Expand highlight box slightly above/below caption to frame nearby visual
                    norm_box = [
                        round(max(0.0, x0 / pw - 0.04), 4),
                        round(max(0.0, y0 / ph - 0.12), 4),
                        round(min(1.0, x1 / pw + 0.04), 4),
                        round(min(1.0, y1 / ph + 0.06), 4),
                    ]
                    diagrams.append({
                        "id": f"{rel_path}#p{page_num}-fig{fig_num}",
                        "file": rel_path,
                        "page": page_num,
                        "figLabel": label,
                        "caption": caption,
                        "bbox": norm_box,
                        "kind": "pdf-figure",
                    })

            # Detect embedded images or dense vector illustrations when no explicit "Fig" caption exists
            if not matched_on_page and page_num > 1:
                has_images = len(page.get_images(full=False)) > 0
                has_vectors = len(page.get_drawings()) > 35
                if has_images or has_vectors:
                    first_line = _clean_line(page_text_parts[0], 80) if page_text_parts else f"Visual Page {page_num}"
                    diagrams.append({
                        "id": f"{rel_path}#p{page_num}-visual",
                        "file": rel_path,
                        "page": page_num,
                        "figLabel": f"p.{page_num}",
                        "caption": f"Visual / Diagram (p. {page_num}): {first_line}",
                        "bbox": None,
                        "kind": "pdf-visual",
                    })

            joined = _clean_line(" ".join(page_text_parts), 220)
            if joined:
                page_summaries.append({"page": page_num, "snippet": joined})
                # Fallback heading detection from short top-of-page lines if TOC is empty
                if not headings and page_text_parts:
                    first_blk = _clean_line(page_text_parts[0], 90)
                    if 4 <= len(first_blk) <= 85:
                        headings.append({"title": first_blk, "level": 1, "page": page_num})
    finally:
        doc.close()

    return {
        "pageCount": page_count,
        "headings": headings[:80],
        "diagrams": diagrams[:80],
        "pageSummaries": page_summaries[:40],
    }


def index_markdown_or_text(abs_path: Path, rel_path: str) -> dict:
    """Extract headings and figure/diagram markers from Markdown or plain text files."""
    try:
        content = abs_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return {"pageCount": 1, "headings": [], "diagrams": [], "pageSummaries": []}

    headings = []
    diagrams = []
    lines = content.splitlines()
    last_heading = abs_path.stem

    for idx, line in enumerate(lines, start=1):
        hm = re.match(r"^(#{1,4})\s+(.+)$", line.strip())
        if hm:
            title = _clean_line(hm.group(2), 100)
            last_heading = title
            headings.append({"title": title, "level": len(hm.group(1)), "line": idx})
            continue

        # <!-- DIAGRAM_N --> or [FIG N: ...] or ![alt](src) or ```mermaid
        dm_comment = re.search(r"<!--\s*(DIAGRAM_\w+)\s*-->", line)
        dm_fig = re.search(r"\[FIG\s+(\d+)\s*:\s*([^\]]+)\]", line, re.IGNORECASE)
        dm_img = re.search(r"!\[([^\]]*)\]\(([^)]+)\)", line)
        if dm_comment:
            tag = dm_comment.group(1)
            diagrams.append({
                "id": f"{rel_path}#L{idx}",
                "file": rel_path,
                "line": idx,
                "figLabel": tag,
                "caption": f"{tag} ({last_heading})",
                "kind": "md-diagram",
            })
        elif dm_fig:
            fnum, fcap = dm_fig.group(1), _clean_line(dm_fig.group(2), 90)
            diagrams.append({
                "id": f"{rel_path}#L{idx}",
                "file": rel_path,
                "line": idx,
                "figLabel": f"FIG {fnum}",
                "caption": f"FIG {fnum}: {fcap}",
                "kind": "md-diagram",
            })
        elif dm_img:
            alt = _clean_line(dm_img.group(1) or Path(dm_img.group(2)).name, 80)
            diagrams.append({
                "id": f"{rel_path}#L{idx}",
                "file": rel_path,
                "line": idx,
                "figLabel": "Image",
                "caption": alt,
                "kind": "md-image",
            })
        elif line.strip().startswith("```mermaid"):
            diagrams.append({
                "id": f"{rel_path}#L{idx}",
                "file": rel_path,
                "line": idx,
                "figLabel": f"Diagram L{idx}",
                "caption": f"Mermaid Diagram ({last_heading})",
                "kind": "md-mermaid",
            })

    snippet = _clean_line(" ".join(lines[:20]), 240)
    return {
        "pageCount": 1,
        "headings": headings[:120],
        "diagrams": diagrams[:80],
        "pageSummaries": [{"page": 1, "snippet": snippet}] if snippet else [],
    }


def index_docx(abs_path: Path, rel_path: str) -> dict:
    """Extract headings and paragraph preview from Word .docx files."""
    from docx import Document

    headings = []
    preview = []
    doc = Document(str(abs_path))
    for p in doc.paragraphs:
        txt = _clean_line(p.text, 120)
        if not txt:
            continue
        style_name = (p.style.name or "").lower() if p.style else ""
        if "heading" in style_name or "title" in style_name:
            headings.append({"title": txt, "level": 1})
        elif len(preview) < 8:
            preview.append(txt)

    return {
        "pageCount": 1,
        "headings": headings[:60],
        "diagrams": [],
        "pageSummaries": [{"page": 1, "snippet": _clean_line(" ".join(preview), 220)}] if preview else [],
    }


def index_pptx(abs_path: Path, rel_path: str) -> dict:
    """Extract slide titles and slide image indicators from PowerPoint .pptx files."""
    from pptx import Presentation

    prs = Presentation(str(abs_path))
    headings = []
    diagrams = []
    summaries = []

    for idx, slide in enumerate(prs.slides, start=1):
        title_txt = ""
        if slide.shapes.title and slide.shapes.title.text:
            title_txt = _clean_line(slide.shapes.title.text, 100)
        if title_txt:
            headings.append({"title": title_txt, "level": 1, "page": idx})

        has_picture = any(shape.shape_type == 13 for shape in slide.shapes)  # PICTURE = 13
        if has_picture:
            diagrams.append({
                "id": f"{rel_path}#slide{idx}",
                "file": rel_path,
                "page": idx,
                "figLabel": f"Slide {idx}",
                "caption": f"Slide {idx}: {title_txt or 'Visual Diagram'}",
                "kind": "pptx-slide",
            })

        texts = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                t = _clean_line(shape.text_frame.text, 140)
                if t:
                    texts.append(t)
        if texts and len(summaries) < 30:
            summaries.append({"page": idx, "snippet": _clean_line(" ".join(texts), 200)})

    return {
        "pageCount": len(prs.slides),
        "headings": headings[:80],
        "diagrams": diagrams[:60],
        "pageSummaries": summaries,
    }


def _index_single_file(abs_path: Path, rel_path: str, parent_ctx: Path) -> tuple[dict, list]:
    ext = abs_path.suffix.lower()
    fname = abs_path.name
    size_bytes = abs_path.stat().st_size

    entry = {
        "relPath": rel_path,
        "name": fname,
        "ext": ext,
        "sizeBytes": size_bytes,
        "pageCount": 1,
        "headings": [],
        "diagramCount": 0,
        "pageSummaries": [],
    }
    diagrams = []

    try:
        if ext == ".pdf":
            res = index_pdf(abs_path, rel_path)
        elif ext in {".md", ".txt"}:
            res = index_markdown_or_text(abs_path, rel_path)
        elif ext == ".docx":
            res = index_docx(abs_path, rel_path)
        elif ext == ".pptx":
            res = index_pptx(abs_path, rel_path)
        elif ext in IMAGE_EXTS:
            res = {
                "pageCount": 1,
                "headings": [],
                "diagrams": [{
                    "id": rel_path,
                    "file": rel_path,
                    "figLabel": abs_path.stem,
                    "caption": f"{abs_path.parent.name}/{fname}" if abs_path.parent != parent_ctx else fname,
                    "kind": "image-file",
                }],
                "pageSummaries": [],
            }
        else:
            res = {"pageCount": 1, "headings": [], "diagrams": [], "pageSummaries": []}

        entry["pageCount"] = res["pageCount"]
        entry["headings"] = res["headings"]
        entry["diagramCount"] = len(res["diagrams"])
        entry["pageSummaries"] = res["pageSummaries"]
        diagrams = res["diagrams"]
    except Exception as exc:
        entry["error"] = str(exc)

    return entry, diagrams


def build_index(root_dir: Path, extra_paths: list[Path] | None = None) -> dict:
    files_meta = []
    all_diagrams = []

    def walk_dir(base_dir: Path, prefix: str = ""):
        for dirpath, dirnames, filenames in os.walk(base_dir):
            dirnames[:] = sorted(d for d in dirnames if d not in IGNORE_DIRS and not d.startswith("."))
            for fname in sorted(filenames):
                if fname.startswith("."):
                    continue
                abs_path = Path(dirpath) / fname
                if abs_path.suffix.lower() not in SUPPORTED_EXTS:
                    continue
                sub_rel = abs_path.relative_to(base_dir).as_posix()
                rel_path = f"{prefix}/{sub_rel}" if prefix else sub_rel
                try:
                    entry, diags = _index_single_file(abs_path, rel_path, base_dir)
                    files_meta.append(entry)
                    all_diagrams.extend(diags)
                except OSError:
                    continue

    walk_dir(root_dir)

    for extra in extra_paths or []:
        if not extra.exists():
            continue
        prefix = f"@linked/{extra.name}"
        if extra.is_dir():
            walk_dir(extra, prefix)
        elif extra.is_file() and extra.suffix.lower() in SUPPORTED_EXTS:
            try:
                entry, diags = _index_single_file(extra, prefix, extra.parent)
                files_meta.append(entry)
                all_diagrams.extend(diags)
            except OSError:
                continue

    return {
        "rootPath": str(root_dir),
        "totalFiles": len(files_meta),
        "totalDiagrams": len(all_diagrams),
        "files": files_meta,
        "diagrams": all_diagrams,
    }


def main():
    if len(sys.argv) < 2:
        print("Usage: python index_sources.py <project_root> [output_json] [extra_path ...]", file=sys.stderr)
        sys.exit(1)

    root = Path(sys.argv[1]).resolve()
    if not root.is_dir():
        print(f"Directory not found: {root}", file=sys.stderr)
        sys.exit(2)

    out_arg = sys.argv[2] if len(sys.argv) >= 3 else None
    extras = [Path(p).resolve() for p in sys.argv[3:]] if len(sys.argv) >= 4 else []

    result = build_index(root, extras)
    payload = json.dumps(result, ensure_ascii=False)
    if out_arg:
        out_path = Path(out_arg)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
        print(json.dumps({"ok": True, "totalFiles": result["totalFiles"], "totalDiagrams": result["totalDiagrams"]}))
    else:
        print(payload)


if __name__ == "__main__":
    main()
