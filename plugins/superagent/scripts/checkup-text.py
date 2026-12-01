#!/usr/bin/env python3
"""把体检 PDF 提取成可读文本。

有的体检报告用「微软雅黑」子集嵌入，ToUnicode 表只覆盖了一部分字符：
表格里的数值往往正常，叙述段落却会读成「您癿」「丌同」这类错字。
这里先按字符频率找出可疑字，再用手工确认过的替换表纠正。

用法：checkup-text.py <report.pdf> [-o out.txt]
"""
import argparse
import collections
import pdfplumber

# 实测确认过的错字 -> 正字。只收在报告里真实出现、且上下文无歧义的。
FIXTURES = {
    '癿': '的', '丌': '不', '叵': '号', '迚': '进', '吅': '合',
    '収': '发', '丏': '且', '冴': '况', '觃': '范', '叐': '受',
    '叏': '取', '隑': '隔', '隒': '脸', '叴': '肾',
}

def common_chars() -> set:
    """GB2312 一级字库：正常中文里最常见的 3755 字。"""
    out = set()
    for hi in range(0xB0, 0xD8):
        for lo in range(0xA1, 0xFF):
            try:
                out.add(bytes([hi, lo]).decode('gb2312'))
            except UnicodeDecodeError:
                continue
    return out

def suspicious(text: str, common: set) -> collections.Counter:
    """不是常用字、也不是医学词里会出现的字，就当可疑。"""
    counts = collections.Counter()
    for ch in text:
        if '\u4e00' <= ch <= '\u9fff' and ch not in common:
            counts[ch] += 1
    return counts

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf')
    parser.add_argument('-o', '--output')
    args = parser.parse_args()

    pages = []
    with pdfplumber.open(args.pdf) as pdf:
        for page in pdf.pages:
            pages.append(page.extract_text() or '')
    raw = '\n\n'.join(f'--- 第 {i + 1} 页 ---\n{text}' for i, text in enumerate(pages))

    fixed = raw
    for bad, good in FIXTURES.items():
        fixed = fixed.replace(bad, good)

    # 替换后仍有可疑字时列出来，方便人工确认是不是又一个错字。
    rest = suspicious(fixed, common_chars())
    if rest:
        print('仍需人工确认的字：', rest.most_common(20))

    target = args.output or args.pdf.rsplit('.', 1)[0] + '.txt'
    with open(target, 'w', encoding='utf-8') as handle:
        handle.write(fixed)
    print(f'已写出 {target}（{len(fixed)} 字符）')

if __name__ == '__main__':
    main()
