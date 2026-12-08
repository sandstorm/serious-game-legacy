import { expect, type Locator, type Page } from '@playwright/test';
import type { PlayerSession } from './player';

/**
 * Plays the game by the simplest valid moves: each turn one action that costs a Zeitstein (preferably play a card),
 * then end the turn. The cards are random, so every step checks which buttons are actually available.
 */

const PHASE_OVER = /Die Konjunkturphase ".+" ist zu Ende\./;

function isDisabled(button: Locator): Promise<boolean> {
    // the game marks buttons with a CSS class only, they stay clickable and answer with an error notification
    return button.evaluate((el) => el.classList.contains('button--disabled') || (el as HTMLButtonElement).disabled);
}

function notification(page: Page): Locator {
    return page.locator('.notification[role="alertdialog"]');
}

/** fails with the message of an error notification instead of running into a timeout */
async function failOnNotification(session: PlayerSession, action: string): Promise<void> {
    const n = notification(session.page);
    if (await n.isVisible()) {
        const message = (await n.locator('.notification__body').innerText()).trim();
        throw new Error(`${session.label}: "${action}" was rejected: ${message}`);
    }
}

/** waits until the locator is gone, or an error notification shows up (which is then reported) */
async function waitUntilDone(session: PlayerSession, gone: Locator, action: string): Promise<void> {
    await expect
        .poll(
            async () => {
                if (await notification(session.page).isVisible()) {
                    return 'notification';
                }
                return (await gone.count()) === 0 ? 'done' : 'pending';
            },
            { message: `${session.label}: "${action}" did not finish`, timeout: 20_000 },
        )
        .not.toBe('pending');
    await failOnNotification(session, action);
}

/**
 * Clicks a button that closes itself (modal confirmations). Websocket broadcasts re-render the page at any time,
 * Livewire then replaces the button in the DOM and Playwright's click retries on a button that is already gone.
 * So: click (again) as long as the button is there, done once it disappeared.
 */
async function clickUntilGone(button: Locator): Promise<void> {
    await expect
        .poll(
            async () => {
                if (await button.isVisible()) {
                    await button.click({ timeout: 2_000 }).catch(() => undefined);
                }
                return button.count();
            },
            { message: 'the confirmation button did not disappear', timeout: 20_000, intervals: [500, 1_000] },
        )
        .toBe(0);
}

/**
 * Modals that may pop up after an action and only need to be confirmed (Ereignis, Minijob, sell stocks).
 * They are part of the Livewire response of the action, so once the action is done they are already
 * rendered: check without waiting (an optional modal must not show up as a failed step in the report).
 */
async function confirmFollowUpModals(page: Page): Promise<void> {
    const confirm = page
        .getByRole('button', { name: 'Akzeptieren' })
        .or(page.getByRole('button', { name: 'Ich möchte nichts verkaufen' }))
        .first();
    for (let i = 0; i < 5 && (await confirm.isVisible()); i++) {
        await clickUntilGone(confirm);
    }
}

async function closeCardModal(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Modal schließen' }).click();
    await expect(page.getByRole('button', { name: 'Karte spielen' })).toHaveCount(0);
}

/** opens the card piles one after another and plays the first card that the player can afford */
async function tryPlayCard(session: PlayerSession): Promise<boolean> {
    const { page } = session;
    const piles = page.locator('.card-pile:not(.card-pile--disabled) button[aria-label="Karte anzeigen"]');
    const count = await piles.count();
    for (let i = 0; i < count; i++) {
        await piles.nth(i).click();
        const play = page.getByRole('button', { name: 'Karte spielen' });
        await expect(play).toBeVisible();
        if (await isDisabled(play)) {
            await closeCardModal(page);
            continue;
        }
        await play.click();
        await waitUntilDone(session, play, 'Karte spielen');
        return true;
    }
    return false;
}

