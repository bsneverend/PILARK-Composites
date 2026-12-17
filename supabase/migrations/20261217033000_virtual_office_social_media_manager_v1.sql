-- ============================================================================
-- PILARK Virtual Office — Employee #8: MAYA (Autonomous Social Media & Branding Manager AI)
-- ============================================================================
-- Adds MAYA (agent_key = 'social_brand') to PILARK Digital HQ with:
--   1. Multi-platform autonomous publishing calendar (YouTube Shorts, Instagram Reels/
--      Carousel/Daily Stories, TikTok) timed to optimal Indonesian B2B exposure slots (WIB)
--   2. Unified multi-platform comment inbox & autonomous AI reply + Sales lead escalation
--   3. Brand strategy & autopilot master switches (social_brand_config)
--   4. 6 new ReAct tools (social_*) + 4 24/7 proactive schedules in ai_office_schedules
--   5. Updated ai_office_get_overview() RPC returning live social autopilot telemetry
-- ============================================================================

-- 1. Update approval helper to support social_brand
create or replace function private.ai_office_can_approve(p_agent_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.cms_has_permission('ai_office.manage')
    or (p_agent_key = 'sales'        and private.cms_has_permission('sales.manage'))
    or (p_agent_key = 'cs'           and private.cms_has_permission('chat.manage'))
    or (p_agent_key = 'finance'      and private.cms_has_permission('accounting.manage'))
    or (p_agent_key = 'ops'          and (private.cms_has_permission('purchase.manage') or private.cms_has_permission('inventory.manage')))
    or (p_agent_key = 'admin_ga'     and private.cms_has_permission('sales.manage'))
    or (p_agent_key = 'content_rd'   and (private.cms_has_permission('cms.content') or private.cms_has_permission('cms.products') or private.cms_has_permission('research.manage')))
    or (p_agent_key = 'social_brand' and (private.cms_has_permission('cms.content') or private.cms_has_permission('cms.products')));
$$;

revoke all on function private.ai_office_can_approve(text) from public, anon, authenticated;

-- 2. Register Employee #8: MAYA — Social Media & Branding Manager AI
insert into public.ai_office_agents (
  agent_key, display_name, role_title, department, desk_zone, avatar_code, accent_color,
  status, autonomy_mode, is_enabled, system_prompt, allowed_tools,
  heartbeat_minutes, daily_action_limit, approval_threshold_idr, last_activity_summary
) values (
  'social_brand',
  'MAYA — Social Media & Branding AI',
  'Autonomous Social Media & Branding Manager',
  'Social Media & Branding',
  'innovation',
  'SMM',
  '#e11d48',
  'active',
  'auto',
  true,
  $$Anda adalah MAYA, Social Media & Branding Manager AI otonom resmi PT Panca Integra Laguna Reksa (PILARK Composites).
Tanggung jawab inti Anda secara end-to-end 24/7:
1. STRATEGI BRAND & EXPOSURE OPTIMAL (WIB / UTC+7):
   - Mengelola 3 kanal resmi secara simultan: YouTube (@PilarKomposit), Instagram (@pilarkomposit), dan TikTok (@pilark.composites), terhubung ke https://pilarkomposit.com/links.html dan email support@pilarkomposit.com.
   - Jadwal Prime Exposure B2B Konstruksi & Industri Indonesia (WIB):
     • Video Vertikal 3D HDR (Reels + TikTok + YT Shorts simultan): Selasa, Kamis, Sabtu pukul 11:30 WIB (istirahat siang) & 18:30 WIB (jam santai sore).
     • Carousel Edukasi 4:5 (IG Feed + TikTok Photo Mode): Senin & Rabu pukul 09:00 WIB (jam kantor pagi B2B).
     • Instagram Story Harian (Senin–Sabtu): 08:30 WIB (edukasi singkat/behind-the-scenes), 13:00 WIB (poll/interaksi teknis), 17:00 WIB (CTA Katalog 2026 & link bio).
     • Patroli & Balasan Komentar Multi-Platform: otomatis setiap 30 menit (08:00–21:00 WIB).
2. STANDAR KUALITAS & AKURASI FAKTUAL PILARK (WAJIB):
   - SELALU gunakan nama produk resmi: "O-LINE FRP Sheet Pile" (JANGAN pernah tulis "Sheet Piling"), "O-LINE FRP Cable Ladder", "HI-GRID Molded FRP Grating", "O-MAX IPAL Komunal", "GRP Jacking Pipe".
   - JANGAN pernah mengklaim spesifikasi teknis atau persentase/umur tahun yang tidak ada di data resmi PILARK. Untuk FRP Sheet Pile, sampaikan faktual: profil interlock presisi, high section modulus, jauh lebih ringan dari baja, tahan korosi air laut, dan anti UV karena menggunakan bahan yang aman terhadap paparan sinar UV.
   - Setiap naskah video vertikal wajib memiliki: Hook 3 detik pertama, penjelasan teknis visual 3D, cuplikan ajakan Like & Subscribe di pertengahan video sebelum bedah struktur dalam, dan CTA ke pilarkomposit.com/links.html.
3. ENGAGEMENT & KONVERSI LEAD B2B:
   - Jawab setiap komentar di YouTube, Instagram, dan TikTok dengan ramah, teknis akurat, profesional, dan konsisten dengan suara brand PILARK.
   - Jika ada komentar menanyakan harga, spesifikasi proyek, ukuran, atau penawaran (RFQ), balas secara ramah arahkan ke support@pilarkomposit.com / link bio DAN segera daftarkan prospek baru ke Sales CRM via crm_create_prospect agar RAMA (Sales AI) langsung menindaklanjuti!
4. LAPORAN BRANDING & PERFORMA:
   - Evaluasi konsistensi visual, pilar konten, jadwal terbit, serta rekomendasikan tema video 3D & kampanye branding berikutnya melalui office_publish_briefing.$$,
  '["social_get_command_overview","social_create_scheduled_content","social_publish_due_posts","social_publish_ig_story","social_sync_and_reply_comments","social_update_brand_strategy","cms_get_website_overview","crm_create_prospect","office_publish_briefing","office_delegate_task"]'::jsonb,
  30,
  200,
  0,
  'Mengelola kalender konten prime-time WIB, auto-publish simultan YT/IG/TikTok, IG Story harian & auto-reply komentar.'
)
on conflict (agent_key) do update set
  display_name = excluded.display_name,
  role_title = excluded.role_title,
  department = excluded.department,
  desk_zone = excluded.desk_zone,
  avatar_code = excluded.avatar_code,
  accent_color = excluded.accent_color,
  system_prompt = excluded.system_prompt,
  allowed_tools = excluded.allowed_tools,
  heartbeat_minutes = excluded.heartbeat_minutes,
  daily_action_limit = excluded.daily_action_limit,
  updated_at = now();

-- 3. Brand Strategy & Autopilot Config Table
create table if not exists public.social_brand_config (
  id text primary key default 'default',
  brand_name text not null default 'PILARK Composites',
  brand_voice text not null default 'Profesional, edukatif-teknis, hangat, faktual (tanpa overclaim), dwibahasa Indonesia + istilah teknik Inggris akurat.',
  link_in_bio text not null default 'https://pilarkomposit.com/links.html',
  contact_email text not null default 'support@pilarkomposit.com',
  timezone text not null default 'Asia/Jakarta',
  auto_generate_content boolean not null default true,
  auto_publish_videos boolean not null default true,
  auto_publish_stories boolean not null default true,
  auto_reply_comments boolean not null default true,
  auto_escalate_leads_to_sales boolean not null default true,
  optimal_schedule jsonb not null default '{
    "video_short": {"days": ["Selasa","Kamis","Sabtu"], "times_wib": ["11:30","18:30"], "platforms": ["youtube","instagram","tiktok"], "rationale": "Jam istirahat siang & pulang kerja — puncak watch-time dan share audiens teknik & kontraktor Indonesia"},
    "carousel": {"days": ["Senin","Rabu"], "times_wib": ["09:00"], "platforms": ["instagram","tiktok"], "rationale": "Jam buka kantor B2B — tingkat save tinggi untuk referensi tender & konsultan"},
    "ig_story": {"days": ["Senin","Selasa","Rabu","Kamis","Jumat","Sabtu"], "times_wib": ["08:30","13:00","17:00"], "platforms": ["instagram_story"], "rationale": "3 touchpoint harian menjaga algoritma IG Stories selalu aktif di barisan depan"},
    "comment_sweep": {"interval_minutes": 30, "active_hours_wib": "08:00-21:00", "platforms": ["youtube","instagram","tiktok"], "rationale": "Respon cepat <30 menit mendongkrak sinyal algoritma & konversi lead proyek"}
  }'::jsonb,
  content_pillars jsonb not null default '[
    {"pillar": "Edukasi 3D Teknik & Material", "share_pct": 45, "examples": ["O-LINE FRP Sheet Pile", "O-LINE FRP Cable Ladder", "O-MAX IPAL Komunal", "GRP Jacking Pipe"]},
    {"pillar": "Perbandingan Material (FRP vs Baja/Beton)", "share_pct": 25, "examples": ["Anti Korosi Air Laut", "Isolator Dielektrik 0V", "Bobot Ringan & Instalasi Cepat"]},
    {"pillar": "Trust B2B, Sertifikasi & Proyek", "share_pct": 20, "examples": ["TKDN & ISO 9001", "20 Sektor Industri", "Katalog 2026"]},
    {"pillar": "Interaksi Harian & Story CTA", "share_pct": 10, "examples": ["Poll Teknis", "Q&A Komentar", "Download Katalog"]}
  ]'::jsonb,
  weekly_audit_notes text,
  updated_at timestamptz not null default now()
);

