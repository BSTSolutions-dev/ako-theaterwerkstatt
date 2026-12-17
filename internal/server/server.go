// Package server exposes the shared state to browsers over WebSocket.
//
// NOTE: no authentication yet. Accounts and per-right checks are a separate step
// (ADR-003); until then the server must only listen on the isolated test network.
package server

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/scene"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/state"
)

type Server struct {
	St     *state.Store
	Scenes map[string]scene.Scene
}

// Message is the wire format in both directions.
type Message struct {
	Type    string          `json:"type"` // snapshot | update | set | scene | result | error
	Entries []state.Entry   `json:"entries,omitempty"`
	Entry   *state.Entry    `json:"entry,omitempty"`
	Device  string          `json:"device,omitempty"`
	Key     string          `json:"key,omitempty"`
	Value   float64         `json:"value,omitempty"`
	Scene   string          `json:"scene,omitempty"`
	Result  *scene.Result   `json:"result,omitempty"`
	Error   string          `json:"error,omitempty"`
	Raw     json.RawMessage `json:"-"`
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/ws", s.ws)
	return mux
}

func (s *Server) ws(w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	ctx := r.Context()

	// Subscribe before the snapshot so no change is lost in between.
	ch, cancel := s.St.Subscribe()
	defer cancel()
	if err := wsjson.Write(ctx, c, Message{Type: "snapshot", Entries: s.St.Snapshot()}); err != nil {
		return
	}

	go func() { // push live updates to this client
		for {
			select {
			case e := <-ch:
				e2 := e
				if wsjson.Write(ctx, c, Message{Type: "update", Entry: &e2}) != nil {
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()

	for {
		var m Message
		if err := wsjson.Read(ctx, c, &m); err != nil {
			return
		}
		s.handle(ctx, c, m)
	}
}

func (s *Server) handle(ctx context.Context, c *websocket.Conn, m Message) {
	switch m.Type {
	case "set":
		if err := s.St.Set(ctx, m.Device, m.Key, m.Value); err != nil {
			wsjson.Write(ctx, c, Message{Type: "error", Error: err.Error()})
		}
	case "scene":
		sc, ok := s.Scenes[m.Scene]
		if !ok {
			wsjson.Write(ctx, c, Message{Type: "error", Error: "unknown scene"})
			return
		}
		res := scene.Apply(ctx, s.St, sc)
		wsjson.Write(ctx, c, Message{Type: "result", Result: &res})
	default:
		wsjson.Write(ctx, c, Message{Type: "error", Error: "unknown message type"})
	}
}
