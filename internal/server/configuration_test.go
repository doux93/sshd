package server

import (
	"net/http/httptest"
	"strings"
	"testing"

	"sshx/internal/llm"
	"sshx/internal/store"
	"sshx/internal/vault"
)

func configRequest(s *Server, sid, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("X-Auth-Token", sid)
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	return w
}

func TestAISettingsDestinationAndRollback(t *testing.T) {
	s, sid := reviewPasswordServer(t)
	s.llm = llm.New()
	v := &failingVault{data: vault.Memory{}, fail: "unavailable"}
	s.vault = v
	post := func(body string, want int) {
		t.Helper()
		w := configRequest(s, sid, "POST", "/api/ai/config", body)
		if w.Code != want {
			t.Errorf("status %d want %d", w.Code, want)
		}
	}
	post(`{"provider":"openai","model":"a","apiKey":"test-only"}`, 200)
	post(`{"provider":"openai","model":"b"}`, 200)
	post(`{"provider":"anthropic","model":"x"}`, 400)
	post(`{"provider":"openai","baseURL":"http://localhost:8080","model":"x"}`, 400)
	post(`{"provider":"openai","baseURL":"http://localhost:8080","model":"x","apiKey":"unavailable"}`, 500)
	got := configRequest(s, sid, "GET", "/api/ai/config", "").Body.String()
	if !strings.Contains(got, `"model":"b"`) || !strings.Contains(got, `"hasKey":true`) || strings.Contains(got, "test-only") {
		t.Error("failure changed previous configuration or returned credentials")
	}
	post(`{"provider":"openai","model":" "}`, 400)
	post(`{"provider":"openai","model":"ok","baseURL":"http://user:pass@localhost:8080","apiKey":"dummy"}`, 400)
	post(`{"provider":"anthropic","model":"new","apiKey":"replacement"}`, 200)
	cfg, key, err := s.modelConfig()
	if err != nil || cfg.Provider != "anthropic" || key != "replacement" {
		t.Fatal("model request would use incorrect destination or key")
	}
	if len(v.data) != 1 {
		t.Error("unexpected number of keys after replacement")
	}
}

func TestLegacyAISettings(t *testing.T) {
	s, sid := reviewPasswordServer(t)
	s.llm = llm.New()
	s.vault = vault.Memory{llmAPIKeyID: "legacy-only"}
	if _, key, err := s.modelConfig(); err != nil || key != "" {
		t.Fatal("new database picked up a legacy key")
	}
	if err := s.store.SetSetting(llmConfigKey, `{"model":"a","provider":"openai"}`); err != nil {
		t.Fatal(err)
	}
	w := configRequest(s, sid, "POST", "/api/ai/config", `{"model":"b","provider":"openai"}`)
	cfg, key, err := s.modelConfig()
	if w.Code != 200 || err != nil || key != "legacy-only" || cfg.Model != "b" {
		t.Fatal("model edit lost the legacy key")
	}
}

func TestNodeSettingsRejectImplicitCredentialReuse(t *testing.T) {
	for _, tc := range []struct {
		old store.ConnConfig
		new string
	}{
		{store.ConnConfig{Host: "old", User: "name", HasPassword: true}, `{"host":"new","user":"name"}`},
		{store.ConnConfig{Host: "host", User: "a", HasPassword: true}, `{"host":"host","user":"b"}`},
		{store.ConnConfig{Host: "host", User: "a", HasPassword: true}, `{"host":"host","user":"a","port":2222}`},
		{store.ConnConfig{AuthType: "key", KeyPath: "old", HasPassphrase: true}, `{"authType":"key","keyPath":"new"}`},
	} {
		s, sid := reviewPasswordServer(t)
		node := &store.Node{Kind: "connection", Name: "old", Config: tc.old}
		if err := s.store.CreateNode(node); err != nil {
			t.Fatal(err)
		}
		got := configRequest(s, sid, "PUT", "/api/nodes/"+node.ID, `{"name":"new","config":`+tc.new+`}`)
		if got.Code != 400 {
			t.Errorf("implicit reuse on %s: %d", tc.new, got.Code)
		}
	}
}

func TestInvalidMonitorSettings(t *testing.T) {
	s, sid := reviewPasswordServer(t)
	for _, cfg := range []string{
		`{"monitor":{"enabled":true,"interval":1}}`,
		`{"monitor":{"enabled":true,"interval":3601}}`,
		`{"monitor":{"enabled":true},"alerts":[{"metric":"disk","op":">","threshold":101}]}`,
		`{"monitor":{"enabled":true},"alerts":[{"metric":"load1","op":">","duration":"later"}]}`,
		`{"monitor":{"enabled":true},"alerts":[{"metric":"memUsage","op":"?"}]}`,
		`{"monitor":{"enabled":true},"alerts":[{"metric":"missing","op":">"}]}`,
	} {
		w := configRequest(s, sid, "POST", "/api/nodes", `{"kind":"connection","name":"bad","config":`+cfg+`}`)
		if w.Code != 400 {
			t.Errorf("accepted %s: %d", cfg, w.Code)
		}
	}
}
