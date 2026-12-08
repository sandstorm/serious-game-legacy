import { createGamesForCourse, searchTable } from '../helpers/admin';
import { playKonjunkturphase } from '../helpers/gameLoop';
import { completePregame, expect, loginPlayer, startGame, startKonjunkturphase, test } from '../helpers/player';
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
    const players = [];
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
});
