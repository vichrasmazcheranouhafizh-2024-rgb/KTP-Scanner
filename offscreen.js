// =========================================================================
// KTP SCANNER ENGINE V5 — Multi-Rotation Merge + Anti-Campur Parser
// =========================================================================
// Perbaikan V5 (di atas V4), fokus ke akurasi & OUTPUT TIDAK TERCAMPUR:
//   1. stopAtForeignLabel(): setiap field dipotong begitu ketemu label field
//      LAIN yang ikut kebawa di baris yang sama (penyebab utama field tercampur)
//   2. NIK fallback tidak lagi menggabungkan digit dari SELURUH teks lintas
//      baris (bisa mencampur angka NIK dengan tanggal lahir/RT-RW) — sekarang
//      per-baris saja, dan divalidasi plausibilitas tanggal lahir di dalamnya
//   3. RT/RW: parser baru (extractRtRw) menangani "001/002", "RT 001 RW 002",
//      "RT: 003 / RW: 004", dll — sebelumnya sering gagal & duplikat teks
//   4. KEL/DESA: label gabungan "KEL/DESA" tidak lagi menyisakan kata "DESA"
//      dobel di hasil alamat
//   5. TEMPAT/TGL LAHIR: label gabungan dipotong penuh; ada fallback jika
//      label & data terpisah baris tanpa label berulang
//   6. Merge antar hasil rotasi/mode kini pakai margin (bukan skor mentah)
//      supaya field tidak "loncat" ke hasil OCR lain yang tidak konsisten
//   7. Bug kritis di popup.js: chrome.tabs.query salah pakai 'activeTab'
//      alih-alih 'active' — menyebabkan autofill selalu gagal cari tab aktif
// -------------------------------------------------------------------------
// Perbaikan V5.1 — fokus AKURASI OCR mentah (bukan cuma parser):
//   8. Resolusi upscale dinaikkan (1600x1000) — teks kecil KTP lebih terbaca
//   9. Contrast stretch kini dinamis (persentil histogram), bukan angka
//      tetap — tidak lagi clipping di foto yang lebih gelap/terang
//  10. Sharpening (unsharp mask) sebelum threshold — bantu teks blur
//  11. Mode 'adaptive' (local threshold ala Bradley) sebagai fallback —
//      jauh lebih tahan bayangan/cahaya tidak rata dari foto kamera HP
//  12. Pass khusus ANGKA (whitelist digit) untuk NIK & tanggal lahir —
//      menghilangkan kebingungan huruf-mirip-angka (O/0, S/5, B/8, dst)
//      yang jadi sumber utama typo di NIK & tanggal lahir
// =========================================================================

const KTP_FIELDS = ['nik', 'nama', 'tempatLahir', 'tanggalLahir',
    'jenisKelamin', 'alamat', 'agama', 'statusPerkawinan', 'pekerjaan'];

// =========================================================================
// LABEL FIELD LAIN — dipakai untuk memotong nilai yang "tercampur"
// Kadang Tesseract menggabung 2 baris fisik jadi 1 baris teks, sehingga
// nilai sebuah field ikut membawa label dan isi field berikutnya.
// stopAtForeignLabel() memotong nilai sebelum label field lain muncul.
// =========================================================================
const ALL_LABELS = [
    'KEWARGANEGARAAN', 'WARGANEGARA', 'BERLAKU HINGGA', 'BERLAKU',
    'PEKERJAAN', 'STATUS PERKAWINAN', 'PERKAWINAN', 'STATUS', 'AGAMA',
    'JENIS KELAMIN', 'KELAMIN', 'GOL. DARAH', 'GOL DARAH', 'GOLONGAN DARAH',
    'ALAMAT', 'TEMPAT/TGL LAHIR', 'TEMPAT', 'TGL LAHIR', 'LAHIR', 'NAMA', 'NIK'
];
const FOREIGN_LABELS = {
    nama: ALL_LABELS.filter(l => l !== 'NAMA'),
    tempatLahir: ALL_LABELS.filter(l => !['TEMPAT/TGL LAHIR', 'TEMPAT', 'TGL LAHIR', 'LAHIR'].includes(l)),
    // Untuk alamat: RT/RW/KEL/DESA/KEC BUKAN label asing (memang bagian dari alamat)
    alamat: ALL_LABELS.filter(l => l !== 'ALAMAT'),
    agama: ALL_LABELS.filter(l => l !== 'AGAMA'),
    pekerjaan: ALL_LABELS.filter(l => l !== 'PEKERJAAN'),
};

function stopAtForeignLabel(str, foreignLabels) {
    if (!str) return str;
    const upper = str.toUpperCase();
    let cutIndex = str.length;
    for (const label of foreignLabels) {
        const idx = upper.indexOf(label);
        if (idx > 0 && idx < cutIndex) cutIndex = idx;
    }
    return str.substring(0, cutIndex).replace(/[,.\-\s]+$/, '').trim();
}

