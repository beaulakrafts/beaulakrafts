export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function originRejected() {
  return Response.json(
    { error: "The request origin is not allowed." },
    { status: 403 },
  );
}

export function apiError(error: { status: number; message: string }) {
  return Response.json({ error: error.message }, { status: error.status });
}
