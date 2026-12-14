// SPDX-License-Identifier: AGPL-3.0-or-later
// A single-use desktop loopback receiver. No outbound network requests.
package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sync/atomic"
	"time"
)

const callback = "/"
const lifetime = 5 * time.Minute

var codePattern = regexp.MustCompile("^[A-Za-z0-9._~+/=-]+$")

type client struct {
	ID     string `json:"client_id"`
	Secret string `json:"client_secret"`
}

func installed(path string) (client, error) {
	f, err := os.Open(path)
	if err != nil {
		return client{}, err
	}
	defer f.Close()
	var doc struct{ Installed client }
	data, err := io.ReadAll(io.LimitReader(f, 32769))
	if err != nil || len(data) > 32768 || json.Unmarshal(data, &doc) != nil ||
		!regexp.MustCompile("^[0-9]{1,30}[-a-z0-9]{1,160}\\.apps\\.googleusercontent\\.com$").MatchString(doc.Installed.ID) ||
		!regexp.MustCompile("^[A-Za-z0-9_-]{1,256}$").MatchString(doc.Installed.Secret) {
		return client{}, errors.New("invalid desktop client")
	}
	return doc.Installed, nil
}

// Never replace an existing path or follow a symlink.
func save(path string, value any) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	if err := json.NewEncoder(f).Encode(value); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

func receive(host, state string, deadline time.Time, store func(map[string]string) error, done chan<- error) http.Handler {
	var used atomic.Bool
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		reject := func() { http.Error(w, "Invalid or expired callback.", http.StatusBadRequest) }
		if r.Method != http.MethodGet || r.Host != host || r.URL.EscapedPath() != callback ||
			r.URL.IsAbs() || time.Now().After(deadline) || len(r.URL.RawQuery) > 8192 {
			reject()
			return
		}
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(state)) != 1 ||
			q.Has("iss") && q.Get("iss") != "https://accounts.google.com" ||
			q.Has("code") == q.Has("error") || q.Has("access_token") || q.Has("id_token") {
			reject()
			return
		}
		for _, v := range q {
			if len(v) != 1 {
				reject()
				return
			}
		}
		out := map[string]string{"state": state, "redirect": "http://" + host + callback}
		if q.Has("iss") {
			out["issuer"] = q.Get("iss")
		}
		if q.Has("error") {
			if q.Get("error") == "access_denied" {
				out["error"] = "access_denied"
			} else {
				out["error"] = "authorization_failed"
			}
		} else {
			code := q.Get("code")
			if len(code) > 4096 || !codePattern.MatchString(code) {
				reject()
				return
			}
			out["code"] = code
		}
		if !used.CompareAndSwap(false, true) {
			reject()
			return
		}
		err = store(out)
		if err != nil {
			http.Error(w, "Could not save callback.", http.StatusInternalServerError)
		} else {
			fmt.Fprintln(w, "Return to Coda and choose callback.json. Coda still needs to verify your account.")
		}
		done <- err
	})
}

func run(ctx context.Context, c client, home string) error {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer ln.Close()
	dir, err := os.MkdirTemp(home, "Coda-OAuth-")
	if err != nil {
		return err
	}
	defer os.Remove(dir)
	req, reply := filepath.Join(dir, "request.json"), filepath.Join(dir, "callback.json")
	defer os.Remove(req)
	defer os.Remove(reply)
	nonce := make([]byte, 32)
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	state := hex.EncodeToString(nonce)
	deadline := time.Now().Add(lifetime)
	request := map[string]any{"method": "oauth-desktop", "port": ln.Addr().(*net.TCPAddr).Port, "state": state,
		"deadline": deadline.UnixMilli(), "clientId": c.ID, "clientSecret": c.Secret}
	if err := save(req, request); err != nil {
		return err
	}
	done := make(chan error, 1)
	handler := receive(ln.Addr().String(), state, deadline, func(data map[string]string) error {
		return save(reply, data)
	}, done)
	srv := http.Server{Handler: handler, ReadHeaderTimeout: 4 * time.Second, WriteTimeout: 4 * time.Second,
		MaxHeaderBytes: 16384, ErrorLog: log.New(io.Discard, "", 0)}
	defer srv.Close()
	stopped := make(chan error, 1)
	go func() { stopped <- srv.Serve(ln) }()
	fmt.Println("Coda on macOS: select request.json in ~/" + filepath.Base(dir) + " within 5 minutes.")
	fmt.Println("Keep both files private. Press Ctrl+C after Coda finishes to clean up.")
	expires := time.NewTimer(time.Until(deadline))
	defer expires.Stop()
	select {
	case <-ctx.Done():
		return nil
	case <-expires.C:
		return errors.New("timeout")
	case err := <-stopped:
		return err
	case err := <-done:
		if err != nil {
			return err
		}
	}
	// Stop accepting requests and let the browser receive its response.
	limit, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	_ = srv.Shutdown(limit)
	_ = os.Remove(req)
	fmt.Println("Select callback.json in Coda now. Only Coda can confirm sign-in.")
	select {
	case <-ctx.Done():
	case <-expires.C:
	}
	return nil
}

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "Usage: oauth-desktop /path/to/desktop-client.json")
		os.Exit(2)
	}
	c, err := installed(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, "Unable to read a Google Desktop OAuth client file.")
		os.Exit(2)
	}
	home, err := os.UserHomeDir()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err != nil || run(ctx, c, home) != nil {
		fmt.Fprintln(os.Stderr, "Local callback failed or expired. Start a new sign-in.")
		os.Exit(1)
	}
}