// Ekstrak RT/RW dengan format fleksibel: "001/002", "RT 001 RW 002",
// "RT: 003 / RW: 004", dll. Mengembalikan string "RT/RW" ternormalisasi
// atau null jika tidak ada angka yang bisa diambil.
function extractRtRw(str) {
    if (!str) return null;
    const cleanStr = digitsToDigits(str);

    // Pola paling umum: dua angka dipisah garis miring, mis. "001/002"
    const combo = cleanStr.match(/(\d{1,3})\s*[\/\\]\s*(\d{1,3})/);
    if (combo) {
        const rt = combo[1].padStart(3, '0');
        const rw = combo[2].padStart(3, '0');
        return rt + '/' + rw;
    }

    // Pola terpisah: "RT 001" dan "RW 002" berdiri sendiri-sendiri
    const rtMatch = cleanStr.match(/RT[.\s:]*?(\d{1,3})/i);
    const rwMatch = cleanStr.match(/RW[.\s:]*?(\d{1,3})/i);
    const rt = rtMatch ? rtMatch[1].padStart(3, '0') : null;
    const rw = rwMatch ? rwMatch[1].padStart(3, '0') : null;
    if (rt || rw) return (rt || '???') + '/' + (rw || '???');

    return null;
}

// Cek apakah NIK 16 digit "masuk akal": tanggal lahir tersembunyi di digit
// ke-7-10 (dd+40 untuk perempuan, mm) harus berupa tanggal & bulan valid
function isNikPlausible(nik) {
    if (!/^\d{16}$/.test(nik)) return false;
    let dd = parseInt(nik.substring(6, 8), 10);
    const mm = parseInt(nik.substring(8, 10), 10);
    if (dd > 40) dd -= 40;
    return dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12;
}

// =========================================================================
// PASS KHUSUS ANGKA — parser ringan untuk hasil OCR dengan whitelist digit
// Dipakai untuk menyempurnakan NIK & tanggal lahir yang paling rawan typo
// (O/0, S/5, B/8, dll) karena OCR biasa harus menebak antara huruf & angka.
// =========================================================================
function parseDigitOnlyPass(text) {
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    let nik = null;
    let bestNoise = Infinity;
    for (const ln of lines) {
        const digitsOnly = ln.replace(/[^0-9]/g, '');
        const m = digitsOnly.match(/\d{16}/);
        if (m) {
            const noise = ln.replace(/\s/g, '').length - 16;
            if (noise < bestNoise) { bestNoise = noise; nik = m[0]; }
        }
    }

    let tanggalLahir = null;
    for (const ln of lines) {
        // Lewati baris yang sama dengan baris NIK supaya tidak salah ambil
        if (nik && ln.replace(/[^0-9]/g, '').includes(nik)) continue;
        const m = ln.match(/(\d{2})[\s\-.\/](\d{2})[\s\-.\/](\d{4})/);
        if (m) { tanggalLahir = `${m[1]}-${m[2]}-${m[3]}`; break; }
    }

    return { nik, tanggalLahir };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'PROCESS_IMAGE') {
        runLocalOCR(message.imageData, message.ktpHistory)
            .then(sendResponse)
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }
});

