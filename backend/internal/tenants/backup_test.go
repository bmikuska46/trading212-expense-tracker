package tenants

import (
	"bytes"
	"context"
	"database/sql"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"budget-tracking/backend/internal/database"
	"budget-tracking/backend/internal/database/dbgen"
)

// twoLedgers is a data directory with the owner, one more user, and an
// account in each ledger named after its user.
func twoLedgers(t *testing.T) (main, member *database.Store) {
	t.Helper()
	ctx, directory := context.Background(), t.TempDir()
	keyFile := filepath.Join(directory, "key")
	if err := os.WriteFile(keyFile, []byte(strings.Repeat("ab", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	open := func(path string) *database.Store {
		store, err := database.Open(ctx, path, keyFile)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { store.DB.Close() })
		return store
	}
	main = open(filepath.Join(directory, "data", "budget.db"))
	if err := main.Queries.CreateOwnerUser(ctx, dbgen.CreateOwnerUserParams{Email: "owner@example.test", PasswordHash: "synthetic"}); err != nil {
		t.Fatal(err)
	}
	user, err := main.Queries.CreateUser(ctx, dbgen.CreateUserParams{Email: "member@example.test", PasswordHash: "synthetic"})
	if err != nil {
		t.Fatal(err)
	}
	member = open(ledgerPath(main.Path, user.ID))
	addAccount(t, main.DB, "Účet vlastníka")
	addAccount(t, member.DB, "Účet člena")
	return main, member
}

func addAccount(t *testing.T, db dbgen.DBTX, name string) {
	t.Helper()
	if _, err := dbgen.New(db).CreateAccount(context.Background(), dbgen.CreateAccountParams{Name: name, Currency: "EUR"}); err != nil {
		t.Fatal(err)
	}
}

func accountNames(t *testing.T, store *database.Store) string {
	t.Helper()
	var names sql.NullString
	if err := store.DB.QueryRow("SELECT group_concat(name, ', ') FROM (SELECT name FROM accounts ORDER BY id)").Scan(&names); err != nil {
		t.Fatal(err)
	}
	return names.String
}

func entries(t *testing.T, directory string) string {
	t.Helper()
	var found []string
	err := filepath.WalkDir(directory, func(path string, item fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := item.Info()
		if err != nil {
			return err
		}
		if info.Mode().Perm()&0077 != 0 {
			t.Errorf("%s is open to other users: %s", path, info.Mode())
		}
		if !item.IsDir() {
			relative, _ := filepath.Rel(directory, path)
			found = append(found, relative)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return strings.Join(found, " ")
}

func TestBackupRestoresEveryLedgerWhileTheAppWrites(t *testing.T) {
	ctx := context.Background()
	main, member := twoLedgers(t)
	// The app is in the middle of a write in both ledgers.
	for _, store := range []*database.Store{main, member} {
		tx, err := store.DB.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		addAccount(t, tx, "Unfinished")
	}

	target := filepath.Join(t.TempDir(), "backups", "first")
	count, err := Backup(ctx, main.Path, main.KeyFile, target)
	if err != nil || count != 2 {
		t.Fatalf("backed up %d ledgers: %v", count, err)
	}
	if got := entries(t, target); got != "budget.db users/2.db" {
		t.Fatalf("backup holds %q", got)
	}
	for _, name := range []string{"budget.db", "users/2.db"} {
		content, err := os.ReadFile(filepath.Join(target, name))
		if err != nil {
			t.Fatal(err)
		}
		for _, plain := range []string{"SQLite format 3", "CREATE TABLE", "example.test", "Účet"} {
			if bytes.Contains(content, []byte(plain)) {
				t.Fatalf("%s is not encrypted: found %q", name, plain)
			}
		}
	}

	restored := filepath.Join(t.TempDir(), "data")
	if err := os.CopyFS(restored, os.DirFS(target)); err != nil {
		t.Fatal(err)
	}
	store, err := database.Open(ctx, filepath.Join(restored, "budget.db"), main.KeyFile)
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()
	registry, err := New(ctx, store, func(_ context.Context, _ User, ledger *database.Store) (*Tenant, error) {
		return &Tenant{Store: ledger}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Open(ctx); err != nil {
		t.Fatal(err)
	}
	defer registry.Close()
	for id, want := range map[int64]string{OwnerID: "Účet vlastníka", 2: "Účet člena"} {
		tenant, ok := registry.Get(id)
		if !ok {
			t.Fatalf("user %d is missing after the restore", id)
		}
		if got := accountNames(t, tenant.Store); got != want {
			t.Fatalf("user %d has accounts %q after the restore, want %q", id, got, want)
		}
	}
}

func TestBackupNeverReplacesAnything(t *testing.T) {
	main, _ := twoLedgers(t)
	for _, existing := range []string{"backup", "backup.partial"} {
		parent := t.TempDir()
		kept := filepath.Join(parent, existing, "budget.db")
		if err := os.Mkdir(filepath.Dir(kept), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(kept, []byte("earlier backup"), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := Backup(context.Background(), main.Path, main.KeyFile, filepath.Join(parent, "backup")); err == nil {
			t.Fatalf("a backup ran over the existing %s", existing)
		}
		if content, err := os.ReadFile(kept); err != nil || string(content) != "earlier backup" {
			t.Fatalf("the existing %s changed to %q: %v", existing, content, err)
		}
	}
}

func TestFailedBackupLeavesNothingBehind(t *testing.T) {
	main, member := twoLedgers(t)
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	wrongKey := filepath.Join(t.TempDir(), "key")
	if err := os.WriteFile(wrongKey, []byte(strings.Repeat("cd", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	fails := func(name string, ctx context.Context, keyFile string) {
		t.Helper()
		parent := t.TempDir()
		if _, err := Backup(ctx, main.Path, keyFile, filepath.Join(parent, "backup")); err == nil {
			t.Fatalf("%s: the backup reported success", name)
		}
		if left, err := os.ReadDir(parent); err != nil || len(left) != 0 {
			t.Fatalf("%s: the backup left %v behind: %v", name, left, err)
		}
	}
	fails("interrupted", canceled, main.KeyFile)
	fails("wrong key", context.Background(), wrongKey)

	// Damage to an index does no harm, because the copy rebuilds it from its
	// table, so this damages the accounts themselves.
	var page, pageSize int
	if err := member.DB.QueryRow("SELECT rootpage FROM sqlite_master WHERE name = 'accounts'").Scan(&page); err != nil {
		t.Fatal(err)
	}
	if err := member.DB.QueryRow("PRAGMA page_size").Scan(&pageSize); err != nil {
		t.Fatal(err)
	}
	// Closing folds the write-ahead log into the file.
	if err := member.DB.Close(); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(member.Path)
	if err != nil {
		t.Fatal(err)
	}
	content[(page-1)*pageSize+pageSize/2] ^= 0xff
	if err := os.WriteFile(member.Path, content, 0600); err != nil {
		t.Fatal(err)
	}
	fails("damaged ledger", context.Background(), main.KeyFile)
	if err := database.Remove(member.Path); err != nil {
		t.Fatal(err)
	}
	fails("missing ledger", context.Background(), main.KeyFile)
}
