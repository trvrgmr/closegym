# Garmin Connect Periodic Sync -> openGym

Bu araç Garmin Connect hesabındaki **uyku süresi, uyku skoru, uyku evreleri (Deep / REM / Light), gece HRV, dinlenik nabız (RHR), adım, aktif dakika ve kilo** verilerini periyodik olarak çekip `openGym` API'sine (`PUT /api/data`) güvenli ve çakışmaya dayanıklı şekilde aktarır.

## 1. Kurulum

```bash
cd scripts/garmin
python3 -m pip install -r requirements.txt
```

## 2. openGym Eşleştirme Token'ı Alma

openGym arayüzünde **Settings → Account → Pair the mobile app** ile tek kullanımlık eşleştirme kodunu al, sonra token'a çevir:

```bash
node mcp/scripts/pair.mjs https://gym.example.com ABCD-1234
```

*(Yerel test için `http://localhost:3001` da kabul edilir; uzak adresler yalnızca `https://` olmalıdır.)*

## 3. İlk Giriş & 30 Günlük Backfill

İlk çalıştırmada OAuth token'ı `~/.config/opengym-garmin/tokens` dizinine (`0700` izinle) kaydedilir; sonraki çalıştırmalarda şifre/MFA gerekmez:

```bash
export OPENGYM_URL="https://gym.example.com"
export OPENGYM_TOKEN="<pair-token>"
export GARMIN_EMAIL="ornek@email.com"
export GARMIN_PASSWORD="sifre"

python3 scripts/garmin/sync.py --days 30
```

Önce yazmadan test etmek için `--dry-run` ekleyebilirsin.

## 4. PC Açılışında Otomatik Sync (Linux `systemd` — 0% CPU / 0% GPU)

Tek komutla sanal ortam (`.venv`), token yapılandırması, ilk 30 günlük backfill ve otomatik açılış zamanlayıcısını kurabilirsin:

```bash
bash scripts/garmin/install-autostart.sh
```

Bu kurulum **arka planda sürekli çalışan bir daemon bırakmaz**:
- `Type=oneshot` olarak PC açıldıktan ~45 saniye sonra (openGym/Docker `/api/health` için 60s'ye kadar bekleyerek) çalışır, son 3 günü senkronize eder ve ~3–5 saniye sonra **tamamen kapanır** (boşta **0% CPU, 0% GPU, 0 MB RAM**).
- Çalışırken de `Nice=19`, `IOSchedulingClass=idle`, `CPUQuota=20%` sınırlarıyla çalışır; oyun/iş performansını etkilemez.
- `OnUnitActiveSec=4h` ve `Persistent=true` ile PC açık kaldığı sürece 4 saatte bir güncellenir.
- Garmin şifren diske kaydedilmez; yalnızca OAuth token'ı `~/.config/opengym-garmin/tokens` altında tutulur.

Faydalı komutlar:

```bash
# Zamanlayıcı durumu
systemctl --user list-timers opengym-garmin-sync.timer

# Elle hemen çalıştır
systemctl --user start opengym-garmin-sync.service

# Son loglar
journalctl --user -u opengym-garmin-sync.service -n 30

# Kaldırma (token/ayarlar korunur)
bash scripts/garmin/uninstall-autostart.sh
```

## 5. Alternatif: Manuel Cron

`systemd` yerine klasik `cron` kullanmak istersen (`crontab -e`):

```cron
30 8,21 * * * OPENGYM_URL="https://gym.example.com" OPENGYM_TOKEN="<pair-token>" /usr/bin/python3 /path/to/openGym/scripts/garmin/sync.py --days 3 >> /tmp/opengym-garmin.log 2>&1
```

## 6. Offline Alternatif

Script çalıştırmak istemezsen openGym içinde **Sleep & Activity (`#/health`) → Import Garmin data** butonundan Garmin Connect Web dışa aktarım dosyasını (`.json` / `.csv`) doğrudan yükleyebilirsin.
