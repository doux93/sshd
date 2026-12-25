package store

import (
	"path/filepath"
	"testing"
)

func TestProxyRoute(t *testing.T) {
	for _, addr := range []string{"", "localhost:1080", "127.0.0.1:1", "[::1]:65535", "proxy.example:1080"} {
		if err := (ConnConfig{Proxy: addr}).ValidateProxy(); err != nil {
			t.Errorf("%q: %v", addr, err)
		}
	}
	for _, addr := range []string{"bad", ":1080", "127.0.0.1:0", "localhost:-1", "proxy:65536", "user:pass@host:1080", "socks5://localhost:80", "host name:80", "[bad]:99", "[::1]:http"} {
		for _, cfg := range []ConnConfig{{Proxy: addr}, {SavedProxy: addr}} {
			if err := cfg.ValidateProxy(); err == nil {
				t.Errorf("accepted %q", addr)
			}
		}
	}
	entry := &Node{ID: "entry", Kind: "connection", Config: ConnConfig{Proxy: "localhost:1080"}}
	target := &Node{ID: "target", Kind: "connection", Config: ConnConfig{JumpNodeID: entry.ID, SavedProxy: "localhost:2222"}}
	lookup := func(string) (*Node, error) { return entry, nil }
	if route, err := Route(target, lookup); err != nil || len(route) != 2 || route[1].Config.Proxy != "localhost:1080" {
		t.Fatalf("entry proxy lost: %v", err)
	}
	target.Config.SavedProxy = ""
	target.Config.Proxy = "localhost:1080"
	if _, err := Route(target, lookup); err == nil {
		t.Fatal("ambiguous legacy route accepted")
	}
}

func TestProxySwitchSurvivesRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")
	const addr = "127.0.0.1:1080"
	node := &Node{Kind: "connection", Name: "test", Config: ConnConfig{Proxy: addr}}
	open := func() *Store {
		st, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		return st
	}
	st := open()
	if err := st.CreateNode(node); err != nil {
		t.Fatal(err)
	}
	for _, want := range []ConnConfig{{Proxy: addr}, {SavedProxy: addr}, {Proxy: addr}} {
		node.Config = want
		if err := st.UpdateNode(node); err != nil {
			t.Fatal(err)
		}
		if err := st.Close(); err != nil {
			t.Fatal(err)
		}
		st = open()
		got, err := st.GetNode(node.ID)
		if err != nil || got.Config.Proxy != want.Proxy || got.Config.SavedProxy != want.SavedProxy {
			t.Fatalf("unexpected route after restart: %+v %v", got, err)
		}
	}
	st.Close()
}
