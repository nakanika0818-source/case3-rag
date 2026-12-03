-- 社内文書検索AIの検索用データベースを、新しい Supabase 環境に作成する（SQL Editor で実行）
--   1. pgvector（vector 拡張）を extensions スキーマで有効にする
--   2. public.documents（PDFのチャンクと埋め込みベクトル）
--   3. public.match_documents（質問ベクトルに近い上位5件を返す検索関数）
-- 実行順: このファイル → create_conversations.sql → 教材データの登録
-- documents はアプリのサーバーが Secret key（service_role）でだけ読む。
-- ブラウザから使う公開用キー（anon）やログインユーザー（authenticated）には一切の権限を付けない。
-- 何度実行しても同じ状態になるように書いている
BEGIN;

-- 1. pgvector ------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- 2. public.documents ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.documents (
  id           uuid                     PRIMARY KEY DEFAULT gen_random_uuid(),
  source_file  text                     NOT NULL,
  page_number  integer                  NOT NULL CHECK (page_number > 0),
  chunk_number integer                  NOT NULL CHECK (chunk_number > 0),
  content      text                     NOT NULL,
  embedding    extensions.vector(1536)  NOT NULL,
  -- 取り込み時に同じPDF・ページ・チャンクの行を更新できるよう、組み合わせを一意にする
  CONSTRAINT documents_source_page_chunk_key UNIQUE (source_file, page_number, chunk_number)
);

COMMENT ON TABLE public.documents IS '社内文書のチャンクと埋め込み（service_role のみ参照可）';

-- 行単位のアクセス制御（RLS）を有効にする。ポリシーは作らないため、RLS を通るロールからは1行も見えない
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- Supabase が新しいテーブルに自動で付ける権限をいったんすべて外し、検索に必要な SELECT だけを付け直す
REVOKE ALL ON TABLE public.documents FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.documents TO service_role;

-- 3. public.match_documents ----------------------------------------------------
-- 引数は query_embedding の1つだけ（アプリはこの名前で呼び出す）。
-- コサイン距離の近い順に上位5件を返す。similarity = 1 - コサイン距離。足切りはしない。
-- search_path を空にしているため、型・演算子・テーブルはすべてスキーマ名付きで書く
CREATE OR REPLACE FUNCTION public.match_documents(query_embedding extensions.vector)
RETURNS TABLE (
  source_file  text,
  page_number  integer,
  chunk_number integer,
  content      text,
  similarity   double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    d.source_file,
    d.page_number,
    d.chunk_number,
    d.content,
    1 - (d.embedding OPERATOR(extensions.<=>) query_embedding) AS similarity
  FROM public.documents AS d
  ORDER BY d.embedding OPERATOR(extensions.<=>) query_embedding
  LIMIT 5;
$$;

-- 関数の実行権限は service_role だけに付ける（公開用キーやログインユーザーからは呼べない）
REVOKE ALL ON FUNCTION public.match_documents(extensions.vector) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_documents(extensions.vector) TO service_role;

COMMIT;
