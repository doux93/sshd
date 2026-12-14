package server

import "testing"

func TestCheckUpdateChannels(t *testing.T) {
	entries := []releaseEntry{{Tag: "v0.3.9-beta.11", Prerelease: true}, {Tag: "v0.3.10-beta.1", Prerelease: true}, {Tag: "v0.3.9"}, {Tag: "v0.3.11", Draft: true}, {Tag: "v1.0.0/url"}}
	cases := map[string]string{"0.3.9-beta.3": "v0.3.10-beta.1", "0.3.9": "", "0.3.8": "v0.3.9", "0.3.10-beta.1": "", "dev": ""}
	for current, want := range cases {
		if got := newerRelease(current, entries); got != want {
			t.Errorf("%s: got %s want %s", current, got, want)
		}
	}
	if newerRelease("0.3.9-beta.12", entries[2:]) != "v0.3.9" {
		t.Error("stable supersedes its betas")
	}
}
