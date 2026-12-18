// ============================================================================
// PILARK Virtual Office — Multi-Platform Social Media API Connectors
// ============================================================================
// Real production connectors for:
//   - YouTube Data API v3 (OAuth2 Refresh Token -> Shorts upload + Comments)
//   - Meta Instagram Graph API v21.0 (Reels, Carousels, Daily Stories + Comments)
//   - TikTok Content Posting API v2 (PULL_FROM_URL Video + Photo Mode Carousel)
// Gracefully reports missing secrets without failing other connected platforms.
// ============================================================================

export interface PlatformStatus {
  platform: "youtube" | "instagram" | "tiktok";
  handle: string;
  connected: boolean;
  oauth_ready?: boolean;
  creator?: {
    username?: string;
    nickname?: string;
    avatar_url?: string;
  };
  missing_secrets: string[];
  capabilities: string[];
}

export interface PublishResult {
  ok: boolean;
  status: "published" | "awaiting_credentials" | "skipped" | "error";
  external_id?: string;
  url?: string;
  detail?: string;
  missing_secrets?: string[];
}

export interface IncomingComment {
  platform: "youtube" | "instagram" | "tiktok";
  external_comment_id: string;
  post_external_id: string;
  post_title: string;
  author_name: string;
  author_handle: string;
  comment_text: string;
}

export interface TikTokPublishOptions {
  privacy_level?: string;
  disable_comment?: boolean;
  disable_duet?: boolean;
  disable_stitch?: boolean;
  brand_content_toggle?: boolean;
  brand_organic_toggle?: boolean;
  post_mode?: "DIRECT_POST" | "MEDIA_UPLOAD";
  title?: string;
}

export function getSocialConnectorStatus(): Record<"youtube" | "instagram" | "tiktok", PlatformStatus> {
  const ytMissing: string[] = [];
  if (!Deno.env.get("YOUTUBE_CLIENT_ID")) ytMissing.push("YOUTUBE_CLIENT_ID");
  if (!Deno.env.get("YOUTUBE_CLIENT_SECRET")) ytMissing.push("YOUTUBE_CLIENT_SECRET");
  if (!Deno.env.get("YOUTUBE_REFRESH_TOKEN")) ytMissing.push("YOUTUBE_REFRESH_TOKEN");

  const igMissing: string[] = [];
  if (!Deno.env.get("META_IG_ACCESS_TOKEN")) igMissing.push("META_IG_ACCESS_TOKEN");
  if (!Deno.env.get("META_IG_USER_ID")) igMissing.push("META_IG_USER_ID");

  const ttClientKey = Boolean(Deno.env.get("TIKTOK_CLIENT_KEY"));
  const ttClientSecret = Boolean(Deno.env.get("TIKTOK_CLIENT_SECRET"));
  const ttEnvToken = Boolean(Deno.env.get("TIKTOK_ACCESS_TOKEN"));
  const ttOauthReady = ttClientKey && ttClientSecret;
  const ttMissing: string[] = [];
  if (!ttEnvToken && !ttClientKey) ttMissing.push("TIKTOK_CLIENT_KEY");
  if (!ttEnvToken && !ttClientSecret) ttMissing.push("TIKTOK_CLIENT_SECRET");

  return {
    youtube: {
      platform: "youtube",
      handle: "@PilarKomposit",
      connected: ytMissing.length === 0,
      missing_secrets: ytMissing,
      capabilities: ["YouTube Shorts Auto-Upload", "Comment Fetch & Auto-Reply"],
    },
    instagram: {
      platform: "instagram",
      handle: "@pilarkomposit",
      connected: igMissing.length === 0,
      missing_secrets: igMissing,
      capabilities: ["IG Reels Auto-Publish", "IG Carousel 4:5", "Daily IG Stories", "Comment Fetch & Auto-Reply"],
    },
    tiktok: {
      platform: "tiktok",
      handle: "@pilark.composites",
      connected: ttEnvToken,
      oauth_ready: ttOauthReady,
      missing_secrets: ttMissing,
      capabilities: ["TikTok Login Kit", "Direct Post Video (PULL_FROM_URL)", "Photo Mode Carousel"],
    },
  };
}

// deno-lint-ignore no-explicit-any
export async function getSocialConnectorStatusAsync(adminDb?: any): Promise<Record<"youtube" | "instagram" | "tiktok", PlatformStatus>> {
  const base = getSocialConnectorStatus();
  if (!adminDb) return base;
  try {
    const { data } = await adminDb
      .from("social_oauth_tokens")
      .select("access_token, refresh_token, creator_username, creator_nickname, creator_avatar_url, expires_at")
      .eq("platform", "tiktok")
      .maybeSingle();
    if (data && (data.access_token || data.refresh_token)) {
      base.tiktok.connected = true;
      base.tiktok.missing_secrets = [];
      if (data.creator_username) {
        base.tiktok.handle = data.creator_username.startsWith("@") ? data.creator_username : `@${data.creator_username}`;
      }
      base.tiktok.creator = {
        username: data.creator_username || undefined,
        nickname: data.creator_nickname || undefined,
        avatar_url: data.creator_avatar_url || undefined,
      };
    }
  } catch {
    // Keep env-based fallback status
  }
  return base;
}

