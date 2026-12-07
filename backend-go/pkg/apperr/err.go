package apperr

import "encoding/json"
import "net/http"

type AppError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func New(code, msg string) *AppError { return &AppError{Code: code, Message: msg} }

func (e *AppError) Error() string { return e.Code + ": " + e.Message }

func Write(w http.ResponseWriter, status int, code, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(AppError{Code: code, Message: msg})
}

func FromErr(w http.ResponseWriter, err error) {
	if ae, ok := err.(*AppError); ok {
		Write(w, HTTPStatusFor(ae.Code), ae.Code, ae.Message)
		return
	}
	Write(w, http.StatusInternalServerError, "internal", err.Error())
}

func HTTPStatusFor(code string) int {
	switch code {
	case "unauthorized":
		return http.StatusForbidden
	case "missing", "needs_path":
		return http.StatusNotFound
	case "conflict", "already_open", "exists", "busy":
		return http.StatusConflict
	case "owner", "transferring":
		return http.StatusLocked
	case "use_pty":
		return http.StatusNotImplemented
	default:
		return http.StatusBadRequest
	}
}
