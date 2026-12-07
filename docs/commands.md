# Commands

Generated from the command registry. Do not edit by hand: run
`UPDATE_DOCS=1 cargo test -p littera_engine commands_doc` to refresh it.
Every front end (window, `feadrs-cli run`, the control channel) uses these ids.

## `notebook.create`

New notebook (changes the tree).

Parameters:

- name (required): the notebook's title
- format (optional): html or cmgfm; default: the global setting
- empty (optional): true to leave the notebook empty instead of creating the first section and page

## `node.create`

New section group, section or page (changes the tree).

Parameters:

- parent (required): path of the notebook, group, section or page to add to
- kind (required): section-group, section or page
- title (required for section-group and section; optional for page, which is created untitled if left out)
- format (optional): html or cmgfm. For a page, its format; for a group or section, the default for pages below

## `node.demote`

Make a page a subpage of its preceding sibling (changes the tree).

Parameters:

- path (required): the page to make a subpage

## `node.promote`

Promote a subpage to its parent's level (changes the tree).

Parameters:

- path (required): the subpage to promote

## `node.move`

Move a page, section or section group into another notebook, section group, section or page (changes the tree).

Parameters:

- path (required): the page, section or section group to move
- to (required): where it goes; it is put last there

## `node.place`

Put a page, section, section group or notebook just before another, or last, where a drag drops it (changes the tree).

Parameters:

- path (required): the page, section, section group or notebook to place
- to (required, but not for a notebook): where it goes: a section, section group, notebook or page for a page, a notebook or section group for a section or group
- before (optional): the node in `to` (for a notebook, the open notebook) it goes just before; left out, it goes last

## `node.copy`

Copy a page, section or section group into another notebook, section group, section or page (changes the tree).

Parameters:

- path (required): the page, section or section group to copy
- to (required): where the copy goes; it is put last there, and every node in it gets a new id

## `export.prepare`

Review portable export.

Parameters:

- path (required): page, section, group or notebook
- snapshot_path (optional): open page inside this scope
- body (optional): unsaved body paired with snapshot_path, in its original format
- ink (optional): changed live ink.svg paired with the editor snapshot

## `export.write`

Write reviewed export.

Parameters:

- folder (required): existing destination outside the source notebook; creates a new export folder without overwriting

## `export.cancel`

Cancel export.

No parameters.

## `page.templates`

List the page templates, built in and saved: one line each, with the id, the category and the name, separated by tabs.

No parameters.

## `section.set_template`

Set the template new pages in a section start from.

Parameters:

- path (required): the section
- template: the template's id, as page.templates lists it; left out, new pages start blank

## `section.merge`

Merge a section into another: its pages go after the other's, and the emptied section goes, a copy of it in the recycle bin (changes the tree).

Parameters:

- path (required): the section whose pages move
- into (required): the section they go into
- Returns JSON: `into`, and `moved`, each page as [its folder name before, its folder name now]

## `page.from_template`

A new page started from a template (changes the tree).

Parameters:

- parent (required): the section (or page, for a subpage) the new page goes in, last
- template (required): the template's id, as page.templates lists it (builtin:meeting-notes, saved:lab-report)

## `page.save_template`

Keep a page as a template.

Parameters:

- path (required): the page; its words, boxes, ink, files, paper and colour are kept, not its subpages
- name (required): the template's name

## `page.remove_template`

Take away a page saved as a template.

Parameters:

- template (required): the saved template's id (saved:...). Built-in templates cannot be removed

## `node.move_up`

Move a page up among its siblings (changes the tree).

Parameters:

- path (required): the page to move up

## `node.renumber`

Renumber the pages of a section or page ten apart, keeping their order (changes the tree).

Parameters:

- path (required): the section or page whose child pages are renumbered

## `node.move_down`

Move a page down among its siblings (changes the tree).

Parameters:

- path (required): the page to move down

## `node.color`

Colour a notebook, section group or section (changes the tree).

Parameters:

- path (required): the notebook, group or section
- color (required): purple, blue, teal, green, yellow, orange, red, magenta, gray, or none for the theme's own colour

## `node.delete`

Move a page, section or group into its notebook's recycle bin (changes the tree).

Parameters:

- path (required): the page, section or group to recycle

## `recycle.list`

List recycled items in a notebook.

Parameters:

- notebook (required): the notebook whose recycle bin to list

## `recycle.restore`

Restore an item from a notebook's recycle bin (changes the tree).

Parameters:

- notebook (required)
- id (required): an id returned by recycle.list

## `recycle.purge`

Permanently delete an item from a notebook's recycle bin (changes the tree).

