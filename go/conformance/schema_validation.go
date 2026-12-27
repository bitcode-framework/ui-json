package conformance

import (
	"bytes"
	"encoding/json"
	"sync"

	"github.com/bitcode-framework/ui-json/go/jsregex"
	"github.com/bitcode-framework/ui-json/go/schema"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

const conformanceSchemaURL = "https://bitcode-framework.github.io/ui-json/schema/v1/conformance.schema.json"

var (
	conformanceSchemaOnce sync.Once
	conformanceSchema     *jsonschema.Schema
	conformanceSchemaErr  error
)

func loadConformanceSchema() (*jsonschema.Schema, error) {
	conformanceSchemaOnce.Do(func() {
		raw := schema.V1("conformance")
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.UseNumber()
		var doc any
		if err := decoder.Decode(&doc); err != nil {
			conformanceSchemaErr = err
			return
		}
		compiler := jsonschema.NewCompiler()
		compiler.UseRegexpEngine(func(pattern string) (jsonschema.Regexp, error) {
			return jsregex.Compile(pattern)
		})
		if err := compiler.AddResource(conformanceSchemaURL, doc); err != nil {
			conformanceSchemaErr = err
			return
		}
		conformanceSchema, conformanceSchemaErr = compiler.Compile(conformanceSchemaURL)
	})
	return conformanceSchema, conformanceSchemaErr
}

func normalizeForSchema(value any) any {
	switch v := value.(type) {
	case json.Number:
		if i, err := v.Int64(); err == nil {
			return i
		}
		if f, err := v.Float64(); err == nil {
			return f
		}
		return v.String()
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = normalizeForSchema(item)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(v))
		for key, item := range v {
			out[key] = normalizeForSchema(item)
		}
		return out
	default:
		return value
	}
}

func schemaErrorsAgainst(raw any) []string {
	compiled, err := loadConformanceSchema()
	if err != nil {
		return []string{"conformance schema failed to compile: " + err.Error()}
	}
	if err := compiled.Validate(normalizeForSchema(raw)); err != nil {
		validationErr, ok := err.(*jsonschema.ValidationError)
		if !ok {
			return []string{err.Error()}
		}
		basic := validationErr.BasicOutput()
		out := []string{}
		collectBasicOutputErrors(basic, &out)
		if len(out) == 0 {
			out = append(out, validationErr.Error())
		}
		return out
	}
	return nil
}

func collectBasicOutputErrors(unit *jsonschema.OutputUnit, out *[]string) {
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
		collectBasicOutputErrors(&child, out)
	}
}

// ValidateManifestSchema validates a manifest against schema/v1/conformance.schema.json.
func ValidateManifestSchema(manifest any) []string {
	return schemaErrorsAgainst(manifest)
}

// ValidateFixtureSchema validates a fixture against schema/v1/conformance.schema.json.
func ValidateFixtureSchema(_ string, fixture any) []string {
	return schemaErrorsAgainst(fixture)
}
