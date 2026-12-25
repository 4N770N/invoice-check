<?php
declare(strict_types=1);

// The data has a fixed "today", so the results don't change with the clock.
const DEMO_TODAY = '2026-12-28';

function db_path(): string
{
    return getenv('BILLING_DB') ?: dirname(__DIR__) . '/data/billing.db';
}

function db(): PDO
{
    $db = new PDO('sqlite:' . db_path());
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $db->exec('PRAGMA foreign_keys = ON');
    return $db;
}

// Finnish reference number: from the right, multiply the digits by 7, 3, 1,
// 7, 3, 1... The last digit brings the sum up to the next full ten.
function reference_number(string $base): string
{
    $sum = 0;
    foreach (str_split(strrev($base)) as $i => $digit) {
        $sum += (int) $digit * [7, 3, 1][$i % 3];
    }
    return $base . (10 - $sum % 10) % 10;
}
