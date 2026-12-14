import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Helpers for the Filament admin panel (German UI, Filament 3).
 * Labels come from vendor/filament/* /resources/lang/de and app/app/Filament/Admin.
 */

export async function loginAdmin(page: Page, email: string, password: string): Promise<void> {
    await page.goto('/admin/login');
    await page.getByLabel('E-Mail-Adresse').fill(email);
    await page.getByLabel('Passwort').fill(password);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page, 'admin login failed, check the credentials and that 2FA is disabled').not.toHaveURL(/\/admin\/login/);
}

/** the currently open Filament modal */
export function openModal(page: Page): Locator {
    return page.locator('.fi-modal-window:visible');
}

/** name of the logged in admin, from the avatar in the user menu */
async function loggedInAdminName(page: Page): Promise<string> {
    const alt = await page.getByRole('img', { name: /^Avatar von / }).first().getAttribute('alt');
    const name = alt?.replace(/^Avatar von /, '').trim();
    if (!name) {
        throw new Error('cannot determine the name of the logged in admin');
    }
    return name;
}

/**
 * Creates a course and returns the URL of its view page.
 * The admin is set as teacher: an account that also has the Lehrperson role only sees its own courses.
 */
export async function createCourse(page: Page, name: string): Promise<string> {
    await page.goto('/admin/courses/create');
    await page.locator('[id="data.name"]').fill(name);
    await page.locator('[id="data.teacher_id"]').selectOption({ label: await loggedInAdminName(page) });
    await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/courses\/\d+$/);
    await expect(page.getByText(name).first()).toBeVisible();
    return page.url();
}

/** imports players via CSV on the course view page and waits until the queued import is processed */
export async function importPlayers(page: Page, courseUrl: string, csvPath: string, playerIds: string[]): Promise<void> {
    await page.goto(courseUrl);
    await page.getByRole('button', { name: 'Spieler:innen importieren' }).click();

    const modal = openModal(page);
    // the file goes to Livewire's temporary upload endpoint first, report its status if the mapping never shows
    const uploads: string[] = [];
    const onResponse = (r: import('@playwright/test').Response) => {
        if (r.url().includes('/livewire/upload-file')) {
            uploads.push(`${r.status()} ${r.statusText()}`);
        }
    };
    page.on('response', onResponse);
    // FilePond replaces the plain file input once it is initialised (after Filament fetched the existing files),
    // a file set on the plain input before that is silently dropped - so wait for FilePond's own input
    await modal.locator('input[type="file"].filepond--browser').setInputFiles(csvPath);
    // the column mapping appears once the file is uploaded (header is auto-mapped)
    await expect(modal.getByText('Spalten'))
        .toBeVisible({ timeout: 60_000 })
        .catch((error: Error) => {
            throw new Error(`the CSV upload did not finish, Livewire upload responses: ${uploads.join(', ') || 'none'}\n${error.message}`);
        });
    page.off('response', onResponse);
    await expect(modal.getByText('SoSciSurvey ID')).toBeVisible();
    await modal.getByRole('button', { name: 'Importieren', exact: true }).click();
    await expect(openModal(page)).toHaveCount(0);

    // the import runs on the queue worker, so reload the course page until all players are attached
    await expect
        .poll(
            async () => {
                await page.goto(courseUrl);
                let found = 0;
                for (const id of playerIds) {
                    found += (await page.getByText(id, { exact: true }).count()) > 0 ? 1 : 0;
                }
                return found;
            },
            {
                message: 'players did not show up after the import, is the queue worker running?',
                timeout: 120_000,
                intervals: [2_000, 5_000],
            },
        )
        .toBe(playerIds.length);
}

/** "Spiele erstellen" on the course view page (groups all players of the course) */
export async function createGamesForCourse(page: Page, courseUrl: string): Promise<void> {
    await page.goto(courseUrl);
    await page.getByRole('button', { name: 'Spiele erstellen' }).click();
    const modal = openModal(page);
    await expect(modal.getByText('Gruppengröße bevorzugen')).toBeVisible();
    await modal.getByRole('button', { name: 'Absenden' }).click();
    await expect(openModal(page)).toHaveCount(0);
}

/**
 * Opens a resource table with a search applied. Filament binds the search to the URL (`tableSearch`),
 * so this needs no waiting for the debounced search request.
 */
export async function searchTable(page: Page, listUrl: string, search: string): Promise<void> {
    await page.goto(`${listUrl}?tableSearch=${encodeURIComponent(search)}`);
    await expect(page.locator('.fi-ta-table, .fi-ta-empty-state').first()).toBeVisible();
}

/**
 * Deletes all rows of a resource table whose text matches the pattern, via the bulk action "Ausgewählte löschen".
 * Only rows matching the pattern are ticked, never "select all": the search is a fuzzy substring match
 * (and IDs are random), the pattern is the safety net that keeps real data untouched, also on production.
 * Returns the number of deleted rows.
 */
export async function bulkDeleteMatching(page: Page, listUrl: string, search: string, pattern: RegExp): Promise<number> {
    let deleted = 0;
    // one table page at a time, until no matching row is left
    for (let round = 0; round < 20; round++) {
        await searchTable(page, listUrl, search);
        const rows = page.locator('.fi-ta-row');
        let selected = 0;
        for (const row of await rows.all()) {
            if (pattern.test(await row.innerText())) {
                await row.locator('input[type="checkbox"]').check();
                selected++;
            }
        }
        if (selected === 0) {
            return deleted;
        }

        await page.getByRole('button', { name: 'Aktionen öffnen' }).click();
        await page.getByRole('button', { name: 'Ausgewählte löschen' }).click();
        await openModal(page).getByRole('button', { name: 'Ausgewählte löschen' }).click();
        await expect(page.getByText('Gelöscht').first()).toBeVisible();
        deleted += selected;
    }
    throw new Error(`still rows matching ${pattern} in ${listUrl} after 20 rounds of deleting`);
}

/** text of the newest database notification (bell in the top bar), reloads the page to get fresh ones */
export async function newestNotificationText(page: Page): Promise<string> {
    await page.goto('/admin');
    await page.getByRole('button', { name: 'Benachrichtigungen öffnen' }).click();
    const newest = openModal(page).locator('.fi-no-notification').first();
    await expect(newest).toBeVisible();
    return (await newest.innerText()).replace(/\s+/g, ' ');
}

/** polls the bell until the newest notification matches (e.g. a queued import has finished) */
export async function expectNewestNotification(page: Page, text: RegExp): Promise<void> {
    await expect
        .poll(() => newestNotificationText(page), {
            message: `no notification matching ${text}, is the queue worker running?`,
            timeout: 120_000,
            intervals: [2_000, 5_000],
        })
        .toMatch(text);
}
