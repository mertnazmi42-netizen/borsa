// Vercel Serverless Function: /api/scores
// GET = ilk 10 skor | POST {a:"..."} = hesap, bulut kayıt, canlı skor, arkadaşlık, mesaj, kulüp
// Veritabanı: Upstash Redis (Vercel > Storage'dan bağlanır)
//
// Opsiyonel ortam değişkeni:  ADMIN_EMAILS = "senin@gmail.com,baska@gmail.com"
//   -> Sadece bu hesaplar arama kutusuna  /admin=0  yazınca tüm kullanıcıları (gmail ile) görür.
const crypto = require("crypto");
const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const ADMINS = (process.env.ADMIN_EMAILS || "mertnazmi42@gmail.com").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
const LB = "borsaos:lb2";
const NAME = /^[\p{L}\p{N} _.-]{2,16}$/u;
const CNAME = /^[\p{L}\p{N} _.-]{3,20}$/u;
const MAX_FRIENDS = 30, MAX_CLUB = 20;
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
  const [v] = await redis([["GET", "t:" + tok]]);
  if (!v) return null;
  const i = v.indexOf("|"); // oturum kaydı "gmail|isim" biçiminde
  return { email: v.slice(0, i), name: v.slice(i + 1) };
}
async function newToken(email, name) {
  const tok = crypto.randomBytes(32).toString("hex");
  await redis([["SET", "t:" + tok, email + "|" + name, "EX", 5184000]]); // 60 gün
  return tok;
}
async function cloud(email) {
  const [s] = await redis([["GET", "s:" + email]]);
  const j = jp(s); return j ? { state: j.state, ts: j.ts } : { state: null, ts: 0 };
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

// ---- Kulüp: puan = üyelerin (para + mülk/varlık − borç) toplamı, canlı "ping" verisinden ----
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
async function ranking() { // tüm kulüpler, toplama göre sıralı (10 sn önbellek)
  const cached = jp((await redis([["GET", "cache:clubs"]]))[0]); if (cached) return cached;
  const [ids] = await redis([["SMEMBERS", "clubs"]]), list = (ids || []).slice(0, 300);
  if (!list.length) return [];
  const infos = await mget(list.map((id) => "cl:" + id)), st = await clubStats(list);
  const out = st.map((s, i) => ({ id: s.id, name: (jp(infos[i]) || {}).name || "?", n: s.members.length, total: r2(s.total) })).filter((x) => x.n > 0).sort((a, b) => b.total - a.total);
  await redis([["SET", "cache:clubs", JSON.stringify(out), "EX", 10]]);
  return out;
}
async function leaveClub(id, email, entry) {
  await redis([["SREM", "cm:" + id, entry], ["DEL", "mc:" + email], ["DEL", "cache:clubs"]]);
  const [mem, info] = await redis([["SMEMBERS", "cm:" + id], ["GET", "cl:" + id]]), c = jp(info);
  if (!mem || !mem.length) { if (c) await redis([["DEL", "cl:" + id], ["DEL", "cn:" + norm(c.name)], ["SREM", "clubs", id]]); return; } // son üye çıkınca kulüp kapanır
  if (c && c.owner === email) { c.owner = split(mem[0]).email; await redis([["SET", "cl:" + id, JSON.stringify(c)]]); }   // kurucu çıkarsa devir
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!U || !T) return res.status(500).json({ error: "Veritabanı bağlı değil" });
  const fail = (c, m) => res.status(c).json({ error: m });
  const ok = (o) => res.status(200).json(o || { ok: 1 });
  try {
    if (req.method !== "POST") {
      const [o] = await redis([["ZREVRANGE", LB, 0, 9, "WITHSCORES"]]);
      return ok({ scores: top(o || []) });
    }
    const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const a = b.a;
    if (a === "register") {
      const email = norm(b.email), pw = String(b.pw || ""), name = String(b.name || "").trim();
      if (!/^[^\s|]{3,60}$/.test(email)) return fail(400, "Gmail en az 3 karakter olmalı");
      if (pw.length < 4 || pw.length > 64) return fail(400, "Şifre en az 4 karakter olmalı");
      if (!NAME.test(name)) return fail(400, "Kullanıcı ismi 2-16 karakter (harf/rakam) olmalı");
      const [nr] = await redis([["SET", "n:" + norm(name), email, "NX"]]);
      if (!nr) return fail(409, "Bu kullanıcı ismi alınmış");
      const salt = crypto.randomBytes(16).toString("hex");
      const [ur] = await redis([["SET", "u:" + email, JSON.stringify({ name, salt, h: hash(pw, salt) }), "NX"]]);
      if (!ur) { await redis([["DEL", "n:" + norm(name)]]); return fail(409, "Bu gmail zaten kayıtlı"); }
      return ok({ token: await newToken(email, name), name, state: null, ts: 0 });
    }
    if (a === "login") {
      const email = norm(b.email), u = jp((await redis([["GET", "u:" + email]]))[0]);
      if (!u) return fail(401, "Gmail veya şifre hatalı");
      const good = crypto.timingSafeEqual(Buffer.from(hash(String(b.pw || ""), u.salt)), Buffer.from(u.h));
      if (!good) return fail(401, "Gmail veya şifre hatalı");
      const c = await cloud(email);
      return ok({ token: await newToken(email, u.name), name: u.name, state: c.state, ts: c.ts });
    }
    const s = await session(b.tok);
    if (!s) return fail(401, "Oturum süresi doldu");
    if (a === "me") return ok({ code: await myCode(s) });

    if (a === "ping") { // canlı durum: 15 sn'de bir gelir, 40 sn gelmezse "çevrimdışı" sayılır
      const p = b.p || {}, n = (v) => (Math.abs(Number(v)) <= 1e12 ? r2(v) : 0);
      const tp = (Array.isArray(p.top) ? p.top : []).slice(0, 6).map((x) => [String(x[0]).slice(0, 24), n(x[1])]);
      const r = await redis([["SET", "p:" + s.email, JSON.stringify({ nw: n(p.nw), cash: n(p.cash), dep: n(p.dep), debt: n(p.debt), prop: n(p.prop), day: Math.min(9999, Number(p.day) || 0), top: tp, t: Date.now() })],
        ["SCARD", "rq:" + s.email], ["HVALS", "unr:" + s.email]]);
      return ok({ ok: 1, req: r[1] || 0, unr: (r[2] || []).reduce((x, y) => x + Number(y), 0) });
    }

    // ---------- ARKADAŞLIK ----------
    if (a === "fsearch") { // oyuncu kodu (#...) veya kullanıcı adı ara
      const q = String(b.q || "").trim().slice(0, 40);
      if (!q) return ok({ users: [] });
      if (q === "/admin=0" && ADMINS.includes(s.email)) { // sadece ADMIN_EMAILS'teki hesaplar
        const keys = await scanKeys("u:*", 3000), us = await mget(keys), ps = await mget(keys.map((k) => "p:" + k.slice(2))), now = Date.now();
        const users = keys.map((k, i) => { const u = jp(us[i]) || {}, p = jp(ps[i]); return { name: u.name || "?", email: k.slice(2), nw: p ? p.nw : null, online: !!p && now - p.t < 40000 }; })
          .sort((x, y) => (y.nw == null ? -1e13 : y.nw) - (x.nw == null ? -1e13 : x.nw)).slice(0, 500);
        return ok({ admin: true, users });
      }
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
      const ps = list.length ? await mget(list.map((f) => "p:" + f.email)) : [], now = Date.now();
      return ok({
        friends: list.map((f, i) => { const p = jp(ps[i]); return { name: f.name, online: !!p && now - p.t < 40000, t: p ? p.t : 0, p, unread: un[f.email] || 0 }; }),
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
      if (!CNAME.test(name)) return fail(400, "Kulüp ismi 3-20 karakter olmalı");
      if ((await redis([["GET", "mc:" + s.email]]))[0]) return fail(400, "Zaten bir kulüptesin");
      const id = crypto.randomBytes(4).toString("hex");
      const [nk] = await redis([["SET", "cn:" + norm(name), id, "NX"]]);
      if (!nk) return fail(409, "Bu kulüp ismi alınmış");
      await redis([["SET", "cl:" + id, JSON.stringify({ name, owner: s.email, ts: Date.now() })], ["SADD", "clubs", id], ["SADD", "cm:" + id, ent(s)], ["SET", "mc:" + s.email, id], ["DEL", "cache:clubs"]]);
      return ok();
    }
    if (a === "cjoin") {
      const id = String(b.id || "");
      if (!/^[a-f0-9]{8}$/.test(id)) return fail(400, "Geçersiz kulüp");
      if ((await redis([["GET", "mc:" + s.email]]))[0]) return fail(400, "Zaten bir kulüptesin");
      const [info, cnt] = await redis([["GET", "cl:" + id], ["SCARD", "cm:" + id]]);
      if (!info) return fail(404, "Kulüp bulunamadı");
      if (cnt >= MAX_CLUB) return fail(400, "Kulüp dolu (" + MAX_CLUB + " kişi)");
      await redis([["SADD", "cm:" + id, ent(s)], ["SET", "mc:" + s.email, id], ["DEL", "cache:clubs"]]);
      return ok();
    }
    if (a === "cleave") {
      const [id] = await redis([["GET", "mc:" + s.email]]);
      if (!id) return fail(400, "Kulüpte değilsin");
      await leaveClub(id, s.email, ent(s)); return ok();
    }
    if (a === "ckick") { // sadece kurucu
      const [id] = await redis([["GET", "mc:" + s.email]]);
      if (!id) return fail(400, "Kulüpte değilsin");
      const [info, mem] = await redis([["GET", "cl:" + id], ["SMEMBERS", "cm:" + id]]), c = jp(info), m = pick(mem, b.name);
      if (!c || c.owner !== s.email) return fail(403, "Sadece kurucu atabilir");
      if (!m || split(m).email === s.email) return fail(400, "Geçersiz üye");
      await leaveClub(id, split(m).email, m); return ok();
    }
    if (a === "clist") return ok({ clubs: (await ranking()).slice(0, 25), mine: (await redis([["GET", "mc:" + s.email]]))[0] || null });
    if (a === "cmine") {
      const [id] = await redis([["GET", "mc:" + s.email]]);
      if (!id) return ok({ club: null });
      const c = jp((await redis([["GET", "cl:" + id]]))[0]);
      if (!c) { await redis([["DEL", "mc:" + s.email]]); return ok({ club: null }); }
      const [st] = await clubStats([id]), rk = await ranking(), pos = rk.findIndex((x) => x.id === id) + 1;
      return ok({ club: {
        id, name: c.name, mineOwner: c.owner === s.email, rank: pos || null, of: rk.length,
        total: r2(st.total), cash: r2(st.cash), prop: r2(st.prop), other: r2(st.other), debt: r2(st.debt),
        members: st.members.sort((x, y) => y.nw - x.nw).map((m) => ({ name: m.name, nw: r2(m.nw), cash: r2(m.cash), prop: r2(m.prop), debt: r2(m.debt), online: m.online, owner: m.email === c.owner }))
      } });
    }

    // ---------- SKOR / KAYIT ----------
    const score = Number(b.score);
    if (a === "load") return ok(await cloud(s.email));
    if (a === "save" || a === "finish") {
      if (!isFinite(score) || Math.abs(score) > 1e12) return fail(400, "Geçersiz skor");
      const sc = Math.round(score * 100) / 100, lb = [["ZADD", LB, sc, s.name], ["ZREMRANGEBYRANK", LB, 0, -11]];
      if (a === "finish") {
        const o = await redis([["DEL", "s:" + s.email], ...lb, ["ZREVRANGE", LB, 0, 9, "WITHSCORES"]]);
        return ok({ scores: top(o[3] || []) });
      }
      const st = JSON.stringify({ ts: Number(b.ts) || Date.now(), state: b.state });
      if (st.length > 500000) return fail(413, "Kayıt çok büyük");
      await redis([["SET", "s:" + s.email, st], ...lb]);
      return ok();
    }
    return fail(400, "Bilinmeyen işlem");
  } catch (e) {
    return fail(500, "Sunucu hatası");
  }
};
