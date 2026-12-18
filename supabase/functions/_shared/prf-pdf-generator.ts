// ============================================================================
// PILARK Composites — Official Payment Request Form (PRF) A4 PDF & HD PNG Engine
// ============================================================================
// Renders a bespoke, Big-4 / Private Banking grade official PILARK PRF form:
//   • Obsidian Navy (#0B2239) & Champagne Gold (#C5A25D) executive masthead
//   • Shared Document Register number (PRF.XXX.DDMM.YY) + live status stamp
//   • Payee & Bank Transfer instruction card + PO / Vendor Bill reference
//   • Itemized payment breakdown + Subtotal / Tax / Grand Total + Terbilang ID
//   • 3-Column Executive Sign-off Matrix (Prepared / Reviewed Ibu Ayu / Approved)
//   • Optional auto-merged Odoo Bill / Invoice PDF or image attachment pages!
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { initWasm, Resvg } from "https://esm.sh/@resvg/resvg-wasm@2.6.2";
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";
import { normalizeOdooRecords, odooJson2 } from "./odoo-client.ts";

let wasmInitialized = false;
let cachedFontBuffers: Uint8Array[] | null = null;

const A4_PT_W = 595.28;
const A4_PT_H = 841.89;
const SVG_W = 1654;
const SVG_H = 2339;

async function ensureResvgAndFonts(adminDb: SupabaseClient): Promise<Uint8Array[]> {
  if (!wasmInitialized) {
    try {
      const wasmRes = await fetch("https://esm.sh/@resvg/resvg-wasm@2.6.2/index_bg.wasm");
      if (!wasmRes.ok) throw new Error(`Failed to fetch resvg WASM (${wasmRes.status})`);
      await initWasm(new Uint8Array(await wasmRes.arrayBuffer()));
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
    if (!fonts.length) throw new Error("PILARK Storage fonts/LiberationSans-*.ttf not found.");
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
  const str = String(s ?? "").replace(/\s+/g, " ").trim();
  return str.length <= max ? str : str.slice(0, Math.max(1, max - 1)).trimEnd() + "...";
}

function wrapLines(text: string, maxChars: number, maxLines = 3): string[] {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return ["—"];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if ((cur + " " + w).length <= maxChars) {
      cur += " " + w;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[maxLines - 1] = trunc(lines[maxLines - 1], maxChars);
  }
  return lines;
}

function formatIdr(amount: number): string {
  const n = Number(amount || 0);
  const abs = Math.abs(n);
  const hasDec = Math.abs(abs - Math.round(abs)) >= 0.01;
  const formatted = new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: hasDec ? 2 : 0,
    maximumFractionDigits: hasDec ? 2 : 0,
  }).format(abs);
  return `${n < 0 ? "-" : ""}Rp ${formatted}`;
}

