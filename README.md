# Borsa OS v5.9

Tarayıcıda oynanan Türkçe/İngilizce borsa oyunu: hisse, kripto, emtia, mülk, banka, görev modu, klan ve skor tablosu.

## Dosyalar
- `index.html`: oyunun tamamı
- `api/scores.js`: Vercel sunucu fonksiyonu (hesap, bulut kayıt, skor, sosyal)

## Kurulum
1. İki dosyayı yukarıdaki konumlara koy ve Vercel'e yükle.
2. Vercel > Storage'dan Upstash Redis bağla.
3. İsteğe bağlı: `ADMIN_EMAILS`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

## Bu güncellemede
- Dik ve yatay ekrana göre yeni ana menü; tema, hesap ve dil "Ayarlar" içinde
- Canlı skor listesi ve herkesin görebildiği "En son giriş"
- Özel uyarı ve onay pencereleri, dokununca tam ekran
- Koç sistemi kaldırıldı, koç ücreti iade edilir
- 100 yeni başarı (para vermez, sessiz açılır)
- Birden çok hesap (Ayarlar > Hesap Ayarları > Hesap seç)
- Adminler skor tablosunda görünmez, isim sınırı yoktur
- Yenilenen hediye kartı; Yeni Oyun onay sorar
- Aylık klan sezonu (her ayın 12'sinde biter), günde 3 klan görevi, klan sohbeti, sezon ödülleri
