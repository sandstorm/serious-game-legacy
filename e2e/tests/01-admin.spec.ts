import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { createCourse, importPlayers, searchTable } from '../helpers/admin';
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
        updateRunState((s) => {
            s[key].url = url;
        });

        const csvPath = testInfo.outputPath(`${key}.csv`);
        writeFileSync(csvPath, playersCsv(course.players, state.playerPassword));
        await importPlayers(
            page,
            url,
            csvPath,
            course.players.map((p) => p.id),
        );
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
