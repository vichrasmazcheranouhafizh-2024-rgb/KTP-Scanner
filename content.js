// =========================================================================
// CONTENT SCRIPT — Autofill ke form klinik
// =========================================================================
const SELECTORS = {
    nik: '#nik-input',
    nama: '#nama-pasien',
    tempatLahir: '#tempat-lahir',
    tanggalLahir: '#tgl-lahir',
    jenisKelamin: '#gender-select',
    alamat: 'textarea[name="alamat"]',
    agama: '#agama',
    statusPerkawinan: '#status-nikah',
    pekerjaan: '#pekerjaan'
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'AUTOFILL_FORM') {
        try {
            const data = message.data;
            fillField(SELECTORS.nik, data.nik);
            fillField(SELECTORS.nama, data.nama);
            fillField(SELECTORS.tempatLahir, data.tempatLahir);
            fillField(SELECTORS.tanggalLahir, data.tanggalLahir);
            fillField(SELECTORS.jenisKelamin, data.jenisKelamin, 'gender');
            fillField(SELECTORS.alamat, data.alamat);
            fillField(SELECTORS.agama, data.agama, 'agama');
            fillField(SELECTORS.statusPerkawinan, data.statusPerkawinan, 'status');
            fillField(SELECTORS.pekerjaan, data.pekerjaan);
            sendResponse({ success: true });
        } catch (err) {
            sendResponse({ success: false, message: err.message });
        }
    }
    return true;
});

function fillField(selector, value, dropdownType) {
    if (!value || !value.trim()) return;
    const val = value.trim();
    const el = document.querySelector(selector);
    if (!el) {
        console.warn('[KTP Scanner] Selector tidak ditemukan:', selector);
        return;
    }

    if (el.tagName === 'SELECT') {
        const upper = val.toUpperCase();
        let matched = false;

        for (const opt of el.options) {
            const t = opt.text.toUpperCase().trim();
            if (t === upper || t.includes(upper) || upper.includes(t)) {
                el.value = opt.value;
                matched = true;
                break;
            }
        }
        if (!matched && dropdownType === 'gender') {
            if (upper.includes('LAKI') || upper === 'L') {
                for (const opt of el.options) {
                    if (opt.text.toUpperCase().includes('LAKI') || opt.text === 'L') { el.value = opt.value; matched = true; break; }
                }
            } else if (upper.includes('PEREMPUAN') || upper === 'P') {
                for (const opt of el.options) {
                    if (opt.text.toUpperCase().includes('PEREMPUAN') || opt.text === 'P') { el.value = opt.value; matched = true; break; }
                }
            }
        }
        if (!matched && dropdownType === 'agama') {
            for (const opt of el.options) {
                if (opt.text.toUpperCase().includes(upper)) { el.value = opt.value; matched = true; break; }
            }
        }
        if (!matched) el.value = val;
    } else {
        el.value = val;
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    const tracker = el._valueTracker;
    if (tracker) tracker.setValue(val);
}