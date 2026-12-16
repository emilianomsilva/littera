package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"littera-go/pkg/api"
	"littera-go/pkg/store"
)

func main() {
	var (
		portFlag    = flag.Int("port", 0, "port to listen (0 = random)")
		tokenFile   = flag.String("token-file", "", "write auth token here")
		dataDir     = flag.String("data-dir", "", "user data dir (session-v1.json lives here)")
		sessionPath = flag.String("session", "", "explicit session-v1.json path")
	)
	flag.Parse()

	token := os.Getenv("LITTERA_GO_TOKEN")
	if token == "" {
		var b [32]byte
		_, _ = rand.Read(b[:])
		token = hex.EncodeToString(b[:])
	}

	dataDirVal := *dataDir
	if dataDirVal == "" {
		if h, err := os.UserHomeDir(); err == nil {
			// mimic Tauri app_data_dir com.littera.ide
			dataDirVal = filepath.Join(h, ".local", "share", "com.littera.ide")
		} else {
			dataDirVal = "."
		}
	}
	sessPath := *sessionPath
	if sessPath == "" {
		sessPath = filepath.Join(dataDirVal, "session-v1.json")
	}
	_ = os.MkdirAll(filepath.Dir(sessPath), 0755)

	st := store.Load(sessPath)
	srv := api.NewServer(st)
	if len(flag.Args()) > 0 {
		srv.Core.OsOpenFiles(flag.Args())
	}
	mux := http.NewServeMux()
	srv.Routes(mux, token)

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *portFlag))
	if err != nil {
		log.Fatalf("listen: %v", err)
	}
	addr := ln.Addr().String()
	_, port, _ := net.SplitHostPort(addr)
	fmt.Printf("LITTERA_GO_PORT=%s\n", port)
	fmt.Printf("LITTERA_GO_TOKEN=%s\n", token)
	fmt.Printf("LITTERA_GO_SESSION=%s\n", sessPath)
	if *tokenFile != "" {
		_ = os.WriteFile(*tokenFile, []byte(token+"\n"+port+"\n"), 0600)
	}
	log.Printf("littera-go listening on %s session=%s", addr, sessPath)

	httpSrv := &http.Server{Handler: mux}
	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serveErr := make(chan error, 1)
	go func() { serveErr <- httpSrv.Serve(ln) }()

	select {
	case err := <-serveErr:
		srv.Core.Shutdown()
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("serve: %v", err)
		}
	case <-sigCtx.Done():
		log.Printf("littera-go shutting down")
		// Close the event stream (ends SSE handlers) and flush pending async session state.
		srv.Core.Shutdown()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := httpSrv.Shutdown(ctx); err != nil {
			_ = httpSrv.Close()
		}
	}
}
