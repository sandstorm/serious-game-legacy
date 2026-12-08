import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { createCourse, expectNewestNotification, importPlayers, openModal, searchTable } from '../helpers/admin';
import { ADMIN_STATE, playersCsv, readRunState, updateRunState, type E2ECourse } from '../helpers/run';

test.use({ storageState: ADMIN_STATE });
test.describe.configure({ mode: 'serial' });

test('admin panel lists load', async ({ page }) => {
    for (const [url, heading] of [
        ['/admin/courses', 'Kurse'],
        ['/admin/games', 'Spiele'],
        ['/admin/players', 'Spieler:innen'],
    ]) {
        await page.goto(url);
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        await expect(page.locator('.fi-ta-table, .fi-ta-empty-state').first()).toBeVisible();
    }
});

test('create courses and import players', async ({ page }, testInfo) => {
    const state = readRunState();

    const setUpCourse = async (course: E2ECourse, key: 'teacherCourse' | 'playerCourse') => {
        const url = await createCourse(page, course.name);
        const csvPath = testInfo.outputPath(`${key}.csv`);
        writeFileSync(csvPath, playersCsv(course.players, state.playerPassword));
        await importPlayers(
            page,
            url,
            csvPath,
            course.players.map((p) => p.id),
        );
        // only now the course is usable for the game tests
        updateRunState((s) => {
            s[key].url = url;
        });
    };

    await setUpCourse(state.teacherCourse, 'teacherCourse');
    await setUpCourse(state.playerCourse, 'playerCourse');

    // the imported players are listed in the player resource as well
    await searchTable(page, '/admin/players', `e2e-${state.runId}`);
    await expect(page.locator('.fi-ta-row')).toHaveCount(
        state.teacherCourse.players.length + state.playerCourse.players.length,
    );

    // and the course list shows the player count
    await searchTable(page, '/admin/courses', state.teacherCourse.name);
    await expect(page.locator('.fi-ta-row')).toHaveCount(1);
    await expect(page.locator('.fi-ta-row')).toContainText(String(state.teacherCourse.players.length));
});

test('import notifications, failed rows can be downloaded', async ({ page }, testInfo) => {
    const state = readRunState();
    const course = state.playerCourse;
    expect(course.url, 'the course was not created').toBeTruthy();

    // the successful import of the previous test is announced in the bell
    await expectNewestNotification(page, /Import abgeschlossen/);

    // one valid row, one row without password
    const valid = `e2e-${state.runId}-x1`;
    const invalid = `e2e-${state.runId}-x2`;
    const csvPath = testInfo.outputPath('broken.csv');
    writeFileSync(csvPath, `SoSciSurveyId;password;can_create_games\n${valid};${state.playerPassword};false\n${invalid};;true\n`);
    await importPlayers(page, course.url!, csvPath, [valid]);
    await expect(page.getByText(invalid, { exact: true })).toHaveCount(0);

    await expectNewestNotification(page, /1 Zeile fehlgeschlagen/);
    const download = openModal(page)
        .locator('.fi-no-notification')
        .first()
        .getByRole('link', { name: /fehlgeschlagene Zeile herunterladen/ });
    const href = await download.getAttribute('href');
    expect(href, 'no download link for the failed rows').toBeTruthy();

    const response = await page.request.get(new URL(href!, page.url()).toString());
    expect(response.status()).toBe(200);
    const csv = await response.text();
    expect(csv).toContain(invalid);
    expect(csv).not.toContain(valid);
});
