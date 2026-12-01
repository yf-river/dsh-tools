#!/usr/bin/env python3
"""把体检报告 PDF 解析成结构化数据。

体检报告常用「微软雅黑」子集嵌入，ToUnicode 表只覆盖部分字符：表格数值往往读得对，
叙述段落却读成「您癿」「丌同」。Tesseract 的印刷体中文准确率约 92–94%，会把
「胡云飞」认成「胡云长」、「窦房结」认成「案房结」；RapidOCR 底层是 PaddleOCR 的
PP-OCR 模型，同一页实测关键项全对，所以这里用它。

输出 JSON：整份文字、指标列表、结论条目、体检日期与机构。

用法：ocr.py <report.pdf> [-o out.json] [--dpi 300]
"""
import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

# 数值后面可能跟的箭头，表示偏高或偏低。
FLAGS = {'↑': '偏高', '↓': '偏低', 'H': '偏高', 'L': '偏低'}
# 指标行：名称、数值、单位、参考范围。行内用至少两个空格分隔。
ROW = re.compile(
    r'^(?P<name>[\u4e00-\u9fa5A-Za-z0-9()（）%/\-\.\s]{2,24}?)\s{2,}'
    r'(?P<value>[0-9]+\.?[0-9]*)\s*(?P<flag>[↑↓HL]?)\s{2,}'
    r'(?P<unit>[^\s]{0,12})\s{2,}(?P<reference>.+)$')
# OCR 从字体子集里读出来的错字：这些字在正常中文里几乎不会出现，
# 上下文能唯一确定纠正方向。
FIX = {'癿': '的', '丌': '不', '叵': '号', '迚': '进', '吅': '合', '収': '发',
       '丏': '且', '冴': '况', '觃': '范', '叐': '受', '叏': '取', '隑': '隔'}
# 参考范围里的列举式写法（「合适<5.2|升高≥5.2且<6.2|很高≥6.2」）页面放不下，
# 抽第一个阈值更有用。
THRESHOLD = re.compile(r'([<>＜＞≤≥]=?\s*[\d.]+)')

# 不该当成指标的行：页眉页脚和签名。
SKIP = ('页', '姓名', '性别', '年龄', '编号', '日期', '医师', '医生', '项目名称', '检查')


def render(pdf: Path, dpi: int, into: Path) -> list[Path]:
    """把 PDF 每页渲染成 PNG；RapidOCR 读图片比读 PDF 稳。"""
    subprocess.run(['pdftoppm', '-r', str(dpi), '-png', str(pdf), str(into / 'page')], check=True)
    return sorted(into.glob('page-*.png'))


def read_page(image: Path, engine) -> str:
    """按阅读顺序拼一页文字：先按纵向位置分行，行内再按横向排序。

    同一行的判定用「纵向中心差小于半个字高」，不能只看行首坐标：
    表格里同一行的几列可能写得高低不齐，按行首合并会把不同行并到一起。
    """
    result, _ = engine(str(image))
    if not result:
        return ''
    boxes = []
    for box, text, _score in result:
        ys = [point[1] for point in box]
        xs = [point[0] for point in box]
        boxes.append({'top': min(ys), 'bottom': max(ys), 'centre': (min(ys) + max(ys)) / 2,
                      'left': min(xs), 'text': text, 'height': max(ys) - min(ys)})
    boxes.sort(key=lambda item: item['centre'])

    rows: list[list[dict]] = []
    for box in boxes:
        tolerance = max(box['height'], 8) / 2
        if rows and abs(box['centre'] - rows[-1][0]['centre']) <= tolerance:
            rows[-1].append(box)
        else:
            rows.append([box])
    # 同一行内按横坐标排序后拼接；列与列之间留两个空格，方便下游按列切分。
    return '\n'.join('  '.join(part['text'] for part in sorted(row, key=lambda item: item['left']))
                      for row in rows)


def observations(text: str) -> list[dict]:
    """从文字里抽指标。只认「名称  数值  单位  参考值」这种表格行。"""
    out: list[dict] = []
    seen: set[str] = set()
    for line in text.split('\n'):
        match = ROW.match(line.strip())
        if not match:
            continue
        name = re.sub(r'\s+', '', match.group('name'))
        if any(marker in name for marker in SKIP) or name in seen:
            continue
        seen.add(name)
        out.append({
            'name': name,
            'value': match.group('value'),
            'unit': match.group('unit').strip(),
            'reference': reference(match.group('reference')),
            'abnormal': FLAGS.get(match.group('flag'), ''),
        })
    return out


def repair(text: str) -> str:
    """把字体子集读错的高频字换回正字。"""
    for bad, good in FIX.items():
        text = text.replace(bad, good)
    return text


def reference(raw: str) -> str:
    """参考范围：先纠错，再取第一个阈值；取不到就原样截断。"""
    value = repair(raw).strip()
    match = THRESHOLD.search(value)
    if match:
        return match.group(1).replace('＜', '<').replace('＞', '>').replace(' ', '')
    return value[:40]


def findings(text: str) -> list[dict]:
    """切出「结论和建议」下的每一条：标题是异常项，正文是医生的解释。"""
    at = text.find('结论和建议')
    body = text[at:] if at >= 0 else text
    parts = re.split(r'\n(?=\d+、)', body)
    out: list[dict] = []
    for part in parts[1:]:
        lines = [line for line in part.strip().split('\n') if line.strip()]
        if not lines:
            continue
        title = re.sub(r'^\d+、', '', lines[0]).strip()
        detail = '\n'.join(lines[1:])
        if title and detail:
            out.append({'title': title, 'body': detail})
    return out


def metadata(text: str) -> dict:
    """取出体检日期与机构，页面上用来给报告命名。"""
    date = re.search(r'(20\d{2})[-年.](\d{1,2})[-月.](\d{1,2})', text)
    exam = f'{date.group(1)}-{int(date.group(2)):02d}-{int(date.group(3)):02d}' if date else ''
    head = text[:400]
    institution = next((line.strip() for line in head.split('\n')
                        if re.search(r'(医院|体检中心|门诊部)', line) and len(line.strip()) < 30), '')
    return {'examDate': exam, 'institution': institution}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf')
    parser.add_argument('-o', '--output')
    parser.add_argument('--dpi', type=int, default=300)
    args = parser.parse_args()

    try:
        from rapidocr_onnxruntime import RapidOCR
    except ImportError:
        print('缺少依赖：pip install rapidocr-onnxruntime', file=sys.stderr)
        return 2

    source = Path(args.pdf)
    engine = RapidOCR()
    pages: list[str] = []
    with tempfile.TemporaryDirectory() as work:
        for image in render(source, args.dpi, Path(work)):
            pages.append(read_page(image, engine))
    text = repair('\n'.join(pages))

    payload = {'text': text, 'pages': len(pages), 'observations': observations(text),
               'findings': findings(text), **metadata(text)}
    body = json.dumps(payload, ensure_ascii=False, indent=1)
    if args.output:
        Path(args.output).write_text(body, encoding='utf-8')
        print(f'已写出 {args.output}（{len(pages)} 页，{len(payload["observations"])} 项指标）')
    else:
        print(body)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
