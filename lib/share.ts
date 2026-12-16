import { createHmac, timingSafeEqual } from "node:crypto";
import { createWorkerClient } from "@/lib/supabase/server";

/**
 * 案件の共有リンク（ログインなしで読み取り専用に見せる）。
 *
 * DB を持たない署名付きトークン：中身は「案件ID・期限」で、サーバーだけが持つ秘密で署名する。
 * - 期限を過ぎたリンクは開けない
 * - 秘密（SHARE_SECRET、無ければ CRON_SECRET）を変えると、出したリンクはすべて無効になる
 * 表示用のデータはワーカー用アカウント（同じテナント・RLS が効く）で読み、
 * 署名で指定された1案件のほかは読まない。
 */

const VERSION = "v1";

function secret(): string | null {
  const s = process.env.SHARE_SECRET || process.env.CRON_SECRET || process.env.WORKER_PASSWORD;
  return s ? `airex-share:${VERSION}:${s}` : null;
}

const b64 = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

function sign(payload: string, key: string): string {
  return b64(createHmac("sha256", key).update(payload).digest());
}

export type SharePayload = { campaignId: string; exp: number };

/** 共有トークンを作る。days 日後に切れる */
export function makeShareToken(campaignId: string, days: number): { token: string; exp: number } | null {
  const key = secret();
  if (!key) return null;
  const exp = Math.floor(Date.now() / 1000) + Math.round(days * 86400);
  const payload = b64(JSON.stringify({ c: campaignId, e: exp }));
  return { token: `${payload}.${sign(payload, key)}`, exp };
}

/** 署名と期限を確かめる。だめなら null */
export function verifyShareToken(token: string | null | undefined): SharePayload | null {
  const key = secret();
  if (!key || !token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const want = Buffer.from(sign(payload, key));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { c, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof c !== "string" || typeof e !== "number") return null;
    if (e * 1000 < Date.now()) return null;
    return { campaignId: c, exp: e };
  } catch {
    return null;
  }
}

export type ShareSb = NonNullable<Awaited<ReturnType<typeof createWorkerClient>>>;

/**
 * 共有リンクで読むためのクライアントを開く。終わったら必ず close() する
 * （毎回サインインするので、閉じないとセッションが溜まる）。
 */
export async function openShare(
  token: string | null | undefined
): Promise<{ sb: ShareSb; share: SharePayload; close: () => Promise<void> } | null> {
  const share = verifyShareToken(token);
  if (!share) return null;
  const sb = await createWorkerClient();
  if (!sb) return null;
  const close = async () => {
    await sb.auth.signOut({ scope: "local" }).catch(() => {});
  };
  return { sb, share, close };
}

/**
 * ダウンロード（/api/export/*）用：ログインしていればその人として、
 * していなければ ?share= の共有トークンが同じ案件を指しているときだけワーカーとして読む。
 */
export async function exportClient(
  share: string | null,
  campaignId: string
): Promise<{ sb: ShareSb; close: () => Promise<void> } | null> {
  const { getSessionProfile } = await import("@/lib/supabase/server");
  const { sb, user } = await getSessionProfile();
  if (user) return { sb: sb as unknown as ShareSb, close: async () => {} };
  if (!share) return null;
  const opened = await openShare(share);
  if (!opened) return null;
  if (opened.share.campaignId !== campaignId) {
    await opened.close();
    return null;
  }
  return { sb: opened.sb, close: opened.close };
}
