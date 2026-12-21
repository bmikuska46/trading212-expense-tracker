package httpserver

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"budget-tracking/backend/internal/database/dbgen"
	"budget-tracking/backend/internal/imports"
	"budget-tracking/backend/internal/rates"
)

func (app *testApp) accountNamed(cookie *http.Cookie, id int64) accountView {
	app.t.Helper()
	views := decode[map[string][]accountView](app.t, app.expect(http.StatusOK, "GET", "/api/accounts", nil, cookie))
	for _, view := range views["accounts"] {
		if view.ID == id {
			return view
		}
	}
	app.t.Fatalf("account %d is not listed", id)
	return accountView{}
}

func TestEnteredBalanceFollowsLaterActivityOnly(t *testing.T) {
	now := localTime("2026-09-15", 10, 0)
	app := newTestApp(t, Options{Now: func() time.Time { return now }})
	cookie := app.setup()
	account := decode[accountView](t, app.expect(http.StatusCreated, "POST", "/api/accounts",
		map[string]string{"name": "Checking", "currency": "EUR", "balance": "1000"}, cookie))
	if account.Balance != "1000.00" || account.BalanceEURCents != 100000 || account.BalanceSetOn == nil || *account.BalanceSetOn != "2026-09-15" {
		t.Fatalf("created account: %+v", account)
	}
	expense := func(date, amount string) {
		app.transaction(cookie, map[string]any{"accountId": account.ID, "date": date, "kind": "expense", "amount": amount})
	}
	balance := func(want string) {
		t.Helper()
		if got := app.accountNamed(cookie, account.ID).Balance; got != want {
			t.Fatalf("balance: got %s, want %s", got, want)
		}
	}
	overview := func(month, balance, change string) {
		t.Helper()
		view := app.dashboard(cookie, "?month="+month)
		if got := view.Accounts[0]; got.Balance != balance || got.Change != change {
			t.Fatalf("%s overview: got %s and %s, want %s and %s", month, got.Balance, got.Change, balance, change)
		}
	}

	expense("2026-09-15", "10")
	balance("990.00")
	expense("2026-08-20", "200")
	expense("2026-09-01", "50")
	balance("990.00")
	overview("2026-09", "990.00", "-60.00")
	overview("2026-08", "1050.00", "-200.00")
	overview("2026-07", "1250.00", "0.00")

	path := fmt.Sprintf("/api/accounts/%d/balance", account.ID)
	for range 2 {
		view := decode[accountView](t, app.expect(http.StatusOK, "PUT", path, map[string]string{"balance": "-25.50"}, cookie))
		if view.Balance != "-25.50" || view.BalanceEURCents != -2550 {
			t.Fatalf("adjusted account: %+v", view)
		}
	}
	if view := app.dashboard(cookie, "?month=2026-09"); view.SpendingEURCents != 6000 || view.IncomeEURCents != 0 {
		t.Fatalf("adjusting a balance changed the month: %+v", view)
	}
	app.expect(http.StatusUnprocessableEntity, "PUT", path, map[string]string{"balance": "lots"}, cookie)
	app.expect(http.StatusUnprocessableEntity, "PUT", path, map[string]string{"balance": ""}, cookie)
	app.expect(http.StatusNotFound, "PUT", "/api/accounts/999/balance", map[string]string{"balance": "1"}, cookie)
}

func TestForeignBalanceUsesLatestSavedRate(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()
	app := newTestApp(t, Options{Now: func() time.Time { return localTime("2026-09-15", 10, 0) }})
	pipeline := imports.New(app.store)
	pipeline.Now = app.options.Now
	pipeline.Rates = &rates.Client{URL: server.URL, HTTP: server.Client()}
	app.options.Imports = pipeline
	var err error
	if app.handler, err = New(app.store, filepath.Join(app.directory, "web"), app.options); err != nil {
		t.Fatal(err)
	}
	cookie := app.setup()
	entry := map[string]string{"name": "Koruna", "currency": "CZK", "balance": "2500"}
	app.expect(http.StatusUnprocessableEntity, "POST", "/api/accounts", entry, cookie)
	if err := app.store.Queries.SaveRate(context.Background(), dbgen.SaveRateParams{BaseCurrency: "EUR", QuoteCurrency: "CZK",
		PublicationDate: "2026-09-11", Rate: "25", ProviderPolicy: "test", FetchedAt: "2026-09-11T16:00:00Z"}); err != nil {
		t.Fatal(err)
	}
	account := decode[accountView](t, app.expect(http.StatusCreated, "POST", "/api/accounts", entry, cookie))
	if account.Balance != "2500.00" || account.BalanceEURCents != 10000 {
		t.Fatalf("foreign account: %+v", account)
	}
}

func TestCategoryLimits(t *testing.T) {
	app := newTestApp(t, Options{})
	cookie := app.setup()
	limits := func() map[string]int64 {
		found := map[string]int64{}
		for _, view := range decode[map[string][]entityView](t, app.expect(http.StatusOK, "GET", "/api/categories", nil, cookie))["categories"] {
			if view.MonthlyLimitCents != nil {
				found[view.Name] = *view.MonthlyLimitCents
			}
		}
		return found
	}
	limit := func(status int, id int64, value string) {
		t.Helper()
		app.expect(status, "PUT", fmt.Sprintf("/api/categories/%d/limit", id), map[string]string{"limit": value}, cookie)
	}
	food, eating := app.category(cookie, "Food"), app.category(cookie, "Eating")
	limit(http.StatusNoContent, eating, "400")
	limit(http.StatusUnprocessableEntity, eating, "0")
	limit(http.StatusUnprocessableEntity, eating, "-5")
	limit(http.StatusNotFound, 999, "10")
	uncategorized, err := app.store.Queries.GetUncategorizedCategory(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	limit(http.StatusConflict, uncategorized, "10")
	if got := limits(); len(got) != 1 || got["Eating"] != 40000 {
		t.Fatalf("saved limits: %v", got)
	}
	app.expect(http.StatusNoContent, "POST", fmt.Sprintf("/api/categories/%d/merge", eating), map[string]int64{"targetId": food}, cookie)
	if got := limits(); len(got) != 1 || got["Food"] != 40000 {
		t.Fatalf("limits after merge: %v", got)
	}
	limit(http.StatusNoContent, food, "")
	if got := limits(); len(got) != 0 {
		t.Fatalf("limits after removal: %v", got)
	}
}
