package sshclient

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshx/internal/session"
)

func TestTextEditing(t *testing.T) {
	c := openSSHSFTP(t)
	dst := filepath.Join(t.TempDir(), "配置 文件")
	original := "\ufeffhello\r\n"
	if err := os.WriteFile(dst, []byte(original), 0640); err != nil {
		t.Fatal(err)
	}
	file, err := c.ReadText(dst)
	if err != nil || file.Content != original {
		t.Fatal(file, err)
	}
	saved, err := c.SaveText(context.Background(), dst, file.Revision, "好\r\n", true)
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]os.FileMode{dst: 0640, saved.Backup: 0600} {
		if fi, err := os.Stat(name); err != nil || fi.Mode().Perm() != want {
			t.Fatal(name, fi, err)
		}
	}
	if prev, err := os.ReadFile(saved.Backup); err != nil || string(prev) != original {
		t.Fatal(prev, err)
	}
	if _, err := c.SaveText(context.Background(), dst, file.Revision, "stale", false); !errors.Is(err, session.ErrTextConflict) {
		t.Fatal(err)
	}
	if got, err := c.ReadText(dst); err != nil || got.Revision != saved.Revision || got.Content != "好\r\n" {
		t.Fatal(got, err)
	}
	if err := os.Symlink(dst, dst+".link"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.ReadText(dst + ".link"); !errors.Is(err, session.ErrNotText) {
		t.Fatal(err)
	}
	for _, bad := range []string{"a\r\nb\n", "\x00", "\xff", strings.Repeat("x", session.MaxTextBytes+1)} {
		if _, err := c.SaveText(context.Background(), dst, saved.Revision, bad, false); !errors.Is(err, session.ErrNotText) {
			t.Fatal(err)
		}
	}
	if err := os.Remove(dst); err != nil {
		t.Fatal(err)
	}
	if _, err := c.SaveText(context.Background(), dst, saved.Revision, "stale", false); !errors.Is(err, session.ErrTextConflict) {
		t.Fatal(err)
	}
}
