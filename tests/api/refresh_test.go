// Tests for the refresh endpoint, which a release script calls to make the server
// fetch latest.json right away instead of waiting out its cache.
package api_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/curtiszimmerman/oblongelement.com/src/api"
)

const token = "s3cret-refresh-token"

// releases stands in for GitHub, and a test can change what it serves between requests.
type releases struct {
	*httptest.Server
	hits   atomic.Int32
	mu     sync.Mutex
	body   string
	status int
}

func fakeReleases(t *testing.T, body string) *releases {
	t.Helper()
	r := &releases{body: body, status: http.StatusOK}
	r.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		r.hits.Add(1)
		r.mu.Lock()
		defer r.mu.Unlock()
		w.WriteHeader(r.status)
		io.WriteString(w, r.body)
	}))
	t.Cleanup(r.Close)
	return r
}

func (r *releases) serve(status int, body string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.status, r.body = status, body
}

func refresh(t *testing.T, base, game, authorization string) (int, string) {
	t.Helper()
	headers := map[string]string{}
	if authorization != "" {
		headers["Authorization"] = authorization
	}
	return post(t, base+"/api/games/"+game+"/v1/refresh", "", headers)
}

const newerJSON = `{"version":"0.0.11-beta","notes":"Newer things.","files":{}}`

func TestRefreshFetchesLatestRightAwayAndPingsGetTheNewVersion(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, RefreshToken: token})

	post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil) // caches latestJSON
	gh.serve(http.StatusOK, newerJSON)

	status, reply := refresh(t, base, game, "Bearer "+token)
	if status != http.StatusOK || reply != `{"latest":`+newerJSON+`}` {
		t.Fatalf("refresh: status %d, reply %s", status, reply)
	}
	if _, reply := post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil); reply != `{"latest":`+newerJSON+`}` {
		t.Fatalf("a ping after the refresh got %s", reply)
	}
	if got := gh.hits.Load(); got != 2 {
		t.Fatalf("latest.json fetched %d times", got)
	}
}

func TestRefreshWithoutTheRightTokenIsRefused(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, RefreshToken: token})
	for _, authorization := range []string{"", "Bearer wrong", "Bearer " + token + "x", token, "Basic " + token, "Bearer "} {
		status, reply := refresh(t, base, game, authorization)
		if status != http.StatusUnauthorized || !strings.Contains(reply, `"error"`) {
			t.Errorf("%q: status %d, reply %s", authorization, status, reply)
		}
	}
	if got := gh.hits.Load(); got != 0 {
		t.Fatalf("latest.json fetched %d times", got)
	}
}

// With no token set, there's no token to match, so the endpoint doesn't exist.
// Otherwise an empty "Bearer " would match an empty token.
func TestRefreshIsOffWhenNoTokenIsSet(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _ := startAPI(t, gh.URL)
	for _, authorization := range []string{"", "Bearer "} {
		if status, _ := refresh(t, base, game, authorization); status != http.StatusNotFound {
			t.Errorf("%q: status %d", authorization, status)
		}
	}
}

func TestRefreshOfAnUnknownGameOrWithGetIsRefused(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, RefreshToken: token})
	if status, _ := refresh(t, base, "other-game", "Bearer "+token); status != http.StatusNotFound {
		t.Errorf("unknown game: status %d", status)
	}
	resp, err := http.Get(base + "/api/games/" + game + "/v1/refresh")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("GET: status %d", resp.StatusCode)
	}
}

// A refresh that fails mustn't throw away a good version the games are being told about.
func TestAFailedRefreshSaysSoAndKeepsTheCachedVersion(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	logger, logged := bufferLog()
	base, _, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, RefreshToken: token, Log: logger})

	post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil) // caches latestJSON
	gh.serve(http.StatusInternalServerError, "oops")

	status, reply := refresh(t, base, game, "Bearer "+token)
	if status != http.StatusBadGateway || !strings.Contains(reply, "500") {
		t.Fatalf("refresh: status %d, reply %s", status, reply)
	}
	if _, reply := post(t, base+"/api/games/"+game+"/v1/update", `{}`, nil); reply != `{"latest":`+latestJSON+`}` {
		t.Fatalf("a ping after the failed refresh got %s", reply)
	}
	if !strings.Contains(logged.String(), "couldn't refresh "+game+"'s latest.json") {
		t.Fatalf("log: %q", logged.String())
	}
}

func TestRefreshIsNotWrittenAsAPing(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, pings, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, RefreshToken: token})
	refresh(t, base, game, "Bearer "+token)
	refresh(t, base, game, "Bearer wrong")
	if n := len(readRecords(t, pings)); n != 0 {
		t.Fatalf("refreshes were written: %d records", n)
	}
}
