import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) {
    throw new Error('E2E_BASE_URL is not set, start the tests with `mise e2e [staging|production]`');
}

/**
 * The tests run against a deployed environment and share state (courses, players, games), so they run
 * strictly one after another and are never retried: a retry would run on top of a half-finished game.
 */
export default defineConfig({
    testDir: './tests',
    fullyParallel: false,
    workers: 1,
    retries: 0,
    // playing a whole Konjunkturphase with two players takes a while
    timeout: 10 * 60 * 1000,
    expect: { timeout: 20_000 },
    reporter: [['list'], ['html', { open: 'never' }]],
    use: {
        ...devices['Desktop Chrome'],
        baseURL,
        locale: 'de-DE',
        actionTimeout: 20_000,
        navigationTimeout: 30_000,
        trace: 'retain-on-failure',
        video: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'setup',
            testMatch: /global\.setup\.ts/,
            teardown: 'cleanup',
        },
        {
            // runs after all tests, also when they failed
            name: 'cleanup',
            testMatch: /global\.teardown\.ts/,
        },
        {
            name: 'e2e',
            testMatch: /\d+-.*\.spec\.ts/,
            dependencies: ['setup'],
        },
        {
            // several past bugs only showed in Safari / on small screens: play the player-created game on an iPad
            name: 'ipad-webkit',
            testMatch: /03-player-game\.spec\.ts/,
            dependencies: ['setup', 'e2e'],
            use: { ...devices['iPad (gen 7) landscape'] },
        },
    ],
});
