<?php

/*
|--------------------------------------------------------------------------
| Test Case
|--------------------------------------------------------------------------
|
| The closure you provide to your test functions is always bound to a specific PHPUnit test
| case class. By default, that class is "PHPUnit\Framework\TestCase". Of course, you may
| need to change it using the "pest()" function to bind a different classes or traits.
|
*/

use Domain\Definitions\Card\CardFinder;
use Domain\Definitions\Konjunkturphase\KonjunkturphaseFinder;

// The domain code (app/src) must not depend on Laravel, so its tests do not boot the Laravel application (see DomainTestCase).
pest()->extend(Tests\DomainTestCase::class)
    ->beforeEach(function () {
        CardFinder::initializeForTesting();
        KonjunkturphaseFinder::initializeForTesting();
    })
    ->in('Unit/CoreGameLogic', 'Unit/Definitions');

pest()->extend(Tests\TestCase::class)
    ->beforeEach(function () {
        // It is easier to debug broken tests if we disable exception handling
        // by default with the next line. To opt out from this, use $this->withExceptionHandling() in the testcase.
        $this->withoutExceptionHandling();
        // The docker container and the CI set CACHE_STORE=redis, which wins over phpunit.xml (even with force="true",
        // because Laravel reads $_SERVER first). Tests must not share state (e.g. rate limiter counters) via redis.
        config(['cache.default' => 'array']);
        // Same for QUEUE_CONNECTION=database from the docker container: queued jobs (e.g. Filament imports) must run
        // directly in the test, there is no queue worker for the test database.
        config(['queue.default' => 'sync']);
        CardFinder::initializeForTesting();
        KonjunkturphaseFinder::initializeForTesting();
    })
 // ->use(Illuminate\Foundation\Testing\RefreshDatabase::class)

    ->in('Feature', 'Unit/App', 'Unit/TestEnvironmentTest.php');

/*
|--------------------------------------------------------------------------
| Expectations
|--------------------------------------------------------------------------
|
| When you're writing tests, you often need to check that values meet certain conditions. The
| "expect()" function gives you access to a set of "expectations" methods that you can use
| to assert different things. Of course, you may extend the Expectation API at any time.
|
*/

expect()->extend('toBeOne', function () {
    return $this->toBe(1);
});

/*
|--------------------------------------------------------------------------
| Functions
|--------------------------------------------------------------------------
|
| While Pest is very powerful out-of-the-box, you may have some testing code specific to your
| project that you don't want to repeat in every file. Here you can also expose helpers as
| global functions to help you to reduce the number of lines of code in your test files.
|
*/

function something()
{
    // ..
}
