import { test as setup } from '@playwright/test';
import { loginAdmin } from '../helpers/admin';
import { ADMIN_STATE, createRunState } from '../helpers/run';

setup('admin login and run state', async ({ page }) => {
    const email = process.env.E2E_ADMIN_EMAIL;
    const password = process.env.E2E_ADMIN_PASSWORD;
    if (!email || !password) {
        throw new Error('E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD are not set, start the tests with `mise e2e`');
    }

    // log in once and reuse the session, the Filament login is throttled
    await loginAdmin(page, email, password);
    await page.context().storageState({ path: ADMIN_STATE });

    const state = createRunState();
    console.log(`run ${state.runId}: courses "${state.teacherCourse.name}" and "${state.playerCourse.name}"`);
});
