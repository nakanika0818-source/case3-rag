"""Embed every record of chunks-all.jsonl and save chunks-embedded.jsonl."""

import json
import math
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

BASE_DIR = Path(__file__).resolve().parent
INPUT_PATH = BASE_DIR / "chunks-all.jsonl"
OUTPUT_PATH = BASE_DIR / "chunks-embedded.jsonl"
MODEL = "text-embedding-3-small"
EXPECTED_DIMENSIONS = 1536
# 1回のリクエストで送る件数（OpenAI の1リクエストあたりの入力数の上限より十分小さくする）
BATCH_SIZE = 100
REQUIRED_FIELDS = {"source_file": str, "page_number": int, "chunk_number": int, "content": str}


def load_records(path):
    with path.open(encoding="utf-8") as file:
        records = [json.loads(line) for line in file if line.strip()]
    if not records:
        raise ValueError("入力が0件です。")
    for number, record in enumerate(records, start=1):
        if not isinstance(record, dict):
            raise ValueError(f"{number}件目の形式が正しくありません。")
        for field, field_type in REQUIRED_FIELDS.items():
            if type(record.get(field)) is not field_type:
                raise ValueError(f"{number}件目の {field} がないか、形式が正しくありません。")
        if not record["content"].strip():
            raise ValueError(f"{number}件目の本文が空です。")
    return records


def is_valid_vector(vector):
    return (
        isinstance(vector, list)
        and len(vector) == EXPECTED_DIMENSIONS
        and all(type(value) in (int, float) and math.isfinite(value) for value in vector)
    )


def order_vectors(data, count):
    """Return vectors in input order after checking every one of them."""
    by_index = {item.index: item.embedding for item in data}
    if len(data) != count or set(by_index) != set(range(count)):
        raise ValueError("返ってきたベクトルの件数または番号が入力と一致しません。")
    for index in range(count):
        if not is_valid_vector(by_index[index]):
            raise ValueError(f"{index + 1}件目のベクトルが{EXPECTED_DIMENSIONS}個の数値ではありません。")
    return [by_index[index] for index in range(count)]


def count_saved_records(path):
    with path.open(encoding="utf-8") as file:
        return sum(1 for line in file if line.strip())


def save_records(output, records):
    """Write to a temporary file first so a failure never leaves a partial output."""
    temp_path = None
    try:
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n", dir=output.parent, delete=False
        ) as temp:
            temp_path = Path(temp.name)
            for record in records:
                temp.write(json.dumps(record, ensure_ascii=False, allow_nan=False) + "\n")
        temp_path.replace(output)
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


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
        records = load_records(INPUT_PATH)
    except (json.JSONDecodeError, UnicodeDecodeError, OSError) as error:
        sys.exit(f"{INPUT_PATH.name} を読み込めません（{type(error).__name__}）。")
    except ValueError as error:
        sys.exit(f"{INPUT_PATH.name}: {error}")

    # 全件のベクトルを受け取り、確認が終わるまで、出力ファイルには書き込まない
    vectors = []
    client = OpenAI(api_key=api_key, base_url="https://api.openai.com/v1")
    for start in range(0, len(records), BATCH_SIZE):
        batch = records[start : start + BATCH_SIZE]
        # エラー本文にはキーの一部が含まれることがあるため、種類と状態コードだけを表示する
        try:
            response = client.embeddings.create(
                model=MODEL,
                input=[record["content"] for record in batch],
                encoding_format="float",
            )
        except APIStatusError as error:
            sys.exit(f"APIエラー: {type(error).__name__}（HTTP {error.status_code}）")
        except OpenAIError as error:
            sys.exit(f"APIエラー: {type(error).__name__}")
        except ValueError as error:
            sys.exit(f"APIの応答を読み取れません（{type(error).__name__}）。")

        try:
            vectors.extend(order_vectors(response.data, len(batch)))
        except ValueError as error:
            sys.exit(f"保存を中止しました（{start + 1}件目からのまとまり）: {error}")
        except (AttributeError, TypeError) as error:
            sys.exit(f"保存を中止しました: APIの応答の形式が正しくありません（{type(error).__name__}）。")

    if len(vectors) != len(records):
        sys.exit("保存を中止しました: ベクトルの件数が入力件数と一致しません。")

    try:
        save_records(
            OUTPUT_PATH,
            [{**record, "embedding": vector} for record, vector in zip(records, vectors, strict=True)],
        )
    except (OSError, ValueError) as error:
        sys.exit(f"{OUTPUT_PATH.name} を保存できません（{type(error).__name__}）。")

    # 保存したファイルの件数を、実際の入力件数と照合する
    saved = count_saved_records(OUTPUT_PATH)
    if saved != len(records):
        sys.exit(f"{OUTPUT_PATH.name} の件数（{saved}件）が入力件数（{len(records)}件）と一致しません。")

    print(f"全{len(records)}件のベクトルが{EXPECTED_DIMENSIONS}個の数値を持つことを確認しました。")
    print(f"保存先: {OUTPUT_PATH.name}")


if __name__ == "__main__":
    main()
