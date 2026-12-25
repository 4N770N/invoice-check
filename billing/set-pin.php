<?php
declare(strict_types=1);
require __DIR__ . '/src/approval.php';

// Run this yourself, in your own terminal: npm run pin
// Claude should never be told the PIN.
echo 'Choose a PIN for approving fixes (at least 4 digits): ';
$pin = trim((string) fgets(STDIN));
if (!preg_match('/^\d{4,}$/', $pin)) {
    fwrite(STDERR, "Not saved: the PIN must be at least 4 digits, numbers only.\n");
    exit(1);
}
if (!is_dir(dirname(pin_file()))) {
    mkdir(dirname(pin_file()), 0777, true);
}
file_put_contents(pin_file(), password_hash($pin, PASSWORD_DEFAULT));
echo "\nPIN saved. Only a scrambled version of it is stored.\n";
