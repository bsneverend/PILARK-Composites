// ============================================================================
// PILARK Executive Calendar & Invite Engine
// ============================================================================
// Generates RFC 5545 (.ics) corporate calendar invites (Apple Calendar,
// Google Calendar, Outlook) + 1-tap Google Calendar template URLs and
// automatically resolves participant emails from internal directories.
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const DEFAULT_ORGANIZER_EMAIL = "pilarkomposit@gmail.com";
export const DEFAULT_ORGANIZER_NAME = "PILARK Composites";

function escapeIcsText(val: unknown): string {
  return String(val ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function toIcsUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function buildIcsDownloadUrl(meetingId: string, icsToken: string): string {
  const baseUrl = (Deno.env.get("SUPABASE_URL") || "https://seelqcgjfuuwurslwtgf.supabase.co").replace(/\/+$/, "");
  return `${baseUrl}/functions/v1/calendar-ics?id=${encodeURIComponent(meetingId)}&t=${encodeURIComponent(icsToken)}`;
}

export function buildGoogleCalendarUrl(opts: {
  title: string;
  startIso: string;
  endIso?: string | null;
  location?: string | null;
  description?: string | null;
  attendeeEmails?: string[];
}): string {
  const start = new Date(opts.startIso);
  const end = opts.endIso ? new Date(opts.endIso) : new Date(start.getTime() + 60 * 60 * 1000);
  const dates = `${toIcsUtcStamp(start)}/${toIcsUtcStamp(end)}`;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: opts.title,
    dates,
    ctz: "Asia/Jakarta",
  });
  if (opts.location) params.set("location", opts.location);
  if (opts.description) params.set("details", opts.description);
  const emails = (opts.attendeeEmails || []).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (emails.length) params.set("add", emails.join(","));
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function buildMeetingIcs(meeting: {
  id: string;
  title: string;
  meeting_at: string;
  end_at?: string | null;
  location?: string | null;
  participants?: string | null;
  related_project?: string | null;
  notes?: string | null;
  status?: string | null;
  organizer_email?: string | null;
  attendee_emails?: string[] | null;
  updated_at?: string | null;
}): string {
  const start = new Date(meeting.meeting_at);
  const end = meeting.end_at ? new Date(meeting.end_at) : new Date(start.getTime() + 60 * 60 * 1000);
  const now = new Date();
  const isCancelled = String(meeting.status || "").toLowerCase() === "cancelled";
  const orgEmail = String(meeting.organizer_email || DEFAULT_ORGANIZER_EMAIL).trim();
  const uid = `pilark-meeting-${meeting.id}@pilarkomposit.com`;

  const descParts: string[] = [];
  if (meeting.related_project) descParts.push(`Proyek: ${meeting.related_project}`);
  if (meeting.participants) descParts.push(`Peserta: ${meeting.participants}`);
  if (meeting.notes) descParts.push(`Agenda / Catatan: ${meeting.notes}`);
  descParts.push("");
  descParts.push("Dijadwalkan melalui PILARK Composites Executive Digital Office.");
  const description = descParts.join("\n");

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PILARK Composites//Executive Digital Office//ID",
    "CALSCALE:GREGORIAN",
    `METHOD:${isCancelled ? "CANCEL" : "REQUEST"}`,
    "X-WR-TIMEZONE:Asia/Jakarta",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${toIcsUtcStamp(now)}`,
    `DTSTART:${toIcsUtcStamp(start)}`,
    `DTEND:${toIcsUtcStamp(end)}`,
    `SUMMARY:${escapeIcsText(meeting.title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `ORGANIZER;CN=${escapeIcsText(DEFAULT_ORGANIZER_NAME)}:mailto:${orgEmail}`,
    `STATUS:${isCancelled ? "CANCELLED" : "CONFIRMED"}`,
    "SEQUENCE:0",
  ];

  if (meeting.location) {
    lines.push(`LOCATION:${escapeIcsText(meeting.location)}`);
  }

  const emails = Array.from(
    new Set(
      (meeting.attendee_emails || [])
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
    ),
  );
  for (const em of emails) {
    lines.push(`ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${em}`);
  }

  if (!isCancelled) {
    lines.push(
      "BEGIN:VALARM",
      "TRIGGER:-PT30M",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`Pengingat 30 menit: ${meeting.title}`)}`,
      "END:VALARM",
      "BEGIN:VALARM",
      "TRIGGER:-P1D",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`Pengingat H-1: ${meeting.title}`)}`,
      "END:VALARM",
    );
  }

  lines.push("END:VEVENT", "END:VCALENDAR", "");
  return lines.join("\r\n");
}

