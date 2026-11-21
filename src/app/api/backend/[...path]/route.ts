import { NextRequest, NextResponse } from "next/server";

const apiRoot = (process.env.GIRDER_API_ROOT ?? "http://localhost:8080/api/v1").replace(/\/$/, "");
const sessionCookieName = "hivSomalGirderToken";
const legacySessionCookieName = "girderToken";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

function usesSecureCookies(request: NextRequest) {
  return request.headers.get("x-forwarded-proto")
    ?.split(",", 1)[0].trim().toLowerCase() === "https";
}

function expireCookie(response: NextResponse, name: string, secure: boolean) {
  response.cookies.set(name, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api/backend",
    maxAge: 0,
  });
}

function clearSessionCookies(response: NextResponse, secure: boolean) {
  expireCookie(response, sessionCookieName, secure);
  expireCookie(response, legacySessionCookieName, secure);
}

function isAllowed(path: string[], method: string) {
  const joinedPath = path.join("/");
  if (joinedPath === "user/authentication") return method === "POST" || method === "DELETE";
  if (joinedPath === "user/me") return method === "GET";
  if (joinedPath === "group" || joinedPath === "collection") return method === "GET";
  if (path.length === 3 && path[0] === "group" && path[2] === "member") return method === "GET";
  if (joinedPath === "folder") return method === "GET" || method === "POST";
  if (path.length === 2 && path[0] === "folder") return method === "PUT";
  if (path.length === 3 && path[0] === "folder" && path[2] === "metadata") return method === "PUT";
  if (joinedPath === "item") return method === "GET" || method === "POST";
  if (path.length === 3 && path[0] === "item" && path[2] === "files") return method === "GET";
  if (joinedPath === "file") return method === "POST";
  if ((joinedPath === "file/chunk" || joinedPath === "file/completion") && method === "POST") return true;
  if (path.length === 3 && path[0] === "file" && path[2] === "download") return method === "GET";
  if (path.length === 3 && path[0] === "file" && path[2] === "contents") return method === "PUT";
  return false;
}

async function proxy(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  if (!isAllowed(path, request.method)) {
    return NextResponse.json({ message: "This API operation is not available through the app." }, { status: 404 });
  }

  const target = new URL(`${apiRoot}/${path.map(encodeURIComponent).join("/")}`);
  target.search = request.nextUrl.search;
  const headers = new Headers();
  const isLogin = path.join("/") === "user/authentication" && request.method === "POST";
  const isLogout = path.join("/") === "user/authentication" && request.method === "DELETE";
  const secureCookies = usesSecureCookies(request);
  const token = request.cookies.get(sessionCookieName)?.value;
  const contentType = request.headers.get("content-type");
  const range = request.headers.get("range");
  const credentials = isLogin ? await request.json().catch(() => null) : null;
  if (isLogin) {
    if (typeof credentials?.username !== "string" || typeof credentials?.password !== "string"
      || !credentials.username.trim() || !credentials.password) {
      return NextResponse.json({ message: "Enter both your login and password." }, { status: 400 });
    }
    headers.set("Authorization", `Basic ${Buffer.from(`${credentials.username.trim()}:${credentials.password}`).toString("base64")}`);
  } else if (token) {
    headers.set("Girder-Token", token);
  }
  if (contentType) headers.set("Content-Type", contentType);
  if (range) headers.set("Range", range);

  try {
    const upstream = await fetch(target, {
      method: isLogin ? "GET" : request.method,
      headers,
      body: isLogin || request.method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
    });

    if (isLogin) {
      const loginPayload = await upstream.json().catch(() => null);
      const authToken = loginPayload?.authToken;
      const returnedToken = upstream.headers.get("girder-token")
        ?? (typeof authToken === "string" ? authToken : authToken?.token);
      if (!upstream.ok) {
        if (loginPayload && typeof loginPayload === "object") delete loginPayload.authToken;
        return NextResponse.json(loginPayload ?? { message: "Sign-in failed." }, { status: upstream.status });
      }
      if (typeof returnedToken !== "string" || !returnedToken) {
        return NextResponse.json({ message: "The server did not return an authentication token." }, { status: 502 });
      }

      const tokenExpires = authToken && typeof authToken === "object" && typeof authToken.expires === "string"
        ? Date.parse(authToken.expires)
        : Number.NaN;
      if (loginPayload && typeof loginPayload === "object") delete loginPayload.authToken;
      const response = NextResponse.json(loginPayload?.user ?? {});
      response.cookies.set(sessionCookieName, returnedToken, {
        httpOnly: true,
        secure: secureCookies,
        sameSite: "lax",
        path: "/api/backend",
        ...(Number.isFinite(tokenExpires) ? { expires: new Date(tokenExpires) } : {}),
      });
      expireCookie(response, legacySessionCookieName, secureCookies);
      return response;
    }

    const responseHeaders = new Headers();
    for (const header of ["content-type", "content-disposition", "content-length", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(header);
      if (value) responseHeaders.set(header, value);
    }
    const response = new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
    if (isLogout) clearSessionCookies(response, secureCookies);
    return response;
  } catch {
    const response = NextResponse.json({ message: "Could not reach the HyperPath API server." }, { status: 502 });
    if (isLogout) clearSessionCookies(response, secureCookies);
    return response;
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const DELETE = proxy;