Parameters:

- notebook (required)
- id (required): an id returned by recycle.list

## `backup.now`

Back up notebooks now into the backup folder, keeping the newest few of each.

Parameters:

- folder (optional): where backups go; the one chosen in the settings when left out
- notebook (optional): one notebook; every open notebook when left out
- keep (optional): how many backups of each notebook to keep

## `backup.list`

List notebook backups, newest first.

Parameters:

- folder (optional): the backup folder; the one chosen in the settings when left out
- notebook (optional): only this notebook's backups

## `backup.restore`

Copy a page, section or group out of a backup into its notebook, or a whole backup in as a new notebook, never overwriting (changes the tree).

Parameters:

- backup (required): a backup folder returned by backup.list
- node (optional): a page, section or group in the backup, absolute or relative to its notebook; the whole backup when left out

## `node.title`

Rename the title of a node (changes the tree).

Parameters:

- path (required)
- title (required)

## `window.new`

Open another note window.

Parameters:

- path (optional): the current page; omitted for an empty window

## `window.quick-note`

Create a persistent Quick Note (changes the tree).

No parameters.

## `page.load`

Open a page.

Parameters:

- path (required): the page

## `task.create`

Make a follow-up task from a page: a calendar task file (.ics) with a due day and a link back to the page.

Parameters:

- path (required): the page the task comes from
- title (required): what is to be done
- folder (required): where the task file goes
- due (optional): the day it is due, as 2026-12-04; no date without it
- notes (optional): more about it
- link (optional): false to leave out the link to the page

## `calendar.events`

The meetings in a calendar file on one day.

Parameters:

- file (required): an iCalendar (.ics) file, which is only read
- day (optional): the day, as 2026-11-23; today without it

## `authors.list`

Who changed the pages of the open notebooks.

No parameters.

## `authors.find`

The pages one person changed.

Parameters:

- author (optional): a name from authors.list; left out, the pages whose author is unknown

## `page.save`

Save a page.

Parameters:

- path (required): the page
- body (required): the editable part (inside of the HTML body, or the Markdown after the front matter)
- expected_body (optional): refuse a save if the editable part changed since loading
- author (optional): the name of who made the change, noted in the page beside the others who changed it

## `page.versions`

List saved page versions.

Parameters:

- path (required): the page

## `page.version.restore`

Restore a saved page version.

Parameters:

- path (required): the page
- id (required): the saved version id from page.versions

## `page.direction`

Which way a page reads.

Parameters:

- path (required): the page
- dir (optional): rtl, ltr, or auto to let every line decide; without it the current setting is reported

## `page.containers`

How a page's blocks are arranged in boxes.

Parameters:

- path (required): the page
- boxes (optional): x,y,width,blocks per container, separated by semicolons. The counts must add up to the page's blocks. They are written into the page's text as elements around the blocks; empty puts the page back in one column. Without it, the current arrangement is reported

## `page.paper`

The paper a page is drawn on, the colour behind it and the colour of its lines.

Parameters:

- path (required): the page
- paper (optional): none, narrow, college, standard, wide, grid-small, grid-medium, grid-large, grid-huge, craft-lines, craft-grid
- color (optional): purple, blue, teal, green, yellow, orange, red, magenta, gray, or none
- rules (optional): the colour of the rule and grid lines, one of the same colours, or none for the theme's own grey. Without paper or color, the page's own are reported, followed by the lines' colour when it has one

## `page.paper_size`

The sheet a page is written for: its size, which way it is turned and its margins.

Parameters:

- path (required): the page
- size (optional): auto, or a size (letter, legal, tabloid, executive, a3, a4, a5, a6, b4, b5, index3x5, index4x6, index5x8, or custom:WIDTHxHEIGHT in millimetres) followed by portrait or landscape and the margins in millimetres as top,right,bottom,left, as in a4 portrait 20,20,20,20. Without it, the page's own is reported, or auto

## `page.columns`

How wide the columns of a page's tables are, which tables have their borders hidden, how their cells are aligned and shaded, and which are merged.

Parameters:

- path (required): the page
- widths (optional): block:w,w,w per table, separated by semicolons, with a ! after the widths (or on its own, as in 3:!) for a table whose borders are hidden, and block@row.column=a,row.column=a for cells aligned l(eft), c(enter) or r(ight) and shaded with ~ and a colour (purple, blue, teal, green, yellow, orange, red, magenta or gray), as in 2@1.0=c~yellow, and block+row.column=RxC for a merged cell R rows by C columns from that cell, as in 2+1.0=1x2, with the heading as row 0; empty puts every table back to the usual width, borders, alignment, shading and cells. Without it, the current layout is reported

