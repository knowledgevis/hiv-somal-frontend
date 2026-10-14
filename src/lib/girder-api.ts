export type GirderGroup = {
  _id: string;
  name: string;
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
};

type RequestOptions = {
  method?: "GET" | "POST";
  query?: Record<string, string>;
  body?: FormData;
};

async function girderRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const query = new URLSearchParams(options.query);
  const url = `/api/backend/${path}${query.size ? `?${query}` : ""}`;
  const response = await fetch(url, {
    method: options.method ?? "GET",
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

export async function authenticate() {
  const response = await fetch("/api/backend/user/authentication", {
    cache: "no-store",
  });
  const user = await response.json().catch(() => null);
  if (!response.ok) {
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