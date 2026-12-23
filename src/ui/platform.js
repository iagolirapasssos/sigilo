// Small differences between the website, the phone apps (Capacitor) and the desktop app (Electron).
export function isNative() {
  if (globalThis.Capacitor?.isNativePlatform?.()) return 'capacitor';
  if (/Electron\//.test(navigator.userAgent)) return 'electron';
  return '';
}

let ln = null;
async function plugin() {
  if (!ln) ln = (await import('@capacitor/local-notifications')).LocalNotifications;
  return ln;
}

export async function nativeNotifyPermission() {
  const p = await plugin();
  const r = await p.requestPermissions();
  return r.display === 'granted';
}

let nextId = 1;
export async function nativeNotify({ title, body, chatId }) {
  try {
    const p = await plugin();
    if ((await p.checkPermissions()).display !== 'granted') return;
    await p.schedule({ notifications: [{ id: nextId++, title, body, extra: { chatId }, smallIcon: 'ic_stat_sigilo' }] });
    if (!plugin.listening) {
      plugin.listening = true;
      p.addListener('localNotificationActionPerformed', (a) => { const id = a.notification?.extra?.chatId; if (id) window.sigiloUI?.openChat(id); });
    }
  } catch { /* notifications are optional */ }
}
