import { useState, useEffect, useCallback, useRef } from "react";
import { Search, Share, Eye, Camera, X, Link2, MapPin } from "lucide-react";
import { supabase, compressImage, dataUrlToBlob, uploadUserMedia } from "./supabase";

/* ===== DEFAULT STATE & MAPPER SUPABASE ===== */
const initialProfile = {
  display_name: "",
  username: "",
  bio: "",
  avatar_url: "",
  header_url: "",
  location: "",
  link: "",
  socials: [],
};

const initialStyle = {
  theme_mode: "light",
  light_bg: "#ffffff",
  light_accent: "#a8556f",
  light_button: "#1f2328",
  light_tag: "#2f5f9e",
  dark_bg: "#101214",
  dark_accent: "#e2a1b5",
  dark_button: "#eceff1",
  dark_tag: "#8fb8ee",
  note_prompt: "tulis sesuatu yang belum sempat kamu bilang…",
};

const RESERVED_PATHS = new Set(["", "login", "register", "dashboard", "editor", "auth", "reset-password"]);
const platforms = ["Instagram", "X", "TikTok", "Facebook", "Website", "Spotify", "YouTube"];
const field = "w-full bg-transparent border-b border-gray-200 py-3 text-sm outline-none focus:border-gray-900";
const soft = "text-sm text-gray-500 hover:text-gray-900";
const danger = "text-sm text-gray-400 hover:text-red-400";

const validHex = (v, fallback) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : fallback);

const lum = (h) => {
  const safe = validHex(h, "#ffffff");
  const n = parseInt(safe.slice(1), 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
};

const palette = (s) => {
  const p = s.theme_mode === "dark" ? "dark" : "light";
  const bg = validHex(s[p + "_bg"], initialStyle[p + "_bg"]);
  const light = lum(bg) > 140;
  return {
    bg,
    accent: validHex(s[p + "_accent"], initialStyle[p + "_accent"]),
    button: validHex(s[p + "_button"], initialStyle[p + "_button"]),
    tag: validHex(s[p + "_tag"], initialStyle[p + "_tag"]),
    ink: light ? "#1f2328" : "#eceff1",
    mute: light ? "#667079" : "#98a1aa",
    line: light ? "#e6e8eb" : "#2a2e33",
  };
};

const normalizeSocials = (raw) => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const rawPlatform = (item.platform || item.label || "Website").trim();
      const matched = platforms.find((p) => p.toLowerCase() === rawPlatform.toLowerCase()) || rawPlatform || "Website";
      const val = (item.value || item.url || item.username || "").trim();
      return { id: item.id || idx + 1, platform: matched, value: val };
    })
    .filter(Boolean);
};

const rowToState = (row) => {
  if (!row) return { profile: initialProfile, style: initialStyle };
  return {
    profile: {
      display_name: row.display_name || "",
      username: row.handle || "",
      bio: row.bio || "",
      avatar_url: row.avatar_url || "",
      header_url: row.banner_url || "",
      location: row.location || "",
      link: row.link || "",
      socials: normalizeSocials(row.social_links),
    },
    style: {
      theme_mode: row.appearance_mode === "dark" ? "dark" : "light",
      light_bg: validHex(row.background_color, initialStyle.light_bg),
      light_accent: validHex(row.accent_color, initialStyle.light_accent),
      light_button: validHex(row.button_color, initialStyle.light_button),
      light_tag: validHex(row.bio_mention_color, initialStyle.light_tag),
      dark_bg: validHex(row.dark_background_color, initialStyle.dark_bg),
      dark_accent: validHex(row.dark_accent_color, initialStyle.dark_accent),
      dark_button: validHex(row.dark_button_color, initialStyle.dark_button),
      dark_tag: validHex(row.dark_bio_mention_color, initialStyle.dark_tag),
      note_prompt: row.note_heading || initialStyle.note_prompt,
    },
  };
};

const formatDate = (iso) => {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
  } catch {
    return "";
  }
};

const rowToMessage = (row) => {
  const replyText = row.reply || "";
  const isReplied = Boolean(replyText.trim());
  const needsReview = Boolean(row.needs_review);
  return {
    id: row.id,
    text: row.body || "",
    reply_text: replyText,
    replied_at: formatDate(row.replied_at),
    replied_at_raw: row.replied_at || null,
    is_replied: isReplied,
    is_public: isReplied && !needsReview,
    needs_review: needsReview,
  };
};

const getPathRoute = () => {
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
  if (RESERVED_PATHS.has(seg.toLowerCase())) return { type: "app", page: seg.toLowerCase() };
  return { type: "profile", handle: seg.toLowerCase() };
};

const readFile = (e, done) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => done(r.result, f);
  r.readAsDataURL(f);
};

/* ===== IOS EMOJI RENDERER (SERAGAM DI SEMUA HP) ===== */
const EMOJI_RE = (() => {
  try {
    const base = "(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}(?:\\uFE0F|[\\u{1F3FB}-\\u{1F3FF}])|\\u2764)";
    return new RegExp(
      `(?:\\u{1F3F4}[\\u{E0061}-\\u{E007A}]+\\u{E007F}|[\\u{1F1E6}-\\u{1F1FF}]{2}|[#*0-9]\\uFE0F?\\u20E3|${base}(?!\\uFE0E)(?:\\uFE0F)?(?:[\\u{1F3FB}-\\u{1F3FF}])?(?:\\u200D(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F?)(?:\\uFE0F)?(?:[\\u{1F3FB}-\\u{1F3FF}])?)*)`,
      "gu"
    );
  } catch {
    return null;
  }
})();
const APPLE_EMOJI_CDN = "https://cdn.jsdelivr.net/npm/emoji-datasource-apple@latest/img/apple/64/";

const getEmojiCandidates = (emoji) => {
  const cps = Array.from(emoji).map((ch) => ch.codePointAt(0).toString(16).padStart(4, "0"));
  const list = [cps.join("-")];
  if (cps.includes("fe0f")) {
    list.push(cps.filter((c) => c !== "fe0f").join("-"));
  } else if (cps.length === 1) {
    list.push(`${cps[0]}-fe0f`);
  } else if (cps.length === 2 && cps[1] === "20e3") {
    list.push(`${cps[0]}-fe0f-20e3`);
  }
  return [...new Set(list)];
};

function EmojiImg({ emoji }) {
  const [idx, setIdx] = useState(0);
  const candidates = getEmojiCandidates(emoji);
  if (idx >= candidates.length) return <>{emoji}</>;
  return (
    <img
      src={`${APPLE_EMOJI_CDN}${candidates[idx]}.png`}
      alt={emoji}
      draggable={false}
      loading="lazy"
      decoding="async"
      onError={() => setIdx((i) => i + 1)}
      className="inline-block align-[-0.18em] w-[1.18em] h-[1.18em] mx-[0.04em] pointer-events-none select-text"
    />
  );
}

function EmojiText({ text }) {
  if (!text) return null;
  const str = String(text);
  if (!EMOJI_RE) return <>{str}</>;
  const parts = [];
  let last = 0;
  EMOJI_RE.lastIndex = 0;
  let m;
  while ((m = EMOJI_RE.exec(str)) !== null) {
    if (m.index > last) parts.push(str.slice(last, m.index));
    parts.push(<EmojiImg key={`${m.index}-${m[0]}`} emoji={m[0]} />);
    last = m.index + m[0].length;
  }
  if (last < str.length) parts.push(str.slice(last));
  return <>{parts}</>;
}