/** no card is affordable: skip one (costs a Zeitstein), then play or put back the next card */
async function trySkipCard(session: PlayerSession): Promise<boolean> {
    const { page } = session;
    const piles = page.locator('.card-pile:not(.card-pile--disabled) button[aria-label="Karte anzeigen"]');
    const count = await piles.count();
    for (let i = 0; i < count; i++) {
        await piles.nth(i).click();
        const skip = page.getByRole('button', { name: /Karte skippen/ });
        await expect(page.getByRole('button', { name: 'Karte spielen' })).toBeVisible();
        if ((await skip.count()) === 0 || (await isDisabled(skip))) {
            await closeCardModal(page);
            continue;
        }
        await skip.click();
        await failOnNotification(session, 'Karte skippen');

        // the next card of the pile is shown and has to be played or put back
        const play = page.getByRole('button', { name: 'Karte spielen' });
        const putBack = page.getByRole('button', { name: 'Karte zurücklegen' });
        await expect(page.getByText('Du hast eine Karte geskippt')).toBeVisible();
        if (await putBack.isVisible()) {
            await putBack.click();
        } else {
            await play.click();
        }
        await waitUntilDone(session, play, 'Karte nach Skippen spielen/zurücklegen');
        return true;
    }
    return false;
}

async function tryMinijob(session: PlayerSession): Promise<boolean> {
    const minijob = session.page.locator('[wire\\:click="doMinijob()"]');
    if ((await minijob.count()) === 0 || (await isDisabled(minijob))) {
        return false;
    }
    await minijob.click();
    // the Minijob result is shown in a modal (confirmed in confirmFollowUpModals)
    await expect(session.page.getByRole('button', { name: 'Akzeptieren' }).or(notification(session.page)).first()).toBeVisible();
    await failOnNotification(session, 'Minijob');
    return true;
}

export async function playTurn(session: PlayerSession): Promise<void> {
    const { page } = session;

    const itsYourTurn = page.getByRole('alertdialog').filter({ hasText: 'Du bist am Zug!' });
    if (await itsYourTurn.isVisible()) {
        await clickUntilGone(itsYourTurn.getByRole('button', { name: 'Ok' }));
    }

    // Without Zeitsteine left (or when the player has to sit out) the turn may be ended without an action.
    // If no action is possible for another reason, "Spielzug beenden" is rejected and the test fails with the
    // game's own message.
    const didAction = (await tryPlayCard(session)) || (await trySkipCard(session)) || (await tryMinijob(session));
    if (didAction) {
        await confirmFollowUpModals(page);
    }

    const endTurn = page.getByRole('button', { name: 'Spielzug beenden' });
    await endTurn.click();
    // the turn passed to the next player, or the Konjunkturphase is over
    await waitUntilDone(session, endTurn, 'Spielzug beenden');
}

type NextStep = { kind: 'turn'; session: PlayerSession } | { kind: 'phaseOver' };

/** waits until one player is on turn (updated via websocket) or the Konjunkturphase is over */
async function waitForNextStep(players: PlayerSession[]): Promise<NextStep> {
    let next: NextStep | undefined;
    await expect(async () => {
        for (const session of players) {
            if (await session.page.getByText(PHASE_OVER).isVisible()) {
                next = { kind: 'phaseOver' };
                return;
            }
        }
        for (const session of players) {
            const onTurn =
                (await session.page.getByRole('alertdialog').filter({ hasText: 'Du bist am Zug!' }).isVisible()) ||
                (await session.page.getByRole('button', { name: 'Spielzug beenden' }).isVisible());
            if (onTurn) {
                next = { kind: 'turn', session };
                return;
            }
        }
        throw new Error('no player is on turn, are the websocket updates (Reverb) working?');
    }).toPass({ timeout: 30_000, intervals: [500, 1_000] });
    return next!;
}

/** plays turns until all Zeitsteine are used up, returns the number of turns played */
export async function playUntilKonjunkturphaseIsOver(players: PlayerSession[], maxTurns = 60): Promise<number> {
    for (let turn = 0; turn < maxTurns; turn++) {
        const next = await waitForNextStep(players);
        if (next.kind === 'phaseOver') {
            for (const { page } of players) {
                await expect(page.getByText(PHASE_OVER)).toBeVisible({ timeout: 30_000 });
            }
            return turn;
        }
        await playTurn(next.session);
    }
    throw new Error(`the Konjunkturphase did not end after ${maxTurns} turns`);
}

