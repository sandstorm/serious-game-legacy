import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Everything one test run creates is named after this prefix, so the cleanup can find it again
 * (also leftovers of earlier, aborted runs).
 */
export const E2E_PREFIX = 'e2e-';
export const E2E_COURSE_PREFIX = 'E2E ';

/** exact patterns of what the tests create, the cleanup deletes only rows matching these */
export const E2E_COURSE_PATTERN = /\bE2E \d{14} (Lehrkraft|Spieler)\b/;
export const E2E_PLAYER_PATTERN = /\be2e-\d{14}-[a-z]\d\b/;

const AUTH_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '.auth');
export const ADMIN_STATE = join(AUTH_DIR, 'admin.json');
const RUN_STATE = join(AUTH_DIR, 'run.json');

export type E2EPlayer = {
    /** SoSciSurvey ID, stored as email */
    id: string;
    name: string;
    canCreateGames: boolean;
};

export type RunState = {
    runId: string;
    /** generated per run, the players are created by the import */
    playerPassword: string;
    teacherCourse: E2ECourse;
    playerCourse: E2ECourse;
};

export type E2ECourse = {
    name: string;
    players: E2EPlayer[];
    /** URL of the course view page in the admin panel, set once the course is created */
    url?: string;
};

export function createRunState(): RunState {
    const runId = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    const player = (suffix: string, canCreateGames: boolean): E2EPlayer => ({
        id: `${E2E_PREFIX}${runId}-${suffix}`,
        name: `E2E ${suffix.toUpperCase()}`,
        canCreateGames,
    });

    const state: RunState = {
        runId,
        playerPassword: randomBytes(18).toString('base64url'),
        // "Spiele erstellen" groups ALL players of a course, so this course has exactly the two players of one game
        teacherCourse: {
            name: `${E2E_COURSE_PREFIX}${runId} Lehrkraft`,
            players: [player('t1', false), player('t2', false)],
        },
        // a game created by a player is assigned to the player's first course
        playerCourse: {
            name: `${E2E_COURSE_PREFIX}${runId} Spieler`,
            players: [player('p1', true)],
        },
    };

    mkdirSync(AUTH_DIR, { recursive: true });
    writeFileSync(RUN_STATE, JSON.stringify(state, null, 2), { mode: 0o600 });
    return state;
}

export function readRunState(): RunState {
    if (!existsSync(RUN_STATE)) {
        throw new Error(`${RUN_STATE} is missing, the setup project did not run`);
    }
    return JSON.parse(readFileSync(RUN_STATE, 'utf8')) as RunState;
}

export function updateRunState(update: (state: RunState) => void): RunState {
    const state = readRunState();
    update(state);
    writeFileSync(RUN_STATE, JSON.stringify(state, null, 2), { mode: 0o600 });
    return state;
}

/** CSV in the format of PlayerImporter: `;` separated, header auto-mapped to the import columns */
export function playersCsv(players: E2EPlayer[], password: string): string {
    const rows = players.map((p) => `${p.id};${password};${p.canCreateGames ? 'true' : 'false'}`);
    return ['SoSciSurveyId;password;can_create_games', ...rows].join('\n') + '\n';
}
