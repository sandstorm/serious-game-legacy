import {
    acceptAndQuitJob,
    buyStocks,
    concludeAndCancelInsurance,
    doWeiterbildung,
    otherPlayersMaySell,
    sellStocks,
    skipScenario,
    takeOutAndRepayLoan,
    tourOfTheGameUi,
    typingSurvivesRerender,
} from '../helpers/gameActions';
import {
    completeKonjunkturphaseForAll,
    doZeitsteinAction,
    endTurn,
    playUntilKonjunkturphaseIsOver,
    startTurn,
    waitForNextStep,
} from '../helpers/gameLoop';
import { expect, setUpPlayerCreatedGame, startKonjunkturphase, test, type PlayerSession } from '../helpers/player';
import { readRunState } from '../helpers/run';

/**
 * Plays scripted turns instead of random ones: each turn exercises specific features (investments and the
 * sell offer for the other player, Weiterbildung, loan, insurance, job, money sheet, typing during a re-render).
 * Turns that are impossible in this run's random game state are reported as "skipped scenario" annotations,
 * a filler action keeps the game going.
 */
test('scripted turns exercise the game features', async ({ newPlayer }) => {
    const state = readRunState();
    expect(state.playerCourse.url, 'the course was not created, see 01-admin.spec.ts').toBeTruthy();
    const { host, guest } = await setUpPlayerCreatedGame(newPlayer, state.playerCourse.players[0], state.playerPassword);
    const players = [host, guest];
    const otherOf = (session: PlayerSession) => (session === host ? guest : host);

    let boughtStock: { name: string; owner: PlayerSession } | null = null;
    const amountOfShares = 5;

    const fillerIfNeeded = async (session: PlayerSession, done: boolean) => {
        if (!done) {
            await doZeitsteinAction(session);
        }
    };

    const script: { name: string; turn: (current: PlayerSession, other: PlayerSession) => Promise<void> }[] = [
        {
            name: 'UI tour, buy stocks, sell offer for the other player',
            turn: async (current, other) => {
                await tourOfTheGameUi(other);
                await startTurn(current);
                await tourOfTheGameUi(current);
                const stock = await buyStocks(current, amountOfShares);
                if (stock) {
                    boughtStock = { name: stock, owner: current };
                    await otherPlayersMaySell(current, [other]);
                }
                await fillerIfNeeded(current, stock !== null);
                await endTurn(current);
            },
        },
        {
            name: 'insurance, Weiterbildung',
            turn: async (current) => {
                await startTurn(current);
                await concludeAndCancelInsurance(current);
                await fillerIfNeeded(current, await doWeiterbildung(current));
                await endTurn(current);
            },
        },
        {
            name: 'loan, sell stocks',
            turn: async (current, other) => {
                await startTurn(current);
                await takeOutAndRepayLoan(current);
                let sold = false;
                const stock = boughtStock as { name: string; owner: PlayerSession } | null;
                if (stock && stock.owner === current) {
                    sold = await sellStocks(current, stock.name, amountOfShares);
                    if (sold) {
                        await otherPlayersMaySell(current, [other]);
                    }
                } else {
                    skipScenario('Aktien verkaufen', 'the player on turn owns no stocks bought by this test');
                }
                await fillerIfNeeded(current, sold);
                await endTurn(current);
            },
        },
        {
            name: 'job',
            turn: async (current) => {
                await startTurn(current);
                await fillerIfNeeded(current, await acceptAndQuitJob(current));
                await endTurn(current);
            },
        },
        {
            name: 'typing while the other player acts',
            turn: async (current, other) => {
                await startTurn(current);
                await typingSurvivesRerender(other, current, async () => {
                    expect(await doZeitsteinAction(current), 'no action possible to trigger a re-render').toBe(true);
                });
                await endTurn(current);
            },
        },
    ];

    for (const [index, step] of script.entries()) {
        const next = await waitForNextStep(players);
        if (next.kind === 'phaseOver') {
            for (const remaining of script.slice(index)) {
                skipScenario(remaining.name, 'the Konjunkturphase ended before');
            }
            break;
        }
        await test.step(`turn ${index + 1} (${next.session.label}): ${step.name}`, () =>
            step.turn(next.session, otherOf(next.session)),
        );
    }

    await test.step('play the rest of the Konjunkturphase', () => playUntilKonjunkturphaseIsOver(players));
    await test.step('year end, the guest enters wrong values and gets fined', () =>
        completeKonjunkturphaseForAll(players, { wrongValuesFirstFor: guest }),
    );
    for (const { page } of players) {
        await startKonjunkturphase(page);
    }
});
