// "My bots": create a bot without code, run it in this browser, or download it as a
// Node.js project that runs 24 hours a day on GitHub Actions.
import { h, clear, icon, btn, iconBtn, avatar, toast, modal, confirmDialog, copyText } from './dom.js';
import { t } from './i18n.js';
import { avatarFromFile, pickFile } from './media.js';
import { downloadBotProject } from './botexport.js';

export function botsPane(host, ui, rerender) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'muted small' }, t('botsHelp')));
  const list = h('div', { class: 'stack' });
  box.append(
    btn(t('newBot'), () => editBot(host, ui, null, rerender), 'primary', 'smart_toy'),
    list,
    h('div', { class: 'card' }, h('h4', {}, icon('code'), ' ', t('botsCodeTitle')), h('p', { class: 'muted small' }, t('botsCodeHelp')),
      h('pre', { class: 'code' }, "import { createBot } from 'sigilo/bot';\n\nconst bot = await createBot({ secretKey: process.env.SIGILO_BOT_KEY, name: 'My bot' });\nbot.command({ name: 'ping', description: 'Answers pong' }, (ctx) => ctx.reply('pong'));\nawait bot.start();")),
  );
  host.list().then((bots) => {
    if (!bots.length) list.append(h('p', { class: 'muted' }, t('noBots')));
    for (const b of bots) {
      list.append(h('div', { class: 'bot-row' },
        avatar(b.name, b.avatar, b.pubkey, 'sm'),
        h('div', { class: 'grow' }, h('strong', {}, b.name), h('small', { class: 'muted block' },
          host.isRunning(b.pubkey) ? t('botRunningHere') : t('botNotRunning'), ' · ', t('commandsCount', { n: b.commands.length }))),
        iconBtn('edit', t('edit'), () => editBot(host, ui, b, rerender)),
        iconBtn('chat', t('message'), async () => {
          const chat = await ui.m.addContact({ pubkey: b.pubkey, name: b.name });
          document.querySelector('.modal-back')?.remove();
          ui.openChat(chat.id);
        })));
    }
  });
  return box;
}

export function editBot(host, ui, existing, onDone) {
  const bot = existing ? JSON.parse(JSON.stringify(existing)) : { name: '', about: '', avatar: '', welcome: '', commands: [{ name: 'hello', description: '', reply: '' }], runHere: true };
  const name = h('input', { class: 'input', value: bot.name, maxlength: 64, placeholder: t('botName'), 'data-testid': 'bot-name' });
  const about = h('input', { class: 'input', value: bot.about, maxlength: 280, placeholder: t('botAbout') });
  const welcome = h('textarea', { class: 'input', rows: 2, placeholder: t('botWelcomeHint') }, bot.welcome);
  const run = h('input', { type: 'checkbox', checked: bot.runHere });
  const av = h('button', { type: 'button', class: 'avatar-pick', 'aria-label': t('changePhoto'), onclick: async () => {
    const f = await pickFile('image/*');
    if (f) { bot.avatar = await avatarFromFile(f); clear(av).append(avatar(bot.name, bot.avatar, '', 'lg')); }
  } }, bot.avatar ? avatar(bot.name, bot.avatar, '', 'lg') : icon('add_a_photo'));
  const cmdBox = h('div', { class: 'stack' });
  const drawCmds = () => {
    clear(cmdBox);
    bot.commands.forEach((c, i) => {
      cmdBox.append(h('div', { class: 'cmd-edit' },
        h('div', { class: 'copy-row' },
          h('span', { class: 'slash' }, '/'),
          h('input', { class: 'input mono', value: c.name, placeholder: 'command', maxlength: 32, 'data-testid': 'cmd-name', oninput: (e) => { c.name = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''); e.target.value = c.name; } }),
          h('input', { class: 'input', value: c.description, placeholder: t('cmdDescription'), maxlength: 100, oninput: (e) => { c.description = e.target.value; } }),
          iconBtn('delete', t('remove'), () => { bot.commands.splice(i, 1); drawCmds(); })),
        h('textarea', { class: 'input', rows: 2, placeholder: t('cmdReplyHint'), 'data-testid': 'cmd-reply', oninput: (e) => { c.reply = e.target.value; } }, c.reply || '')));
    });
    cmdBox.append(btn(t('addCommand'), () => { bot.commands.push({ name: '', description: '', reply: '' }); drawCmds(); }, 'ghost', 'add'));
  };
  drawCmds();
  const body = h('div', { class: 'stack' },
    h('div', { class: 'group-head' }, av, h('div', { class: 'stack grow' }, name, about)),
    h('label', { class: 'field' }, h('span', {}, t('botWelcome')), welcome),
    h('h4', { class: 'no-margin' }, t('commands')),
    h('p', { class: 'muted small' }, t('cmdVarsHelp')),
    cmdBox,
    h('label', { class: 'switch-row' }, run, h('span', { class: 'grow' }, t('runHere'), h('small', { class: 'muted block' }, t('runHereHint')))),
    existing ? h('div', { class: 'card' },
      h('h4', {}, icon('rocket_launch'), ' ', t('run247')),
      h('p', { class: 'muted small' }, t('run247Help')),
      h('div', { class: 'row-actions' },
        btn(t('downloadProject'), () => downloadBotProject(existing, ui.m.settings.relays), 'ghost', 'download'),
        btn(t('showSecret'), async () => {
          if (!(await confirmDialog(t('showSecret'), t('botSecretWarn'), t('show'), true))) return;
          const s = await host.secret(existing.pubkey);
          modal(t('secretKey'), h('div', { class: 'stack' }, h('p', { class: 'danger' }, t('botSecretWarn')), h('code', { class: 'mono wrap secret' }, s), btn(t('copy'), () => copyText(s), 'ghost', 'content_copy')));
        }, 'ghost', 'key'),
        btn(t('copyLink'), () => copyText(host.invite(existing)), 'ghost', 'link'))) : null,
  );
  const actions = [];
  if (existing) actions.push({ label: t('delete'), cls: 'danger-ghost', icon: 'delete', onClick: async (close) => {
    if (!(await confirmDialog(t('deleteBot'), t('deleteBotText'), t('delete'), true))) return;
    await host.remove(existing.pubkey); close(); onDone?.();
  } });
  actions.push({ label: t('save'), cls: 'primary', icon: 'check', onClick: async (close) => {
    bot.name = name.value.trim(); bot.about = about.value.trim(); bot.welcome = welcome.value.trim(); bot.runHere = run.checked;
    bot.commands = bot.commands.filter((c) => /^[a-z0-9_-]{1,32}$/.test(c.name));
    if (!bot.name) { toast(t('needName'), 'error'); name.focus(); return; }
    try {
      if (existing) await host.update(bot);
      else {
        const created = await host.create(bot);
        const chat = await ui.m.addContact({ pubkey: created.pubkey, name: created.name });
        toast(t('botCreated'));
        close();
        document.querySelector('.modal-back')?.remove();
        ui.openChat(chat.id);
        onDone?.();
        return;
      }
      toast(t('saved'));
      close();
      onDone?.();
    } catch (e) {
      console.warn(e);
      toast(t('actionFailed'), 'error');
    }
  } });
  modal(existing ? existing.name : t('newBot'), body, { wide: true, actions });
}
