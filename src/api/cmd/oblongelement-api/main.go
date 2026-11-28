// oblongelement-api takes in the install and update pings our games send and
// appends each one to a file as a line of JSON. See docs/game-api.md.
//
// Run it locally:
//
//	go run ./src/api/cmd/oblongelement-api --pings data/pings.jsonl
//	go run ./src/api/cmd/oblongelement-api --latest /path/to/latest.json   # answer from a local file instead of GitHub
package main

import (
	"flag"
	"log"
	"net/http"
	"time"

	"github.com/curtiszimmerman/oblongelement.com/src/api"
)

// Each game's latest.json, which GitHub serves from the newest release of its releases repo.
var games = map[string]string{
	"somewhere-valley": "https://github.com/curtiszimmerman/somewhere-valley-releases/releases/latest/download/latest.json",
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8090", "address to listen on")
	pingsPath := flag.String("pings", "data/pings.jsonl", "file to append pings to; its directory must exist")
	latestFile := flag.String("latest", "", "answer with this latest.json instead of fetching it from GitHub")
	flag.Parse()

	server, err := api.New(api.Config{Games: games, LatestFile: *latestFile, PingsPath: *pingsPath})
	if err != nil {
		log.Fatal(err)
	}
	defer server.Close()

	// These are the internet's requests (through Caddy), so a slow or stuck client
	// can't hold a connection forever. The write timeout leaves room for a reply
	// that waits on a slow GitHub.
	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           server,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Printf("game API on http://%s/api/games/<game>/v1/{install,update}, writing pings to %s", *addr, *pingsPath)
	log.Fatal(httpServer.ListenAndServe())
}
