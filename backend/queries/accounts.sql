-- name: ListAccounts :many
SELECT accounts.id, accounts.name, accounts.currency, accounts.integration_provider,
    accounts.external_account_id, accounts.archived, accounts.created_at, accounts.opening_balance_date,
    CAST(accounts.opening_balance_minor + coalesce(sum(CASE WHEN transactions.local_date >= accounts.opening_balance_date
        THEN transactions.amount_minor END), 0) AS INTEGER) AS balance_minor,
    CAST(accounts.opening_balance_eur_cents + coalesce(sum(CASE WHEN transactions.local_date >= accounts.opening_balance_date
        THEN transactions.eur_cents END), 0) AS INTEGER) AS balance_eur_cents,
    CAST(count(transactions.id) AS INTEGER) AS transaction_count
FROM accounts
LEFT JOIN transactions ON transactions.account_id = accounts.id AND transactions.deleted_at IS NULL
GROUP BY accounts.id
ORDER BY accounts.archived, accounts.name COLLATE NOCASE, accounts.id;

-- name: FindIntegrationAccount :one
SELECT * FROM accounts WHERE integration_provider = ? AND external_account_id = ?;

-- name: RenameAccount :exec
UPDATE accounts SET name = ? WHERE id = ?;

-- The balance given is the one after all activity so far, so activity already
-- recorded for the opening date and later is taken off it.
-- name: SetAccountBalance :execrows
UPDATE accounts SET opening_balance_date = sqlc.arg(today),
    opening_balance_minor = sqlc.arg(balance_minor) - (SELECT coalesce(sum(transactions.amount_minor), 0) FROM transactions
        WHERE transactions.account_id = accounts.id AND transactions.deleted_at IS NULL AND transactions.local_date >= sqlc.arg(today)),
    opening_balance_eur_cents = sqlc.arg(balance_eur_cents) - (SELECT coalesce(sum(transactions.eur_cents), 0) FROM transactions
        WHERE transactions.account_id = accounts.id AND transactions.deleted_at IS NULL AND transactions.local_date >= sqlc.arg(today))
WHERE accounts.id = sqlc.arg(id);

-- name: GetUncategorizedCategory :one
SELECT id FROM categories WHERE normalized_name = 'uncategorized';

-- name: ListRecentTransactions :many
SELECT transactions.id, transactions.account_id, accounts.name AS account_name, transactions.local_date,
    transactions.kind, transactions.amount_minor, transactions.currency, transactions.minor_unit,
    transactions.eur_cents, transactions.notes, transactions.review_status
FROM transactions JOIN accounts ON accounts.id = transactions.account_id
WHERE transactions.deleted_at IS NULL
ORDER BY transactions.local_date DESC, transactions.id DESC
LIMIT sqlc.arg(page_size);
