<?php
declare(strict_types=1);

// Runs the four queries in billing/sql and gives their rows one shape.
function find_mismatches(PDO $db): array
{
    $queries = [
        'duplicate' => ['duplicates', []],
        'amount_difference' => ['amount_differences', []],
        'unmatched_payment' => ['unmatched_payments', []],
        'overdue' => ['overdue', ['today' => DEMO_TODAY]],
    ];
    $reminded = array_flip($db->query('SELECT invoice_id FROM reminders')->fetchAll(PDO::FETCH_COLUMN));
    $numbers = fn(mixed $list) => $list === null ? [] : array_map('intval', explode(',', (string) $list));

    $found = [];
    foreach ($queries as $kind => [$file, $values]) {
        $query = $db->prepare(file_get_contents(dirname(__DIR__) . "/sql/$file.sql"));
        $query->execute($values);
        foreach ($query as $row) {
            $invoiced = $row['invoiced_cents'] ?? null;
            $found[] = [
                'kind' => $kind,
                'invoice_number' => $row['invoice_number'] ?? null,
                'customer' => $row['customer'],
                'payment_ids' => $numbers($row['payment_ids'] ?? null),
                'invoiced_cents' => $invoiced,
                'paid_cents' => $row['paid_cents'],
                'difference_cents' => $invoiced === null ? null : $row['paid_cents'] - $invoiced,
                'reminder_sent' => isset($row['invoice_id'], $reminded[$row['invoice_id']]),
                'candidates' => $numbers($row['candidates'] ?? null),
            ];
        }
    }
    return $found;
}
