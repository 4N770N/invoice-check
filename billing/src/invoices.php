<?php
declare(strict_types=1);

const INVOICE_COLUMNS = 'i.number, c.name AS customer, i.reference, i.amount_cents, i.issued_on, i.due_on, i.installment_plan';

function list_invoices(PDO $db, string $limit): array
{
    $n = filter_var($limit, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 200]]);
    if ($n === false) {
        throw new ApiError(422, 'invalid', 'limit must be a whole number from 1 to 200.');
    }
    $query = $db->prepare('SELECT ' . INVOICE_COLUMNS . ' FROM invoices i JOIN customers c ON c.id = i.customer_id ORDER BY i.number LIMIT ?');
    $query->execute([$n]);
    return $query->fetchAll();
}

function get_invoice(PDO $db, int $number): array
{
    $query = $db->prepare('SELECT ' . INVOICE_COLUMNS . ' FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.number = ?');
    $query->execute([$number]);
    return $query->fetch() ?: throw new ApiError(404, 'not_found', "There is no invoice $number.");
}

function list_payments(PDO $db, ?string $reference): array
{
    $query = $db->prepare('SELECT * FROM net_payments WHERE :ref IS NULL OR reference = :ref ORDER BY id');
    $query->execute(['ref' => $reference]);
    return $query->fetchAll();
}
