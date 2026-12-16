"use server";

import { headers } from "next/headers";
import { getSessionProfile } from "@/lib/supabase/server";
import { makeShareToken } from "@/lib/share";

const ALLOWED_DAYS = [7, 30, 90];

/** 案件の共有リンク（ログインなし・読み取り専用・期限付き）を発行する */
export async function createShareLink(
  campaignId: string,
  days: number
): Promise<{ url: string; expiresAt: string } | { error: string }> {
  const { sb, user, profile } = await getSessionProfile();
  if (!user || !profile) return { error: "ログインし直してください" };
  if (!ALLOWED_DAYS.includes(days)) return { error: "期限の指定が正しくありません" };

  // RLS 越しに読めること＝この人が見てよい案件であることを確かめる
  const { data: camp } = await sb.from("campaigns").select("id, name").eq("id", campaignId).maybeSingle();
  if (!camp) return { error: "案件が見つかりません" };

  const made = makeShareToken(campaignId, days);
  if (!made) return { error: "共有用の鍵がサーバーに設定されていません（SHARE_SECRET）" };

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const url = `${proto}://${host}/share/${made.token}`;
  const expiresAt = new Date(made.exp * 1000).toISOString();

  await sb.from("audit_logs").insert({
    tenant_id: profile.tenant_id,
    actor_id: profile.id,
    actor_name: profile.full_name,
    entity: "campaign",
    entity_id: campaignId,
    action: "share_link_created",
    detail: `共有リンクを発行（${days}日・${expiresAt.slice(0, 10)}まで）：${camp.name}`,
  });

  return { url, expiresAt };
}