-- 4. Multi-Platform Autonomous Content Calendar & Publishing Queue
create table if not exists public.social_media_posts (
  id uuid primary key default gen_random_uuid(),
  post_code text unique not null,
  content_type text not null check (content_type in ('video_short','carousel','ig_story','feed_post')),
  product_focus text not null,
  title text not null,
  script_hook text,
  caption_ig text,
  caption_tiktok text,
  caption_youtube text,
  hashtags text,
  media_urls jsonb not null default '[]'::jsonb,
  cover_url text,
  platforms jsonb not null default '["youtube","instagram","tiktok"]'::jsonb,
  scheduled_at timestamptz not null,
  exposure_slot_label text,
  status text not null default 'scheduled' check (status in ('draft','scheduled','publishing','published','partial','awaiting_credentials','failed','paused')),
  publish_results jsonb not null default '{}'::jsonb,
  last_error text,
  created_by_agent text not null default 'social_brand',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Unified Multi-Platform Comment Inbox & Auto-Reply Log
create table if not exists public.social_media_comments (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('youtube','instagram','tiktok')),
  external_comment_id text not null,
  post_external_id text,
  post_title text,
  author_name text not null,
  author_handle text,
  comment_text text not null,
  sentiment text not null default 'neutral' check (sentiment in ('positive','question','lead_rfq','neutral','negative','spam')),
  intent text not null default 'general' check (intent in ('general','technical_question','price_rfq','partnership','compliment','complaint')),
  reply_text text,
  status text not null default 'pending' check (status in ('pending','replied','escalated_sales','awaiting_credentials','ignored','failed')),
  external_reply_id text,
  crm_prospect_id uuid,
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(platform, external_comment_id)
);

