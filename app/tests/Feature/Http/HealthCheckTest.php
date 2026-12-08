<?php

declare(strict_types=1);

namespace Tests\Feature\Http;

use Illuminate\Database\ConnectionInterface;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

uses(RefreshDatabase::class);

beforeEach(function () {
    /** @var TestCase $this */
    // with debug mode, the /up route rethrows the exception of a failed health check instead of responding with 500
    config(['app.debug' => false]);
    $this->withExceptionHandling();
    $this->db = $this->app->make(ConnectionInterface::class);
});

function queueJobCreatedSecondsAgo(ConnectionInterface $db, int $seconds, ?int $availableInSeconds = null): void
{
    $db->table('jobs')->insert([
        'queue' => 'default',
        'payload' => '{}',
        'attempts' => 0,
        'available_at' => $availableInSeconds === null ? time() - $seconds : time() + $availableInSeconds,
        'created_at' => time() - $seconds,
    ]);
}

describe('health check /up', function () {
    it('is healthy if no jobs are queued', function () {
        /** @var TestCase $this */
        $this->get('/up')->assertOk();
    });

    it('is healthy if the queued jobs are recent', function () {
        /** @var TestCase $this */
        queueJobCreatedSecondsAgo($this->db, 60);

        $this->get('/up')->assertOk();
    });

    it('is healthy if an old job is delayed into the future, e.g. to retry it later', function () {
        /** @var TestCase $this */
        queueJobCreatedSecondsAgo($this->db, 60 * 60, availableInSeconds: 60);

        $this->get('/up')->assertOk();
    });

    it('is unhealthy if a job waits for more than 10 minutes, as then no queue worker is processing the jobs', function () {
        /** @var TestCase $this */
        queueJobCreatedSecondsAgo($this->db, 11 * 60);

        $this->get('/up')->assertServerError();
    });
});
