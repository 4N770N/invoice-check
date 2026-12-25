<?php
declare(strict_types=1);
foreach (['db', 'http', 'invoices', 'mismatches'] as $file) {
    require_once dirname(__DIR__) . "/src/$file.php";
}

try {
    $path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
    $route = $_SERVER['REQUEST_METHOD'] . ' ' . $path;
    $db = db();

    if ($route === 'GET /api/health') {
        send_json(200, ['ok' => true]);
    } elseif ($route === 'GET /api/invoices') {
        send_json(200, ['invoices' => list_invoices($db, (string) ($_GET['limit'] ?? '20'))]);
    } elseif (preg_match('#^GET /api/invoices/(\d{1,9})$#', $route, $m)) {
        $invoice = get_invoice($db, (int) $m[1]);
        send_json(200, ['invoice' => $invoice, 'payments' => list_payments($db, $invoice['reference'])]);
    } elseif ($route === 'GET /api/payments') {
        send_json(200, ['payments' => list_payments($db, isset($_GET['reference']) ? (string) $_GET['reference'] : null)]);
    } elseif ($route === 'GET /api/mismatches') {
        send_json(200, ['today' => DEMO_TODAY, 'mismatches' => find_mismatches($db)]);
    } else {
        throw new ApiError(404, 'not_found', 'There is nothing at this address.');
    }
} catch (ApiError $e) {
    send_json($e->status, ['error' => ['code' => $e->errorCode, 'message' => $e->getMessage()]]);
} catch (Throwable $e) {
    error_log((string) $e);
    send_json(500, ['error' => ['code' => 'internal', 'message' => 'Something went wrong in the invoicing system.']]);
}
