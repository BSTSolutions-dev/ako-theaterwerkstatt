// Package sim provides hardware-free adapters for tests and development.
package sim

import (
	"context"
	"sync"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/device"
)

// Device is a simulated adapter with configurable functions.
type Device struct {
	id     string
	caps   []device.Capability
	events chan device.Change

	mu        sync.Mutex
	reachable bool
	values    map[string]float64
}

// NewMixer simulates a mixer with fader and mute per channel; it reports state back.
func NewMixer(id string, channels int) *Device {
	var caps []device.Capability
	for i := 1; i <= channels; i++ {
		caps = append(caps,
			device.Capability{Key: key("fader", i), Min: 0, Max: 1, Confirmed: true},
			device.Capability{Key: key("mute", i), Min: 0, Max: 1, Confirmed: true})
	}
	return newDevice(id, caps, true)
}

// NewLight simulates a send-only DMX dimmer set; values are never confirmed.
func NewLight(id string, channels int) *Device {
	var caps []device.Capability
	for i := 1; i <= channels; i++ {
		caps = append(caps, device.Capability{Key: key("dimmer", i), Min: 0, Max: 1, Confirmed: false})
	}
	return newDevice(id, caps, false)
}

func key(kind string, n int) string { return kind + "." + itoa(n) }

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for ; n > 0; n /= 10 {
		b = append([]byte{byte('0' + n%10)}, b...)
	}
	return string(b)
}

func newDevice(id string, caps []device.Capability, feedback bool) *Device {
	d := &Device{id: id, caps: caps, reachable: true, values: map[string]float64{}}
	if feedback {
		d.events = make(chan device.Change, 64)
	}
	return d
}

func (d *Device) ID() string                        { return d.id }
func (d *Device) Capabilities() []device.Capability { return d.caps }
func (d *Device) Events() <-chan device.Change {
	if d.events == nil {
		return nil
	}
	return d.events
}
func (d *Device) Close() error { return nil }

func (d *Device) Set(_ context.Context, k string, v float64) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.reachable {
		return device.ErrUnreachable
	}
	d.values[k] = v
	return nil
}

// SetReachable simulates a device dropping off or returning to the network.
func (d *Device) SetReachable(r bool) {
	d.mu.Lock()
	d.reachable = r
	d.mu.Unlock()
}

// Value returns what the simulated device last received.
func (d *Device) Value(k string) float64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.values[k]
}

// External simulates a change made on another control surface (e.g. the mixer's own app).
func (d *Device) External(k string, v float64) {
	d.mu.Lock()
	d.values[k] = v
	d.mu.Unlock()
	if d.events != nil {
		d.events <- device.Change{Key: k, Value: v}
	}
}