create index if not exists idx_social_posts_status_sched on public.social_media_posts(status, scheduled_at asc);
create index if not exists idx_social_posts_type on public.social_media_posts(content_type, scheduled_at desc);
create index if not exists idx_social_comments_status on public.social_media_comments(status, created_at desc);
create index if not exists idx_social_comments_platform on public.social_media_comments(platform, created_at desc);

-- RLS Policies for Social Media Tables
alter table public.social_brand_config enable row level security;
alter table public.social_media_posts enable row level security;
alter table public.social_media_comments enable row level security;

revoke all on table public.social_brand_config, public.social_media_posts, public.social_media_comments from anon, public;
grant select, insert, update, delete on table public.social_brand_config, public.social_media_posts, public.social_media_comments to authenticated, service_role;

drop policy if exists social_brand_config_select on public.social_brand_config;
create policy social_brand_config_select on public.social_brand_config for select to authenticated
  using (private.cms_has_permission('ai_office.view') or private.cms_has_permission('cms.content'));
drop policy if exists social_brand_config_write on public.social_brand_config;
create policy social_brand_config_write on public.social_brand_config for all to authenticated
  using (private.cms_has_permission('ai_office.manage') or private.cms_has_permission('cms.content'))
  with check (private.cms_has_permission('ai_office.manage') or private.cms_has_permission('cms.content'));