// ---------------------------------------------------------------------------
// YOUTUBE DATA API v3
// ---------------------------------------------------------------------------
async function getYouTubeAccessToken(): Promise<{ ok: boolean; token?: string; error?: string }> {
  const clientId = Deno.env.get("YOUTUBE_CLIENT_ID") || "";
  const clientSecret = Deno.env.get("YOUTUBE_CLIENT_SECRET") || "";
  const refreshToken = Deno.env.get("YOUTUBE_REFRESH_TOKEN") || "";
  if (!clientId || !clientSecret || !refreshToken) {
    return { ok: false, error: "Missing YouTube OAuth secrets" };
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    return { ok: false, error: data.error_description || data.error || `YouTube OAuth HTTP ${res.status}` };
  }
  return { ok: true, token: String(data.access_token) };
}

async function publishToYouTube(post: Record<string, unknown>): Promise<PublishResult> {
  const status = getSocialConnectorStatus().youtube;
  if (!status.connected) {
    return {
      ok: false,
      status: "awaiting_credentials",
      missing_secrets: status.missing_secrets,
      detail: `Siap upload YouTube Shorts — tambahkan secrets ${status.missing_secrets.join(", ")} di Supabase.`,
    };
  }
  const mediaUrls = Array.isArray(post.media_urls) ? post.media_urls.map(String) : [];
  if (post.content_type !== "video_short" || !mediaUrls[0]) {
    return { ok: true, status: "skipped", detail: "YouTube hanya untuk format video Shorts." };
  }

  const auth = await getYouTubeAccessToken();
  if (!auth.ok || !auth.token) {
    return { ok: false, status: "error", detail: auth.error };
  }

  try {
    const mediaRes = await fetch(mediaUrls[0], { signal: AbortSignal.timeout(30000) });
    if (!mediaRes.ok) {
      return { ok: false, status: "error", detail: `Gagal unduh video sumber (${mediaRes.status})` };
    }
    const videoBytes = await mediaRes.arrayBuffer();
    const rawTitle = String(post.title || "PILARK Composites #Shorts");
    const title = rawTitle.includes("#Shorts") ? rawTitle.slice(0, 100) : `${rawTitle.slice(0, 91)} #Shorts`;
    const description = [String(post.caption_youtube || post.caption_ig || ""), String(post.hashtags || "")].filter(Boolean).join("\n\n");
    const tags = String(post.hashtags || "")
      .split(/\s+/)
      .map((t) => t.replace(/^#/, "").trim())
      .filter(Boolean)
      .slice(0, 15);

    const initRes = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(videoBytes.byteLength),
        "X-Upload-Content-Type": "video/mp4",
      },
      body: JSON.stringify({
        snippet: {
          title,
          description: description.slice(0, 4800),
          tags,
          categoryId: "28", // Science & Technology
          defaultLanguage: "id",
        },
        status: {
          privacyStatus: "public",
          selfDeclaredMadeForKids: false,
        },
      }),
      signal: AbortSignal.timeout(20000),
    });

    const uploadUrl = initRes.headers.get("location");
    if (!initRes.ok || !uploadUrl) {
      const errTxt = await initRes.text().catch(() => "");
      return { ok: false, status: "error", detail: `YouTube init HTTP ${initRes.status}: ${errTxt.slice(0, 200)}` };
    }

    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "video/mp4",
        "Content-Length": String(videoBytes.byteLength),
      },
      body: videoBytes,
      signal: AbortSignal.timeout(90000),
    });
    const uploaded = await putRes.json().catch(() => ({}));
    if (!putRes.ok || !uploaded.id) {
      return { ok: false, status: "error", detail: `YouTube upload HTTP ${putRes.status}: ${JSON.stringify(uploaded).slice(0, 200)}` };
    }

    return {
      ok: true,
      status: "published",
      external_id: String(uploaded.id),
      url: `https://www.youtube.com/shorts/${uploaded.id}`,
      detail: "Berhasil di-upload ke YouTube Shorts @PilarKomposit.",
    };
  } catch (err) {
    return { ok: false, status: "error", detail: err instanceof Error ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// META INSTAGRAM GRAPH API v21.0 (REELS, CAROUSEL, DAILY STORIES)
// ---------------------------------------------------------------------------
async function waitForIgContainer(containerId: string, token: string): Promise<{ ok: boolean; error?: string }> {
  let lastCode = "";
  for (let i = 0; i < 32; i++) {
    const r = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(12000) },
    );
    const d = await r.json().catch(() => ({}));
    const code = String(d.status_code || "");
    lastCode = code;
    if (code === "FINISHED" || code === "PUBLISHED") return { ok: true };
    if (code === "ERROR" || code === "EXPIRED") {
      return { ok: false, error: `IG container ${code}: ${d.status || "failed"}` };
    }
    await new Promise((res) => setTimeout(res, 3000));
  }
  return { ok: false, error: `IG container timeout (${lastCode || "IN_PROGRESS"}) setelah 96 detik.` };
}

