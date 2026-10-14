import { NextRequest, NextResponse } from "next/server";

const apiRoot = (process.env.GIRDER_API_ROOT ?? "http://10.218.3.24:8080/api/v1").replace(/\/$/, "");

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

function isAllowed(path: string[], method: string) {
  const joinedPath = path.join("/");
  if (joinedPath === "user/authentication") return method === "GET" || method === "DELETE";
  if (joinedPath === "group" || joinedPath === "collection") return method === "GET";
  if (joinedPath === "folder") return method === "GET" || method === "POST";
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
  const isLogin = path.join("/") === "user/authentication" && request.method === "GET";
  const isLogout = path.join("/") === "user/authentication" && request.method === "DELETE";
  const token = request.cookies.get("girderToken")?.value;
  const contentType = request.headers.get("content-type");
  if (isLogin) {
    const username = process.env.GIRDER_USERNAME;
    const password = process.env.GIRDER_PASSWORD;
    if (!username || !password) {
      return NextResponse.json({ message: "Set GIRDER_USERNAME and GIRDER_PASSWORD in .env.local." }, { status: 503 });
    }
    headers.set("Authorization", `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  } else if (token) {
    headers.set("Girder-Token", token);
  }
  if (contentType) headers.set("Content-Type", contentType);

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
    });

    if (isLogin) {
      const loginPayload = await upstream.json().catch(() => null);
      const authToken = loginPayload?.authToken;
      const returnedToken = upstream.headers.get("girder-token")
        ?? (typeof authToken === "string" ? authToken : authToken?.token);
      if (!upstream.ok) {
        return NextResponse.json(loginPayload ?? { message: "Sign-in failed." }, { status: upstream.status });
      }
      if (typeof returnedToken !== "string" || !returnedToken) {
        return NextResponse.json({ message: "The server did not return an authentication token." }, { status: 502 });
      }

      if (loginPayload && typeof loginPayload === "object") delete loginPayload.authToken;
      const response = NextResponse.json(loginPayload ?? {});
      response.cookies.set("girderToken", returnedToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/api/backend",
        maxAge: 60 * 60 * 8,
      });
      return response;
    }

    const responseHeaders = new Headers();
    const upstreamContentType = upstream.headers.get("content-type");
    if (upstreamContentType) responseHeaders.set("Content-Type", upstreamContentType);
    const response = new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
    if (isLogout) response.cookies.delete("girderToken");
    return response;
  } catch {
    return NextResponse.json({ message: "Could not reach the HyperPath API server." }, { status: 502 });
  }
}

export const GET = proxy;
export const POST = proxy;
export const DELETE = proxy;