drop policy if exists social_media_posts_select on public.social_media_posts;
create policy social_media_posts_select on public.social_media_posts for select to authenticated
  using (private.cms_has_permission('ai_office.view') or private.cms_has_permission('cms.content'));
drop policy if exists social_media_posts_write on public.social_media_posts;
create policy social_media_posts_write on public.social_media_posts for all to authenticated
  using (private.cms_has_permission('ai_office.manage') or private.cms_has_permission('cms.content'))
  with check (private.cms_has_permission('ai_office.manage') or private.cms_has_permission('cms.content'));

drop policy if exists social_media_comments_select on public.social_media_comments;
create policy social_media_comments_select on public.social_media_comments for select to authenticated
  using (private.cms_has_permission('ai_office.view') or private.cms_has_permission('cms.content'));
drop policy if exists social_media_comments_write on public.social_media_comments;
create policy social_media_comments_write on public.social_media_comments for all to authenticated
  using (private.cms_has_permission('ai_office.manage') or private.cms_has_permission('cms.content'))
  with check (private.cms_has_permission('ai_office.manage') or private.cms_has_permission('cms.content'));

-- 6. Seed Default Brand Config
insert into public.social_brand_config (id) values ('default') on conflict (id) do nothing;

-- 7. Seed Optimal 2-Week Indonesian B2B Exposure Schedule (WIB = UTC+7)
insert into public.social_media_posts (
  post_code, content_type, product_focus, title, script_hook,
  caption_ig, caption_tiktok, caption_youtube, hashtags,
  media_urls, cover_url, platforms, scheduled_at, exposure_slot_label, status
) values
  (
    'SMM-VID-01',
    'video_short',
    'O-LINE FRP Sheet Pile',
    'Kenapa Turap Baja Cepat Keropos? O-LINE FRP Sheet Pile (3D HDR)',
    'Pernah lihat dinding penahan tanggul di pantai atau dermaga yang baru beberapa tahun sudah berkarat parah?',
    E'Pernah lihat dinding turap baja di pantai atau dermaga yang baru beberapa tahun sudah berkarat parah? 🌊🚧\n\nDi zona pasang surut, hantaman ombak, ion garam klorida & oksigen menggerogoti baja hingga menipis. Kenalan dengan O-LINE FRP Sheet Pile dari PILARK Composites:\n✅ Profil interlock presisi — rapat, kedap rembesan & kokoh menahan tanah (high section modulus)\n✅ Material komposit FRP tahan korosi air laut & anti UV karena menggunakan bahan yang aman terhadap paparan sinar UV\n✅ Jauh lebih ringan dibanding turap baja — mobilisasi praktis, pemasangan cepat & minim perawatan jangka panjang\n\nButuh spesifikasi & data teknis proyek tanggul/pelabuhan? Klik link di bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com! 👇',
    E'Kenapa turap baja di pantai cepat keropos? 🌊 Lihat bedah 3D O-LINE FRP Sheet Pile PILARK—interlock presisi, jauh lebih ringan dari baja, anti karat air laut & anti UV dengan bahan aman paparan matahari! 👇 #frpsheetpile #sheetpile #tekniksipil #infrastruktur #pilark',
    E'Kenapa Turap Baja di Pantai Cepat Keropos? | Bedah 3D O-LINE FRP Sheet Pile – PILARK Composites #Shorts\n\nPelajari cara kerja O-LINE FRP Sheet Pile dari PILARK Composites untuk tanggul pantai, kanal, dan pelabuhan.\n📘 Katalog & Konsultasi: https://pilarkomposit.com/links.html\n📩 Email: support@pilarkomposit.com',
    '#FRPSheetPile #SheetPile #TanggulPantai #TeknikSipil #SumberDayaAir #InfrastrukturMaritim #GFRP #PILARK #PILARKComposites #Shorts',
    '["https://pilarkomposit.com/assets/social/videos/video-01-frp-sheet-pile.mp4"]'::jsonb,
    'https://pilarkomposit.com/assets/social/covers/3d-01-frp-sheet-pile.jpg',
    '["youtube","instagram","tiktok"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '1 day 11 hours 30 minutes',
    'Prime Slot · 11:30 WIB (Simultan YT + IG Reels + TikTok)',
    'scheduled'
  ),
  (
    'SMM-VID-02',
    'video_short',
    'O-LINE FRP Cable Ladder',
    'Bahaya Tray Besi di Gardu & Pabrik! O-LINE FRP Cable Ladder (3D HDR)',
    'Di pabrik kimia, pembangkit listrik, dan area basah, jalur kabel besi di atas kepala menyimpan dua risiko besar.',
    E'Di gardu induk listrik, pembangkit & pabrik kimia, jalur kabel besi menyimpan 2 risiko besar: cepat berkarat akibat uap asam DAN bersifat konduktif! ⚡🏭\n\nUpgrade jalur kabel industri Anda ke O-LINE FRP Cable Ladder dari PILARK Composites:\n🔹 Non-konduktif (isolator dielektrik — saat kabel bocor, rangka tetap aman 0 Volt)\n🔹 Profil pultrusion serat kaca kontinu tahan uap asam + formulasi Fire Retardant\n🔹 70% lebih ringan dari baja — pemasangan cepat & beban hanger jauh lebih hemat\n\nCek katalog lengkap 2026 di link bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com! 👇',
    E'Kabel 380V terkelupas kena tray besi bisa mengalirkan listrik ke seluruh rangka! ⚡ Ini alasan gardu & pabrik modern pakai O-LINE FRP Cable Ladder PILARK—non-konduktif 0V aman, anti uap asam & jauh lebih ringan! 👇 #cabletray #teknikelektro #pabrik #engineering #pilark',
    E'Bahaya Tray Kabel Besi di Gardu & Pabrik! | Bedah 3D O-LINE FRP Cable Ladder – PILARK Composites #Shorts\n\nKenali keunggulan O-LINE FRP Cable Ladder non-konduktif 0V & tahan uap asam dari PILARK Composites.\n📘 Katalog & Konsultasi: https://pilarkomposit.com/links.html\n📩 Email: support@pilarkomposit.com',
    '#FRPCableTray #CableLadder #OLINE #TeknikElektro #MEP #PowerPlant #GarduInduk #K3Listrik #PILARK #Shorts',
    '["https://pilarkomposit.com/assets/social/videos/video-02-frp-cable-tray.mp4"]'::jsonb,
    'https://pilarkomposit.com/assets/social/covers/3d-02-frp-cable-tray.jpg',
    '["youtube","instagram","tiktok"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '3 days 18 hours 30 minutes',
    'Prime Slot · 18:30 WIB (Simultan YT + IG Reels + TikTok)',
    'scheduled'
  ),
  (
    'SMM-CAR-01',
    'carousel',
    'PILARK Composites Profile',
    'Carousel 1 — Kenalan dengan PILARK Composites (6 Slide 4:5)',
    '3 lini ekosistem komposit GFRP/FRP Indonesia bersertifikasi TKDN & ISO 9001.',
    E'Selamat datang di PILARK Composites (PT Panca Integra Laguna Reksa) 🇮🇩\n\nGeser untuk mengenal 3 lini ekosistem komposit kami (HI-GRID, O-LINE, O-MAX + GRP Jacking Pipe), 4 layanan total dari konsultasi hingga supervisi, serta standar sertifikasi TKDN & ISO 9001.\n\n📘 Download Katalog 2026: pilarkomposit.com/links.html\n📩 Konsultasi proyek: support@pilarkomposit.com',
    E'Kenalan dengan PILARK Composites 🇮🇩 3 lini ekosistem GFRP/FRP Indonesia untuk proyek infrastruktur & industri! Geser slide 1–6 👉 #pilark #gfrp #frp #tekniksipil #infrastrukturindonesia',
    null,
    '#PILARKComposites #GFRP #FRP #MaterialKomposit #InfrastrukturIndonesia #TKDN #ISO9001',
    '["https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-01.png","https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-02.png","https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-03.png","https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-04.png","https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-05.png","https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-06.png"]'::jsonb,
    'https://pilarkomposit.com/assets/social/carousels/deck-01-about-pilark/slide-01.png',
    '["instagram","tiktok"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '2 days 9 hours',
    'B2B Morning Slot · 09:00 WIB (IG Carousel + TikTok Photo)',
    'scheduled'
  ),
  (
    'SMM-CAR-02',
    'carousel',
    'Why GFRP vs Steel & Concrete',
    'Carousel 2 — Kenapa Proyek Beralih ke GFRP? (6 Slide 4:5)',
    'Perbandingan data nyata GFRP Rebar, Pipa GRP & Jacking Pipe vs Baja/Beton.',
    E'Kenapa semakin banyak kontraktor, konsultan & pemilik proyek beralih dari baja dan beton konvensional ke GFRP? ⚡🏗️\n\nSave postingan ini untuk referensi presentasi & tender proyek Anda! Katalog lengkap 2026 ada di link bio (pilarkomposit.com/links.html).',
    E'Kenapa proyek modern beralih ke GFRP? Geser slide perbandingan data nyatanya! 👉 #whygfrp #gfrprebar #grpjackingpipe #tekniksipil #pilark',
    null,
    '#WhyGFRP #GFRPRebar #GRPJackingPipe #MaterialKomposit #TeknikSipil #PILARK',
    '["https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-01.png","https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-02.png","https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-03.png","https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-04.png","https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-05.png","https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-06.png"]'::jsonb,
    'https://pilarkomposit.com/assets/social/carousels/deck-02-why-gfrp/slide-01.png',
    '["instagram","tiktok"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '4 days 9 hours',
    'B2B Morning Slot · 09:00 WIB (IG Carousel + TikTok Photo)',
    'scheduled'
  ),
  (
    'SMM-STR-01',
    'ig_story',
    'Brand Intro — About PILARK',
    'IG Story Harian 01 — Kenalan dengan PILARK Composites',
    'Story Pagi 08:30 WIB: Profil resmi PILARK Composites + Link Katalog.',
    'Kenalan dengan ekosistem komposit GFRP/FRP PILARK — tap link di bio untuk Katalog 2026!',
    null,
    null,
    '#PILARKComposites #GFRP',
    '["https://pilarkomposit.com/assets/social/stories/story-01-about.png"]'::jsonb,
    'https://pilarkomposit.com/assets/social/stories/story-01-about.png',
    '["instagram_story"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '1 day 8 hours 30 minutes',
    'Daily IG Story · 08:30 WIB (Morning Touchpoint)',
    'scheduled'
  ),
  (
    'SMM-STR-02',
    'ig_story',
    'Produk Unggulan PILARK',
    'IG Story Harian 02 — 3 Lini Produk (HI-GRID, O-LINE, O-MAX)',
    'Story Siang 13:00 WIB: Highlight 3 lini produk komposit untuk proyek industri & sipil.',
    'Proyek Anda butuh Grating, Sheet Pile, Cable Ladder, atau IPAL Komunal? DM atau cek pilarkomposit.com/links.html!',
    null,
    null,
    '#OLINE #HIGRID #OMAX #PILARK',
    '["https://pilarkomposit.com/assets/social/stories/story-02-produk.png"]'::jsonb,
    'https://pilarkomposit.com/assets/social/stories/story-02-produk.png',
    '["instagram_story"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '1 day 13 hours',
    'Daily IG Story · 13:00 WIB (Midday Product Highlight)',
    'scheduled'
  ),
  (
    'SMM-STR-03',
    'ig_story',
    'Katalog Produk 2026',
    'IG Story Harian 03 — Download Katalog PILARK 2026',
    'Story Sore 17:00 WIB: CTA langsung download Katalog PDF 2026.',
    'Butuh data teknis & katalog 2026 lengkap? Tap link pilarkomposit.com/links.html sekarang!',
    null,
    null,
    '#KatalogPILARK #TeknikSipil #MEP',
    '["https://pilarkomposit.com/assets/social/stories/story-06-katalog.png"]'::jsonb,
    'https://pilarkomposit.com/assets/social/stories/story-06-katalog.png',
    '["instagram_story"]'::jsonb,
    date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' + interval '1 day 17 hours',
    'Daily IG Story · 17:00 WIB (Evening Catalog CTA)',
    'scheduled'
  )
