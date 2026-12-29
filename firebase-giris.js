// Firebase ile giriş: e-posta/şifre + doğrulama maili, Google, şifre sıfırlama
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider,
  sendEmailVerification, sendPasswordResetEmail, signOut, deleteUser, setPersistence, inMemoryPersistence } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

// ▼▼▼ BURAYI Firebase Console'daki kendi bilgilerinle değiştir ▼▼▼
const firebaseConfig = {
  apiKey: "AIzaSyAUKLe3AmR0B0nmWS9THwxxZc-2K4XS_mE",
  authDomain: "borsaos.firebaseapp.com",
  projectId: "borsaos",
  appId: "1:1021454100729:web:0272150eb730d64f639a28"
};
// ▲▲▲

const auth = getAuth(initializeApp(firebaseConfig));
auth.languageCode = window.BOS_LANG || "tr";           // mail dili
setPersistence(auth, inMemoryPersistence);              // oturumu oyunun kendi token'ı tutar
const google = new GoogleAuthProvider();
google.setCustomParameters({ prompt: "select_account" });

const $ = id => document.getElementById(id);
const msg = (t, good) => { $("fb-msg").style.color = good ? "var(--ac)" : "#f87171"; $("fb-msg").textContent = t || ""; };
const show = id => ["x-af", "fb-verify", "fb-name"].forEach(i => $(i).style.display = i === id ? "flex" : "none");
const HATA = {
  "auth/invalid-credential": "E-posta veya şifre hatalı. Eski oyuncuysan önce “Kayıt ol”a bas.",
  "auth/email-already-in-use": "Bu e-posta kayıtlı. “Giriş yap” veya Google ile dene.",
  "auth/invalid-email": "Geçerli bir e-posta yaz.",
  "auth/missing-password": "Şifreni yaz.",
  "auth/weak-password": "Şifre en az 6 karakter olmalı.",
  "auth/too-many-requests": "Çok fazla deneme. Biraz bekle.",
  "auth/popup-blocked": "Tarayıcı pencereyi engelledi. Açılır pencerelere izin ver.",
  "auth/popup-closed-by-user": "Google penceresi kapatıldı.",
  "auth/unauthorized-domain": "Bu alan adı Firebase'de yetkili değil (Authorized domains).",
  "auth/operation-not-allowed": "Bu giriş yöntemi Firebase'de açık değil.",
  "auth/network-request-failed": "İnternet bağlantısı yok."
};
const hata = e => msg(HATA[e.code] || e.message);
let busy = false;
const run = async fn => { if (busy) return; busy = true; msg(""); try { await fn(); } catch (e) { hata(e); } busy = false; };

// Firebase kimliğini sunucuya götür, oyun oturumu al
async function enter(name) {
  const u = auth.currentUser; if (!u) return show("x-af");
  await u.reload();
  if (!u.emailVerified) { $("fb-to").textContent = u.email; return show("fb-verify"); }
  const j = await window.BOS_API({ a: "fb", idToken: await u.getIdToken(true), name });
  if (j.needName) return show("fb-name");
  await signOut(auth);
  window.BOS_SESSION(j);
}

let kayit = false;
$("fb-swap").onclick = () => {
  kayit = !kayit; msg(""); show("x-af");
  $("x-ah").textContent = $("fb-go").textContent = kayit ? "Kayıt Ol" : "Giriş Yap";
  $("fb-swap").textContent = kayit ? "Hesabım var, giriş yap" : "Kayıt ol";
  $("fb-pw2").style.display = kayit ? "" : "none";
  $("fb-pw").autocomplete = kayit ? "new-password" : "current-password";
};
$("x-af").onsubmit = e => { e.preventDefault(); run(async () => {
  const em = $("fb-em").value.trim(), pw = $("fb-pw").value;
  if (kayit) {
    if (pw !== $("fb-pw2").value) return msg("Şifreler aynı değil.");
    const c = await createUserWithEmailAndPassword(auth, em, pw);
    await sendEmailVerification(c.user);
  } else await signInWithEmailAndPassword(auth, em, pw);
  await enter();
}); };
$("fb-google").onclick = () => run(async () => { await signInWithPopup(auth, google); await enter(); });
$("fb-check").onclick = () => run(async () => { await enter(); if (auth.currentUser && !auth.currentUser.emailVerified) msg("Henüz doğrulanmamış. Maildeki bağlantıya tıkla (spam'e de bak)."); });
$("fb-again").onclick = () => run(async () => { await sendEmailVerification(auth.currentUser); msg("Mail tekrar gönderildi.", true); });
$("fb-back").onclick = () => run(async () => { await signOut(auth); show("x-af"); });
$("fb-name").onsubmit = e => { e.preventDefault(); run(() => enter($("fb-un").value.trim())); };
$("fb-forgot").onclick = () => run(async () => {
  const em = $("fb-em").value.trim(); if (!em) return msg("Önce e-postanı yaz.");
  await sendPasswordResetEmail(auth, em);
  msg("Bu e-postayla bir hesap varsa sıfırlama maili gönderildi.", true);
});

// Oyunun içinden kullanılanlar
window.BOS_FB = {
  reset: async em => { await sendPasswordResetEmail(auth, em); },
  // hesap silmeden önce kimliği tekrar doğrula; e-posta boşsa Google penceresi açılır
  reauth: async (em, pw) => {
    const c = em ? await signInWithEmailAndPassword(auth, em, pw) : await signInWithPopup(auth, google);
    return { idToken: await c.user.getIdToken(), remove: () => deleteUser(c.user) };
  }
};
