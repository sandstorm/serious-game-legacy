import { playKonjunkturphase } from '../helpers/gameLoop';
import { expect, setUpPlayerCreatedGame, startKonjunkturphase, test } from '../helpers/player';
import { readRunState } from '../helpers/run';

test('a player creates a game, shares the link and plays one Konjunkturphase with a guest', async ({ newPlayer }) => {
    const state = readRunState();
    expect(state.playerCourse.url, 'the course was not created, see 01-admin.spec.ts').toBeTruthy();

    const { host, guest } = await setUpPlayerCreatedGame(newPlayer, state.playerCourse.players[0], state.playerPassword);
    const players = [host, guest];

    const turns = await playKonjunkturphase(players);
    console.log(`Konjunkturphase 1 took ${turns} turns`);

    for (const { page } of players) {
        await startKonjunkturphase(page);
    }
});
