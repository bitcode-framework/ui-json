package schema

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sync"

	"github.com/bitcode-framework/ui-json/go/jsregex"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

var (
	compiledMu sync.Mutex
	compiled   = map[string]*jsonschema.Schema{}
)

func compileV1(name string) (*jsonschema.Schema, error) {
	compiledMu.Lock()
	defer compiledMu.Unlock()
	if existing, ok := compiled[name]; ok {
		return existing, nil
	}
	raw := V1(name)
	if raw == nil {
		return nil, fmt.Errorf("unknown embedded schema %q", name)
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var doc any
	if err := decoder.Decode(&doc); err != nil {
		return nil, fmt.Errorf("schema %q is not valid JSON: %w", name, err)
	}
	record, _ := doc.(map[string]any)
	id, _ := record["$id"].(string)
	if id == "" {
		id = "https://bitcode-framework.github.io/ui-json/schema/v1/" + name + ".schema.json"
	}
	compiler := jsonschema.NewCompiler()
	compiler.UseRegexpEngine(func(pattern string) (jsonschema.Regexp, error) {
		return jsregex.Compile(pattern)
	})
	if err := compiler.AddResource(id, doc); err != nil {
		return nil, err
	}
	result, err := compiler.Compile(id)
	if err != nil {
		return nil, err
	}
	compiled[name] = result
	return result, nil
}

// Validate validates value against the embedded v1 schema named name (one of
// V1Names: component-manifest, conformance, logic, profile, render-plan,
// router, ui-json). It returns nil when value conforms; otherwise it returns
// one message per schema violation.
func Validate(name string, value any) []string {
	compiledSchema, err := compileV1(name)
	if err != nil {
		return []string{err.Error()}
	}
	if err := compiledSchema.Validate(value); err != nil {
		validationErr, ok := err.(*jsonschema.ValidationError)
		if !ok {
			return []string{err.Error()}
		}
		basic := validationErr.BasicOutput()
		var out []string
		collectOutputErrors(basic, &out)
		if len(out) == 0 {
			out = append(out, validationErr.Error())
		}
		return out
	}
	return nil
}

func collectOutputErrors(unit *jsonschema.OutputUnit, out *[]string) {
	if unit == nil {
		return
	}
	if unit.Error != nil {
		location := unit.InstanceLocation
		if location == "" {
			location = "/"
		}
		*out = append(*out, location+" "+unit.Error.String())
	}
	for i := range unit.Errors {
		child := unit.Errors[i]
		collectOutputErrors(&child, out)
	}
}
