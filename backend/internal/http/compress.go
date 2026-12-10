package httpserver

import (
	"bytes"
	"compress/gzip"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// Bodies below this size gain less from gzip than its header and CPU cost.
const minimumCompressedSize = 1024

var gzipWriters = sync.Pool{New: func() any { return gzip.NewWriter(nil) }}

var compressibleTypes = map[string]bool{
	"application/json":          true,
	"application/javascript":    true,
	"application/manifest+json": true,
	"image/svg+xml":             true,
}

func gzipResponses(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Vary", "Accept-Encoding")
		// A range addresses bytes of the identity body, so it is served as is.
		if r.Method == http.MethodHead || r.Header.Get("Range") != "" || !acceptsGzip(r.Header.Get("Accept-Encoding")) {
			next.ServeHTTP(w, r)
			return
		}
		writer := &gzipWriter{ResponseWriter: w}
		defer writer.close()
		next.ServeHTTP(writer, r)
	})
}

func acceptsGzip(header string) bool {
	for _, part := range strings.Split(header, ",") {
		coding, params, _ := strings.Cut(part, ";")
		if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
			continue
		}
		name, value, found := strings.Cut(strings.TrimSpace(params), "=")
		if !found || !strings.EqualFold(strings.TrimSpace(name), "q") {
			return true
		}
		quality, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		return err == nil && quality > 0
	}
	return false
}

// gzipWriter holds back the first bytes of a body until it knows the body is
// large enough and of a type worth compressing.
type gzipWriter struct {
	http.ResponseWriter
	status   int
	buffer   bytes.Buffer
	decided  bool
	compress *gzip.Writer
}

func (w *gzipWriter) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	if status < http.StatusOK {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.status = status
	header := w.Header()
	if status == http.StatusNoContent || status == http.StatusNotModified || status == http.StatusPartialContent ||
		header.Get("Content-Encoding") != "" || header.Get("Content-Range") != "" {
		w.decide(false)
	}
}

func (w *gzipWriter) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if w.decided {
		if w.compress != nil {
			return w.compress.Write(data)
		}
		return w.ResponseWriter.Write(data)
	}
	w.buffer.Write(data)
	if w.buffer.Len() >= minimumCompressedSize {
		if err := w.decide(w.compressible()); err != nil {
			return 0, err
		}
	}
	return len(data), nil
}

func (w *gzipWriter) Flush() {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if !w.decided {
		w.decide(w.compressible())
	}
	if w.compress != nil {
		w.compress.Flush()
	}
	http.NewResponseController(w.ResponseWriter).Flush()
}

func (w *gzipWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *gzipWriter) compressible() bool {
	header := w.Header()
	if header.Get("Content-Type") == "" {
		header.Set("Content-Type", http.DetectContentType(w.buffer.Bytes()))
	}
	mediaType, _, err := mime.ParseMediaType(header.Get("Content-Type"))
	return err == nil && (strings.HasPrefix(mediaType, "text/") || compressibleTypes[mediaType])
}

func (w *gzipWriter) decide(compress bool) error {
	w.decided = true
	if compress {
		w.Header().Del("Content-Length")
		w.Header().Set("Content-Encoding", "gzip")
		w.compress = gzipWriters.Get().(*gzip.Writer)
		w.compress.Reset(w.ResponseWriter)
	}
	if w.status != 0 {
		w.ResponseWriter.WriteHeader(w.status)
	}
	if w.buffer.Len() == 0 {
		return nil
	}
	var err error
	if w.compress != nil {
		_, err = w.compress.Write(w.buffer.Bytes())
	} else {
		_, err = w.ResponseWriter.Write(w.buffer.Bytes())
	}
	w.buffer.Reset()
	return err
}

func (w *gzipWriter) close() {
	if !w.decided {
		w.decide(w.buffer.Len() >= minimumCompressedSize && w.compressible())
	}
	if w.compress != nil {
		w.compress.Close()
		w.compress.Reset(nil)
		gzipWriters.Put(w.compress)
	}
}
