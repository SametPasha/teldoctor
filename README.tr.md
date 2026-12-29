# teldoctor

**Bilgisayarındaki hangi geliştirici araçlarının veri gönderdiğini gör, tek komutla kapat, istersen aynı kolaylıkla geri al.**

![Her araç için bir şalter: teldoctor fix kapatır, teldoctor rollback geri açar](docs/hero.gif)

[English](README.md)

```sh
npx teldoctor            # sadece bakar, hiçbir şeyi değiştirmez
npx teldoctor fix        # planı gösterir, sorar, sonra kapatır
npx teldoctor rollback   # her şeyi eski hâline getirir
```

Node.js 18 veya üstü gerekir. Bağımlılığı ve derleme adımı yoktur.

![scan, fix ve rollback komutlarının terminal çıktısı](docs/demo.svg)

## Neden güvenli?

- **Ağ isteği yapmaz.** Kurallar paketin içindedir.
- **Bulduğu araçları çalıştırmaz.** Bir aracı durumunu sormak için başlatmak bile veri göndermesine yol açabilir.
- **Önce planı gösterir.** Değişecek her ayarı ve dosyayı onaydan önce görürsün.
- **Gerçekten geri alır.** Dosyalar bayt bayt eski hâline döner. Dosyayı sonradan düzenlediysen yalnızca teldoctor'un değişikliği silinir.

## Ne yapmaz?

- **Trafiği engellemez.** Üreticinin belgelediği kapatma ayarını uygular; üretici kendi ayarına uymuyorsa bunu anlayamaz.
- **Aracın çalışması için gereken veriyi durdurmaz.** Yapay zekâ araçları yazdıklarını sağlayıcıya göndermeye devam eder.
- **Eklentileri kapsamaz.** Onların ayrı telemetrisi olabilir.

Bazı ayarların yan etkisi vardır; plan bunları `!` ile gösterir. Ayrıntılar ve desteklenen araçlar için [İngilizce README](README.md) dosyasına bak.
