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