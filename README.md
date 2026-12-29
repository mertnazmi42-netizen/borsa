# BorsaOS

Tarayıcıda çalışan borsa oyunu. Site **Vercel**'de, oyun verisi **Upstash Redis**'te, giriş işlemleri **Firebase Authentication**'da.

- E-posta + şifre ile kayıt ve **e-posta doğrulama**
- **Google (Gmail) ile giriş**
- Şifre sıfırlama maili
- EmailJS veya SMTP yok; mailleri Firebase gönderir

## Nasıl çalışır?

1. Oyuncu Firebase ile giriş yapar.
2. E-postası doğrulanmadıysa oyuna alınmaz.
3. Tarayıcı, Firebase'in verdiği kimlik belirtecini (ID token) `/api/scores`'a yollar.
4. Sunucu bunu Google'a sorup doğrular ve oyunun kendi oturumunu açar.

Kontrol sunucuda yapıldığı için tarayıcıdan atlatılamaz.

## Dosyalar

| Dosya | Görevi |
|---|---|
| `index.html` | Oyun ve giriş ekranı |
| `firebase-giris.js` | Firebase işlemleri (**yeni**) |
| `api/scores.js` | Sunucu |
| `kar.js`, `sw.js`, diğerleri | Değişmedi |

## Kurulum

### 1. Firebase projesi
1. https://console.firebase.google.com → **Add project**. Analytics gerekmez.
2. Proje ana sayfasında **Web** simgesine (`</>`) tıkla, bir ad ver, **Register app**. Hosting'i işaretleme.
3. Ekrandaki `firebaseConfig` içinden `apiKey`, `authDomain`, `projectId`, `appId` değerlerini kopyala.
4. `firebase-giris.js` dosyasının üstündeki alanlara yapıştır.

Bu `apiKey` gizli şifre değildir, tarayıcıda görünmesi normaldir.

### 2. Giriş yöntemlerini aç
**Build → Authentication → Get started → Sign-in method**

- **Email/Password** → Enable → Save. "Email link" kapalı kalsın.
- **Google** → Enable → destek e-postanı seç → Save.

### 3. Alan adını yetkilendir
**Authentication → Settings → Authorized domains → Add domain**

`senin-siten.vercel.app` yaz (`https://` ve `/` olmadan). Özel alan adın varsa onu da ekle. Bilgisayarda deneyeceksen `localhost` listede değilse ekle.

### 4. Mail şablonları
**Authentication → Templates** bölümünde:
- **Email address verification** ve **Password reset** şablonlarını kontrol et.
- Gönderen adını "BorsaOS" yapabilirsin.
- Proje adı mailde göründüğü için **Project settings → Public-facing name** alanını düzenle.

İlk mailler spam klasörüne düşebilir; oyunculara söyle.

### 5. Vercel ortam değişkeni
**Vercel → Proje → Settings → Environment Variables**

| Ad | Değer |
|---|---|
| `FIREBASE_API_KEY` | `firebaseConfig` içindeki `apiKey` |

Upstash, `ADMIN_EMAILS` ve VAPID değişkenlerin aynen kalır.

> Google Cloud'da API anahtarına "HTTP referrer" kısıtlaması koyarsan sunucudaki doğrulama çalışmaz.

### 6. GitHub'a yükle
1. `index.html`, `firebase-giris.js` (ana dizine) ve `api/scores.js` dosyalarını değiştir/ekle.
2. `sw.js` dosyaları önbelleğe alıyorsa içindeki sürüm adını artır (ör. `v1` → `v2`).
3. Commit at. Vercel kendisi yayınlar. Değişkeni sonradan eklediysen **Redeploy** yap.

## Test listesi

- [ ] Yeni e-postayla kayıt ol → mail geliyor
- [ ] Bağlantıya tıklamadan "Doğruladım" → içeri almıyor
- [ ] Bağlantıya tıkla → "Doğruladım" → oyuncu adı sor → oyun açılıyor
- [ ] Google ile giriş
- [ ] Şifremi unuttum
- [ ] Eski bir hesapla giriş: ilerleme duruyor
- [ ] Hesap silme (deneme hesabıyla)

## Eski oyuncular

Eski şifreler Firebase'de yok. Eski oyuncu şunlardan birini yapar:
- **Google ile devam et** (aynı Gmail ise), ya da
- **Kayıt ol** → *aynı e-postayı* yaz → maili doğrula.

E-posta aynı olduğu için kayıt, skor, arkadaş ve klan korunur.

**Uyarı:** Gerçek olmayan bir e-postayla kayıt olmuş oyuncu doğrulama yapamaz. Eski hesabına bu yolla ulaşamaz.

Daha önce giriş yapmış cihazlardaki eski oturumlar geçersizdir (oturum anahtarı `t2:` oldu). Herkes bir kez e-postasını doğrulayarak yeniden giriş yapar.

Google butonu ana dizindeki `GoogleG.png` dosyasını kullanır.

## Değişen özellikler

- "Şifre değiştirme isteği" ve admin "Şifre Ata" kaldırıldı. Yerine Firebase sıfırlama maili var.
- Minimum şifre 4 yerine 6 karakter.
- Hesap silerken e-posta + şifre yazılır; Google kullanıcısı iki alanı da boş bırakır.

## Hesap taşıma

Eski e-postasına ulaşamayan oyuncu giriş ekranında **Eski hesabıma giremiyorum**'a basar, eski e-posta + oyuncu adını yazar ve yeni Gmail'ini seçer. Admin, **Admin Paneli → Taşıma** sekmesinde onaylar ya da reddeder. Dosya: `tasima.js`.

Onaylamadan önce isteğin gerçek sahibinden geldiğinden emin ol. Yeni Gmail'de açılmış bir hesap varsa silinir.

Kendi admin hesabını taşımak için eski ve yeni adresi birlikte `ADMIN_EMAILS`'e yazıp Redeploy yap.

## Sık hatalar

| Belirti | Çözüm |
|---|---|
| `auth/unauthorized-domain` | 3. adım |
| `auth/operation-not-allowed` | 2. adım |
| `api-key-not-valid` | `firebase-giris.js` içindeki bilgileri kontrol et |
| "Giriş doğrulanamadı" | Vercel'de `FIREBASE_API_KEY` eksik/yanlış, ya da Redeploy yapılmadı |
| Google penceresi açılmıyor | Instagram/WhatsApp içi tarayıcı veya WebView olabilir; Chrome'da aç |
| Butonlar tepki vermiyor | F12 → Console'daki hataya bak |
