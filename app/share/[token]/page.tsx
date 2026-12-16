import Link from "next/link";
import type { Metadata } from "next";
import { openShare } from "@/lib/share";
import { loadCampaignCost } from "@/lib/cost-data";
import { BoardContent, loadBoard, type BoardBundle } from "@/components/BoardView";
import CostView from "@/components/CostView";
import { Card, Empty, Badge, btnSmall } from "@/components/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "共有：案件の分析結果 — AI-Rex Recruiting",
  robots: { index: false, follow: false },
};

const TABS = [
  { id: "board", label: "陣取りボード" },
  { id: "info", label: "案件情報・KW" },
  { id: "collect", label: "収集状況" },
  { id: "cost", label: "AIコスト" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const COMPETITION_LABEL: Record<string, string> = { LOW: "低", MEDIUM: "中", HIGH: "高" };
const JOB_LABEL: Record<string, string> = {
  pending: "待ち",
  running: "収集中",
  done: "完了",
  error: "エラー",
};

const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "—";
const fmtVolume = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("ja-JP"));

function Unavailable() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24 text-center">
      <h1 className="text-lg font-bold text-[#1B2A4A]">このリンクは開けません</h1>
      <p className="mt-2 text-sm text-slate-600">
        期限が切れたか、リンクが正しくありません。共有してくれた方に、新しいリンクを頼んでください。
      </p>
    </main>
  );
}

type JobRow = {
  keyword_id: string;
  status: string;
  found_count: number;
  ranking_count: number;
  paid_count: number;
  finished_at: string | null;
  created_at: string;
};

/**
 * 案件の共有ページ（ログインなし・読み取り専用）。
 * データはここで全部読んでから接続を閉じ、表示は読み込み済みの値だけで組む。
 */
