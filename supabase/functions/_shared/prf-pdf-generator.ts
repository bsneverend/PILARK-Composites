// ============================================================================
// PILARK Composites — Official Payment Request Form (PRF) 100% Native Vector PDF
// ============================================================================
// Renders a razor-sharp, 100% Native Vector A4 PDF via pdf-lib (zero WASM blur!):
//   • Identical PILARK luxury corporate masthead (navyDeep + gold/cyan rule)
//   • Official PILARK geometric "P" vector emblem + signature cyan underline bar
//   • Shared Document Register number (PRF.XXX.DDMM.YY) + live status pill
//   • Payee & Bank Transfer instruction card + PO / Vendor Bill Odoo reference
//   • Itemized payment breakdown + Subtotal / Tax / Grand Total + Terbilang ID
//   • 3-Column Executive Sign-Off Matrix (Prepared / Finance Manager / Director)
//   • Optional auto-merged Odoo Bill / Invoice PDF or image attachment pages!
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";
import { normalizeOdooRecords, odooJson2 } from "./odoo-client.ts";

const A4_PT_W = 595.28;
const A4_PT_H = 841.89;

function asciiSafe(s: unknown): string {
  return String(s ?? "")
    .replace(/[•·]/g, "|")
    .replace(/[—–]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return asciiSafe(s) || "-";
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

function statusPillRgb(status: string): {
  label: string;
  bg: ReturnType<typeof rgb>;
  fg: ReturnType<typeof rgb>;
  border: ReturnType<typeof rgb>;
} {
  const s = String(status || "draft").toLowerCase();
  if (s === "approved") {
    return { label: "APPROVED", bg: rgb(0.925, 0.992, 0.961), fg: rgb(0.024, 0.373, 0.275), border: rgb(0.431, 0.906, 0.718) };
  }
  if (s === "paid") {
    return { label: "PAID / LUNAS", bg: rgb(0.82, 0.98, 0.898), fg: rgb(0.024, 0.306, 0.231), border: rgb(0.204, 0.827, 0.6) };
  }
  if (s === "submitted") {
    return { label: "SUBMITTED", bg: rgb(0.878, 0.949, 0.996), fg: rgb(0.027, 0.349, 0.522), border: rgb(0.49, 0.827, 0.988) };
  }
  if (s === "rejected" || s === "cancelled") {
    return { label: s.toUpperCase(), bg: rgb(0.996, 0.886, 0.886), fg: rgb(0.6, 0.106, 0.106), border: rgb(0.988, 0.647, 0.647) };
  }
  return { label: "DRAFT", bg: rgb(0.996, 0.953, 0.78), fg: rgb(0.573, 0.251, 0.055), border: rgb(0.961, 0.816, 0.541) };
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

// Official PILARK Composites geometric "P" emblem + signature cyan bar (identical to Finance & Kopra PDFs!)
function drawPilarkVectorLogo(page: any, x: number, yBottom: number, size: number) {
  const s = size / 512;
  page.drawRectangle({
    x,
    y: yBottom,
    width: size,
    height: size,
    color: rgb(0.043, 0.133, 0.224),
    borderColor: rgb(0.118, 0.294, 0.447),
    borderWidth: Math.max(0.8, 10 * s),
  });
  try {
    page.drawSvgPath(
      "M91 336V180l62-53h215l53 42v70l-56 41H169l48-46h125l19-16v-31l-19-15H173l-21 20v144H91z",
      {
        x,
        y: yBottom + size,
        scale: s,
        color: rgb(1, 1, 1),
      },
    );
  } catch {
    page.drawRectangle({ x: x + 95 * s, y: yBottom + 170 * s, width: 65 * s, height: 215 * s, color: rgb(1, 1, 1) });
    page.drawRectangle({ x: x + 150 * s, y: yBottom + 295 * s, width: 225 * s, height: 90 * s, color: rgb(1, 1, 1) });
  }
  page.drawRectangle({
    x: x + 126 * s,
    y: yBottom + (512 - 445) * s,
    width: 260 * s,
    height: 28 * s,
    color: rgb(0.031, 0.651, 0.91),
  });
}

function fitText(raw: string, font: any, size: number, maxW: number): string {
  const clean = asciiSafe(raw);
  if (!clean) return "";
  if (font.widthOfTextAtSize(clean, size) <= maxW) return clean;
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const cand = clean.slice(0, mid) + "...";
    if (font.widthOfTextAtSize(cand, size) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? clean.slice(0, lo) + "..." : "...";
}

function wrapText(raw: string, font: any, size: number, maxW: number, maxLines = 3): string[] {
  const words = asciiSafe(raw).split(" ").filter(Boolean);
  if (!words.length) return ["-"];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(cand, size) <= maxW) {
      cur = cand;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines) {
    lines[maxLines - 1] = fitText(lines[maxLines - 1], font, size, maxW);
  }
  return lines;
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

export async function generateOfficialPrfPdfAndPng(
  _adminDb: SupabaseClient,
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

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Payment Request Form ${prf.prf_no}`);
  pdfDoc.setAuthor("PT Panca Integra Laguna Reksa (PILARK Composites)");
  pdfDoc.setSubject(`Payment Request Form ${prf.prf_no} - ${prf.payee_name}`);
  pdfDoc.setCreator("PILARK Composites Vector Finance Control Engine");

  const helvBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const helvReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage([A4_PT_W, A4_PT_H]);

  const navy = rgb(0.043, 0.133, 0.224);
  const navyDeep = rgb(0.027, 0.086, 0.145);
  const gold = rgb(0.773, 0.635, 0.365);
  const goldText = rgb(0.902, 0.788, 0.514);
  const cyan = rgb(0.031, 0.651, 0.91);
  const teal = rgb(0.055, 0.455, 0.565);
  const emerald = rgb(0.024, 0.373, 0.275);
  const amber = rgb(0.706, 0.325, 0.035);
  const ink = rgb(0.04, 0.12, 0.2);
  const slate = rgb(0.36, 0.44, 0.52);
  const muted = rgb(0.5, 0.57, 0.64);
  const border = rgb(0.82, 0.87, 0.92);
  const zebra = rgb(0.973, 0.984, 0.992);

  const tx = 26;
  const tw = A4_PT_W - 52; // 543.28pt

  const st = statusPillRgb(prf.status);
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

  // 1. Unified PILARK Luxury Masthead (78pt tall + Gold/Cyan Split Rule + Official PILARK "P" Vector Logo!)
  const mastH = 78;
  page.drawRectangle({ x: 0, y: A4_PT_H - mastH, width: A4_PT_W, height: mastH, color: navyDeep });
  page.drawRectangle({ x: 0, y: A4_PT_H - mastH - 2.5, width: A4_PT_W * 0.65, height: 2.5, color: gold });
  page.drawRectangle({ x: A4_PT_W * 0.65, y: A4_PT_H - mastH - 2.5, width: A4_PT_W * 0.35, height: 2.5, color: cyan });

  drawPilarkVectorLogo(page, tx, A4_PT_H - 58, 38);

  page.drawText("PT PANCA INTEGRA LAGUNA REKSA", {
    x: 74,
    y: A4_PT_H - 26,
    size: 7.5,
    font: helvBold,
    color: goldText,
  });
  page.drawText("PILARK COMPOSITES", {
    x: 74,
    y: A4_PT_H - 42,
    size: 14,
    font: helvBold,
    color: rgb(1, 1, 1),
  });
  page.drawText("Finance & Accounting Control Division  |  Official Treasury Disbursement Form", {
    x: 74,
    y: A4_PT_H - 55,
    size: 7,
    font: helvReg,
    color: rgb(0.65, 0.77, 0.87),
  });

  // Right Document Register Badge Card
  const docCardW = 178;
  const docCardH = 54;
  const docCardX = A4_PT_W - tx - docCardW;
  const docCardBottom = A4_PT_H - 66;
  page.drawRectangle({
    x: docCardX,
    y: docCardBottom,
    width: docCardW,
    height: docCardH,
    color: rgb(0.045, 0.13, 0.22),
    borderColor: gold,
    borderWidth: 0.7,
  });
  page.drawText("DOCUMENT REGISTER  |  OFFICIAL PRF", {
    x: docCardX + 10,
    y: docCardBottom + 42,
    size: 6,
    font: helvBold,
    color: goldText,
  });
  page.drawText(fitText(prf.prf_no, helvBold, 12.2, docCardW - 20), {
    x: docCardX + 10,
    y: docCardBottom + 25,
    size: 12.2,
    font: helvBold,
    color: rgb(1, 1, 1),
  });
  // Status pill inside badge
  const pillW = 68;
  const pillH = 13.5;
  page.drawRectangle({
    x: docCardX + 10,
    y: docCardBottom + 6.5,
    width: pillW,
    height: pillH,
    color: st.bg,
    borderColor: st.border,
    borderWidth: 0.6,
  });
  const stW = helvBold.widthOfTextAtSize(st.label, 6.2);
  page.drawText(st.label, {
    x: docCardX + 10 + (pillW - stW) / 2,
    y: docCardBottom + 10.7,
    size: 6.2,
    font: helvBold,
    color: st.fg,
  });
  const prfDateTxt = formatDateId(prf.prf_date);
  page.drawText(prfDateTxt, {
    x: docCardX + docCardW - 10 - helvReg.widthOfTextAtSize(prfDateTxt, 6.8),
    y: docCardBottom + 10.5,
    size: 6.8,
    font: helvReg,
    color: rgb(0.68, 0.8, 0.9),
  });

  // 2. Document Title Banner
  let curY = A4_PT_H - mastH - 20;
  page.drawText("OFFICIAL DISBURSEMENT AUTHORIZATION", {
    x: tx,
    y: curY,
    size: 7.2,
    font: helvBold,
    color: teal,
  });
  curY -= 18;
  page.drawText("PAYMENT REQUEST FORM (PRF)", {
    x: tx,
    y: curY,
    size: 16,
    font: helvBold,
    color: navy,
  });
  curY -= 13;
  page.drawText(
    fitText(
      `Kategori: ${categoryLabel(prf.request_category || "")}  |  Tahap: ${stageLabel}  |  Mata Uang: ${prf.currency_code || "IDR"}`,
      helvReg,
      7.6,
      tw,
    ),
    { x: tx, y: curY, size: 7.6, font: helvReg, color: slate },
  );

  // 3. 2-Column Metadata Cards (Payee/Bank Transfer & Document/Odoo ERP Reference)
  curY -= 12;
  const cardGap = 11;
  const cardW = (tw - cardGap) / 2; // ~266pt
  const cardH = 114;
  const cardHdrH = 18;
  const cardBottom = curY - cardH;

  // Left Card
  page.drawRectangle({ x: tx, y: cardBottom, width: cardW, height: cardH, color: zebra, borderColor: border, borderWidth: 0.7 });
  page.drawRectangle({ x: tx, y: curY - cardHdrH, width: cardW, height: cardHdrH, color: navy });
  page.drawText("PENERIMA PEMBAYARAN & REKENING TUJUAN", {
    x: tx + 10,
    y: curY - 12.2,
    size: 6.6,
    font: helvBold,
    color: goldText,
  });
  page.drawText("PAYEE / VENDOR", { x: tx + 10, y: curY - 30, size: 6.2, font: helvBold, color: muted });
  page.drawText(fitText(prf.payee_name, helvBold, 10, cardW - 20), { x: tx + 10, y: curY - 43, size: 10, font: helvBold, color: navy });
  page.drawLine({ start: { x: tx + 10, y: curY - 51 }, end: { x: tx + cardW - 10, y: curY - 51 }, thickness: 0.5, color: border });
  page.drawText("INSTRUKSI TRANSFER BANK", { x: tx + 10, y: curY - 62, size: 6.2, font: helvBold, color: muted });
  const bankLine1 = prf.bank_name ? prf.bank_name : "Belum diisi";
  const bankLine2 = prf.bank_account_no ? `No. Rek: ${prf.bank_account_no}` : "No. Rek: -";
  const bankLine3 = prf.bank_account_holder ? `a.n. ${prf.bank_account_holder}` : `a.n. ${prf.payee_name}`;
  page.drawText(fitText(bankLine1, helvBold, 8.2, cardW - 20), { x: tx + 10, y: curY - 75, size: 8.2, font: helvBold, color: ink });
  page.drawText(fitText(bankLine2, helvBold, 8.2, cardW - 20), { x: tx + 10, y: curY - 88, size: 8.2, font: helvBold, color: teal });
  page.drawText(fitText(bankLine3, helvReg, 7.6, cardW - 20), { x: tx + 10, y: curY - 101, size: 7.6, font: helvReg, color: slate });

  // Right Card
  const rx = tx + cardW + cardGap;
  page.drawRectangle({ x: rx, y: cardBottom, width: cardW, height: cardH, color: zebra, borderColor: border, borderWidth: 0.7 });
  page.drawRectangle({ x: rx, y: curY - cardHdrH, width: cardW, height: cardHdrH, color: navy });
  page.drawText("REFERENSI DOKUMEN & KONTROL ODOO ERP", {
    x: rx + 10,
    y: curY - 12.2,
    size: 6.6,
    font: helvBold,
    color: goldText,
  });
  const refRows: Array<{ label: string; value: string; color: ReturnType<typeof rgb>; bold?: boolean }> = [
    { label: "TANGGAL PENGAJUAN", value: formatDateId(prf.prf_date), color: ink, bold: true },
    { label: "JATUH TEMPO", value: prf.due_date ? formatDateId(prf.due_date) : "Sesuai Termin", color: amber, bold: true },
    { label: "PURCHASE ORDER", value: prf.po_number || "Non-PO / Langsung", color: navy, bold: true },
    { label: "NO. INVOICE / BILL", value: prf.reference_no || prf.odoo_bill_name || "-", color: ink, bold: true },
    { label: "PEMOHON / DIVISI", value: `${prf.requester_name || "Finance"} | ${prf.department || "PILARK"}`, color: slate, bold: false },
    { label: "ODOO PAYMENT REF", value: prf.odoo_payment_name || prf.payment_reference || "Menunggu Eksekusi", color: emerald, bold: true },
  ];
  refRows.forEach((rr, i) => {
    const ry = curY - 31 - i * 14.2;
    page.drawText(rr.label, { x: rx + 10, y: ry, size: 6.2, font: helvBold, color: muted });
    const f = rr.bold ? helvBold : helvReg;
    page.drawText(fitText(rr.value, f, 7.6, cardW - 114), { x: rx + 104, y: ry, size: 7.6, font: f, color: rr.color });
  });

  // 4. Purpose / Subject Strip
  curY = cardBottom - 10;
  const purposeLines = wrapText(prf.purpose || "-", helvBold, 8.6, tw - 20, 2);
  const purposeH = purposeLines.length > 1 ? 44 : 34;
  page.drawRectangle({
    x: tx,
    y: curY - purposeH,
    width: tw,
    height: purposeH,
    color: rgb(0.937, 0.965, 1),
    borderColor: rgb(0.749, 0.859, 0.996),
    borderWidth: 0.7,
  });
  page.drawText("PERIHAL / TUJUAN PEMBAYARAN", {
    x: tx + 10,
    y: curY - 12,
    size: 6.2,
    font: helvBold,
    color: rgb(0.114, 0.306, 0.847),
  });
  page.drawText(purposeLines[0] || "-", { x: tx + 10, y: curY - 25, size: 8.6, font: helvBold, color: navy });
  if (purposeLines[1]) {
    page.drawText(purposeLines[1], { x: tx + 10, y: curY - 37, size: 8, font: helvReg, color: slate });
  }

  // 5. Itemized Breakdown Table (crisp vector!)
  const tableTop = curY - purposeH - 12;
  const headH = 21;
  const rowH = 23;
  const xNo = tx;
  const xDesc = tx + 28;
  const xQty = tx + 286;
  const xUnitR = tx + 440;
  const xAmtR = tx + tw - 8;

  page.drawRectangle({ x: tx, y: tableTop - headH, width: tw, height: headH, color: navy });
  const hY = tableTop - 13.8;
  page.drawText("NO", { x: xNo + 9, y: hY, size: 6.8, font: helvBold, color: goldText });
  page.drawText("URAIAN PEMBAYARAN / RINCIAN ITEM", { x: xDesc + 4, y: hY, size: 6.8, font: helvBold, color: rgb(1, 1, 1) });
  page.drawText("QTY", { x: xQty + 22, y: hY, size: 6.8, font: helvBold, color: rgb(1, 1, 1) });
  const upHead = "HARGA SATUAN";
  page.drawText(upHead, { x: xUnitR - helvBold.widthOfTextAtSize(upHead, 6.8), y: hY, size: 6.8, font: helvBold, color: rgb(1, 1, 1) });
  const jmlHead = "JUMLAH (IDR)";
  page.drawText(jmlHead, { x: xAmtR - helvBold.widthOfTextAtSize(jmlHead, 6.8), y: hY, size: 6.8, font: helvBold, color: goldText });

  let curTop = tableTop - headH;
  displayItems.forEach((it, idx) => {
    const rowBottom = curTop - rowH;
    if (idx % 2 === 1) {
      page.drawRectangle({ x: tx, y: rowBottom, width: tw, height: rowH, color: zebra });
    }
    page.drawLine({ start: { x: tx, y: rowBottom }, end: { x: tx + tw, y: rowBottom }, thickness: 0.5, color: border });

    const qty = Number(it.qty ?? 1);
    const unit = asciiSafe(it.unit || "Lot").slice(0, 10);
    const unitPrice = Number(it.unit_price ?? it.amount ?? 0);
    const lineAmt = Number(it.amount ?? qty * unitPrice);

    const noTxt = String(idx + 1);
    page.drawText(noTxt, { x: xNo + 14 - helvBold.widthOfTextAtSize(noTxt, 7.6) / 2, y: rowBottom + 8.5, size: 7.6, font: helvBold, color: slate });
    page.drawText(fitText(it.description || "Item pembayaran", helvBold, 7.6, 250), { x: xDesc + 4, y: rowBottom + 8.5, size: 7.6, font: helvBold, color: ink });
    const qtyTxt = fitText(`${qty} ${unit}`, helvReg, 7.4, 62);
    page.drawText(qtyTxt, { x: xQty + 30 - helvReg.widthOfTextAtSize(qtyTxt, 7.4) / 2, y: rowBottom + 8.5, size: 7.4, font: helvReg, color: slate });
    const upTxt = formatIdr(unitPrice);
    page.drawText(upTxt, { x: xUnitR - helvReg.widthOfTextAtSize(upTxt, 7.4), y: rowBottom + 8.5, size: 7.4, font: helvReg, color: slate });
    const amtTxt = formatIdr(lineAmt);
    page.drawText(amtTxt, { x: xAmtR - helvBold.widthOfTextAtSize(amtTxt, 7.8), y: rowBottom + 8.5, size: 7.8, font: helvBold, color: navy });

    curTop = rowBottom;
  });

  page.drawRectangle({
    x: tx,
    y: curTop,
    width: tw,
    height: tableTop - curTop,
    borderColor: rgb(0.78, 0.84, 0.9),
    borderWidth: 0.7,
  });

  // 6. Totals + Terbilang Band
  const totalsTop = Math.min(curTop - 14, 378);
  const totalsH = 68;
  const terbW = 314;
  const sumW = tw - terbW - 10;

  page.drawRectangle({
    x: tx,
    y: totalsTop - totalsH,
    width: terbW,
    height: totalsH,
    color: rgb(1, 0.984, 0.922),
    borderColor: rgb(0.992, 0.902, 0.541),
    borderWidth: 0.7,
  });
  page.drawText("TERBILANG (AMOUNT IN WORDS)", {
    x: tx + 10,
    y: totalsTop - 13,
    size: 6.2,
    font: helvBold,
    color: rgb(0.573, 0.251, 0.055),
  });
  const terbLines = wrapText(`# ${terbilang} #`, helvBold, 7.6, terbW - 20, 3);
  terbLines.forEach((ln, li) => {
    page.drawText(ln, { x: tx + 10, y: totalsTop - 26 - li * 10.5, size: 7.6, font: helvBold, color: navy });
  });
  page.drawText("Valid sesuai urutan resmi Document Register PILARK Composites.", {
    x: tx + 10,
    y: totalsTop - totalsH + 6.5,
    size: 6.2,
    font: helvReg,
    color: rgb(0.471, 0.208, 0.059),
  });

  const sumX = tx + terbW + 10;
  page.drawRectangle({ x: sumX, y: totalsTop - totalsH, width: sumW, height: totalsH, color: navy });
  page.drawRectangle({ x: sumX, y: totalsTop - totalsH, width: 4, height: totalsH, color: gold });
  page.drawText("Subtotal", { x: sumX + 12, y: totalsTop - 16, size: 7.4, font: helvReg, color: rgb(0.796, 0.835, 0.882) });
  const subTxt = formatIdr(subtotalAmt);
  page.drawText(subTxt, { x: sumX + sumW - 10 - helvBold.widthOfTextAtSize(subTxt, 8), y: totalsTop - 16, size: 8, font: helvBold, color: rgb(1, 1, 1) });
  page.drawText("PPN / Pajak", { x: sumX + 12, y: totalsTop - 30, size: 7.4, font: helvReg, color: rgb(0.796, 0.835, 0.882) });
  const taxTxt = formatIdr(taxAmt);
  page.drawText(taxTxt, { x: sumX + sumW - 10 - helvBold.widthOfTextAtSize(taxTxt, 8), y: totalsTop - 30, size: 8, font: helvBold, color: rgb(1, 1, 1) });
  page.drawLine({ start: { x: sumX + 12, y: totalsTop - 38 }, end: { x: sumX + sumW - 10, y: totalsTop - 38 }, thickness: 0.7, color: gold });
  page.drawText("TOTAL BAYAR", { x: sumX + 12, y: totalsTop - 55, size: 8, font: helvBold, color: goldText });
  const totTxt = formatIdr(totalAmt);
  const totSize = helvBold.widthOfTextAtSize(totTxt, 12.5) > sumW - 86 ? 10.5 : 12.5;
  page.drawText(totTxt, { x: sumX + sumW - 10 - helvBold.widthOfTextAtSize(totTxt, totSize), y: totalsTop - 56, size: totSize, font: helvBold, color: rgb(1, 1, 1) });

  // 7. Notes Box
  const notesTop = totalsTop - totalsH - 12;
  const notesLines = wrapText(
    prf.notes || "Mohon proses transfer sesuai rincian rekening tujuan dan lampiran dokumen pendukung di atas.",
    helvReg,
    7.4,
    tw - 20,
    3,
  );
  const notesH = 22 + notesLines.length * 10.5 + 6;
  page.drawRectangle({ x: tx, y: notesTop - notesH, width: tw, height: notesH, color: zebra, borderColor: border, borderWidth: 0.7 });
  page.drawText("CATATAN & INSTRUKSI TAMBAHAN", { x: tx + 10, y: notesTop - 12.5, size: 6.4, font: helvBold, color: slate });
  notesLines.forEach((ln, li) => {
    page.drawText(ln, { x: tx + 10, y: notesTop - 25 - li * 10.5, size: 7.4, font: helvReg, color: ink });
  });

  // 8. 3-Column Executive Authorization Sign-Off Matrix (Job Titles Only for Finance Manager & Director!)
  const sigH = 104;
  const sigTop = Math.min(notesTop - notesH - 16, 168);
  const sigGap = 10;
  const sigW = (tw - sigGap * 2) / 3;

  const sigCols = [
    {
      header: "DIAJUKAN OLEH (PREPARED BY)",
      isGold: false,
      stamp: null as string | null,
      name: fitText(prf.prepared_by || prf.requester_name || "Clara - Finance Controller", helvBold, 8.2, sigW - 16),
      dateSub: formatDateId(prf.prf_date),
    },
    {
      header: "DIPERIKSA OLEH (REVIEWED BY)",
      isGold: false,
      stamp: prf.reviewed_by || prf.submitted_at ? "VERIFIED" : null,
      name: "Finance Manager",
      dateSub: prf.submitted_at ? formatDateId(prf.submitted_at) : "Tanggal: ____ / ____ / 2026",
    },
    {
      header: "DISETUJUI OLEH (APPROVED BY)",
      isGold: true,
      stamp: prf.status === "approved" || prf.status === "paid" ? "APPROVED" : null,
      name: "Director",
      dateSub: prf.approved_at ? formatDateId(prf.approved_at) : "Tanggal: ____ / ____ / 2026",
    },
  ];

  sigCols.forEach((sc, i) => {
    const sx = tx + i * (sigW + sigGap);
    const sBottom = sigTop - sigH;
    page.drawRectangle({
      x: sx,
      y: sBottom,
      width: sigW,
      height: sigH,
      color: rgb(1, 1, 1),
      borderColor: sc.isGold ? gold : border,
      borderWidth: sc.isGold ? 0.9 : 0.7,
    });
    page.drawRectangle({
      x: sx,
      y: sigTop - 17,
      width: sigW,
      height: 17,
      color: sc.isGold ? navy : rgb(0.945, 0.961, 0.976),
    });
    const hW = helvBold.widthOfTextAtSize(sc.header, 6.2);
    page.drawText(sc.header, {
      x: sx + (sigW - hW) / 2,
      y: sigTop - 11.2,
      size: 6.2,
      font: helvBold,
      color: sc.isGold ? goldText : slate,
    });
    if (sc.stamp) {
      const stpW = helvBold.widthOfTextAtSize(sc.stamp, 9);
      page.drawText(sc.stamp, {
        x: sx + (sigW - stpW) / 2,
        y: sBottom + 48,
        size: 9,
        font: helvBold,
        color: emerald,
      });
    }
    page.drawLine({
      start: { x: sx + 16, y: sBottom + 32 },
      end: { x: sx + sigW - 16, y: sBottom + 32 },
      thickness: 0.6,
      color: muted,
    });
    const nW = helvBold.widthOfTextAtSize(sc.name, 8.2);
    page.drawText(sc.name, { x: sx + (sigW - nW) / 2, y: sBottom + 19, size: 8.2, font: helvBold, color: navy });
    const dW = helvReg.widthOfTextAtSize(sc.dateSub, 6.6);
    page.drawText(sc.dateSub, { x: sx + (sigW - dW) / 2, y: sBottom + 8, size: 6.6, font: helvReg, color: slate });
  });

  // 9. Crisp Vector Footer
  page.drawLine({ start: { x: tx, y: 34 }, end: { x: A4_PT_W - tx, y: 34 }, thickness: 0.7, color: border });
  page.drawText("PT Panca Integra Laguna Reksa (PILARK Composites)  |  Jakarta Barat 11550, Indonesia", {
    x: tx,
    y: 21,
    size: 7,
    font: helvBold,
    color: navy,
  });
  const ftRight = asciiSafe(`Ref: ${prf.prf_no}  |  Dicetak: ${printedAtWib}`);
  page.drawText(ftRight, {
    x: A4_PT_W - tx - helvReg.widthOfTextAtSize(ftRight, 6.8),
    y: 21,
    size: 6.8,
    font: helvReg,
    color: slate,
  });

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
          ap.drawRectangle({ x: 0, y: A4_PT_H - 52, width: A4_PT_W, height: 52, color: navyDeep });
          ap.drawRectangle({ x: 0, y: A4_PT_H - 54.5, width: A4_PT_W * 0.65, height: 2.5, color: gold });
          ap.drawRectangle({ x: A4_PT_W * 0.65, y: A4_PT_H - 54.5, width: A4_PT_W * 0.35, height: 2.5, color: cyan });
          drawPilarkVectorLogo(ap, tx, A4_PT_H - 41, 30);
          ap.drawText(`LAMPIRAN DOKUMEN PENDUKUNG  |  ${asciiSafe(prf.prf_no)}`, {
            x: 64,
            y: A4_PT_H - 22,
            size: 7.5,
            font: helvBold,
            color: goldText,
          });
          ap.drawText(fitText(String(a.name || "Lampiran Invoice"), helvBold, 10.5, 480), {
            x: 64,
            y: A4_PT_H - 38,
            size: 10.5,
            font: helvBold,
            color: rgb(1, 1, 1),
          });
          const maxW = A4_PT_W - 56;
          const maxH = A4_PT_H - 96;
          const scale = Math.min(maxW / img.width, maxH / img.height, 1);
          const w = img.width * scale;
          const h = img.height * scale;
          ap.drawImage(img, {
            x: (A4_PT_W - w) / 2,
            y: 28 + (maxH - h) / 2,
            width: w,
            height: h,
          });
          mergedAttachmentPages += 1;
        }
      }
    } catch (err) {
      console.warn("Optional PRF Odoo attachment merge skipped:", err);
    }
  }

  const pdfBytes = await pdfDoc.save();
  const safeNo = String(prf.prf_no || "PRF").replace(/[^a-zA-Z0-9._-]+/g, "_");
  return {
    pdfBytes,
    previewPngBytes: new Uint8Array(0),
    pdfFilename: `PILARK-${safeNo}.pdf`,
    pngFilename: `PILARK-${safeNo}.png`,
    prfNo: prf.prf_no,
    totalAmountIdr: totalAmt,
    mergedAttachmentPages,
  };
}
