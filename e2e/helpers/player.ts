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
    newPlayer: (label: string) => Promise<PlayerSession>;
};

async function createPlayerSession(browser: Browser, testInfo: TestInfo, label: string): Promise<PlayerSession> {
    const context = await browser.newContext({
        baseURL: testInfo.project.use.baseURL,
        locale: testInfo.project.use.locale,
        viewport: testInfo.project.use.viewport,
        recordVideo: { dir: testInfo.outputPath(`video-${label}`) },
    });
    const page = await context.newPage();
    return { label, context, page };
}

export const test = base.extend<PlayerFixtures>({
    newPlayer: async ({ browser }, use, testInfo) => {
        const sessions: PlayerSession[] = [];
        await use(async (label: string) => {
            const session = await createPlayerSession(browser, testInfo, label);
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
    await expect(page.getByRole('heading', { name: 'Aktive Spiele' })).toBeVisible();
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