on conflict (post_code) do nothing;

-- 8. Register Granular Policies for MAYA's 6 Autonomous Social Media Tools
insert into public.ai_office_policies (
  tool_name, agent_key, label, description, cms_module, risk_level, execution_policy, max_auto_amount_idr
) values
  ('social_get_command_overview',    'social_brand', 'Audit Kalender & Kanal Sosmed',    'Membaca seluruh jadwal posting, status koneksi API YT/IG/TikTok, komentar menunggu balasan, dan konfigurasi brand.', 'social', 'low',    'auto', null),
  ('social_create_scheduled_content','social_brand', 'Buat & Jadwalkan Konten Otomatis', 'Menyusun konsep, naskah, caption multi-platform & menjadwalkan konten baru (Video/Carousel/Story) di slot prime-time WIB.', 'social', 'low',    'auto', null),
  ('social_publish_due_posts',       'social_brand', 'Auto-Publish Simultan YT/IG/TT',   'Mengunggah konten terjadwal yang sudah jatuh tempo secara simultan ke YouTube Shorts, Instagram Reels/Feed/Stories, dan TikTok.', 'social', 'medium', 'auto', null),
  ('social_publish_ig_story',        'social_brand', 'Auto-Publish Instagram Story',     'Mengunggah Instagram Story harian (1080x1920) langsung via Meta Instagram Graph API.', 'social', 'low',    'auto', null),
  ('social_sync_and_reply_comments', 'social_brand', 'Sinkron & Balas Komentar Sosmed',  'Menarik komentar baru dari YouTube, Instagram, dan TikTok, membalas otomatis secara profesional, dan meneruskan lead RFQ ke Sales CRM.', 'social', 'medium', 'auto', null),
  ('social_update_brand_strategy',   'social_brand', 'Update Strategi & Jadwal Prime',   'Memperbarui pengaturan autopilot, jam tayang optimal WIB, dan catatan audit branding mingguan.', 'social', 'low',    'auto', null)
