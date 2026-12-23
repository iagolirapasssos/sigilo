# Security

## Threat model

Sigilo protects the **content** of messages, files and calls, and hides **who talks to whom** from the relays.

| Who | Can see | Cannot see |
| --- | --- | --- |
| Relays | A one-time key, the recipient's public key, a random time (up to 2 days off), the size of the envelope, your IP address | Text, files, the sender, group membership, profiles, reactions, receipts |
| A TURN server (if you add one) | That two IP addresses exchange encrypted media, and how much | Audio and video (DTLS-SRTP) |
| The person you call | Your IP address (unless "Always relay calls through TURN" is on) | — |
| GitHub Pages | That someone loaded the app | Anything about your chats (contact links use the `#` part of the address, which browsers never send) |

## Design

- **Keys:** secp256k1 keys made with `crypto.getRandomValues`. Stored in IndexedDB, wrapped with AES-256-GCM by a non-extractable WebCrypto key or by a key derived from the user's password (PBKDF2-SHA256, 600,000 rounds).
- **Messages:** each message is a NIP-17 "rumor" (unsigned), sealed (kind 13, signed by the sender, NIP-44 v2 encrypted to the recipient) and gift-wrapped (kind 1059, NIP-44 v2 encrypted by a one-time key). A separate envelope is made for every recipient and for the sender's other devices.
- **Checks on receipt:** wrap signature, seal signature, rumor author equal to seal signer (no impersonation), rumor id equal to its hash, tag types, sizes. Group messages are accepted only from current members, and group changes only from admins with a higher version.
- **Calls:** WebRTC. Offers, answers and ICE candidates travel in kind 21059 envelopes (encrypted, forwarded but not stored by relays) and are ignored after 90 seconds or from people who are not contacts.
- **Files:** AES-256-GCM with a random key; the ciphertext is split into chunks signed by a throwaway key. The key, IV and SHA-256 of the plaintext travel inside the encrypted message.
- **Web app:** strict Content Security Policy (no inline scripts, no third-party code at runtime), `referrer: no-referrer`, user content is always inserted as text (never as HTML), links are limited to `http(s)` and open with `noopener noreferrer`.
- **Apps:** Android backups are disabled; the desktop app uses `contextIsolation`, `sandbox`, no Node.js integration, a private `app://` origin, blocks navigation away from the app and allows only camera, microphone, notifications and screen sharing.

## Known limits

- No forward secrecy or post-compromise security (no double ratchet). A stolen secret key exposes messages still stored on relays.
- Relays can drop or delay messages, and can see timing and IP addresses.
- Safety numbers must be compared out of band to rule out a swapped key in a contact link.

## Reporting a problem

Please report security problems privately to iagolirapassos@gmail.com instead of opening a public issue.
