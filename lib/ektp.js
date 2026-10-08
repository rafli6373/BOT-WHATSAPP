// lib/ektp.js
const axios = require("axios");
const FormData = require("form-data");
const Jimp = require("jimp");

module.exports = {
    uploadToCatbox: async (buffer) => {
        try {
            if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
                return { success: false, url: null, error: "Buffer foto kosong" };
            }

            let jpegBuffer = buffer;
            try {
                const image = await Jimp.read(buffer);
                jpegBuffer = await image.quality(90).getBufferAsync(Jimp.MIME_JPEG);
            } catch {
                return { success: false, url: null, error: "Format foto tidak didukung" };
            }

            let form = new FormData();
            form.append("reqtype", "fileupload");
            form.append("fileToUpload", jpegBuffer, {
                filename: "pasphoto.jpg",
                contentType: "image/jpeg"
            });

            let upload = await axios.post(
                "https://catbox.moe/user/api.php",
                form,
                { headers: form.getHeaders() }
            );

            if (!upload.data || !upload.data.includes("https://")) {
                return { success: false, url: null, error: upload.data };
            }

            return { success: true, url: upload.data.trim() };
        } catch (e) {
            return { success: false, url: null, error: e.message };
        }
    },

    generateEKTP: async (params) => {
        try {
            const api = "https://api.siputzx.my.id/api/canvas/ektp";
            const apiParams = { ...params };

            if (apiParams.rt_rw !== undefined) {
                apiParams["rt/rw"] = apiParams.rt_rw;
                delete apiParams.rt_rw;
            }

            if (apiParams.kel_desa !== undefined) {
                apiParams["kel/desa"] = apiParams.kel_desa;
                delete apiParams.kel_desa;
            }

            const url =
                api +
                "?" +
                Object.entries(apiParams)
                    .map(([a, b]) => `${encodeURIComponent(a)}=${encodeURIComponent(b)}`)
                    .join("&");

            let result = await axios.get(url, { responseType: "arraybuffer" });

            if (!/image/.test(result.headers["content-type"])) {
                return { success: false, buffer: null, error: result.data.toString() };
            }

            return { success: true, buffer: Buffer.from(result.data) };
        } catch (e) {
            return { success: false, buffer: null, error: e.message };
        }
    }
};
