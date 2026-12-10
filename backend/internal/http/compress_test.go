package httpserver

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func gunzip(t *testing.T, response *httptest.ResponseRecorder) []byte {
	t.Helper()
	reader, err := gzip.NewReader(response.Body)
	if err != nil {
		t.Fatalf("body is not gzip: %v", err)
	}
	body, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func TestResponsesAreGzippedOnlyWhenUseful(t *testing.T) {
	app := newTestApp(t, Options{})
	cookie := app.setup()
	checking := app.account(cookie, "Checking")
	for range 20 {
		app.transaction(cookie, map[string]any{"accountId": checking, "date": "2026-09-01", "kind": "expense", "amount": "4.20", "payee": "Corner Bakery"})
	}

	compressed := app.request("GET", "/api/transactions", nil, cookie, "Accept-Encoding", "br, gzip")
	if compressed.Code != http.StatusOK || compressed.Header().Get("Content-Encoding") != "gzip" ||
		compressed.Header().Get("Vary") != "Accept-Encoding" || compressed.Header().Get("Content-Length") != "" {
		t.Fatalf("JSON with gzip accepted: %d %v", compressed.Code, compressed.Header())
	}
	var page registerPage
	if err := json.Unmarshal(gunzip(t, compressed), &page); err != nil || page.Total != 20 {
		t.Fatalf("decompressed page: %+v %v", page, err)
	}

	for _, accept := range []string{"", "gzip;q=0", "identity"} {
		plain := app.request("GET", "/api/transactions", nil, cookie, "Accept-Encoding", accept)
		if plain.Header().Get("Content-Encoding") != "" || plain.Header().Get("Vary") != "Accept-Encoding" ||
			json.Unmarshal(plain.Body.Bytes(), &page) != nil || page.Total != 20 {
			t.Fatalf("JSON with Accept-Encoding %q: %v %.40q", accept, plain.Header(), plain.Body)
		}
	}
	if small := app.request("GET", "/api/session", nil, cookie, "Accept-Encoding", "gzip"); small.Header().Get("Content-Encoding") != "" {
		t.Fatalf("small JSON was compressed: %v", small.Header())
	}

	web := filepath.Join(app.directory, "web")
	image := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{0}, 4096)...)
	script := strings.Repeat("export const value = 1;\n", 200)
	for name, content := range map[string][]byte{"logo.png": image, "_next/static/app.js": []byte(script)} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(web, name)), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(web, name), content, 0600); err != nil {
			t.Fatal(err)
		}
	}
	png := app.request("GET", "/logo.png", nil, nil, "Accept-Encoding", "gzip")
	if png.Code != http.StatusOK || png.Header().Get("Content-Encoding") != "" || !bytes.Equal(png.Body.Bytes(), image) ||
		png.Header().Get("Content-Length") != "4104" {
		t.Fatalf("image was changed: %d %v", png.Code, png.Header())
	}

	js := app.request("GET", "/_next/static/app.js", nil, nil, "Accept-Encoding", "gzip")
	if js.Header().Get("Content-Encoding") != "gzip" || js.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" ||
		string(gunzip(t, js)) != script {
		t.Fatalf("static script: %v", js.Header())
	}
	modified := js.Header().Get("Last-Modified")
	if cached := app.request("GET", "/_next/static/app.js", nil, nil, "Accept-Encoding", "gzip", "If-Modified-Since", modified); cached.Code != http.StatusNotModified ||
		cached.Header().Get("Content-Encoding") != "" || cached.Body.Len() != 0 {
		t.Fatalf("conditional request: %d %v", cached.Code, cached.Header())
	}
	if ranged := app.request("GET", "/_next/static/app.js", nil, nil, "Accept-Encoding", "gzip", "Range", "bytes=0-5"); ranged.Code != http.StatusPartialContent ||
		ranged.Header().Get("Content-Encoding") != "" || ranged.Body.String() != "export" {
		t.Fatalf("range request: %d %v %q", ranged.Code, ranged.Header(), ranged.Body)
	}
	if head := app.request("HEAD", "/_next/static/app.js", nil, nil, "Accept-Encoding", "gzip"); head.Code != http.StatusOK ||
		head.Header().Get("Content-Encoding") != "" || head.Header().Get("Content-Length") != "4800" || head.Body.Len() != 0 {
		t.Fatalf("HEAD request: %d %v", head.Code, head.Header())
	}
}

func TestGzipFlushesStreamedResponses(t *testing.T) {
	firstRead := make(chan struct{})
	handler := gzipResponses(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Write([]byte("data: first\n\n"))
		if err := http.NewResponseController(w).Flush(); err != nil {
			t.Errorf("flush: %v", err)
		}
		select {
		case <-firstRead:
		case <-time.After(5 * time.Second):
			t.Error("the first event never reached the client")
		}
		w.Write([]byte("data: second\n\n"))
	}))
	server := httptest.NewServer(handler)
	defer server.Close()
	request, _ := http.NewRequest("GET", server.URL, nil)
	request.Header.Set("Accept-Encoding", "gzip")
	response, err := http.DefaultTransport.RoundTrip(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	reader, err := gzip.NewReader(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	first := make([]byte, len("data: first\n\n"))
	if _, err := io.ReadFull(reader, first); err != nil || string(first) != "data: first\n\n" {
		t.Fatalf("first event before the handler finished: %q %v", first, err)
	}
	close(firstRead)
	rest, err := io.ReadAll(reader)
	if err != nil || string(rest) != "data: second\n\n" {
		t.Fatalf("rest: %q %v", rest, err)
	}
}