async function publishToInstagram(post: Record<string, unknown>, isStory = false): Promise<PublishResult> {
  const status = getSocialConnectorStatus().instagram;
  if (!status.connected) {
    return {
      ok: false,
      status: "awaiting_credentials",
      missing_secrets: status.missing_secrets,
      detail: `Siap publish ${isStory ? "IG Story" : "Instagram"} — tambahkan secrets ${status.missing_secrets.join(", ")} di Supabase.`,
    };
  }
  const token = Deno.env.get("META_IG_ACCESS_TOKEN")!;
  const igUserId = Deno.env.get("META_IG_USER_ID")!;
  const mediaUrls = Array.isArray(post.media_urls) ? post.media_urls.map(String) : [];
  if (!mediaUrls.length) return { ok: false, status: "error", detail: "media_urls kosong." };

  const caption = [String(post.caption_ig || ""), String(post.hashtags || "")].filter(Boolean).join("\n\n").slice(0, 2150);

  try {
    let creationId = "";
    if (isStory || post.content_type === "ig_story") {
      const isVid = /\.mp4(\?|$)/i.test(mediaUrls[0]);
      const payload: Record<string, string> = {
        media_type: "STORIES",
        access_token: token,
        ...(isVid ? { video_url: mediaUrls[0] } : { image_url: mediaUrls[0] }),
      };
      const cr = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(payload),
        signal: AbortSignal.timeout(20000),
      });
      const cd = await cr.json().catch(() => ({}));
      if (!cr.ok || !cd.id) return { ok: false, status: "error", detail: cd?.error?.message || `IG Story init HTTP ${cr.status}` };
      creationId = String(cd.id);
      const w = await waitForIgContainer(creationId, token);
      if (!w.ok) return { ok: false, status: "error", detail: w.error };
    } else if (post.content_type === "video_short") {
      const payload: Record<string, string> = {
        media_type: "REELS",
        video_url: mediaUrls[0],
        caption,
        share_to_feed: "false",
        access_token: token,
      };
      if (post.cover_url) payload.cover_url = String(post.cover_url);
      const cr = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(payload),
        signal: AbortSignal.timeout(25000),
      });
      const cd = await cr.json().catch(() => ({}));
      if (!cr.ok || !cd.id) return { ok: false, status: "error", detail: cd?.error?.message || `IG Reels init HTTP ${cr.status}` };
      creationId = String(cd.id);
      const w = await waitForIgContainer(creationId, token);
      if (!w.ok) return { ok: false, status: "error", detail: w.error };
    } else if (post.content_type === "carousel" && mediaUrls.length > 1) {
      const childIds: string[] = [];
      for (const imgUrl of mediaUrls.slice(0, 10)) {
        const ir = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ image_url: imgUrl, is_carousel_item: "true", access_token: token }),
          signal: AbortSignal.timeout(15000),
        });
        const idata = await ir.json().catch(() => ({}));
        if (!ir.ok || !idata.id) return { ok: false, status: "error", detail: idata?.error?.message || `IG Carousel item HTTP ${ir.status}` };
        childIds.push(String(idata.id));
      }
      const pr = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          media_type: "CAROUSEL",
          children: childIds.join(","),
          caption,
          access_token: token,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const pdata = await pr.json().catch(() => ({}));
      if (!pr.ok || !pdata.id) return { ok: false, status: "error", detail: pdata?.error?.message || `IG Carousel parent HTTP ${pr.status}` };
      creationId = String(pdata.id);
      const w = await waitForIgContainer(creationId, token);
      if (!w.ok) return { ok: false, status: "error", detail: w.error };
    } else {
      const cr = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ image_url: mediaUrls[0], caption, access_token: token }),
        signal: AbortSignal.timeout(20000),
      });
      const cd = await cr.json().catch(() => ({}));
      if (!cr.ok || !cd.id) return { ok: false, status: "error", detail: cd?.error?.message || `IG Image init HTTP ${cr.status}` };
      creationId = String(cd.id);
      const w = await waitForIgContainer(creationId, token);
      if (!w.ok) return { ok: false, status: "error", detail: w.error };
    }

    let pubData: Record<string, unknown> = {};
    let pubOk = false;
    let lastPubStatus = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const pub = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media_publish`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ creation_id: creationId, access_token: token }),
        signal: AbortSignal.timeout(20000),
      });
      lastPubStatus = pub.status;
      pubData = await pub.json().catch(() => ({}));
      if (pub.ok && pubData.id) {
        pubOk = true;
        break;
      }
      const errTxt = String((pubData as { error?: { message?: string } })?.error?.message || "");
      if (attempt < 2 && /not available|not ready|processing/i.test(errTxt)) {
        await new Promise((res) => setTimeout(res, 4000));
        continue;
      }
      break;
    }
    if (!pubOk || !pubData.id) {
      const errMsg = (pubData as { error?: { message?: string } })?.error?.message;
      return { ok: false, status: "error", detail: errMsg || `IG media_publish HTTP ${lastPubStatus}` };
    }
    return {
      ok: true,
      status: "published",
      external_id: String(pubData.id),
      url: "https://www.instagram.com/pilarkomposit/",
      detail: `Berhasil publish ${isStory || post.content_type === "ig_story" ? "Instagram Story" : "Instagram"} @pilarkomposit.`,
    };
  } catch (err) {
    return { ok: false, status: "error", detail: err instanceof Error ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// TIKTOK LOGIN KIT + CONTENT POSTING API v2 (AUTO-REFRESH TOKEN)
// ---------------------------------------------------------------------------
export function buildTikTokAuthorizeUrl(redirectUri: string, state: string): { ok: boolean; url?: string; error?: string } {
  const clientKey = Deno.env.get("TIKTOK_CLIENT_KEY") || "";
  if (!clientKey) {
    return { ok: false, error: "Secret TIKTOK_CLIENT_KEY belum disimpan di Supabase Secrets." };
  }
  const params = new URLSearchParams({
    client_key: clientKey,
    scope: "user.info.basic,video.publish,video.upload",
    response_type: "code",
    redirect_uri: redirectUri,
    state,
  });
  return { ok: true, url: `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}` };
}

// deno-lint-ignore no-explicit-any
export async function getValidTikTokToken(adminDb?: any): Promise<{ ok: boolean; token?: string; error?: string }> {
  const clientKey = Deno.env.get("TIKTOK_CLIENT_KEY") || "";
  const clientSecret = Deno.env.get("TIKTOK_CLIENT_SECRET") || "";

  if (adminDb) {
    try {
      const { data: row } = await adminDb
        .from("social_oauth_tokens")
        .select("*")
        .eq("platform", "tiktok")
        .maybeSingle();

      if (row?.access_token) {
        const expMs = row.expires_at ? new Date(row.expires_at).getTime() : 0;
        const needsRefresh = expMs > 0 && Date.now() >= expMs - 5 * 60 * 1000;
        if (!needsRefresh) {
          return { ok: true, token: String(row.access_token) };
        }
        if (row.refresh_token && clientKey && clientSecret) {
          const rf = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_key: clientKey,
              client_secret: clientSecret,
              grant_type: "refresh_token",
              refresh_token: String(row.refresh_token),
            }),
            signal: AbortSignal.timeout(15000),
          });
          const rd = await rf.json().catch(() => ({}));
          if (rf.ok && rd.access_token) {
            const nextExp = new Date(Date.now() + Number(rd.expires_in || 86400) * 1000).toISOString();
            const nextRefExp = rd.refresh_expires_in
              ? new Date(Date.now() + Number(rd.refresh_expires_in) * 1000).toISOString()
              : row.refresh_expires_at;
            await adminDb
              .from("social_oauth_tokens")
              .update({
                access_token: String(rd.access_token),
                refresh_token: String(rd.refresh_token || row.refresh_token),
                expires_at: nextExp,
                refresh_expires_at: nextRefExp,
                scope: String(rd.scope || row.scope || ""),
                updated_at: new Date().toISOString(),
              })
              .eq("platform", "tiktok");
            return { ok: true, token: String(rd.access_token) };
          }
          return { ok: false, error: rd?.error_description || rd?.error || `TikTok refresh HTTP ${rf.status}` };
        }
        return { ok: true, token: String(row.access_token) };
      }
    } catch {
      // Fall through to env token
    }
  }

  const envToken = Deno.env.get("TIKTOK_ACCESS_TOKEN") || "";
  if (envToken) return { ok: true, token: envToken };
  return { ok: false, error: "Belum terhubung ke TikTok. Klik 'Connect TikTok' di Social Media Hub." };
}

// deno-lint-ignore no-explicit-any
export async function fetchTikTokCreatorInfo(adminDb?: any): Promise<{
  ok: boolean;
  creator_info?: Record<string, unknown>;
  user?: Record<string, unknown>;
  error?: string;
}> {
  const auth = await getValidTikTokToken(adminDb);
  if (!auth.ok || !auth.token) return { ok: false, error: auth.error };

  let user: Record<string, unknown> = {};
  try {
    const uRes = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,username", {
      headers: { Authorization: `Bearer ${auth.token}` },
      signal: AbortSignal.timeout(12000),
    });
    const uData = await uRes.json().catch(() => ({}));
    if (uRes.ok && uData?.data?.user) {
      user = uData.data.user as Record<string, unknown>;
    }
  } catch {
    // Non-fatal
  }

  const cRes = await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(15000),
  });
  const cData = await cRes.json().catch(() => ({}));
  if (!cRes.ok || (cData?.error?.code && cData.error.code !== "ok")) {
    return {
      ok: false,
      user,
      error: cData?.error?.message || `TikTok creator_info HTTP ${cRes.status}`,
    };
  }
  const info = (cData?.data || {}) as Record<string, unknown>;

  if (adminDb) {
    try {
      await adminDb
        .from("social_oauth_tokens")
        .update({
          creator_username: String(info.creator_username || user.username || ""),
          creator_nickname: String(info.creator_nickname || user.display_name || ""),
          creator_avatar_url: String(info.creator_avatar_url || user.avatar_url || ""),
          creator_info: info,
          updated_at: new Date().toISOString(),
        })
        .eq("platform", "tiktok");
    } catch {
      // Ignore cache update error
    }
  }

  return { ok: true, creator_info: info, user };
}

// deno-lint-ignore no-explicit-any
export async function exchangeTikTokOAuthCode(
  adminDb: any,
  code: string,
  redirectUri: string,
): Promise<{ ok: boolean; creator?: Record<string, unknown>; creator_info?: Record<string, unknown>; error?: string }> {
  const clientKey = Deno.env.get("TIKTOK_CLIENT_KEY") || "";
  const clientSecret = Deno.env.get("TIKTOK_CLIENT_SECRET") || "";
  if (!clientKey || !clientSecret) {
    return { ok: false, error: "Secret TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET belum ada di Supabase Secrets." };
  }

  const res = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(18000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    return { ok: false, error: data?.error_description || data?.error || `TikTok OAuth HTTP ${res.status}` };
  }

  const expiresAt = new Date(Date.now() + Number(data.expires_in || 86400) * 1000).toISOString();
  const refreshExpiresAt = data.refresh_expires_in
    ? new Date(Date.now() + Number(data.refresh_expires_in) * 1000).toISOString()
    : null;

  await adminDb.from("social_oauth_tokens").upsert(
    {
      platform: "tiktok",
      access_token: String(data.access_token),
      refresh_token: data.refresh_token ? String(data.refresh_token) : null,
      expires_at: expiresAt,
      refresh_expires_at: refreshExpiresAt,
      open_id: data.open_id ? String(data.open_id) : null,
      scope: data.scope ? String(data.scope) : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "platform" },
  );

  const info = await fetchTikTokCreatorInfo(adminDb);
  return {
    ok: true,
    creator: {
      open_id: data.open_id,
      username: info.creator_info?.creator_username || info.user?.username || "pilark.composites",
      nickname: info.creator_info?.creator_nickname || info.user?.display_name || "PILARK Composites",
      avatar_url: info.creator_info?.creator_avatar_url || info.user?.avatar_url || "",
      scope: data.scope || "",
    },
    creator_info: info.creator_info || {},
  };
}

// deno-lint-ignore no-explicit-any
export async function fetchTikTokPublishStatus(
  adminDb: any,
  publishId: string,
): Promise<{ ok: boolean; status?: string; fail_reason?: string; public_post_ids?: string[]; error?: string }> {
  const auth = await getValidTikTokToken(adminDb);
  if (!auth.ok || !auth.token) return { ok: false, error: auth.error };

  const r = await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ publish_id: publishId }),
    signal: AbortSignal.timeout(15000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || (d?.error?.code && d.error.code !== "ok")) {
    return { ok: false, error: d?.error?.message || `TikTok status HTTP ${r.status}` };
  }
  return {
    ok: true,
    status: String(d?.data?.status || "PROCESSING_DOWNLOAD"),
    fail_reason: d?.data?.fail_reason ? String(d.data.fail_reason) : undefined,
    public_post_ids: Array.isArray(d?.data?.publicaly_available_post_id) ? d.data.publicaly_available_post_id.map(String) : undefined,
  };
}

// deno-lint-ignore no-explicit-any
export async function publishToTikTok(
  post: Record<string, unknown>,
  adminDb?: any,
  opts?: TikTokPublishOptions,
): Promise<PublishResult> {
  const auth = await getValidTikTokToken(adminDb);
  if (!auth.ok || !auth.token) {
    const st = getSocialConnectorStatus().tiktok;
    return {
      ok: false,
      status: "awaiting_credentials",
      missing_secrets: st.missing_secrets,
      detail: auth.error || `Siap publish TikTok — tambahkan TIKTOK_CLIENT_KEY & TIKTOK_CLIENT_SECRET lalu klik Connect TikTok.`,
    };
  }
  const token = auth.token;
  const mediaUrls = Array.isArray(post.media_urls) ? post.media_urls.map(String) : [];
  if (!mediaUrls.length) return { ok: false, status: "error", detail: "media_urls kosong." };

  const title = String(opts?.title || post.caption_tiktok || post.title || "PILARK Composites").slice(0, 2000);
  const privacyLevel = String(opts?.privacy_level || "PUBLIC_TO_EVERYONE");
  const disableComment = opts?.disable_comment === true;
  const disableDuet = opts?.disable_duet === true;
  const disableStitch = opts?.disable_stitch === true;
  const postMode = opts?.post_mode || "DIRECT_POST";

  try {
    if (post.content_type === "video_short") {
      // Download video bytes so TikTok FILE_UPLOAD works without PULL_FROM_URL domain-prefix restriction!
      const mediaRes = await fetch(mediaUrls[0], { signal: AbortSignal.timeout(45000) });
      if (!mediaRes.ok) {
        return { ok: false, status: "error", detail: `Gagal unduh video sumber untuk TikTok (${mediaRes.status})` };
      }
      const videoBytes = new Uint8Array(await mediaRes.arrayBuffer());
      const videoSize = videoBytes.byteLength;
      if (videoSize < 1024) {
        return { ok: false, status: "error", detail: "Ukuran file video TikTok terlalu kecil / kosong." };
      }
      const sourceInfo = {
        source: "FILE_UPLOAD",
        video_size: videoSize,
        chunk_size: videoSize,
        total_chunk_count: 1,
      };

      const postInfo: Record<string, unknown> = {
        title,
        privacy_level: privacyLevel,
        disable_duet: disableDuet,
        disable_comment: disableComment,
        disable_stitch: disableStitch,
      };
      if (opts?.brand_content_toggle) postInfo.brand_content_toggle = true;
      if (opts?.brand_organic_toggle) postInfo.brand_organic_toggle = true;

      let usedInbox = postMode === "MEDIA_UPLOAD";
      const initEndpoint = usedInbox
        ? "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/"
        : "https://open.tiktokapis.com/v2/post/publish/video/init/";

      const reqBody = usedInbox
        ? { source_info: sourceInfo }
        : { post_info: postInfo, source_info: sourceInfo };

      let r = await fetch(initEndpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(25000),
      });
      let d = await r.json().catch(() => ({}));

      // If Direct Post fails because TikTok App Review is still pending, automatically fallback to Inbox Draft FILE_UPLOAD!
      if ((!r.ok || (d?.error?.code && d.error.code !== "ok")) && !usedInbox) {
        const errMsg = String(d?.error?.message || `TikTok video init HTTP ${r.status}`);
        if (/unaudited|guidelines|privacy|scope|permission/i.test(errMsg)) {
          usedInbox = true;
          r = await fetch("https://open.tiktokapis.com/v2/post/publish/inbox/video/init/", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json; charset=UTF-8",
            },
            body: JSON.stringify({ source_info: sourceInfo }),
            signal: AbortSignal.timeout(25000),
          });
          d = await r.json().catch(() => ({}));
        }
      }

      if (!r.ok || (d?.error?.code && d.error.code !== "ok") || !d?.data?.upload_url) {
        return { ok: false, status: "error", detail: d?.error?.message || `TikTok video init HTTP ${r.status}` };
      }

      const uploadUrl = String(d.data.upload_url);
      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(videoSize),
          "Content-Range": `bytes 0-${videoSize - 1}/${videoSize}`,
        },
        body: videoBytes,
        signal: AbortSignal.timeout(90000),
      });
      if (!putRes.ok) {
        const putTxt = await putRes.text().catch(() => "");
        return { ok: false, status: "error", detail: `TikTok FILE_UPLOAD PUT HTTP ${putRes.status}: ${putTxt.slice(0, 160)}` };
      }

      return {
        ok: true,
        status: "published",
        external_id: String(d?.data?.publish_id || "tiktok_uploaded"),
        url: "https://www.tiktok.com/@pilark.composites",
        detail: usedInbox
          ? "Video berhasil di-upload ke TikTok Inbox Draft (@pilark.composites) — tinggal 1 tap Post di aplikasi TikTok."
          : `Video berhasil di-upload langsung ke TikTok (${privacyLevel}).`,
      };
    }

    if (post.content_type === "carousel") {
      const r = await fetch("https://open.tiktokapis.com/v2/post/publish/content/init/", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({
          post_info: {
            title: String(post.title || "PILARK Composites").slice(0, 90),
            description: title,
            privacy_level: privacyLevel,
            auto_add_music: true,
            disable_comment: disableComment,
          },
          source_info: {
            source: "PULL_FROM_URL",
            photo_cover_index: 0,
            photo_images: mediaUrls.slice(0, 10),
          },
          post_mode: postMode,
          media_type: "PHOTO",
        }),
        signal: AbortSignal.timeout(25000),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || (d?.error?.code && d.error.code !== "ok")) {
        return { ok: false, status: "error", detail: d?.error?.message || `TikTok photo init HTTP ${r.status}` };
      }
      return {
        ok: true,
        status: "published",
        external_id: String(d?.data?.publish_id || "tiktok_photo_submitted"),
        url: "https://www.tiktok.com/@pilark.composites",
        detail: "Carousel Photo Mode berhasil dikirim ke TikTok @pilark.composites.",
      };
    }

    return { ok: true, status: "skipped", detail: "Format tidak dijadwalkan untuk TikTok." };
  } catch (err) {
    return { ok: false, status: "error", detail: err instanceof Error ? err.message : String(err) };
  }
}

// deno-lint-ignore no-explicit-any
export async function publishPostSimultaneous(
  post: Record<string, unknown>,
  adminDb?: any,
  tiktokOpts?: TikTokPublishOptions,
): Promise<{ overallStatus: string; results: Record<string, PublishResult> }> {
  const platforms: string[] = Array.isArray(post.platforms) ? post.platforms.map(String) : [];
  const prevResults: Record<string, PublishResult> =
    post.publish_results && typeof post.publish_results === "object"
      ? (post.publish_results as Record<string, PublishResult>)
      : {};
  const results: Record<string, PublishResult> = {};

  const jobs = platforms.map(async (plat) => {
    // Idempotency: NEVER re-upload to a platform that already succeeded!
    if (prevResults[plat]?.ok === true && prevResults[plat]?.status === "published") {
      results[plat] = prevResults[plat];
      return;
    }
    if (plat === "youtube") {
      results.youtube = await publishToYouTube(post);
    } else if (plat === "instagram") {
      results.instagram = await publishToInstagram(post, false);
    } else if (plat === "instagram_story") {
      results.instagram_story = await publishToInstagram(post, true);
    } else if (plat === "tiktok") {
      results.tiktok = await publishToTikTok(post, adminDb, tiktokOpts);
    }
  });
  await Promise.all(jobs);

  const vals = Object.values(results).filter((r) => r.status !== "skipped");
  const pubCount = vals.filter((r) => r.status === "published").length;
  const credCount = vals.filter((r) => r.status === "awaiting_credentials").length;
  const errCount = vals.filter((r) => r.status === "error").length;

  let overallStatus = "scheduled";
  if (vals.length > 0 && pubCount === vals.length) overallStatus = "published";
  else if (pubCount > 0) overallStatus = "partial";
  else if (credCount === vals.length && credCount > 0) overallStatus = "awaiting_credentials";
  else if (errCount > 0) overallStatus = "failed";

  return { overallStatus, results };
}

// ---------------------------------------------------------------------------
// MULTI-PLATFORM COMMENT FETCH & AUTO-REPLY (YOUTUBE + INSTAGRAM)
// ---------------------------------------------------------------------------
export async function fetchExternalComments(): Promise<{
  comments: IncomingComment[];
  connectors: Record<string, { fetched: number; status: string; detail?: string }>;
}> {
  const comments: IncomingComment[] = [];
  const connectors: Record<string, { fetched: number; status: string; detail?: string }> = {};
  const status = getSocialConnectorStatus();

  // 1. YouTube Data API v3 commentThreads
  if (status.youtube.connected) {
    const auth = await getYouTubeAccessToken();
    const channelId = Deno.env.get("YOUTUBE_CHANNEL_ID") || "";
    if (auth.ok && auth.token) {
      try {
        let chId = channelId;
        if (!chId) {
          const chRes = await fetch("https://www.googleapis.com/youtube/v3/channels?part=id&mine=true", {
            headers: { Authorization: `Bearer ${auth.token}` },
            signal: AbortSignal.timeout(12000),
          });
          const chData = await chRes.json().catch(() => ({}));
          chId = String(chData?.items?.[0]?.id || "");
        }
        if (chId) {
          const r = await fetch(
            `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId=${encodeURIComponent(chId)}&maxResults=25&order=time`,
            { headers: { Authorization: `Bearer ${auth.token}` }, signal: AbortSignal.timeout(15000) },
          );
          const d = await r.json().catch(() => ({}));
          let count = 0;
          for (const item of d.items || []) {
            const top = item?.snippet?.topLevelComment;
            const sn = top?.snippet;
            if (!top?.id || !sn?.textOriginal) continue;
            if (Number(item?.snippet?.totalReplyCount || 0) > 0) continue; // Already replied
            const authorChId = String(sn?.authorChannelId?.value || "");
            const authorDisp = String(sn?.authorDisplayName || "").trim().toLowerCase();
            if (authorChId === chId || authorDisp === "@pilarkomposit" || authorDisp === "pilark composites") continue; // Skip PILARK's own pinned/self comments
            comments.push({
              platform: "youtube",
              external_comment_id: String(top.id),
              post_external_id: String(item?.snippet?.videoId || ""),
              post_title: `YouTube Video ${item?.snippet?.videoId || ""}`,
              author_name: String(sn.authorDisplayName || "YouTube Viewer"),
              author_handle: String(sn.authorDisplayName || ""),
              comment_text: String(sn.textOriginal),
            });
            count++;
          }
          connectors.youtube = { fetched: count, status: "connected" };
        } else {
          connectors.youtube = { fetched: 0, status: "error", detail: "Channel ID tidak ditemukan." };
        }
      } catch (err) {
        connectors.youtube = { fetched: 0, status: "error", detail: err instanceof Error ? err.message : String(err) };
      }
    } else {
      connectors.youtube = { fetched: 0, status: "error", detail: auth.error };
    }
  } else {
    connectors.youtube = { fetched: 0, status: "awaiting_credentials", detail: status.youtube.missing_secrets.join(", ") };
  }

  // 2. Instagram Graph API comments
  if (status.instagram.connected) {
    const token = Deno.env.get("META_IG_ACCESS_TOKEN")!;
    const igUserId = Deno.env.get("META_IG_USER_ID")!;
    try {
      const r = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media?fields=id,caption,comments.limit(15){id,text,username,timestamp,replies{id}}&limit=10&access_token=${encodeURIComponent(token)}`,
        { signal: AbortSignal.timeout(15000) },
      );
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d?.error) {
        connectors.instagram = {
          fetched: 0,
          status: "error",
          detail: d?.error?.message || `Instagram API HTTP ${r.status}`,
        };
      } else {
        let count = 0;
        const ownHandles = new Set(["pilarkomposit", "pilarkomposit.official", "pilark.composites"]);
        for (const m of d.data || []) {
          const postTitle = String(m.caption || "Instagram Post").split("\n")[0].slice(0, 80);
          for (const cm of m?.comments?.data || []) {
            if (!cm?.id || !cm?.text) continue;
            if (cm?.replies?.data && cm.replies.data.length > 0) continue; // Already replied
            if (ownHandles.has(String(cm.username || "").trim().toLowerCase())) continue;
            comments.push({
              platform: "instagram",
              external_comment_id: String(cm.id),
              post_external_id: String(m.id || ""),
              post_title: postTitle,
              author_name: String(cm.username || "Instagram User"),
              author_handle: `@${cm.username || "user"}`,
              comment_text: String(cm.text),
            });
            count++;
          }
        }
        connectors.instagram = { fetched: count, status: "connected" };
      }
    } catch (err) {
      connectors.instagram = { fetched: 0, status: "error", detail: err instanceof Error ? err.message : String(err) };
    }
  } else {
    connectors.instagram = { fetched: 0, status: "awaiting_credentials", detail: status.instagram.missing_secrets.join(", ") };
  }

  // 3. TikTok
  connectors.tiktok = status.tiktok.connected
    ? { fetched: 0, status: "connected", detail: "Direct Post aktif; balasan komentar dipantau lewat antrean inbox." }
    : { fetched: 0, status: "awaiting_credentials", detail: status.tiktok.missing_secrets.join(", ") };

  return { comments, connectors };
}