async function runLocalOCR(base64Image, ktpHistory = {}) {
    let worker = null;
    try {
        worker = await Tesseract.createWorker('ind', 1, {
            workerPath: chrome.runtime.getURL('lib/worker.min.js'),
            corePath: chrome.runtime.getURL('lib/tesseract-core.wasm.js'),
            langPath: chrome.runtime.getURL('lib/'),
            gzip: false,
            workerBlobURL: false,
            cachePath: 'extension',
        });

        await worker.setParameters({
            tessedit_pageseg_mode: '6',
            preserve_interword_spaces: '1',
        });

        // Cek portrait atau landscape
        const dims = await getDims(base64Image);
        const isPortrait = dims.h > dims.w;

        // Urutan rotasi berdasarkan orientasi
        const angles = isPortrait
            ? [90, 270, 0, 180]   // Portrait KTP: 90° atau 270° paling mungkin
            : [0, 180, 90, 270];  // Landscape KTP: 0° paling mungkin

        // Kumpulkan hasil dari semua rotasi + mode
        const allResults = [];

        // === FASE 1: Coba setiap rotasi dengan mode 'enhance' ===
        for (const angle of angles) {
            const processed = await preprocessImage(base64Image, angle, 'enhance');
            const { data: { text, confidence } } = await worker.recognize(processed);
            const parsed = parseKTP(text);
            allResults.push({ parsed, confidence, angle, mode: 'enhance' });
        }

        // === FASE 2: Jika NIK atau nama masih kosong, coba 'raw' (tanpa threshold) ===
        const hasNik = allResults.some(r => r.parsed.nik && /^\d{16}$/.test(r.parsed.nik));
        const hasNama = allResults.some(r => r.parsed.nama && r.parsed.nama.length >= 3);

        if (!hasNik || !hasNama) {
            // Coba raw mode untuk 2 rotasi terbaik
            const sortedByScore = allResults
                .map(r => ({ ...r, totalScore: scoreResult(r.parsed, r.confidence) }))
                .sort((a, b) => b.totalScore - a.totalScore);

            const topAngles = sortedByScore.slice(0, 2).map(r => r.angle);
            const uniqueAngles = [...new Set(topAngles)];

            for (const angle of uniqueAngles) {
                const processed = await preprocessImage(base64Image, angle, 'raw');
                const { data: { text, confidence } } = await worker.recognize(processed);
                const parsed = parseKTP(text);
                allResults.push({ parsed, confidence, angle, mode: 'raw' });
            }
        }

        // === FASE 2.5: Jika NIK belum masuk akal / alamat masih kosong, coba
        // threshold ADAPTIF (lebih tahan bayangan/cahaya tidak rata di foto HP)
        const hasPlausibleNik = allResults.some(r => r.parsed.nik && isNikPlausible(r.parsed.nik));
        const hasAlamat = allResults.some(r => r.parsed.alamat && r.parsed.alamat.length >= 5);

        if (!hasPlausibleNik || !hasAlamat) {
            const sortedNow = allResults
                .map(r => ({ ...r, totalScore: scoreResult(r.parsed, r.confidence) }))
                .sort((a, b) => b.totalScore - a.totalScore);
            const bestAngles = [...new Set(sortedNow.slice(0, 2).map(r => r.angle))];

            for (const angle of bestAngles) {
                const processed = await preprocessImage(base64Image, angle, 'adaptive');
                const { data: { text, confidence } } = await worker.recognize(processed);
                const parsed = parseKTP(text);
                allResults.push({ parsed, confidence, angle, mode: 'adaptive' });
            }
        }

        // === MERGE: untuk setiap field, ambil nilai terbaik dari semua hasil ===
        const merged = mergeResults(allResults);

        // === FASE 3: PASS KHUSUS ANGKA — NIK & tanggal lahir paling rawan typo
        // karena OCR biasa bisa bingung O/0, S/5, B/8, dll. Dengan whitelist
        // karakter digit, akurasi pembacaan angka jauh lebih tinggi.
        try {
            const bestOverall = allResults
                .map(r => ({ ...r, totalScore: scoreResult(r.parsed, r.confidence) }))
                .sort((a, b) => b.totalScore - a.totalScore)[0];

            await worker.setParameters({
                tessedit_pageseg_mode: '6',
                preserve_interword_spaces: '1',
                tessedit_char_whitelist: '0123456789/.-: ',
            });
            const digitImage = await preprocessImage(base64Image, bestOverall.angle, 'enhance');
            const { data: { text: digitText } } = await worker.recognize(digitImage);
            const digitPass = parseDigitOnlyPass(digitText);

            // Reset whitelist supaya tidak mempengaruhi pass lain di masa depan
            await worker.setParameters({ tessedit_char_whitelist: '' });

            // NIK: pass digit-only jauh lebih bisa dipercaya untuk angka murni,
            // jadi diprioritaskan selama hasilnya masuk akal
            if (digitPass.nik && isNikPlausible(digitPass.nik)) {
                merged.nik = digitPass.nik;
            }
            // Tanggal lahir: hanya dipakai sebagai pelengkap jika belum ada,
            // karena pass digit-only kehilangan konteks spasial (bisa saja
            // salah ambil dari baris lain)
            if (!merged.tanggalLahir && digitPass.tanggalLahir) {
                merged.tanggalLahir = digitPass.tanggalLahir;
            }
        } catch (e) {
            console.warn('[KTP] Pass digit-only gagal, lanjut pakai hasil biasa:', e);
        }

        // === BELAJAR DARI KTP SEBELUMNYA (cache per NIK) ===
        if (merged.nik && merged.nik.length === 16 && ktpHistory[merged.nik]) {
            const cached = { ...ktpHistory[merged.nik] };
            // Gunakan data cache, tapi isi field kosong dari hasil OCR baru
            for (const field of KTP_FIELDS) {
                if (!cached[field] && merged[field]) {
                    cached[field] = merged[field];
                }
            }
            // Selalu prefer cache untuk NIK dan nama (sudah dikoreksi user sebelumnya)
            for (const field of KTP_FIELDS) {
                if (cached[field]) merged[field] = cached[field];
            }
            merged._fromCache = true;
        }

        // Post-processing: infer jenis kelamin dari NIK
        if (merged.nik && merged.nik.length === 16 && !merged.jenisKelamin) {
            const tgl = parseInt(merged.nik.substring(6, 8));
            merged.jenisKelamin = (tgl >= 40) ? 'PEREMPUAN' : 'LAKI-LAKI';
        }

        return { success: true, data: merged };

    } catch (error) {
        console.error('OCR Error:', error);
        return { success: false, error: error.message || 'Gagal memuat OCR' };
    } finally {
        if (worker) { try { await worker.terminate(); } catch (e) { } }
    }
}

// =========================================================================
// PREPROCESSING V5 — upscale lebih tinggi + sharpen + threshold adaptif
// =========================================================================
// mode 'enhance'  = grayscale + sharpen + Otsu threshold GLOBAL (cepat, baik
//                    untuk foto dengan pencahayaan rata)
// mode 'adaptive' = grayscale + sharpen + threshold LOKAL per-area (lebih
//                    lambat, tapi jauh lebih baik untuk foto HP dengan
//                    bayangan/silau/cahaya tidak rata — sumber typo umum)
// mode 'raw'      = grayscale saja, biarkan Tesseract yang threshold sendiri
// =========================================================================
async function preprocessImage(base64, angle, mode) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            let w = img.width, h = img.height;

            // Upscale jika terlalu kecil — target resolusi dinaikkan supaya
            // teks kecil di KTP (tinggi huruf hanya beberapa mm) lebih terbaca
            const MIN_W = 1600, MIN_H = 1000;
            let scale = 1;
            if (w < MIN_W || h < MIN_H) {
                scale = Math.max(MIN_W / w, MIN_H / h);
                w = Math.round(w * scale);
                h = Math.round(h * scale);
            }

            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d', { willReadFrequently: true });

            const absA = Math.abs(angle) % 360;
            canvas.width = (absA === 90 || absA === 270) ? h : w;
            canvas.height = (absA === 90 || absA === 270) ? w : h;

            ctx.translate(canvas.width / 2, canvas.height / 2);
            ctx.rotate((angle * Math.PI) / 180);
            ctx.drawImage(img, -w / 2, -h / 2, w, h);

            if (mode === 'enhance' || mode === 'adaptive') {
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const d = imgData.data;
                const cw = canvas.width, ch = canvas.height;

                // 1. Grayscale
                let gray = new Float32Array(cw * ch);
                for (let i = 0, p = 0; i < d.length; i += 4, p++) {
                    gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                }

                // 2. Contrast stretch DINAMIS berdasarkan histogram gambar asli
                // (bukan angka tetap) — supaya foto yang lebih gelap/terang tetap
                // ter-normalisasi dengan baik, bukan malah clipping
                gray = contrastStretch(gray, cw, ch);

                // 3. Sharpen ringan (unsharp mask) — membantu teks blur akibat
                // upscale atau kamera HP yang kurang fokus
                gray = sharpenGray(gray, cw, ch);

                if (mode === 'enhance') {
                    applyOtsuThreshold(gray, cw, ch, d);
                } else {
                    applyAdaptiveThreshold(gray, cw, ch, d);
                }
                ctx.putImageData(imgData, 0, 0);
            }
            // mode 'raw' = grayscale saja, biarkan Tesseract handle threshold

            resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve(base64);
        img.src = base64;
    });
}

