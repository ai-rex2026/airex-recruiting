import { NextResponse, type NextRequest } from "next/server";
import { exportClient, type ShareSb } from "@/lib/share";
import { buildXlsx, buildCsv, XS, type XlsxCell, type XlsxSheet } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

const COMPETITION_LABEL: Record<string, string> = { LOW: "低", MEDIUM: "中", HIGH: "高" };
const STATUS_LABEL: Record<string, string> = { active: "進行中", paused: "一時停止" };

const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "";

/**
 * 「案件情報・KW」タブのエクスポート。
 * GET /api/export/info?campaign={id}&format=xlsx|csv
 *
 * xlsx は「案件情報／キーワード一覧／KW候補」の3シート。
 * CSV はシートを持てないので、同じ3つを空行で区切って続けて出す。
 */
export async function GET(req: NextRequest) {
  const campaignId = req.nextUrl.searchParams.get("campaign") ?? "";
  if (!campaignId) return NextResponse.json({ error: "campaign is required" }, { status: 400 });

  // ログイン中の人、または同じ案件の共有リンク（?share=）を持つ人だけ
  const client = await exportClient(req.nextUrl.searchParams.get("share"), campaignId);
  if (!client) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return await handle(req, client.sb, campaignId);
  } finally {
    await client.close();
  }
}

async function handle(req: NextRequest, sb: ShareSb, campaignId: string) {
  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";

  // RLS 越しに読むので、他テナントの案件を指定しても取得できない
  const { data: c } = await sb
    .from("campaigns")
    .select("*, client:clients(name)")
    .eq("id", campaignId)
    .maybeSingle();
  if (!c) return NextResponse.json({ error: "campaign not found" }, { status: 404 });

  const [{ data: kws }, { data: suggestions }] = await Promise.all([
    sb
      .from("keywords")
      .select("keyword, search_volume, competition, created_at, snapshots:serp_snapshots(collected_at)")
      .eq("campaign_id", campaignId)
      .order("created_at"),
    sb
      .from("keyword_suggestions")
      .select("keyword, search_volume, competition, source, reason")
      .eq("campaign_id", campaignId)
      .eq("status", "suggested")
      .order("search_volume", { ascending: false, nullsFirst: false }),
  ]);

  const clientName = (c.client as unknown as { name: string } | null)?.name ?? "";

  // 案件情報（項目・内容の2列）
  const info: [string, string][] = [
    ["案件名", c.name ?? ""],
    ["クライアント", clientName],
    ["状態", STATUS_LABEL[c.status] ?? "終了"],
    ["商材名", c.product_name ?? ""],
    ["LP URL", c.lp_url ?? ""],
    ["単価（グロス／ネット）", c.unit_price ?? ""],
    ["成果地点", c.conversion_point ?? ""],
    ["承認条件", c.approval_terms ?? ""],
    ["ジャンル", c.genre ?? ""],
    ["参考URL", c.reference_url ?? ""],
    ["入稿URL", c.draft_url ?? ""],
    ["訴求ポイント・信用点", c.selling_points ?? ""],
    ["案件カルテ", c.brief ?? ""],
  ];

  // キーワード一覧
  const kwHeader = ["キーワード", "月間検索数", "競合性", "収集回数", "最終収集"];
  const kwRows: (string | number | null)[][] = (kws ?? []).map((k) => {
    const snaps = (k.snapshots as unknown as { collected_at: string }[]) ?? [];
    const last = snaps.map((s) => s.collected_at).sort().at(-1);
    return [
      k.keyword,
      k.search_volume ?? null,
      COMPETITION_LABEL[k.competition] ?? "",
      snaps.length,
      last ? fmtDate(last) : "未収集",
    ];
  });

  // KW候補（まだ採用・見送りしていないもの）
  const sgHeader = ["キーワード", "月間検索数", "競合性", "出所", "理由"];
  const sgRows: (string | number | null)[][] = (suggestions ?? []).map((s) => [
    s.keyword,
    s.search_volume ?? null,
    COMPETITION_LABEL[s.competition] ?? "",
    s.source === "dataforseo" ? "関連KW" : "AI提案",
    s.reason ?? "",
  ]);

  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ext = format;
  const niceName = `案件情報_${String(c.name).replace(/[\\/:*?"<>|\s]+/g, "_")}_${date}.${ext}`;
  const asciiName = `campaign_${campaignId.slice(0, 8)}_${date}.${ext}`;
  const contentDisposition = `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(niceName)}`;

  if (format === "csv") {
    const rows: (string | number | null)[][] = [
      ["【案件情報】"],
      ["項目", "内容"],
      ...info,
      [],
      [`【キーワード一覧】${kwRows.length}件`],
      kwHeader,
      ...kwRows,
      [],
      [`【KW候補】${sgRows.length}件`],
      sgHeader,
      ...sgRows,
    ];
    return new NextResponse(buildCsv(rows) as BodyInit, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": contentDisposition,
        "cache-control": "no-store",
      },
    });
  }

  const head = (labels: string[]): XlsxCell[] => labels.map((v) => ({ v, s: XS.header }));
  const table = (rows: (string | number | null)[][], numCols: number[]): XlsxCell[][] =>
    rows.map((r) => r.map((v, i) => ({ v, s: numCols.includes(i) ? XS.num : XS.text })));

  const briefLines = String(c.brief ?? "").split("\n").length;
  const sheets: XlsxSheet[] = [
    {
      name: "案件情報",
      cols: [24, 90],
      rows: [
        head(["項目", "内容"]),
        ...info.map(([k, v]) => [
          { v: k, s: XS.briefLabel },
          { v: v || "—", s: XS.brief },
        ]),
      ],
      // 案件カルテ（最終行）は複数行なので高さを取る
      rowHeights: { [info.length]: Math.min(600, Math.max(30, briefLines * 14)) },
    },
    {
      name: "キーワード一覧",
      cols: [36, 12, 8, 10, 22],
      rows: [head(kwHeader), ...table(kwRows, [1, 3])],
    },
    {
      name: "KW候補",
      cols: [36, 12, 8, 10, 60],
      rows: [head(sgHeader), ...table(sgRows, [1])],
    },
  ];

  return new NextResponse(buildXlsx(sheets) as BodyInit, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": contentDisposition,
      "cache-control": "no-store",
    },
  });
}
