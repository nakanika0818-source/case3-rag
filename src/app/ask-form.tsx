"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  HISTORY_LIMIT,
  formatDateTime,
  toSources,
  type Conversation,
  type Source,
} from "@/lib/conversations-shared";
import { sourceHref, sourceLabel } from "@/lib/documents-shared";

type Result = { answer: string; sources: Source[] };

type Props = {
  // サーバーで読み込んだ本人の最新履歴。読み込みに失敗したときは null
  initialHistory: Conversation[] | null;
};

export function AskForm({ initialHistory }: Props) {
  const router = useRouter();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [history, setHistory] = useState<Conversation[]>(initialHistory ?? []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = question.trim();
    if (!q || loading) return;

    setLoading(true);
    setResult(null);
    setError(null);
    setSaveFailed(false);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      if (res.status === 401) {
        // ログインの有効期限切れなど。ログイン画面へ戻す
        router.replace("/login");
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data.answer !== "string") {
        setError(typeof data?.error === "string" ? data.error : "回答を取得できませんでした。");
        return;
      }
      setResult({ answer: data.answer, sources: toSources(data.sources) });

      const saved = data.saved === true ? toConversation(data.conversation) : null;
      if (saved) {
        setHistory((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)].slice(0, HISTORY_LIMIT));
      } else {
        setSaveFailed(true);
      }
    } catch {
      setError("サーバーに接続できませんでした。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-3">
        <label htmlFor="question" className="text-sm font-medium">
          質問
        </label>
        <textarea
          id="question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={4}
          maxLength={1000}
          placeholder="例：有給休暇は何日もらえますか？"
          className="w-full rounded-md border border-gray-300 bg-white p-3 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        />
        <button
          type="submit"
          disabled={!question.trim() || loading}
          className="self-end rounded-md bg-blue-600 px-6 py-2 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          送信
        </button>
      </form>

      <div aria-live="polite" className="mt-8 flex flex-col gap-3">
        {loading && <p className="text-sm text-gray-600 dark:text-gray-400">回答を取得中…</p>}

        {error && <Notice tone="error">{error}</Notice>}

        {saveFailed && <Notice tone="warning">履歴を保存できませんでした。</Notice>}

        {result && (
          <section className="rounded-md border border-gray-200 p-4 dark:border-gray-700">
            <h2 className="font-semibold">回答</h2>
            <p className="mt-2 whitespace-pre-wrap leading-relaxed">{result.answer}</p>
            <h3 className="mt-6 font-semibold">出典</h3>
            <SourceList sources={result.sources} />
          </section>
        )}
      </div>

      <section className="mt-12">
        <h2 className="text-xl font-bold">会話履歴</h2>
        <p className="mt-1 text-xs text-gray-500">最新{HISTORY_LIMIT}件を新しい順に表示します。</p>

        {initialHistory === null && history.length === 0 ? (
          <div className="mt-4">
            <Notice tone="warning">履歴を読み込めませんでした。</Notice>
          </div>
        ) : history.length === 0 ? (
          <p className="mt-4 text-sm text-gray-500">まだ履歴はありません。</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2">
            {history.map((c) => (
              <li key={c.id}>
                <details className="group rounded-md border border-gray-200 dark:border-gray-700">
                  <summary className="cursor-pointer list-none p-3 hover:bg-gray-50 dark:hover:bg-gray-800">
                    <time dateTime={c.createdAt} className="block text-xs text-gray-500">
                      {formatDateTime(c.createdAt)}
                    </time>
                    <span className="mt-1 block line-clamp-2 font-medium group-open:line-clamp-none">
                      {c.question}
                    </span>
                  </summary>
                  <div className="border-t border-gray-200 p-3 text-sm dark:border-gray-700">
                    <p className="whitespace-pre-wrap leading-relaxed">{c.answer}</p>
                    <h3 className="mt-4 font-semibold">出典</h3>
                    <SourceList sources={c.sources} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function SourceList({ sources }: { sources: Source[] }) {
  if (sources.length === 0) {
    return <p className="mt-2 text-sm text-gray-500">出典はありません。</p>;
  }
  return (
    <ul className="mt-2 list-disc pl-5 text-sm">
      {sources.map((s) => {
        const label = `${sourceLabel(s.file)} p.${s.page}`;
        const href = sourceHref(s.file, s.page);
        return (
          <li key={`${s.file}-${s.page}`}>
            {href ? (
              // 新しいタブで、PDF の該当ページを開く
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                title={`${s.file} の ${s.page} ページを新しいタブで開く`}
                className="text-blue-700 underline hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
              >
                {label}
              </a>
            ) : (
              // 実物がない出典（仮の資料など）は文字だけ表示する
              <span>{label}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Notice({ tone, children }: { tone: "error" | "warning"; children: ReactNode }) {
  const styles =
    tone === "error"
      ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
      : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300";
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-md border p-3 text-sm ${styles}`}>
      {children}
    </p>
  );
}

function toConversation(value: unknown): Conversation | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.id !== "string" ||
    typeof v.question !== "string" ||
    typeof v.answer !== "string" ||
    typeof v.createdAt !== "string"
  ) {
    return null;
  }
  return { id: v.id, question: v.question, answer: v.answer, sources: toSources(v.sources), createdAt: v.createdAt };
}
