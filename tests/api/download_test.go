// Tests for the download endpoint, which sends the site's download buttons on to the
// newest build named in latest.json.
package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/curtiszimmerman/oblongelement.com/src/api"
)

// noRedirects is a client that hands back redirects instead of following them.
var noRedirects = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func download(t *testing.T, method, url string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := noRedirects.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	return resp
}

func TestDownloadRedirectsToTheNewestBuild(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _ := startAPI(t, gh.URL)
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		resp := download(t, method, base+"/api/games/"+game+"/v1/download/apk")
		if resp.StatusCode != http.StatusFound || resp.Header.Get("Location") != "https://example.invalid/a.apk" {
			t.Errorf("%s: status %d, location %q", method, resp.StatusCode, resp.Header.Get("Location"))
		}
	}
}

func TestDownloadFollowsARefresh(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, RefreshToken: token})
	download(t, http.MethodGet, base+"/api/games/"+game+"/v1/download/apk") // caches latestJSON
	gh.serve(http.StatusOK, `{"version":"0.0.11-beta","files":{"apk":{"url":"https://example.invalid/b.apk"}}}`)
	refresh(t, base, game, "Bearer "+token)
	if loc := download(t, http.MethodGet, base+"/api/games/"+game+"/v1/download/apk").Header.Get("Location"); loc != "https://example.invalid/b.apk" {
		t.Fatalf("location %q", loc)
	}
}

func TestDownloadOfABuildThatIsntThereIsNotFound(t *testing.T) {
	gh := fakeReleases(t, `{"version":"1","files":{"apk":{"url":"https://example.invalid/a.apk"},"deb":{"url":"http://example.invalid/plain.deb"}}}`)
	base, _ := startAPI(t, gh.URL)
	cases := map[string]string{
		"package latest.json doesn't list": "/api/games/" + game + "/v1/download/appimage",
		"url that isn't https":             "/api/games/" + game + "/v1/download/deb",
		"unknown game":                     "/api/games/other-game/v1/download/apk",
		"no package":                       "/api/games/" + game + "/v1/download",
		"extra path":                       "/api/games/" + game + "/v1/download/apk/more",
	}
	for name, path := range cases {
		if resp := download(t, http.MethodGet, base+path); resp.StatusCode != http.StatusNotFound {
			t.Errorf("%s: status %d", name, resp.StatusCode)
		}
	}
}

func TestDownloadWhenThereIsNoReleaseYetIsNotFound(t *testing.T) {
	gh := fakeReleases(t, "Not Found")
	gh.serve(http.StatusNotFound, "Not Found")
	logger, logged := bufferLog()
	base, _, _ := startAPIWith(t, api.Config{Games: map[string]string{game: gh.URL}, Log: logger})
	if resp := download(t, http.MethodGet, base+"/api/games/"+game+"/v1/download/apk"); resp.StatusCode != http.StatusNotFound {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if !strings.Contains(logged.String(), "couldn't fetch "+game+"'s latest.json") {
		t.Fatalf("log: %q", logged.String())
	}
}

func TestDownloadOnlyTakesGetAndHead(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, _ := startAPI(t, gh.URL)
	resp := download(t, http.MethodPost, base+"/api/games/"+game+"/v1/download/apk")
	if resp.StatusCode != http.StatusMethodNotAllowed || resp.Header.Get("Allow") != "GET, HEAD" {
		t.Fatalf("status %d, allow %q", resp.StatusCode, resp.Header.Get("Allow"))
	}
}

func TestDownloadIsNotWrittenAsAPing(t *testing.T) {
	gh := fakeReleases(t, latestJSON)
	base, pings := startAPI(t, gh.URL)
	download(t, http.MethodGet, base+"/api/games/"+game+"/v1/download/apk")
	if n := len(readRecords(t, pings)); n != 0 {
		t.Fatalf("downloads were written: %d records", n)
	}
}
