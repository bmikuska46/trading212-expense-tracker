package ledger

import "fmt"

// BalanceSQL sums an account's balance at the end of the day until, in a query
// that groups accounts a over transactions t. The column is amount_minor or
// eur_cents and until is a bound parameter. Activity counts forward from the
// opening date, and is taken back off for days before it.
func BalanceSQL(column, until string) string {
	opening := "opening_balance_minor"
	if column == "eur_cents" {
		opening = "opening_balance_eur_cents"
	}
	return fmt.Sprintf(`a.%s + coalesce(sum(CASE
        WHEN t.local_date >= a.opening_balance_date AND t.local_date <= %[2]s THEN t.%[3]s
        WHEN t.local_date < a.opening_balance_date AND t.local_date > %[2]s THEN -t.%[3]s END), 0)`, opening, until, column)
}
