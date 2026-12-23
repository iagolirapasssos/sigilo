// Main screen: chat list, conversation, contact and group details.
import { h, clear, icon, iconBtn, btn, avatar, toast, modal, confirmDialog, promptDialog, menu, copyText, fmtTime, fmtDay, fmtListTime, fmtDuration, fmtSize } from './dom.js';
import { t, timerLabel } from './i18n.js';
import { REACTIONS, TIMER_OPTIONS, LIMITS, PUBLIC_URL } from '../core/config.js';
import { isNative } from './platform.js';
import { splitLinks, isHex64 } from '../core/util.js';
import { npub } from '../core/keystore.js';
import { makeInvite, parseInvite, safetyNumber } from '../core/invite.js';
import { prepareImage, avatarFromFile, pickFile, VoiceRecorder } from './media.js';
import { qrCanvas, scanQr } from './qr.js';
import { openSettings } from './settings.js';
import { logoMark } from './logo.js';
import { OFFICIAL_ID, officialMenu } from './official-bot.js';
import iconList from '../fonts/icons.txt?raw';

const KNOWN_ICONS = new Set(iconList.split('\n').filter(Boolean));

const AUTO_DOWNLOAD = 1024 * 1024;

export function startApp(root, m, calls, hooks) {
  const ui = new AppUI(root, m, calls, hooks);
  ui.mount();
  return ui;
}

class AppUI {
  constructor(root, m, calls, hooks) {
    this.root = root; this.m = m; this.calls = calls; this.hooks = hooks;
    this.chatId = null; this.replyTo = null; this.editing = null;
    this.msgEls = new Map(); this.oldest = Infinity; this.loadingOlder = false;
    this.filter = ''; this.tab = 'chats';
    this.typingTimers = new Map();
    this.blobUrls = new Map();
  }

  mount() {
    clear(this.root);
    this.listEl = h('div', { class: 'chat-list', role: 'list', 'data-testid': 'chat-list' });
    this.tabsEl = h('div', { class: 'tabs' });
    this.netEl = h('div', { class: 'net-banner', hidden: true });
    this.meAvatar = h('button', { class: 'me-btn', type: 'button', title: t('settings'), 'aria-label': t('settings'), onclick: () => this.settings() });
    this.mainEl = h('main', { class: 'main' });
    this.sideEl = h('aside', { class: 'sidebar' },
      h('header', { class: 'side-head' },
        this.meAvatar,
        h('div', { class: 'brand' }, logoMark(26), h('span', {}, 'Sigilo')),
        iconBtn('person_add', t('addContact'), () => this.addContactDialog(), 'tid-add'),
        iconBtn('group_add', t('newGroup'), () => this.newGroupDialog(), 'tid-group'),
        iconBtn('more_vert', t('more'), (e) => menu(e.currentTarget, [
          { icon: 'settings', label: t('settings'), onClick: () => this.settings() },
          { icon: 'qr_code_2', label: t('myCode'), onClick: () => this.addContactDialog() },
          this.hooks.canLock() ? { icon: 'lock', label: t('lockNow'), onClick: () => this.hooks.lock() } : null,
        ])),
      ),
      h('div', { class: 'search' }, icon('search'),
        h('input', { type: 'search', placeholder: t('searchChats'), 'aria-label': t('searchChats'), oninput: (e) => { this.filter = e.target.value.toLowerCase(); this.renderList(); } })),
      this.netEl, this.tabsEl, this.listEl);
    this.app = h('div', { class: 'app' }, this.sideEl, this.mainEl);
    this.root.append(this.app);
    this.renderMe();
    this.renderList();
    this.renderEmpty();

    const m = this.m;
    m.on('chats', () => this.scheduleList());
    m.on('contacts', () => this.scheduleList());
    m.on('profile', () => this.renderMe());
    m.on('relays', (st) => this.renderNet(st));
    m.on('message', ({ chatId, msg }) => { if (chatId === this.chatId) this.appendMessage(msg, true); });
    m.on('message-update', ({ chatId, msg }) => { if (chatId === this.chatId) this.updateMessage(msg); });
    m.on('message-removed', ({ chatId, id }) => { if (chatId === this.chatId) { this.msgEls.get(id)?.remove(); this.msgEls.delete(id); } });
    m.on('reload', ({ chatId }) => { if (chatId === this.chatId) this.openChat(chatId); });
    m.on('typing', ({ chatId, from }) => this.showTyping(chatId, from));
    m.on('upload', ({ chatId, done, total }) => { if (chatId === this.chatId) this.showUpload(done, total); });
    setTimeout(() => this.renderNet(m.transport.status()), 4000);
    window.addEventListener('popstate', () => { if (!location.hash.startsWith('#/chat/') && this.chatId) this.closeChat(false); });
    document.addEventListener('visibilitychange', () => {
      m.visible = !document.hidden;
      if (!document.hidden && this.chatId) m.markRead(this.chatId);
    });
  }

  /* ---------------------------------------------------------------- header & list */

  renderMe() {
    clear(this.meAvatar).append(avatar(this.m.profile.name, this.m.profile.avatar, this.m.pubkey, 'sm'));
  }

  renderNet(status) {
    const up = status.filter((s) => s.up).length;
    this.netEl.hidden = up > 0;
    clear(this.netEl).append(icon('cloud_off'), h('span', {}, t('connecting')));
  }

  scheduleList() {
    if (this.listPending) return;
    this.listPending = true;
    requestAnimationFrame(() => { this.listPending = false; this.renderList(); this.renderHeaderIfOpen(); });
  }

  renderList() {
    const all = this.m.listChats();
    const requests = all.filter((c) => c.request);
    if (!requests.length && this.tab === 'requests') this.tab = 'chats';
    clear(this.tabsEl);
    this.tabsEl.hidden = !requests.length;
    if (requests.length) {
      this.tabsEl.append(
        h('button', { type: 'button', class: this.tab === 'chats' ? 'on' : '', onclick: () => { this.tab = 'chats'; this.renderList(); } }, t('chats')),
        h('button', { type: 'button', class: this.tab === 'requests' ? 'on' : '', 'data-testid': 'tab-requests', onclick: () => { this.tab = 'requests'; this.renderList(); } }, t('requests'), h('span', { class: 'badge' }, String(requests.length))),
      );
    }
    const list = (this.tab === 'requests' ? requests : all.filter((c) => !c.request))
      .filter((c) => !this.filter || this.m.chatName(c).toLowerCase().includes(this.filter));
    clear(this.listEl);
    if (!list.length) {
      this.listEl.append(h('div', { class: 'list-empty' }, icon('forum', 'big'),
        h('p', {}, this.filter ? t('noResults') : t('noChatsYet')),
        this.filter ? null : btn(t('addContact'), () => this.addContactDialog(), 'primary', 'person_add')));
      return;
    }
    for (const c of list) this.listEl.append(this.chatRow(c));
    const unread = all.reduce((s, c) => s + (c.muted ? 0 : c.unread || 0), 0);
    document.title = unread ? `(${unread}) Sigilo` : 'Sigilo';
    navigator.setAppBadge?.(unread).catch?.(() => {});
  }

