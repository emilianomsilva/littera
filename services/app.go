package services

import (
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"

	"littera-go/pkg/bib"
	"littera-go/pkg/core"
	"littera-go/pkg/fsapi"
	"littera-go/pkg/pandoc"
	"littera-go/pkg/project"
	"littera-go/pkg/proofing"
	"littera-go/pkg/search"
	"littera-go/pkg/store"
	"littera-go/pkg/tinymist"
	"littera-go/pkg/toolchain"
	"littera-go/pkg/typst"
	"littera-go/pkg/watch"
)

// Shared DTOs (same JSON as HTTP API, reused by Wails bindings).
type FileEntry = fsapi.FileEntry
type WriteOutcome = fsapi.WriteOutcome
type Document = store.Document
type PaneState = store.PaneState
type SearchResponse = search.SearchResponse
type FileListResponse = search.FileListResponse
type TagCount = search.TagCount
type GraphResponse = search.GraphResponse
type RenameTagResult = search.RenameTagResult
type WikilinkPreview = search.WikilinkPreview
type WikilinkFilePreview = search.WikilinkFilePreview
type WikilinkApplyResult = search.WikilinkApplyResult
type ReplaceResult = search.ReplaceResult
type CitationsResult = core.CitationsResult
type FormattedCitation = bib.FormattedCitation
type ProjectDescriptor = project.Descriptor
type ProjectCombineResult = project.CombineResult
type ProjectLocateResult = core.ProjectLocateResult
type ProofStatus = proofing.ProofStatus
type SpellIssue = proofing.SpellIssue
type WritingIssue = proofing.WritingIssue
type ReadabilityScores = proofing.Readability
type PandocConvertOptions = pandoc.ConvertOptions
type BootstrapState = core.BootstrapState
type WindowStateArgs = core.WindowStateArgs
type SearchArgs = core.SearchArgs
type ReplaceArgs = core.ReplaceArgs
type TypstDiag = typst.Diagnostic
type TypstSvgResult = core.TypstSvgResult
type ToolStatus = core.ToolStatus
type PtySnapshot = core.PtySnapshot
type PtyCell = core.PtyCell
type TypstCompletionItem = tinymist.CompletionItem
type TypstLspLocation = tinymist.Location

// AppService is the single Wails service. The app only calls host binaries
// (terminal shell, typst, pandoc) via os/exec on the user's computer.
type AppService struct {
	core    *core.Service
	store   *store.Store
	EventCh chan watch.Event
}

func NewAppService(sessionPath string) *AppService {
	st := store.Load(sessionPath)
	c := core.NewService(st)
	return &AppService{
		core:    c,
		store:   st,
		EventCh: c.EventCh,
	}
}

// --- bootstrap / auth ---

func (s *AppService) Bootstrap(window string) (BootstrapState, error) {
	return s.core.Bootstrap(window), nil
}

func (s *AppService) AcknowledgeRecovery() error {
	return s.core.AcknowledgeRecovery()
}

func (s *AppService) Shutdown() {
	s.core.Shutdown()
}

func (s *AppService) AuthAuthorize(path string) (string, error) {
	return s.store.AuthorizeFile(path)
}

// --- workspaces / fs (unified DTO) ---

func (s *AppService) WorkspaceOpen(path string, window string) ([]FileEntry, error) {
	return s.core.WorkspaceOpen(path, window)
}

func (s *AppService) WorkspaceClose(path string, window string) error {
	return s.core.WorkspaceClose(path, window)
}

func (s *AppService) WorkspaceList(path string) ([]FileEntry, error) {
	return fsapi.ListWorkspace(s.store, path)
}

func (s *AppService) FsRead(path string) (string, error) {
	return fsapi.ReadFile(s.store, path)
}

func (s *AppService) FsWrite(path, content string, expected *string) (WriteOutcome, error) {
	out, err := fsapi.WriteFile(s.store, path, content, expected)
	if err == nil {
		s.core.InvalidateAnalysis()
	}
	return out, err
}

