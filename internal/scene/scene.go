// Package scene applies combined light and sound scenes with partial-failure reporting (ADR-004).
package scene

import (
	"context"

	"github.com/bstsolutions-dev/ako-theaterwerkstatt/internal/state"
)

type Part struct {
	Device string  `json:"device"`
	Key    string  `json:"key"`
	Value  float64 `json:"value"`
}

type Scene struct {
	Name  string `json:"name"`
	Parts []Part `json:"parts"`
}

type Status string

const (
	Full    Status = "full"    // every part executed
	Partial Status = "partial" // some parts failed
	Failed  Status = "failed"  // nothing executed
)

type PartResult struct {
	Part
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

type Result struct {
	Scene  string       `json:"scene"`
	Status Status       `json:"status"`
	Parts  []PartResult `json:"parts"`
}

// Apply runs all reachable parts and reports which ones were not executed.
func Apply(ctx context.Context, st *state.Store, sc Scene) Result {
	res := Result{Scene: sc.Name}
	ok := 0
	for _, p := range sc.Parts {
		pr := PartResult{Part: p}
		if err := st.Set(ctx, p.Device, p.Key, p.Value); err != nil {
			pr.Error = err.Error()
		} else {
			pr.OK = true
			ok++
		}
		res.Parts = append(res.Parts, pr)
	}
	switch {
	case ok == len(sc.Parts):
		res.Status = Full
	case ok == 0:
		res.Status = Failed
	default:
		res.Status = Partial
	}
	return res
}
