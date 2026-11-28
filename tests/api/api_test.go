// Tests for the game API in src/api, run against a real HTTP server and a real file
// on disk. GitHub is stood in for by a local HTTP server that serves latest.json.
//
// Run: go test ./...
package api_test

import (
	"bufio"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/curtiszimmerman/oblongelement.com/src/api"
)

const latestJSON = `{"version":"0.0.10-beta","notes":"New things.","files":{"apk":{"url":"https://example.invalid/a.apk","sha256":"ab","size":3}}}`

const game = "somewhere-valley"

// fakeGitHub serves latestJSON and counts how often it's asked.
func fakeGitHub(t *testing.T) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		io.WriteString(w, latestJSON)
	}))
	t.Cleanup(srv.Close)
	return srv, &hits
}

// startAPI runs the API with one game whose latest.json lives at latestURL, and
// returns its base URL and the path of the file pings are written to.
func startAPI(t *testing.T, latestURL string) (string, string) {
	t.Helper()
	base, pings, _ := startAPIWith(t, api.Config{Games: map[string]string{game: latestURL}})
	return base, pings
}

// startAPIWith runs the API with cfg, writing pings to a new temporary file. It
// also returns the server, so a test can close it underneath the HTTP server.
func startAPIWith(t *testing.T, cfg api.Config) (string, string, *api.Server) {
	t.Helper()
	cfg.PingsPath = filepath.Join(t.TempDir(), "pings.jsonl")
	handler, err := api.New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { handler.Close() })
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return srv.URL, cfg.PingsPath, handler
}

// bufferLog is a logger for tests that expect the server to log something.
func bufferLog() (*log.Logger, *strings.Builder) {
	var buf strings.Builder
	return log.New(&buf, "", 0), &buf
}

// post uses t.Error rather than t.Fatal, so it's safe to call from goroutines.
func post(t *testing.T, url, body string, headers map[string]string) (int, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if err != nil {
		t.Error(err)
		return 0, ""
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Error(err)
		return 0, ""
	}
	defer resp.Body.Close()
	reply, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(reply)
}

type record struct {
	Time      string          `json:"time"`
	IP        string          `json:"ip"`
	UserAgent string          `json:"user_agent"`
	Method    string          `json:"method"`
	Path      string          `json:"path"`
	Game      string          `json:"game"`
	Ping      string          `json:"ping"`
	Body      json.RawMessage `json:"body"`
}

func readRecords(t *testing.T, path string) []record {
	t.Helper()
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var records []record
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		var r record
		if err := json.Unmarshal(scanner.Bytes(), &r); err != nil {
			t.Fatalf("line isn't JSON: %q: %v", scanner.Text(), err)
		}
		records = append(records, r)
	}
	return records
}

func TestBothPingsAnswerWithTheLatestVersion(t *testing.T) {
	gh, _ := fakeGitHub(t)
	base, _ := startAPI(t, gh.URL)
	for _, ping := range []string{"install", "update"} {
		status, reply := post(t, base+"/api/games/"+game+"/v1/"+ping, `{"version":"0.0.9-beta"}`, nil)
		if status != http.StatusOK {
			t.Fatalf("%s: status %d", ping, status)
		}
		if reply != `{"latest":`+latestJSON+`}` {
			t.Fatalf("%s: reply %s", ping, reply)
		}
	}
}

func TestAPingIsWrittenAsOneLineWithTheConnectionAndTheWholeBody(t *testing.T) {
	gh, _ := fakeGitHub(t)
	base, pings := startAPI(t, gh.URL)
	before := time.Now().UTC().Add(-time.Second)

	// The body spans lines and has a field the spec doesn't know, to check it's kept whole on one line.
	body := "{\n  \"install_id\": \"x\",\n  \"build\": \"dev\",\n  \"surprise\": [1, 2]\n}"
	post(t, base+"/api/games/"+game+"/v1/install", body, map[string]string{"User-Agent": "SomewhereValley/0.0.9"})

	records := readRecords(t, pings)
	if len(records) != 1 {
		t.Fatalf("want 1 record, got %d", len(records))
	}
	r := records[0]
	if r.Game != game || r.Ping != "install" || r.Method != "POST" || r.Path != "/api/games/"+game+"/v1/install" {
		t.Fatalf("wrong request info: %+v", r)
	}
	if r.UserAgent != "SomewhereValley/0.0.9" {
		t.Fatalf("user agent %q", r.UserAgent)
	}
	if r.IP != "127.0.0.1" {
		t.Fatalf("ip %q", r.IP)
	}
	if string(r.Body) != `{"install_id":"x","build":"dev","surprise":[1,2]}` {
		t.Fatalf("body %s", r.Body)
	}
	at, err := time.Parse(time.RFC3339Nano, r.Time)
	if err != nil || at.Before(before) || at.After(time.Now().UTC().Add(time.Second)) || at.Location() != time.UTC {
		t.Fatalf("time %q: %v", r.Time, err)
	}
}

func TestTheClientIPComesFromTheProxysForwardedHeader(t *testing.T) {
	gh, _ := fakeGitHub(t)
	base, pings := startAPI(t, gh.URL)
	// Caddy's entry is the last one. Anything before it came from the client and can be made up.
	post(t, base+"/api/games/"+game+"/v1/update", `{}`, map[string]string{"X-Forwarded-For": "6.6.6.6, 203.0.113.9"})
	if ip := readRecords(t, pings)[0].IP; ip != "203.0.113.9" {
		t.Fatalf("ip %q", ip)
	}
}

