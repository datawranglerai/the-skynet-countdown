import { readFileSync } from "node:fs";

// Official Tailscale v1.104.7 multi-platform image.
export const tailscaleImage = "ghcr.io/tailscale/tailscale@sha256:72c1e19e0aedca96b8533bbb0b4368564410ff20b17e53b804eb6c1f04a31be4";

export function startScript(url: URL): string {
  const script = readFileSync(url, "utf8").trimEnd();
  // Keep the reviewed script in a single argument to sh -c.
  return "/bin/sh -ec '" + script.replaceAll("'", "'\\''") + "'";
}
