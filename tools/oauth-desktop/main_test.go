// SPDX-License-Identifier: AGPL-3.0-or-later
package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestRejectCallback(t *testing.T) {
	const host = "127.0.0.1:52000"
	const endpoint = "/?state=right&code=fake"
	done := make(chan error, 2)
	var saved map[string]string
	handler := receive(host, "right", time.Now().Add(time.Minute), func(m map[string]string) error { saved = m; return nil }, done)
	attempt := func(method, authority, path string, expected int) {
		t.Helper()
		r := httptest.NewRequest(method, path, nil)
		r.Host = authority
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != expected || strings.Contains(w.Body.String(), "fake") || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("invalid response")
		}
	}
	for _, path := range []string{"/callback", "/cb?state=right&code=fake", "/?state=wrong&code=fake", "/?state=right&code=", endpoint + "&code=other", endpoint + "&state=right", endpoint + "&iss=https://example.com", endpoint + "&error=foo", endpoint + "&access_token=bad", endpoint + "&a=%xx"} {
		attempt("GET", host, path, 400)
	}
	attempt("POST", host, endpoint, 400)
	attempt("GET", "example.org", endpoint, 400)
	if saved != nil {
		t.Fatal("wrote invalid callback")
	}
	attempt("GET", host, endpoint+"&iss=https%3A%2F%2Faccounts.google.com&other=drop", 200)
	attempt("GET", host, endpoint, 400)
	if saved["code"] != "fake" || saved["other"] != "" || saved["issuer"] != "https://accounts.google.com" || len(done) != 1 {
		t.Fatal("unexpected reply")
	}
}

func TestDenialAndDeadline(t *testing.T) {
	for _, expired := range []bool{false, true} {
		deadline := time.Now().Add(time.Minute)
		if expired {
			deadline = time.Now().Add(-time.Minute)
		}
		var saved map[string]string
		h := receive("localhost", "nonce", deadline, func(m map[string]string) error { saved = m; return nil }, make(chan error, 1))
		r := httptest.NewRequest("GET", "/?error=access_denied&state=nonce&error_description=private", nil)
		r.Host = "localhost"
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if expired && (w.Code != 400 || saved != nil) || !expired && (w.Code != 200 || saved["error"] != "access_denied" || saved["error_description"] != "") {
			t.Fatal("denial")
		}
	}
}

func TestLoopback(t *testing.T) {
	home := t.TempDir()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	result := make(chan error, 1)
	go func() { result <- run(ctx, client{"100-test.apps.googleusercontent.com", "test"}, home) }()
	var req struct {
		Port  int
		State string
	}
	var dir string
	for i := 0; i < 200; i++ {
		candidates, _ := filepath.Glob(filepath.Join(home, "Coda-OAuth-*", "request.json"))
		if len(candidates) == 1 {
			data, _ := os.ReadFile(candidates[0])
			if json.Unmarshal(data, &req) == nil {
				dir = filepath.Dir(candidates[0])
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(req.State) != 64 || req.Port < 1024 {
		t.Fatal("request")
	}
	checkMode := func(name string, mode os.FileMode) {
		t.Helper()
		stat, err := os.Stat(filepath.Join(dir, name))
		if err != nil || stat.Mode().Perm() != mode {
			t.Fatal("unprotected file")
		}
	}
	checkMode(".", 0700)
	checkMode("request.json", 0600)
	client := http.Client{Timeout: time.Second, Transport: &http.Transport{Proxy: nil}}
	res, err := client.Get("http://127.0.0.1:" + strconv.Itoa(req.Port) + "/?state=" + req.State + "&code=synthetic")
	if err != nil {
		t.Fatal("local callback failed")
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || strings.Contains(string(body), "synthetic") {
		t.Fatal("callback response")
	}
	checkMode("callback.json", 0600)
	data, _ := os.ReadFile(filepath.Join(dir, "callback.json"))
	var reply map[string]string
	if json.Unmarshal(data, &reply) != nil || reply["code"] != "synthetic" || reply["state"] != req.State || len(reply) != 3 {
		t.Fatal("callback content")
	}
	cancel()
	if <-result != nil {
		t.Fatal("server failure")
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal("temporary files left behind")
	}
}

func TestClientFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "client.json")
	for _, field := range []string{"web", "installed"} {
		if err := save(file, map[string]client{field: {"123-test.apps.googleusercontent.com", "test"}}); err != nil {
			t.Fatal(err)
		}
		if save(file, nil) == nil {
			t.Fatal("overwrote existing file")
		}
		_, err := installed(file)
		if (err == nil) != (field == "installed") {
			t.Fatal("client type check")
		}
		os.Remove(file)
	}
}
