# WAKU — Enterprise WhatsApp Messaging Workspace

**WAKU** adalah aplikasi desktop Windows portable & web **Enterprise WhatsApp Messaging** yang terintegrasi penuh dengan server **GOWA (`go-whatsapp-web-multidevice`)**. Dirancang untuk tim customer service, operasional, dan pemasaran yang membutuhkan shared inbox multi-user, manajemen kontak & pelabelan CRM, broadcast anti-banned, asisten AI CLI (lokal & remote SSH), serta keamanan data berstandar enterprise.

---

## Fitur Utama

### 1. Aplikasi Desktop Windows Portable (`waku.exe`)
- **Standalone Native App:** Dibangun dengan Electron (tanpa Chrome, tanpa address bar, tanpa jendela terminal).
- **Zero Manual `.env` Setup Wizard:** Saat pertama kali dibuka, pengguna langsung diarahkan ke Setup Wizard untuk memilih database, mengatur Server GOWA, dan membuat akun Admin pertama.
- **100% Portable (`data/`):** Seluruh data tersimpan di folder `data/` sejajar dengan `waku.exe` sehingga mudah di-backup atau dipindahkan antar PC/flashdisk.

### 2. Enkripsi Database Standar Enterprise
- **Encrypted SQLite Vault (`data/waku.db.enc`):** Untuk mode lokal tanpa install server DB, seluruh file database dan metadata kunci (`data/vault.meta.enc`) dienkripsi penuh menggunakan **AES-256-GCM** dengan derivasi kunci **scrypt** dari *Master Passphrase* — **tidak ada kunci atau database plaintext di disk**.
- **Dukungan PostgreSQL:** Untuk pemakaian tim multi-user terpusat.
- **Enkripsi Kredensial at-Rest:** Kredensial server GOWA dan kredensial SSH AI CLI dienkripsi **AES-256-GCM**; password pengguna di-hash menggunakan **bcrypt**.

### 3. Shared Inbox Multi-User & Multi-Device
- Manajemen akun **Admin & User** dengan kontrol akses per perangkat (`canSend`).
- Tab percakapan lengkap: **Semua**, **Belum Dibaca**, **Kontak**, **Grup**, **Newsletter**, dan **Arsip**.
- Pelacakan agen pengirim pada setiap pesan keluar, pin percakapan, tandai belum dibaca, pesan *view-once*, reaksi, tarik pesan, serta pengunduhan media terdekripsi otomatis.
- Panel inspektor kontak di sisi kanan (aksi cepat, simpan/edit kontak, label, media bersama, dan aktivitas agen).

### 4. CRM Kontak, Pelabelan & Template Pesan
- Manajemen kontak tersimpan dan pelabelan warna per perangkat.
- Tambah kontak dari daftar kontak GOWA secara massal ke dalam label atau buat kontak baru.
- Manajemen template pesan cepat untuk balasan terstandar.

### 5. Broadcast dengan Perlindungan Anti-Banned
- Pengaturan jeda acak (*random delay*) & jeda per batch (*batch pause*).
- **Spintax** (`{Halo|Hai|Selamat pagi}`) dan penyisipan *invisible zero-width characters* agar tiap pesan unik.
- Validasi nomor aktif WhatsApp (`/user/check`), simulasi mengetik (`composing`), pengacakan urutan penerima, batas pengiriman harian, jam tenang (*quiet hours*), *cooldown* per penerima, serta manajemen **Blacklist / Opt-Out**.

### 6. Asisten AI CLI (Lokal & Remote SSH)
- Integrasi CLI allowlist (`agy`, `claude`, `gemini`, `ollama`, `codex`) baik secara **lokal** maupun **remote via SSH** (autentikasi password atau private key terenkripsi AES-256-GCM).
- Mode respons cepat tanpa rujukan (default) dan mode **Knowledge Base** (mendukung upload file JSON).

---

## Cara Pakai Cepat (Windows Portable)

1. Unduh **`waku.exe`** terbaru dari halaman [GitHub Releases](https://github.com/kotajakarta/waku/releases).
2. Letakkan `waku.exe` di folder pilihan Anda (misalnya `D:\WAKU\waku.exe`) lalu klik ganda.
3. Pada **Setup Wizard** pertama kali:
   - Pilih **SQLite Vault (Enterprise)** dan buat **Master Passphrase** (min. 8 karakter) — *atau pilih **PostgreSQL** jika menggunakan server database terpusat*.
   - Isi **Server GOWA** (opsional, bisa ditambah/edit kapan saja di dalam aplikasi).
   - Buat **Akun Admin** pertama Anda.
4. Data otomatis tersimpan terenkripsi di folder `data/` sejajar dengan `waku.exe`:
   ```text
   D:\WAKU\
   ├── waku.exe
   └── data\
       ├── vault.meta.enc
       └── waku.db.enc
   ```

---

## Pengembangan Lokal (Development)

### Prasyarat
- Node.js 20+ / 22+
- PostgreSQL (opsional jika menggunakan SQLite)
- Python 3 + Pillow (opsional, hanya untuk konversi icon saat build Windows `.exe`)

### Menjalankan Mode Development
1. Salin konfigurasi environment ke `.env` di root proyek:
   ```env
   DATABASE_URL="postgresql://user:password@localhost:5432/wa-js"
   PORT=3001
   JWT_SECRET=ganti_dengan_rahasia_minimal_32_karakter
   APP_ENCRYPTION_KEY=ganti_dengan_kunci_enkripsi_minimal_32_karakter
   ```
2. Sinkronkan schema database & jalankan aplikasi:
   ```bash
   npm install
   npm --prefix server run db:generate
   npm --prefix server run db:push
   ./dev.sh
   ```
   - Backend berjalan di `http://localhost:3001`
   - Frontend Vite berjalan di `http://localhost:5173`

### Menjalankan Test
```bash
npm --prefix server test
```

### Build Windows Portable (`waku.exe`)
```bash
./buil-exe.sh
```
Hasil executable tunggal akan tersedia di `dist-win/waku.exe`.

---

## Arsitektur Proyek
```text
├── client/          # Frontend React + Vite + TypeScript + Tailwind CSS
├── server/          # Backend Express + TypeScript + Prisma (PostgreSQL & SQLite)
├── desktop/         # Wrapper Electron (main.cjs, vault.cjs, setup.html, unlock.html)
├── dev.sh           # Skrip menjalankan mode development
├── buil-exe.sh      # Pipeline build otomatis ke dist-win/waku.exe
└── waku.ico         # Icon aplikasi Windows
```