export default async function SharePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const tab: TabId = (TABS.some((t) => t.id === sp.tab) ? sp.tab : "board") as TabId;

  const opened = await openShare(token);
  if (!opened) return <Unavailable />;
  const { sb, share, close } = opened;
  const id = share.campaignId;

  let c: Record<string, unknown> | null = null;
  let kws: Record<string, unknown>[] = [];
  let jobs: JobRow[] = [];
  let suggestions: Record<string, unknown>[] = [];
  let cost: Awaited<ReturnType<typeof loadCampaignCost>> | null = null;
  let board: BoardBundle | null = null;
  try {
    const { data } = await sb.from("campaigns").select("*, client:clients(name)").eq("id", id).maybeSingle();
    c = data;
    if (c) {
      const [k, j, s, co, b] = await Promise.all([
        sb
          .from("keywords")
          .select("id, keyword, search_volume, competition, snapshots:serp_snapshots(collected_at)")
          .eq("campaign_id", id)
          .order("created_at"),
        sb
          .from("collection_jobs")
          .select("keyword_id, status, found_count, ranking_count, paid_count, finished_at, created_at")
          .eq("campaign_id", id)
          .order("created_at", { ascending: false }),
        tab === "info"
          ? sb
              .from("keyword_suggestions")
              .select("keyword, search_volume, competition, source, reason")
              .eq("campaign_id", id)
              .eq("status", "suggested")
              .order("search_volume", { ascending: false, nullsFirst: false })
              .limit(120)
          : Promise.resolve({ data: [] }),
        loadCampaignCost(sb, id),
        tab === "board" ? loadBoard(sb, id) : Promise.resolve(null),
      ]);
      kws = (k.data ?? []) as Record<string, unknown>[];
      jobs = (j.data ?? []) as JobRow[];
      suggestions = (s.data ?? []) as Record<string, unknown>[];
      cost = co;
      board = b;
    }
  } finally {
    await close();
  }
  if (!c || !cost) return <Unavailable />;

  const clientName = (c.client as { name: string } | null)?.name ?? "";
  const lastCollected = jobs.map((j) => j.finished_at).filter(Boolean).sort().at(-1) ?? null;
  const latestByKw = new Map<string, JobRow>();
  for (const j of jobs) if (!latestByKw.has(j.keyword_id)) latestByKw.set(j.keyword_id, j);
  const shareQ = `share=${encodeURIComponent(token)}`;
  const status = String(c.status ?? "");
  const str = (k: string) => String(c?.[k] ?? "");

  const info: [string, string, boolean?][] = [
    ["商材名", str("product_name")],
    ["ジャンル", str("genre")],
    ["LP URL", str("lp_url"), true],
    ["単価（グロス／ネット）", str("unit_price")],
    ["成果地点", str("conversion_point")],
    ["承認条件", str("approval_terms")],
    ["参考URL", str("reference_url"), true],
    ["入稿URL", str("draft_url"), true],
  ];

  return (
    <main className="mx-auto w-full max-w-[1600px] space-y-6 px-4 py-6 md:px-8">
      <header>
        <p className="text-xs text-slate-500">
          共有された分析結果（読み取り専用）／ {clientName || "クライアント未設定"}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold text-[#1B2A4A]">{String(c.name)}</h1>
          <Badge tone={status === "active" ? "bg-emerald-100 text-emerald-800" : "bg-zinc-200 text-zinc-600"}>
            {status === "active" ? "進行中" : status === "paused" ? "一時停止" : "終了"}
          </Badge>
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
          <span className="rounded-lg bg-slate-100 px-2 py-1">KW {kws.length}件</span>
          <span className="rounded-lg bg-slate-100 px-2 py-1">最終収集 {fmtDate(lastCollected)}</span>
          <span className="rounded-lg bg-slate-100 px-2 py-1">
            リンクの期限 {new Date(share.exp * 1000).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" })}
          </span>
        </div>
      </header>

      <nav className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/share/${token}?tab=${t.id}`}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === t.id ? "bg-[#1B2A4A] text-white" : "bg-white text-slate-600 hover:bg-slate-100"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "board" && board && <BoardContent campaignId={id} data={board} share={token} />}

      {tab === "info" && (
        <div className="space-y-6">
          <Card
            title="案件情報"
            action={
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                <a href={`/api/export/info?campaign=${id}&format=xlsx&${shareQ}`} className={btnSmall}>
                  Excel（.xlsx）
                </a>
                <a href={`/api/export/info?campaign=${id}&format=csv&${shareQ}`} className={btnSmall}>
                  CSV
                </a>
              </div>
            }
          >
            <dl className="grid gap-x-6 gap-y-3 text-sm md:grid-cols-2">
              {info.map(([label, value, isUrl]) => (
                <div key={label}>
                  <dt className="text-[11px] font-semibold text-slate-500">{label}</dt>
                  <dd className="mt-0.5 break-all">
                    {!value ? (
                      <span className="text-slate-300">—</span>
                    ) : isUrl && /^https?:\/\//.test(value) ? (
                      <a href={value} target="_blank" rel="noreferrer" className="text-sky-700 underline">
                        {value}
                      </a>
                    ) : (
                      value
                    )}
                  </dd>
                </div>
              ))}
              <div className="md:col-span-2">
                <dt className="text-[11px] font-semibold text-slate-500">訴求ポイント・信用点</dt>
                <dd className="mt-0.5 whitespace-pre-wrap">{str("selling_points") || "—"}</dd>
              </div>
              <div className="md:col-span-2">
                <dt className="text-[11px] font-semibold text-slate-500">案件カルテ</dt>
                <dd className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-relaxed">
                  {str("brief") || "—"}
                </dd>
              </div>
            </dl>
          </Card>

          <Card title="キーワード一覧" desc="収集の実行単位">
            {kws.length === 0 ? (
              <Empty>キーワードが未登録です。</Empty>
            ) : (
              <table className="tbl w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] text-slate-500">
                    <th className="pb-2">キーワード</th>
                    <th className="pb-2 text-right">月間検索数</th>
                    <th className="pb-2">競合性</th>
                    <th className="pb-2 text-right">収集回数</th>
                    <th className="pb-2">最終収集</th>
                  </tr>
                </thead>
                <tbody>
                  {kws.map((k) => {
                    const snaps = (k.snapshots as { collected_at: string }[]) ?? [];
                    const last = snaps.map((s) => s.collected_at).sort().at(-1);
                    return (
                      <tr key={String(k.id)}>
                        <td className="py-2 font-medium">{String(k.keyword)}</td>
                        <td className="py-2 text-right tabular-nums">{fmtVolume(k.search_volume as number | null)}</td>
                        <td className="py-2 text-slate-600">{COMPETITION_LABEL[String(k.competition)] ?? "—"}</td>
                        <td className="py-2 text-right">{snaps.length}</td>
                        <td className="py-2 text-slate-600">{last ? fmtDate(last) : "未収集"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>

          {suggestions.length > 0 && (
            <Card title="KW候補" desc="まだ採用していない候補（AIの提案＋関連キーワードの実データ）">
              <table className="tbl w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] text-slate-500">
                    <th className="pb-2">キーワード</th>
                    <th className="pb-2 text-right">月間検索数</th>
                    <th className="pb-2">競合性</th>
                    <th className="pb-2">出所・理由</th>
                  </tr>
                </thead>
                <tbody>
                  {suggestions.map((sg, i) => (
                    <tr key={i}>
                      <td className="py-1.5 font-medium">{String(sg.keyword)}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtVolume(sg.search_volume as number | null)}</td>
                      <td className="py-1.5 text-slate-600">{COMPETITION_LABEL[String(sg.competition)] ?? "—"}</td>
                      <td className="py-1.5 text-slate-500">
                        {sg.source === "dataforseo" ? "関連KW" : "AI提案"}
                        {sg.reason ? `／${String(sg.reason)}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === "collect" && (
        <Card title="収集状況" desc="キーワードごとの最新の収集結果">
          {kws.length === 0 ? (
            <Empty>キーワードが未登録です。</Empty>
          ) : (
            <table className="tbl w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] text-slate-500">
                  <th className="pb-2">キーワード</th>
                  <th className="pb-2">状態</th>
                  <th className="pb-2 text-right">取得した件数</th>
                  <th className="pb-2 text-right">うちランキング</th>
                  <th className="pb-2 text-right">うちスポンサー広告</th>
                  <th className="pb-2">終了</th>
                </tr>
              </thead>
              <tbody>
                {kws.map((k) => {
                  const j = latestByKw.get(String(k.id));
                  return (
                    <tr key={String(k.id)}>
                      <td className="py-2 font-medium">{String(k.keyword)}</td>
                      <td className="py-2 text-slate-600">{j ? JOB_LABEL[j.status] ?? j.status : "未収集"}</td>
                      <td className="py-2 text-right tabular-nums">{j ? j.found_count ?? 0 : "—"}</td>
                      <td className="py-2 text-right tabular-nums">{j ? j.ranking_count ?? 0 : "—"}</td>
                      <td className="py-2 text-right tabular-nums">{j ? j.paid_count ?? 0 : "—"}</td>
                      <td className="py-2 text-slate-600">{j ? fmtDate(j.finished_at) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "cost" && <CostView cost={cost} />}

      <p className="pt-4 text-center text-[11px] text-slate-400">AI-Rex Recruiting の共有リンクで表示しています</p>
    </main>
  );
}
