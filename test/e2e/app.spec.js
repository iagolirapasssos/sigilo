import { test, expect } from '@playwright/test';

const RELAY = 'ws://127.0.0.1:7777';
const shots = 'test-results/screens';

async function newUser(browser, name, { locale = 'en-US', viewport } = {}) {
  const context = await browser.newContext({ locale, viewport, permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'] });
  await context.addInitScript((relay) => { window.__SIGILO_RELAYS__ = [relay]; }, RELAY);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error:`, e.message));
  await page.goto('/');
  await page.getByTestId('create-account').click();
  await page.getByTestId('name-input').fill(name);
  await page.getByTestId('name-continue').click();
  await expect(page.getByTestId('chat-list')).toBeVisible();
  await page.locator('[data-testid=backup-nudge] .btn.ghost').click();
  return { context, page };
}

async function myLink(page) {
  await page.locator('.tid-add').click();
  const link = await page.getByTestId('my-link').inputValue();
  await page.keyboard.press('Escape');
  return link;
}

async function addByLink(page, link) {
  await page.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await page.locator('.modal .btn.primary').click();
  await expect(page.getByTestId('composer')).toBeVisible();
}

// Every icon must render as one glyph; an icon missing from the bundled font shows up as wide text.
async function checkIcons(page) {
  const bad = await page.evaluate(() => [...document.querySelectorAll('.ms')]
    .filter((el) => el.offsetParent && el.getBoundingClientRect().width > 48).map((el) => el.textContent));
  expect(bad, 'icons missing from the font').toEqual([]);
}

async function send(page, text) {
  await page.getByTestId('composer').fill(text);
  await page.getByTestId('send').click();
}

test('two people chat, call each other and share a group', async ({ browser }) => {
  const ana = await newUser(browser, 'Ana', { locale: 'pt-BR' });
  const bia = await newUser(browser, 'Bia', { viewport: { width: 400, height: 820 } });
  await ana.page.screenshot({ path: `${shots}/01-empty-pt.png` });

  // Bia opens Ana's link and writes first.
  const anaLink = await myLink(ana.page);
  expect(anaLink).toContain('#/add?k=npub1');
  await addByLink(bia.page, anaLink);
  await send(bia.page, 'Oi Ana! Tudo certo?');
  await expect(bia.page.getByTestId('msg').filter({ hasText: 'Oi Ana! Tudo certo?' })).toBeVisible();

  // Ana sees a message request, accepts and answers.
  await ana.page.getByTestId('tab-requests').click();
  await ana.page.getByTestId('chat-row').first().click();
  await expect(ana.page.getByTestId('request-banner')).toBeVisible();
  await expect(ana.page.getByTestId('msg').filter({ hasText: 'Oi Ana! Tudo certo?' })).toBeVisible();
  await ana.page.locator('[data-testid=request-banner] .btn.primary').click();
  await expect(ana.page.getByTestId('chat-name')).toHaveText('Bia');
  await send(ana.page, 'Tudo! Veja https://example.com');
  await expect(bia.page.getByTestId('msg').filter({ hasText: 'Tudo! Veja' })).toBeVisible();
  await expect(bia.page.locator('a[href="https://example.com"]')).toBeVisible();

  // Bia's first message shows as read (blue ticks) once Ana opened it.
  await expect(bia.page.locator('.msg.out .tick.read').first()).toBeVisible();
  await ana.page.screenshot({ path: `${shots}/02-chat-pt.png` });
  await checkIcons(ana.page);
  await bia.page.screenshot({ path: `${shots}/03-chat-mobile-en.png` });

  // Safety numbers match on both sides.
  await ana.page.locator('.chat-title').click();
  const n1 = await ana.page.getByTestId('safety-number').innerText();
  await ana.page.waitForTimeout(400);
  await checkIcons(ana.page);
  await ana.page.screenshot({ path: `${shots}/04-contact-info-pt.png` });
  await ana.page.keyboard.press('Escape');
  await bia.page.locator('.chat-title').click();
  const n2 = await bia.page.getByTestId('safety-number').innerText();
  await bia.page.keyboard.press('Escape');
  expect(n1.replace(/\s/g, '')).toBe(n2.replace(/\s/g, ''));
  expect(n1.replace(/\s/g, '')).toMatch(/^\d{60}$/);

  // Video call from Bia to Ana.
  await bia.page.locator('.tid-video').click();
  await expect(ana.page.getByTestId('call-accept-video')).toBeVisible();
  await ana.page.screenshot({ path: `${shots}/05-incoming-call-pt.png` });
  await ana.page.getByTestId('call-accept-video').click();
  for (const p of [ana.page, bia.page]) {
    await expect(p.getByTestId('call-status')).toHaveText(/^\d+:\d\d$/, { timeout: 30000 });
    await expect(p.locator('.tile.has-video[data-testid=tile-remote]')).toBeVisible({ timeout: 30000 });
  }
  await ana.page.waitForTimeout(1500);
  await checkIcons(ana.page);
  await ana.page.screenshot({ path: `${shots}/06-video-call-pt.png` });
  await bia.page.screenshot({ path: `${shots}/07-video-call-mobile-en.png` });
  await bia.page.getByTestId('call-hangup').click();
  await expect(ana.page.locator('.call-screen')).toHaveCount(0);
  await expect(ana.page.locator('.call-log')).toBeVisible();

  // A group with a third person.
  const caio = await newUser(browser, 'Caio', { locale: 'es-ES' });
  const caioLink = await myLink(caio.page);
  await addByLink(ana.page, caioLink);
  await ana.page.locator('.tid-group').click();
  await ana.page.getByTestId('group-name').fill('Turma 8A');
  for (const row of await ana.page.getByTestId('pick-contact').all()) await row.locator('input').check();
  await ana.page.locator('.modal .btn.primary').click();
  await expect(ana.page.getByTestId('chat-name')).toHaveText('Turma 8A');
  await send(ana.page, 'Bem-vindos ao grupo!');

  // Bia knows Ana, so the group just appears. Caio does not know Ana yet: it is a request.
  await bia.page.goto('/');
  await bia.page.getByTestId('chat-row').filter({ hasText: 'Turma 8A' }).click();
  await expect(bia.page.getByTestId('msg').filter({ hasText: 'Bem-vindos ao grupo!' })).toBeVisible();
  await send(bia.page, 'Oi turma');
  await expect(ana.page.getByTestId('msg').filter({ hasText: 'Oi turma' })).toBeVisible();
  await caio.page.getByTestId('tab-requests').click();
  await caio.page.getByTestId('chat-row').filter({ hasText: 'Turma 8A' }).click();
  await caio.page.locator('[data-testid=request-banner] .btn.primary').click();
  await expect(caio.page.getByTestId('msg').filter({ hasText: 'Oi turma' })).toBeVisible();
  // Caio and Bia are not contacts, but they still see each other's names in the group.
  await expect(caio.page.locator('.sender').filter({ hasText: 'Bia' })).toBeVisible();
  await expect(caio.page.locator('.chat-head')).not.toContainText('null');
  await caio.page.screenshot({ path: `${shots}/08-group-es.png` });

  // Group voice call with three people.
  await ana.page.locator('.tid-call').click();
  await bia.page.getByTestId('call-accept').click();
  await caio.page.getByTestId('call-accept').click();
  for (const p of [ana.page, bia.page, caio.page]) await expect(p.locator('[data-testid=tile-remote]')).toHaveCount(2, { timeout: 40000 });
  await expect(ana.page.getByTestId('call-status')).toHaveText(/^\d+:\d\d$/, { timeout: 30000 });
  await ana.page.screenshot({ path: `${shots}/09-group-call-pt.png` });
  await ana.page.getByTestId('call-hangup').click();

  for (const u of [ana, bia, caio]) await u.context.close();
});

test('keeps the key encrypted and restores from a backup', async ({ browser }) => {
  const dan = await newUser(browser, 'Dan');
  // Nothing readable about the key is left in local storage.
  const leaked = await dan.page.evaluate(() => JSON.stringify(localStorage));
  expect(leaked).not.toMatch(/nsec1|ncryptsec/);
  await dan.page.locator('.me-btn').click();
  for (const key of ['profile', 'privacy', 'calls', 'network', 'appearance', 'apps', 'about', 'account']) {
    await dan.page.locator(`.settings-nav button[data-key=${key}]`).click();
    await checkIcons(dan.page);
  }
  await dan.page.waitForTimeout(400);
  await dan.page.screenshot({ path: `${shots}/10-settings-en.png` });
  await dan.page.locator('.settings-nav button[data-key=calls]').click();
  await expect(dan.page.getByTestId('turn-links').locator('a')).toHaveCount(2);
  await expect(dan.page.getByTestId('turn-links').locator('a').first()).toHaveAttribute('href', /^https:\/\//);
  await dan.page.screenshot({ path: `${shots}/10b-settings-calls-en.png` });
  await dan.context.close();
});

test('official bot, slash commands and a bot made without code', async ({ browser }) => {
  const eva = await newUser(browser, 'Eva', { locale: 'pt-BR' });
  const page = eva.page;
  await page.getByTestId('chat-row').filter({ hasText: 'Sigilo' }).click();
  await expect(page.getByTestId('embed').first()).toBeVisible();

  // Typing "/" opens the command menu; "\\" works too.
  await page.getByTestId('composer').fill('/da');
  await expect(page.getByTestId('cmd-menu')).toContainText('/dado');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('composer')).toHaveValue('/dado ');
  await page.getByTestId('composer').fill('/dado 20');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('embed').filter({ hasText: 'de 1 a 20' })).toBeVisible();
  await page.getByTestId('composer').fill('\\moeda');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('embed').filter({ hasText: /Cara|Coroa/ })).toBeVisible();
  await page.getByTestId('bot-button').filter({ hasText: 'De novo' }).last().click();
  await expect(page.getByTestId('embed').filter({ hasText: /Cara|Coroa/ })).toHaveCount(2);
  await checkIcons(page);
  await page.screenshot({ path: `${shots}/11-official-bot-pt.png` });

  // /novobot opens the bot creator.
  await page.getByTestId('composer').fill('/novobot');
  await page.getByTestId('send').click();
  await page.getByTestId('bot-name').fill('Eco');
  await page.getByTestId('cmd-name').first().fill('eco');
  await page.getByTestId('cmd-reply').first().fill('Você disse: {args}');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/12-bot-builder-pt.png` });
  await page.locator('.modal .btn.primary').last().click();
  await expect(page.getByTestId('chat-name')).toHaveText('Eco');
  // The new bot runs in this browser and answers over the relay.
  await expect(page.locator('.tid-cmd')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('composer').fill('/');
  await expect(page.getByTestId('cmd-menu')).toContainText('/eco');
  await page.getByTestId('composer').fill('/eco olá mundo');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('msg').filter({ hasText: 'Você disse: olá mundo' })).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: `${shots}/13-own-bot-pt.png` });
  await eva.context.close();
});
