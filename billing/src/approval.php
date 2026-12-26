<?php
declare(strict_types=1);

// The page where a person says yes or no. The PIN is asked every time.
// The page is in Finnish, for the people who use it. The API is in English.

const MAX_WRONG_PINS = 5;
const LOCK_SECONDS = 60;

function pin_file(): string
{
    return getenv('BILLING_PIN_FILE') ?: dirname(__DIR__) . '/data/pin.hash';
}

function check_pin(PDO $db, string $pin): void
{
    if (!is_file(pin_file())) {
        throw new ApiError(409, 'no_pin', 'PIN-koodia ei ole vielä asetettu. Aja ensin omassa päätteessäsi "npm run pin".');
    }
    $attempts = $db->query('SELECT wrong, locked_until FROM pin_attempts')->fetch();
    $wait = $attempts['locked_until'] - time();
    if ($wait > 0) {
        throw new ApiError(429, 'locked', "Liian monta väärää PIN-koodia. Yritä uudelleen $wait sekunnin kuluttua.");
    }
    if (password_verify($pin, trim(file_get_contents(pin_file())))) {
        $db->exec('UPDATE pin_attempts SET wrong = 0');
        return;
    }
    $wrong = $attempts['wrong'] + 1;
    $lock = $wrong >= MAX_WRONG_PINS;
    $db->prepare('UPDATE pin_attempts SET wrong = ?, locked_until = ?')->execute([$lock ? 0 : $wrong, $lock ? time() + LOCK_SECONDS : 0]);
    throw new ApiError(403, 'wrong_pin', 'Väärä PIN-koodi. Mitään ei muutettu.');
}

function decide(PDO $db, int $id, string $pin, string $decision): void
{
    $status = ['approve' => 'approved', 'reject' => 'rejected'][$decision] ?? throw new ApiError(422, 'invalid', 'Valitse Hyväksy tai Hylkää.');
    check_pin($db, $pin);
    $update = $db->prepare("UPDATE proposals SET status = ?, decided_at = ? WHERE id = ? AND status = 'proposed'");
    $update->execute([$status, date('c'), $id]);
    if ($update->rowCount() !== 1) {
        throw new ApiError(409, 'decided', 'Tästä korjauksesta on jo päätetty.');
    }
}

function euros_fi(int $cents): string
{
    return number_format($cents / 100, 2, ',', ' ') . ' €';
}

function date_fi(string $date): string
{
    return (new DateTimeImmutable($date))->format('j.n.Y');
}

function show_approval_page(PDO $db, int $id, int $status = 200, string $error = ''): void
{
    $h = fn(mixed $text) => htmlspecialchars((string) $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $fix = get_proposal($db, $id);
    $invoice = $fix['invoice_number'] === null ? null : get_invoice($db, $fix['invoice_number']);
    $payment = $fix['payment_id'] === null ? null : find_payment($db, $fix['payment_id']);

    $title = match ($fix['type']) {
        'refund' => 'Palauta ' . euros_fi($fix['amount_cents']),
        'match_payment' => "Siirrä maksu laskulle {$fix['invoice_number']}",
        'send_reminder' => "Lähetä muistutus laskusta {$fix['invoice_number']}",
    };
    $rows = [];
    if ($invoice !== null) {
        $rows['Lasku'] = "{$invoice['number']}, " . euros_fi($invoice['amount_cents']);
        $rows['Eräpäivä'] = date_fi($invoice['due_on']);
        $rows['Asiakas'] = $invoice['customer'];
    }
    if ($payment !== null) {
        $rows['Maksu'] = euros_fi($payment['amount_cents']) . ", {$payment['payer_name']}, " . date_fi($payment['paid_on']);
        if ($payment['message'] !== '') {
            $rows['Maksajan viesti'] = $payment['message'];
        }
    }
    $rows['Clauden perustelu'] = $fix['reason'];
    $state = [
        'approved' => 'Hyväksytty. Claude voi nyt toteuttaa korjauksen.',
        'rejected' => 'Hylätty. Korjausta ei voi enää toteuttaa.',
        'applied' => 'Hyväksytty ja toteutettu.',
    ][$fix['status']] ?? null;

    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    require __DIR__ . '/approval-page.php';
}