// Regangkan kontras berdasarkan persentil 1%-99% histogram gambar itu sendiri
// (menggantikan angka tetap 120±135 yang sebelumnya bisa clipping di foto
// yang lebih gelap/terang dari rata-rata)
function contrastStretch(gray, w, h) {
    const n = w * h;
    let min = 255, max = 0;
    for (let i = 0; i < n; i++) {
        if (gray[i] < min) min = gray[i];
        if (gray[i] > max) max = gray[i];
    }
    const hist = new Array(256).fill(0);
    for (let i = 0; i < n; i++) hist[Math.round(gray[i])]++;

    // Cari batas persentil 1% dan 99% supaya outlier ekstrem tidak menentukan rentang
    const p1 = Math.floor(n * 0.01), p99 = Math.floor(n * 0.99);
    let cum = 0, lo = 0, hi = 255;
    for (let v = 0; v < 256; v++) { cum += hist[v]; if (cum >= p1) { lo = v; break; } }
    cum = 0;
    for (let v = 255; v >= 0; v--) { cum += hist[v]; if (cum >= (n - p99)) { hi = v; break; } }
    if (hi <= lo) { lo = min; hi = max; }
    if (hi <= lo) return gray;

    const range = hi - lo;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        let v = ((gray[i] - lo) / range) * 255;
        out[i] = Math.min(255, Math.max(0, v));
    }
    return out;
}

// Unsharp mask sederhana (kernel 3x3) untuk mempertajam tepi huruf
function sharpenGray(gray, w, h) {
    const out = new Float32Array(w * h);
    const at = (x, y) => gray[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const v = 5 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1);
            out[y * w + x] = Math.min(255, Math.max(0, v));
        }
    }
    return out;
}

// Otsu threshold GLOBAL — cepat, cocok untuk pencahayaan rata
function applyOtsuThreshold(gray, w, h, d) {
    const n = w * h;
    const hist = new Array(256).fill(0);
    for (let i = 0; i < n; i++) hist[Math.round(gray[i])]++;

    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0, wB = 0, wF = 0;
    let maxVariance = 0, bestThresh = 128;
    for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (wB === 0) continue;
        wF = n - wB;
        if (wF === 0) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const variance = wB * wF * (mB - mF) * (mB - mF);
        if (variance > maxVariance) { maxVariance = variance; bestThresh = t; }
    }

    for (let i = 0; i < n; i++) {
        const v = gray[i] <= bestThresh ? 0 : 255;
        const idx = i * 4;
        d[idx] = v; d[idx + 1] = v; d[idx + 2] = v;
    }
}

// Adaptive local threshold (metode Bradley, via integral image) — jauh lebih
// tahan terhadap bayangan/cahaya tidak rata dibanding Otsu global
function applyAdaptiveThreshold(gray, w, h, d) {
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let rowSum = 0;
        const rowBase = (y + 1) * (w + 1);
        const prevBase = y * (w + 1);
        for (let x = 0; x < w; x++) {
            rowSum += gray[y * w + x];
            integral[rowBase + x + 1] = integral[prevBase + x + 1] + rowSum;
        }
    }

    const s2 = Math.max(8, Math.floor(Math.max(w, h) / 16));
    const T = 15; // persen ambang di bawah rata-rata lokal supaya dianggap teks

    for (let y = 0; y < h; y++) {
        const y1 = Math.max(0, y - s2), y2 = Math.min(h - 1, y + s2);
        for (let x = 0; x < w; x++) {
            const x1 = Math.max(0, x - s2), x2 = Math.min(w - 1, x + s2);
            const count = (x2 - x1 + 1) * (y2 - y1 + 1);
            const sum = integral[(y2 + 1) * (w + 1) + (x2 + 1)]
                - integral[y1 * (w + 1) + (x2 + 1)]
                - integral[(y2 + 1) * (w + 1) + x1]
                + integral[y1 * (w + 1) + x1];
            const mean = sum / count;
            const p = y * w + x;
            const v = (gray[p] * 100 < mean * (100 - T)) ? 0 : 255;
            const idx = p * 4;
            d[idx] = v; d[idx + 1] = v; d[idx + 2] = v;
        }
    }
}

function getDims(base64) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.width, h: img.height });
        img.onerror = () => resolve({ w: 0, h: 0 });
        img.src = base64;
    });
}

