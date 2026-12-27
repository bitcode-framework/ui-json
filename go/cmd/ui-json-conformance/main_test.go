package main

import (
	"io"
	"os"
	"strings"
	"testing"
)

func captureStdout(t *testing.T, fn func() int) (int, string) {
	t.Helper()
	original := os.Stdout
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatalf("os.Pipe: %v", err)
	}
	os.Stdout = writer
	code := fn()
	_ = writer.Close()
	os.Stdout = original
	data, err := io.ReadAll(reader)
	_ = reader.Close()
	if err != nil {
		t.Fatalf("read captured stdout: %v", err)
	}
	return code, string(data)
}

func TestRunFullManifest(t *testing.T) {
	code, output := captureStdout(t, func() int {
		return run([]string{"-manifest", "../../../conformance/manifest.json"})
	})
	if code != 0 {
		t.Fatalf("exit code = %d\n%s", code, output)
	}
	if !strings.Contains(output, "total: 807 passed, 0 failed, 57 skipped (2026-01-01T00:00:00.000Z, locale en)") {
		t.Fatalf("unexpected output:\n%s", output)
	}
	if !strings.Contains(output, "PASS  expressions: 214/214 cases, 0 failed") {
		t.Fatalf("missing expressions PASS line:\n%s", output)
	}
	if !strings.Contains(output, "SKIP  codec (7 cases skipped: 7)") {
		t.Fatalf("missing codec SKIP line:\n%s", output)
	}
}

func TestRunSuiteFilterAndUsageErrors(t *testing.T) {
	code, output := captureStdout(t, func() int {
		return run([]string{"-manifest", "../../../conformance/manifest.json", "-suite", "logic", "-suite", "profiles"})
	})
	if code != 0 {
		t.Fatalf("exit code = %d\n%s", code, output)
	}
	if !strings.Contains(output, "total: 73 passed, 0 failed, 0 skipped (2026-01-01T00:00:00.000Z, locale en)") {
		t.Fatalf("unexpected filtered output:\n%s", output)
	}
	if strings.Contains(output, "PASS  expressions") {
		t.Fatalf("suite filter leaked other suites:\n%s", output)
	}

	if code := run([]string{"-manifest", "../../../conformance/manifest.json", "-suite", "nope"}); code == 0 {
		t.Fatal("unknown suite must exit non-zero")
	}
	if code := run([]string{"-manifest", "does-not-exist.json"}); code == 0 {
		t.Fatal("missing manifest must exit non-zero")
	}
	if code := run([]string{"unexpected-arg"}); code == 0 {
		t.Fatal("unexpected positional arg must exit non-zero")
	}
}
