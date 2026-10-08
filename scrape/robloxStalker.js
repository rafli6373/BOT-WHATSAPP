// robloxStalker.js
require('dotenv').config();
const axios = require('axios');

const PRESENCE_MAP = {
  0: 'Offline atau status disembunyikan',
  1: 'Online (Website)',
  2: 'In-Game (Sedang Bermain)',
  3: 'In-Studio (Roblox Studio)'
};

/**
 * Mengambil detail lengkap akun Roblox berdasarkan username.
 * @param {string} username
 */
async function stalkRobloxUser(username) {
  try {
    // 1. Ambil User ID dari Username
    const userRes = await axios.post('https://users.roblox.com/v1/usernames/users', {
      usernames: [username],
      excludeBannedUsers: false
    });

    const userData = userRes.data.data?.[0];
    if (!userData) {
      return { success: false, message: `User "${username}" tidak ditemukan.` };
    }

    const userId = userData.id;
    const robloxCookie = process.env.ROBLOX_COOKIE?.trim();
    const presenceConfig = robloxCookie
      ? {
          headers: {
            Cookie: robloxCookie.startsWith('.ROBLOSECURITY=')
              ? robloxCookie
              : `.ROBLOSECURITY=${robloxCookie}`
          }
        }
      : undefined;

    // 2. Ambil data profil, presence, avatar, dan statistik publik.
    const [profileRes, presenceRes, thumbRes, friendsCountRes, followersCountRes, followingCountRes] = await Promise.all([
      axios.get(`https://users.roblox.com/v1/users/${userId}`),
      axios.post('https://presence.roblox.com/v1/presence/users', { userIds: [userId] }, presenceConfig),
      axios.get(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=352x352&format=Png&isCircular=false`),
      axios.get(`https://friends.roblox.com/v1/users/${userId}/friends/count`).catch(() => null),
      axios.get(`https://friends.roblox.com/v1/users/${userId}/followers/count`).catch(() => null),
      axios.get(`https://friends.roblox.com/v1/users/${userId}/followings/count`).catch(() => null)
    ]);

    const profile = profileRes.data;
    const presence = presenceRes.data.userPresences?.[0] || {};
    const avatarUrl = thumbRes.data.data?.[0]?.imageUrl || null;

    const presenceType = presence.userPresenceType ?? 0;
    const statusText = PRESENCE_MAP[presenceType] || 'Unknown';

    // Format tanggal pembuatan akun
    const createdAt = profile.created 
      ? new Date(profile.created).toLocaleDateString('id-ID', { dateStyle: 'long' }) 
      : '-';
    const accountAgeDays = profile.created
      ? Math.floor((Date.now() - new Date(profile.created).getTime()) / 86400000)
      : null;

    // Format tanggal terakhir aktif
    const lastOnline = presence.lastOnline 
      ? new Date(presence.lastOnline).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) 
      : presenceType === 0 ? 'Tidak tersedia' : '-';

    return {
      success: true,
      data: {
        userId,
        username: profile.name,
        displayName: profile.displayName,
        description: profile.description || '(Tidak ada bio)',
        isBanned: profile.isBanned,
        hasVerifiedBadge: profile.hasVerifiedBadge || false,
        createdAt,
        accountAgeDays,
        friendsCount: friendsCountRes?.data?.count ?? null,
        followersCount: followersCountRes?.data?.count ?? null,
        followingCount: followingCountRes?.data?.count ?? null,
        profileUrl: `https://www.roblox.com/users/${userId}/profile`,
        statusText,
        lastOnline,
        inGame: presenceType === 2,
        gameName: presenceType === 2 ? presence.lastLocation || null : null,
        placeId: presence.placeId || null,
        gameId: presenceType === 2 ? presence.gameId || null : null,
        avatarUrl
      }
    };
  } catch (error) {
    console.error('Error stalking Roblox user:', error?.response?.data || error.message);
    return { success: false, message: 'Gagal mengambil data dari server Roblox.' };
  }
}

module.exports = { stalkRobloxUser };