  previewText(c) {
    const l = c.last;
    if (!l) return c.request ? t('wantsToChat') : (c.type === 'group' ? t('groupCreated') : t('e2eShort'));
    if (l.deleted) return t('deletedMessage');
    if (l.kind === 'call') return (l.info?.missed ? t('missedCall') : (l.info?.media === 'video' ? t('videoCall') : t('voiceCall')));
    let text = l.text || (l.embed ? l.embed : '');
    if (l.file) text = l.file.voice ? t('voiceMessage') : (l.file.m.startsWith('image/') ? (l.text || t('photo')) : (l.text || l.file.n));
    if (c.type === 'group' && isHex64(l.from) && l.from !== this.m.pubkey) text = `${this.m.displayName(l.from)}: ${text}`;
    return text;
  }

  chatRow(c) {
    const name = this.m.chatName(c);
    const l = c.last;
    const mine = l && l.from === this.m.pubkey && (l.kind === 'text' || l.kind === 'file');
    const contact = c.type === 'dm' ? this.m.contacts.get(c.peer) : null;
    const row = h('div', {
      class: 'chat-row' + (c.id === this.chatId ? ' active' : '') + (c.unread ? ' unread' : ''),
      role: 'listitem', tabindex: 0, 'data-testid': 'chat-row', 'data-chat': c.id,
      onclick: () => this.openChat(c.id),
      onkeydown: (e) => { if (e.key === 'Enter') this.openChat(c.id); },
      oncontextmenu: (e) => { e.preventDefault(); this.chatMenu(row, c); },
    },
    this.chatAvatarEl(c, 'md'),
    h('div', { class: 'row-main' },
      h('div', { class: 'row-top' },
        h('span', { class: 'row-name' }, name, c.official ? icon('verified', 'tiny accent fill') : null, contact?.verified ? icon('verified', 'tiny accent') : null, contact?.bot || c.official ? h('span', { class: 'pill bot' }, t('botTag')) : null),
        h('span', { class: 'row-time' }, l ? fmtListTime(l.ts) : '')),
      h('div', { class: 'row-bottom' },
        mine ? icon('done_all', 'tiny') : null,
        l?.kind === 'call' ? icon(l.info?.missed ? 'call_missed' : 'call', 'tiny' + (l.info?.missed ? ' danger' : '')) : null,
        c.timer ? icon('timer', 'tiny') : null,
        h('span', { class: 'row-preview' }, this.previewText(c)),
        c.pinned ? icon('push_pin', 'tiny') : null,
        c.muted ? icon('notifications_off', 'tiny') : null,
        c.unread ? h('span', { class: 'badge' }, String(c.unread)) : null)));
    let pressT;
    row.addEventListener('touchstart', () => { pressT = setTimeout(() => this.chatMenu(row, c), 550); }, { passive: true });
    row.addEventListener('touchend', () => clearTimeout(pressT));
    row.addEventListener('touchmove', () => clearTimeout(pressT), { passive: true });
    return row;
  }

  chatAvatarEl(chat, size) {
    if (chat.official) { const el = logoMark(size === 'md' ? 50 : 38); el.classList.add('avatar'); return el; }
    return avatar(this.m.chatName(chat), this.m.chatAvatar(chat), chat.peer || chat.gid, size, chat.type === 'group');
  }

  isBotChat(chat) {
    return chat.type === 'local' || (chat.type === 'dm' && !!this.m.contacts.get(chat.peer)?.bot);
  }

  /** Commands that the slash menu offers in this chat. */
  commandsFor(chat) {
    if (!chat) return [];
    if (chat.id === OFFICIAL_ID) return officialMenu().map((c) => ({ ...c, bot: 'Sigilo' }));
    const bots = chat.type === 'group' ? chat.members.filter((p) => this.m.contacts.get(p)?.bot) : [chat.peer];
    const out = [];
    for (const pk of bots) {
      const c = this.m.contacts.get(pk);
      if (!c?.bot) continue;
      for (const cmd of c.commands || []) out.push({ ...cmd, bot: this.m.displayName(pk) });
    }
    return out;
  }

  chatMenu(anchor, c) {
    menu(anchor, [
      { icon: 'push_pin', label: c.pinned ? t('unpin') : t('pin'), onClick: () => this.m.setChatFlags(c.id, { pinned: !c.pinned }) },
      { icon: c.muted ? 'notifications' : 'notifications_off', label: c.muted ? t('unmute') : t('mute'), onClick: () => this.m.setChatFlags(c.id, { muted: !c.muted }) },
      { icon: 'mark_chat_read', label: t('markRead'), onClick: () => this.m.markRead(c.id) },
      { icon: 'delete', label: t('deleteChat'), danger: true, onClick: () => this.deleteChat(c) },
    ]);
  }

  async deleteChat(c) {
    if (!(await confirmDialog(t('deleteChat'), t('deleteChatText'), t('delete'), true))) return;
    if (c.type === 'group' && !c.left) await this.m.leaveGroup(c.id);
    if (this.chatId === c.id) this.closeChat();
    await this.m.deleteChat(c.id);
  }

  renderEmpty() {
    clear(this.mainEl).append(h('div', { class: 'empty-main' },
      logoMark(96),
      h('h1', {}, 'Sigilo'),
      h('p', {}, t('emptyLead')),
      h('p', { class: 'muted small' }, icon('lock', 'tiny'), ' ', t('e2eFooter'))));
  }

  /* ---------------------------------------------------------------- conversation */

  async openChat(chatId, push = true) {
    const chat = this.m.chats.get(chatId);
    if (!chat) return;
    if (push && location.hash !== '#/chat/' + chatId) history.pushState(null, '', '#/chat/' + encodeURIComponent(chatId));
    this.chatId = chatId;
    this.replyTo = null; this.editing = null;
    this.msgEls.clear(); this.oldest = Infinity; this.lastDay = ''; this.noMore = false;
    this.app.classList.add('show-chat');
    this.headerEl = h('header', { class: 'chat-head' });
    this.typingEl = null;
    this.msgList = h('div', { class: 'messages', 'data-testid': 'messages', role: 'log', 'aria-live': 'polite' });
    this.msgList.addEventListener('scroll', () => { if (this.msgList.scrollTop < 80) this.loadOlder(); });
    this.bannerEl = h('div', { class: 'chat-banner' });
    this.composerEl = h('footer', { class: 'composer' });
    clear(this.mainEl).append(h('section', { class: 'chat' }, this.headerEl, this.bannerEl, this.msgList, this.composerEl));
    this.renderHeader(chat);
    this.renderBanner(chat);
    this.renderComposer(chat);
    this.msgList.append(h('div', { class: 'e2e-note' }, icon('lock', 'tiny'), h('span', {}, t('e2eNote'))));
    const msgs = await this.m.messages(chatId, { limit: 60 });
    for (const msg of msgs) this.appendMessage(msg, false);
    this.scrollBottom(true);
    await this.m.setActiveChat(chatId);
    this.renderList();
    if (window.matchMedia('(min-width: 800px)').matches) this.inputEl?.focus();
  }

  closeChat(back = true) {
    this.chatId = null;
    this.m.setActiveChat(null);
    this.app.classList.remove('show-chat');
    this.renderEmpty();
    this.renderList();
    if (back && location.hash.startsWith('#/chat/')) history.pushState(null, '', '#/');
  }

  renderHeaderIfOpen() {
    const chat = this.chatId && this.m.chats.get(this.chatId);
    if (chat) { this.renderHeader(chat); this.renderBanner(chat); this.renderComposer(chat, true); }
  }

