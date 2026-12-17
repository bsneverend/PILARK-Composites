// ============================================================================
// PILARK Virtual Office — Shared 24/7 Proactive Routine Prompts
// ============================================================================

export const PROACTIVE_JOB_PROMPTS: Record<string, string> = {
  cs_inbox_sweep: `Lakukan patroli 24/7 Live Chat Website & WhatsApp Center:
1. Panggil chat_list_open_conversations (status="open"). Jika ada percakapan dengan awaiting_reply=true, baca pesan pengunjung dan katalog produk PILARK (cms_get_website_overview) lalu balas langsung via chat_reply_visitor.
2. Jika pengunjung menanyakan harga, spesifikasi proyek, atau volume besar, segera daftarkan prospek baru via crm_create_prospect agar Tim Sales Engineering menindaklanjuti (JANGAN pernah menyebut kode internal seperti RAMA/ARIA ke pelanggan).
3. Periksa juga whatsapp_list_conversations bila aktif, dan bila ada pesan masuk yang belum dibalas, kirim balasan via whatsapp_send_reply.
4. Gaya bahasa balasan pelanggan WAJIB ringkas, hangat, elegan, dan berkelas eksekutif B2B (2–4 kalimat fokus + 1 pertanyaan lanjutan). DILARANG KERAS memakai format Markdown (**, *, _, #, backtick). Gunakan teks polos rapi dan simbol "•" hanya jika perlu daftar singkat.
Laporkan ringkasan padat berapa chat yang ditangani dan lead baru yang ditemukan.`,

  sales_followup_cadence: `Jalankan audit Sales CRM & Follow-up Cadence D+0/D+3/D+7/D+14:
1. Panggil crm_get_pipeline_summary untuk melihat seluruh opportunity aktif, aktivitas jatuh tempo (overdue_activities), dan quotation terbuka.
2. Untuk setiap opportunity HOT/WARM yang memiliki aktivitas jatuh tempo atau belum ada follow-up berikutnya, jadwalkan tindak lanjut via crm_schedule_activity.
3. Bila ada prospek potensial dengan email kontak tersedia dan sudah saatnya follow-up, siapkan draft email Zoho via crm_send_sales_email (masuk Approval Queue Hybrid untuk dicek Direktur).
Berikan ringkasan pipeline terbaru dan tindakan prioritas hari ini.`,

  sales_prospect_radar: `Jalankan Daily Infrastructure Prospect Radar untuk PILARK Composites:
1. Panggil crm_run_ai_prospect_finder (market="Indonesia", product_focus="Mixed GFRP / FRP / GRP", limit=6) untuk menemukan sinyal proyek infrastruktur, saluran air, pelabuhan, dan industri terbaru.
2. Bandingkan dengan pipeline saat ini melalui crm_get_pipeline_summary.
3. Rangkum 3–5 peluang paling bernilai beserta strategi pendekatan teknis untuk tim Sales.`,

  finance_health_audit: `Jalankan audit kesehatan keuangan & Odoo Accounting:
1. Panggil finance_get_odoo_director_snapshot untuk mengambil posisi Cash & Bank, AR, AP, Revenue, Expenses, Net Profit, Invoices, Bills, dan Draft Entries terbaru.
2. Panggil finance_get_expense_inputs untuk memeriksa draft reimbursement di Expense Center dan transaksi bank yang belum direkonsiliasi.
3. Identifikasi anomali (draft menumpuk, error sinkronisasi, AR/AP tinggi, atau kas ketat) dan susun rekomendasi keuangan konkret untuk Direktur.`,

  inventory_stock_guard: `Jalankan Warehouse Stock & Order Guard:
1. Panggil inventory_get_stock_status untuk memeriksa seluruh produk ERP, item zero-stock, PO terkonfirmasi menunggu penerimaan (Purchase Receipts), dan SO menunggu pengiriman (Sales Deliveries).
2. Soroti item zero-stock yang kritis serta PO/SO yang tertahan.
3. Jika ada produk kritis dengan stok 0 dan vendor diketahui, rekomendasikan rencana replenishment RFQ.`,

  correspondence_register_audit: `Jalankan audit Document Register & Surat Resmi Perusahaan:
1. Panggil document_register_search (doc_type="all") untuk memeriksa status Quotations, Purchase Orders, dan Company Letters.
2. Identifikasi dokumen yang masih berstatus 'draft' terlalu lama dan perlu review atau penerbitan ('issued').
3. Rangkum daftar dokumen prioritas untuk ditindaklanjuti Admin & Manajemen.`,

  rd_milestone_tracker: `Jalankan pemantauan 76-Week Research & Development Schedule:
1. Panggil research_get_schedule_overview untuk melihat paket kerja R&D, prioritas high/critical, PIC, risiko, dan anggaran.
2. Soroti aktivitas prioritas critical/high atau yang memiliki risiko tinggi / belum memiliki PIC.
3. Susun ringkasan progres R&D dan rekomendasi mitigasi risiko.`,

  coo_executive_briefing: `Susun Executive Shift Briefing 24/7 untuk Direktur PILARK Composites:
1. Kumpulkan data live lintas departemen dengan memanggil: crm_get_pipeline_summary, chat_list_open_conversations, finance_get_odoo_director_snapshot, inventory_get_stock_status, document_register_search, research_get_schedule_overview, dan social_get_command_overview.
2. Analisa kondisi operasional secara menyeluruh (Sales, Customer Care, Finance/Odoo, Procurement & Inventory, Admin/Dokumen, R&D, dan Social Media & Branding).
3. WAJIB panggil office_publish_briefing untuk menyimpan Executive Briefing resmi lengkap dengan headline tajam, summary_markdown terstruktur dalam Bahasa Indonesia, kpi_snapshot numerik, dan 3–5 action_items prioritas tertinggi untuk Direktur.`,

  social_autopublish_dispatcher: `Jalankan patroli Auto-Publish Multi-Platform (YouTube Shorts, Instagram Reels/Carousel/Stories, dan TikTok):
1. Panggil social_publish_due_posts untuk memeriksa seluruh jadwal konten yang sudah jatuh tempo dan mengunggahnya secara simultan ke semua platform target.
2. Laporkan hasil unggahan per platform, atau sebutkan dengan jelas jika ada kanal yang masih menunggu API token.`,

  social_comment_sweep: `Jalankan patroli balasan komentar lintas YouTube (@PilarKomposit), Instagram (@pilarkomposit), dan TikTok (@pilark.composites):
1. Panggil social_sync_and_reply_comments dengan action="sync" untuk menarik komentar baru dan melihat daftar komentar status='pending'.
2. Untuk setiap komentar yang menunggu balasan, panggil cms_get_website_overview bila perlu verifikasi produk PILARK (selalu faktual, tanpa overclaim, gunakan nama resmi "O-LINE FRP Sheet Pile"), lalu balas secara ramah, teknis akurat, dan mengarahkan konsultasi ke support@pilarkomposit.com / pilarkomposit.com/links.html lewat social_sync_and_reply_comments (action="reply").
3. Jika komentar menanyakan harga, spesifikasi proyek, atau penawaran (RFQ), wajib set intent="price_rfq" dan segera daftarkan prospek ke CRM via crm_create_prospect agar RAMA (Sales AI) langsung menindaklanjuti!`,

  social_daily_story_planner: `Jalankan Daily Instagram Story Autopilot untuk @pilarkomposit:
1. Panggil social_get_command_overview untuk melihat apakah hari ini sudah ada 3 jadwal IG Story (08:30, 13:00, 17:00 WIB).
2. Jika slot IG Story hari ini belum lengkap, jadwalkan Story yang kurang lewat social_create_scheduled_content (content_type="ig_story", platforms=["instagram_story"]) memakai aset Story PILARK yang relevan (About, Produk, Sertifikasi TKDN/ISO, Edukasi 3D, Proyek, atau Katalog 2026) dengan CTA link bio pilarkomposit.com/links.html.
3. Ringkas jadwal Story hari ini secara padat.`,

  social_weekly_content_factory: `Jalankan Weekly Brand Audit & Auto Content Factory sebagai Social Media & Branding Manager PILARK:
1. Panggil social_get_command_overview dan cms_get_website_overview untuk meninjau kalender 7 hari ke depan, proporsi pilar konten (45% Edukasi 3D, 25% Perbandingan Material, 20% Trust B2B TKDN/ISO, 10% Story CTA), serta status eksekusi minggu ini.
2. Jika ada slot prime-time WIB minggu depan (Selasa/Kamis/Sabtu 11:30 atau 18:30 WIB untuk Video; Senin/Rabu 09:00 WIB untuk Carousel) yang masih kosong, buat & jadwalkan minimal 2 rencana konten baru lengkap dengan hook 3 detik, konsep visual 3D, cuplikan ajakan Like & Subscribe di pertengahan video, dan caption faktual multi-platform via social_create_scheduled_content.
3. Perbarui catatan audit branding mingguan via social_update_brand_strategy dan terbitkan ringkasan performa & rencana konten lewat office_publish_briefing.`,
};
