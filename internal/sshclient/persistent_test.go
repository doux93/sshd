package sshclient

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestPersistentCommandsRejectUntrustedIdentities(t *testing.T) {
	c := &Client{}
	for _, id := range []string{"", "terminal", strings.Repeat("a", 31), strings.Repeat("a", 33), strings.Repeat("A", 32), "a;touch /tmp/unsafe", "$(id)", "../../default"} {
		if _, err := c.PreparePersistent(context.Background(), id, true, 80, 24); err == nil {
			t.Fatalf("accepted %q", id)
		}
		if err := c.TerminatePersistent(context.Background(), id); err == nil {
			t.Fatalf("accepted kill %q", id)
		}
	}
	prefix, err := tmuxPrefix(strings.Repeat("a", 32))
	if err != nil || !strings.Contains(prefix, "-L sshx-") || !strings.Contains(prefix, "-f /dev/null") {
		t.Fatal(prefix, err)
	}
}

func TestTmuxTargetDuringShutdown(t *testing.T) {
	for _, tc := range []struct {
		name, second string
		code         int
		want         error
	}{
		{"gone", "no server running on /tmp/test", 1, ErrTmuxMissing},
		{"alive", "", 0, nil},
		{"ambiguous", "no current target", 1, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			err := checkTmuxTarget(context.Background(), func() ([]byte, int, error) {
				calls++
				if calls == 1 {
					return []byte("no current target\n"), 1, nil
				}
				return []byte(tc.second), tc.code, nil
			})
			if calls != 2 {
				t.Fatalf("probes: %d", calls)
			}
			if tc.name == "ambiguous" {
				if err == nil || errors.Is(err, ErrTmuxMissing) {
					t.Fatalf("treated uncertainty as definitive: %v", err)
				}
			} else if !errors.Is(err, tc.want) {
				t.Fatalf("unexpected result: %v", err)
			}
		})
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	calls := 0
	err := checkTmuxTarget(ctx, func() ([]byte, int, error) {
		calls++
		cancel()
		return []byte("no current target"), 1, nil
	})
	if calls != 1 || !errors.Is(err, context.Canceled) {
		t.Fatalf("cancellation: %d calls, %v", calls, err)
	}
}
