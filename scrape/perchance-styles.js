'use strict';

const ART_STYLES = [
  'Cute 3D Icon',
  'Painted Anime',
  'Casual Photo',
  'Cinematic',
  'Digital Painting',
  'Concept Art',
  'No style',
  '3D Disney Character',
  '2D Disney Character',
  'Disney Sketch',
  'Concept Sketch',
  'Painterly',
  'Oil Painting',
  'Oil Painting - Realism',
  'Oil Painting - Old',
  'Oil Painting - 70s Pulp',
  'Professional Photo',
  'Anime',
  'Drawn Anime',
  'Anime Screencap',
  'Cute Anime',
  'Soft Anime',
  'Fantasy Painting',
  'Fantasy Landscape',
  'Fantasy Portrait',
  'Studio Ghibli',
  '50s Enamel Sign',
  'Vintage Comic',
  'Franco-Belgian Comic',
  'Tintin Comic',
  'Medieval',
  'Pixel Art',
  'Furry - Oil',
  'Furry - Cinematic',
  'Furry - Painted',
  'Furry - Drawn',
  'Cute Figurine',
  '3D Emoji',
  'Illustration',
  'Cute Illustration',
  'Flat Illustration',
  'Watercolor',
  '1990s Photo',
  '1980s Photo',
  '1970s Photo',
  '1960s Photo',
  '1950s Photo',
  '1940s Photo',
  '1930s Photo',
  '1920s Photo',
  'Vintage Pulp Art',
  '50s Infomercial Anime',
  '3D Pokemon',
  'Painted Pokemon',
  '2D Pokemon',
  'Vintage Anime',
  'Neon Vintage Anime',
  'Manga',
  'Fantasy World Map',
  'Fantasy City Map',
  'Old World Map',
  '3D Isometric Icon',
  'Flat Style Icon',
  'Flat Style Logo',
  'Game Art Icon',
  'Digital Painting Icon',
  'Concept Art Icon',
  'Cute 3D Icon Set',
  'Crayon Drawing',
  'Pencil',
  'Tattoo Design',
  'Waifu',
  'YuGiOh Art',
  'Traditional Japanese',
  'Nihonga Painting',
  'Claymation',
  'Cartoon',
  'Cursed Photo',
  'MTG Card'
];

// 3 Pilihan Shape sesuai permintaan & dukungan generator Perchance
const SHAPES = ['Square', 'Portrait', 'Landscape'];

/**
 * Mencocokkan nama atau nomor style (1 - 79)
 * @param {string|number} input
 * @returns {string|null}
 */
function matchStyle(input) {
  const value = String(input || '').trim().toLowerCase();
  if (!value) return null;

  // Mendukung nomor 1 - 79
  const num = parseInt(value, 10);
  if (!isNaN(num) && num >= 1 && num <= ART_STYLES.length) {
    return ART_STYLES[num - 1];
  }

  // Alias
  if (value.includes('imperial anime') || value.includes('infomercial anime')) {
    return '50s Infomercial Anime';
  }

  // 1. Cocokkan persis
  const exact = ART_STYLES.find(style => style.toLowerCase() === value);
  if (exact) return exact;

  // 2. Cocokkan awalan
  const starts = ART_STYLES.find(style => style.toLowerCase().startsWith(value));
  if (starts) return starts;

  // 3. Cocokkan substring
  const includes = ART_STYLES.find(style => style.toLowerCase().includes(value));
  if (includes) return includes;

  return null;
}

/**
 * Mencocokkan nama atau nomor shape (1 - 3)
 * 1: Square, 2: Portrait, 3: Landscape
 * @param {string|number} input
 * @returns {string|null}
 */
function matchShape(input) {
  const value = String(input || '').trim().toLowerCase();
  if (!value) return null;

  // Mendukung nomor 1 - 3
  const num = parseInt(value, 10);
  if (!isNaN(num) && num >= 1 && num <= SHAPES.length) {
    return SHAPES[num - 1];
  }

  // 1. Cocokkan persis
  const exact = SHAPES.find(shape => shape.toLowerCase() === value);
  if (exact) return exact;

  // 2. Cocokkan substring
  const includes = SHAPES.find(shape => shape.toLowerCase().includes(value));
  if (includes) return includes;

  return null;
}

module.exports = { ART_STYLES, SHAPES, matchStyle, matchShape };
