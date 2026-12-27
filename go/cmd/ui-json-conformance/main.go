// Command ui-json-conformance runs the Go conforming core against the shared
// ui-json conformance manifest and fixtures.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/bitcode-framework/ui-json/go/conformance"
)

type suiteList []string

func (s *suiteList) String() string {
	return strings.Join(*s, ",")
}

func (s *suiteList) Set(value string) error {
	if value == "" {
		return fmt.Errorf("suite name must not be empty")
	}
	*s = append(*s, value)
	return nil
}

func loadJSON(path string) (any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(argv []string) int {
	fs := flag.NewFlagSet("ui-json-conformance", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	manifestFlag := fs.String("manifest", "../conformance/manifest.json", "path to conformance manifest.json")
	var suites suiteList
	fs.Var(&suites, "suite", "test only this suite (repeatable)")
	if err := fs.Parse(argv); err != nil {
		return 1
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(os.Stderr, "Unknown argument: %s\n", fs.Arg(0))
		return 1
	}

	manifestPath, err := filepath.Abs(*manifestFlag)
	if err != nil {
		fmt.Fprintln(os.Stderr, err.Error())
		return 1
	}
	manifest, err := loadJSON(manifestPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to load manifest: %s\n", err.Error())
		return 1
	}
	manifestDir := filepath.Dir(manifestPath)

	fixtures := map[string]any{}
	if manifestRecord, ok := manifest.(map[string]any); ok {
		if suiteEntries, ok := manifestRecord["suites"].([]any); ok {
			for _, suiteEntry := range suiteEntries {
				entry, ok := suiteEntry.(map[string]any)
				if !ok {
					continue
				}
				fixtureList, ok := entry["fixtures"].([]any)
				if !ok {
					continue
				}
				for _, fixtureValue := range fixtureList {
					rel, ok := fixtureValue.(string)
					if !ok {
						continue
					}
					if _, exists := fixtures[rel]; exists {
						continue
					}
					abs := filepath.Join(manifestDir, filepath.FromSlash(rel))
					loaded, err := loadJSON(abs)
					if err != nil {
						fmt.Fprintf(os.Stderr, "Failed to load fixture %s: %s\n", rel, err.Error())
						continue
					}
					fixtures[rel] = loaded
				}
			}
		}
	}

	options := conformance.Options{}
	if len(suites) > 0 {
		options.Suites = suites
		options.HasSuites = true
	}
	report := conformance.RunConformance(conformance.Input{Manifest: manifest, Fixtures: fixtures}, options)
	fmt.Print(conformance.FormatReport(report))
	if !report.OK {
		return 1
	}
	return 0
}
