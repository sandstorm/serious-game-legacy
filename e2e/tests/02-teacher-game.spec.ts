import { readFileSync } from 'node:fs';
import { createGamesForCourse, searchTable } from '../helpers/admin';
import { playKonjunkturphase } from '../helpers/gameLoop';
import { completePregame, expect, loginPlayer, startGame, startKonjunkturphase, test, type PlayerSession } from '../helpers/player';
import { ADMIN_STATE, readRunState } from '../helpers/run';

test.use({ storageState: ADMIN_STATE });

test('teacher creates a game for a course, the players play one Konjunkturphase', async ({ page, newPlayer }) => {
    const state = readRunState();
    const course = state.teacherCourse;
    expect(course.url, 'the course was not created, see 01-admin.spec.ts').toBeTruthy();

    // admin: "Spiele erstellen" groups the two players of the course into one game
    await createGamesForCourse(page, course.url!);
    await searchTable(page, '/admin/games', course.name);
    await expect(page.locator('.fi-ta-row')).toHaveCount(1);

    // players: log in and join the game from the overview
    const players: PlayerSession[] = [];
    for (const p of course.players) {
        const session = await newPlayer(p.id.split('-').pop()!);
        await loginPlayer(session.page, p.id, state.playerPassword);
        await expect(session.page.getByText(course.name)).toBeVisible();
        await session.page.getByRole('link', { name: 'Spiel beitreten' }).first().click();
        await completePregame(session.page, p.name);
        players.push(session);
    }

    await startGame(players);
    for (const { page: playerPage } of players) {
        await startKonjunkturphase(playerPage);
    }

    const turns = await playKonjunkturphase(players);
    console.log(`Konjunkturphase 1 took ${turns} turns`);

    // the second Konjunkturphase starts for everybody
    for (const { page: playerPage } of players) {
        await startKonjunkturphase(playerPage);
    }

    await test.step('a player cannot open the game as another player (403)', async () => {
        const [first, second] = players;
        await first.page.goto(second.page.url());
        await expect(first.page.getByRole('heading', { name: 'Du hast keine Berechtigung, diese Seite zu sehen.' })).toBeVisible();
    });

    await test.step('the admin (teacher) is still logged in after the players played', async () => {
        await page.goto('/admin/games');
        await expect(page).not.toHaveURL(/\/admin\/login/);
    });

    await test.step('admin exports the event log of the game as JSON', async () => {
        await searchTable(page, '/admin/games', course.name);
        const downloadPromise = page.waitForEvent('download');
        await page.locator('.fi-ta-row').first().getByRole('button', { name: 'Export' }).click();
        const download = await downloadPromise;
        expect(download.suggestedFilename()).toMatch(/\.json$/);

        const events = JSON.parse(readFileSync(await download.path(), 'utf8')) as { event: string }[];
        expect(Array.isArray(events)).toBe(true);
        const names = events.map((e) => e.event);
        expect(names).toContain('GameWasStarted');
        // internal player ids are replaced by the SoSciSurvey IDs
        const json = JSON.stringify(events);
        for (const p of course.players) {
            expect(json).toContain(p.id);
        }
    });
});
