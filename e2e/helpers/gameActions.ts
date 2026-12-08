import { expect, test, type Locator, type Page } from '@playwright/test';
import { clickUntilGone, confirmFollowUpModals, notification } from './gameLoop';
import type { PlayerSession } from './player';
import { ownRerender, skipScenario } from './report';

export { skipScenario };

/**
 * Targeted game actions for the scenario test (05-game-actions.spec.ts).
 *
 * The game is random (Konjunkturphase, cards, prices), so an action may legitimately be impossible in a run,
 * e.g. no free slot in a category or no job the player qualifies for. Such a case is not a failure: the action
 * returns `false`, the reason given by the game is added as annotation "skipped scenario" to the report.
 * Everything that IS possible is checked strictly.
 */

/** closes an error notification and returns its message */
async function takeNotification(page: Page): Promise<string | null> {
    const n = notification(page);
    if (!(await n.isVisible())) {
        return null;
    }
    const message = (await n.locator('.notification__body').innerText()).trim();
    await clickUntilGone(n.getByRole('button', { name: 'Ok' }));
    return message;
}

/** closes all open (closable) modals */
export async function closeModals(page: Page): Promise<void> {
    await clickUntilGone(page.getByRole('button', { name: 'Modal schließen' }).first());
}

function banner(page: Page, text: string | RegExp): Locator {
    return page.locator('[role="status"]').filter({ hasText: text });
}

/** waits for the result of an action: one of the expected locators, or an error notification */
async function waitForOutcome(page: Page, ...expected: Locator[]): Promise<void> {
    let any = notification(page);
    for (const locator of expected) {
        any = any.or(locator);
    }
    await expect(any.first()).toBeVisible();
}

// ---------------------------------------------------------------------------------------------------------------------
// UI that is available any time (no Zeitstein)
// ---------------------------------------------------------------------------------------------------------------------

