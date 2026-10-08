// perchance-scraper.js
const puppeteer = require('puppeteer');

/**
 * Memilih opsi dropdown pada frame generator Perchance.
 * Mengidentifikasi dropdown berdasarkan karakteristik opsi-opsinya:
 * - style: memiliki banyak pilihan (> 20)
 * - shape: memiliki opsi Square, Portrait, atau Landscape
 * - count: memiliki opsi numerik seperti 2, 4, 6...
 */
async function selectDropdown(frame, type, targetValue) {
  return await frame.evaluate((dropdownType, val) => {
    const selects = Array.from(document.querySelectorAll('select'));
    if (!selects.length) return false;

    let targetSelect = null;
    if (dropdownType === 'style') {
      targetSelect = selects.find(s => s.options.length > 20) || selects[0];
    } else if (dropdownType === 'shape') {
      targetSelect = selects.find(s =>
        Array.from(s.options).some(o => ['square', 'portrait', 'landscape'].includes(o.text.toLowerCase()))
      ) || selects[1];
    } else if (dropdownType === 'count') {
      targetSelect = selects.find(s =>
        Array.from(s.options).some(o => /^\d+$/.test(o.text.trim()))
      ) || selects[2];
    }

    if (!targetSelect) return false;

    const options = Array.from(targetSelect.options);
    const targetStr = String(val).trim().toLowerCase();

    // 1. Cocokkan tepat pada text atau value
    let chosen = options.find(o =>
      o.text.trim().toLowerCase() === targetStr ||
      o.value.trim().toLowerCase() === targetStr
    );

    // 2. Cocokkan awalan text
    if (!chosen) {
      chosen = options.find(o => o.text.trim().toLowerCase().startsWith(targetStr));
    }

    // 3. Cocokkan substring text
    if (!chosen) {
      chosen = options.find(o => o.text.trim().toLowerCase().includes(targetStr));
    }

    // Fallback untuk count: pilih yang terdekat / lebih besar
    if (!chosen && dropdownType === 'count') {
      const num = parseInt(val, 10) || 2;
      const numOptions = options
        .map(o => ({ opt: o, n: parseInt(o.value || o.text, 10) }))
        .filter(item => !isNaN(item.n))
        .sort((a, b) => a.n - b.n);

      const matchOrHigher = numOptions.find(item => item.n >= num);
      chosen = matchOrHigher ? matchOrHigher.opt : numOptions[0]?.opt;
    }

    if (chosen) {
      targetSelect.value = chosen.value;
      targetSelect.dispatchEvent(new Event('change', { bubbles: true }));
      targetSelect.dispatchEvent(new Event('input', { bubbles: true }));
      return { type: dropdownType, text: chosen.text, value: chosen.value };
    }
    return false;
  }, type, targetValue);
}

/**
 * Scraper gambar dari Perchance AI text-to-image generator
 * @param {Object} options
 * @param {string} options.prompt - Prompt teks
 * @param {string} options.artStyle - Nama style seni
 * @param {string} options.shape - Bentuk / rasio gambar
 * @param {number|string} options.howMany - Jumlah gambar yang diinginkan (1 - 6)
 * @param {Function} [options.onImageReady] - Callback dipanggil setiap gambar selesai dibuat (item, index, total)
 * @returns {Promise<Array<{type: 'base64'|'url', data: string}>>}
 */
