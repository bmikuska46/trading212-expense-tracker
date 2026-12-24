package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"budget-tracking/backend/internal/auth"
	"budget-tracking/backend/internal/config"
	"budget-tracking/backend/internal/database"
	"budget-tracking/backend/internal/database/dbgen"
	"budget-tracking/backend/internal/tenants"
	"golang.org/x/term"
)

// resetOwnerPassword sets a new owner password from the server's terminal.
// Nothing on the web can reach it, because the owner has no one else who
// could reset a forgotten password.
func resetOwnerPassword(args []string) error {
	// An argument would stay in the shell history and the process list.
	if len(args) > 0 {
		return errors.New("reset-owner-password takes no arguments and asks for the password itself")
	}
	if !term.IsTerminal(int(os.Stdin.Fd())) {
		return errors.New("reset-owner-password needs a terminal, so the password stays hidden; with Docker, use docker exec -it")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	store, err := database.Connect(ctx, cfg.DatabasePath, cfg.KeyFile)
	if err != nil {
		return err
	}
	defer store.DB.Close()
	email, err := setOwnerPassword(ctx, store, readHidden)
	if err != nil {
		return err
	}
	fmt.Printf("The password for %s is changed and every device is signed out.\n", email)
	return nil
}

// setOwnerPassword asks for the new password twice, saves it, and ends every
// session of the owner. It returns the email address the owner signs in with.
func setOwnerPassword(ctx context.Context, store *database.Store, read func(prompt string) (string, error)) (string, error) {
	owner, err := store.Queries.GetUser(ctx, tenants.OwnerID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errors.New("the app has no owner yet; open it in a browser to set it up")
	}
	if err != nil {
		return "", errors.New("cannot load the owner")
	}
	password, err := read("New password for " + owner.Email + ": ")
	if err != nil {
		return "", err
	}
	if problem := auth.PasswordProblem(password); problem != "" {
		return "", errors.New(problem)
	}
	repeated, err := read("Repeat the new password: ")
	if err != nil {
		return "", err
	}
	if password != repeated {
		return "", errors.New("the two passwords are different, so nothing was changed")
	}
	hash, err := auth.HashPassword(ctx, password)
	if err != nil {
		return "", errors.New("cannot hash the password")
	}
	tx, err := store.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", errors.New("cannot save the password")
	}
	defer tx.Rollback()
	queries := store.Queries.WithTx(tx)
	if err := queries.SetUserPassword(ctx, dbgen.SetUserPasswordParams{PasswordHash: hash, ID: owner.ID}); err != nil {
		return "", errors.New("cannot save the password")
	}
	if err := queries.DeleteUserSessions(ctx, dbgen.DeleteUserSessionsParams{UserID: owner.ID, Keep: []byte{}}); err != nil {
		return "", errors.New("cannot end the owner's sessions")
	}
	if err := tx.Commit(); err != nil {
		return "", errors.New("cannot save the password")
	}
	return owner.Email, nil
}

// readHidden reads a line from the terminal without showing it.
func readHidden(prompt string) (string, error) {
	fd := int(os.Stdin.Fd())
	state, err := term.GetState(fd)
	if err != nil {
		return "", errors.New("cannot read from the terminal")
	}
	// Ctrl-C at the prompt must not leave the terminal without echo.
	interrupted := make(chan os.Signal, 1)
	signal.Notify(interrupted, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(interrupted)
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-interrupted:
			term.Restore(fd, state)
			fmt.Println()
			os.Exit(130)
		case <-done:
		}
	}()
	fmt.Print(prompt)
	line, err := term.ReadPassword(fd)
	fmt.Println()
	if err != nil {
		return "", errors.New("cannot read the password")
	}
	return string(line), nil
}
