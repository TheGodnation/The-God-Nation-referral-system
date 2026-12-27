import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { asyncHandler } from '../lib/asyncHandler';
import { wallpaperPath } from '../lib/profilePhoto';

const router = Router();

// GET /api/settings/public — read-only, unauthenticated. Everything here is
// meant to be publicly visible (support contact, social links, editable
// homepage copy). WhatsApp destination URLs themselves are intentionally
// NOT exposed here — the server chooses and redirects to them itself
// (section 21); a client never needs or gets to see the raw URLs.
router.get('/public', asyncHandler(async (_req, res) => {
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  res.json({
    supportWhatsappUrl: settings?.supportWhatsappUrl ?? null,
    whatsappGroupEnUrl: settings?.whatsappGroupEnUrl ?? null,
    whatsappGroupFrUrl: settings?.whatsappGroupFrUrl ?? null,
    whatsappChannelUrl: settings?.whatsappChannelUrl ?? null,
    telegramGroupUrl: settings?.telegramGroupUrl ?? null,
    facebookGroupUrl: settings?.facebookGroupUrl ?? null,
    facebookUrl: settings?.facebookUrl ?? null,
    instagramUrl: settings?.instagramUrl ?? null,
    tiktokUrl: settings?.tiktokUrl ?? null,
    youtubeUrl: settings?.youtubeUrl ?? null,
    telegramUrl: settings?.telegramUrl ?? null,
    messengerUrl: settings?.messengerUrl ?? null,
    // Public ad-platform identifiers (not secrets); the browser pixels load only after the visitor says yes.
    ads: {
      metaPixelId: settings?.metaPixelId ?? null,
      tiktokPixelId: settings?.tiktokPixelId ?? null,
      googleTagId: settings?.googleTagId ?? null,
      googleLeadSendTo: settings?.googleLeadSendTo ?? null,
      googleSignupSendTo: settings?.googleSignupSendTo ?? null,
    },
    // The switch for the phone app's own chat screen: set NATIVE_CHAT=off on the server to send everyone back to the website's chat.
    nativeChat: String(process.env.NATIVE_CHAT ?? 'on').toLowerCase() !== 'off',
    // The phone app's own Chats page (list): NATIVE_CHAT_LIST=off shows the website's page in the app again.
    nativeChatList: ![process.env.NATIVE_CHAT, process.env.NATIVE_CHAT_LIST].some((v) => String(v ?? 'on').toLowerCase() === 'off'),
    // Set PLAY_STORE_PUBLIC=on once anyone can install the app: the join page then offers it on Android phones.
    playStore: String(process.env.PLAY_STORE_PUBLIC ?? 'off').toLowerCase() === 'on',
    content: (settings?.content as Record<string, string> | null) ?? {},
    // Home page / chat background — a preset name, an uploaded image URL
    // (viewing it needs sign-in), or both null (the
    // client's own built-in default applies).
    homeWallpaper: { preset: settings?.homeWallpaperPreset ?? null, imageUrl: wallpaperPath('home', settings) },
    chatWallpaper: { preset: settings?.chatWallpaperPreset ?? null, imageUrl: wallpaperPath('chat', settings) },
  });
}));

export default router;
