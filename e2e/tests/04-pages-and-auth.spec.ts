import { expect, test, type Page } from '@playwright/test';
import { loginPlayer } from '../helpers/player';
import { readRunState } from '../helpers/run';

/** submits the login form and waits for the reloaded login page (the old page shows the same error text) */
async function submitFailingLogin(page: Page, id: string, password: string): Promise<void> {
    await page.locator('#soscisurveyId').fill(id);
    await page.locator('#password').fill(password);
    const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/login');
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await reloaded;
    await page.waitForLoadState('domcontentloaded');
}

test('health check /up (database, redis, queue backlog)', async ({ request }) => {
    const response = await request.get('/up');
    expect(response.status(), await response.text()).toBe(200);
});

test('unknown page shows the custom 404 page with working assets', async ({ page }) => {
    const failedAssets: string[] = [];
    page.on('response', (r) => {
        if (r.url().includes('/build/') && r.status() >= 400) {
            failedAssets.push(`${r.status()} ${r.url()}`);
        }
    });
    const response = await page.goto('/e2e-diese-seite-gibt-es-nicht');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Die angeforderte Seite wurde nicht gefunden.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Zur Übersicht' })).toBeVisible();
    expect(failedAssets).toEqual([]);
});

test('player login: wrong password, logout, login again', async ({ page }) => {
    const state = readRunState();
    const player = state.teacherCourse.players[0];

    await page.goto('/login');
    await submitFailingLogin(page, player.id, 'falsches-passwort');
    await expect(page.getByText('Anmeldung fehlgeschlagen.')).toBeVisible();

    await loginPlayer(page, player.id, state.playerPassword);
    await page.getByRole('link', { name: 'Logout' }).click();
    await expect(page.locator('#soscisurveyId')).toBeVisible();

    // the session is really gone
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    await loginPlayer(page, player.id, state.playerPassword);
});

test('player login is throttled after too many failures', async ({ page }) => {
    const state = readRunState();
    // an ID that does not exist: the lock (60 s) only affects this ID
    const id = `e2e-${state.runId}-z9`;
    await page.goto('/login');
    // 5 failures are allowed, the 6th attempt is refused without checking the password
    for (let attempt = 1; attempt <= 5; attempt++) {
        await submitFailingLogin(page, id, 'falsch');
        await expect(page.getByText('Anmeldung fehlgeschlagen.')).toBeVisible();
    }
    await submitFailingLogin(page, id, 'falsch');
    await expect(page.getByText(/Zu viele Anmeldeversuche\. Bitte versuche es in \d+ Sekunden erneut\./)).toBeVisible();
});
