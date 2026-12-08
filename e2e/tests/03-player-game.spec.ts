import { playKonjunkturphase } from '../helpers/gameLoop';
import { completePregame, expect, loginPlayer, startGame, startKonjunkturphase, test } from '../helpers/player';
import { readRunState } from '../helpers/run';

test('a player creates a game, shares the link and plays one Konjunkturphase with a guest', async ({ newPlayer }) => {
    const state = readRunState();
    const creator = state.playerCourse.players[0];
    expect(state.playerCourse.url, 'the course was not created, see 01-admin.spec.ts').toBeTruthy();

    const host = await newPlayer('host');
    await loginPlayer(host.page, creator.id, state.playerPassword);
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

    const players = [host, guest];
    await startGame(players);
    for (const { page } of players) {
        await startKonjunkturphase(page);
    }

    const turns = await playKonjunkturphase(players);
    console.log(`Konjunkturphase 1 took ${turns} turns`);

    for (const { page } of players) {
        await startKonjunkturphase(page);
    }
});
