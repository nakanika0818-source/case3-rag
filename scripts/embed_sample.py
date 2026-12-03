"""Embed the first record of chunks-all.jsonl as a one-off check."""

import json
import os
import sys
from pathlib import Path

INPUT_PATH = Path(__file__).resolve().parent / "chunks-all.jsonl"
MODEL = "text-embedding-3-small"


def main():
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        sys.exit("環境変数 OPENAI_API_KEY が未設定です。")
    if not api_key.isascii() or not api_key.isprintable():
        sys.exit("OPENAI_API_KEY に使用できない文字が含まれています。設定し直してください。")

    try:
        from openai import APIStatusError, OpenAI, OpenAIError
    except ImportError:
        sys.exit("openai ライブラリがありません。py -m pip install openai を実行してください。")

    try:
        with INPUT_PATH.open(encoding="utf-8") as file:
            record = json.loads(file.readline())
        source_file = record["source_file"]
        page_number = record["page_number"]
        content = record["content"]
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(f"{INPUT_PATH.name} の先頭1件を読み込めません（{type(error).__name__}）。")

    # エラー本文にはキーの一部が含まれることがあるため、種類と状態コードだけを表示する
    try:
        client = OpenAI(api_key=api_key, base_url="https://api.openai.com/v1")
        response = client.embeddings.create(model=MODEL, input=content)
        dimensions = len(response.data[0].embedding)
    except APIStatusError as error:
        sys.exit(f"APIエラー: {type(error).__name__}（HTTP {error.status_code}）")
    except OpenAIError as error:
        sys.exit(f"APIエラー: {type(error).__name__}")

    print(f"元ファイル名: {source_file}")
    print(f"ページ番号: {page_number}")
    print(f"数値の個数: {dimensions}")


if __name__ == "__main__":
    main()
