-- An account can start from the balance its owner reads at the bank.
-- opening_balance_minor is the balance at the start of opening_balance_date.
-- Activity from that day on is added to it, and earlier activity only
-- explains how the balance got there, so importing older statements later
-- does not move it. An empty date counts all activity from zero.
ALTER TABLE accounts DROP COLUMN opening_balance_minor;
ALTER TABLE accounts ADD COLUMN opening_balance_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN opening_balance_eur_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN opening_balance_date TEXT NOT NULL DEFAULT '';

ALTER TABLE categories ADD COLUMN monthly_limit_cents INTEGER CHECK (monthly_limit_cents IS NULL OR monthly_limit_cents > 0);