func (s *AppService) FsCreate(path string, isDir bool) error {
	err := fsapi.CreateFile(s.store, path, isDir)
	if err == nil {
		s.core.InvalidateAnalysis()
	}
	return err
}

func (s *AppService) FsDelete(path string) error {
	s.store.Mu.Lock()
	docs := append([]Document{}, s.store.Session.Documents...)
	s.store.Mu.Unlock()
	err := fsapi.DeleteEntry(s.store, path, docs)
	if err == nil {
		s.core.InvalidateAnalysis()
	}
	return err
}

func (s *AppService) FsRename(oldPath, newPath string) error {
	return s.core.FsRename(oldPath, newPath)
}

func (s *AppService) FsInfo(path string) (FileEntry, error) {
	return fsapi.GetFileInfo(s.store, path)
}

func (s *AppService) FsExists(path string) bool {
	return s.core.FsExists(path)
}

// --- documents ---

func (s *AppService) DocOpen(path, window string) (*Document, error) {
	return s.core.DocOpen(path, window)
}

func (s *AppService) DocSync(documents []Document, window string) error {
	return s.core.DocSync(documents, window)
}

func (s *AppService) DocSave(document Document, destination *string, force bool, window string) (Document, error) {
	return s.core.DocSave(document, destination, force, window)
}

func (s *AppService) DocRead(id, window string) (Document, error) {
	return s.core.DocRead(id, window)
}

func (s *AppService) DocAcceptReload(id, window string) (Document, error) {
	return s.core.DocAcceptReload(id, window)
}

func (s *AppService) DocForget(id, window string) error {
	return s.core.DocForget(id, window)
}

func (s *AppService) DocMigrate(documents []Document, window string) (bool, error) {
	return s.core.DocMigrate(documents, window)
}

func (s *AppService) WindowState(args WindowStateArgs) error {
	return s.core.WindowState(args)
}

func (s *AppService) WindowClose(window string) error {
	return s.core.WindowClose(window)
}

// --- search ---

func (s *AppService) Search(args SearchArgs) (SearchResponse, error) {
	return s.core.Search(args)
}

func (s *AppService) SearchCancel(window string) {
	s.core.SearchCancel(window)
}

func (s *AppService) FilesList(root string) (FileListResponse, error) {
	return s.core.FilesList(root)
}

func (s *AppService) TagsList(root string) ([]TagCount, error) {
	return s.core.TagsList(root)
}

func (s *AppService) Graph(root string) (GraphResponse, error) {
	return s.core.Graph(root)
}

func (s *AppService) RenameTag(root, oldTag, newTag string) (RenameTagResult, error) {
	return s.core.RenameTag(root, oldTag, newTag)
}

func (s *AppService) WikiPreview(root, oldPath, newPath string) (WikilinkPreview, error) {
	return s.core.WikiPreview(root, oldPath, newPath)
}

func (s *AppService) WikiApply(root, oldPath, newPath string, skipPaths []string) (WikilinkApplyResult, error) {
	return s.core.WikiApply(root, oldPath, newPath, skipPaths)
}

func (s *AppService) Replace(args ReplaceArgs) (ReplaceResult, error) {
	return s.core.Replace(args)
}

// --- watch ---

func (s *AppService) Watch(path, window string) (string, error) {
	return s.core.Watch(path, window)
}

func (s *AppService) Unwatch(path, window string) {
	s.core.Unwatch(path, window)
}

// --- markdown / typst / pandoc ---

func (s *AppService) MarkdownRender(content string) (string, error) {
	return s.core.MarkdownRender(content)
}

func (s *AppService) TypstSvg(path, content string) (TypstSvgResult, error) {
	return s.core.TypstSvg(path, content)
}

