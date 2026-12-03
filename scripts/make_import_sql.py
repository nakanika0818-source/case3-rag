"""Generate import_documents.sql from chunks-embedded.jsonl for the Supabase SQL Editor.

Every record is validated before anything is written. The generated SQL inserts all
records in one transaction and, when the same (source_file, page_number, chunk_number)
already exists, updates its content and embedding.

The output contains the full document text, so never commit it (it is in .gitignore).
Run supabase/create_documents.sql first so that public.documents and its unique
constraint exist.
"""

import argparse
import json
import math
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_INPUT = BASE_DIR / "chunks-embedded.jsonl"
DEFAULT_OUTPUT = BASE_DIR / "import_documents.sql"
EXPECTED_DIMENSIONS = 1536
REQUIRED_FIELDS = {
    "source_file": str,
    "page_number": int,
    "chunk_number": int,
    "content": str,
    "embedding": list,
}


def load_records(path):
    """Read every record and validate all of them before returning."""
    records = []
    with path.open(encoding="utf-8") as file:
        for line_number, line in enumerate(file, start=1):
            if line.strip():
                try:
                    records.append((line_number, json.loads(line)))
                except json.JSONDecodeError as error:
                    raise ValueError(f"{line_number}行目をJSONとして読めません（{error.msg}）。") from None
    if not records:
        raise ValueError("入力が0件です。")

    seen = {}
    for line_number, record in records:
        where = f"{line_number}行目"
        if not isinstance(record, dict):
            raise ValueError(f"{where}の形式が正しくありません。")
        for field, field_type in REQUIRED_FIELDS.items():
            # bool は int の一種だが、ページ番号などとしては受け付けない
            if type(record.get(field)) is not field_type:
                raise ValueError(f"{where}の {field} がないか、形式が正しくありません。")
        if not record["source_file"].strip():
            raise ValueError(f"{where}のファイル名が空です。")
        if record["page_number"] < 1:
            raise ValueError(f"{where}のページ番号が正の整数ではありません。")
        if record["chunk_number"] < 1:
            raise ValueError(f"{where}のチャンク番号が正の整数ではありません。")
        if not record["content"].strip():
            raise ValueError(f"{where}の本文が空です。")
        for field in ("source_file", "content"):
            check_text(record[field], f"{where}の {field}")
        vector = record["embedding"]
        if len(vector) != EXPECTED_DIMENSIONS or not all(
            type(value) in (int, float) and math.isfinite(value) for value in vector
        ):
            raise ValueError(f"{where}のベクトルが{EXPECTED_DIMENSIONS}個の有限な数値ではありません。")

        key = (record["source_file"], record["page_number"], record["chunk_number"])
        if key in seen:
            raise ValueError(
                f"{where}のファイル名・ページ番号・チャンク番号が {seen[key]}行目と重複しています。"
            )
        seen[key] = line_number

    return [record for _, record in records]


def check_text(text, label):
    # PostgreSQL の text には NUL 文字を保存できない。不正なサロゲートは UTF-8 で書き出せない
    if "\x00" in text:
        raise ValueError(f"{label}に NUL 文字が含まれています。")
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError(f"{label}に UTF-8 で表せない文字が含まれています。") from None


def sql_text(text):
    """Return a PostgreSQL escape-string literal (E'...') that keeps every character.

    Quotes and backslashes are escaped, and control characters such as newlines are
    written as escapes, so each literal stays on one line of the SQL file.
    """
    parts = []
    for char in text:
        if char == "\\":
            parts.append("\\\\")
        elif char == "'":
            parts.append("''")
        elif char == "\n":
            parts.append("\\n")
        elif char == "\r":
            parts.append("\\r")
        elif char == "\t":
            parts.append("\\t")
        elif ord(char) < 0x20 or ord(char) == 0x7F:
            parts.append(f"\\u{ord(char):04x}")
        else:
            parts.append(char)
    return "E'" + "".join(parts) + "'"


def sql_vector(vector):
    # repr は元の値に戻せる最短の表記。int も小数として書く
    return "'[" + ",".join(repr(float(value)) for value in vector) + f"]'::extensions.vector({EXPECTED_DIMENSIONS})"


def build_sql(records, source_name):
    rows = [
        f"  ({sql_text(r['source_file'])}, {r['page_number']}, {r['chunk_number']}, "
        f"{sql_text(r['content'])}, {sql_vector(r['embedding'])})"
        for r in records
    ]
    # 出力する行数が入力件数と一致することを確かめてから書き出す
    if len(rows) != len(records):
        raise ValueError("出力件数が入力件数と一致しません。")
    return "\n".join(
        [
            f"-- {source_name} の{len(records)}件を public.documents に登録する（make_import_sql.py で生成）",
            "-- 同じ source_file・page_number・chunk_number の行があれば content と embedding を更新する",
            "-- 1件でも失敗すれば全件の登録を取り消す。教材の本文を含むため Git に入れない",
            "-- 先に supabase/create_documents.sql を実行しておくこと",
            "BEGIN;",
            "",
            "INSERT INTO public.documents (source_file, page_number, chunk_number, content, embedding)",
            "VALUES",
            ",\n".join(rows),
            "ON CONFLICT (source_file, page_number, chunk_number)",
            "DO UPDATE SET content = EXCLUDED.content, embedding = EXCLUDED.embedding;",
            "",
            "COMMIT;",
            "",
        ]
    )


def save_text(output, text):
    """Write to a temporary file first so a failure never leaves a partial output."""
    temp_path = None
    try:
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n", dir=output.parent, delete=False
        ) as temp:
            temp_path = Path(temp.name)
            temp.write(text)
        temp_path.replace(output)
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("-i", "--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    try:
        records = load_records(args.input)
    except (UnicodeDecodeError, OSError) as error:
        sys.exit(f"{args.input.name} を読み込めません（{type(error).__name__}）。")
    except ValueError as error:
        sys.exit(f"{args.input.name}: {error}")

    try:
        sql = build_sql(records, args.input.name)
        save_text(args.output, sql)
    except ValueError as error:
        sys.exit(f"SQLの生成を中止しました: {error}")
    except OSError as error:
        sys.exit(f"{args.output.name} を保存できません（{type(error).__name__}）。")

    print(f"全{len(records)}件を確認し、登録・更新用のSQLを生成しました。")
    print(f"保存先: {args.output}")


if __name__ == "__main__":
    main()