export async function resolveParticipantEmails(
  adminDb: SupabaseClient,
  opts: {
    participantsText?: string | null;
    explicitEmails?: string[] | null;
  },
): Promise<{ emails: string[]; matchedNames: string[]; missingNames: string[] }> {
  const emailSet = new Set<string>();
  const matchedNames: string[] = [];
  const missingNames: string[] = [];

  for (const raw of opts.explicitEmails || []) {
    const clean = String(raw || "").trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) emailSet.add(clean);
  }

  const rawText = String(opts.participantsText || "").trim();
  if (rawText) {
    const inlineMatches = rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const m of inlineMatches) emailSet.add(m.toLowerCase());
  }

  // Split participant names cleanly
  const tokens = rawText
    .split(/[,;&\n]+|\bdan\b/gi)
    .map((s) => s.replace(/[()]/g, " ").trim())
    .filter((s) => s.length >= 2 && !s.includes("@"));

  if (!tokens.length) {
    return { emails: Array.from(emailSet), matchedNames, missingNames };
  }

  // Load internal directories (employees, R&D team, CRM contacts, and Supabase Auth login accounts)
  const [empRes, rdRes, contactRes, authRes] = await Promise.all([
    adminDb.from("employee_whatsapp_directory").select("employee_name, department, email").eq("is_active", true),
    adminDb.from("research_team_whatsapp_directory").select("member_name, role_title, email").eq("is_active", true),
    adminDb.from("sales_contacts").select("full_name, email").not("email", "is", null).limit(200),
    adminDb.auth.admin.listUsers({ page: 1, perPage: 200 }).catch(() => ({ data: { users: [] } })),
  ]);

  const directory: Array<{ name: string; dept: string; email: string }> = [];
  for (const e of empRes.data || []) {
    if (e.email) directory.push({ name: String(e.employee_name || ""), dept: String(e.department || ""), email: String(e.email).trim().toLowerCase() });
  }
  for (const r of rdRes.data || []) {
    if (r.email) directory.push({ name: String(r.member_name || ""), dept: String(r.role_title || ""), email: String(r.email).trim().toLowerCase() });
  }
  for (const c of contactRes.data || []) {
    if (c.email) directory.push({ name: String(c.full_name || ""), dept: "", email: String(c.email).trim().toLowerCase() });
  }
  for (const u of (authRes as any)?.data?.users || []) {
    const em = String(u?.email || "").trim().toLowerCase();
    if (!em) continue;
    const metaName = String(u?.user_metadata?.full_name || u?.user_metadata?.name || "").trim();
    const localPart = em.split("@")[0].replace(/[._-]+/g, " ");
    directory.push({ name: metaName || localPart, dept: localPart, email: em });
  }

  for (const token of tokens) {
    const cleanTok = token.replace(/^(pak|bu|ibu|bapak|mr\.?|mrs\.?|ms\.?)\s+/i, "").trim().toLowerCase();
    if (!cleanTok) continue;
    const hit = directory.find((d) => {
      const n = d.name.toLowerCase();
      const dep = d.dept.toLowerCase();
      const emLocal = d.email.split("@")[0].toLowerCase();
      return (n && (n.includes(cleanTok) || cleanTok.includes(n))) ||
        (dep && dep.includes(cleanTok)) ||
        (cleanTok.length >= 4 && emLocal.includes(cleanTok.replace(/\s+/g, "")));
    });
    if (hit && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hit.email)) {
      emailSet.add(hit.email);
      matchedNames.push(`${token} (${hit.email})`);
    } else {
      missingNames.push(token);
    }
  }

  return { emails: Array.from(emailSet), matchedNames, missingNames };
}
