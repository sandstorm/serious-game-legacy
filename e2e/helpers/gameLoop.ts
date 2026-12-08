import { expect, type Locator, type Page } from '@playwright/test';
import type { PlayerSession } from './player';
import { skipScenario } from './report';

/**
 * Plays the game by the simplest valid moves: each turn one action that costs a Zeitstein (preferably play a card),
 * then end the turn. The cards are random, so every step checks which buttons are actually available.
 */

export const PHASE_OVER = /Die Konjunkturphase ".+" ist zu Ende\./;

export function isDisabled(button: Locator): Promise<boolean> {
    // the game marks buttons with a CSS class only, they stay clickable and answer with an error notification
    return button.evaluate((el) => el.classList.contains('button--disabled') || (el as HTMLButtonElement).disabled);
}

export function notification(page: Page): Locator {
    return page.locator('.notification[role="alertdialog"]');
}

/** fails with the message of an error notification instead of running into a timeout */
export async function failOnNotification(session: PlayerSession, action: string): Promise<void> {
    const n = notification(session.page);
    if (await n.isVisible()) {
        const message = (await n.locator('.notification__body').innerText()).trim();
        throw new Error(`${session.label}: "${action}" was rejected: ${message}`);
    }
}

/** waits until the locator is gone, or an error notification shows up (which is then reported) */
export async function waitUntilDone(session: PlayerSession, gone: Locator, action: string): Promise<void> {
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
export async function clickUntilGone(button: Locator): Promise<void> {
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
export async function confirmFollowUpModals(page: Page): Promise<void> {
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

/** confirms the mandatory "Du bist am Zug!" modal, every turn action is rejected before that */
export async function startTurn(session: PlayerSession): Promise<void> {
    const itsYourTurn = session.page.getByRole('alertdialog').filter({ hasText: 'Du bist am Zug!' });
    if (await itsYourTurn.isVisible()) {
        await clickUntilGone(itsYourTurn.getByRole('button', { name: 'Ok' }));
    }
}

/**
 * Does one action that costs a Zeitstein: play a card, else skip one, else Minijob.
 * Returns false if nothing is possible (e.g. no Zeitsteine left).
 */
export async function doZeitsteinAction(session: PlayerSession): Promise<boolean> {
    const didAction = (await tryPlayCard(session)) || (await trySkipCard(session)) || (await tryMinijob(session));
    if (didAction) {
        await confirmFollowUpModals(session.page);
    }
    return didAction;
}

export async function endTurn(session: PlayerSession): Promise<void> {
    const endTurnButton = session.page.getByRole('button', { name: 'Spielzug beenden' });
    await endTurnButton.click();
    // the turn passed to the next player, or the Konjunkturphase is over
    await waitUntilDone(session, endTurnButton, 'Spielzug beenden');
}

export async function playTurn(session: PlayerSession): Promise<void> {
    await startTurn(session);
    // Without Zeitsteine left (or when the player has to sit out) the turn may be ended without an action.
    // If no action is possible for another reason, "Spielzug beenden" is rejected and the test fails with the
    // game's own message.
    await doZeitsteinAction(session);
    await endTurn(session);
}

export type NextStep = { kind: 'turn'; session: PlayerSession } | { kind: 'phaseOver' };

/** waits until one player is on turn (updated via websocket) or the Konjunkturphase is over */
export async function waitForNextStep(players: PlayerSession[]): Promise<NextStep> {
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
    await page.locator(inputSelector).fill(value.toFixed(2));
    await page.getByRole('button', { name: 'Änderungen speichern' }).click();
    await expect(page.getByText(successText), `the money sheet did not accept ${value.toFixed(2)}`).toBeVisible();
}

/** Configuration::MAX_NUMBER_OF_TRIES_PER_INPUT: the 2nd wrong entry is corrected by the game (with a fine) */
const MAX_NUMBER_OF_TRIES_PER_INPUT = 2;

/**
 * Error path of the money sheet: a wrong value is rejected; at the last try the game corrects the value itself,
 * deducts a fine and locks the field (the correct value is submitted now, it cannot be edited anymore).
 * Each try is judged by its own Livewire response, not by the page, which still shows the previous try's error.
 */
async function enterWrongValuesUntilFine(
    page: Page,
    inputSelector: string,
    livewireMethod: string,
    errorText: string,
    correct: number,
): Promise<void> {
    const input = page.locator(inputSelector);
    for (let attempt = 1; attempt <= MAX_NUMBER_OF_TRIES_PER_INPUT; attempt++) {
        await input.fill((correct + 111).toFixed(2));
        const response = page.waitForResponse(
            (r) => r.url().includes('/livewire/update') && (r.request().postData() ?? '').includes(livewireMethod),
        );
        await page.getByRole('button', { name: 'Änderungen speichern' }).click();
        const corrected = (await (await response).text()).includes('Wir haben den Wert f');

        await expect(page.getByText(errorText)).toBeVisible();
        if (corrected) {
            await expect(page.getByText(/Dir wurden .* abgezogen\. Wir haben den Wert für dich korrigiert\./)).toBeVisible();
            await expect(input, 'the corrected value is submitted, the field must be locked').toBeDisabled();
            return;
        }
    }
    throw new Error(`no correction and fine after ${MAX_NUMBER_OF_TRIES_PER_INPUT} wrong values in ${inputSelector}`);
}

/** clicks a button that calls a Livewire method and waits until its request is done */
async function clickAndSettle(page: Page, button: Locator, method: string): Promise<void> {
    const done = page.waitForResponse(
        (r) => r.url().includes('/livewire/update') && (r.request().postData() ?? '').includes(method),
    );
    await button.click();
    await done;
}

/**
 * Whether the game expects an entry in a money sheet field. A field can only be edited while the expected value
 * differs from the submitted one; the game marks such a tab with "Berechnung erforderlich". This marker is the
 * game's own state, unlike the input's disabled/readonly attributes which change while Livewire updates the page.
 */
async function requiresEntry(page: Page, tabName: RegExp): Promise<boolean> {
    const tab = page.getByRole('tab', { name: tabName });
    await expect(tab).toBeVisible();
    return (await tab.locator('.moneysheet__action-required').count()) > 0;
}

/** end of a Konjunkturphase for one player: fill in the money sheet correctly and mark as ready */
export async function completeKonjunkturphase(
    session: PlayerSession,
    options: { wrongValuesFirst?: boolean } = {},
): Promise<void> {
    const { page } = session;
    await expect(page.getByText(PHASE_OVER)).toBeVisible();
    await clickAndSettle(page, page.getByRole('button', { name: 'Weiter' }), 'showExpensesTab');
    // the taxes tab is rendered (with both tab markers)
    await expect(page.locator('#steuernUndAbgaben')).toBeVisible();

    const taxesRequired = await requiresEntry(page, /Steuern und Abgaben/);
    const livingCostsRequired = await requiresEntry(page, /Lebenshaltungskosten/);
    const gross = await grossIncome(page);
    let wrongValuesPending = options.wrongValuesFirst === true;

    // taxes: 25 % of the gross income
    if (taxesRequired) {
        const taxes = Math.round(gross * 25) / 100;
        if (wrongValuesPending) {
            await enterWrongValuesUntilFine(
                page,
                '#steuernUndAbgaben',
                'setSteuernUndAbgaben',
                'Du hast einen falschen Wert für die Steuern und Abgaben eingegeben.',
                taxes,
            );
            wrongValuesPending = false;
        } else {
            await saveExpense(page, '#steuernUndAbgaben', taxes, 'Deine Steuern und Abgaben sind erfolgreich eingetragen');
        }
    }

    // living costs: x % of the gross income, but at least the minimum (both are shown in the text)
    if (livingCostsRequired) {
        await clickAndSettle(page, page.getByRole('tab', { name: /Lebenshaltungskosten/ }), 'showExpensesTab');
        const description = page.locator('form').filter({ has: page.locator('#lebenshaltungskosten') }).locator('p').first();
        await expect(description).toBeVisible();
        const strongs = description.locator('strong');
        const percent = parseGermanPercent(await strongs.nth(0).innerText());
        const minimum = parseGermanMoney(await strongs.nth(1).innerText());
        const livingCosts = Math.max(Math.round(gross * percent) / 100, minimum);
        if (wrongValuesPending) {
            await enterWrongValuesUntilFine(
                page,
                '#lebenshaltungskosten',
                'setLebenshaltungskosten',
                'Du hast einen falschen Wert für die Lebenshaltungskosten eingegeben.',
                livingCosts,
            );
            wrongValuesPending = false;
        } else {
            await saveExpense(page, '#lebenshaltungskosten', livingCosts, 'Deine Lebenshaltungskosten sind erfolgreich eingetragen');
        }
    }

    if (wrongValuesPending) {
        skipScenario(
            'money sheet wrong values and fine',
            'the game expects no entry: taxes and living costs are already correct',
        );
    }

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

/** year end for all players, the next Konjunkturphase has to start for everybody */
export async function completeKonjunkturphaseForAll(
    players: PlayerSession[],
    options: { wrongValuesFirstFor?: PlayerSession } = {},
): Promise<void> {
    for (const [index, session] of players.entries()) {
        await completeKonjunkturphase(session, { wrongValuesFirst: session === options.wrongValuesFirstFor });
        if (index < players.length - 1) {
            // the others are not ready yet
            await expect(session.page.getByText('Warte, bis alle fertig sind')).toBeVisible();
        }
    }
    for (const { page } of players) {
        await expect(page.getByRole('heading', { name: 'Eine neue Konjunkturphase beginnt.' })).toBeVisible({
            timeout: 30_000,
        });
    }
}

/** plays one whole Konjunkturphase and checks that the next one starts for everybody */
export async function playKonjunkturphase(players: PlayerSession[]): Promise<number> {
    const turns = await playUntilKonjunkturphaseIsOver(players);
    await completeKonjunkturphaseForAll(players);
    return turns;
}
