export type GirderGroup = {
  _id: string;
  name: string;
};

export type GirderUser = {
  _id?: string;
  login?: string;
  email?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
};

export type GirderCollection = {
  _id: string;
  name: string;
};

export type GirderFolder = {
  _id: string;
  name: string;
  parentId: string;
  parentType: string;
  size?: number;
  meta?: Record<string, unknown>;
};

export type GirderItem = {
  _id: string;
  name: string;
};

export type GirderFile = {
  _id: string;
  name: string;
  size: number;
  created?: string;
};

type GirderUpload = {
  _id?: string;
  uploadId?: string;
  file?: GirderFile;
  message?: string;
};

export function getFileDownloadUrl(fileId: string) {
  const query = new URLSearchParams({ contentDisposition: "attachment" });
  return `/api/backend/file/${encodeURIComponent(fileId)}/download?${query}`;
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT";
  query?: Record<string, string>;
  body?: BodyInit;
  headers?: HeadersInit;
};

async function girderRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const query = new URLSearchParams(options.query);
  const url = `/api/backend/${path}${query.size ? `?${query}` : ""}`;
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: options.headers,
    body: options.body,
    cache: "no-store",
  });

  const responseBody = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof responseBody?.message === "string" ? responseBody.message : `Request failed (${response.status})`;
    throw new Error(detail);
  }

  return responseBody as T;
}

export async function authenticate(username: string, password: string) {
  const response = await fetch("/api/backend/user/authentication", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
    cache: "no-store",
  });
  const user = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("That login and password did not match. Please try again.");
    }
    throw new Error(typeof user?.message === "string" ? user.message : `Sign-in failed (${response.status})`);
  }

  return user;
}

export async function getCurrentUser() {
  const response = await fetch("/api/backend/user/me", { cache: "no-store" });
  if (response.status === 401 || response.status === 403) return null;

  const user = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof user?.message === "string" ? user.message : `Session check failed (${response.status})`);
  }
  return user as GirderUser;
}

export async function logout() {
  const response = await fetch("/api/backend/user/authentication", { method: "DELETE", cache: "no-store" });
  if (!response.ok) throw new Error("Could not sign out of the server.");
}

export function listGroups() {
  return girderRequest<GirderGroup[]>("group", {
    query: { exact: "false", limit: "50", offset: "0", sort: "name", sortdir: "1" },
  });
}

export function listGroupMembers(groupId: string) {
  return girderRequest<GirderUser[]>(`group/${encodeURIComponent(groupId)}/member`, {
    query: { limit: "500", offset: "0", sort: "login", sortdir: "1" },
  });
}

export function listCollections() {
  return girderRequest<GirderCollection[]>("collection", {
    query: { limit: "500", offset: "0", sort: "name", sortdir: "1" },
  });
}

export function listChildFolders(parentType: "collection" | "folder", parentId: string) {
  return girderRequest<GirderFolder[]>("folder", {
    query: { parentType, parentId, limit: "500", offset: "0", sort: "lowerName", sortdir: "1" },
  });
}

export function createFolder(parentType: "collection" | "folder", parentId: string, name: string) {
  const body = new FormData();
  body.set("parentType", parentType);
  body.set("parentId", parentId);
  body.set("name", name);

  return girderRequest<GirderFolder>("folder", { method: "POST", body });
}

export function renameFolder(folderId: string, name: string) {
  return girderRequest<GirderFolder>(`folder/${encodeURIComponent(folderId)}`, {
    method: "PUT",
    query: { name },
  });
}

export function setFolderMetadata(folderId: string, metadata: Record<string, string>) {
  return girderRequest<GirderFolder>(`folder/${encodeURIComponent(folderId)}/metadata`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metadata),
  });
}

export function createItem(folderId: string, name: string) {
  return girderRequest<GirderItem>("item", {
    method: "POST",
    query: { folderId, name },
  });
}

export function listItems(folderId: string) {
  return girderRequest<GirderItem[]>("item", {
    query: { folderId, limit: "500", offset: "0", sort: "name", sortdir: "1" },
  });
}

export function listItemFiles(itemId: string) {
  return girderRequest<GirderFile[]>(`item/${encodeURIComponent(itemId)}/files`, {
    query: { limit: "500", offset: "0", sort: "name", sortdir: "1" },
  });
}

export async function readUploadLogs() {
  const collections = await listCollections();
  const administration = collections.find((collection) => collection.name.toLowerCase() === "administration");
  if (!administration) throw new Error("The Administration collection was not found.");

  const folders = await listChildFolders("collection", administration._id);
  const uploadsFolder = folders.find((folder) => folder.name.toLowerCase() === "uploads");
  if (!uploadsFolder) return "";

  const logItems = (await listItems(uploadsFolder._id))
    .filter((item) => item.name.startsWith("Uploads_") && item.name.endsWith(".log"))
    .sort((left, right) => left.name.localeCompare(right.name));

  const logs = await Promise.all(logItems.map(async (item) => {
    const files = await listItemFiles(item._id);
    const file = files.find((entry) => entry.name === item.name) ?? files[0];
    if (!file) return "";

    const response = await fetch(getFileDownloadUrl(file._id), { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not read ${item.name} (${response.status}).`);
    return await response.text();
  }));

  return logs.filter(Boolean).join("");
}

export function uploadItemFile(
  itemId: string,
  file: File,
  onProgress: (loaded: number, total: number) => void,
) {
  const query = new URLSearchParams({
    parentType: "item",
    parentId: itemId,
    name: file.name,
    size: String(file.size),
    mimeType: file.type || "application/octet-stream",
  });

  return new Promise<GirderFile>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/backend/file?${query}`);
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    });
    request.addEventListener("load", () => {
      let response: GirderFile & { message?: string };
      try {
        response = JSON.parse(request.responseText);
      } catch {
        reject(new Error("The server returned an invalid upload response."));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(response.message ?? `Upload failed (${request.status}).`));
        return;
      }
      resolve(response);
    });
    request.addEventListener("error", () => reject(new Error("The file upload could not reach the server.")));
    request.addEventListener("abort", () => reject(new Error("The file upload was cancelled.")));
    request.send(file);
  });
}

