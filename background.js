chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'START_OCR') {
        handleOcrProcess(message.imageData).then(sendResponse);
        return true;
    }
});

async function handleOcrProcess(imageData) {
    let offscreenCreated = false;
    try {
        // Ambil cache KTP dari storage
        const storageData = await new Promise((resolve) => {
            chrome.storage.local.get({ ktpHistory: {} }, (res) => {
                resolve(res || { ktpHistory: {} });
            });
        });

        // Buat offscreen document
        try {
            await chrome.offscreen.createDocument({
                url: 'offscreen.html',
                reasons: ['DOM_SCRAPING'],
                justification: 'Menjalankan Tesseract.js offline'
            });
            offscreenCreated = true;
        } catch (e) {
            if (e.message && e.message.includes('Only a single offscreen')) {
                try { await chrome.offscreen.closeDocument(); } catch (_) {}
                await chrome.offscreen.createDocument({
                    url: 'offscreen.html',
                    reasons: ['DOM_SCRAPING'],
                    justification: 'Menjalankan Tesseract.js offline'
                });
                offscreenCreated = true;
            } else {
                throw e;
            }
        }

        // Kirim ke offscreen untuk OCR + cache lookup
        const ocrResult = await chrome.runtime.sendMessage({
            type: 'PROCESS_IMAGE',
            imageData,
            ktpHistory: storageData.ktpHistory
        });

        return ocrResult;
    } catch (err) {
        return { success: false, error: err.message };
    } finally {
        if (offscreenCreated) {
            try { await chrome.offscreen.closeDocument(); } catch (_) {}
        }
    }
}