// =========================================================================
// MERGE — ambil nilai terbaik per-field dari semua hasil rotasi
// =========================================================================
function mergeResults(allResults) {
    const merged = {};
    // Margin: hasil lain hanya menggantikan nilai yang sudah ada bila skornya
    // jelas lebih unggul. Ini mencegah field "loncat" antar hasil OCR yang
    // saling tidak konsisten (penyebab utama output tercampur).
    const OVERRIDE_MARGIN = 15;

    for (const field of KTP_FIELDS) {
        let bestValue = null;
        let bestScore = -1;

        for (const { parsed, confidence } of allResults) {
            const value = parsed[field];
            if (!value || value.length === 0) continue;

            const score = fieldScore(field, value, confidence);

            if (bestValue === null) {
                if (score > bestScore) { bestScore = score; bestValue = value; }
            } else if (score > bestScore + OVERRIDE_MARGIN) {
                bestScore = score;
                bestValue = value;
            }
        }

        merged[field] = bestValue || null;
    }

    return merged;
}

// Scoring per-field — semakin tinggi semakin baik
function fieldScore(field, value, confidence) {
    const confBonus = (confidence || 0) / 100 * 5;

    switch (field) {
        case 'nik': {
            // NIK 16 digit murni = skor tertinggi
            if (/^\d{16}$/.test(value)) {
                return 100 + (isNikPlausible(value) ? 15 : 0) + confBonus;
            }
            // Punya 14-16 digit tapi ada huruf campuran
            const digitCount = (value.match(/\d/g) || []).length;
            if (digitCount >= 14) return 50 + confBonus;
            return 10 + digitCount + confBonus;
        }
        case 'nama': {
            // Nama valid: huruf saja, panjang >= 3
            const clean = value.replace(/[^A-Za-z\s'\-\.]/g, '');
            if (clean.length >= 3 && /^[A-Za-z]/.test(clean)) {
                return 50 + Math.min(clean.length, 30) + confBonus;
            }
            if (clean.length >= 2) return 30 + confBonus;
            return 10 + clean.length;
        }
        case 'tanggalLahir': {
            // Format DD-MM-YYYY
            if (/^\d{2}-\d{2}-\d{4}$/.test(value)) return 100 + confBonus;
            if (/\d{2}.*\d{2}.*\d{4}/.test(value)) return 60 + confBonus;
            return 10 + value.length;
        }
        case 'jenisKelamin': {
            if (value === 'LAKI-LAKI' || value === 'PEREMPUAN') return 100 + confBonus;
            if (value.includes('LAKI') || value.includes('PEREMPUAN')) return 70 + confBonus;
            return 20 + confBonus;
        }
        case 'agama': {
            const valid = ['ISLAM', 'KRISTEN', 'KATOLIK', 'HINDU', 'BUDDHA', 'KONGHUCU'];
            if (valid.includes(value.toUpperCase())) return 100 + confBonus;
            return 20 + value.length + confBonus;
        }
        case 'statusPerkawinan': {
            const valid = ['BELUM KAWIN', 'KAWIN', 'CERAI HIDUP', 'CERAI MATI', 'CERAI'];
            if (valid.includes(value.toUpperCase())) return 100 + confBonus;
            return 20 + value.length + confBonus;
        }
        default: {
            // tempatLahir, alamat, pekerjaan: semakin panjang semakin baik
            return 10 + Math.min(value.length, 50) + confBonus;
        }
    }
}

// =========================================================================
// SCORING TOTAL (untuk sorting, bukan untuk merge)
// =========================================================================
function scoreResult(data, confidence) {
    let s = 0;
    if (data.nik && data.nik.length === 16) s += 12;
    if (data.nama && data.nama.length >= 3) s += 6;
    if (data.tempatLahir) s += 3;
    if (data.tanggalLahir) s += 4;
    if (data.jenisKelamin) s += 3;
    if (data.alamat) s += 2;
    if (data.agama) s += 2;
    if (data.statusPerkawinan) s += 2;
    if (data.pekerjaan) s += 2;
    s += ((confidence || 0) / 100) * 3;
    return s;
}

// =========================================================================
// PARSER KTP INDONESIA — V4 ROBUST
// =========================================================================
function parseKTP(rawText) {
    // Bersihkan tapi PERTAHANKAN struktur baris
    const text = rawText
        .replace(/[:=]/g, ' ')
        .replace(/['`\u2018\u2019\u201c\u201d]/g, '')
        .replace(/\u2014|\u2013/g, '-')
        .replace(/\u00a0/g, ' ')
        .replace(/\t/g, ' ');

    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 1);

    const result = {
        nik: null, nama: null, tempatLahir: null, tanggalLahir: null,
        jenisKelamin: null, alamat: null, agama: null,
        statusPerkawinan: null, pekerjaan: null
    };

    // ===== 1. CARI NIK (16 digit) =====
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const upper = line.toUpperCase();

        // Baris "polos" tanpa label NIK hanya dianggap kandidat NIK jika:
        // - panjang digit bersih 14-20 karakter (bukan RT/RW, telepon, dsb yang lebih pendek)
        // - hampir seluruhnya digit/mirip-digit (bukan campuran huruf alamat)
        const stripped = line.trim().replace(/\s+/g, '');
        const looksLikeNikLine = /^[\dOoIil]{14,20}$/.test(stripped);

        if (upper.includes('NIK') || looksLikeNikLine) {
            // Hapus label NIK dan spasi, lalu cari 16 digit
            let digits = line.replace(/NIK/gi, '').trim();
            digits = digits.replace(/\s+/g, ''); // HAPUS SPASI — fix utama!
            digits = digitsToDigits(digits);
            const m = digits.match(/\d{16}/);
            if (m) {
                result.nik = m[0];
                break;
            }
            // Jika belum 16 digit, coba baris berikutnya juga
            if (i + 1 < lines.length) {
                let nextDigits = lines[i + 1].replace(/\s+/g, '');
                nextDigits = digitsToDigits(nextDigits);
                const m2 = nextDigits.match(/\d{16}/);
                if (m2) { result.nik = m2[0]; break; }

                // Coba gabungkan kedua baris
                let combined = (digits + nextDigits).replace(/\s+/g, '');
                combined = digitsToDigits(combined);
                const m3 = combined.match(/\d{16}/);
                if (m3) { result.nik = m3[0]; break; }
            }
        }
    }

    // Fallback: cari 16 digit PER BARIS (bukan gabungan seluruh teks!)
    // Menggabungkan digit dari seluruh dokumen berisiko mencampur angka dari
    // field lain (tanggal lahir, RT/RW, dll) menjadi NIK yang salah.
    if (!result.nik) {
        let bestCandidate = null;
        let bestNoise = Infinity;
        for (const ln of lines) {
            const onlyDigitLike = ln.replace(/[^0-9OoIil]/g, '');
            if (onlyDigitLike.length < 14) continue;
            const fixed = digitsToDigits(onlyDigitLike);
            const m = fixed.match(/\d{16}/);
            if (m) {
                // Pilih baris paling "bersih" (paling sedikit karakter non-digit di sekitar)
                const noise = ln.replace(/\s/g, '').length - 16;
                if (noise < bestNoise) { bestNoise = noise; bestCandidate = m[0]; }
            }
        }
        if (bestCandidate) result.nik = bestCandidate;
    }

    // ===== 2. PARSE SETIAP FIELD =====
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const upper = line.toUpperCase();

        // --- NAMA ---
        if (!result.nama && (upper.includes('NAMA') || upper.startsWith('NAM'))) {
            // Hindari "NAMA DALAM" (header KTP) atau "NAMA PROPINSI"
            if (upper.includes('DALAM') || upper.includes('PROPINSI') || upper.includes('PROVINSI')) continue;

            let val = line.replace(/^.*?NAMA/i, '').replace(/^[^A-Za-z\s'-]+/, '').trim();
            // Potong jika baris ini ternyata menyatu dengan label field lain (hasil OCR yang salah gabung baris)
            val = stopAtForeignLabel(val, FOREIGN_LABELS.nama);

            // FIX V4: Jika nilai kosong (label NAMA saja), cek baris berikutnya
            if (!val || val.length < 2) {
                if (i + 1 < lines.length && looksLikeName(lines[i + 1])) {
                    val = stopAtForeignLabel(lines[i + 1].trim(), FOREIGN_LABELS.nama);
                }
            }

            result.nama = cleanText(val);
            // Jika masih kosong setelah clean, reset agar bisa dicoba ulang
            if (!result.nama) result.nama = null;
        }

        // --- TEMPAT & TANGGAL LAHIR ---
        if (!result.tempatLahir && (upper.includes('TEMPAT') || upper.includes('LAHIR') || upper.includes('TGL'))) {
            // Hindari "TEMPAT TINGGAL"
            if (upper.includes('TINGGAL')) continue;

            let val = line
                .replace(/^.*?(TEMPAT\s*[\/\\]?\s*TGL\.?\s*LAHIR|TEMPAT\s*LAHIR|TGL\.?\s*LAHIR|TEMPAT|TGL|LAHIR)/i, '')
                .replace(/^[^\w]+/, '').trim();
            val = stopAtForeignLabel(val, FOREIGN_LABELS.tempatLahir);

            // Format umum: "KOTA, DD-MM-YYYY" atau "KOTA DD-MM-YYYY"
            const dateRe = /(\d{2})[\s\-.\/](\d{2})[\s\-.\/](\d{4})/;
            const dm = val.match(dateRe);

            if (dm) {
                result.tanggalLahir = `${dm[1]}-${dm[2]}-${dm[3]}`;
                const idx = val.indexOf(dm[0]);
                let place = val.substring(0, idx).replace(/[,.\-\s]+$/, '').trim();
                result.tempatLahir = cleanText(place);
            } else {
                const parts = val.split(',');
                if (parts.length >= 2) {
                    result.tempatLahir = cleanText(parts[0].trim());
                    result.tanggalLahir = normalizeDate(parts[1].trim());
                }
            }

            // FIX V4: Jika tempat lahir di baris berikutnya (label diulang di baris itu)
            if (!result.tempatLahir && i + 1 < lines.length) {
                const nextUpper = lines[i + 1].toUpperCase().trim();
                if (nextUpper.includes('TEMPAT') || nextUpper.includes('LAHIR') || nextUpper.includes('TGL')) {
                    let nextVal = lines[i + 1].replace(/^.*?(TEMPAT|TGL|LAHIR)/i, '').replace(/^[^\w]+/, '').trim();
                    const dm2 = nextVal.match(dateRe);
                    if (dm2) {
                        result.tanggalLahir = `${dm2[1]}-${dm2[2]}-${dm2[3]}`;
                        let place = nextVal.substring(0, nextVal.indexOf(dm2[0])).replace(/[,.\-\s]+$/, '').trim();
                        result.tempatLahir = cleanText(place);
                    }
                }
            }

            // FIX V5: Label "TEMPAT/TGL LAHIR" berdiri sendiri (kosong), datanya
            // di baris berikutnya TANPA mengulang label — cek pola tanggal langsung
            if (!result.tempatLahir && (!val || val.length < 2) && i + 1 < lines.length) {
                const nextLine = lines[i + 1];
                const nextUpper2 = nextLine.toUpperCase();
                // Pastikan baris berikutnya bukan field lain
                const isForeign = FOREIGN_LABELS.tempatLahir.some(l => nextUpper2.includes(l));
                if (!isForeign) {
                    const dm3 = nextLine.match(dateRe);
                    if (dm3) {
                        result.tanggalLahir = `${dm3[1]}-${dm3[2]}-${dm3[3]}`;
                        let place = nextLine.substring(0, nextLine.indexOf(dm3[0])).replace(/[,.\-\s]+$/, '').trim();
                        result.tempatLahir = cleanText(place);
                    }
                }
            }
        }

        // --- JENIS KELAMIN ---
        if (!result.jenisKelamin && (
            upper.includes('KELAMIN') || upper.includes('KFLAMIN') ||
            upper.includes('KLMIN') || upper.includes('JENIS') ||
            upper.includes('LAKI') || upper.includes('PEREMPUAN') ||
            upper.includes('LK') || upper.includes('PR')
        )) {
            if (upper.includes('LAKI') || upper.match(/\bLK\b/)) {
                result.jenisKelamin = 'LAKI-LAKI';
            } else if (upper.includes('PEREMPUAN') || upper.match(/\bPR\b/) || upper.includes('PEMPUAN')) {
                result.jenisKelamin = 'PEREMPUAN';
            }
        }

        // --- ALAMAT (multi-line) ---
        if (!result.alamat && (upper.includes('ALAMAT') || upper.startsWith('ALMT'))) {
            let val = line.replace(/^.*?ALAMAT/i, '').replace(/^[^A-Za-z0-9]+/, '').trim();
            // Potong jika baris ALAMAT ternyata menyatu dengan label field LAIN (bukan RT/RW/KEL/KEC yang memang bagian alamat)
            val = stopAtForeignLabel(val, FOREIGN_LABELS.alamat);
            result.alamat = val;

            // Baca baris berikutnya
            let j = i + 1;
            while (j < lines.length) {
                const nu = lines[j].toUpperCase().trim();
                // Stop jika masuk field lain
                if (nu.includes('AGAMA') || nu.includes('STATUS') ||
                    nu.includes('PEKERJAAN') || nu.includes('KEWARGANEGARAAN') ||
                    nu.includes('BERLAKU') || nu.includes('NIK') ||
                    (nu.includes('NAMA') && !nu.includes('DALAM'))) break;

                const trimmed = lines[j].trim();
                if (trimmed.length < 2) { j++; continue; }

                if (nu.includes('RT') || nu.includes('RW') || /\d{1,3}\s*[\/\\]\s*\d{1,3}/.test(nu)) {
                    const rtRw = extractRtRw(trimmed);
                    if (rtRw) result.alamat += ' RT/RW ' + rtRw;
                } else if (nu.includes('KEL') || nu.includes('DESA') || nu.includes('KFL')) {
                    // Tangani label gabungan "KEL/DESA" dulu supaya tidak sisa kata "DESA" ganda
                    const kel = stopAtForeignLabel(
                        trimmed.replace(/^.*?(KEL\s*[\/\\]?\s*DESA|KEL|DESA|KFL)/i, '').replace(/^[^A-Za-z]+/, '').trim(),
                        FOREIGN_LABELS.alamat
                    );
                    if (kel) result.alamat += ' Kel/Desa ' + cleanText(kel);
                } else if (nu.includes('KEC') || nu.includes('KFC')) {
                    const kec = stopAtForeignLabel(
                        trimmed.replace(/^.*?(KEC|KFC)/i, '').replace(/^[^A-Za-z]+/, '').trim(),
                        FOREIGN_LABELS.alamat
                    );
                    if (kec) result.alamat += ' Kec ' + cleanText(kec);
                } else if (!nu.includes('TEMPAT') && !nu.includes('LAHIR')) {
                    result.alamat += ' ' + stopAtForeignLabel(trimmed, FOREIGN_LABELS.alamat);
                }
                j++;
            }
        }

        // --- AGAMA ---
        if (!result.agama && upper.includes('AGAMA')) {
            let val = line.replace(/^.*?AGAMA/i, '').replace(/^[^A-Za-z]+/, '').trim().toUpperCase();
            val = stopAtForeignLabel(val, FOREIGN_LABELS.agama);
            result.agama = normalizeAgama(val);
        }

        // --- STATUS PERKAWINAN ---
        if (!result.statusPerkawinan && (
            upper.includes('PERKAWINAN') ||
            (upper.includes('STATUS') && !upper.includes('KTP'))
        )) {
            if (upper.includes('BELUM')) result.statusPerkawinan = 'BELUM KAWIN';
            else if (upper.includes('CERAI') && upper.includes('HIDUP')) result.statusPerkawinan = 'CERAI HIDUP';
            else if (upper.includes('CERAI') && upper.includes('MATI')) result.statusPerkawinan = 'CERAI MATI';
            else if (upper.includes('CERAI')) result.statusPerkawinan = 'CERAI';
            else if (upper.includes('KAWIN')) result.statusPerkawinan = 'KAWIN';
        }

        // --- PEKERJAAN ---
        if (!result.pekerjaan && (upper.includes('PEKERJAAN') || upper.includes('KERJA'))) {
            let val = line.replace(/^.*?(PEKERJAAN|KERJA)/i, '').replace(/^[^A-Za-z]+/, '').trim();
            val = stopAtForeignLabel(val, FOREIGN_LABELS.pekerjaan);
            result.pekerjaan = cleanText(val);
        }
    }

    // ===== 3. FALLBACK: cari jenis kelamin di seluruh teks =====
    if (!result.jenisKelamin) {
        const all = text.toUpperCase();
        if (all.includes('LAKI')) result.jenisKelamin = 'LAKI-LAKI';
        else if (all.includes('PEREMPUAN') || all.includes('PEMPUAN')) result.jenisKelamin = 'PEREMPUAN';
    }

    // ===== 4. BERSIHKAN FIELD =====
    for (const f of ['nama', 'tempatLahir', 'pekerjaan']) {
        if (result[f]) result[f] = cleanText(result[f]);
    }
    if (result.alamat) result.alamat = cleanAlamat(result.alamat);

    return result;
}

// =========================================================================
// Cek apakah baris terlihat seperti nama (bukan field lain)
// =========================================================================
function looksLikeName(line) {
    if (!line || line.trim().length < 2) return false;
    const trimmed = line.trim();
    const alphaCount = (trimmed.match(/[A-Za-z]/g) || []).length;
    const digitCount = (trimmed.match(/[0-9]/g) || []).length;

    // Jika lebih banyak digit dari huruf, bukan nama
    if (digitCount > alphaCount) return false;
    // Jika lebih dari 30% digit, bukan nama
    if (digitCount / trimmed.length > 0.3) return false;

    const upper = trimmed.toUpperCase();
    // Bukan nama jika mengandung keyword field lain
    const fieldKeywords = ['TEMPAT', 'LAHIR', 'TGL', 'ALAMAT', 'JENIS', 'KELAMIN',
        'AGAMA', 'STATUS', 'PERKAWINAN', 'PEKERJAAN', 'NIK', 'PROVINSI',
        'KEL/DESA', 'KEC', 'RT/RW', 'KOTA', 'KABUPATEN', 'DALAM'];
    for (const kw of fieldKeywords) {
        if (upper.includes(kw)) return false;
    }

    return true;
}

// =========================================================================
// HELPER FUNCTIONS
// =========================================================================

// Konversi huruf yang sering salah baca jadi digit — 2 FASE
// Fase 1: aman (O→0, I→1, S→5) — konversi yang hampir selalu benar
// Fase 2: agresif (D→0, B→8, dll) — hanya jika fase 1 tidak cukup 16 digit
function digitsToDigits(str) {
    if (!str) return '';

    // Fase 1: konversi aman saja
    let result = str
        .replace(/O/g, '0')
        .replace(/o/g, '0')
        .replace(/I/g, '1')
        .replace(/l/g, '1')
        .replace(/\|/g, '1')
        .replace(/S/g, '5')
        .replace(/s/g, '5');

    // Cek apakah sudah ada cukup digit
    const digitStr = result.replace(/[^0-9]/g, '');
    if (digitStr.length >= 16) return result;

    // Fase 2: konversi lebih agresif sebagai fallback
    result = str
        .replace(/O/g, '0').replace(/o/g, '0')
        .replace(/D/g, '0').replace(/d/g, '0')
        .replace(/I/g, '1').replace(/l/g, '1')
        .replace(/\|/g, '1')
        .replace(/Z/g, '2').replace(/z/g, '2')
        .replace(/S/g, '5').replace(/s/g, '5')
        .replace(/b/g, '6').replace(/B/g, '8')
        .replace(/g/g, '9').replace(/q/g, '9');

    return result;
}

// Bersihkan teks NAMA/TEMPAT LAHIR/PEKERJAAN — convert digit jadi huruf
function cleanText(str) {
    if (!str) return '';
    return str
        .toUpperCase()
        .replace(/0/g, 'O')
        .replace(/1/g, 'I')
        .replace(/2/g, 'Z')
        .replace(/3/g, 'E')
        .replace(/4/g, 'A')
        .replace(/5/g, 'S')
        .replace(/6/g, 'G')
        .replace(/7/g, 'T')
        .replace(/8/g, 'B')
        .replace(/9/g, 'G')
        .replace(/RN/g, 'M')
        .replace(/\s+/g, ' ')
        .replace(/[^A-Z\s'\-\.\/]/g, '')
        .trim();
}

// Bersihkan ALAMAT — pertahankan digit (RT/RW, nomor rumah)
function cleanAlamat(str) {
    if (!str) return '';
    return str
        .toUpperCase()
        .replace(/RN/g, 'M')
        .replace(/[^A-Z0-9\s'\-\.\/]/g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s*\/\s*/g, '/')       // rapikan spasi di sekitar "/"
        .replace(/(RT\/RW \S+)(?:\s+\1)+/g, '$1') // buang duplikasi RT/RW jika terulang
        .replace(/\s+,/g, ',')
        .trim();
}

function normalizeAgama(val) {
    if (!val) return '';
    const c = val.replace(/[^A-Z]/g, '');
    if (c.includes('ISLAM')) return 'ISLAM';
    if (c.includes('KRISTEN') || c.includes('PROTESTAN')) return 'KRISTEN';
    if (c.includes('KATOLIK')) return 'KATOLIK';
    if (c.includes('HINDU')) return 'HINDU';
    if (c.includes('BUDDHA') || c.includes('BUDHA')) return 'BUDDHA';
    if (c.includes('KONGHUCU') || c.includes('KHONGHUCU')) return 'KONGHUCU';
    return cleanText(val);
}

function normalizeDate(str) {
    if (!str) return '';
    const c = digitsToDigits(str).replace(/[^0-9]+/g, '-');
    const m = c.match(/(\d{2})-(\d{2})-(\d{4})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return str;
}