## `page.read_only`

Lock a page read only, or unlock it.

Parameters:

- path (required): the page
- locked (optional): true to lock the page read only, false to unlock it. Without it, the current state is reported as true or false

## `page.justify`

Which paragraphs of a page are stretched to fill the column.

Parameters:

- path (required): the page
- blocks (optional): the justified paragraphs' positions among the page's blocks, separated by commas, each with an optional strength after a colon (low, medium or high; a number on its own is medium), as in '4, 11:high'; a paragraph can instead be aligned (2:center) or given extra room in points, sN=before/after/line, as in 's3=6/12/18' (space before, space after and the least height of a line; at most 200 each); empty draws every paragraph ragged and with no extra room. Without it, the page's own are reported

## `page.transcript`

Prepare a reviewed transcript and preserve its source audio.

Parameters:

- path (required): destination page
- source (required): snapshot of the original recording
- text (required): reviewed text, at most 64 KiB
- existing (optional): reuse this page attachment if its bytes still match

## `page.attach`

Attach a file to a page.

Parameters:

- path (required): the page
- source (required): a file to copy into the page's assets folder

## `page.detach`

Take a file out of a page's folder.

Parameters:

- path (required): the page
- name (required): the file in the page's assets folder, as page.load reports it. The file is deleted; a line that linked to it is left alone

## `settings.default_format.get`

Show the global default format.

No parameters.

## `settings.default_format.set`

Set the global default format.

Parameters:

- format (required): html or cmgfm

## `ribbon.layout`

Set the ribbon layout.

Parameters:

- layout (required): classic or simplified

## `ocr.refresh`

Read the text and boxes of the pictures in a page.

Parameters:

- path (required): the page, relative to the notebooks folder
- Needs the setting ocr_models: a folder with text-detection.onnx and text-recognition.onnx. A picture is read again only when its bytes changed

## `ocr.text`

Give the printed text of a picture in a page.

Parameters:

- path (required): the page, relative to the notebooks folder
- picture (required): the picture's file name in the page's assets folder
- The text read when the page was opened is given while the picture is unchanged; otherwise the picture is read now, which needs the setting ocr_models

## `alt.set`

Write the alt text of a picture in a page.

Parameters:

- path (required): the page, relative to the notebooks folder
- picture (required): the picture's file name in the page's assets
- text (optional): the alt text; empty removes it

## `search.query`

Search all pages.

Parameters:

- q (required): text to find
- limit (optional): at most this many hits (default 40, at most 500)
- scope (optional): page or folder to search, relative to the notebooks folder; every open notebook when left out

## `search.spoken`

Search spoken words in recordings.

Parameters:

- q (required): words said in a recording
- limit (optional): at most this many lines (default 40, at most 500)
- scope (optional): page or folder to search, relative to the notebooks folder; every open notebook when left out
- The words searched are the timed lines of transcripts approved with Insert > Transcribe. Off until the setting audio_search is true

## `tags.find`

Find tagged notes.

Parameters:

- scope (optional): a page, section, section group or notebook to look in, relative to the notebooks folder; every open notebook when left out
- page (optional): true to look in the scope page alone, without its subpages
- tag (optional): only this tag, by its id (todo, important, question and the rest)
- unchecked (optional): true for only the To Do items not yet ticked
- limit (optional): at most this many lines (default 500, at most 2000)

## `notebook.open`

Open a notebook or initialize an empty folder (changes the tree).

Parameters:

- path (required): a notebook folder anywhere on this machine, or an empty folder to initialize as a notebook named after the folder. The notebooks already open stay open, and this one is opened again next time

## `open.page`

Find the page to show for a notebook, section group, section or page (changes the tree).

Parameters:

- path (required): relative to the notebooks folder, or a full path. A page is itself; anything else gives its first page. A notebook kept somewhere else is opened first, and one that was put away is opened again

## `notebook.close`

Put away a notebook without deleting it (changes the tree).

Parameters:

- path (required): the notebook's folder. Nothing is deleted

## `notebook.check`

Check a notebook against the folder rules.

Parameters:

- path (required): the notebook

## `tree.read`

List the notebooks, sections and pages.

Parameters:

- path (optional): start at this node instead of listing every notebook

## `tree.refresh`

Reload the tree from disk.

No parameters.

## `voice.start`

Start local reviewed dictation.

Parameters:

- target (required): opaque insertion ticket

## `voice.stop`

Stop capture and finalize dictation.

Parameters:

- session (required): voice session id

## `voice.cancel`

