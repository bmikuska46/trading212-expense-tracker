package tenants

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"budget-tracking/backend/internal/database"
)

// Backup copies the main database and the ledger of every other user into the
// new directory target, laid out like the data directory, and returns the
// number of ledgers. The app may keep running. The target appears only once
// every copy is complete and checked.
func Backup(ctx context.Context, mainPath, keyFile, target string) (count int, err error) {
	if _, err := os.Lstat(target); err == nil {
		return 0, errors.New("refusing to replace the existing backup " + target)
	} else if !errors.Is(err, os.ErrNotExist) {
		return 0, errors.New("cannot access " + target)
	}
	partial := target + ".partial"
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		return 0, errors.New("cannot create " + filepath.Dir(target))
	}
	if err := os.Mkdir(partial, 0700); errors.Is(err, os.ErrExist) {
		return 0, errors.New("another backup is writing " + partial + "; if none is running, delete it and try again")
	} else if err != nil {
		return 0, errors.New("cannot create " + partial)
	}
	defer func() {
		if err != nil {
			os.RemoveAll(partial)
		}
	}()

	mainCopy := filepath.Join(partial, filepath.Base(mainPath))
	if err := copyLedger(ctx, mainPath, keyFile, mainCopy); err != nil {
		return 0, err
	}
	// The copy says whose ledgers belong to it. The live database may have
	// gained a user since.
	store, err := database.Connect(ctx, mainCopy, keyFile)
	if err != nil {
		return 0, err
	}
	users, err := store.Queries.ListUsers(ctx)
	store.DB.Close()
	if err != nil {
		return 0, errors.New("cannot list users")
	}
	count = 1
	for _, user := range users {
		if user.ID == OwnerID {
			continue
		}
		copied := ledgerPath(mainCopy, user.ID)
		if err := os.MkdirAll(filepath.Dir(copied), 0700); err != nil {
			return 0, errors.New("cannot create " + filepath.Dir(copied))
		}
		if err := copyLedger(ctx, ledgerPath(mainPath, user.ID), keyFile, copied); err != nil {
			return 0, err
		}
		count++
	}
	if err := os.Rename(partial, target); err != nil {
		return 0, errors.New("cannot finish the backup " + target)
	}
	return count, nil
}

func copyLedger(ctx context.Context, path, keyFile, target string) error {
	store, err := database.Connect(ctx, path, keyFile)
	if err != nil {
		return err
	}
	defer store.DB.Close()
	return store.CopyTo(ctx, target)
}
