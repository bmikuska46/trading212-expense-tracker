package assistant

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"budget-tracking/backend/internal/database"
)

func TestEarliestSnapshotWithoutADateIsTheFirstOne(t *testing.T) {
	directory := t.TempDir()
	keyFile := filepath.Join(directory, "key")
	if err := os.WriteFile(keyFile, []byte(strings.Repeat("ab", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	store, err := database.Open(context.Background(), filepath.Join(directory, "budget.db"), keyFile)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.DB.Close() })
	for index, fetchedAt := range []string{"2026-01-05T08:00:00Z", "2026-09-05T08:00:00Z"} {
		_, err := store.DB.Exec(`INSERT INTO investing_snapshots (fetched_at, account_id, currency, total_value_minor,
			investments_value_minor, cost_basis_minor, unrealized_minor, realized_minor, cash_available_minor,
			cash_in_pies_minor, cash_reserved_minor) VALUES (?, 'account-1', 'EUR', ?, 0, 0, 0, 0, 0, 0, 0)`, fetchedAt, 1000*(index+1))
		if err != nil {
			t.Fatal(err)
		}
	}
	r := &run{ctx: context.Background(), db: store.DB, today: today}
	first, found, err := r.snapshotAt("", true)
	if err != nil || !found {
		t.Fatalf("earliest snapshot: %v %v", found, err)
	}
	if first.fetchedAt != "2026-01-05T08:00:00Z" || first.total != 1000 {
		t.Fatalf("earliest snapshot: %+v", first)
	}
	latest, found, err := r.snapshotAt("", false)
	if err != nil || !found || latest.fetchedAt != "2026-09-05T08:00:00Z" {
		t.Fatalf("latest snapshot: %+v %v %v", latest, found, err)
	}
}
