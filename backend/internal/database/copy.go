package database

import (
	"context"
	"errors"
	"os"

	"github.com/mattn/go-sqlite3"
)

// CopyTo writes a consistent copy of the database to a new private file while
// other connections keep reading and writing, then checks the copy. The copy
// is encrypted with the same key. It never replaces an existing file.
func (s *Store) CopyTo(ctx context.Context, path string) error {
	// SQLite accepts an empty file, so this one sets the permissions.
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if errors.Is(err, os.ErrExist) {
		return errors.New("refusing to replace the existing file " + path)
	}
	if err != nil {
		return errors.New("cannot create " + path)
	}
	defer file.Close()
	if _, err := s.DB.ExecContext(ctx, "VACUUM INTO ?", path); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var sqliteErr sqlite3.Error
		if errors.As(err, &sqliteErr) && sqliteErr.Code == sqlite3.ErrFull {
			return errors.New("cannot copy the database; the disk is full")
		}
		return errors.New("cannot copy the database")
	}
	if err := checkCopy(ctx, path, s.KeyFile); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return errors.New("cannot save the database copy")
	}
	return nil
}

// checkCopy proves that the key opens the file, that no page was changed
// since it was encrypted, and that SQLite finds no damage.
func checkCopy(ctx context.Context, path, keyFile string) error {
	store, err := Connect(ctx, path, keyFile)
	if err != nil {
		return err
	}
	defer store.DB.Close()
	failed := errors.New("the database copy did not pass its integrity check")
	rows, err := store.DB.QueryContext(ctx, "PRAGMA cipher_integrity_check")
	if err != nil {
		return failed
	}
	damaged := rows.Next()
	if err := errors.Join(rows.Err(), rows.Close()); err != nil || damaged {
		return failed
	}
	var result string
	if err := store.DB.QueryRowContext(ctx, "PRAGMA integrity_check(1)").Scan(&result); err != nil || result != "ok" {
		return failed
	}
	return nil
}
