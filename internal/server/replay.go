package server

import "regexp"

// Only answer live requests. On reconnect, answering an old cursor or
// color probe can put unsolicited text into a shell or TUI. Keep actual
// color changes and incomplete sequences that may finish on the live stream.
var replayQuery = regexp.MustCompile(
	`\x1b\[(?:[>=]?0*c|\??0*[56]n)` + // device attributes, status, cursor position
		`|\x1b\](?:1[012](?:;\?)+|4(?:;[0-9]+;\?)+)(?:\x07|\x1b\\)`, // colors (BEL or ST)
)

func screenReplay(data []byte) []byte {
	return replayQuery.ReplaceAll(data, nil)
}
