<?php
declare(strict_types=1);

// The page where a person says yes or no. The PIN is asked every time.

const MAX_WRONG_PINS = 5;
const LOCK_SECONDS = 60;

function pin_file(): string
{
    return getenv('BILLING_PIN_FILE') ?: dirname(__DIR__) . '/data/pin.hash';
}

function check_pin(PDO $db, string $pin): void
{
    if (!is_file(pin_file())) {
        throw new ApiError(409, 'no_pin', 'No PIN is set yet. Run "npm run pin" in your own terminal first.');
    }
    $attempts = $db->query('SELECT wrong, locked_until FROM pin_attempts')->fetch();
    $wait = $attempts['locked_until'] - time();
    if ($wait > 0) {
        throw new ApiError(429, 'locked', "Too many wrong PINs. Try again in $wait seconds.");
    }
    if (password_verify($pin, trim(file_get_contents(pin_file())))) {
        $db->exec('UPDATE pin_attempts SET wrong = 0');
        return;
    }
    $wrong = $attempts['wrong'] + 1;
    $lock = $wrong >= MAX_WRONG_PINS;
    $db->prepare('UPDATE pin_attempts SET wrong = ?, locked_until = ?')->execute([$lock ? 0 : $wrong, $lock ? time() + LOCK_SECONDS : 0]);
    throw new ApiError(403, 'wrong_pin', 'Wrong PIN. Nothing was changed.');
}

function decide(PDO $db, int $id, string $pin, string $decision): void
{
    $status = ['approve' => 'approved', 'reject' => 'rejected'][$decision] ?? throw new ApiError(422, 'invalid', 'Choose Approve or Reject.');
    check_pin($db, $pin);
    $update = $db->prepare("UPDATE proposals SET status = ?, decided_at = ? WHERE id = ? AND status = 'proposed'");
    $update->execute([$status, date('c'), $id]);
    if ($update->rowCount() !== 1) {
        throw new ApiError(409, 'decided', 'This fix has already been decided.');
    }
}

function show_approval_page(PDO $db, int $id, int $status = 200, string $error = ''): void
{
    $h = fn(mixed $text) => htmlspecialchars((string) $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $fix = get_proposal($db, $id);
    $invoice = $fix['invoice_number'] === null ? null : get_invoice($db, $fix['invoice_number']);
    $payment = $fix['payment_id'] === null ? null : find_payment($db, $fix['payment_id']);

    $title = match ($fix['type']) {
        'refund' => 'Refund ' . euros($fix['amount_cents']),
        'match_payment' => "Move a payment to invoice {$fix['invoice_number']}",
        'send_reminder' => "Send a reminder about invoice {$fix['invoice_number']}",
    };
    $rows = [];
    if ($invoice !== null) {
        $rows['Invoice'] = "{$invoice['number']}, " . euros($invoice['amount_cents']) . ", due {$invoice['due_on']}";
        $rows['Customer'] = $invoice['customer'];
    }
    if ($payment !== null) {
        $rows['Payment'] = euros($payment['amount_cents']) . " from {$payment['payer_name']}, {$payment['paid_on']}";
        if ($payment['message'] !== '') {
            $rows['Message on the payment'] = $payment['message'];
        }
    }
    $rows["Claude's reason"] = $fix['reason'];
    $state = [
        'approved' => 'Approved. Claude can now apply this fix.',
        'rejected' => 'Rejected. This fix can no longer be applied.',
        'applied' => 'Approved and applied.',
    ][$fix['status']] ?? null;

    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    require __DIR__ . '/approval-page.php';
}
