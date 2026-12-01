#!/usr/bin/env python3
"""用 RapidOCR 把体检 PDF 提取成文本。

体检报告常用「微软雅黑」子集嵌入，ToUnicode 表只覆盖部分字符：表格数值往往正常，
叙述段落却读成「您癿」「丌同」。Tesseract 的印刷体中文准确率约 92-94%，会把
「胡云飞」认成「胡云长」、「窦房结」认成「案房结」；RapidOCR 底层是 PaddleOCR 的
PP-OCR 模型，同一页实测关键项全对，所以这里用它。

用法：checkup-ocr.py <report.pdf> [-o out.txt] [--dpi 300]
"""
import argparse
import subprocess
import tempfile
from pathlib import Path

from rapidocr_onnxruntime import RapidOCR


def render(pdf: Path, dpi: int, into: Path) -> list[Path]:
    """把 PDF 每页渲染成 PNG；RapidOCR 读图片比读 PDF 稳。"""
    subprocess.run(['pdftoppm', '-r', str(dpi), '-png', str(pdf), str(into / 'page')], check=True)
    return sorted(into.glob('page-*.png'))


def read(image: Path, engine: RapidOCR) -> str:
    """按阅读顺序拼一页的文字：先按纵向位置分行，行内再按横向排序。"""
    result, _ = engine(str(image))
    if not result:
        return ''
    lines: dict[int, list[tuple[int, str]]] = {}
    for box, text, _score in result:
        top = min(point[1] for point in box)
        left = min(point[0] for point in box)
        # 同一行的高度差在 20px 以内，归到同一行。
        key = next((existing for existing in lines if abs(existing - top) < 20), int(top))
        lines.setdefault(key, []).append((int(left), text))
    return '\n'.join(''.join(part for _, part in sorted(lines[key])) for key in sorted(lines))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf')
    parser.add_argument('-o', '--output')
    parser.add_argument('--dpi', type=int, default=300)
    args = parser.parse_args()

    source = Path(args.pdf)
    engine = RapidOCR()
    pages: list[str] = []
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        for index, image in enumerate(render(source, args.dpi, directory)):
            pages.append(f'--- 第 {index + 1} 页 ---\n{read(image, engine)}')
    text = '\n\n'.join(pages)

    target = Path(args.output or source.with_suffix('.txt'))
    target.write_text(text, encoding='utf-8')
    print(f'已写出 {target}（{len(text)} 字符，{len(pages)} 页）')


if __name__ == '__main__':
    main()
