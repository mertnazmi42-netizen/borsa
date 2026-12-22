# BorsaOS Holding

Tarayıcıda oynanan, Türkçe bir borsa ve yatırım simülasyonu. Hisse, kripto, emtia ve mülk al-sat, yönetici ve koç tut, bankadan borç al, arkadaşlarınla ve kulüplerle yarış.

## Özellikler

- **Piyasa:** hisseler, kripto + emtia ve mülkler (3 sekme); boğa/ayı/yatay rejimler, sektör etkileri, piyasa çöküşleri ve balonlar
- **Ekonomi:** temettü, kira, komisyon ve vergi, banka (borç/mevduat), yönetici ve koç sistemi, kalıcı başarılar
- **Hesap sistemi:** Gmail ile kayıt/giriş, bulut kayıt, canlı skor tablosu
- **Sosyal:** arkadaşlar, mesajlaşma, kulüpler ve kulüp sıralaması
- **Görev Modu:** ana oyundan tamamen ayrı (ayrı kayıt ve bakiye; skor tablosu, duyuru, arkadaş yok). Örnek görev: 2 günde 10.000 → 35.000
- **Kişiselleştirme:** 2-22 karakterlik kullanıcı adı, isim rengi (düz renkler ücretsiz, parlak renkler oyun içi 1.200 $), 5 renk teması (Klasik Yeşil, Koyu Mavi, Bordo Kırmızı, Sarı Mat, Mor Gece)
- **Admin paneli:** oyuncu listesi (Gmail, oyuncu kodu), şifre atama, şifre değiştirme istekleri, ban, duyuru, hediye
- **Gerçek bildirimler (Web Push):** admin hediye gönderdiğinde, duyuru veya kampanya başlattığında uygulama kapalıyken bile cihaza bildirim düşer
- **Koç sistemi:** botların yerine geldi. Koçun kalitesi tahmin isabetini ve ipucu sıklığını belirler; bütçene göre "Salı 17:00 civarı BİM düşecek" gibi zamanlı ipuçları verir (günde en fazla 2, bazı haftalar hiç)
- **Hafta günleri:** saat artık "76. gün Cumartesi 18:56" şeklinde gösterilir
- **Şans avansı:** elinde bulunan varlığın yükselme ihtimali %50 yerine %53-57 olur
- **Dil:** Türkçe ve İngilizce (başlangıç ekranı ve Hesap Ayarları'ndan seçilir)
- **Ana Menü** tuşu ile oyundan çıkıp ilerlemeni kaydederek menüye dönebilirsin

## Dosya yapısı

```
/
├── index.html        # Oyun (tek dosya: HTML + CSS + JS)
├── intro.mp4         # Açılış videosu
├── logo.png          # Sekme/bildirim ikonu (kendi logonu ekle, 512x512 önerilir)
├── badge.png         # Bildirim küçük ikonu (beyaz/saydam, 96x96)
├── sw.js             # Servis çalışanı (bildirimleri gösterir)
├── manifest.webmanifest  # PWA bilgileri
├── package.json      # web-push bağımlılığı
├── README.md
└── api/
    └── scores.js     # Sunucu (Vercel Serverless Function)
```

> `scores.js` dosyasını repoya **`api/scores.js`** yoluyla koy. İstemci `/api/scores` adresine istek atar.

## Kurulum (Vercel + Upstash Redis)

1. Repoyu GitHub'a yükle ve Vercel'e bağla.
2. Vercel > Storage bölümünden bir **Upstash Redis** (KV) veritabanı oluşturup projeye bağla.
3. Ortam değişkenlerini kontrol et. `scores.js` dosyasının başındaki yorumlar hangi değişken adlarını beklediğini gösterir. Admin e-postaları da buradan tanımlanır.
4. Deploy et. Site `https://projeadi.vercel.app` gibi bir adreste açılır.

Siteyi başka bir yerde barındırırsan `index.html` içindeki `API_BASE` değerine Vercel adresini yaz.

## Gerçek bildirimler

1. VAPID anahtarı üret: `npx web-push generate-vapid-keys`
2. Vercel > Settings > Environment Variables bölümüne ekle: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (örn. `mailto:senin@gmail.com`). Sonra yeniden deploy et.
3. Oyuncular oyuna girip yaklaşık 30 saniye oynadıktan sonra otomatik olarak "Bildirimleri açalım mı?" penceresini görür; elle açmak için Hesap Ayarları > **Bildirimleri Aç**. İzin verilince cihaz kaydedilir (hesap başına en fazla 5 cihaz). Test Gönder ile denenir.
4. Admin: duyuru, hediye, özel mesaj ve hediye kampanyası gönderince bildirim otomatik gider. Admin paneli kaç cihaza gittiğini gösterir. Şifre isteği gelince adminlere, onay/ret olunca oyuncuya da bildirim gider.

**APK notu:** Bildirimler Chrome'un push altyapısını kullanır. APK'yı PWABuilder veya Bubblewrap ile (TWA) oluşturursan çalışır. Genel "WebView" sarmalayıcılar (WebIntoApp, AppsGeyser vb.) Push API'yi desteklemez; bu durumda ayarlarda "cihaz bildirimi desteklemiyor" yazar. Site HTTPS ile açılmalıdır.

## Şifre güvenliği

Şifreler sunucuda `scrypt` ile tuzlanıp hash'lenerek saklanır; admin dahil kimse mevcut şifreyi göremez.

- Oyuncular giriş ekranından veya Hesap Ayarları'ndan **şifre değiştirme isteği** gönderebilir (mevcut şifre doğrulanır, yeni şifre hash'lenmiş saklanır).
- Admin isteği onaylar/reddeder veya Oyuncular sekmesinden **Şifre Ata** ile istediği hesabın şifresini (kendisi dahil) değiştirir.

## Açılış videosu

`intro.mp4` oyun her yeni oturumda açıldığında bir kez oynar. Kontrolü, indirme ve durdurma seçeneği yoktur, dokunuşlar engellenir. Dosyayı değiştirirsen aynı adla (`intro.mp4`) koy. Yüklenemezse oyun otomatik açılır.

## Yerelde çalıştırma

Statik bir sunucu yeterlidir (örn. `npx serve .`). Hesap, skor ve sosyal özellikler için `/api/scores` çalışıyor olmalıdır. Görev Modu ve tema ayarları yalnızca tarayıcıda (localStorage) tutulur.

## Lisans

Kendi lisansını buraya ekle.
