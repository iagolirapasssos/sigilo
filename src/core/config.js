// Defaults and protocol constants.

export const APP_NAME = 'Sigilo';
export const APP_VERSION = '1.1.0';
// Public address used in contact links made inside the phone and desktop apps.
export const PUBLIC_URL = 'https://iagolirapasssos.github.io/sigilo/';

// Public Nostr relays used as encrypted mailboxes. Users can edit this list.
export const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
];

export const DEFAULT_ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const KIND = {
  // Outer envelopes (NIP-59)
  SEAL: 13,
  GIFT_WRAP: 1059, // stored by relays
  EPHEMERAL_WRAP: 21059, // forwarded but not stored (calls, typing)
  DM_RELAYS: 10050, // NIP-17 inbox relay list
  // Inner (rumor) kinds
  CHAT: 14, // NIP-17 chat message (interoperable)
  REACTION: 7, // NIP-25 style reaction inside the wrap
  ATTACHMENT_CHUNK: 7914, // encrypted file chunk, published by a throwaway key
  RECEIPT: 7920,
  GROUP: 7921,
  SIGNAL: 7922, // call signalling
  PROFILE: 7924,
  TYPING: 7925,
  DELETE: 7926,
  EDIT: 7927,
  TIMER: 7928, // disappearing-messages setting
  INTERACTION: 7929, // button press on a bot message (sent only to the bot)
};

export const LIMITS = {
  TEXT: 8000,
  NAME: 64,
  ABOUT: 280,
  AVATAR_BYTES: 24000, // data URL size of a profile/group photo
  FILE_BYTES: 2 * 1024 * 1024,
  CHUNK_BYTES: 44 * 1024,
  GROUP_MEMBERS: 64,
  CALL_PARTICIPANTS: 8,
  BOT_COMMANDS: 50,
  BUTTONS: 5,
  SIGNAL_MAX_AGE: 90, // seconds
  WRAP_SKEW: 2 * 24 * 3600 + 600, // NIP-59 randomises outer timestamps up to two days back
};

export const REACTIONS = {
  '+': 'thumb_up',
  love: 'favorite',
  haha: 'sentiment_very_satisfied',
  wow: 'sentiment_excited',
  sad: 'sentiment_sad',
  party: 'celebration',
};

export const TIMER_OPTIONS = [0, 300, 3600, 86400, 604800];

// Where to get free TURN credentials (shown in Settings > Calls).
export const TURN_PROVIDERS = [
  { name: 'Metered', url: 'https://www.metered.ca/stun-turn' },
  { name: 'Cloudflare Realtime TURN', url: 'https://developers.cloudflare.com/realtime/turn/' },
];
