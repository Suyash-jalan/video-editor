#!/usr/bin/env python3
"""Convert Cutline-Project-Report.md to a styled PDF using reportlab."""
import re
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.platypus import (
    BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer,
    Table, TableStyle, Preformatted, HRFlowable, KeepTogether,
)

IN = "Cutline-Project-Report.md"
OUT = "Cutline-Project-Report.pdf"

ACCENT = colors.HexColor("#E0507A")
DARK = colors.HexColor("#2B1B21")
SURFACE = colors.HexColor("#F7F3F4")
BORDER = colors.HexColor("#D9C9CC")
GREY = colors.HexColor("#5A4A4D")

# ----------------------------------------------------------------------------- styles
title_style = ParagraphStyle(
    "title", fontName="Helvetica-Bold", fontSize=22, leading=27,
    textColor=DARK, alignment=TA_LEFT, spaceAfter=2,
)
subtitle_style = ParagraphStyle(
    "subtitle", fontName="Helvetica", fontSize=11, leading=15,
    textColor=GREY, alignment=TA_LEFT, spaceAfter=10,
)
h1 = ParagraphStyle(
    "h1", fontName="Helvetica-Bold", fontSize=15, leading=19,
    textColor=ACCENT, spaceBefore=16, spaceAfter=6,
)
h2 = ParagraphStyle(
    "h2", fontName="Helvetica-Bold", fontSize=12, leading=15,
    textColor=DARK, spaceBefore=10, spaceAfter=4,
)
h3 = ParagraphStyle(
    "h3", fontName="Helvetica-Bold", fontSize=10.5, leading=13,
    textColor=DARK, spaceBefore=8, spaceAfter=3,
)
body = ParagraphStyle(
    "body", fontName="Helvetica", fontSize=9.3, leading=13,
    textColor=colors.black, alignment=TA_LEFT, spaceAfter=5,
)
body_lead = ParagraphStyle(
    "body_lead", parent=body, fontName="Helvetica-Bold",
)
code = ParagraphStyle(
    "code", fontName="Courier", fontSize=7.6, leading=9.6,
    textColor=colors.HexColor("#1F1F1F"),
)
code_block = ParagraphStyle(
    "code_block", fontName="Courier", fontSize=7.4, leading=9.2,
    textColor=colors.HexColor("#1F1F1F"),
)
bullet = ParagraphStyle(
    "bullet", parent=body, leftIndent=14, bulletIndent=4, spaceAfter=2.5,
)
table_cell = ParagraphStyle(
    "table_cell", fontName="Helvetica", fontSize=7.8, leading=9.6,
    textColor=colors.black,
)
table_cell_bold = ParagraphStyle(
    "table_cell_bold", parent=table_cell, fontName="Helvetica-Bold",
)
table_head = ParagraphStyle(
    "table_head", fontName="Helvetica-Bold", fontSize=7.9, leading=9.6,
    textColor=colors.white,
)
caption = ParagraphStyle(
    "caption", fontName="Helvetica-Oblique", fontSize=8.2, leading=11,
    textColor=GREY, spaceBefore=3, spaceAfter=8,
)
meta = ParagraphStyle(
    "meta", fontName="Helvetica", fontSize=8.6, leading=12,
    textColor=GREY, alignment=TA_LEFT, spaceAfter=2,
)

# ----------------------------------------------------------------------------- inline markup
def inline(text):
    """Convert minimal inline markdown: bold and inline code."""
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"`([^`]+)`", r"<font face='Courier' size='7.6'>\1</font>", text)
    return text

# ----------------------------------------------------------------------------- parse
with open(IN, "r", encoding="utf-8") as f:
    raw_lines = f.read().split("\n")

story = []
i = 0
n = len(raw_lines)

def flush_para(text, style):
    if text.strip():
        story.append(Paragraph(inline(text), style))