async function scrapePerchance({ prompt, artStyle, shape, howMany, onImageReady }) {
  const count = Math.min(Math.max(parseInt(howMany, 10) || 1, 1), 6);

  const fs = require('fs');
  const termuxChromium = '/data/data/com.termux/files/usr/bin/chromium-browser';
  const termuxChromiumAlt = '/data/data/com.termux/files/usr/bin/chromium';
  const linuxChromium = '/usr/bin/chromium-browser';
  const execPath = process.env.PUPPETEER_EXECUTABLE_PATH || 
    (fs.existsSync(termuxChromium) ? termuxChromium : 
    (fs.existsSync(termuxChromiumAlt) ? termuxChromiumAlt :
    (fs.existsSync(linuxChromium) ? linuxChromium : undefined)));

  const isTermux = (process.env.PREFIX && process.env.PREFIX.includes('com.termux')) || fs.existsSync('/data/data/com.termux/files');
  if (isTermux && !execPath) {
    throw new Error('Chromium belum terpasang di Termux! Jalankan: pkg install -y chromium\n💡 Tips: Anda juga bisa memakai .text2img (berbasis API, instan & sangat hemat RAM).');
  }

  const launchOptions = {
    headless: "new",
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-zygote',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-default-apps',
      '--disable-sync',
      '--mute-audio',
      '--no-first-run'
    ]
  };
  if (execPath) launchOptions.executablePath = execPath;

  let browser;
  try {
    browser = await puppeteer.launch(launchOptions);
  } catch (launchErr) {
    if (isTermux) {
      throw new Error(`Gagal membuka Chromium di Termux (${launchErr.message}). Disarankan memakai perintah .text2img.`);
    } else {
      throw new Error(`Browser Puppeteer gagal dijalankan (${launchErr.message}). Kemungkinan server/panel Pterodactyl kekurangan paket lib GUI atau kehabisan RAM. Disarankan memakai perintah .text2img.`);
    }
  }

  try {
    const page = await browser.newPage();

    // Set viewport tinggi agar semua iframe (hingga 6 gambar) masuk viewport dan aktif
    await page.setViewport({ width: 1280, height: 3500 });

    // Blokir iklan, pelacak, dan resource berat agar tidak menyebabkan timeout
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = req.url().toLowerCase();
      const resourceType = req.resourceType();

      if (
        resourceType === 'media' ||
        resourceType === 'font' ||
        url.includes('doubleclick') ||
        url.includes('pubmatic') ||
        url.includes('quantumdex') ||
        url.includes('betweendigital') ||
        url.includes('ad-sandbox') ||
        url.includes('criteo') ||
        url.includes('lijit') ||
        url.includes('adform') ||
        url.includes('rubiconproject') ||
        url.includes('casalemedia') ||
        url.includes('openx') ||
        url.includes('adnxs')
      ) {
        req.abort();
      } else {
        req.continue();
      }
    });

    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );

    await page.goto('https://perchance.org/ai-text-to-image-generator', {
      waitUntil: 'domcontentloaded',
      timeout: 35000
    });

    // Cari iframe generator; URL frame Perchance memakai subdomain dinamis.
    let generatorFrame = null;
    const deadline = Date.now() + 25000;
    while (!generatorFrame && Date.now() < deadline) {
      for (const candidate of page.frames()) {
        if (candidate === page.mainFrame()) continue;
        try {
          const hasGeneratorControls = await candidate.evaluate(() => {
            const hasPrompt = Array.from(document.querySelectorAll('textarea')).some(
              textarea => !textarea.placeholder?.toLowerCase().includes('store prompts')
            );
            const hasGenerateButton = Boolean(
              document.querySelector('#generateButtonEl') ||
              Array.from(document.querySelectorAll('button')).find(button => /generate/i.test(button.textContent || ''))
            );
            return hasPrompt && hasGenerateButton;
          });
          if (hasGeneratorControls) {
            generatorFrame = candidate;
            break;
          }
        } catch {
          // Abaikan frame yang detach saat inisialisasi
        }
      }
      if (!generatorFrame) await new Promise(r => setTimeout(r, 500));
    }

    if (!generatorFrame) {
      throw new Error('Iframe generator Perchance tidak ditemukan.');
    }

    // Atur parameter dropdown
    if (artStyle) {
      await selectDropdown(generatorFrame, 'style', artStyle);
    }
    if (shape) {
      await selectDropdown(generatorFrame, 'shape', shape);
    }

    // Di Perchance pilihan dropdown jumlah adalah 2, 4, 6...
    let dropdownCount = 2;
    if (count > 4) {
      dropdownCount = 6;
    } else if (count > 2) {
      dropdownCount = 4;
    } else {
      dropdownCount = 2;
    }
    await selectDropdown(generatorFrame, 'count', dropdownCount);

    // Isi prompt ke textarea generator (bukan textarea notes)
    const promptSet = await generatorFrame.evaluate(text => {
      const tas = Array.from(document.querySelectorAll('textarea'));
      const promptTa = tas.find(t => !t.placeholder?.toLowerCase().includes('store prompts')) || tas[1] || tas[0];
      if (!promptTa) return false;

      const setter = Object.getOwnPropertyDescriptor(promptTa.constructor.prototype, 'value')?.set;
      if (setter) setter.call(promptTa, text);
      else promptTa.value = text;

      promptTa.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      promptTa.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, prompt);

    if (!promptSet) {
      throw new Error('Input prompt Perchance tidak ditemukan.');
    }

    // Klik tombol generate
    await generatorFrame.click('#generateButtonEl');

    // Beri jeda sebentar agar container iframe terbentuk lalu scroll agar IntersectionObserver aktif
    await new Promise(r => setTimeout(r, 1500));
    await generatorFrame.evaluate(() => {
      const iframes = Array.from(document.querySelectorAll('iframe'));
      iframes.forEach(ifc => ifc.scrollIntoView({ behavior: 'instant', block: 'center' }));
    }).catch(() => {});

    // Pterodactyl biasanya lebih lambat merender hasil dibanding desktop.
    const imageDeadline = Date.now() + Math.max(count * 30000, 180000);
    const foundImages = [];
    const seenSrcs = new Set();
    let loopIteration = 0;

    while (foundImages.length < count && Date.now() < imageDeadline) {
      await new Promise(r => setTimeout(r, 800));
      loopIteration++;

      // Setiap beberapa detik, scroll ulang iframe agar jika ada batch baru langsung terpicu
      if (loopIteration % 3 === 0) {
        await generatorFrame.evaluate(() => {
          const iframes = Array.from(document.querySelectorAll('iframe'));
          iframes.forEach(ifc => ifc.scrollIntoView({ behavior: 'instant', block: 'center' }));
        }).catch(() => {});
      }

      for (const candidate of page.frames()) {
        if (candidate === page.mainFrame() || candidate === generatorFrame) continue;
        if (!/^https?:\/\//i.test(candidate.url())) continue;

        try {
          const imagesInFrame = await candidate.evaluate(async () => {
            const imgs = Array.from(document.querySelectorAll('img')).filter(img => {
              const src = img.src || '';
              const altText = `${img.alt || ''} ${img.title || ''}`;
              return src &&
                !/^chrome-(?:error|extension):/i.test(src) &&
                !/^data:image\/svg\+xml/i.test(src) &&
                !/offline|dino|error page|network error/i.test(altText) &&
                img.naturalWidth > 150 &&
                img.naturalHeight > 150;
            });

            const results = [];
            for (const img of imgs) {
              if (img.src.startsWith('blob:')) {
                const blob = await fetch(img.src).then(res => res.blob());
                const data = await new Promise(resolve => {
                  const reader = new FileReader();
                  reader.onloadend = () => resolve(reader.result);
                  reader.readAsDataURL(blob);
                });
                results.push({ type: 'base64', data });
              } else if (img.src.startsWith('data:')) {
                results.push({ type: 'base64', data: img.src });
              } else {
                results.push({ type: 'url', data: img.src });
              }
            }
            return results;
          });

          for (const item of imagesInFrame) {
            if (!seenSrcs.has(item.data)) {
              seenSrcs.add(item.data);
              foundImages.push(item);

              // Kirim gambar secara progresif jika callback disediakan
              if (typeof onImageReady === 'function') {
                try {
                  await onImageReady(item, foundImages.length, count);
                } catch (cbError) {
                  console.error('[scrapePerchance] onImageReady callback error:', cbError);
                }
              }

              if (foundImages.length >= count) break;
            }
          }
        } catch {
          // Abaikan error evaluasi jika frame sedang dirender ulang
        }

        if (foundImages.length >= count) break;
      }
    }

    if (foundImages.length === 0) {
      throw new Error(`Perchance tidak menghasilkan gambar dalam waktu yang ditentukan.`);
    }

    return foundImages.slice(0, count);
  } finally {
    await browser.close();
  }
}

module.exports = { scrapePerchance };