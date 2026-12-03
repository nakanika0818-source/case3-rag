"""Extract page-aware text chunks from one or more sample PDFs."""

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from tempfile import NamedTemporaryFile

from pypdf import PdfReader
from pypdf.errors import PdfReadError

MAX_LENGTH = 900
OVERLAP_LIMIT = 150
# NFKCでは変換されない部首用の文字（U+2ED1、U+2EA0）を通常の漢字に置き換える
RADICAL_MAP = {0x2ED1: "長", 0x2EA0: "民"}
SENTENCE_END = re.compile(r"(?<=[。！？])\s*|\n+")


def chunk_page(text):
    sentences = []
    for fragment in SENTENCE_END.split(text.strip()):
        fragment = fragment.strip()
        if fragment:
            sentences.extend(fragment[i:i + MAX_LENGTH] for i in range(0, len(fragment), MAX_LENGTH))

    current = []
    size = 0
    for sentence in sentences:
        if current and size + 1 + len(sentence) > MAX_LENGTH:
            yield "\n".join(current)
            last = current[-1]
            keep_last = len(last) <= OVERLAP_LIMIT and len(last) + 1 + len(sentence) <= MAX_LENGTH
            current = [last] if keep_last else []
            size = len(last) if keep_last else 0
        size += len(sentence) + bool(current)
        current.append(sentence)
    if current:
        yield "\n".join(current)


def extract_pdf(path):
    reader = PdfReader(path)
    if reader.is_encrypted and not reader.decrypt(""):
        raise ValueError(f"{path.name}: パスワード付きのPDFです")

    records, empty_pages = [], []
    for page_number, page in enumerate(reader.pages, start=1):
        text = unicodedata.normalize("NFKC", page.extract_text() or "")
        text = text.translate(RADICAL_MAP)
        chunks = list(chunk_page(text))
        if not chunks:
            empty_pages.append(page_number)
        for chunk_number, content in enumerate(chunks, start=1):
            records.append({
                "source_file": path.name,
                "page_number": page_number,
                "chunk_number": chunk_number,
                "content": content,
            })
    if not records:
        raise ValueError(f"{path.name}: 本文を抽出できませんでした。画像のみのPDFにはOCRが必要です。")
    return records, empty_pages


def save_records(output, records):
    output.parent.mkdir(parents=True, exist_ok=True)
    temp_path = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False) as temp:
            temp_path = Path(temp.name)
            for record in records:
                temp.write(json.dumps(record, ensure_ascii=False) + "\n")
        temp_path.replace(output)
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path, nargs="+", help="Sample PDF file paths")
    parser.add_argument("-o", "--output", type=Path, default=Path("chunks.jsonl"))
    args = parser.parse_args()
    if any(path.suffix.lower() != ".pdf" for path in args.pdf):
        parser.error("入力にはPDFを指定してください。")
    if len({path.name.casefold() for path in args.pdf}) != len(args.pdf):
        parser.error("出典を区別できるよう、重複するファイル名を変更してください。")
    if any(path.resolve() == args.output.resolve() for path in args.pdf):
        parser.error("出力先には入力PDFと異なるファイルを指定してください。")
    records = []
    try:
        for path in args.pdf:
            extracted, empty_pages = extract_pdf(path)
            records.extend(extracted)
            if empty_pages:
                pages = ", ".join(map(str, empty_pages))
                print(f"{path.name}: 本文のないページをスキップしました（{pages}ページ）。", file=sys.stderr)
        save_records(args.output, records)
    except (OSError, PdfReadError, ValueError) as error:
        parser.exit(1, f"取り込み失敗: {error}\n")
    print(f"{len(args.pdf)}本のPDFから{len(records)}件を抽出しました: {args.output}")


if __name__ == "__main__":
    main()
