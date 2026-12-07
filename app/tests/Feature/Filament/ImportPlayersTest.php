<?php

declare(strict_types=1);

namespace Tests\Feature\Filament;

use App\Filament\Admin\Resources\CourseResource\Pages\ViewCourse;
use App\Models\Course;
use App\Models\Player;
use App\Models\User;
use Filament\Actions\ImportAction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;
use Tests\TestCase;

uses(RefreshDatabase::class);

beforeEach(function () {
    /** @var TestCase $this */
    $this->admin = User::factory()->create(['role_superadmin' => true])->fresh();
    $this->actingAs($this->admin);

    $this->course = Course::create(['name' => 'WG Rottweil', 'teacher_id' => $this->admin->id]);
});

it('imports players from a CSV file and attaches them to the course', function () {
    /** @var TestCase $this */
    $csv = "email;password;can_create_games\n"
        ."WGRWPV01;wgrwpv01;yes\n"
        ."WGRWPV02;wgrwpv02;yes\n"
        ."WGRWPV03;wgrwpv03;yes\n";

    Livewire::test(ViewCourse::class, ['record' => $this->course->getKey()])
        ->callAction(ImportAction::class, data: [
            'file' => UploadedFile::fake()->createWithContent('players.csv', $csv),
            'columnMap' => [
                'email' => 'email',
                'password' => 'password',
                'can_create_games' => 'can_create_games',
            ],
        ])
        ->assertHasNoActionErrors();

    expect(Player::whereIn('email', ['WGRWPV01', 'WGRWPV02', 'WGRWPV03'])->count())->toBe(3)
        ->and($this->course->fresh()?->players->pluck('email')->sort()->values()->all())
        ->toBe(['WGRWPV01', 'WGRWPV02', 'WGRWPV03']);
});
