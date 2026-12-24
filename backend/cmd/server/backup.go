package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"budget-tracking/backend/internal/config"
	"budget-tracking/backend/internal/tenants"
)

// backup copies every user's ledger into a new directory. Without a name it
// makes one beside the database, the only place the Docker container keeps.
func backup(args []string) error {
	if len(args) > 1 {
		return errors.New("backup takes at most one argument, the new directory")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	target := filepath.Join(filepath.Dir(cfg.DatabasePath), "backups", time.Now().UTC().Format("20060102T150405Z"))
	if len(args) == 1 {
		target = args[0]
	}
	if target, err = filepath.Abs(target); err != nil {
		return errors.New("invalid backup directory")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	count, err := tenants.Backup(ctx, cfg.DatabasePath, cfg.KeyFile, target)
	if err != nil {
		return err
	}
	fmt.Printf("Saved and checked %d database(s) in %s\n", count, target)
	fmt.Println("The backup is encrypted and does not contain the key. Keep a copy of the key somewhere else.")
	return nil
}
