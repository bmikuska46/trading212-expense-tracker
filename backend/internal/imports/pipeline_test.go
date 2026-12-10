package imports

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"budget-tracking/backend/internal/database"
	"budget-tracking/backend/internal/database/dbgen"
	"budget-tracking/backend/internal/integrations"
)

func openPipeline(t *testing.T) (*Pipeline, int64) {
	t.Helper()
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
	account, err := store.Queries.CreateAccount(context.Background(), dbgen.CreateAccountParams{Name: "Bank", Currency: "EUR"})
	if err != nil {
		t.Fatal(err)
	}
	return New(store), account.ID
}

func rowStatuses(t *testing.T, p *Pipeline, batchID int64) []string {
	t.Helper()
	rows, err := p.store.Queries.ListStagingRows(context.Background(), dbgen.ListStagingRowsParams{BatchID: batchID, PageSize: 100})
	if err != nil {
		t.Fatal(err)
	}
	var statuses []string
	for _, row := range rows {
		statuses = append(statuses, row.Status)
	}
	return statuses
}

const generatedIDFile = "Date;Amount;Payee\n02.08.2026;-12,40;Exmaple Bistro\n"

func TestCorrectedRowKeepsTheIDOfItsRawRecord(t *testing.T) {
	ctx := context.Background()
	p, account := openPipeline(t)
	mapping := baseMapping()
	mapping.ExternalIDColumn = nil
	first, err := p.Stage(ctx, account, "august.csv", strings.NewReader(generatedIDFile), time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	if err := p.SetMapping(ctx, first, mapping, time.UTC); err != nil {
		t.Fatal(err)
	}
	if err := p.CorrectRow(ctx, first, 1, false, []string{"02.08.2026", "-12,40", "Example Bistro"}); err != nil {
		t.Fatal(err)
	}
	if err := p.Validate(ctx, first, time.UTC); err != nil {
		t.Fatal(err)
	}
	if err := p.CommitReviewed(ctx, first, time.UTC); err != nil {
		t.Fatal(err)
	}

	second, err := p.Stage(ctx, account, "august-again.csv", strings.NewReader(generatedIDFile), time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	if statuses := rowStatuses(t, p, second); len(statuses) != 1 || statuses[0] == RowValid {
		t.Fatalf("the same export again must not be a new transaction: %v", statuses)
	}
	if err := p.CommitReviewed(ctx, second, time.UTC); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := p.store.DB.QueryRow("SELECT count(*) FROM transactions WHERE deleted_at IS NULL").Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("transactions after importing the same export twice: %d", count)
	}
}

func TestCategorySuggestionsDoNotHoldTheImportLock(t *testing.T) {
	ctx := context.Background()
	p, account := openPipeline(t)
	var asked, lockedDuringAsk atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Store(true)
		if p.mu.TryLock() {
			p.mu.Unlock()
		} else {
			lockedDuringAsk.Store(true)
		}
		w.WriteHeader(http.StatusBadRequest)
	}))
	t.Cleanup(server.Close)
	p.TypeSafe = integrations.NewClient()
	p.TypeSafe.TypeSafe = server.URL
	if err := p.store.Queries.SaveIntegration(ctx, dbgen.SaveIntegrationParams{Provider: "typesafe",
		CredentialsJson: `{"apiKey":"key-1","categorize":true}`, Enabled: 1}); err != nil {
		t.Fatal(err)
	}
	mapping := baseMapping()
	mapping.ExternalIDColumn = nil
	batch, err := p.Stage(ctx, account, "august.csv", strings.NewReader(generatedIDFile), time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	if err := p.SetMapping(ctx, batch, mapping, time.UTC); err != nil {
		t.Fatal(err)
	}
	if err := p.CommitReviewed(ctx, batch, time.UTC); err != nil {
		t.Fatal(err)
	}
	if !asked.Load() {
		t.Fatal("the commit never asked for categories")
	}
	if lockedDuringAsk.Load() {
		t.Fatal("other imports were blocked while Jev was asked for categories")
	}
}
