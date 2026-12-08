"""Build public/atlas/review/answer-sheet.pdf: the Atlas Phase 1 review questions as a fillable PDF.

Reviewers can tick and type in it on a computer and save it, or print it and write on it. The questions come from
src/data/atlasReviewQuestions.json, the same file the web page (src/pages/atlas/review/) reads, so the two cannot drift.

Usage (repository root): python3 -I scripts/atlas/build_review_answer_sheet.py
Needs reportlab.
"""
import json
from pathlib import Path

from reportlab.lib.colors import HexColor, black, white
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((ROOT / 'src/data/atlasReviewQuestions.json').read_text())
OUT = ROOT / 'public/atlas/review/answer-sheet.pdf'
CONTACT = 'mycoview@mycoview.com'
PAGE_URL = 'mycoview.com/atlas/review'

W, H = letter
M = 0.75 * inch
INK, MUTED, LINE = HexColor('#1f1d1a'), HexColor('#5c574f'), HexColor('#b9b2a4')
q_style = ParagraphStyle('q', fontName='Helvetica-Bold', fontSize=11, leading=14.5, textColor=INK)
r_style = ParagraphStyle('r', fontName='Helvetica-Oblique', fontSize=9.5, leading=12.5, textColor=MUTED)
body = ParagraphStyle('b', fontName='Helvetica', fontSize=10, leading=13.5, textColor=INK)


def para(c, text, style, x, y, width):
    p = Paragraph(text, style)
    _, h = p.wrapOn(c, width, H)
    p.drawOn(c, x, y - h)
    return y - h


def footer(c, page):
    c.setFont('Helvetica', 8.5)
    c.setFillColor(MUTED)
    c.drawString(M, 0.5 * inch, f'{DATA["title"]} · {PAGE_URL}')
    c.drawRightString(W - M, 0.5 * inch, f'Page {page}')
    c.setFillColor(INK)


def build():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(OUT), pagesize=letter)
    c.setTitle(DATA['title'])
    c.setAuthor('MycoView')
    c.setSubject('Answer sheet for Reviewer 1 and Reviewer 2')
    form = c.acroForm
    width = W - 2 * M
    page = 1

    # Heading and instructions
    y = H - M
    c.setFont('Helvetica-Bold', 17)
    c.drawString(M, y - 14, DATA['title'])
    y -= 26
    y = para(c, (f'Written {DATA["date"]}. Read the review packet at <b>{PAGE_URL}</b> first. '
                 'For each question, tick one box and add a comment if you like. You can fill this in on a computer '
                 f'and save it, or print it and write on it. Send it back to <b>{CONTACT}</b>.'), body, M, y - 6, width)
    y = para(c, ('“Beyond me” is a good answer whenever a question needs expertise you do not have. '
                 'Please answer on your own, before comparing notes with the other reviewer.'), body, M, y - 6, width)

    # Reviewer and date
    y -= 22
    c.setFont('Helvetica-Bold', 10.5)
    c.drawString(M, y, 'Reviewer:')
    x = M + 62
    for k in ('1', '2'):
        form.radio(name='reviewer', value=f'Reviewer{k}', x=x, y=y - 3, size=13, buttonStyle='check', shape='square', borderWidth=1,
                   borderColor=INK, fillColor=white, textColor=INK, forceBorder=True, tooltip=f'Reviewer {k}')
        c.setFont('Helvetica', 10.5)
        c.drawString(x + 18, y, f'Reviewer {k}')
        x += 95
    c.setFont('Helvetica-Bold', 10.5)
    c.drawString(x + 20, y, 'Date:')
    form.textfield(name='date', x=x + 55, y=y - 5, width=120, height=17, borderColor=LINE, fillColor=white,
                   textColor=INK, fontSize=10, tooltip='Date', forceBorder=True)
    y -= 22

    # Questions
    for i, q in enumerate(DATA['questions'], 1):
        tmp = Paragraph(f'{i}. {q["question"]}', q_style)
        _, hq = tmp.wrap(width, H)
        tmp2 = Paragraph(f'Our recommendation: {q["recommendation"]}', r_style)
        _, hr = tmp2.wrap(width - 16, H)
        need = 12 + hq + 4 + hr + 10 + 16 + 8 + 46 + 12
        if y - need < 0.85 * inch:
            footer(c, page)
            c.showPage()
            page += 1
            y = H - M
        y -= 12
        c.setStrokeColor(LINE)
        c.setLineWidth(0.6)
        c.line(M, y + 6, W - M, y + 6)
        y = para(c, f'{i}. {q["question"]}', q_style, M, y, width)
        y = para(c, f'Our recommendation: {q["recommendation"]}', r_style, M + 16, y - 4, width - 16)
        y -= 22
        x = M + 16
        for choice in DATA['choices']:
            form.radio(name=f'q{i}', value=choice.replace(' ', ''), x=x, y=y - 3, size=13, buttonStyle='check', shape='square', borderWidth=1,
                       borderColor=INK, fillColor=white, textColor=INK, forceBorder=True, tooltip=f'Question {i}: {choice}')
            c.setFont('Helvetica', 10.5)
            c.setFillColor(INK)
            c.drawString(x + 18, y, choice)
            x += 112
        y -= 14
        c.setFont('Helvetica', 9)
        c.setFillColor(MUTED)
        c.drawString(M + 16, y - 8, 'Comments:')
        c.setFillColor(INK)
        form.textfield(name=f'q{i}_comments', x=M + 70, y=y - 48, width=width - 70, height=46, borderColor=LINE,
                       fillColor=white, textColor=INK, fontSize=9.5, fieldFlags='multiline', tooltip=f'Question {i}: comments',
                       forceBorder=True)
        y -= 52

    # Anything else
    if y - 140 < 0.85 * inch:
        footer(c, page)
        c.showPage()
        page += 1
        y = H - M
    y -= 18
    c.line(M, y + 6, W - M, y + 6)
    y = para(c, '<b>Anything else?</b> Anything in the packet that was confusing, or any risk we have missed.', body, M, y, width)
    form.textfield(name='anything_else', x=M, y=y - 112, width=width, height=106, borderColor=LINE, fillColor=white,
                   textColor=INK, fontSize=9.5, fieldFlags='multiline', tooltip='Anything else', forceBorder=True)
    y -= 130
    para(c, f'Thank you. Please send this sheet to <b>{CONTACT}</b>.', body, M, y, width)
    footer(c, page)
    c.save()
    print(f'{OUT.relative_to(ROOT)}: {page} pages')


if __name__ == '__main__':
    build()
