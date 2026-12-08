// Vercel Serverless Function: /api/scores  (GET = ilk 10, POST = skor gönder)
// Veritabanı: Upstash Redis (Vercel > Storage > Upstash Redis ekleyince env değişkenleri otomatik gelir)
const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const K = "borsaos:scores";

async function redis(cmds) {
  const r = await fetch(U + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  return (await r.json()).map((x) => x.result);
}
const top = (a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push({ name: a[i], score: Number(a[i + 1]) }); return o; };

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!U || !T) return res.status(500).json({ error: "Veritabanı bağlı değil" });
  try {
    if (req.method === "POST") {
      const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const name = String(b.name || "").trim();
      const score = Number(b.score);
      if (!/^[\p{L}\p{N} _.-]{2,16}$/u.test(name)) return res.status(400).json({ error: "Geçersiz isim" });
      if (!isFinite(score) || score <= 0 || score > 1e9) return res.status(400).json({ error: "Geçersiz skor" });
      const out = await redis([
        ["ZADD", K, "GT", Math.round(score * 100) / 100, name], // aynı isim: sadece daha yüksek skor geçer
        ["ZREMRANGEBYRANK", K, 0, -11],                          // sadece ilk 10 tutulur
        ["ZREVRANGE", K, 0, 9, "WITHSCORES"],
      ]);
      return res.status(200).json({ scores: top(out[2]) });
    }
    const out = await redis([["ZREVRANGE", K, 0, 9, "WITHSCORES"]]);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ scores: top(out[0]) });
  } catch (e) {
    return res.status(500).json({ error: "Sunucu hatası" });
  }
};