function formatDateId(iso: string | null | undefined): string {
  const s = String(iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || "—";
  const [y, m, d] = s.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"];
  return `${String(d).padStart(2, "0")} ${months[(m - 1) % 12] || "Jan"} ${y}`;
}

// Deterministic Indonesian Terbilang converter (up to Triliun)
function terbilangInt(n: number): string {
  const satuan = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
  const num = Math.floor(Math.abs(n));
  if (num < 12) return satuan[num];
  if (num < 20) return `${satuan[num - 10]} Belas`;
  if (num < 100) return `${satuan[Math.floor(num / 10)]} Puluh${num % 10 ? " " + terbilangInt(num % 10) : ""}`;
  if (num < 200) return `Seratus${num % 100 ? " " + terbilangInt(num % 100) : ""}`;
  if (num < 1000) return `${satuan[Math.floor(num / 100)]} Ratus${num % 100 ? " " + terbilangInt(num % 100) : ""}`;
  if (num < 2000) return `Seribu${num % 1000 ? " " + terbilangInt(num % 1000) : ""}`;
  if (num < 1_000_000) return `${terbilangInt(Math.floor(num / 1000))} Ribu${num % 1000 ? " " + terbilangInt(num % 1000) : ""}`;
  if (num < 1_000_000_000) return `${terbilangInt(Math.floor(num / 1_000_000))} Juta${num % 1_000_000 ? " " + terbilangInt(num % 1_000_000) : ""}`;
  if (num < 1_000_000_000_000) return `${terbilangInt(Math.floor(num / 1_000_000_000))} Miliar${num % 1_000_000_000 ? " " + terbilangInt(num % 1_000_000_000) : ""}`;
  return `${terbilangInt(Math.floor(num / 1_000_000_000_000))} Triliun${num % 1_000_000_000_000 ? " " + terbilangInt(num % 1_000_000_000_000) : ""}`;
}

export function amountToTerbilangIdr(amount: number): string {
  const abs = Math.abs(Number(amount || 0));
  const whole = Math.floor(abs);
  const cents = Math.round((abs - whole) * 100);
  if (whole === 0 && cents === 0) return "Nol Rupiah";
  const base = whole > 0 ? `${terbilangInt(whole)} Rupiah` : "";
  const senPart = cents > 0 ? ` ${terbilangInt(cents)} Sen` : "";
  return `${base}${senPart}`.trim();
}

function statusPill(status: string): { label: string; bg: string; fg: string; border: string } {
  const s = String(status || "draft").toLowerCase();
  if (s === "approved") return { label: "APPROVED", bg: "#ECFDF5", fg: "#065F46", border: "#6EE7B7" };
  if (s === "paid") return { label: "PAID / LUNAS", bg: "#D1FAE5", fg: "#064E3B", border: "#34D399" };
  if (s === "submitted") return { label: "SUBMITTED", bg: "#E0F2FE", fg: "#075985", border: "#7DD3FC" };
  if (s === "rejected" || s === "cancelled") return { label: s.toUpperCase(), bg: "#FEE2E2", fg: "#991B1B", border: "#FCA5A5" };
  return { label: "DRAFT", bg: "#FEF3C7", fg: "#92400E", border: "#F5D08A" };
}

function categoryLabel(cat: string): string {
  const map: Record<string, string> = {
    po_dp: "PO Down Payment (DP)",
    po_pelunasan: "PO Pelunasan / Settlement",
    vendor_bill: "Vendor Bill / Invoice Pembelian",
    vendor_payment: "Pembayaran Vendor / Supplier",
    operational: "Biaya Operasional / Jasa",
    reimbursement_batch: "Batch Reimbursement (ERF)",
    other: "Pembayaran Umum",
  };
  return map[String(cat || "").toLowerCase()] || "Payment Request";
}

export interface PrfRecord {
  id: string;
  prf_no: string;
  prf_date: string;
  due_date?: string | null;
  request_category?: string | null;
  po_number?: string | null;
  payee_name: string;
  bank_name?: string | null;
  bank_account_no?: string | null;
  bank_account_holder?: string | null;
  payment_stage?: string | null;
  percentage?: number | string | null;
  currency_code?: string | null;
  subtotal?: number | string | null;
  tax_amount?: number | string | null;
  total_amount: number | string;
  purpose: string;
  reference_no?: string | null;
  items?: Array<{ description?: string; qty?: number; unit?: string; unit_price?: number; amount?: number }> | null;
  notes?: string | null;
  requester_name?: string | null;
  department?: string | null;
  status: string;
  prepared_by?: string | null;
  reviewed_by?: string | null;
  approved_by?: string | null;
  submitted_at?: string | null;
  approved_at?: string | null;
  paid_at?: string | null;
  odoo_bill_id?: number | null;
  odoo_bill_name?: string | null;
  odoo_payment_name?: string | null;
  payment_reference?: string | null;
}

export interface PrfRenderResult {
  pdfBytes: Uint8Array;
  previewPngBytes: Uint8Array;
  pdfFilename: string;
  pngFilename: string;
  prfNo: string;
  totalAmountIdr: number;
  mergedAttachmentPages: number;
}

function renderPrfSvg(prf: PrfRecord, printedAtWib: string): string {
  const st = statusPill(prf.status);
  const totalAmt = Number(prf.total_amount || 0);
  const subtotalAmt = Number(prf.subtotal || 0) > 0 ? Number(prf.subtotal) : totalAmt - Number(prf.tax_amount || 0);
  const taxAmt = Number(prf.tax_amount || 0);
  const terbilang = amountToTerbilangIdr(totalAmt);
  const rawItems = Array.isArray(prf.items) && prf.items.length > 0
    ? prf.items
    : [
        {
          description: prf.purpose || "Pembayaran sesuai referensi terlampir",
          qty: 1,
          unit: "Lot",
          unit_price: subtotalAmt > 0 ? subtotalAmt : totalAmt,
          amount: subtotalAmt > 0 ? subtotalAmt : totalAmt,
        },
      ];
  const displayItems = rawItems.slice(0, 10);

  const stageLabel = prf.payment_stage
    ? `${prf.payment_stage}${prf.percentage != null && Number(prf.percentage) > 0 ? ` (${Number(prf.percentage).toFixed(2).replace(/\.00$/, "")}%)` : ""}`
    : "Full Payment";

  const bankLine1 = prf.bank_name ? `${prf.bank_name}` : "Belum diisi";
  const bankLine2 = prf.bank_account_no ? `No. Rek: ${prf.bank_account_no}` : "No. Rek: —";
  const bankLine3 = prf.bank_account_holder ? `a.n. ${prf.bank_account_holder}` : `a.n. ${prf.payee_name}`;

  const purposeLines = wrapLines(prf.purpose || "—", 76, 2);
  const terbilangLines = wrapLines(`# ${terbilang} #`, 56, 3);
  const notesLines = wrapLines(prf.notes || "Mohon proses transfer sesuai rincian rekening tujuan dan lampiran dokumen pendukung di atas.", 82, 3);

  const tableTopY = 935;
  const rowH = 66;
  const rowsSvg = displayItems
    .map((it, idx) => {
      const y = tableTopY + 56 + idx * rowH;
      const bg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
      const desc = trunc(it.description || "Item pembayaran", 56);
      const qty = Number(it.qty ?? 1);
      const unit = trunc(it.unit || "Lot", 10);
      const unitPrice = Number(it.unit_price ?? it.amount ?? 0);
      const lineAmt = Number(it.amount ?? qty * unitPrice);
      return `
        <rect x="84" y="${y}" width="1486" height="${rowH}" fill="${bg}" />
        <line x1="84" y1="${y + rowH}" x2="1570" y2="${y + rowH}" stroke="#E2E8F0" stroke-width="1.2" />
        <text x="116" y="${y + 40}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#475569" text-anchor="middle">${idx + 1}</text>
        <text x="166" y="${y + 40}" font-family="Liberation Sans" font-size="22" font-weight="600" fill="#0F172A">${escXml(desc)}</text>
        <text x="955" y="${y + 40}" font-family="Liberation Sans" font-size="21" fill="#334155" text-anchor="middle">${escXml(`${qty} ${unit}`)}</text>
        <text x="1235" y="${y + 40}" font-family="Liberation Sans" font-size="21" fill="#334155" text-anchor="end">${escXml(formatIdr(unitPrice))}</text>
        <text x="1548" y="${y + 40}" font-family="Liberation Sans" font-size="22" font-weight="700" fill="#0B2239" text-anchor="end">${escXml(formatIdr(lineAmt))}</text>
      `;
    })
    .join("");

  const totalsTopY = Math.max(tableTopY + 56 + displayItems.length * rowH + 22, 1340);
  const notesY = totalsTopY + 215;
  const sigY = 1865;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_W}" height="${SVG_H}" viewBox="0 0 ${SVG_W} ${SVG_H}">
  <defs>
    <linearGradient id="navyGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#071726" />
      <stop offset="60%" stop-color="#0B2239" />
      <stop offset="100%" stop-color="#103252" />
    </linearGradient>
    <linearGradient id="goldLine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#C5A25D" />
      <stop offset="55%" stop-color="#E6C983" />
      <stop offset="100%" stop-color="#B08942" />
    </linearGradient>
  </defs>

  <rect width="${SVG_W}" height="${SVG_H}" fill="#FFFFFF" />

  <!-- Executive Masthead -->
  <rect x="0" y="0" width="${SVG_W}" height="248" fill="url(#navyGrad)" />
  <rect x="0" y="248" width="${SVG_W}" height="8" fill="url(#goldLine)" />

  <!-- PILARK Monogram Emblem -->
  <rect x="84" y="54" width="96" height="96" rx="20" fill="#0D2C49" stroke="#C5A25D" stroke-width="2.5" />
  <path d="M114 82 L148 82 C158 82 164 88 164 98 C164 108 158 114 148 114 L126 114 L126 130 L114 130 Z M126 93 L126 103 L146 103 C150 103 152 101 152 98 C152 95 150 93 146 93 Z" fill="#FFFFFF" />
  <rect x="114" y="135" width="46" height="5" rx="2.5" fill="#C5A25D" />

  <text x="204" y="88" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#E6C983" letter-spacing="2.2">PT PANCA INTEGRA LAGUNA REKSA</text>
  <text x="204" y="128" font-family="Liberation Sans" font-size="34" font-weight="700" fill="#FFFFFF" letter-spacing="1.4">PILARK COMPOSITES</text>
  <text x="204" y="160" font-family="Liberation Sans" font-size="19" fill="#9BB5CE">Finance &amp; Accounting Control Division · Official Treasury Disbursement Form</text>

  <!-- Right Document Badge -->
  <rect x="1090" y="48" width="480" height="150" rx="14" fill="#081C30" stroke="#C5A25D" stroke-width="1.8" />
  <text x="1118" y="82" font-family="Liberation Sans" font-size="16" font-weight="700" fill="#E6C983" letter-spacing="2">DOCUMENT REGISTER · OFFICIAL PRF</text>
  <text x="1118" y="126" font-family="Liberation Sans" font-size="34" font-weight="700" fill="#FFFFFF">${escXml(prf.prf_no)}</text>
  <rect x="1118" y="144" width="168" height="36" rx="18" fill="${st.bg}" stroke="${st.border}" stroke-width="1.5" />
  <text x="1202" y="168" font-family="Liberation Sans" font-size="17" font-weight="700" fill="${st.fg}" text-anchor="middle">${escXml(st.label)}</text>
  <text x="1544" y="168" font-family="Liberation Sans" font-size="16" fill="#9BB5CE" text-anchor="end">${escXml(formatDateId(prf.prf_date))}</text>

  <!-- Document Title Banner -->
  <text x="84" y="316" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#0E7490" letter-spacing="2.5">OFFICIAL DISBURSEMENT AUTHORIZATION</text>
  <text x="84" y="366" font-family="Liberation Sans" font-size="44" font-weight="700" fill="#0B2239">PAYMENT REQUEST FORM (PRF)</text>
  <text x="84" y="402" font-family="Liberation Sans" font-size="21" fill="#475569">Kategori: ${escXml(categoryLabel(prf.request_category || ""))}  ·  Tahap: ${escXml(stageLabel)}  ·  Mata Uang: ${escXml(prf.currency_code || "IDR")}</text>

  <!-- 2-Column Metadata Cards -->
  <!-- Left Card: Payee & Bank Transfer Details -->
  <rect x="84" y="432" width="728" height="316" rx="16" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5" />
  <rect x="84" y="432" width="728" height="48" rx="16" fill="#0B2239" />
  <rect x="84" y="464" width="728" height="16" fill="#0B2239" />
  <text x="112" y="464" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#E6C983" letter-spacing="1.4">PENERIMA PEMBAYARAN &amp; REKENING TUJUAN</text>

  <text x="112" y="514" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">PAYEE / VENDOR</text>
  <text x="112" y="548" font-family="Liberation Sans" font-size="26" font-weight="700" fill="#0B2239">${escXml(trunc(prf.payee_name, 38))}</text>

  <line x1="112" y1="572" x2="784" y2="572" stroke="#E2E8F0" stroke-width="1.2" />
  <text x="112" y="604" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">INSTRUKSI TRANSFER BANK</text>
  <text x="112" y="638" font-family="Liberation Sans" font-size="22" font-weight="700" fill="#0F172A">${escXml(trunc(bankLine1, 42))}</text>
  <text x="112" y="672" font-family="Liberation Sans" font-size="22" font-weight="700" fill="#0E7490">${escXml(trunc(bankLine2, 42))}</text>
  <text x="112" y="706" font-family="Liberation Sans" font-size="20" fill="#334155">${escXml(trunc(bankLine3, 46))}</text>

  <!-- Right Card: Document & ERP Reference -->
  <rect x="842" y="432" width="728" height="316" rx="16" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5" />
  <rect x="842" y="432" width="728" height="48" rx="16" fill="#0B2239" />
  <rect x="842" y="464" width="728" height="16" fill="#0B2239" />
  <text x="870" y="464" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#E6C983" letter-spacing="1.4">REFERENSI DOKUMEN &amp; KONTROL ODOO ERP</text>

  <text x="870" y="514" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">TANGGAL PENGAJUAN</text>
  <text x="1160" y="514" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#0F172A">${escXml(formatDateId(prf.prf_date))}</text>

  <text x="870" y="554" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">JATUH TEMPO</text>
  <text x="1160" y="554" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#B45309">${escXml(prf.due_date ? formatDateId(prf.due_date) : "Sesuai Termin")}</text>

  <text x="870" y="594" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">PURCHASE ORDER</text>
  <text x="1160" y="594" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#0B2239">${escXml(prf.po_number || "Non-PO / Langsung")}</text>

  <text x="870" y="634" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">NO. INVOICE / BILL</text>
  <text x="1160" y="634" font-family="Liberation Sans" font-size="20" font-weight="700" fill="#0F172A">${escXml(trunc(prf.reference_no || prf.odoo_bill_name || "—", 28))}</text>

  <text x="870" y="674" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">PEMOHON / DIVISI</text>
  <text x="1160" y="674" font-family="Liberation Sans" font-size="20" fill="#334155">${escXml(trunc(`${prf.requester_name || "Finance"} · ${prf.department || "PILARK"}`, 30))}</text>

  <text x="870" y="714" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#64748B">ODOO PAYMENT REF</text>
  <text x="1160" y="714" font-family="Liberation Sans" font-size="20" font-weight="700" fill="#065F46">${escXml(trunc(prf.odoo_payment_name || prf.payment_reference || "Menunggu Eksekusi", 28))}</text>

  <!-- Purpose / Subject Strip -->
  <rect x="84" y="772" width="1486" height="126" rx="14" fill="#EFF6FF" stroke="#BFDBFE" stroke-width="1.5" />
  <text x="112" y="806" font-family="Liberation Sans" font-size="16" font-weight="700" fill="#1D4ED8" letter-spacing="1.4">PERIHAL / TUJUAN PEMBAYARAN</text>
  <text x="112" y="844" font-family="Liberation Sans" font-size="24" font-weight="700" fill="#0B2239">${escXml(purposeLines[0] || "—")}</text>
  ${purposeLines[1] ? `<text x="112" y="876" font-family="Liberation Sans" font-size="22" fill="#334155">${escXml(purposeLines[1])}</text>` : ""}

  <!-- Breakdown Table -->
  <rect x="84" y="${tableTopY}" width="1486" height="56" rx="10" fill="#0B2239" />
  <text x="116" y="${tableTopY + 35}" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#E6C983" text-anchor="middle">NO</text>
  <text x="166" y="${tableTopY + 35}" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#FFFFFF">URAIAN PEMBAYARAN / RINCIAN ITEM</text>
  <text x="955" y="${tableTopY + 35}" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#FFFFFF" text-anchor="middle">QTY</text>
  <text x="1235" y="${tableTopY + 35}" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#FFFFFF" text-anchor="end">HARGA SATUAN</text>
  <text x="1548" y="${tableTopY + 35}" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#E6C983" text-anchor="end">JUMLAH (IDR)</text>
  ${rowsSvg}

  <!-- Totals + Terbilang Band -->
  <rect x="84" y="${totalsTopY}" width="880" height="178" rx="14" fill="#FFFBEB" stroke="#FDE68A" stroke-width="1.5" />
  <text x="112" y="${totalsTopY + 34}" font-family="Liberation Sans" font-size="16" font-weight="700" fill="#92400E" letter-spacing="1.4">TERBILANG (AMOUNT IN WORDS)</text>
  <text x="112" y="${totalsTopY + 70}" font-family="Liberation Sans" font-size="20" font-weight="700" fill="#0B2239">${escXml(terbilangLines[0] || "")}</text>
  ${terbilangLines[1] ? `<text x="112" y="${totalsTopY + 98}" font-family="Liberation Sans" font-size="20" font-weight="700" fill="#0B2239">${escXml(terbilangLines[1])}</text>` : ""}
  ${terbilangLines[2] ? `<text x="112" y="${totalsTopY + 126}" font-family="Liberation Sans" font-size="20" font-weight="700" fill="#0B2239">${escXml(terbilangLines[2])}</text>` : ""}
  <text x="112" y="${totalsTopY + 158}" font-family="Liberation Sans" font-size="16" fill="#78350F">Valid sesuai urutan resmi Document Register PILARK Composites.</text>

  <rect x="988" y="${totalsTopY}" width="582" height="178" rx="14" fill="#0B2239" />
  <text x="1018" y="${totalsTopY + 42}" font-family="Liberation Sans" font-size="19" fill="#CBD5E1">Subtotal</text>
  <text x="1542" y="${totalsTopY + 42}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#FFFFFF" text-anchor="end">${escXml(formatIdr(subtotalAmt))}</text>
  <text x="1018" y="${totalsTopY + 78}" font-family="Liberation Sans" font-size="19" fill="#CBD5E1">PPN / Pajak</text>
  <text x="1542" y="${totalsTopY + 78}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#FFFFFF" text-anchor="end">${escXml(formatIdr(taxAmt))}</text>
  <line x1="1018" y1="${totalsTopY + 98}" x2="1542" y2="${totalsTopY + 98}" stroke="#C5A25D" stroke-width="1.6" />
  <text x="1018" y="${totalsTopY + 144}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#E6C983">TOTAL BAYAR</text>
  <text x="1542" y="${totalsTopY + 146}" font-family="Liberation Sans" font-size="34" font-weight="700" fill="#FFFFFF" text-anchor="end">${escXml(formatIdr(totalAmt))}</text>

  <!-- Notes Box -->
  <rect x="84" y="${notesY}" width="1486" height="130" rx="12" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1.4" />
  <text x="112" y="${notesY + 34}" font-family="Liberation Sans" font-size="16" font-weight="700" fill="#475569" letter-spacing="1.2">CATATAN &amp; INSTRUKSI TAMBAHAN</text>
  <text x="112" y="${notesY + 68}" font-family="Liberation Sans" font-size="20" fill="#334155">${escXml(notesLines[0] || "—")}</text>
  ${notesLines[1] ? `<text x="112" y="${notesY + 96}" font-family="Liberation Sans" font-size="20" fill="#334155">${escXml(notesLines[1])}</text>` : ""}
  ${notesLines[2] ? `<text x="112" y="${notesY + 120}" font-family="Liberation Sans" font-size="19" fill="#334155">${escXml(notesLines[2])}</text>` : ""}

  <!-- 3-Column Executive Authorization Sign-off Matrix -->
  <rect x="84" y="${sigY}" width="474" height="310" rx="14" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5" />
  <rect x="84" y="${sigY}" width="474" height="44" rx="14" fill="#F1F5F9" />
  <text x="321" y="${sigY + 29}" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#334155" text-anchor="middle">DIAJUKAN OLEH (PREPARED BY)</text>
  <line x1="130" y1="${sigY + 220}" x2="512" y2="${sigY + 220}" stroke="#94A3B8" stroke-width="1.2" />
  <text x="321" y="${sigY + 252}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#0B2239" text-anchor="middle">${escXml(trunc(prf.prepared_by || prf.requester_name || "Clara — Finance Controller", 30))}</text>
  <text x="321" y="${sigY + 282}" font-family="Liberation Sans" font-size="17" fill="#64748B" text-anchor="middle">${escXml(formatDateId(prf.prf_date))}</text>

  <rect x="590" y="${sigY}" width="474" height="310" rx="14" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5" />
  <rect x="590" y="${sigY}" width="474" height="44" rx="14" fill="#F1F5F9" />
  <text x="827" y="${sigY + 29}" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#334155" text-anchor="middle">DIPERIKSA OLEH (FINANCE MANAGER)</text>
  ${prf.reviewed_by ? `<text x="827" y="${sigY + 150}" font-family="Liberation Sans" font-size="22" font-weight="700" fill="#065F46" text-anchor="middle">VERIFIED</text>` : ""}
  <line x1="636" y1="${sigY + 220}" x2="1018" y2="${sigY + 220}" stroke="#94A3B8" stroke-width="1.2" />
  <text x="827" y="${sigY + 252}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#0B2239" text-anchor="middle">${escXml(trunc(prf.reviewed_by || "Finance Manager PILARK", 30))}</text>
  <text x="827" y="${sigY + 282}" font-family="Liberation Sans" font-size="17" fill="#64748B" text-anchor="middle">${escXml(prf.submitted_at ? formatDateId(prf.submitted_at) : "Tanggal: ____ / ____ / 2026")}</text>

  <rect x="1096" y="${sigY}" width="474" height="310" rx="14" fill="#FFFFFF" stroke="#C5A25D" stroke-width="1.8" />
  <rect x="1096" y="${sigY}" width="474" height="44" rx="14" fill="#0B2239" />
  <text x="1333" y="${sigY + 29}" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#E6C983" text-anchor="middle">DISETUJUI OLEH (DIRECTOR)</text>
  ${prf.status === "approved" || prf.status === "paid" ? `<text x="1333" y="${sigY + 150}" font-family="Liberation Sans" font-size="24" font-weight="700" fill="#065F46" text-anchor="middle">APPROVED</text>` : ""}
  <line x1="1142" y1="${sigY + 220}" x2="1524" y2="${sigY + 220}" stroke="#94A3B8" stroke-width="1.2" />
  <text x="1333" y="${sigY + 252}" font-family="Liberation Sans" font-size="21" font-weight="700" fill="#0B2239" text-anchor="middle">${escXml(trunc(prf.approved_by || "Direktur PT PILARK", 30))}</text>
  <text x="1333" y="${sigY + 282}" font-family="Liberation Sans" font-size="17" fill="#64748B" text-anchor="middle">${escXml(prf.approved_at ? formatDateId(prf.approved_at) : "Tanggal: ____ / ____ / 2026")}</text>

  <!-- Footer -->
  <line x1="84" y1="2224" x2="1570" y2="2224" stroke="#E2E8F0" stroke-width="1.5" />
  <text x="84" y="2264" font-family="Liberation Sans" font-size="17" font-weight="700" fill="#0B2239">PT Panca Integra Laguna Reksa (PILARK Composites)  ·  Jakarta Barat 11550, Indonesia</text>
  <text x="1570" y="2264" font-family="Liberation Sans" font-size="16" fill="#64748B" text-anchor="end">Ref: ${escXml(prf.prf_no)}  ·  Dicetak: ${escXml(printedAtWib)}</text>
</svg>`;
}

export async function generateOfficialPrfPdfAndPng(
  adminDb: SupabaseClient,
  prf: PrfRecord,
  opts?: { includeOdooAttachment?: boolean },
): Promise<PrfRenderResult> {
  const printedAtWib =
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date()) + " WIB";

  const fontBuffers = await ensureResvgAndFonts(adminDb);
  const svg = renderPrfSvg(prf, printedAtWib);
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1320 },
    font: { fontBuffers, loadSystemFonts: false, defaultFontFamily: "Liberation Sans" },
  });
  const rendered = resvg.render();
  const previewPngBytes = new Uint8Array(rendered.asPng());
  rendered.free();

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Payment Request Form ${prf.prf_no}`);
  pdfDoc.setAuthor("PT Panca Integra Laguna Reksa (PILARK Composites)");
  pdfDoc.setSubject(`Payment Request Form ${prf.prf_no} — ${prf.payee_name}`);
  pdfDoc.setCreator("PILARK Composites Finance Control Engine");

  const p1Img = await pdfDoc.embedPng(previewPngBytes);
  const p1 = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
  p1.drawImage(p1Img, { x: 0, y: 0, width: A4_PT_W, height: A4_PT_H });

  let mergedAttachmentPages = 0;

  // Optionally merge real Odoo Bill attachment(s) if linked!
  if (opts?.includeOdooAttachment && prf.odoo_bill_id) {
    try {
      const atts = normalizeOdooRecords(
        await odooJson2("ir.attachment", "search_read", {
          domain: [
            ["res_model", "=", "account.move"],
            ["res_id", "=", Number(prf.odoo_bill_id)],
            ["type", "=", "binary"],
          ],
          fields: ["id", "name", "mimetype", "raw"],
          context: { bin_size: false },
          limit: 4,
          order: "id desc",
        }).catch(() => []),
      );
      const helvBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      for (const a of atts as any[]) {
        const rp = a.raw ?? a.datas ?? "";
        const rawStr = rp && typeof rp === "object" ? String(rp.content ?? rp.data ?? "") : String(rp || "");
        const b64 = rawStr.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
        if (!b64) continue;
        const bin = atob(b64);
        if (bin.length < 16 || bin.length > 8 * 1024 * 1024) continue;
        const bytes = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
        const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
        const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
        const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
        if (isPdf) {
          const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
          const copied = await pdfDoc.copyPages(src, src.getPageIndices().slice(0, 6));
          for (const cp of copied) {
            pdfDoc.addPage(cp);
            mergedAttachmentPages += 1;
          }
        } else if (isPng || isJpg) {
          const img = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
          const ap = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
          ap.drawRectangle({ x: 0, y: A4_PT_H - 48, width: A4_PT_W, height: 48, color: rgb(0.043, 0.133, 0.224) });
          ap.drawText(`LAMPIRAN DOKUMEN PENDUKUNG — ${prf.prf_no}`, {
            x: 28,
            y: A4_PT_H - 30,
            size: 11,
            font: helvBold,
            color: rgb(0.902, 0.788, 0.514),
          });
          const maxW = A4_PT_W - 56;
          const maxH = A4_PT_H - 96;
          const sc = Math.min(maxW / img.width, maxH / img.height);
          ap.drawImage(img, {
            x: (A4_PT_W - img.width * sc) / 2,
            y: 28 + (maxH - img.height * sc) / 2,
            width: img.width * sc,
            height: img.height * sc,
          });
          mergedAttachmentPages += 1;
        }
      }
    } catch {
      // Non-fatal attachment merge
    }
  }

  const pdfBytes = await pdfDoc.save();
  const safeNo = String(prf.prf_no || "PRF").replace(/[^a-zA-Z0-9._-]+/g, "_");
  return {
    pdfBytes,
    previewPngBytes,
    pdfFilename: `PILARK-${safeNo}.pdf`,
    pngFilename: `PILARK-${safeNo}-Preview.png`,
    prfNo: prf.prf_no,
    totalAmountIdr: Number(prf.total_amount || 0),
    mergedAttachmentPages,
  };
}
