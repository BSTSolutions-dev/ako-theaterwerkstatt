package state_test

import (
	"context"
	"testing"
	"time"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/sim"
	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/state"
)

func TestDMXNeverConfirmedMixerConfirmed(t *testing.T) {
	st := state.New()
	st.Register(sim.NewMixer("mixer", 1))
	st.Register(sim.NewLight("light", 1))
	ctx := context.Background()
	if err := st.Set(ctx, "light", "dimmer.1", 0.5); err != nil {
		t.Fatal(err)
	}
	if err := st.Set(ctx, "mixer", "fader.1", 0.5); err != nil {
		t.Fatal(err)
	}
	for _, e := range st.Snapshot() {
		if want := e.Device == "mixer"; e.Confirmed != want {
			t.Fatalf("%s confirmed=%v", e.Device, e.Confirmed)
		}
	}
}

func TestValidation(t *testing.T) {
	st := state.New()
	st.Register(sim.NewMixer("mixer", 1))
	ctx := context.Background()
	if st.Set(ctx, "mixer", "fader.1", 1.5) == nil {
		t.Fatal("out-of-range accepted")
	}
	if st.Set(ctx, "mixer", "nope", 0.5) == nil {
		t.Fatal("unknown key accepted")
	}
	if st.Set(ctx, "nodev", "fader.1", 0.5) == nil {
		t.Fatal("unknown device accepted")
	}
}

func TestExternalChangeFlowsBack(t *testing.T) {
	st := state.New()
	m := sim.NewMixer("mixer", 1)
	st.Register(m)
	ch, cancel := st.Subscribe()
	defer cancel()
	m.External("fader.1", 0.3)
	select {
	case e := <-ch:
		if e.Value != 0.3 || !e.Confirmed {
			t.Fatalf("%+v", e)
		}
	case <-time.After(time.Second):
		t.Fatal("no update")
	}
}