/** opens and closes the informational modals and all tabs of the money sheet */
export async function tourOfTheGameUi(session: PlayerSession): Promise<void> {
    const { page } = session;

    await test.step(`${session.label}: Konjunkturphase details`, async () => {
        await page.getByRole('button', { name: /^Konjunktur: / }).click();
        await expect(page.getByRole('heading', { name: 'Verfügbare Kompetenzbereiche' })).toBeVisible();
        await clickUntilGone(page.getByRole('button', { name: 'Schließen', exact: true }));
    });

    await test.step(`${session.label}: sidebar menu`, async () => {
        await page.getByRole('button', { name: 'Menü öffnen' }).click();
        await expect(page.getByRole('link', { name: 'Spielregeln' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Zurück zur Übersicht' })).toBeVisible();
        await clickUntilGone(page.getByRole('button', { name: 'Schließen', exact: true }));
    });

    await test.step(`${session.label}: Lebensziel`, async () => {
        await page.getByRole('button', { name: 'Dein Lebensziel' }).click();
        await expect(page.getByText('Dein Lebensziel:')).toBeVisible();
        await closeModals(page);
    });

    await test.step(`${session.label}: player list and event log`, async () => {
        const playerButton = page.getByTitle('Spielerübersicht öffnen/schließen').first();
        await playerButton.click();
        await expect(page.getByText('Lebensziel:').first()).toBeVisible();
        await playerButton.click();
        await expect(page.locator('#event-log-entries .event-log__entry').first()).toBeVisible();
    });

    await test.step(`${session.label}: money sheet, all tabs`, async () => {
        await page.getByTitle('Moneysheet öffnen').click();
        await page.getByRole('button', { name: 'Einnahmen bearbeiten' }).click();
        await page.getByRole('tab', { name: /Finanzanlagen und Vermögenswerte/ }).click();
        await page.getByRole('tab', { name: /Gehalt/ }).click();
        await expect(page.getByText(/regelmäßiges Einkommen|Job kündigen/).first()).toBeVisible();
        await page.getByRole('button', { name: 'Zurück zur Moneysheet Übersicht' }).click();

        await page.getByRole('button', { name: 'Ausgaben bearbeiten' }).click();
        await page.getByRole('tab', { name: /Kredite/ }).click();
        await expect(page.getByRole('button', { name: 'Kredit aufnehmen' }).last()).toBeVisible();
        await page.getByRole('tab', { name: /Versicherungen/ }).click();
        await expect(page.getByText('Haftpflichtversicherung')).toBeVisible();
        await page.getByRole('tab', { name: /Steuern und Abgaben/ }).click();
        await expect(page.locator('#steuernUndAbgaben')).toBeVisible();
        await page.getByRole('tab', { name: /Lebenshaltungskosten/ }).click();
        await expect(page.locator('#lebenshaltungskosten')).toBeVisible();
        await closeModals(page);
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// Investitionen
// ---------------------------------------------------------------------------------------------------------------------

async function openStocks(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Investitionen anschauen' }).click();
    await page.locator('button.card').filter({ hasText: 'Aktien' }).click();
    await expect(page.locator('.investitionen-type').first()).toBeVisible();
}

/** buys shares of the first stock, returns its name, or null if not possible */
export async function buyStocks(session: PlayerSession, amount: number): Promise<string | null> {
    const { page } = session;
    const name = 'Aktien kaufen';
    await openStocks(page);
    const stock = page.locator('.investitionen-type').first();
    const stockName = (await stock.locator('h4').innerText()).trim();
    await stock.getByRole('button', { name: 'kaufen', exact: true }).click();

    const rejected = await takeNotification(page);
    if (rejected) {
        await closeModals(page);
        return skipScenario(name, rejected) || null;
    }

    await page.locator('[id="buyInvestments.amount"]').fill(String(amount));
    await page.getByRole('button', { name: /^Aktien kaufen/ }).click();
    const success = banner(page, `Anteile von ${stockName} wurden erfolgreich gekauft`);
    const formError = page.locator('.form-error');
    await waitForOutcome(page, success, formError);

    const reason = (await takeNotification(page)) ?? ((await formError.isVisible()) ? await formError.innerText() : null);
    if (reason) {
        await closeModals(page);
        return skipScenario(name, reason) || null;
    }
    await expect(success).toBeVisible();
    return stockName;
}

export async function sellStocks(session: PlayerSession, stockName: string, amount: number): Promise<boolean> {
    const { page } = session;
    await openStocks(page);
    await page
        .locator('.investitionen-type')
        .filter({ has: page.getByRole('heading', { name: stockName, exact: true }) })
        .getByRole('button', { name: 'verkaufen', exact: true })
        .click();

    const rejected = await takeNotification(page);
    if (rejected) {
        await closeModals(page);
        return skipScenario('Aktien verkaufen', rejected);
    }

    await page.locator('[id="sellInvestments.amount"]').fill(String(amount));
    await page.getByRole('button', { name: /^Aktien verkaufen/ }).click();
    const success = banner(page, `Anteile von ${stockName} wurden erfolgreich verkauft`);
    await waitForOutcome(page, success);
    const reason = await takeNotification(page);
    if (reason) {
        await closeModals(page);
        return skipScenario('Aktien verkaufen', reason);
    }
    await expect(success).toBeVisible();
    return true;
}

/**
 * After a trade, every other player gets a mandatory modal to sell their shares (via websocket).
 * Until they answered, the acting player cannot end the turn.
 */
export async function otherPlayersMaySell(actor: PlayerSession, others: PlayerSession[]): Promise<void> {
    const endTurnButton = actor.page.getByRole('button', { name: 'Spielzug beenden' });
    await endTurnButton.click();
    await expect(notification(actor.page)).toContainText('Andere Spieler können noch Investitionen verkaufen');
    await takeNotification(actor.page);

    for (const other of others) {
        const sellModal = other.page.getByRole('alertdialog').filter({ hasText: 'Ich möchte nichts verkaufen' });
        await expect(sellModal, `${other.label} did not get the sell offer, is the websocket working?`).toBeVisible({
            timeout: 30_000,
        });
        await clickUntilGone(sellModal.getByRole('button', { name: 'Ich möchte nichts verkaufen' }));
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// other actions
// ---------------------------------------------------------------------------------------------------------------------

/** Weiterbildung quiz (costs a Zeitstein): pick the first answer, any result is fine */
export async function doWeiterbildung(session: PlayerSession): Promise<boolean> {
    const { page } = session;
    const button = page.locator('[wire\\:click="showWeiterbildung()"]');
    await button.click();
    const rejected = await takeNotification(page);
    if (rejected) {
        return skipScenario('Weiterbildung', rejected);
    }

    const answers = page.locator('input[name="weiterbildung"]');
    await expect(answers.first()).toBeAttached();
    expect(await answers.count()).toBeGreaterThan(1);
    // the modal cannot be closed before the quiz is answered
    await expect(page.getByRole('button', { name: 'Modal schließen' })).toHaveCount(0);

    await answers.first().check({ force: true });
    await page.getByRole('button', { name: 'Auswahl bestätigen' }).click();
    await expect(page.getByText(/Super, richtig gelöst!|Schade, das war nicht die richtige Antwort!/)).toBeVisible();
    await clickUntilGone(page.getByRole('button', { name: 'Weiter', exact: true }));
    return true;
}

function moneyIn(locator: Locator): Promise<number> {
    return locator.innerText().then((text) => {
        const match = text.replace(/\s/g, '').match(/-?[\d.]+,\d{2}/);
        if (!match) {
            throw new Error(`cannot parse money amount from "${text}"`);
        }
        return Number(match[0].replace(/\./g, '').replace(',', '.'));
    });
}

/** takes out a loan via the sidebar (validation errors included) and repays it via the money sheet */
export async function takeOutAndRepayLoan(session: PlayerSession): Promise<boolean> {
    const { page } = session;
    const name = 'Kredit aufnehmen und tilgen';
    await page.locator('.sidebar__actions').getByRole('button', { name: 'Kredit aufnehmen' }).click();
    const rejected = await takeNotification(page);
    if (rejected) {
        return skipScenario(name, rejected);
    }

    const amountInput = page.locator('#loanAmount');
    const submit = page.getByRole('button', { name: 'Kredit jetzt aufnehmen' });
    await expect(amountInput).toBeVisible();

    // server-side validation: more than the limit (0 or less is already blocked by the browser, min="1")
    const limit = await moneyIn(page.locator('strong', { hasText: 'Kreditlimit:' }).locator('xpath=..'));
    await amountInput.fill(String(Math.floor(limit) + 1000));
    await submit.click();
    await expect(page.getByText('Du kannst keinen Kredit aufnehmen, der höher ist als das Kreditlimit.')).toBeVisible();
    if (limit < 1) {
        await page.getByRole('button', { name: 'Abbrechen' }).click();
        await closeModals(page);
        return skipScenario(name, 'Kreditlimit is 0 (no salary and no assets)');
    }

    const amount = Math.min(1000, Math.floor(limit));
    await amountInput.fill(String(amount));
    await submit.click();
    await expect(banner(page, 'Du hast einen Kredit über')).toBeVisible();
    await closeModals(page);

    // repay via money sheet -> Ausgaben -> Kredite
    await page.getByTitle('Moneysheet öffnen').click();
    await page.getByRole('button', { name: 'Ausgaben bearbeiten' }).click();
    await page.getByRole('tab', { name: /Kredite/ }).click();
    await page.getByRole('button', { name: 'Kredit tilgen' }).first().click();
    await page.getByRole('button', { name: 'Kredit jetzt zurückzahlen' }).click();
    await expect(banner(page, 'Du hast deinen Kredit komplett zurückgezahlt.')).toBeVisible();
    await closeModals(page);
    return true;
}

/** concludes the first insurance and cancels it again (no Zeitstein) */
export async function concludeAndCancelInsurance(session: PlayerSession): Promise<boolean> {
    const { page } = session;
    const name = 'Versicherung abschließen und kündigen';
    await page.locator('.sidebar__actions').getByRole('button', { name: 'Versicherung abschließen' }).click();

    const insurance = page.locator('label.switch').first();
    const checkbox = insurance.locator('input[type="checkbox"]');
    await expect(insurance).toBeVisible();
    const insuranceName = (await insurance.locator('strong').innerText()).trim();
    const save = page.getByRole('button', { name: 'Änderungen speichern' });

    const toggleAndSave = async (expected: boolean, verb: string): Promise<string | null> => {
        await insurance.click();
        await expect(checkbox).toBeChecked({ checked: expected });
        await expect(save).toBeEnabled();
        // Livewire disables the submit button while the request runs, so wait for the response itself
        const saved = page.waitForResponse(
            (r) => r.url().includes('/livewire/update') && (r.request().postData() ?? '').includes('setInsurances'),
        );
        // the save broadcasts, the page re-renders once more via websocket: a toggle before that would be reset
        const rerendered = ownRerender(page);
        await save.click();
        expect((await saved).status()).toBe(200);
        await rerendered;
        const failure = banner(page, `nicht ${verb}`);
        if (await failure.isVisible()) {
            return failure.innerText();
        }
        await expect(checkbox).toBeChecked({ checked: expected });
        return null;
    };

    if (await checkbox.isChecked()) {
        await closeModals(page);
        return skipScenario(name, `${insuranceName} is already concluded`);
    }
    const concludeFailed = await toggleAndSave(true, 'abschließen');
    if (concludeFailed) {
        await closeModals(page);
        return skipScenario(name, concludeFailed);
    }
    const cancelFailed = await toggleAndSave(false, 'kündigen');
    expect(cancelFailed, `cancelling ${insuranceName} failed`).toBeNull();
    await closeModals(page);
    return true;
}

/** accepts the first possible job (costs a Zeitstein) and quits it again via "Mein Job" */
export async function acceptAndQuitJob(session: PlayerSession): Promise<boolean> {
    const { page } = session;
    const name = 'Job annehmen und kündigen';
    // opening the Jobbörse broadcasts, count the offers only after the own re-render
    const rerendered = ownRerender(page);
    await page.getByRole('button', { name: 'Jobangebote anschauen' }).click();
    await rerendered;
    const rejected = await takeNotification(page);
    if (rejected) {
        return skipScenario(name, rejected);
    }

    const offers = page.locator('button.card[title="Beruf annehmen, kostet einen Zeitstein"]');
    await expect(offers.first()).toBeVisible();
    const possible = page.locator('button.card[title="Beruf annehmen, kostet einen Zeitstein"]:not(.card--disabled)');
    if ((await possible.count()) === 0) {
        await closeModals(page);
        return skipScenario(name, `none of the ${await offers.count()} job offers is possible (requirements)`);
    }

    await possible.first().click();
    await expect(banner(page, 'Du hast jetzt einen Job.')).toBeVisible();
    await confirmFollowUpModals(page);

    const myJob = page.locator('.sidebar__actions').getByRole('button', { name: /Mein Job:/ });
    await expect(myJob).toBeVisible();
    await myJob.click();
    await page.getByRole('button', { name: 'Job kündigen' }).click();
    await expect(banner(page, 'Du hast deinen Job gekündigt.')).toBeVisible();
    await closeModals(page);
    await expect(myJob).toBeHidden();
    return true;
}

/**
 * Regression test for lost digits (35f99d92): a player types into a form while another player's action
 * re-renders the page via websocket. The typed value must survive the re-render.
 */
export async function typingSurvivesRerender(typist: PlayerSession, actor: PlayerSession, act: () => Promise<void>): Promise<void> {
    const { page } = typist;
    await page.getByTitle('Moneysheet öffnen').click();
    await page.getByRole('button', { name: 'Ausgaben bearbeiten' }).click();
    await page.getByRole('tab', { name: /Kredite/ }).click();
    await page.getByRole('button', { name: 'Kredit aufnehmen' }).last().click();

    const input = page.locator('#loanAmount');
    // the form is pre-filled with "0" (TakeOutALoanForm::$loanAmount), clear it like a user would
    await input.fill('');
    await input.pressSequentially('12');

    const eventLog = page.locator('#event-log-entries');
    const logBefore = await eventLog.innerText();
    await act();
    // the typist's page received the broadcast of the actor's action and re-rendered
    await expect
        .poll(() => eventLog.innerText(), { message: `${typist.label} did not receive ${actor.label}'s update` })
        .not.toBe(logBefore);

    await input.pressSequentially('34');
    await expect(input).toHaveValue('1234');
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    await closeModals(page);
}

