// ============================================================================
// PILARK Executive Calendar — One-Tap .ics Invite Download Endpoint
// ============================================================================
// GET /functions/v1/calendar-ics?id=<meeting_uuid>&t=<ics_token>
// Opens natively in iPhone Apple Calendar, Google Calendar, and Outlook.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildMeetingIcs } from "../_shared/calendar-invite.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
      },
    });
  }

  try {
    const url = new URL(req.url);
    const id = (url.searchParams.get("id") || "").trim();
    const token = (url.searchParams.get("t") || "").trim();
    if (!id || !token) {
      return new Response("Missing calendar invite parameters.", { status: 400 });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceKey) {
      return new Response("Server configuration error.", { status: 500 });
    }

    const adminDb = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: meeting, error } = await adminDb
      .from("company_meeting_schedules")
      .select("id, title, meeting_at, end_at, location, participants, related_project, notes, status, organizer_email, attendee_emails, ics_token, updated_at")
      .eq("id", id)
      .eq("ics_token", token)
      .maybeSingle();

    if (error || !meeting) {
      return new Response("Calendar invite not found or invalid link.", { status: 404 });
    }

    const icsBody = buildMeetingIcs(meeting);
    const slug = String(meeting.title || "meeting")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "meeting";

    return new Response(icsBody, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename="PILARK-${slug}.ics"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "Failed to generate invite.", { status: 500 });
  }
});