  renderHeader(chat) {
    const name = this.m.chatName(chat);
    const sub = chat.official ? t('officialBot')
      : chat.type === 'group' ? t('membersCount', { n: chat.members.length })
        : this.m.contacts.get(chat.peer)?.bot ? t('botLabel')
          : (this.m.contacts.get(chat.peer)?.verified ? t('verifiedContact') : t('e2eShort'));
    this.subEl = h('span', { class: 'chat-sub' }, sub);
    this.subDefault = sub;
    const canCall = this.calls.supported && this.m.canSend(chat) && !chat.request && !this.isBotChat(chat);
    clear(this.headerEl).append(...[
      iconBtn('arrow_back', t('back'), () => this.closeChat(), 'back-btn'),
      h('button', { class: 'chat-title', type: 'button', onclick: () => this.info(chat) },
        this.chatAvatarEl(chat, 'sm'),
        h('span', { class: 'chat-title-text' }, h('span', { class: 'chat-name', 'data-testid': 'chat-name' }, name), this.subEl)),
      canCall ? iconBtn('call', t('voiceCall'), () => this.startCall('audio'), 'tid-call') : null,
      canCall ? iconBtn('videocam', t('videoCall'), () => this.startCall('video'), 'tid-video') : null,
      iconBtn('more_vert', t('more'), (e) => this.chatOptions(e.currentTarget, chat)),
    ].filter(Boolean));
  }

  chatOptions(anchor, chat) {
    const isAdmin = chat.type === 'dm' || chat.admins?.includes(this.m.pubkey);
    if (chat.type === 'local') {
      menu(anchor, [
        { icon: 'help', label: t('cmd_help'), onClick: () => this.m.sendText(chat.id, '/' + officialMenu()[0].name) },
        { icon: 'mop', label: t('clearChat'), onClick: async () => { if (await confirmDialog(t('clearChat'), t('clearChatText'), t('clear'), true)) this.m.clearChat(chat.id); } },
      ]);
      return;
    }
    menu(anchor, [
      { icon: 'info', label: chat.type === 'group' ? t('groupInfo') : t('contactInfo'), onClick: () => this.info(chat) },
      isAdmin && this.m.canSend(chat) ? { icon: 'timer', label: t('disappearing'), onClick: () => this.timerDialog(chat) } : null,
      { icon: chat.muted ? 'notifications' : 'notifications_off', label: chat.muted ? t('unmute') : t('mute'), onClick: () => this.m.setChatFlags(chat.id, { muted: !chat.muted }) },
      { icon: 'mop', label: t('clearChat'), onClick: async () => { if (await confirmDialog(t('clearChat'), t('clearChatText'), t('clear'), true)) this.m.clearChat(chat.id); } },
      chat.type === 'dm'
        ? { icon: 'block', label: this.m.isBlocked(chat.peer) ? t('unblock') : t('block'), danger: true, onClick: () => this.toggleBlock(chat.peer) }
        : (!chat.left ? { icon: 'logout', label: t('leaveGroup'), danger: true, onClick: () => this.leave(chat) } : null),
      { icon: 'delete', label: t('deleteChat'), danger: true, onClick: () => this.deleteChat(chat) },
    ]);
  }

  async toggleBlock(pk) {
    const blocked = this.m.isBlocked(pk);
    if (!blocked && !(await confirmDialog(t('block'), t('blockText', { name: this.m.displayName(pk) }), t('block'), true))) return;
    await this.m.setBlocked(pk, !blocked);
    toast(blocked ? t('unblocked') : t('blocked'));
    if (!blocked) this.closeChat();
  }

  async leave(chat) {
    if (!(await confirmDialog(t('leaveGroup'), t('leaveText'), t('leave'), true))) return;
    await this.m.leaveGroup(chat.id);
  }

  renderBanner(chat) {
    clear(this.bannerEl);
    if (chat.request) {
      const who = chat.type === 'group' ? t('groupRequest', { name: this.m.displayName(chat.createdBy) }) : t('dmRequest');
      this.bannerEl.append(h('div', { class: 'request-banner', 'data-testid': 'request-banner' },
        h('p', {}, icon('shield_person'), ' ', who),
        h('div', { class: 'row-actions' },
          btn(t('block'), () => (chat.type === 'dm' ? this.toggleBlock(chat.peer) : this.m.setBlocked(chat.createdBy, true).then(() => this.closeChat())), 'danger-ghost', 'block'),
          btn(chat.type === 'dm' ? t('accept') : t('joinGroup'), async () => { await this.m.acceptRequest(chat.id); this.renderHeaderIfOpen(); }, 'primary', 'check'))));
    } else if (chat.left) {
      this.bannerEl.append(h('div', { class: 'info-banner' }, icon('info'), h('span', {}, t('notMember'))));
    } else if (chat.type === 'dm' && this.m.isBlocked(chat.peer)) {
      this.bannerEl.append(h('div', { class: 'info-banner' }, icon('block'), h('span', {}, t('youBlocked'))));
    }
  }

