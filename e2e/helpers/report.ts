import { test } from '@playwright/test';

/**
 * The game is random, so a scripted action may legitimately be impossible in a run. That is not a failure:
 * the reason is added as annotation "skipped scenario" to the HTML report (and printed).
 */
export function skipScenario(name: string, reason: string): false {
    test.info().annotations.push({ type: 'skipped scenario', description: `${name}: ${reason}` });
    console.log(`skipped scenario "${name}": ${reason}`);
    return false;
}

/** waits for the websocket re-render a broadcasting action triggers on the own page (if any within 5 s) */
export function ownRerender(page: import('@playwright/test').Page): Promise<unknown> {
    return page
        .waitForResponse((r) => r.url().includes('/livewire/update') && (r.request().postData() ?? '').includes('__dispatch'), {
            timeout: 5_000,
        })
        .catch(() => null);
}
