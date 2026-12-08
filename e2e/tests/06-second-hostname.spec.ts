import { expect, loginPlayer, test } from '../helpers/player';
import { readRunState } from '../helpers/run';

/**
 * Production is served under two hostnames. Assets and the websocket (Reverb behind Caddy) must work on both,
 * the regular tests only use the main one. Runs only when E2E_ALT_BASE_URL is set (`mise e2e production`).
 */
const altBaseURL = process.env.E2E_ALT_BASE_URL;

test('second hostname: assets load and the game websocket connects', async ({ newPlayer }) => {
    test.skip(!altBaseURL, 'E2E_ALT_BASE_URL is not set (only for production)');
    const state = readRunState();
    const creator = state.playerCourse.players[0];

    const { page } = await newPlayer('alt-host', { baseURL: altBaseURL });
    const failedAssets: string[] = [];
    page.on('response', (r) => {
        if (r.url().includes('/build/') && r.status() >= 400) {
            failedAssets.push(`${r.status()} ${r.url()}`);
        }
    });

    await loginPlayer(page, creator.id, state.playerPassword);
    await page.getByRole('link', { name: 'Neues Spiel erstellen' }).click();
    await page.getByTitle('2 Spieler:innen').click();
    await page.getByRole('button', { name: 'Weiter' }).click();

    // the game page subscribes to the game channel via Echo
    const websocket = page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname.startsWith('/app/'));
    await page.getByRole('link', { name: 'Spiel beitreten' }).click();
    const ws = await websocket;
    expect(new URL(ws.url()).host).toBe(new URL(altBaseURL!).host);
    await ws.waitForEvent('framereceived', {
        predicate: (frame) => String(frame.payload).includes('subscription_succeeded'),
        timeout: 15_000,
    });

    await expect(page.getByRole('heading', { name: 'Trage Deinen Namen ein' })).toBeVisible();
    expect(failedAssets).toEqual([]);
});