func (s *AppService) TypstPdf(path, content string) ([]byte, error) {
	return s.core.TypstPdf(path, content)
}

func (s *AppService) TypstStatus() ToolStatus {
	return s.core.TypstStatus()
}

func (s *AppService) TypstExportPdf(path, content, dest string) (string, error) {
	return s.core.TypstExportPdf(path, content, dest)
}

func (s *AppService) TypstExportPages(path, content, dest, format string, ppi int) ([]string, error) {
	return s.core.TypstExportPages(path, content, dest, format, ppi)
}

func (s *AppService) TypstLspStatus() ToolStatus {
	return s.core.TypstLspStatus()
}

func (s *AppService) TypstLspComplete(path, content string, line, character int) ([]TypstCompletionItem, error) {
	return s.core.TypstLspComplete(path, content, line, character)
}

func (s *AppService) TypstLspHover(path, content string, line, character int) (string, error) {
	return s.core.TypstLspHover(path, content, line, character)
}

func (s *AppService) TypstLspDefinition(path, content string, line, character int) ([]TypstLspLocation, error) {
	return s.core.TypstLspDefinition(path, content, line, character)
}

func (s *AppService) TypstLspFormat(path, content string) (string, error) {
	return s.core.TypstLspFormat(path, content)
}

func (s *AppService) PandocStatus() map[string]interface{} {
	st := s.core.PandocStatus()
	return map[string]interface{}{"available": st.Available, "version": st.Version}
}

func (s *AppService) PandocConvert(markdown, to, outputPath string) error {
	return s.core.PandocConvert(markdown, to, outputPath)
}

func (s *AppService) PandocImport(inputPath, from string) (map[string]interface{}, error) {
	res, err := s.core.PandocImport(inputPath, from)
	if err != nil {
		return nil, err
	}
	return map[string]interface{}{"markdown": res.Markdown, "imagesInlined": res.ImagesInlined}, nil
}

func (s *AppService) PandocEngines() map[string]bool {
	return s.core.PandocEngines()
}

func (s *AppService) PandocConvertAdvanced(markdown, to, outputPath string, options PandocConvertOptions) error {
	return s.core.PandocConvertAdvanced(markdown, to, outputPath, options)
}

func (s *AppService) CitationsFormat(root string, keys []string, style string) (CitationsResult, error) {
	return s.core.CitationsFormat(root, keys, style)
}

func (s *AppService) BibFiles(root string) ([]string, error) {
	return s.core.BibFiles(root)
}

func (s *AppService) ProjectRead(root string) (*ProjectDescriptor, error) {
	return s.core.ProjectRead(root)
}

func (s *AppService) ProjectSave(root string, descriptor ProjectDescriptor) error {
	return s.core.ProjectSave(root, descriptor)
}

func (s *AppService) ProjectCombine(root string) (ProjectCombineResult, error) {
	return s.core.ProjectCombine(root)
}

func (s *AppService) ProjectLocate(path string) (ProjectLocateResult, error) {
	return s.core.ProjectLocate(path)
}

func (s *AppService) ProofStatus() ProofStatus {
	return s.core.ProofStatus()
}

func (s *AppService) SpellCheck(text, lang string) ([]SpellIssue, error) {
	return s.core.SpellCheck(text, lang), nil
}

func (s *AppService) LanguageToolCheck(text, lang string) ([]WritingIssue, error) {
	return s.core.LanguageToolCheck(text, lang), nil
}

func (s *AppService) LintMarkdown(root, text string) ([]WritingIssue, error) {
	return s.core.LintMarkdown(root, text), nil
}

func (s *AppService) LintTypst(text string) ([]WritingIssue, error) {
	return s.core.LintTypst(text), nil
}

func (s *AppService) Readability(text string) (ReadabilityScores, error) {
	return s.core.Readability(text), nil
}

func (s *AppService) BibKeys(root string) ([]string, error) {
	return s.core.BibKeys(root)
}