/** "1.234,56 €" -> 1234.56 */
function parseGermanMoney(text: string): number {
    const match = text.replace(/\s/g, '').match(/-?[\d.]+,\d{2}/);
    if (!match) {
        throw new Error(`cannot parse money amount from "${text}"`);
    }
    return Number(match[0].replace(/\./g, '').replace(',', '.'));
}

/** "35 %" / "36,75 %" -> 35 / 36.75 */
function parseGermanPercent(text: string): number {
    const match = text.match(/([\d.,]+)\s*%/);
    if (!match) {
        throw new Error(`cannot parse percentage from "${text}"`);
    }
    return Number(match[1].replace(/\./g, '').replace(',', '.'));
}

async function grossIncome(page: Page): Promise<number> {
    const field = page.locator('.form-group').filter({ hasText: 'Dein Bruttojahreseinkommen' }).locator('.text--currency');
    return parseGermanMoney(await field.innerText());
}

async function saveExpense(page: Page, inputSelector: string, value: number, successText: string): Promise<void> {
    const input = page.locator(inputSelector);
    if (await input.isDisabled()) {
        // already filled in correctly (no change of the salary)
        return;
    }
    await input.fill(value.toFixed(2));
    await page.getByRole('button', { name: 'Änderungen speichern' }).click();
    await expect(page.getByText(successText), `the money sheet did not accept ${value.toFixed(2)}`).toBeVisible();
}

/** end of a Konjunkturphase for one player: fill in the money sheet correctly and mark as ready */
export async function completeKonjunkturphase(session: PlayerSession): Promise<void> {
    const { page } = session;
    await expect(page.getByText(PHASE_OVER)).toBeVisible();
    await page.getByRole('button', { name: 'Weiter' }).click();

    // taxes: 25 % of the gross income
    await expect(page.getByRole('tab', { name: /Steuern und Abgaben/ })).toBeVisible();
    const gross = await grossIncome(page);
    await saveExpense(
        page,
        '#steuernUndAbgaben',
        Math.round(gross * 25) / 100,
        'Deine Steuern und Abgaben sind erfolgreich eingetragen',
    );

    // living costs: x % of the gross income, but at least the minimum (both are shown in the text)
    await page.getByRole('tab', { name: /Lebenshaltungskosten/ }).click();
    const description = page.locator('form').filter({ has: page.locator('#lebenshaltungskosten') }).locator('p').first();
    await expect(description).toBeVisible();
    const strongs = description.locator('strong');
    const percent = parseGermanPercent(await strongs.nth(0).innerText());
    const minimum = parseGermanMoney(await strongs.nth(1).innerText());
    const livingCosts = Math.max(Math.round(gross * percent) / 100, minimum);
    await saveExpense(page, '#lebenshaltungskosten', livingCosts, 'Deine Lebenshaltungskosten sind erfolgreich eingetragen');

    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await failOnNotification(session, 'Money Sheet abschließen');

    // summary: a negative balance has to be resolved by filing for insolvency first
    const fileInsolvenz = page.getByRole('button', { name: 'Insolvenz anmelden' });
    const ready = page.getByRole('button', { name: 'Ich bin fertig' });
    await expect(fileInsolvenz.or(ready).first()).toBeVisible();
    if (await fileInsolvenz.isVisible()) {
        await fileInsolvenz.click();
        // information modal about the insolvency, closed with its only button
        await expect(page.getByText('Restschuldbefreiung')).toBeVisible();
        await page.locator('[wire\\:click="toggleShowInformationForFiledInsolvenzModal()"]').click();
    }
    await ready.click();
    await failOnNotification(session, 'Ich bin fertig');
    await expect(ready).toBeHidden();
}

/** plays one whole Konjunkturphase and checks that the next one starts for everybody */
export async function playKonjunkturphase(players: PlayerSession[]): Promise<number> {
    const turns = await playUntilKonjunkturphaseIsOver(players);
    for (const session of players) {
        await completeKonjunkturphase(session);
    }
    for (const { page } of players) {
        await expect(page.getByRole('heading', { name: 'Eine neue Konjunkturphase beginnt.' })).toBeVisible({
            timeout: 30_000,
        });
    }
    return turns;
}
