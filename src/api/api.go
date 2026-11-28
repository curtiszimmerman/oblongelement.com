// Package api takes in the install and update pings our games send (see
// docs/game-api.md). Every ping is appended to a file as one line of JSON, and the
// reply tells the game what its newest version is.
package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	maxBody = 4096
	// How long a fetched latest.json is kept before asking GitHub again.
	latestTTL    = 5 * time.Minute
	fetchTimeout = 10 * time.Second
	// latest.json is a few hundred bytes. This is only there so a broken URL can't
	// make us read something huge.
	maxLatest = 1 << 20
)

var pings = map[string]bool{"install": true, "update": true}

type Config struct {
	// Games maps each game's name, as it appears in the URL, to the address of its latest.json.
	Games map[string]string
	// LatestFile, when set, is read for every game's newest version instead of fetching it.
	LatestFile string
	// PingsPath is the file pings are appended to, one JSON object per line.
	PingsPath string
	// Log gets the errors the games never see. It defaults to the standard logger.
	Log *log.Logger
}

type Server struct {
	cfg    Config
	log    *log.Logger
	client *http.Client

	// The handler runs every request on its own goroutine, so writes to the pings
	// file take turns to keep lines from interleaving.
	writeMu sync.Mutex
	pings   *os.File

	latestMu sync.Mutex
	latest   map[string]cachedLatest
}

type cachedLatest struct {
	fetchedAt time.Time
	value     json.RawMessage // nil when it couldn't be had, which the reply shows as null
}

// record is one line of the pings file.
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

// New opens (or creates) the pings file. The directory it's in has to exist already.
func New(cfg Config) (*Server, error) {
	f, err := os.OpenFile(cfg.PingsPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o640)
	if err != nil {
		return nil, fmt.Errorf("opening the pings file: %w", err)
	}
	logger := cfg.Log
	if logger == nil {
		logger = log.Default()
	}
	return &Server{
		cfg:    cfg,
		log:    logger,
		client: &http.Client{Timeout: fetchTimeout},
		pings:  f,
		latest: map[string]cachedLatest{},
	}, nil
}

// Close closes the pings file. Pings that arrive after this get a 500.
func (s *Server) Close() error {
	return s.pings.Close()
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The path is /api/games/<game>/v1/<ping>.
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 || parts[0] != "api" || parts[1] != "games" || parts[3] != "v1" || !pings[parts[4]] {
		reply(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	game, ping := parts[2], parts[4]
	if _, ok := s.cfg.Games[game]; !ok {
		reply(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		reply(w, http.StatusMethodNotAllowed, map[string]string{"error": "use POST"})
		return
	}

	// We read one byte past the limit so we can tell a body that's too big from one
	// that's exactly at it.
	body, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil || len(body) > maxBody {
		reply(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("the body must be a JSON object of at most %d bytes", maxBody)})
		return
	}
	if !isJSONObject(body) {
		reply(w, http.StatusBadRequest, map[string]string{"error": "the body must be a JSON object"})
		return
	}

	err = s.write(record{
		Time:      time.Now().UTC().Format(time.RFC3339Nano),
		IP:        clientIP(r),
		UserAgent: r.UserAgent(),
		Method:    r.Method,
		Path:      r.URL.Path,
		Game:      game,
		Ping:      ping,
		Body:      body,
	})
	if err != nil {
		s.log.Printf("couldn't write a ping: %v", err)
		reply(w, http.StatusInternalServerError, map[string]string{"error": "couldn't store the ping"})
		return
	}
	reply(w, http.StatusOK, map[string]json.RawMessage{"latest": s.latestFor(game)})
}

// isJSONObject is true for exactly one JSON object, with nothing after it.
func isJSONObject(body []byte) bool {
	trimmed := bytes.TrimSpace(body)
	return json.Valid(trimmed) && len(trimmed) > 0 && trimmed[0] == '{'
}

// clientIP is the address of whoever sent the request. In production only Caddy can
// reach us, and the last X-Forwarded-For entry is the one Caddy added, so it can be
// trusted. Entries before it come from the client and can say anything. Without the
// header (a direct request, like in dev) it's the address of the connection.
func clientIP(r *http.Request) string {
	if forwarded := r.Header.Values("X-Forwarded-For"); len(forwarded) > 0 {
		entries := strings.Split(forwarded[len(forwarded)-1], ",")
		if ip := strings.TrimSpace(entries[len(entries)-1]); ip != "" {
			return ip
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// write appends the record to the pings file as one line. The encoder squeezes the
// game's body onto that line even if it was sent spread over several.
func (s *Server) write(rec record) error {
	var line bytes.Buffer
	enc := json.NewEncoder(&line)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(rec); err != nil {
		return err
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := s.pings.Write(line.Bytes())
	return err
}

// latestFor is the game's latest.json, or nil if it can't be had right now.
func (s *Server) latestFor(game string) json.RawMessage {
	if s.cfg.LatestFile != "" {
		value, err := os.ReadFile(s.cfg.LatestFile)
		if err != nil || !json.Valid(value) {
			s.log.Printf("couldn't read %s: %v", s.cfg.LatestFile, err)
			return nil
		}
		return value
	}

	// Holding the lock while fetching means a slow GitHub holds up replies for up to
	// fetchTimeout, once every latestTTL. In exchange, a burst of pings asks GitHub
	// only once.
	s.latestMu.Lock()
	defer s.latestMu.Unlock()
	if cached, ok := s.latest[game]; ok && time.Since(cached.fetchedAt) < latestTTL {
		return cached.value
	}
	value, err := s.fetchLatest(s.cfg.Games[game])
	if err != nil {
		s.log.Printf("couldn't fetch %s's latest.json: %v", game, err)
	}
	s.latest[game] = cachedLatest{fetchedAt: time.Now(), value: value}
	return value
}

func (s *Server) fetchLatest(url string) (json.RawMessage, error) {
	resp, err := s.client.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s answered %s", url, resp.Status)
	}
	value, err := io.ReadAll(io.LimitReader(resp.Body, maxLatest))
	if err != nil {
		return nil, err
	}
	if !json.Valid(value) {
		return nil, fmt.Errorf("%s isn't valid JSON", url)
	}
	return value, nil
}

func reply(w http.ResponseWriter, status int, data any) {
	body, err := json.Marshal(data)
	if err != nil {
		// Only reachable if latest.json were invalid, and we check that before keeping it.
		status, body = http.StatusInternalServerError, []byte(`{"error":"internal error"}`)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", fmt.Sprint(len(body)))
	w.WriteHeader(status)
	w.Write(body)
}
