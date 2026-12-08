import { NextResponse } from "next/server";
import { generateAll } from "@/lib/sessions";
import { generateAllGroups } from "@/lib/groups";
import { finaliseEndedSessions } from "@/lib/attendance";
import { removeOrphanFiles } from "@/lib/file-cleanup";
import { purgeEndedSessions } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Daily (vercel.json → crons): closes off ended sessions (held / missed, absences)
 * keeps sessions materialised HORIZON_WEEKS ahead, and removes uploads nothing uses.
 * Vercel sends `Authorization: Bearer $CRON_SECRET` when CRON_SECRET is set.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const finalised = await finaliseEndedSessions();
  const result = await generateAll();
  const groups = await generateAllGroups();
  const filesRemoved = await removeOrphanFiles();
  const signInsEnded = await purgeEndedSessions();
  return NextResponse.json({ ok: true, finalised, ...result, groupLessons: groups.created, filesRemoved, signInsEnded, at: new Date().toISOString() });
}
