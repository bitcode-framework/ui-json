// Package schema embeds byte-identical copies of schema/v1/*.json from the
// ui-json package root so the Go core never reads the schema from disk.
package schema

import (
	"embed"
	"sort"
)

//go:embed v1/*.json
var embedded embed.FS

// V1Names is the sorted list of embedded schema names (without .json).
var V1Names = []string{
	"component-manifest",
	"conformance",
	"logic",
	"profile",
	"render-plan",
	"router",
	"ui-json",
}

// V1 returns the embedded bytes of schema/v1/<name>.schema.json.
func V1(name string) []byte {
	data, err := embedded.ReadFile("v1/" + name + ".schema.json")
	if err != nil {
		return nil
	}
	out := make([]byte, len(data))
	copy(out, data)
	return out
}

// All returns a copy of every embedded schema keyed by name.
func All() map[string][]byte {
	out := make(map[string][]byte, len(V1Names))
	for _, name := range V1Names {
		out[name] = V1(name)
	}
	return out
}

// Names returns the embedded schema names in sorted order.
func Names() []string {
	out := make([]string, len(V1Names))
	copy(out, V1Names)
	sort.Strings(out)
	return out
}
