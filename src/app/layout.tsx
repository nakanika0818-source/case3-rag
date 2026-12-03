import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "社内文書検索AI",
  description: "社内文書をもとに質問に回答する検索AI",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
