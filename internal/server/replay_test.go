package server

import (
	"bytes"
	"testing"
)

func TestScreenReplayOmitsOnlyDeviceAttributeRequests(t *testing.T) {
	for _, query := range []string{"\x1b[c", "\x1b[0c", "\x1b[>c", "\x1b[>0c", "\x1b[=c", "\x1b[=00c"} {
		t.Run(query, func(t *testing.T) {
			input := []byte("中文\x1b[31mred\x1b[0m" + query + "\x1b[2Jscreen\x1b[?1;2c\x1b[>1;2;3c")
			before := bytes.Clone(input)
			want := []byte("中文\x1b[31mred\x1b[0m\x1b[2Jscreen\x1b[?1;2c\x1b[>1;2;3c")
			if got := screenReplay(input); !bytes.Equal(got, want) {
				t.Fatalf("replay = %q, want %q", got, want)
			}
			if !bytes.Equal(input, before) {
				t.Fatal("replay filtering changed original history")
			}
		})
	}
	partial := []byte("screen\x1b[>")
	if got := screenReplay(partial); !bytes.Equal(got, partial) {
		t.Fatal("incomplete live sequence was damaged")
	}
}

func TestScreenReplayOmitsStatusAndColorQueries(t *testing.T) {
	for _, request := range []string{
		"\x1b[5n", "\x1b[6n", "\x1b[?6n", "\x1b[06n",
		"\x1b]10;?\x07", "\x1b]11;?\x1b\\", "\x1b]12;?\x07",
		"\x1b]10;?;?;?\x1b\\", "\x1b]4;0;?;12;?\x07",
	} {
		frame := []byte("中文" + request + request + "\x1b[2;3H提示")
		if got := screenReplay(frame); string(got) != "中文\x1b[2;3H提示" {
			t.Errorf("query %q in replay %q", request, got)
		}
	}
	// Keep screen state, responses, and incomplete sequences whose remaining
	// bytes can still arrive over the live stream.
	for _, keep := range []string{
		"\x1b[2;3R", "\x1b[?25h", "\x1b[0n", "\x1b[6",
		"\x1b]10;#eeeeee\x07", "\x1b]11;rgb:12/ab/ff\x1b\\",
		"\x1b]4;1;#112233\x07", "\x1b]11;?", "\x1b]10;?\x1b",
		"\x1b]0;10;?\x07", "10;?\x07",
	} {
		if got := screenReplay([]byte(keep)); string(got) != keep {
			t.Errorf("changed %q to %q", keep, got)
		}
	}
}
