<p align="center"><img src="public/icons/icon-192.png" width="96" alt=""></p>

<h1 align="center">Sigilo</h1>

<p align="center"><strong>Private chats, groups and voice and video calls, end-to-end encrypted. In the browser, with no phone number and no server.</strong></p>

<p align="center">
  <a href="https://iagolirapasssos.github.io/sigilo/">Open the web app</a> ·
  <a href="#apps">Apps</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="#português">Português</a>
</p>

---

Sigilo is a messenger in the style of WhatsApp and Telegram that runs entirely in the browser and is hosted for free on GitHub Pages. There is no backend to run or pay for: encrypted messages travel through free public [Nostr](https://nostr.com) relays, and calls go straight between devices with WebRTC.

## Features

- **Private chats** with text, photos, voice messages and files (up to 2 MB), replies, reactions, editing and "delete for everyone".
- **Groups** of up to 64 people, with admins, adding and removing members, renaming and group photos.
- **Voice and video calls**, one to one and in groups of up to 8, with mute, camera on and off, front and back camera, and screen sharing on computers.
- **End-to-end encryption** for everything: messages, files, profiles, receipts, reactions and call set-up.
- **Disappearing messages** (5 minutes to 1 week), **read receipts** and **typing indicators** (both can be turned off).
- **Message requests**: people who are not your contacts land in a separate tab until you accept them. **Blocking** is silent.
- **Safety numbers** and **QR codes** to check, in person, that nobody is in the middle.
- **Bots, like on Discord**: commands with `/` (or `\`), cards and buttons, in private chats and groups. The official **Sigilo** bot is built in; make your own without code in the app or in JavaScript with [`sigilo/bot`](bot/README.md), and run it for free on GitHub Actions.
- **No phone number or e-mail.** Your account is a key made on your device. Add people with a link or a QR code.
- **Several devices**: restore your backup on another device and your history comes back from the relays.
- **Encrypted backup** (NIP-49) and an optional **password lock** for the app.
- **Installable** (PWA) and works offline for reading. Interface in **English, Portuguese and Spanish**, light and dark themes.
- The same code builds **Android, iOS, Windows, macOS and Linux** apps.
- Icons are [Material Symbols](https://fonts.google.com/icons), bundled with the app; nothing is loaded from Google at runtime.

## How it works

| Part | What it uses | What it means for you |
| --- | --- | --- |
| Identity | A secp256k1 key made on your device | No sign-up, no phone number. Lose the key without a backup and the account is gone. |
| Message encryption | [NIP-44 v2](https://github.com/nostr-protocol/nips/blob/master/44.md) (ECDH + HKDF + ChaCha20 + HMAC-SHA256) | Only the people in the chat can read it. |
| Metadata protection | [NIP-59 gift wraps](https://github.com/nostr-protocol/nips/blob/master/59.md) and [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) | Relays see a throwaway key, the recipient key and a random time. They do not see the sender, the group or the content. |
| Delivery | Free public Nostr relays (editable in Settings) | Messages wait for people who are offline. Relays may delete old messages, so keep your own devices as the history. |
| Files | AES-256-GCM, split into 44 KB chunks signed by a throwaway key | The key travels only inside the encrypted message. |
| Calls | WebRTC (DTLS-SRTP), signalling inside encrypted, non-stored wraps | Media goes device to device. A TURN server, if you add one, only forwards encrypted media. |
| Storage | IndexedDB; the key is wrapped by a non-extractable AES key or by your password (PBKDF2, 600,000 rounds) | Your chats stay on your devices. |

Private messages use the standard NIP-17 format, so Sigilo can also talk to other Nostr apps that support it (for example 0xchat or Amethyst).

### Honest limits

- **Forward secrecy:** like other NIP-17 messengers, Sigilo does not rotate keys per message the way Signal does. If someone steals your secret key, they can read messages that are still stored on relays. Disappearing messages and the "erase this device" option reduce that risk.
- **Notifications** work while the app is open or in the background. Without a push server, nothing can wake up a closed browser or a closed phone app.
- **Calls on strict networks** (some schools and companies) need a TURN server. Add one in Settings > Calls. Free options: Cloudflare Realtime TURN or the Metered free plan.
- **Group calls** use a mesh, so each person sends their video to everyone. That works well up to about 8 people.
- **Relays are run by other people.** They cannot read anything, but they can see your IP address and when you are online, like any website, and they can go offline. Use two or more.

## Apps

The web app is the main version. The same code is packaged for phones and computers:

| Platform | Technology | How to get it |
| --- | --- | --- |
| Web (any browser) | PWA | https://iagolirapasssos.github.io/sigilo/ and "Install" in the browser |
| Android | [Capacitor](https://capacitorjs.com) (`android/`) | APK in [Releases](https://github.com/iagolirapasssos/sigilo/releases) |
| iPhone / iPad | Capacitor (`ios/`) | Open `ios/App/App.xcodeproj` in Xcode and sign with your Apple account |
| Windows, macOS, Linux | [Electron](https://www.electronjs.org) (`desktop/`) | Installers in [Releases](https://github.com/iagolirapasssos/sigilo/releases) |

The apps keep the same protections as the website: the web code is bundled inside (nothing is downloaded and run), the same Content Security Policy applies, Android backups are turned off, and the desktop app runs with `contextIsolation`, `sandbox`, no Node.js in the page and a strict list of allowed permissions.

### Making a new release

```bash
npm version patch        # or minor / major
git push
```

The **Build apps** workflow builds everything and, for a new version, creates the tag and a GitHub Release with:

- `Sigilo-x.y.z-android.apk` and `.aab` (signed) or `Sigilo-x.y.z-android-test.apk` (debug, if no key is set up)
- `Sigilo-x.y.z-ios-simulator.zip` and `Sigilo-x.y.z-ios-unsigned.ipa`
- Windows (`.exe`), macOS (`.dmg`, universal) and Linux (`.AppImage`, `.deb`) installers

**Android signing (for the Play Store):** create a key once with
`keytool -genkey -v -keystore sigilo.jks -alias sigilo -keyalg RSA -keysize 4096 -validity 10000`
and add these repository secrets: `ANDROID_KEYSTORE_BASE64` (the output of `base64 -w0 sigilo.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Keep the `.jks` file safe: the Play Store needs the same key for every update.

**iOS:** Apple requires a paid Apple Developer account to install on real devices or publish. Open the project in Xcode, choose your team in *Signing & Capabilities* and use *Product > Archive*.

**macOS and Windows:** the installers are not code-signed, so the first time macOS asks you to right-click and choose *Open*, and Windows SmartScreen asks you to click *More info > Run anyway*.

## Development

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # unit and integration tests (local relay, 3+ simulated users)
npm run build
npx playwright install chromium
npm run test:e2e       # real browsers: chat, read receipts, video call, group and group call
```

Phone apps (needs Node 24, Android Studio and, for iOS, a Mac with Xcode):

```bash
npm run cap:sync       # build the web app and copy it into android/ and ios/
npm run android:open
npm run ios:open
```

Desktop app: `npm run desktop`.

Project layout:

```
src/core/      protocol, encryption, relays, chats, groups, files, calls (no UI; tested in Node)
src/ui/        interface (no framework), translations in src/ui/strings.js
bot/           Node.js library for bots (import from 'sigilo/bot'), with an example
test/          unit, integration (local relay) and end-to-end (Playwright) tests
android/ ios/  Capacitor projects
desktop/       Electron app
scripts/       icons, native patches, service worker template
```

After adding new icons in the interface, run `npm run icons` to update the bundled icon font.

## Publishing on GitHub Pages

1. Make the repository public (Settings > General > Danger zone).
2. Settings > Pages > Source: **GitHub Actions**.
3. The **Publish on GitHub Pages** workflow runs on every push to `main`.

## License

Free for noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use needs a license: see [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).

Contact: Francisco Iago Lira Passos (Prof. Iago Lira), iagolirapassos@gmail.com

---

## Português

O **Sigilo** é um mensageiro no estilo do WhatsApp e do Telegram que roda inteiro no navegador, hospedado de graça no GitHub Pages. Não há servidor para manter: as mensagens criptografadas passam por retransmissores públicos e gratuitos do Nostr, e as chamadas vão direto entre os aparelhos pelo WebRTC.

- Conversas privadas com texto, fotos, áudios e arquivos; grupos com administradores; chamadas de voz e vídeo, também em grupo (até 8 pessoas).
- Bots como no Discord: comandos com `/` (ou `\`), cartões e botões. O bot oficial **Sigilo** já vem no app; crie o seu sem programar (Configurações > Bots) ou em JavaScript com [`sigilo/bot`](bot/README.md).
- Criptografia de ponta a ponta em tudo (NIP-44 e envelopes NIP-59), mensagens temporárias, confirmação de leitura, pedidos de mensagem e bloqueio.
- Sem número de telefone: a conta é uma chave criada no seu aparelho. Adicione pessoas por link ou QR code e confira o número de segurança.
- Backup criptografado e bloqueio com senha. Interface em português, inglês e espanhol.
- O mesmo código gera os apps para Android, iOS, Windows, macOS e Linux (veja [Apps](#apps)).

Limites: não há sigilo futuro (forward secrecy) como no Signal; as notificações funcionam com o app aberto ou em segundo plano; em redes muito fechadas, as chamadas precisam de um servidor TURN (configurável em Configurações > Chamadas).

Para publicar: deixe o repositório público e, em Settings > Pages, escolha Source = **GitHub Actions**.
