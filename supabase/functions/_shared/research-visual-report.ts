// ============================================================================
// PILARK R&D — High-Definition Executive Visual Report & Gantt PNG Generator
// ============================================================================
// Renders live Supabase research_schedule_items & research_activity_notes into
// razor-sharp 1600px PNGs using pure vector SVG + @resvg/resvg-wasm + PILARK's
// own Supabase Storage LiberationSans TTF fonts (zero third-party data leakage).
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { initWasm, Resvg } from "https://esm.sh/@resvg/resvg-wasm@2.6.2";

const MONTH_LABELS = [
  "Agt 2026", "Sept 2026", "Okt 2026", "Nov 2026", "Des 2026",
  "Jan 2027", "Feb 2027", "Mar 2027", "Apr 2027", "Mei 2027", "Jun 2027",
  "Jul 2027", "Agt 2027", "Sept 2027", "Okt 2027", "Nov 2027", "Des 2027",
  "Jan 2028", "Feb 2028",
];

let wasmInitialized = false;
let cachedFontBuffers: Uint8Array[] | null = null;

async function ensureResvgAndFonts(adminDb: SupabaseClient): Promise<Uint8Array[]> {
  if (!wasmInitialized) {
    try {
      const wasmRes = await fetch("https://esm.sh/@resvg/resvg-wasm@2.6.2/index_bg.wasm");
      if (!wasmRes.ok) throw new Error(`Failed to fetch resvg WASM (${wasmRes.status})`);
      const wasmBuf = await wasmRes.arrayBuffer();
      await initWasm(new Uint8Array(wasmBuf));
    } catch (err) {
      if (!/already\s+initialized/i.test(String(err))) throw err;
    }
    wasmInitialized = true;
  }

  if (!cachedFontBuffers) {
    const [regRes, boldRes] = await Promise.all([
      adminDb.storage.from("accounting-ai").download("fonts/LiberationSans-Regular.ttf"),
      adminDb.storage.from("accounting-ai").download("fonts/LiberationSans-Bold.ttf"),
    ]);
    const fonts: Uint8Array[] = [];
    if (regRes.data) fonts.push(new Uint8Array(await regRes.data.arrayBuffer()));
    if (boldRes.data) fonts.push(new Uint8Array(await boldRes.data.arrayBuffer()));
    if (!fonts.length) {
      throw new Error("PILARK Storage fonts/LiberationSans-*.ttf not found.");
    }
    cachedFontBuffers = fonts;
  }
  return cachedFontBuffers;
}

function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function trunc(s: unknown, max: number): string {
  const str = String(s ?? "").trim();
  return str.length <= max ? str : str.slice(0, Math.max(1, max - 1)).trimEnd() + "…";
}

function wbsCmp(a: string, b: string): number {
  const pa = String(a || "").split(".").map((p) => (Number.isFinite(Number(p)) ? Number(p) : p.toLowerCase()));
  const pb = String(b || "").split(".").map((p) => (Number.isFinite(Number(p)) ? Number(p) : p.toLowerCase()));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.length) return -1;
    if (i >= pb.length) return 1;
    if (pa[i] === pb[i]) continue;
    if (typeof pa[i] === "number" && typeof pb[i] === "number") return (pa[i] as number) - (pb[i] as number);
    return String(pa[i]).localeCompare(String(pb[i]));
  }
  return 0;
}

function getCurrentJakartaWeek(): { week: number; dateLabel: string; monthLabel: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now).split("-").map(Number);
  const monthOffset = (parts[0] - 2026) * 12 + (parts[1] - 8);
  const week = monthOffset < 0 ? 1 : Math.max(1, Math.min(76, monthOffset * 4 + Math.min(4, Math.ceil(parts[2] / 7))));
  const monthIdx = Math.min(MONTH_LABELS.length - 1, Math.floor((week - 1) / 4));
  const dateLabel = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now) + " WIB";
  return { week, dateLabel, monthLabel: MONTH_LABELS[monthIdx] };
}

function statusMeta(status: string, isOverdue = false): { label: string; bg: string; fg: string; bar: string } {
  const s = isOverdue && status !== "completed" && status !== "on_hold" ? "delayed" : status || "planned";
  switch (s) {
    case "completed":
      return { label: "Selesai", bg: "#dcfce7", fg: "#15803d", bar: "#10b981" };
    case "in_progress":
      return { label: "Berjalan", bg: "#e0f2fe", fg: "#0369a1", bar: "#08a6e8" };
    case "delayed":
      return { label: "Terlambat", bg: "#fee2e2", fg: "#b91c1c", bar: "#ef4444" };
    case "on_hold":
      return { label: "On Hold", bg: "#fef3c7", fg: "#b45309", bar: "#f59e0b" };
    default:
      return { label: "Planned", bg: "#eef3f6", fg: "#475569", bar: "#94c5dc" };
  }
}