func (s *AppService) FileTargetGet(path string) int {
	return s.core.FileTargetGet(path)
}

func (s *AppService) FileTargetSet(path string, words int) error {
	return s.core.FileTargetSet(path, words)
}

// --- images / export ---

func (s *AppService) ImagesSave(dir, name, b64 string) (string, error) {
	return s.core.ImagesSave(dir, name, b64)
}

func (s *AppService) ImagesRead(id, source string) (map[string]string, error) {
	return s.core.ImagesRead(id, source)
}

func (s *AppService) ExportHtml(path, html string) error {
	return s.core.ExportHtml(path, html)
}

// --- PTY ---

func (s *AppService) PtyCreate(cwd *string, cols, rows int) (uint64, error) {
	return s.core.PtyCreate(cwd, cols, rows)
}

func (s *AppService) PtyWrite(id uint64, data string) error {
	return s.core.Pty.Write(id, data)
}

func (s *AppService) PtyKey(id uint64, key string, ctrl, alt, shift bool) (bool, error) {
	return s.core.Pty.Key(id, key, ctrl, alt, shift)
}

func (s *AppService) PtyResize(id uint64, cols, rows int) error {
	return s.core.Pty.Resize(id, cols, rows)
}

func (s *AppService) PtySnapshot(id, known uint64) (PtySnapshot, error) {
	return s.core.PtySnapshot(id, known)
}

func (s *AppService) PtyScroll(id uint64, lines int) error {
	return s.core.Pty.Scroll(id, lines)
}

func (s *AppService) PtyClose(id uint64) {
	s.core.Pty.Close(id)
}

func (s *AppService) Exec(command string, cwd *string) (map[string]interface{}, error) {
	return nil, fmt.Errorf("use_pty: One-shot exec disabled; use the interactive PTY terminal")
}

// --- toolchain / os / mermaid / transfer / quit ---

func (s *AppService) ToolchainStatus(name string) toolchain.ToolStatus {
	return s.core.ToolchainStatus(name)
}

func (s *AppService) ToolchainDownload(name string) (toolchain.ToolStatus, error) {
	return s.core.ToolchainDownload(name)
}

func (s *AppService) ToolchainEnsure() []toolchain.ToolStatus {
	return s.core.ToolchainEnsure()
}

func (s *AppService) HostShell() (string, error) {
	return s.core.HostShell()
}

func (s *AppService) HostTypst() (string, error) {
	return s.core.HostTypst()
}

func (s *AppService) HostPandoc() (string, error) {
	return s.core.HostPandoc()
}

func (s *AppService) OsOpenFiles(paths []string) {
	s.core.OsOpenFiles(paths)
}

func (s *AppService) OsPendingFiles() []string {
	return s.core.OsPendingFiles()
}

func (s *AppService) MermaidFix(code string) map[string]interface{} {
	return s.core.MermaidFix(code)
}

func (s *AppService) TransferCreate(document Document, target, window string) (map[string]string, error) {
	return s.core.TransferCreate(document, target, window)
}

func (s *AppService) TransferReceive(token, window string) (Document, error) {
	return s.core.TransferReceive(token, window)
}

func (s *AppService) TransferAck(token, window string) error {
	return s.core.TransferAck(token, window)
}

func (s *AppService) QuitRequest() []string {
	return s.core.QuitRequest()
}

func (s *AppService) QuitReady(window string) bool {
	return s.core.QuitReady(window)
}

func (s *AppService) QuitCancel() {
	s.core.QuitCancel()
}

// --- native dialogs ---