/* ===== KOMPONEN UI (TAMPILAN TETAP PERSIS) ===== */
function Banner({ profile, bg, headerBg, set }) {
  const Tag = set ? "label" : "div";
  const upload = (key) =>
    set && (
      <>
        <span className="absolute inset-0 grid place-items-center bg-black/20 text-white">
          <Camera size={18} />
        </span>
        <input
          type="file"
          accept="image/*"
          className="sr-only"
          aria-label={key === "header_url" ? "Ganti header" : "Ganti foto profil"}
          onChange={(e) => readFile(e, (v, file) => set(key, v, file))}
        />
      </>
    );
  const img = (u) => (u ? { backgroundImage: `url(${u})`, backgroundSize: "cover", backgroundPosition: "center" } : {});
  return (
    <div className="relative">
      <Tag
        className={`relative block h-32 ${set ? "cursor-pointer" : ""} focus-within:ring-2`}
        style={{ background: headerBg || bg, ...img(profile.header_url) }}
      >
        {upload("header_url")}
      </Tag>
      <Tag
        className={`absolute left-4 -bottom-10 w-20 h-20 rounded-full overflow-hidden border-4 ${set ? "cursor-pointer" : ""} focus-within:ring-2`}
        style={{ borderColor: bg, background: "#d8cfc9", ...img(profile.avatar_url) }}
      >
        {upload("avatar_url")}
      </Tag>
    </div>
  );
}

