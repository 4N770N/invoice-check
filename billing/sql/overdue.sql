-- Invoices past their due date with no payment at all.
--
-- The same LEFT JOIN idea the other way round: keep every invoice, and
-- "p.id IS NULL" means no payment was found for it.
SELECT i.id                     AS invoice_id,
       i.number                 AS invoice_number,
       c.name                   AS customer,
       i.amount_cents           AS invoiced_cents,
       0                        AS paid_cents
FROM invoices i
JOIN customers c         ON c.id = i.customer_id
LEFT JOIN net_payments p ON p.reference = i.reference AND p.net_cents > 0
WHERE p.id IS NULL
  AND i.due_on < :today
  AND i.installment_plan = 0
ORDER BY i.number;