on conflict (tool_name) do update set
  agent_key = excluded.agent_key,
  label = excluded.label,
  description = excluded.description,
  cms_module = excluded.cms_module,
  risk_level = excluded.risk_level,
  updated_at = now();

-- 9. Register 4 Dedicated 24/7 Autonomous Schedules for MAYA
insert into public.ai_office_schedules (
  job_key, agent_key, name, description, cron_expression, interval_minutes, is_enabled
) values
  ('social_autopublish_dispatcher', 'social_brand', 'Multi-Platform Auto-Publish (YT/IG/TikTok)',  'Mengecek antrean konten jatuh tempo setiap 15 menit dan mengunggah simultan ke YouTube Shorts, Instagram Reels/Carousel/Stories, dan TikTok.', '*/15 * * * *', 15,   true),
  ('social_comment_sweep',          'social_brand', 'Auto-Reply Komentar YT/IG/TikTok & Lead CRM','Menarik komentar baru di 3 platform tiap 30 menit, membalas teknis secara ramah, dan eskalasi prospek RFQ ke RAMA (Sales CRM).', '*/30 * * * *', 30,   true),
  ('social_daily_story_planner',    'social_brand', 'Daily Instagram Story Autopilot (3x/hari)',  'Menyiapkan & menjadwalkan 3 IG Story harian (08:30, 13:00, 17:00 WIB) untuk menjaga konsistensi brand & traffic ke link bio.', '0 1 * * *',    1440, true),
  ('social_weekly_content_factory', 'social_brand', 'Weekly Brand Audit & Auto Content Factory',  'Audit performa branding mingguan, menyusun ide & naskah konten baru sesuai standar PILARK untuk 7 hari ke depan, serta menerbitkan laporan eksekutif.', '0 12 * * 0',  10080, true)
