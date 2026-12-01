# 体检报告解析

`ocr.py` 把体检 PDF 提取成文本与指标。插件在收到上传时调用它。

## 为什么用 RapidOCR

体检报告常用「微软雅黑」子集嵌入，ToUnicode 表只覆盖部分字符：表格数值往往读得对，
叙述段落却读成「您癿」「丌同」。Tesseract 的印刷体中文准确率约 92–94%，会把
「胡云飞」认成「胡云长」、「窦房结」认成「案房结」；RapidOCR 底层是 PaddleOCR 的
PP-OCR 模型，同一页实测关键项全对。

## 依赖

```
pip install rapidocr-onnxruntime pdfplumber
```

`pdftoppm` 来自 poppler-utils，负责把 PDF 渲染成图片。

## 用法

```sh
python3 ocr.py <report.pdf>            # 输出 JSON 到 stdout
python3 ocr.py <report.pdf> -o out.json
```

输出结构：

```json
{
  "text": "整份报告的文字…",
  "pages": 18,
  "observations": [
    {"name": "谷丙转氨酶", "value": "150.0", "unit": "U/L", "reference": "9-50", "abnormal": "偏高"}
  ],
  "findings": [{"title": "血脂异常", "body": "临床依据：…"}],
  "examDate": "2026-10-24",
  "institution": "上海市东方医院"
}
```
