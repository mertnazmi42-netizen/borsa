// Vercel Serverless Function: /api/scores
// GET = ilk 10 skor | POST {a:"..."} = hesap, bulut kayıt, canlı skor, arkadaşlık, mesaj, klan
// Veritabanı: Upstash Redis (Vercel > Storage'dan bağlanır)
//
// Opsiyonel ortam değişkeni:  ADMIN_EMAILS = "senin@gmail.com,baska@gmail.com"
//   -> Sadece bu hesaplar Admin Paneli'ni görür (kullanıcı listesi + hesap silme).
//
// Gerçek bildirim (Web Push) için ortam değişkenleri (npx web-push generate-vapid-keys ile üret):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT = "mailto:senin@gmail.com"
const crypto = require("crypto");
const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const ADMINS = (process.env.ADMIN_EMAILS || "mertnazmi42@gmail.com").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
const LB = "borsaos:lb2";
const VPUB = process.env.VAPID_PUBLIC_KEY || "", VPRIV = process.env.VAPID_PRIVATE_KEY || "", VSUBJ = process.env.VAPID_SUBJECT || "mailto:" + (ADMINS[0] || "admin@example.com");
const NAME = /^[\p{L}\p{N} _.-]{2,22}$/u;
const NCOL = ["#ef4444", "#3b82f6", "#22c55e", "#facc15", "#f97316", "#a855f7", "#ec4899", "#22d3ee", "#ffffff"], NANIM = ["mk", "ag", "gm"], NC_COST = 1200; // isim renkleri: düz renk ücretsiz, parlak (animasyonlu) 1.200$
const CNAME = /^[\p{L}\p{N} _.-]{3,20}$/u;
const MAX_FRIENDS = 30, MAX_CLUB = 20, RENAME_COST = 5000, CLUB_COST = 2500, START_NW = 10000;
const GIFT_AMTS = [1000, 2500, 3000, 5000, 7500, 10000, 12500, 15000];
const BAN_MSG = "Hesabın hile şüphesiyle yasaklandı. İtiraz için yöneticiyle iletişime geç.";
const AVS = ["😀","😎","🤑","🦁","🐯","🦊","🐼","🐸","🦄","🐲","🚀","💎","👑","🔥","⚡","🎯"];      // profil fotoğrafları
const CAVS = ["🛡️","⚔️","🏰","🦅","🐺","🦈","🐉","🏆","💰","📈","🌟","🔱"];                           // klan fotoğrafları
const JOIN = ["open","invite","closed","min"];
const norm = (s) => String(s || "").trim().toLowerCase();
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString("hex");
const top = (a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push({ name: a[i], score: Number(a[i + 1]) }); return o; };
const jp = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const ent = (u) => u.name + "|" + u.email;                       // set içindeki kayıt biçimi: "isim|gmail"
const split = (m) => { m = String(m); const i = m.indexOf("|"); return { name: m.slice(0, i), email: m.slice(i + 1) }; };
const pick = (arr, name) => (arr || []).find((x) => x.startsWith(String(name) + "|"));

async function redis(cmds) {
  const r = await fetch(U + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  return (await r.json()).map((x) => x.result);
}
// ---- Gerçek bildirim (Web Push): abonelikler "ps:<email>" hash'inde, abone e-postalar "psl" kümesinde ----
let WP;
function wpush() { if (WP !== undefined) return WP; WP = false; try { if (VPUB && VPRIV) { const w = require("web-push"); w.setVapidDetails(VSUBJ, VPUB, VPRIV); WP = w; } } catch (e) { } return WP; }
async function push(to, p) { // to: "all" | [email, ...]  -> gönderilen cihaz sayısı
  const w = wpush(); if (!w) return 0;
  const work = (async () => {
    const em = to === "all" ? ((await redis([["SMEMBERS", "psl"]]))[0] || []) : [...new Set((to || []).map(norm))].slice(0, 500);
    if (!em.length) return 0;
    const hs = await redis(em.map((e) => ["HGETALL", "ps:" + e])), jobs = [];
    em.forEach((e, i) => { const h = hs[i] || [], o = {}; if (Array.isArray(h)) for (let k = 0; k < h.length; k += 2) o[h[k]] = h[k + 1]; else Object.assign(o, h); Object.keys(o).forEach((f) => { const sub = jp(o[f]); if (sub) jobs.push({ e, f, sub }); }); });
    const payload = JSON.stringify({ title: String(p.title || "BorsaOS").slice(0, 80), body: String(p.body || "").slice(0, 200), tag: p.tag || "bos", url: "/" });
    let sent = 0; const dead = [];
    for (let i = 0; i < jobs.length; i += 25) await Promise.all(jobs.slice(i, i + 25).map(async (j) => { try { await w.sendNotification(j.sub, payload, { TTL: 86400, urgency: "high" }); sent++; } catch (err) { if (err && (err.statusCode === 404 || err.statusCode === 410)) dead.push(["HDEL", "ps:" + j.e, j.f]); } }));
    if (dead.length) await redis(dead);
    return sent;
  })();
  try { return await Promise.race([work, new Promise((r) => setTimeout(() => r(0), 8000))]); } catch (e) { return 0; }
}

async function mget(keys) { // 500'erli parçalarla MGET
  const out = [];
  for (let i = 0; i < keys.length; i += 500) { const [r] = await redis([["MGET", ...keys.slice(i, i + 500)]]); out.push(...(r || [])); }
  return out;
}
async function scanKeys(match, cap) { // küçük/orta ölçek için yeterli
  let cur = "0", out = [], n = 0;
  do {
    const [r] = await redis([["SCAN", cur, "MATCH", match, "COUNT", 1000]]);
    cur = String(r[0]); out.push(...r[1]);
  } while (cur !== "0" && out.length < cap && ++n < 40);
  return out.slice(0, cap);
}
async function session(tok) {
  if (!/^[a-f0-9]{64}$/.test(tok || "")) return null;
  const [v] = await redis([["GET", "t2:" + tok]]);
  if (!v) return null;
  const i = v.indexOf("|"), email = v.slice(0, i); // oturum kaydı "gmail|isim" biçiminde
  const [uu, bn] = await redis([["GET", "u:" + email], ["GET", "bn:" + email]]), u = jp(uu); if (!u || (u.mv && !(+v.slice(v.lastIndexOf("|") + 1) >= u.mv))) return null; // hesap silinmişse oturum biter
  return { email, name: u.name, nc: u.nc || "", av: u.av || "", ct: u.ct || 0, banned: !!bn };
}
async function newToken(email, name) {
  const tok = crypto.randomBytes(32).toString("hex");
  await redis([["SET", "t2:" + tok, email + "|" + name + "|" + Date.now(), "EX", 5184000]]); // 60 gün
  return tok;
}
// Firebase kimlik belirtecini Google'a sorarak doğrular (ek paket gerekmez)
async function fbUser(idToken) {
  const key = process.env.FIREBASE_API_KEY;
  if (!key || !idToken) return null;
  const r = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + key, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: String(idToken) }) });
  const u = r.ok && ((await r.json()).users || [])[0];
  return u && u.emailVerified && !u.disabled ? { email: norm(u.email) } : null;
}
async function cloud(email) {
  const [s] = await redis([["GET", "s:" + email]]);
  const j = jp(s); return j ? { state: j.state, ts: j.ts, sc: j.sc } : { state: null, ts: 0 };
}