  renderComposer(chat, keepText = false) {
    const prevText = keepText ? this.inputEl?.value : '';
    if (keepText && this.recording) return;
    clear(this.composerEl);
    if (!this.m.canSend(chat)) { this.composerEl.hidden = true; return; }
    this.composerEl.hidden = false;
    this.replyBar = h('div', { class: 'reply-bar', hidden: true });
    this.cmdMenu = h('div', { class: 'cmd-menu', role: 'listbox', hidden: true, 'data-testid': 'cmd-menu' });
    this.cmdIndex = 0;
    this.progressEl = h('div', { class: 'upload-progress', hidden: true });
    this.inputEl = h('textarea', {
      class: 'msg-input', rows: 1, placeholder: t('typeMessage'), 'aria-label': t('typeMessage'), maxlength: LIMITS.TEXT, 'data-testid': 'composer',
      oninput: () => { this.autoGrow(); this.updateSendBtn(); this.updateCmdMenu(); if (this.inputEl.value) this.m.sendTyping(chat.id).catch(() => {}); },
      onkeydown: (e) => {
        if (!this.cmdMenu.hidden && this.cmdItems?.length) {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.cmdIndex = (this.cmdIndex + (e.key === 'ArrowDown' ? 1 : -1) + this.cmdItems.length) % this.cmdItems.length; this.drawCmdMenu(); return; }
          if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.pickCommand(this.cmdItems[this.cmdIndex]); return; }
          if (e.key === 'Escape') { this.cmdMenu.hidden = true; return; }
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); this.send(); }
        if (e.key === 'Escape') this.cancelReply();
      },
      onpaste: (e) => {
        const file = [...(e.clipboardData?.files || [])][0];
        if (file) { e.preventDefault(); this.sendPicked(file); }
      },
    });
    this.inputEl.value = prevText || '';
    this.sendBtn = h('button', { class: 'send-btn', type: 'button', 'data-testid': 'send', onclick: () => this.sendOrRecord() });
    const attach = iconBtn('attach_file', t('attach'), (e) => menu(e.currentTarget, [
      { icon: 'image', label: t('photo'), onClick: async () => { const f = await pickFile('image/*'); if (f) this.sendPicked(f); } },
      { icon: 'photo_camera', label: t('camera'), onClick: async () => { const f = await pickFile('image/*', 'environment'); if (f) this.sendPicked(f); } },
      { icon: 'description', label: t('document'), onClick: async () => { const f = await pickFile('*/*'); if (f) this.sendPicked(f); } },
    ]));
    const cmdBtn = this.commandsFor(chat).length ? iconBtn('terminal', t('commands'), () => { this.inputEl.value = '/'; this.inputEl.focus(); this.updateCmdMenu(); this.updateSendBtn(); }, 'tid-cmd') : null;
    this.composerEl.append(this.cmdMenu, this.replyBar, this.progressEl, h('div', { class: 'composer-row' }, ...[attach, cmdBtn, this.inputEl, this.sendBtn].filter(Boolean)));
    this.updateSendBtn();
    this.msgList.addEventListener('dragover', (e) => e.preventDefault());
    this.msgList.ondrop = (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) this.sendPicked(f); };
  }

  updateCmdMenu() {
    const v = this.inputEl.value;
    const m = /^[/\\]([a-z0-9_-]*)$/i.exec(v);
    const chat = this.m.chats.get(this.chatId);
    if (!m || !chat) { this.cmdMenu.hidden = true; return; }
    const q = m[1].toLowerCase();
    this.cmdItems = this.commandsFor(chat).filter((c) => c.name.startsWith(q)).slice(0, 25);
    this.cmdIndex = Math.min(this.cmdIndex, Math.max(0, this.cmdItems.length - 1));
    this.drawCmdMenu();
  }

  drawCmdMenu() {
    clear(this.cmdMenu);
    if (!this.cmdItems?.length) { this.cmdMenu.hidden = true; return; }
    this.cmdMenu.hidden = false;
    this.cmdItems.forEach((c, i) => this.cmdMenu.append(h('button', {
      type: 'button', role: 'option', class: 'cmd-item' + (i === this.cmdIndex ? ' on' : ''), 'aria-selected': String(i === this.cmdIndex),
      onmousedown: (e) => { e.preventDefault(); this.pickCommand(c); },
    },
    icon('terminal', 'tiny'),
    h('span', { class: 'cmd-name' }, '/' + c.name, (c.options || []).map((o) => h('span', { class: 'cmd-opt' }, ` <${o.name}>`))),
    h('span', { class: 'cmd-desc' }, c.description || ''),
    h('span', { class: 'cmd-bot' }, c.bot || ''))));
    this.cmdMenu.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  pickCommand(c) {
    this.inputEl.value = '/' + c.name + ' ';
    this.cmdMenu.hidden = true;
    this.inputEl.focus();
    this.updateSendBtn();
  }

  autoGrow() {
    const el = this.inputEl;
    el.style.height = 'auto';
    el.style.height = Math.min(160, el.scrollHeight) + 'px';
  }

  updateSendBtn() {
    const hasText = !!this.inputEl.value.trim();
    const voice = !hasText && !this.editing && VoiceRecorder.supported();
    clear(this.sendBtn).append(icon(this.editing ? 'check' : voice ? 'mic' : 'send'));
    this.sendBtn.setAttribute('aria-label', voice ? t('recordVoice') : t('send'));
    this.sendBtn.title = voice ? t('recordVoice') : t('send');
    this.sendBtn.dataset.mode = voice ? 'mic' : 'send';
  }

  sendOrRecord() {
    if (this.sendBtn.dataset.mode === 'mic') this.recordVoice();
    else this.send();
  }

  async send() {
    const text = this.inputEl.value;
    if (!text.trim()) return;
    const chatId = this.chatId;
    this.inputEl.value = ''; this.autoGrow(); this.updateSendBtn();
    if (this.editing) {
      const id = this.editing; this.editing = null; this.cancelReply();
      await this.m.editMessage(chatId, id, text);
      return;
    }
    const replyTo = this.replyTo; this.cancelReply();
    if (this.cmdMenu) this.cmdMenu.hidden = true;
    await this.m.sendText(chatId, text, { replyTo });
    this.inputEl.focus();
  }

  async sendPicked(file) {
    const chatId = this.chatId;
    try {
      if (file.type.startsWith('image/') && !file.type.includes('gif') && !file.type.includes('svg')) {
        const img = await prepareImage(file);
        await this.m.sendFile(chatId, { bytes: img.bytes, name: file.name.replace(/\.\w+$/, '') + '.jpg', mime: img.mime, w: img.w, h: img.h, thumb: img.thumb, caption: '' });
      } else {
        if (file.size > LIMITS.FILE_BYTES) { toast(t('fileTooBig', { max: fmtSize(LIMITS.FILE_BYTES) }), 'error'); return; }
        await this.m.sendFile(chatId, { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, mime: file.type || 'application/octet-stream' });
      }
    } catch (e) {
      toast(e.message === 'file-too-big' ? t('fileTooBig', { max: fmtSize(LIMITS.FILE_BYTES) }) : t('sendFailed'), 'error');
    } finally {
      this.progressEl && (this.progressEl.hidden = true);
    }
  }

  showUpload(done, total) {
    if (!this.progressEl) return;
    this.progressEl.hidden = done >= total;
    clear(this.progressEl).append(icon('upload', 'tiny'), h('span', {}, t('uploading', { done, total })),
      h('progress', { max: total, value: done }));
  }

  async recordVoice() {
    const rec = new VoiceRecorder();
    const timer = h('span', { class: 'rec-time' }, '0:00');
    try {
      await rec.start((s) => { timer.textContent = fmtDuration(s); });
    } catch {
      toast(t('micDenied'), 'error');
      return;
    }
    this.recording = rec;
    const chatId = this.chatId;
    const row = h('div', { class: 'composer-row recording' },
      iconBtn('delete', t('cancel'), () => { rec.cancel(); this.recording = null; this.renderComposer(this.m.chats.get(chatId)); }),
      h('span', { class: 'rec-dot' }), timer, h('span', { class: 'grow muted' }, t('recording')),
      h('button', { class: 'send-btn', type: 'button', 'aria-label': t('send'), onclick: async () => {
        const res = await rec.stop();
        this.recording = null;
        this.renderComposer(this.m.chats.get(chatId));
        if (!res || res.duration < 1) return;
        const bytes = new Uint8Array(await res.blob.arrayBuffer());
        if (bytes.length > LIMITS.FILE_BYTES) { toast(t('fileTooBig', { max: fmtSize(LIMITS.FILE_BYTES) }), 'error'); return; }
        const ext = res.blob.type.includes('mp4') ? 'm4a' : res.blob.type.includes('ogg') ? 'ogg' : 'webm';
        this.m.sendFile(chatId, { bytes, name: `voice-${Date.now()}.${ext}`, mime: res.blob.type, duration: res.duration, voice: true }).catch(() => toast(t('sendFailed'), 'error'));
      } }, icon('send')));
    clear(this.composerEl).append(row);
  }

  setReply(msg, editing = false) {
    this.replyTo = editing ? null : msg.id;
    this.editing = editing ? msg.id : null;
    clear(this.replyBar).append(
      icon(editing ? 'edit' : 'reply'),
      h('div', { class: 'reply-quote' },
        h('strong', {}, editing ? t('editMessage') : this.m.displayName(msg.from)),
        h('span', {}, this.snippet(msg))),
      iconBtn('close', t('cancel'), () => { this.cancelReply(); if (editing) { this.inputEl.value = ''; this.updateSendBtn(); } }));
    this.replyBar.hidden = false;
    if (editing) { this.inputEl.value = msg.text; this.autoGrow(); }
    this.updateSendBtn();
    this.inputEl.focus();
  }

  cancelReply() {
    this.replyTo = null;
    if (this.replyBar) this.replyBar.hidden = true;
    if (this.editing) this.editing = null;
    this.updateSendBtn?.();
  }

  snippet(msg) {
    if (!msg) return t('originalNotFound');
    if (msg.deleted) return t('deletedMessage');
    if (msg.kind === 'file') return msg.file?.voice ? t('voiceMessage') : (msg.text || (msg.file?.m.startsWith('image/') ? t('photo') : msg.file?.n || ''));
    return msg.text;
  }

  showTyping(chatId, from) {
    if (chatId !== this.chatId || !this.subEl) return;
    const chat = this.m.chats.get(chatId);
    this.subEl.textContent = chat.type === 'group' ? t('isTyping', { name: this.m.displayName(from) }) : t('typing');
    this.subEl.classList.add('accent');
    clearTimeout(this.typingTimers.get(chatId));
    this.typingTimers.set(chatId, setTimeout(() => { if (this.subEl) { this.subEl.textContent = this.subDefault; this.subEl.classList.remove('accent'); } }, 6000));
  }

  async loadOlder() {
    if (this.loadingOlder || this.oldest === Infinity || this.noMore) return;
    this.loadingOlder = true;
    const chatId = this.chatId;
    const older = await this.m.messages(chatId, { before: this.oldest, limit: 40 });
    if (chatId !== this.chatId) return;
    if (!older.length) this.noMore = true;
    const prevH = this.msgList.scrollHeight;
    const note = this.msgList.querySelector('.e2e-note');
    const frag = document.createDocumentFragment();
    let lastDay = '';
    for (const msg of older) {
      const day = fmtDay(msg.ts);
      if (day !== lastDay) { frag.append(h('div', { class: 'day-sep' }, h('span', {}, day))); lastDay = day; }
      const el = this.messageEl(msg);
      this.msgEls.set(msg.id, el);
      frag.append(el);
    }
    if (older.length) this.oldest = older[0].ts;
    note.after(frag);
    this.msgList.scrollTop = this.msgList.scrollHeight - prevH;
    this.loadingOlder = false;
  }

  appendMessage(msg, live) {
    if (this.msgEls.has(msg.id)) { this.updateMessage(msg); return; }
    const nearBottom = this.msgList.scrollHeight - this.msgList.scrollTop - this.msgList.clientHeight < 160;
    const day = fmtDay(msg.ts);
    if (day !== this.lastDay) { this.msgList.append(h('div', { class: 'day-sep' }, h('span', {}, day))); this.lastDay = day; }
    const el = this.messageEl(msg);
    this.msgEls.set(msg.id, el);
    // Keep order when an older message arrives late.
    const after = [...this.msgEls.entries()].find(([id, e]) => id !== msg.id && Number(e.dataset.ts) > msg.ts);
    if (after && live) after[1].before(el); else this.msgList.append(el);
    if (msg.ts < this.oldest) this.oldest = msg.ts;
    if (live && (nearBottom || msg.from === this.m.pubkey)) this.scrollBottom();
  }

  updateMessage(msg) {
    const old = this.msgEls.get(msg.id);
    if (!old) return;
    const el = this.messageEl(msg);
    old.replaceWith(el);
    this.msgEls.set(msg.id, el);
  }

  scrollBottom(instant) {
    requestAnimationFrame(() => this.msgList.scrollTo({ top: this.msgList.scrollHeight, behavior: instant ? 'auto' : 'smooth' }));
  }

  ticks(msg) {
    const chat = this.m.chats.get(msg.chatId);
    if (msg.status === 'sending' || msg.status === 'queued') return icon('schedule', 'tick', t('sending'));
    if (msg.status === 'failed') return icon('error', 'tick danger');
    const people = chat ? this.m.participants(chat) : [];
    const rec = msg.receipts || {};
    const all = (type) => people.length && people.every((p) => rec[p] === type || (type === 'delivered' && rec[p] === 'read'));
    if (all('read')) return icon('done_all', 'tick read');
    if (all('delivered')) return icon('done_all', 'tick');
    return icon('done', 'tick');
  }

  messageEl(msg) {
    const chat = this.m.chats.get(msg.chatId);
    if (msg.kind === 'system') return h('div', { class: 'sys-msg', 'data-ts': msg.ts }, h('span', {}, this.systemText(msg)));
    if (msg.kind === 'call') {
      const i = msg.info;
      const label = i.missed ? (i.media === 'video' ? t('missedVideoCall') : t('missedCall')) : (i.media === 'video' ? t('videoCall') : t('voiceCall'));
      return h('div', { class: 'sys-msg call-log' + (i.missed ? ' missed' : ''), 'data-ts': msg.ts },
        h('button', { type: 'button', onclick: () => this.startCall(i.media), title: t('callBack') },
          icon(i.missed ? 'call_missed' : i.outgoing ? 'call_made' : 'call_received'),
          h('span', {}, label, i.duration ? ` · ${fmtDuration(i.duration)}` : '', ' · ', fmtTime(msg.ts))));
    }
    const mine = msg.from === this.m.pubkey;
    const bubble = h('div', { class: 'bubble' });
    if (chat?.type === 'group' && !mine) bubble.append(h('div', { class: 'sender', style: { color: nameColor(msg.from) } }, this.m.displayName(msg.from), this.m.contacts.get(msg.from)?.bot ? h('span', { class: 'pill bot' }, t('botTag')) : null));
    if (msg.replyTo && !msg.deleted) {
      const q = h('button', { type: 'button', class: 'quote', onclick: () => this.jumpTo(msg.replyTo) }, h('strong', {}, '…'), h('span', {}, ''));
      this.m.store.get('messages', msg.replyTo).then((orig) => {
        clear(q).append(h('strong', {}, orig ? this.m.displayName(orig.from) : ''), h('span', {}, this.snippet(orig)));
      });
      bubble.append(q);
    }
    if (msg.deleted) {
      bubble.append(h('div', { class: 'deleted' }, icon('block', 'tiny'), ' ', t('deletedMessage')));
    } else if (msg.kind === 'file' && msg.file) {
      bubble.append(this.fileEl(msg));
      if (msg.text) bubble.append(textEl(msg.text));
    } else {
      if (msg.text) bubble.append(textEl(msg.text));
      if (msg.embed) bubble.append(embedEl(msg.embed));
      if (msg.buttons?.length) {
        bubble.append(h('div', { class: 'bot-buttons' }, msg.buttons.map((b) => h('button', {
          type: 'button', class: 'btn small ' + (b.style === 'primary' ? 'primary' : b.style === 'danger' ? 'danger-ghost' : 'ghost'), 'data-testid': 'bot-button',
          onclick: () => this.m.pressButton(msg.chatId, msg.id, b.id).catch(() => toast(t('actionFailed'), 'error')),
        }, b.icon && KNOWN_ICONS.has(b.icon) ? icon(b.icon) : null, h('span', {}, b.label)))));
      }
    }
    bubble.append(h('span', { class: 'meta' },
      msg.expiresAt ? icon('timer', 'tiny') : null,
      msg.edited && !msg.deleted ? h('span', { class: 'edited' }, t('edited')) : null,
      fmtTime(msg.ts), mine ? this.ticks(msg) : null));
    const reacts = Object.entries(msg.reactions || {});
    const wrap = h('div', { class: 'msg ' + (mine ? 'out' : 'in'), 'data-ts': msg.ts, 'data-id': msg.id, 'data-testid': 'msg' }, bubble);
    if (reacts.length) {
      const counts = {};
      for (const [, r] of reacts) counts[r] = (counts[r] || 0) + 1;
      wrap.append(h('div', { class: 'reactions' }, Object.entries(counts).map(([r, n]) =>
        h('span', { class: 'react-chip' + (msg.reactions[this.m.pubkey] === r ? ' mine' : ''), title: reacts.filter(([, x]) => x === r).map(([p]) => this.m.displayName(p)).join(', ') }, icon(REACTIONS[r], 'tiny fill'), n > 1 ? String(n) : ''))));
    }
    if (!msg.deleted) {
      bubble.addEventListener('contextmenu', (e) => { e.preventDefault(); this.msgMenu(bubble, msg); });
      bubble.addEventListener('dblclick', () => this.m.canSend(chat) && this.setReply(msg));
      let pressT;
      bubble.addEventListener('touchstart', () => { pressT = setTimeout(() => this.msgMenu(bubble, msg), 500); }, { passive: true });
      bubble.addEventListener('touchend', () => clearTimeout(pressT));
      bubble.addEventListener('touchmove', () => clearTimeout(pressT), { passive: true });
      wrap.append(iconBtn('expand_more', t('more'), (e) => this.msgMenu(e.currentTarget, msg), 'msg-more'));
    }
    return wrap;
  }

  jumpTo(id) {
    const el = this.msgEls.get(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1200);
  }

  msgMenu(anchor, msg) {
    const chat = this.m.chats.get(msg.chatId);
    const mine = msg.from === this.m.pubkey;
    const can = this.m.canSend(chat) && !chat.request;
    const el = menu(anchor, [
      can ? { icon: 'reply', label: t('reply'), onClick: () => this.setReply(msg) } : null,
      msg.text ? { icon: 'content_copy', label: t('copy'), onClick: () => copyText(msg.text) } : null,
      mine && msg.kind === 'text' && can ? { icon: 'edit', label: t('edit'), onClick: () => this.setReply(msg, true) } : null,
      mine ? { icon: 'info', label: t('messageInfo'), onClick: () => this.msgInfo(msg) } : null,
      { icon: 'delete', label: t('deleteForMe'), danger: true, onClick: () => this.m.deleteForMe(msg.id) },
      mine && can ? { icon: 'delete_forever', label: t('deleteForAll'), danger: true, onClick: async () => { if (await confirmDialog(t('deleteForAll'), t('deleteForAllText'), t('delete'), true)) this.m.deleteForEveryone(msg.chatId, msg.id); } } : null,
    ]);
    if (can) {
      const row = h('div', { class: 'react-row' }, Object.entries(REACTIONS).map(([key, ic]) =>
        h('button', { type: 'button', class: msg.reactions?.[this.m.pubkey] === key ? 'on' : '', 'aria-label': t('react_' + (key === '+' ? 'like' : key)), title: t('react_' + (key === '+' ? 'like' : key)),
          onclick: () => { el.remove(); this.m.react(msg.chatId, msg.id, msg.reactions?.[this.m.pubkey] === key ? '' : key); } }, icon(ic, 'fill'))));
      el.prepend(row);
    }
  }

  msgInfo(msg) {
    const chat = this.m.chats.get(msg.chatId);
    const rows = this.m.participants(chat).map((p) => {
      const r = msg.receipts?.[p];
      return h('div', { class: 'member-row' }, avatar(this.m.displayName(p), this.m.contacts.get(p)?.avatar, p, 'sm'),
        h('span', { class: 'grow' }, this.m.displayName(p)),
        h('span', { class: 'muted' }, r === 'read' ? t('read') : r === 'delivered' ? t('delivered') : t('sentOnly')));
    });
    modal(t('messageInfo'), h('div', {}, h('p', { class: 'muted' }, t('sentAt', { time: new Date(msg.ts).toLocaleString() })), rows));
  }

  fileEl(msg) {
    const f = msg.file;
    const isImage = f.m.startsWith('image/');
    const isAudio = f.m.startsWith('audio/');
    const isVideo = f.m.startsWith('video/');
    const box = h('div', { class: 'file' + (isImage ? ' image' : '') });
    const load = async () => {
      if (this.blobUrls.has(msg.id)) return this.blobUrls.get(msg.id);
      const blob = await this.m.loadFile(msg);
      const url = URL.createObjectURL(blob);
      this.blobUrls.set(msg.id, url);
      return url;
    };
    if (isImage) {
      const ratio = f.w && f.hh ? `${f.w} / ${f.hh}` : '4 / 3';
      const img = h('img', { alt: t('photo'), src: f.t || '', class: f.t ? 'blur' : '', style: { aspectRatio: ratio } });
      const overlay = h('button', { type: 'button', class: 'dl-overlay', onclick: () => show() }, icon('download'), h('span', {}, fmtSize(f.s)));
      const show = async () => {
        clear(overlay).append(h('span', { class: 'spinner' }));
        try {
          img.src = await load(); img.classList.remove('blur'); overlay.remove();
          img.onclick = () => this.viewImage(img.src);
        } catch { clear(overlay).append(icon('error'), h('span', {}, t('downloadFailed'))); }
      };
      box.append(img, overlay);
      if (f.s <= AUTO_DOWNLOAD) show();
    } else if (isAudio) {
      const audio = h('audio', { controls: true, preload: 'none' });
      const holder = h('div', { class: 'voice' }, icon(f.voice ? 'mic' : 'music_note'), h('span', { class: 'muted small' }, f.d ? fmtDuration(f.d) : fmtSize(f.s)));
      box.append(holder);
      const show = async () => { try { audio.src = await load(); holder.replaceWith(h('div', { class: 'voice' }, icon(f.voice ? 'mic' : 'music_note'), audio)); } catch { holder.append(icon('error', 'danger')); } };
      if (f.s <= AUTO_DOWNLOAD) show(); else holder.append(iconBtn('download', t('download'), show));
    } else {
      const dl = async () => {
        try {
          const url = await load();
          if (isVideo) { modal(f.n, h('video', { src: url, controls: true, autoplay: true, class: 'viewer-video' }), { wide: true }); return; }
          const a = h('a', { href: url, download: f.n });
          document.body.append(a); a.click(); a.remove();
        } catch { toast(t('downloadFailed'), 'error'); }
      };
      box.append(h('button', { type: 'button', class: 'doc', onclick: dl },
        icon(isVideo ? 'movie' : 'description', 'big'),
        h('span', { class: 'doc-text' }, h('strong', {}, f.n), h('span', { class: 'muted small' }, fmtSize(f.s))),
        icon('download')));
    }
    return box;
  }

  viewImage(src) {
    const back = h('div', { class: 'viewer', onclick: () => back.remove() },
      h('img', { src, alt: '' }),
      h('div', { class: 'viewer-bar' },
        h('a', { href: src, download: 'sigilo-photo.jpg', class: 'icon-btn light', onclick: (e) => e.stopPropagation(), 'aria-label': t('download') }, icon('download')),
        iconBtn('close', t('close'), () => back.remove(), 'light')));
    document.body.append(back);
  }

  systemText(msg) {
    const i = msg.info || {};
    const by = i.by === this.m.pubkey ? t('you') : this.m.displayName(i.by);
    const target = i.target === this.m.pubkey ? t('youLower') : this.m.displayName(i.target);
    switch (i.event) {
      case 'created': return t('sysCreated', { by, name: i.value });
      case 'renamed': return t('sysRenamed', { by, name: i.value });
      case 'added': return t('sysAdded', { by, target });
      case 'removed': return t('sysRemoved', { by, target });
      case 'left': return t('sysLeft', { by });
      case 'admin': return t('sysAdmin', { target });
      case 'photo': return t('sysPhoto', { by });
      case 'timer': return i.value ? t('sysTimerOn', { by, time: timerLabel(i.value) }) : t('sysTimerOff', { by });
      default: return '';
    }
  }

  /* ---------------------------------------------------------------- calls */

  async startCall(media) {
    const chat = this.m.chats.get(this.chatId);
    if (!chat) return;
    if (chat.type === 'group' && chat.members.length > LIMITS.CALL_PARTICIPANTS) { toast(t('groupCallLimit', { n: LIMITS.CALL_PARTICIPANTS }), 'error'); return; }
    try {
      await this.calls.start(chat.id, media);
    } catch (e) {
      toast(e.message === 'busy' ? t('alreadyInCall') : e.name === 'NotAllowedError' ? t('camMicDenied') : t('callFailed'), 'error');
    }
  }

  /* ---------------------------------------------------------------- dialogs */

  info(chat) {
    if (chat.type === 'local') {
      modal('Sigilo', h('div', { class: 'profile-card' }, logoMark(96), h('h3', {}, 'Sigilo', icon('verified', 'accent fill')), h('p', { class: 'muted' }, t('officialBotAbout'))));
      return;
    }
    if (chat.type === 'group') this.groupInfo(chat); else this.contactInfo(chat.peer);
  }

  async contactInfo(pk) {
    const c = this.m.contacts.get(pk) || { pubkey: pk };
    const numbers = await safetyNumber(this.m.pubkey, pk);
    const verified = h('input', { type: 'checkbox', checked: !!c.verified, onchange: async (e) => { await this.m.setVerified(pk, e.target.checked); this.renderHeaderIfOpen(); this.renderList(); } });
    const body = h('div', { class: 'profile-card' },
      avatar(this.m.displayName(pk), c.avatar, pk, 'xl'),
      h('h3', {}, this.m.displayName(pk), c.verified ? icon('verified', 'accent') : null),
      c.alias && c.name ? h('p', { class: 'muted' }, t('theirName', { name: c.name })) : null,
      c.about ? h('p', { class: 'about' }, c.about) : null,
      h('div', { class: 'row-actions center' },
        btn(t('rename'), async () => { const v = await promptDialog(t('rename'), { value: c.alias || c.name || '', label: t('nicknameHint') }); if (v !== null) { await this.m.setAlias(pk, v); close(); this.contactInfo(pk); } }, 'ghost', 'edit'),
        btn(t('copyKey'), () => copyText(npub(pk)), 'ghost', 'key')),
      h('section', { class: 'safety' },
        h('h4', {}, icon('verified_user'), ' ', t('safetyNumber')),
        h('p', { class: 'muted small' }, t('safetyHelp', { name: this.m.displayName(pk) })),
        h('div', { class: 'safety-grid', 'data-testid': 'safety-number' }, numbers.map((g) => h('span', {}, g))),
        h('label', { class: 'switch-row' }, verified, h('span', {}, t('markVerified'))),
        btn(t('scanToVerify'), () => this.scanDialog((text) => {
          try {
            const inv = parseInvite(text);
            if (inv.pubkey === pk) { this.m.setVerified(pk, true); toast(t('verifiedOk')); close(); this.renderHeaderIfOpen(); this.renderList(); } else toast(t('verifyMismatch'), 'error');
          } catch { toast(t('invalidCode'), 'error'); }
        }), 'ghost', 'qr_code_scanner')),
      h('div', { class: 'row-actions center' },
        btn(this.m.isBlocked(pk) ? t('unblock') : t('block'), () => { close(); this.toggleBlock(pk); }, 'danger-ghost', 'block')));
    const { close } = modal(t('contactInfo'), body);
  }

  groupInfo(chat) {
    const isAdmin = chat.admins.includes(this.m.pubkey) && !chat.left;
    const refresh = () => { close(); this.groupInfo(this.m.chats.get(chat.id)); };
    const act = (p) => this.m.updateGroup(chat.id, p).then(refresh).catch(() => toast(t('actionFailed'), 'error'));
    const members = [...chat.members].sort((a, b) => (b === this.m.pubkey) - (a === this.m.pubkey) || this.m.displayName(a).localeCompare(this.m.displayName(b)));
    const body = h('div', { class: 'profile-card' },
      h('div', { class: 'avatar-edit' }, avatar(chat.name, chat.avatar, chat.gid, 'xl', true),
        isAdmin ? iconBtn('photo_camera', t('changePhoto'), async () => { const f = await pickFile('image/*'); if (f) act({ avatar: await avatarFromFile(f) }); }, 'avatar-cam') : null),
      h('h3', {}, chat.name),
      h('p', { class: 'muted' }, t('membersCount', { n: chat.members.length }), chat.timer ? ` · ${t('disappearing')}: ${timerLabel(chat.timer)}` : ''),
      isAdmin ? h('div', { class: 'row-actions center' },
        btn(t('rename'), async () => { const v = await promptDialog(t('groupName'), { value: chat.name }); if (v) act({ name: v }); }, 'ghost', 'edit'),
        btn(t('addMembers'), () => { close(); this.pickContacts(t('addMembers'), chat.members, (list) => act({ add: list })); }, 'ghost', 'person_add'),
        btn(t('disappearing'), () => { close(); this.timerDialog(chat); }, 'ghost', 'timer')) : null,
      h('section', { class: 'members' }, h('h4', {}, t('members')),
        members.map((p) => h('div', { class: 'member-row' },
          avatar(this.m.displayName(p), p === this.m.pubkey ? this.m.profile.avatar : this.m.contacts.get(p)?.avatar, p, 'sm'),
          h('span', { class: 'grow' }, p === this.m.pubkey ? t('you') : this.m.displayName(p)),
          chat.admins.includes(p) ? h('span', { class: 'pill' }, t('admin')) : null,
          p !== this.m.pubkey ? iconBtn('more_vert', t('more'), (e) => menu(e.currentTarget, [
            this.m.isAccepted(p) ? { icon: 'chat', label: t('message'), onClick: () => { close(); this.m.ensureDm(p).then((c) => this.openChat(c.id)); } }
              : { icon: 'person_add', label: t('addContact'), onClick: () => this.m.addContact({ pubkey: p }).then(() => toast(t('contactAdded'))) },
            isAdmin ? { icon: 'shield_person', label: chat.admins.includes(p) ? t('removeAdmin') : t('makeAdmin'), onClick: () => act({ admin: { pubkey: p, on: !chat.admins.includes(p) } }) } : null,
            isAdmin ? { icon: 'person_remove', label: t('removeMember'), danger: true, onClick: () => act({ remove: [p] }) } : null,
          ])) : null))),
      h('div', { class: 'row-actions center' },
        !chat.left ? btn(t('leaveGroup'), () => { close(); this.leave(chat); }, 'danger-ghost', 'logout') : null));
    const { close } = modal(t('groupInfo'), body);
  }

  timerDialog(chat) {
    const body = h('div', { class: 'choices' },
      h('p', { class: 'muted' }, t('timerHelp')),
      TIMER_OPTIONS.map((s) => h('label', { class: 'radio-row' },
        h('input', { type: 'radio', name: 'timer', checked: (chat.timer || 0) === s, onchange: () => { this.m.setTimer(chat.id, s); close(); } }),
        h('span', {}, s ? timerLabel(s) : t('off')))));
    const { close } = modal(t('disappearing'), body);
  }

  pickContacts(title, exclude, onDone, extra) {
    const contacts = [...this.m.contacts.values()].filter((c) => c.status === 'accepted' && !exclude.includes(c.pubkey))
      .sort((a, b) => this.m.displayName(a.pubkey).localeCompare(this.m.displayName(b.pubkey)));
    const chosen = new Set();
    const list = h('div', { class: 'pick-list' }, contacts.length ? contacts.map((c) => h('label', { class: 'member-row pick', 'data-testid': 'pick-contact' },
      h('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) chosen.add(c.pubkey); else chosen.delete(c.pubkey); } }),
      avatar(this.m.displayName(c.pubkey), c.avatar, c.pubkey, 'sm'),
      h('span', { class: 'grow' }, this.m.displayName(c.pubkey)))) : h('p', { class: 'muted' }, t('noContacts')));
    modal(title, h('div', {}, extra || null, list), {
      actions: [{ label: t('done'), cls: 'primary', icon: 'check', onClick: (close) => { if (onDone([...chosen]) !== false) close(); } }],
    });
  }

  newGroupDialog() {
    let photo = '';
    const name = h('input', { class: 'input', placeholder: t('groupName'), maxlength: LIMITS.NAME, 'data-testid': 'group-name' });
    const av = h('button', { type: 'button', class: 'avatar-pick', 'aria-label': t('changePhoto'), onclick: async () => {
      const f = await pickFile('image/*');
      if (f) { photo = await avatarFromFile(f); clear(av).append(avatar('', photo, '', 'lg', true)); }
    } }, icon('add_a_photo'));
    const extra = h('div', { class: 'group-head' }, av, name);
    this.pickContacts(t('newGroup'), [], (list) => {
      if (!name.value.trim()) { toast(t('needGroupName'), 'error'); name.focus(); return false; }
      if (!list.length) { toast(t('needMembers'), 'error'); return false; }
      this.m.createGroup({ name: name.value, members: list, avatar: photo }).then((c) => this.openChat(c.id)).catch(() => toast(t('actionFailed'), 'error'));
      return true;
    }, extra);
  }

  async addContactDialog(prefill = '') {
    const link = makeInvite(isNative() ? PUBLIC_URL : location.href, { pubkey: this.m.pubkey, name: this.m.profile.name, relays: this.m.settings.relays.slice(0, 3) });
    const qrHolder = h('div', { class: 'qr-holder' });
    qrCanvas(link, 220).then((c) => qrHolder.append(c)).catch(() => {});
    const input = h('textarea', { class: 'input', rows: 2, placeholder: t('pasteLink'), value: prefill, 'data-testid': 'invite-input' });
    const doAdd = async (text, close) => {
      try {
        const inv = parseInvite(text);
        if (inv.pubkey === this.m.pubkey) { toast(t('thatsYou'), 'error'); return; }
        const chat = await this.m.addContact(inv);
        close?.();
        toast(t('contactAdded'));
        this.openChat(chat.id);
      } catch { toast(t('invalidCode'), 'error'); }
    };
    const body = h('div', { class: 'add-contact' },
      h('section', { class: 'my-code' },
        h('h4', {}, t('yourCode')), qrHolder,
        h('p', { class: 'muted small' }, t('shareHelp')),
        h('div', { class: 'row-actions center' },
          btn(t('copyLink'), () => copyText(link), 'ghost', 'link'),
          navigator.share ? btn(t('share'), () => navigator.share({ title: 'Sigilo', text: t('shareText'), url: link }).catch(() => {}), 'ghost', 'share') : null),
        h('input', { class: 'input mono', readonly: true, value: link, 'data-testid': 'my-link', onclick: (e) => e.target.select() })),
      h('section', {},
        h('h4', {}, t('addSomeone')),
        input,
        h('div', { class: 'row-actions' },
          btn(t('scanCode'), () => this.scanDialog((text) => doAdd(text, close)), 'ghost', 'qr_code_scanner'),
          btn(t('add'), () => doAdd(input.value, close), 'primary', 'person_add'))));
    const { close } = modal(t('addContact'), body, { wide: true });
  }

  scanDialog(onCode) {
    const video = h('video', { class: 'scan-video', muted: true, playsinline: true });
    let stop = () => {};
    const { close } = modal(t('scanCode'), h('div', { class: 'scan' }, video, h('p', { class: 'muted small' }, t('scanHelp'))), { onClose: () => stop() });
    scanQr(video, (text) => { close(); onCode(text); }).then((s) => { stop = s; }).catch(() => { close(); toast(t('cameraDenied'), 'error'); });
  }

  async confirmInvite(text) {
    let inv;
    try { inv = parseInvite(text); } catch { toast(t('invalidCode'), 'error'); return; }
    if (inv.pubkey === this.m.pubkey) { toast(t('thatsYou')); return; }
    const existing = this.m.contacts.get(inv.pubkey);
    if (existing?.status === 'accepted') { const c = await this.m.ensureDm(inv.pubkey); this.openChat(c.id); return; }
    const ok = await confirmDialog(t('addContact'), t('addConfirm', { name: inv.name || npub(inv.pubkey).slice(0, 16) + '…' }), t('add'));
    if (!ok) return;
    const chat = await this.m.addContact(inv);
    this.openChat(chat.id);
  }

  settings(start) { openSettings(this.m, this.calls, this.hooks, start); }
}

function textEl(text, cls = 'text') {
  const el = h('div', { class: cls, dir: 'auto' });
  // **bold** and links; everything else is plain text.
  const parts = String(text || '').split(/\*\*([^*\n]+)\*\*/g);
  parts.forEach((part, i) => {
    const target = i % 2 ? el.appendChild(h('strong')) : el;
    for (const p of splitLinks(part)) {
      if (p.link) target.append(h('a', { href: p.link, target: '_blank', rel: 'noopener noreferrer nofollow' }, p.link));
      else target.append(p.text);
    }
  });
  return el;
}

function embedEl(e) {
  return h('div', { class: 'embed', style: { borderLeftColor: e.color || 'var(--accent)' }, 'data-testid': 'embed' },
    e.title ? h('div', { class: 'embed-title' }, e.title) : null,
    e.description ? textEl(e.description, 'embed-desc') : null,
    e.fields?.length ? h('div', { class: 'embed-fields' }, e.fields.map((f) => h('div', { class: 'embed-field' + (f.inline ? ' inline' : '') },
      f.name ? h('div', { class: 'embed-fname' }, f.name) : null, f.value ? textEl(f.value, 'embed-fvalue') : null))) : null,
    e.footer ? h('div', { class: 'embed-footer' }, e.footer) : null);
}

function nameColor(pk) {
  const colors = ['#0f9d8a', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0891b2', '#4f46e5', '#dc2626', '#65a30d'];
  let n = 0;
  for (const ch of isHex64(pk) ? pk.slice(0, 8) : 'x') n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return colors[n % colors.length];
}

export { fmtListTime };
