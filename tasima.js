// "Eski hesabıma giremiyorum": yeni Gmail Google ile doğrulanır, istek admine gider
import { getApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, signInWithPopup, signOut, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

const $ = id => document.getElementById(id);
const auth = getAuth(getApp());   // firebase-giris.js'in başlattığı uygulama
const google = new GoogleAuthProvider();
google.setCustomParameters({ prompt: "select_account" });
const msg = (t, good) => { $("fb-msg").style.color = good ? "var(--ac)" : "#f87171"; $("fb-msg").textContent = t; };
const open = on => { $("mv-form").style.display = on ? "flex" : "none"; $("x-af").style.display = on ? "none" : "flex"; $("mv-open").style.display = on ? "none" : ""; msg(""); };

$("mv-open").onclick = () => open(true);
$("mv-back").onclick = () => open(false);
$("mv-form").onsubmit = async e => {
  e.preventDefault();
  const oldEmail = $("mv-em").value.trim(), oldName = $("mv-un").value.trim(), note = $("mv-note").value.trim();
  if (!oldEmail || !oldName) return msg("Eski e-postanı ve oyuncu adını yaz.");
  try {
    const c = await signInWithPopup(auth, google);
    await window.BOS_API({ a: "movereq", idToken: await c.user.getIdToken(), oldEmail, oldName, note });
    const to = c.user.email;
    await signOut(auth);
    open(false);
    msg("İstek gönderildi. Admin onaylayınca " + to + " ile giriş yap.", true);
  } catch (err) { msg(err.message); }
};
