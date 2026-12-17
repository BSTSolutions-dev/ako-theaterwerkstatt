package scene_test

import (
	"context"
	"testing"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/scene"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/sim"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/state"
)

func setup(t *testing.T) (*state.Store, *sim.Device, *sim.Device) {
	t.Helper()
	st := state.New()
	m, l := sim.NewMixer("mixer", 2), sim.NewLight("light", 2)
	for _, d := range []*sim.Device{m, l} {
		if err := st.Register(d); err != nil {
			t.Fatal(err)
		}
	}
	return st, m, l
}

var sc = scene.Scene{Name: "talk", Parts: []scene.Part{
	{Device: "mixer", Key: "fader.1", Value: 0.7},
	{Device: "light", Key: "dimmer.1", Value: 0.8},
}}

func TestFull(t *testing.T) {
	st, m, l := setup(t)
	res := scene.Apply(context.Background(), st, sc)
	if res.Status != scene.Full || m.Value("fader.1") != 0.7 || l.Value("dimmer.1") != 0.8 {
		t.Fatalf("unexpected: %+v", res)
	}
}

func TestPartialWhenDeviceMissing(t *testing.T) {
	st, m, l := setup(t)
	l.SetReachable(false)
	res := scene.Apply(context.Background(), st, sc)
	if res.Status != scene.Partial || !res.Parts[0].OK || res.Parts[1].OK || res.Parts[1].Error == "" {
		t.Fatalf("unexpected: %+v", res)
	}
	if m.Value("fader.1") != 0.7 {
		t.Fatal("reachable part not applied")
	}
	for _, e := range st.Snapshot() {
		if e.Device == "light" {
			t.Fatal("failed part must not enter state")
		}
	}
}

func TestFailedWhenAllMissing(t *testing.T) {
	st, m, l := setup(t)
	m.SetReachable(false)
	l.SetReachable(false)
	if res := scene.Apply(context.Background(), st, sc); res.Status != scene.Failed {
		t.Fatalf("unexpected: %+v", res)
	}
}
