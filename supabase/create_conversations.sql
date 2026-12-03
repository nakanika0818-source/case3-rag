-- 会話履歴を保存する public.conversations を作成する（Supabase の SQL Editor で実行）
-- ログインした本人だけが、自分の履歴を登録・閲覧できる
-- 更新・削除の権限は付けない（履歴は追記のみ）。未ログイン（anon）には一切の権限を付けない
-- 何度実行しても同じ状態になるように書いている
BEGIN;

CREATE TABLE IF NOT EXISTS public.conversations (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 登録したユーザー。省略時はログイン中のユーザーIDが入る。ユーザー削除時は履歴も削除する
  user_id    uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  question   text        NOT NULL CHECK (char_length(btrim(question)) BETWEEN 1 AND 1000),
  answer     text        NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 100000),
  -- 出典の配列。例: [{"file": "就業規則.pdf", "page": 3}]
  sources    jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.conversations IS '社内文書検索AIの会話履歴（本人のみ登録・閲覧可）';

-- 自分の履歴を新しい順に取り出すための索引
CREATE INDEX IF NOT EXISTS conversations_user_id_created_at_idx
  ON public.conversations (user_id, created_at DESC);

-- 行単位のアクセス制御（RLS）を有効にする。ポリシーに合わない行は見えず、登録もできない
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

-- テーブルの権限をいったんすべて外し、ログイン済み（authenticated）にだけ必要な分を付ける
REVOKE ALL ON TABLE public.conversations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversations TO authenticated;
-- 登録できる列は質問・回答・出典だけ。user_id と created_at は既定値（本人のID・現在時刻）に任せ、
-- 他人のIDや過去の日時を指定して登録できないようにする
GRANT INSERT (question, answer, sources) ON TABLE public.conversations TO authenticated;

-- 閲覧: 自分の履歴だけ
DROP POLICY IF EXISTS "conversations_select_own" ON public.conversations;
CREATE POLICY "conversations_select_own"
  ON public.conversations
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- 登録: 自分のIDの行だけ
DROP POLICY IF EXISTS "conversations_insert_own" ON public.conversations;
CREATE POLICY "conversations_insert_own"
  ON public.conversations
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

COMMIT;
