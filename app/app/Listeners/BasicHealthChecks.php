<?php

declare(strict_types=1);

namespace App\Listeners;

use Illuminate\Contracts\Redis\Connection as RedisConnection;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Foundation\Events\DiagnosingHealth;

final class BasicHealthChecks
{
    /**
     * A queued job (e.g. a Filament import) waiting longer than this means the queue worker is not running.
     */
    private const int MAX_JOB_WAITING_SECONDS = 10 * 60;

    /**
     * Create the event listener.
     */
    public function __construct(
        private readonly ConnectionInterface $dbConnection,
        private readonly RedisConnection $redisConnection
    ) {
    }

    /**
     * Handle the event.
     */
    public function handle(DiagnosingHealth $event): void
    {
        // Throws if connection failed
        $this->dbConnection->selectOne('SELECT 1');

        // Throws if connection failed
        $this->redisConnection->command('PING');

        $this->checkQueueIsProcessed();
    }

    private function checkQueueIsProcessed(): void
    {
        // available_at instead of created_at: delayed jobs (e.g. retries) are not waiting before they are available
        /** @var object{oldest: int|string|null}|null $result */
        $result = $this->dbConnection->selectOne('SELECT MIN(available_at) AS oldest FROM jobs');
        $oldestJobAvailableAt = $result?->oldest;
        if ($oldestJobAvailableAt === null) {
            return;
        }

        $waitingSeconds = time() - (int) $oldestJobAvailableAt;
        if ($waitingSeconds > self::MAX_JOB_WAITING_SECONDS) {
            throw new \RuntimeException(sprintf(
                'The oldest queued job waits for %d seconds - is the queue worker running?',
                $waitingSeconds
            ), 1796721304);
        }
    }
}