Discard the voice session.

Parameters:

- session (required): voice session id

## `voice.status`

Read voice lifecycle status without transcript content.

No parameters.

## `voice.draft.set`

Review and edit the local transcript.

Parameters:

- session (required): voice session id
- revision (required): expected transcript revision
- text (required): reviewed transcript, at most 64 KiB

## `voice.retarget`

Choose a new insertion position.

Parameters:

- session (required): voice session id
- target (required): opaque insertion ticket

## `voice.commit`

Insert the reviewed local transcript.

Parameters:

- session (required): voice session id
- revision (required): approved transcript revision

## `workspace.open`

Open a folder as the IDE workspace.

Parameters:

- path (required, path): the folder
- force (optional, bool): open it even when a document has unsaved changes (they are discarded)

## `workspace.close`

Close the IDE workspace.

Parameters:

- force (optional, bool): close even when a document has unsaved changes

## `workspace.snapshot`

Save unsaved documents for crash recovery.

No parameters.

## `workspace.recover`

Read, and optionally restore, unsaved documents after a crash.

Parameters:

- restore (optional, bool): put the drafts back into buffers (still unsaved)

## `doc.open`

Open a Markdown, Typst or HTML file.

Parameters:

- path (required, path): the file, relative to the workspace or absolute inside it
- create (optional, bool): start an empty document when the file does not exist

## `doc.read`

Read the text of an open document.

Parameters:

- path (required, path): the open document

## `doc.edit`

Replace the text of an open document (unsaved until doc.save).

Parameters:

- path (required, path): the open document
- text (required): the new text

## `doc.save`

Save a document atomically, refusing to overwrite a file that changed on disk.

Parameters:

- path (required, path): the open document
- overwrite (optional, bool): write over a file that changed on disk

## `doc.reload`

Discard the buffer of a document and read the file again.

Parameters:

- path (required, path): the open document

## `doc.close`

Close a document.

Parameters:

- path (required, path): the open document
- force (optional, bool): discard unsaved changes

## `doc.list`

List the open documents.

No parameters.

## `doc.external_changes`

List open documents whose file changed outside Feadrs.

No parameters.

## `doc.delete`

Move a file or folder of the workspace to the trash; an unsaved open document blocks it.

Parameters:

- path (required, path): what to delete
- discard_open (optional, bool): delete even when it is open

## `theme.set`

Choose the colour theme.

Parameters:

- id (required): follow-system, or light-<accent> / dark-<accent>

## `terminal.new`

Open a terminal.

Parameters:

- cwd (optional, path): a folder of the workspace; default: the workspace
- program (optional): the program to run; default: the login shell

## `terminal.new_here`

Open a terminal in the folder of a file.

Parameters:

- path (required, path): a file or folder of the workspace

## `terminal.split_bottom`

Open a terminal in a pane below.

No parameters.

## `terminal.split_right`

Open a terminal in a pane to the right.

No parameters.

## `terminal.send_text`

Type text into a terminal (automation needs the setting terminal_automation).

Parameters:

- id (required, number): the terminal
- text (required): what to type, with newlines as Enter

## `terminal.clear`

Clear the scrollback of a terminal.

Parameters:

- id (required, number): the terminal

## `terminal.close`

Close a terminal and end its processes.

Parameters:

- id (required, number): the terminal

## `terminal.list`

List the open terminals.

No parameters.

## `pkm.reindex`

Rebuild the link index of the workspace.

No parameters.

## `pkm.backlinks`

List the notes that link to a note.

Parameters:

- path (required, path): the note

## `pkm.open_link`

Open the note a [[wikilink]] names.

Parameters:

- target (required): the link text

## `pkm.new_zettel`

Create a note named by a Zettel ID.

Parameters:

- title (optional): the title
- folder (optional, path): where; default: the workspace

## `pkm.insert_zettel_id`

Give a fresh Zettel ID to insert at the caret.

No parameters.

## `pkm.rename_with_links`

Rename a note and rewrite every link to it.

Parameters:

- from (required, path): the note
- to (required): the new file name
- confirm (optional, bool): apply it; without it the command only reports what would change

## `typst.compile`

Compile the Typst project and list its diagnostics.

Parameters:

- path (optional, path): the entry point; default: the typst_main setting, or the one open Typst file

## `typst.set_main`

Choose the Typst file compiled for the whole project.

Parameters:

- path (required, path): the entry point

## `typst.export_pdf`

Export the Typst project as PDF.

Parameters:

- path (optional, path): the entry point
- out (optional, path): the file to write; default: beside the entry point

## `typst.export_svg`