function pilarkHeaderSvg(width: number, title: string, subtitle: string, badgeRight: string): string {
  return `
  <rect x="0" y="0" width="${width}" height="122" fill="#071520"/>
  <rect x="0" y="118" width="${width}" height="4" fill="#08a6e8"/>
  <!-- PILARK Monogram Emblem -->
  <rect x="44" y="28" width="66" height="66" rx="14" fill="#0e2536" stroke="#1e4259" stroke-width="1.5"/>
  <path d="M62 43 H82 C90 43 95 48 95 55 C95 62 90 67 82 67 H71 V78 H62 Z M71 50 V60 H81 C84 60 86 58 86 55 C86 52 84 50 81 50 Z" fill="#ffffff"/>
  <rect x="62" y="81" width="32" height="5" rx="2.5" fill="#08a6e8"/>
  <!-- Header Title -->
  <text x="128" y="54" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#38bdf8" letter-spacing="2">PILARK COMPOSITES · R&amp;D COMMAND CENTER</text>
  <text x="128" y="84" font-family="Liberation Sans" font-size="27" font-weight="700" fill="#ffffff">${escXml(title)}</text>
  <text x="128" y="106" font-family="Liberation Sans" font-size="13" fill="#94a3b8">${escXml(subtitle)}</text>
  <!-- Right Live Pill -->
  <rect x="${width - 284}" y="38" width="240" height="46" rx="12" fill="#0e293d" stroke="#1c4a66" stroke-width="1.5"/>
  <circle cx="${width - 262}" cy="61" r="5" fill="#10b981"/>
  <text x="${width - 248}" y="58" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#ffffff">${escXml(badgeRight)}</text>
  <text x="${width - 248}" y="75" font-family="Liberation Sans" font-size="11" fill="#7dd3fc">Live Supabase Sync · 76-Week Plan</text>
  `;
}

export interface VisualReportResult {
  pngBytes: Uint8Array;
  filename: string;
  caption: string;
  reportType: string;
  summaryStats: Record<string, unknown>;
}

