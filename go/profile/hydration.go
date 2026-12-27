package profile

// Utf8ByteLength mirrors utf8ByteLength in src/profile/hydration.ts.
func Utf8ByteLength(text string) int {
	return len(text)
}