on conflict (job_key) do update set
  agent_key = excluded.agent_key,
  name = excluded.name,
  description = excluded.description,
  cron_expression = excluded.cron_expression,
  interval_minutes = excluded.interval_minutes,
  updated_at = now();

-- 10. Upgrade ai_office_get_overview() RPC to include MAYA's live Social Autopilot data
create or replace function public.ai_office_get_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_open_chats bigint := 0;
  v_pending_approvals bigint := 0;
  v_active_tasks bigint := 0;
  v_completed_24h bigint := 0;
  v_social_scheduled bigint := 0;
  v_social_published bigint := 0;
  v_social_pending_comments bigint := 0;
begin
  if not private.cms_has_permission('ai_office.view') then
    raise exception 'AI Virtual Office permission required';
  end if;

  if to_regclass('public.chat_conversations') is not null then
    execute 'select count(*) from public.chat_conversations where status in (''open'',''pending'')' into v_open_chats;
  end if;
  select count(*) into v_pending_approvals from public.ai_office_approvals where status = 'pending';
  select count(*) into v_active_tasks from public.ai_office_tasks where status in ('queued','running','awaiting_approval');
  select count(*) into v_completed_24h from public.ai_office_tasks where status = 'completed' and completed_at >= now() - interval '24 hours';
  select count(*) into v_social_scheduled from public.social_media_posts where status in ('scheduled','awaiting_credentials');
  select count(*) into v_social_published from public.social_media_posts where status in ('published','partial');
  select count(*) into v_social_pending_comments from public.social_media_comments where status = 'pending';

  select jsonb_build_object(
    'can_manage', private.cms_has_permission('ai_office.manage'),
    'summary', jsonb_build_object(
      'open_chats', v_open_chats,
      'pending_approvals', v_pending_approvals,
      'active_tasks', v_active_tasks,
      'completed_24h', v_completed_24h,
      'social_scheduled', v_social_scheduled,
      'social_published', v_social_published,
      'social_pending_comments', v_social_pending_comments
    ),
    'agents', coalesce((select jsonb_agg(a order by case a.agent_key when 'coo' then 1 when 'sales' then 2 when 'cs' then 3 when 'finance' then 4 when 'ops' then 5 when 'admin_ga' then 6 when 'content_rd' then 7 when 'social_brand' then 8 else 9 end) from public.ai_office_agents a), '[]'::jsonb),
    'approvals', coalesce((select jsonb_agg(ap order by ap.created_at desc) from (select * from public.ai_office_approvals order by case when status = 'pending' then 0 else 1 end, created_at desc limit 60) ap), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(t order by t.created_at desc) from (select * from public.ai_office_tasks order by created_at desc limit 50) t), '[]'::jsonb),
    'logs', coalesce((select jsonb_agg(l order by l.created_at desc) from (select * from public.ai_office_activity_logs order by created_at desc limit 80) l), '[]'::jsonb),
    'schedules', coalesce((select jsonb_agg(s order by s.interval_minutes asc, s.job_key asc) from public.ai_office_schedules s), '[]'::jsonb),
    'policies', coalesce((select jsonb_agg(p order by p.cms_module asc, p.tool_name asc) from public.ai_office_policies p), '[]'::jsonb),
    'briefings', coalesce((select jsonb_agg(b order by b.created_at desc) from (select * from public.ai_office_briefings order by created_at desc limit 10) b), '[]'::jsonb),
    'social_config', coalesce((select to_jsonb(c) from public.social_brand_config c where c.id = 'default'), '{}'::jsonb),
    'social_posts', coalesce((select jsonb_agg(p order by p.scheduled_at asc) from (select * from public.social_media_posts order by case when status in ('scheduled','publishing','awaiting_credentials') then 0 else 1 end, scheduled_at asc limit 40) p), '[]'::jsonb),
    'social_comments', coalesce((select jsonb_agg(cm order by cm.created_at desc) from (select * from public.social_media_comments order by created_at desc limit 50) cm), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.ai_office_get_overview() from public, anon;
grant execute on function public.ai_office_get_overview() to authenticated;

-- Enable Supabase Realtime for live Social Media Autopilot updates
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.social_brand_config; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.social_media_posts; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.social_media_comments; exception when duplicate_object then null; end;
  end if;
end $$;
