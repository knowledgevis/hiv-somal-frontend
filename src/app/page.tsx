"use client";

import { ChangeEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { appendUploadActivity, authenticate, createFolder, createItem, getCurrentUser, getFileDownloadUrl, listChildFolders, listCollections, listGroupMembers, listGroups, listItemFiles, listItems, logout, readUploadLogs, renameFolder, setFolderMetadata, uploadItemFile, uploadItemFileInChunks } from "../lib/girder-api";
import type { GirderCollection, GirderFolder, GirderGroup, GirderUser } from "../lib/girder-api";

type FileKind = "pdf" | "image" | "document" | "other";

type ExperimentFile = {
  id: string;
  name: string;
  bytes: number;
  uploadedAt: string;
  kind: FileKind;
  relativePath?: string;
};

type UploadCandidate = {
  file: File;
  relativePath: string;
};

type Experiment = {
  id: string;
  name: string;
  group: string;
  experimentNumber?: string;
  description?: string;
  files: ExperimentFile[];
};

type GroupWorkspace = {
  id: string;
  name: string;
  collectionId?: string;
  experimentsFolderId?: string;
};

const DEFAULT_MAX_UPLOAD_SIZE_MB = 10;
const MAX_UPLOAD_SIZE_STORAGE_KEY = "hiv-somal.max-upload-size-mb";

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

function isAdminAccount(user: GirderUser) {
  const identities = [
    user.login,
    user.name,
    `${user.firstName ?? ""} ${user.lastName ?? ""}`,
  ].map((identity) => identity?.trim().toLowerCase()).filter(Boolean);
  return identities.some((identity) => identity === "admin" || identity === "admin admin");
}

async function readDroppedEntry(entry: FileSystemEntry, parentPath = ""): Promise<UploadCandidate[]> {
  const relativePath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject));
    return [{ file, relativePath }];
  }

  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const entries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    entries.push(...batch);
  }
  const nested = await Promise.all(entries.map((child) => readDroppedEntry(child, relativePath)));
  return nested.flat();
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

function Avatar({ label }: { label: string }) {
  const initials = label.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <span className="avatar" aria-label={`Signed in as ${label}`}>{initials || "U"}</span>;
}

function Progress({ value }: { value: number }) {
  return (
    <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <span className="progress-value" style={{ width: `${value}%` }} />
    </div>
  );
}

function FileActions({ onDownload, onDelete }: { onDownload: () => void; onDelete: () => void }) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  function cancelClose() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function scheduleClose() {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      if (menuRef.current) menuRef.current.open = false;
      closeTimerRef.current = null;
    }, 350);
  }

  return (
    <details ref={menuRef} className="file-actions" onMouseLeave={scheduleClose}>
      <summary aria-label="File actions" title="File actions">...</summary>
      <div className="actions-menu" onMouseEnter={cancelClose} onMouseLeave={scheduleClose}>
        <button type="button" onClick={onDownload}>Download</button>
        <button type="button" className="danger-action" onClick={onDelete}>Delete</button>
      </div>
    </details>
  );
}

function ExperimentActions({ experimentName, onEdit }: { experimentName: string; onEdit: () => void }) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  function cancelClose() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function scheduleClose() {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      if (menuRef.current) menuRef.current.open = false;
      closeTimerRef.current = null;
    }, 350);
  }

  return (
    <details ref={menuRef} className="experiment-menu" onMouseLeave={scheduleClose}>
      <summary aria-label={`Actions for ${experimentName}`} title="Experiment actions">...</summary>
      <div className="actions-menu" onMouseEnter={cancelClose} onMouseLeave={scheduleClose}>
        <button type="button" onClick={onEdit}>Edit</button>
      </div>
    </details>
  );
}

