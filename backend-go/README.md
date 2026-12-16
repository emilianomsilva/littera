# littera-go — backend separado em Go

Daemon HTTP localhost que é dono de toda regra de negócio. O Tauri vira shim fino (spawn + dialog + janelas), o frontend fala `fetch` via `frontend/src/api.ts` (gerado a partir de `api-go.ts` unificado).

## Rodar

```bash
cd backend-go
go vet ./... && go test ./...
go run ./cmd/littera-go --port 4173 --session /tmp/session.json
# ou
LITTERA_GO_TOKEN=dev go run ./cmd/littera-go --port 0 --data-dir ~/.local/share/com.littera.ide
```

Env: `LITTERA_GO_TOKEN` (gerado se vazio). Anuncia `LITTERA_GO_PORT`, `LITTERA_GO_TOKEN` no stdout e `--token-file`.

## Endpoints (ver api/openapi.yaml)

Unificados (quebra proposital com `littera_*` vs `workspace_*` do Rust):
- `GET /healthz`, `GET /version`
- `GET /v1/bootstrap?window=main`, `POST /v1/auth/authorize`
- `POST /v1/workspaces/open`, `GET /v1/workspaces/list?path=`
- `POST /v1/fs/read|write|create|delete`, `POST /v1/fs/rename`, `GET /v1/fs/info|exists`
- `POST /v1/documents/open|sync|save|read|accept-reload|forget`, `POST /v1/window/state`
- `POST /v1/search`, `POST /v1/search/cancel`, `GET /v1/files/list`
- `POST /v1/wikilinks/preview|apply`, `POST /v1/replace`
- `POST /v1/watch`, `POST /v1/unwatch`, `GET /v1/events` (SSE)
- `POST /v1/markdown/render`, `POST /v1/typst/svg|pdf`, `POST /v1/typst/export-pdf`, `GET /v1/typst/status`
- `GET /v1/pandoc/status`, `POST /v1/pandoc/convert|import`
- `POST /v1/images/save`, `GET /v1/images/read`, `POST /v1/export/html`
- `POST /v1/pty`, `POST /v1/pty/:id/write|key|resize|snapshot|scroll`, `DELETE /v1/pty/:id`
- `POST /v1/exec` → 501 `use_pty` (stub preservado, usar PTY)
- `GET /v1/toolchain/status?name=`, `POST /v1/toolchain/download|ensure`
- `POST /v1/os/open-files`, `GET /v1/os/pending-files`, `POST /v1/mermaid/fix`

Erros: `{code,message}` com HTTP mapeado (403 unauthorized, 404 missing, 409 conflict/exists, 423 owner, 501 use_pty).

## Segurança

- Só `127.0.0.1`, `Authorization: Bearer <token>`.
- `ValidatePath` absoluta sem `..`/NUL; `Canonical` com `EvalSymlinks` (anti symlink-escape).
- `AtomicWrite` com rename + preservação de permissão.
- Sessão `session-v1.json` compatível com Rust (version:1 camelCase), backup `.corrupt-backup`.

## Notas de port

- Busca limitada 1000 matches / 10k files / 5MiB, ignora `.git,node_modules,target,dist`, inclui `.md,.typ,.bib,.yml`.
- Typst via binário `typst` (`PATH` ou `~/.littera/tools/typst`), scratch por doc `.littera-tmp-{pid}-{hash}.typ`.
- PTY via `creack/pty`, grid simplificado com `generation` para polling igual ao frontend atual.
