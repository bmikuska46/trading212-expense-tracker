package httpserver

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"budget-tracking/backend/internal/database/dbgen"
	"budget-tracking/backend/internal/ledger"
	"budget-tracking/backend/internal/rates"
)

type accountView struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Currency string `json:"currency"`
	Provider string `json:"provider"`
	Archived bool   `json:"archived"`
	// Balance adds tracked activity to the balance the owner last entered, or
	// to zero when there is none. It is not read from a bank or broker.
	Balance         string `json:"balance"`
	BalanceEURCents int64  `json:"balanceEurCents"`
	// BalanceSetOn is the date the owner last entered the balance.
	BalanceSetOn     *string `json:"balanceSetOn"`
	TransactionCount int64   `json:"transactionCount"`
	CreatedAt        string  `json:"createdAt"`
}

func decimal(minor int64, currency string) (string, error) {
	money, err := ledger.NewMoney(minor, currency)
	if err != nil {
		return "", err
	}
	return money.Decimal()
}

func (a *api) accountViews(ctx context.Context) ([]accountView, error) {
	rows, err := a.store.Queries.ListAccounts(ctx)
	if err != nil {
		return nil, err
	}
	views := make([]accountView, 0, len(rows))
	for _, row := range rows {
		balance, err := decimal(row.BalanceMinor, row.Currency)
		if err != nil {
			return nil, err
		}
		views = append(views, accountView{
			ID: row.ID, Name: row.Name, Currency: row.Currency, Provider: row.IntegrationProvider.String,
			Archived: row.Archived == 1, Balance: balance, BalanceEURCents: row.BalanceEurCents,
			BalanceSetOn:     nullText(sql.NullString{String: row.OpeningBalanceDate, Valid: row.OpeningBalanceDate != ""}),
			TransactionCount: row.TransactionCount, CreatedAt: row.CreatedAt,
		})
	}
	return views, nil
}

func (a *api) listAccounts(w http.ResponseWriter, r *http.Request, _ *session) {
	views, err := a.accountViews(r.Context())
	if err != nil {
		internalError(w, "list accounts")
		return
	}
	writeJSON(w, http.StatusOK, map[string][]accountView{"accounts": views})
}

// writeAccount responds with one account as the list shows it.
func (a *api) writeAccount(w http.ResponseWriter, r *http.Request, status int, id int64) {
	views, err := a.accountViews(r.Context())
	if err != nil {
		internalError(w, "load account")
		return
	}
	for _, view := range views {
		if view.ID == id {
			writeJSON(w, status, view)
			return
		}
	}
	writeError(w, http.StatusNotFound, "Account not found")
}

// enteredBalance parses a balance the owner typed and values it in EUR at
// the latest saved rate. A currency without one is looked up right away.
func (a *api) enteredBalance(ctx context.Context, value, currency string) (minor, eurCents int64, err error) {
	amount, err := ledger.ParseMoney(strings.TrimSpace(value), currency)
	if err != nil {
		return 0, 0, fieldError(map[string]string{"balance": "Enter an amount such as 1250.50"})
	}
	if currency == rates.Base || amount.Minor() == 0 {
		return amount.Minor(), amount.Minor(), nil
	}
	today := rates.LocalDate(a.now())
	latest := dbgen.RateAtOrBeforeParams{QuoteCurrency: currency, LocalDate: today}
	saved, err := a.store.Queries.RateAtOrBefore(ctx, latest)
	if errors.Is(err, sql.ErrNoRows) {
		if rates.EnsureHistorical(ctx, a.store.Queries, a.imports.Rates, today, currency, a.now()) == nil {
			saved, err = a.store.Queries.RateAtOrBefore(ctx, latest)
		}
	}
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, fieldError(map[string]string{"balance": "No " + currency + " exchange rate is available right now. Try again later."})
	}
	if err != nil {
		return 0, 0, err
	}
	rate, err := ledger.ParseRate(saved.Rate)
	if err != nil {
		return 0, 0, err
	}
	eurCents, err = ledger.EURCents(amount, rate)
	return amount.Minor(), eurCents, err
}

func (a *api) balanceParams(id, minor, eurCents int64, current *session) dbgen.SetAccountBalanceParams {
	return dbgen.SetAccountBalanceParams{ID: id, BalanceMinor: minor, BalanceEurCents: eurCents,
		Today: a.now().In(a.location(current)).Format(time.DateOnly)}
}

// createAccount adds an account by hand. A balance is optional. Without one
// the account counts its activity from zero.
func (a *api) createAccount(w http.ResponseWriter, r *http.Request, current *session) {
	var input struct {
		Name     string `json:"name"`
		Currency string `json:"currency"`
		Balance  string `json:"balance"`
	}
	if !decodeJSON(w, r, &input) {
		return
	}
	name := strings.TrimSpace(input.Name)
	currency := strings.ToUpper(strings.TrimSpace(input.Currency))
	fields := map[string]string{}
	if name == "" || utf8.RuneCountInString(name) > 100 || !utf8.ValidString(name) {
		fields["name"] = "Enter a name of up to 100 characters"
	}
	if _, err := ledger.MinorUnits(currency); err != nil {
		fields["currency"] = "Choose a currency from the list"
	}
	if len(fields) > 0 {
		writeFieldErrors(w, fields)
		return
	}
	hasBalance := strings.TrimSpace(input.Balance) != ""
	var minor, eurCents int64
	if hasBalance {
		var err error
		if minor, eurCents, err = a.enteredBalance(r.Context(), input.Balance, currency); err != nil {
			writeFailure(w, err, "read balance")
			return
		}
	}
	var id int64
	err := a.inTx(r.Context(), func(q txn) error {
		account, err := q.CreateAccount(r.Context(), dbgen.CreateAccountParams{Name: name, Currency: currency})
		id = account.ID
		if err != nil || !hasBalance {
			return err
		}
		_, err = q.SetAccountBalance(r.Context(), a.balanceParams(id, minor, eurCents, current))
		return err
	})
	if err != nil {
		internalError(w, "create account")
		return
	}
	a.writeAccount(w, r, http.StatusCreated, id)
}

// setAccountBalance makes an account's balance match the one its owner
// reads today. It adds no transaction, so income and spending stay as they are.
func (a *api) setAccountBalance(w http.ResponseWriter, r *http.Request, current *session) {
	id, ok := pathID(w, r, "Account")
	if !ok {
		return
	}
	var input struct {
		Balance string `json:"balance"`
	}
	if !decodeJSON(w, r, &input) {
		return
	}
	account, err := a.store.Queries.GetAccount(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, "Account not found")
		return
	}
	if err != nil {
		internalError(w, "load account")
		return
	}
	minor, eurCents, err := a.enteredBalance(r.Context(), input.Balance, account.Currency)
	if err != nil {
		writeFailure(w, err, "read balance")
		return
	}
	if _, err := a.store.Queries.SetAccountBalance(r.Context(), a.balanceParams(id, minor, eurCents, current)); err != nil {
		internalError(w, "save balance")
		return
	}
	a.writeAccount(w, r, http.StatusOK, id)
}