export default function Home() {
  const [groups, setGroups] = useState<GroupWorkspace[]>([]);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [activeId, setActiveId] = useState("");
  const [currentUser, setCurrentUser] = useState<GirderUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [apiError, setApiError] = useState("");
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const [loginName, setLoginName] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [layout, setLayout] = useState<"grid" | "list" | "table">("grid");
  const [search, setSearch] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState(DEFAULT_MAX_UPLOAD_SIZE_MB);
  const [defaultsDialogOpen, setDefaultsDialogOpen] = useState(false);
  const [maxUploadSizeInput, setMaxUploadSizeInput] = useState(String(DEFAULT_MAX_UPLOAD_SIZE_MB));
  const [defaultsError, setDefaultsError] = useState("");
  const [uploadLogsOpen, setUploadLogsOpen] = useState(false);
  const [uploadLogsText, setUploadLogsText] = useState("");
  const [uploadLogsLoading, setUploadLogsLoading] = useState(false);
  const [uploadLogsError, setUploadLogsError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingExperimentId, setEditingExperimentId] = useState<string | null>(null);
  const [experimentName, setExperimentName] = useState("");
  const [experimentNumber, setExperimentNumber] = useState("");
  const [experimentDescription, setExperimentDescription] = useState("");
  const [experimentGroup, setExperimentGroup] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const sessionRestoreStartedRef = useRef(false);

  useEffect(() => {
    try {
      const savedValue = window.localStorage.getItem(MAX_UPLOAD_SIZE_STORAGE_KEY);
      if (savedValue && /^\d+$/.test(savedValue)) {
        const parsedValue = Number(savedValue);
        if (Number.isSafeInteger(parsedValue) && Number.isSafeInteger(parsedValue * 1024 * 1024) && parsedValue > 0) {
          setMaxUploadSizeMb(parsedValue);
          setMaxUploadSizeInput(String(parsedValue));
        }
      }
    } catch {
      setDefaultsError("Upload defaults could not be loaded from this browser.");
    }
  }, []);

  const activeExperiment = experiments.find((experiment) => experiment.id === activeId) ?? {
    id: "",
    name: isConnected ? "No experiments found" : "Connect to the server",
    group: "",
    files: [],
  };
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

  async function loadWorkspace() {
    const [serverGroups, collections] = await Promise.all([listGroups(), listCollections()]);
    const workspaceResults = await Promise.all(serverGroups.map(async (group: GirderGroup) => {
      const collection = collections.find((entry: GirderCollection) => entry.name.toLowerCase() === group.name.toLowerCase());
      if (!collection) return { workspace: { id: group._id, name: group.name }, experiments: [] as Experiment[] };

      try {
        const collectionFolders = await listChildFolders("collection", collection._id);
        const experimentsFolder = collectionFolders.find((folder: GirderFolder) => folder.name.toLowerCase() === "experiments");
        if (!experimentsFolder) {
          return {
            workspace: { id: group._id, name: group.name, collectionId: collection._id },
            experiments: [] as Experiment[],
          };
        }

        const experimentFolders = await listChildFolders("folder", experimentsFolder._id);
        return {
          workspace: {
            id: group._id,
            name: group.name,
            collectionId: collection._id,
            experimentsFolderId: experimentsFolder._id,
          },
          experiments: experimentFolders.map((folder: GirderFolder) => ({
            id: folder._id,
            name: typeof folder.meta?.experimentName === "string" && folder.meta.experimentName
              ? folder.meta.experimentName
              : folder.name,
            group: group.name,
            experimentNumber: typeof folder.meta?.experimentNumber === "string" ? folder.meta.experimentNumber : "",
            description: typeof folder.meta?.description === "string" ? folder.meta.description : "",
            files: [],
          })),
        };
      } catch {
        return { workspace: { id: group._id, name: group.name, collectionId: collection._id }, experiments: [] as Experiment[] };
      }
    }));

    const loadedGroups = workspaceResults.map((result) => result.workspace);
    const loadedExperiments = workspaceResults.flatMap((result) => result.experiments);
    setGroups(loadedGroups);
    setExperiments(loadedExperiments);
    setActiveId(loadedExperiments[0]?.id ?? "");
    setExperimentGroup((selected) => loadedGroups.some((group) => group.name === selected && group.collectionId)
      ? selected
      : loadedGroups.find((group) => group.collectionId)?.name ?? "",
    );
    return serverGroups;
  }

  async function getAdminPrivileges(user: GirderUser, availableGroups: GirderGroup[]) {
    let adminPrivileges = isAdminAccount(user);
    const adminGroup = availableGroups.find((group) => group.name.toLowerCase() === "hiv-somal admins");
    if (adminGroup && user._id) {
      try {
        const members = await listGroupMembers(adminGroup._id);
        adminPrivileges ||= members.some((member) => member._id === user._id);
      } catch {
        return adminPrivileges;
      }
    }
    return adminPrivileges;
  }

  async function connectToServer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = loginName.trim();
    if (!username || !loginPassword) return;

    setIsConnecting(true);
    setApiError("");
    setLoginError("");
    try {
      const user = await authenticate(username, loginPassword);
      setCurrentUser(user);
      setIsConnected(true);
      setLoginDialogOpen(false);
      setLoginPassword("");
      try {
        const availableGroups = await loadWorkspace();
        setIsAdmin(await getAdminPrivileges(user, availableGroups));
      } catch (error) {
        setApiError(error instanceof Error ? error.message : "Signed in, but could not load the workspace.");
        setIsAdmin(isAdminAccount(user));
      }
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Could not sign in. Please try again.");
      setLoginPassword("");
    } finally {
      setIsConnecting(false);
    }
  }

  async function disconnectFromServer() {
    try {
      await logout();
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Could not sign out.");
    }
    setCurrentUser(null);
    setIsConnected(false);
    setIsAdmin(false);
    setGroups([]);
    setExperiments([]);
    setActiveId("");
    setApiError("");
  }

  useEffect(() => {
    if (sessionRestoreStartedRef.current) return;
    sessionRestoreStartedRef.current = true;
    let cancelled = false;

    async function restoreSession() {
      setIsConnecting(true);
      try {
        const user = await getCurrentUser();
        if (!user || cancelled) return;

        setCurrentUser(user);
        setIsConnected(true);
        try {
          const availableGroups = await loadWorkspace();
          const adminPrivileges = await getAdminPrivileges(user, availableGroups);
          if (!cancelled) setIsAdmin(adminPrivileges);
        } catch (error) {
          if (!cancelled) {
            setApiError(error instanceof Error ? error.message : "Could not restore the workspace.");
            setIsAdmin(isAdminAccount(user));
          }
        }
      } catch (error) {
        if (!cancelled) setApiError(error instanceof Error ? error.message : "Could not check the saved session.");
      } finally {
        if (!cancelled) setIsConnecting(false);
      }
    }

    void restoreSession();
    return () => { cancelled = true; };
  }, []);

  function openDefaultsDialog() {
    setMaxUploadSizeInput(String(maxUploadSizeMb));
    setDefaultsError("");
    setDefaultsDialogOpen(true);
  }

  function saveDefaults(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = maxUploadSizeInput.trim();
    const parsedValue = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsedValue)
      || parsedValue < 1 || !Number.isSafeInteger(parsedValue * 1024 * 1024)) {
      setDefaultsError("Enter a positive whole number of megabytes, such as 10.");
      return;
    }

    try {
      window.localStorage.setItem(MAX_UPLOAD_SIZE_STORAGE_KEY, String(parsedValue));
      setMaxUploadSizeMb(parsedValue);
      setDefaultsDialogOpen(false);
      setDefaultsError("");
    } catch {
      setDefaultsError("Could not save this default in the browser.");
    }
  }

  async function showUploadLogs() {
    setDefaultsDialogOpen(false);
    setUploadLogsOpen(true);
    setUploadLogsLoading(true);
    setUploadLogsError("");
    try {
      setUploadLogsText(await readUploadLogs());
    } catch (error) {
      setUploadLogsError(error instanceof Error ? error.message : "Could not load upload logs.");
    } finally {
      setUploadLogsLoading(false);
    }
  }

  async function fetchExperimentFiles(folderId: string, relativeDirectory = ""): Promise<ExperimentFile[]> {
    const [items, childFolders] = await Promise.all([
      listItems(folderId),
      listChildFolders("folder", folderId),
    ]);
    const fileGroups = await Promise.all(items.map((item) => listItemFiles(item._id)));
    const files = fileGroups.flat().map((file) => ({
      id: file._id,
      name: file.name,
      bytes: file.size,
      uploadedAt: file.created
        ? new Date(file.created).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })
        : "Unknown date",
      kind: classifyFile(file.name),
      relativePath: relativeDirectory ? `${relativeDirectory}/${file.name}` : file.name,
    }));
    const nestedFiles = await Promise.all(childFolders.map((folder) =>
      fetchExperimentFiles(folder._id, relativeDirectory ? `${relativeDirectory}/${folder.name}` : folder.name),
    ));
    return [...files, ...nestedFiles.flat()];
  }

  async function resolveUploadFolder(experimentId: string, relativePath: string, folderCache: Map<string, string>) {
    const segments = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
    const folderNames = segments.slice(0, -1);
    let parentId = experimentId;

    for (const folderName of folderNames) {
      const cacheKey = `${parentId}/${folderName}`;
      let folderId = folderCache.get(cacheKey);
      if (!folderId) {
        const children = await listChildFolders("folder", parentId);
        const existingFolder = children.find((folder) => folder.name === folderName);
        folderId = existingFolder?._id ?? (await createFolder("folder", parentId, folderName))._id;
        folderCache.set(cacheKey, folderId);
      }
      parentId = folderId;
    }

    return parentId;
  }

  useEffect(() => {
    if (!isConnected || !activeId) {
      setIsLoadingFiles(false);
      return;
    }

    let cancelled = false;
    setIsLoadingFiles(true);
    setExperiments((current) => current.map((experiment) => experiment.id === activeId
      ? { ...experiment, files: [] }
      : experiment,
    ));

    async function loadExperimentFiles() {
      try {
        const files = await fetchExperimentFiles(activeId);

        if (!cancelled) {
          setExperiments((current) => current.map((experiment) => experiment.id === activeId
            ? { ...experiment, files }
            : experiment,
          ));
        }
      } catch (error) {
        if (!cancelled) setApiError(error instanceof Error ? error.message : "Could not load experiment files.");
      } finally {
        if (!cancelled) setIsLoadingFiles(false);
      }
    }

    void loadExperimentFiles();
    return () => { cancelled = true; };
  }, [activeId, isConnected]);

  async function addFiles(candidates: UploadCandidate[]) {
    if (!candidates.length) return;
    if (!isConnected || !activeExperiment.id) {
      setApiError("Connect to the server and select an experiment before uploading files.");
      return;
    }

    setApiError("");
    setUploadProgress(0);
    const fileWeights = candidates.map(({ file }) => Math.max(file.size, 1));
    const totalWeight = fileWeights.reduce((sum, weight) => sum + weight, 0);
    let completedWeight = 0;
    let uploadedAny = false;
    const folderCache = new Map<string, string>();

    for (const [index, candidate] of candidates.entries()) {
      const { file, relativePath } = candidate;
      try {
        const destinationFolderId = await resolveUploadFolder(activeExperiment.id, relativePath, folderCache);
        const item = await createItem(destinationFolderId, file.name);
        const onProgress = (loaded: number, total: number) => {
          const fileProgress = total > 0 ? loaded / total : 0;
          setUploadProgress(Math.round(((completedWeight + fileWeights[index] * fileProgress) / totalWeight) * 100));
        };
        const chunkSize = maxUploadSizeMb * 1024 * 1024;
        const uploadedFile = file.size > chunkSize
          ? await uploadItemFileInChunks(item._id, file, chunkSize, onProgress)
          : await uploadItemFile(item._id, file, onProgress);
        const uploadedAt = uploadedFile.created
          ? new Date(uploadedFile.created).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })
          : new Date().toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
        const fileRecord: ExperimentFile = {
          id: uploadedFile._id,
          name: uploadedFile.name,
          bytes: uploadedFile.size,
          uploadedAt,
          kind: classifyFile(uploadedFile.name),
          relativePath,
        };
        setExperiments((current) => current.map((experiment) => experiment.id === activeId
          ? { ...experiment, files: [fileRecord, ...experiment.files] }
          : experiment,
        ));
        try {
          await appendUploadActivity(activeExperiment.group, activeExperiment.experimentNumber || "Not provided", relativePath, chunkSize);
        } catch (error) {
          setApiError(error instanceof Error
            ? `File uploaded, but its activity could not be recorded: ${error.message}`
            : "File uploaded, but its activity could not be recorded.");
        }
        uploadedAny = true;
        completedWeight += fileWeights[index];
        setUploadProgress(Math.round((completedWeight / totalWeight) * 100));
      } catch (error) {
        setApiError(error instanceof Error ? error.message : `Could not upload ${file.name}.`);
        break;
      }
    }

    if (uploadedAny) {
      try {
        const files = await fetchExperimentFiles(activeExperiment.id);
        setExperiments((current) => current.map((experiment) => experiment.id === activeExperiment.id
          ? { ...experiment, files }
          : experiment,
        ));
      } catch (error) {
        setApiError(error instanceof Error ? error.message : "Upload succeeded, but the file list could not be refreshed.");
      }
    }

    setUploadProgress(null);
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) {
      void addFiles(Array.from(event.target.files).map((file) => ({
        file,
        relativePath: file.webkitRelativePath || file.name,
      })));
    }
    event.target.value = "";
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const dataTransferItems = Array.from(event.dataTransfer.items);
    const entries = dataTransferItems
      .filter((item) => item.kind === "file")
      .map((item) => item.webkitGetAsEntry?.())
      .filter((entry): entry is FileSystemEntry => entry !== null && entry !== undefined);

    try {
      if (entries.length) {
        const files = await Promise.all(entries.map((entry) => readDroppedEntry(entry)));
        void addFiles(files.flat());
      } else {
        void addFiles(Array.from(event.dataTransfer.files).map((file) => ({ file, relativePath: file.name })));
      }
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Could not read the dropped folder.");
    }
  }

  function deleteFile(fileId: string) {
    setExperiments((current) => current.map((experiment) => experiment.id === activeId
      ? { ...experiment, files: experiment.files.filter((file) => file.id !== fileId) }
      : experiment,
    ));
  }

  function downloadFile(file: ExperimentFile) {
    const anchor = document.createElement("a");
    anchor.href = getFileDownloadUrl(file.id);
    anchor.download = file.name;
    anchor.click();
  }

  function openCreateExperimentDialog() {
    setEditingExperimentId(null);
    setExperimentName("");
    setExperimentNumber("");
    setExperimentDescription("");
    setDialogOpen(true);
  }

  function openEditExperimentDialog(experiment: Experiment) {
    setEditingExperimentId(experiment.id);
    setExperimentName(experiment.name);
    setExperimentNumber(experiment.experimentNumber ?? "");
    setExperimentDescription(experiment.description ?? "");
    setDialogOpen(true);
  }

  async function createExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = experimentName.trim();
    const number = experimentNumber.trim();
    if (!name || !number) {
      setApiError("Enter both an experiment name and experiment number.");
      return;
    }
    const metadata = {
      experimentName: name,
      experimentNumber: number,
      description: experimentDescription.trim(),
    };
    if (editingExperimentId) {
      try {
        const renamed = await renameFolder(editingExperimentId, number);
        await setFolderMetadata(editingExperimentId, metadata);
        setExperiments((current) => current.map((experiment) => experiment.id === renamed._id
          ? { ...experiment, name: renamed.name, ...metadata }
          : experiment,
        ));
        setDialogOpen(false);
        setEditingExperimentId(null);
        setExperimentName("");
        setExperimentNumber("");
        setExperimentDescription("");
      } catch (error) {
        setApiError(error instanceof Error ? error.message : "Could not rename the experiment.");
      }
      return;
    }

    const targetGroup = groups.find((group) => group.name === experimentGroup);
    if (!name || !targetGroup?.collectionId) {
      setApiError("This group does not have a matching collection on the server.");
      return;
    }

    setApiError("");
    try {
      let parentId = targetGroup.experimentsFolderId;
      if (!parentId) {
        const experimentsFolder = await createFolder("collection", targetGroup.collectionId, "experiments");
        parentId = experimentsFolder._id;
        setGroups((current) => current.map((group) => group.id === targetGroup.id
          ? { ...group, experimentsFolderId: parentId }
          : group,
        ));
      }

      const folder = await createFolder("folder", parentId, number);
  await setFolderMetadata(folder._id, metadata);
      const experiment: Experiment = { id: folder._id, name, group: targetGroup.name, experimentNumber: number, description: metadata.description, files: [] };
      setExperiments((current) => [...current, experiment]);
      setActiveId(experiment.id);
      setSearch("");
      setExperimentName("");
      setExperimentNumber("");
      setExperimentDescription("");
      setDialogOpen(false);
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Could not create the experiment folder.");
    }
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
          {isAdmin && <Button variant="quiet" className="add-experiment-button" onClick={openCreateExperimentDialog} aria-label="Create experiment">+</Button>}
        </div>
        <nav className="experiment-nav" aria-label="Experiments">
          {experiments.map((experiment) => (
            <div className="experiment-nav-item" key={experiment.id}>
              <button
                type="button"
                className={`experiment-link ${experiment.id === activeId ? "active" : ""}`}
                onClick={() => { setActiveId(experiment.id); setSearch(""); }}
              >
                <span className="experiment-dot" />
                <span className="experiment-link-copy">
                  <strong>{experiment.experimentNumber || "No number"}</strong>
                  <small className="experiment-name">{experiment.name}</small>
                  <small className="experiment-context">{experiment.group} <span aria-hidden="true">/</span> {experiment.files.length} files</small>
                </span>
                {experiment.id === activeId && <span className="active-indicator" aria-hidden="true">›</span>}
              </button>
              {isAdmin && <ExperimentActions experimentName={experiment.name} onEdit={() => openEditExperimentDialog(experiment)} />}
            </div>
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
            {currentUser && <Avatar label={currentUser.login ?? currentUser.email ?? "Connected user"} />}
            <Button
              className="login-button"
              variant="secondary"
              onClick={() => {
                if (isConnected) void disconnectFromServer();
                else { setLoginError(""); setLoginDialogOpen(true); }
              }}
              disabled={isConnecting}
            >
              <span className="login-symbol">{isConnected ? "↙" : "↗"}</span>
              {isConnecting ? "Connecting..." : isConnected ? "Sign out" : "Sign in"}
            </Button>
            {isAdmin && <span className="role-indicator admin-role">Admin</span>}
          </div>
        </header>

        <div className="content-area">
          {!currentUser ? (
            <section className="welcome-panel" aria-label="Welcome">
              <p>Welcome to the HIV-SOMAL experiment data archive. Please login for access to upload datafiles to the experiment records. Thank you for your contributions to this joint research project.</p>
            </section>
          ) : (
            <>
              {apiError && <div className="api-error" role="alert">{apiError}</div>}
              <div className="experiment-heading-row">
                <div>
                  <div className="experiment-kicker"><span className="group-tag">{activeExperiment.group}</span><span>EXPERIMENT</span></div>
                  <h2>{activeExperiment.name}</h2>
                  <p className="subheading">Files and records for this research workspace.</p>
                </div>
                {isAdmin && (
                  <div className="admin-experiment-actions">
                    <Button variant="secondary" onClick={openDefaultsDialog}>Admin Panel</Button>
                    <Button variant="secondary" className="create-inline" onClick={openCreateExperimentDialog}><span>+</span> New experiment</Button>
                  </div>
                )}
              </div>

              <div className="experiment-metadata">
                <div className="metadata-number">
                  <span>EXPERIMENT NUMBER</span>
                  <strong>{activeExperiment.experimentNumber || "Not provided"}</strong>
                </div>
                <div className="metadata-description">
                  <span>DESCRIPTION</span>
                  <p>{activeExperiment.description || "No description provided."}</p>
                </div>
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
              <input ref={folderInputRef} type="file" multiple className="visually-hidden" onChange={handleFileInput} aria-label="Choose a folder to upload" />
              <span className="upload-symbol" aria-hidden="true">↑</span>
              <div className="upload-copy">
                <strong>Drop files to upload</strong>
                <span>or browse from your computer</span>
              </div>
              <div className="upload-actions">
                <Button variant="secondary" className="browse-button" onClick={() => fileInputRef.current?.click()}>Browse files</Button>
                <Button
                  variant="secondary"
                  className="browse-button"
                  onClick={() => {
                    folderInputRef.current?.setAttribute("webkitdirectory", "");
                    folderInputRef.current?.setAttribute("directory", "");
                    folderInputRef.current?.click();
                  }}
                >Browse folder</Button>
              </div>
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
                <button type="button" className={layout === "table" ? "chosen" : ""} onClick={() => setLayout("table")} aria-label="Table view" title="Table view"><span className="table-glyph">▤</span></button>
              </div>
            </div>
              </div>

              {isLoadingFiles ? (
            <div className="empty-state"><span>Loading files...</span></div>
          ) : visibleFiles.length > 0 ? (
                layout === "table" ? (
                  <div className="file-table-scroll">
                    <table className="file-table">
                      <thead>
                        <tr>
                          <th scope="col">Filename</th>
                          <th scope="col">File type</th>
                          <th scope="col">Date</th>
                          <th scope="col"><span className="visually-hidden">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleFiles.map((file) => (
                          <tr key={file.id}>
                            <td className="file-table-name" title={file.relativePath || file.name}>{file.relativePath || file.name}</td>
                            <td><span className={`file-type type-${file.kind}`}>{getKindLabel(file.kind)}</span></td>
                            <td className="file-table-date">{file.uploadedAt}</td>
                            <td className="file-table-actions"><FileActions onDownload={() => downloadFile(file)} onDelete={() => deleteFile(file.id)} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
            <div className={`file-collection ${layout === "list" ? "list-layout" : ""}`}>
              {visibleFiles.map((file) => (
                <Card className="file-card" key={file.id}>
                  <div className="file-card-top">
                    <span className={`file-type type-${file.kind}`}>{getKindLabel(file.kind)}</span>
                    <FileActions onDownload={() => downloadFile(file)} onDelete={() => deleteFile(file.id)} />
                  </div>
                  <div className="file-name" title={file.relativePath || file.name}>{file.relativePath || file.name}</div>
                  <div className="file-meta">
                    <span>{formatBytes(file.bytes)}</span><span className="meta-separator" /><span>{file.uploadedAt}</span>
                  </div>
                </Card>
              ))}
            </div>
            )
          ) : (
            <div className="empty-state">
              <span className="empty-mark">{activeExperiment.files.length === 0 ? "+" : "?"}</span>
              <strong>{activeExperiment.files.length === 0 ? "No files in this experiment" : "No matching files"}</strong>
              <span>{activeExperiment.files.length === 0 ? "Upload the first file to get started." : "Try another file name."}</span>
            </div>
              )}
            </>
          )}
        </div>
        <footer className="main-footer"><span>HIV-SOMAL Experiment Manager</span></footer>
      </main>

      {loginDialogOpen && (
        <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setLoginDialogOpen(false); }}>
          <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="login-dialog-title">
            <div className="dialog-header">
              <div><span className="dialog-kicker">HIV-SOMAL WORKSPACE</span><h2 id="login-dialog-title">Sign in</h2></div>
              <Button variant="quiet" className="dialog-close" onClick={() => setLoginDialogOpen(false)} aria-label="Close sign-in dialog">×</Button>
            </div>
            <p className="dialog-description">Use your server account to access your groups and experiments.</p>
            <form onSubmit={connectToServer}>
              <label className="form-label" htmlFor="login-name">Login</label>
              <Input id="login-name" autoFocus autoComplete="username" value={loginName} onChange={(event) => setLoginName(event.target.value)} required />
              <label className="form-label group-label" htmlFor="login-password">Password</label>
              <Input id="login-password" type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required />
              {loginError && <div className="auth-error" role="alert">{loginError}</div>}
              <div className="dialog-actions">
                <Button type="button" variant="secondary" onClick={() => setLoginDialogOpen(false)}>Cancel</Button>
                <Button type="submit" variant="primary" disabled={isConnecting}>{isConnecting ? "Signing in..." : "Sign in"}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {defaultsDialogOpen && (
        <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDefaultsDialogOpen(false); }}>
          <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="defaults-dialog-title">
            <div className="dialog-header">
              <div><span className="dialog-kicker">ADMINISTRATION</span><h2 id="defaults-dialog-title">Admin Panel</h2></div>
              <Button variant="quiet" className="dialog-close" onClick={() => setDefaultsDialogOpen(false)} aria-label="Close defaults dialog">×</Button>
            </div>
            <p className="dialog-description">Configure upload behavior for this browser.</p>
            <Button type="button" variant="secondary" className="display-logs-button" onClick={() => { void showUploadLogs(); }}>Display Upload Logs</Button>
            <form onSubmit={saveDefaults}>
              <label className="form-label" htmlFor="max-upload-size">MAX_UPLOAD_SIZE (MB)</label>
              <Input
                id="max-upload-size"
                autoFocus
                type="text"
                inputMode="numeric"
                value={maxUploadSizeInput}
                onChange={(event) => { setMaxUploadSizeInput(event.target.value); setDefaultsError(""); }}
                aria-describedby="max-upload-size-help"
                required
              />
              <span className="field-help" id="max-upload-size-help">Files larger than this value are uploaded in chunks.</span>
              {defaultsError && <div className="auth-error" role="alert">{defaultsError}</div>}
              <div className="dialog-actions">
                <Button type="button" variant="secondary" onClick={() => setDefaultsDialogOpen(false)}>Cancel</Button>
                <Button type="submit" variant="primary">Save</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {uploadLogsOpen && (
        <div className="dialog-backdrop upload-logs-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setUploadLogsOpen(false); }}>
          <div className="dialog-panel upload-logs-panel" role="dialog" aria-modal="true" aria-labelledby="upload-logs-title">
            <div className="dialog-header">
              <div><span className="dialog-kicker">ADMINISTRATION</span><h2 id="upload-logs-title">Upload Logs</h2></div>
              <Button variant="quiet" className="dialog-close" onClick={() => setUploadLogsOpen(false)} aria-label="Close upload logs">×</Button>
            </div>
            <pre className="upload-logs-text" aria-live="polite">
              {uploadLogsLoading ? "Loading upload logs..." : uploadLogsError || uploadLogsText || "No upload logs found."}
            </pre>
          </div>
        </div>
      )}

      {dialogOpen && (
        <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialogOpen(false); }}>
          <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
            <div className="dialog-header">
              <div><span className="dialog-kicker">ADMINISTRATION</span><h2 id="dialog-title">{editingExperimentId ? "Edit experiment" : "Create experiment"}</h2></div>
              <Button variant="quiet" className="dialog-close" onClick={() => setDialogOpen(false)} aria-label="Close dialog">×</Button>
            </div>
            <p className="dialog-description">{editingExperimentId ? "Update the experiment name, number, and description." : "Create a workspace for a new experiment and assign it to a group."}</p>
            <form onSubmit={createExperiment}>
              <label className="form-label" htmlFor="experiment-name">Experiment name</label>
              <Input id="experiment-name" autoFocus value={experimentName} onChange={(event) => setExperimentName(event.target.value)} placeholder="e.g. Viral Load Follow-up" required />
              <label className="form-label group-label" htmlFor="experiment-number">Experiment Number</label>
              <Input id="experiment-number" className="experiment-number-input" size={40} value={experimentNumber} onChange={(event) => setExperimentNumber(event.target.value)} />
              <label className="form-label group-label" htmlFor="experiment-description">Description</label>
              <textarea id="experiment-description" className="input description-input" rows={6} value={experimentDescription} onChange={(event) => setExperimentDescription(event.target.value)} />
              {!editingExperimentId && <>
                <label className="form-label group-label" htmlFor="experiment-group">Research group</label>
                <select id="experiment-group" className="input select-input" value={experimentGroup} onChange={(event) => setExperimentGroup(event.target.value)}>
                  {groups.map((group) => (
                    <option key={group.id} value={group.name} disabled={!group.collectionId}>
                      {group.name}{group.collectionId ? "" : " (collection missing)"}
                    </option>
                  ))}
                </select>
              </>}
              <div className="dialog-actions">
                <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button type="submit" variant="primary">{editingExperimentId ? "Edit experiment" : "Create experiment"}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}