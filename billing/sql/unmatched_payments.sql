-- Payments whose reference belongs to no invoice, with likely invoices.
--
-- LEFT JOIN keeps every payment even when no invoice fits. Where nothing
-- fitted, the invoice columns are NULL, so "i.id IS NULL" finds the strays.
-- The subquery then looks for unpaid invoices of exactly the same amount.
SELECT p.id                     AS payment_ids,
       p.payer_name             AS customer,
       p.net_cents              AS paid_cents,
       (SELECT GROUP_CONCAT(open.number)
        FROM invoices open
        WHERE open.amount_cents = p.net_cents
          AND NOT EXISTS (SELECT 1 FROM net_payments q
                          WHERE q.reference = open.reference AND q.net_cents > 0)
       )                        AS candidates
FROM net_payments p
LEFT JOIN invoices i ON i.reference = p.reference
WHERE i.id IS NULL
  AND p.net_cents > 0
ORDER BY p.id;