while i < n:
    line = raw_lines[i]

    # --- fenced code block ---
    if line.strip().startswith("```"):
        i += 1
        buf = []
        while i < n and not raw_lines[i].strip().startswith("```"):
            buf.append(raw_lines[i])
            i += 1
        i += 1  # skip closing fence
        block = "\n".join(buf)
        story.append(Preformatted(block, code_block))
        story.append(Spacer(1, 4))
        continue

    # --- horizontal rule ---
    if re.match(r"^---+\s*$", line):
        story.append(HRFlowable(width="100%", thickness=0.7, color=BORDER,
                                spaceBefore=6, spaceAfter=6))
        i += 1
        continue

    # --- table ---
    if line.strip().startswith("|"):
        rows = []
        while i < n and raw_lines[i].strip().startswith("|"):
            cells = [c.strip() for c in raw_lines[i].strip().strip("|").split("|")]
            rows.append(cells)
            i += 1
        # build paragraphs
        data = []
        for r_idx, row in enumerate(rows):
            data.append([Paragraph(inline(c), table_head if r_idx == 0 else table_cell)
                         for c in row])
        if data:
            col_w = None
            # equal-ish widths; first column slightly wider for key tables
            ncols = len(data[0])
            if ncols == 2:
                col_w = [68 * mm, 122 * mm]
            elif ncols == 3:
                col_w = [40 * mm, 42 * mm, 68 * mm]
            elif ncols == 4:
                col_w = [26 * mm, 26 * mm, 50 * mm, 48 * mm]
            elif ncols == 5:
                col_w = [15 * mm, 15 * mm, 38 * mm, 38 * mm, 44 * mm]
            else:
                col_w = None
            t = Table(data, colWidths=col_w, repeatRows=1)
            style = [
                ("BACKGROUND", (0, 0), (-1, 0), ACCENT),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1),
                 [colors.white, SURFACE]),
            ]
            t.setStyle(TableStyle(style))
            story.append(t)
            story.append(Spacer(1, 6))
        continue

    # --- heading ---
    m = re.match(r"^(#{1,3})\s+(.+)", line)
    if m:
        level = len(m.group(1))
        text = m.group(2).strip()
        if level == 1:
            story.append(Paragraph(text, h1))
            story.append(HRFlowable(width="100%", thickness=0.8, color=ACCENT,
                                    spaceBefore=1, spaceAfter=7))
        elif level == 2:
            story.append(Paragraph(text, h2))
        else:
            story.append(Paragraph(text, h3))
        i += 1
        continue

    # --- bullet list ---
    m = re.match(r"^\s*[-*]\s+(.+)", line)
    if m:
        items = [m.group(1)]
        i += 1
        while i < n:
            m2 = re.match(r"^\s*[-*]\s+(.+)", raw_lines[i])
            if m2:
                items.append(m2.group(1))
                i += 1
            else:
                break
        for it in items:
            story.append(Paragraph("&bull; " + inline(it), bullet))
        story.append(Spacer(1, 3))
        continue

    # --- paragraph (collect contiguous non-blank lines) ---
    buf = []
    while i < n and line.strip() and not line.strip().startswith("#") \
            and not line.strip().startswith("|") \
            and not re.match(r"^---+\s*$", line) \
            and not line.strip().startswith("```") \
            and not re.match(r"^\s*[-*]\s+", line):
        buf.append(line)
        i += 1
        if i < n:
            line = raw_lines[i]
    if buf:
        flush_para(" ".join(buf), body)
    else:
        # blank line: advance to avoid an infinite loop
        i += 1

# ----------------------------------------------------------------------------- doc build
def header_footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(ACCENT)
    canvas.setLineWidth(0.8)
    canvas.line(15 * mm, A4[1] - 14 * mm, A4[0] - 15 * mm, A4[1] - 14 * mm)
    canvas.setFont("Helvetica-Bold", 8)
    canvas.setFillColor(ACCENT)
    canvas.drawString(15 * mm, A4[1] - 12 * mm, "Cutline  |  Project Analysis Report")
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(GREY)
    canvas.drawRightString(A4[0] - 15 * mm, A4[1] - 12 * mm, "Generated 2026-12-15")
    # footer
    canvas.setStrokeColor(BORDER)
    canvas.setLineWidth(0.5)
    canvas.line(15 * mm, 14 * mm, A4[0] - 15 * mm, 14 * mm)
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(GREY)
    canvas.drawString(15 * mm, 10 * mm, "Local-first AI video editor  ·  Monorepo (pnpm)  ·  FFmpeg-based rendering")
    canvas.drawRightString(A4[0] - 15 * mm, 10 * mm, f"Page {doc.page}")
    canvas.restoreState()

doc = BaseDocTemplate(
    OUT, pagesize=A4,
    leftMargin=15 * mm, rightMargin=15 * mm,
    topMargin=18 * mm, bottomMargin=16 * mm,
    title="Cutline - Project Analysis Report",
    author="Cutline Project",
)
frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="main")
doc.addPageTemplates([PageTemplate(id="page", frames=[frame],
                                   onPage=header_footer)])

# title block
story.insert(0, Spacer(1, 6))
story.insert(0, Paragraph("Cutline", title_style))
story.insert(1, Paragraph(
    "A local-first video editor where instructions become editable, reversible "
    "timeline operations.", subtitle_style))

doc.build(story)
print(f"PDF written: {OUT}")