function PublicProfile({ profile, style, messages, onSend, owner, onEdit }) {
  const c = palette(style);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [openReplies, setOpenReplies] = useState({});
  const toggleReply = (id) => setOpenReplies((prev) => ({ ...prev, [id]: !prev[id] }));

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    setSendError("");
    try {
      await onSend(text.trim());
      setText("");
      setSent(true);
    } catch {
      setSendError("Gagal mengirim pesan. Coba lagi ya.");
    } finally {
      setSending(false);
    }
  };

  const href = (s) => {
    if (/^https?:\/\//i.test(s.value)) return s.value;
    const u = s.value.replace(/^@/, "");
    const base = {
      Instagram: "instagram.com/",
      X: "x.com/",
      TikTok: "tiktok.com/@",
      Facebook: "facebook.com/",
      YouTube: "youtube.com/@",
      Spotify: "open.spotify.com/user/",
    }[s.platform] || "";
    return "https://" + base + u;
  };

  return (
    <div style={{ background: c.bg, color: c.ink }} className="min-h-full pb-10 text-left">
      <Banner profile={profile} bg={c.bg} />
      <div className="flex justify-end p-3 h-14">
        {owner && (
          <button onClick={onEdit} className="rounded-full border px-5 text-sm font-semibold" style={{ borderColor: c.line }}>
            Edit profile
          </button>
        )}
      </div>
      <div className="px-4 space-y-3 text-sm">
        <div>
          {profile.display_name && (
            <h2 className="text-xl font-bold">
              <EmojiText text={profile.display_name} />
            </h2>
          )}
          {profile.username && <p style={{ color: c.mute }}>@{profile.username}</p>}
        </div>
        {profile.bio.trim() && (
          <p className="whitespace-pre-wrap break-words">
            {profile.bio.split(/(@\w+)/).map((t, i) => (
              <span key={i} style={/^@\w+$/.test(t) ? { color: c.tag } : null}>
                <EmojiText text={t} />
              </span>
            ))}
          </p>
        )}
        {(profile.location.trim() || profile.link.trim() || profile.socials.some((x) => x.value)) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {profile.location.trim() && (
              <span className="flex items-center gap-1 min-w-0 whitespace-pre-wrap break-words" style={{ color: c.mute }}>
                <MapPin size={15} className="shrink-0" />
                <span>
                  <EmojiText text={profile.location} />
                </span>
              </span>
            )}
            {profile.link.trim() && (
              <a
                href={/^https?:\/\//i.test(profile.link) ? profile.link : "https://" + profile.link}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 min-w-0 break-all"
                style={{ color: c.tag }}
              >
                <Link2 size={15} className="shrink-0" />
                {profile.link.replace(/^https?:\/\//i, "")}
              </a>
            )}
            {profile.socials
              .filter((s) => s.value)
              .map((s) => (
                <a key={s.id} href={href(s)} target="_blank" rel="noreferrer" className="flex items-center gap-1" style={{ color: c.accent }}>
                  <Link2 size={14} />
                  {s.platform}
                </a>
              ))}
          </div>
        )}
        <div className="pt-1">
          <textarea
            rows={3}
            maxLength={1000}
            value={text}
            placeholder={style.note_prompt}
            aria-label="Pesan anonim"
            onChange={(e) => {
              setText(e.target.value);
              setSent(false);
              setSendError("");
            }}
            className="block w-full bg-transparent resize-none outline-none border rounded-xl p-3"
            style={{ borderColor: c.line }}
          />
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs" style={{ color: c.mute }}>
              Anonymous · {text.length}/1000
            </span>
            <button
              disabled={!text.trim() || sending}
              onClick={send}
              className="rounded-full px-5 py-1.5 font-semibold disabled:opacity-40"
              style={{ background: c.button, color: lum(c.button) > 140 ? "#1f2328" : "#fff" }}
            >
              {sending ? "..." : "Send"}
            </button>
          </div>
          {sent && (
            <p role="status" className="text-xs mt-2" style={{ color: c.accent }}>
              Terkirim secara privat. Baru tampil kalau sudah dibalas.
            </p>
          )}
          {sendError && (
            <p role="alert" className="text-xs mt-2 text-red-400">
              {sendError}
            </p>
          )}
        </div>
      </div>
      <div className="mt-6 border-t" style={{ borderColor: c.line }}>
        {messages
          .filter((m) => m.is_replied && m.is_public)
          .map((m) => {
            const isOpen = Boolean(openReplies[m.id]);
            return (
              <article key={m.id} className="border-b p-4 text-sm" style={{ borderColor: c.line }}>
                <div className="flex gap-3">
                  <span className="w-8 h-8 shrink-0 rounded-full border grid place-items-center" style={{ borderColor: c.line, color: c.mute }}>
                    ?
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs" style={{ color: c.mute }}>
                      Anonymous
                    </p>
                    <p className="whitespace-pre-wrap break-words mt-0.5">
                      <EmojiText text={m.text} />
                    </p>
                  </div>
                </div>
                <div className="pl-11 mt-2.5">
                  <button
                    type="button"
                    onClick={() => toggleReply(m.id)}
                    aria-expanded={isOpen}
                    className="inline-flex items-center gap-2 text-xs font-medium hover:opacity-80 transition-opacity"
                    style={{ color: c.mute }}
                  >
                    <span className="w-5 h-px inline-block" style={{ background: c.line }} />
                    <span>{isOpen ? "Sembunyikan balasan" : `Lihat balasan ${profile.username ? "@" + profile.username : ""}`.trim()}</span>
                  </button>
                  {isOpen && (
                    <div className="mt-3 pl-3 border-l-2 flex gap-2.5" style={{ borderColor: c.line }}>
                      <span
                        className="w-7 h-7 shrink-0 rounded-full bg-cover mt-0.5"
                        style={{ background: profile.avatar_url ? `center/cover url(${profile.avatar_url})` : "#d8cfc9" }}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs" style={{ color: c.mute }}>
                          {profile.username ? "@" + profile.username : "pemilik"}
                          {m.replied_at ? ` · ${m.replied_at}` : ""}
                        </p>
                        <p className="whitespace-pre-wrap break-words mt-0.5">
                          <EmojiText text={m.reply_text} />
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
      </div>
    </div>
  );
}

function MessageRow({ m, update, remove }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(m.reply_text);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const publish = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    try {
      await update(m.id, {
        reply_text: draft.trim(),
        is_replied: true,
        is_public: true,
        needs_review: false,
        replied_at_raw: m.replied_at_raw || new Date().toISOString(),
        replied_at: m.replied_at || formatDate(new Date().toISOString()),
      });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-4 border-b border-gray-200 space-y-2">
      <p className="text-xs text-gray-400">{m.needs_review ? "Ditahan" : m.is_public ? "● Public" : "○ Private"}</p>
      <p className="text-sm whitespace-pre-wrap break-words"><EmojiText text={m.text} /></p>
      {m.is_replied && !open && <p className="text-sm text-gray-500 border-l pl-3 whitespace-pre-wrap break-words"><EmojiText text={m.reply_text} /></p>}
      {open && <textarea autoFocus aria-label="Balasan" value={draft} onChange={(e) => setDraft(e.target.value)} className={field} />}
      <div className="flex gap-4">
        {m.needs_review ? (
          <button className={soft} disabled={busy} onClick={() => update(m.id, { needs_review: false })}>
            Approve
          </button>
        ) : open ? (
          <>
            <button className={soft + " font-semibold"} disabled={!draft.trim() || busy} onClick={publish}>
              {busy ? "Menyimpan..." : "Publish reply"}
            </button>
            <button className={soft} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button
            className={soft}
            onClick={() => {
              setDraft(m.reply_text);
              setOpen(true);
            }}
          >
            {m.is_replied ? "Edit reply" : "Reply"}
          </button>
        )}
        <button
          className={confirm ? "text-sm text-red-400" : danger}
          onBlur={() => setConfirm(false)}
          onClick={() => (confirm ? remove(m.id) : setConfirm(true))}
        >
          {confirm ? "Yakin hapus?" : "Delete"}
        </button>
      </div>
    </li>
  );
}

const Tabs = ({ items, value, onChange }) => (
  <div className="flex gap-6 border-b border-gray-200">
    {items.map(([k, label]) => (
      <button
        key={k}
        onClick={() => onChange(k)}
        aria-pressed={value === k}
        className={"py-3 -mb-px text-sm border-b-2 " + (value === k ? "border-gray-900 font-semibold" : "border-transparent text-gray-500")}
      >
        {label}
      </button>
    ))}
  </div>
);

/* ===== PREVIEW LINK (gambar 1200x630 untuk Facebook dll) ===== */
const shareTitle = (p) => (p.display_name.trim() ? `${p.display_name.trim()} (@${p.username})` : `@${p.username}`);
const loadImg = (src) =>
  new Promise((done) => {
    if (!src) return done(null);
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => done(i);
    i.onerror = () => done(null);
    i.src = src;
  });
const cover = (g, img, x, y, w, h) => {
  const k = Math.max(w / img.width, h / img.height),
    sw = w / k,
    sh = h / k;
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
};
const fit = (g, t, max) => {
  if (g.measureText(t).width <= max) return t;
  const a = Array.from(t);
  while (a.length && g.measureText(a.join("") + "…").width > max) a.pop();
  return a.join("") + "…";
};
const PIN = "M20 10c0 5-5.5 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.5 20.2 4 15 4 10a8 8 0 0 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0";
const CHAIN = "M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 1 1 0 10h-2M8 12h8";
const wrap = (g, text, max) =>
  text
    .split("\n")
    .flatMap((row) => {
      const out = [""];
      for (const word of row.split(" ")) {
        const next = out[out.length - 1] ? out[out.length - 1] + " " + word : word;
        if (out[out.length - 1] && g.measureText(next).width > max) out.push(word);
        else out[out.length - 1] = next;
      }
      return out;
    })
    .filter((l) => l.trim());

async function makeShareImage(profile, style) {
  const c = palette(style);
  const font = (size, weight = 400) => `${weight} ${size}px 'Plus Jakarta Sans', sans-serif`;
  const [head, face] = await Promise.all([loadImg(profile.header_url), loadImg(profile.avatar_url)]);
  await Promise.all([400, 700].map((w) => document.fonts.load(font(32, w)))).catch(() => {});
  const cv = document.createElement("canvas");
  cv.width = 1200;
  cv.height = 630;
  const g = cv.getContext("2d");
  g.font = font(30);
  let bio = wrap(g, profile.bio, 1088);
  if (bio.length > 2) bio = [bio[0], bio[1] + "…"];
  const name = profile.display_name.trim();
  const place = profile.location.replace(/\s+/g, " ").trim();
  const link = profile.link.replace(/^https?:\/\//i, "");
  const meta = [place && [PIN, place, c.mute], link && [CHAIN, link, c.tag]].filter(Boolean);
  const rows = [
    name && { text: name, size: 44, weight: 700, color: c.ink, lh: 56 },
    profile.username && { text: "@" + profile.username, size: 30, color: c.mute, lh: 40 },
    ...bio.map((text, i) => ({ text, size: 30, color: c.ink, lh: 42, gap: i ? 0 : 14 })),
    meta.length && { meta, lh: 34, gap: 16 },
  ].filter(Boolean);
  const total = rows.reduce((n, r) => n + r.lh + (r.gap || 0), 0);
  const h = Math.max(160, 630 - 36 - total - 135);

  g.fillStyle = c.bg;
  g.fillRect(0, 0, 1200, 630);
  if (head) cover(g, head, 0, 0, 1200, h);
  const circle = () => {
    g.beginPath();
    g.arc(171, h, 115, 0, Math.PI * 2);
  };
  g.save();
  circle();
  g.clip();
  g.fillStyle = "#d8cfc9";
  g.fillRect(56, h - 115, 230, 230);
  if (face) cover(g, face, 56, h - 115, 230, 230);
  g.restore();
  circle();
  g.lineWidth = 10;
  g.strokeStyle = c.bg;
  g.stroke();

  g.textBaseline = "top";
  let y = h + 135;
  rows.forEach((r) => {
    y += r.gap || 0;
    if (r.meta) {
      g.font = font(28);
      let x = 56;
      r.meta.forEach(([d, text, color]) => {
        g.save();
        g.translate(x, y);
        g.scale(1.25, 1.25);
        g.lineWidth = 2;
        g.lineCap = "round";
        g.strokeStyle = color;
        g.stroke(new Path2D(d));
        g.restore();
        const t = fit(g, text, r.meta.length > 1 ? 480 : 1040);
        g.fillStyle = color;
        g.fillText(t, x + 40, y);
        x += 76 + g.measureText(t).width;
      });
    } else {
      g.font = font(r.size, r.weight);
      g.fillStyle = r.color;
      g.fillText(fit(g, r.text, 1088), 56, y);
    }
    y += r.lh;
  });
  return cv.toDataURL("image/jpeg", 0.9);
}

function SharePreview({ profile, style }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let on = true;
    makeShareImage(profile, style).then((u) => on && setSrc(u));
    return () => {
      on = false;
    };
  }, [profile, style]);
  return (
    <div className="mt-6 pt-6 border-t border-gray-200">
      <h3 className="text-sm font-semibold mb-2">Tampilan saat dibagikan</h3>
      <div className="rounded-xl border border-gray-200 overflow-hidden">
        {src && <img src={src} alt="Preview link" className="block w-full" />}
        <div className="bg-gray-50 border-t border-gray-200 px-3 py-2.5">
          <p className="text-xs text-gray-500">HEARTALK.WEB.ID</p>
          <p className="text-sm font-bold truncate">
            {profile.username ? <EmojiText text={shareTitle(profile)} /> : "Isi username dulu"}
          </p>
          {profile.username && (
            <p className="text-sm text-gray-500 truncate">
              <EmojiText text={profile.bio.trim() || "Kirim pesan anonim ke @" + profile.username} />
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ===== TAMPILAN PEMBUKA ===== */
function Landing({ onStart }) {
  return (
    <main className="w-full max-w-sm mx-auto min-h-screen px-6 py-12 flex flex-col justify-between">
      <p className="font-bold">heartalk</p>
      <div className="my-auto py-12">
        <p className="text-base leading-relaxed text-gray-800 whitespace-pre-wrap">
          platform anon gemes buatan orang gemes (aku jedidiah) langsung daftar aja yaaa, guys! sisanya ulik-ulik sendiri ehehehe. :3
        </p>
      </div>
      <div className="pt-6">
        <button
          onClick={onStart}
          className="w-full rounded-full bg-gray-900 text-white py-3 text-sm font-semibold"
        >
          Daftar / Masuk sekarang
        </button>
      </div>
    </main>
  );
}

/* ===== HALAMAN LOGIN / DAFTAR / KODE VERIFIKASI ===== */
function Auth({ initialMode = "login", recoveryActive = false, onClearRecovery, onBack }) {
  const [mode, setMode] = useState(recoveryActive ? "newpass" : initialMode); // login | register | verify | forgot | reset | newpass
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (recoveryActive) setMode("newpass");
  }, [recoveryActive]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const switchMode = (next) => {
    setMode(next);
    setError("");
    setInfo("");
  };

  const translateErr = (msg = "") => {
    const m = msg.toLowerCase();
    if (m.includes("invalid login credentials")) return "Email atau kata sandi salah.";
    if (m.includes("email not confirmed")) return "Email belum diverifikasi. Masukkan kode yang dikirim ke email kamu.";
    if (m.includes("already registered") || m.includes("already exists")) return "Email ini sudah terdaftar. Silakan masuk saja.";
    if (m.includes("token has expired") || m.includes("invalid") || m.includes("otp")) return "Kode verifikasi salah atau sudah kedaluwarsa.";
    if (m.includes("rate limit")) return "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.";
    if (m.includes("invalid username")) return "Username harus 3–24 karakter (huruf kecil, angka, atau _).";
    return msg || "Terjadi kesalahan. Coba lagi ya.";
  };

  const handleLogin = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Tulis email yang lengkap, contoh: nama@email.com");
    if (!password) return setError("Masukkan kata sandi kamu.");
    setLoading(true);
    setError("");
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoading(false);
    if (err) {
      if (err.message?.toLowerCase().includes("email not confirmed")) {
        setInfo("Email kamu belum diverifikasi. Masukkan kode dari email atau kirim ulang.");
        setMode("verify");
        return;
      }
      setError(translateErr(err.message));
    }
  };

  const handleRegister = async () => {
    const cleanHandle = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
      return setError("Username harus 3–24 karakter (huruf kecil, angka, atau _).");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return setError("Tulis email yang lengkap, contoh: nama@email.com");
    }
    if (password.length < 8) {
      return setError("Kata sandi minimal 8 karakter.");
    }
    setLoading(true);
    setError("");

    const { data: existing } = await supabase.from("profiles").select("id").eq("handle", cleanHandle).maybeSingle();
    if (existing) {
      setLoading(false);
      return setError(`Username @${cleanHandle} sudah dipakai. Coba yang lain.`);
    }

    const { data, error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { handle: cleanHandle } },
    });
    setLoading(false);
    if (err) return setError(translateErr(err.message));
    if (!data.session) {
      setInfo(`Kode verifikasi sudah dikirim ke ${email.trim()}. Cek inbox atau folder spam.`);
      setCooldown(60);
      setMode("verify");
    }
  };

  const handleVerify = async () => {
    const token = code.replace(/\s+/g, "");
    if (token.length < 6) return setError("Masukkan kode verifikasi dari email.");
    setLoading(true);
    setError("");
    const { error: err } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token,
      type: "signup",
    });
    setLoading(false);
    if (err) setError(translateErr(err.message));
  };

  const handleResend = async () => {
    if (cooldown > 0 || loading) return;
    setLoading(true);
    setError("");
    const { error: err } = await supabase.auth.resend({ type: "signup", email: email.trim() });
    setLoading(false);
    if (err) return setError(translateErr(err.message));
    setInfo("Kode baru sudah dikirim ke email kamu.");
    setCooldown(60);
  };

  const handleForgot = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Tulis email akun kamu.");
    setLoading(true);
    setError("");
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (err) return setError(translateErr(err.message));
    setInfo(`Kode reset kata sandi sudah dikirim ke ${email.trim()}.`);
    setCooldown(60);
    setMode("reset");
  };

  const handleReset = async () => {
    const token = code.replace(/\s+/g, "");
    if (token.length < 6) return setError("Masukkan kode dari email kamu.");
    if (password.length < 8) return setError("Kata sandi baru minimal 8 karakter.");
    setLoading(true);
    setError("");
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token,
      type: "recovery",
    });
    if (verifyErr) {
      setLoading(false);
      return setError(translateErr(verifyErr.message));
    }
    const { error: updErr } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updErr) return setError(translateErr(updErr.message));
    onClearRecovery?.();
  };

  const handleUpdateNewPassword = async () => {
    if (password.length < 8) return setError("Kata sandi baru minimal 8 karakter.");
    setLoading(true);
    setError("");
    const { error: updErr } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updErr) return setError(translateErr(updErr.message));
    onClearRecovery?.();
  };

  const submit = () => {
    if (loading) return;
    if (mode === "login") handleLogin();
    else if (mode === "register") handleRegister();
    else if (mode === "verify") handleVerify();
    else if (mode === "forgot") handleForgot();
    else if (mode === "reset") handleReset();
    else if (mode === "newpass") handleUpdateNewPassword();
  };

  const enter = (e) => e.key === "Enter" && submit();

  return (
    <main className="w-full max-w-sm mx-auto px-6 pt-24 pb-16">
      <button type="button" onClick={() => onBack?.()} className="font-bold text-left">heartalk</button>

      {mode === "login" && (
        <>
          <h1 className="text-2xl font-bold mt-10">Masuk</h1>
          <p className="text-sm text-gray-500 mt-1 mb-6">Lanjut kelola profil dan inbox kamu.</p>
          <input
            type="email"
            autoComplete="email"
            aria-label="Email"
            placeholder="Email"
            className={field}
            value={email}
            onKeyDown={enter}
            onChange={(e) => {
              setEmail(e.target.value);
              setError("");
            }}
          />
          <div className="flex items-center gap-3">
            <input
              type={show ? "text" : "password"}
              autoComplete="current-password"
              aria-label="Kata sandi"
              placeholder="Kata sandi"
              className={field}
              value={password}
              onKeyDown={enter}
              onChange={(e) => {
                setPassword(e.target.value);
                setError("");
              }}
            />
            <button type="button" className={soft} onClick={() => setShow(!show)}>
              {show ? "Sembunyikan" : "Lihat"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-500 mt-2">
              {error}
            </p>
          )}
          <button onClick={submit} disabled={loading} className="w-full mt-6 rounded-full bg-gray-900 text-white py-3 text-sm font-semibold disabled:opacity-40">
            {loading ? "Memproses..." : "Masuk"}
          </button>
          <div className="mt-6 flex items-center justify-between">
            <button type="button" className={soft} onClick={() => switchMode("forgot")}>
              Lupa kata sandi?
            </button>
            <button type="button" className={soft + " font-semibold text-gray-900"} onClick={() => switchMode("register")}>
              Buat akun
            </button>
          </div>
        </>
      )}

      {mode === "register" && (
        <>
          <h1 className="text-2xl font-bold mt-10">Buat akun</h1>
          <p className="text-sm text-gray-500 mt-1 mb-6">Email kamu tidak ditampilkan di profil.</p>
          <label className="flex items-center border-b border-gray-200 text-sm focus-within:border-gray-900">
            <span className="text-gray-400">heartalk.web.id/</span>
            <input
              className="flex-1 min-w-0 py-3 outline-none bg-transparent"
              aria-label="Username"
              placeholder="username"
              maxLength={24}
              value={username}
              onKeyDown={enter}
              onChange={(e) => {
                setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""));
                setError("");
              }}
            />
          </label>
          <input
            type="email"
            autoComplete="email"
            aria-label="Email"
            placeholder="Email"
            className={field}
            value={email}
            onKeyDown={enter}
            onChange={(e) => {
              setEmail(e.target.value);
              setError("");
            }}
          />
          <div className="flex items-center gap-3">
            <input
              type={show ? "text" : "password"}
              autoComplete="new-password"
              aria-label="Kata sandi"
              placeholder="Kata sandi (min. 8 karakter)"
              className={field}
              value={password}
              onKeyDown={enter}
              onChange={(e) => {
                setPassword(e.target.value);
                setError("");
              }}
            />
            <button type="button" className={soft} onClick={() => setShow(!show)}>
              {show ? "Sembunyikan" : "Lihat"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-500 mt-2">
              {error}
            </p>
          )}
          <button onClick={submit} disabled={loading} className="w-full mt-6 rounded-full bg-gray-900 text-white py-3 text-sm font-semibold disabled:opacity-40">
            {loading ? "Memproses..." : "Daftar"}
          </button>
          <p className="mt-6 text-sm text-gray-500">
            Sudah punya akun?{" "}
            <button type="button" className="text-gray-900 font-semibold" onClick={() => switchMode("login")}>
              Masuk
            </button>
          </p>
        </>
      )}

      {mode === "verify" && (
        <>
          <h1 className="text-2xl font-bold mt-10">Masukkan kode</h1>
          <p className="text-sm text-gray-500 mt-1 mb-6">{info || `Kami kirim kode verifikasi ke ${email}.`}</p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="Kode verifikasi"
            placeholder="Kode verifikasi"
            className={field + " tracking-widest"}
            value={code}
            onKeyDown={enter}
            onChange={(e) => {
              setCode(e.target.value.replace(/[^0-9]/g, ""));
              setError("");
            }}
          />
          {error && (
            <p role="alert" className="text-xs text-red-500 mt-2">
              {error}
            </p>
          )}
          <button onClick={submit} disabled={loading} className="w-full mt-6 rounded-full bg-gray-900 text-white py-3 text-sm font-semibold disabled:opacity-40">
            {loading ? "Memverifikasi..." : "Verifikasi"}
          </button>
          <div className="mt-6 flex items-center justify-between">
            <button type="button" className={soft} disabled={cooldown > 0 || loading} onClick={handleResend}>
              {cooldown > 0 ? `Kirim ulang (${cooldown}d)` : "Kirim ulang kode"}
            </button>
            <button type="button" className={soft} onClick={() => switchMode("login")}>
              Kembali
            </button>
          </div>
        </>
      )}

      {mode === "forgot" && (
        <>
          <h1 className="text-2xl font-bold mt-10">Reset kata sandi</h1>
          <p className="text-sm text-gray-500 mt-1 mb-6">Masukkan email akun kamu untuk terima kode reset.</p>
          <input
            type="email"
            autoComplete="email"
            aria-label="Email"
            placeholder="Email"
            className={field}
            value={email}
            onKeyDown={enter}
            onChange={(e) => {
              setEmail(e.target.value);
              setError("");
            }}
          />
          {error && (
            <p role="alert" className="text-xs text-red-500 mt-2">
              {error}
            </p>
          )}
          <button onClick={submit} disabled={loading} className="w-full mt-6 rounded-full bg-gray-900 text-white py-3 text-sm font-semibold disabled:opacity-40">
            {loading ? "Mengirim..." : "Kirim kode"}
          </button>
          <button type="button" className={soft + " mt-6 block"} onClick={() => switchMode("login")}>
            Kembali ke masuk
          </button>
        </>
      )}

      {mode === "reset" && (
        <>
          <h1 className="text-2xl font-bold mt-10">Kata sandi baru</h1>
          <p className="text-sm text-gray-500 mt-1 mb-6">{info || `Masukkan kode yang dikirim ke ${email}.`}</p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="Kode reset"
            placeholder="Kode dari email"
            className={field + " tracking-widest"}
            value={code}
            onKeyDown={enter}
            onChange={(e) => {
              setCode(e.target.value.replace(/[^0-9]/g, ""));
              setError("");
            }}
          />
          <div className="flex items-center gap-3">
            <input
              type={show ? "text" : "password"}
              autoComplete="new-password"
              aria-label="Kata sandi baru"
              placeholder="Kata sandi baru (min. 8 karakter)"
              className={field}
              value={password}
              onKeyDown={enter}
              onChange={(e) => {
                setPassword(e.target.value);
                setError("");
              }}
            />
            <button type="button" className={soft} onClick={() => setShow(!show)}>
              {show ? "Sembunyikan" : "Lihat"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-500 mt-2">
              {error}
            </p>
          )}
          <button onClick={submit} disabled={loading} className="w-full mt-6 rounded-full bg-gray-900 text-white py-3 text-sm font-semibold disabled:opacity-40">
            {loading ? "Menyimpan..." : "Simpan kata sandi"}
          </button>
          <button type="button" className={soft + " mt-6 block"} onClick={() => switchMode("login")}>
            Kembali ke masuk
          </button>
        </>
      )}

      {mode === "newpass" && (
        <>
          <h1 className="text-2xl font-bold mt-10">Kata sandi baru</h1>
          <p className="text-sm text-gray-500 mt-1 mb-6">Buat kata sandi baru untuk akun kamu.</p>
          <div className="flex items-center gap-3">
            <input
              type={show ? "text" : "password"}
              autoComplete="new-password"
              aria-label="Kata sandi baru"
              placeholder="Kata sandi baru (min. 8 karakter)"
              className={field}
              value={password}
              onKeyDown={enter}
              onChange={(e) => {
                setPassword(e.target.value);
                setError("");
              }}
            />
            <button type="button" className={soft} onClick={() => setShow(!show)}>
              {show ? "Sembunyikan" : "Lihat"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-500 mt-2">
              {error}
            </p>
          )}
          <button onClick={submit} disabled={loading} className="w-full mt-6 rounded-full bg-gray-900 text-white py-3 text-sm font-semibold disabled:opacity-40">
            {loading ? "Menyimpan..." : "Simpan kata sandi"}
          </button>
        </>
      )}
    </main>
  );
}

