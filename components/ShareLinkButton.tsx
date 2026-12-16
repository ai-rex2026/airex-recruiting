"use client";

import { useState, useTransition } from "react";
import { createShareLink } from "@/app/share-actions";
import { btnSmall, inputCls } from "@/components/ui";

/** 案件ページの見出しに置く「共有リンク」。ログインなしで見られる読み取り専用のURLを出す */
export default function ShareLinkButton({ campaignId }: { campaignId: string }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(30);
  const [url, setUrl] = useState("");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const make = () =>
    start(async () => {
      setError("");
      setCopied(false);
      const r = await createShareLink(campaignId, days);
      if ("error" in r) {
        setError(r.error);
        return;
      }
      setUrl(r.url);
      setExpires(new Date(r.expiresAt).toLocaleDateString("ja-JP"));
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg bg-sky-50 px-2 py-1 text-sky-900 hover:bg-sky-100">
        共有リンク
      </button>
    );
  }

  return (
    <div className="w-full rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-slate-700">
      <p className="font-semibold text-[#1B2A4A]">この案件を、ログインなしで見られるリンクを作ります</p>
      <p className="mt-0.5 text-[11px] text-slate-500">
        見られるのは陣取りボード・案件情報とKW・収集状況・AIコストで、読み取り専用です。リンクを知っている人は誰でも開けます。
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="rounded-md border border-slate-300 bg-white px-2 py-1"
          aria-label="リンクの期限"
        >
          <option value={7}>7日で切れる</option>
          <option value={30}>30日で切れる</option>
          <option value={90}>90日で切れる</option>
        </select>
        <button type="button" onClick={make} disabled={pending} className={btnSmall}>
          {pending ? "作っています…" : url ? "作り直す" : "リンクを作る"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-slate-500 hover:underline">
          閉じる
        </button>
      </div>
      {error && <p className="mt-2 text-[11px] text-red-700">{error}</p>}
      {url && (
        <div className="mt-2 space-y-1">
          <div className="flex gap-2">
            <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className={`${inputCls} text-[11px]`} />
            <button type="button" onClick={copy} className={btnSmall}>
              {copied ? "コピーしました" : "コピー"}
            </button>
          </div>
          <p className="text-[11px] text-slate-500">{expires} まで開けます。</p>
        </div>
      )}
    </div>
  );
}
