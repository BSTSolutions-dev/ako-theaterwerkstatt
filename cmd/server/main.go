// Command server runs the Theaterwerkstatt control server with simulated devices.
// Real adapters (Soundcraft Ui, Art-Net) follow in later steps.
package main

import (
	"flag"
	"log"
	"net/http"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/scene"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/server"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/sim"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/state"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "listen address")
	flag.Parse()

	st := state.New()
	for _, d := range []*sim.Device{sim.NewMixer("mixer", 8), sim.NewLight("light", 8)} {
		if err := st.Register(d); err != nil {
			log.Fatal(err)
		}
	}
	srv := &server.Server{St: st, Scenes: map[string]scene.Scene{
		"sprechveranstaltung": {Name: "sprechveranstaltung", Parts: []scene.Part{
			{Device: "mixer", Key: "fader.1", Value: 0.7},
			{Device: "light", Key: "dimmer.1", Value: 0.8},
		}},
	}}
	log.Printf("listening on %s (simulated devices)", *addr)
	log.Fatal(http.ListenAndServe(*addr, srv.Handler()))
}
