// Package device defines the contract between the core and device integrations.
// Protocol details stay inside the adapters (ADR-002).
package device

import (
	"context"
	"errors"
)

// ErrUnreachable is returned by an adapter when the device cannot be reached.
var ErrUnreachable = errors.New("device unreachable")

// ErrUnknownKey is returned when a device does not offer the requested function.
var ErrUnknownKey = errors.New("unknown function")

// Capability describes one function an adapter reports about itself.
type Capability struct {
	Key string  `json:"key"`
	Min float64 `json:"min"`
	Max float64 `json:"max"`
	// Confirmed is true if the device reports its real state back.
	// DMX is send-only: a sent value is never shown as confirmed (ADR-002).
	Confirmed bool `json:"confirmed"`
}

// Change is a value change reported by a device, e.g. from another mixer UI.
type Change struct {
	Key   string
	Value float64
}

// Adapter is implemented by every integration (Soundcraft Ui, Art-Net, ...).
type Adapter interface {
	ID() string
	Capabilities() []Capability
	Set(ctx context.Context, key string, value float64) error
	// Events delivers live changes made outside this server. May be nil.
	Events() <-chan Change
	Close() error
}
