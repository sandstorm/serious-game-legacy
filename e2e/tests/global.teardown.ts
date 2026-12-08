import { test as teardown } from '@playwright/test';
import { bulkDeleteMatching, loginAdmin } from '../helpers/admin';
import { E2E_COURSE_PATTERN, E2E_COURSE_PREFIX, E2E_PLAYER_PATTERN, E2E_PREFIX } from '../helpers/run';

/**
 * Deletes everything the tests created, through the admin UI (this also tests the delete actions).
 * Matches by prefix, so leftovers of earlier, aborted runs are removed as well.
 */
teardown('delete e2e games, players and courses', async ({ page }) => {
    // own login: the session of the setup project may not exist if the setup failed
    await loginAdmin(page, process.env.E2E_ADMIN_EMAIL ?? '', process.env.E2E_ADMIN_PASSWORD ?? '');

    // games first: deleting a course only detaches its games
    const games = await bulkDeleteMatching(page, '/admin/games', E2E_COURSE_PREFIX.trim(), E2E_COURSE_PATTERN);
    const players = await bulkDeleteMatching(page, '/admin/players', E2E_PREFIX, E2E_PLAYER_PATTERN);
    const courses = await bulkDeleteMatching(page, '/admin/courses', E2E_COURSE_PREFIX.trim(), E2E_COURSE_PATTERN);
    console.log(`deleted ${games} games, ${players} players, ${courses} courses`);
});