Export one page of the Typst project as SVG.

Parameters:

- path (optional, path): the entry point
- out (optional, path): the file to write
- page (optional, number): the page, from 1; default 1

## `typst.export_png`

Export one page of the Typst project as PNG.

Parameters:

- path (optional, path): the entry point
- out (optional, path): the file to write
- page (optional, number): the page, from 1; default 1
- ppi (optional, number): pixels per inch; default 144

## `academic.bibliography`

List or search the references of a bibliography.

Parameters:

- bibliography (required): the file(s), comma separated: .bib, .yml or .json
- query (optional): words to look for in the key, title and authors

## `academic.render`

Format the [@key] citations of a document and its bibliography.

Parameters:

- path (required, path): the document
- bibliography (required): the bibliography file(s), comma separated
- style (optional): a bundled style name or a .csl file; default apa

## `academic.cite_from_doi`

Look up a DOI on Crossref and add it to a .bib file.

Parameters:

- doi (required): the DOI or its link
- bibliography (required, path): the .bib file to add it to

## `academic.pandoc_status`

Say whether Pandoc is installed.

No parameters.

## `academic.export`

Export a Markdown document through Pandoc.

Parameters:

- path (required, path): the document
- to (required): docx, odt, epub or tex
- out (optional, path): the file to write; default: beside the document
- bibliography (optional): .bib file(s) to resolve citations with
- style (optional): a .csl file

## `academic.export_html`

Export a Markdown document as a self-contained HTML file, without Pandoc.

Parameters:

- path (required, path): the document, including unsaved changes
- out (optional, path): the file to write; default: beside the document
- bibliography (optional): .bib file(s) to resolve citations with
- style (optional): a bundled style name or a .csl file
- title (optional): the page title; default: the file stem

## `academic.import`

Import a DOCX, ODT, EPUB or HTML file as Markdown.

Parameters:

- path (required, path): the file
- out (optional, path): the Markdown file to write

## `academic.project`

Read the .feadrs-project.toml of the workspace.

No parameters.

## `academic.publish`

Build one profile of the publication project.

Parameters:

- profile (required): the profile name from .feadrs-project.toml

## `search.text`

Search the text of the workspace.

Parameters:

- pattern (required): what to find
- regex (optional, bool): read the pattern as a regular expression
- case_sensitive (optional, bool): match case
- whole_word (optional, bool): match whole words only
- folder (optional, path): only files under this folder
- tag (optional): only files with this #tag
- extensions (optional): comma separated extensions; default: md, typ, txt, bib, yml
- limit (optional, number): matches to return, at most 1000

## `search.replace`

Replace text in the workspace; only the files you confirm are changed.

Parameters:

- pattern (required): what to find
- regex (optional, bool): read the pattern as a regular expression
- case_sensitive (optional, bool): match case
- whole_word (optional, bool): match whole words only
- folder (optional, path): only files under this folder
- tag (optional): only files with this #tag
- extensions (optional): comma separated extensions; default: md, typ, txt, bib, yml
- replacement (required): the new text ($1 names a group in regex mode)
- files (optional): comma separated files from the plan to rewrite; without it the command only lists what would change

## `search.quick_open`

Find a file of the workspace by a few letters of its path.

Parameters:

- query (required): the letters
- limit (optional, number): files to return; default 20

## `proofing.check`

Check a document with LanguageTool (off unless the setting languagetool is true).

Parameters:

- path (required, path): the document

## `proofing.ignore_word`

Add a word to the ignore list of this workspace.

Parameters:

- word (required): the word

## `proofing.toggle_rule`

Silence a LanguageTool rule in this workspace, or turn it back on.

Parameters:

- rule (required): the rule id

## `writing.toggle_zen`

Switch Zen mode on or off.

No parameters.

## `ide.show_panel`

Open a Markdown, PKM or proofing pane in the IDE window.

Parameters:

- panel (required): markdown-preview, reading, backlinks, tags, graph, find or orthography
- split (optional): bottom or right; default: beside the active tab

## `ide.reading_mode`

Show the active Markdown document in Reading Mode.

No parameters.

## `writing.count`

Count the words of a document and record the day's progress.

Parameters:

- path (required, path): the document
- day (optional): yyyy-mm-dd; default: today

## `writing.set_goal`

Set the daily word goal, or the target of one file (0 removes it).

Parameters:

- words (required, number): the goal
- path (optional, path): a file; without it the daily goal is set

## `writing.stats`

Words written per day and this month.

Parameters:

- days (optional, number): how many days, 1 to 90; default 14
- day (optional): the last day; default: today

