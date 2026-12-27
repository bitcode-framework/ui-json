package schema_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"testing"

	"github.com/bitcode-framework/ui-json/go/schema"
)

func TestV1NamesAreTheSevenEmbeddedSchemas(t *testing.T) {
	names := schema.Names()
	expected := []string{
		"component-manifest", "conformance", "logic", "profile",
		"render-plan", "router", "ui-json",
	}
	if len(names) != len(expected) {
		t.Fatalf("expected %d schema names, got %d: %v", len(expected), len(names), names)
	}
	for i, name := range expected {
		if names[i] != name {
			t.Fatalf("schema name[%d]: expected %q, got %q", i, name, names[i])
		}
	}
}

func TestEmbeddedSchemasAreByteIdenticalToDisk(t *testing.T) {
	schemaDir := filepath.Join("..", "..", "schema", "v1")
	entries, err := os.ReadDir(schemaDir)
	if err != nil {
		t.Fatalf("read schema dir: %v", err)
	}
	diskNames := []string{}
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		diskNames = append(diskNames, entry.Name())
	}
	sort.Strings(diskNames)
	if len(diskNames) != len(schema.V1Names) {
		t.Fatalf("disk schema count %d != embedded count %d", len(diskNames), len(schema.V1Names))
	}
	for _, fileName := range diskNames {
		if len(fileName) <= len(".schema.json") || fileName[len(fileName)-len(".schema.json"):] != ".schema.json" {
			t.Fatalf("unexpected schema file name %s", fileName)
		}
		name := fileName[:len(fileName)-len(".schema.json")]
		diskBytes, err := os.ReadFile(filepath.Join(schemaDir, fileName))
		if err != nil {
			t.Fatalf("read %s: %v", fileName, err)
		}
		embedded := schema.V1(name)
		if embedded == nil {
			t.Fatalf("embedded schema %q missing", name)
		}
		diskSum := sha256.Sum256(diskBytes)
		embeddedSum := sha256.Sum256(embedded)
		if hex.EncodeToString(diskSum[:]) != hex.EncodeToString(embeddedSum[:]) {
			t.Fatalf("schema drift for %s: embedded sha256 %s != disk sha256 %s",
				name, hex.EncodeToString(embeddedSum[:]), hex.EncodeToString(diskSum[:]))
		}
	}
}

func readJSONFile(t *testing.T, path string) any {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	return out
}

func TestValidateAcceptsPositiveExamplesAndRejectsNegativeExamples(t *testing.T) {
	root := filepath.Join("..", "..", "examples")
	positives := map[string]string{
		"ui-json":            "ui-json",
		"logic":              "logic",
		"component-manifest": "component-manifest",
		"profile":            "profile",
		"render-plan":        "render-plan",
		"router":             "router",
		"conformance":        "conformance",
	}
	counts := map[string][2]int{}
	for schemaName, folder := range positives {
		positiveFiles, err := filepath.Glob(filepath.Join(root, "positive", folder, "*.json"))
		if err != nil {
			t.Fatalf("glob positives: %v", err)
		}
		if len(positiveFiles) == 0 {
			t.Fatalf("no positive examples for schema %s", schemaName)
		}
		for _, file := range positiveFiles {
			issues := schema.Validate(schemaName, readJSONFile(t, file))
			if len(issues) != 0 {
				t.Errorf("positive example %s rejected by %s schema: %v", file, schemaName, issues)
			}
		}
		negativeFiles, err := filepath.Glob(filepath.Join(root, "negative", folder, "*.json"))
		if err != nil {
			t.Fatalf("glob negatives: %v", err)
		}
		if len(negativeFiles) == 0 {
			t.Fatalf("no negative examples for schema %s", schemaName)
		}
		for _, file := range negativeFiles {
			issues := schema.Validate(schemaName, readJSONFile(t, file))
			if len(issues) == 0 {
				t.Errorf("negative example %s accepted by %s schema", file, schemaName)
			}
		}
		counts[schemaName] = [2]int{len(positiveFiles), len(negativeFiles)}
	}
	totalPositive := 0
	totalNegative := 0
	for _, c := range counts {
		totalPositive += c[0]
		totalNegative += c[1]
	}
	if totalPositive != 86 || totalNegative != 230 {
		t.Fatalf("expected 86 positive and 230 negative examples, got %d positive and %d negative", totalPositive, totalNegative)
	}
}

func TestValidateFailsLoudForUnknownSchema(t *testing.T) {
	issues := schema.Validate("does-not-exist", map[string]any{})
	if len(issues) == 0 {
		t.Fatal("expected an error for an unknown schema name")
	}
}

func TestValidateDocumentRejectsMissingNameAndRoot(t *testing.T) {
	issues := schema.Validate("ui-json", map[string]any{"root": map[string]any{"type": "ui/text"}})
	if len(issues) == 0 {
		t.Fatal("expected ui-json schema to reject a document without a name")
	}
	issues = schema.Validate("ui-json", map[string]any{"name": "page"})
	if len(issues) == 0 {
		t.Fatal("expected ui-json schema to reject a document without a root")
	}
}
