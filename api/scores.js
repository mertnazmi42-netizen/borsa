// Vercel Serverless Function: /api/scores
// GET = ilk 10 skor | POST {a:"register"|"login"|"load"|"save"|"finish"} = hesap + bulut kayıt + canlı skor
// Veritabanı: Upstash Redis (Vercel > Storage'dan bağlanır)
const crypto = require("crypto");
const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const LB = "borsaos:lb2";
const NAME = /^[\p{L}\p{N} _.-]{2,16}$/u;
const norm = (s) => String(s || "").trim().toLowerCase();
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString("hex");
const top = (a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push({ name: a[i], score: Number(a[i + 1]) }); return o; };

async function redis(cmds) {
  const r = await fetch(U + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  return (await r.json()).map((x) => x.result);
}
async function session(tok) {
  if (!/^[a-f0-9]{64}$/.test(tok || "")) return null;
  const [v] = await redis([["GET", "t:" + tok]]);
  if (!v) return null;
  const i = v.indexOf("|");
  return { email: v.slice(0, i), name: v.slice(i + 1) };
}
async function newToken(email, name) {
  const tok = crypto.randomBytes(32).toString("hex");
  await redis([["SET", "t:" + tok, email + "|" + name, "EX", 5184000]]); // 60 gün
  return tok;
}
async function cloud(email) {
  const [s] = await redis([["GET", "s:" + email]]);
  try { const j = JSON.parse(s); return { state: j.state, ts: j.ts }; } catch (e) { return { state: null, ts: 0 }; }
}

// ---- Arkadaş kodu: ABC-123 biçiminde 6 haneli ----
const CH = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const fmtCode = (c) => { c = String(c || "").toUpperCase().replace(/O/g, "0").replace(/I/g, "1").replace(/[^A-Z0-9]/g, ""); return c.length === 6 ? c.slice(0, 3) + "-" + c.slice(3) : null; };
async function myCode(s) {
  const [k] = await redis([["GET", "k:" + s.email]]);
  if (k) return k;
  for (let i = 0; i < 8; i++) {
    let c = ""; for (let j = 0; j < 6; j++) c += CH[crypto.randomInt(CH.length)];
    c = c.slice(0, 3) + "-" + c.slice(3);
    const [ok] = await redis([["SET", "c:" + c, s.name + "|" + s.email, "NX"]]);
    if (ok) { await redis([["SET", "k:" + s.email, c]]); return c; }
  }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!U || !T) return res.status(500).json({ error: "Veritabanı bağlı değil" });
  const fail = (c, m) => res.status(c).json({ error: m });
  try {
    if (req.method !== "POST") {
      const [o] = await redis([["ZREVRANGE", LB, 0, 9, "WITHSCORES"]]);
      return res.status(200).json({ scores: top(o || []) });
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
      return res.status(200).json({ token: await newToken(email, name), name, state: null, ts: 0 });
    }
    if (a === "login") {
      const email = norm(b.email), [rec] = await redis([["GET", "u:" + email]]);
      let u = null; try { u = JSON.parse(rec); } catch (e) { }
      if (!u) return fail(401, "Gmail veya şifre hatalı");
      const ok = crypto.timingSafeEqual(Buffer.from(hash(String(b.pw || ""), u.salt)), Buffer.from(u.h));
      if (!ok) return fail(401, "Gmail veya şifre hatalı");
      const c = await cloud(email);
      return res.status(200).json({ token: await newToken(email, u.name), name: u.name, state: c.state, ts: c.ts });
    }
    const s = await session(b.tok);
    if (!s) return fail(401, "Oturum süresi doldu");
    if (a === "me") return res.status(200).json({ code: await myCode(s) });
    if (a === "ping") { // canlı durum: her 15 sn'de bir gelir, 40 sn gelmezse "çevrimdışı" sayılır
      const p = b.p || {}, n = (v) => (Math.abs(Number(v)) <= 1e12 ? Math.round(Number(v) * 100) / 100 : 0);
      const tp = (Array.isArray(p.top) ? p.top : []).slice(0, 6).map((x) => [String(x[0]).slice(0, 24), n(x[1])]);
      await redis([["SET", "p:" + s.email, JSON.stringify({ nw: n(p.nw), cash: n(p.cash), dep: n(p.dep), debt: n(p.debt), day: Math.min(9999, Number(p.day) || 0), top: tp, t: Date.now() })]]);
      return res.status(200).json({ ok: 1 });
    }
    if (a === "addf") {
      const code = fmtCode(b.code);
      if (!code) return fail(400, "Kod geçersiz (örnek: 21G-81A)");
      const [m] = await redis([["GET", "c:" + code]]);
      if (!m) return fail(404, "Böyle bir kod yok");
      if (m.slice(m.indexOf("|") + 1) === s.email) return fail(400, "Kendi kodunu ekleyemezsin");
      const [cnt] = await redis([["SCARD", "fr:" + s.email]]);
      if (cnt >= 30) return fail(400, "En fazla 30 arkadaş");
      await redis([["SADD", "fr:" + s.email, m]]);
      return res.status(200).json({ name: m.slice(0, m.indexOf("|")) });
    }
    if (a === "delf") {
      const [mem] = await redis([["SMEMBERS", "fr:" + s.email]]), m = (mem || []).find((x) => x.startsWith(String(b.name) + "|"));
      if (m) await redis([["SREM", "fr:" + s.email, m]]);
      return res.status(200).json({ ok: 1 });
    }
    if (a === "friends") {
      const [mem] = await redis([["SMEMBERS", "fr:" + s.email]]);
      const list = (mem || []).map((x) => { const i = x.indexOf("|"); return { name: x.slice(0, i), email: x.slice(i + 1) }; });
      let ps = []; if (list.length) ps = (await redis([["MGET", ...list.map((f) => "p:" + f.email)]]))[0] || [];
      const now = Date.now();
      return res.status(200).json({ friends: list.map((f, i) => { let p = null; try { p = JSON.parse(ps[i]); } catch (e) { } return { name: f.name, online: !!p && now - p.t < 40000, t: p ? p.t : 0, p }; }) });
    }
    const score = Number(b.score);
    if (a === "load") return res.status(200).json(await cloud(s.email));
    if (a === "save" || a === "finish") {
      if (!isFinite(score) || Math.abs(score) > 1e12) return fail(400, "Geçersiz skor");
      const sc = Math.round(score * 100) / 100, lb = [["ZADD", LB, sc, s.name], ["ZREMRANGEBYRANK", LB, 0, -11]];
      if (a === "finish") {
        const o = await redis([["DEL", "s:" + s.email], ...lb, ["ZREVRANGE", LB, 0, 9, "WITHSCORES"]]);
        return res.status(200).json({ scores: top(o[3] || []) });
      }
      const st = JSON.stringify({ ts: Number(b.ts) || Date.now(), state: b.state });
      if (st.length > 500000) return fail(413, "Kayıt çok büyük");
      await redis([["SET", "s:" + s.email, st], ...lb]);
      return res.status(200).json({ ok: 1 });
    }
    return fail(400, "Bilinmeyen işlem");
  } catch (e) {
    return fail(500, "Sunucu hatası");
  }
};
