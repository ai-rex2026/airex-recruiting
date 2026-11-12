import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Supabase 無料プランは約1週間アクセスが無いとプロジェクトが自動停止する。
 * Vercel Cron から1日1回呼び、DB へ軽いクエリを1本だけ送って停止を防ぐ。
 * 返すのは成否だけ（データは返さない）。anon キー＋RLS なので行は取れなくてよい。
 */
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return NextResponse.json({ ok: false, error: "supabase env missing" }, { status: 503 });
  }

  const r = await fetch(`${url}/rest/v1/keywords?select=id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: "no-store",
  });

  return NextResponse.json(
    { ok: r.ok, status: r.status, time: new Date().toISOString() },
    { status: r.ok ? 200 : 502 }
  );
}
