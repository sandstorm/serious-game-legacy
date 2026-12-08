import { test as base, expect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';

/**
 * One player in their own browser context (own session), with screenshot + video kept when the test fails.
 * Several players are needed in one test, so the default `page` fixture is not enough.
 * Traces of these contexts are recorded by the test runner itself (config `trace`).
 */
export type PlayerSession = {
    label: string;
    context: BrowserContext;
    page: Page;
};

type PlayerFixtures = {
    /** baseURL: e.g. the second hostname of production, defaults to the project's baseURL */
    newPlayer: (label: string, options?: { baseURL?: string }) => Promise<PlayerSession>;
};

async function createPlayerSession(
    browser: Browser,
    testInfo: TestInfo,
    label: string,
    options: { baseURL?: string },
): Promise<PlayerSession> {
    // same device settings as the project (desktop Chrome, iPad WebKit, ...)
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale } = testInfo.project.use;
    const context = await browser.newContext({
        baseURL: options.baseURL ?? testInfo.project.use.baseURL,
        locale,
        viewport,
        userAgent,
        deviceScaleFactor,
        isMobile,
        hasTouch,
        recordVideo: { dir: testInfo.outputPath(`video-${label}`) },
        // contexts inherit the test's `use` options, including the admin storageState of a test file: start without
        // any cookies, otherwise the player's login regenerates (destroys) the admin's session
        storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();
    return { label, context, page };
}

export const test = base.extend<PlayerFixtures>({
    newPlayer: async ({ browser }, use, testInfo) => {
        const sessions: PlayerSession[] = [];
        await use(async (label: string, options = {}) => {
            const session = await createPlayerSession(browser, testInfo, label, options);
            sessions.push(session);
            return session;
        });

        const failed = testInfo.status !== testInfo.expectedStatus;
        for (const { label, context, page } of sessions) {
            if (failed) {
                await testInfo.attach(`screenshot ${label}`, {
                    body: await page.screenshot({ fullPage: true }),
                    contentType: 'image/png',
                });
            }
            const video = page.video();
            await context.close();
            if (failed && video) {
                await testInfo.attach(`video ${label}`, { path: await video.path(), contentType: 'video/webm' });
            }
        }
    },
});

export { expect };

export async function loginPlayer(page: Page, soscisurveyId: string, password: string): Promise<void> {
    await page.goto('/login');
    await page.locator('#soscisurveyId').fill(soscisurveyId);
    await page.locator('#password').fill(password);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page.getByRole('heading', { name: 'Aktive Spiele' })).toBeVisible().catch(async (error: Error) => {
        // e.g. "Anmeldung fehlgeschlagen.", a throttle message or a 419 page
        const shown = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
        throw new Error(`login of ${soscisurveyId} failed at ${page.url()}: "${shown}"\n${error.message}`);
    });
}

/** pregame: name (+ role for invited players of a player-created game) and Lebensziel */
export async function completePregame(page: Page, name: string, options: { selectRole?: boolean } = {}): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Trage Deinen Namen ein' })).toBeVisible();
    await page.locator('#name').fill(name);
    if (options.selectRole) {
        await page.locator('#role').selectOption({ index: 1 });
    }
    await page.getByRole('button', { name: 'Weiter' }).click();

    await expect(page.getByRole('heading', { name: 'Wähle Dein Lebensziel' })).toBeVisible();
    await page.locator('#lebensziel').selectOption({ index: 1 });
    // the selection is sent to the server (wire:change), which enables "Weiter"
    await expect(page.getByText('Dein Lebensziel:')).toBeVisible();
    await page.getByRole('button', { name: 'Weiter' }).click();

    await expect(page.getByRole('button', { name: /Spiel starten|Warte auf andere Spieler/ })).toBeVisible();
}

/**
 * Once all players are through the pregame, one of them starts the game.
 * The other players only get "Spiel starten" / the next screen via the websocket broadcast (Reverb).
 */
export async function startGame(players: PlayerSession[]): Promise<void> {
    const [first] = players;
    await expect(
        first.page.getByRole('button', { name: 'Spiel starten' }),
        'the "Spiel starten" button did not appear, are the websocket updates (Reverb) working?',
    ).toBeVisible({ timeout: 30_000 });
    await first.page.getByRole('button', { name: 'Spiel starten' }).click();

    for (const { page } of players) {
        await expect(page.getByRole('heading', { name: 'Eine neue Konjunkturphase beginnt.' })).toBeVisible({
            timeout: 30_000,
        });
    }
}

/** the two pages of the Konjunkturphase start screen */
export async function startKonjunkturphase(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Eine neue Konjunkturphase beginnt.' })).toBeVisible({
        timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByText('- Auswirkungen')).toBeVisible();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('button', { name: 'Dein Lebensziel' })).toBeVisible();
}

/**
 * A player with "Kann Spiele erstellen" creates a 2-player game, a guest joins via the shared link (no account).
 * Returns both players on the game board of the first Konjunkturphase.
 */
export async function setUpPlayerCreatedGame(
    newPlayer: (label: string) => Promise<PlayerSession>,
    creator: { id: string; name: string },
    password: string,
): Promise<{ host: PlayerSession; guest: PlayerSession; guestUrl: string }> {
    const host = await newPlayer('host');
    await loginPlayer(host.page, creator.id, password);
    await host.page.getByRole('link', { name: 'Neues Spiel erstellen' }).click();
    await host.page.getByTitle('2 Spieler:innen').click();
    await host.page.getByRole('button', { name: 'Weiter' }).click();
    await expect(host.page.getByRole('heading', { name: 'Teile die Links mit deinen Mitspielenden' })).toBeVisible();

    // the share button calls navigator.share with the link, read it from the button instead
    const shareButton = host.page.getByRole('button', { name: 'Link teilen' });
    await expect(shareButton).toHaveCount(1);
    const onClick = (await shareButton.getAttribute('x-on:click')) ?? '';
    const guestUrl = onClick.match(/'(https?:\/\/[^']+\/play\/[^']+)'/)?.[1];
    expect(guestUrl, `no link found in ${onClick}`).toBeTruthy();

    await host.page.getByRole('link', { name: 'Spiel beitreten' }).click();
    await completePregame(host.page, creator.name);

    // the invited player needs no account, only the link
    const guest = await newPlayer('guest');
    await guest.page.goto(guestUrl!);
    await completePregame(guest.page, 'E2E Gast', { selectRole: true });

    await startGame([host, guest]);
    for (const { page } of [host, guest]) {
        await startKonjunkturphase(page);
    }
    return { host, guest, guestUrl: guestUrl! };
}