// ---- Oyuncu kodu: #12EK56P  (# + 7 karakter, I ve O yok) ----
const CH = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const CODE_RE = /^#[A-HJ-NP-Z0-9]{7}$/;
const normCode = (c) => { c = String(c || "").toUpperCase().replace(/^#/, "").replace(/O/g, "0").replace(/I/g, "1").replace(/[^A-Z0-9]/g, ""); return c.length === 7 ? "#" + c : null; };
async function myCode(s) {
  const [k] = await redis([["GET", "k:" + s.email]]);
  if (k && CODE_RE.test(k)) return k;               // eski ABC-123 kodlar yeni biçime çevrilir
  for (let i = 0; i < 10; i++) {
    let c = "#"; for (let j = 0; j < 7; j++) c += CH[crypto.randomInt(CH.length)];
    const [ok] = await redis([["SET", "c:" + c, ent(s), "NX"]]);
    if (ok) { await redis([["SET", "k:" + s.email, c], ...(k ? [["DEL", "c:" + k]] : [])]); return c; }
  }
  return null;
}
async function resolve(q) { // oyuncu kodu (#...) veya kullanıcı adı -> {name,email}
  q = String(q || "").trim(); if (!q) return null;
  const byCode = async () => { const c = normCode(q); if (!c) return null; const [m] = await redis([["GET", "c:" + c]]); return m ? split(m) : null; };
  if (q[0] === "#") return byCode();
  const [em] = await redis([["GET", "n:" + norm(q)]]);
  if (em) { const u = jp((await redis([["GET", "u:" + em]]))[0]); if (u) return { name: u.name, email: em }; }
  return byCode();
}

// ---- Arkadaşlık: istek -> kabul -> iki taraf da arkadaş ----
// fl:<mail> kabul edilmiş arkadaşlar | rq:<mail> gelen istekler | rs:<mail> gönderilen istekler
async function accept(s, t) {
  const [c1, c2] = await redis([["SCARD", "fl:" + s.email], ["SCARD", "fl:" + t.email]]);
  if (c1 >= MAX_FRIENDS) return "Arkadaş listen dolu (" + MAX_FRIENDS + ")";
  if (c2 >= MAX_FRIENDS) return "Karşı tarafın arkadaş listesi dolu";
  await redis([["SADD", "fl:" + s.email, ent(t)], ["SADD", "fl:" + t.email, ent(s)],
    ["SREM", "rq:" + s.email, ent(t)], ["SREM", "rs:" + t.email, ent(s)], ["SREM", "rq:" + t.email, ent(s)], ["SREM", "rs:" + s.email, ent(t)]]);
  return null;
}
const dmKey = (a, b) => "dm:" + [a, b].sort().join("|");

// ---- Klan: puan = üyelerin (para + mülk/varlık − borç) toplamı, canlı "ping" verisinden ----
const TR = 3 * 36e5;
function season(back = 0) { // her ayın 12'sinde (TR saati 00:00) biter; adı bittiği aydır
  const d = new Date(Date.now() + TR), m = d.getUTCMonth() + (d.getUTCDate() >= 12 ? 1 : 0) - back, e = new Date(Date.UTC(d.getUTCFullYear(), m, 12));
  return { key: e.toISOString().slice(0, 7), end: e.getTime() - TR };
}
async function points(key) { // [{id, email, pts}]
  const raw = (await redis([["HGETALL", "kp:" + key]]))[0] || [], o = {};
  if (Array.isArray(raw)) for (let i = 0; i < raw.length; i += 2) o[raw[i]] = raw[i + 1]; else Object.assign(o, raw);
  return Object.keys(o).map((f) => ({ id: f.split("|")[0], email: f.slice(f.indexOf("|") + 1), pts: Number(o[f]) }));
}
const clanTotals = (p) => p.reduce((m, x) => ((m[x.id] = (m[x.id] || 0) + x.pts), m), {});
async function settle() { // biten sezonun ödülleri bir kez, gelen kutusuna hediye olarak
  const key = season(1).key;
  if (!(await redis([["SET", "kpaid:" + key, "1", "NX"]]))[0]) return;
  const p = (await points(key)).filter((x) => x.pts > 0), tot = clanTotals(p), top = Object.keys(tot).sort((a, b) => tot[b] - tot[a]), cmds = [];
  const gift = (email, amt, body) => cmds.push(["LPUSH", "ib:" + email, JSON.stringify({ id: newId(), t: Date.now(), r: 0, c: 0, k: "gift", title: "Sezon ödülü", body, amt })]);
  top.forEach((id, rank) => p.filter((x) => x.id === id).sort((a, b) => b.pts - a.pts).forEach((x, i) => {
    if (rank < 3) gift(x.email, [20000, 15000, 10000][rank], "Klanın sezonu " + (rank + 1) + ". bitirdi.");
    if (i < 3) gift(x.email, [10000, 5000, 3000][i], "Klanında en çok destek veren " + (i + 1) + ". üye oldun.");
  }));
  if (cmds.length) await redis(cmds);
}
// [gerçek saat, oyun günü, kazanç, puan]
const TASKS = [[1, 0, 12000, 30], [2, 0, 30000, 38], [1, 0, 25000, 44], [3, 0, 60000, 46], [0, 3, 8000, 28], [0, 5, 15000, 32], [0, 10, 25000, 34], [0, 2, 10000, 36], [0, 7, 40000, 48], [0, 15, 100000, 55]];
function dailyTasks(email) {
  const day = Math.floor((Date.now() + TR) / 864e5); let h = 7;
  for (const c of email + day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pool = TASKS.slice();
  return [0, 1, 2].map((i) => { h = (h * 48271 + 12345) >>> 0; const [hr, d, g, p] = pool.splice((h >>> 8) % pool.length, 1)[0]; return { i, tid: day + ":" + i, h: hr, d, g, p }; });
}
async function clubStats(ids) {
  if (!ids.length) return [];
  const mem = await redis(ids.map((id) => ["SMEMBERS", "cm:" + id]));
  const all = []; mem.forEach((m) => (m || []).forEach((x) => all.push(split(x))));
  const ps = all.length ? await mget(all.map((m) => "p:" + m.email)) : [];
  const pm = {}; all.forEach((m, i) => (pm[m.email] = jp(ps[i])));
  const now = Date.now();
  return ids.map((id, k) => {
    const members = (mem[k] || []).map(split).map((m) => {
      const p = pm[m.email] || null, cash = p ? p.cash + p.dep : 0, debt = p ? p.debt : 0, prop = p ? p.prop || 0 : 0, nw = p ? p.nw : 0;
      return { name: m.name, email: m.email, nw, cash, debt, prop, other: nw - cash + debt - prop, online: !!p && now - p.t < 40000 };
    });
    const sum = (f) => members.reduce((s, m) => s + f(m), 0);
    return { id, members, total: sum((m) => m.nw), cash: sum((m) => m.cash), prop: sum((m) => m.prop), other: sum((m) => m.other), debt: sum((m) => m.debt) };
  });
}
async function ranking() { // tüm klanlar, toplama göre sıralı (10 sn önbellek)
  const cached = jp((await redis([["GET", "cache:clubs"]]))[0]); if (cached) return cached;
  const [ids] = await redis([["SMEMBERS", "clubs"]]), list = (ids || []).slice(0, 300);
  if (!list.length) return [];
  const infos = await mget(list.map((id) => "cl:" + id)), st = await clubStats(list);
  const out = st.map((s, i) => ({ id: s.id, name: (jp(infos[i]) || {}).name || "?", pp: (jp(infos[i]) || {}).pp || CAVS[0], join: (jp(infos[i]) || {}).join || "open", min: (jp(infos[i]) || {}).min || 0, n: s.members.length, total: r2(s.total) })).filter((x) => x.n > 0).sort((a, b) => b.total - a.total);
  const tot = clanTotals(await points(season().key)); out.forEach((c) => (c.pts = tot[c.id] || 0)); out.sort((x, y) => y.pts - x.pts);
  await redis([["SET", "cache:clubs", JSON.stringify(out), "EX", 10]]);
  return out;
}
async function leaveClub(id, email, entry) {
  await redis([["SREM", "cm:" + id, entry], ["DEL", "mc:" + email], ["DEL", "cache:clubs"]]);
  const [mem, info] = await redis([["SMEMBERS", "cm:" + id], ["GET", "cl:" + id]]), c = jp(info);
  if (!mem || !mem.length) { if (c) await redis([["DEL", "cl:" + id], ["DEL", "cn:" + norm(c.name)], ["SREM", "clubs", id]]); return; } // son üye çıkınca klan kapanır
  if (c) { // rol temizliği; kurucu çıkarsa sıradaki üye kurucu+operatör olur
    c.ops = (c.ops || []).filter((x) => x !== email); c.sen = (c.sen || []).filter((x) => x !== email);
    if (c.owner === email) { c.owner = split(mem[0]).email; if (!c.ops.includes(c.owner)) c.ops.push(c.owner); }
    await redis([["SET", "cl:" + id, JSON.stringify(c)]]);
  }
}

const avOf = async (emails) => { const us = emails.length ? await mget(emails.map((e) => "u:" + e)) : [], o = {}; emails.forEach((e, i) => (o[e] = (jp(us[i]) || {}).av || "")); return o; };
const ncOf = async (emails) => { const us = emails.length ? await mget(emails.map((e) => "u:" + e)) : [], o = {}; emails.forEach((e, i) => (o[e] = (jp(us[i]) || {}).nc || "")); return o; };
const withNc = async (sc) => { const em = sc.length ? await mget(sc.map((x) => "n:" + norm(x.name))) : [], us = em.length ? await mget(em.map((e) => "u:" + (e || ""))) : []; sc.forEach((x, i) => { x.nc = (jp(us[i]) || {}).nc || ""; }); return sc; };
const newId = () => crypto.randomBytes(8).toString("hex");
const PH_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]{200,20000})$/;
async function savePhoto(img, oldAv) { // galeri fotoğrafı: ph:<id> altında saklanır, listelerde yalnızca "img:<id>" gider
  const m = PH_RE.exec(String(img || "")); if (!m) return null;
  const id = newId(); await redis([["SET", "ph:" + id, m[1]]].concat(oldAv && String(oldAv).startsWith("img:") ? [["DEL", "ph:" + String(oldAv).slice(4)]] : []));
  return "img:" + id;
}
const isOp = (c, email) => c.owner === email || (c.ops || []).includes(email);

// ---- Hesap silme (kendi hesabı veya admin) : her yerden temizler ----
async function deleteUser(email) {
  const u = jp((await redis([["GET", "u:" + email]]))[0]); if (!u) return false;
  const me = { name: u.name, email }, e = ent(me);
  const [mc, k, fl, rq, rs] = await redis([["GET", "mc:" + email], ["GET", "k:" + email], ["SMEMBERS", "fl:" + email], ["SMEMBERS", "rq:" + email], ["SMEMBERS", "rs:" + email]]);
  if (mc) await leaveClub(mc, email, e);
  const cmds = [];
  (fl || []).forEach((x) => { const t = split(x); cmds.push(["SREM", "fl:" + t.email, e], ["DEL", dmKey(email, t.email)], ["HDEL", "unr:" + t.email, email]); });
  (rq || []).forEach((x) => cmds.push(["SREM", "rs:" + split(x).email, e]));
  (rs || []).forEach((x) => cmds.push(["SREM", "rq:" + split(x).email, e]));
  if (String(u.av || "").startsWith("img:")) cmds.push(["DEL", "ph:" + u.av.slice(4)]);
  cmds.push(["DEL", "u:" + email], ["DEL", "n:" + norm(u.name)], ["DEL", "s:" + email], ["DEL", "p:" + email], ["DEL", "k:" + email], ["DEL", "fl:" + email], ["DEL", "rq:" + email], ["DEL", "rs:" + email],
    ["DEL", "unr:" + email], ["DEL", "ci:" + email], ["DEL", "ib:" + email], ["DEL", "annr:" + email], ["DEL", "ac:" + email], ["DEL", "bn:" + email], ["DEL", "gc:" + email], ["DEL", "jt:" + email], ["DEL", "mc:" + email], ["DEL", "ps:" + email], ["SREM", "psl", email], ["DEL", "pwq:" + email], ["SREM", "pwql", email], ["ZREM", LB, u.name], ["DEL", "cache:clubs"]);
  if (k) cmds.push(["DEL", "c:" + k]);
  await redis(cmds); return true;
}
// ---- Kullanıcı adı değişimi: her yerdeki "isim|gmail" kayıtları güncellenir ----
async function renameUser(s, nn) {
  const old = ent(s), nw = nn + "|" + s.email;
  const [mc, k, fl, rq, rs] = await redis([["GET", "mc:" + s.email], ["GET", "k:" + s.email], ["SMEMBERS", "fl:" + s.email], ["SMEMBERS", "rq:" + s.email], ["SMEMBERS", "rs:" + s.email]]);
  const cmds = [];
  (fl || []).forEach((x) => cmds.push(["SREM", "fl:" + split(x).email, old], ["SADD", "fl:" + split(x).email, nw]));
  (rq || []).forEach((x) => cmds.push(["SREM", "rs:" + split(x).email, old], ["SADD", "rs:" + split(x).email, nw]));
  (rs || []).forEach((x) => cmds.push(["SREM", "rq:" + split(x).email, old], ["SADD", "rq:" + split(x).email, nw]));
  if (mc) cmds.push(["SREM", "cm:" + mc, old], ["SADD", "cm:" + mc, nw]);
  if (k) cmds.push(["SET", "c:" + k, nw]);
  cmds.push(["DEL", "n:" + norm(s.name)], ["DEL", "cache:clubs"]);
  await redis(cmds);
  const [sc] = await redis([["ZSCORE", LB, s.name]]); if (sc != null) await redis([["ZREM", LB, s.name], ["ZADD", LB, sc, nn]]);
  for (const x of fl || []) { // sohbetlerdeki eski isim de güncellenir
    const key = dmKey(s.email, split(x).email), [l] = await redis([["LRANGE", key, 0, -1]]); let ch = 0;
    const nl = (l || []).map((m) => { const o = jp(m); if (o && o.n === s.name) { o.n = nn; ch = 1; return JSON.stringify(o); } return m; });
    if (ch) await redis([["DEL", key], ["RPUSH", key, ...nl]]);
  }
}


/* ================= HİLE KORUMASI (otomatik ban) =================
   Oyun istemci tarafında çalıştığı için sunucu, oyuncunun bildirdiği net varlığı (nw) BİR ÖNCEKİ bildirimle kıyaslar.
   Meşru artış kaynakları: piyasa hareketi, kira/bot/yönetici geliri (gün sonu), al-sat. Hediye (gclaim) alınınca taban yükseltilir.
   Kayıt tutulmayan eski oyuncular ilk bildirimde olduğu gibi kabul edilir: koruma yalnızca bu andan sonrasını izler. */
async function acBase(email, nw, day) { const now = Date.now(); await redis([["SET", "ac:" + email, JSON.stringify({ nw, day: day == null ? -1 : day, t: now, pk: Math.max(nw, 0), w: { n: nw, t: now }, ks: [] })]]); }
async function acLoad(email, sc) { // bulut kaydından yükleme: taban, doğrulanmış kayıtlı skor olur
  if (sc == null || !isFinite(sc) || ADMINS.includes(email)) return;
  const now = Date.now(), ac = jp((await redis([["GET", "ac:" + email]]))[0]);
  await redis([["SET", "ac:" + email, JSON.stringify({ nw: sc, day: -1, t: now, pk: Math.max(sc, (ac && ac.pk) || 0), w: { n: sc, t: now }, ks: (ac && ac.ks) || [] })]]);
}
async function acAdd(email, amt) { // hediye alındı: taban yükselir, ban sebebi olmaz
  const ac = jp((await redis([["GET", "ac:" + email]]))[0]); if (!ac) return;
  ac.nw += amt; ac.pk = (ac.pk || 0) + amt; if (ac.w) ac.w.n += amt; await redis([["SET", "ac:" + email, JSON.stringify(ac)]]);
}
async function banUser(email, name, reason, from, to) {
  await redis([["SET", "bn:" + email, JSON.stringify({ t: Date.now(), name, email, reason, from, to })], ["ZREM", LB, name], ["DEL", "p:" + email], ["DEL", "cache:clubs"]]);
}
async function acCheck(email, name, nw, o) { // yasaklandıysa sebep metnini döner, değilse null
  if (ADMINS.includes(email) || !isFinite(nw)) return null;
  const now = Date.now(), ac = jp((await redis([["GET", "ac:" + email]]))[0]), day = o && Number.isFinite(o.day) ? o.day : null;
  if (!ac) { await acBase(email, nw, day); return null; }
  const dt = Math.max(1, (now - ac.t) / 1000), reset = day != null && ac.day >= 0 && day < ac.day, pk = Math.max(ac.pk || 0, ac.nw, 0);
  const allowed = reset ? START_NW * 2.5 : ac.nw * (1 + Math.min(5, 0.7 + (dt / 1.04) * 0.02)) + 0.2 * pk * (Math.ceil(dt / 172) + 1) + 500; // ~1 sn = 1 piyasa tikidir, ~172 sn = 1 oyun günü
  let w = ac.w || { n: ac.nw, t: ac.t }; if (now - w.t > 600000) w = { n: ac.nw, t: now };
  const why = [];
  if (nw > allowed) why.push("kısa sürede olağandışı net varlık artışı");
  else if (!reset && nw > w.n * 6 + 0.2 * Math.max(pk, w.n) * 4 + 2000) why.push("10 dk içinde aşırı artış");
  if (!reset && day != null && ac.day >= 0 && day - ac.day > dt / 100 + 3) why.push("oyun saati hızlandırılmış");
  if (o && o.cash != null && nw < o.cash + (o.dep || 0) - (o.debt || 0) - (0.03 * Math.abs(nw) + 100)) why.push("tutarsız bakiye raporu");
  const ks = (ac.ks || []).filter((t) => now - t < 3600000); if (why.length) ks.push(now);
  if (why.length && (nw > allowed * 3 + 5000 || ks.length >= 3)) {
    const reason = why.join(", ") + ": $" + Math.round(ac.nw) + " -> $" + Math.round(nw) + " (" + Math.round(dt) + " sn)";
    await banUser(email, name, reason, ac.nw, nw); return reason;
  }
  await redis([["SET", "ac:" + email, JSON.stringify({ nw, day: day == null ? ac.day : day, t: now, pk: reset ? nw : Math.max(pk, nw), w: why.length || reset ? { n: nw, t: now } : w, ks })]]);
  return null;
}

/* ================= KULÜP DENETİMİ ================= */
const idlePlayer = (p) => !p || (p.nw === START_NW && p.cash === START_NW && !p.dep && !p.debt && !(p.top && p.top.length));
async function dissolveClub(id, title, body) {
  const [info, mem] = await redis([["GET", "cl:" + id], ["SMEMBERS", "cm:" + id]]), c = jp(info), t = Date.now(), cmds = [["DEL", "cl:" + id], ["DEL", "cm:" + id], ["DEL", "aud:" + id], ["SREM", "clubs", id], ["DEL", "cache:clubs"]];
  if (c) cmds.push(["DEL", "cn:" + norm(c.name)]);
  (mem || []).forEach((x) => { const e = split(x).email; cmds.push(["DEL", "mc:" + e], ["DEL", "jt:" + e], ["LPUSH", "ib:" + e, JSON.stringify({ id: newId(), t, k: "admin", title, body, from: "Sistem", r: 0, c: 0 })], ["LTRIM", "ib:" + e, 0, 49]); });
  await redis(cmds);
}
async function clubAudit(id) { // hesap çiftliği: son 7 günde katılıp 24 saat sonra hâlâ hiç oynamamış 10.000$'lık 3+ hesap -> klan kapanır
  const [lk] = await redis([["SET", "aud:" + id, "1", "NX", "EX", 600]]); if (!lk) return false;
  const mem = ((await redis([["SMEMBERS", "cm:" + id]]))[0] || []).map((x) => split(x).email); if (mem.length < 3) return false;
  const [jt, ps] = [await mget(mem.map((e) => "jt:" + e)), await mget(mem.map((e) => "p:" + e))], now = Date.now();
  const sus = mem.filter((e, i) => { const j = Number(jt[i]) || 0; return j && now - j >= 86400000 && now - j <= 7 * 86400000 && idlePlayer(jp(ps[i])); });
  if (sus.length < 3) return false;
  await dissolveClub(id, "Klan kapatıldı", "Klanınde hiç oynamayan çok sayıda yeni hesap tespit edildi (hesap çiftliği). Klan silindi ve üyeler çıkarıldı."); return true;
}
// ---- Hesabı başka e-postaya taşı (admin onayıyla) ----
async function moveAccount(from, to) {
  if (await redis([["GET", "u:" + to]]).then((r) => r[0])) await deleteUser(to); // yeni Gmail'de açılmış boş hesap silinir
  const u = jp((await redis([["GET", "u:" + from]]))[0]); if (!u) return false;
  const old = u.name + "|" + from, nw = u.name + "|" + to;
  const [mc, k, fl, rq, rs, psl, seen, gfl] = await redis([["GET", "mc:" + from], ["GET", "k:" + from], ["SMEMBERS", "fl:" + from], ["SMEMBERS", "rq:" + from], ["SMEMBERS", "rs:" + from], ["SISMEMBER", "psl", from], ["HGET", "borsaos:seen", from], ["LRANGE", "gfl", 0, 19]]);
  const cmds = [];
  const swap = (key) => cmds.push(["SREM", key, old], ["SADD", key, nw]);
  for (const x of fl || []) {
    const t = split(x).email; swap("fl:" + t);
    cmds.push(["RENAME", dmKey(from, t), dmKey(to, t)]);
    const [n] = await redis([["HGET", "unr:" + t, from]]); if (n != null) cmds.push(["HSET", "unr:" + t, to, n], ["HDEL", "unr:" + t, from]);
  }
  (rq || []).forEach((x) => swap("rs:" + split(x).email));
  (rs || []).forEach((x) => swap("rq:" + split(x).email));
  if (mc) {
    swap("cm:" + mc);
    const c = jp((await redis([["GET", "cl:" + mc]]))[0]);
    if (c) { const ch = (e) => (e === from ? to : e); c.owner = ch(c.owner); c.ops = (c.ops || []).map(ch); c.sen = (c.sen || []).map(ch); cmds.push(["SET", "cl:" + mc, JSON.stringify(c)]); }
  }
  if (k) cmds.push(["SET", "c:" + k, nw]);
  if (psl) cmds.push(["SREM", "psl", from], ["SADD", "psl", to]);
  if (seen) cmds.push(["HSET", "borsaos:seen", to, seen], ["HDEL", "borsaos:seen", from]);
  for (const g of (gfl || []).map(jp).filter(Boolean)) { const [m] = await redis([["SISMEMBER", "gfm:" + g.id, from]]); if (m) cmds.push(["SREM", "gfm:" + g.id, from], ["SADD", "gfm:" + g.id, to]); }
  for (const key of [season().key, season(1).key]) (await points(key)).filter((x) => x.email === from).forEach((x) => cmds.push(["HSET", "kp:" + key, x.id + "|" + to, x.pts], ["HDEL", "kp:" + key, x.id + "|" + from]));
  ["s", "p", "k", "fl", "rq", "rs", "unr", "ci", "ib", "annr", "ac", "bn", "gc", "jt", "mc", "ps", "kt"].forEach((p) => cmds.push(["RENAME", p + ":" + from, p + ":" + to])); // olmayan anahtar hata döner, zararsız
  u.mv = Date.now();
  cmds.push(["SET", "u:" + to, JSON.stringify(u)], ["SET", "n:" + norm(u.name), to], ["DEL", "u:" + from], ["DEL", "pwq:" + from], ["SREM", "pwql", from], ["DEL", "cache:clubs"]);
  await redis(cmds); return true;
}

const campState = (x, ct, now) => (x.reg && ct && ct > x.reg ? "no" : now < x.start ? "soon" : x.until && now > x.until ? "exp" : "on");

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!U || !T) return res.status(500).json({ error: "Veritabanı bağlı değil" });
  const fail = (c, m) => res.status(c).json({ error: m });
  const ok = (o) => res.status(200).json(o || { ok: 1 });
  const banRes = () => res.status(403).json({ error: BAN_MSG, banned: 1 });
  try {
    if (req.method !== "POST" && req.query && req.query.ph) {
      const id = String(req.query.ph); if (!/^[a-f0-9]{16}$/.test(id)) return fail(400, "Geçersiz");
      const [d] = await redis([["GET", "ph:" + id]]); if (!d) return res.status(404).end();
      res.setHeader("Content-Type", "image/jpeg"); res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      return res.status(200).send(Buffer.from(d, "base64"));
    }
    if (req.method !== "POST") {
      const [o] = await redis([["ZREVRANGE", LB, 0, 9, "WITHSCORES"]]);
      return ok({ scores: await withNc(top(o || [])) });
    }
    const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const a = b.a;
    if (a === "fb") { // tek giriş kapısı: Firebase + doğrulanmış e-posta
      const f = await fbUser(b.idToken);
      if (!f) return fail(401, "Giriş doğrulanamadı. E-postanı doğruladığından emin ol.");
      const email = f.email;
      if ((await redis([["GET", "bn:" + email]]))[0]) return banRes();
      const u = jp((await redis([["GET", "u:" + email]]))[0]);
      if (u) { // eski oyuncu: aynı e-posta = aynı hesap
        const c = await cloud(email); await acLoad(email, c.sc);
        return ok({ token: await newToken(email, u.name), name: u.name, state: c.state, ts: c.ts });
      }
      const name = String(b.name || "").trim();
      if (!name) return ok({ needName: 1 });
      if (!NAME.test(name)) return fail(400, "Kullanıcı ismi 2-22 karakter (harf/rakam) olmalı");
      const [nr] = await redis([["SET", "n:" + norm(name), email, "NX"]]);
      if (!nr) return fail(409, "Bu kullanıcı ismi alınmış");
      const [ur] = await redis([["SET", "u:" + email, JSON.stringify({ name, ct: Date.now() }), "NX"]]);
      if (!ur) { await redis([["DEL", "n:" + norm(name)]]); return fail(409, "Hesap zaten var, tekrar giriş yap"); }
      await redis([["SET", "annr:" + email, Date.now()]]); await acBase(email, START_NW, 1);
      return ok({ token: await newToken(email, name), name, state: null, ts: 0 });
    }
    if (a === "movereq") { // girişsiz: yeni Gmail Firebase ile doğrulanır
      const f = await fbUser(b.idToken);
      if (!f) return fail(401, "Yeni Gmail doğrulanamadı");
      const oldEmail = norm(b.oldEmail).slice(0, 100), oldName = String(b.oldName || "").trim().slice(0, 30), note = String(b.note || "").trim().slice(0, 300);
      if (!oldEmail || !oldName || oldEmail === f.email) return fail(400, "Eski e-posta ve oyuncu adı gerekli (yeni Gmail'den farklı olmalı)");
      const [n] = await redis([["INCR", "rlmv:" + f.email], ["EXPIRE", "rlmv:" + f.email, 3600]]); if (n > 3) return fail(429, "Çok fazla istek, sonra tekrar dene");
      await redis([["HSET", "mvq", f.email, JSON.stringify({ oldEmail, oldName, note, t: Date.now() })]]);
      await push(ADMINS, { title: "Hesap taşıma isteği", body: oldName, tag: "mv" });
      return ok();
    }
    if (a === "logout") { // çıkış: oturum kapanır; klandayse bu cihaz o klana başka hesapla giremez
      const s0 = await session(b.tok), dev = /^[a-f0-9]{16,40}$/.test(b.dev || "") ? b.dev : null;
      if (s0 && dev) { const [mc] = await redis([["GET", "mc:" + s0.email]]); if (mc) await redis([["SADD", "dbl:" + dev, mc + "|" + s0.email], ["EXPIRE", "dbl:" + dev, 7776000]]); }
      if (/^[a-f0-9]{64}$/.test(b.tok || "")) await redis([["DEL", "t2:" + b.tok]]);
      return ok();
    }
    const s = await session(b.tok);
    if (!s) return fail(401, "Oturum süresi doldu");
    if (s.banned) return banRes();
    const isAdmin = ADMINS.includes(s.email);
    // admin hesapları skor tablosunda görünmez
    const hide = isAdmin;
    if (hide) await redis([["ZREM", LB, s.name]]);
    // son giriş zamanı
    if (a !== "seen") await redis([["HSET", "borsaos:seen", s.email, Date.now()]]);
    if (a === "seen") {
      const raw = (await redis([["HGETALL", "borsaos:seen"]]))[0] || [], m = {};
      if (Array.isArray(raw)) for (let i = 0; i < raw.length; i += 2) m[raw[i]] = Number(raw[i + 1]); else for (const k in raw) m[k] = Number(raw[k]);
      const em = Object.keys(m), users = em.length ? await mget(em.map((e) => "u:" + e)) : [];
      const names = users.map((u, i) => ({ u: jp(u), t: m[em[i]], i })).filter((x) => x.u);
      const sc = names.length ? await redis(names.map((x) => ["ZSCORE", LB, x.u.name])) : [];
      return ok({ list: names.map((x, i) => ({ name: x.u.name, adm: ADMINS.includes(em[x.i]), t: x.t, nw: sc[i] == null ? null : Number(sc[i]) })).filter((x) => !x.adm || x.nw != null).sort((x, y) => (y.nw ?? -1e15) - (x.nw ?? -1e15)).slice(0, 100) });
    }
    if (a === "me") return ok({ code: await myCode(s), nc: s.nc, admin: isAdmin, name: s.name, av: s.av, avs: AVS, cavs: CAVS, renameCost: RENAME_COST });
    if (a === "setav") { // profil fotoğrafı (emoji)
      if (!AVS.includes(b.av)) return fail(400, "Geçersiz fotoğraf");
      const u = jp((await redis([["GET", "u:" + s.email]]))[0]); if (String(u.av || "").startsWith("img:")) await redis([["DEL", "ph:" + u.av.slice(4)]]);
      u.av = b.av; await redis([["SET", "u:" + s.email, JSON.stringify(u)]]); return ok({ av: b.av });
    }
    if (a === "vapid") return ok({ key: VPUB });
    if (a === "psub") { // cihaz aboneliği kaydet (en fazla 5 cihaz)
      const sub = b.sub || {}, ep = String(sub.endpoint || "");
      if (!/^https:\/\//.test(ep) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return fail(400, "Geçersiz abonelik");
      const f = crypto.createHash("sha1").update(ep).digest("hex").slice(0, 16), cur = (await redis([["HKEYS", "ps:" + s.email]]))[0] || [];
      const cmds = [["HSET", "ps:" + s.email, f, JSON.stringify({ endpoint: ep, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } })], ["SADD", "psl", s.email]];
      if (!cur.includes(f) && cur.length >= 5) cmds.push(["HDEL", "ps:" + s.email, cur[0]]);
      await redis(cmds); return ok();
    }
    if (a === "punsub") {
      const f = crypto.createHash("sha1").update(String(b.endpoint || "")).digest("hex").slice(0, 16);
      await redis([["HDEL", "ps:" + s.email, f]]); const [n] = await redis([["HLEN", "ps:" + s.email]]); if (!n) await redis([["SREM", "psl", s.email]]); return ok();
    }
    if (a === "ptest") return ok({ n: await push([s.email], { title: "BorsaOS", body: "Test bildirimi: bildirimler çalışıyor.", tag: "test" }) });
    if (a === "setnc") { // isim rengi: düz renkler ücretsiz, parlak renkler NC_COST (oyundaki nakit; düşme istemcide yapılır)
      const c = String(b.c == null ? "" : b.c), anim = NANIM.includes(c);
      if (c && !anim && !NCOL.includes(c)) return fail(400, "Geçersiz renk");
      const u = jp((await redis([["GET", "u:" + s.email]]))[0]); if ((u.nc || "") === c) return fail(400, "Zaten bu renk seçili");
      if (anim && Number(b.cash) < NC_COST) return fail(400, "Parlak renk için $" + NC_COST + " gerekir");
      if (c) u.nc = c; else delete u.nc;
      await redis([["SET", "u:" + s.email, JSON.stringify(u)]]); return ok({ nc: c, cost: anim ? NC_COST : 0 });
    }
    if (a === "setph") { // galeriden profil fotoğrafı
      const u = jp((await redis([["GET", "u:" + s.email]]))[0]), av = await savePhoto(b.img, u.av); if (!av) return fail(400, "Fotoğraf geçersiz veya çok büyük");
      u.av = av; await redis([["SET", "u:" + s.email, JSON.stringify(u)]]); return ok({ av });
    }
    if (a === "inbox" || a === "me") await settle();
    if (a === "inbox") { // duyurular + kişisel mesajlar + hediyeler
      const [lr, an, ib] = await redis([["GET", "annr:" + s.email], ["LRANGE", "ann", 0, 49], ["LRANGE", "ib:" + s.email, 0, 49]]), last = Number(lr) || 0;
      const anns = (an || []).map(jp).filter(Boolean).map((x) => ({ id: x.id, t: x.t, k: "ann", title: x.title, body: x.body, isNew: x.t > last }));
      const [gl, gcl] = await redis([["LRANGE", "gfl", 0, 19], ["SMEMBERS", "gc:" + s.email]]), nowi = Date.now();
      const camps = (gl || []).map(jp).filter(Boolean).map((x) => ({ x, st: campState(x, s.ct, nowi) })).filter((c) => c.st !== "no" && !(c.st === "exp" && nowi > c.x.until + 3 * 86400000))
        .map((c) => ({ id: c.x.id, t: c.x.start || c.x.t, k: "gift", camp: 1, title: "Hediye para", body: c.x.note || "Yönetimden hediye!", amt: c.x.amt, start: c.x.start, until: c.x.until, state: c.st, claimed: gcl.includes(c.x.id), isNew: c.st === "on" && !gcl.includes(c.x.id) }));
      const its = (ib || []).map(jp).filter(Boolean), items = its.map((x) => ({ id: x.id, t: x.t, k: x.k, title: x.title, body: x.body, amt: x.amt, claimed: !!x.c, isNew: !x.r }));
      const w = [["SET", "annr:" + s.email, Date.now()]];
      if (its.some((x) => !x.r)) { its.forEach((x) => (x.r = 1)); w.push(["DEL", "ib:" + s.email], ["RPUSH", "ib:" + s.email, ...its.map((x) => JSON.stringify(x))]); }
      await redis(w); return ok({ items: anns.concat(items, camps).sort((x, y) => y.t - x.t) });
    }
    if (a === "gclaim" || a === "idel") {
      if (a === "gclaim") {
        const camp = ((await redis([["LRANGE", "gfl", 0, 19]]))[0] || []).map(jp).find((x) => x && x.id === b.id);
        if (camp) {
          const st = campState(camp, s.ct, Date.now());
          if (st === "no") return fail(403, "Kayıt tarihin bu hediye için uygun değil");
          if (st === "soon") return fail(400, "Bu hediye henüz başlamadı");
          if (st === "exp") return fail(400, "Bu hediyenin süresi doldu");
          const [fresh] = await redis([["SADD", "gc:" + s.email, camp.id]]); if (!fresh) return fail(400, "Hediye zaten alındı");
          await redis([["SADD", "gfm:" + camp.id, s.email]]); await acAdd(s.email, camp.amt); return ok({ amt: camp.amt });
        }
      }
      const [ib] = await redis([["LRANGE", "ib:" + s.email, 0, 49]]); let its = (ib || []).map(jp).filter(Boolean), g = its.find((x) => x.id === b.id);
      if (!g) return fail(404, "Bulunamadı");
      if (a === "gclaim") { if (g.k !== "gift") return fail(400, "Hediye değil"); if (g.c) return fail(400, "Hediye zaten alındı"); g.c = 1; }
      else { if (g.k === "gift" && !g.c) return fail(400, "Önce hediyeyi al"); its = its.filter((x) => x.id !== b.id); }
      await redis([["DEL", "ib:" + s.email]].concat(its.length ? [["RPUSH", "ib:" + s.email, ...its.map((x) => JSON.stringify(x))]] : []));
      if (a === "gclaim") await acAdd(s.email, g.amt);
      return ok(a === "gclaim" ? { amt: g.amt } : undefined);
    }
    if (a === "tomsg") { // oyuncu -> admin
      const body = String(b.body || "").trim().slice(0, 300); if (!body) return fail(400, "Mesaj boş");
      const [n] = await redis([["INCR", "rlm:" + s.email], ["EXPIRE", "rlm:" + s.email, 60]]); if (n > 3) return fail(429, "Dakikada en fazla 3 mesaj");
      await redis([["LPUSH", "ainb", JSON.stringify({ id: newId(), t: Date.now(), name: s.name, email: s.email, body })], ["LTRIM", "ainb", 0, 199]]); return ok();
    }
    if (a === "asend" || a === "ainbox") { // ADMIN: duyuru / özel mesaj / hediye / gelen kutusu
      if (!isAdmin) return fail(403, "Yetkin yok");
      if (a === "ainbox") return ok({ msgs: ((await redis([["LRANGE", "ainb", 0, 99]]))[0] || []).map(jp).filter(Boolean) });
      const title = String(b.title || "").trim().slice(0, 60), body = String(b.body || "").trim().slice(0, 500), t = Date.now();
      if (b.mode === "all") {
        if (!title || !body) return fail(400, "Başlık ve metin gerekli");
        await redis([["LPUSH", "ann", JSON.stringify({ id: newId(), t, title, body })], ["LTRIM", "ann", 0, 49]]); return ok({ pushed: await push("all", { title, body, tag: "ann" }) });
      }
      if (b.mode === "giftall") { // herkese açık, tarihli kampanya
        const amt = Number(b.amt); if (!GIFT_AMTS.includes(amt)) return fail(400, "Geçersiz miktar");
        const start = Number(b.start) || 0, until = Number(b.until) || 0, reg = Number(b.reg) || 0;
        if (until && until <= t) return fail(400, "Bitiş tarihi geçmişte olamaz");
        if (start && until && start >= until) return fail(400, "Başlangıç, bitişten önce olmalı");
        await redis([["LPUSH", "gfl", JSON.stringify({ id: newId(), t, amt, start, until, reg, note: body })], ["LTRIM", "gfl", 0, 19]]);
        const pushed = await push("all", { title: "Yeni hediye kampanyası", body: "+$" + amt + " hediye seni bekliyor." + (start > t ? " Başlangıç: " + new Date(start).toLocaleDateString("tr-TR") + "." : "") + (body ? " " + body : ""), tag: "camp" });
        return ok({ pushed });
      }
      const em = [...new Set((Array.isArray(b.emails) ? b.emails : []).map(norm))].slice(0, 200), us = em.length ? await mget(em.map((e) => "u:" + e)) : [], ok2 = em.filter((e, i) => us[i]);
      if (!ok2.length) return fail(400, "Önce oyuncu seç");
      let it;
      if (b.mode === "gift") { const amt = Number(b.amt); if (!GIFT_AMTS.includes(amt)) return fail(400, "Geçersiz miktar"); it = { k: "gift", title: "🎁 Hediye para", body: body || "Yönetimden hediye!", amt }; }
      else { if (!title || !body) return fail(400, "Başlık ve metin gerekli"); it = { k: "admin", title, body }; }
      const cmds = []; ok2.forEach((e) => cmds.push(["LPUSH", "ib:" + e, JSON.stringify(Object.assign({ id: newId(), t, r: 0, c: 0 }, it))], ["LTRIM", "ib:" + e, 0, 49]));
      await redis(cmds);
      const pushed = await push(ok2, b.mode === "gift" ? { title: "Hediye para geldi", body: "+$" + it.amt + " gelen kutunda seni bekliyor.", tag: "gift" } : { title: it.title, body: it.body, tag: "dm" });
      return ok({ n: ok2.length, pushed });
    }
    if (a === "cph") { // galeriden klan fotoğrafı (operatörler)
      const [id] = await redis([["GET", "mc:" + s.email]]); if (!id) return fail(400, "Klanda değilsin");
      const c = jp((await redis([["GET", "cl:" + id]]))[0]); if (!c || !isOp(c, s.email)) return fail(403, "Bu ayarı yalnızca operatörler değiştirebilir");
      const pp = await savePhoto(b.img, c.pp); if (!pp) return fail(400, "Fotoğraf geçersiz veya çok büyük");
      c.pp = pp; await redis([["SET", "cl:" + id, JSON.stringify(c)], ["DEL", "cache:clubs"]]); return ok({ pp });
    }
    if (a === "rename") { // 5.000 gerekir (oyundaki nakit; istemci bakiyeyi bildirir, düşme istemcide yapılır)
      const nn = String(b.name || "").trim();
      if (!NAME.test(nn) && !(ADMINS.includes(s.email) && /^[^|]{1,200}$/.test(nn))) return fail(400, "Kullanıcı ismi 2-22 karakter (harf/rakam) olmalı");
      if (norm(nn) === norm(s.name) && nn === s.name) return fail(400, "Zaten bu isimdesin");
      if (Number(b.cash) < RENAME_COST) return fail(400, "İsim değiştirmek için $" + RENAME_COST + " gerekir");
      if (norm(nn) !== norm(s.name)) { const [nr] = await redis([["SET", "n:" + norm(nn), s.email, "NX"]]); if (!nr) return fail(409, "Bu kullanıcı ismi alınmış"); }
      const u = jp((await redis([["GET", "u:" + s.email]]))[0]); u.name = nn; await redis([["SET", "u:" + s.email, JSON.stringify(u)]]);
      if (norm(nn) === norm(s.name)) await redis([["SET", "n:" + norm(nn), s.email]]);
      await renameUser(s, nn); return ok({ name: nn, cost: RENAME_COST });
    }
    if (a === "delme") { // kalıcı hesap silme: Firebase ile yeniden doğrulama ister
      const f = await fbUser(b.idToken);
      if (!f || f.email !== s.email) return fail(401, "Bu hesabın e-postasıyla doğrula");
      if (isAdmin) return fail(403, "Admin hesabı buradan silinemez");
      await deleteUser(s.email); return ok();
    }
    if (a === "amv" || a === "amvok" || a === "amvno") { // ADMIN: taşıma istekleri
      if (!isAdmin) return fail(403, "Yetkin yok");
      if (a === "amv") {
        const [em] = await redis([["HKEYS", "mvq"]]), list = [];
        for (const to of em || []) {
          const [q] = await redis([["HGET", "mvq", to]]), r = jp(q); if (!r) continue;
          const [o, n] = await redis([["GET", "u:" + r.oldEmail], ["GET", "u:" + to]]), ou = jp(o), nu = jp(n);
          list.push(Object.assign(r, { to, found: ou ? ou.name : null, match: !!ou && norm(ou.name) === norm(r.oldName), newName: nu ? nu.name : null }));
        }
        return ok({ list: list.sort((x, y) => y.t - x.t) });
      }
      const to = norm(b.email), r = jp((await redis([["HGET", "mvq", to]]))[0]); if (!r) return fail(404, "İstek bulunamadı");
      if (a === "amvok") {
        if (ADMINS.includes(r.oldEmail) && !ADMINS.includes(to)) return fail(403, "Admin hesabı yalnızca ADMIN_EMAILS içindeki bir adrese taşınabilir");
        if (!(await redis([["GET", "u:" + r.oldEmail]]))[0]) return fail(404, "Eski e-postayla hesap yok");
        await moveAccount(r.oldEmail, to);
      }
      await redis([["HDEL", "mvq", to]]); return ok();
    }
    if (a === "agf" || a === "agfdel" || a === "abans" || a === "aunban") {
      if (!isAdmin) return fail(403, "Yetkin yok");
      if (a === "agf") {
        const raw = (await redis([["LRANGE", "gfl", 0, 19]]))[0] || [], l = raw.map(jp).filter(Boolean), cs = l.length ? await redis(l.map((x) => ["SCARD", "gfm:" + x.id])) : [];
        return ok({ camps: l.map((x, i) => Object.assign({}, x, { n: cs[i] || 0 })) });
      }
      if (a === "agfdel") {
        const raw = (await redis([["LRANGE", "gfl", 0, 19]]))[0] || [], hit = raw.find((x) => (jp(x) || {}).id === b.id); if (!hit) return fail(404, "Kampanya bulunamadı");
        await redis([["LREM", "gfl", 1, hit]]); return ok();
      }
      if (a === "abans") { const ks = await scanKeys("bn:*", 1000), vs = await mget(ks); return ok({ bans: vs.map(jp).filter(Boolean).sort((x, y) => y.t - x.t) }); }
      const em = norm(b.email), bn = jp((await redis([["GET", "bn:" + em]]))[0]); if (!bn) return fail(404, "Ban kaydı yok");
      await redis([["DEL", "bn:" + em]]); await acBase(em, Number(bn.to) || START_NW, null); return ok(); // yanlış alarm: taban, bildirilen değere çekilir
    }
    if (a === "alist" || a === "adel") { // ADMIN PANELİ
      if (!isAdmin) return fail(403, "Yetkin yok");
      if (a === "adel") {
        const em = norm(b.email); if (!em || em === s.email || ADMINS.includes(em)) return fail(400, "Bu hesap silinemez");
        return (await deleteUser(em)) ? ok() : fail(404, "Kullanıcı bulunamadı");
      }
      const keys = await scanKeys("u:*", 3000), us = await mget(keys), ps = await mget(keys.map((k) => "p:" + k.slice(2))), now = Date.now();
      const bs = await mget(keys.map((k) => "bn:" + k.slice(2))), pset = new Set((await redis([["SMEMBERS", "psl"]]))[0] || []), cs = await mget(keys.map((k) => "k:" + k.slice(2))), qs = await mget(keys.map((k) => "pwq:" + k.slice(2)));
      const users = keys.map((k, i) => { const u = jp(us[i]) || {}, p = jp(ps[i]); return { code: cs[i] || "", push: pset.has(keys[i].slice(2)), nc: u.nc || "", req: !!qs[i], banned: !!bs[i], name: u.name || "?", av: u.av || "", email: k.slice(2), admin: ADMINS.includes(k.slice(2)), nw: p ? p.nw : null, online: !!p && now - p.t < 40000 }; })
        .sort((x, y) => (y.nw == null ? -1e13 : y.nw) - (x.nw == null ? -1e13 : x.nw)).slice(0, 500);
      return ok({ users, pqn: ((await redis([["SCARD", "pwql"]]))[0]) || 0 });
    }

    if (a === "apwset" || a === "apwq" || a === "apwok" || a === "apwno") { // ADMIN: şifre atama / şifre istekleri
      if (!isAdmin) return fail(403, "Yetkin yok");
      const note = (em, title, body) => [["LPUSH", "ib:" + em, JSON.stringify({ id: newId(), t: Date.now(), k: "admin", title, body, from: "Sistem", r: 0, c: 0 })], ["LTRIM", "ib:" + em, 0, 49]];
      if (a === "apwq") {
        const em = (await redis([["SMEMBERS", "pwql"]]))[0] || [], rs = em.length ? await mget(em.map((e) => "pwq:" + e)) : [], ks = em.length ? await mget(em.map((e) => "k:" + e)) : [];
        const reqs = [], stale = []; em.forEach((e, i) => { const r = jp(rs[i]); if (r) reqs.push({ name: r.name, email: e, t: r.t, code: ks[i] || "" }); else stale.push(["SREM", "pwql", e]); });
        if (stale.length) await redis(stale);
        return ok({ reqs: reqs.sort((x, y) => y.t - x.t) });
      }
      const em = norm(b.email), u = jp((await redis([["GET", "u:" + em]]))[0]); if (!u) return fail(404, "Kullanıcı bulunamadı");
      const done = [["DEL", "pwq:" + em], ["SREM", "pwql", em]];
      if (a === "apwset") {
        const pw = String(b.pw || ""); if (pw.length < 4 || pw.length > 64) return fail(400, "Şifre 4-64 karakter olmalı");
        u.salt = crypto.randomBytes(16).toString("hex"); u.h = hash(pw, u.salt);
        await redis([["SET", "u:" + em, JSON.stringify(u)], ...done, ...(em === s.email ? [] : note(em, "Şifren değiştirildi", "Şifren yönetici tarafından değiştirildi. Yeni şifreni yöneticiden öğrenebilirsin."))]);
        return ok();
      }
      const r = jp((await redis([["GET", "pwq:" + em]]))[0]); if (!r) return fail(404, "İstek bulunamadı");
      if (a === "apwok") { u.salt = r.salt; u.h = r.h; await redis([["SET", "u:" + em, JSON.stringify(u)], ...done, ...note(em, "Şifren değiştirildi", "Şifre değiştirme isteğin onaylandı. Artık yeni şifrenle giriş yapabilirsin.")]); await push([em], { title: "Şifren değiştirildi", body: "İsteğin onaylandı. Yeni şifrenle giriş yapabilirsin.", tag: "pw" }); }
      else { await redis([...done, ...note(em, "Şifre isteği reddedildi", "Şifre değiştirme isteğin yönetici tarafından reddedildi.")]); await push([em], { title: "Şifre isteği reddedildi", body: "Şifre değiştirme isteğin yönetici tarafından reddedildi.", tag: "pw" }); }
      return ok();
    }

    if (a === "ping") { // canlı durum: 15 sn'de bir gelir, 40 sn gelmezse "çevrimdışı" sayılır
      const p = b.p || {}, n = (v) => (Math.abs(Number(v)) <= 1e12 ? r2(v) : 0);
      // başarı ödülü + koç iadesi hile sayılmasın (hesap başına toplam en çok 1.000.000$)
      const used = Number((await redis([["HGET", "borsaos:bonus", s.email]]))[0] || 0), add = Math.min(Math.max(0, n(p.bonus)), 1e6 - used);
      if (add > 0) { await acAdd(s.email, add); await redis([["HSET", "borsaos:bonus", s.email, used + add]]); }
      if (await acCheck(s.email, s.name, n(p.nw), { cash: n(p.cash), dep: n(p.dep), debt: n(p.debt), day: Number(p.day) })) return banRes();
      const tp = (Array.isArray(p.top) ? p.top : []).slice(0, 6).map((x) => [String(x[0]).slice(0, 24), n(x[1])]);
      const r = await redis([["SET", "p:" + s.email, JSON.stringify({ nw: n(p.nw), cash: n(p.cash), dep: n(p.dep), debt: n(p.debt), prop: n(p.prop), day: Math.min(9999, Number(p.day) || 0), cup: Math.min(999, Math.max(0, Number(p.cup) || 0)), top: tp, t: Date.now() })],
        ["SCARD", "rq:" + s.email], ["HVALS", "unr:" + s.email], ["GET", "annr:" + s.email], ["LRANGE", "ann", 0, 49], ["LRANGE", "ib:" + s.email, 0, 49], ["LRANGE", "gfl", 0, 19], ["SMEMBERS", "gc:" + s.email]]);
      const last = Number(r[3]) || 0, nowp = Date.now(), cl = r[7] || [];
      const inb = (r[4] || []).map(jp).filter((x) => x && x.t > last).length + (r[5] || []).map(jp).filter((x) => x && !x.r).length + (r[6] || []).map(jp).filter((x) => x && !cl.includes(x.id) && campState(x, s.ct, nowp) === "on").length;
      return ok({ ok: 1, req: r[1] || 0, unr: (r[2] || []).reduce((x, y) => x + Number(y), 0), inb });
    }

    // ---------- ARKADAŞLIK ----------
    if (a === "fsearch") { // oyuncu kodu (#...) veya kullanıcı adı ara
      const q = String(b.q || "").trim().slice(0, 40);
      if (!q) return ok({ users: [] });
      const [fl, rs, rq] = await redis([["SMEMBERS", "fl:" + s.email], ["SMEMBERS", "rs:" + s.email], ["SMEMBERS", "rq:" + s.email]]);
      const st = (u) => ((fl || []).includes(ent(u)) ? "friend" : (rs || []).includes(ent(u)) ? "sent" : (rq || []).includes(ent(u)) ? "incoming" : "none");
      let found = [];
      if (q[0] === "#" || normCode(q)) { const u = await resolve(q); if (u) found.push(u); }
      if (q[0] !== "#") { // isim başlangıcına göre ara
        const keys = (await scanKeys("n:" + norm(q).replace(/[\\*?\[\]^]/g, "\\$&") + "*", 300)).sort((x, y) => x.length - y.length).slice(0, 10);
        if (keys.length) {
          const ems = await mget(keys), us = await mget(ems.map((e) => "u:" + e));
          ems.forEach((e, i) => { const u = jp(us[i]); if (u && e && !found.some((f) => f.email === e)) found.push({ name: u.name, email: e }); });
        }
      }
      return ok({ users: found.filter((u) => u.email !== s.email).slice(0, 8).map((u) => ({ name: u.name, status: st(u) })) });
    }
    if (a === "freq") { // arkadaşlık isteği gönder
      const t = await resolve(b.q);
      if (!t) return fail(404, "Oyuncu bulunamadı");
      if (t.email === s.email) return fail(400, "Kendine istek atamazsın");
      const [isF, hasIn, hasOut, cnt, inc] = await redis([["SISMEMBER", "fl:" + s.email, ent(t)], ["SISMEMBER", "rq:" + s.email, ent(t)], ["SISMEMBER", "rq:" + t.email, ent(s)], ["SCARD", "fl:" + s.email], ["SCARD", "rq:" + t.email]]);
      if (isF) return fail(400, t.name + " zaten arkadaşın");
      if (hasIn) { const e = await accept(s, t); return e ? fail(400, e) : ok({ name: t.name, status: "friend" }); } // o da sana atmıştı -> direkt arkadaş
      if (hasOut) return fail(400, "İstek zaten gönderilmiş");
      if (cnt >= MAX_FRIENDS) return fail(400, "Arkadaş listen dolu (" + MAX_FRIENDS + ")");
      if (inc >= 50) return fail(400, "Bu oyuncunun istek kutusu dolu");
      await redis([["SADD", "rq:" + t.email, ent(s)], ["SADD", "rs:" + s.email, ent(t)]]);
      return ok({ name: t.name, status: "sent" });
    }
    if (a === "facc") { // gelen isteği kabul et
      const [rq] = await redis([["SMEMBERS", "rq:" + s.email]]), m = pick(rq, b.name);
      if (!m) return fail(404, "İstek bulunamadı");
      const e = await accept(s, split(m)); return e ? fail(400, e) : ok();
    }
    if (a === "frej") { // gelen isteği reddet (kind:"in") ya da gönderdiğini geri çek (kind:"out")
      const inc = b.kind !== "out", [set] = await redis([["SMEMBERS", (inc ? "rq:" : "rs:") + s.email]]), m = pick(set, b.name);
      if (m) { const t = split(m); await redis(inc ? [["SREM", "rq:" + s.email, m], ["SREM", "rs:" + t.email, ent(s)]] : [["SREM", "rs:" + s.email, m], ["SREM", "rq:" + t.email, ent(s)]]); }
      return ok();
    }
    if (a === "delf") { // arkadaşlıktan çıkar (iki taraftan da silinir)
      const [fl] = await redis([["SMEMBERS", "fl:" + s.email]]), m = pick(fl, b.name);
      if (m) { const t = split(m); await redis([["SREM", "fl:" + s.email, m], ["SREM", "fl:" + t.email, ent(s)]]); }
      return ok();
    }
    if (a === "friends") {
      const r = await redis([["SMEMBERS", "fl:" + s.email], ["SMEMBERS", "rq:" + s.email], ["SMEMBERS", "rs:" + s.email], ["HGETALL", "unr:" + s.email]]);
      const list = (r[0] || []).map(split), un = {}, h = r[3] || [];
      if (Array.isArray(h)) for (let i = 0; i < h.length; i += 2) un[h[i]] = Number(h[i + 1]); else Object.assign(un, h);
      const ps = list.length ? await mget(list.map((f) => "p:" + f.email)) : [], now = Date.now(), av = await avOf(list.map((f) => f.email)), nca = await ncOf(list.map((f) => f.email));
      return ok({
        friends: list.map((f, i) => { const p = jp(ps[i]); return { name: f.name, nc: nca[f.email], av: av[f.email], online: !!p && now - p.t < 40000, t: p ? p.t : 0, p, unread: un[f.email] || 0 }; }),
        requests: (r[1] || []).map((x) => ({ name: split(x).name })), sent: (r[2] || []).map((x) => ({ name: split(x).name }))
      });
    }

    // ---------- MESAJ ----------
    if (a === "msend" || a === "mread") {
      const [fl] = await redis([["SMEMBERS", "fl:" + s.email]]), f = pick(fl, a === "msend" ? b.to : b.with);
      if (!f) return fail(403, "Bu kişi arkadaşın değil");
      const t = split(f), key = dmKey(s.email, t.email);
      if (a === "mread") {
        const r = await redis([["LRANGE", key, 0, 59], ["HDEL", "unr:" + s.email, t.email]]);
        return ok({ msgs: (r[0] || []).map(jp).filter(Boolean).reverse() });
      }
      const text = String(b.text || "").trim().slice(0, 300);
      if (!text) return fail(400, "Mesaj boş");
      const [n] = await redis([["INCR", "rl:" + s.email], ["EXPIRE", "rl:" + s.email, 10]]);
      if (n > 6) return fail(429, "Çok hızlı yazıyorsun, biraz bekle");
      await redis([["LPUSH", key, JSON.stringify({ n: s.name, t: Date.now(), m: text })], ["LTRIM", key, 0, 99], ["HINCRBY", "unr:" + t.email, s.email, 1]]);
      return ok();
    }

    // ---------- KULÜP ----------
    if (a === "cmk") {
      const name = String(b.name || "").trim();
      if (!CNAME.test(name)) return fail(400, "Klan ismi 3-20 karakter olmalı");
      if (Number(b.cash) < CLUB_COST) return fail(400, "Klan kurmak için $" + CLUB_COST + " gerekir");
      if ((await redis([["GET", "mc:" + s.email]]))[0]) return fail(400, "Zaten bir klandasin");
      const id = crypto.randomBytes(4).toString("hex");
      const [nk] = await redis([["SET", "cn:" + norm(name), id, "NX"]]);
      if (!nk) return fail(409, "Bu klan ismi alınmış");
      await redis([["SET", "cl:" + id, JSON.stringify({ name, owner: s.email, ops: [s.email], sen: [], desc: "", pp: CAVS[0], join: "open", min: 0, ts: Date.now() })], ["SADD", "clubs", id], ["SADD", "cm:" + id, ent(s)], ["SET", "mc:" + s.email, id], ["DEL", "cache:clubs"]]);
      await redis([["SET", "jt:" + s.email, Date.now()]]); return ok({ cost: CLUB_COST });
    }
    if (a === "cjoin") {
      const id = String(b.id || "");
      if (!/^[a-f0-9]{8}$/.test(id)) return fail(400, "Geçersiz klan");
      if ((await redis([["GET", "mc:" + s.email]]))[0]) return fail(400, "Zaten bir klandasin");
      if (/^[a-f0-9]{16,40}$/.test(b.dev || "")) { // aynı cihazdan çıkış yapan başka hesabın klanıne girilemez
        const bl = (await redis([["SMEMBERS", "dbl:" + b.dev]]))[0] || [];
        if (bl.some((x) => x.startsWith(id + "|") && x !== id + "|" + s.email)) return fail(403, "Bu cihazdan çıkış yapan bir hesap bu klandaydi; bu klana başka hesapla katılamazsın");
      }
      const [info, cnt] = await redis([["GET", "cl:" + id], ["SCARD", "cm:" + id]]);
      if (!info) return fail(404, "Klan bulunamadı");
      if (cnt >= MAX_CLUB) return fail(400, "Klan dolu (" + MAX_CLUB + " kişi)");
      const c = jp(info), jm = c.join || "open", inv = (await redis([["SISMEMBER", "ci:" + s.email, id]]))[0];
      if (jm === "closed") return fail(403, "Bu klana katılım kapalı");
      if (jm === "invite" && !inv) return fail(403, "Bu klan yalnızca davetle katılıma açık");
      if (jm === "min" && !inv) { const p = jp((await redis([["GET", "p:" + s.email]]))[0]); if (((p && p.cup) || 0) < (c.min || 0)) return fail(403, "En az " + c.min + " kupa gerekir (sende " + ((p && p.cup) || 0) + ")"); }
      await redis([["SREM", "ci:" + s.email, id], ["SADD", "cm:" + id, ent(s)], ["SET", "mc:" + s.email, id], ["SET", "jt:" + s.email, Date.now()], ["DEL", "cache:clubs"]]);
      return ok();
    }
    if (a === "cleave") {
      const [id] = await redis([["GET", "mc:" + s.email]]);
      if (!id) return fail(400, "Klanda değilsin");
      await leaveClub(id, s.email, ent(s)); return ok();
    }
    if (a === "ckick") { // sadece kurucu
      const [id] = await redis([["GET", "mc:" + s.email]]);
      if (!id) return fail(400, "Klanda değilsin");
      const [info, mem] = await redis([["GET", "cl:" + id], ["SMEMBERS", "cm:" + id]]), c = jp(info), m = pick(mem, b.name);
      if (!c || !isOp(c, s.email)) return fail(403, "Sadece operatörler üye atabilir");
      if (!m || split(m).email === s.email || split(m).email === c.owner || (isOp(c, split(m).email) && c.owner !== s.email)) return fail(400, "Bu üye atılamaz");
      await leaveClub(id, split(m).email, m); return ok();
    }
    if (a === "clist") {
      const rk = await ranking(), [mine, inv] = await redis([["GET", "mc:" + s.email], ["SMEMBERS", "ci:" + s.email]]);
      return ok({ clubs: rk.slice(0, 25), mine: mine || null, invites: rk.filter((x) => (inv || []).includes(x.id)).map((x) => ({ id: x.id, name: x.name, pp: x.pp })) });
    }
    if (a === "cset" || a === "crole" || a === "cinv") { // KULÜP AYARLARI
      const [id] = await redis([["GET", "mc:" + s.email]]); if (!id) return fail(400, "Klanda değilsin");
      const [info, mem] = await redis([["GET", "cl:" + id], ["SMEMBERS", "cm:" + id]]), c = jp(info);
      if (!c) return fail(404, "Klan bulunamadı");
      if (a === "crole") { // sadece kurucu: operatör / kıdemli üye ata
        if (c.owner !== s.email) return fail(403, "Rolleri yalnızca kurucu değiştirebilir");
        const m = pick(mem, b.name); if (!m) return fail(400, "Geçersiz üye"); const em = split(m).email; if (em === c.owner) return fail(400, "Kurucunun rolü değişmez");
        c.ops = (c.ops || []).filter((x) => x !== em); c.sen = (c.sen || []).filter((x) => x !== em);
        if (b.role === "op") c.ops.push(em); else if (b.role === "sen") c.sen.push(em); else if (b.role !== "member") return fail(400, "Geçersiz rol");
        await redis([["SET", "cl:" + id, JSON.stringify(c)]]); return ok();
      }
      if (!isOp(c, s.email)) return fail(403, "Bu ayarı yalnızca operatörler değiştirebilir");
      if (a === "cinv") { // yalnızca davetli klanlar için operatör daveti
        const t = await resolve(b.q); if (!t) return fail(404, "Oyuncu bulunamadı");
        if (pick(mem, t.name)) return fail(400, "Zaten üye"); await redis([["SADD", "ci:" + t.email, id]]); return ok({ name: t.name });
      }
      const patch = {};
      if (b.name != null) {
        const nn = String(b.name).trim(); if (!CNAME.test(nn)) return fail(400, "Klan ismi 3-20 karakter olmalı");
        if (norm(nn) !== norm(c.name)) { const [nk] = await redis([["SET", "cn:" + norm(nn), id, "NX"]]); if (!nk) return fail(409, "Bu klan ismi alınmış"); await redis([["DEL", "cn:" + norm(c.name)]]); }
        patch.name = nn;
      }
      if (b.desc != null) patch.desc = String(b.desc).slice(0, 120);
      if (b.pp != null && b.pp !== c.pp) { if (!CAVS.includes(b.pp)) return fail(400, "Geçersiz klan fotoğrafı"); if (String(c.pp || "").startsWith("img:")) await redis([["DEL", "ph:" + c.pp.slice(4)]]); patch.pp = b.pp; }
      if (b.join != null) { if (!JOIN.includes(b.join)) return fail(400, "Geçersiz katılım türü"); patch.join = b.join; }
      if (b.min != null) patch.min = Math.min(999, Math.max(0, Math.floor(Number(b.min)) || 0));
      await redis([["SET", "cl:" + id, JSON.stringify(Object.assign(c, patch))], ["DEL", "cache:clubs"]]); return ok();
    }
    if (a === "cmine") {
      const [id] = await redis([["GET", "mc:" + s.email]]);
      if (!id) return ok({ club: null });
      if (await clubAudit(id)) return ok({ club: null, dissolved: true });
      const c = jp((await redis([["GET", "cl:" + id]]))[0]);
      if (!c) { await redis([["DEL", "mc:" + s.email]]); return ok({ club: null }); }
      const [st] = await clubStats([id]), av = await avOf(null || (await redis([["SMEMBERS", "cm:" + id]]))[0].map((x) => split(x).email)), rk = await ranking(), pos = rk.findIndex((x) => x.id === id) + 1;
      const ncm = await ncOf(st.members.map((m) => m.email));
      return ok({ club: {
        id, name: c.name, mineOwner: c.owner === s.email, mineOp: isOp(c, s.email), desc: c.desc || "", pp: c.pp || CAVS[0], join: c.join || "open", min: c.min || 0, cavs: CAVS,
        invites: isOp(c, s.email) ? undefined : undefined, rank: pos || null, of: rk.length,
        total: r2(st.total), cash: r2(st.cash), prop: r2(st.prop), other: r2(st.other), debt: r2(st.debt),
        members: st.members.sort((x, y) => y.nw - x.nw).map((m) => ({ name: m.name, nc: ncm[m.email], av: av[m.email], nw: r2(m.nw), cash: r2(m.cash), prop: r2(m.prop), debt: r2(m.debt), online: m.online, owner: m.email === c.owner, op: isOp(c, m.email), sen: (c.sen || []).includes(m.email) }))
      } });
    }

    // ---------- KLAN SEZONU ----------
    if (["kinfo", "ksay", "kstart", "kfin"].includes(a)) {
      await settle();
      const [cid] = await redis([["GET", "mc:" + s.email]]), c = cid ? jp((await redis([["GET", "cl:" + cid]]))[0]) : null, tk = "kt:" + s.email;
      const read = async (tid) => jp((await redis([["HGET", tk, tid]]))[0]);
      if (a === "kinfo") {
        const se = season(), p = await points(se.key), rank = await ranking(), tasks = dailyTasks(s.email);
        for (const t of tasks) { const st = await read(t.tid); t.state = st ? (st.done ? "done" : "on") : ""; }
        let members = [], chat = [];
        if (c) {
          const [st] = await clubStats([cid]);
          members = st.members.map((m) => ({ name: m.name, pts: (p.find((x) => x.id === cid && x.email === m.email) || {}).pts || 0 })).sort((x, y) => y.pts - x.pts);
          chat = ((await redis([["LRANGE", "kc:" + cid, 0, 59]]))[0] || []).map(jp).filter(Boolean).reverse();
        }
        return ok({ clan: c ? c.name : null, season: se.key, end: se.end, tasks, members, chat, rank: rank.filter((x) => x.pts > 0).slice(0, 20).map((x) => ({ name: x.name, pts: x.pts })) });
      }
      if (!c) return fail(400, "Önce bir klana katıl");
      if (a === "ksay") {
        const m = String(b.m || "").trim().slice(0, 200); if (!m) return ok();
        await redis([["LPUSH", "kc:" + cid, JSON.stringify({ n: s.name, t: Date.now(), m })], ["LTRIM", "kc:" + cid, 0, 59]]); return ok();
      }
      if (a === "kstart") {
        const t = dailyTasks(s.email)[Number(b.i)]; if (!t) return fail(400, "Görev bulunamadı");
        const fresh = (await redis([["HSETNX", tk, t.tid, JSON.stringify(Object.assign({ s: Date.now(), clan: cid }, t))]]))[0];
        if (!fresh) return fail(400, "Görev zaten başlatıldı");
        await redis([["EXPIRE", tk, 3456000]]); return ok({ task: t });
      }
      const t = await read(String(b.id));
      if (!t || t.done) return fail(400, "Görev geçersiz veya zaten sayıldı");
      if (t.clan !== cid) return fail(400, "Görev başka klanda başlatıldı");
      if (t.h && Date.now() - t.s > t.h * 36e5 + 120000) return fail(400, "Süre doldu");
      if (!(Number(b.nw) >= 10000 + t.g)) return fail(400, "Görev hedefi tutmadı");
      t.done = 1; await redis([["HSET", tk, t.tid, JSON.stringify(t)], ["HINCRBY", "kp:" + season().key, cid + "|" + s.email, t.p], ["DEL", "cache:clubs"]]);
      return ok({ p: t.p });
    }
    // ---------- SKOR / KAYIT ----------
    const score = Number(b.score);
    if (a === "load") { const c = await cloud(s.email); await acLoad(s.email, c.sc); return ok(c); }
    if (a === "save" || a === "finish") {
      if (!isFinite(score) || Math.abs(score) > 1e12) return fail(400, "Geçersiz skor");
      const sc = Math.round(score * 100) / 100;
      if (await acCheck(s.email, s.name, sc, {})) return banRes();
      const lb = [...(hide ? [] : [["ZADD", LB, sc, s.name]]), ["ZREMRANGEBYRANK", LB, 0, -11]];
      if (a === "finish") {
        await acBase(s.email, START_NW, 1);
        const o = await redis([["DEL", "s:" + s.email], ...lb, ["ZREVRANGE", LB, 0, 9, "WITHSCORES"]]);
        return ok({ scores: await withNc(top(o[3] || [])) });
      }
      const st = JSON.stringify({ ts: Number(b.ts) || Date.now(), state: b.state, sc });
      if (st.length > 500000) return fail(413, "Kayıt çok büyük");
      await redis([["SET", "s:" + s.email, st], ...lb]);
      return ok();
    }
    return fail(400, "Bilinmeyen işlem");
  } catch (e) {
    return fail(500, "Sunucu hatası");
  }
};
