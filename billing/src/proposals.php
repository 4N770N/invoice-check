<?php
declare(strict_types=1);

// A proposal is a fix somebody suggested. Creating one changes no invoice or
// payment. apply_proposal() is the only code that does.

function invalid(string $message): ApiError
{
    return new ApiError(422, 'invalid', $message);
}

function euros(int $cents): string
{
    return number_format($cents / 100, 2, '.', ' ') . ' €';
}

function find_payment(PDO $db, int $id): array
{
    $query = $db->prepare('SELECT * FROM net_payments WHERE id = ?');
    $query->execute([$id]);
    return $query->fetch() ?: throw new ApiError(404, 'not_found', "There is no payment $id.");
}

function find_invoice(PDO $db, string $column, int|string $value): ?array
{
    $query = $db->prepare("SELECT * FROM invoices WHERE $column = ?"); // $column is never user input
    $query->execute([$value]);
    return $query->fetch() ?: null;
}

function paid_on_invoice(PDO $db, array $invoice): int
{
    return array_sum(array_column(list_payments($db, $invoice['reference']), 'net_cents'));
}

// What the data behind a proposal looks like right now. If this differs when
// the fix is applied, the person approved something that is no longer true.
function fingerprint(PDO $db, ?int $invoiceId, ?int $paymentId): string
{
    $invoice = $invoiceId === null ? null : find_invoice($db, 'id', $invoiceId);
    return hash('sha256', json_encode([
        $invoice,
        $invoice === null ? [] : list_payments($db, $invoice['reference']),
        $paymentId === null ? null : find_payment($db, $paymentId),
    ], JSON_THROW_ON_ERROR));
}

function create_proposal(PDO $db, array $input): array
{
    $type = $input['type'] ?? null;
    if (!in_array($type, ['refund', 'match_payment', 'send_reminder'], true)) {
        throw invalid('type must be refund, match_payment or send_reminder.');
    }
    $reason = is_string($input['reason'] ?? null) ? trim($input['reason']) : '';
    if ($reason === '' || preg_match_all("/./su", $reason) > 500) {
        throw invalid('reason is needed, at most 500 characters.');
    }
    $whole = function (string $field) use ($input, $type): int {
        $value = $input[$field] ?? null;
        return is_int($value) && $value > 0 ? $value : throw invalid("$type needs $field as a whole number above 0.");
    };

    $payment = $type === 'send_reminder' ? null : find_payment($db, $whole('payment_id'));
    $onInvoice = $payment === null ? null : find_invoice($db, 'reference', $payment['reference']);
    $named = $type === 'refund' && !isset($input['invoice_number']) ? null : $whole('invoice_number');
    $invoice = $named === null ? $onInvoice : (find_invoice($db, 'number', $named)
        ?? throw new ApiError(404, 'not_found', "There is no invoice $named."));
    $amount = null;

    if ($type === 'refund') {
        $amount = $whole('amount_cents');
        if ($named !== null && $invoice['id'] !== ($onInvoice['id'] ?? null)) {
            throw invalid("Payment {$payment['id']} doesn't belong to invoice $named.");
        }
        $extra = $invoice === null ? $payment['net_cents'] : paid_on_invoice($db, $invoice) - $invoice['amount_cents'];
        $most = max(0, min($payment['net_cents'], $extra));
        if ($amount > $most) {
            throw invalid('That is more than can be refunded. The most is ' . euros($most) . " ($most cents).");
        }
    } else {
        if ($onInvoice !== null) {
            throw invalid("Payment {$payment['id']} is already on invoice {$onInvoice['number']}.");
        }
        if (paid_on_invoice($db, $invoice) >= $invoice['amount_cents']) {
            throw invalid("Invoice {$invoice['number']} is already paid.");
        }
    }

    $invoiceId = $invoice['id'] ?? null;
    $paymentId = $payment['id'] ?? null;
    $db->prepare('INSERT INTO proposals (type, invoice_id, payment_id, amount_cents, reason, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        ->execute([$type, $invoiceId, $paymentId, $amount, $reason, fingerprint($db, $invoiceId, $paymentId), date('c')]);
    return get_proposal($db, (int) $db->lastInsertId());
}

function get_proposal(PDO $db, int $id): array
{
    $query = $db->prepare('SELECT p.id, p.type, i.number AS invoice_number, p.payment_id, p.amount_cents, p.reason, p.status, p.created_at, p.decided_at, p.applied_at
        FROM proposals p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.id = ?');
    $query->execute([$id]);
    $proposal = $query->fetch() ?: throw new ApiError(404, 'not_found', "There is no suggested fix $id.");
    return $proposal + ['approve_url' => 'http://' . ($_SERVER['HTTP_HOST'] ?? '127.0.0.1:8099') . "/approve/$id"];
}

function apply_proposal(PDO $db, int $id): array
{
    $proposal = get_proposal($db, $id);
    $db->beginTransaction();
    try {
        // Claiming it and checking the approval are one step, so two requests
        // at the same moment can't both apply it.
        $claim = $db->prepare("UPDATE proposals SET status = 'applied', applied_at = ? WHERE id = ? AND status = 'approved'");
        $claim->execute([date('c'), $id]);
        if ($claim->rowCount() !== 1) {
            throw match ($proposal['status']) {
                'applied' => new ApiError(409, 'already_applied', "Fix $id has already been applied."),
                'rejected' => new ApiError(403, 'not_approved', "Fix $id was rejected by a person."),
                default => new ApiError(403, 'not_approved', "Fix $id needs a person's approval first: {$proposal['approve_url']}"),
            };
        }
        $query = $db->prepare('SELECT * FROM proposals WHERE id = ?');
        $query->execute([$id]);
        $row = $query->fetch();
        if (!hash_equals($row['fingerprint'], fingerprint($db, $row['invoice_id'], $row['payment_id']))) {
            throw new ApiError(409, 'stale', "The invoice or its payments changed after fix $id was suggested. Suggest a new one.");
        }
        [$sql, $values] = match ($row['type']) {
            'refund' => ['INSERT INTO refunds (payment_id, amount_cents, proposal_id) VALUES (?, ?, ?)', [$row['payment_id'], $row['amount_cents'], $id]],
            'match_payment' => ['UPDATE payments SET reference = (SELECT reference FROM invoices WHERE id = ?) WHERE id = ?', [$row['invoice_id'], $row['payment_id']]],
            'send_reminder' => ['INSERT INTO reminders (invoice_id, proposal_id) VALUES (?, ?)', [$row['invoice_id'], $id]],
        };
        $db->prepare($sql)->execute($values);
        $db->commit();
    } catch (Throwable $e) {
        $db->rollBack();
        throw $e;
    }
    return get_proposal($db, $id);
}