export async function uploadItemFileInChunks(
  itemId: string,
  file: File,
  chunkSize: number,
  onProgress: (loaded: number, total: number) => void,
) {
  const upload = await girderRequest<GirderUpload>("file", {
    method: "POST",
    query: {
      parentType: "item",
      parentId: itemId,
      name: file.name,
      size: String(file.size),
      mimeType: file.type || "application/octet-stream",
    },
  });
  const uploadId = upload._id ?? upload.uploadId;
  if (!uploadId) throw new Error("The server did not return an upload ID.");

  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const chunk = file.slice(offset, Math.min(offset + chunkSize, file.size));
    await sendUploadChunk(uploadId, offset, chunk, file.type || "application/octet-stream", (loaded) => {
      onProgress(Math.min(offset + loaded, file.size), file.size);
    });
  }

  const files = await listItemFiles(itemId);
  const uploadedFile = files.find((entry) => entry.name === file.name && entry.size === file.size);
  if (!uploadedFile) throw new Error("The server completed the upload but did not return its file record.");
  return uploadedFile;
}

export async function appendUploadActivity(groupName: string, experimentNumber: string, username: string, fileName: string, chunkSize: number) {
  if (groupName.trim().toLowerCase() === "hiv-somal admins") return;

  const collections = await listCollections();
  const administration = collections.find((collection) => collection.name.toLowerCase() === "administration");
  if (!administration) throw new Error("The Administration collection was not found.");

  let folders = await listChildFolders("collection", administration._id);
  let uploadsFolder = folders.find((folder) => folder.name.toLowerCase() === "uploads");
  if (!uploadsFolder) uploadsFolder = await createFolder("collection", administration._id, "Uploads");

  const logName = `Uploads_${groupName}.log`;
  const items = await listItems(uploadsFolder._id);
  let logItem = items.find((item) => item.name === logName);
  const cleanField = (value: string) => value.replace(/[\t\r\n]+/g, " ");
  const line = `${new Date().toISOString()}\t${cleanField(groupName)}\t${cleanField(experimentNumber)}\t${cleanField(username)}\t${cleanField(fileName)}\n`;

  if (!logItem) logItem = await createItem(uploadsFolder._id, logName);

  const logFiles = await listItemFiles(logItem._id);
  const logFile = logFiles.find((file) => file.name === logName) ?? logFiles[0];
  if (!logFile) {
    await uploadItemFile(logItem._id, new File([line], logName, { type: "text/plain" }), () => {});
    return;
  }

  const download = await fetch(getFileDownloadUrl(logFile._id), { cache: "no-store" });
  if (!download.ok) throw new Error(`Could not read ${logName} (${download.status}).`);
  const existingContents = await download.blob();
  const updatedContents = new Blob([existingContents, line], { type: "text/plain" });
  await replaceFileContentsInChunks(logFile._id, updatedContents, chunkSize);
}

async function replaceFileContentsInChunks(fileId: string, contents: Blob, chunkSize: number) {
  const upload = await girderRequest<GirderUpload>(`file/${encodeURIComponent(fileId)}/contents`, {
    method: "PUT",
    query: { size: String(contents.size) },
  });
  const uploadId = upload._id ?? upload.uploadId;
  if (!uploadId) throw new Error("The server did not return an upload ID for the activity log.");

  for (let offset = 0; offset < contents.size; offset += chunkSize) {
    await sendUploadChunk(uploadId, offset, contents.slice(offset, Math.min(offset + chunkSize, contents.size)), "text/plain", () => {});
  }

}

function sendUploadChunk(
  uploadId: string,
  offset: number,
  chunk: Blob,
  mimeType: string,
  onProgress: (loaded: number) => void,
) {
  const query = new URLSearchParams({ uploadId, offset: String(offset) });
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/backend/file/chunk?${query}`);
    request.setRequestHeader("Content-Type", mimeType);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    });
    request.addEventListener("load", () => {
      if (request.status < 200 || request.status >= 300) {
        let message = `Chunk upload failed (${request.status}).`;
        try {
          const response = JSON.parse(request.responseText);
          if (typeof response.message === "string") message = response.message;
        } catch {
          // Keep the status-based error when the response is not JSON.
        }
        reject(new Error(message));
        return;
      }
      resolve();
    });
    request.addEventListener("error", () => reject(new Error("The file chunk could not reach the server.")));
    request.addEventListener("abort", () => reject(new Error("The file upload was cancelled.")));
    request.send(chunk);
  });
}