func TestPingsAreAppendedAndSurviveARestart(t *testing.T) {
	gh, _ := fakeGitHub(t)
	pings := filepath.Join(t.TempDir(), "pings.jsonl")
	for i := 0; i < 2; i++ {
		handler, err := api.New(api.Config{Games: map[string]string{game: gh.URL}, PingsPath: pings})
		if err != nil {
			t.Fatal(err)
		}
		srv := httptest.NewServer(handler)
		post(t, srv.URL+"/api/games/"+game+"/v1/update", `{}`, nil)
		srv.Close()
		handler.Close()
	}
	if n := len(readRecords(t, pings)); n != 2 {
		t.Fatalf("want 2 records, got %d", n)
	}
}

func TestConcurrentPingsEachGetTheirOwnLine(t *testing.T) {
	gh, _ := fakeGitHub(t)
	base, pings := startAPI(t, gh.URL)
	const n = 50
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			post(t, base+"/api/games/"+game+"/v1/update", `{"device":"`+strings.Repeat("x", 3000)+`"}`, nil)
		}()
	}
	wg.Wait()
	if got := len(readRecords(t, pings)); got != n {
		t.Fatalf("want %d records, got %d", n, got)
	}
}

func TestLatestIsFetchedOnceAndKept(t *testing.T) {
	gh, hits := fakeGitHub(t)
	base, _ := startAPI(t, gh.URL)
	post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil)
	post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil)
	if got := hits.Load(); got != 1 {
		t.Fatalf("latest.json fetched %d times", got)
	}
}

func TestLatestIsNullWhenGitHubCantBeReached(t *testing.T) {
	gh, _ := fakeGitHub(t)
	gh.Close()
	logger, logged := bufferLog()
	base, pings, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, Log: logger})
	status, reply := post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil)
	if status != http.StatusOK || reply != `{"latest":null}` {
		t.Fatalf("status %d, reply %s", status, reply)
	}
	if n := len(readRecords(t, pings)); n != 1 {
		t.Fatalf("the ping should still be written, got %d records", n)
	}
	if !strings.Contains(logged.String(), "couldn't fetch "+game+"'s latest.json") {
		t.Fatalf("log: %q", logged.String())
	}
}

// The game resends its install ping until it gets a 200, so a ping we failed to
// keep must not get one.
func TestAPingThatCantBeWrittenGetsAnError(t *testing.T) {
	gh, _ := fakeGitHub(t)
	logger, logged := bufferLog()
	base, _, server := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, Log: logger})
	server.Close()
	status, reply := post(t, base+"/api/games/"+game+"/v1/install", `{}`, nil)
	if status != http.StatusInternalServerError {
		t.Fatalf("status %d, reply %s", status, reply)
	}
	if !strings.Contains(logged.String(), "couldn't write a ping") {
		t.Fatalf("log: %q", logged.String())
	}
}

func TestLatestCanComeFromALocalFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "latest.json")
	if err := os.WriteFile(file, []byte(latestJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	handler, err := api.New(api.Config{
		Games:      map[string]string{game: "http://127.0.0.1:1/never-asked"},
		LatestFile: file,
		PingsPath:  filepath.Join(t.TempDir(), "pings.jsonl"),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer handler.Close()
	srv := httptest.NewServer(handler)
	defer srv.Close()
	if _, reply := post(t, srv.URL+"/api/games/"+game+"/v1/update", `{}`, nil); reply != `{"latest":`+latestJSON+`}` {
		t.Fatalf("reply %s", reply)
	}
}

func TestBadRequestsAreRefusedAndNotWritten(t *testing.T) {
	gh, _ := fakeGitHub(t)
	base, pings := startAPI(t, gh.URL)
	cases := []struct {
		name, path, body string
		want             int
	}{
		{"unknown game", "/api/games/other-game/v1/update", `{}`, 404},
		{"unknown ping", "/api/games/" + game + "/v1/delete", `{}`, 404},
		{"unknown version", "/api/games/" + game + "/v2/update", `{}`, 404},
		{"extra path", "/api/games/" + game + "/v1/update/more", `{}`, 404},
		{"array", "/api/games/" + game + "/v1/update", `[1, 2]`, 400},
		{"not json", "/api/games/" + game + "/v1/update", `not json`, 400},
		{"empty", "/api/games/" + game + "/v1/update", ``, 400},
		{"trailing junk", "/api/games/" + game + "/v1/update", `{} {}`, 400},
		{"too big", "/api/games/" + game + "/v1/update", `{"x":"` + strings.Repeat("y", 5000) + `"}`, 400},
	}
	for _, c := range cases {
		status, reply := post(t, base+c.path, c.body, nil)
		if status != c.want {
			t.Errorf("%s: want %d, got %d", c.name, c.want, status)
		}
		var parsed map[string]string
		if json.Unmarshal([]byte(reply), &parsed) != nil || parsed["error"] == "" {
			t.Errorf("%s: reply should be a JSON error, got %s", c.name, reply)
		}
	}

	resp, err := http.Get(base + "/api/games/" + game + "/v1/update")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("GET: want 405, got %d", resp.StatusCode)
	}

	if n := len(readRecords(t, pings)); n != 0 {
		t.Fatalf("refused requests were written: %d records", n)
	}
}

func TestNewFailsWhenThePingsFileCantBeOpened(t *testing.T) {
	_, err := api.New(api.Config{
		Games:     map[string]string{game: "http://127.0.0.1:1/"},
		PingsPath: filepath.Join(t.TempDir(), "missing-dir", "pings.jsonl"),
	})
	if err == nil {
		t.Fatal("want an error")
	}
}
