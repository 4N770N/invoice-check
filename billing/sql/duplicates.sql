-- Invoices paid in full more than once.
--
-- JOIN puts each invoice next to its payments, one row per payment.
-- GROUP BY then folds those rows back into one row per invoice, so we can
-- count and sum them. HAVING filters the groups, where WHERE filters rows:
-- keep an invoice only if two or more payments each cover the whole amount.
-- (Two halves that add up to the invoice are fine and don't match.)
SELECT i.id                     AS invoice_id,
       i.number                 AS invoice_number,
       c.name                   AS customer,
       GROUP_CONCAT(p.id)       AS payment_ids,
       i.amount_cents           AS invoiced_cents,
       SUM(p.net_cents)         AS paid_cents
FROM invoices i
JOIN customers c    ON c.id = i.customer_id
JOIN net_payments p ON p.reference = i.reference
WHERE p.net_cents > 0
GROUP BY i.id
HAVING SUM(p.net_cents = i.amount_cents) >= 2
ORDER BY i.number;
