// Adds the permissions Sigilo needs to the Android and iOS projects. Safe to run again.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const manifest = 'android/app/src/main/AndroidManifest.xml';
if (existsSync(manifest)) {
  let x = readFileSync(manifest, 'utf8');
  const perms = ['CAMERA', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'POST_NOTIFICATIONS', 'VIBRATE'];
  for (const p of perms) {
    const line = `<uses-permission android:name="android.permission.${p}" />`;
    if (!x.includes(line)) x = x.replace('</manifest>', `    ${line}\n</manifest>`);
  }
  for (const f of ['android.hardware.camera', 'android.hardware.microphone']) {
    const line = `<uses-feature android:name="${f}" android:required="false" />`;
    if (!x.includes(line)) x = x.replace('</manifest>', `    ${line}\n</manifest>`);
  }
  // Keep the encrypted key and chats out of cloud backups.
  x = x.replace('android:allowBackup="true"', 'android:allowBackup="false"');
  if (!x.includes('android:allowBackup')) x = x.replace('<application', '<application\n        android:allowBackup="false"');
  writeFileSync(manifest, x);
  console.log('android manifest patched');
}

const plist = 'ios/App/App/Info.plist';
if (existsSync(plist)) {
  let x = readFileSync(plist, 'utf8');
  const keys = {
    NSCameraUsageDescription: 'Sigilo uses the camera for video calls, photos and scanning contact codes.',
    NSMicrophoneUsageDescription: 'Sigilo uses the microphone for calls and voice messages.',
    NSPhotoLibraryUsageDescription: 'Sigilo lets you choose photos to send in your chats.',
    NSPhotoLibraryAddUsageDescription: 'Sigilo saves photos you download from your chats.',
  };
  for (const [k, v] of Object.entries(keys)) {
    if (!x.includes(`<key>${k}</key>`)) x = x.replace(/<dict>\n/, `<dict>\n\t<key>${k}</key>\n\t<string>${v}</string>\n`);
  }
  if (!x.includes('<key>UIBackgroundModes</key>')) x = x.replace(/<dict>\n/, '<dict>\n\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>audio</string>\n\t</array>\n');
  writeFileSync(plist, x);
  console.log('ios Info.plist patched');
}