export async function sendExternalCommentReply(
  platform: string,
  externalCommentId: string,
  replyText: string,
): Promise<{ ok: boolean; status: "replied" | "awaiting_credentials" | "error"; external_reply_id?: string; detail?: string }> {
  const status = getSocialConnectorStatus();
  if (externalCommentId.startsWith("sim_")) {
    return { ok: true, status: "replied", external_reply_id: `sim_reply_${Date.now()}`, detail: "Simulasi balasan AI berhasil dicatat." };
  }
  if (platform === "youtube") {
    if (!status.youtube.connected) {
      return { ok: false, status: "awaiting_credentials", detail: "Menunggu OAuth YouTube di Supabase Secrets." };
    }
    const auth = await getYouTubeAccessToken();
    if (!auth.ok || !auth.token) return { ok: false, status: "error", detail: auth.error };
    const r = await fetch("https://www.googleapis.com/youtube/v3/comments?part=snippet", {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ snippet: { parentId: externalCommentId, textOriginal: replyText.slice(0, 1500) } }),
      signal: AbortSignal.timeout(15000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.id) return { ok: false, status: "error", detail: d?.error?.message || `YouTube reply HTTP ${r.status}` };
    return { ok: true, status: "replied", external_reply_id: String(d.id) };
  }
  if (platform === "instagram") {
    if (!status.instagram.connected) {
      return { ok: false, status: "awaiting_credentials", detail: "Menunggu META_IG_ACCESS_TOKEN di Supabase Secrets." };
    }
    const token = Deno.env.get("META_IG_ACCESS_TOKEN")!;
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(externalCommentId)}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: replyText.slice(0, 1500), access_token: token }),
      signal: AbortSignal.timeout(15000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.id) return { ok: false, status: "error", detail: d?.error?.message || `Instagram reply HTTP ${r.status}` };
    return { ok: true, status: "replied", external_reply_id: String(d.id) };
  }
  return { ok: false, status: "awaiting_credentials", detail: "Balasan otomatis TikTok menunggu izin TikTok Comment API." };
}
