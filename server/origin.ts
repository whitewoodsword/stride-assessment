// Never derive the cookie policy or allowed origin from incoming Host headers.
export function resolveOrigin(env: NodeJS.ProcessEnv, port: number) {
  const domain = env.RAILWAY_PUBLIC_DOMAIN;
  const source =
    env.APP_ORIGIN ||
    env.RENDER_EXTERNAL_URL ||
    (domain && "https://" + domain);
  if (!source) {
    if (env.NODE_ENV === "production")
      throw new Error("Configure the public HTTPS origin before starting.");
    return "http://127.0.0.1:" + port;
  }
  const url = new URL(source);
  if (
    (url.protocol !== "https:" &&
      (url.protocol !== "http:" || env.NODE_ENV === "production")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Expected an origin without credentials, path, query or fragment.",
    );
  }
  return url.origin;
}