export async function generateResearchVisualReportPng(
  adminDb: SupabaseClient,
  opts: {
    reportType?: "progress_report" | "gantt_timetable" | "group_detail";
    groupCode?: string | null;
    weekStart?: number | null;
    weekEnd?: number | null;
    focusOnlyActive?: boolean;
  } = {},
): Promise<VisualReportResult> {
  const reportType = opts.reportType || (opts.groupCode ? "gantt_timetable" : "progress_report");
  const { week: curW, dateLabel, monthLabel } = getCurrentJakartaWeek();

  const [{ data: rawItems, error }, { data: rawNotes }] = await Promise.all([
    adminDb
      .from("research_schedule_items")
      .select(
        "id, code, name, level, item_type, start_week, end_week, baseline_start_week, baseline_end_week, status, progress, priority, assignee, risk, result_summary, notes, last_updated_by_name",
      )
      .limit(500),
    adminDb
      .from("research_activity_notes")
      .select("author_name, note_type, content, created_at, research_schedule_items(code, name)")
      .order("created_at", { ascending: false })
      .limit(8),
  ]);
  if (error) throw new Error(`Failed to read research schedule: ${error.message}`);

  const allItems = (rawItems || []).sort((a: any, b: any) => wbsCmp(a.code, b.code));
  const byCodePrefixHasKids = (item: any) => {
    const p = `${item.code}.`;
    return allItems.some((x: any) => Number(x.level || 3) === Number(item.level || 3) + 1 && String(x.code || "").startsWith(p));
  };

  // Compute accurate rolled-up progress/status for parents
  const effProg = new Map<string, number>();
  const effStat = new Map<string, string>();
  for (const it of allItems) {
    effProg.set(it.id, Math.round(Number(it.progress || 0)));
    effStat.set(it.id, String(it.status || "planned"));
  }
  for (const lvl of [2, 1]) {
    for (const parent of allItems.filter((x: any) => Number(x.level || 3) === lvl)) {
      const kids = allItems.filter((x: any) => Number(x.level || 3) === lvl + 1 && String(x.code || "").startsWith(`${parent.code}.`));
      if (!kids.length) continue;
      const avg = Math.round(kids.reduce((s: number, k: any) => s + (effProg.get(k.id) ?? 0), 0) / kids.length);
      effProg.set(parent.id, avg);
      if (avg >= 100) effStat.set(parent.id, "completed");
      else if (kids.some((k: any) => effStat.get(k.id) === "delayed")) effStat.set(parent.id, "delayed");
      else if (avg > 0 || kids.some((k: any) => effStat.get(k.id) === "in_progress")) effStat.set(parent.id, "in_progress");
      else if (kids.every((k: any) => effStat.get(k.id) === "on_hold")) effStat.set(parent.id, "on_hold");
      else effStat.set(parent.id, "planned");
    }
  }

  const leaves = allItems.filter((x: any) => !byCodePrefixHasKids(x));
  const doneLeaves = leaves.filter((x: any) => effStat.get(x.id) === "completed" || (effProg.get(x.id) ?? 0) >= 100);
  const overallPct = leaves.length
    ? Math.round(leaves.reduce((s: number, x: any) => s + (effProg.get(x.id) ?? 0), 0) / leaves.length)
    : 0;
  const activeThisWeek = leaves.filter((x: any) => Number(x.start_week || 0) <= curW && Number(x.end_week || 0) >= curW);
  const overdueLeaves = leaves.filter(
    (x: any) => Number(x.end_week || 0) > 0 && Number(x.end_week) < curW && (effProg.get(x.id) ?? 0) < 100 && effStat.get(x.id) !== "completed",
  );
  const delayedCount = leaves.filter((x: any) => effStat.get(x.id) === "delayed" || overdueLeaves.includes(x)).length;
  const shiftedItems = allItems.filter((x: any) => {
    const be = x.baseline_end_week ?? x.end_week;
    return be != null && x.end_week != null && Number(x.end_week) !== Number(be);
  });
  const riskCount = allItems.filter((x: any) => effStat.get(x.id) === "on_hold" || x.priority === "critical" || Boolean(x.risk && String(x.risk).trim())).length;

  let svg = "";
  let filename = `PILARK-RD-${reportType}-W${curW}.png`;
  let caption = "";

  if (reportType === "progress_report") {
    const W = 1600;
    const groups = allItems.filter((x: any) => Number(x.level || 3) === 1);
    const groupRowH = 52;
    const groupsStartY = 304;
    const groupsBlockH = groups.length * groupRowH + 56;
    const highlightsY = groupsStartY + groupsBlockH + 22;
    const highlightsH = 264;
    const H = highlightsY + highlightsH + 56;

    const kpiCards = [
      { label: "OVERALL REAL PROGRESS", value: `${overallPct}%`, sub: `${doneLeaves.length} / ${leaves.length} tasks selesai`, accent: "#08a6e8" },
      { label: "ACTIVE THIS WEEK", value: String(activeThisWeek.length), sub: `Minggu ke-${curW} (${monthLabel})`, accent: "#0284c7" },
      { label: "OVERDUE / DELAYED", value: String(delayedCount), sub: "Melewati target / mundur", accent: delayedCount > 0 ? "#dc2626" : "#10b981" },
      { label: "SHIFTED VS BASELINE", value: String(shiftedItems.length), sub: "Aktivitas bergeser jadwal", accent: "#f59e0b" },
      { label: "HIGH RISK / ON HOLD", value: String(riskCount), sub: `${allItems.length} total WBS aktif`, accent: "#6366f1" },
    ];

    const kpiW = 286;
    const kpiGap = 20;
    const kpiSvg = kpiCards.map((k, i) => {
      const x = 44 + i * (kpiW + kpiGap);
      return `
      <rect x="${x}" y="148" width="${kpiW}" height="122" rx="16" fill="#ffffff" stroke="#dbe7ee" stroke-width="1.5"/>
      <rect x="${x}" y="148" width="${kpiW}" height="5" rx="2.5" fill="${k.accent}"/>
      <text x="${x + 20}" y="178" font-family="Liberation Sans" font-size="11.5" font-weight="700" fill="#64748b" letter-spacing="0.8">${escXml(k.label)}</text>
      <text x="${x + 20}" y="224" font-family="Liberation Sans" font-size="38" font-weight="700" fill="${k.accent === "#dc2626" ? "#dc2626" : "#0f172a"}">${escXml(k.value)}</text>
      <text x="${x + 20}" y="250" font-family="Liberation Sans" font-size="12.5" fill="#64748b">${escXml(k.sub)}</text>`;
    }).join("");

    const groupRowsSvg = groups.map((g: any, idx: number) => {
      const y = groupsStartY + 54 + idx * groupRowH;
      const pct = effProg.get(g.id) ?? 0;
      const st = effStat.get(g.id) || "planned";
      const isOver = Number(g.end_week || 0) > 0 && Number(g.end_week) < curW && pct < 100 && st !== "completed";
      const meta = statusMeta(st, isOver);
      const baseEnd = g.baseline_end_week ?? g.end_week;
      const variance = baseEnd != null && g.end_week != null ? Number(g.end_week) - Number(baseEnd) : 0;
      const barMaxW = 470;
      const fillW = Math.max(pct > 0 ? 10 : 0, Math.round((pct / 100) * barMaxW));
      const rowBg = idx % 2 === 0 ? "#ffffff" : "#f8fbfd";

      return `
      <rect x="44" y="${y}" width="${W - 88}" height="${groupRowH}" fill="${rowBg}"/>
      <line x1="44" y1="${y + groupRowH}" x2="${W - 44}" y2="${y + groupRowH}" stroke="#e8f0f4" stroke-width="1"/>
      <rect x="60" y="${y + 13}" width="38" height="26" rx="7" fill="#0b2333"/>
      <text x="79" y="${y + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#ffffff">${escXml(g.code)}</text>
      <text x="112" y="${y + 24}" font-family="Liberation Sans" font-size="14.5" font-weight="700" fill="#0f2736">${escXml(trunc(g.name, 46))}</text>
      <text x="112" y="${y + 42}" font-family="Liberation Sans" font-size="11.5" fill="#64748b">Jadwal: W${g.start_week ?? "?"}–W${g.end_week ?? "?"}${g.assignee ? `  ·  PIC: ${trunc(g.assignee, 22)}` : ""}${variance !== 0 ? `  ·  Varians: ${variance > 0 ? `+${variance}w` : `${variance}w`}` : ""}</text>
      <!-- Status Pill -->
      <rect x="640" y="${y + 14}" width="102" height="24" rx="12" fill="${meta.bg}"/>
      <text x="691" y="${y + 30}" text-anchor="middle" font-family="Liberation Sans" font-size="12" font-weight="700" fill="${meta.fg}">${escXml(meta.label)}</text>
      <!-- Progress Bar -->
      <rect x="768" y="${y + 18}" width="${barMaxW}" height="16" rx="8" fill="#e6eff4"/>
      ${fillW > 0 ? `<rect x="768" y="${y + 18}" width="${fillW}" height="16" rx="8" fill="${meta.bar}"/>` : ""}
      <text x="1256" y="${y + 31}" font-family="Liberation Sans" font-size="15" font-weight="700" fill="#0f172a">${pct}%</text>
      <!-- Week Window Indicator -->
      <text x="${W - 64}" y="${y + 31}" text-anchor="end" font-family="Liberation Sans" font-size="12" font-weight="700" fill="${variance > 0 ? "#dc2626" : variance < 0 ? "#15803d" : "#475569"}">W${g.start_week ?? "?"}–W${g.end_week ?? "?"}${variance !== 0 ? ` (${variance > 0 ? `+${variance}w` : `${variance}w`})` : ""}</text>`;
    }).join("");

    // Left highlight card: Active This Week
    const leftItems = activeThisWeek.slice(0, 5);
    const leftListSvg = leftItems.length
      ? leftItems.map((it: any, i: number) => {
          const ly = highlightsY + 62 + i * 38;
          const p = effProg.get(it.id) ?? 0;
          const meta = statusMeta(effStat.get(it.id) || "planned", false);
          return `
          <text x="68" y="${ly}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#08a6e8">${escXml(it.code)}</text>
          <text x="126" y="${ly}" font-family="Liberation Sans" font-size="13" fill="#1e293b">${escXml(trunc(it.name, 52))}</text>
          <rect x="652" y="${ly - 14}" width="84" height="22" rx="11" fill="${meta.bg}"/>
          <text x="694" y="${ly + 1}" text-anchor="middle" font-family="Liberation Sans" font-size="11.5" font-weight="700" fill="${meta.fg}">${p}%</text>`;
        }).join("")
      : `<text x="68" y="${highlightsY + 90}" font-family="Liberation Sans" font-size="13.5" fill="#64748b">Tidak ada aktivitas khusus yang terjadwal tepat di Minggu ke-${curW}.</text>`;

    // Right highlight card: Recent Lab Notes OR Overdue Watchlist
    const notesList = (rawNotes || []).slice(0, 5);
    const rightTitle = notesList.length ? "CATATAN RISET & UPDATE LAB TERBARU" : `PERHATIAN / OVERDUE WATCHLIST (${overdueLeaves.length})`;
    const rightListSvg = notesList.length
      ? notesList.map((n: any, i: number) => {
          const ry = highlightsY + 62 + i * 38;
          const item = n.research_schedule_items || {};
          return `
          <text x="836" y="${ry}" font-family="Liberation Sans" font-size="12.5" font-weight="700" fill="#0b2333">[${escXml(item.code || "?")}] ${escXml(trunc(n.author_name, 16))}:</text>
          <text x="1008" y="${ry}" font-family="Liberation Sans" font-size="12.5" fill="#334155">${escXml(trunc(n.content, 52))}</text>`;
        }).join("")
      : overdueLeaves.slice(0, 5).map((it: any, i: number) => {
          const ry = highlightsY + 62 + i * 38;
          const p = effProg.get(it.id) ?? 0;
          return `
          <text x="836" y="${ry}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#dc2626">${escXml(it.code)}</text>
          <text x="894" y="${ry}" font-family="Liberation Sans" font-size="13" fill="#1e293b">${escXml(trunc(it.name, 50))}</text>
          <text x="1526" y="${ry}" text-anchor="end" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#dc2626">Target W${it.end_week} (${p}%)</text>`;
        }).join("");

    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <rect width="${W}" height="${H}" fill="#f1f6f9"/>
      ${pilarkHeaderSvg(W, "R&D Executive Progress Report", `Snapshot Live CMS · ${dateLabel}`, `Minggu ke-${curW} · ${monthLabel}`)}
      ${kpiSvg}
      <!-- Groups Progress Table Card -->
      <rect x="44" y="${groupsStartY}" width="${W - 88}" height="${groupsBlockH}" rx="16" fill="#ffffff" stroke="#dbe7ee" stroke-width="1.5"/>
      <text x="64" y="${groupsStartY + 34}" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#0f2736" letter-spacing="0.6">PROGRESS PER MAIN GROUP (1–11)</text>
      <text x="${W - 64}" y="${groupsStartY + 34}" text-anchor="end" font-family="Liberation Sans" font-size="12" fill="#64748b">Progres aktual rata-rata dari sub-task</text>
      <line x1="44" y1="${groupsStartY + 52}" x2="${W - 44}" y2="${groupsStartY + 52}" stroke="#dde8ee" stroke-width="1.5"/>
      ${groupRowsSvg}
      <!-- Bottom 2-Column Highlights -->
      <rect x="44" y="${highlightsY}" width="744" height="${highlightsH}" rx="16" fill="#ffffff" stroke="#dbe7ee" stroke-width="1.5"/>
      <text x="68" y="${highlightsY + 34}" font-family="Liberation Sans" font-size="13.5" font-weight="700" fill="#0f2736" letter-spacing="0.5">AKTIVITAS BERJALAN MINGGU INI (W${curW})</text>
      <line x1="44" y1="${highlightsY + 46}" x2="788" y2="${highlightsY + 46}" stroke="#e8f0f4" stroke-width="1"/>
      ${leftListSvg}
      <rect x="812" y="${highlightsY}" width="744" height="${highlightsH}" rx="16" fill="#ffffff" stroke="#dbe7ee" stroke-width="1.5"/>
      <text x="836" y="${highlightsY + 34}" font-family="Liberation Sans" font-size="13.5" font-weight="700" fill="#0f2736" letter-spacing="0.5">${escXml(rightTitle)}</text>
      <line x1="812" y1="${highlightsY + 46}" x2="1556" y2="${highlightsY + 46}" stroke="#e8f0f4" stroke-width="1"/>
      ${rightListSvg}
      <!-- Footer -->
      <text x="44" y="${H - 22}" font-family="Liberation Sans" font-size="12" fill="#64748b">PT Panca Integra Laguna Reksa (PILARK Composites) · Live Research Schedule 76 Minggu</text>
      <text x="${W - 44}" y="${H - 22}" text-anchor="end" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#0b2333">Generated live by Kai (R&amp;D AI) · ${escXml(dateLabel)}</text>
    </svg>`;

    caption = `Progress Report R&D PILARK terbaru (Minggu ke-${curW}, ${monthLabel}): Progres keseluruhan ${overallPct}% (${doneLeaves.length}/${leaves.length} task selesai), ${activeThisWeek.length} aktivitas aktif minggu ini.`;
  } else {
    // GANTT TIMETABLE / GROUP DETAIL PNG
    const gCode = String(opts.groupCode || "").trim();
    let rows = gCode
      ? allItems.filter((x: any) => String(x.code) === gCode || String(x.code).startsWith(`${gCode}.`))
      : allItems.filter((x: any) => Number(x.level || 3) <= 2 || (Number(x.start_week || 0) <= curW + 8 && Number(x.end_week || 0) >= curW - 4));

    if (!rows.length) rows = allItems.slice(0, 28);
    if (rows.length > 30) {
      // Prioritize Groups + Work Packages + Active tasks near current week so image stays crisp & readable
      const prioritized = rows.filter((x: any) => Number(x.level || 3) <= 2 || (Number(x.start_week || 0) <= curW + 10 && Number(x.end_week || 0) >= curW - 2));
      rows = (prioritized.length >= 8 ? prioritized : rows).slice(0, 30);
    }

    // Determine visible week window (20 to 28 weeks wide so every week cell is crisp & wide enough to read!)
    const validStarts = rows.map((r: any) => Number(r.start_week || 0)).filter((n: number) => n > 0);
    const validEnds = rows.map((r: any) => Number(r.end_week || 0)).filter((n: number) => n > 0);
    let winStart = opts.weekStart ? Math.max(1, Math.min(76, Math.round(opts.weekStart))) : (gCode && validStarts.length ? Math.max(1, Math.min(...validStarts) - 1) : Math.max(1, curW - 4));
    let winEnd = opts.weekEnd ? Math.max(winStart + 7, Math.min(76, Math.round(opts.weekEnd))) : (gCode && validEnds.length ? Math.min(76, Math.max(...validEnds) + 2) : Math.min(76, winStart + 23));
    if (winEnd - winStart + 1 > 28) winEnd = Math.min(76, winStart + 27);
    if (winEnd - winStart + 1 < 12) winEnd = Math.min(76, winStart + 15);
    const numWeeks = winEnd - winStart + 1;

    const W = 1600;
    const leftPad = 36;
    const gridX = 668;
    const gridW = W - gridX - 36;
    const weekW = gridW / numWeeks;
    const rowH = 38;
    const tableTop = 186;
    const headerH = 54;
    const bodyTop = tableTop + headerH;
    const H = bodyTop + rows.length * rowH + 66;

    // Build month group headers spanning visible weeks
    const monthSpans: Array<{ label: string; startIdx: number; count: number }> = [];
    for (let i = 0; i < numWeeks; i++) {
      const w = winStart + i;
      const mLabel = MONTH_LABELS[Math.min(MONTH_LABELS.length - 1, Math.floor((w - 1) / 4))];
      const last = monthSpans[monthSpans.length - 1];
      if (last && last.label === mLabel) last.count++;
      else monthSpans.push({ label: mLabel, startIdx: i, count: 1 });
    }

    const monthHeadersSvg = monthSpans.map((ms) => {
      const x = gridX + ms.startIdx * weekW;
      const mw = ms.count * weekW;
      return `
      <rect x="${x}" y="${tableTop}" width="${mw}" height="27" fill="#e8f2f7" stroke="#d3e3ec" stroke-width="1"/>
      <text x="${x + mw / 2}" y="${tableTop + 18}" text-anchor="middle" font-family="Liberation Sans" font-size="11.5" font-weight="700" fill="#1e3a4c">${escXml(ms.label)}</text>`;
    }).join("");

    const weekHeadersSvg = Array.from({ length: numWeeks }, (_, i) => {
      const w = winStart + i;
      const x = gridX + i * weekW;
      const isToday = w === curW;
      return `
      <rect x="${x}" y="${tableTop + 27}" width="${weekW}" height="27" fill="${isToday ? "#0b2333" : "#f6fafc"}" stroke="#dde8ee" stroke-width="1"/>
      <text x="${x + weekW / 2}" y="${tableTop + 45}" text-anchor="middle" font-family="Liberation Sans" font-size="11" font-weight="700" fill="${isToday ? "#38bdf8" : "#64748b"}">${w}</text>`;
    }).join("");

    const rowsSvg = rows.map((r: any, idx: number) => {
      const y = bodyTop + idx * rowH;
      const lvl = Number(r.level || 3);
      const pct = effProg.get(r.id) ?? 0;
      const st = effStat.get(r.id) || "planned";
      const isOver = Number(r.end_week || 0) > 0 && Number(r.end_week) < curW && pct < 100 && st !== "completed";
      const meta = statusMeta(st, isOver);
      const baseS = Number(r.baseline_start_week || 0);
      const baseE = Number(r.baseline_end_week || 0);
      const variance = baseE && r.end_week ? Number(r.end_week) - baseE : 0;
      const rowBg = lvl === 1 ? "#edf5f8" : idx % 2 === 0 ? "#ffffff" : "#fafdff";
      const indent = (lvl - 1) * 12;

      // Vertical grid lines
      const gridLines = Array.from({ length: numWeeks }, (_, i) => {
        const w = winStart + i;
        const x = gridX + i * weekW;
        return `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + rowH}" stroke="${w === curW ? "#38bdf8" : "#edf3f6"}" stroke-width="${w === curW ? "1.6" : "1"}"/>`;
      }).join("");

      // Baseline ghost bar (if shifted & visible in window)
      let baseBarSvg = "";
      if (variance !== 0 && baseS && baseE && baseE >= winStart && baseS <= winEnd) {
        const cs = Math.max(winStart, baseS);
        const ce = Math.min(winEnd, baseE);
        const bx = gridX + (cs - winStart) * weekW + 2;
        const bw = Math.max(6, (ce - cs + 1) * weekW - 4);
        baseBarSvg = `<rect x="${bx}" y="${y + 24}" width="${bw}" height="8" rx="3" fill="none" stroke="#64748b" stroke-width="1.2" stroke-dasharray="4 3"/>`;
      }

      // Live Gantt bar
      let barSvg = "";
      if (r.start_week && r.end_week && Number(r.end_week) >= winStart && Number(r.start_week) <= winEnd) {
        const cs = Math.max(winStart, Number(r.start_week));
        const ce = Math.min(winEnd, Number(r.end_week));
        const bx = gridX + (cs - winStart) * weekW + 2;
        const bw = Math.max(10, (ce - cs + 1) * weekW - 4);
        const bh = lvl === 1 ? 14 : lvl === 2 ? 18 : 20;
        const by = y + Math.round((rowH - bh) / 2);
        const barColor = lvl === 1 ? "#1e3a4c" : meta.bar;
        barSvg = `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="6" fill="${barColor}" opacity="${lvl === 2 ? "0.9" : "1"}"/>`;
        if (bw >= 38 && lvl >= 2) {
          barSvg += `<text x="${bx + bw / 2}" y="${by + bh - 5}" text-anchor="middle" font-family="Liberation Sans" font-size="10.5" font-weight="700" fill="#ffffff">${pct}%</text>`;
        }
      }

      return `
      <rect x="${leftPad}" y="${y}" width="${W - leftPad * 2}" height="${rowH}" fill="${rowBg}"/>
      <line x1="${leftPad}" y1="${y + rowH}" x2="${W - leftPad}" y2="${y + rowH}" stroke="#e5eef2" stroke-width="1"/>
      ${gridLines}
      <text x="${leftPad + 10}" y="${y + 24}" font-family="Liberation Sans" font-size="12" font-weight="700" fill="${lvl === 1 ? "#0b2333" : "#475569"}">${escXml(r.code)}</text>
      <text x="${leftPad + 66 + indent}" y="${y + 24}" font-family="Liberation Sans" font-size="${lvl === 1 ? "13" : "12"}" font-weight="${lvl <= 2 ? "700" : "400"}" fill="#0f2736">${escXml(trunc(r.name, Math.max(20, 40 - Math.floor(indent / 6))))}</text>
      <!-- Status Badge -->
      <rect x="456" y="${y + 8}" width="78" height="22" rx="11" fill="${meta.bg}"/>
      <text x="495" y="${y + 23}" text-anchor="middle" font-family="Liberation Sans" font-size="10.5" font-weight="700" fill="${meta.fg}">${escXml(meta.label)}</text>
      <text x="562" y="${y + 24}" text-anchor="middle" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#0f172a">${pct}%</text>
      <text x="656" y="${y + 24}" text-anchor="end" font-family="Liberation Sans" font-size="10.5" font-weight="700" fill="${variance > 0 ? "#dc2626" : variance < 0 ? "#15803d" : "#94a3b8"}">${variance !== 0 ? (variance > 0 ? `+${variance}w` : `${variance}w`) : (r.assignee ? trunc(r.assignee, 10) : "—")}</text>
      ${baseBarSvg}
      ${barSvg}`;
    }).join("");

    // TODAY vertical highlight line across full Gantt body
    const todayLineSvg = curW >= winStart && curW <= winEnd
      ? `<line x1="${gridX + (curW - winStart) * weekW}" y1="${bodyTop}" x2="${gridX + (curW - winStart) * weekW}" y2="${bodyTop + rows.length * rowH}" stroke="#08a6e8" stroke-width="2.2"/>`
      : "";

    const headerTitle = gCode
      ? `Live Gantt Timetable · WBS ${gCode}`
      : `Live Gantt Timetable (Minggu W${winStart}–W${winEnd})`;
    const headerSub = `${rows.length} aktivitas ditampilkan · Overall Progress ${overallPct}% · ${dateLabel}`;

    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <rect width="${W}" height="${H}" fill="#f1f6f9"/>
      ${pilarkHeaderSvg(W, headerTitle, headerSub, `Minggu ke-${curW} · ${monthLabel}`)}
      <!-- Legend Bar -->
      <rect x="${leftPad}" y="138" width="${W - leftPad * 2}" height="36" rx="10" fill="#ffffff" stroke="#dbe7ee" stroke-width="1"/>
      <rect x="54" y="150" width="12" height="12" rx="3" fill="#10b981"/><text x="72" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#334155">Selesai</text>
      <rect x="148" y="150" width="12" height="12" rx="3" fill="#08a6e8"/><text x="166" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#334155">Berjalan</text>
      <rect x="248" y="150" width="12" height="12" rx="3" fill="#ef4444"/><text x="266" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#334155">Terlambat / Delayed</text>
      <rect x="418" y="150" width="12" height="12" rx="3" fill="#f59e0b"/><text x="436" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#334155">On Hold</text>
      <rect x="518" y="150" width="12" height="12" rx="3" fill="#94c5dc"/><text x="536" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#334155">Planned</text>
      <rect x="616" y="150" width="16" height="12" rx="3" fill="none" stroke="#64748b" stroke-width="1.5" stroke-dasharray="3 2"/><text x="638" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#334155">Baseline Awal</text>
      <line x1="756" y1="147" x2="756" y2="165" stroke="#08a6e8" stroke-width="2.5"/><text x="766" y="160" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#0369a1">Garis Minggu Ini (W${curW})</text>
      <!-- Gantt Table Container -->
      <rect x="${leftPad}" y="${tableTop}" width="${W - leftPad * 2}" height="${headerH + rows.length * rowH}" rx="12" fill="#ffffff" stroke="#d3e3ec" stroke-width="1.5"/>
      <!-- Left Fixed Header -->
      <rect x="${leftPad}" y="${tableTop}" width="${gridX - leftPad}" height="${headerH}" fill="#f1f7fa" stroke="#d3e3ec" stroke-width="1"/>
      <text x="${leftPad + 10}" y="${tableTop + 33}" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#475569">CODE</text>
      <text x="${leftPad + 66}" y="${tableTop + 33}" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#475569">ACTIVITY / WORK BREAKDOWN</text>
      <text x="495" y="${tableTop + 33}" text-anchor="middle" font-family="Liberation Sans" font-size="11.5" font-weight="700" fill="#475569">STATUS</text>
      <text x="562" y="${tableTop + 33}" text-anchor="middle" font-family="Liberation Sans" font-size="11.5" font-weight="700" fill="#475569">PROG</text>
      <text x="656" y="${tableTop + 33}" text-anchor="end" font-family="Liberation Sans" font-size="11" font-weight="700" fill="#475569">VAR / PIC</text>
      ${monthHeadersSvg}
      ${weekHeadersSvg}
      ${rowsSvg}
      ${todayLineSvg}
      <!-- Footer -->
      <text x="${leftPad}" y="${H - 22}" font-family="Liberation Sans" font-size="12" fill="#64748b">PT Panca Integra Laguna Reksa (PILARK Composites) · Live Gantt Timetable (W${winStart}–W${winEnd})</text>
      <text x="${W - leftPad}" y="${H - 22}" text-anchor="end" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#0b2333">Generated live by Kai (R&amp;D AI) · ${escXml(dateLabel)}</text>
    </svg>`;

    filename = gCode ? `PILARK-Gantt-WBS-${gCode.replace(/[^a-zA-Z0-9._-]/g, "_")}-W${curW}.png` : `PILARK-Gantt-W${winStart}-W${winEnd}.png`;
    caption = gCode
      ? `Gantt Timetable live untuk WBS ${gCode} (jendela W${winStart}–W${winEnd}, Minggu berjalan W${curW} · ${monthLabel}).`
      : `Gantt Timetable live PILARK R&D (W${winStart}–W${winEnd}, Minggu berjalan W${curW} · ${monthLabel}).`;
  }

  const fontBuffers = await ensureResvgAndFonts(adminDb);
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1600 },
    font: {
      fontBuffers,
      loadSystemFonts: false,
      defaultFontFamily: "Liberation Sans",
    },
  });
  const rendered = resvg.render();
  const pngBytes = rendered.asPng();

  return {
    pngBytes,
    filename,
    caption,
    reportType,
    summaryStats: {
      current_week: curW,
      overall_progress_pct: overallPct,
      completed_tasks: doneLeaves.length,
      total_leaf_tasks: leaves.length,
      active_this_week: activeThisWeek.length,
      delayed_or_overdue: delayedCount,
      shifted_vs_baseline: shiftedItems.length,
      png_bytes: pngBytes.byteLength,
    },
  };
}
