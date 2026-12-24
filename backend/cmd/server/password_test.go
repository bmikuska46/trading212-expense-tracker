package main

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"

	"budget-tracking/backend/internal/auth"
	"budget-tracking/backend/internal/database"
	"budget-tracking/backend/internal/database/dbgen"
	"budget-tracking/backend/internal/tenants"
)

const oldPassword = "synthetic-old-password"

// ownerStore has an owner and one more user, each with a session.
func ownerStore(t *testing.T) (*database.Store, int64) {
	t.Helper()
	store, ctx := testStore(t), context.Background()
	hash, err := auth.HashPassword(ctx, oldPassword)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Queries.CreateOwnerUser(ctx, dbgen.CreateOwnerUserParams{Email: "owner@example.test", PasswordHash: hash}); err != nil {
		t.Fatal(err)
	}
	member, err := store.Queries.CreateUser(ctx, dbgen.CreateUserParams{Email: "member@example.test", PasswordHash: hash})
	if err != nil {
		t.Fatal(err)
	}
	for index, user := range []int64{tenants.OwnerID, tenants.OwnerID, member.ID} {
		if err := store.Queries.CreateSession(ctx, dbgen.CreateSessionParams{TokenHash: bytes.Repeat([]byte{byte(index + 1)}, 32),
			UserID: user, CreatedAt: "2026-01-01T00:00:00Z", ExpiresAt: "2099-01-01T00:00:00Z"}); err != nil {
			t.Fatal(err)
		}
	}
	return store, member.ID
}

func answers(values ...string) func(string) (string, error) {
	return func(string) (string, error) {
		if len(values) == 0 {
			return "", errors.New("no more input")
		}
		value := values[0]
		values = values[1:]
		return value, nil
	}
}

func signsIn(t *testing.T, store *database.Store, user int64, password string) bool {
	t.Helper()
	row, err := store.Queries.GetUser(context.Background(), user)
	if err != nil {
		t.Fatal(err)
	}
	ok, err := auth.VerifyPassword(context.Background(), row.PasswordHash, password)
	if err != nil {
		t.Fatal(err)
	}
	return ok
}

func sessions(t *testing.T, store *database.Store, user int64) int {
	t.Helper()
	rows, err := store.Queries.ListUserSessions(context.Background(), dbgen.ListUserSessionsParams{UserID: user, Now: "2026-06-01T00:00:00Z"})
	if err != nil {
		t.Fatal(err)
	}
	return len(rows)
}

func TestSetOwnerPasswordReplacesItAndEndsOnlyOwnerSessions(t *testing.T) {
	store, member := ownerStore(t)
	const password = "nové heslo, dosť dlhé"
	email, err := setOwnerPassword(context.Background(), store, answers(password, password))
	if err != nil || email != "owner@example.test" {
		t.Fatalf("reset returned %q, %v", email, err)
	}
	if !signsIn(t, store, tenants.OwnerID, password) || signsIn(t, store, tenants.OwnerID, oldPassword) {
		t.Fatal("only the new password must sign the owner in")
	}
	if count := sessions(t, store, tenants.OwnerID); count != 0 {
		t.Fatalf("%d owner sessions survived the reset", count)
	}
	if !signsIn(t, store, member, oldPassword) || sessions(t, store, member) != 1 {
		t.Fatal("the reset must leave other users alone")
	}
}

func TestSetOwnerPasswordChangesNothingWhenRefused(t *testing.T) {
	for name, input := range map[string][]string{
		"too short":   {"short", "short"},
		"different":   {"synthetic-new-password", "synthetic-new-passwort"},
		"interrupted": {"synthetic-new-password"},
	} {
		t.Run(name, func(t *testing.T) {
			store, _ := ownerStore(t)
			_, err := setOwnerPassword(context.Background(), store, answers(input...))
			if err == nil {
				t.Fatal("the reset must be refused")
			}
			if strings.Contains(err.Error(), input[0]) {
				t.Fatal("the error repeats the password")
			}
			if !signsIn(t, store, tenants.OwnerID, oldPassword) || sessions(t, store, tenants.OwnerID) != 2 {
				t.Fatal("a refused reset must change nothing")
			}
		})
	}
}

func TestSetOwnerPasswordNeedsAnOwner(t *testing.T) {
	if _, err := setOwnerPassword(context.Background(), testStore(t), answers("synthetic-new-password", "synthetic-new-password")); err == nil {
		t.Fatal("an app that is not set up has no password to reset")
	}
}

func TestResetOwnerPasswordRefusesAPasswordArgument(t *testing.T) {
	err := resetOwnerPassword([]string{"synthetic-new-password"})
	if err == nil || !strings.Contains(err.Error(), "takes no arguments") || strings.Contains(err.Error(), "synthetic") {
		t.Fatalf("a password argument must be refused without repeating it: %v", err)
	}
}
