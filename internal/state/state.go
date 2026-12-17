// Package state holds the live state shared by all browsers.
package state

import (
	"context"
	"fmt"
	"sort"
	"sync"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/device"
)

// Entry is the known state of one device function.
type Entry struct {
	Device string  `json:"device"`
	Key    string  `json:"key"`
	Value  float64 `json:"value"`
	// Confirmed is false for values only sent to the device (DMX).
	Confirmed bool `json:"confirmed"`
}

// Store connects adapters and distributes state changes to subscribers.
type Store struct {
	mu       sync.RWMutex
	adapters map[string]device.Adapter
	caps     map[string]map[string]device.Capability
	entries  map[string]Entry
	subs     map[chan Entry]struct{}
}

func New() *Store {
	return &Store{
		adapters: map[string]device.Adapter{},
		caps:     map[string]map[string]device.Capability{},
		entries:  map[string]Entry{},
		subs:     map[chan Entry]struct{}{},
	}
}

func id(dev, key string) string { return dev + "/" + key }

// Register adds an adapter and starts forwarding its live events.
func (s *Store) Register(a device.Adapter) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.adapters[a.ID()]; ok {
		return fmt.Errorf("device %q already registered", a.ID())
	}
	s.adapters[a.ID()] = a
	m := map[string]device.Capability{}
	for _, c := range a.Capabilities() {
		m[c.Key] = c
	}
	s.caps[a.ID()] = m
	if ev := a.Events(); ev != nil {
		go func() {
			for c := range ev {
				s.update(Entry{Device: a.ID(), Key: c.Key, Value: c.Value, Confirmed: true})
			}
		}()
	}
	return nil
}

// Set sends a value to a device. The state only changes if the device accepted it.
func (s *Store) Set(ctx context.Context, dev, key string, v float64) error {
	s.mu.RLock()
	a, ok := s.adapters[dev]
	c, capOK := s.caps[dev][key]
	s.mu.RUnlock()
	if !ok {
		return fmt.Errorf("device %q: %w", dev, device.ErrUnknownKey)
	}
	if !capOK {
		return fmt.Errorf("%s/%s: %w", dev, key, device.ErrUnknownKey)
	}
	if v < c.Min || v > c.Max {
		return fmt.Errorf("%s/%s: value %v outside %v..%v", dev, key, v, c.Min, c.Max)
	}
	if err := a.Set(ctx, key, v); err != nil {
		return fmt.Errorf("%s/%s: %w", dev, key, err)
	}
	s.update(Entry{Device: dev, Key: key, Value: v, Confirmed: c.Confirmed})
	return nil
}

func (s *Store) update(e Entry) {
	s.mu.Lock()
	s.entries[id(e.Device, e.Key)] = e
	subs := make([]chan Entry, 0, len(s.subs))
	for ch := range s.subs {
		subs = append(subs, ch)
	}
	s.mu.Unlock()
	for _, ch := range subs {
		select {
		case ch <- e:
		default: // slow client: it is resynced by snapshot on reconnect
		}
	}
}

// Snapshot returns all known entries in stable order.
func (s *Store) Snapshot() []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Entry, 0, len(s.entries))
	for _, e := range s.entries {
		out = append(out, e)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Device != out[j].Device {
			return out[i].Device < out[j].Device
		}
		return out[i].Key < out[j].Key
	})
	return out
}

// Subscribe returns a channel of changes and a cancel function.
func (s *Store) Subscribe() (<-chan Entry, func()) {
	ch := make(chan Entry, 64)
	s.mu.Lock()
	s.subs[ch] = struct{}{}
	s.mu.Unlock()
	return ch, func() {
		s.mu.Lock()
		delete(s.subs, ch)
		s.mu.Unlock()
	}
}
