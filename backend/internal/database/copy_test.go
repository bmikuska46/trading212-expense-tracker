package database

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestCopyCheckFindsDamage(t *testing.T) {
	store, path, keyFile := testStore(t)
	ctx := context.Background()
	copied := filepath.Join(filepath.Dir(path), "copy.db")
	if err := store.CopyTo(ctx, copied); err != nil {
		t.Fatal(err)
	}
	if err := store.CopyTo(ctx, copied); err == nil {
		t.Fatal("a second copy replaced the first")
	}
	content, err := os.ReadFile(copied)
	if err != nil {
		t.Fatal(err)
	}
	// The middle of the file, so the key still opens it.
	content[len(content)/2] ^= 0xff
	if err := os.WriteFile(copied, content, 0600); err != nil {
		t.Fatal(err)
	}
	if err := checkCopy(ctx, copied, keyFile); err == nil {
		t.Fatal("a damaged copy passed the check")
	}
}