func (s *AppService) activeWindow() application.Window {
	app := wailsApp()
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

func (s *AppService) defaultDialogDir() string {
	s.store.Mu.Lock()
	ws := s.store.Session.WorkspaceByWindow["main"]
	s.store.Mu.Unlock()
	if ws != "" {
		if st, err := os.Stat(ws); err == nil && st.IsDir() {
			return ws
		}
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return home
	}
	return ""
}

func (s *AppService) PickFolder() (string, error) {
	app := wailsApp()
	if app == nil || app.Dialog == nil {
		return "", fmt.Errorf("native dialogs unavailable")
	}
	dlg := app.Dialog.OpenFile().
		SetTitle("Open Workspace Folder").
		SetButtonText("Select Folder").
		CanChooseDirectories(true).
		CanChooseFiles(false).
		CanCreateDirectories(true)
	if win := s.activeWindow(); win != nil {
		dlg.AttachToWindow(win)
	}
	if dir := s.defaultDialogDir(); dir != "" {
		dlg.SetDirectory(dir)
	}
	path, err := dlg.PromptForSingleSelection()
	if err != nil {
		log.Printf("[littera] PickFolder dialog error: %v", err)
		return "", err
	}
	if strings.TrimSpace(path) == "" {
		return "", fmt.Errorf("cancelled: no folder selected")
	}
	if _, err := s.store.AuthorizeFile(path); err != nil {
		return "", err
	}
	return path, nil
}

func (s *AppService) PickFile() (string, error) {
	app := wailsApp()
	if app == nil || app.Dialog == nil {
		return "", fmt.Errorf("native dialogs unavailable")
	}
	dlg := app.Dialog.OpenFile().
		SetTitle("Open File").
		AddFilter("Documents", "*.md;*.markdown;*.typ;*.txt;*.bib;*.tex;*.ltx;*.latex;*.yml;*.yaml;*.json").
		AddFilter("All Files", "*.*")
	if win := s.activeWindow(); win != nil {
		dlg.AttachToWindow(win)
	}
	if dir := s.defaultDialogDir(); dir != "" {
		dlg.SetDirectory(dir)
	}
	path, err := dlg.PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	if path == "" {
		return "", fmt.Errorf("cancelled: no file selected")
	}
	if _, err := s.store.AuthorizeFile(path); err != nil {
		return "", err
	}
	return path, nil
}

func (s *AppService) PickSave(defaultName string) (string, error) {
	if defaultName == "" {
		defaultName = "Untitled.md"
	}
	app := wailsApp()
	if app == nil || app.Dialog == nil {
		return "", fmt.Errorf("native dialogs unavailable")
	}
	dlg := app.Dialog.SaveFile().
		SetFilename(defaultName)
	if win := s.activeWindow(); win != nil {
		dlg.AttachToWindow(win)
	}
	if dir := s.defaultDialogDir(); dir != "" {
		dlg.SetDirectory(dir)
	}
	path, err := dlg.PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	if path == "" {
		return "", fmt.Errorf("cancelled: no destination selected")
	}
	if _, err := s.store.AuthorizeFile(path); err != nil {
		return "", err
	}
	return path, nil
}

func (s *AppService) PickImport() (string, error) {
	app := wailsApp()
	if app == nil || app.Dialog == nil {
		return "", fmt.Errorf("native dialogs unavailable")
	}
	dlg := app.Dialog.OpenFile().
		SetTitle("Import Document").
		AddFilter("Documents", "*.docx;*.odt;*.epub;*.html")
	if win := s.activeWindow(); win != nil {
		dlg.AttachToWindow(win)
	}
	if dir := s.defaultDialogDir(); dir != "" {
		dlg.SetDirectory(dir)
	}
	path, err := dlg.PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	if path == "" {
		return "", fmt.Errorf("cancelled: no file selected")
	}
	if _, err := s.store.AuthorizeFile(path); err != nil {
		return "", err
	}
	return path, nil
}

func (s *AppService) HomeDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "/"
	}
	return home
}

func (s *AppService) OpenUrl(url string) error {
	return browserOpen(url)
}

func (s *AppService) SetDefaultMarkdownHandler() (string, error) {
	return setDefaultHandler()
}
