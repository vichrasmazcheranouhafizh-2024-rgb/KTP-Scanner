// =========================================================================
// POPUP.JS V3 — Sederhana: Scan → Verifikasi → Autofill
// =========================================================================
// "Belajar" = otomatis simpan data per NIK ke storage.
// Scan KTP yang sama lagi nanti → langsung pakai data yang tersimpan.
// =========================================================================

let base64Image = null;
let originalOcrData = null;

const dropZone = document.getElementById('drop-zone');
const btnScan = document.getElementById('btn-scan');
const btnAutofill = document.getElementById('btn-autofill');
const statusContainer = document.getElementById('status-container');
const previewContainer = document.getElementById('preview-container');

// ===== 1. INPUT: Drag-Drop, File Select, Paste =====
dropZone.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = e => handleFile(e.target.files[0]);
    input.click();
});

dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) handleFile(e.dataTransfer.files[0]);
});

document.addEventListener('paste', (e) => {
    const items = (e.clipboardData || e.originalEvent.clipboardData).items;
    for (let item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
            handleFile(item.getAsFile());
            break;
        }
    }
});

function handleFile(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
        showStatus('File terlalu besar! Maks 10MB.', 'error');
        return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
        base64Image = e.target.result;
        showStatus('Gambar dimuat. Klik "Mulai Scan".', 'success');
        btnScan.disabled = false;
        previewContainer.style.display = 'none';
    };
    reader.readAsDataURL(file);
}

// ===== 2. SCAN KTP =====
btnScan.addEventListener('click', () => {
    if (!base64Image) return;
    btnScan.disabled = true;
    showStatus('Memproses OCR... mohon tunggu.', '');

    chrome.runtime.sendMessage({ type: 'START_OCR', imageData: base64Image }, (response) => {
        if (chrome.runtime.lastError) {
            showStatus('Error komunikasi extension.', 'error');
            btnScan.disabled = false;
            return;
        }

        if (response && response.success) {
            originalOcrData = { ...response.data };
            showPreview(response.data);

            // Tampilkan indikator apakah data dari cache
            const fromCache = response.data._fromCache;
            const cacheBadge = document.getElementById('cache-badge');
            if (fromCache) {
                showStatus('Data dari cache KTP sebelumnya. Silakan verifikasi.', 'success');
                if (cacheBadge) cacheBadge.style.display = 'inline-block';
            } else {
                if (cacheBadge) cacheBadge.style.display = 'none';
                const filled = Object.values(response.data)
                    .filter(v => v && v.length > 0 && v !== '_fromCache').length;
                showStatus(`OCR selesai. ${filled} field terbaca. Silakan koreksi jika perlu.`, 'success');
            }

            // Hapus flag internal
            delete response.data._fromCache;
        } else {
            showStatus('Gagal: ' + (response ? response.error : 'Unknown error'), 'error');
            btnScan.disabled = false;
        }
    });
});

function showPreview(data) {
    previewContainer.style.display = 'block';
    const fields = ['nik', 'nama', 'tempatLahir', 'tanggalLahir',
                     'jenisKelamin', 'alamat', 'agama', 'statusPerkawinan', 'pekerjaan'];
    fields.forEach(f => {
        const el = document.getElementById('field-' + f);
        if (el) el.value = data[f] || '';
    });
}

// ===== 3. AUTOFILL + SIMPAN KE CACHE =====
btnAutofill.addEventListener('click', async () => {
    const dataToFill = {};
    const fields = ['nik', 'nama', 'tempatLahir', 'tanggalLahir',
                     'jenisKelamin', 'alamat', 'agama', 'statusPerkawinan', 'pekerjaan'];
    fields.forEach(f => {
        dataToFill[f] = (document.getElementById('field-' + f).value || '').trim();
    });

    // Simpan ke cache storage (ini yang membuat extension "belajar")
    if (dataToFill.nik && dataToFill.nik.length === 16) {
        try {
            const result = await chrome.storage.local.get({ ktpHistory: {} });
            const history = result.ktpHistory || {};
            // Selalu update — user sudah verifikasi di form preview
            history[dataToFill.nik] = { ...dataToFill };
            await chrome.storage.local.set({ ktpHistory: history });
            console.log('[KTP] Tersimpan ke cache:', dataToFill.nik);
        } catch (e) {
            console.warn('[KTP] Gagal simpan cache:', e);
        }
    }

    // Kirim ke content script untuk autofill
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab) {
        showStatus('Tidak ada tab aktif.', 'error');
        return;
    }

    chrome.tabs.sendMessage(activeTab.id, { type: 'AUTOFILL_FORM', data: dataToFill }, (res) => {
        if (chrome.runtime.lastError) {
            showStatus('Gagal mengisi form. Pastikan di halaman klinik yang benar.', 'error');
        } else if (res && res.success) {
            showStatus('Form berhasil diisi otomatis!', 'success');
        } else {
            showStatus('Gagal: ' + (res ? res.message : 'Error'), 'error');
        }
    });
});

function showStatus(msg, type) {
    statusContainer.textContent = msg;
    statusContainer.className = type || '';
}