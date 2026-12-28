package services

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Stable binding IDs matching frontend/bindings/littera/services/appservice.ts.
const (
	pickFileBindingID   uint32 = 1057923588
	pickFolderBindingID uint32 = 2414635914
	pickImportBindingID uint32 = 201101759
	pickSaveBindingID   uint32 = 1326472783
)

var (
	fileDialogFilters = [][2]string{
		{"Documents", "*.md;*.markdown;*.typ;*.txt;*.bib;*.tex;*.ltx;*.latex;*.yml;*.yaml;*.json"},
		{"All Files", "*.*"},
	}
	importDialogFilters = [][2]string{
		{"Documents", "*.docx;*.odt;*.epub;*.html"},
	}
)

// RegisterDialogBindingIDs maps DialogService's picker methods onto the
// AppService binding IDs used by the frontend. The Blood sidecar shell does
// not bind AppService, but the webview still invokes these picker bindings
// for native OS dialogs.
func RegisterDialogBindingIDs() {
	application.RegisterBindingMethodID((*DialogService).PickFile, pickFileBindingID)
	application.RegisterBindingMethodID((*DialogService).PickFolder, pickFolderBindingID)
	application.RegisterBindingMethodID((*DialogService).PickImport, pickImportBindingID)
	application.RegisterBindingMethodID((*DialogService).PickSave, pickSaveBindingID)
}

// DialogService exposes only the native OS pickers so the Blood sidecar
// launcher can keep native dialogs interactive without binding the Go backend.
type DialogService struct {
	mu      sync.Mutex
	lastDir string
}

func activeWindow(app *application.App) application.Window {
	if app == nil || app.Window == nil {
		return nil
	}
	if w := app.Window.Current(); w != nil {
		return w
	}
	if all := app.Window.GetAll(); len(all) > 0 {
		return all[0]
	}
	return nil
}

func showOpenDialog(title, defaultDir string, dirsOnly bool, buttonText string, filters [][2]string) (string, error) {
	app := wailsApp()
	if app == nil || app.Dialog == nil {
		return "", fmt.Errorf("native dialogs unavailable")
	}
	dlg := app.Dialog.OpenFile().SetTitle(title)
	if dirsOnly {
		dlg.SetButtonText(buttonText).
			CanChooseDirectories(true).
			CanChooseFiles(false).
			CanCreateDirectories(true)
	} else {
		for _, f := range filters {
			dlg.AddFilter(f[0], f[1])
		}
	}
	if win := activeWindow(app); win != nil {
		dlg.AttachToWindow(win)
	}
	if defaultDir != "" {
		dlg.SetDirectory(defaultDir)
	}
	return dlg.PromptForSingleSelection()
}

func showSaveDialog(defaultName, defaultDir string) (string, error) {
	if defaultName == "" {
		defaultName = "Untitled.md"
	}
	app := wailsApp()
	if app == nil || app.Dialog == nil {
		return "", fmt.Errorf("native dialogs unavailable")
	}
	dlg := app.Dialog.SaveFile().SetFilename(defaultName)
	if win := activeWindow(app); win != nil {
		dlg.AttachToWindow(win)
	}
	if defaultDir != "" {
		dlg.SetDirectory(defaultDir)
	}
	return dlg.PromptForSingleSelection()
}

func (s *DialogService) rememberedDir() string {
	s.mu.Lock()
	dir := s.lastDir
	s.mu.Unlock()
	if dir != "" {
		return dir
	}
	if home, err := os.UserHomeDir(); err == nil {
		return home
	}
	return ""
}

func (s *DialogService) rememberPath(path string) {
	dir := filepath.Dir(path)
	if st, err := os.Stat(path); err == nil && st.IsDir() {
		dir = path
	}
	if dir == "" {
		return
	}
	s.mu.Lock()
	s.lastDir = dir
	s.mu.Unlock()
}

func (s *DialogService) PickFolder() (string, error) {
	path, err := showOpenDialog("Open Workspace Folder", s.rememberedDir(), true, "Select Folder", nil)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(path) == "" {
		return "", fmt.Errorf("cancelled: no folder selected")
	}
	s.rememberPath(path)
	return path, nil
}

func (s *DialogService) PickFile() (string, error) {
	path, err := showOpenDialog("Open File", s.rememberedDir(), false, "", fileDialogFilters)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(path) == "" {
		return "", fmt.Errorf("cancelled: no file selected")
	}
	s.rememberPath(path)
	return path, nil
}

func (s *DialogService) PickSave(defaultName string) (string, error) {
	path, err := showSaveDialog(defaultName, s.rememberedDir())
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(path) == "" {
		return "", fmt.Errorf("cancelled: no destination selected")
	}
	s.rememberPath(path)
	return path, nil
}

func (s *DialogService) PickImport() (string, error) {
	path, err := showOpenDialog("Import Document", s.rememberedDir(), false, "", importDialogFilters)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(path) == "" {
		return "", fmt.Errorf("cancelled: no file selected")
	}
	s.rememberPath(path)
	return path, nil
}
