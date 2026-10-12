const axios = require('axios');
const cheerio = require('cheerio');

async function getAyatKalam(nomorSurah, nomorAyat) {
  try {
    // Sesuai format URL: /ayat/{nomorAyat}/{nomorSurah}
    const url = `https://kalam.sindonews.com/ayat/${nomorAyat}/${nomorSurah}`;

    const response = await axios.get(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      timeout: 10000,
    });
    const source =
      response.request?.res?.responseUrl ||
      response.request?.responseURL ||
      url;

    const $ = cheerio.load(response.data);

    // Ambil judul/header (misal: "QS. Al-Fatihah Ayat ke-5")
    const title =
      $('h1').first().text().trim() ||
      $('.breadcrumb, .title-surah').first().text().trim() ||
      `QS. Surat ke-${nomorSurah} Ayat ke-${nomorAyat}`;

    const arab =
      $('.arabic-ayat, .ayat-arab, .text-arab, .arabic').first().text().trim();
    const latin =
      $('.latin-ayat, .ayat-latin, .text-latin, .latin').first().text().trim();
    const terjemahan =
      $('.arti-ayat, .ayat-indo, .ayat-arti, .arti, .text-arti').first().text().trim();
    const tafsir = $('.desc-tafsir').first().text()
      .split('***')
      .map(paragraph => paragraph.trim())
      .filter(Boolean)
      .join('\n\n');

    if (!arab || !latin || !terjemahan) {
      throw new Error('Struktur halaman berubah; teks ayat tidak berhasil dibaca.');
    }

    return {
      status: true,
      source,
      title,
      arab,
      latin,
      terjemahan,
      tafsir,
    };
  } catch (error) {
    if (error.response && error.response.status === 404) {
      throw new Error(`Ayat atau surat tidak ditemukan (404). Pastikan nomor surah (1-114) dan nomor ayat valid.`);
    }
    throw new Error(`Gagal mengambil data dari Kalam Sindonews: ${error.message}`);
  }
}

module.exports = { getAyatKalam };