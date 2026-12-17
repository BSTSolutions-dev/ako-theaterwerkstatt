package server_test

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/scene"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/server"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/sim"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/state"
)

func dial(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(url, "http")+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return c
}

func read(t *testing.T, c *websocket.Conn) server.Message {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var m server.Message
	if err := wsjson.Read(ctx, c, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestTwoBrowsersStaySynced(t *testing.T) {
	st := state.New()
	st.Register(sim.NewMixer("mixer", 1))
	st.Register(sim.NewLight("light", 1))
	srv := httptest.NewServer((&server.Server{St: st, Scenes: map[string]scene.Scene{
		"s": {Name: "s", Parts: []scene.Part{{Device: "mixer", Key: "fader.1", Value: 0.6}}},
	}}).Handler())
	defer srv.Close()

	a, b := dial(t, srv.URL), dial(t, srv.URL)
	if read(t, a).Type != "snapshot" || read(t, b).Type != "snapshot" {
		t.Fatal("expected snapshots")
	}
	ctx := context.Background()
	wsjson.Write(ctx, a, server.Message{Type: "set", Device: "light", Key: "dimmer.1", Value: 0.4})
	for _, c := range []*websocket.Conn{a, b} {
		m := read(t, c)
		if m.Type != "update" || m.Entry.Value != 0.4 || m.Entry.Confirmed {
			t.Fatalf("%+v", m)
		}
	}
	wsjson.Write(ctx, b, server.Message{Type: "scene", Scene: "s"})
	var gotResult bool
	for i := 0; i < 2; i++ { // update + result, order not fixed
		if m := read(t, b); m.Type == "result" {
			gotResult = m.Result.Status == scene.Full
		}
	}
	if !gotResult {
		t.Fatal("no full scene result")
	}
	if m := read(t, a); m.Type != "update" || m.Entry.Value != 0.6 {
		t.Fatalf("a missed scene update: %+v", m)
	}
}
