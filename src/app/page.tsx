"use client";

import { ChangeEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";

type FileKind = "pdf" | "image" | "document" | "other";

type ExperimentFile = {
  id: string;
  name: string;
  bytes: number;
  uploadedAt: string;
  kind: FileKind;
  browserFile?: File;
};

type Experiment = {
  id: string;
  name: string;
  group: string;
  files: ExperimentFile[];
};

const groups = ["Duke", "UCLA", "Pitt"];

const initialExperiments: Experiment[] = [
  {
    id: "exp-01",
    name: "Longitudinal Cohort",
    group: "Duke",
    files: [
      { id: "file-01", name: "cohort-overview.pdf", bytes: 2480000, uploadedAt: "Oct 12, 2026", kind: "pdf" },
      { id: "file-02", name: "visit-schedule.docx", bytes: 438000, uploadedAt: "Oct 10, 2026", kind: "document" },
      { id: "file-03", name: "baseline-results.csv", bytes: 1840000, uploadedAt: "Oct 08, 2026", kind: "document" },
      { id: "file-04", name: "sample-plate-04.png", bytes: 5720000, uploadedAt: "Oct 06, 2026", kind: "image" },
      { id: "file-05", name: "consent-template.pdf", bytes: 920000, uploadedAt: "Oct 03, 2026", kind: "pdf" },
      { id: "file-06", name: "lab-notes.docx", bytes: 316000, uploadedAt: "Sep 28, 2026", kind: "document" },
    ],
  },
  {
    id: "exp-02",
    name: "Env Deep Sequencing",
    group: "UCLA",
    files: [
      { id: "file-07", name: "sequencing-run-12.pdf", bytes: 3920000, uploadedAt: "Oct 09, 2026", kind: "pdf" },
      { id: "file-08", name: "env-alignment.csv", bytes: 7280000, uploadedAt: "Oct 07, 2026", kind: "document" },
      { id: "file-09", name: "gel-image-12.jpg", bytes: 2140000, uploadedAt: "Oct 02, 2026", kind: "image" },
    ],
  },
  {
    id: "exp-03",
    name: "Antibody Response",
    group: "Pitt",
    files: [
      { id: "file-10", name: "assay-protocol.pdf", bytes: 1640000, uploadedAt: "Oct 11, 2026", kind: "pdf" },
      { id: "file-11", name: "response-panel.xlsx", bytes: 940000, uploadedAt: "Oct 05, 2026", kind: "document" },
    ],
  },
];

function classifyFile(name: string): FileKind {
  const extension = name.split(".").pop()?.toLowerCase();
  if (extension === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp", "tif", "tiff"].includes(extension ?? "")) return "image";
  if (["doc", "docx", "csv", "xls", "xlsx", "txt", "ppt", "pptx"].includes(extension ?? "")) return "document";
  return "other";
}

function formatBytes(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1000000) return `${(bytes / 1000).toFixed(0)} KB`;
  return `${(bytes / 1000000).toFixed(1)} MB`;
}

function getKindLabel(kind: FileKind) {
  if (kind === "pdf") return "PDF";
  if (kind === "image") return "IMG";
  if (kind === "document") return "DOC";
  return "FILE";
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

function Button({
  children,
  className = "",
  variant = "secondary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "quiet" }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{children}</button>;
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`input ${props.className ?? ""}`} {...props} />;
}

function Avatar() {
  return <span className="avatar" aria-label="Signed in as Alex Morgan">AM</span>;
}

function Progress({ value }: { value: number }) {
  return (
    <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <span className="progress-value" style={{ width: `${value}%` }} />
    </div>
  );
}

function FileActions({ onDownload, onDelete }: { onDownload: () => void; onDelete: () => void }) {
  return (
    <details className="file-actions">
      <summary aria-label="File actions" title="File actions">...</summary>
      <div className="actions-menu">
        <button type="button" onClick={onDownload}>Download</button>
        <button type="button" className="danger-action" onClick={onDelete}>Delete</button>
      </div>
    </details>
  );
}

export default function Home() {
  const [experiments, setExperiments] = useState(initialExperiments);
  const [activeId, setActiveId] = useState(initialExperiments[0].id);
  const [adminMode, setAdminMode] = useState(false);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [search, setSearch] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [experimentName, setExperimentName] = useState("");
  const [experimentGroup, setExperimentGroup] = useState(groups[0]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTimerRef = useRef<number | null>(null);

  const activeExperiment = experiments.find((experiment) => experiment.id === activeId) ?? experiments[0];
  const visibleFiles = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return activeExperiment.files;
    return activeExperiment.files.filter((file) => file.name.toLowerCase().includes(query));
  }, [activeExperiment.files, search]);
  const totalBytes = activeExperiment.files.reduce((sum, file) => sum + file.bytes, 0);
  const totalWorkspaceFiles = experiments.reduce((sum, experiment) => sum + experiment.files.length, 0);
  const totalWorkspaceBytes = experiments.reduce(
    (sum, experiment) => sum + experiment.files.reduce((experimentSum, file) => experimentSum + file.bytes, 0),
    0,
  );

  useEffect(() => () => {
    if (uploadTimerRef.current !== null) window.clearInterval(uploadTimerRef.current);
  }, []);

  function addFiles(fileList: FileList | File[]) {
    const selectedFiles = Array.from(fileList);
    if (!selectedFiles.length || !activeExperiment) return;

    const newFiles: ExperimentFile[] = selectedFiles.map((file) => ({
      id: `upload-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: file.name,
      bytes: file.size,
      uploadedAt: new Date().toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" }),
      kind: classifyFile(file.name),
      browserFile: file,
    }));

    setExperiments((current) => current.map((experiment) =>
      experiment.id === activeId ? { ...experiment, files: [...newFiles, ...experiment.files] } : experiment,
    ));
    setUploadProgress(8);
    if (uploadTimerRef.current !== null) window.clearInterval(uploadTimerRef.current);
    uploadTimerRef.current = window.setInterval(() => {
      setUploadProgress((current) => {
        if (current === null) return null;
        if (current >= 100) {
          if (uploadTimerRef.current !== null) window.clearInterval(uploadTimerRef.current);
          uploadTimerRef.current = null;
          return null;
        }
        return Math.min(current + 18, 100);
      });
    }, 140);
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer.files);
  }

  function deleteFile(fileId: string) {
    setExperiments((current) => current.map((experiment) => experiment.id === activeId
      ? { ...experiment, files: experiment.files.filter((file) => file.id !== fileId) }
      : experiment,
    ));
  }

  function downloadFile(file: ExperimentFile) {
    const contents = file.browserFile ?? new Blob([`Local demo file: ${file.name}\n`], { type: "text/plain" });
    const url = URL.createObjectURL(contents);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.browserFile ? file.name : `${file.name}.demo.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function createExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = experimentName.trim();
    if (!name) return;
    const experiment: Experiment = {
      id: `exp-${Date.now()}`,
      name,
      group: experimentGroup,
      files: [],
    };
    setExperiments((current) => [...current, experiment]);
    setActiveId(experiment.id);
    setSearch("");
    setExperimentName("");
    setDialogOpen(false);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <span className="brand-mark">H<span>.</span></span>
          <div>
            <strong>HIV-SOMAL</strong>
            <span>Research workspace</span>
          </div>
        </div>

        <div className="sidebar-section-title">
          <span>EXPERIMENTS</span>
          {adminMode && <Button variant="quiet" className="add-experiment-button" onClick={() => setDialogOpen(true)} aria-label="Create experiment">+</Button>}
        </div>
        <nav className="experiment-nav" aria-label="Experiments">
          {experiments.map((experiment) => (
            <button
              type="button"
              className={`experiment-link ${experiment.id === activeId ? "active" : ""}`}
              key={experiment.id}
              onClick={() => { setActiveId(experiment.id); setSearch(""); }}
            >
              <span className="experiment-dot" />
              <span className="experiment-link-copy">
                <strong>{experiment.name}</strong>
                <small>{experiment.group} <span aria-hidden="true">/</span> {experiment.files.length} files</small>
              </span>
              {experiment.id === activeId && <span className="active-indicator" aria-hidden="true">›</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-spacer" />
        <div className="storage-block">
          <div className="storage-heading"><span>WORKSPACE STORAGE</span><span>{formatBytes(totalWorkspaceBytes)}</span></div>
          <Progress value={Math.min((totalWorkspaceBytes / 500000000) * 100, 100)} />
          <div className="storage-footnote">{totalWorkspaceFiles} files <span>of 500 MB</span></div>
        </div>
        <div className="sidebar-footer"><span className="status-dot" /> Demo workspace <span className="footer-version">v0.1</span></div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="page-heading">
            <p className="eyebrow">HIV SOMAL / EXPERIMENTS</p>
            <h1>HIV-SOMAL Experiment Manager</h1>
          </div>
          <div className="account-controls">
            <Avatar />
            <Button className="login-button" variant="secondary"><span className="login-symbol">↗</span> Sign in</Button>
            <div className="mode-control" role="group" aria-label="Preview role">
              <button type="button" className={!adminMode ? "selected" : ""} onClick={() => setAdminMode(false)}>User</button>
              <button type="button" className={adminMode ? "selected admin-selected" : ""} onClick={() => setAdminMode(true)}>Admin</button>
            </div>
          </div>
        </header>

        <div className="content-area">
          <div className="experiment-heading-row">
            <div>
              <div className="experiment-kicker"><span className="group-tag">{activeExperiment.group}</span><span>EXPERIMENT</span></div>
              <h2>{activeExperiment.name}</h2>
              <p className="subheading">Files and records for this research workspace.</p>
            </div>
            {adminMode && <Button variant="secondary" className="create-inline" onClick={() => setDialogOpen(true)}><span>+</span> New experiment</Button>}
          </div>

          <div className="summary-grid">
            <Card className="summary-card">
              <span className="summary-label">FILES IN EXPERIMENT</span>
              <div className="summary-value">{activeExperiment.files.length}<span className="summary-unit">files</span></div>
              <span className="summary-note">Across all file types</span>
              <span className="summary-mark mark-green" aria-hidden="true">F</span>
            </Card>
            <Card className="summary-card">
              <span className="summary-label">TOTAL STORAGE</span>
              <div className="summary-value">{formatBytes(totalBytes)}</div>
              <span className="summary-note">Current experiment</span>
              <span className="summary-mark mark-gold" aria-hidden="true">S</span>
            </Card>
            <Card className="summary-card latest-summary">
              <span className="summary-label">LATEST UPLOAD</span>
              <div className="summary-value summary-date">{activeExperiment.files[0]?.uploadedAt ?? "No uploads yet"}</div>
              <span className="summary-note">Most recent file added</span>
              <span className="summary-mark mark-blue" aria-hidden="true">U</span>
            </Card>
          </div>

          <Card className={`upload-card ${isDragging ? "is-dragging" : ""}`}>
            <div
              className="drop-target"
              onDragEnter={(event) => { event.preventDefault(); setIsDragging(true); }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setIsDragging(false); }}
              onDrop={handleDrop}
            >
              <input ref={fileInputRef} type="file" multiple className="visually-hidden" onChange={handleFileInput} aria-label="Choose files to upload" />
              <span className="upload-symbol" aria-hidden="true">↑</span>
              <div className="upload-copy">
                <strong>Drop files to upload</strong>
                <span>or browse from your computer <span className="file-limit">Up to 50 MB per file</span></span>
              </div>
              <Button variant="secondary" className="browse-button" onClick={() => fileInputRef.current?.click()}>Browse files</Button>
            </div>
            {uploadProgress !== null && (
              <div className="upload-progress-row">
                <span>Uploading files...</span>
                <Progress value={uploadProgress} />
                <span>{uploadProgress}%</span>
              </div>
            )}
          </Card>

          <div className="files-toolbar">
            <div className="files-title-group">
              <h3>Files <span>{activeExperiment.files.length}</span></h3>
              <span className="files-total">{formatBytes(totalBytes)} total</span>
            </div>
            <div className="file-tools">
              <label className="search-field">
                <span aria-hidden="true">⌕</span>
                <Input type="search" placeholder="Search files" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search files" />
              </label>
              <div className="view-switch" role="group" aria-label="File view">
                <button type="button" className={layout === "grid" ? "chosen" : ""} onClick={() => setLayout("grid")} aria-label="Grid view" title="Grid view"><span className="grid-glyph">▦</span></button>
                <button type="button" className={layout === "list" ? "chosen" : ""} onClick={() => setLayout("list")} aria-label="List view" title="List view"><span className="list-glyph">☷</span></button>
              </div>
            </div>
          </div>

          {visibleFiles.length > 0 ? (
            <div className={`file-collection ${layout === "list" ? "list-layout" : ""}`}>
              {visibleFiles.map((file) => (
                <Card className="file-card" key={file.id}>
                  <div className="file-card-top">
                    <span className={`file-type type-${file.kind}`}>{getKindLabel(file.kind)}</span>
                    <FileActions onDownload={() => downloadFile(file)} onDelete={() => deleteFile(file.id)} />
                  </div>
                  <div className="file-name" title={file.name}>{file.name}</div>
                  <div className="file-meta"><span>{formatBytes(file.bytes)}</span><span className="meta-separator" /><span>{file.uploadedAt}</span></div>
                </Card>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-mark">{activeExperiment.files.length === 0 ? "+" : "?"}</span>
              <strong>{activeExperiment.files.length === 0 ? "No files in this experiment" : "No matching files"}</strong>
              <span>{activeExperiment.files.length === 0 ? "Upload the first file to get started." : "Try another file name."}</span>
            </div>
          )}
        </div>
        <footer className="main-footer"><span>HIV-SOMAL Experiment Manager</span><span>Local preview <i /> Data is stored in this session only</span></footer>
      </main>

      {dialogOpen && (
        <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialogOpen(false); }}>
          <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
            <div className="dialog-header">
              <div><span className="dialog-kicker">ADMINISTRATION</span><h2 id="dialog-title">Create experiment</h2></div>
              <Button variant="quiet" className="dialog-close" onClick={() => setDialogOpen(false)} aria-label="Close dialog">×</Button>
            </div>
            <p className="dialog-description">Create a workspace for a new experiment and assign it to a group.</p>
            <form onSubmit={createExperiment}>
              <label className="form-label" htmlFor="experiment-name">Experiment name</label>
              <Input id="experiment-name" autoFocus value={experimentName} onChange={(event) => setExperimentName(event.target.value)} placeholder="e.g. Viral Load Follow-up" required />
              <label className="form-label group-label" htmlFor="experiment-group">Research group</label>
              <select id="experiment-group" className="input select-input" value={experimentGroup} onChange={(event) => setExperimentGroup(event.target.value)}>
                {groups.map((group) => <option key={group} value={group}>{group}</option>)}
              </select>
              <div className="dialog-actions">
                <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button type="submit" variant="primary">Create experiment</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}