/* ===== MODAL SEARCH AKUN ===== */
function SearchModal({ onClose, onSelect }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const clean = q.trim().replace(/^@/, "");
    if (!clean) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .or(`handle.ilike.%${clean}%,display_name.ilike.%${clean}%`)
        .limit(12);
      setResults(data || []);
      setLoading(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  return (
    <div className="fixed inset-0 z-40 bg-white/95 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="max-w-md mx-auto pt-4">
        <div className="flex items-center gap-3 border-b border-gray-200 pb-2">
          <Search size={18} className="text-gray-400 shrink-0" />
          <input
            autoFocus
            className="flex-1 bg-transparent py-2 text-sm outline-none"
            placeholder="Cari @username atau nama…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button aria-label="Tutup" className={soft} onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {loading && <p className="py-6 text-xs text-gray-400">Mencari…</p>}
        {!loading && q.trim() && !results.length && <p className="py-6 text-sm text-gray-400">Akun tidak ditemukan.</p>}
        <ul className="divide-y divide-gray-100 mt-2">
          {results.map((u) => (
            <li key={u.id}>
              <button
                onClick={() => {
                  onSelect(u.handle);
                  onClose();
                }}
                className="w-full flex items-center gap-3 py-3 text-left hover:bg-gray-50 px-1 rounded-lg"
              >
                <span
                  className="w-10 h-10 shrink-0 rounded-full bg-cover"
                  style={{ background: u.avatar_url ? `center/cover url(${u.avatar_url})` : "#d8cfc9" }}
                />
                <div className="min-w-0">
                  {u.display_name && <p className="text-sm font-semibold truncate"><EmojiText text={u.display_name} /></p>}
                  <p className="text-xs text-gray-500 truncate">@{u.handle}</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ===== HALAMAN PROFIL PUBLIK BERDASARKAN URL /:handle ===== */
function PublicHandleView({ handle, currentUser, onGoApp }) {
  const [data, setData] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setNotFound(false);
      const { data: row } = await supabase.from("profiles").select("*").ilike("handle", handle).maybeSingle();
      if (!active) return;
      if (!row) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      const mapped = rowToState(row);
      setData({ id: row.id, ...mapped });
      document.title = shareTitle(mapped.profile) + " — heartalk";

      const { data: msgs } = await supabase
        .from("messages")
        .select("*")
        .eq("recipient_id", row.id)
        .not("reply", "is", null)
        .order("replied_at", { ascending: false });
      if (!active) return;
      setMessages((msgs || []).map(rowToMessage));
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [handle]);

  if (loading) {
    return <div className="ht min-h-screen bg-white grid place-items-center text-sm text-gray-400">Memuat…</div>;
  }

  if (notFound || !data) {
    return (
      <div className="ht min-h-screen bg-white text-gray-900 grid place-items-center px-6">
        <div className="text-center space-y-3">
          <p className="font-bold">heartalk</p>
          <p className="text-sm text-gray-500">Profil @{handle} tidak ditemukan.</p>
          <button onClick={onGoApp} className="rounded-full bg-gray-900 text-white px-5 py-2 text-sm font-semibold">
            Buat heartalk sendiri
          </button>
        </div>
      </div>
    );
  }

  const isOwner = Boolean(currentUser && currentUser.id === data.id);
  const c = palette(data.style);

  const sendToUser = async (text) => {
    const needsReview = /https?:|bit\.ly/i.test(text);
    const { error } = await supabase.from("messages").insert({
      recipient_id: data.id,
      body: text,
      needs_review: needsReview,
    });
    if (error) throw error;
  };

  return (
    <div className="ht min-h-screen" style={{ background: c.bg }}>
      <div className="max-w-lg mx-auto">
        <PublicProfile profile={data.profile} style={data.style} messages={messages} onSend={sendToUser} owner={isOwner} onEdit={onGoApp} />
        <div className="px-4 pb-8 text-center">
          <button onClick={onGoApp} className="text-xs opacity-60 hover:opacity-100" style={{ color: c.mute }}>
            {isOwner ? "Kembali ke editor" : "heartalk · buat link kamu sendiri"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ===== APLIKASI UTAMA ===== */
export default function Heartalk() {
  const [route, setRoute] = useState(getPathRoute);
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);

  const [profile, setProfile] = useState(initialProfile);
  const [style, setStyle] = useState(initialStyle);
  const [saved, setSaved] = useState({ profile: initialProfile, style: initialStyle });
  const [messages, setMessages] = useState([]);
  const [loadingUser, setLoadingUser] = useState(false);
  const [saving, setSaving] = useState(false);

  const [tab, setTab] = useState("profile");
  const [sub, setSub] = useState("inbox");
  const [view, setView] = useState("editor");
  const [preview, setPreview] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [toast, setToast] = useState("");

  const pendingFiles = useRef({ avatar_url: null, header_url: null });

  const navigate = useCallback((path) => {
    window.history.pushState({}, "", path);
    setRoute(getPathRoute());
    setView("editor");
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(getPathRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data }) => {
        setSession(data?.session || null);
        setAuthReady(true);
      })
      .catch(() => {
        setAuthReady(true);
      });
    const { data: subAuth } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (event === "PASSWORD_RECOVERY") setRecoveryMode(true);
    });
    return () => subAuth.subscription.unsubscribe();
  }, []);

  const loadOwnerData = useCallback(async (userId) => {
    setLoadingUser(true);
    try {
      const [{ data: profRow }, { data: msgRows }] = await Promise.all([
        supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
        supabase.from("messages").select("*").eq("recipient_id", userId).order("created_at", { ascending: false }),
      ]);
      const mapped = rowToState(profRow);
      setProfile(mapped.profile);
      setStyle(mapped.style);
      setSaved(mapped);
      setMessages((msgRows || []).map(rowToMessage));
      pendingFiles.current = { avatar_url: null, header_url: null };
    } finally {
      setLoadingUser(false);
    }
  }, []);

  useEffect(() => {
    if (session?.user?.id) {
      loadOwnerData(session.user.id);
    } else {
      setProfile(initialProfile);
      setStyle(initialStyle);
      setSaved({ profile: initialProfile, style: initialStyle });
      setMessages([]);
    }
  }, [session?.user?.id, loadOwnerData]);

  const setP = (k, v, file) => {
    if (file && (k === "avatar_url" || k === "header_url")) {
      pendingFiles.current[k] = file;
    }
    setProfile((p) => ({ ...p, [k]: v }));
  };
  const setS = (k, v) => setStyle((s) => ({ ...s, [k]: v }));
  const dirty = JSON.stringify({ profile, style }) !== JSON.stringify(saved);

  const notify = (t) => {
    setToast(t);
    setTimeout(() => setToast(""), 2400);
  };

  const saveChanges = async () => {
    if (!session?.user?.id || saving) return;
    const cleanHandle = profile.username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
      setTab("profile");
      return notify("Username harus 3–24 huruf/angka/_");
    }

    setSaving(true);
    try {
      const uid = session.user.id;
      let avatarUrl = profile.avatar_url;
      let headerUrl = profile.header_url;

      if (pendingFiles.current.avatar_url) {
        const blob = await compressImage(pendingFiles.current.avatar_url, 512, 512, 0.84);
        avatarUrl = await uploadUserMedia(uid, "avatar.jpg", blob);
        pendingFiles.current.avatar_url = null;
      }
      if (pendingFiles.current.header_url) {
        const blob = await compressImage(pendingFiles.current.header_url, 1440, 720, 0.84);
        headerUrl = await uploadUserMedia(uid, "banner.jpg", blob);
        pendingFiles.current.header_url = null;
      }

      const nextProfile = { ...profile, username: cleanHandle, avatar_url: avatarUrl, header_url: headerUrl };

      let shareUrl = null;
      try {
        const shareDataUrl = await makeShareImage(nextProfile, style);
        const shareBlob = dataUrlToBlob(shareDataUrl);
        shareUrl = await uploadUserMedia(uid, "share.jpg", shareBlob);
      } catch {
        // lanjut simpan profil walau generate share image gagal
      }

      const socialsPayload = nextProfile.socials
        .filter((s) => s.value.trim())
        .map((s) => ({
          id: s.id,
          platform: s.platform,
          label: s.platform,
          value: s.value.trim(),
          url: s.value.trim(),
        }));

      const payload = {
        id: uid,
        handle: cleanHandle,
        display_name: nextProfile.display_name.trim(),
        bio: nextProfile.bio,
        location: nextProfile.location,
        link: nextProfile.link.trim(),
        avatar_url: avatarUrl || null,
        banner_url: headerUrl || null,
        social_links: socialsPayload,
        appearance_mode: style.theme_mode,
        background_color: style.light_bg,
        accent_color: style.light_accent,
        button_color: style.light_button,
        bio_mention_color: style.light_tag,
        dark_background_color: style.dark_bg,
        dark_accent_color: style.dark_accent,
        dark_button_color: style.dark_button,
        dark_bio_mention_color: style.dark_tag,
        note_heading: style.note_prompt,
        ...(shareUrl ? { share_image_url: shareUrl } : {}),
      };

      const { error } = await supabase.from("profiles").upsert(payload, { onConflict: "id" });
      if (error) {
        if (error.code === "23505") {
          setTab("profile");
          notify(`Username @${cleanHandle} sudah dipakai`);
        } else {
          notify("Gagal menyimpan perubahan");
        }
        return;
      }

      setProfile(nextProfile);
      setSaved({ profile: nextProfile, style });
      notify("Changes saved");
    } catch {
      notify("Gagal upload gambar / menyimpan");
    } finally {
      setSaving(false);
    }
  };

  const updateMsg = async (id, patch) => {
    const dbPatch = {};
    if ("reply_text" in patch) {
      dbPatch.reply = patch.reply_text;
      dbPatch.replied_at = patch.replied_at_raw || new Date().toISOString();
      dbPatch.is_read = true;
    }
    if ("needs_review" in patch) {
      dbPatch.needs_review = patch.needs_review;
    }
    const { error } = await supabase.from("messages").update(dbPatch).eq("id", id);
    if (error) return notify("Gagal memperbarui pesan");
    setMessages((l) => l.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const removeMsg = async (id) => {
    const { error } = await supabase.from("messages").delete().eq("id", id);
    if (error) return notify("Gagal menghapus pesan");
    setMessages((l) => l.filter((m) => m.id !== id));
  };

  const onSendSelf = async (text) => {
    if (!session?.user?.id) return;
    const needsReview = /https?:|bit\.ly/i.test(text);
    const { error } = await supabase.from("messages").insert({
      recipient_id: session.user.id,
      body: text,
      needs_review: needsReview,
    });
    if (error) throw error;
    const { data: msgRows } = await supabase
      .from("messages")
      .select("*")
      .eq("recipient_id", session.user.id)
      .order("created_at", { ascending: false });
    if (msgRows) setMessages(msgRows.map(rowToMessage));
  };

  const share = async () => {
    if (!saved.profile.username) {
      setTab("profile");
      return notify("Isi username lalu simpan dulu");
    }
    const url = "https://heartalk.web.id/" + saved.profile.username;
    try {
      await navigator.clipboard.writeText(url);
      notify("Link disalin");
    } catch {
      notify("heartalk.web.id/" + saved.profile.username);
    }
  };

  const logout = async () => {
    await supabase.auth.signOut();
    navigate("/");
  };

  // Jika sedang membuka URL profil publik /username
  if (route.type === "profile") {
    return <PublicHandleView handle={route.handle} currentUser={session?.user} onGoApp={() => navigate("/")} />;
  }

  if (!authReady) {
    return <div className="ht min-h-screen bg-white grid place-items-center text-sm text-gray-400">Memuat…</div>;
  }

  if (!session || recoveryMode) {
    const directAuth = recoveryMode || showAuth || route.page === "login" || route.page === "register" || route.page === "reset-password";
    if (!directAuth) {
      return (
        <div className="ht min-h-screen bg-white text-gray-900">
          <Landing onStart={() => setShowAuth(true)} />
        </div>
      );
    }
    return (
      <div className="ht min-h-screen bg-white text-gray-900">
        <Auth
          initialMode={route.page === "login" ? "login" : "register"}
          recoveryActive={recoveryMode}
          onBack={() => {
            setShowAuth(false);
            navigate("/");
          }}
          onClearRecovery={() => {
            setRecoveryMode(false);
            navigate("/");
          }}
        />
      </div>
    );
  }

  const toggle = (
    <div className="flex gap-4" role="group" aria-label="Theme mode">
      {["light", "dark"].map((m) => (
        <button
          key={m}
          onClick={() => setS("theme_mode", m)}
          aria-pressed={style.theme_mode === m}
          className={"text-sm py-1 border-b-2 " + (style.theme_mode === m ? "border-gray-900 font-semibold" : "border-transparent text-gray-500")}
        >
          {m === "light" ? "Light Mode" : "Dark Mode"}
        </button>
      ))}
    </div>
  );

  const phone = (
    <div className="mx-auto w-full max-w-xs">
      <div className="flex justify-center mb-3">{toggle}</div>
      <div className="rounded-3xl border border-gray-300 overflow-hidden">
        <div className="overflow-y-auto" style={{ height: "68vh" }}>
          <PublicProfile
            profile={profile}
            style={style}
            messages={messages}
            onSend={onSendSelf}
            owner
            onEdit={() => {
              setTab("profile");
              setPreview(false);
            }}
          />
        </div>
      </div>
    </div>
  );

  if (view === "public") {
    return (
      <div className="ht min-h-screen" style={{ background: palette(saved.style).bg }}>
        <div className="max-w-lg mx-auto">
          <PublicProfile profile={saved.profile} style={saved.style} messages={messages} onSend={onSendSelf} />
        </div>
        <button
          onClick={() => setView("editor")}
          className="fixed bottom-4 left-4 rounded-full bg-white text-gray-900 border px-4 py-2 text-sm"
        >
          Kembali ke editor
        </button>
      </div>
    );
  }

  const inbox = messages.filter((m) => !m.needs_review);
  const review = messages.filter((m) => m.needs_review);
  const list = sub === "inbox" ? inbox : review;

  return (
    <div className="ht min-h-screen bg-white text-gray-900">
      <header className="sticky top-0 z-20 bg-white border-b border-gray-200">
        <div className="max-w-5xl mx-auto flex items-center gap-4 px-4 h-14">
          <span className="font-bold mr-auto">heartalk</span>
          <button aria-label="Search" onClick={() => setSearchOpen(true)}>
            <Search size={18} />
          </button>
          <button aria-label="Share" onClick={share}>
            <Share size={18} />
          </button>
          <button aria-label="View" onClick={() => setView("public")}>
            <Eye size={18} />
          </button>
        </div>
        <div className="max-w-5xl mx-auto flex items-center justify-between px-4 pb-2 text-xs text-gray-500">
          <span>
            Public theme: {saved.style.theme_mode === "dark" ? "Dark" : "Light"}
            {dirty && " (ada perubahan)"}
          </span>
          {dirty && (
            <button
              onClick={saveChanges}
              disabled={saving}
              className="rounded-full bg-gray-900 text-white px-4 py-1.5 font-semibold disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 pb-28 md:grid md:grid-cols-2 md:gap-12">
        <section className="min-w-0">
          <Tabs items={[["profile", "Profile"], ["style", "Style"], ["inbox", "Inbox"]]} value={tab} onChange={setTab} />

          {loadingUser ? (
            <p className="py-10 text-sm text-gray-400">Memuat profil…</p>
          ) : (
            <>
              {tab === "profile" && (
                <div className="py-4 space-y-3">
                  <input
                    className={field}
                    aria-label="Display name"
                    placeholder="Display name"
                    value={profile.display_name}
                    onChange={(e) => setP("display_name", e.target.value)}
                  />
                  <label className="flex items-center border-b border-gray-200 text-sm">
                    <span className="text-gray-400">heartalk.web.id/</span>
                    <input
                      className="flex-1 min-w-0 py-3 outline-none"
                      aria-label="Username"
                      maxLength={24}
                      value={profile.username}
                      onChange={(e) => setP("username", e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                    />
                  </label>
                  <textarea
                    className={field}
                    rows={3}
                    aria-label="Bio"
                    placeholder="Bio"
                    value={profile.bio}
                    onChange={(e) => setP("bio", e.target.value)}
                  />
                  <textarea
                    className={field}
                    rows={2}
                    aria-label="Lokasi"
                    placeholder="Lokasi (bebas, boleh beberapa baris)"
                    value={profile.location}
                    onChange={(e) => setP("location", e.target.value)}
                  />
                  <input
                    className={field}
                    aria-label="Link"
                    placeholder="Link, contoh: namakamu.carrd.co"
                    value={profile.link}
                    onChange={(e) => setP("link", e.target.value.trim())}
                  />
                  <h3 className="pt-4 text-sm font-semibold">Social links</h3>
                  {profile.socials.map((s) => {
                    const edit = (k, v) => setP("socials", profile.socials.map((x) => (x.id === s.id ? { ...x, [k]: v } : x)));
                    const opts = platforms.includes(s.platform) ? platforms : [s.platform, ...platforms];
                    return (
                      <div key={s.id} className="flex items-center gap-3">
                        <select
                          aria-label="Platform"
                          className="bg-transparent text-sm"
                          value={s.platform}
                          onChange={(e) => edit("platform", e.target.value)}
                        >
                          {opts.map((p) => (
                            <option key={p}>{p}</option>
                          ))}
                        </select>
                        <input
                          className={field}
                          aria-label="Username atau URL"
                          placeholder="@username atau URL"
                          value={s.value}
                          onChange={(e) => edit("value", e.target.value)}
                        />
                        <button
                          aria-label="Hapus link"
                          className={danger}
                          onClick={() => setP("socials", profile.socials.filter((x) => x.id !== s.id))}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    className={soft}
                    onClick={() => setP("socials", [...profile.socials, { id: Date.now(), platform: "Instagram", value: "" }])}
                  >
                    + Tambah sosial
                  </button>
                  <SharePreview profile={profile} style={style} />
                  <div className="pt-6 border-t border-gray-200 flex items-center justify-between text-xs text-gray-400">
                    <span className="truncate pr-4">{session.user.email}</span>
                    <button onClick={logout} className={danger}>
                      Keluar
                    </button>
                  </div>
                </div>
              )}

              {tab === "style" && (
                <div className="py-4 space-y-6">
                  <div className="pb-10">
                    <Banner profile={profile} bg="#ffffff" headerBg={palette(style).bg} set={setP} />
                  </div>
                  <div className="flex justify-between items-center border-y border-gray-200 py-3">
                    <h3 className="text-sm font-semibold">Public Theme Mode</h3>
                    {toggle}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold">Profile colors</h3>
                    {[
                      ["bg", "Background color"],
                      ["accent", "Accent color"],
                      ["button", "Button color"],
                      ["tag", "Bio @username & link color"],
                    ].map(([k, label]) => {
                      const key = style.theme_mode + "_" + k;
                      return <Color key={key} label={label} value={style[key]} onChange={(v) => setS(key, v)} />;
                    })}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold">Note cards</h3>
                    <p className="text-xs text-gray-500 mt-1">Teks di kotak pesan yang dilihat pengunjung.</p>
                    <input
                      className={field}
                      aria-label="Teks prompt"
                      maxLength={80}
                      value={style.note_prompt}
                      onChange={(e) => setS("note_prompt", e.target.value)}
                    />
                  </div>
                </div>
              )}

              {tab === "inbox" && (
                <div className="py-3">
                  <p className="text-xs text-gray-500 pb-2">Pesan masuk bersifat privat dan baru tampil di profil publik setelah dibalas.</p>
                  <Tabs items={[["inbox", `Inbox ${inbox.length}`], ["review", `Needs review${review.length ? ` ${review.length}` : ""}`]]} value={sub} onChange={setSub} />
                  <ul>
                    {list.map((m) => (
                      <MessageRow key={m.id} m={m} update={updateMsg} remove={removeMsg} />
                    ))}
                  </ul>
                  {!list.length && (
                    <p className="py-8 text-sm text-gray-400">
                      {sub === "inbox" ? "Belum ada pesan. Bagikan link kamu dulu." : "Tidak ada yang perlu ditinjau."}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
        <aside className="hidden md:block">
          <div className="sticky top-28 pt-4">{phone}</div>
        </aside>
      </main>

      <div className="md:hidden fixed bottom-0 inset-x-0 border-t border-gray-200 bg-white px-4 py-3">
        <button onClick={() => setPreview(true)} className="w-full rounded-full border border-gray-300 py-2.5 text-sm font-semibold">
          Preview
        </button>
      </div>
      {preview && (
        <div className="md:hidden fixed inset-0 z-30 bg-white p-4 overflow-y-auto">
          <button className={soft + " block ml-auto mb-2"} onClick={() => setPreview(false)}>
            Tutup
          </button>
          {phone}
        </div>
      )}
      {searchOpen && <SearchModal onClose={() => setSearchOpen(false)} onSelect={(h) => navigate("/" + h)} />}
      {toast && (
        <div role="status" className="fixed z-40 bottom-20 left-1/2 -translate-x-1/2 rounded-full bg-gray-900 text-white text-sm px-4 py-2 whitespace-nowrap">
          {toast}
        </div>
      )}
    </div>
  );
}

function Color({ label, value, onChange }) {
  const [text, setText] = useState(value);
  useEffect(() => {
    setText(value);
  }, [value]);
  const change = (v) => {
    setText(v);
    if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v);
  };
  return (
    <div className="flex items-center gap-3 border-b border-gray-200 py-3 text-sm">
      <span className="mr-auto">{label}</span>
      <label className="w-7 h-7 shrink-0 rounded-full border border-gray-300 overflow-hidden focus-within:ring-2" style={{ background: value }}>
        <input type="color" aria-label={label} value={value} onChange={(e) => change(e.target.value)} className="w-full h-full opacity-0 cursor-pointer" />
      </label>
      <input
        aria-label={label + " hex"}
        value={text}
        maxLength={7}
        onChange={(e) => change(e.target.value)}
        onBlur={() => setText(value)}
        className="w-20 outline-none text-gray-500"
      />
    </div>
  );
}
